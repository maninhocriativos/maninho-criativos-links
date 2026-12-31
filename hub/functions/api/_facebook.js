// Página do Facebook: publicar, trocar capa e foto, comentários e Messenger.
//
// Só a empresa interna, só as Páginas ligadas aos perfis de PERFIS. A chave é a mesma dos anúncios (usuário do sistema);
// dela sai, na hora, o token de cada Página, que nunca é guardado nem vai para log.

import { HttpError } from '../../../functions/api/_utils.js';
import { abrirToken, paginas } from './_anuncios.js';
import { ambienteAtual, configMeta, empresaInterna, origemConfiavel, segredoDoApp, tokenVerificacao } from './_hub.js';
import { baixarAnexo, chamarGraph, dentroDaJanela, limparParaLog, TIPO_DO_ANEXO, TIPO_META, versaoGraph } from './_meta.js';
import { apagar, chaveNova, guardar, publicar, tipoPorMime, tipoReal, validarEnvio } from './_midia.js';
import { pausaAtiva } from './_seguranca.js';

export const PAGINAS = ['maninhocriativos', 'manitinhaa'];
export const FORMATOS_FB = ['feed', 'story', 'reel', 'capa', 'perfil'];
const MAX_VIDEO = 90 * 1024 * 1024;
const CAMPOS_DO_WEBHOOK = 'messages,message_echoes';
const FOTO_DO_ALBUM = /^https:\/\/crm\.maninhocriativos\.com\.br\/manitinha\/[a-z0-9-]+\.jpg$/;
const PREFIXO = 'hub-midia/instagram/'; // pasta de passagem que já existe; a limpeza dela é do CRM
const agora = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
export const semResposta = erro => /falar com a Meta/.test(String(erro?.message || '')) || !(erro instanceof HttpError);

const internaDe = async env => {
  const e = await env.DB.prepare('SELECT id FROM hub_companies WHERE slug = ?').bind(empresaInterna(env)).first();
  if (!e) throw new HttpError(404, 'Empresa interna não encontrada.');
  return e.id;
};

/** As Páginas que a chave alcança, com o token de cada uma. O token nunca sai do servidor. */
async function lerPaginas(env) {
  const companyId = await internaDe(env), ambiente = ambienteAtual(env), { graph_version: graphVersion } = await configMeta(env);
  const a = await env.DB.prepare(
    `SELECT id, ambiente, meta_app_id, company_id, token_cifra, token_iv, token_versao_chave, token_aad FROM hub_authorizations
      WHERE company_id = ? AND ambiente = ? AND app_slug = 'anuncios' AND client_business_id = 'usuario-do-sistema' AND status = 'autorizado' AND token_cifra <> ''`
  ).bind(companyId, ambiente).first();
  if (!a) throw new HttpError(409, 'Falta a chave da Meta no Hub. Cole em Anúncios, em Trocar a chave.');
  const todas = await paginas(env, { caminho: '/me/accounts', token: await abrirToken(env, a), graphVersion, params: { fields: 'id,name,link,access_token,instagram_business_account{username}', limit: 100 } });
  const achadas = todas.map(p => ({ paginaId: String(p.id), nome: String(p.name || '').slice(0, 120), link: String(p.link || ''), token: String(p.access_token || ''), perfil: String(p.instagram_business_account?.username || '').toLowerCase(), companyId, ambiente, graphVersion }));
  return achadas.filter(p => PAGINAS.includes(p.perfil));
}
export async function acessoDaPagina(env, perfil) {
  if (!PAGINAS.includes(perfil)) throw new HttpError(403, 'Esta Página não é cuidada pela Manitinha.');
  const p = (await lerPaginas(env)).find(x => x.perfil === perfil);
  if (!p) throw new HttpError(409, `A chave do Hub não alcança a Página do Facebook ligada ao @${perfil}.`);
  if (!p.token) throw new HttpError(409, 'A Meta não liberou o token desta Página. Gere a chave de novo com as permissões de Página e troque em Anúncios.');
  return p;
}
export const naPagina = (env, p, metodo, caminho, corpo, params) => chamarGraph(env, { metodo, caminho, token: p.token, graphVersion: p.graphVersion, corpo, params });

