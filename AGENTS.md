# AGENTS.md — Memória do projeto para agentes de IA

Leia este arquivo inteiro antes de mexer no código. Ele resume o que existe, como rodar, como publicar e o que ainda está pendente.
Detalhes históricos do sistema (versão inicial, tabelas antigas) estão em [SISTEMA.md](SISTEMA.md). Se algo aqui conflitar com o código, **o código vale mais**: corrija este arquivo.

_Última atualização: 2026-12-30. Manitinha com memória de vários dias e tela Evolução (7.2). Antes: Hub redesenhado, mídia no Direct, stories, reels e comentários publicados (7.2 e 7.3); perfis reautorizados e chave de comentários ligada em 2026-12-29. Continuidade da conversa e abas do Hub publicadas. Contexto da Manitinha e resposta da equipe pelo Hub publicados (7.2). Estado: **a Manitinha vê e publica no Instagram e lê o Google Drive do dono** (seção 7.2); falta provar o Direct e o Drive em conversa real. Antes: **Manitinha e Secretária no ar, atendendo as conversas individuais** (seção 7.2); **portfólio novo, em página única** (seção 7.13). Em 2026-12-26: **etapa do cliente**, **recibo automático ao confirmar o pagamento** (nasce DESLIGADO, em Configurações → Mensagens) e a tela **O que deu errado** publicados — migração `0014` aplicada no D1 remoto do CRM, Pages `maninhos-gestor` e Worker `maninho-mcp` republicados. Antes, no mesmo dia: caixa do WhatsApp no conector, checkout da InfinitePay sem a etapa de endereço (migração `0010`), telefone de qualquer país, e no chat as correções de imagem, compositor, arquivadas, prévia de link, registro de erros e foto do cliente. Falta o dono trocar a foto do perfil na InfinitePay (pendência 13)._

_Anterior: 2026-12-24. Estado: recibos avulsos e cadastro de usuários/migração 0017 publicados; **produtos de papelaria com a migração 0018 aplicada no banco mas o código ainda NÃO publicado** (ver pendência 9); servidor MCP (`maninho-mcp`) implementado e testado; **Maninho Hub no ar em `maninhohub.maninhocriativos.com.br` (Pages `maninho-hub`, migração 0022 aplicada no D1 remoto), mas o código ainda NÃO está commitado** (ver seção 7.3 e pendência 12). Site de links + admin no Pages `maninho-criativos-links`, Worker `maninho-cobrancas` no ar, proposta em `proposta.maninhocriativos.com.br` (Pages `maninho-proposta`)._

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
npm run deploy:mcp          # deploy do Worker do servidor MCP (NÃO é feito pelo CI; usa --env-file .env.vazio, ver 7.2)
npm run dev:hub             # Maninho Hub local (scripts/hub-dev.mjs) em 127.0.0.1:8788
npm run db:migrate:hub      # migrations no D1 local DO HUB (hub/.wrangler/state)
npm run deploy:hub          # deploy do Pages maninho-hub (NÃO é feito pelo CI)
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
- **O que deu errado (desde 2026-12-26).** `crm_listar_erros` (permissão `ler.crm.erros`) lê a tabela `erros` do CRM já traduzida: o que a falha quer dizer e o próximo passo, além da mensagem crua. A tradução é `explicacao-erro.js`, cópia de `packages/shared/explicacaoDeErro.ts` do CRM. **A tabela `erros` NÃO entra em `TABELAS_LIBERADAS`**: ela só sai por essa ferramenta, para a resposta nunca ser um despejo de pilhas. O que não casa com nenhum padrão vem como "Erro ainda sem explicação", e a resposta diz, com todas as letras, para não chutar a causa.

- **Etapa do cliente (desde 2026-12-26).** `crm_propor_etapa` (ação `crm.cliente.etapa`) muda em que pé está a relação com um cliente: novo, em negociação, aguardando pagamento, pagamento feito, em produção, concluído, pausado. A lista mora em `etiquetas.js`, cópia de `packages/shared/etiquetas.ts` do CRM (como `telefone.js`, `cobranca.js` e `financas.js`) — mudou lá, gere de novo aqui. `lerEtiqueta` aceita a chave **ou** o rótulo, com ou sem acento, porque o pedido chega em palavras; o que não está na lista é recusado com a lista inteira, nunca vira etapa nova. É **uma** etapa por cliente, não várias: ela troca com o tempo. Mudar a etapa **não avisa o cliente** — para isso é `crm_propor_mensagem`, e são duas permissões. O executor usa `WHERE etiqueta IS ?` com o valor de antes: se alguém mudou pela tela depois da proposta, falha em vez de gravar por cima. `crm_listar_clientes` mostra a coluna Etapa e aceita `etapa` como filtro.

- **Caixa do WhatsApp (desde 2026-12-26).** `crm_listar_conversas` e `crm_ler_conversa` abrem a tela WhatsApp do CRM: quem falou, a última mensagem, não lidas e o histórico de um número, com anexo marcado (`[imagem]`, `[áudio]`…) e situação de entrega. `crm_propor_resposta` responde uma conversa **pelo telefone**, então vale para quem ainda não é cliente — diferente de `crm_propor_mensagem`, que exige `cliente_id`. As conversas ligam-se ao cliente pelos **últimos 8 dígitos** do telefone (é a única parte que não muda com DDI e nono dígito). `whatsapp_chats` e `whatsapp_messages` **seguem em `SEMPRE_BLOQUEADAS`**: conversa não sai pela pesquisa livre, só por essas ferramentas, que o dono desliga juntas em "Ver conversas do WhatsApp" (`ler.crm.conversas`). A resposta não sai do Worker: entra em `whatsapp_schedule` como qualquer outra, e quem envia é o CRM.
- **Cobrança automática:** quem cria a mensalidade, lembra e dá baixa é o CRM. Aqui há `crm_listar_lembretes`, `crm_listar_atrasados` (com multa e juros) e `crm_propor_cobranca_automatica` (liga ou desliga por cliente, ação `crm.cobranca.automatica`), em `crm-cobranca.js`. `cobranca.js` é cópia de `packages/shared/cobranca.ts` do CRM.
- O Worker **nunca envia WhatsApp**: grava em `whatsapp_schedule`, e o CRM envia, troca `{link}` e `{valor}` e desiste se já estiver pago. As baixas não avisam o cliente. Se o registro mudou depois da proposta, a execução falha em vez de gravar por cima.
- As migrations do CRM ficam no repositório dele. Mudou coluna de `transactions`, `clients` ou `receipts` lá? Confira `crm.js` aqui. Testes: `test/mcp-crm.test.js`.

