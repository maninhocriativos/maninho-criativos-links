// O que a Manitinha faz no Instagram: responder o Direct, ver as publicações e publicar uma foto.
//
// O pedido nasce no banco (hub_pedidos), gravado pelo CRM ou pelo conector. Aqui ele é reservado, feito uma
// única vez e o resultado volta para a mesma linha. Só os perfis de PERFIS, sempre da empresa interna.

import { HttpError } from '../../../functions/api/_utils.js';
import { enviarResposta } from './_envio.js';
import { ambienteAtual, configMeta, empresaInterna, origemConfiavel, registrar } from './_hub.js';
import { contaAutorizada, tokenDaConta } from './_instagram.js';
import { linkDaPublicacao, listarPublicacoes, prepararPublicacao, publicarPreparada, situacaoDaPublicacao } from './_meta.js';
import { publicar } from './_midia.js';
import { pausaAtiva } from './_seguranca.js';

/** Os perfis que ela cuida (decisão do dono, 2026-12-28). O mesmo par está no CRM e no conector. */
export const PERFIS = ['maninhocriativos', 'manitinhaa'];
const VALIDADE_MIN = 10;
const PREFIXO_FOTO = 'hub-midia/instagram/';
const FOTO_DO_ALBUM = /^https:\/\/crm\.maninhocriativos\.com\.br\/manitinha\/[a-z0-9-]+\.jpg$/;

const dormir = ms => new Promise(ok => { setTimeout(ok, ms); });
const semResposta = erro => /falar com a Meta/.test(String(erro?.message || '')) || !(erro instanceof HttpError);

async function perfilDoPedido(env, perfil, ambiente, pessoa) {
  // Ela só cuida dos dois perfis. Resposta escrita por uma pessoa na tela do CRM vale para qualquer perfil da empresa interna.
  if (!pessoa && !PERFIS.includes(perfil)) throw new HttpError(403, 'Este perfil não é cuidado pela Manitinha.');
  const conta = await env.DB.prepare(
    `SELECT ig.id, ig.company_id, emp.nome AS empresa_nome FROM hub_ig_accounts ig JOIN hub_companies emp ON emp.id = ig.company_id
      WHERE lower(ig.username) = ? AND emp.slug = ? AND ig.ambiente = ? AND ig.status <> 'desconectado'`
  ).bind(perfil, empresaInterna(env), ambiente).first();
  if (!conta) throw new HttpError(404, `O perfil @${perfil} não está conectado ao Hub.`);
  return conta;
}

async function responderDirect(env, conta, dados, comum) {
  const conversa = await env.DB.prepare(
    `SELECT c.id, c.ig_account_id, c.company_id, c.participante_id, c.ultima_entrada_em, ig.username, ig.ig_user_id,
            ig.status AS conta_status, emp.retencao_mensagens
       FROM hub_conversations c JOIN hub_ig_accounts ig ON ig.id = c.ig_account_id JOIN hub_companies emp ON emp.id = c.company_id
      WHERE c.id = ? AND c.ig_account_id = ?`
  ).bind(Number(dados.conversa_id) || 0, conta.id).first();
  if (!conversa) throw new HttpError(404, 'Conversa não encontrada neste perfil.');
  const r = await enviarResposta(env, { empresa: { id: conta.company_id }, conversa, texto: dados.texto, ...comum });
  return { mensagem_id: r.id, enviado_em: r.ocorrido_em };
}

const imagemDe = m => (m.media_type === 'VIDEO' ? m.thumbnail_url : m.media_url) || '';
async function verFotos(env, acesso, dados) {
  const { itens, proxima } = await listarPublicacoes(env, { ...acesso, limite: Math.min(Math.max(Number(dados.quantas) || 12, 1), 25), depois: String(dados.depois || '').slice(0, 400) });
  return {
    proxima,
    publicacoes: itens.map(m => ({
      id: String(m.id), tipo: { VIDEO: 'video', CAROUSEL_ALBUM: 'album' }[m.media_type] || 'foto', legenda: String(m.caption || '').slice(0, 600),
      publicada_em: m.timestamp || '', link: m.permalink || '', curtidas: m.like_count ?? null, comentarios: m.comments_count ?? null,
      imagens: (m.children?.data?.length ? m.children.data : [m]).slice(0, 10).map(imagemDe).filter(Boolean),
    })),
  };
}

