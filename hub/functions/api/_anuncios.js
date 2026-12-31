// Anúncios: ler da Meta, guardar por dia e montar os números da tela.
//
// Aqui só se lê; quem pausa e muda orçamento é _campanhas.js. A tela nunca espera pela Meta: lê o que está
// guardado, e a leitura nova corre por fora. Os números da Meta mudam por até 28 dias, então esse trecho é refeito.

import { HttpError } from '../../../functions/api/_utils.js';
import { decifrar } from './_cripto.js';
import { contextoDoToken } from './_instagram.js';
import { chamarGraph, limparParaLog } from './_meta.js';
import { fotoDeExibicao, nomeDeExibicao } from './_perfis.js';

export const CONVERSA_INICIADA = 'onsite_conversion.messaging_conversation_started_7d';
const REVISA_DIAS = 28;
const HISTORICO_DIAS = 90;
const FATIA_DIAS = 30;
const VALE_MINUTOS = 30;

const numero = valor => Math.round(Number(valor) || 0);
const centavos = valor => Math.round((Number(valor) || 0) * 100);
export const texto = (valor, max = 300) => String(valor ?? '').slice(0, max);
const https = valor => (/^https:\/\//i.test(String(valor || '')) ? String(valor).slice(0, 2_000) : '');

/** Hoje no fuso da conta de anúncio, que é o dia que a Meta usa. */
export function hojeEm(fuso, agora = Date.now()) {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: fuso }).format(agora); } catch { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Manaus' }).format(agora); }
}
export const somarDias = (dia, dias) => new Date(Date.parse(`${dia}T00:00:00Z`) + dias * 86_400_000).toISOString().slice(0, 10);

export async function paginas(env, { caminho, params, token, graphVersion, limite = 20 }) {
  const itens = [];
  let depois = '';
  for (let i = 0; i < limite; i += 1) {
    const dados = await chamarGraph(env, { caminho, token, graphVersion, params: { ...params, after: depois } });
    itens.push(...(dados?.data || []));
    depois = dados?.paging?.next ? dados.paging.cursors?.after || '' : '';
    if (!depois) return itens;
  }
  // Parar no meio daria um gasto menor que o real. Melhor avisar.
  throw new HttpError(502, 'A Meta devolveu dados demais de uma vez. A leitura foi interrompida para não mostrar número errado.');
}

const CAMPOS_DA_CONTA = { fields: 'account_id,name,currency,timezone_name' };
const contaLida = c => ({ id: String(c.account_id), nome: texto(c.name, 120), moeda: texto(c.currency, 3) || 'BRL', fuso: texto(c.timezone_name, 60) || 'America/Manaus' });

/** Lê uma conta pelo número. A Meta só responde se o dono a tiver liberado para este token. */
export async function lerConta(env, { id, token, graphVersion }) {
  const c = await chamarGraph(env, { caminho: `/act_${id}`, token, graphVersion, params: CAMPOS_DA_CONTA });
  if (String(c?.account_id) !== String(id)) throw new HttpError(502, 'A Meta não reconheceu esta conta de anúncios.');
  return contaLida(c);
}

/**
 * O token daqui é de usuário do sistema: /me/adaccounts responde "(#200) Missing Permissions" só com ads_read
 * (visto em 2026-12-29), e a documentação não diz qual consulta vale. Tenta em ordem e nunca lança: a autorização
 * tem de ficar guardada mesmo sem lista, para o dono não refazer o login. O diagnóstico vai para a auditoria.
 */