/** Guarda as Páginas e liga o recebimento do Messenger. São duas inscrições: a do aplicativo e a de cada Página. */
export async function ligarPaginas(env) {
  const achadas = await lerPaginas(env);
  if (!achadas.length) throw new HttpError(409, 'A chave do Hub não alcança nenhuma das duas Páginas.');
  const origem = origemConfiavel(env), config = await configMeta(env), segredo = await segredoDoApp(env), verificacao = await tokenVerificacao(env);
  let doApp = '';
  if (!origem || !segredo.valor || !verificacao) doApp = 'Falta a origem, o App Secret ou o token de verificação nas Configurações.';
  else {
    await chamarGraph(env, {
      metodo: 'POST', caminho: `/${config.app_id}/subscriptions`, token: `${config.app_id}|${segredo.valor}`, graphVersion: config.graph_version,
      corpo: { object: 'page', callback_url: `${origem}/api/webhooks/meta/facebook`, fields: CAMPOS_DO_WEBHOOK, include_values: true, verify_token: verificacao },
    }).catch(erro => { doApp = String(erro?.message || 'A Meta recusou a inscrição.'); });
  }
  const saida = [];
  for (const p of achadas) {
    let erro = doApp || (p.token ? '' : 'A Meta não liberou o token desta Página.');
    if (!erro) await naPagina(env, p, 'POST', `/${p.paginaId}/subscribed_apps`, null, { subscribed_fields: CAMPOS_DO_WEBHOOK }).then(r => { if (r?.success !== true) erro = 'A Meta não confirmou a inscrição.'; }, e => { erro = String(e?.message || 'A Meta recusou.'); });
    erro = limparParaLog(erro).slice(0, 300);
    await env.DB.prepare(
      `INSERT INTO hub_fb_paginas (company_id, ambiente, pagina_id, nome, perfil, recebendo, ultimo_erro) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (ambiente, pagina_id) DO UPDATE SET nome = excluded.nome, perfil = excluded.perfil, recebendo = excluded.recebendo, ultimo_erro = excluded.ultimo_erro, atualizado_em = datetime('now')`
    ).bind(p.companyId, p.ambiente, p.paginaId, p.nome, p.perfil, erro ? 0 : 1, erro).run();
    saida.push({ perfil: p.perfil, nome: p.nome, recebendo: !erro, erro });
  }
  return saida;
}

// ── Publicar ──

async function enderecoDoArquivo(env, p, dados) {
  if (dados.chave) {
    if (!String(dados.chave).startsWith(PREFIXO)) throw new HttpError(403, 'Arquivo fora da pasta de publicação.');
    const origem = origemConfiavel(env);
    if (!origem) throw new HttpError(503, 'A origem HTTPS do Hub não está configurada.');
    return (await publicar(env, { chave: dados.chave, mime: dados.video ? 'video/mp4' : 'image/jpeg', companyId: p.companyId, origem })).url;
  }
  if (dados.video || !FOTO_DO_ALBUM.test(String(dados.url || ''))) throw new HttpError(403, 'Endereço de foto não permitido.');
  return dados.url;
}
const linkDe = (env, p, id) => naPagina(env, p, 'GET', `/${encodeURIComponent(id)}`, null, { fields: 'permalink_url' })
  .then(r => { const l = String(r?.permalink_url || ''); return l.startsWith('/') ? `https://www.facebook.com${l}` : l; }).catch(() => '');

/** Foto que ainda não aparece para ninguém: serve de base para story e capa. */
async function fotoEscondida(env, p, url) {
  const r = await naPagina(env, p, 'POST', `/${p.paginaId}/photos`, { url, published: false });
  if (!r?.id) throw new HttpError(502, 'O Facebook não preparou a foto. Nada foi publicado.');
  return String(r.id);
}

/**
 * O vídeo vai daqui para o Facebook, nunca por endereço para ele buscar: a Cloudflare põe no robots.txt do domínio um bloqueio
 * ao robô da Meta (meta-externalagent), e em 2026-12-31 o Facebook recusou dois vídeos por isso.
 */
async function videoGuardado(env, dados) {
  if (!String(dados.chave || '').startsWith(PREFIXO)) throw new HttpError(403, 'Arquivo fora da pasta de publicação.');
  const arquivo = await env.MIDIA.get(dados.chave);
  if (!arquivo) throw new HttpError(404, 'O vídeo não está mais guardado. Nada foi publicado.');
  if (arquivo.size > MAX_VIDEO) throw new HttpError(413, 'O vídeo passa de 90 MB. Mande um menor. Nada foi publicado.');
  return arquivo.arrayBuffer();
}
async function mandarVideo(env, p, videoId, dados) {
  const corpo = await videoGuardado(env, dados);
  let r;
  try {
    r = await (env.FETCH || fetch)(`https://rupload.facebook.com/video-upload/${versaoGraph(p.graphVersion)}/${encodeURIComponent(videoId)}`, { method: 'POST', headers: { Authorization: `OAuth ${p.token}`, offset: '0', file_size: String(corpo.byteLength), 'Content-Type': 'application/octet-stream' }, body: corpo });
  } catch { throw new HttpError(502, 'O Facebook não respondeu ao receber o vídeo. Nada foi publicado.'); }
  const lido = await r.json().catch(() => null);
  if (!r.ok || lido?.success !== true) throw new HttpError(422, `O Facebook não aceitou o vídeo: ${limparParaLog(lido?.error?.message || lido?.debug_info?.message || r.status)}. Nada foi publicado.`);
}

