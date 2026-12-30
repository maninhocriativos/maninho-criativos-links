// Sessão, permissões, empresa ativa e trilha do Maninho Hub.
//
// Quem pode o quê:
//   • plataforma — o proprietário (sessão legada do painel) e admin_users.role
//     'admin'. Gerencia os segredos do aplicativo e enxerga todas as empresas.
//   • gestor     — conecta e desconecta perfis da empresa dele.
//   • atendente  — só conversas e envio nas contas da empresa dele.
// O navegador nunca decide: a empresa ativa fica na linha da sessão, no banco,
// e toda rota resolve permissão pelo servidor.

import { HttpError, json } from '../../../functions/api/_utils.js';
import { decifrar, hashDe, valorAleatorio } from './_cripto.js';

const COOKIE = 'mh_sessao';
// A sessão não vence para quem usa: 400 dias, o máximo que o navegador aceita, contados de novo a cada visita.
// Só cai ao sair, trocar a senha ou desligar a conta (ver sessaoAtual).
const DURACAO_HORAS = 400 * 24;

export function lerCookie(request, nome = COOKIE) {
  const cru = request.headers.get('Cookie') || '';
  for (const parte of cru.split(';')) {
    const [chave, ...valor] = parte.trim().split('=');
    if (chave === nome) return decodeURIComponent(valor.join('='));
  }
  return '';
}

export function cookieDaSessao(token, request, maxAge = DURACAO_HORAS * 3600) {
  const seguro = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${seguro}`;
}

/**
 * Cookie de CSRF, legível pelo navegador de propósito: a página devolve o valor
 * no cabeçalho X-Hub-CSRF e o servidor compara com o hash guardado na sessão.
 * Ele sozinho não autentica nada — sem o cookie HttpOnly da sessão não vale.
 */
export function cookieCsrf(valor, request, maxAge = DURACAO_HORAS * 3600) {
  const seguro = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `mh_csrf=${encodeURIComponent(valor)}; Path=/; SameSite=Lax; Max-Age=${maxAge}${seguro}`;
}

export function cookieVazio(request) {
  const seguro = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return [
    `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${seguro}`,
    `mh_csrf=; Path=/; SameSite=Lax; Max-Age=0${seguro}`,
  ];
}

/** Ambiente em uso ('teste' ou 'producao'), vindo da configuração do servidor. */
export function ambienteAtual(env) {
  return env?.HUB_AMBIENTE === 'producao' ? 'producao' : 'teste';
}

/**
 * Origem HTTPS confiável. Vem da configuração do servidor, nunca do cabeçalho
 * Host — senão qualquer um redefine para onde a Meta deve responder.
 */
export function origemConfiavel(env) {
  const bruto = String(env?.PUBLIC_HUB_URL || '').trim().replace(/\/+$/, '');
  if (!bruto) return '';
  let url;
  try { url = new URL(bruto); } catch { return ''; }
  // Só https — com a exceção do servidor local, para dar para testar a tela
  // sem certificado. Em produção a origem é sempre https.
  const ehLocal = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ehLocal)) return '';
  return url.origin;
}

/** Os dois endereços que entram no painel da Meta. */
export function enderecos(env) {
  const origem = origemConfiavel(env);
  return {
    origem,
    definida: Boolean(origem),
    redirecionamento: origem ? `${origem}/api/integracoes/instagram/callback` : '',
    webhook: origem ? `${origem}/api/webhooks/meta/instagram` : '',
    caminho_redirecionamento: '/api/integracoes/instagram/callback',
    caminho_webhook: '/api/webhooks/meta/instagram',
  };
}

/** Cria a sessão do Hub e devolve o token do cookie e o token de CSRF. */
export async function abrirSessao(env, { userId, email, papelPlataforma, empresaAtiva }) {
  const token = `${crypto.randomUUID()}${crypto.randomUUID()}`;
  const csrf = valorAleatorio(24);
  await env.DB.prepare(`DELETE FROM hub_sessions WHERE expira_em <= datetime('now')`).run();
  await env.DB.prepare(
    `INSERT INTO hub_sessions (token_hash, user_id, email, papel_plataforma, empresa_ativa, csrf_hash, expira_em)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now', '+${DURACAO_HORAS} hours'))`
  ).bind(await hashDe(token), userId, email, papelPlataforma, empresaAtiva ?? null, await hashDe(csrf)).run();
  return { token, csrf };
}

export async function sessaoAtual(request, env) {
  const token = lerCookie(request);
  if (!token) return null;
  return env.DB.prepare(
    // O papel vale o de agora, não o do dia do login: a sessão dura mais de um ano.
    `SELECT s.id, s.user_id, s.email, s.empresa_ativa, s.csrf_hash,
            CASE WHEN u.role <> 'admin' THEN 'operador' ELSE s.papel_plataforma END AS papel_plataforma,
            u.name AS nome, u.status AS status_usuario
       FROM hub_sessions s
       LEFT JOIN admin_users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expira_em > datetime('now')
        AND (u.id IS NULL OR u.status = 'active')
        AND NOT EXISTS (SELECT 1 FROM admin_users t WHERE t.email = s.email COLLATE NOCASE
                         AND (t.status = 'disabled' OR t.senha_redefinida_em > s.criado_em))`
  ).bind(await hashDe(token)).first();
}

