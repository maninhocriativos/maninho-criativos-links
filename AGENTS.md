# AGENTS.md — Memória do projeto para agentes de IA

Leia este arquivo inteiro antes de mexer no código. Ele resume o que existe, como rodar, como publicar e o que ainda está pendente.
Detalhes históricos do sistema (versão inicial, tabelas antigas) estão em [SISTEMA.md](SISTEMA.md). Se algo aqui conflitar com o código, **o código vale mais**: corrija este arquivo.

_Última atualização: 2026-12-19. Estado: recibos avulsos e cadastro de usuários/migração 0017 publicados; **produtos de papelaria com a migração 0018 aplicada no banco mas o código ainda NÃO publicado** (ver pendência 9); servidor MCP (`maninho-mcp`) implementado e testado. Site de links + admin no Pages `maninho-criativos-links`, Worker `maninho-cobrancas` no ar, proposta em `proposta.maninhocriativos.com.br` (Pages `maninho-proposta`)._

## 1. O que é

Site + painel administrativo da **Maninho Criativos** (design gráfico / criativos), em português do Brasil.

- **Página pública de links / hub comercial**: `public/index.html`, `style.css`, `formulario.js`.
- **Portfólio**: `public/portfolio.html`, `portfolio.css`, `portfolio.js` (galerias vindas do D1, imagens no R2).
- **Painel admin** (único oficial): `public/admin.html`, `admin.css`, `admin.js`, `admin-ux.js`. Login em `public/login.html`.
- **CRM / financeiro**: clientes, projetos, fluxo de caixa, cobranças, recibos em PDF, despesas pessoais (aba "household").
- **Página de retorno do pagamento**: `public/pagamento-confirmado.html`.
- Domínio: `https://links.maninhocriativos.com.br`. Repositório: `github.com/maninhocriativos/maninho-criativos-links` (branch `main`).

## 2. Stack e regras de estilo

- HTML/CSS/JS **vanilla** no front (sem framework, sem bundler). ES modules no backend (`"type": "module"`).
- Backend: **Cloudflare Pages Functions** em `functions/api/**` (rotas por caminho de arquivo; arquivos com `_` no início são helpers, não rotas).
- Banco: **Cloudflare D1** (SQLite), binding `DB`, base `maninho-links-db`. Storage: **R2**, binding `STORAGE`.
- Worker separado de cobranças em `workers/billing-reminders.js` (config `wrangler.billing.jsonc`, nome `maninho-cobrancas`).
- Worker separado do servidor MCP em `workers/mcp/` (config `wrangler.mcp.jsonc`, nome `maninho-mcp`) — ver seção 7.2.
- Dependências: `pdf-lib` (recibos), `wrangler` e `sharp` (dev). Sem dependências novas sem necessidade.
- Textos de interface, mensagens de erro e comentários de domínio em **pt-BR**.
- Valores monetários sempre em **centavos inteiros** (`amount_cents`). Datas de negócio no fuso **America/Manaus** (UTC−4).
- Arquivos do working copy usam CRLF no Windows; os avisos "LF will be replaced by CRLF" do git são normais.

## 3. Comandos

```bash
npm test                    # node --test  (test/*.test.js, ~30 testes, sem rede)
npm run check               # scripts/check.mjs — valida sintaxe de todos os .js
npm run dev                 # wrangler pages dev public
npm run db:migrate          # migrations no D1 local
npm run db:migrate:prod     # migrations no D1 remoto
npm run deploy              # deploy manual do Pages (normalmente o CI faz isso)
npm run deploy:billing      # deploy do Worker de cobranças (NÃO é feito pelo CI)
npm run deploy:proposta     # deploy da proposta comercial (projeto Pages separado; NÃO é feito pelo CI)
npm run deploy:manitinha    # deploy da página da Manitinha (NÃO é feito pelo CI)
npm run deploy:manitinha-links  # deploy da página de links da Manitinha (NÃO é feito pelo CI)
npm run deploy:mcp          # deploy do Worker do servidor MCP (NÃO é feito pelo CI)
```

Rode `npm test` e `npm run check` antes de qualquer commit.

## 4. Deploy / produção

- **Push na `main`** dispara `.github/workflows/deploy.yml`: `npm ci` → `npm run check` → `wrangler d1 migrations apply maninho-links-db --remote` → `wrangler pages deploy public --project-name=maninho-criativos-links`. Ou seja, **migrations novas vão para produção automaticamente no push**.
- O CI **não roda `npm test`** e **não faz deploy do Worker de cobranças**; este exige `npm run deploy:billing` manualmente.
- Secrets do CI: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`. Conta Cloudflare: `375b2294ff94a6b815441e2a764e7413`. D1 id: `807715b6-58cd-4b3f-894d-1920ff97ff68`.
- Migrations são a **única** fonte do schema (`migrations/NNNN_nome.sql`, aplicadas em ordem). Os `schema*.sql` da raiz são snapshots históricos — **nunca aplique**. Nova migration = novo arquivo com o próximo número; nunca edite uma já aplicada.

## 5. Configuração e secrets

Variáveis públicas em `wrangler.toml`: `INFINITEPAY_HANDLE` (`maninhocriativos`), `PUBLIC_BASE_URL`.
Secrets (definidos no Cloudflare, **nunca** no repositório; `.env*` está no `.gitignore`):

| Variável | Uso |
|---|---|
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | login do admin |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | e-mail de código de login / verificação e recibos |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_SMS_FROM` | SMS de cobrança (Worker) |
| `ZAPI_INSTANCE_ID`, `ZAPI_INSTANCE_TOKEN`, `ZAPI_CLIENT_TOKEN` | WhatsApp de cobrança via Z-API (Worker) |
| binding `EMAIL` + `BILLING_FROM_EMAIL` | e-mail de cobrança pelo Cloudflare Email (Worker) |
| `GH_TOKEN`, `CF_API_TOKEN` | **só no Worker `maninho-mcp`**: ler/commitar no repositório e disparar deploy |