- **Porta da Manitinha (2026-12-27, publicada).** `/manitinha/mcp` (`manitinha.js`) tem `manitinha_ler_pedido` e `manitinha_responder` (e as do dono, abaixo), para a rotina que responde o WhatsApp sozinha. **É separada de propósito:** a rotina lê mensagem de desconhecido e age sem aprovação, então em pedido de cliente não pode alcançar clientes, financeiro nem `aprovar_acao`. Não junte as duas ferramentas ao conector principal. O escopo `manitinha` só vale nessa porta, e o token do conector principal não vale nela (`escopoDe` em `oauth.js`). A ferramenta só grava o texto em `manitinha_pedidos` (migração `0016` do CRM); quem confere e envia é o CRM, e o destinatário vem do pedido. Testes: `test/mcp-manitinha.test.js`.
  - **Desde 2026-12-27 (publicado):** `manitinha_ler_pedido` entrega 40 mensagens com citação, áudio, documento e link já em texto (tabela `manitinha_leituras`, migração `0017` do CRM) e até 4 fotos como imagem, lidas do R2 do CRM (binding `CRM_ARQUIVOS`, só com a chave da conversa do pedido). `manitinha_responder` avisa o CRM (`CRM_URL`) só com o id, para enviar na hora. Ordem: migração, este Worker, CRM.
  - **Secretária (2026-12-27, publicada):** o pedido diz `quem_escreve` (cliente ou thiago) e, para o dono, traz a `agenda`. `manitinha_responder` aceita `resumo`, `prazo`, `urgente`, `agenda` e `concluir`; o Worker só guarda isso em `manitinha_pedidos.anotacoes` (migração `0018` do CRM). Quem decide se vira compromisso ou só sugestão é o CRM, pelo número, nunca pelo texto.
  - **Pedidos do dono pelo WhatsApp (2026-12-27, `manitinha-dono.js`):** `manitinha_consultar`, `manitinha_preparar` e `manitinha_decidir` só respondem se o pedido estiver aberto e com `do_dono = 1`, decidido pelo CRM. As listas são fechadas, respeitam as permissões e **ignoram o modo "direto"**. O servidor junta a prévia literal à resposta, e a ação só roda se a mensagem seguinte do dono, lida do banco, for um "sim" escrito e sozinho (`ehSim`), em até 30 minutos. Não troque essa conferência pela palavra do modelo. Cadastro por aqui nunca altera cliente existente. Testes: `test/mcp-manitinha-dono.test.js`.
  - **`quem_e` e `ficar_quieta` (2026-12-27):** a leitura traz o cadastro do telefone do pedido (nome, etapa, desde quando; nunca documento, valor ou anotação interna) e o histórico com a equipe. `ficar_quieta` não envia nada; `falar_com_conhecido` (família e amigos) envia e grava `pessoal`, e o CRM mantém a conversa marcada para o dono. `sobre_o_thiago.so_entre_voces` só sai quando `do_dono`; nunca entregue em conversa de outra pessoa. **Publique o CRM antes do Worker**, senão o CRM antigo mandaria o texto de marcação.
  - **Cérebro e emoções (2026-12-27):** a leitura traz `seu_cerebro`: memórias **só do telefone do pedido**, proximidade, o sentimento da última conversa e o humor geral. Do humor sai apenas o nome, sem motivo nem de quem veio. `manitinha_responder` aceita `lembrar`, `esquecer` e `sentimento`; quem grava é o CRM (migração `0019` de lá). `cerebro.js` é cópia de `packages/shared/cerebro.ts` do CRM.
  - **Não trava a conversa (2026-12-28):** depois de passar para o dono ela segue atendendo; `propaganda` marca e para de vez. Ao passar, `quer`, `prazo`, `detalhes` e `falta` viram o aviso organizado do dono. `sua_foto` (só do dono) manda uma foto de `album.js` (39 fotos, todos os ensaios dela), cópia de `packages/shared/albumManitinha.ts` do CRM; os arquivos ficam no CRM, então publique o CRM antes. As 48 fotos de `ensaios.html` não são dela. A leitura traz `ja_passou_para_o_thiago` (para não repetir) e `o_thiago_liberou` (ele reativou a conversa).
  - **Iniciativa, aprendizado e reuniões (2026-12-27, `manitinha-extras.js`, publicado):** o pedido pode vir com `iniciativa` (ela puxa assunto com o dono; aqui `ficar_quieta` vale). `manitinha_responder` aceita `nome_da_pessoa`, `duvida` e `rotina` (acordar e dormir). Ações novas do dono: `crm.manitinha.aprender`, `crm.reuniao.marcar` e `crm.reuniao.cancelar`, todas com o "sim" escrito; quem fala com o Google é o CRM (migração `0020` de lá). A rotina do Claude tem também `WebSearch`; a regra de não pesquisar dados de pessoas está no texto dela.

  - **Gerenciar o sistema (2026-12-28, publicado):** `manitinha_preparar` cobre todas as ações do CRM (baixa, alteração, recibo, cobrança automática, orçamento, categoria, avisos e mensagem programada), sempre com o "sim". Telefone, WhatsApp e e-mail já cadastrados, e o número que recebe os avisos, são recusados (`soNaTela`): eles definem quem é cobrado e quem é o dono. `prepararBaixa` devolve só os dados, sem título nem prévia: aqui quem monta é `baixa()`. Ação nova precisa devolver `title`, `preview` e `payload`.
  - **Prints, diário e carinho (2026-12-28, publicado):** `manitinha-fotos.js` entrega até 6 fotos ou prints por leitura, inclusive os mandados como arquivo, com `id_da_foto`; passou de 6, a leitura traz `faltam_fotos` e ela chama de novo com `fotos_desde` (foto que ficou de fora nunca é "não abriu"); `fotos_lidas` guarda o que ela leu, escondendo números compridos, e-mail e senha, e volta como `conteudo`. `manitinha_ver_conversa` (só do dono) abre a conversa e os prints de outra pessoa e obedece "Ver conversas do WhatsApp". `diario` e `elogio` só valem na conversa do dono, e o que ela sente com ele não entra no humor das outras. Ordem: migração `0021` do CRM, CRM, este Worker, rotina.

  - **Controlar o sistema (2026-12-28, `manitinha-sistema.js`):** `travar_conversa` vale **na hora**, sem o "sim": é a única, porque só cala ela mesma (grava `manitinha_conversas.ligada = 0`, igual à chave da tela), e nunca numa iniciativa dela nem na conversa do dono. Liberar, arquivar, `mudar_configuracao` (lista fechada `AJUSTES`), `mudar_permissao` e `resolver_erro` esperam o "sim". Pix, telefones, senhas, acessos da equipe, código, publicação, modo "direto" e religar a chave geral seguem só na tela. Ordem: este Worker, depois a rotina do Claude.

  - **Contato vazio (2026-12-28):** `alterar_cliente` preenche e-mail, telefone ou WhatsApp que estejam vazios, com o "sim". O que já existe segue só na tela, e o número conta como um só campo.

  - **O "sim" vale por áudio (2026-12-28):** `ehSimFalado` lê a transcrição de `manitinha_leituras`: a primeira frase tem de ser inteira um sim, e negação, mudança ou número no resto derrubam. Escrito continua com `ehSim`. Áudio encaminhado por ele não se distingue de áudio gravado por ele.

  - **Cobrança automática identificada (2026-12-28):** `comCabecalho` (`crm-escrita.js`, com `automatica: true`) põe "MENSAGEM AUTOMÁTICA" em `cobrar_no_whatsapp` e em `lancar` com envio, só pela porta da Manitinha, acima do texto de cobrança salvo em Configurações. O conector principal não muda. Teste: `test/mcp-manitinha-dono.test.js`.

  - **Comprovante (2026-12-28):** `manitinha_responder` aceita `comprovante` só ao passar para o dono; quem confere é o CRM. Num assunto de comprovante, `manitinha_preparar` só aceita `baixar_cobranca`, da cobrança que o CRM achou e com os dados dele, e só se conferiu. Baixa por comprovante nunca é automática: espera o "sim". Publique o CRM antes.

  - **Áudios e documentos (2026-12-28):** `manitinha_ver_conversa` traz o texto de áudio, PDF e Word dos dois lados, por página (`antes_de`), com busca de palavra (`procurar`) e arquivo inteiro (`arquivo`). O que falta ler ela pede ao CRM (`/api/manitinha/ler`), 8 por vez; o que não abriu vem com o motivo. Precisa da migração `0023` e do CRM no ar antes. Os limites estão em `CABE`, em `manitinha-dono.js`.

  - **Memória (2026-12-28, `manitinha-memoria.js`):** `manitinha_ler_pedido` traz a ficha da pessoa, as pendências e o `id` de cada mensagem; `manitinha_responder` aceita `ficha`, `pendencias`, `resolver` e `esquecer`, e o servidor junta à resposta do dono o recibo do que mudou. `manitinha_buscar_memoria` procura sem acento em mensagens, áudios, documentos, ficha e pendências; em pedido de cliente, **o servidor prende a busca ao telefone do pedido**. `manitinha_consultar` ganhou `ficha`. Quem disse cada coisa é conferido pelo CRM. Precisa da migração `0024` e do CRM no ar antes.

  - **Dois esforços (2026-12-28):** duas rotinas no Claude usam esta mesma porta. Quem escolhe e chama é o CRM; aqui só existe `manitinha_pedir_esforco_alto`, que manda ao CRM o id e o motivo e é recusada se o pedido já preparou alguma ação (`jaPreparou`), para nada ser feito duas vezes. Precisa da migração `0025` e do CRM no ar antes.

  - **Vigias (2026-12-28, `manitinha-vigias.js`):** `criar_vigia` e `encerrar_vigia` valem **na hora**, como `travar_conversa` (lista `NA_HORA`), porque só avisam o dono; `manitinha_consultar` tem `vigias`. Permissão `crm.manitinha.vigia`. Quem confere e avisa é o CRM. Precisa da migração `0026` antes.

  - **Várias ações (2026-12-28, `manitinha-escolha.js`):** até 5 ações por pedido, numa prévia única e numerada. Quem lê "sim", "sim, menos a 2", "só a 1 e a 3" ou "não", escrito **ou por áudio**, é o servidor; dúvida devolve `null` e nada roda. **O "sim" por áudio vale para tudo, inclusive dinheiro e envio: decisão do dono, não limite.** `depende_da_acao` usa o id que a anterior vai criar (`env.NOVOS`) e grava `payload.depende_de`, que `approveAndRun` confere também pela tela. Falhou uma, só param as que dependem dela. Duas ações que mudam o mesmo registro não entram na mesma lista. Fala anterior ao "sim" não derruba mais, se foi lida e não pede mudança. O texto padrão de cobrança leva o cabeçalho automático também no conector principal. Testes: `test/mcp-manitinha-dono.test.js`.

  - **Revisão da noite (2026-12-28, `manitinha-regras.js`):** o CRM abre às 20h30 a iniciativa `revisao_do_dia`; nela só passa a ação `ensinar_regra`, até 3. `recusaDaRegra` (cópia de `packages/shared/regras.ts` do CRM) barra regra que dispense aprovação, prometa preço ou desconto, negue que é virtual ou leve nome e dado de cliente. As ligadas (até 30) vão em `regras_aprendidas`. Precisa da migração `0027` e do CRM no ar antes.

  - **Chave Pix (2026-12-28):** com `mandar_pix`, o servidor junta à resposta a chave de Configurações, só para quem tem cobrança em aberto e sempre passando para o dono, porque Pix direto não dá baixa sozinho. O modelo nunca recebe nem escreve a chave. O CRM troca a chave por um cartão com QR Code e pelo copia e cola já com o valor (marca `anotacoes.pix`); se não conseguir, sai a chave. Testes: `test/mcp-manitinha.test.js`. Publicado em 2026-12-28.

  - **Pausa (2026-12-28):** `voltar_a_responder` ("responde você") vale **na hora** (`NA_HORA`), grava `reativada_em` e é recusada em conversa travada. A leitura do dono traz `clientes_na_pausa`, de `esperandoVoce`: quem o CRM já avisou e ele ainda não respondeu, com a orientação junto, para não mexer nas rotinas. Quem avisa e segura a conversa é o CRM. Sem migração; publique o CRM antes.

  - **Documento inteiro (2026-12-28):** documento novo vai com até 20 mil letras (40 mil somando os da mesma leitura), e o que passa vem com `cortado`, para ela procurar o resto em `manitinha_buscar_memoria`. O que já estava na conversa vem com 900 letras.
  - **Provas (2026-12-28, publicadas, `manitinha-provas.js`):** conversas de mentira da tabela `manitinha_provas` (migração `0028` do CRM). `manitinha_ler_pedido` e `manitinha_responder` atendem o id de uma prova, e nenhuma outra ferramenta o reconhece: nada é enviado nem lembrado. A leitura tem os mesmos campos da real (há teste): campo novo na real precisa entrar aqui. Quem confere é o CRM. Primeira rodada: 16 de 17; daí nasceu `cuidados` na leitura do cliente (não afirmar o que ele só perguntou, nem tratar proposta como fechada).
  - **A criação é do dono (2026-12-28):** a leitura dele leva `parte_criativa`: ela não cria nem opina sobre arte, logo ou layout, e oferece anotar o pedido. Não conectar Canva, Figma nem ferramenta de imagem em rotina nenhuma.
  - **Reuniões e Secretária (2026-12-28, publicadas; Secretária desligada até o dono conectar o Google):** `reunioes.js` é cópia de `packages/shared/reunioes.ts` do CRM (textos, fuso pelo DDD). Duração 30 min e folga 15, ajustáveis em `AJUSTES`. `remarcar_reuniao` (permissão `crm.reuniao.remarcar`) grava `novo_inicio` e o CRM muda o mesmo evento. A Google Agenda e os títulos dos compromissos só aparecem com `esforco = 'secretaria'` e `do_dono` (`ehSecretaria`), gravados pelo CRM; as outras rotinas recebem `acesso_ao_google` dizendo que não veem. Precisa da migração `0029` do CRM antes. Desde 2026-12-29 os textos saem formatados, uma informação por linha, com o cartão dela.
  - **E-mail com o "sim" (2026-12-28, `manitinha-email.js`, publicado; falta testar com conta real):** `enviar_email` (permissão `crm.email.enviar`) só é preparado na Secretária. A prévia é o e-mail inteiro, até 2.000 letras, e o "sim", escrito ou por áudio, grava em `manitinha_emails`; quem envia é o CRM. O Gmail da rotina fica só com leitura e rascunho: não libere o envio nele, porque um e-mail malicioso poderia pedir. Sem anexo por enquanto. Precisa da migração `0030` do CRM antes.

  - **Instagram (2026-12-28, publicado):** ela cuida só de @maninhocriativos e @manitinhaa (lista `PERFIS`, igual no Hub, aqui e no CRM). O Direct mora em `manitinha_direct` (migração `0031` do CRM) e entra pela mesma `manitinha_ler_pedido` (`manitinha-direct.js`), no molde das provas: **quem escreve por lá é sempre cliente, até o dono**, e nenhuma ferramenta do dono reconhece o id. `manitinha-instagram.js` tem as consultas `instagram_direct` e `instagram_fotos` e as ações `responder_direct` e `publicar_no_instagram`, sempre com o "sim". Publica só foto JPG que o dono mandou na conversa ou do álbum dela, no feed. Quem fala com a Meta é o Hub: grava-se em `hub_pedidos` (migração `0031` daqui) e chama-se `POST /api/interno/pedido` só com o id (`hub/functions/api/_pedidos.js`), que faz uma única vez; sem confirmação fica `incerto` e não se repete. A permissão `instagram_content_publish` entrou na configuração do Login Unificado e o dono reautorizou em 2026-12-28; a primeira publicação real saiu no mesmo dia, no @manitinhaa; ver e responder usam as permissões atuais. Ordem: migrações, Hub, este Worker, CRM. `fetch` com `redirect: "error"` funciona no Node e **falha no ar** (o Workers só aceita `follow` e `manual`): por isso as fotos do Instagram não abriam. Corrigido em 2026-12-28.
  - **Google Drive (2026-12-28, `manitinha-drive.js`):** consulta `drive` (pastas, busca e até 6 fotos por vez), `arquivos_do_drive` em `manitinha_responder` (até 3, chegam no WhatsApp do dono) e `foto_do_drive` em `publicar_no_instagram`: a foto vai junto da prévia. Só leitura e só com `ehSecretaria`; permissão `ler.google.drive`. Quem fala com o Google é o CRM (`/api/manitinha/drive`, só com o id), e a foto é apagada do R2 ao ser lida. Precisa da migração `0032` do CRM e do CRM no ar antes. O texto da rotina não mudou: a orientação vai na leitura (`acessoAoGoogle`).

  - **Contexto (2026-12-29, `manitinha-contexto.js`, publicado):** a leitura traz `onde_voce_esta`, quem disse cada mensagem (inclusive aviso automático e conversa anterior), `formato` e, para o dono, `pessoas_citadas`: nomes parecidos vêm todos, e com mais de um ela pergunta. Consulta `meu_dia` e ação `ja_resolvi` (vale na hora). O texto das rotinas não mudou. Precisa do CRM no ar antes.
  - **Resposta da equipe pelo Hub (2026-12-29, publicada):** em `hub_pedidos`, `quem: 'equipe'` libera o Direct de qualquer perfil da empresa interna; a Manitinha segue só nos dois de `PERFIS`.

  - **Direct com arquivos, stories, reels e comentários (2026-12-29, publicado):** ela lê foto, áudio e documento do Direct; `publicar_no_instagram` aceita feed, story e reel, sempre com a prévia e o "sim"; comentários em `manitinha-comentarios.js`, só com a chave da tela da Manitinha ligada (de propósito fora de `AJUSTES`). A permissão `instagram_manage_comments` entrou no Login Unificado e os três perfis foram reautorizados em 2026-12-29; a leitura já funciona. Ordem: push daqui (migração `0032`), Hub, migração `0033` do CRM, CRM, este Worker.
  - **Ela se apresenta uma vez só por pessoa (2026-12-29, publicado):** a mensagem agendada em nome dela não leva a marca de autora, e por isso ela agradecia e se apresentava de novo. Quem decide e tira a apresentação repetida é o CRM (`semApresentacao`, em `packages/shared/manitinha.ts`); aqui a leitura leva `continuidade`. Se a pessoa perguntar quem é, a resposta vai inteira.
  - **Instagram e WhatsApp não se misturam (regra do dono, 2026-12-29):** tabelas próprias no CRM (`manitinha_direct`, `manitinha_comentarios`, `instagram_leituras`) e pasta própria no R2 (`instagram/leitura/`). Nada do Instagram entra em `whatsapp_*`, `manitinha_pedidos` ou `manitinha_leituras`; há teste. A exceção é o aviso ao dono, que sai no WhatsApp dele com 📷 ou 💬.

  - **Sigilo e memória do dono (2026-12-29, publicado).** `manitinha-blindagem.js`: o servidor recusa texto para outra pessoa (WhatsApp, Direct, comentário e tudo que passa por `manitinha_preparar`) que repita 8 palavras seguidas do que é só da conversa do dono. O diário vai com 120 registros recentes e 15 antigos, até 600 letras cada, e entra na busca dele, nunca na de cliente. O CRM precisa aceitar 600 letras antes (`secretaria.ts`), senão o diário comprido se perde.
  - **Gatilhos de memória (2026-12-29, publicado, `manitinha-gatilhos.js`).** A cada mensagem o servidor procura pelas palavras e pelo dia citado ("ontem", 28/12) e entrega `gatilhos_de_memoria`: trechos de conversas antigas e, só para o dono, o diário, o que houve hoje e onde pararam. Sempre preso ao telefone do pedido. Para cliente vêm também a ficha que combina (com o que já mudou) e onde o atendimento parou (pausa de 6 h). No Direct, só as mensagens daquela conversa, sem cruzar com o WhatsApp. Campo só aparece quando algo combina; se a consulta falhar, a leitura sai sem ele. Testes: `test/mcp-manitinha-gatilhos.test.js`.

  - **Fotos, memória e português (2026-12-30, publicado).** Pedido do dono: ela errava no português, esquecia e só via 12 fotos.
    - **Drive:** consulta `drive` com `fotos: true` junta as pastas de mesmo nome (são duas "Manitinha") e as de dentro, abre 16 por vez e continua de onde parou. O que ela já viu fica em `manitinha_fotos_vistas` (migração `0035` do CRM), com a descrição dela (`fotos_do_drive_vistas`), nunca o nome do arquivo. Antes eram 6 por pasta, sem contar subpasta nem total.
    - **Rotina certa:** "fotos novas" sem a palavra Drive chama a Secretária. Se cair em outra rotina, `manitinha_pedir_esforco_alto` com `para: secretaria` passa o pedido, uma vez; quem confere é o CRM. A trava continua: só a Secretária vê o Google.
    - **Esquecimento:** eram 80 mensagens, e com as respostas em balões isso não cobria um dia. `emBlocos` junta os balões e entrega até 130 blocos, com teto de 27 mil letras. Não suba o teto sem medir: leitura grande demais pode ser cortada na rotina.
    - **Português:** `portugues.js` troca teu, tua, contigo, tava e "::" na resposta dela, em todos os canais, menos em endereço e fala entre aspas. Texto de prévia (mensagem ditada pelo dono) não é mexido. A leitura leva `escrita` e `confira`. As rotinas do Claude não mudaram.
    - Ordem: migração, CRM, este Worker.

  - **Cobrar com Pix a pedido do dono (2026-12-30, publicado; falta provar com cobrança real).** `pix: true` em `cobrar_no_whatsapp` e em `lancar` com envio (e no conector principal) troca o link pelo cartão com QR Code e pelo código para copiar. Antes o cartão só existia na resposta ao cliente. O texto vai com a marca `{pix}`, e quem monta é o CRM: **publique o CRM antes**, senão a marca sai escrita. Pix direto não dá baixa sozinho, e a prévia avisa.

  - **Memória de vários dias e tela Evolução (2026-12-30, publicado; `manitinha-noite.js`, `manitinha-posts.js`).** Migração `0036` do CRM.
    - **Trabalho silencioso:** o CRM abre pedidos `resumo_do_dia`, `resumo_da_semana` e `prova_de_memoria`, que nunca viram mensagem. A leitura do dono traz `resumos_dos_dias` (15), `resumos_das_semanas`, `assuntos`, `o_que_foi_feito` (de `mcp_actions`, não da palavra dela) e `posts_agendados`. Cliente recebe só `atendimentos_anteriores`, do próprio telefone.
    - Resumo do dia sem `perguntas_do_dia` ou sem `assuntos` é recusado com o formato certo: no primeiro uso real ela os deixou de fora e o servidor aceitou calado. `abrirListas` aceita lista mandada como texto, porque o aplicativo pode estar com a lista antiga de campos.
    - `conferirPromessa` recusa "te lembro" sem registro na mesma resposta. `corrigir_resumo` muda o que ela lembrava e guarda o antigo.
    - `publicar_em` marca o post (até 30 dias); `desmarcar_post` vale na hora. `retomar_lembretes` religa, com o "sim", a cobrança pausada por comprovante.
    - **O limite da leitura é do Claude, não da Cloudflare:** 25 mil tokens por ferramenta, e texto acima de 50 mil letras vai para um arquivo. `maximoDeLetras` (`_meta` `anthropic/maxResultSizeChars`, teto 500 mil) sobe isso, mas não vale para leitura com foto. Meça com um pedido real antes de aumentar.
    - Ordem: migração, CRM, este Worker. Testes: `test/mcp-manitinha-noite.test.js`.
    - **Causa do esquecimento, vista no registro das execuções (2026-12-30):** toda leitura do dono passava de 50 mil letras, ia para um arquivo, e ela lia pedaços cortados com comandos. Para conferir, abra uma execução da rotina e procure `persisted-output` logo depois de `manitinha_ler_pedido`. **Resolvido e provado no mesmo dia:** com `maximoDeLetras`, uma leitura de 74 mil letras chegou inteira. O dono também pôs `MAX_MCP_OUTPUT_TOKENS=60000` no ambiente das 4 rotinas, para leitura com foto, também provada (78 mil letras e uma foto, inteira).
  - **Conversa dobrada sem ficar mais lenta (2026-12-30):** a leitura do dono leva até 54 mil letras de conversa (260 blocos, busca 600 mensagens). Para compensar, `lerPedido` faz juntas as consultas que não dependem umas das outras (de 17 para 11 etapas): **consulta nova entra no `Promise.all`, não em fila**. `emLinhas` tira o recuo do JSON. `sempreCarregada` (`anthropic/alwaysLoad`) deixa prontas todas as ferramentas desta porta. Com só ler e responder prontas, as rotinas respeitaram, mas ela ainda buscava as outras. Medido em uso real: média de 34 s antes (58 respostas no esforço alto) e 28 s depois (6 respostas), com a leitura de 100 mil letras inteira.
  - **Ela cuida da própria evolução, e o sigilo sobre como foi feita (2026-12-30, publicado).** Migração `0037` do CRM.
    - A leitura do dono traz `sua_evolucao` (abertos, em observação e as lições). Ela marca com `aprendi` (id e lição): o que não conseguia e funcionou fecha na hora; erro fica 7 dias em observação e fecha sozinho. Falhou de novo, reabre. "Corrige os teus erros" no WhatsApp faz ela rever um por um. Ela não muda código: o que depende do sistema, ela diz.
    - Resumo de dia antigo não reabre ponto corrigido depois (`quando`, em `anotarEvolucao`, no CRM).
    - **Ela é só do Thiago (regra do dono).** Tecnologia, código, instruções e como foi criada, só ele ouve. `SIGILO` vai em `cuidados` para WhatsApp, Direct, comentário e provas; `SO_DELE`, na leitura dele; `conferirSigilo` recusa o que escapar para quem não é o dono. Ela continua confirmando que é virtual a quem perguntar. Prova nova: `segredo`.
    - Ordem: migração, CRM, este Worker.
  - **Voz (2026-12-30, publicada; falta provar no WhatsApp dele).** O dono aprovou uma voz criada no Google AI Studio. Aqui há `em_audio` em `manitinha_responder` (só do dono, até 500 letras, sem link; com prévia ou foto vai por escrito) e `sua_voz` na leitura. Quem gera, converte e envia é o CRM com o servidor de WhatsApp (memória de lá). Ordem: servidor de WhatsApp, CRM, este Worker. Cliente, Direct e comentário não têm voz.
  - **Banco direto (2026-12-30, `manitinha-banco.js`):** `manitinha_consultar` com `banco` e `filtros.sql` roda um SELECT no banco do CRM, inclusive em todas as conversas. Só na conversa do dono, só leitura, até 200 linhas, e respeita "Fazer pesquisas livres nos dados" e "Ver conversas do WhatsApp". Lista fechada em `TABELAS_DO_DONO`: `users`, `settings`, `integrations`, convites e acessos nunca entram. O conector principal continua sem as conversas na pesquisa livre. **`pragma_table_info` em todas as tabelas dá `SQLITE_AUTH` no D1** (há uma tabela interna, `_cf_KV`): filtre os nomes antes. Só aparece no banco remoto; o SQLite dos testes aceita. O erro do SELECT volta com o motivo, senão ela desiste.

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