export async function listarContasDeAnuncio(env, { token, graphVersion, appId, appSecret }) {
  const notas = [];
  let chave = null;
  let permissoes = [];
  const tentar = async (nome, ler) => {
    try { const r = await ler(); if (!r.length) notas.push(`${nome}: vazio`); return r; } catch (erro) { notas.push(`${nome}: ${limparParaLog(erro?.message).slice(0, 110)}`); return []; }
  };
  const lista = caminho => async () => (await paginas(env, { caminho, token, graphVersion, params: { ...CAMPOS_DA_CONTA, limit: 100 } })).filter(c => /^\d+$/.test(String(c.account_id || ''))).map(contaLida);
  const doToken = async () => {
    const { data } = await chamarGraph(env, { caminho: '/debug_token', token: `${appId}|${appSecret}`, graphVersion, params: { input_token: token } });
    chave = data || null;
    permissoes = data?.scopes || [];
    notas.push(`permissoes: ${permissoes.join(',').slice(0, 300) || 'nenhuma'}`);
    if (data?.error?.message) notas.push(`chave: ${limparParaLog(data.error.message).slice(0, 160)}`);
    const ids = (data?.granular_scopes || []).filter(e => e.scope === 'ads_read').flatMap(e => e.target_ids || []).map(id => String(id).replace(/^act_/, '')).filter(id => /^\d+$/.test(id));
    const lidas = await Promise.allSettled([...new Set(ids)].slice(0, 50).map(id => lerConta(env, { id, token, graphVersion })));
    return lidas.filter(l => l.status === 'fulfilled').map(l => l.value);
  };
  let contas = await tentar('token', doToken);
  if (!contas.length) contas = await tentar('atribuidas', lista('/me/assigned_ad_accounts'));
  if (!contas.length) contas = await tentar('usuario', lista('/me/adaccounts'));
  return { contas, diagnostico: notas.join(' | '), podeLer: permissoes.some(p => p === 'ads_read' || p === 'ads_management'), chave };
}

export async function contasLigadas(env, companyId, ambiente) {
  const { results } = await env.DB.prepare(
    `SELECT c.id, c.conta_id, c.nome, c.moeda, c.fuso, c.sincronizado_em, c.ultimo_erro, c.sincronizando_em > datetime('now', '-5 minutes') AS lendo,
            a.status AS autorizacao
       FROM hub_ad_accounts c JOIN hub_authorizations a ON a.id = c.authorization_id
      WHERE c.company_id = ? AND c.ambiente = ? AND c.status = 'ativa' ORDER BY c.nome, c.id`
  ).bind(companyId, ambiente).all();
  return results || [];
}

export const abrirToken = (env, a) => decifrar(env, { cifra: a.token_cifra, iv: a.token_iv, versao_chave: a.token_versao_chave, aad: a.token_aad }, contextoDoToken(a));

/** Liga pelo número: confere com a Meta em cada autorização de anúncios DESTA empresa. */
export async function contaPeloNumero(env, { id, companyId, ambiente, graphVersion }) {
  const { results } = await env.DB.prepare(
    `SELECT id, ambiente, meta_app_id, company_id, token_cifra, token_iv, token_versao_chave, token_aad FROM hub_authorizations
      WHERE company_id = ? AND ambiente = ? AND app_slug = 'anuncios' AND status = 'autorizado' AND token_cifra <> '' ORDER BY validado_em DESC`
  ).bind(companyId, ambiente).all();
  if (!results?.length) throw new HttpError(409, 'Conecte os anúncios antes de informar a conta.');
  let falha;
  for (const a of results) {
    try { return { ...(await lerConta(env, { id, token: await abrirToken(env, a), graphVersion })), autorizacao_id: a.id }; } catch (erro) { falha = erro; }
  }
  throw falha;
}

export async function acessoDaConta(env, contaId, companyId) {
  const a = await env.DB.prepare(
    `SELECT a.id, a.ambiente, a.meta_app_id, a.company_id, a.token_cifra, a.token_iv, a.token_versao_chave, a.token_aad, a.status
       FROM hub_ad_accounts c JOIN hub_authorizations a ON a.id = c.authorization_id
      WHERE c.id = ? AND c.company_id = ? AND a.company_id = c.company_id AND a.app_slug = 'anuncios'`
  ).bind(contaId, companyId).first();
  if (!a || a.status !== 'autorizado') throw new HttpError(409, 'A autorização dos anúncios precisa ser refeita.');
  return { autorizacaoId: a.id, token: await abrirToken(env, a) };
}