O Worker `maninho-mcp` tem os próprios secrets, separados dos do Pages: ver seção 7.2.

## 6. Segurança (já implementado — preservar)

- Login: **e-mail + senha, só isso** (`login.js`); sessão aleatória em cookie `HttpOnly`, expira em 8 h. O código de 6 dígitos a cada entrada foi **removido em 2026-12-19 a pedido do dono**, que preferiu login simples. Não recoloque sem pedido dele.
- **PBKDF2 tem teto de 100.000 iterações no Cloudflare Workers.** `_auth.js` usava 120.000 e lançava `NotSupportedError` **só em produção** (o runtime local aceita): salvar senha dava "Erro interno" e nenhum cadastro jamais funcionou — por isso `admin_users` ficou vazia de outubro a dezembro sem ninguém notar. Corrigido para 100.000 em 2026-12-19; `verifyPassword` passou a negar (sem quebrar) hashes fora da faixa. Para conferir o teto do ambiente: `https://mcp.maninhocriativos.com.br/saude?iteracoes=N`. Teste que trava isso: `test/password-hash.test.js`.
- Recuperação de senha (`password-reset.js` + `password-reset/confirm.js`): código de 6 dígitos por e-mail, válido 30 min, 5 tentativas; a resposta ao pedido é sempre genérica, para não revelar quem tem conta. Trocar a senha derruba as sessões do painel e revoga tokens e sessões do MCP daquele e-mail.
- Convite de usuário (`POST /api/admin/users`, só o proprietário): cria a conta com `password_hash = 'convite'`, que nunca valida como PBKDF2, e manda o mesmo código por e-mail para a pessoa escolher a própria senha. Ninguém digita senha por ninguém.
- Como o login perdeu o segundo fator, a conta passou a depender do e-mail do dono: é por ele que se recupera a senha.
- Toda rota em `functions/api/admin/**` deve chamar `requireAuth` (`functions/api/admin/_auth.js`). Rota nova de admin sem isso é bug.
- Endpoints públicos (`leads`, `track`, webhook) validam payload, limitam tamanho (`readJson(request, maxBytes)` em `_utils.js`) e usam rate limiting no D1 quando aplicável.
- Validação de entrada com helpers de `functions/api/_utils.js` (`text`, URLs só http/https, cores, inteiros).
- Upload do portfólio vai para o R2.
- **Servidor MCP**: toda rota do Worker `maninho-mcp` que lê ou propõe exige Bearer válido (`authenticateBearer`); a tela de aprovação exige sessão própria. Ferramenta nova que escreva direto no banco é bug — tem de passar pela fila de `mcp_actions` (seção 7.2).

## 7. O que foi construído (histórico resumido)

**Base (commits antigos):** link hub, leads, analytics, autenticação, portfólio com galerias (migrations 0001–0009), CRM de design, clientes, fluxo de caixa com recorrência, recibos em PDF com assinatura.

**Página pública:** transformada em hub comercial, com refinamentos mobile (hero sem cobrir o retrato, hub restrito ao viewport, arte do portfólio sempre visível).

**Trabalho mais recente (migrations 0010–0015, testes em `test/`):**

- **0010 `billing_reminders`** — colunas de cobrança em `cash_transactions` (`payment_url`, `reminder_enabled/_email/_sms/_whatsapp`) e tabela `billing_reminder_deliveries` (única por transação+canal+slot → evita envio duplicado). O Worker `workers/billing-reminders.js` roda por cron em UTC `0 13/17/21 * * *` = **09h, 13h e 17h em Manaus** (slots 1–3), envia lembretes de cobranças `income` pendentes que vencem **hoje** por e-mail (Cloudflare Email), SMS (Twilio) e WhatsApp (Z-API), só para clientes ativos. **Desde 2026-12-25 o Worker lê o `CRM_DB` e pula o cliente com `billing_auto` ligado no CRM** (mesmo telefone, com ou sem o nono dígito, ou mesmo e-mail), para ninguém ser cobrado duas vezes. Se não conseguir ler o CRM, não envia nada. Ele depende da migração `0007` do CRM.
- **0011 `infinitepay_checkout`** — checkout automático **InfinitePay**: ao salvar uma cobrança, `createInfinitePayLink` (`functions/api/_infinitepay.js`) gera o link (`order_nsu` = `maninho-<uuid>`), substituindo o campo manual de link. Webhook público `POST /api/infinitepay/webhook` (`functions/api/infinitepay/webhook.js`) guarda o evento em `infinitepay_webhook_events` e **só marca como pago após confirmar em `payment_check` da InfinitePay e conferir o valor em centavos** (não confie no payload recebido).
- **0012 `client_contacts`** — vários e-mails/telefones por cliente (`client_contacts`), cada um com pessoa responsável obrigatória, um primário; contatos legados migrados. Lógica em `functions/api/admin/clients.js`.
- **0013 `cash_counterparty`** — despesas exigem fornecedor/beneficiário (`counterparty_name`, `counterparty_document`); nunca ligadas a dados de cobrança de cliente.
- **0014 `finance_alerts`** — tabela `finance_alert_deliveries` (alerta "três dias antes", e-mail/WhatsApp). **A tabela existe, mas nenhum código a usa ainda** (ver pendências).
- **0015 `household_expenses`** — `expense_scope` (`business`/`household`): despesas pessoais separadas das da empresa, com aba própria no admin e categorias próprias; receita nunca pode ser `household`. `GET /api/admin/cash-flow?scope=business|household`.
- **0016 `standalone_receipts`** — recibos avulsos podem ser gerados sem cliente cadastrado ou Resend, com nome/documento/endereço informados na hora; o PDF é salvo no R2 e a entrada é registrada no caixa como recebida. O fluxo de cliente + envio por e-mail permanece disponível.
- **0017 `admin_users`** — cadastro de usuários com confirmação por e-mail, aprovação do proprietário, contas desativáveis e perfis `admin`, `editor` e `finance`. O acesso legado por `ADMIN_EMAIL`/`ADMIN_PASSWORD` continua sendo o proprietário e gerencia a aprovação em Perfil.
- **Admin UX** (`public/admin-ux.js`): busca sem acento, botão "Atualizar", estado `aria-busy`, banner de erro de requisição, labels ligados aos campos, login remodelado.
- **Produtos de papelaria** (`public/admin-stationery.js`, `functions/api/admin/stationery.js`, migration `0018`): área protegida no admin para cadastrar materiais, outros custos, custo total, preço de venda, lucro e margem; inclui edição, remoção e busca. A migration **está aplicada no D1 de produção**, mas o código continua apenas local e sem commit — a tela e a API **não estão no ar** (ver pendência 9).
- **Servidor MCP** (`workers/mcp/`, migration `0019`): ver seção 7.2.
- **Painel do assistente e autorização prévia** (migration `0021`): fila e permissões dentro do painel; ver seção 7.2.
- **Login simplificado** (migration `0020`): painel e MCP entram com e-mail e senha; o código por e-mail agora só serve para recuperar senha e para o convite. A `0020` recria `admin_login_challenges` para aceitar `purpose='password-reset'` (o CHECK antigo não deixava, e SQLite não altera CHECK); recriar é seguro porque a tabela só guarda códigos de poucos minutos.
- Testes: `admin`, `billing-reminders`, `cash-flow`, `clients`, `infinitepay`, `mcp`, `mcp-access`, `utils` (60 passando em 2026-12-19).

