// O que a Manitinha faz no Instagram: responder o Direct, ver as publicações, publicar (feed, story e reel) e cuidar dos comentários.
//
// O pedido nasce no banco (hub_pedidos), gravado pelo CRM ou pelo conector. Aqui ele é reservado, feito uma
// única vez e o resultado volta para a mesma linha. Só os perfis de PERFIS, sempre da empresa interna.
//
// Vídeo demora para o Instagram preparar: o pedido fica em 'fazendo' com o que já foi preparado, e uma nova
// chamada com o mesmo id continua de onde parou. 'publicando' é gravado antes do último passo, para nunca sair duas vezes.

import { HttpError } from '../../../functions/api/_utils.js';
import { enviarAnexo, enviarResposta, validarTexto } from './_envio.js';
import { comentarNaPagina, dadosDaPagina, editarPagina, ensaiarPagina, lerComentariosDaPagina, pedidoDoMessenger, publicarNaPagina, verPagina } from './_facebook.js';
import { ACOES_DA_PAGINA, relatorioDaPagina } from './_facebook-mais.js';
import { ambienteAtual, configMeta, empresaInterna, origemConfiavel, registrar } from './_hub.js';
import { contaAutorizada, tokenDaConta } from './_instagram.js';
import { aceitarCollab, acharReel, linkDaPublicacao, listarComentarios, listarPublicacoes, listarStories, prepararPublicacao, publicarPreparada, responderComentario, rotuloDeIa, situacaoDaPublicacao } from './_meta.js';
import { ehMencao, ligarMencoes, responderMencao } from './_mencoes.js';
import { apagar, publicar, tipoReal } from './_midia.js';
import { pausaAtiva } from './_seguranca.js';
import { atenderAnuncios } from './_vigia.js';

/** Os perfis que ela cuida (decisão do dono, 2026-12-28). O mesmo par está no CRM e no conector. */
export const PERFIS = ['maninhocriativos', 'manitinhaa'];
const VALIDADE_MIN = 10;
const PREFIXO_FOTO = 'hub-midia/instagram/';
const FORMATOS = { feed: 'foto', story: 'story', reel: 'reel' };
/** Vídeo: minutos até desistir do preparo, e até dar por incerto um último passo sem resposta. */
const PREPARO_MIN = 20, SEM_NOTICIA_MIN = 3;
const FOTO_DO_ALBUM = /^https:\/\/crm\.maninhocriativos\.com\.br\/manitinha\/[a-z0-9-]+\.jpg$/;

