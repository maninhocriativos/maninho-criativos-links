// Quando o dono marca @manitinhaa num post do perfil pessoal dele, ela comenta lá.
//
// A Meta só avisa por webhook (campo "mentions"), com os números do post e do comentário. Aqui se confere de quem é o post:
// só o do dono entra. Vai para hub_comentarios, com id "m_<post>[_<comentário>]", e segue o caminho dos outros comentários.
// Story e perfil privado a Meta não avisa.

import { HttpError } from '../../../functions/api/_utils.js';
import { ambienteAtual, configMeta } from './_hub.js';
import { contaAutorizada, tokenDaConta } from './_instagram.js';
import { assinarMensagens, chamarGraph, verificarInscricao } from './_meta.js';

export const MARCADA = 'manitinhaa', DONOS_DO_POST = ['tthisilva'];
/** Quem marcou num comentário: a Meta não diz o nome. */
export const SEM_NOME = 'desconhecido';
const NUMERO = /^\d{5,30}$/;

export function normalizarMencoes(payload) {
  if (payload?.object !== 'instagram') return [];
  return (payload.entry || []).flatMap(e => (e?.changes || []).filter(m => m?.field === 'mentions').map(m => ({
    igUserId: String(e.id || ''), post: String(m.value?.media_id || ''), comentario: String(m.value?.comment_id || ''),
  }))).filter(m => m.igUserId && NUMERO.test(m.post) && (!m.comentario || NUMERO.test(m.comentario)));
}

const idDaMencao = m => `m_${m.post}${m.comentario ? `_${m.comentario}` : ''}`;
export const ehMencao = id => String(id).startsWith('m_');

/** Devolve false só quando vale a pena a Meta reenviar. */
export async function receberMencao(env, m) {
  const conta = await env.DB.prepare("SELECT id, company_id, ig_user_id, username FROM hub_ig_accounts WHERE ig_user_id = ? AND ambiente = ? AND status <> 'desconectado'").bind(m.igUserId, ambienteAtual(env)).first();
  if (conta?.username.toLowerCase() !== MARCADA) return true;
  const id = idDaMencao(m);
  const marca = await env.DB.prepare("INSERT OR IGNORE INTO hub_webhook_events (ig_user_id, tipo, evento_id) VALUES (?, 'mencao', ?)").bind(m.igUserId, id).run();
  if (!marca?.meta?.changes) return true;
  try {
    const { graph_version: graphVersion } = await configMeta(env), autorizada = await contaAutorizada(env, { companyId: conta.company_id, contaId: conta.id, ambiente: ambienteAtual(env) });
    const acesso = { caminho: `/${encodeURIComponent(conta.ig_user_id)}`, graphVersion, token: await tokenDaConta(env, autorizada) };
    const post = (await chamarGraph(env, { ...acesso, params: { fields: `mentioned_media.media_id(${m.post}){id,username,caption}` } }))?.mentioned_media;
    const dono = String(post?.username || '').toLowerCase();
    if (!DONOS_DO_POST.includes(dono)) return true;
    const texto = m.comentario ? (await chamarGraph(env, { ...acesso, params: { fields: `mentioned_comment.comment_id(${m.comentario}){id,text}` } }))?.mentioned_comment?.text : post.caption;
    // A hora é a do aviso: marcar num post antigo também vale.
    await env.DB.prepare(
      `INSERT OR IGNORE INTO hub_comentarios (id, ig_account_id, publicacao_id, publicacao_legenda, autor, texto, comentado_em) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`
    ).bind(id, conta.id, m.post, String(post.caption || '').slice(0, 600), m.comentario ? SEM_NOME : dono, String(texto || '').slice(0, 2200)).run();
    return true;
  } catch (erro) {
    const passageiro = !(erro instanceof HttpError) || /falar com a Meta/.test(erro.message);
    console.error(JSON.stringify({ level: 'error', scope: 'hub:mencao', message: passageiro ? 'falha passageira' : 'recusada pela Meta' }));
    if (passageiro) await env.DB.prepare("DELETE FROM hub_webhook_events WHERE ig_user_id = ? AND tipo = 'mencao' AND evento_id = ?").bind(m.igUserId, id).run().catch(() => {});
    return !passageiro;
  }
}

export async function responderMencao(env, { igUserId, id, texto, token, graphVersion }) {
  const [, post, comentario] = String(id).split('_');
  const dados = await chamarGraph(env, { metodo: 'POST', caminho: `/${encodeURIComponent(igUserId)}/mentions`, graphVersion, token, corpo: { media_id: post, ...(comentario ? { comment_id: comentario } : {}), message: texto } });
  return String(dados?.id || '');
}

/** Liga o aviso de marcação sem perder o Direct: "messages" vai sempre junto, e se sumir é religado na hora. */
export async function ligarMencoes(env, conta, acesso) {
  if (conta.username.toLowerCase() !== MARCADA) throw new HttpError(403, 'Marcação só vale para o perfil da Manitinha.');
  await assinarMensagens(env, { ...acesso, username: conta.username });
  const { inscrito, campos } = await verificarInscricao(env, acesso);
  if (!inscrito) await assinarMensagens(env, acesso);
  return { campos };
}
