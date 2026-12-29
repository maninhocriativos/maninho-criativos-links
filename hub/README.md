# Maninho Hub — central de integrações

Projeto Cloudflare Pages **próprio** (`maninho-hub`), servido em
`https://maninhohub.maninhocriativos.com.br`. Publicar o Hub não toca no site de
links nem no painel administrativo.

Primeira entrega: conectar contas profissionais do Instagram pelo Login
Unificado da Meta e receber/responder mensagens do Direct dentro do Hub.

## Por que vive aqui, mas usa o banco do painel

- O **código** é separado (`hub/`), com deploy próprio, para que uma publicação
  do Hub nunca derrube o CRM.
- O **banco** é o mesmo (`maninho-links-db`): o Hub reaproveita `admin_users` e a
  verificação de senha de [`functions/api/admin/_auth.js`](../functions/api/admin/_auth.js),
  uma fonte só para o PBKDF2. Todas as tabelas novas são prefixadas `hub_`
  (migração `0022_maninho_hub.sql`, aditiva).
- A **sessão é própria** (`hub_sessions`, cookie `mh_sessao`). O cookie do painel
  (`mc_admin_session`) é de outro subdomínio e não chega aqui; mudar o escopo do
  cookie de produção derrubaria as sessões do CRM, então não foi mexido. As
  credenciais são as mesmas, o login é o mesmo — só a sessão é separada.

## Quem pode o quê

| Papel | Vem de | Pode |
|---|---|---|
| Administrador da plataforma | proprietário (`ADMIN_EMAIL`) ou `admin_users.role = 'admin'` | credenciais do aplicativo, App Secret, token de verificação, todas as empresas |
| Gestor da empresa | `hub_company_users.papel = 'gestor'` | conectar, inscrever, testar e desconectar perfis daquela empresa |
| Atendente | `hub_company_users.papel = 'atendente'` | ler e responder conversas daquela empresa |

A empresa ativa fica na **linha da sessão, no servidor**. O navegador pede a
troca; quem decide se pode é o servidor. Toda rota resolve a empresa por ali.

## Rodar local

```bash
cp hub/.dev.vars.example hub/.dev.vars    # preencha; o arquivo está no .gitignore
npm run db:migrate:hub                    # migrações no D1 local do Hub
npm run dev:hub                           # http://127.0.0.1:8788
```

`npm run dev:hub` passa por [`scripts/hub-dev.mjs`](../scripts/hub-dev.mjs) em vez
de chamar o wrangler direto. Motivo: o wrangler descobre o `.env.local` da raiz,
ignora `--env-file hub/.dev.vars` e grava o estado local em `.wrangler/state` da
raiz — o Hub acabava falando com outro banco e sem a chave de criptografia. O
script lê o arquivo literalmente, passa tudo em `--binding` e fixa
`--persist-to hub/.wrangler/state`, o mesmo lugar das migrações.

> `hub/wrangler.toml` existe para registrar a intenção do projeto, mas **não** é
> o que governa as variáveis: em Pages por upload direto, `[vars]` do arquivo não
> sobem. Em produção, as variáveis e a binding do D1 ficam na configuração do
> projeto Pages (painel da Cloudflare ou API).

Para criar uma conta local de teste:

```bash
node -e "import('./functions/api/admin/_auth.js').then(async m => console.log(await m.hashPassword('SUA-SENHA')))"
npx wrangler d1 execute maninho-links-db --local --cwd hub --persist-to .wrangler/state \
  --command "INSERT INTO admin_users (name,email,password_hash,role,status,email_verified_at) VALUES ('Teste','voce@teste','<HASH>','admin','active',datetime('now'));"
```

## Variáveis

Veja [`.dev.vars.example`](.dev.vars.example) — sem credenciais de verdade.

| Variável | Onde | Para quê |
|---|---|---|
| `PUBLIC_HUB_URL` | var pública | **Origem HTTPS confiável.** As URLs de redirecionamento e de webhook saem daqui, nunca do cabeçalho `Host`. Sem ela o Hub bloqueia a conexão e mostra a pendência. |
| `HUB_AMBIENTE` | var pública | `teste` ou `producao`. Separa credenciais, segredos e autorizações. |
| `HUB_ENCRYPTION_KEY` | **segredo** | Chave mestra do AES-256-GCM, 32 bytes em base64. Fica fora do banco. Sem ela a gravação de credenciais é bloqueada, não silenciosa. |
| `HUB_ENCRYPTION_KEY_V2`… | segredo | Rotação: grava-se na maior versão, lê-se na versão do registro. |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | segredos | Acesso do proprietário, o mesmo do painel. |
| `META_APP_SECRET` | segredo, opcional | App Secret vindo do cofre em vez do banco. Definido, a tela só mostra origem e estado, e gravar pelo painel fica bloqueado. |
| `HUB_GRAPH_HOST_ENVIO` | var, opcional | Host de envio da Graph API, caso a Meta publique outro para o Login Unificado. Padrão `https://graph.facebook.com`. |

**Nunca** use o App Secret da Meta como chave mestra: são coisas separadas, e há
teste cobrindo isso.

## Como os segredos são guardados

AES-256-GCM pela Web Crypto, com:

- IV exclusivo por gravação e tag de autenticação;
- versão de chave no registro, para rotação;
- **contexto autenticado (AAD)** que identifica registro, aplicativo e empresa —
  o token da empresa A não abre no lugar do token da empresa B;
- chave mestra fora do banco, em segredo do servidor, separada por ambiente.

O App Secret e o token de verificação **nunca voltam para o navegador**, nem
mascarados. Campo de segredo vazio na edição preserva o valor anterior. O token
de verificação gerado aparece **uma única vez**.

## Fluxo da conexão

