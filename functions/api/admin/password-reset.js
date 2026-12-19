// "Esqueci minha senha" e "definir senha" (convite) — mesma porta.
//
// POST /api/admin/password-reset  { email }
//   manda um código de 6 dígitos para o e-mail, se ele for de alguém com acesso.
//   A resposta é sempre a mesma, para não revelar quem tem conta aqui.
//
// A troca em si é em password-reset/confirm.js.

import { errorResponse, HttpError, json, rateLimit, readJson, text } from '../_utils.js';
import { hashToken } from './_auth.js';

export function criarCodigo() {
  const valores = new Uint32Array(1);
  crypto.getRandomValues(valores);
  return String(valores[0] % 1_000_000).padStart(6, '0');
}

// O código não depende da senha atual: quem esqueceu a senha não a tem,
// e quem foi convidado ainda não escolheu nenhuma.
export function chaveDoCodigo(challengeId, codigo) {
  return `${challengeId}:${codigo}:password-reset`;
}

function corpoEmail(codigo, convite) {
  const titulo = convite ? 'Crie sua senha de acesso' : 'Redefinir sua senha';
  const texto = convite
    ? 'Você recebeu acesso ao painel da Maninho Criativos. Use o código abaixo para criar sua senha:'
    : 'Use o código abaixo para criar uma nova senha de acesso ao painel Maninho Criativos:';
  return `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:32px;color:#111">
    <h1 style="font-size:22px">${titulo}</h1>
    <p>${texto}</p>
    <p style="font-size:34px;font-weight:700;letter-spacing:8px;margin:28px 0">${codigo}</p>
    <p>O código expira em 30 minutos. Se não foi você quem pediu, ignore este e-mail:
    sem o código ninguém troca a sua senha.</p></div>`;
}

export async function enviarCodigo(env, destino, codigo, { convite = false } = {}) {
  if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) return false;
  const resposta = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: env.RESEND_FROM_EMAIL,
      to: [destino],
      subject: convite ? 'Seu acesso ao painel — Maninho Criativos' : 'Redefinir senha — Maninho Criativos',
      html: corpoEmail(codigo, convite),
      text: `${convite ? 'Código para criar sua senha' : 'Código para redefinir sua senha'}: ${codigo}. Expira em 30 minutos.`,
    }),
  });
  if (!resposta.ok) {
    console.error(JSON.stringify({ level: 'error', route: 'password-reset', status: resposta.status }));
  }
  return resposta.ok;
}

// Registra o desafio e dispara o e-mail. Usado aqui e no convite de usuários.
export async function abrirDesafio(env, { email, userId = null, convite = false }) {
  const challengeId = crypto.randomUUID();
  const codigo = criarCodigo();
  await env.DB.prepare(
    `INSERT INTO admin_login_challenges (id, email, code_hash, expires_at, user_id, purpose)
     VALUES (?, ?, ?, datetime('now', '+30 minutes'), ?, 'password-reset')`
  ).bind(challengeId, email, await hashToken(chaveDoCodigo(challengeId, codigo)), userId).run();
  await env.DB.prepare(`DELETE FROM admin_login_challenges WHERE expires_at <= datetime('now')`).run();
  const enviado = await enviarCodigo(env, email, codigo, { convite });
  if (!enviado) {
    await env.DB.prepare(`DELETE FROM admin_login_challenges WHERE id = ?`).bind(challengeId).run();
    return null;
  }
  return challengeId;
}

export async function onRequestPost({ request, env }) {
  try {
    await rateLimit(env, request, 'admin-password-reset', 6, 15 * 60);
    if (!env.RESEND_API_KEY || !env.RESEND_FROM_EMAIL) {
      throw new HttpError(503, 'Envio de e-mail indisponível no momento');
    }
    const body = await readJson(request, 1_024);
    const email = text(body.email, { required: true, max: 254 }).toLowerCase();

    const usuario = await env.DB.prepare(
      `SELECT id, email FROM admin_users WHERE lower(email) = ? AND status != 'disabled'`
    ).bind(email).first();
    const donoEmail = (env.ADMIN_EMAIL || '').trim().toLowerCase();
    const ehDono = Boolean(donoEmail) && email === donoEmail;

    // Resposta igual para e-mail conhecido ou não: não contamos quem tem conta.
    const generica = json({
      ok: true,
      mensagem: 'Se este e-mail tiver acesso, o código chega em instantes.',
    });
    if (!usuario && !ehDono) return generica;

    const challengeId = await abrirDesafio(env, {
      email: usuario?.email || email,
      userId: usuario?.id || null,
    });
    if (!challengeId) throw new HttpError(502, 'Não foi possível enviar o código agora');
    return json({
      ok: true,
      challenge_id: challengeId,
      mensagem: 'Se este e-mail tiver acesso, o código chega em instantes.',
    });
  } catch (error) { return errorResponse(error); }
}