/** Uma instrução para muitas linhas: o D1 limita quantas instruções cabem por chamada. */
const emLotes = (lista, tamanho = 400) => Array.from({ length: Math.ceil(lista.length / tamanho) }, (_, i) => JSON.stringify(lista.slice(i * tamanho, (i + 1) * tamanho)));

export const precisaLer = conta => !conta.lendo && (!conta.sincronizado_em || Date.now() - Date.parse(`${conta.sincronizado_em.replace(' ', 'T')}Z`) > VALE_MINUTOS * 60_000);

/** Lê a conta na Meta e guarda. Duas leituras da mesma conta nunca correm juntas. */
export async function sincronizar(env, { conta, companyId, graphVersion }) {
  const vez = await env.DB.prepare(
    `UPDATE hub_ad_accounts SET sincronizando_em = datetime('now')
      WHERE id = ? AND company_id = ? AND status = 'ativa' AND (sincronizando_em IS NULL OR sincronizando_em < datetime('now', '-5 minutes'))`
  ).bind(conta.id, companyId).run();
  if (!vez?.meta?.changes) return false;
  let autorizacaoId = null;
  try {
    const acesso = await acessoDaConta(env, conta.id, companyId);
    autorizacaoId = acesso.autorizacaoId;
    const comum = { token: acesso.token, graphVersion };
    const raiz = `/act_${conta.conta_id}`;
    const hoje = hojeEm(conta.fuso);
    const parado = conta.sincronizado_em ? Math.ceil((Date.now() - Date.parse(`${conta.sincronizado_em.replace(' ', 'T')}Z`)) / 86_400_000) : HISTORICO_DIAS;
    const desde = somarDias(hoje, -Math.min(HISTORICO_DIAS, parado + REVISA_DIAS));

    const anuncios = await paginas(env, { ...comum, caminho: `${raiz}/ads`, params: {
      fields: 'id,name,effective_status,preview_shareable_link,campaign{id,name},adset{id,name},creative.thumbnail_width(160).thumbnail_height(160){thumbnail_url}', limit: 200,
    } });
    const dias = [], locais = [];
    for (let inicio = desde; inicio <= hoje; inicio = somarDias(inicio, FATIA_DIAS)) {
      const fim = [somarDias(inicio, FATIA_DIAS - 1), hoje].sort()[0];
      const params = { level: 'ad', time_increment: 1, time_range: JSON.stringify({ since: inicio, until: fim }), use_unified_attribution_setting: true, limit: 500 };
      const [a, b] = await Promise.all([
        paginas(env, { ...comum, caminho: `${raiz}/insights`, params: { ...params, fields: 'ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,spend,impressions,clicks,inline_link_clicks,actions' } }),
        paginas(env, { ...comum, caminho: `${raiz}/insights`, params: { ...params, breakdowns: 'publisher_platform,platform_position', fields: 'ad_id,spend,impressions,inline_link_clicks' } }),
      ]);
      dias.push(...a); locais.push(...b);
    }

    const porId = new Map();
    // Apagado ou arquivado não vem na lista de anúncios, mas o gasto dele existiu: o nome sai dos números.
    for (const l of dias) porId.set(String(l.ad_id), { ad_id: String(l.ad_id), nome: texto(l.ad_name), conjunto_id: texto(l.adset_id), conjunto: texto(l.adset_name), campanha_id: texto(l.campaign_id), campanha: texto(l.campaign_name), situacao: 'ARCHIVED', miniatura: '', link: '' });
    for (const a of anuncios) porId.set(String(a.id), { ad_id: String(a.id), nome: texto(a.name), conjunto_id: texto(a.adset?.id), conjunto: texto(a.adset?.name), campanha_id: texto(a.campaign?.id), campanha: texto(a.campaign?.name), situacao: texto(a.effective_status, 40), miniatura: https(a.creative?.thumbnail_url), link: https(a.preview_shareable_link) });

    const linhasDias = dias.map(l => ({ dia: l.date_start, ad_id: String(l.ad_id), gasto: centavos(l.spend), impressoes: numero(l.impressions), cliques: numero(l.clicks), cliques_link: numero(l.inline_link_clicks), acoes: Object.fromEntries((l.actions || []).map(x => [texto(x.action_type, 120), numero(x.value)])) }));
    const linhasLocais = locais.map(l => ({ dia: l.date_start, ad_id: String(l.ad_id), plataforma: texto(l.publisher_platform, 40), posicao: texto(l.platform_position, 60), gasto: centavos(l.spend), impressoes: numero(l.impressions), cliques_link: numero(l.inline_link_clicks) }));

    // Tudo ou nada: a tela nunca vê o trecho apagado e ainda não regravado.
    await env.DB.batch([
      env.DB.prepare('DELETE FROM hub_ad_dias WHERE account_id = ? AND dia >= ?').bind(conta.id, desde),
      env.DB.prepare('DELETE FROM hub_ad_locais WHERE account_id = ? AND dia >= ?').bind(conta.id, desde),
      ...emLotes([...porId.values()]).map(lote => env.DB.prepare(
        `INSERT INTO hub_ads (account_id, ad_id, nome, conjunto_id, conjunto, campanha_id, campanha, situacao, miniatura, link)
         SELECT ?, value->>'ad_id', value->>'nome', value->>'conjunto_id', value->>'conjunto', value->>'campanha_id', value->>'campanha', value->>'situacao', value->>'miniatura', value->>'link' FROM json_each(?) WHERE true
         ON CONFLICT(account_id, ad_id) DO UPDATE SET nome = excluded.nome, conjunto_id = excluded.conjunto_id, conjunto = excluded.conjunto, campanha_id = excluded.campanha_id,
           campanha = excluded.campanha, situacao = excluded.situacao, miniatura = excluded.miniatura, link = excluded.link`
      ).bind(conta.id, lote)),
      ...emLotes(linhasDias).map(lote => env.DB.prepare(
        `INSERT OR REPLACE INTO hub_ad_dias (account_id, dia, ad_id, gasto_centavos, impressoes, cliques, cliques_link, acoes)
         SELECT ?, value->>'dia', value->>'ad_id', value->>'gasto', value->>'impressoes', value->>'cliques', value->>'cliques_link', value->>'acoes' FROM json_each(?)`
      ).bind(conta.id, lote)),
      ...emLotes(linhasLocais).map(lote => env.DB.prepare(
        `INSERT OR REPLACE INTO hub_ad_locais (account_id, dia, ad_id, plataforma, posicao, gasto_centavos, impressoes, cliques_link)
         SELECT ?, value->>'dia', value->>'ad_id', value->>'plataforma', value->>'posicao', value->>'gasto', value->>'impressoes', value->>'cliques_link' FROM json_each(?)`
      ).bind(conta.id, lote)),
      env.DB.prepare(`UPDATE hub_ad_accounts SET sincronizado_em = datetime('now'), sincronizando_em = NULL, ultimo_erro = '' WHERE id = ?`).bind(conta.id),
    ]);
    return true;
  } catch (erro) {
    if (erro?.status === 409 && autorizacaoId) await env.DB.prepare(`UPDATE hub_authorizations SET status = 'reconexao_necessaria' WHERE id = ?`).bind(autorizacaoId).run();
    await env.DB.prepare(`UPDATE hub_ad_accounts SET sincronizando_em = NULL, ultimo_erro = ? WHERE id = ?`).bind(texto(erro instanceof HttpError ? erro.message : 'Não foi possível ler os anúncios agora.', 200), conta.id).run();
    throw erro;
  }
}