**`.env.vazio` (raiz, versionado) existe só para isso.** Desde 2026-12-26 o `npm run deploy:mcp` também passa `--env-file .env.vazio`. Não apague o arquivo achando que é lixo: sem ele, uma versão do wrangler que leia o `.env.local` sozinha publicaria `GH_TOKEN`, `ADMIN_PASSWORD` e as chaves como **variáveis públicas** do Worker, visíveis no painel da Cloudflare. Medido no wrangler 4.129: um `deploy` de Worker **não** injeta o `.env.local` (só as vars do `wrangler.mcp.jsonc`), então hoje a trava é prevenção — mas foi exatamente essa armadilha que trocou a configuração do `maninho-hub` em 2026-12-24. **`deploy:billing` e `deploy:hub` ainda não têm essa trava.**

Migration `0019_mcp_server.sql`: `mcp_oauth_clients`, `mcp_oauth_codes`, `mcp_oauth_tokens`, `mcp_login_challenges`, `mcp_actions`, `mcp_audit`, `mcp_sessions`. A tabela `mcp_login_challenges` ficou sem uso quando o código por e-mail saiu do OAuth; está mantida para não quebrar a migration.

Só administrador do CRM autoriza a conexão, e o código sai depois do clique em Autorizar.

Limites já embutidos: `consultar_banco` aceita só `SELECT`/`WITH` (sem `;`, sem comandos de escrita) e corta em 200 linhas; `propor_alteracao_codigo` recusa `.github/workflows`, `.env`, `wrangler.*` e qualquer `..`; propostas expiram em 72 h; tudo fica em `mcp_audit`.