1. `POST /api/integracoes/instagram/iniciar` — valida sessão, papel, empresa
   ativa, CSRF e configuração; gera `state` opaco, aleatório, de uso único e 10
   minutos de validade, ligado no servidor à sessão, operador, empresa, app,
   configuração e retorno permitido.
2. Redireciona para a tela oficial da Meta (`client_id`, `config_id`,
   `redirect_uri`, `response_type=code`, `state`, `prompt=login`). Com `config_id`
   a Meta ignora `scope`, então não enviamos permissão solta. A senha do cliente
   é digitada só na Meta.
3. `GET /api/integracoes/instagram/callback` — consome o `state` atomicamente,
   confere o vínculo com a sessão e a empresa, trata cancelamento, erro,
   repetição e expiração, revalida o papel **antes de salvar**, troca o `code`
   por token no servidor e volta para uma página interna limpa, sem `code` nem
   token na URL.
4. `/me?fields=client_business_id` e `/me/assigned_instagram_accounts`, seguindo
   a paginação. **Vários perfis esperam a confirmação do gestor**: ficam em
   `hub_authorizations.perfis_oferecidos`, fora de `hub_ig_accounts`, para que um
   portfólio não repasse ativos automaticamente nem bloqueie outra empresa.
5. Em cada operação: empresa pela sessão → conta pela conversa autorizada →
   autorização correspondente → só então o token é decifrado em memória.

## O que a documentação da Meta confirma, e o que não

Confirmado e implementado assim:

- No **Login Unificado**, `graph.instagram.com` e tokens de usuário do Instagram
  **não funcionam**: é `graph.facebook.com` com token de usuário do sistema da
  integração empresarial.
- Campo de webhook `messages`, que no Login Unificado exige
  `instagram_manage_messages` (com `instagram_basic`).
- Handshake: `hub.mode=subscribe`, `hub.verify_token`, resposta com
  `hub.challenge` em texto puro.
- `X-Hub-Signature-256` com prefixo `sha256=`.
- Janela de resposta de 24 h, podendo chegar a 7 dias quando a primeira mensagem
  vem de anúncio Click-to-Direct.

**Não confirmado pela documentação** — por isso é configurável e aparece como
pendência, em vez de ser chutado:

- a **URL do diálogo em fluxo de redirecionamento** (a doc mostra o SDK JS com
  `config_id`). Se o painel da Meta gerar a URL, cole-a no campo
  "URL do diálogo" em Configurações: ela tem prioridade;
- o **endpoint de envio no Login Unificado**. Usamos
  `graph.facebook.com/{versão}/{ig_id}/messages`, coerente com a regra acima;
  trocável por `HUB_GRAPH_HOST_ENVIO`;
- se, no Login Unificado, a mensagem chega em `entry[].messaging[]` ou na forma
  genérica `entry[].changes[]`. **As duas formas são tratadas.**

## Testes

```bash
npm test          # node --test, sem rede
npm run check     # sintaxe de todos os .js, inclusive hub/
```

Os testes do Hub rodam a migração `0022` de verdade num SQLite em memória
(`node:sqlite`) e usam a mesma interface do D1, então cobrem índices únicos,
`CHECK` e `ON CONFLICT` — não só o caminho do JavaScript. As respostas da Meta
são simuladas; nenhum teste toca a rede.

| Arquivo | Cobre |
|---|---|
| `test/hub-cripto.test.js` | AES-256-GCM, IV por gravação, AAD por empresa, rotação de chave, chave ausente, assinatura do webhook |
| `test/hub-oauth.test.js` | `state` inválido, expirado, reutilizado e de outra sessão; cancelamento; retorno sem perfis; dois perfis aguardando confirmação; token por empresa; conta disputada por duas empresas; segredo nunca na interface |
| `test/hub-webhook.test.js` | handshake, assinatura inválida/ausente/de outro segredo, idempotência, empresas simultâneas, ecos, conta desconhecida, perfil desconectado, anexos |
| `test/hub-mensagens.test.js` | token e conta certos por conversa, troca de ID de conversa, janela de 24 h, revogação, duas abas com empresas diferentes, inscrição e desconexão |

## Pendências conhecidas

1. **Anexos**: eventos com anexo são preservados com aviso, mas o Hub ainda não
   exibe mídia. Responder mídia também não está no primeiro ciclo.
2. **Alerta em tempo real**: a caixa de entrada atualiza por consulta periódica
   (20 s) enquanto a aba está visível, não por push.
3. **Anúncios**: tela pronta (`_anuncios.js`, `anuncios.js`), leitura (`ads_read`) e edição confirmada (`_campanhas.js`, `ads_management`), com
   configuração de login própria (`config_id_anuncios`). Falta conectar uma conta real.
4. **Clientes externos**: a conexão só vale depois de o app estar *Live* na Meta,
   com acesso avançado e as aprovações que ela exigir. Em desenvolvimento, os
   testes ficam restritos às funções autorizadas no app.
5. **Gestão de empresas e papéis** ainda é feita por SQL (`hub_companies`,
   `hub_company_users`); não há tela para isso. **É o que falta para um cliente
   usar o Hub.** Conferido em produção em 2026-12-24: 1 empresa
   ("Maninho Criativos"), **0 vínculos** em `hub_company_users` e 1 conta em
   `admin_users`. O dono só enxerga tudo porque `role='admin'` vira
   `papel_plataforma='plataforma'`, que lê todas as empresas. Para um cliente
   entrar hoje seriam precisos três passos manuais: criar a conta em
   `admin_users` (hoje só pelo convite do painel antigo, que dá acesso ao CRM
   junto), inserir a empresa em `hub_companies` e inserir o vínculo com papel em
   `hub_company_users`. O backend multiempresa está pronto e testado — falta a
   tela, e falta um convite que dê acesso **só** ao Hub.