const POSICOES = {
  feed: 'Feed', story: 'Stories', instagram_stories: 'Stories', facebook_stories: 'Stories', instagram_reels: 'Reels', facebook_reels: 'Reels',
  instagram_explore: 'Explorar', instagram_explore_grid_home: 'Explorar', instagram_profile_feed: 'Feed do perfil', instagram_search: 'Busca', search: 'Busca',
  marketplace: 'Marketplace', video_feeds: 'Vídeos', instream_video: 'Dentro de vídeos', right_hand_column: 'Coluna da direita', facebook_reels_overlay: 'Sobre Reels',
};
const PLATAFORMAS = { facebook: 'Facebook', instagram: 'Instagram', messenger: 'Messenger', audience_network: 'Sites e aplicativos parceiros', threads: 'Threads', whatsapp: 'WhatsApp' };
export const nomeDoLocal = (plataforma, posicao) => {
  const p = PLATAFORMAS[plataforma] || plataforma || 'Outro';
  const q = POSICOES[posicao] || String(posicao || '').replace(/_/g, ' ');
  return q && q !== 'unknown' ? `${p}: ${q}` : p;
};

/** O que a pessoa fez no anúncio. Só os tipos que sabemos explicar; "tudo somado" da Meta fica de fora. */
const ACOES = [
  ['link_click', 'Tocou no link ou no botão'], [CONVERSA_INICIADA, 'Começou uma conversa'], ['landing_page_view', 'Abriu a página'], ['lead', 'Deixou o contato'],
  ['post_reaction', 'Reagiu'], ['comment', 'Comentou'], ['onsite_conversion.post_save', 'Salvou'], ['post', 'Compartilhou'], ['video_view', 'Assistiu 3 segundos ou mais'],
];