/** Vídeo no feed: o arquivo inteiro num pedido só. */
async function videoNoFeed(env, p, dados, campos) {
  const forma = new FormData();
  for (const [k, v] of Object.entries(campos)) forma.set(k, String(v));
  forma.set('source', new Blob([await videoGuardado(env, dados)], { type: 'video/mp4' }), 'video.mp4');
  let r;
  try {
    r = await (env.FETCH || fetch)(`https://graph-video.facebook.com/${versaoGraph(p.graphVersion)}/${p.paginaId}/videos`, { method: 'POST', headers: { Authorization: `Bearer ${p.token}` }, body: forma });
  } catch { throw Object.assign(new HttpError(502, 'O Facebook não respondeu ao receber o vídeo.'), { incerto: true }); }
  const lido = await r.json().catch(() => null);
  if (!r.ok || !lido?.id) throw new HttpError(422, `O Facebook não aceitou o vídeo: ${limparParaLog(lido?.error?.message || r.status)}.`);
  return String(lido.id);
}

/**
 * `anterior` é o que uma chamada passada já fez. 'publicando' é gravado antes do passo que põe no ar, para nunca sair duas vezes;
 * 'enviada' quer dizer que o Facebook aceitou o vídeo e só falta terminar de preparar.
 */
export async function publicarNaPagina(env, perfil, dados, { esperar, anterior, anotar }) {
  const formato = dados.formato || 'feed', video = dados.video === true, texto = String(dados.legenda || '').trim().slice(0, 5000), varias = Array.isArray(dados.fotos) ? dados.fotos : null, temArquivo = Boolean(dados.chave || dados.url || varias);
  if (!FORMATOS_FB.includes(formato) || (formato === 'reel' && !video) || (video && ['capa', 'perfil'].includes(formato)) || (!temArquivo && formato !== 'feed')) throw new HttpError(400, 'Formato de publicação inválido.');
  if (!temArquivo && !texto) throw new HttpError(400, 'Falta o texto ou o arquivo.');
  if (varias && (formato !== 'feed' || video || varias.length < 2 || varias.length > 10)) throw new HttpError(400, 'Post com várias fotos é só no feed, de 2 a 10 fotos.');
  const p = await acessoDaPagina(env, perfil);
  const pausa = await pausaAtiva(env, { companyId: p.companyId });
  if (pausa) throw new HttpError(409, pausa.motivo);
  const ia = typeof dados.ia === 'boolean' ? dados.ia : video;
  const noAr = async (caminho, corpo) => {
    await anotar({ publicando: true });
    try { return await naPagina(env, p, 'POST', caminho, corpo); } catch (erro) { if (semResposta(erro)) erro.incerto = true; throw erro; }
  };
  const pronto = async (id, extra = {}) => ({ publicacao_id: String(id || ''), link: id ? await linkDe(env, p, id) : '', pagina: p.nome, ...extra });

  if (!temArquivo) return pronto((await noAr(`/${p.paginaId}/feed`, { message: texto })).id);
  if (video) {
    const rota = `/${p.paginaId}/${formato === 'reel' ? 'video_reels' : 'video_stories'}`;
    let videoId = anterior?.enviada ? String(anterior.preparada) : '', postId = anterior?.enviada ? String(anterior.post_id || '') : '';
    if (!videoId && formato === 'feed') {
      await anotar({ publicando: true });
      videoId = await videoNoFeed(env, p, dados, { description: texto });
      await anotar({ preparada: videoId, enviada: true });
    } else if (!videoId) {
      const inicio = await naPagina(env, p, 'POST', rota, { upload_phase: 'start' });
      videoId = String(inicio?.video_id || '');
      if (!videoId) throw new HttpError(502, 'O Facebook não abriu o envio do vídeo. Nada foi publicado.');
      await mandarVideo(env, p, videoId, dados);
      const fim = await noAr(rota, { video_id: videoId, upload_phase: 'finish', ...(formato === 'reel' ? { video_state: 'PUBLISHED', description: texto } : {}), ...(ia ? { is_ai_generated: true } : {}) });
      if (fim?.success !== true) throw new HttpError(422, 'O Facebook não confirmou a publicação do vídeo.');
      postId = String(fim.post_id || '');
      await anotar({ preparada: videoId, post_id: postId, enviada: true });
    }
    for (let volta = 1; volta <= 4; volta++) {
      const s = (await naPagina(env, p, 'GET', `/${videoId}`, null, { fields: 'status' }).catch(() => null))?.status;
      if (['error', 'expired', 'upload_failed'].includes(s?.video_status)) throw new HttpError(422, 'O Facebook recusou o vídeo ao preparar. Confira se é MP4, em pé, e se a duração serve.');
      if (s?.video_status === 'ready' || /^(complete|published)$/i.test(s?.publishing_phase?.publish_status || s?.publishing_phase?.status || '')) return pronto(postId || videoId, { ia });
      await esperar(4000);
    }
    return { aguardando: true, preparada: videoId, post_id: postId, enviada: true };
  }
  if (varias) {
    // As fotos sobem escondidas, na ordem; só o post, no fim, aparece. Se uma for recusada, nada vai ao ar.
    const ids = [];
    for (const f of varias) ids.push(await fotoEscondida(env, p, await enderecoDoArquivo(env, p, { chave: f?.chave, url: f?.url })));
    return pronto((await noAr(`/${p.paginaId}/feed`, { message: texto, attached_media: ids.map(id => ({ media_fbid: id })) })).id);
  }
  const url = await enderecoDoArquivo(env, p, dados);
  if (formato === 'feed') { const r = await noAr(`/${p.paginaId}/photos`, { url, caption: texto, published: true }); return pronto(r.post_id || r.id); }
  if (formato === 'story') { const r = await noAr(`/${p.paginaId}/photo_stories`, { photo_id: await fotoEscondida(env, p, url) }); return pronto(r.post_id); }
  if (formato === 'capa') await noAr(`/${p.paginaId}`, { cover: await fotoEscondida(env, p, url) });
  else await noAr(`/${p.paginaId}/picture`, { picture: url });
  return { publicacao_id: '', link: p.link, pagina: p.nome };
}