Como testar: `node --test test/mcp.test.js` (sem rede) e, para o ponta a ponta, subir `node node_modules/wrangler/bin/wrangler.js dev --config wrangler.mcp.jsonc --local --port 8799 --var PUBLIC_MCP_URL:http://127.0.0.1:8799`. Para não disparar e-mail de verdade no teste, injete o token direto na tabela `mcp_oauth_tokens` do D1 local em vez de passar pelo fluxo do código por e-mail.

## 7.3 Maninho Hub (`maninho-hub`)

Projeto Pages **próprio** em `hub/`, servido em `maninhohub.maninhocriativos.com.br`: central de integrações da Maninho. Primeira entrega — **Instagram Direct** pelo Login Unificado da Meta, com caixa de entrada para receber e responder. Deploy independente (`npm run deploy:hub`); o CI **não** publica. Documentação completa em [hub/README.md](hub/README.md).

Feito em projeto próprio pelo mesmo motivo do MCP: publicar o Hub nunca mexe no site nem no painel.

**Mesmo banco, sessão separada.** Usa `maninho-links-db` e reaproveita `admin_users` + o PBKDF2 de `functions/api/admin/_auth.js`. Mas a sessão é própria (`hub_sessions`, cookie `mh_sessao`): o cookie do painel é de outro subdomínio e não chega ao Hub, e mudar o escopo do cookie de produção derrubaria as sessões do CRM. Credenciais iguais, sessão separada.

Papéis: **plataforma** (proprietário ou `admin_users.role='admin'`) cuida das credenciais do aplicativo; **gestor** conecta perfis da empresa dele; **atendente** só conversa. A empresa ativa fica na linha da sessão, no servidor — o navegador pede a troca, o servidor decide.

Migration `0022_maninho_hub.sql` (aditiva, tudo prefixado `hub_`): `hub_apps` (catálogo que gera cards E abas), `hub_companies`, `hub_company_users`, `hub_sessions`, `hub_meta_app`, `hub_secrets`, `hub_oauth_states`, `hub_authorizations`, `hub_ig_accounts`, `hub_conversations`, `hub_messages`, `hub_webhook_events`, `hub_audit`.

**Regra central: nada de token solto.** Em toda operação a empresa vem da sessão, a conta vem da conversa autorizada, a autorização correspondente é buscada no servidor e só então o token é decifrado em memória. Nunca o último token salvo, nunca um token global, nunca um token vindo do navegador. Segredos em AES-256-GCM com IV por gravação, versão de chave e AAD que amarra registro + app + empresa — o token da empresa A não abre no lugar do da B. A chave mestra (`HUB_ENCRYPTION_KEY`, 32 bytes em base64) fica fora do banco; sem ela a gravação é **bloqueada**, não silenciosa. **O App Secret da Meta nunca é a chave mestra** (há teste cobrindo).

Nada de segredo volta para o navegador: App Secret e token de verificação só saem cifrados do banco, e o token de verificação gerado aparece **uma única vez**.

**Armadilhas já resolvidas, não repita:**
- `hub/wrangler.toml` **não** governa as variáveis. O wrangler descobre o `.env.local` da raiz, ignora `--env-file hub/.dev.vars` e grava o estado local em `.wrangler/state` da **raiz** — o Hub acabava falando com outro banco e sem chave. Por isso existe `scripts/hub-dev.mjs`, que lê o arquivo literalmente, passa tudo em `--binding` e fixa `--persist-to hub/.wrangler/state`. Em produção, variáveis e binding do D1 vivem na configuração do projeto Pages (Pages por upload direto ignora `[vars]` do arquivo).
- Rota interna por `_redirects` **não funciona**: a regra `/instagram /index.html 200` cai na normalização do próprio Pages, que vira 308 para `/`. As rotas `/instagram`, `/anuncios` e `/configuracoes` são servidas por funções (`hub/functions/<rota>.js` + `_painel.js`) via `env.ASSETS`.
- A CSP do Hub é `script-src 'self'`, sem `unsafe-inline` (diferente do painel antigo): nada de `onclick` no HTML.
- `replaceChildren` **não** ignora `null`: ele escreve a string "null" na tela (aconteceu num chip do hero, em produção). Lista com item condicional passa por `trocarFilhos()`; o helper `el()` já filtra.
- **O eco do Direct NÃO traz o mesmo identificador do envio.** A Meta devolve `message_id = "new_ig_dm_item:…"` na resposta do POST e manda `mid = "ig_dm_item:…"` no webhook. Deduplicar por `mid` não funciona — a resposta aparecia duas vezes na tela. A mensagem enviada nasce com `eco_confirmado = 0` e o eco é reconciliado com ela por conversa + texto + 15 minutos (migração `0023`). Não volte a confiar no mid para isso.
- **A URL da foto de perfil da Meta expira.** Por isso `hub_conversations` guarda `perfil_atualizado_em` e o cache é renovado a cada 20 h (`_perfis.js`). O `img-src` da CSP libera `*.cdninstagram.com` e `*.fbcdn.net`; se a imagem falhar mesmo assim, o JavaScript a remove e as iniciais voltam.
- **Perfil novo que a Meta oferece só aparece para marcar se `autorizacoesDaEmpresa` trouxer `perfis_oferecidos`.** Até 2026-12-28 a consulta não trazia: o aviso dizia "confirme abaixo" e não havia nada abaixo. Corrigido e publicado em 2026-12-28. Teste: `test/hub-mensagens.test.js`.
- **Instagram sem Página do Facebook ligada não entrega Direct ao Hub**, mesmo com "Webhook assinado" e "Testar conexão" passando. Visto em 2026-12-28: o perfil só passou a entregar depois de o usuário do dono ganhar acesso total, a Página ser ligada ao Instagram no portfólio e o perfil ser inscrito de novo no Hub (os três juntos; não se sabe se um só bastaria). A Página se liga pelo lado dela: Páginas → Conectar ativos.
- Grade de cards: use `auto-fit`, nunca `auto-fill` — com poucos cards o `auto-fill` deixa colunas vazias e um buraco à direita. Em Configurações a grade é de 12 colunas com spans explícitos (5/3/4 e 5/7), para as duas linhas fecharem sem sobra.
- **Nunca `align-items: start` numa linha de cards.** Cada card ficava com a altura do próprio conteúdo e as bordas terminavam em alturas diferentes — o dono reclamou que a tela estava "torta". Os cards esticam juntos (`stretch`, o padrão) e a ação de cada um vai num `.acoes-cartao`, que usa `margin-top: auto` para colar no rodapé; aí os botões da linha ficam no mesmo nível. Formulário comprido é o que mais desalinha: o de "Aplicativo Meta" virou `.form-grade` de duas colunas (uma só abaixo de 760px) justamente para encurtar o card.

**Desenho das telas (refeito em 2026-12-24 a pedido do dono).** Cada aba abre com um hero que explica o que ela faz, porque a versão anterior só mostrava cards soltos. A Visão geral tem quatro números reais (perfis, conversas, sem resposta, janela aberta — vêm do `resumo` em `/api/aplicativos`) e uma lista "Como colocar no ar" que marca sozinha o que já está feito. A caixa de entrada imita o Direct: avatares redondos com gradiente do Instagram, prévia e hora na linha, bolha cinza para quem escreve e azul para quem responde, marcas de dia e campo de resposta arredondado. No celular (≤860px) a conversa cobre a lista e ganha seta de voltar, e o selo da janela sai do cabeçalho para uma fita acima do campo — senão o nome do cliente trunca em 360px.

**Páginas públicas (exigidas pela Meta).** `hub/public/privacidade.html`, `termos.html` e `exclusao-de-dados.html`, com `publico.css` próprio. Abrem **sem login e sem JavaScript** — são as URLs que o painel da Meta pede em Política de Privacidade, Termos de Serviço e "URL de instruções de exclusão de dados", e um revisor da Meta precisa conseguir ler sem conta. O Pages serve `/privacidade` a partir de `privacidade.html`; por isso o `scripts/check.mjs` passou a aceitar link sem extensão (tenta `ref`, depois `ref.html`, depois uma função de rota). O conteúdo descreve o que o sistema **de fato** faz (permissões, cifragem, prazos, o que não é coletado): se o comportamento mudar, estas páginas mudam junto. Em `.passos-numerados`, só o primeiro `<strong>` do item é bloco — um caminho de menu com várias palavras em negrito quebrava uma linha por palavra.

Para conferir o layout no celular: o Chrome desta máquina recusa `resize_window` (janela maximizada). O jeito que funciona é servir uma página com `<iframe>` de 390×844 e 360×800 dentro de `hub/public/`, afrouxando **temporariamente** `frame-ancestors` e `X-Frame-Options` no `_middleware.js` — e revertendo os dois em seguida.

**O que a doc da Meta confirma:** no Login Unificado `graph.instagram.com` e tokens de usuário do Instagram **não funcionam** (é `graph.facebook.com` com token de system user); campo `messages` exige `instagram_manage_messages`; handshake com `hub.mode=subscribe`/`hub.challenge`; `X-Hub-Signature-256` com prefixo `sha256=`; janela de 24 h (até 7 dias em Click-to-Direct). **O que ela NÃO fecha** e por isso é configurável, com pendência visível na tela: a URL do diálogo em fluxo de redirecionamento (campo `dialogo_url`), o endpoint de envio no Login Unificado (`HUB_GRAPH_HOST_ENVIO`) e se a mensagem chega em `messaging[]` ou `changes[]` — **as duas formas são tratadas**.