Estado do banco remoto em 2026-12-19: migrations 0001–0018 **já aplicadas** em produção. A 0019 (MCP) entra junto com o push.

## 7.1 Proposta comercial (Carlos Mota)

- **Cliente: Carlos Mota**, autor do método M.O.T.A. (Mentalidade, Organização, Técnica, Ação). O M.O.T.A. é a primeira metodologia dentro do motor. (Versões antigas da página diziam "Mindora Edu"; foi corrigido.)
- Página estática em `proposta/index.html` (HTML/CSS/JS puros, um arquivo só) com `proposta/_headers` (noindex, nosniff) e `<meta robots noindex>`.
- Projeto Cloudflare Pages **próprio**: `maninho-proposta` (separado do site de links). Deploy manual: `npm run deploy:proposta`. Domínio: `proposta.maninhocriativos.com.br` (CNAME `proposta` → `maninho-proposta.pages.dev`, proxied, já criado; o token do `.env.local` tem DNS Edit).
- **Conteúdo (versão 2, 2026-09-20):** vende o "Sistema Inteligente de Formação Contínua de Líderes" (motor adaptativo, não um LMS). Seções: valor (comparativo), ciclo de 10 etapas, Diagnóstico 360 (simulador interativo), 4 fontes de avaliação + princípios de confiança, gêmeo de desenvolvimento, dois painéis (líder / RH), plataforma e ativos (M.O.T.A. é a primeira metodologia dentro do motor), fases e CTA.
- **Envelope de abertura (premium):** overlay `#gate` com envelope azul-noite, filetes e forro em ouro (SVG), lacre de cera com monograma M (borda orgânica gerada no JS), brilho que percorre o papel, reflexo que segue o mouse, estrelas/poeira dourada. Sequência ao clicar no envelope ou em "Abrir proposta" (movimento **contínuo, sem pausas**: uma única animação WAAPI `letter.animate` com 3 keyframes — repouso → carta fora do envelope → tela cheia; ~3 s até a capa): lacre se rompe com flash de luz → aba abre (3D) → a carta sobe e, sem parar, é puxada até cobrir a tela → o texto da carta some (`is-clearing`) e a capa entra por baixo (sem título duplicado). **Ordem das camadas do envelope** (fundo < aba aberta < carta < bolso da frente): `.env` NÃO usa `transform-style: preserve-3d` (a ordenação 3D ignorava o `z-index` e a aba aberta passava na frente do texto da carta); só a aba tem perspectiva própria (`transform: perspective(1600px) rotateX(..)`), o verso do forro usa `rotateY(180deg)` (com `rotateX` a ponta ficava virada para baixo) e o `z-index` da aba cai de 4 para 1 aos ~90° (≈560 ms, medido). O envelope usa `--ew` que respeita a altura da tela; em telas verticais o texto da carta se ajusta à faixa central visível. A carta tem o mesmo fundo do hero de propósito. Lógica em `<script>` próprio e à prova de falhas (se algo quebrar, a proposta aparece). O envelope aparece **sempre** ao carregar, mesmo com `#seção` (o hash é lido, removido da URL e usado para rolar depois). Pular o envelope (testes/screenshots): `/?direto`. Respeita `prefers-reduced-motion`. Cuidado: animações CSS com `fill-mode: both` anulam classes de opacity; use `animation: none` ao esconder.
- **Desempenho da abertura (medido com CDP, `cdp-perf`: rAF gaps em tempo real):** antes 3–4 quadros >50 ms (pico 117 ms); depois 0 quadros >50 ms. Regras que mantêm isso: (1) só `transform`/`opacity` animam (nada de `filter`, `backdrop-filter`, `mask`, `left`); (2) a carta é desenhada já no tamanho que cobre a tela e só é *reduzida* (nunca ampliada → nunca borra nem re-rasteriza); (3) elementos que começam invisíveis e entram na abertura ficam com `opacity: .01` + `will-change` para serem pintados antes; (4) o trabalho pesado (`reveal()`) roda quando a carta está estática cobrindo a tela e é dividido em quadros diferentes; (5) animações decorativas e da capa ficam pausadas enquanto o gate está ativo (`html.locked`); (6) paralaxe usa `transform` direto por elemento (`_s` + `paint()`), leituras e escritas em fases separadas, sem variáveis CSS herdadas (evita recálculo de estilo em cascata).
- **Efeitos "wow" (inspirados no site tryfit.com.br, reimplementados do zero):** (1) **ciclo de 10 etapas como jornada horizontal fixada** (`#ciclo.pin-on`: a seção fica `position: sticky` e a rolagem vertical desloca o trilho; JS mede o trilho e dá altura ao `#cyclePin`; só ≥1000px, altura ≥620px e sem reduced-motion — senão vira grade; `overflow: clip` na seção porque `overflow: hidden` quebra o sticky); (2) **títulos** (`.sec-h2`, `.final-title`) sobem palavra por palavra de máscaras; (3) **manifesto** (`#manifesto`, sticky) cujas palavras acendem conforme a rolagem; (4) faixa **"em números"** com contagem (`data-count`); (5) barra de **progresso** dourada no topo, nav que esconde ao descer, **índice de capítulos** lateral (≥1200px); (6) só com mouse (`pointer: fine`): **cursor** dourado (ponto + anel, ponto vira círculo `mix-blend-mode: difference` sobre links), **botões magnéticos** e **cards com luz** (`.glow`, `--mx/--my`); (7) bloco "como começamos" no final. Toda a rolagem passa por um único `tick()` por quadro (leituras primeiro, escritas depois). Rolagem completa medida: 0 quadros >25 ms.
- **Paralaxe (forte):** atributos `data-speed` (vertical), `data-speedx` (horizontal), `data-rot` (rotação) e `data-depth` (mouse). Camadas: grade/brilhos/rede de nós na capa, numerais grandes e formas (`.shape` orb/ring/sq/dot) em cada seção, duas faixas de texto que deslizam na horizontal (`.band`), fade do conteúdo da capa e cards em grade com velocidades alternadas (`stagger()`, só a partir de 1000px). O efeito de aparecer ao rolar (`.reveal`) usa a propriedade CSS `translate` (não `transform`) justamente para não anular a paralaxe, e uma varredura por `getBoundingClientRect` (não IntersectionObserver). Efeitos de hover usam `translate` pelo mesmo motivo.
- Simulador (seção 03, cabeçalho centralizado): 9 competências (M, O, T, A + Comunicação, Feedback, Delegação, Decisão, Desenvolvimento de pessoas) em sliders; o resultado é um **radar SVG** (`renderRadar`, fontes maiores no celular) com as 3 menores como prioridades; a menor gera a microtrilha em 6 cards (teoria, simulação, prática real, acompanhamento, avaliação, reavaliação). Valores e painéis são **ilustrativos** e a página avisa.
- Botão final abre o WhatsApp da Maninho com mensagem pronta.
- **Não inventar** preço, prazo ou métricas: a página diz que escopo, cronograma e investimento são definidos com o cliente. Ainda não há seção de investimento.
- Teste local: servir a pasta `proposta/` em http e abrir no Chrome; em screenshots headless use iframes (hash direto) e desative as transições, pois o fade não completa sob virtual-time.

