// O que a Manitinha faz a pedido do dono em cima do que já está na Página: chamar no Messenger quem comentou, corrigir e
// apagar post, cuidar de comentário e o relatório. Só a empresa interna; o token de cada Página sai na hora (_facebook.js).

import { HttpError } from '../../../functions/api/_utils.js';
import { acessoDaPagina, naPagina, semResposta } from './_facebook.js';
import { ambienteAtual } from './_hub.js';
import { pausaAtiva } from './_seguranca.js';

const agora = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const DIA = 864e5;

async function abrir(env, perfil) {
  const p = await acessoDaPagina(env, perfil), pausa = await pausaAtiva(env, { companyId: p.companyId });
  if (pausa) throw new HttpError(409, pausa.motivo);
  return p;
}
/** Passo que muda algo lá: sem resposta da Meta, ninguém sabe se valeu, e não se repete. */
async function mudar(env, p, metodo, caminho, corpo) {
  try {
    const r = await naPagina(env, p, metodo, caminho, corpo);
    if (r?.success === false) throw new HttpError(422, 'O Facebook não aceitou a mudança.');
    return r;
  } catch (erro) { if (semResposta(erro)) erro.incerto = true; throw erro; }
}
const comentarioDe = dados => {
  const id = String(dados.comentario_id || '');
  if (!/^[\w-]{5,80}$/.test(id)) throw new HttpError(400, 'Comentário inválido.');
  return id;
};
function postDe(p, dados) {
  const id = String(dados.post_id || '');
  if (!/^\d+_\d+$/.test(id) || !id.startsWith(`${p.paginaId}_`)) throw new HttpError(400, 'Esta publicação não é desta Página.');
  return id;
}

/** Mensagem privada a quem comentou. A Meta aceita uma só por comentário, em até 7 dias; a conversa só segue se a pessoa responder. */
export async function chamarQuemComentou(env, perfil, dados) {
  const id = comentarioDe(dados), texto = String(dados.texto || '').trim();
  if (!texto || texto.length > 1000) throw new HttpError(400, 'A mensagem precisa ter de 1 a 1.000 letras.');
  const p = await abrir(env, perfil);
  const c = await naPagina(env, p, 'GET', `/${id}`, null, { fields: 'can_reply_privately,created_time,from' });
  if (c?.can_reply_privately === false) throw new HttpError(409, 'O Facebook não deixa chamar esta pessoa: ela já foi chamada por este comentário, passou de 7 dias ou não aceita mensagem.');
  const r = await mudar(env, p, 'POST', `/${p.paginaId}/messages`, { recipient: { comment_id: id }, message: { text: texto } });
  // A mensagem já saiu: falha ao anotar aqui não pode virar erro.
  const pessoa = String(r?.recipient_id || '');
  if (pessoa) await (async () => {
    const pagina = await env.DB.prepare('SELECT id FROM hub_fb_paginas WHERE ambiente = ? AND pagina_id = ?').bind(ambienteAtual(env), p.paginaId).first(), em = agora();
    if (!pagina) return;
    const conversa = await env.DB.prepare(
      `INSERT INTO hub_fb_conversas (pagina_ref, participante_id, nome, ultima_mensagem_em) VALUES (?, ?, ?, ?)
       ON CONFLICT (pagina_ref, participante_id) DO UPDATE SET ultima_mensagem_em = excluded.ultima_mensagem_em, nome = CASE WHEN nome = '' THEN excluded.nome ELSE nome END RETURNING id`
    ).bind(pagina.id, pessoa, String(c?.from?.name || '').slice(0, 120), em).first();
    await env.DB.prepare("INSERT OR IGNORE INTO hub_fb_mensagens (conversa_id, mid, direcao, texto, eco, ocorrido_em) VALUES (?, ?, 'saida', ?, 0, ?)").bind(conversa.id, String(r.message_id || `local:${crypto.randomUUID()}`), texto, em).run();
  })().catch(erro => console.error(JSON.stringify({ level: 'error', scope: 'hub:facebook:privada', message: String(erro?.message || '').slice(0, 200) })));
  return { enviada: true };
}

