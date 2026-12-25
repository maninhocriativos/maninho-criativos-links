// Tela de aprovacoes: onde o dono ve o que o assistente propos, confere a
// previa e decide. So o clique dele executa a acao.

import {
  audit, escapeHtml, randomToken, rateLimit, sameSecret, sha256Hex,
} from './_shared.js';
import { verifyPassword } from '../../functions/api/admin/_auth.js';
import { senhaDoPainel } from '../../functions/api/admin/_senha-painel.js';
import { LOGO } from './ui.js';
import { approveAndRun, getAction, listActions, reject } from './approvals.js';

const COOKIE = 'mcp_aprovacoes';
const SESSION_SECONDS = 8 * 60 * 60;

const STYLE = `
*{box-sizing:border-box}body{margin:0;background:#070b14;color:#e8edf7;
font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;line-height:1.55}
.wrap{max-width:860px;margin:0 auto;padding:32px 20px 72px}
header.top{display:flex;align-items:baseline;justify-content:space-between;gap:16px;
border-bottom:1px solid #1d2742;padding-bottom:16px;margin-bottom:28px;flex-wrap:wrap}
h1{font-size:21px;margin:0}.muted{color:#8b98b5;font-size:13px;margin:0}
.card{background:#0e1424;border:1px solid #1d2742;border-radius:16px;padding:22px;margin-bottom:18px}
.card.warn{border-color:#6b4a1f;background:#17120a}
.card h2{font-size:17px;margin:0 0 8px}
.meta{font-size:12px;color:#5c6782;margin:0 0 14px}
.sum{margin:0 0 14px;color:#c7d2e8}
pre{background:#060a12;border:1px solid #1d2742;border-radius:10px;padding:14px;
overflow:auto;font-size:12.5px;color:#9fb3d4;max-height:420px;margin:0 0 16px;white-space:pre-wrap;word-break:break-word}
.row{display:flex;gap:10px;flex-wrap:wrap}
button{padding:11px 20px;border:0;border-radius:9px;font-size:14px;font-weight:600;cursor:pointer}
.ok{background:#17863f;color:#fff}.ok:hover{background:#126b32}
.no{background:#2a1520;color:#ffb3c4;border:1px solid #5a2435}.no:hover{background:#3a1b2a}
form.inline{display:inline}
.tag{display:inline-block;padding:2px 9px;border-radius:999px;font-size:11px;font-weight:700;
text-transform:uppercase;letter-spacing:.06em}
.tag.pending{background:#2b2206;color:#ffd466}.tag.executed{background:#0c2a18;color:#6ee7a0}
.tag.rejected{background:#2a1118;color:#ff9fb4}.tag.failed{background:#2d1010;color:#ff8f8f}
.tag.expired{background:#1a1f2e;color:#8b98b5}
.empty{text-align:center;color:#5c6782;padding:48px 20px}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{text-align:left;padding:9px 10px;border-bottom:1px solid #16203a}
th{color:#8b98b5;font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.06em}
.flash{padding:12px 15px;border-radius:10px;margin-bottom:22px;font-size:14px}
.flash.good{background:#0c2a18;border:1px solid #1d6b3e;color:#8ff0b5}
.flash.bad{background:#3b1220;border:1px solid #6b1f33;color:#ffb3c4}
.login{max-width:380px;margin:12vh auto}
label{display:block;font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#8b98b5;margin:16px 0 6px}
input{width:100%;padding:12px 14px;border-radius:10px;border:1px solid #243052;background:#070b14;color:#e8edf7;font-size:15px}
input:focus{outline:2px solid #1683ff;outline-offset:1px}
button.full{width:100%;margin-top:22px;background:#1683ff;color:#fff}
a{color:#58a6ff}`;