## 7.2 Servidor MCP (`maninho-mcp`)

Worker **separado** do site, em `workers/mcp/`, que abre o sistema para um assistente de IA (ChatGPT, Claude, etc.) por MCP. Deploy independente: `npm run deploy:mcp` (config `wrangler.mcp.jsonc`). O CI **não** publica este Worker. Domínio: `mcp.maninhocriativos.com.br`; o endereço a colar no cliente é `https://mcp.maninhocriativos.com.br/mcp`.

Foi feito em Worker próprio de propósito: assim publicar o MCP nunca mexe no site nem no painel.

**Regra central: o assistente faz, mas sempre pergunta antes.** Toda ferramenta que alteraria algo se chama `propor_*` ou `crm_propor_*` e só grava uma linha em `mcp_actions`. Ele mostra a prévia, pergunta "Posso executar?" e, com o sim do dono **na conversa**, chama `aprovar_acao`, que guarda a fala dele em `mcp_audit` (pedido do dono em 2026-12-25). A mesma fila aparece em **`crm.maninhocriativos.com.br/claude`**. Código e publicação (`sensivel`) só são aprovados na tela. Os executores moram em `approvals.js`, `crm.js` e `crm-escrita.js`; nunca escreva direto do handler de uma `propor_*`: os testes quebram de propósito. `approveAndRun` reserva a ação antes de executar, para a conversa e a tela não executarem a mesma duas vezes.

**Permissões** (CRM → Assistente Claude → Permissões, `permissoes.js`): cada ação fica em *desligado*, *pedir* (padrão) ou *direto* (`mcp_tool_policy`), e cada grupo de consulta, ligado ou desligado. O que está desligado mora em `mcp_tool_blocked` (migração `0030`): some de `tools/list`, é recusado na chamada e fecha a tabela na pesquisa livre. No *direto*, `registrar()` chama `approveAndRun(..., { previamenteAutorizada: true })`, e a ação fica com `auto_executed = 1`. Cobrança nova que já leva mensagem pede as duas permissões, a de criar e a de enviar. Ação nova precisa entrar em `ACOES` e `EXECUTORS`, com as mesmas chaves, e a ferramenta precisa do campo `acao`; consulta nova sem grupo em `LEITURAS` ganha a própria chave na tela.

**Dois bancos (desde 2026-12-25).** O Worker e o painel têm também o binding `CRM_DB` (`maninhos-gestor-db`, do repositório `maninhos-gestor`). As ferramentas `crm_*` (`workers/mcp/crm.js`) leem o CRM: cobranças, clientes, recibos, resumo financeiro, esquema e consulta. As demais ferramentas de dados são do banco do site.