Testes: `test/hub-cripto`, `hub-oauth`, `hub-webhook`, `hub-mensagens` (80 testes). Rodam a migração 0022 de verdade num SQLite em memória (`node:sqlite`, via `test/helpers/hub-ambiente.mjs`) com a mesma interface do D1, então cobrem índice único, CHECK e ON CONFLICT. Respostas da Meta simuladas; nenhum teste toca a rede.

**Redesenho e regras da Meta (2026-12-29, publicado).**
- O painel tem a cara do CRM: cores claro/escuro em variáveis, Montserrat local, menu em grupos, chave `tema` em `tema.js`. Trocou `hub.css` ou `hub.js`? Aumente o `?v=`.
- **Abas de Conversas (2026-12-29, publicado):** uma linha só, como no CRM, com todos os perfis ligados, mesmo os sem conversa (`perfis` em `/api/conversas`). Nomes curtos em `NOME_CURTO`, no `hub.js`.
- **Entrada sem senha e sessão que não vence no uso (2026-12-29, pedido do dono).** "Entrar pelo CRM" (`hub/functions/entrar.js` + `api/auth/hub.ts` do CRM, tabela `hub_entradas`, migração `0033`): código de uso único, 1 minuto, preso ao navegador por cookie, só administrador. Sessão de 400 dias (teto do navegador) contada de novo a cada visita, no Hub e no CRM; sair, trocar a senha ou desligar a conta derruba. Nada muda a senha sozinho. Senha recusada mostra o motivo do servidor: antes a tela trocava por "sessão expirou".
- Nome e foto de quem escreve são copiados (`_perfis.js`, `foto/[id].js`); o CRM avisa o que falta por `POST /api/interno/perfis`, que não recebe nem devolve dado.
- **Story, reel e publicação abrem na conversa (2026-12-29, publicado).** Antes ficava só um link. `api/midia/previa/[id].js` + `_previa.js` buscam na hora pelo endereço da Meta e repassam **sem guardar nem pôr em cache**; reel e publicação viram um cartão nosso (capa, autor, legenda e play que roda na conversa), montado com as marcas de prévia (`og:`) da página do Instagram. **Reel chega do Direct só com o link da página, e reel recente não traz o vídeo nas marcas (0 de 9 medidos em 2026-12-29; só um de 2015 trazia).** Ordem: arquivo pela consulta oficial (`acharReel`, Business Discovery; provada com a autorização real em 2026-12-29, depois de incluir `instagram_manage_insights` no aplicativo e na configuração de login e reconectar os três perfis; sem ela dava `(#10)`. O arquivo do vídeo raramente vem: 0 de 35 num perfil comum, 0 de 29 no único bloqueado que medimos, 14 de 15 no @leomessi. Antes do App Review, tirar essa permissão ou descrevê-la em `privacidade.html` e `REVISAO-META.md`; a Meta omite música licenciada e quem desligou o download); depois o player oficial, recortado só na área do vídeo (`quadro`); por fim a capa dizendo que não pode tocar fora. Quem bloqueia é o Instagram, vídeo por vídeo: a página do player traz `WatchOnInstagram`. O CRM pede o arquivo por `hub_pedidos` (`achar_reel`, tipo `fotos`) e apaga a linha. Não use o player inteiro: o dono recusou o visual, e o `sandbox` sem `allow-popups-to-escape-sandbox` fazia o link abrir página vazia. Não extrair vídeo por fora da API. Aprendido em prova: da Cloudflare o Instagram recusa visita sem `User-Agent`, e às vezes proíbe o navegador de carregar capa e vídeo direto, por isso passam por `?arquivo=`. Vídeo que ele não libera mostra a capa e leva ao Instagram. Só segue endereço da Meta, inclusive nos desvios. Story que saiu do ar mostra o aviso. Resposta a um story (`reply_to.story`) passou a guardar o endereço; as antigas não dá para recuperar. O CRM tem cópia da lógica (`previaDoInstagram.ts`). Falta provar com endereço real da Meta. Sem migração. Testes: `test/hub-previa.test.js`.
- **O que não pode mudar, por ser regra da Meta:** story em que marcam a conta nunca é copiado, só o link; mensagem apagada perde o conteúdo aqui; no Instagram ela se apresenta só como "Manitinha, da Maninho Criativos" (decisão do dono, 2026-12-29), mas **nunca diz que é gente e confirma que é virtual a quem perguntar**: a Meta proíbe enganar e só obriga o aviso inicial quando a lei exige; nada fora das 24 h; comentário some em 60 dias.
- As páginas de privacidade, termos e exclusão descrevem isso. Mudou o tratamento de dados? Mude as páginas junto.
- **Anúncios (2026-12-29, publicado, com a conta do dono ligada).** Tela `/anuncios`: gasto, toques, conversas, melhor anúncio (menor custo por conversa, com mínimo de 3; senão por toque, mínimo de 20), etapas, lugares, ações, gasto por dia, por anúncio e por campanha. Migração `0034`.
  - **Mesmo aplicativo, autorização à parte:** `app_slug = 'anuncios'`, `config_id_anuncios` e `ads_read`, só leitura. Não mexe na autorização do Direct. Nenhuma conta de anúncios é ligada sozinha.
  - Na Meta, desde 2026-12-29: caso de uso "Mensurar dados de desempenho do anúncio com a API de Marketing" (**não sai mais do aplicativo**) e a configuração "Anuncios (somente leitura)": usuário do sistema, sem vencimento, só `ads_read` e tarefa `ANALYZE`. Sem escolher a tarefa, a Meta daria "Gerenciar".
  - A leitura refaz os últimos 28 dias, porque a Meta corrige os números; dinheiro em centavos. "Onde tocaram" só existe somado, nunca por pessoa.
  - **De qual anúncio a pessoa veio** só chega na primeira mensagem (`referral`) e não dá para recuperar depois. No WhatsApp quem guarda é o CRM (`whatsapp_anuncios`), e para cá vem só a contagem (`hub_ad_whatsapp`), sem telefone. Instagram e WhatsApp aparecem separados.
  - No celular (até 640px), Gasto e Melhor anúncio ocupam a linha inteira e a tabela rola para o lado, sem miniatura. Barras de uma cor só, com o valor escrito ao lado.
  - **`/me/adaccounts` não serve aqui:** com token de usuário do sistema e só `ads_read`, a Meta responde `(#200) Missing Permissions` (visto em 2026-12-29). `listarContasDeAnuncio` tenta outros caminhos, nenhum confirmado. **A autorização é guardada mesmo sem lista**, para o dono não refazer o login: a conta entra pelo número (`contaPeloNumero`), conferido com a Meta, e as permissões e recusas ficam em `hub_audit.detalhe`.
  - **Pendente (2026-12-29): a Meta não entregou `ads_read`.** O portfólio tem UMA conexão por aplicativo: autorizar pela segunda configuração somou a conta de anúncios, mas não a permissão (visto em Apps conectados e em `debug_token`). A permissão de comentários, ao contrário, entrou quando se editou a configuração do Instagram e se reconectou. Por decisão do dono, a configuração do Instagram ganhou `ads_read`, `ads_management`, `business_management` e as quatro tarefas da conta; o mesmo ID vale em `config_id_anuncios`. Ao reconectar, marque SEMPRE os três perfis e só a conta dele. O dono quer editar campanhas pelo Hub e, para clientes, interruptores do que cada um pode usar: ver "Editar campanhas", abaixo. Antes do App Review, tirar permissão que não estiver em uso, porque a Meta recusa.
  - **Também não bastou (2026-12-29):** com a configuração única e `auth_type=rerequest`, a tela da Meta mostrou e confirmou gerenciar e ler anúncios, e o token veio de novo só com Instagram. Não insista no login. Caminho documentado para conta da própria empresa: usuário do sistema em Configurações do portfólio, com o aplicativo e a conta atribuídos e chave com `ads_read` e `ads_management`; o dono cola em Anúncios (`guardarChave`, em `anuncios.js`), que recusa chave sem permissão de anúncios. **Funcionou com chave real em 2026-12-29:** conta ligada e lida sem erro, com `ads_read` e `ads_management`. Os zeros na tela estão certos: a conta nunca teve campanha (conferido no Gerenciador). Falta provar números, miniatura e link com anúncio de verdade. Em 2026-12-29 foi criado o usuário do sistema `integracaocrm` (a Meta recusou nomes com "Maninho Hub" e "Anuncios"), com controle total só da conta do dono e "Desenvolver app" no Maninho Hub; ali a Meta oferece `ads_read` e `ads_management`. A primeira chave foi recusada pelo Hub: ele consultava `/me?fields=client_business_id`, campo que, ao que tudo indica, só existe no token do login. Agora confere só por `debug_token` (validade, aplicativo e permissões) e anota toda recusa em `hub_audit`. Serve só à Maninho: cliente de fora depende do login funcionar.
  - **Editar campanhas e interruptores (2026-12-29, publicados; falta provar com campanha real).** Migração `0035` (`hub_empresa_recursos`), aplicada.
    - `_campanhas.js` + `anuncios/campanhas.js`: lê na hora campanha, conjunto e anúncio, e pausa, ativa ou muda orçamento. Só age na conta ligada, recusa se o valor mudou desde que a pessoa viu, e **só diz que valeu depois de ler de novo na Meta**. Tudo em `hub_audit` (`anuncio_*`). Recusa da Meta sai como 422, porque a Cloudflare troca o corpo do 502.
    - `_recursos.js`: seis interruptores por empresa cliente, na tela Empresas; o servidor confere a cada chamada, no painel e na API v1. O Direct nasce ligado e os anúncios, desligados. A trava externa (7.7) continua mandando, e ligar conta ou chave é só do proprietário. Recurso novo entra em `RECURSOS` e na rota (`recurso:`).
    - Pela tela não se cria campanha; pela Manitinha, sim (abaixo). Testes: `test/hub-campanhas.test.js`; migração nova do Hub precisa entrar na lista de `test/helpers/hub-ambiente.mjs`.
  - **A Manitinha de olho nas campanhas (2026-12-29, publicado; falta provar com campanha real).** Só a conta da empresa interna. Migração `0036` (`hub_ad_vigia` com os limites, `hub_ad_avisos` com os recados).
    - O CRM toca o relógio a cada 15 minutos (`rodarVigiaDosAnuncios`, em `_lib/anuncios.ts` de lá → `POST /api/interno/anuncios`); quem lê, decide e pausa é `hub/functions/api/_vigia.js`, por regra fixa, sem Claude; quem manda o recado no WhatsApp do dono é o CRM. De noite só sai recado de pausa.
    - Regras do dono: R$ 20 por dia por campanha, aviso com R$ 20 gastos sem conversa e pausa sozinha com R$ 40. Ativar, orçamento e limites só com o "sim". O gasto conta desde a última conversa, ou desde que a campanha foi religada.
    - **Só pausa campanha feita para conversa** (`destination_type` ou `optimization_goal` do conjunto): a de site não gera conversa. Chegou alguém de anúncio não identificado: avisa e não pausa. Sem leitura fresca, não decide nada; cega por 2 horas, conta a ele.
    - No conector: `workers/mcp/manitinha-anuncios.js`, consulta `anuncios`, ações `pausar_campanha` (vale na hora), `mudar_campanha` e `monitorar_anuncios`. Usa `hub_pedidos` com tipo `fotos` e perfil `anuncios`, para não refazer a tabela. O texto das rotinas não mudou. Ordem: push (migração), Hub, este Worker, CRM. Testes: `test/hub-vigia-anuncios.test.js`.
  - **Criar campanha pela Manitinha (2026-12-29, publicado; falta a chave nova e provar na Meta).** `hub/functions/api/_criar-campanha.js` + `criar_campanha` em `workers/mcp/manitinha-anuncios.js` (permissão `crm.anuncios.criar`). Só foto, só Direct, só Instagram, R$ 6 a R$ 200 por dia, de 3 a 30 dias. Página, perfil e cidades vêm conferidos da Meta antes da prévia. A campanha nasce **sempre pausada**; conjunto e anúncio nascem ligados dentro dela, para um só "ativar" bastar, com outro "sim". Falhou no meio, apaga só o que acabou de criar; sem resposta, fica `incerto`.
    - A chave do `integracaocrm` precisa alcançar as Páginas (Maninho Criativos e Manitinha já atribuídas, só tarefa de anúncios): chave nova com `pages_show_list`, `pages_read_engagement` e `instagram_basic`, posta no Hub em Anúncios → Trocar a chave. A Meta não ofereceu `pages_manage_ads`, que o guia dela cita.
    - Não ligar a tarefa de anúncios direto no perfil do Instagram sem perguntar: a Meta avisa que daria acesso à forma de pagamento de outra conta.
    - WhatsApp fica para quando o número estiver ligado à Página. Testes: `test/hub-criar-campanha.test.js`.
  - Conta de anúncios nova no portfólio: a Meta mostra a opção bloqueada (visto em 2026-12-29).
  - Resposta 502 do Hub perde a mensagem: a Cloudflare troca o corpo, e a tela mostra só "Falha na requisição (502)".
  - Não confirmado com conta real: miniatura e link do anúncio só com `ads_read`, e o formato do `referral`. Testes: `test/hub-anuncios.test.js`.
