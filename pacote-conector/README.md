# `@maninho/conector-hub` — conector reutilizável do Maninho Hub

Pacote versionado que roda **no backend do CRM** e põe o Instagram Direct ao lado do chat que o CRM já tem. O Hub continua sendo o único que fala com a Meta; este pacote só consome a **API v1** e entrega as mensagens ao serviço interno que já grava e apresenta conversa.

Integre **uma vez**. Cada cliente novo é configuração, não desenvolvimento.

```js
import { instalar, ClienteHub, ConsumidorDeEventos, ProcessadorDeMidias, resolverEnvio, plano }
  from '@maninho/conector-hub';
import { adaptadorSqlite } from '@maninho/conector-hub/adaptadores/sqlite';
```

Demonstração executável e completa: [`exemplo-crm/`](../exemplo-crm/).

---

## O que ele faz, e o que ele não faz

| Faz | Não faz |
|---|---|
| Consome os eventos do Hub por **cursor**, em processo de servidor | Não fala com a Meta: isso é do Hub |
| Grava a mensagem e a **tarefa durável de mídia** antes de avançar o cursor | Não substitui o chat do CRM |
| Baixa o anexo depois, com retentativa e desistência | Não toca em nada da Z-API |
| Decide por onde a resposta sai e **bloqueia** origem ambígua | Nunca tenta o outro canal como alternativa |
| Confere a janela de 24 h **no servidor** | Não presume atendimento estendido |
| Isola evento sem vínculo válido para diagnóstico | Nunca entrega a uma empresa padrão |

---

## Instalação e atualização

O instalador é **reproduzível**: rodar duas vezes não muda nada. As migrações são aditivas e idempotentes — o chat que já existe continua intacto.

```js
const relatorio = await instalar({
  adaptador,
  executarSql: sql => adaptador.executarSql(sql),
  schemaAtual: () => adaptador.schemaAtual(),
  registrarSchema: m => adaptador.registrarSchema(m),
  info: { api: 'v1' },
});
// { versao: '1.0.0', schema: 3, migracoes_aplicadas: [...], adaptador: '...' }
```

Rode isto **na subida do processo e em toda atualização**. Se o Hub subir para uma API que este pacote não conhece, `verificarCompatibilidade` lança `ErroDeCompatibilidade` ali, na subida — em vez de falhar no meio de um atendimento.

As tabelas criadas são todas prefixadas `conector_`: `conector_conversas`, `conector_mensagens`, `conector_cursores`, `conector_midias`, `conector_eventos_isolados`, `conector_schema`.

**Quando o modelo do CRM exige telefone:** não migre o chat. As tabelas acima são a tabela complementar, e `listarConversas` já é a consulta combinada que devolve a mesma interface para os dois canais.

---

## Habilitar por empresa

```js
const planoDaEmpresa = plano({ canais: ['whatsapp'] }).comInstagram();
planoDaEmpresa.habilitado('instagram'); // true
```

Suspender o Instagram de uma instalação é `.semInstagram()`: **o WhatsApp e o histórico local não são tocados**. Desconectar não é excluir.

---

## O contrato do adaptador

O pacote **nunca** fala com o banco do CRM direto. Tudo passa por estes métodos, implementados uma vez por família de plataforma:

| Método | Papel |
|---|---|
| `lerCursor` / `gravarCursor` | cursor de eventos, por empresa |
| `acharConversa` / `registrarConversa` / `atualizarContato` | conversas por chave externa |
| `registrarMensagem` | grava e devolve `{ novo }` — é o que impede duplicata |
| `registrarTarefaMidia` / `tarefasDeMidiaPendentes` / `concluirTarefaMidia` / `falharTarefaMidia` | mídia durável |
| `isolarEvento` | evento sem vínculo válido, para diagnóstico |

`validarAdaptador` recusa um adaptador incompleto **na subida**, dizendo exatamente o que falta. Há um adaptador de referência pronto para SQLite em [`src/adaptadores/sqlite.js`](src/adaptadores/sqlite.js) — serve a qualquer CRM sobre `node:sqlite` ou `better-sqlite3`.

### Antes de prometer outra família de CRM

```js
const veredito = avaliarPlataforma({
  canalPersonalizado: true, entradaDeMensagens: true,
  identificacaoDeConversa: true, capturaDeRespostas: true,
});
```