- No CRM o valor é em **reais** (`transactions.amount`), o id é texto e a situação é pendente, atrasado, pago ou cancelado. "Pendentes" na ferramenta é tudo em aberto, inclusive o vencido.
- `crm_listar_orcamentos` lê `leads` do banco do **site**: é de lá que a tela Orçamentos do CRM também lê.
- `crm_consultar_banco` só aceita as tabelas de `TABELAS_LIBERADAS`. Tabela nova no CRM nasce bloqueada; só libere se não tiver senha, token nem conversa.
- **O CRM é o centro.** `crm-escrita.js` cria, altera e cancela despesas e cobranças, dá baixa, gera a próxima recorrência, cria categorias, cadastra cliente, emite recibo (`crm_propor_recibo`, com a assinatura salva no CRM e envio na hora ou agendado), atualiza orçamento, cobra, manda recado e recibo pelo WhatsApp e ajusta os lembretes. As ferramentas `propor_*` do site ficaram para quando o dono disser que é no painel antigo.
- **As contas do mês** (`financas.js`) são cópia de `packages/shared/financas.ts` do CRM, sem os tipos, para `crm_resumo_financeiro` bater com a tela Início. Mudou lá? Gere de novo aqui.
- **Cobrança automática:** quem cria a mensalidade, lembra e dá baixa é o CRM. Aqui há `crm_listar_lembretes`, `crm_listar_atrasados` (com multa e juros) e `crm_propor_cobranca_automatica` (liga ou desliga por cliente, ação `crm.cobranca.automatica`), em `crm-cobranca.js`. `cobranca.js` é cópia de `packages/shared/cobranca.ts` do CRM.
- O Worker **nunca envia WhatsApp**: grava em `whatsapp_schedule`, e o CRM envia, troca `{link}` e `{valor}` e desiste se já estiver pago. As baixas não avisam o cliente. Se o registro mudou depois da proposta, a execução falha em vez de gravar por cima.
- As migrations do CRM ficam no repositório dele. Mudou coluna de `transactions`, `clients` ou `receipts` lá? Confira `crm.js` aqui. Testes: `test/mcp-crm.test.js`.

**A tela e o login ficam no CRM.** Ele chama este Worker por service binding (`ASSISTENTE`, classe `Painel` em `index.js`, funções em `painel.js`), que não tem endereço público. `/oauth/authorize` só confere o pedido e manda para `crm…/conectar`; o CRM faz o login e devolve a decisão. `public/mcp.html` e `/aprovacoes` só redirecionam. As APIs antigas do painel (`mcp-actions.js`, `mcp-policy.js`, `mcp-access.js`) continuam e importam os mesmos executores. **Publique o Worker antes do CRM.** Para testar os dois juntos, use a mesma versão do wrangler nos dois, senão o binding dá "Network connection lost".

Arquivos:

| Arquivo | Papel |
|---|---|
| `index.js` | roteador, CORS e cabeçalhos de segurança |
| `oauth.js` | OAuth 2.1: descoberta, registro dinâmico, PKCE S256; o login é no CRM |
| `mcp.js` | protocolo MCP (JSON-RPC): `initialize`, `tools/list`, `tools/call` |
| `tools-read.js` | ferramentas de leitura do site (executam na hora) |
| `tools-write.js` | ferramentas de proposta, `aprovar_acao` e `recusar_acao` |
| `approvals.js` | fila e executores — o único lugar que escreve de verdade |
| `painel.js` | o que a tela do CRM pode pedir: estado, decidir, permissões e conexão |
| `crm.js` | leitura do CRM e baixas |
| `crm-escrita.js` | as outras mudanças no CRM: prévia e executor de cada uma |
| `_shared.js` | validadores, hashes, formatação em BRL, auditoria |
| `ui.js` | estilo e casca das telas do Worker |

A rota `GET /saude?iteracoes=N` mede, no ambiente real, se o runtime aceita derivar PBKDF2 com N iterações. Foi o que revelou o teto de 100.000 do Workers.

A verificação de senha vem de `functions/api/admin/_auth.js` (uma fonte só para o PBKDF2). Tokens: acesso 8 h, renovação 30 dias, guardados como hash. O `issuer` vem de `PUBLIC_MCP_URL`, não do cabeçalho `Host`.

**Senha: a mesma do CRM e do painel** (seção 7.10), conferida na tela de login do CRM. O Worker não recebe senha.

Foi feito assim depois que o `ADMIN_PASSWORD` copiado no `.env.local` ficou desatualizado e derrubou a primeira tentativa de conexão. **O secret `ADMIN_PASSWORD` foi removido do Worker de propósito**: sem ele o Worker só aceita contas de `admin_users`, e nenhuma senha antiga fica pendurada. Não recoloque esse secret.

Como a conta criada usa o mesmo e-mail do `ADMIN_EMAIL`, essa senha **também passa a valer no login do painel** (o `login.js` cai no caminho de `admin_users`), sem tirar a senha antiga do Pages. Note que `requireOwner` só reconhece a sessão legada (`user_id` nulo): logado pela conta nova, a aba de gerenciar usuários recusa.

**Secrets do próprio Worker** (`npx wrangler secret put NOME --config wrangler.mcp.jsonc`, ou `npm run mcp:secrets`): `ADMIN_EMAIL`, `RESEND_API_KEY`, `RESEND_FROM_EMAIL`, `GH_TOKEN` (ler o repo e commitar), `CF_API_TOKEN` (disparar deploy e ler status). `PUBLIC_MCP_URL` e `CF_ACCOUNT_ID` são vars públicas no `wrangler.mcp.jsonc`.

Use `npm run mcp:secrets` em vez de `source .env.local`: o shell remove aspas e expande `$`, e já gravou senha errada uma vez. O script lê o arquivo literalmente e passa `--env-file` vazio, para o wrangler não transformar o `.env.local` em vars públicas no deploy.

Migration `0019_mcp_server.sql`: `mcp_oauth_clients`, `mcp_oauth_codes`, `mcp_oauth_tokens`, `mcp_login_challenges`, `mcp_actions`, `mcp_audit`, `mcp_sessions`. A tabela `mcp_login_challenges` ficou sem uso quando o código por e-mail saiu do OAuth; está mantida para não quebrar a migration.