const MAX_COMENTARIOS = 50;
/** A recusa por falta de permissão vem em inglês e não diz o que fazer. */
const explicar = (mensagem, acao) => (/comentario/.test(acao || '') && /permission|capability|\(#10\)|\(#200\)/i.test(mensagem)
  ? 'Falta a permissão de comentários (instagram_manage_comments). Inclua no aplicativo da Meta e reconecte o perfil no Hub.' : String(mensagem).slice(0, 300));

const dormir = ms => new Promise(ok => { setTimeout(ok, ms); });
const semResposta = erro => /falar com a Meta/.test(String(erro?.message || '')) || !(erro instanceof HttpError);

async function perfilDoPedido(env, perfil, ambiente, pessoa) {
  // Ela só cuida dos dois perfis. Resposta escrita por uma pessoa na tela do CRM vale para qualquer perfil da empresa interna.
  if (!pessoa && !PERFIS.includes(perfil)) throw new HttpError(403, 'Este perfil não é cuidado pela Manitinha.');
  const conta = await env.DB.prepare(
    `SELECT ig.id, ig.company_id, ig.username, emp.nome AS empresa_nome FROM hub_ig_accounts ig JOIN hub_companies emp ON emp.id = ig.company_id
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
  const empresa = { id: conta.company_id };
  if (dados.chave || dados.falar) {
    if (!String(dados.chave || '').startsWith(PREFIXO_FOTO)) throw new HttpError(dados.chave ? 403 : 422, dados.chave ? 'Arquivo fora da pasta de envio.' : 'O áudio não ficou pronto. Nada foi enviado.');
    // Em áudio o texto é o que foi falado; com foto, é uma segunda mensagem, porque o Direct não tem legenda.
    const depois = !dados.falar && dados.texto ? validarTexto(dados.texto) : '';
    const arquivo = await env.MIDIA.get(dados.chave);
    if (!arquivo) throw new HttpError(404, 'O arquivo não está mais guardado. Nada foi enviado.');
    const corpo = await arquivo.arrayBuffer();
    const r = await enviarAnexo(env, { empresa, conversa, corpo, mime: tipoReal(corpo, '', dados.falar ? 'audio' : ''), origem: origemConfiavel(env), ...comum });
    // O arquivo já chegou: se o texto falhar, isto não vira "não enviado".
    const foi = !depois || await enviarResposta(env, { empresa, conversa, texto: depois, ...comum }).then(() => true, () => false);
    return { mensagem_id: r.id, enviado_em: r.ocorrido_em, midia: r.midia_tipo, ...(foi ? {} : { texto_falhou: true }) };
  }
  const r = await enviarResposta(env, { empresa, conversa, texto: dados.texto, ...comum });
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

async function lerComentarios(env, conta, acesso) {
  const publicacoes = await listarComentarios(env, { ...acesso, porPublicacao: MAX_COMENTARIOS });
  const deles = [];
  for (const p of publicacoes) {
    const lista = (p.comments?.data || []).filter(c => c.id && !c.parent_id);
    const daqui = lista.filter(c => !c.hidden);
    // O que a pessoa apagou lá some daqui também. Lista cheia pode estar cortada: aí não dá para saber.
    if ((p.comments?.data || []).length < MAX_COMENTARIOS) {
      await env.DB.prepare('DELETE FROM hub_comentarios WHERE ig_account_id = ? AND publicacao_id = ? AND id NOT IN (SELECT value FROM json_each(?))').bind(conta.id, String(p.id), JSON.stringify(daqui.map(c => String(c.id)))).run();
    }
    for (const c of daqui) deles.push([p, c]);
  }
  const nosso = nome => String(nome || '').toLowerCase() === conta.username.toLowerCase();
  const gravar = deles.map(([p, c]) => env.DB.prepare(
    `INSERT INTO hub_comentarios (id, ig_account_id, publicacao_id, publicacao_link, publicacao_legenda, autor_id, autor, texto, respondido, comentado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET texto = excluded.texto, respondido = MAX(respondido, excluded.respondido), visto_em = datetime('now')`
  ).bind(String(c.id), conta.id, String(p.id), String(p.permalink || ''), String(p.caption || '').slice(0, 600), String(c.from?.id || ''), String(c.username || c.from?.username || '').slice(0, 80),
    String(c.text || '').slice(0, 2200), (c.replies?.data || []).some(r => nosso(r.username)) ? 1 : 0, new Date(Date.parse(c.timestamp) || Date.now()).toISOString().replace('T', ' ').slice(0, 19)));
  if (gravar.length) await env.DB.batch(gravar);
  // Guardar só o que ainda serve para atender.
  await env.DB.prepare("DELETE FROM hub_comentarios WHERE comentado_em < datetime('now', '-60 days')").run();
  return { comentarios: gravar.length };
}

async function responderNoComentario(env, conta, acesso, dados) {
  await semPausa(env, conta);
  const c = await env.DB.prepare('SELECT id, respondido FROM hub_comentarios WHERE id = ? AND ig_account_id = ?').bind(String(dados.comentario_id || ''), conta.id).first();
  if (!c) throw new HttpError(404, 'Comentário não encontrado neste perfil.');
  if (c.respondido && !dados.de_novo) throw new HttpError(409, 'Este comentário já foi respondido.');
  const texto = String(dados.texto || '').trim();
  if (!texto || texto.length > 1000) throw new HttpError(400, 'A resposta precisa ter de 1 a 1.000 letras.');
  const id = ehMencao(c.id) ? await responderMencao(env, { ...acesso, id: c.id, texto }) : await responderComentario(env, { ...acesso, comentarioId: c.id, texto });
  await env.DB.prepare('UPDATE hub_comentarios SET respondido = 1 WHERE id = ?').bind(c.id).run();
  return { resposta_id: id };
}

async function semPausa(env, conta) {
  const pausa = await pausaAtiva(env, { companyId: conta.company_id, contaId: conta.id });
  if (pausa) throw new HttpError(409, pausa.motivo);
}

/** O outro perfil dela, já com o token dele. Sem ele não há collab, e nada é publicado. */
async function parceiroDoCollab(env, conta, { ambiente, graphVersion }) {
  const perfil = PERFIS.find(p => p !== conta.username.toLowerCase());
  const outra = await perfilDoPedido(env, perfil, ambiente);
  await semPausa(env, outra);
  const autorizada = await contaAutorizada(env, { companyId: outra.company_id, contaId: outra.id, ambiente });
  return { perfil, igUserId: autorizada.ig_user_id, token: await tokenDaConta(env, autorizada), graphVersion };
}

/** O post já está no ar: falha aqui nunca vira erro da publicação, só deixa o convite para aceitar no aplicativo. */
async function aceitarConvite(env, parceiro, publicacaoId, esperar) {
  for (let vez = 1; publicacaoId && vez <= 3; vez++) {
    await esperar(2000);
    try { if (await aceitarCollab(env, { ...parceiro, publicacaoId })) return 'aceito'; } catch { /* o convite pode demorar a chegar */ }
  }
  return 'pendente';
}

/**
 * O último passo demora em vídeo, e o servidor pode encerrar antes da resposta (visto em 2026-12-31: o reel saiu e o collab parou).
 * Só procura no perfil o que entrou depois do pedido: nunca publica de novo.
 */
async function acharPublicada(env, acesso, { formato, legenda, preparada, desde }) {
  const itens = formato === 'story' ? await listarStories(env, acesso) : (await listarPublicacoes(env, { ...acesso, limite: 10 })).itens;
  const novas = itens.filter(i => Date.parse(String(i.timestamp).replace(/\+0000$/, 'Z')) >= desde), texto = String(legenda || '').trim();
  if (formato !== 'story' && texto) return novas.find(i => String(i.caption || '').trim() === texto)?.id || '';
  // Sem legenda para comparar, só vale se houver uma única e a Meta disser que a nossa foi publicada.
  return novas.length === 1 && preparada && (await situacaoDaPublicacao(env, { ...acesso, preparada })) === 'PUBLISHED' ? novas[0].id : '';
}

/** `anterior` é o que uma chamada passada já deixou preparado. Devolve { preparada } quando o vídeo ainda não ficou pronto. */
async function publicarNoPerfil(env, conta, acesso, dados, { esperar, anterior, anotar, ambiente, desde }) {
  const formato = Object.hasOwn(FORMATOS, dados.formato || 'feed') ? dados.formato || 'feed' : '', video = dados.video === true;
  if (!formato || (formato === 'feed' && video) || (formato === 'reel' && !video)) throw new HttpError(400, 'Formato de publicação inválido.');
  if (dados.collab && formato === 'story') throw new HttpError(400, 'O Instagram não aceita collab em story.');
  if (!anterior?.publicando) await semPausa(env, conta);
  // Vídeo dos dois perfis é feito com IA: sai com o rótulo, a menos que o dono diga que não é. Foto, só se ele disser que é.
  const ia = typeof dados.ia === 'boolean' ? dados.ia : video;
  const parceiro = dados.collab ? await parceiroDoCollab(env, conta, { ambiente, graphVersion: acesso.graphVersion }) : null;
  const concluir = async id => {
    const link = id ? await linkDaPublicacao(env, { ...acesso, id }).catch(() => '') : '';
    const rotulo = id && ia ? await rotuloDeIa(env, { ...acesso, id }).catch(() => null) : null;
    return { publicacao_id: id, link, ia, ...(rotulo === null ? {} : { rotulo_ia: rotulo }), ...(parceiro ? { collab: await aceitarConvite(env, parceiro, id, esperar), collab_com: parceiro.perfil } : {}) };
  };
  let preparada = anterior?.preparada;
  if (anterior?.publicando) {
    const id = await acharPublicada(env, acesso, { formato, legenda: String(dados.legenda || '').slice(0, 2200), preparada, desde });
    if (!id) throw new HttpError(504, 'O Instagram não confirmou a publicação.');
    return concluir(id);
  }
  if (!preparada) {
    let url = String(dados.url || '');
    if (dados.chave) {
      // Arquivo que ele mandou: a Meta busca por um endereço que vale poucos minutos.
      if (!String(dados.chave).startsWith(PREFIXO_FOTO)) throw new HttpError(403, 'Arquivo fora da pasta de publicação.');
      const origem = origemConfiavel(env);
      if (!origem) throw new HttpError(503, 'A origem HTTPS do Hub não está configurada.');
      url = (await publicar(env, { chave: dados.chave, mime: video ? 'video/mp4' : 'image/jpeg', companyId: conta.company_id, origem })).url;
    } else if (video || !FOTO_DO_ALBUM.test(url)) throw new HttpError(403, 'Endereço de foto não permitido.');
    preparada = await prepararPublicacao(env, { ...acesso, url, formato, video, legenda: String(dados.legenda || '').slice(0, 2200), colaboradores: parceiro ? [parceiro.perfil] : [], ia });
    await anotar({ preparada });
  }
  if (dados.acao === 'ensaiar') {
    // Confere se a Meta aceita o post como ele vai sair. Nada é publicado, e o que ficou preparado vence sozinho em 24 horas.
    let situacao = '';
    for (let volta = 1; volta <= 5; volta++) {
      situacao = await situacaoDaPublicacao(env, { ...acesso, preparada });
      if (situacao !== 'IN_PROGRESS') break;
      await esperar(4000);
    }
    return { ensaio: true, preparada, situacao, ia };
  }
  const voltas = video ? 4 : 8;
  for (let volta = 1; ; volta++) {
    const situacao = await situacaoDaPublicacao(env, { ...acesso, preparada });
    if (situacao === 'FINISHED') break;
    if (situacao === 'PUBLISHED') return { publicacao_id: '', link: '', ...(parceiro ? { collab: 'pendente', collab_com: parceiro.perfil } : {}) };
    if (situacao === 'ERROR' || situacao === 'EXPIRED') throw new HttpError(422, `O Instagram não aceitou ${video ? 'este vídeo: confira se é MP4 e se a duração serve' : 'esta foto'}.`);
    if (volta >= voltas) {
      if (video) return { aguardando: true, preparada };
      throw new HttpError(504, 'O Instagram demorou para preparar a foto. Nada foi publicado.');
    }
    await esperar(video ? 4000 : 2000);
  }
  await anotar({ preparada, publicando: true });
  let id;
  try { id = await publicarPreparada(env, { ...acesso, preparada }); }
  // Só este passo põe no ar: sem resposta, não dá para saber.
  catch (erro) { if (semResposta(erro)) erro.incerto = true; throw erro; }
  return concluir(id);
}

const lerJson = t => { try { return JSON.parse(t || '{}'); } catch { return {}; } };

/** Reserva o pedido: novo, ou vídeo que ficou em preparo. Quem não consegue reservar não faz nada. */
async function reservar(env, id) {
  const novo = await env.DB.prepare(
    `UPDATE hub_pedidos SET situacao = 'fazendo', atualizado_em = datetime('now')
      WHERE id = ? AND situacao = 'a_fazer' AND criado_em > datetime('now', ?)`
  ).bind(id, `-${VALIDADE_MIN} minutes`).run();
  if (novo.meta.changes) return {};
  const parado = await env.DB.prepare(
    `UPDATE hub_pedidos SET atualizado_em = datetime('now') WHERE id = ? AND situacao = 'fazendo' AND tipo = 'publicar'
        AND ((resultado ->> 'aguardando' = 1 AND atualizado_em <= datetime('now', '-30 seconds')) OR atualizado_em <= datetime('now', ?))
      RETURNING perfil, resultado, criado_em <= datetime('now', ?) AS velho`
  ).bind(id, `-${SEM_NOTICIA_MIN} minutes`, `-${PREPARO_MIN} minutes`).first();
  if (!parado) return null;
  const anterior = lerJson(parado.resultado), rede = String(parado.perfil).startsWith('facebook/') ? 'O Facebook' : 'O Instagram';
  if (anterior.publicando) return rede === 'O Instagram' ? { anterior } : { fim: ['incerto', `${rede} não confirmou a publicação.`] };
  if (!anterior.preparada) return { fim: ['erro', 'O envio parou no meio. Nada foi publicado.'] };
  if (parado.velho) return { fim: anterior.enviada ? ['incerto', `${rede} aceitou o vídeo, mas não disse se já está no ar.`] : ['erro', `${rede} demorou demais para preparar. Nada foi publicado.`] };
  return { anterior };
}

/** Faz o pedido uma única vez. Devolve a situação final, ou null se não havia nada a fazer. */
export async function executarPedido(env, id, { esperar = dormir } = {}) {
  const vez = await reservar(env, id);
  if (!vez) return null;
  const pedido = await env.DB.prepare('SELECT tipo, perfil, dados, criado_em FROM hub_pedidos WHERE id = ?').bind(id).first();
  // 'demorou' avisa o CRM que a resposta na conversa já saiu e que ele precisa contar o final ao dono.
  const demorou = vez.anterior || vez.fim ? { demorou: true } : {};
  const fechar = (situacao, resultado, erro) => env.DB.prepare(
    `UPDATE hub_pedidos SET situacao = ?, resultado = ?, erro = ?, atualizado_em = datetime('now') WHERE id = ?`
  ).bind(situacao, resultado || demorou.demorou ? JSON.stringify({ ...resultado, ...demorou }) : null, erro, id).run();
  if (vez.fim) { await fechar(vez.fim[0], null, vez.fim[1]); return vez.fim[0]; }

  let conta = null, situacao = 'feito', pessoa = false, dados = {};
  try {
    dados = JSON.parse(pedido.dados);
    // Anúncios não são de um perfil: usam a conta ligada da empresa interna, e têm registro próprio.
    if (pedido.tipo === 'fotos' && pedido.perfil === 'anuncios') { await fechar('feito', await atenderAnuncios(env, dados), null); return 'feito'; }
    if (pedido.perfil.startsWith('facebook/')) {
      const pagina = pedido.perfil.slice(9);
      const r = pedido.tipo === 'direct' ? await pedidoDoMessenger(env, pagina, dados) : pedido.tipo === 'fotos' ? await (dados.acao === 'ensaiar' ? ensaiarPagina : dados.acao === 'comentarios' ? lerComentariosDaPagina : dados.acao === 'dados' ? dadosDaPagina : dados.acao === 'relatorio' ? relatorioDaPagina : verPagina)(env, pagina, dados)
        : dados.acao === 'responder_comentario' ? await comentarNaPagina(env, pagina, dados) : dados.acao === 'editar_pagina' ? await editarPagina(env, pagina, dados) : Object.hasOwn(ACOES_DA_PAGINA, dados.acao || '') ? await ACOES_DA_PAGINA[dados.acao](env, pagina, dados) : await publicarNaPagina(env, pagina, dados, { esperar, anterior: vez.anterior, anotar: x => fechar('fazendo', x, null) });
      situacao = r.aguardando ? 'fazendo' : 'feito';
      await fechar(situacao, r, null);
      if (r.aguardando) return situacao;
    } else {
    pessoa = pedido.tipo === 'direct' && dados.quem === 'equipe';
    const ambiente = ambienteAtual(env), { graph_version: graphVersion } = await configMeta(env);
    conta = await perfilDoPedido(env, pedido.perfil, ambiente, pessoa);
    let resultado;
    if (pedido.tipo === 'direct') resultado = await responderDirect(env, conta, dados, { ambiente, graphVersion });
    else {
      const autorizada = await contaAutorizada(env, { companyId: conta.company_id, contaId: conta.id, ambiente });
      const acesso = { igUserId: autorizada.ig_user_id, token: await tokenDaConta(env, autorizada), graphVersion };
      // Ensaio vem com tipo 'fotos': o CRM só acompanha e avisa o dono sobre o que é 'publicar'.
      if (pedido.tipo === 'fotos' && dados.acao === 'ensaiar') resultado = await publicarNoPerfil(env, conta, acesso, dados, { esperar, ambiente, anterior: dados.preparada ? { preparada: String(dados.preparada) } : null, anotar: async () => {} });
      else if (dados.acao === 'achar_reel') resultado = await acharReel(env, { ...acesso, autor: dados.autor, codigo: dados.codigo }) || {};
      else if (pedido.tipo === 'fotos' && dados.acao === 'ligar_marcacoes') resultado = await ligarMencoes(env, conta, acesso);
      else if (pedido.tipo === 'fotos') resultado = dados.acao === 'comentarios' ? await lerComentarios(env, conta, acesso) : await verFotos(env, acesso, dados);
      else if (dados.acao === 'responder_comentario') resultado = await responderNoComentario(env, conta, acesso, dados);
      else resultado = await publicarNoPerfil(env, conta, acesso, dados, { esperar, ambiente, anterior: vez.anterior, desde: Date.parse(`${pedido.criado_em.replace(' ', 'T')}Z`), anotar: r => fechar('fazendo', r, null) });
    }
    if (resultado.aguardando) { await fechar('fazendo', resultado, null); return 'fazendo'; }
    await fechar('feito', resultado, null);
    }
  } catch (erro) {
    situacao = erro?.incerto || vez.anterior?.publicando || ((pedido.tipo === 'direct' || dados.acao === 'responder_comentario') && semResposta(erro)) ? 'incerto' : 'erro';
    await fechar(situacao, null, erro instanceof HttpError ? explicar(erro.message, dados.acao) : 'Erro inesperado no Hub');
    if (!(erro instanceof HttpError)) console.error(JSON.stringify({ level: 'error', scope: 'hub:pedido', tipo: pedido.tipo, message: String(erro?.message || '').slice(0, 200) }));
  }
  // Já foi (ou não vai mais): o arquivo não precisa ficar guardado.
  for (const chave of [dados.chave, ...(Array.isArray(dados.fotos) ? dados.fotos.map(f => f?.chave) : [])]) if (chave && String(chave).startsWith(PREFIXO_FOTO) && situacao !== 'incerto' && dados.acao !== 'ensaiar') await apagar(env, chave);
  if (pedido.tipo !== 'fotos') await registrar(env, { ator: pessoa ? 'crm' : 'manitinha', acao: pedido.tipo === 'direct' ? (pedido.perfil.startsWith('facebook/') ? 'responder_messenger' : 'responder_direct') : dados.acao ? dados.acao : `publicar_${FORMATOS[dados.formato || 'feed'] || dados.formato}`, companyId: conta?.company_id ?? null, alvo: pedido.perfil, resultado: situacao === 'feito' ? 'ok' : 'erro' });
  return situacao;
}
