// "Toca Evidencias": musica no iPhone do dono, pelo Apple Music. Aqui so se guarda o pedido e se avisa o CRM com o id.
// Quem acha a musica e manda o e-mail que aciona o atalho e o CRM (functions/api/_lib/musica.ts). O Spotify fica de fora: a regra
// dele proibe assistente de IA que o controle.

import { McpError, requireText } from './_shared.js';
import { crmDb } from './crm.js';

const CHAVE = 'celular_musica';

export async function prepararMusica(env, d) {
  const musica = requireText(d.musica, 'musica', { max: 120 }), artista = requireText(d.artista, 'artista', { max: 120, required: false }) || '';
  const nome = artista ? `${musica}, de ${artista}` : musica;
  return { title: `Tocar no iPhone: ${nome}`.slice(0, 200), summary: 'Toca no Apple Music do Thiago', preview: nome, payload: { musica, artista } };
}

export async function tocarMusica(env, p) {
  if (!env.CRM_URL) throw new McpError('O CRM não está configurado neste servidor.', 'sem_crm');
  const db = crmDb(env), id = crypto.randomUUID(), em = new Date().toISOString();
  await db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .bind(CHAVE, JSON.stringify({ id, musica: p.musica, artista: p.artista, em }), em).run();
  const r = await fetch(`${env.CRM_URL}/api/manitinha/musica`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }), signal: AbortSignal.timeout(25000),
  }).catch(() => null);
  const l = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(CHAVE).first();
  let s = {};
  try { s = JSON.parse(l?.value || '{}'); } catch { /* segue como falha */ }
  if (s.id === id && s.falha) throw new McpError(`Não consegui mandar a música: ${s.falha}. Conte isso a ele.`, 'musica');
  if (!r?.ok) throw new McpError('O CRM não respondeu agora, e não dá para saber se o pedido saiu. Conte a ele.', 'musica');
  const nome = s.id === id && s.link ? `${s.musica}, de ${s.artista}` : [p.musica, p.artista].filter(Boolean).join(', de ');
  return `pedido enviado ao iPhone: ${nome}. Pode levar alguns minutos, e daqui não dá para ver se tocou: diga que mandou, nunca que já está tocando.`;
}