/** Quem usa não é posto para fora: abrir o Hub conta o prazo do zero, no banco e nos cookies. */
export async function renovarSessao(request, env, sessao) {
  await env.DB.prepare(`UPDATE hub_sessions SET expira_em = datetime('now', '+${DURACAO_HORAS} hours') WHERE id = ?`).bind(sessao.id).run();
  const csrf = lerCookie(request, 'mh_csrf');
  return [cookieDaSessao(lerCookie(request), request), ...(csrf ? [cookieCsrf(csrf, request)] : [])];
}

export async function encerrarSessao(request, env) {
  const token = lerCookie(request);
  if (!token) return;
  await env.DB.prepare(`DELETE FROM hub_sessions WHERE token_hash = ?`).bind(await hashDe(token)).run();
}

/** Exige sessão válida. Devolve { sessao } ou { negado }. */
export async function exigirSessao(request, env) {
  const sessao = await sessaoAtual(request, env);
  if (!sessao) return { negado: json({ error: 'Faça login para continuar' }, 401) };
  return { sessao };
}

/** Em toda escrita: cookie SameSite não basta, o cabeçalho tem de bater. */
export async function exigirCsrf(request, sessao) {
  const enviado = request.headers.get('X-Hub-CSRF') || '';
  if (!enviado || !sessao?.csrf_hash) throw new HttpError(403, 'Requisição sem verificação de origem');
  if (await hashDe(enviado) !== sessao.csrf_hash) throw new HttpError(403, 'Verificação de origem inválida');
}

export function ehPlataforma(sessao) {
  return sessao?.papel_plataforma === 'plataforma';
}

/**
 * O PROPRIETÁRIO, e só ele.
 *
 * `papel_plataforma` não serve aqui: qualquer conta com role 'admin' o recebe.
 * A caixa de entrada direta do Hub é do Thiago, então a identidade é o e-mail
 * do dono configurado no servidor. Nem ser gestor, nem escolher a empresa no
 * navegador, nem conhecer um id dá esse acesso.
 */
export function ehProprietario(env, sessao) {
  const dono = String(env?.ADMIN_EMAIL || '').trim().toLowerCase();
  const quem = String(sessao?.email || '').trim().toLowerCase();
  return Boolean(dono) && Boolean(quem) && dono === quem;
}

/** Identificador da empresa interna da Maninho. */
export function empresaInterna(env) {
  return String(env?.HUB_EMPRESA_INTERNA || 'maninho-criativos').trim().toLowerCase();
}

/**
 * Caixa interna: exige o proprietário E que a empresa ativa seja a da Maninho.
 * Negado por padrão — se faltar qualquer uma das duas condições, não passa.
 */
export async function exigirCaixaInterna(env, sessao) {
  // Configuração ausente tem de GRITAR. Sem ADMIN_EMAIL no projeto, esta trava
  // negava o próprio dono e a caixa aparecia vazia, sem explicação — foi o que
  // aconteceu em produção em 2026-12-24. Agora a mensagem diz o que falta.
  if (!String(env?.ADMIN_EMAIL || '').trim()) {
    throw new HttpError(503, 'Configuração ausente no servidor: ADMIN_EMAIL não está definida neste ambiente, então o Hub não consegue reconhecer o proprietário.');
  }
  if (!ehProprietario(env, sessao)) {
    throw new HttpError(403, 'Esta área é exclusiva do proprietário da plataforma.');
  }
  const empresa = await exigirEmpresa(env, sessao, 'gestor');
  const linha = await env.DB.prepare(`SELECT slug FROM hub_companies WHERE id = ?`).bind(empresa.id).first();
  if (!linha || String(linha.slug).toLowerCase() !== empresaInterna(env)) {
    throw new HttpError(403, 'A caixa de entrada do Hub atende só a empresa interna da Maninho. As empresas clientes atendem pelo CRM delas.');
  }
  return empresa;
}

export async function exigirPlataforma(request, env) {
  const { sessao, negado } = await exigirSessao(request, env);
  if (negado) return { negado };
  if (!ehPlataforma(sessao)) {
    return { negado: json({ error: 'Somente o administrador da plataforma gerencia as credenciais do aplicativo' }, 403) };
  }
  return { sessao };
}

/** Empresas que esta sessão pode ver. Plataforma vê todas as ativas. */
export async function empresasAutorizadas(env, sessao) {
  if (ehPlataforma(sessao)) {
    const todas = await env.DB.prepare(
      `SELECT id, nome, slug, 'gestor' AS papel FROM hub_companies WHERE status = 'ativa' ORDER BY nome`
    ).all();
    return todas.results || [];
  }
  const minhas = await env.DB.prepare(
    `SELECT c.id, c.nome, c.slug, cu.papel
       FROM hub_company_users cu
       JOIN hub_companies c ON c.id = cu.company_id
      WHERE lower(cu.email) = lower(?) AND c.status = 'ativa'
      ORDER BY c.nome`
  ).bind(sessao.email).all();
  return minhas.results || [];
}