/** Só troca se o texto ainda é o da prévia, e só diz que valeu depois de ler de novo. */
export async function editarPost(env, perfil, dados) {
  const texto = String(dados.texto || '').trim();
  if (!texto || texto.length > 5000) throw new HttpError(400, 'O texto precisa ter de 1 a 5.000 letras.');
  const p = await abrir(env, perfil), id = postDe(p, dados), ler = () => naPagina(env, p, 'GET', `/${id}`, null, { fields: 'message,permalink_url' });
  if (String((await ler())?.message || '') !== String(dados.antes || '')) throw new HttpError(409, 'O post mudou depois da prévia. Nada foi trocado: prepare de novo.');
  await mudar(env, p, 'POST', `/${id}`, { message: texto });
  const depois = await ler().catch(erro => { erro.incerto = true; throw erro; });
  if (String(depois?.message || '').trim() !== texto) throw new HttpError(422, 'O Facebook recebeu o pedido, mas o texto continua como estava. Ele só deixa corrigir post feito pelo nosso sistema.');
  return { link: String(depois.permalink_url || '') };
}
export async function apagarPost(env, perfil, dados) {
  const p = await abrir(env, perfil), id = postDe(p, dados);
  await mudar(env, p, 'DELETE', `/${id}`);
  await env.DB.prepare('DELETE FROM hub_fb_comentarios WHERE publicacao_id = ?').bind(id).run().catch(() => {});
  return { apagado: true };
}

const NO_COMENTARIO = {
  ocultar: id => ['POST', `/${id}`, { is_hidden: true }], mostrar: id => ['POST', `/${id}`, { is_hidden: false }],
  apagar: id => ['DELETE', `/${id}`], curtir: id => ['POST', `/${id}/likes`, {}],
};
export async function cuidarDoComentario(env, perfil, dados) {
  const id = comentarioDe(dados);
  if (!Object.hasOwn(NO_COMENTARIO, dados.fazer)) throw new HttpError(400, 'Ação inválida no comentário.');
  const p = await abrir(env, perfil);
  await mudar(env, p, ...NO_COMENTARIO[dados.fazer](id));
  // Oculto ou apagado sai da fila dela: não se responde em público a um comentário que ninguém vê.
  if (['ocultar', 'apagar'].includes(dados.fazer)) await env.DB.prepare('DELETE FROM hub_fb_comentarios WHERE id = ?').bind(id).run().catch(() => {});
  return { feito: dados.fazer };
}

// As métricas de impressão foram aposentadas pela Meta; estas são as que ficaram no lugar.
const METRICAS = { visualizacoes: 'page_media_view', pessoas_alcancadas: 'page_total_media_view_unique', interacoes: 'page_post_engagements', novos_seguidores: 'page_daily_follows_unique', visitas_ao_perfil: 'page_views_total' };
const PERIODOS = { 7: 'week', 28: 'days_28' };
/** Cada número já vem somado pela Meta no período; o de antes é o do período anterior, do mesmo tamanho. */
export async function relatorioDaPagina(env, perfil, dados) {
  const dias = Number(dados.dias) === 7 ? 7 : 28, p = await acessoDaPagina(env, perfil), hoje = Math.floor(Date.now() / 1000);
  const numero = v => (typeof v?.value === 'number' ? v.value : null);
  const uma = async metrica => {
    const r = await naPagina(env, p, 'GET', `/${p.paginaId}/insights`, null, { metric: metrica, period: PERIODOS[dias], since: hoje - (dias + 4) * 86400, until: hoje });
    const valores = (r?.data?.[0]?.values || []).map(v => ({ v: numero(v), em: Date.parse(String(v.end_time || '').replace(/\+0000$/, 'Z')) })).filter(x => x.v !== null && Number.isFinite(x.em)).sort((a, b) => a.em - b.em);
    const fim = valores.at(-1);
    return fim ? { valor: fim.v, antes: valores.findLast(x => x.em <= fim.em - dias * DIA + 36e5)?.v ?? null, ate: new Date(fim.em).toISOString().slice(0, 10) } : null;
  };
  const recusas = [], numeros = Object.fromEntries(await Promise.all(Object.entries(METRICAS).map(async ([nome, m]) => [nome, await uma(m).catch(erro => { recusas.push(`${nome}: ${String(erro?.message || '').slice(0, 160)}`); return null; })])));
  if (recusas.length === Object.keys(METRICAS).length) throw new HttpError(422, `A Meta não entregou o relatório. ${recusas[0]}`);
  const s = await naPagina(env, p, 'GET', `/${p.paginaId}`, null, { fields: 'followers_count' }).catch(() => null);
  return { pagina: p.nome, dias, seguidores: s?.followers_count ?? null, numeros, ...(recusas.length ? { recusas } : {}) };
}

export const ACOES_DA_PAGINA = { mensagem_privada: chamarQuemComentou, editar_post: editarPost, apagar_post: apagarPost, cuidar_comentario: cuidarDoComentario };
