// A Manitinha de olho nas campanhas. Só a conta da empresa interna, nunca a de um cliente.
//
// O CRM chama de tempos em tempos (interno/anuncios.js). Aqui se lê a Meta, se decide por regra fixa, sem IA, e se
// deixa o recado em hub_ad_avisos; quem manda no WhatsApp é o CRM. Sozinha ela só pausa: ativar e mexer em
// orçamento passam sempre pelo "sim" dele.

import { HttpError } from '../../../functions/api/_utils.js';
import { acessoDaConta, CONVERSA_INICIADA, contasLigadas, hojeEm, painelDeAnuncios, precisaLer, sincronizar, somarDias } from './_anuncios.js';
import { lerCampanhas, mudarCampanha } from './_campanhas.js';
import { conferirCriacao, criarCampanha, paginaDoPerfil, subirVideo } from './_criar-campanha.js';
import { editarCampanha, prepararEdicao } from './_editar-campanha.js';
import { ambienteAtual, configMeta, empresaInterna, registrar } from './_hub.js';
import { conferirMudanca, gastoReal, limitesDe } from './_limites.js';
import { buscarInteresses, criarPublico, listarPublicos } from './_publicos.js';

const HISTORICO = 90, INTERVALO_MIN = 10, PARADA_HORAS = 6;
/** Abaixo disso a diferença entre duas campanhas pode ser só sorte. */
const MINIMO = { conversa: 3, toque: 20 };
const MELHOR = 0.7, SUBIU = 1.5;

