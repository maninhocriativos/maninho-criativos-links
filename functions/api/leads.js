import { errorResponse, HttpError, json, rateLimit, readJson, text } from './_utils.js';

const DDDS = new Set(('11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38 41 42 43 44 45 46 47 48 49 '
  + '51 53 54 55 61 62 63 64 65 66 67 68 69 71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 91 92 93 94 95 96 97 98 99').split(' '));

// Faixas do formulário (public/script.js usa os mesmos textos).
export const BUDGETS = ['Até R$ 500', 'R$ 500 a R$ 1.000', 'R$ 1.000 a R$ 3.000',
  'R$ 3.000 a R$ 5.000', 'R$ 5.000 a R$ 10.000', 'Acima de R$ 10.000'];

// Telefone brasileiro com DDD existente: celular (9 + 8 dígitos) ou fixo (8 dígitos).
// Devolve só dígitos com o código do país, ou '' se não puder ser um número real.
export function normalizePhone(value) {
  const raw = String(value ?? '').trim();
  if (!/^\+?[\d\s().-]{8,30}$/.test(raw)) return '';
  let digits = raw.replace(/\D/g, '').replace(/^0+/, '');
  if (digits.startsWith('55') && (digits.length > 11 || raw.startsWith('+'))) digits = digits.slice(2);
  else if (raw.startsWith('+')) return '';
  const number = digits.slice(2);
  if (!DDDS.has(digits.slice(0, 2)) || !/^(9\d{8}|[2-5]\d{7})$/.test(number)) return '';
  if (/^(\d)\1+$/.test(number.slice(-8)) || /(12345678|87654321)$/.test(number)) return '';
  return `55${digits}`;
}

export function normalizeEmail(value) {
  const email = String(value ?? '').trim().toLowerCase();
  return email.length <= 120 && /^[a-z0-9_+-]+(\.[a-z0-9_+-]+)*@([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}$/.test(email) ? email : '';
}

// Confere no DNS se o domínio recebe e-mail. Só o domínio sai daqui, nunca o
// endereço. Se a consulta falhar, deixa passar para não perder um cliente real.
export async function emailDomainExists(email) {
  const consultar = async type => {
    const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(email.split('@')[1])}&type=${type}`;
    const res = await fetch(url, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error('dns');
    return res.json();
  };
  try {
    const mx = await consultar('MX');
    if (mx.Status === 3) return false;
    if (mx.Status !== 0) return true;
    const registros = (mx.Answer || []).filter(r => r.type === 15);
    if (registros.length) return registros.some(r => !/^\d+\s+\.$/.test(r.data));
    const a = await consultar('A');
    return a.Status !== 0 || (a.Answer || []).some(r => r.type === 1);
  } catch { return true; }
}

// Aceita @usuario, usuario ou o endereço do perfil; devolve @usuario.
export function normalizeInstagram(value) {
  const user = String(value ?? '').trim()
    .replace(/^(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\//i, '')
    .replace(/^@/, '').replace(/[/?#].*$/, '').toLowerCase();
  return /^(?=.*[a-z0-9])[a-z0-9._]{1,30}$/.test(user) ? `@${user}` : '';
}

// Formulários das páginas da Manitinha (campanhas e links): não pedem e-mail nem faixa de orçamento.
// A chave é a origem enviada pela página; o texto é o que aparece no CRM.
const MANITINHA = ['https://manitinha.maninhocriativos.com.br', 'https://linksmanitinha.maninhocriativos.com.br'];
const FORMULARIOS = {
  prompts_acesso: ['Manitinha: conhecer os prompts', 'Coleção Maninho Prompts'],
  prompts_duvida: ['Manitinha: dúvida', 'Dúvida'],
  manitinha_publi: ['Manitinha: contratar', 'Publicidade com a Manitinha'],
  maninho_mascote_3d: ['Manitinha: criar mascote', 'Mascote 3D'],
};

// Formulário da página de links, do portfólio e do site principal: todos os campos são obrigatórios. Devolve o
// campo recusado, para a tela mostrar o erro no lugar certo.
async function saveRequest(env, request, body) {
  await rateLimit(env, request, 'lead-form', 20, 60 * 60);
  const requestId = text(body.request_id, { max: 60 });
  if (!/^[0-9a-f-]{36}$/i.test(requestId)) throw new HttpError(400, 'Pedido inválido');
  const recusar = (field, error) => json({ error, field }, 400);
  const daManitinha = MANITINHA.includes(request.headers.get('Origin'));
  const formulario = daManitinha && Object.hasOwn(FORMULARIOS, body.origin) ? FORMULARIOS[body.origin] : null;
  if (daManitinha && !formulario) throw new HttpError(400, 'Pedido inválido');

  const name = text(body.name, { max: 100 }).replace(/\s+/g, ' ');
  if (!/^\p{L}[\p{L}'’.-]*( [\p{L}'’.-]+)+$/u.test(name)) return recusar('name', 'Informe nome e sobrenome');
  const phone = normalizePhone(body.phone);
  if (!phone) return recusar('phone', 'Número inválido');
  const email = normalizeEmail(body.email);
  if (!email && !formulario) return recusar('email', 'E-mail inválido');
  const instagram = normalizeInstagram(body.instagram);
  if (!instagram) return recusar('instagram', 'Perfil inválido');
  if (!formulario && !BUDGETS.includes(body.budget)) return recusar('budget', 'Escolha uma');
  let message = text(body.message, { max: 2_000 });
  if ((message.match(/\p{L}/gu) || []).length < 10) return recusar('message', 'Conte um pouco mais');
  if (!formulario && !await emailDomainExists(email)) return recusar('email', 'E-mail não existe');

  // Pedido que nasceu de um ensaio leva a campanha e a foto escolhidas.
  const reference = formulario ? text(body.reference, { max: 60 }) : '';
  if (reference) message = `Campanha: ${reference}\n${message}`;
  const service = formulario ? formulario[1] : text(body.service, { max: 120 });
  const origin = formulario ? formulario[0] : text(body.origin, { max: 80 });
  // Repetir o mesmo pedido atualiza a linha em vez de criar outra.
  await env.DB.prepare(
    `INSERT INTO leads (name, phone, email, instagram, budget, service, message, page, origin, request_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(request_id) DO UPDATE SET name = excluded.name, phone = excluded.phone, email = excluded.email,
       instagram = excluded.instagram, budget = excluded.budget, message = excluded.message`
  ).bind(name, phone, formulario ? null : email, instagram, formulario ? null : body.budget, service || null, message, body.page === 'portfolio' ? 'portfolio' : 'links', origin || null, requestId).run();
  return json({ ok: true }, 201);
}

// O site principal e as páginas da Manitinha enviam a partir de outro endereço.
const SITES = ['https://www.maninhocriativos.com.br', ...MANITINHA];
function liberar(request, response) {
  const origin = request.headers.get('Origin');
  response.headers.set('Vary', 'Origin');
  if (SITES.includes(origin)) response.headers.set('Access-Control-Allow-Origin', origin);
  return response;
}

export function onRequestOptions({ request }) {
  return liberar(request, new Response(null, { status: 204, headers: {
    'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400',
  } }));
}

export async function onRequestPost({ request, env }) {
  try { return liberar(request, await saveRequest(env, request, await readJson(request))); }
  catch (error) { return liberar(request, errorResponse(error)); }
}
