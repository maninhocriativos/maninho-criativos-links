// Define, de dentro do painel, a senha que o assistente (MCP) valida.
//
// Quem já está logado aqui é o dono, então não faz sentido pedir outro fator:
// a sessão do painel é a prova. A senha vai para admin_users com PBKDF2 — o
// mesmo banco que o Worker maninho-mcp consulta — e nunca fica em variável
// de ambiente nem em arquivo.

import { errorResponse, HttpError, json, readJson, text } from '../_utils.js';
import { getAuthSession, hashPassword } from './_auth.js';

const SENHA_MINIMA = 10;
const MCP_URL = 'https://mcp.maninhocriativos.com.br';

export async function contaDaSessao(request, env) {
  const session = await getAuthSession(request, env);
  if (!session) throw new HttpError(401, 'Unauthorized');
  // Sessão legada do proprietário vem com user_id nulo.
  if (session.user_id !== null && session.role !== 'admin') {
    throw new HttpError(403, 'Somente administradores configuram o assistente');
  }
  const email = session.user_id === null
    ? text(env.ADMIN_EMAIL, { max: 254 })
    : text(session.email, { max: 254 });
  if (!email) throw new HttpError(500, 'E-mail de administrador não configurado');
  return email;
}

async function contaMcp(env, email) {
  return env.DB.prepare(
    `SELECT id, email, updated_at FROM admin_users
     WHERE lower(email) = ? AND role = 'admin' AND status = 'active'`
  ).bind(email.toLowerCase()).first();
}

export async function onRequestGet({ request, env }) {
  try {
    const email = await contaDaSessao(request, env);
    const conta = await contaMcp(env, email);
    return json({
      email,
      configurada: Boolean(conta),
      atualizada_em: conta?.updated_at || null,
      senha_minima: SENHA_MINIMA,
      mcp_url: `${MCP_URL}/mcp`,
      aprovacoes_url: `${MCP_URL}/aprovacoes`,
    });
  } catch (error) { return errorResponse(error); }
}

export async function onRequestPost({ request, env }) {
  try {
    const email = await contaDaSessao(request, env);
    const body = await readJson(request, 2_048);
    const senha = typeof body.senha === 'string' ? body.senha : '';
    const repetida = typeof body.senha_confirmacao === 'string' ? body.senha_confirmacao : '';
    if (senha.length < SENHA_MINIMA) {
      throw new HttpError(400, `A senha precisa ter pelo menos ${SENHA_MINIMA} caracteres`);
    }
    if (senha.length > 200) throw new HttpError(400, 'Senha longa demais');
    if (senha !== repetida) throw new HttpError(400, 'As duas senhas não são iguais');

    const hash = await hashPassword(senha);
    const existente = await env.DB.prepare(`SELECT id FROM admin_users WHERE lower(email) = ?`)
      .bind(email.toLowerCase()).first();
    if (existente) {
      await env.DB.prepare(
        `UPDATE admin_users SET password_hash = ?, role = 'admin', status = 'active',
         email_verified_at = COALESCE(email_verified_at, datetime('now')),
         approved_at = COALESCE(approved_at, datetime('now')), updated_at = datetime('now'),
         senha_redefinida_em = datetime('now')
         WHERE id = ?`
      ).bind(hash, existente.id).run();
    } else {
      await env.DB.prepare(
        `INSERT INTO admin_users (name, email, password_hash, role, status, email_verified_at, approved_at, senha_redefinida_em)
         VALUES (?, ?, ?, 'admin', 'active', datetime('now'), datetime('now'), datetime('now'))`
      ).bind('Proprietário', email, hash).run();
    }

    // Senha nova derruba o acesso antigo do assistente: tokens e sessões caem.
    await env.DB.prepare(
      `UPDATE mcp_oauth_tokens SET revoked_at = datetime('now')
       WHERE revoked_at IS NULL AND lower(subject) = ?`
    ).bind(email.toLowerCase()).run();
    await env.DB.prepare(`DELETE FROM mcp_sessions WHERE lower(subject) = ?`)
      .bind(email.toLowerCase()).run();
    await env.DB.prepare(
      `INSERT INTO mcp_audit (kind, tool, detail, subject) VALUES ('senha_definida', '', 'definida pelo painel', ?)`
    ).bind(email).run();

    return json({ ok: true, email, mcp_url: `${MCP_URL}/mcp`, aprovacoes_url: `${MCP_URL}/aprovacoes` });
  } catch (error) { return errorResponse(error); }
}