Só administrador do CRM autoriza a conexão, e o código sai depois do clique em Autorizar.

Limites já embutidos: `consultar_banco` aceita só `SELECT`/`WITH` (sem `;`, sem comandos de escrita) e corta em 200 linhas; `propor_alteracao_codigo` recusa `.github/workflows`, `.env`, `wrangler.*` e qualquer `..`; propostas expiram em 72 h; tudo fica em `mcp_audit`.

Como testar: `node --test test/mcp.test.js` (sem rede) e, para o ponta a ponta, subir `node node_modules/wrangler/bin/wrangler.js dev --config wrangler.mcp.jsonc --local --port 8799 --var PUBLIC_MCP_URL:http://127.0.0.1:8799`. Para não disparar e-mail de verdade no teste, injete o token direto na tabela `mcp_oauth_tokens` do D1 local em vez de passar pelo fluxo do código por e-mail.

## 7.8 Site principal (`www.maninhocriativos.com.br`)

Projeto Pages **próprio** (`maninho-criativos`), em `site/`: `site/public` (HTML/CSS/JS puros) e `site/functions/_middleware.js` (leva o domínio sem www para o www, 301, mantendo caminho e parâmetros). Deploy: `npm run deploy:site`; o CI **não** publica. Criado em 2026-12-25 a partir do Figma "Maninho-criativos" (arquivo `uIjv0jSTW6M8zpieALoqof`).

- **`1rem = 10px do design`.** O tamanho da raiz acompanha a largura da tela em cada faixa (celular 390, tablet 768, notebook 1280, desktop 1440), então as medidas no CSS são as do Figma. Mudou o design? Altere as variáveis da faixa no topo do `style.css`. Texto fora dessa escala (janela do vídeo, 404) usa px.
- **Não apague `site/wrangler.toml`**: sem ele o wrangler sobe até a raiz e usa a configuração do site de links.
- **Vídeo:** ainda não existe. A capa abre uma janela avisando que está em produção. Para ligar, ponha o caminho em `data-video` no `index.html` (a CSP só aceita arquivo do próprio site; YouTube/Vimeo exigem ajustar `_headers` e `script.js`).
- CSS e JS são referenciados com `?v=N`; imagens em `/assets` ficam 7 dias em cache, então imagem trocada precisa de nome novo.
- O `.pages.dev` sai com `noindex`; o www é o endereço indexável.

## 7.9 Página de links (`links.maninhocriativos.com.br`)

Refeita em 2026-12-25 a partir da página "Links" do mesmo Figma do site principal. Arquivos: `public/index.html`, `style.css`, `animacoes.js`, `formulario.*`, `public/assets/links` e `public/assets/fontes`. Vai ao ar pelo push na `main`.

- **`1rem = 10px do design`**, como no site principal; as medidas de cada faixa ficam nas variáveis do topo do `style.css`.
- **Links e redes são fixos no HTML.** As abas "Links" e "Perfil" do painel não alteram mais esta página.
- **Cartões:** site, portfólio, orçamento, CRM, ensaios e Manitinha, alternando o lado com a classe `esq`. Arte 990x660 com fundo preto, que some na mistura `screen`.
- **Ensaios:** a galeria de 48 fotos saiu da página e virou `public/ensaios.html`; `/#ensaio` redireciona para lá.
- **Formulário "Conte sua ideia":** qualquer botão com `data-abrir` (origem) e `data-servico` abre a janela criada por `formulario.js` + `formulario.css` (+ `telefone.js`). O **mesmo** formulário vale para a página de links, o portfólio e o site principal: o www carrega esses arquivos de `links.` e envia para lá (CORS em `leads.js`, CSP em `site/public/_headers`). Mudou um deles? Aumente o `?v=` nos quatro HTML. Não abre WhatsApp nem mostra o telefone da equipe.
- **`POST /api/leads`**: a página de links manda `request_id` e **todos** os campos são obrigatórios e conferidos no servidor (nome e sobrenome, telefone, e-mail, Instagram, faixa de orçamento e mensagem); a recusa volta com `field`. Telefone só brasileiro, com DDD existente, sem números repetidos ou em sequência; e-mail tem o domínio conferido no DNS (se a consulta falhar, passa). Repetir o `request_id` atualiza a linha. Sem `request_id` nada entra.
- As faixas de orçamento existem em dois lugares, com o mesmo texto: `BUDGETS` em `functions/api/leads.js` e `faixas` em `public/formulario.js` (há teste). Máscara e regra do telefone na tela: `public/telefone.js`.
- **Animações:** fim do `style.css` + `public/animacoes.js`. Só `transform`, `translate`, `scale` e `opacity`; pausam fora da tela e somem com `prefers-reduced-motion`.
- Testes: `test/leads.test.js`.
- **CRM (Gestor Maninhos, `crm.`):** repositório próprio em `D:/crm_gestão_maninhos/maninhos-gestor`. A tela **Pedidos** lê e atualiza a mesma tabela `leads` pela binding D1 `LINKS_DB`, sem cópia; mudar colunas de `leads` afeta o CRM. "Cadastrar como cliente" reaproveita o cliente com o mesmo telefone. Publicada em 2026-12-25.

## 7.10 Senha única, logotipo e tema do CRM