/**
 * Resolve a empresa ativa pela sessão e confirma o papel exigido.
 * `minimo` é 'atendente' (ler e responder) ou 'gestor' (conectar perfis).
 */
export async function exigirEmpresa(env, sessao, minimo = 'atendente') {
  const autorizadas = await empresasAutorizadas(env, sessao);
  if (!autorizadas.length) throw new HttpError(403, 'Seu acesso ainda não foi vinculado a nenhuma empresa');
  const ativa = autorizadas.find(empresa => empresa.id === sessao.empresa_ativa) || null;
  if (!ativa) throw new HttpError(409, 'Selecione a empresa antes de continuar');
  if (minimo === 'gestor' && ativa.papel !== 'gestor') {
    throw new HttpError(403, 'Somente o gestor autorizado desta empresa pode conectar perfis');
  }
  return ativa;
}

export async function trocarEmpresa(env, sessao, companyId) {
  const autorizadas = await empresasAutorizadas(env, sessao);
  const alvo = autorizadas.find(empresa => empresa.id === companyId);
  if (!alvo) throw new HttpError(403, 'Empresa fora do seu acesso');
  await env.DB.prepare(`UPDATE hub_sessions SET empresa_ativa = ? WHERE id = ?`).bind(alvo.id, sessao.id).run();
  return alvo;
}

/** Configuração do aplicativo da Meta no ambiente em uso. */
export async function configMeta(env) {
  const ambiente = ambienteAtual(env);
  const linha = await env.DB.prepare(
    `SELECT ambiente, nome, app_id, config_id, config_id_anuncios, graph_version, dialogo_url, atualizado_em, atualizado_por
       FROM hub_meta_app WHERE ambiente = ?`
  ).bind(ambiente).first();
  return linha || { ambiente, nome: 'Maninho Hub', app_id: '', config_id: '', config_id_anuncios: '', graph_version: 'v27.0', dialogo_url: '' };
}

/**
 * Contexto autenticado dos segredos do aplicativo.
 *
 * Amarra a cifra ao escopo e ao ambiente — e de propósito NÃO ao app_id: esse
 * campo é editável na tela, e amarrar a ele deixaria o segredo ilegível assim
 * que alguém corrigisse um dígito do ID. O token de cada autorização, esse sim,
 * é amarrado ao app e à empresa (ver _instagram.js), porque lá são imutáveis.
 */
export function contextoSegredo(escopo, ambiente) {
  return { escopo, ambiente, registro: escopo, app: '', empresa: '' };
}

/**
 * App Secret da Meta. Prefere o cofre (segredo do Worker) e cai para o banco.
 * O valor nunca sai daqui para o navegador.
 */
export async function segredoDoApp(env) {
  const ambiente = ambienteAtual(env);
  const doCofre = String(env?.META_APP_SECRET || '').trim();
  if (doCofre) return { valor: doCofre, origem: 'cofre' };
  const linha = await env.DB.prepare(
    `SELECT cifra, iv, versao_chave, aad FROM hub_secrets WHERE escopo = 'meta_app_secret' AND ambiente = ?`
  ).bind(ambiente).first();
  if (!linha) return { valor: '', origem: null };
  return { valor: await decifrar(env, linha, contextoSegredo('meta_app_secret', ambiente)), origem: 'banco' };
}

/** Token de verificação do webhook, usado só para comparação. */
export async function tokenVerificacao(env) {
  const ambiente = ambienteAtual(env);
  const linha = await env.DB.prepare(
    `SELECT cifra, iv, versao_chave, aad FROM hub_secrets WHERE escopo = 'webhook_verify_token' AND ambiente = ?`
  ).bind(ambiente).first();
  if (!linha) return '';
  return decifrar(env, linha, contextoSegredo('webhook_verify_token', ambiente));
}

/** Trilha: ator, ação, data e resultado. Nunca o segredo. */
export async function registrar(env, { ator = '', acao, companyId = null, alvo = '', resultado = 'ok', detalhe = '' }) {
  try {
    await env.DB.prepare(
      `INSERT INTO hub_audit (ator, acao, company_id, alvo, resultado, detalhe) VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(ator, acao, companyId, String(alvo).slice(0, 200), resultado, String(detalhe).slice(0, 500)).run();
  } catch (erro) {
    console.error(JSON.stringify({ level: 'error', scope: 'hub:auditoria', acao, message: erro?.message }));
  }
}

/**
 * Campo de segredo: vazio na edição preserva o valor anterior.
 * Devolve null quando não há nada a gravar.
 */
export function segredoEnviado(valor) {
  const texto = typeof valor === 'string' ? valor.trim() : '';
  return texto ? texto : null;
}
