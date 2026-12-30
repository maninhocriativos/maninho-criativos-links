// Confirma o código e grava a nova senha. Serve tanto para "esqueci minha
// senha" quanto para o primeiro acesso de quem foi convidado. Ao final já
// entrega a sessão: quem acabou de provar o e-mail e escolher a senha entra.

import { errorResponse, HttpError, json, rateLimit, readJson, text } from '../../_utils.js';
import { hashPassword, hashToken, sessionCookie } from '../_auth.js';
import { chaveDoCodigo } from '../password-reset.js';

const SENHA_MINIMA = 10;

export async function onRequestPost({ request, env }) {
  try {
    await rateLimit(env, request, 'admin-password-reset-confirm', 15, 15 * 60);
    const body = await readJson(request, 2_048);
    const challengeId = text(body.challenge_id, { required: true, max: 64 });
    const codigo = text(body.code, { required: true, min: 6, max: 6 });
    const senha = typeof body.senha === 'string' ? body.senha : '';
    const repetida = typeof body.senha_confirmacao === 'string' ? body.senha_confirmacao : '';

    if (!/^\d{6}$/.test(codigo)) throw new HttpError(401, 'Código inválido ou expirado');
    if (senha.length < SENHA_MINIMA) {
      throw new HttpError(400, `A senha precisa ter pelo menos ${SENHA_MINIMA} caracteres`);
    }
    if (senha.length > 200) throw new HttpError(400, 'Senha longa demais');
    if (senha !== repetida) throw new HttpError(400, 'As duas senhas não são iguais');

    const desafio = await env.DB.prepare(
      `SELECT id, email, user_id, code_hash, purpose FROM admin_login_challenges
       WHERE id = ? AND attempts < 5 AND expires_at > datetime('now')`
    ).bind(challengeId).first();
    await env.DB.prepare(`UPDATE admin_login_challenges SET attempts = attempts + 1 WHERE id = ?`)
      .bind(challengeId).run();
    const esperado = await hashToken(chaveDoCodigo(challengeId, codigo));
    if (!desafio || desafio.purpose !== 'password-reset' || desafio.code_hash !== esperado) {
      throw new HttpError(401, 'Código inválido ou expirado');
    }

    const email = String(desafio.email);
    const hash = await hashPassword(senha);
    let userId = desafio.user_id;
    if (userId) {
      // Trocar a senha nunca aprova nem reativa conta: isso é só do proprietário.
      const trocada = await env.DB.prepare(
        `UPDATE admin_users SET password_hash = ?,
         email_verified_at = COALESCE(email_verified_at, datetime('now')),
         updated_at = datetime('now'), senha_redefinida_em = datetime('now')
         WHERE id = ? AND status = 'active' RETURNING id`
      ).bind(hash, userId).first();
      if (!trocada) throw new HttpError(403, 'Esta conta não está liberada');
    } else {
      // Proprietário sem conta na tabela ainda: cria agora, como admin.
      const existente = await env.DB.prepare(`SELECT id FROM admin_users WHERE lower(email) = ?`)
        .bind(email.toLowerCase()).first();
      if (existente) {
        userId = existente.id;
        await env.DB.prepare(
          `UPDATE admin_users SET password_hash = ?, role = 'admin', status = 'active',
           email_verified_at = COALESCE(email_verified_at, datetime('now')),
           approved_at = COALESCE(approved_at, datetime('now')), updated_at = datetime('now'),
         senha_redefinida_em = datetime('now')
           WHERE id = ?`
        ).bind(hash, userId).run();
      } else {
        const criado = await env.DB.prepare(
          `INSERT INTO admin_users (name, email, password_hash, role, status, email_verified_at, approved_at, senha_redefinida_em)
           VALUES (?, ?, ?, 'admin', 'active', datetime('now'), datetime('now'), datetime('now')) RETURNING id`
        ).bind('Proprietário', email, hash).first();
        userId = criado.id;
      }
    }

    // Senha nova derruba tudo que valia com a antiga.
    await env.DB.prepare(`DELETE FROM admin_login_challenges WHERE id = ? OR lower(email) = ?`)
      .bind(challengeId, email.toLowerCase()).run();
    await env.DB.prepare(`DELETE FROM admin_sessions WHERE user_id = ?`).bind(userId).run();
    await env.DB.prepare(
      `UPDATE mcp_oauth_tokens SET revoked_at = datetime('now')
       WHERE revoked_at IS NULL AND lower(subject) = ?`
    ).bind(email.toLowerCase()).run();
    await env.DB.prepare(`DELETE FROM mcp_sessions WHERE lower(subject) = ?`)
      .bind(email.toLowerCase()).run();

    const token = `${crypto.randomUUID()}${crypto.randomUUID()}`;
    await env.DB.prepare(
      `INSERT INTO admin_sessions (token_hash, expires_at, user_id) VALUES (?, datetime('now', '+8 hours'), ?)`
    ).bind(await hashToken(token), userId).run();
    return json({ ok: true, email }, 200, { 'Set-Cookie': sessionCookie(token, request) });
  } catch (error) { return errorResponse(error); }
}