- **Senha única:** a conta de `admin_users` vale no painel, no CRM, no Hub e no MCP. A senha antiga do proprietário (`ADMIN_PASSWORD`) existe só no painel; Hub, MCP e CRM **perguntam ao login do painel** (`functions/api/admin/_senha-painel.js`; no CRM, `functions/api/_lib/conta.ts`) em vez de guardar cópia.
- **A senha que o CRM guarda (`users`) entra só no CRM, de propósito.** Até 2026-12-25 a tela "redefinir senha" do CRM trocava a senha de qualquer conta só com o e-mail; levar essa senha para os outros sistemas espalharia uma possível invasão. Ela deixa de valer quando a pessoa redefine a senha no painel (`admin_users.senha_redefinida_em`, migração `0029`).
- **Recuperação:** uma só, no CRM (`crm…/redefinir-senha`), por **link** no e-mail, sem código. O link troca a senha no CRM e em `admin_users` e derruba sessões do painel e do MCP. `login.html` ("Esqueci minha senha" e `?recuperar`) só leva para lá. As rotas `password-reset*` com código continuam para o convite do painel.
- Quem está ativo no painel e entra no CRM pela primeira vez ganha conta lá. O login do CRM usa a tabela `rate_limits` do painel (10 tentativas em 15 min).
- **Logotipo:** `public/assets/logo.svg` (letras brancas, em curvas, sem depender de fonte). Há cópias em `hub/public/logo.svg`, no CRM (`apps/web/public/logo.svg` e `logo-azul.svg` para fundo claro) e embutida em `workers/mcp/ui.js` (a CSP de lá não carrega imagem). Trocou um? Troque todos.
- **Tema do CRM:** cores em variáveis no `globals.css` (`:root` claro, `.dark` escuro); a escolha fica em `localStorage.tema`. `text-ink` é texto e `bg-ink` é o azul da marca; `bg-white` é a superfície do tema. O recibo (`#recibo-doc`) usa cores próprias e continua branco para imprimir.

## 7.11 Página da Manitinha (`manitinha.maninhocriativos.com.br`)

Projeto Pages **próprio** (`maninho-manitinha`), em `manitinha/`, no mesmo modelo do site principal. Deploy: `npm run deploy:manitinha`; o CI **não** publica. Criada em 2026-12-25 a partir da página "Manitinha • Campanhas e mascotes 3D" do Figma. Guia em `manitinha/README.md`.

- **Quatro formulários** (contratar, mascote, prompts e dúvida), com nome, telefone, Instagram e mensagem. Vão para `POST /api/leads`; só pedidos vindos deste endereço dispensam e-mail e orçamento. No CRM a origem aparece como "Manitinha: ...". Nenhum botão abre o WhatsApp (orientação do design).
- Pedido aberto a partir de um ensaio leva a campanha e a foto no começo da mensagem.
- **`--ab-x` e outras medidas usadas em `calc()` precisam de unidade** (`0rem`, não `0`): sem ela a conta inteira é ignorada.
- **Animações:** fim do `style.css` + `animacoes.js` (entrada, cartões que inclinam, corações no celular, pose que muda ao clicar no mascote). Só transformações e opacidade; pausam fora da tela e somem com `prefers-reduced-motion`. `overflow:hidden` na foto da abertura é necessário para o movimento do mouse.
- **O Lovable saiu do domínio em 2026-12-25**, a pedido do dono: `prompts.` e `portfolio.` não existem mais. Não recriar. O portfólio oficial é `links.maninhocriativos.com.br/portfolio.html`.

## 7.12 Links da Manitinha (`linksmanitinha.maninhocriativos.com.br`)

Projeto Pages **próprio** (`maninho-manitinha-links`), em `manitinha-links/`. Deploy: `npm run deploy:manitinha-links`; o CI **não** publica. Refeita em 2026-12-26 a partir da página "Manitinha • Links" do Figma "Maninho-criativos". Guia em `manitinha-links/README.md`.

- Capa, cartões de contato (contratar, campanhas, mascote, prompts, Instagram e Maninho), oito campanhas com galeria de três fotos e chamada final.
- **Tem formulários próprios** (contratar, mascote e prompts), iguais aos da seção 7.11 e enviados para a mesma `POST /api/leads`. A API aceita os dois endereços da Manitinha (`MANITINHA` em `functions/api/leads.js`). Mudou o formulário ou a galeria em uma página? Mude na outra.
- As fotos das campanhas são cópias das de `manitinha/public/assets/imagens`.
- **Capa:** `capa-3.webp` é o recorte enviado pelo dono em 2026-12-26, sem retoque. `oi.webp` é a mesma imagem, de corpo inteiro, em "Oi, sou a Manitinha". A máscara do Figma deixava sobra azul em volta do cabelo: não volte a usar.
- **Movimento:** a entrada espera a foto (classe `espera`) e vem em camadas. A paralaxe da rolagem usa `transform`; a entrada e o mouse usam `translate`, para não brigarem.
- Captura longa do Chrome sem tela esconde a frase à direita da capa; no navegador ela aparece. Confira com captura da janela visível.

## 7.13 Portfólio (`links.maninhocriativos.com.br/portfolio.html`)

Refeito em 2026-12-26 a partir da página "Portfólio" do mesmo Figma. Arquivos: `public/portfolio.html|css|js` e `public/assets/portfolio`. Vai ao ar pelo push na `main`.

- **O conteúdo é fixo no HTML.** A aba de portfólio do painel (D1 e R2) não altera mais esta página.
- Cinco guias (sites, mascotes, ensaios, criativos e CRM), que abrem também pelo endereço, como `/portfolio#crm`. As galerias usam um só `<dialog>`.
- As fotos de ensaio são as mesmas de `/ensaio/foto-N.webp`. Em Criativos, `arte-N-g.webp` é a versão grande de `arte-N.webp`.
- **Foto da capa:** `thiago-e-ane.webp`, enviada pelo dono em 2026-12-26; ele recusou a do Figma porque deformava os rostos. Não recorte nem retoque: as bordas só dissolvem no fundo por máscara no CSS (`.casal`).
- O orçamento usa o formulário comum da seção 7.9.

## 8. Pendências / dívidas conhecidas

