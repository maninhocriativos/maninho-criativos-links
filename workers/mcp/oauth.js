// OAuth 2.1 para o servidor MCP: descoberta, registro dinamico do cliente
// (o ChatGPT se registra sozinho), PKCE S256 obrigatorio e login do dono
// com senha + codigo por e-mail, igual ao painel.

import {
  audit, escapeHtml, json, noStore, randomToken, rateLimit,
  sameSecret, sha256Base64Url, sha256Hex,
} from './_shared.js';
// Mesma verificacao de senha do painel: uma fonte so para PBKDF2.
import { verifyPassword } from '../../functions/api/admin/_auth.js';

const ACCESS_TTL_SECONDS = 8 * 60 * 60;
const REFRESH_TTL_DAYS = 30;
const SCOPES = ['maninho.leitura', 'maninho.propor'];

// O endereco publico vem da configuracao, nao do cabecalho Host: assim o
// metadata nao muda se alguem forjar o Host, e bate sempre com o dominio real.
function issuer(request, env) {
  const configurado = (env?.PUBLIC_MCP_URL || '').trim().replace(/\/+$/, '');
  if (configurado) return configurado;
  const url = new URL(request.url);
  return `${url.protocol}//${url.host}`;
}

export function protectedResourceMetadata(request, env) {
  const base = issuer(request, env);
  return json({
    resource: `${base}/mcp`,
    authorization_servers: [base],
    scopes_supported: SCOPES,
    bearer_methods_supported: ['header'],
    resource_name: 'Maninho Criativos',
    resource_documentation: `${base}/`,
  }, 200, noStore());
}