async function publicarFoto(env, conta, acesso, dados, { esperar }) {
  const pausa = await pausaAtiva(env, { companyId: conta.company_id, contaId: conta.id });
  if (pausa) throw new HttpError(409, pausa.motivo);
  let url = String(dados.url || '');
  if (dados.chave) {
    // Foto que ele mandou no WhatsApp: a Meta busca por um endereço que vale poucos minutos.
    if (!String(dados.chave).startsWith(PREFIXO_FOTO)) throw new HttpError(403, 'Arquivo fora da pasta de publicação.');
    const origem = origemConfiavel(env);
    if (!origem) throw new HttpError(503, 'A origem HTTPS do Hub não está configurada.');
    url = (await publicar(env, { chave: dados.chave, mime: 'image/jpeg', companyId: conta.company_id, origem })).url;
  } else if (!FOTO_DO_ALBUM.test(url)) throw new HttpError(403, 'Endereço de foto não permitido.');

  const preparada = await prepararPublicacao(env, { ...acesso, url, legenda: String(dados.legenda || '').slice(0, 2200) });
  for (let volta = 0; ; volta++) {
    const situacao = await situacaoDaPublicacao(env, { ...acesso, preparada });
    if (situacao === 'FINISHED') break;
    if (situacao === 'ERROR' || situacao === 'EXPIRED') throw new HttpError(422, 'O Instagram não aceitou esta foto.');
    if (volta >= 7) throw new HttpError(504, 'O Instagram demorou para preparar a foto. Nada foi publicado.');
    await esperar(2000);
  }
  let id;
  try { id = await publicarPreparada(env, { ...acesso, preparada }); }
  // Só este passo põe a foto no ar: sem resposta, não dá para saber.
  catch (erro) { if (semResposta(erro)) erro.incerto = true; throw erro; }
  return { publicacao_id: id, link: id ? await linkDaPublicacao(env, { ...acesso, id }).catch(() => '') : '' };
}

/** Faz o pedido uma única vez. Devolve a situação final, ou null se não havia nada a fazer. */
export async function executarPedido(env, id, { esperar = dormir } = {}) {
  const vez = await env.DB.prepare(
    `UPDATE hub_pedidos SET situacao = 'fazendo', atualizado_em = datetime('now')
      WHERE id = ? AND situacao = 'a_fazer' AND criado_em > datetime('now', ?)`
  ).bind(id, `-${VALIDADE_MIN} minutes`).run();
  if (!vez.meta.changes) return null;
  const pedido = await env.DB.prepare('SELECT tipo, perfil, dados FROM hub_pedidos WHERE id = ?').bind(id).first();
  const fechar = (situacao, resultado, erro) => env.DB.prepare(
    `UPDATE hub_pedidos SET situacao = ?, resultado = ?, erro = ?, atualizado_em = datetime('now') WHERE id = ?`
  ).bind(situacao, resultado ? JSON.stringify(resultado) : null, erro, id).run();

  let conta = null, situacao = 'feito', pessoa = false;
  try {
    const dados = JSON.parse(pedido.dados);
    pessoa = pedido.tipo === 'direct' && dados.quem === 'equipe';
    const ambiente = ambienteAtual(env), { graph_version: graphVersion } = await configMeta(env);
    conta = await perfilDoPedido(env, pedido.perfil, ambiente, pessoa);
    let resultado;
    if (pedido.tipo === 'direct') resultado = await responderDirect(env, conta, dados, { ambiente, graphVersion });
    else {
      const autorizada = await contaAutorizada(env, { companyId: conta.company_id, contaId: conta.id, ambiente });
      const acesso = { igUserId: autorizada.ig_user_id, token: await tokenDaConta(env, autorizada), graphVersion };
      resultado = pedido.tipo === 'fotos' ? await verFotos(env, acesso, dados) : await publicarFoto(env, conta, acesso, dados, { esperar });
    }
    await fechar('feito', resultado, null);
  } catch (erro) {
    situacao = erro?.incerto || (pedido.tipo === 'direct' && semResposta(erro)) ? 'incerto' : 'erro';
    await fechar(situacao, null, erro instanceof HttpError ? String(erro.message).slice(0, 300) : 'Erro inesperado no Hub');
    if (!(erro instanceof HttpError)) console.error(JSON.stringify({ level: 'error', scope: 'hub:pedido', tipo: pedido.tipo, message: String(erro?.message || '').slice(0, 200) }));
  }
  if (pedido.tipo !== 'fotos') await registrar(env, { ator: pessoa ? 'crm' : 'manitinha', acao: pedido.tipo === 'direct' ? 'responder_direct' : 'publicar_foto', companyId: conta?.company_id ?? null, alvo: pedido.perfil, resultado: situacao === 'feito' ? 'ok' : 'erro' });
  return situacao;
}