/** Confere a Página sem publicar: o que a chave permite e se a Meta aceita uma foto, que nasce escondida e é apagada em seguida. */
export async function ensaiarPagina(env, perfil, dados) {
  const p = await acessoDaPagina(env, perfil), { app_id: appId } = await configMeta(env), { valor: segredo } = await segredoDoApp(env);
  const { data } = await chamarGraph(env, { caminho: '/debug_token', token: `${appId}|${segredo}`, graphVersion: p.graphVersion, params: { input_token: p.token } });
  if (dados.video) {
    // Reel: abre e manda, sem concluir, então nunca vai ao ar. Feed: nasce escondido e é apagado.
    const video = String((await naPagina(env, p, 'POST', `/${p.paginaId}/video_reels`, { upload_phase: 'start' }))?.video_id || '');
    await mandarVideo(env, p, video, dados);
    const escondido = await videoNoFeed(env, p, dados, { published: false }), sumiu = [];
    for (const id of [video, escondido]) sumiu.push(await naPagina(env, p, 'DELETE', `/${id}`).then(r => r?.success === true, () => false));
    return { pagina: p.nome, reel_aceito: true, feed_aceito: true, apagados: sumiu, ids: [video, escondido] };
  }
  const foto = await fotoEscondida(env, p, await enderecoDoArquivo(env, p, dados));
  const apagada = await naPagina(env, p, 'DELETE', `/${foto}`).then(r => r?.success === true, () => false);
  return { pagina: p.nome, permissoes: data?.scopes || [], foto_aceita: true, foto_apagada: apagada, ...(apagada ? {} : { foto_id: foto }) };
}

// ── Dados da Página ── (no Instagram a Meta não deixa mudar bio, nome nem foto pela API)

/** O nosso nome para cada campo da Meta, e o limite. `about` é a frase curta do topo; `description`, o texto maior. */
const DADOS_DA_PAGINA = { bio: ['about', 100], descricao: ['description', 2000], telefone: ['phone', 40], site: ['website', 300], email: ['emails', 120] };
async function lerDados(env, p) {
  const r = await naPagina(env, p, 'GET', `/${p.paginaId}`, null, { fields: Object.values(DADOS_DA_PAGINA).map(([c]) => c).join(',') });
  return Object.fromEntries(Object.entries(DADOS_DA_PAGINA).map(([k, [c]]) => [k, String((Array.isArray(r?.[c]) ? r[c][0] : r?.[c]) || '').trim()]));
}
export async function dadosDaPagina(env, perfil) {
  const p = await acessoDaPagina(env, perfil);
  return { pagina: p.nome, dados: await lerDados(env, p) };
}
/** Só grava se a Página ainda está como na prévia, e só diz que mudou depois de ler de novo. */
export async function editarPagina(env, perfil, { mudar, antes }) {
  const campos = Object.entries(mudar && typeof mudar === 'object' ? mudar : {});
  if (!campos.length || campos.some(([k, v]) => !Object.hasOwn(DADOS_DA_PAGINA, k) || typeof v !== 'string' || !v.trim() || v.length > DADOS_DA_PAGINA[k][1])) throw new HttpError(400, 'Dados da Página inválidos. Nada foi mudado.');
  const p = await acessoDaPagina(env, perfil), pausa = await pausaAtiva(env, { companyId: p.companyId });
  if (pausa) throw new HttpError(409, pausa.motivo);
  const atual = await lerDados(env, p);
  if (campos.some(([k]) => atual[k] !== String(antes?.[k] ?? ''))) throw new HttpError(409, 'A Página mudou depois da prévia. Nada foi gravado: prepare de novo.');
  try {
    const r = await naPagina(env, p, 'POST', `/${p.paginaId}`, Object.fromEntries(campos.map(([k, v]) => [DADOS_DA_PAGINA[k][0], k === 'email' ? [v] : v])));
    if (r?.success === false) throw new HttpError(422, 'O Facebook não aceitou a mudança.');
  } catch (erro) { if (semResposta(erro)) erro.incerto = true; throw erro; }
  const depois = await lerDados(env, p).catch(erro => { erro.incerto = true; throw erro; });
  const iguais = campos.filter(([k, v]) => depois[k] === atual[k] && depois[k] !== v).map(([k]) => k);
  if (iguais.length === campos.length) throw new HttpError(422, 'O Facebook recebeu o pedido, mas a Página continua como estava.');
  return { pagina: p.nome, link: p.link, depois: Object.fromEntries(campos.map(([k]) => [k, depois[k]])), nao_mudou: iguais };
}

