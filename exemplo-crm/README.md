# CRM de exemplo — integração com o Maninho Hub

Um CRM fictício, sem dependências, que existe para duas coisas:

1. **Provar o fluxo inteiro**: o gestor clica em *Conectar Instagram* dentro do
   CRM dele, autoriza na tela oficial da Meta e volta para o próprio CRM para
   conversar. Ele não tem login no Maninho Hub e nunca vê credencial da Maninho
   Criativos.
2. **Servir de modelo** para integrar o Hub a um CRM de verdade. O que importa
   aqui é o contrato, descrito em [`hub/openapi-v1.yaml`](../hub/openapi-v1.yaml).

> O histórico das conversas fica no banco **deste** CRM
> (`exemplo-crm/dados/crm.db`). O Hub processa, identifica a empresa e
> encaminha por eventos. Essa é a arquitetura pretendida: quem atende é quem
> guarda a conversa.

## Rodar

```bash
# 1. Suba o Hub local
npm run db:migrate:hub
npm run dev:hub                 # http://127.0.0.1:8788

# 2. No Hub, em Empresas e integrações:
#    crie a empresa, registre a instalação do CRM com a URL de retorno
#    http://127.0.0.1:4321/integracoes/instagram/retorno
#    e emita a credencial (ela aparece uma vez só).

# 3. Configure e suba o CRM de exemplo
cp exemplo-crm/config.exemplo.json exemplo-crm/config.json
#    cole a credencial de cada empresa em config.json
node exemplo-crm/servidor.mjs   # http://127.0.0.1:4321
```

Usuários de teste (em `config.json`): `gestor@karrer.test`,
`atendente@karrer.test` e `gestor@bentes.test`, senha `123456`. Use **duas
empresas** para ver o isolamento funcionando.

## O fluxo, passo a passo

| Onde | O que acontece |
|---|---|
| CRM (navegador) | O gestor clica em **Conectar Instagram**. |
| CRM (backend) | Valida a sessão, a função e o CSRF **dele**, e chama `POST /api/v1/instagram/conexoes/iniciar` com a credencial da instalação. |
| Hub | Cria a transação e devolve um link de uso único, válido por 10 minutos. |
| CRM (navegador) | Abre o link. O Hub consome o código, fixa o navegador num cookie e redireciona para a Meta. |
| Meta | O gestor escolhe a conta dele e autoriza. A senha é digitada só aqui. |
| Hub | Valida o `state`, confere o navegador, troca o `code` por token **no servidor** e guarda o resultado **pendente e cifrado**. Redireciona ao endereço cadastrado do CRM com uma referência opaca. |
| CRM (backend) | `POST /conexoes/resgatar` — uma vez só, mesma instalação, mesmo gestor e mesma sessão. Recebe os perfis elegíveis. |
| CRM (navegador) | O gestor marca quais perfis são da empresa. Nada vem marcado. |
| CRM (backend) | `POST /conexoes/confirmar`. Só aqui a conexão passa a existir, e o Hub inscreve cada perfil no webhook. |

A partir daí as mensagens chegam pelo consumidor de eventos
(`GET /instagram/eventos?depois_de=<cursor>`), que grava no banco do CRM.

## Instalar num CRM de verdade

O que você precisa implementar do lado do CRM:

1. **Guardar a credencial no cofre do backend.** Uma por instalação (CRM +
   empresa + ambiente). Ela nunca pode chegar ao navegador. Em CRM multiempresa,
   resolva a credencial pela empresa da sessão já validada — nunca por um
   identificador que o navegador mandou.
2. **Um endpoint de retorno** no endereço HTTPS que você cadastrou na
   instalação, por exemplo `/integracoes/instagram/retorno`. Ele recebe
   `?conexao=ok&ref=…`, chama `resgatar` pelo backend, guarda os perfis na
   sessão e **limpa a URL**.
3. **Uma tela de seleção** de perfis, sem nada pré-marcado, que chama
   `confirmar`.
4. **Um consumidor de eventos** com cursor persistido por instalação. Guarde o
   `cursor` depois de processar, não antes: assim uma queda no meio reprocessa
   em vez de perder.
5. **Idempotência no envio**: mande `Idempotency-Key` em cada resposta. Se a
   rede cair, repetir a mesma chave não manda a mensagem duas vezes.