/** Conversas do Direct que vieram de anúncio, e até onde cada uma foi. */
async function conversasDoDirect(env, companyId, ambiente, inicio, fim) {
  const { results } = await env.DB.prepare(
    `SELECT e.conversation_id AS id, e.ad_id, e.titulo, MIN(e.ocorrido_em) AS chegou_em, ig.username AS perfil,
            c.participante_id, c.participante_nome, c.participante_username, c.participante_foto, c.foto_chave,
            (SELECT MIN(m.ocorrido_em) FROM hub_messages m WHERE m.conversation_id = c.id AND m.direcao = 'saida' AND m.status <> 'falhou' AND m.ocorrido_em >= e.ocorrido_em) AS respondida_em,
            (SELECT MAX(m.ocorrido_em) FROM hub_messages m WHERE m.conversation_id = c.id AND m.direcao = 'entrada') AS falou_em
       FROM hub_ad_entradas e
       JOIN hub_conversations c ON c.id = e.conversation_id
       JOIN hub_ig_accounts ig ON ig.id = c.ig_account_id
      WHERE e.company_id = ? AND ig.ambiente = ? AND e.ocorrido_em >= ? AND e.ocorrido_em < ?
      GROUP BY e.conversation_id, e.ad_id ORDER BY chegou_em DESC LIMIT 1000`
  ).bind(companyId, ambiente, inicio, fim).all();
  return (results || []).map(l => ({
    id: l.id, ad_id: l.ad_id, titulo: l.titulo, chegou_em: l.chegou_em, perfil: l.perfil,
    nome: nomeDeExibicao(l), foto: fotoDeExibicao(l),
    etapa: !l.respondida_em ? 'chegou' : l.falou_em > l.respondida_em ? 'continuou' : 'respondida',
  }));
}

/** O instante em que o dia começa no fuso da conta, no formato do banco (UTC). */
export function inicioDoDia(dia, fuso) {
  const meia = Date.parse(`${dia}T00:00:00Z`);
  let desvio = -4 * 3_600_000;
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: fuso, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(meia).map(x => [x.type, Number(x.value)]));
    desvio = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - meia;
  } catch { /* fuso desconhecido: vale o de Manaus */ }
  return new Date(meia - desvio).toISOString().replace('T', ' ').slice(0, 19);
}