export function authorizationServerMetadata(request, env) {
  const base = issuer(request, env);
  return json({
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/oauth/token`,
    registration_endpoint: `${base}/oauth/register`,
    revocation_endpoint: `${base}/oauth/revoke`,
    scopes_supported: SCOPES,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic', 'none'],
    code_challenge_methods_supported: ['S256'],
  }, 200, noStore());
}

function validRedirect(uri) {
  let parsed;
  try { parsed = new URL(uri); } catch { return false; }
  if (parsed.protocol === 'https:') return true;
  // localhost em http so para desenvolvimento do cliente
  return parsed.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsed.hostname);
}

export async function registerClient(request, env) {
  if (!await rateLimit(env, request, 'register', 20, 3600)) {
    return json({ error: 'too_many_requests' }, 429, noStore());
  }
  let body;
  try { body = await request.json(); } catch { return json({ error: 'invalid_client_metadata' }, 400); }
  const uris = Array.isArray(body?.redirect_uris) ? body.redirect_uris.filter(u => typeof u === 'string') : [];
  if (!uris.length || uris.length > 10 || !uris.every(validRedirect)) {
    return json({ error: 'invalid_redirect_uri', error_description: 'redirect_uris ausente ou invalido' }, 400);
  }
  const clientId = crypto.randomUUID();
  const clientSecret = randomToken(32);
  const name = String(body?.client_name || 'Cliente MCP').slice(0, 120);
  await env.DB.prepare(
    `INSERT INTO mcp_oauth_clients (client_id, client_secret_hash, client_name, redirect_uris) VALUES (?, ?, ?, ?)`
  ).bind(clientId, await sha256Hex(clientSecret), name, JSON.stringify(uris)).run();
  await audit(env, 'oauth_register', { detail: `${name} :: ${uris.join(' ')}` });
  return json({
    client_id: clientId,
    client_secret: clientSecret,
    client_name: name,
    redirect_uris: uris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'client_secret_post',
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_secret_expires_at: 0,
  }, 201, noStore());
}

async function loadClient(env, clientId) {
  if (!clientId) return null;
  const row = await env.DB.prepare(
    `SELECT client_id, client_secret_hash, client_name, redirect_uris FROM mcp_oauth_clients WHERE client_id = ?`
  ).bind(clientId).first();
  if (!row) return null;
  let uris = [];
  try { uris = JSON.parse(row.redirect_uris); } catch { uris = []; }
  return { ...row, redirect_uris: uris };
}

const PAGE_STYLE = `
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#070b14;
font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#e8edf7;padding:24px}
.card{width:100%;max-width:400px;background:#0e1424;border:1px solid #1d2742;border-radius:18px;padding:32px}
h1{font-size:19px;margin:0 0 6px}p.sub{margin:0 0 24px;color:#8b98b5;font-size:14px;line-height:1.5}
label{display:block;font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#8b98b5;margin:16px 0 6px}
input{width:100%;padding:12px 14px;border-radius:10px;border:1px solid #243052;background:#070b14;color:#e8edf7;font-size:15px}
input:focus{outline:2px solid #1683ff;outline-offset:1px;border-color:#1683ff}
button{width:100%;margin-top:24px;padding:13px;border:0;border-radius:10px;background:#1683ff;color:#fff;
font-size:15px;font-weight:600;cursor:pointer}button:hover{background:#0b6fe0}
.err{margin:16px 0 0;padding:11px 13px;border-radius:9px;background:#3b1220;border:1px solid #6b1f33;color:#ffb3c4;font-size:14px}
.app{margin:0 0 20px;padding:11px 13px;border-radius:9px;background:#0a2744;border:1px solid #16406e;font-size:13px;color:#9fc8f5}
.code-input{text-align:center;letter-spacing:10px;font-size:26px;font-weight:700}
.foot{margin-top:20px;font-size:12px;color:#5c6782;text-align:center;line-height:1.5}`;

function page(title, inner) {
  return new Response(
    `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${escapeHtml(title)} — Maninho Criativos</title><style>${PAGE_STYLE}</style></head>
<body><div class="card">${inner}</div></body></html>`,
    { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
  );
}

function hidden(params) {
  return Object.entries(params)
    .map(([key, value]) => `<input type="hidden" name="${escapeHtml(key)}" value="${escapeHtml(value)}">`)
    .join('');
}

function loginPage(params, clientName, error = '') {
  return page('Autorizar acesso', `
    <h1>Autorizar acesso</h1>
    <p class="sub">Entre com a conta de administrador da Maninho Criativos para liberar este aplicativo.</p>
    <div class="app">Aplicativo: <b>${escapeHtml(clientName)}</b></div>
    ${error ? `<div class="err">${escapeHtml(error)}</div>` : ''}
    <form method="post" action="/oauth/authorize">
      ${hidden(params)}
      <label for="email">E-mail</label>
      <input id="email" name="email" type="email" autocomplete="username" required>
      <label for="password">Senha</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required>
      <button type="submit">Continuar</button>
    </form>
    <p class="foot">O aplicativo recebe permissão de leitura e de propor ações.<br>Nenhuma alteração é feita sem a sua aprovação.</p>`);
}

function codePage(challengeId, error = '') {
  return page('Código de acesso', `
    <h1>Código de acesso</h1>
    <p class="sub">Enviamos um código de 6 dígitos para o seu e-mail. Ele expira em 10 minutos.</p>
    ${error ? `<div class="err">${escapeHtml(error)}</div>` : ''}
    <form method="post" action="/oauth/code">
      <input type="hidden" name="challenge_id" value="${escapeHtml(challengeId)}">
      <label for="code">Código</label>
      <input id="code" name="code" class="code-input" inputmode="numeric" pattern="[0-9]{6}"
             maxlength="6" autocomplete="one-time-code" required autofocus>
      <button type="submit">Autorizar</button>
    </form>`);
}

function parseParams(source) {
  return {
    client_id: String(source.get('client_id') || ''),
    redirect_uri: String(source.get('redirect_uri') || ''),
    state: String(source.get('state') || ''),
    code_challenge: String(source.get('code_challenge') || ''),
    code_challenge_method: String(source.get('code_challenge_method') || ''),
    scope: String(source.get('scope') || SCOPES.join(' ')),
    resource: String(source.get('resource') || ''),
    response_type: String(source.get('response_type') || 'code'),
  };
}

async function validateAuthorizeParams(env, params) {
  const client = await loadClient(env, params.client_id);
  if (!client) return { error: 'Aplicativo não reconhecido. Remova e adicione a conexão novamente.' };
  if (!client.redirect_uris.includes(params.redirect_uri)) {
    return { error: 'Endereço de retorno não autorizado para este aplicativo.' };
  }
  if (params.response_type !== 'code') return { error: 'Tipo de resposta não suportado.', redirectable: true };
  if (params.code_challenge_method !== 'S256' || params.code_challenge.length < 43) {
    return { error: 'Este servidor exige PKCE com S256.', redirectable: true };
  }
  return { client };
}

export async function authorizeGet(request, env) {
  const params = parseParams(new URL(request.url).searchParams);
  const check = await validateAuthorizeParams(env, params);
  if (check.error) {
    if (check.redirectable) return redirectError(params, 'invalid_request', check.error);
    return page('Não foi possível autorizar', `<h1>Não foi possível autorizar</h1><p class="sub">${escapeHtml(check.error)}</p>`);
  }
  return loginPage(params, check.client.client_name);
}

function redirectError(params, code, description) {
  const target = new URL(params.redirect_uri);
  target.searchParams.set('error', code);
  target.searchParams.set('error_description', description);
  if (params.state) target.searchParams.set('state', params.state);
  return Response.redirect(target.toString(), 302);
}

function createNumericCode() {
  const values = new Uint32Array(1);
  crypto.getRandomValues(values);
  return String(values[0] % 1_000_000).padStart(6, '0');
}

async function findAccount(env, email, password) {
  const normalized = email.trim().toLowerCase();
  const ownerEmail = (env.ADMIN_EMAIL || '').trim().toLowerCase();
  if (env.ADMIN_PASSWORD && ownerEmail
      && await sameSecret(normalized, ownerEmail)
      && await sameSecret(password, env.ADMIN_PASSWORD)) {
    return { email: ownerEmail, verifier: env.ADMIN_PASSWORD, owner: true };
  }
  const user = await env.DB.prepare(
    `SELECT email, password_hash FROM admin_users
     WHERE lower(email) = ? AND status = 'active' AND role = 'admin' AND email_verified_at IS NOT NULL`
  ).bind(normalized).first();
  if (!user) return null;
  if (!await verifyPassword(password, user.password_hash)) return null;
  return { email: user.email, verifier: user.password_hash, owner: false };
}

async function sendCodeEmail(env, to, code) {
  if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) return false;
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.RESEND_FROM_EMAIL,
      to: [to],
      subject: 'Código para conectar o assistente — Maninho Criativos',
      html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:32px;color:#111">
        <h1 style="font-size:22px">Conectar assistente</h1>
        <p>Um aplicativo está pedindo acesso ao sistema da Maninho Criativos. Use o código abaixo para liberar:</p>
        <p style="font-size:34px;font-weight:700;letter-spacing:8px;margin:28px 0">${code}</p>
        <p>O código expira em 10 minutos. Se não foi você, ignore este e-mail e troque sua senha.</p></div>`,
      text: `Código para conectar o assistente: ${code}. Expira em 10 minutos.`,
    }),
  });
  if (!response.ok) {
    console.error(JSON.stringify({ level: 'error', scope: 'oauth-email', status: response.status }));
  }
  return response.ok;
}

export async function authorizePost(request, env) {
  const form = await request.formData();
  const params = parseParams(form);
  const check = await validateAuthorizeParams(env, params);
  if (check.error) {
    return page('Não foi possível autorizar', `<h1>Não foi possível autorizar</h1><p class="sub">${escapeHtml(check.error)}</p>`);
  }
  if (!await rateLimit(env, request, 'authorize', 10, 15 * 60)) {
    return loginPage(params, check.client.client_name, 'Muitas tentativas. Aguarde alguns minutos.');
  }
  const account = await findAccount(env, String(form.get('email') || ''), String(form.get('password') || ''));
  if (!account) {
    await audit(env, 'oauth_login_falhou', { detail: String(form.get('email') || '').slice(0, 120) });
    return loginPage(params, check.client.client_name, 'E-mail ou senha incorretos.');
  }

  const challengeId = crypto.randomUUID();
  const numericCode = createNumericCode();
  const payload = JSON.stringify({ ...params, subject: account.email });
  await env.DB.prepare(
    `INSERT INTO mcp_login_challenges (id, code_hash, payload, expires_at)
     VALUES (?, ?, ?, datetime('now', '+10 minutes'))`
  ).bind(challengeId, await sha256Hex(`${challengeId}:${numericCode}:${account.verifier}`), payload).run();
  await env.DB.prepare(`DELETE FROM mcp_login_challenges WHERE expires_at <= datetime('now')`).run();

  if (!await sendCodeEmail(env, account.email, numericCode)) {
    await env.DB.prepare(`DELETE FROM mcp_login_challenges WHERE id = ?`).bind(challengeId).run();
    return loginPage(params, check.client.client_name, 'Não foi possível enviar o código de acesso. Tente de novo em instantes.');
  }
  await audit(env, 'oauth_codigo_enviado', { subject: account.email, detail: check.client.client_name });
  return codePage(challengeId);
}

export async function authorizeCode(request, env) {
  const form = await request.formData();
  const challengeId = String(form.get('challenge_id') || '');
  const submitted = String(form.get('code') || '').trim();
  const row = await env.DB.prepare(
    `SELECT id, code_hash, payload, attempts FROM mcp_login_challenges
     WHERE id = ? AND expires_at > datetime('now')`
  ).bind(challengeId).first();
  if (!row) return codePage(challengeId, 'Código expirado. Volte e entre novamente.');
  if (row.attempts >= 5) {
    await env.DB.prepare(`DELETE FROM mcp_login_challenges WHERE id = ?`).bind(challengeId).run();
    return codePage(challengeId, 'Tentativas demais. Volte e entre novamente.');
  }

  const params = JSON.parse(row.payload);
  const account = await env.DB.prepare(
    `SELECT password_hash FROM admin_users WHERE lower(email) = ?`
  ).bind(String(params.subject).toLowerCase()).first();
  const verifier = account?.password_hash || env.ADMIN_PASSWORD || '';
  const expected = await sha256Hex(`${challengeId}:${submitted}:${verifier}`);
  if (expected !== row.code_hash) {
    await env.DB.prepare(`UPDATE mcp_login_challenges SET attempts = attempts + 1 WHERE id = ?`).bind(challengeId).run();
    return codePage(challengeId, 'Código incorreto.');
  }

  await env.DB.prepare(`DELETE FROM mcp_login_challenges WHERE id = ?`).bind(challengeId).run();
  const authCode = randomToken(32);
  await env.DB.prepare(
    `INSERT INTO mcp_oauth_codes (code_hash, client_id, redirect_uri, code_challenge, scope, subject, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, datetime('now', '+5 minutes'))`
  ).bind(
    await sha256Hex(authCode), params.client_id, params.redirect_uri,
    params.code_challenge, params.scope, params.subject,
  ).run();
  await env.DB.prepare(`DELETE FROM mcp_oauth_codes WHERE expires_at <= datetime('now')`).run();
  await audit(env, 'oauth_autorizado', { subject: params.subject, detail: params.client_id });

  const target = new URL(params.redirect_uri);
  target.searchParams.set('code', authCode);
  if (params.state) target.searchParams.set('state', params.state);
  return Response.redirect(target.toString(), 302);
}

function tokenError(code, description, status = 400) {
  return json({ error: code, error_description: description }, status, noStore());
}

async function clientCredentials(request, form) {
  const header = request.headers.get('Authorization') || '';
  if (header.toLowerCase().startsWith('basic ')) {
    try {
      const decoded = atob(header.slice(6));
      const separator = decoded.indexOf(':');
      return {
        id: decodeURIComponent(decoded.slice(0, separator)),
        secret: decodeURIComponent(decoded.slice(separator + 1)),
      };
    } catch { /* cai para o corpo */ }
  }
  return { id: String(form.get('client_id') || ''), secret: String(form.get('client_secret') || '') };
}

export async function tokenEndpoint(request, env) {
  if (!await rateLimit(env, request, 'token', 120, 3600)) return tokenError('slow_down', 'Muitas chamadas', 429);
  const form = await request.formData();
  const grant = String(form.get('grant_type') || '');
  const credentials = await clientCredentials(request, form);
  const client = await loadClient(env, credentials.id);
  if (!client) return tokenError('invalid_client', 'Aplicativo não reconhecido', 401);
  if (client.client_secret_hash && credentials.secret
      && await sha256Hex(credentials.secret) !== client.client_secret_hash) {
    return tokenError('invalid_client', 'Credencial do aplicativo inválida', 401);
  }

  if (grant === 'authorization_code') {
    const code = String(form.get('code') || '');
    const verifier = String(form.get('code_verifier') || '');
    const redirectUri = String(form.get('redirect_uri') || '');
    const row = await env.DB.prepare(
      `SELECT code_hash, client_id, redirect_uri, code_challenge, scope, subject
       FROM mcp_oauth_codes WHERE code_hash = ? AND expires_at > datetime('now')`
    ).bind(await sha256Hex(code)).first();
    if (!row) return tokenError('invalid_grant', 'Código inválido ou expirado');
    // Codigo e de uso unico: some assim que e lido.
    await env.DB.prepare(`DELETE FROM mcp_oauth_codes WHERE code_hash = ?`).bind(row.code_hash).run();
    if (row.client_id !== client.client_id) return tokenError('invalid_grant', 'Código de outro aplicativo');
    if (redirectUri && redirectUri !== row.redirect_uri) return tokenError('invalid_grant', 'Endereço de retorno divergente');
    if (await sha256Base64Url(verifier) !== row.code_challenge) return tokenError('invalid_grant', 'Verificação PKCE falhou');
    return issueTokens(env, client.client_id, row.subject, row.scope);
  }

  if (grant === 'refresh_token') {
    const refresh = String(form.get('refresh_token') || '');
    const row = await env.DB.prepare(
      `SELECT id, client_id, subject, scope FROM mcp_oauth_tokens
       WHERE refresh_hash = ? AND revoked_at IS NULL AND refresh_expires_at > datetime('now')`
    ).bind(await sha256Hex(refresh)).first();
    if (!row || row.client_id !== client.client_id) return tokenError('invalid_grant', 'Renovação inválida');
    await env.DB.prepare(`UPDATE mcp_oauth_tokens SET revoked_at = datetime('now') WHERE id = ?`).bind(row.id).run();
    return issueTokens(env, client.client_id, row.subject, row.scope);
  }

  return tokenError('unsupported_grant_type', 'Tipo de concessão não suportado');
}

async function issueTokens(env, clientId, subject, scope) {
  const accessToken = randomToken(32);
  const refreshToken = randomToken(32);
  await env.DB.prepare(
    `INSERT INTO mcp_oauth_tokens (token_hash, refresh_hash, client_id, subject, scope, expires_at, refresh_expires_at)
     VALUES (?, ?, ?, ?, ?, datetime('now', ?), datetime('now', ?))`
  ).bind(
    await sha256Hex(accessToken), await sha256Hex(refreshToken), clientId, subject, scope,
    `+${ACCESS_TTL_SECONDS} seconds`, `+${REFRESH_TTL_DAYS} days`,
  ).run();
  await env.DB.prepare(
    `DELETE FROM mcp_oauth_tokens WHERE refresh_expires_at <= datetime('now') OR
     (revoked_at IS NOT NULL AND revoked_at <= datetime('now', '-7 days'))`
  ).run();
  return json({
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: ACCESS_TTL_SECONDS,
    refresh_token: refreshToken,
    scope,
  }, 200, noStore());
}

export async function revokeEndpoint(request, env) {
  const form = await request.formData();
  const token = String(form.get('token') || '');
  const hash = await sha256Hex(token);
  await env.DB.prepare(
    `UPDATE mcp_oauth_tokens SET revoked_at = datetime('now')
     WHERE (token_hash = ? OR refresh_hash = ?) AND revoked_at IS NULL`
  ).bind(hash, hash).run();
  return json({}, 200, noStore());
}

// Valida o Bearer do endpoint /mcp. Devolve a sessao ou null.
export async function authenticateBearer(request, env) {
  const header = request.headers.get('Authorization') || '';
  if (!header.toLowerCase().startsWith('bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  const row = await env.DB.prepare(
    `SELECT id, client_id, subject, scope FROM mcp_oauth_tokens
     WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > datetime('now')`
  ).bind(await sha256Hex(token)).first();
  if (!row) return null;
  await env.DB.prepare(`UPDATE mcp_oauth_tokens SET last_used_at = datetime('now') WHERE id = ?`).bind(row.id).run();
  return row;
}

export function unauthorized(request, env) {
  const base = issuer(request, env);
  return json(
    { error: 'invalid_token', error_description: 'Autenticação necessária' },
    401,
    noStore({ 'WWW-Authenticate': `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"` }),
  );
}