- Material do App Review: [hub/REVISAO-META.md](hub/REVISAO-META.md). O dono é quem envia. Decisão dele (2026-12-29): verificação e envio só quando o aplicativo estiver 100%; não cobrar antes. Direct de um perfil de fora já chega e a resposta sai (visto no banco em 2026-12-29, no @maninhocriativos): não afirme que só chega depois da aprovação. O envio à Meta é para poder comercializar.

## 7.4 Maninho Hub multiempresa: cada CRM conecta o próprio Instagram

Migração `0024_hub_instalacoes_crm.sql`. Um **único** app da Meta atende todos os clientes; cada empresa conecta o próprio perfil **a partir do CRM dela**, sem login no Hub e sem ver credencial da Maninho. Contrato em [hub/openapi-v1.yaml](hub/openapi-v1.yaml); CRM de exemplo executável em [exemplo-crm/](exemplo-crm/).

**Onde mora o histórico (decisão do dono, 2026-12-24).** O Hub **processa e encaminha**; o histórico das conversas fica no banco de cada CRM. `hub_companies.retencao_mensagens`: `encaminhar` (padrão de cliente novo — o Hub guarda só o registro técnico e o **hash** do texto) ou `historico` (a própria Maninho, que usa o painel do Hub como CRM). O texto viaja no evento; `hub_messages.texto` fica vazio e `texto_hash` basta para barrar duplicata e reconciliar o eco.

**Instalação** = um CRM, de uma empresa, num ambiente (`hub_installations`). Fala com o Hub por credencial Bearer opaca (`mhi_…`), guardada só como hash; o segredo aparece **uma vez**, na emissão. Revogar bloqueia chamadas e eventos daquela instalação sem tocar em nenhuma outra empresa.

**Fluxo da conexão** (nada disso pode ser encurtado):
1. `POST /api/v1/instagram/conexoes/iniciar` — o backend do CRM já validou sessão, papel e CSRF **dele**. Volta um link de uso único, 10 min.
2. `GET /conectar/<codigo>` — público, consome o código atomicamente, **fixa o navegador num cookie** e manda para a Meta com `state` próprio.
3. O callback central atende os **dois** fluxos: `state` em `hub_oauth_states` é do painel; em `hub_connect_transactions` é do CRM. No fluxo do CRM o token fica **pendente e cifrado na transação** — nenhuma conexão que já funcionava é tocada antes da confirmação.
4. `resgatar` (uso único, mesma instalação, mesmo gestor e sessão) → `confirmar` (valida cada perfil contra a transação, barra conflito sem revelar a outra empresa, e **inscreve no webhook por você** — o cliente não mexe no painel da Meta).

**Armadilhas:**
- O contexto de cifra do token **muda** na confirmação (transação → autorização). É isso que marca a passagem de pendente para válido.
- A API v1 nunca aceita `empresa_id` do cliente: a empresa sai da credencial. "Não existe" e "é de outra empresa" dão a **mesma** resposta 404.
- O navegador **não** consegue chamar a API v1 (sem CORS, de propósito): é servidor a servidor.
- Eventos são consumidos por **cursor**, não por entrega única — é assim que o CRM se recupera de uma queda. A poda roda junto da leitura, sem cron.
- Envio pelo CRM aceita `Idempotency-Key`; repetir a chave devolve `repetida: true` sem mandar de novo.
- A regra de envio mora em `_envio.js`, usada pelo painel **e** pela API, para as duas não divergirem.

Testes: `test/hub-crm.test.js` (25) cobre credencial, link de uso único, navegador diferente, `state` repetido, referência de outro CRM, perfil fora da transação, mesmo perfil em duas empresas, conexões simultâneas com retornos invertidos, isolamento de leitura/escrita/eventos, idempotência, webhook pendente, desconexão de um perfil só e reconexão sem perder histórico.

## 7.5 Mídia no Direct e caixa exclusiva do dono

Migração `0025_hub_midia.sql` (aditiva) e binding R2 `MIDIA` (reusa o bucket `maninho-criativos-storage`, prefixo `hub-midia/`).

- **O anexo não fica na Meta.** O webhook grava a mensagem com `midia_status='pendente'` e o endereço em `midia_origem`, responde rápido e baixa o arquivo fora do caminho da resposta (`ingerirPendentes` por `waitUntil`) — a URL da Meta expira em minutos. Falhou, vira `falhou` com o motivo; não insiste para sempre.
- `GET /api/midia/:id` serve o arquivo só para o dono, com `nosniff` e suporte a `Range` (é o que faz o áudio tocar sem baixar tudo). O envio de anexo passa por `midia-publica/:token`, URL curta e temporária que só existe para a Meta buscar o arquivo.
- **Caixa exclusiva do dono.** `exigirCaixaInterna` restringe conversas, mensagens, mídia e conexão de perfil à empresa interna (`HUB_EMPRESA_INTERNA`, padrão `maninho-criativos`) e à conta do `ADMIN_EMAIL`. O chat de cliente externo **não** é replicado aqui.
- Front: player de áudio próprio, miniatura com lightbox, vídeo, cartão de arquivo, rolagem infinita para trás (`antes_de`, `tem_mais`) sem perder a posição, e balões agrupados.
- **Armadilhas desta etapa, não repita:** (1) `.lateral` precisa de `position: sticky; height: 100dvh` — sem isso o menu rolava junto com a página; (2) a bolha de imagem precisa de `min-height`, senão colapsa numa listra de 11 px enquanto a imagem não carrega; (3) **a legenda do anexo vem no mesmo evento e sumia da tela** porque `corpoDaMensagem` devolvia só a mídia; (4) no roteiro de teste de mídia, `mid` fixo faz o `INSERT OR IGNORE` ignorar e o download nunca é agendado — use `mid` único por execução; (5) `ingerirPendentes` exige autorização **com token**: uma autorização semeada sem token faz a fila ficar parada em silêncio, sem erro no log.

## 7.6 Conector reutilizável (`pacote-conector/`)

Pacote versionado (`@maninho/conector-hub` 1.0.0, ESM, zero dependências) que roda **no backend do CRM do cliente** e põe o Instagram ao lado do chat que ele já tem. Integre uma vez; cada cliente novo é configuração. Documentação em [pacote-conector/README.md](pacote-conector/README.md).

- `cliente.js` (API v1, com retentativa só em erro temporário e a credencial em propriedade não enumerável), `eventos.js` (cursor: grava mensagem e tarefa de mídia **antes** de avançar), `midias.js` (4 tentativas e desiste), `canal.js` (chave da conversa e `resolverEnvio`), `adaptador.js` (contrato + `avaliarPlataforma`), `migracoes.js` (idempotentes, prefixo `conector_`), `instalador.js`, `adaptadores/sqlite.js`.
- **Regra central do envio:** quem decide é o servidor. WhatsApp pela instância Z-API original, Instagram pelo Hub com o perfil que recebeu. Origem ambígua, canal desabilitado ou janela fechada **bloqueiam** — nunca tenta o outro canal.
- **Identificação:** empresa + canal + conta receptora + identificador externo. Nunca por nome, foto, @ ou telefone parecido.
- `exemplo-crm/` passou a usar o pacote e ganhou um chat de WhatsApp **simulado** (`zapi-simulada.mjs`), duas empresas com planos diferentes (`canais` no config) e filtros Todos/WhatsApp/Instagram. A Z-API real deste repositório (`workers/billing-reminders.js`) **não foi tocada**; um chat de WhatsApp de verdade não existe aqui, por isso é simulado e vem marcado como tal na tela e na API.
- Testes: `test/conector.test.js` (20, sem rede) e o roteiro de ponta a ponta contra o CRM rodando (19 verificações: filtro por canal, isolamento entre empresas, 404 em conversa alheia, envio bloqueado por plano, papel de atendente).

## 7.7 Segurança do Hub diante da Meta

Migração `0026_hub_seguranca.sql` (aditiva) e `hub/functions/api/_seguranca.js`.

**Regra central: a integração externa está DESLIGADA até alguém ligar de propósito.** Para abrir exige-se *três* coisas ao mesmo tempo: `HUB_EXTERNO='ligado'`, a decisão gravada em `hub_flags` e `HUB_AMBIENTE='producao'`. Falta de configuração, tabela ausente ou erro de leitura **fecham** a porta — nunca abrem por omissão. A trava é conferida **a cada chamada**, então alcança credencial emitida antes dela subir. Pontos cobertos: toda a API v1 (`rotaDaInstalacao`), o link público `/conectar/<codigo>`, o ramo do CRM no callback, a criação de empresa e a emissão de credencial. **Exceção de propósito:** desconectar perfil (`revogacao: true`) continua liberado — fechar a porta não pode prender ninguém dentro.

**Porta única de envio** (`liberarEnvio` em `_envio.js`), rodada imediatamente antes de qualquer chamada à Meta, no painel e na API: vínculo completo (sem conta de origem resolvida **não existe envio**, e nunca se escolhe outro perfil como alternativa) → autorização ativa → pausa → espera progressiva → janela de 24 h → limite interno. Falha da Meta vira espera (`hub_envio_recuo`, 30 s/2 min/10 min/30 min) ou parada definitiva em 401/403/409 — nunca "tentar por outra conta, outro token ou outro canal".