/** As publicações mais novas, com os comentários, e os números da Página. */
export async function verPagina(env, perfil, dados) {
  const p = await acessoDaPagina(env, perfil), limite = Math.min(Math.max(Number(dados.quantas) || 8, 1), 20);
  const [sobre, posts, cadastro] = await Promise.all([
    naPagina(env, p, 'GET', `/${p.paginaId}`, null, { fields: 'followers_count,fan_count' }).catch(() => ({})),
    naPagina(env, p, 'GET', `/${p.paginaId}/posts`, null, { limit: limite, fields: 'id,message,created_time,permalink_url,reactions.limit(0).summary(true),comments.limit(25).summary(true){id,message,from,created_time}' }),
    lerDados(env, p).catch(() => null),
  ]);
  return {
    pagina: p.nome, dados_da_pagina: cadastro, seguidores: sobre.followers_count ?? null, curtidas_da_pagina: sobre.fan_count ?? null,
    publicacoes: (posts?.data || []).map(x => ({
      id: String(x.id), texto: String(x.message || '').slice(0, 600), publicada_em: x.created_time || '', link: x.permalink_url || '', reacoes: x.reactions?.summary?.total_count ?? null, total_de_comentarios: x.comments?.summary?.total_count ?? null,
      comentarios: (x.comments?.data || []).map(c => ({ comentario_id: String(c.id), de: String(c.from?.name || '').slice(0, 80), da_pagina: String(c.from?.id || '') === p.paginaId, quando: c.created_time || '', texto: String(c.message || '').slice(0, 500) })),
    })),
  };
}
/** Copia os comentários das 12 publicações mais novas para hub_fb_comentarios. Só os de outras pessoas, e só o primeiro nível. */
const MAX_COMENTARIOS = 50;
export async function lerComentariosDaPagina(env, perfil) {
  const p = await acessoDaPagina(env, perfil);
  const minha = await env.DB.prepare('SELECT id FROM hub_fb_paginas WHERE ambiente = ? AND pagina_id = ?').bind(ambienteAtual(env), p.paginaId).first();
  if (!minha) throw new HttpError(404, 'Página não ligada.');
  const nossas = new Set(((await env.DB.prepare('SELECT pagina_id FROM hub_fb_paginas').all()).results || []).map(x => String(x.pagina_id)));
  const r = await naPagina(env, p, 'GET', `/${p.paginaId}/posts`, null, { limit: 12, fields: `id,message,permalink_url,comments.limit(${MAX_COMENTARIOS}).order(reverse_chronological){id,message,from,created_time,is_hidden,comments.limit(10){from}}` });
  const gravar = [];
  for (const post of r?.data || []) {
    const lista = post.comments?.data || [], daqui = lista.filter(c => c.id && !c.is_hidden);
    // O que a pessoa apagou lá some daqui também. Lista cheia pode estar cortada: aí não dá para saber.
    if (lista.length < MAX_COMENTARIOS) gravar.push(env.DB.prepare('DELETE FROM hub_fb_comentarios WHERE pagina_ref = ? AND publicacao_id = ? AND id NOT IN (SELECT value FROM json_each(?))').bind(minha.id, String(post.id), JSON.stringify(daqui.map(c => String(c.id)))));
    for (const c of daqui) {
      if (nossas.has(String(c.from?.id || ''))) continue;
      gravar.push(env.DB.prepare(
        `INSERT INTO hub_fb_comentarios (id, pagina_ref, publicacao_id, publicacao_link, publicacao_legenda, autor_id, autor, texto, respondido, comentado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET texto = excluded.texto, respondido = MAX(respondido, excluded.respondido), visto_em = datetime('now')`
      ).bind(String(c.id), minha.id, String(post.id), String(post.permalink_url || ''), String(post.message || '').slice(0, 600), String(c.from?.id || ''), String(c.from?.name || '').slice(0, 80), String(c.message || '').slice(0, 2200),
        (c.comments?.data || []).some(x => String(x.from?.id || '') === p.paginaId) ? 1 : 0, deMs(Date.parse(c.created_time))));
    }
  }
  gravar.push(env.DB.prepare("DELETE FROM hub_fb_comentarios WHERE comentado_em < datetime('now', '-60 days')"));
  await env.DB.batch(gravar);
  return { publicacoes: (r?.data || []).length };
}
export async function comentarNaPagina(env, perfil, dados) {
  const texto = String(dados.texto || '').trim();
  if (!/^[\w-]{5,80}$/.test(dados.comentario_id || '')) throw new HttpError(400, 'Comentário inválido.');
  if (!texto || texto.length > 1000) throw new HttpError(400, 'A resposta precisa ter de 1 a 1.000 letras.');
  const p = await acessoDaPagina(env, perfil), pausa = await pausaAtiva(env, { companyId: p.companyId });
  if (pausa) throw new HttpError(409, pausa.motivo);
  const guardado = await env.DB.prepare('SELECT respondido FROM hub_fb_comentarios WHERE id = ?').bind(dados.comentario_id).first();
  if (guardado?.respondido && !dados.de_novo) throw new HttpError(409, 'Este comentário já foi respondido.');
  const id = String((await naPagina(env, p, 'POST', `/${dados.comentario_id}/comments`, { message: texto }))?.id || '');
  await env.DB.prepare('UPDATE hub_fb_comentarios SET respondido = 1 WHERE id = ?').bind(dados.comentario_id).run();
  return { resposta_id: id };
}