6. **Papéis**: gestor conecta e administra perfis; atendente só lê e responde.
   Aplique no **servidor** do CRM, não só na tela.

Veja `servidor.mjs` — cada um desses pontos está comentado no código.

## Erros que o CRM precisa tratar

| Código | O que fazer |
|---|---|
| `credencial_invalida` | A credencial foi revogada ou rotacionada. Pegue a nova no painel do Hub. |
| `instalacao_suspensa` | A instalação está suspensa. Avise o administrador da plataforma. |
| `referencia_invalida` | A referência expirou, já foi usada ou é de outra origem. Recomece a conexão. |
| `troca_requer_confirmacao` | A empresa já tem outro portfólio. Pergunte ao gestor e reenvie com `confirmar_troca: true`. |
| `perfil_em_outra_empresa` | O perfil está vinculado a outra empresa. Ela precisa desconectá-lo antes. |
| `fora_da_janela` | A Meta não permite responder agora. Espere uma nova mensagem do cliente. |
| `limite_excedido` | Reduza o ritmo e tente de novo com recuo. |

## Renovar a credencial sem derrubar o atendimento

A rotação invalida a anterior **na hora**. Faça assim: emita a nova no Hub,
grave no cofre do CRM e reinicie o processo que lê o cofre. Entre um passo e
outro as chamadas falham com `credencial_invalida` — por isso faça fora do
horário de pico, ou tenha o cofre recarregável a quente.

## Reverter

Este exemplo não altera nada no Hub além do que você fizer por ele. Para
desfazer:

- **No CRM**: pare o servidor e apague `exemplo-crm/dados/crm.db`. O histórico
  local some; o Hub não é afetado.
- **No Hub**: *Empresas e integrações* → **Revogar** a instalação. As chamadas e
  os eventos dela param na hora, sem afetar nenhuma outra empresa.
- **Na conta do cliente**: o gestor desconecta o perfil (no CRM ou no painel) ou
  remove o aplicativo em Instagram → Configurações → Apps e sites.

Nenhum desses passos apaga conversas já recebidas: desconectar não é excluir.
Para excluir, veja a página pública de [exclusão de dados](https://maninhohub.maninhocriativos.com.br/exclusao-de-dados).

---

## O que mudou nesta versão: o chat multicanal

O exemplo agora usa o pacote [`pacote-conector/`](../pacote-conector/) em vez de um cliente próprio, e mostra o Instagram entrando **ao lado** de um chat de WhatsApp que já existia.

### O que é simulado e o que é real

Isto importa para ler os resultados:

| Parte | Estado |
|---|---|
| Conexão do perfil, eventos, envio e mídia pelo Hub | **real** — provado de ponta a ponta contra o Hub rodando |
| Chat de WhatsApp (conversas, histórico, envio) | **simulado** em [`zapi-simulada.mjs`](zapi-simulada.mjs) |

Não existe neste repositório um chat de WhatsApp com recebimento e histórico. O que existe de Z-API de verdade é o envio de **cobrança** em `workers/billing-reminders.js`, que **não foi alterado**. Por isso o chat é simulado — e cada conversa simulada vem marcada como tal na tela e na API (`simulada: true`).

### Duas empresas, planos diferentes

`config.json` ganhou `canais` por empresa:

```json
"karrer": { "nome": "Karrer & Silva", "canais": ["whatsapp", "instagram"] },
"bentes": { "nome": "Bentes Ramos",   "canais": ["whatsapp"] }
```

É assim que se ativa mais um cliente: **configuração, não desenvolvimento**. A empresa sem Instagram no plano não vê o filtro, não lista perfis e recebe 403 ao tentar conectar — e o WhatsApp dela segue exatamente igual.

### Na tela

Filtros **Todos / WhatsApp / Instagram** acima da lista; selo do canal e conta de origem em cada conversa e no cabeçalho; busca, não lidas e compositor reaproveitados. O compositor diz por onde a resposta vai sair.

### Diagnóstico

`GET /api/diagnostico` (só gestor) mostra a versão do conector, o cursor da empresa, quantos eventos ficaram isolados e quantas mídias estão pendentes.

### O ponto que falta validar no primeiro CRM real

`enviarPorZapi` em [`zapi-simulada.mjs`](zapi-simulada.mjs), marcado com `PONTO A VALIDAR`. Troque o corpo dela pela chamada que o CRM real **já faz** à Z-API. Nada mais do caminho muda.