1. **Alertas de 3 dias antes** (`finance_alert_deliveries`): schema pronto, lógica de envio **não implementada** no Worker.
2. **Webhook InfinitePay é público e grava a cada chamada** — considerar rate limit. Reenvio do mesmo `transaction_nsu` volta o evento a `received` e reprocessa; ideal ignorar quando a cobrança já está `paid`.
3. O CI não executa `npm test` — vale adicionar um passo.
4. O Worker `maninho-cobrancas` foi publicado pela primeira vez em 2026-09-20 (antes disso nunca existiu na conta). Deploy é manual (`npm run deploy:billing`), com `workers_dev`/`preview_urls` desativados (só cron, sem URL pública). Precisa dos secrets Twilio/Z-API **no próprio Worker** (`npx wrangler secret put NOME --config wrangler.billing.jsonc`); sem eles, SMS/WhatsApp falham com erro registrado (e-mail funciona via binding). O token em `.env.local` precisa de Workers Scripts: Edit.
5. Lixo versionado na raiz: `CRM THIAGO.zip`, `design_handoff_crm_thiago/` (referência de design do CRM) e vários scripts de conversão de imagem (`*.py`, `convert-*.mjs`). Não remover sem confirmar com o dono.
6. `SISTEMA.md` é de 2026-05-31 e está parcialmente desatualizado (arquitetura pré-CRM).

7. **Proposta Carlos Mota — pendências:** (a) falta a seção de **investimento, valores e prazos** (não inventar: pedir os pacotes ao dono); (b) o logotipo do menu foi trocado de "MINDORA" para "CARLOS MOTA" — confirmar se "Mindora" é uma marca real dele; (c) o botão final abre o WhatsApp da Maninho (+55 92 98609-6874) com mensagem pronta; (d) percentuais do simulador/painéis são **ilustrativos** e a página avisa; (e) nunca reintroduzir "5x mais escala"/"3 meses" (sem base); (f) checar sempre em navegador real depois de mexer no envelope (ver "Como testar" abaixo).
8. **Token do Cloudflare** em `.env.local` (Pages, D1, Workers Scripts, DNS Edit, e-mail). O `GH_TOKEN` também fica lá; o push do Git só funciona injetando esse token (o Credential Manager do Windows tem uma credencial sem escrita). Nunca imprimir valores.

9. **Produtos de papelaria — implementada, NÃO publicada.** Em 2026-12-19 se conferiu em produção: `/api/admin/stationery` devolve o `index.html` (rota inexistente) em vez de `401`, e `admin-stationery.js` não existe no servidor. A migration `0018` **está** aplicada no D1 remoto (as tabelas existem), mas `functions/api/admin/stationery.js`, `public/admin-stationery.js` e `migrations/0018_stationery_products.sql` seguem **untracked** no git, e o último deploy do Pages é o commit `7f11ed1`, que não os contém. Uma versão anterior deste arquivo dizia que tudo estava publicado: estava errado. Para pôr no ar basta commitar os três arquivos e dar push; decidir isso com o dono, porque `public/admin.js`, `admin.css`, `admin.html` e `admin-ux.js` também estão modificados sem commit e entrariam junto.
10. **Servidor MCP**: depois do primeiro deploy, confirmar que o domínio `mcp.maninhocriativos.com.br` foi criado e que os secrets do Worker estão postos (seção 7.2) — sem `GH_TOKEN` as ferramentas de código falham, sem `CF_API_TOKEN` o `status_sistema` não lista deploys e `propor_deploy` não executa. A fila de aprovação usa só e-mail + senha (sem código por e-mail), ao contrário do painel: quem já tem a senha também entra no admin, então isso não abre superfície nova, mas vale rever se houver mais gente com acesso.
11. **`origin/main` andou por fora desta máquina**: os commits `4097e1a`, `fc21500` e `082d00a` (16/10) criaram `149-codigos-virais/` e `150-codigos-virais/` na raiz do repositório. Não estão no clone local e não conflitam com o trabalho em andamento; faça `git pull` antes de novos commits.

## 8.1 Como testar a proposta (aprendizados de 2026-09-20)

- Servir a pasta `proposta/` com um servidor http simples e abrir no Chrome. `/?direto` pula o envelope.
- **Screenshots headless com `--virtual-time-budget` enganam** (transições/animações não acompanham os timers). Para ver a animação de verdade, use o **Chrome DevTools Protocol** por WebSocket a partir do Node (`--remote-debugging-port`, `Page.captureScreenshot` a cada ~100 ms após o clique). Foi assim que se descobriu a aba do envelope passando na frente da carta.
- **Desempenho:** medir gaps de `requestAnimationFrame` em tempo real (via CDP `Runtime.evaluate`, `awaitPromise`), tanto na abertura do envelope quanto rolando a página inteira. Metas atuais: 0 quadros >50 ms; rolagem completa 0 quadros >25 ms.
- Cuidados que já morderam: `overflow:hidden` em ancestor quebra `position:sticky`; `fill-mode: both` em animação anula classe de opacity; `preserve-3d` ignora `z-index`; `transform` e a propriedade CSS `translate` são independentes (usar `translate` para reveal/hover para não brigar com paralaxe); em heredoc do shell, barras invertidas e aspas somem — para patches grandes gravar um arquivo `.js` e executar.

## 9. Convenções para agentes

- Peça confirmação antes de ações irreversíveis ou externas (migrations remotas manuais, deploy, apagar dados, envio de mensagens reais a clientes).
- Nunca commite segredos nem rode SMS/WhatsApp/e-mail reais em testes; os testes usam stubs.
- Mantenha o padrão do código existente (SQL inline com `?` bindings, `json()` para respostas, erros em pt-BR).
- Ao terminar uma mudança relevante, atualize a seção 7/8 deste arquivo.
- **Este arquivo é a memória do projeto:** leia antes de começar e atualize na mesma tarefa em que algo mudar. `.claude/settings.json` cobra isso ao terminar (`scripts/memoria-check.mjs` compara a data dos arquivos com a da memória).
- **O CRM tem memória própria:** `MEMORIA.md` em `D:/crm_gestão_maninhos/maninhos-gestor`, carregada ao iniciar a sessão. Mudou o CRM? Atualize lá, com um commit para cada mudança.
- **Este repositório é público.** Nada de senhas, dados de clientes ou falhas ainda abertas.