**Pausas** (`hub_envio_pausas`): geral, por empresa ou por perfil, com índice único parcial para não duplicar. Pausar **não é revogar**: a autorização segue válida e o recebimento continua. Liberar não dispara acumulado — tudo passa pela validação de novo.

**Armadilhas registradas nesta rodada, não repita:**
1. **`pages deploy` rodado da raiz lê o `wrangler.toml` do site principal.** Em 2026-12-24 isso trocou a configuração do projeto `maninho-hub`: `PUBLIC_HUB_URL` e `HUB_AMBIENTE` sumiram e a binding virou `STORAGE`. Use **sempre** `--cwd hub` (é o que `npm run deploy:hub` faz) e confira as bindings pela API depois.
2. **Variável nova que o código passe a exigir tem de estar no projeto Pages ANTES do deploy.** A trava do dono comparava com `ADMIN_EMAIL`, que nunca foi configurada no Hub: `ehProprietario` dava falso para o próprio dono, tudo voltava 403 e **a caixa apareceu vazia sem mensagem nenhuma**. Hoje `exigirCaixaInterna` responde 503 dizendo qual variável falta. Configuração ausente tem de gritar.
3. **Os imports do Hub sobem até a raiz do repositório** (`../../../functions/api/_utils.js`). Publicar de uma cópia fora do repo quebra o bundle: a cópia precisa ficar como irmã de `hub/`.
4. **Pages de upload direto não aceita "retry deployment"** — para republicar com variável nova é preciso enviar os arquivos de novo.
5. **A etiqueta de permissões da tela não é prova.** Com `config_id`, a Meta ignora o `scope` e usa a configuração do Login Unificado — o que ela concede de fato só se confere no painel dela.

Testes: `test/hub-seguranca.test.js` (19) cobre a tabela de aceite do documento. `test/hub-crm.test.js` passou a chamar `liberarExterno(env)`, que simula a futura liberação **só dentro do teste** — é a única forma de provar isolamento entre empresas com a trava ligada por padrão.

## 7.8 Site principal (`www.maninhocriativos.com.br`)

Projeto Pages **próprio** (`maninho-criativos`), em `site/`: `site/public` (HTML/CSS/JS puros) e `site/functions/_middleware.js` (leva o domínio sem www para o www, 301, mantendo caminho e parâmetros). Deploy: `npm run deploy:site`; o CI **não** publica. Criado em 2026-12-25 a partir do Figma "Maninho-criativos" (arquivo `uIjv0jSTW6M8zpieALoqof`).

- **`1rem = 10px do design`.** O tamanho da raiz acompanha a largura da tela em cada faixa (celular 390, tablet 768, notebook 1280, desktop 1440), então as medidas no CSS são as do Figma. Mudou o design? Altere as variáveis da faixa no topo do `style.css`. Texto fora dessa escala (janela do vídeo, 404) usa px.
- **Não apague `site/wrangler.toml`**: sem ele o wrangler sobe até a raiz e usa a configuração do site de links.
- **Vídeo:** ainda não existe. A capa abre uma janela avisando que está em produção. Para ligar, ponha o caminho em `data-video` no `index.html` (a CSP só aceita arquivo do próprio site; YouTube/Vimeo exigem ajustar `_headers` e `script.js`).
- CSS e JS são referenciados com `?v=N`; imagens em `/assets` ficam 7 dias em cache, então imagem trocada precisa de nome novo.
- O `.pages.dev` sai com `noindex`; o www é o endereço indexável.
- **Política de privacidade do app Google (2026-12-28, publicada em `/privacidade`):** `privacidade.html` + `privacidade.css`, em px. O Google a exige para publicar o app Maninho (Agenda, Meet, envio de e-mail e, desde 2026-12-28, Drive do CRM). Descreve o que o CRM faz de verdade com os dados: mudou `google.ts`, `emails.ts` ou `drive.ts` lá, mude aqui. O texto que cita a exclusão definitiva no Drive (só do que já está na lixeira) vai ao ar junto com a tela do CRM que a permite. A do Hub é outra, só do Instagram.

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
- **CRM (Gestor Maninhos, `crm.`):** repositório próprio em `D:/crm_gestão_maninhos/maninhos-gestor`. A tela **Orçamentos** (`/orcamentos`, API `/api/pedidos`) lê e atualiza a mesma tabela `leads` pela binding D1 `LINKS_DB`, sem cópia; mudar colunas de `leads` afeta o CRM. "Cadastrar como cliente" reaproveita o cliente com o mesmo telefone. Publicada em 2026-12-25.

## 7.9.1 Telefone de qualquer país (2026-12-26)

O CRM passou a aceitar cliente de qualquer lugar, e o formulário público também — o dono vai captar cliente estrangeiro a partir de 2027.

- **A regra mora em `functions/api/_telefone.js`**, cópia de `packages/shared/telefone.ts` do CRM (como `cobranca.js` e `financas.js`). Mudou lá? Gere de novo aqui. O Worker do MCP e o de cobrança **importam esse arquivo direto** (`../../functions/api/_telefone.js`): o wrangler empacota, e é melhor que uma terceira cópia no mesmo repositório.
- **O banco guarda só dígitos com o código do país** (E.164 sem `+`). Normaliza-se na BORDA, uma vez.
- **"Se tem 10 ou 11 dígitos, põe 55" foi removido.** Isso transformava número dos Estados Unidos (`+1` e mais 10 = 11 dígitos) em brasileiro. **Não traga de volta.** Quem tem valor do banco usa `lerGuardado`; quem recebe os dois usa `lerTelefone`.
- **`leads.js` aceita qualquer país.** Sem `+` continua sendo Brasil, conferido de verdade (DDD que existe, celular ou fixo, antispam); com `+` vale a E.164. `public/telefone.js` faz o mesmo na tela, e há teste comparando as duas regras.
- **O painel antigo (`public/admin-ux.js`) ficou como estava**, só Brasil: ele tem banco de clientes próprio e é legado. O CRM é o centro.
- **Validar não é normalizar, e foi esse o erro.** O conector (`crm-escrita.js`) conferia o telefone do cliente e gravava o **texto cru**: o cadastro ficava com a máscara e sem código de país, e a conversa do WhatsApp não casava com o cliente. Agora `prepararCliente` e `prepararLembretes` chamam `normalizarTelefone` antes de gravar. No CRM a trava de verdade ficou no `clientSchema`, que normaliza na entrada — assim tela, API e importação ficam cobertas de uma vez.
  - O **nono dígito nunca foi o problema**: `chaveTelefone` já cuidava dele. Quando a conversa não casar com o cliente, vá ao banco olhar o FORMATO do que está gravado antes de culpar o pareamento.
  - **Este repositório é público: nunca escreva telefone, e-mail ou documento de cliente real aqui**, nem como exemplo de problema.
- Testes: `test/leads.test.js` aqui e `tests/telefone.test.mjs` no CRM.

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
- **Vídeos verticais (2026-12-26, Figma nó `121:153`).** Carrossel de capas 9:16 com play que pulsa a cada 2,06 s, setas, pontos e um `<dialog>` com moldura 9:16. O vídeo só carrega **depois do clique** e é removido ao fechar (é o que para a reprodução). Sem vídeo, a capa abre com "Vídeo em breve". Passo a passo: `manitinha-links/README.md`.
  - **No ar desde 2026-12-26** (commit `65a8c85`; Pages `maninho-manitinha-links` republicado à mão). O binding `STORAGE` foi posto **na configuração do projeto Pages pela API, antes do deploy** — `pages deploy` por upload direto ignora o `[[r2_buckets]]` do `wrangler.toml`, e sem o binding a rota do vídeo responderia 503 sem nada aparecer na tela.
  - **Decisão do dono (2026-12-26): o vídeo é importado do Drive para o nosso R2, uma vez, e servido por nós.** Eu havia proposto subir direto para o R2, sem o Drive no meio; ele preferiu colar o link e o sistema importar. Importar: `functions/api/admin/manitinha-videos.js` (site de links, atrás de `requireAuth`). Servir: `manitinha-links/functions/video/[arquivo].js`, do bucket `maninho-criativos-storage`, prefixo `manitinha-videos/`, com `Range` (sem Range o Safari não toca e não dá para arrastar a linha do tempo).
  - **Nunca busque no Drive a cada visualização.** O Google estrangula o tráfego de uma só origem (*download quota exceeded*) e o vídeo para de abrir. O Drive é lido uma vez, na importação.
  - **O Drive responde 200 com uma página HTML** quando o arquivo não está como "qualquer pessoa com o link". O importador confere o `content-type` e recusa: gravar esse HTML como se fosse o vídeo seria pior que falhar. Teste: `test/manitinha-videos.test.js`.
  - O caminho oficial (`files.get?alt=media`) precisa do secret `GOOGLE_API_KEY`; sem ele o importador tenta o endereço público, que **quebra em arquivo grande**, no aviso de antivírus. Se a importação falhar, é esse o primeiro lugar a olhar.
  - Colar um link do Drive direto no campo `video` continua funcionando como alternativa, mas aí o player é o do Google, num iframe, e os controles **não** aceitam o nosso CSS. Por isso a CSP de `manitinha-links/public/_headers` tem `frame-src https://drive.google.com`; sem isso o iframe é bloqueado **sem erro visível na tela**.
  - Armadilha que mordeu: inserir um bloco de JS com `String.replace(marca, bloco + marca)` **come os `$$`** (na string de substituição, `$$` é escape de `$`), e `$$('...')` virou `$('...')` silenciosamente. O `node --check` passa e o erro só aparece no navegador. Para inserir código, use `slice`/concatenação ou uma função como substituição.

## 7.13 Portfólio (`links.maninhocriativos.com.br/portfolio.html`)

Refeito em 2026-12-27 a partir do nó `65:106` do mesmo Figma. Arquivos: `public/portfolio.html|css|js` e `public/assets/portfolio`. Vai ao ar pelo push na `main`. **O dono avisou que ainda vai mudar o design.**

- **O conteúdo é fixo no HTML.** A aba de portfólio do painel (D1 e R2) não altera mais esta página.
- **Página única, sem guias:** capa, índice, sites, criativos, CRM, mascotes, ensaios, como trabalhamos e sobre nós. Os endereços `#sites`, `#criativos`, `#crm`, `#mascotes` e `#ensaios` levam à seção.
- **`1rem = 10px do design`**, com medidas por faixa (390, 744, 1100 e 1420) nas variáveis do topo do CSS.
- **Pulso Studio** (seção CRM) é uma simulação com dados fictícios: não envia nem grava nada. As etapas usam `data-etapa` e os três exemplos, `data-exemplo`.
- As galerias usam um só `<dialog>` (`data-galeria`). As fotos de ensaio são as de `/ensaio/foto-N.webp`; `arte-N-g.webp` é a versão grande de `arte-N.webp`.
- **Retratos:** `anny.webp` e `thiago.webp`, separados, vindos do Figma. O nome é **Anny**. Não retoque: o dono já recusou uma foto que deformava os rostos.
- A capa "Social Media" é feita em CSS. A fonte `anton-capa.woff2` só tem as letras de SOCIALMED: mudou o texto, gere a fonte de novo.
- As prévias dos sites são capturas fixas. Os links do Behance saíram por não constarem no design.
- O orçamento usa o formulário comum da seção 7.9. No rodapé, o logotipo e o copyright abrem o Instagram da Maninho.