export const reais = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
const limpo = nome => String(nome || 'sem nome').replace(/[*_~`\s]+/g, ' ').trim().slice(0, 80);
const lerJson = t => { try { return JSON.parse(t || '{}'); } catch { return {}; } };

async function contaInterna(env) {
  const ambiente = ambienteAtual(env);
  const empresa = await env.DB.prepare('SELECT id FROM hub_companies WHERE slug = ?').bind(empresaInterna(env)).first();
  const contas = empresa ? await contasLigadas(env, empresa.id, ambiente) : [];
  return { ambiente, companyId: empresa?.id, contas };
}

/** Gasto, toques e conversas de cada campanha (ou de cada anúncio) por dia. `semDono` são os dias em que chegou alguém de anúncio não identificado. */
export async function diasPorCampanha(env, conta, companyId, por = 'campanha') {
  const desde = somarDias(hojeEm(conta.fuso), -HISTORICO);
  const [numeros, anuncios, direct, whats] = (await Promise.all([
    env.DB.prepare('SELECT dia, ad_id, gasto_centavos AS gasto, cliques_link AS toques, acoes FROM hub_ad_dias WHERE account_id = ? AND dia >= ? ORDER BY dia').bind(conta.id, desde).all(),
    env.DB.prepare('SELECT ad_id, campanha_id FROM hub_ads WHERE account_id = ?').bind(conta.id).all(),
    env.DB.prepare('SELECT ad_id, MIN(ocorrido_em) AS em FROM hub_ad_entradas WHERE company_id = ? AND ocorrido_em >= ? GROUP BY conversation_id, ad_id').bind(companyId, desde).all(),
    env.DB.prepare('SELECT dia, ad_id, chegaram FROM hub_ad_whatsapp WHERE company_id = ? AND dia >= ? AND chegaram > 0').bind(companyId, desde).all(),
  ])).map(r => r.results || []);
  const campanhaDe = new Map(anuncios.map(a => [a.ad_id, por === 'anuncio' ? a.ad_id : a.campanha_id])), campanhas = new Map(), semDono = new Set();
  const doDia = (campanha, dia) => {
    const dias = campanhas.get(campanha) || new Map();
    campanhas.set(campanha, dias);
    if (!dias.has(dia)) dias.set(dia, { dia, gasto: 0, toques: 0, meta: 0, nossas: 0 });
    return dias.get(dia);
  };
  for (const n of numeros) {
    const d = doDia(campanhaDe.get(n.ad_id) || '', n.dia);
    d.gasto += n.gasto; d.toques += n.toques; d.meta += Number(lerJson(n.acoes)[CONVERSA_INICIADA]) || 0;
  }
  const chegou = (ad, dia, quantas) => { const c = campanhaDe.get(ad); if (c) doDia(c, dia).nossas += quantas; else semDono.add(dia); };
  for (const e of direct) chegou(e.ad_id, hojeEm(conta.fuso, Date.parse(`${e.em.replace(' ', 'T')}Z`)), 1);
  for (const w of whats) chegou(w.ad_id, w.dia, w.chegaram);
  // A Meta e nós contamos as mesmas pessoas: vale a maior das duas contas, nunca a soma.
  const lista = new Map([...campanhas].map(([id, dias]) => [id, [...dias.values()].map(({ meta, nossas, ...d }) => ({ ...d, conversas: Math.max(meta, nossas) })).sort((a, b) => a.dia.localeCompare(b.dia))]));
  return { dias: lista, semDono };
}

const somar = (dias, de, ate) => dias.filter(d => d.dia >= de && d.dia <= ate).reduce((t, d) => ({ gasto: t.gasto + d.gasto, toques: t.toques + d.toques, conversas: t.conversas + d.conversas }), { gasto: 0, toques: 0, conversas: 0 });

/** Quanto foi gasto depois do último resultado. `marco` é a última vez que a campanha foi religada ou pausada por aqui: dali para trás já foi resolvido. */
export function gastoSemResultado(dias, campo, marco = null) {
  const ultimo = dias.filter(d => d[campo] > 0).at(-1)?.dia;
  let resto = dias.filter(d => !ultimo || d.dia > ultimo), desconto = 0;
  if (marco && (!ultimo || marco.dia > ultimo)) { resto = resto.filter(d => d.dia >= marco.dia); desconto = resto[0]?.dia === marco.dia ? marco.gasto : 0; }
  return { desde: resto[0]?.dia || '', gasto: Math.max(0, resto.reduce((t, d) => t + d.gasto, 0) - desconto) };
}

/** Campanha feita para a pessoa chamar. As outras (site, alcance) não geram conversa: nunca são pausadas por isso. */
const querConversa = c => { const js = c.conjuntos.filter(j => j.ligada); return js.length > 0 && js.every(j => j.conversa); };

/** Só decide; não toca em nada. Devolve os recados e as campanhas a pausar. */
export function avaliar({ campanhas, dias, semDono, marcos, regra, hoje }) {
  const avisos = [], pausar = [];
  const ativas = campanhas.filter(c => c.ligada).map(c => ({ ...c, nome: limpo(c.nome), tipo: querConversa(c) ? 'conversa' : 'toque', dias: dias.get(c.id) || [] }));
  for (const c of ativas) {
    const conversa = c.tipo === 'conversa', campo = conversa ? 'conversas' : 'toques', marco = marcos.get(c.id) || null;
    const { desde, gasto } = gastoSemResultado(c.dias, campo, marco), vez = `${c.id}:${desde}:${marco?.id || 0}`;
    const duvida = conversa && [...semDono].some(d => d >= desde);
    if (conversa && regra.pausar && !duvida && gasto >= regra.pausa_centavos) pausar.push({ campanha: c, gasto, chave: `pausa:${vez}` });
    else if (gasto >= regra.aviso_centavos) {
      avisos.push({ campanha_id: c.id, tipo: 'sem_resultado', chave: `sem:${vez}`, texto: conversa
        ? `⚠️ A campanha *${c.nome}* já gastou ${reais(gasto)} e ainda não trouxe nenhuma conversa.${duvida ? ' Chegou gente de um anúncio que não consegui identificar, então não vou pausar sozinha: olha com calma.' : regra.pausar ? ` Se chegar em ${reais(regra.pausa_centavos)} assim, eu pauso.` : ''}`
        : `⚠️ A campanha *${c.nome}* já gastou ${reais(gasto)} e ninguém tocou no link ainda. Vale olhar o anúncio. Esta eu não pauso sozinha, porque ela não é de conversa.` });
    }
    for (const a of c.conjuntos.flatMap(j => j.anuncios)) {
      if (a.situacao === 'DISAPPROVED') avisos.push({ campanha_id: c.id, tipo: 'reprovado', chave: `reprovado:${a.id}`, repete: 7, texto: `🚫 A Meta reprovou o anúncio *${limpo(a.nome)}*, da campanha *${c.nome}*. Ele não está aparecendo. O motivo está no Gerenciador de Anúncios.` });
    }
    // Dia de hoje fica fora: ainda está pela metade.
    const agora = somar(c.dias, somarDias(hoje, -3), somarDias(hoje, -1)), antes = somar(c.dias, somarDias(hoje, -10), somarDias(hoje, -4));
    if (agora[campo] >= MINIMO[c.tipo] && antes[campo] >= MINIMO[c.tipo]) {
      const a = agora.gasto / agora[campo], b = antes.gasto / antes[campo];
      if (b > 0 && a >= b * SUBIU) avisos.push({ campanha_id: c.id, tipo: 'custo', chave: `custo:${c.id}`, repete: 7, texto: `📈 Na campanha *${c.nome}*, cada ${c.tipo} ficou mais ${conversa ? 'cara' : 'caro'}: estava ${reais(b)} e nos últimos 3 dias foi para ${reais(a)}.` });
    }
  }
  for (const tipo of ['conversa', 'toque']) {
    const campo = tipo === 'conversa' ? 'conversas' : 'toques';
    const lista = ativas.filter(c => c.tipo === tipo && !pausar.some(p => p.campanha.id === c.id)).map(c => ({ c, s: somar(c.dias, somarDias(hoje, -6), hoje) })).filter(x => x.s[campo] >= MINIMO[tipo] && x.s.gasto > 0)
      .map(x => ({ ...x, custo: x.s.gasto / x.s[campo] })).sort((x, y) => x.custo - y.custo);
    const [boa, ruim] = [lista[0], lista.at(-1)];
    if (lista.length > 1 && boa.custo <= ruim.custo * MELHOR) avisos.push({ campanha_id: boa.c.id, tipo: 'melhor', chave: `melhor:${boa.c.id}:${ruim.c.id}`, repete: 7, texto:
      `🏆 A campanha *${boa.c.nome}* está rendendo mais que a *${ruim.c.nome}*. Nos últimos 7 dias, cada ${tipo} saiu por ${reais(boa.custo)} nela e por ${reais(ruim.custo)} na outra. Se quiser mudar o orçamento, me fala o valor.` });
  }
  return { avisos, pausar };
}

/**
 * Compara os anúncios ligados com os do mesmo tipo e diz qual vale pausar. Só sugere: quem decide é o dono.
 * Com pouca gente não há comparação que preste, e isso é dito em vez de chutar.
 */
export function compararAnuncios({ campanhas, dias, semDono, desde, ate }) {
  const grupos = { conversa: [], toque: [] };
  for (const c of campanhas.filter(x => x.ligada)) for (const j of c.conjuntos.filter(x => x.ligada)) for (const a of j.anuncios.filter(x => x.ligada)) {
    const s = somar(dias.get(a.id) || [], desde, ate), tipo = j.conversa ? 'conversa' : 'toque', resultados = j.conversa ? s.conversas : s.toques;
    grupos[tipo].push({ anuncio_id: a.id, nome: limpo(a.nome), campanha: limpo(c.nome), gasto: s.gasto, resultados, custo: resultados ? s.gasto / resultados : null });
  }
  const duvida = [...semDono].some(d => d >= desde && d <= ate);
  return Object.entries(grupos).filter(([, l]) => l.length).map(([tipo, lista]) => {
    const certos = lista.filter(a => a.resultados >= MINIMO[tipo] && a.gasto > 0).sort((x, y) => x.custo - y.custo), melhor = certos[0] || null, pausar = [];
    if (melhor) for (const a of lista) {
      if (a === melhor) continue;
      if (a.resultados >= MINIMO[tipo] && melhor.custo <= a.custo * MELHOR) pausar.push({ ...a, motivo: 'mais_caro' });
      // Gastou o bastante para já ter trazido alguém. Se chegou gente de anúncio não identificado, pode ter sido dele.
      else if (!a.resultados && !(duvida && tipo === 'conversa') && a.gasto >= Math.max(1000, 2 * melhor.custo)) pausar.push({ ...a, motivo: 'sem_resultado' });
    }
    return { tipo, minimo: MINIMO[tipo], anuncios: lista.sort((x, y) => (x.custo ?? Infinity) - (y.custo ?? Infinity) || y.gasto - x.gasto), melhor, pausar: pausar.sort((x, y) => y.gasto - x.gasto), cedo: !melhor || lista.length < 2 };
  });
}

/** O limite barra gasto novo por aqui. O que passar por fora (no Gerenciador, ou a folga diária da Meta), ela conta. */
async function avisarLimite(env, conta, hoje) {
  const limites = await limitesDe(env, conta.id);
  if (!limites) return;
  const g = await gastoReal(env, conta, hoje);
  if (g.mes > limites.mes_centavos) await anotar(env, conta.id, { tipo: 'limite', chave: `limite:${hoje.slice(0, 7)}`, texto: `🚨 Os anúncios já gastaram ${reais(g.mes)} neste mês, e o seu limite é ${reais(limites.mes_centavos)}. Eu não pausei nada: quer que eu pause?` });
  else if (g.hoje > limites.dia_centavos) await anotar(env, conta.id, { tipo: 'limite', chave: `limite:${hoje}`, texto: `⚠️ Os anúncios já gastaram ${reais(g.hoje)} hoje, e o seu limite por dia é ${reais(limites.dia_centavos)}. A Meta às vezes passa um pouco num dia e compensa nos outros. Se quiser parar, é só pedir.` });
}

/** true só para quem gravou agora. `repete`: dias até poder contar de novo. */
async function anotar(env, contaId, { campanha_id = '', tipo, chave, texto = '', dados = {}, situacao = 'pronto', repete = 0 }) {
  const { meta } = await env.DB.prepare(
    `INSERT INTO hub_ad_avisos (account_id, campanha_id, tipo, chave, texto, dados, situacao) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT (account_id, chave) DO UPDATE SET texto = excluded.texto, dados = excluded.dados, criado_em = datetime('now'), enviado_em = NULL
       WHERE ?8 > 0 AND hub_ad_avisos.criado_em < datetime('now', '-' || ?8 || ' days')`
  ).bind(contaId, campanha_id, tipo, chave, texto, JSON.stringify(dados), situacao, repete).run();
  return Boolean(meta?.changes);
}

async function marcosDe(env, contaId) {
  const { results } = await env.DB.prepare(`SELECT id, campanha_id, dados FROM hub_ad_avisos WHERE account_id = ? AND tipo IN ('pausou', 'religou') AND situacao = 'pronto' ORDER BY id`).bind(contaId).all();
  return new Map((results || []).map(r => [r.campanha_id, { id: r.id, ...lerJson(r.dados) }]));
}

const textoDaPausa = (nome, gasto, limite) => `⏸️ Pausei a campanha *${nome}*. Ela gastou ${reais(gasto)} sem trazer nenhuma conversa, e o seu limite é ${reais(limite)}. Se quiser que eu ligue de novo, é só pedir.`;

async function pausarSozinha(env, { conta, companyId, graphVersion, regra, hoje }, { campanha, gasto, chave }) {
  const doDia = campanha.dias.find(d => d.dia === hoje)?.gasto || 0;
  const texto = textoDaPausa(campanha.nome, gasto, regra.pausa_centavos);
  // Anotado antes: se cair no meio, a próxima rodada confere na Meta e conta o que de fato aconteceu.
  if (!(await anotar(env, conta.id, { campanha_id: campanha.id, tipo: 'pausou', chave, texto, dados: { dia: hoje, gasto: doDia }, situacao: 'fazendo' }))) return;
  const registro = (resultado, detalhe) => registrar(env, { ator: 'manitinha', acao: 'anuncio_pausar', companyId, alvo: `campanha:${campanha.id}`, resultado, detalhe });
  try {
    await mudarCampanha(env, { conta, companyId, graphVersion, tipo: 'campanha', id: campanha.id, acao: 'pausar', antes: { ligada: true } });
    await env.DB.prepare(`UPDATE hub_ad_avisos SET situacao = 'pronto' WHERE account_id = ? AND chave = ?`).bind(conta.id, chave).run();
    await registro('ok', `sozinha: ${gasto} centavos sem conversa`);
  } catch (erro) {
    await env.DB.prepare(`DELETE FROM hub_ad_avisos WHERE account_id = ? AND chave = ? AND situacao = 'fazendo'`).bind(conta.id, chave).run();
    await registro('falhou', erro instanceof HttpError ? erro.message : 'erro interno');
    // 409: ele mexeu nela neste instante. Não há o que contar.
    if (erro?.status !== 409) await anotar(env, conta.id, { campanha_id: campanha.id, tipo: 'falhou', chave: `falhou:${campanha.id}`, repete: 1, texto: `🚨 A campanha *${campanha.nome}* gastou ${reais(gasto)} sem nenhuma conversa e eu não consegui pausar: a Meta não confirmou. Pausa ela no Gerenciador, por favor. Eu continuo tentando.` });
  }
}

/** Pausa que ficou no meio: vale o que a Meta mostra agora. */
async function resolverPelaMetade(env, contaId, campanhas) {
  const { results } = await env.DB.prepare(`SELECT id, campanha_id FROM hub_ad_avisos WHERE account_id = ? AND situacao = 'fazendo' AND criado_em < datetime('now', '-5 minutes')`).bind(contaId).all();
  for (const r of results || []) {
    const parou = campanhas.some(c => c.id === r.campanha_id && !c.ligada);
    await env.DB.prepare(parou ? `UPDATE hub_ad_avisos SET situacao = 'pronto', criado_em = datetime('now') WHERE id = ?` : 'DELETE FROM hub_ad_avisos WHERE id = ?').bind(r.id).run();
  }
}

export async function vigiarAnuncios(env) {
  const { contas, companyId } = await contaInterna(env);
  if (!contas.length) return;
  const { graph_version: graphVersion } = await configMeta(env);
  for (const conta of contas) {
    if (conta.moeda !== 'BRL') continue;
    await env.DB.prepare('INSERT OR IGNORE INTO hub_ad_vigia (account_id) VALUES (?)').bind(conta.id).run();
    // Uma rodada por vez, e nunca mais que uma a cada INTERVALO_MIN: a chamada é pública.
    const regra = await env.DB.prepare(
      `UPDATE hub_ad_vigia SET rodou_em = datetime('now') WHERE account_id = ? AND ligada = 1 AND (rodou_em IS NULL OR rodou_em <= datetime('now', ?)) RETURNING pausar, aviso_centavos, pausa_centavos`
    ).bind(conta.id, `-${INTERVALO_MIN} minutes`).first();
    if (!regra) continue;
    try {
      const campanhas = await lerCampanhas(env, { conta, companyId, graphVersion });
      await resolverPelaMetade(env, conta.id, campanhas);
      const lidaHa = conta.sincronizado_em ? Date.now() - Date.parse(`${conta.sincronizado_em.replace(' ', 'T')}Z`) : Infinity;
      if (!campanhas.some(c => c.ligada) && lidaHa < PARADA_HORAS * 3_600_000) continue;
      // Sem número fresco não se decide nada.
      if (!(await sincronizar(env, { conta, companyId, graphVersion }))) continue;
      const hoje = hojeEm(conta.fuso), { dias, semDono } = await diasPorCampanha(env, conta, companyId);
      await avisarLimite(env, conta, hoje);
      const { avisos, pausar } = avaliar({ campanhas, dias, semDono, marcos: await marcosDe(env, conta.id), regra, hoje });
      for (const p of pausar) await pausarSozinha(env, { conta, companyId, graphVersion, regra, hoje }, p);
      for (const a of avisos) await anotar(env, conta.id, a);
    } catch (erro) {
      console.error(JSON.stringify({ level: 'error', scope: 'hub:vigia-anuncios', message: String(erro?.message || '').slice(0, 200) }));
      // Calada, ele acharia que está tudo sendo olhado.
      const cega = await env.DB.prepare(`SELECT 1 FROM hub_ad_accounts c WHERE c.id = ? AND c.sincronizado_em < datetime('now', '-2 hours') AND EXISTS (SELECT 1 FROM hub_ads a WHERE a.account_id = c.id AND a.situacao = 'ACTIVE')`).bind(conta.id).first();
      if (cega) await anotar(env, conta.id, { tipo: 'cega', chave: 'cega', repete: 1, texto: '👀 Faz mais de 2 horas que não consigo ver os seus anúncios na Meta. Enquanto isso não aviso nem pauso nada: dá uma olhada no Gerenciador.' });
    }
  }
}

/** O que ela conta quando ele pergunta. */
async function resumo(env, { conta, companyId, ambiente, graphVersion }, dados) {
  if (precisaLer(conta)) await sincronizar(env, { conta, companyId, graphVersion }).catch(() => {});
  const dias = [1, 7, 30].includes(Number(dados.dias)) ? Number(dados.dias) : 7, ate = hojeEm(conta.fuso), desde = somarDias(ate, 1 - dias);
  const [campanhas, painel, { dias: porCampanha }, porAnuncio, limites, lida, regra, avisos] = await Promise.all([
    lerCampanhas(env, { conta, companyId, graphVersion }),
    painelDeAnuncios(env, { conta, companyId, ambiente, dias }),
    diasPorCampanha(env, conta, companyId),
    diasPorCampanha(env, conta, companyId, 'anuncio'),
    limitesDe(env, conta.id),
    env.DB.prepare('SELECT sincronizado_em, ultimo_erro FROM hub_ad_accounts WHERE id = ?').bind(conta.id).first(),
    env.DB.prepare('SELECT ligada, pausar, aviso_centavos, pausa_centavos FROM hub_ad_vigia WHERE account_id = ?').bind(conta.id).first(),
    env.DB.prepare(`SELECT tipo, texto, criado_em FROM hub_ad_avisos WHERE account_id = ? AND situacao = 'pronto' AND texto <> '' ORDER BY criado_em DESC, id DESC LIMIT 6`).bind(conta.id).all(),
  ]);
  const gasto = await gastoReal(env, conta, ate);
  return {
    comparacao: compararAnuncios({ campanhas, dias: porAnuncio.dias, semDono: porAnuncio.semDono, desde, ate }),
    limites: limites || null, gasto: { hoje: gasto.hoje, mes: gasto.mes },
    conta: conta.nome, periodo: { desde, ate }, lido_em: lida?.sincronizado_em || '', erro: lida?.ultimo_erro || '',
    campanhas: campanhas.map(c => ({ ...c, feita_para_conversa: querConversa(c), numeros: somar(porCampanha.get(c.id) || [], desde, ate) })),
    total: painel.total, melhor_anuncio: painel.melhor, direct: painel.direct.chegaram, whatsapp: { chegaram: painel.whatsapp.chegaram, fecharam: painel.whatsapp.fecharam },
    monitoramento: regra || { ligada: 1, pausar: 1, aviso_centavos: 2000, pausa_centavos: 4000 }, avisos: avisos.results || [],
  };
}

/** Pedidos da Manitinha em nome dele (hub_pedidos com perfil 'anuncios'). */
export async function atenderAnuncios(env, dados) {
  const { contas, companyId, ambiente } = await contaInterna(env), conta = contas[0];
  if (!conta) throw new HttpError(404, 'Nenhuma conta de anúncios está ligada no Hub.');
  const { graph_version: graphVersion } = await configMeta(env), comum = { conta, companyId, ambiente, graphVersion };
  if (dados.acao === 'resumo') return resumo(env, comum, dados);
  if (dados.acao === 'conferir') return conferirCriacao(env, comum, dados);
  if (dados.acao === 'subir_video') return subirVideo(env, comum, dados);
  if (dados.acao === 'conferir_gasto') return { gasto: await conferirMudanca(env, comum, { tipo: String(dados.tipo), id: String(dados.id), acao: dados.mudanca, centavos: dados.centavos }) };
  if (dados.acao === 'preparar_edicao') return prepararEdicao(env, comum, dados);
  if (dados.acao === 'publicos') {
    const { token } = await acessoDaConta(env, conta.id, companyId), acesso = { token, graphVersion };
    return dados.busca ? { interesses: await buscarInteresses(env, acesso, dados.busca) } : listarPublicos(env, acesso, conta.conta_id);
  }
  if (dados.acao === 'editar' || dados.acao === 'criar_publico') {
    const editar = dados.acao === 'editar', alvo = editar ? `${dados.o_que}:${dados.id}` : `publico:${dados.perfil}`;
    const anotado = (resultado, detalhe) => registrar(env, { ator: 'manitinha', acao: editar ? 'anuncio_editar' : 'anuncio_publico', companyId, alvo: alvo.slice(0, 80), resultado, detalhe });
    try {
      let r;
      if (editar) r = await editarCampanha(env, comum, dados);
      else {
        const { token } = await acessoDaConta(env, conta.id, companyId), acesso = { token, graphVersion };
        r = await criarPublico(env, acesso, conta.conta_id, { ...dados, instagram_id: String((await paginaDoPerfil(env, acesso, dados.perfil)).instagram_business_account.id) });
      }
      await anotado('ok', 'pedido do dono pelo WhatsApp');
      return r;
    } catch (erro) { await anotado('falhou', erro instanceof HttpError ? erro.message : 'erro interno'); throw erro; }
  }
  if (dados.acao === 'criar') {
    const anotado = (resultado, alvo, detalhe) => registrar(env, { ator: 'manitinha', acao: 'anuncio_criar', companyId, alvo, resultado, detalhe });
    try {
      const r = await criarCampanha(env, comum, dados);
      await anotado('ok', `campanha:${r.campanha_id}`, 'pedido do dono pelo WhatsApp; nasceu pausada');
      return r;
    } catch (erro) { await anotado('falhou', 'campanha', erro instanceof HttpError ? erro.message : 'erro interno'); throw erro; }
  }
  if (dados.acao !== 'mudar') throw new HttpError(400, 'Pedido de anúncios não reconhecido.');
  const { tipo, id, mudanca, centavos, antes } = dados;
  const registro = (resultado, detalhe) => registrar(env, { ator: 'manitinha', acao: `anuncio_${mudanca}`.slice(0, 40), companyId, alvo: `${tipo}:${id}`.slice(0, 80), resultado, detalhe });
  try {
    const { depois } = await mudarCampanha(env, { ...comum, tipo: String(tipo), id: String(id), acao: mudanca, centavos, antes });
    if (mudanca === 'ativar' && tipo === 'campanha') {
      // O que já tinha sido gasto não conta para a próxima pausa.
      const hoje = hojeEm(conta.fuso), doDia = (await diasPorCampanha(env, conta, companyId)).dias.get(String(id))?.find(d => d.dia === hoje)?.gasto || 0;
      await anotar(env, conta.id, { campanha_id: String(id), tipo: 'religou', chave: `religou:${id}:${Date.now()}`, dados: { dia: hoje, gasto: doDia } });
    }
    await registro('ok', 'pedido do dono pelo WhatsApp');
    return { nome: depois.nome, ligada: depois.ligada, orcamento: depois.orcamento };
  } catch (erro) { await registro('falhou', erro instanceof HttpError ? erro.message : 'erro interno'); throw erro; }
}