function html(body, status = 200, headers = {}) {
  return new Response(
    `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Aprovações — Maninho Criativos</title><style>${STYLE}</style></head><body>${body}</body></html>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...headers } },
  );
}

function cookieValue(request, name) {
  for (const part of (request.headers.get('Cookie') || '').split(';')) {
    const [key, ...rest] = part.trim().split('=');
    if (key === name) return decodeURIComponent(rest.join('='));
  }
  return '';
}

export async function currentSession(request, env) {
  const token = cookieValue(request, COOKIE);
  if (!token) return null;
  return env.DB.prepare(
    `SELECT subject FROM mcp_sessions WHERE token_hash = ? AND expires_at > datetime('now')`
  ).bind(await sha256Hex(token)).first();
}

export function loginPage(error = '') {
  return html(`<div class="wrap login">
  ${LOGO}
  <h1>Aprovações</h1>
  <p class="muted">Entre com a conta de administrador para ver o que o assistente propôs.</p>
  ${error ? `<div class="flash bad" style="margin-top:20px">${escapeHtml(error)}</div>` : ''}
  <form method="post" action="/aprovacoes/entrar">
    <label for="email">E-mail</label>
    <input id="email" name="email" type="email" autocomplete="username" required>
    <label for="password">Senha</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required>
    <button class="full" type="submit">Entrar</button>
  </form>
</div>`);
}

async function findAccount(env, email, password) {
  const normalized = String(email || '').trim().toLowerCase();
  const ownerEmail = (env.ADMIN_EMAIL || '').trim().toLowerCase();
  if (env.ADMIN_PASSWORD && ownerEmail
      && await sameSecret(normalized, ownerEmail)
      && await sameSecret(password, env.ADMIN_PASSWORD)) {
    return normalized;
  }
  const user = await env.DB.prepare(
    `SELECT email, password_hash FROM admin_users
     WHERE lower(email) = ? AND status = 'active' AND role = 'admin' AND email_verified_at IS NOT NULL`
  ).bind(normalized).first();
  if (user && (await verifyPassword(password, user.password_hash)
      || await senhaDoPainel(env, normalized, password))) return user.email;
  return null;
}

export async function login(request, env) {
  if (!await rateLimit(env, request, 'aprovacoes-login', 10, 15 * 60)) {
    return loginPage('Muitas tentativas. Aguarde alguns minutos.');
  }
  const form = await request.formData();
  const subject = await findAccount(env, form.get('email'), String(form.get('password') || ''));
  if (!subject) {
    await audit(env, 'aprovacoes_login_falhou', { detail: String(form.get('email') || '').slice(0, 120) });
    return loginPage('E-mail ou senha incorretos.');
  }
  const token = randomToken(32);
  await env.DB.prepare(
    `INSERT INTO mcp_sessions (token_hash, subject, expires_at) VALUES (?, ?, datetime('now', ?))`
  ).bind(await sha256Hex(token), subject, `+${SESSION_SECONDS} seconds`).run();
  await env.DB.prepare(`DELETE FROM mcp_sessions WHERE expires_at <= datetime('now')`).run();
  await audit(env, 'aprovacoes_login', { subject });
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return new Response(null, {
    status: 303,
    headers: {
      Location: '/aprovacoes',
      'Set-Cookie': `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_SECONDS}${secure}`,
    },
  });
}

export async function logout(request, env) {
  const token = cookieValue(request, COOKIE);
  if (token) {
    await env.DB.prepare(`DELETE FROM mcp_sessions WHERE token_hash = ?`).bind(await sha256Hex(token)).run();
  }
  return new Response(null, {
    status: 303,
    headers: { Location: '/aprovacoes', 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` },
  });
}

function actionCard(action) {
  const perigosa = action.tool === 'codigo.commit' || action.tool === 'deploy.publicar';
  return `<article class="card${perigosa ? ' warn' : ''}">
  <h2>${escapeHtml(action.title)}</h2>
  <p class="meta">${escapeHtml(action.tool)} · proposta em ${escapeHtml(action.created_at)} · expira ${escapeHtml(action.expires_at)}</p>
  ${perigosa ? '<p class="sum"><b>Atenção:</b> esta ação mexe no site em produção.</p>' : ''}
  <p class="sum">${escapeHtml(action.summary)}</p>
  ${action.preview ? `<pre>${escapeHtml(action.preview)}</pre>` : ''}
  <div class="row">
    <form class="inline" method="post" action="/aprovacoes/decidir">
      <input type="hidden" name="id" value="${escapeHtml(action.id)}">
      <input type="hidden" name="decisao" value="aprovar">
      <button class="ok" type="submit">Aprovar e executar</button>
    </form>
    <form class="inline" method="post" action="/aprovacoes/decidir">
      <input type="hidden" name="id" value="${escapeHtml(action.id)}">
      <input type="hidden" name="decisao" value="recusar">
      <button class="no" type="submit">Recusar</button>
    </form>
  </div>
</article>`;
}