// ── Messenger ──

const daConversa = `SELECT c.id, c.participante_id, c.nome, c.ultima_mensagem_em, c.ultima_entrada_em, c.nao_lidas, p.id AS pagina_ref, p.perfil, p.nome AS pagina, p.pagina_id, p.company_id
  FROM hub_fb_conversas c JOIN hub_fb_paginas p ON p.id = c.pagina_ref`;
export const conversaDoMessenger = (env, id) => env.DB.prepare(`${daConversa} WHERE c.id = ? AND p.ambiente = ?`).bind(Number(id) || 0, ambienteAtual(env)).first();
export const conversasDoMessenger = async env => (await env.DB.prepare(
  `${daConversa.replace('SELECT', `SELECT (SELECT json_object('texto', m.texto, 'aviso', m.aviso, 'midia', m.midia_tipo, 'direcao', m.direcao) FROM hub_fb_mensagens m WHERE m.conversa_id = c.id ORDER BY m.ocorrido_em DESC, m.id DESC LIMIT 1) AS ultima,`)} WHERE p.ambiente = ? ORDER BY c.ultima_mensagem_em DESC LIMIT 100`
).bind(ambienteAtual(env)).all()).results || [];

/** Texto, ou um arquivo (`corpo` e `mime`). A Página que responde é sempre a que recebeu. */
export async function responderMessenger(env, conversa, { texto = '', corpo = null, mime = '' }) {
  const limpo = String(texto || '').trim();
  if (!corpo && !limpo) throw new HttpError(400, 'Escreva a mensagem antes de enviar.');
  if (limpo.length > 2000) throw new HttpError(400, 'O Messenger aceita até 2.000 letras por mensagem. Encurte o texto.');
  const tipo = corpo ? validarEnvio({ mime, bytes: corpo.byteLength }) : '';
  const janela = dentroDaJanela(conversa.ultima_entrada_em);
  if (!janela.permitido) throw new HttpError(409, janela.motivo);
  const pausa = await pausaAtiva(env, { companyId: conversa.company_id });
  if (pausa) throw new HttpError(409, pausa.motivo);
  const p = await acessoDaPagina(env, conversa.perfil);
  if (p.paginaId !== conversa.pagina_id) throw new HttpError(409, 'A Página ligada a este perfil mudou. Nada foi enviado.');
  let guardada = null, message = { text: limpo };
  if (corpo) {
    const origem = origemConfiavel(env);
    if (!origem) throw new HttpError(503, 'A origem HTTPS do Hub não está configurada.');
    guardada = await guardar(env, { chave: chaveNova({ companyId: conversa.company_id, conversaId: `fb-${conversa.id}`, mime }), corpo, mime });
    const { url } = await publicar(env, { chave: guardada.chave, mime, companyId: conversa.company_id, origem });
    message = { attachment: { type: TIPO_META[tipo], payload: { url, is_reusable: false } } };
  }
  let r;
  try { r = await naPagina(env, p, 'POST', `/${p.paginaId}/messages`, { recipient: { id: conversa.participante_id }, messaging_type: 'RESPONSE', message }); }
  catch (erro) { if (guardada && !semResposta(erro)) await apagar(env, guardada.chave); throw erro; }
  const mid = String(r?.message_id || `local:${crypto.randomUUID()}`), em = agora();
  // A cópia da Meta pode ter chegado antes: a linha é a mesma, e o arquivo guardado aqui fica com ela.
  const linha = await env.DB.prepare(
    `INSERT INTO hub_fb_mensagens (conversa_id, mid, direcao, texto, midia_tipo, midia_mime, midia_bytes, midia_chave, midia_status, eco, ocorrido_em) VALUES (?, ?, 'saida', ?, ?, ?, ?, ?, ?, 0, ?)
     ON CONFLICT (conversa_id, mid) DO UPDATE SET midia_mime = excluded.midia_mime, midia_bytes = excluded.midia_bytes, midia_chave = excluded.midia_chave, midia_status = excluded.midia_status, midia_origem = '' RETURNING id`
  ).bind(conversa.id, mid, corpo ? '' : limpo, tipo, guardada?.mime || '', guardada?.bytes || 0, guardada?.chave || '', guardada ? 'guardada' : '', em).first();
  await env.DB.prepare('UPDATE hub_fb_conversas SET ultima_mensagem_em = ?, nao_lidas = 0 WHERE id = ?').bind(em, conversa.id).run();
  return { mensagem_id: linha?.id ?? null, enviado_em: em };
}

