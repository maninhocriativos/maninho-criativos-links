import { errorResponse, HttpError, integer, json, readJson, text } from '../_utils.js';
import { requireOwner } from './_auth.js';
import { abrirDesafio } from './password-reset.js';

const roles = new Set(['admin', 'editor', 'finance']);

// Convite: o proprietário cria a conta e a pessoa recebe um código por e-mail
// para escolher a própria senha. Ninguém digita senha por ninguém, e é o mesmo
// caminho do "esqueci minha senha".
export async function onRequestPost({ request, env }) {
  try {
    const access = await requireOwner(request, env);
    if (access.denied) return access.denied;
    if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) {
      throw new HttpError(503, 'Envio de e-mail indisponível: não dá para convidar agora');
    }
    const body = await readJson(request, 2_048);
    const name = text(body.name, { required: true, max: 120 });
    const email = text(body.email, { required: true, max: 254 }).toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, 'E-mail inválido');
    const role = text(body.role || 'editor', { required: true, max: 20 });
    if (!roles.has(role)) throw new HttpError(400, 'Perfil de acesso inválido');
    if (email === (env.ADMIN_EMAIL || '').trim().toLowerCase()) {
      throw new HttpError(409, 'Este e-mail já é o do proprietário');
    }
    const existente = await env.DB.prepare(`SELECT id FROM admin_users WHERE lower(email) = ?`)
      .bind(email).first();
    if (existente) throw new HttpError(409, 'Este e-mail já tem cadastro');

    // Sem senha utilizável até a pessoa definir a dela: 'convite' nunca valida
    // como hash PBKDF2, então a conta não entra enquanto o código não for usado.
    const criado = await env.DB.prepare(
      `INSERT INTO admin_users (name, email, password_hash, role, status, email_verified_at, approved_at)
       VALUES (?, ?, 'convite', ?, 'active', datetime('now'), datetime('now')) RETURNING id`
    ).bind(name, email, role).first();

    const challengeId = await abrirDesafio(env, { email, userId: criado.id, convite: true });
    if (!challengeId) {
      await env.DB.prepare(`DELETE FROM admin_users WHERE id = ?`).bind(criado.id).run();
      throw new HttpError(502, 'Não consegui enviar o convite. Tente de novo em instantes.');
    }
    return json({ ok: true, id: criado.id, email, role });
  } catch (error) { return errorResponse(error); }
}

export async function onRequestGet({ request, env }) {
  const access = await requireOwner(request, env);
  if (access.denied) return access.denied;
  const { results } = await env.DB.prepare(`SELECT id,name,email,role,status,email_verified_at,approved_at,created_at FROM admin_users ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, name COLLATE NOCASE`).all();
  return json({ users: results || [] });
}

export async function onRequestPatch({ request, env }) {
  try {
    const access = await requireOwner(request, env);
    if (access.denied) return access.denied;
    const body = await readJson(request, 2_048);
    const id = integer(body.id, { min: 1 });
    const status = text(body.status, { required: true, max: 20 });
    const role = text(body.role || 'editor', { required: true, max: 20 });
    if (!['active', 'disabled'].includes(status)) throw new HttpError(400, 'Status de usuário inválido');
    if (!roles.has(role)) throw new HttpError(400, 'Perfil de acesso inválido');
    const user = await env.DB.prepare(`SELECT id,email_verified_at FROM admin_users WHERE id=?`).bind(id).first();
    if (!user) throw new HttpError(404, 'Usuário não encontrado');
    if (status === 'active' && !user.email_verified_at) throw new HttpError(409, 'O usuário precisa confirmar o e-mail antes da aprovação');
    await env.DB.prepare(`UPDATE admin_users SET status=?,role=?,approved_at=CASE WHEN ?='active' THEN COALESCE(approved_at,datetime('now')) ELSE approved_at END,updated_at=datetime('now') WHERE id=?`)
      .bind(status, role, status, id).run();
    return json({ ok: true });
  } catch (error) { return errorResponse(error); }
}
