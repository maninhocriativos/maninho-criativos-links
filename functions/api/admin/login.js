// Login do painel: e-mail e senha, e pronto.
//
// Antes havia um código de 6 dígitos por e-mail em toda entrada. O dono pediu
// para tirar: a recuperação de senha (password-reset) passou a ser a porta que
// depende do e-mail, e o login do dia a dia não depende mais dele.

import { errorResponse, json, rateLimit, readJson, text } from '../_utils.js';
import { hashToken, sessionCookie, verifyPassword } from './_auth.js';

async function sameHash(a, b) {
  const enc = new TextEncoder();
  const [left, right] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a || '')),
    crypto.subtle.digest('SHA-256', enc.encode(b || '')),
  ]);
  const lv = new Uint8Array(left), rv = new Uint8Array(right);
  let result = 0;
  for (let i = 0; i < lv.length; i++) result |= lv[i] ^ rv[i];
  return result === 0 && Boolean(a) && Boolean(b);
}

export async function onRequestPost({ request, env }) {
  try {
    await rateLimit(env, request, 'admin-login', 10, 15 * 60);
    const body = await readJson(request, 2_048);
    const email = text(body.email, { required: true, max: 254 }).toLowerCase();
    const password = text(body.password, { required: true, max: 256 });

    // A conta em admin_users vem primeiro: é a senha que o dono define e troca.
    const user = await env.DB.prepare(
      `SELECT id, status FROM admin_users
       WHERE lower(email) = ? AND status = 'active' AND email_verified_at IS NOT NULL`
    ).bind(email).first();
    let userId = null;
    let autenticado = false;
    if (user) {
      const completo = await env.DB.prepare(`SELECT password_hash FROM admin_users WHERE id = ?`)
        .bind(user.id).first();
      if (await verifyPassword(password, completo.password_hash)) {
        autenticado = true;
        userId = user.id;
      }
    }
    // Acesso legado do proprietário, por variável de ambiente.
    if (!autenticado) {
      const donoEmail = (env.ADMIN_EMAIL || '').trim().toLowerCase();
      if (env.ADMIN_PASSWORD && donoEmail
          && await sameHash(email, donoEmail)
          && await sameHash(password, env.ADMIN_PASSWORD)) {
        autenticado = true;
        userId = null;
      }
    }
    if (!autenticado) return json({ error: 'E-mail ou senha incorretos' }, 401);

    const token = `${crypto.randomUUID()}${crypto.randomUUID()}`;
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM admin_sessions WHERE expires_at <= datetime('now')`),
      env.DB.prepare(`INSERT INTO admin_sessions (token_hash, expires_at, user_id) VALUES (?, datetime('now', '+8 hours'), ?)`)
        .bind(await hashToken(token), userId),
    ]);
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(token, request) });
  } catch (error) { return errorResponse(error); }
}