/** Começo e fim de um dia no fuso da conta, como a Meta recebe. */
export const comecoDoDia = (dia, fuso) => `${inicioDoDia(dia, fuso).replace(' ', 'T')}+0000`;
export const fimDoDia = (dia, fuso) => `${new Date(Date.parse(`${inicioDoDia(somarDias(dia, 1), fuso).replace(' ', 'T')}Z`) - 60_000).toISOString().slice(0, 19)}+0000`;

export async function painelDeAnuncios(env, { conta, companyId, ambiente, dias }) {
  const fuso = conta?.fuso || 'America/Manaus';
  const ate = hojeEm(fuso), desde = somarDias(ate, 1 - dias);
  const deAte = [conta?.id ?? 0, desde, ate];
  const [porAnuncio, acoes, locais, porDia, direct, whatsapp] = await Promise.all([
    env.DB.prepare(
      `SELECT d.ad_id, a.nome, a.conjunto, a.campanha_id, a.campanha, a.situacao, a.miniatura, a.link,
              SUM(d.gasto_centavos) AS gasto, SUM(d.impressoes) AS impressoes, SUM(d.cliques) AS cliques, SUM(d.cliques_link) AS cliques_link
         FROM hub_ad_dias d LEFT JOIN hub_ads a ON a.account_id = d.account_id AND a.ad_id = d.ad_id
        WHERE d.account_id = ? AND d.dia BETWEEN ? AND ? GROUP BY d.ad_id`).bind(...deAte).all(),
    env.DB.prepare(
      `SELECT d.ad_id, j.key AS tipo, SUM(j.value) AS total FROM hub_ad_dias d, json_each(d.acoes) j
        WHERE d.account_id = ? AND d.dia BETWEEN ? AND ? AND j.key IN (${ACOES.map(() => '?').join(',')}) GROUP BY d.ad_id, j.key`).bind(...deAte, ...ACOES.map(a => a[0])).all(),
    env.DB.prepare(
      `SELECT plataforma, posicao, SUM(cliques_link) AS cliques_link, SUM(impressoes) AS impressoes, SUM(gasto_centavos) AS gasto
         FROM hub_ad_locais WHERE account_id = ? AND dia BETWEEN ? AND ? GROUP BY plataforma, posicao`).bind(...deAte).all(),
    env.DB.prepare('SELECT dia, SUM(gasto_centavos) AS gasto FROM hub_ad_dias WHERE account_id = ? AND dia BETWEEN ? AND ? GROUP BY dia').bind(...deAte).all(),
    conversasDoDirect(env, companyId, ambiente, inicioDoDia(desde, fuso), inicioDoDia(somarDias(ate, 1), fuso)),
    env.DB.prepare(
      `SELECT ad_id, MAX(titulo) AS titulo, SUM(chegaram) AS chegaram, SUM(respondidas) AS respondidas, SUM(continuaram) AS continuaram, SUM(clientes) AS clientes, SUM(fecharam) AS fecharam
         FROM hub_ad_whatsapp WHERE company_id = ? AND dia BETWEEN ? AND ? GROUP BY ad_id`).bind(companyId, desde, ate).all(),
  ]);

  const acoesDe = new Map();
  for (const a of acoes.results || []) acoesDe.set(a.ad_id, { ...acoesDe.get(a.ad_id), [a.tipo]: a.total });
  const doDirect = new Map();
  for (const c of direct) doDirect.set(c.ad_id, (doDirect.get(c.ad_id) || 0) + 1);
  const doWhats = new Map((whatsapp.results || []).map(w => [w.ad_id, w]));

  const anuncios = (porAnuncio.results || []).map(a => {
    const conversas = acoesDe.get(a.ad_id)?.[CONVERSA_INICIADA] || 0;
    return {
      ...a, nome: a.nome || `Anúncio ${a.ad_id}`, campanha: a.campanha || 'Sem campanha', conversas,
      custo_conversa: conversas ? Math.round(a.gasto / conversas) : null,
      custo_clique: a.cliques_link ? Math.round(a.gasto / a.cliques_link) : null,
      direct: doDirect.get(a.ad_id) || 0, whatsapp: doWhats.get(a.ad_id)?.chegaram || 0, fecharam: doWhats.get(a.ad_id)?.fecharam || 0,
    };
  });
  const soma = campo => anuncios.reduce((t, a) => t + (a[campo] || 0), 0);
  const total = { gasto: soma('gasto'), impressoes: soma('impressoes'), cliques: soma('cliques'), cliques_link: soma('cliques_link'), conversas: soma('conversas') };

  // Com pouco volume, o "melhor" seria sorte. Conversa vale mais que clique; sem conversa, compara o clique.
  const criterio = total.conversas ? { campo: 'custo_conversa', volume: 'conversas', minimo: 3 } : { campo: 'custo_clique', volume: 'cliques_link', minimo: 20 };
  const melhor = anuncios.filter(a => a[criterio.volume] >= criterio.minimo).sort((x, y) => x[criterio.campo] - y[criterio.campo])[0] || null;
  anuncios.sort((x, y) => (x[criterio.campo] ?? Infinity) - (y[criterio.campo] ?? Infinity) || y.gasto - x.gasto);

  const gastoDoDia = new Map((porDia.results || []).map(d => [d.dia, d.gasto]));
  const nomeDe = new Map(anuncios.map(a => [a.ad_id, a.nome]));
  const w = whatsapp.results || [], somaW = campo => w.reduce((t, x) => t + x[campo], 0);
  const juntos = new Map();
  for (const l of locais.results || []) {
    const nome = nomeDoLocal(l.plataforma, l.posicao), j = juntos.get(nome) || { nome, cliques_link: 0, impressoes: 0, gasto: 0 };
    juntos.set(nome, { nome, cliques_link: j.cliques_link + l.cliques_link, impressoes: j.impressoes + l.impressoes, gasto: j.gasto + l.gasto });
  }
  return {
    periodo: { desde, ate, dias }, total, anuncios,
    melhor: melhor ? { ad_id: melhor.ad_id, nome: melhor.nome, valor: melhor[criterio.campo], por: criterio.volume } : null,
    dias: Array.from({ length: dias }, (_, i) => somarDias(desde, i)).map(dia => ({ dia, gasto: gastoDoDia.get(dia) || 0 })),
    locais: [...juntos.values()].sort((a, b) => b.cliques_link - a.cliques_link || b.impressoes - a.impressoes),
    acoes: ACOES.map(([tipo, nome]) => ({ nome, total: anuncios.reduce((t, a) => t + (acoesDe.get(a.ad_id)?.[tipo] || 0), 0) })).filter(a => a.total),
    direct: {
      chegaram: direct.length, respondidas: direct.filter(c => c.etapa !== 'chegou').length, continuaram: direct.filter(c => c.etapa === 'continuou').length,
      conversas: direct.slice(0, 30).map(c => ({ ...c, anuncio: nomeDe.get(c.ad_id) || c.titulo || 'Anúncio não identificado' })),
    },
    whatsapp: {
      chegaram: somaW('chegaram'), respondidas: somaW('respondidas'), continuaram: somaW('continuaram'), clientes: somaW('clientes'), fecharam: somaW('fecharam'),
      por_anuncio: w.map(x => ({ nome: nomeDe.get(x.ad_id) || x.titulo || 'Anúncio não identificado', chegaram: x.chegaram, respondidas: x.respondidas, clientes: x.clientes, fecharam: x.fecharam })).sort((a, b) => b.chegaram - a.chegaram),
    },
  };
}
