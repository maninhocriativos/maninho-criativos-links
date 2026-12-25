import { errorResponse, HttpError, json, rateLimit, readJson, text } from './_utils.js';

// Só dígitos, sempre com o código do país. Sem "+", assume Brasil.
export function normalizePhone(value) {
  const raw = String(value ?? '').trim();
  if (!/^[+\d\s().-]{8,30}$/.test(raw)) return '';
  let digits = raw.replace(/\D/g, '');
  if (!raw.startsWith('+') && !digits.startsWith('00')) {
    digits = digits.replace(/^0/, '');
    if (digits.length === 10 || digits.length === 11) digits = `55${digits}`;
    else if (!/^55\d{10,11}$/.test(digits)) return '';
  }
  digits = digits.replace(/^00/, '');
  if (digits.startsWith('55')) return /^55[1-9]{2}\d{8,9}$/.test(digits) ? digits : '';
  return /^\d{8,15}$/.test(digits) ? digits : '';
}

// Aceita @usuario, usuario ou o endereço do perfil; devolve @usuario.
export function normalizeInstagram(value) {
  const user = String(value ?? '').trim()
    .replace(/^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\//i, '')
    .replace(/^@/, '').replace(/[/?#].*$/, '').toLowerCase();
  return /^[a-z0-9._]{1,30}$/.test(user) ? `@${user}` : '';
}

// Formulário novo: quatro campos obrigatórios, origem e identificador do pedido.
async function saveRequest(env, request, body) {
  await rateLimit(env, request, 'lead-form', 20, 60 * 60);
  const requestId = text(body.request_id, { max: 60 });
  if (!/^[0-9a-f-]{36}$/i.test(requestId)) throw new HttpError(400, 'Pedido inválido');
  const name = text(body.name, { required: true, max: 100 });
  const phone = normalizePhone(body.phone);
  if (!phone) throw new HttpError(400, 'Telefone inválido');
  const instagram = normalizeInstagram(body.instagram);
  if (!instagram) throw new HttpError(400, 'Perfil do Instagram inválido');
  const message = text(body.message, { required: true, max: 2_000 });
  const service = text(body.service, { max: 120 });
  const origin = text(body.origin, { max: 80 });
  // Repetir o mesmo pedido atualiza a linha em vez de criar outra.
  await env.DB.prepare(
    `INSERT INTO leads (name, phone, instagram, service, message, page, origin, request_id)
     VALUES (?, ?, ?, ?, ?, 'links', ?, ?)
     ON CONFLICT(request_id) DO UPDATE SET name = excluded.name, phone = excluded.phone,
       instagram = excluded.instagram, message = excluded.message`
  ).bind(name, phone, instagram, service || null, message, origin || null, requestId).run();
  return json({ ok: true }, 201);
}

export async function onRequestPost({ request, env }) {
  try {
    const body = await readJson(request);
    if (body?.request_id) return await saveRequest(env, request, body);

    // Formulário do portfólio (formato antigo).
    await rateLimit(env, request, 'lead', 5, 60 * 60);
    const name = text(body.name, { required: true, max: 100 });
    const phone = text(body.phone, { required: true, max: 30 });
    const instagram = text(body.instagram, { max: 100 });
    const service = text(body.service, { max: 120 });
    const message = text(body.message, { max: 2_000 });
    const page = ['links', 'portfolio'].includes(body.page) ? body.page : 'links';
    if (!/^[+\d\s().-]{8,30}$/.test(phone)) return json({ error: 'WhatsApp inválido' }, 400);
    await env.DB.prepare(
      `INSERT INTO leads (name, phone, instagram, service, message, page) VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(name, phone, instagram || null, service || null, message || null, page).run();
    return json({ ok: true }, 201);
  } catch (error) { return errorResponse(error); }
}