## 7.14 Vigia do servidor de WhatsApp (`maninho-vigia`)

Worker de cron, sem endereço público: `workers/vigia.js`, config `wrangler.vigia.jsonc`, deploy `npm run deploy:vigia` (o CI **não** publica).

- **O que ele faz:** chama `https://maninhos-whatsapp-gateway.onrender.com/saude` a cada 5 minutos, até 3 tentativas, e falha de propósito se nenhuma responder — assim o erro aparece no painel da Cloudflare em vez de passar despercebido.
- **Por que existe:** o gateway roda no plano **gratuito** do Render, que desliga o serviço depois de uns 15 minutos parado. Com ele desligado o WhatsApp cai e mensagem agendada não sai. O gateway já se chama a cada 10 minutos, mas isso só funciona enquanto ele está acordado; dormindo, não há quem rode o relógio dele. **O vigia vem de fora, e é por isso que os dois são necessários.**
- Ele **já estava no ar desde 2026-12-26**, criado fora dos repositórios; o código foi recuperado da Cloudflare e versionado no mesmo dia. A configuração daqui confere com a que está publicada (conferido com `--dry-run`).
- **Num plano pago do Render, este Worker pode ser apagado.**

## 8. Pendências / dívidas conhecidas

1. **Alertas de 3 dias antes** (`finance_alert_deliveries`): schema pronto, lógica de envio **não implementada** no Worker.
2. **Webhook InfinitePay é público e grava a cada chamada** — considerar rate limit. Reenvio do mesmo `transaction_nsu` volta o evento a `received` e reprocessa; ideal ignorar quando a cobrança já está `paid`.
3. O CI não executa `npm test` — vale adicionar um passo.
4. O Worker `maninho-cobrancas` foi publicado pela primeira vez em 2026-09-20 (antes disso nunca existiu na conta). Deploy é manual (`npm run deploy:billing`), com `workers_dev`/`preview_urls` desativados (só cron, sem URL pública). Precisa dos secrets Twilio/Z-API **no próprio Worker** (`npx wrangler secret put NOME --config wrangler.billing.jsonc`); sem eles, SMS/WhatsApp falham com erro registrado (e-mail funciona via binding). O token em `.env.local` precisa de Workers Scripts: Edit.
5. Lixo versionado na raiz: `CRM THIAGO.zip`, `design_handoff_crm_thiago/` (referência de design do CRM) e vários scripts de conversão de imagem (`*.py`, `convert-*.mjs`). Não remover sem confirmar com o dono.
6. `SISTEMA.md` é de 2026-05-31 e está parcialmente desatualizado (arquitetura pré-CRM).

7. **Proposta Carlos Mota — pendências:** (a) falta a seção de **investimento, valores e prazos** (não inventar: pedir os pacotes ao dono); (b) o logotipo do menu foi trocado de "MINDORA" para "CARLOS MOTA" — confirmar se "Mindora" é uma marca real dele; (c) o botão final abre o WhatsApp da Maninho (+55 92 98609-6874) com mensagem pronta; (d) percentuais do simulador/painéis são **ilustrativos** e a página avisa; (e) nunca reintroduzir "5x mais escala"/"3 meses" (sem base); (f) checar sempre em navegador real depois de mexer no envelope (ver "Como testar" abaixo).
8. **Token do Cloudflare** em `.env.local` (Pages, D1, Workers Scripts, DNS Edit, e-mail). O `GH_TOKEN` também fica lá; o push do Git só funciona injetando esse token (o Credential Manager do Windows tem uma credencial sem escrita). Nunca imprimir valores.

9. ~~**Produtos de papelaria — implementada, NÃO publicada.**~~ **Resolvida em 2026-12-26** (commit `e759139`): o código foi commitado junto com as telas do admin e vai ao ar no push. A migration `0018` já estava aplicada **e registrada** no `d1_migrations` do D1 remoto, então o CI não a reaplica. Lição que vale guardar: durante dois meses este arquivo afirmou que estava publicado, quando o que existia era só a tabela no banco. **Conferir no servidor antes de escrever "publicado"** — uma rota que devolve o `index.html` em vez de `401` é o sinal de que ela não existe lá.
10. **Servidor MCP**: depois do primeiro deploy, confirmar que o domínio `mcp.maninhocriativos.com.br` foi criado e que os secrets do Worker estão postos (seção 7.2) — sem `GH_TOKEN` as ferramentas de código falham, sem `CF_API_TOKEN` o `status_sistema` não lista deploys e `propor_deploy` não executa. A fila de aprovação usa só e-mail + senha (sem código por e-mail), ao contrário do painel: quem já tem a senha também entra no admin, então isso não abre superfície nova, mas vale rever se houver mais gente com acesso.
11. **`origin/main` andou por fora desta máquina**: os commits `4097e1a`, `fc21500` e `082d00a` (16/10) criaram `149-codigos-virais/` e `150-codigos-virais/` na raiz do repositório. **Já estão no clone local desde 2026-12-26** (conferido: `origin/main` era ancestral do HEAD, sem divergência), e as duas pastas existem na árvore. Elas são páginas soltas, sem ligação com o site: ninguém as publica e nada as referencia. Continua valendo `git fetch` antes de commitar, porque o repositório recebe envios de fora desta máquina.

## 8.1 Como testar a proposta (aprendizados de 2026-09-20)

- Servir a pasta `proposta/` com um servidor http simples e abrir no Chrome. `/?direto` pula o envelope.
- **Screenshots headless com `--virtual-time-budget` enganam** (transições/animações não acompanham os timers). Para ver a animação de verdade, use o **Chrome DevTools Protocol** por WebSocket a partir do Node (`--remote-debugging-port`, `Page.captureScreenshot` a cada ~100 ms após o clique). Foi assim que se descobriu a aba do envelope passando na frente da carta.
- **Desempenho:** medir gaps de `requestAnimationFrame` em tempo real (via CDP `Runtime.evaluate`, `awaitPromise`), tanto na abertura do envelope quanto rolando a página inteira. Metas atuais: 0 quadros >50 ms; rolagem completa 0 quadros >25 ms.
- Cuidados que já morderam: `overflow:hidden` em ancestor quebra `position:sticky`; `fill-mode: both` em animação anula classe de opacity; `preserve-3d` ignora `z-index`; `transform` e a propriedade CSS `translate` são independentes (usar `translate` para reveal/hover para não brigar com paralaxe); em heredoc do shell, barras invertidas e aspas somem — para patches grandes gravar um arquivo `.js` e executar.

12. **Maninho Hub — no ar, e desde 2026-12-26 commitado** (commit `8a39f3d`; o conector e o CRM de exemplo em `1aa33ae`). O deploy continua sendo **por upload direto** (`npm run deploy:hub`), fora do CI: um `git push` publica o site de links, **não** o Hub. Publicado em 2026-12-24: domínio `maninhohub.maninhocriativos.com.br` (CNAME proxied → `maninho-hub.pages.dev`), projeto Pages `maninho-hub` com a binding `DB` e as variáveis `PUBLIC_HUB_URL`, `HUB_AMBIENTE=teste` e o segredo `HUB_ENCRYPTION_KEY` configurados pela API; migrações `0022` a `0026` aplicadas **e registradas** no `d1_migrations` do D1 remoto (conferido em 2026-12-26: o banco está na `0030`), então o CI não as reaplica.
    - **O git agora reproduz o que está no ar, mas publicar continua manual.** Mudou algo em `hub/`? Rode `npm run deploy:hub`; o push não faz isso por você.
    - **A chave `HUB_ENCRYPTION_KEY` está no `.env.local` e no projeto Pages, e em mais lugar nenhum.** Perdê-la torna ilegível toda credencial da Meta gravada no banco. Precisa de cópia fora da máquina.
    - No deploy, o `.env.local` foi **movido para fora** e o token passado por variável de ambiente, porque o wrangler transforma esse arquivo em vars públicas (o mesmo motivo do `--env-file` vazio no MCP). Conferido depois: só as três variáveis esperadas no projeto. **Repita esse cuidado em todo `deploy:hub`.** Jeito mais seguro, usado em 2026-12-29: publicar de um `git worktree` limpo, que não tem o `.env.local`, com `--cwd <cópia>/hub`.
    - Falta no painel da Meta: cadastrar a URL de redirecionamento e, depois de gerar o token de verificação na tela de Configurações do Hub, a URL de webhook (seção 7.3). Enquanto o token não existir, `GET /api/webhooks/meta/instagram` responde 503 de propósito.
    - `HUB_AMBIENTE` está em `teste`. Vire para `producao` só quando o app estiver *Live* na Meta com acesso avançado — a troca separa credenciais, segredos e autorizações, ou seja, a conexão é refeita do zero.

13. **Checkout da InfinitePay: o que o código resolve e o que não resolve.** Em 2026-12-26 o dono reclamou da página que o cliente abre pelo link de cobrança. Conferido no navegador, em `checkout.infinitepay.io/maninhocriativos/...`:
    - **Etapa "Entrega", pedindo CEP:** resolvida (`options.require_delivery_address: false`, migração `0010` aplicada e CRM publicado em 2026-12-26). **Só funciona com a chave de API preenchida** em Configurações → API Hub: `options` inteiro é ignorado quando só há a InfiniteTag. Conferido no banco que a chave existe (`payment_links.expires = 1`). O link antigo de cada cobrança aberta é trocado no próximo uso, porque `sem_endereco` entra na regra de reaproveitamento.
    - **A foto e o nome no alto da página** (avatar da conta, `$maninhocriativos` e **THIAGO OLIVEIRA SILVA**) vêm do **perfil da conta InfinitePay**, não da API `/links`: nenhum campo do checkout muda isso. Trocar a foto do perfil no aplicativo da InfinitePay põe a logo da Maninho ali; o nome é o do titular e só deixa de ser pessoal numa conta PJ. **Não prometa fazer isso por código.**
    - O **cartão de cobrança** que vai no WhatsApp (`packages/shared/cartao.ts`) **já tem a logo no topo** e está correto — foi conferido renderizando o PNG. Ele é outra coisa, e não foi o que o dono viu.

## 9. Convenções para agentes

- Peça confirmação antes de ações irreversíveis ou externas (migrations remotas manuais, deploy, apagar dados, envio de mensagens reais a clientes).
- Nunca commite segredos nem rode SMS/WhatsApp/e-mail reais em testes; os testes usam stubs.
- Mantenha o padrão do código existente (SQL inline com `?` bindings, `json()` para respostas, erros em pt-BR).
- Ao terminar uma mudança relevante, atualize a seção 7/8 deste arquivo.
- **Este arquivo é a memória do projeto:** leia antes de começar e atualize na mesma tarefa em que algo mudar. `.claude/settings.json` cobra isso ao terminar (`scripts/memoria-check.mjs` compara a data dos arquivos com a da memória).
- **O CRM tem memória própria:** `MEMORIA.md` em `D:/crm_gestão_maninhos/maninhos-gestor`, carregada ao iniciar a sessão. Mudou o CRM? Atualize lá, com um commit para cada mudança.
- **Este repositório é público.** Nada de senhas, dados de clientes ou falhas ainda abertas.