/** Pedido do conector: em áudio o texto é o que foi falado; com foto, vai numa segunda mensagem. */
export async function pedidoDoMessenger(env, perfil, dados) {
  const conversa = await conversaDoMessenger(env, dados.conversa_id);
  if (!conversa || conversa.perfil !== perfil) throw new HttpError(404, 'Conversa não encontrada nesta Página.');
  if (!dados.chave) {
    if (dados.falar) throw new HttpError(422, 'O áudio não ficou pronto. Nada foi enviado.');
    return responderMessenger(env, conversa, { texto: dados.texto });
  }
  if (!String(dados.chave).startsWith(PREFIXO)) throw new HttpError(403, 'Arquivo fora da pasta de envio.');
  const arquivo = await env.MIDIA.get(dados.chave);
  if (!arquivo) throw new HttpError(404, 'O arquivo não está mais guardado. Nada foi enviado.');
  const corpo = await arquivo.arrayBuffer(), r = await responderMessenger(env, conversa, { corpo, mime: tipoReal(corpo, '', dados.falar ? 'audio' : '') });
  // O que ela falou fica escrito, para a conversa poder ser lida depois.
  if (dados.falar && r.mensagem_id) await env.DB.prepare('UPDATE hub_fb_mensagens SET aviso = ? WHERE id = ?').bind(String(dados.texto || '').slice(0, 500), r.mensagem_id).run().catch(() => {});
  const foi = dados.falar || !dados.texto || await responderMessenger(env, conversa, { texto: dados.texto }).then(() => true, () => false);
  return { ...r, ...(foi ? {} : { texto_falhou: true }) };
}

const TITULOS = { reel: 'Reel compartilhado', ig_reel: 'Reel compartilhado', post: 'Publicação compartilhada', ig_post: 'Publicação compartilhada', fallback: 'Link compartilhado', template: 'Mensagem automática' };
const deMs = ms => new Date(Number(ms) > 0 ? Number(ms) : Date.now()).toISOString().replace('T', ' ').slice(0, 19);

/** O lote do webhook, achatado. Várias fotos num evento viram uma mensagem cada; o texto fica com a primeira. */
export function eventosDoMessenger(payload) {
  if (payload?.object !== 'page') return [];
  const saida = [];
  for (const entrada of payload.entry || []) for (const e of entrada?.messaging || []) {
    const m = e?.message;
    if (!m?.mid || !e.sender?.id || !e.recipient?.id) continue;
    const eco = m.is_echo === true, base = { paginaId: String(eco ? e.sender.id : e.recipient.id), pessoa: String(eco ? e.recipient.id : e.sender.id), eco, em: deMs(e.timestamp) };
    const partes = (Array.isArray(m.attachments) ? m.attachments : []).map(a => {
      const url = /^https:\/\//i.test(a?.payload?.url || '') ? a.payload.url : '', tipo = TIPO_DO_ANEXO[a?.type];
      if (tipo && url) return { tipo, url, nome: String(a.payload?.title || a.payload?.name || '').slice(0, 180) };
      return { aviso: `${TITULOS[a?.type] || 'Conteúdo que só abre no Messenger'}${a?.payload?.title || a?.title ? `: ${String(a.payload?.title || a.title).slice(0, 180)}` : ''}${url ? ` ${url.slice(0, 500)}` : ''}` };
    });
    if (!partes.length) partes.push(m.text ? {} : { aviso: 'Conteúdo que só abre no Messenger' });
    partes.forEach((x, i) => saida.push({ ...base, mid: i ? `${m.mid}#${i}` : String(m.mid), texto: i ? '' : String(m.text || ''), ...x }));
  }
  return saida;
}