Faltando qualquer um dos quatro, `integravel` é `false` e vem a lista das limitações. **Registre a limitação com o cliente antes de prometer ativação.** Não simule um número de WhatsApp para contornar a falta de canal próprio.

---

## Identificação da conversa

```js
chaveDaConversa({ empresa, canal, contaReceptora, externoId });
```

Empresa + canal + conta que **recebeu** + identificador externo do interlocutor. É só isso que liga uma mensagem nova a uma conversa existente.

**Nunca una históricos por nome, foto, @ ou telefone parecido.** Nome, @ e foto são enfeite de tela (`atualizarContato`) e mudam sozinhos; unir por semelhança mistura clientes diferentes. A identificação das conversas antigas de WhatsApp fica como está.

---

## Envio

```js
const rota = resolverEnvio(conversa, { canaisHabilitados: planoDaEmpresa.canais });
// { via: 'zapi', instancia } ou { via: 'hub', contaReceptora, janela }
```

Quem decide é o **servidor**, com a conversa autorizada em mãos. WhatsApp continua pela instância Z-API original; Instagram vai pela API do Hub, pelo perfil que recebeu. Origem ambígua, canal desabilitado ou janela fechada lançam `ErroDeEnvio` — **nunca** uma tentativa pelo outro canal.

A janela de 24 h é conferida aqui, inclusive em envio que saiu de uma fila.

---

## Eventos e mídia

```js
const consumidor = new ConsumidorDeEventos({ cliente, adaptador, empresa });
consumidor.iniciar(); // laço de servidor, independente do navegador
```

Ordem que não pode mudar: **grava a mensagem e a tarefa de mídia, depois avança o cursor**. Se o processo morrer no meio, a rodada seguinte relê do último cursor gravado e `registrarMensagem` devolve `novo: false` — retomada sem duplicar. Falha de rede não avança nada.

Notificação assinada só **acelera**:

```js
await consumidor.acelerar({ assinatura, corpo, verificar: conferirHmac });
```

Assinatura inválida é recusada e não avança cursor. Uma notificação perdida não perde mensagem, porque a recuperação continua sendo o cursor.

A mídia vem em tarefa própria, para uma CDN lenta nunca segurar a fila:

```js
new ProcessadorDeMidias({ cliente, adaptador, empresa, guardar }).rodada();
```

Quatro tentativas e desiste — a URL da Meta expira, insistir para sempre não ajuda.

---

## Segredo

A credencial `mhi_…` fica **no cofre do backend**. O `ClienteHub` a guarda em propriedade não enumerável: nem `JSON.stringify` nem `util.inspect` a imprimem. Há teste cobrindo isso.

Nunca ponha a credencial no JavaScript do navegador, em link, em log ou na tela do cliente. O navegador **não consegue** chamar a API v1 — ela não tem CORS, de propósito.

---

## O que ainda precisa ser validado no primeiro CRM real

Tudo que fala com o Hub está provado de ponta a ponta. **Falta um ponto, e só um**: a chamada de envio ao provedor de WhatsApp dentro do CRM de verdade.

No exemplo, esse ponto está marcado com `PONTO A VALIDAR` em [`exemplo-crm/zapi-simulada.mjs`](../exemplo-crm/zapi-simulada.mjs), na função `enviarPorZapi`. Num CRM real, troque o corpo dela pela chamada à Z-API que o CRM **já faz** — endpoint, instância e token dele, sem alteração. O resto do caminho (identificação, gravação, lista, filtros, janela, bloqueio de canal) já está pronto e testado.

Confira também, antes de ligar: cada automação existente de WhatsApp. **Por padrão, mantenha as rotinas de WhatsApp restritas ao WhatsApp** e só habilite para Instagram depois de conferir uma a uma.

---

## Testes

`test/conector.test.js` na raiz do repositório — 20 testes, nenhum toca a rede: instalação idempotente, recusa de API desconhecida, adaptador incompleto, avaliação de plataforma, chave de conversa, bloqueio de envio, janela de 24 h, cursor, retomada sem duplicar, falha de rede, evento isolado, tarefa de mídia, isolamento entre empresas, notificação assinada, download com retentativa e desistência, e a credencial que não vaza.