export async function dashboard(request, env, session) {
  const url = new URL(request.url);
  const ok = url.searchParams.get('ok');
  const erro = url.searchParams.get('erro');
  const [pendentes, historico] = await Promise.all([
    env.DB.prepare(
      `SELECT id, tool, title, summary, preview, created_at, expires_at FROM mcp_actions
       WHERE status = 'pending' AND expires_at > datetime('now') ORDER BY created_at DESC LIMIT 30`
    ).all().then(r => r.results),
    listActions(env, { status: 'todas', limit: 25 }),
  ]);
  const decididas = historico.filter(a => a.status !== 'pending');
  return html(`<div class="wrap">
  ${LOGO}<header class="top">
    <div>
      <h1>Aprovações do assistente</h1>
      <p class="muted">Nada aqui é executado sem o seu clique. Sessão de ${escapeHtml(session.subject)}.</p>
    </div>
    <form method="post" action="/aprovacoes/sair"><button class="no" type="submit">Sair</button></form>
  </header>
  ${ok ? `<div class="flash good">${escapeHtml(ok)}</div>` : ''}
  ${erro ? `<div class="flash bad">${escapeHtml(erro)}</div>` : ''}
  <h2 style="font-size:15px;color:#8b98b5;text-transform:uppercase;letter-spacing:.07em;margin:0 0 14px">
    Aguardando você (${pendentes.length})</h2>
  ${pendentes.length ? pendentes.map(actionCard).join('') : '<div class="card empty">Nenhuma proposta pendente. Quando o assistente pedir alguma alteração, ela aparece aqui.</div>'}
  <h2 style="font-size:15px;color:#8b98b5;text-transform:uppercase;letter-spacing:.07em;margin:36px 0 14px">
    Histórico</h2>
  <div class="card">
  ${decididas.length ? `<table>
    <tr><th>Quando</th><th>Ação</th><th>Situação</th><th>Resultado</th></tr>
    ${decididas.map(a => `<tr>
      <td>${escapeHtml((a.decided_at || a.created_at || '').slice(0, 16))}</td>
      <td>${escapeHtml(a.title)}</td>
      <td><span class="tag ${escapeHtml(a.status)}">${escapeHtml(a.status)}</span></td>
      <td>${escapeHtml(String(a.result || '').slice(0, 160))}</td>
    </tr>`).join('')}
  </table>` : '<p class="muted" style="margin:0">Nada decidido ainda.</p>'}
  </div>
</div>`);
}

export async function decide(request, env, session) {
  const form = await request.formData();
  const id = String(form.get('id') || '');
  const decisao = String(form.get('decisao') || '');
  const destino = new URL('/aprovacoes', request.url);
  try {
    const action = await getAction(env, id);
    if (!action) throw new Error('Ação não encontrada');
    if (decisao === 'recusar') {
      await reject(env, id, session.subject);
      destino.searchParams.set('ok', `Recusado: ${action.title}`);
    } else if (decisao === 'aprovar') {
      const { result } = await approveAndRun(env, id, session.subject);
      destino.searchParams.set('ok', typeof result === 'string' ? result : `Executado: ${action.title}`);
    } else {
      throw new Error('Decisão inválida');
    }
  } catch (error) {
    destino.searchParams.set('erro', error?.message || 'Não foi possível concluir');
  }
  return new Response(null, { status: 303, headers: { Location: destino.toString() } });
}