/** Guarda um evento. Repetido não entra de novo; Página que não é nossa é ignorada. */
export async function guardarEvento(env, ev) {
  const p = await env.DB.prepare('SELECT id FROM hub_fb_paginas WHERE pagina_id = ? AND ambiente = ?').bind(ev.paginaId, ambienteAtual(env)).first();
  if (!p) return false;
  const c = await env.DB.prepare(
    `INSERT INTO hub_fb_conversas (pagina_ref, participante_id, ultima_mensagem_em) VALUES (?, ?, ?)
     ON CONFLICT (pagina_ref, participante_id) DO UPDATE SET ultima_mensagem_em = MAX(COALESCE(ultima_mensagem_em, ''), excluded.ultima_mensagem_em) RETURNING id`
  ).bind(p.id, ev.pessoa, ev.em).first();
  if (ev.eco) {
    // Cópia do que nós mesmos mandamos, caso venha com outro identificador.
    const nossa = await env.DB.prepare(
      `SELECT id FROM hub_fb_mensagens WHERE conversa_id = ?1 AND direcao = 'saida' AND eco = 0 AND (mid = ?2 OR (texto = ?3 AND midia_tipo = ?4 AND ocorrido_em >= datetime('now', '-15 minutes'))) ORDER BY mid = ?2 DESC, id LIMIT 1`
    ).bind(c.id, ev.mid, ev.texto, ev.tipo || '').first();
    if (nossa) { await env.DB.prepare('UPDATE OR IGNORE hub_fb_mensagens SET eco = 1, mid = ? WHERE id = ?').bind(ev.mid, nossa.id).run(); return false; }
  }
  const { meta } = await env.DB.prepare(
    `INSERT OR IGNORE INTO hub_fb_mensagens (conversa_id, mid, direcao, texto, aviso, midia_tipo, midia_nome, midia_origem, midia_status, ocorrido_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(c.id, ev.mid, ev.eco ? 'saida' : 'entrada', ev.texto.slice(0, 4000), ev.aviso || '', ev.tipo || '', ev.nome || '', ev.url || '', ev.url && ev.tipo ? 'pendente' : '', ev.em).run();
  if (!meta?.changes) return false;
  // Evento atrasado nunca puxa a janela de 24 horas para a frente: vale o horário original.
  if (!ev.eco) await env.DB.prepare("UPDATE hub_fb_conversas SET nao_lidas = nao_lidas + 1, ultima_entrada_em = MAX(COALESCE(ultima_entrada_em, ''), ?) WHERE id = ?").bind(ev.em, c.id).run();
  return true;
}

/** Fora do caminho da resposta à Meta: baixa os anexos (o endereço expira) e descobre o nome de quem escreveu. Nunca lança. */
export async function completarMessenger(env) {
  try {
    const { results: midias } = await env.DB.prepare(
      `SELECT m.id, m.conversa_id, m.midia_origem, m.midia_tipo, p.company_id FROM hub_fb_mensagens m JOIN hub_fb_conversas c ON c.id = m.conversa_id JOIN hub_fb_paginas p ON p.id = c.pagina_ref WHERE m.midia_status = 'pendente' ORDER BY m.id DESC LIMIT 10`).all();
    for (const m of midias || []) {
      try {
        // O endereço já vem assinado: nenhum token acompanha.
        const { corpo, mime: dito } = await baixarAnexo(env, { url: m.midia_origem }), mime = tipoReal(corpo, dito, m.midia_tipo);
        if (mime === 'text/html') throw new Error('página no lugar do arquivo');
        const g = await guardar(env, { chave: chaveNova({ companyId: m.company_id, conversaId: `fb-${m.conversa_id}`, mime }), corpo, mime }), tipo = tipoPorMime(mime);
        const { meta } = await env.DB.prepare("UPDATE hub_fb_mensagens SET midia_chave = ?, midia_mime = ?, midia_bytes = ?, midia_tipo = ?, midia_status = 'guardada', midia_origem = '' WHERE id = ? AND midia_status = 'pendente'").bind(g.chave, g.mime, g.bytes, tipo === 'arquivo' ? m.midia_tipo : tipo, m.id).run();
        if (!meta?.changes) await apagar(env, g.chave);
      } catch { await env.DB.prepare("UPDATE hub_fb_mensagens SET midia_status = 'falhou', aviso = 'O arquivo não abriu. Veja no Messenger.' WHERE id = ? AND midia_status = 'pendente'").bind(m.id).run(); }
    }
    const { results: semNome } = await env.DB.prepare("SELECT c.id, c.participante_id, p.perfil FROM hub_fb_conversas c JOIN hub_fb_paginas p ON p.id = c.pagina_ref WHERE c.nome = '' AND p.ambiente = ? AND (c.nome_em IS NULL OR c.nome_em < datetime('now', '-20 hours')) LIMIT 5").bind(ambienteAtual(env)).all();
    if (!semNome?.length) return;
    const minhas = await lerPaginas(env);
    for (const c of semNome) {
      const p = minhas.find(x => x.perfil === c.perfil && x.token);
      const r = p ? await naPagina(env, p, 'GET', `/${encodeURIComponent(c.participante_id)}`, null, { fields: 'first_name,last_name' }).catch(() => null) : null;
      await env.DB.prepare("UPDATE hub_fb_conversas SET nome = ?, nome_em = datetime('now') WHERE id = ?").bind([r?.first_name, r?.last_name].filter(Boolean).join(' ').slice(0, 120), c.id).run();
    }
  } catch (erro) { console.error(JSON.stringify({ level: 'error', scope: 'hub:messenger', message: limparParaLog(erro?.message) })); }
}
