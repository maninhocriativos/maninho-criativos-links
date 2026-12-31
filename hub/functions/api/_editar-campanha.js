// Editar o que já existe: quem vê (público), quando para (datas) e o que aparece (anúncio). Só a conta interna.
//
// Duas voltas com a mesma conta: `preparar` só lê e diz como está e como fica, com uma impressão digital; depois do
// "sim", `editar` lê de novo, refaz a conta e só grava se a digital bater. Mudou algo na Meta no meio: não grava.

import { HttpError } from '../../../functions/api/_utils.js';
import { acessoDaConta, comecoDoDia, fimDoDia, hojeEm, somarDias, texto } from './_anuncios.js';
import { legivel, lerCampanhas } from './_campanhas.js';
import { acharCidades, conteudo, LIMITES, linkValido, PREFIXO, prepararArte } from './_criar-campanha.js';
import { conferirGasto } from './_limites.js';
import { chamarGraph } from './_meta.js';
import { apagar } from './_midia.js';
import { descreverAlvo, digital, essencia, lerSalvo, montarAlvo, publicoValido, resolverPublico, semNomes } from './_publicos.js';

const recusa = (m, s = 400) => { throw new HttpError(s, m); };
const ehId = v => /^\d{1,30}$/.test(String(v || ''));
const br = dia => dia.split('-').reverse().join('/');
const nadaMuda = () => recusa('Já está assim na Meta. Nada para mudar.', 409);

async function ler(env, acesso, conta, id, fields) {
  if (!ehId(id)) recusa('Item não reconhecido.');
  const o = await chamarGraph(env, { ...acesso, caminho: `/${id}`, params: { fields: `id,name,account_id,effective_status,${fields}` } });
  if (String(o?.account_id) !== String(conta.conta_id) || String(o.id) !== String(id)) recusa('Isso não é desta conta de anúncios.', 404);
  if (['DELETED', 'ARCHIVED'].includes(o.effective_status)) recusa('Isso já foi apagado ou arquivado.', 409);
  return o;
}

/** Público e datas moram no conjunto. Campanha com um só conjunto: é ele. */
async function qualConjunto(env, comum, { conjunto_id, campanha_id }) {
  if (conjunto_id) return String(conjunto_id);
  const c = (await lerCampanhas(env, comum)).find(x => x.id === String(campanha_id || ''));
  if (!c) recusa('Não achei esta campanha na conta.', 404);
  if (c.conjuntos.length !== 1) recusa(`Esta campanha tem ${c.conjuntos.length} conjuntos. Diga qual: ${c.conjuntos.slice(0, 6).map(j => `${j.nome} (${j.id})`).join('; ')}.`, 409);
  return c.conjuntos[0].id;
}

async function planoDoPublico(env, comum, acesso, id, publico) {
  if (!publicoValido(publico) || !Object.keys(publico).length) recusa('O público novo está incompleto.');
  const o = await ler(env, acesso, comum.conta, id, 'targeting');
  let base = o.targeting || {};
  if (publico.salvo) {
    const s = await lerSalvo(env, acesso, comum.conta.conta_id, publico.salvo.id);
    // Onde o anúncio aparece não é público: continua como estava.
    const lugares = Object.fromEntries(Object.entries(base).filter(([k]) => /^(publisher_platforms|device_platforms|\w+_positions)$/.test(k)));
    base = { ...s.alvo, ...lugares };
  }
  const novo = montarAlvo(base, publico);
  if (essencia(novo) === essencia(o.targeting || {})) nadaMuda();
  return { id, nome: o.name, antes: descreverAlvo(o.targeting || {}), depois: descreverAlvo(novo), digital: await digital(essencia(o.targeting || {}), essencia(novo)), corpo: { targeting: semNomes(novo) },
    confere: async () => essencia((await ler(env, acesso, comum.conta, id, 'targeting')).targeting || {}) === essencia(novo) };
}

async function planoDasDatas(env, comum, acesso, id, { comeca, termina }) {
  const { conta } = comum, hoje = hojeEm(conta.fuso), dia = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') && !Number.isNaN(Date.parse(v));
  if ((!comeca && !termina) || (comeca && !dia(comeca)) || (termina && !dia(termina))) recusa('Diga o dia de começar ou de terminar, em AAAA-MM-DD.');
  const o = await ler(env, acesso, conta, id, 'start_time,end_time'), emDia = t => (t ? hojeEm(conta.fuso, Date.parse(t)) : ''), corpo = {};
  if (comeca) {
    if (o.start_time && Date.parse(o.start_time) <= Date.now()) recusa('Já começou: só dá para mudar o dia de terminar.', 409);
    if (comeca <= hoje) recusa('O começo precisa ser de amanhã em diante. Para começar já, é só ativar.');
    corpo.start_time = comecoDoDia(comeca, conta.fuso);
  }
  if (termina) {
    if (termina < hoje || termina > somarDias(hoje, LIMITES.dias)) recusa(`O último dia vai de hoje até ${LIMITES.dias} dias à frente.`);
    corpo.end_time = fimDoDia(termina, conta.fuso);
  }
  const de = comeca || emDia(o.start_time), ate = termina || emDia(o.end_time);
  if (de && ate && de > ate) recusa('O dia de terminar ficou antes do de começar.');
  if ((!comeca || comeca === emDia(o.start_time)) && (!termina || termina === emDia(o.end_time))) nadaMuda();
  const linha = (a, b) => `${a ? `Começa: ${br(a)}` : 'Começa: ao ativar'}\n${b ? `Último dia: ${br(b)}` : 'Sem data para terminar'}`;
  // Mais dias é mais gasto. Encurtar o fim, sem mexer no começo, sempre pode.
  const encurta = !comeca && termina && (!o.end_time || termina <= emDia(o.end_time));
  const gasto = encurta ? null : await conferirGasto(env, comum, campanhas => {
    const c = campanhas.find(x => x.conjuntos.some(j => j.id === id)), j = c?.conjuntos.find(x => x.id === id);
    if (!j) recusa('Não achei este conjunto na conta agora.', 404);
    // Mesmo pausado, só estende se couber quando for ligado.
    c.ligada = true; j.ligada = true;
    if (corpo.start_time) j.comeca = corpo.start_time;
    if (corpo.end_time) j.termina = corpo.end_time;
  });
  return { id, nome: o.name, antes: linha(emDia(o.start_time), emDia(o.end_time)), depois: linha(de, ate), gasto, digital: await digital([o.start_time || '', o.end_time || ''], corpo), corpo,
    confere: async () => { const n = await ler(env, acesso, conta, id, 'start_time,end_time'); return (!comeca || emDia(n.start_time) === comeca) && (!termina || emDia(n.end_time) === termina); } };
}

const CTA_COM_LINK = new Set(['LEARN_MORE', 'SHOP_NOW', 'SIGN_UP', 'CONTACT_US', 'BOOK_TRAVEL', 'DOWNLOAD', 'GET_OFFER', 'GET_QUOTE', 'SUBSCRIBE', 'APPLY_NOW', 'ORDER_NOW']);
async function lerAnuncio(env, comum, acesso, id) {
  const o = await ler(env, acesso, comum.conta, id, 'creative{id,name,object_story_spec,asset_feed_spec}'), s = o.creative?.object_story_spec, d = s?.link_data || s?.video_data;
  if (!s?.page_id || !d || o.creative.asset_feed_spec || s.link_data?.child_attachments) recusa('Este anúncio foi feito de um post impulsionado, de um carrossel ou de arte automática da Meta. Ele só pode ser mudado no Gerenciador.', 422);
  const link = d.call_to_action?.value?.link || d.link || '';
  return { o, s, d, link, site: CTA_COM_LINK.has(d.call_to_action?.type) };
}

async function planoDoAnuncio(env, comum, acesso, id, { texto: novo, chave, link }) {
  if (novo !== undefined && (!String(novo).trim() || String(novo).length > 1500)) recusa('O texto do anúncio vai de 1 a 1.500 letras.');
  if (novo === undefined && !chave && link === undefined) recusa('Diga o que muda no anúncio: texto, foto, vídeo ou link.');
  const a = await lerAnuncio(env, comum, acesso, id);
  if (link !== undefined && !a.site) recusa('Este anúncio leva a uma conversa, não a um site: não tem link para trocar.');
  if (link !== undefined && !linkValido(link)) recusa('O link precisa começar com https://.');
  if (!chave && (novo === undefined || String(novo).trim() === a.d.message) && (link === undefined || link === a.link)) nadaMuda();
  const como = (t, l, arte) => [`Texto:\n${t || '(sem texto)'}`, ...(a.site ? [`Link: ${l}`] : []), ...(arte ? [`Arte: ${arte}`] : [])].join('\n');
  return { id, nome: o_nome(a.o), atual: a, antes: como(String(a.d.message || '').length > 300 ? `${String(a.d.message).slice(0, 300)}…` : a.d.message, a.link, chave ? 'a de hoje' : ''), depois: como(novo === undefined ? a.d.message : String(novo).trim(), link ?? a.link, chave ? 'nova' : ''), digital: await digital(String(a.o.creative.id), [novo ?? null, link ?? null]) };
}
const o_nome = o => texto(o.name, 120) || 'Sem nome';

async function planejar(env, comum, acesso, d) {
  if (d.o_que === 'publico') return planoDoPublico(env, comum, acesso, d.id, d.publico || {});
  if (d.o_que === 'datas') return planoDasDatas(env, comum, acesso, d.id, d);
  if (d.o_que === 'anuncio') return planoDoAnuncio(env, comum, acesso, d.id, d);
  return recusa('Essa edição não existe.');
}

/** Antes da prévia. Volta também o que foi conferido (ids), para a segunda volta não procurar de novo. */
export async function prepararEdicao(env, comum, d) {
  try {
    const { token } = await acessoDaConta(env, comum.conta.id, comum.companyId), acesso = { token, graphVersion: comum.graphVersion }, certo = { o_que: d.o_que };
    if (d.o_que === 'anuncio') Object.assign(certo, { id: String(d.anuncio_id || ''), texto: d.texto, link: d.link, chave: d.chave });
    else certo.id = await qualConjunto(env, comum, d);
    if (d.o_que === 'datas') Object.assign(certo, { comeca: d.comeca, termina: d.termina });
    if (d.o_que === 'publico') {
      const p = d.publico || {};
      certo.publico = await resolverPublico(env, acesso, comum.conta.conta_id, { ...p, ...(p.cidades === undefined ? {} : { cidades: await acharCidades(env, acesso, p.cidades) }) });
    }
    const { antes, depois, nome, digital: marca, gasto } = await planejar(env, comum, acesso, certo);
    return { edicao: { ...certo, digital: marca }, nome, antes, depois, gasto: gasto || null };
  } catch (erro) { throw legivel(erro); }
}

export async function editarCampanha(env, comum, d, esperar) {
  let enviado = false;
  try {
    const { token } = await acessoDaConta(env, comum.conta.id, comum.companyId), acesso = { token, graphVersion: comum.graphVersion };
    const p = await planejar(env, comum, acesso, d);
    if (p.digital !== d.digital) recusa('Isso mudou na Meta depois da prévia. Nada foi mudado: prepare de novo.', 409);
    let { corpo, confere } = p;
    if (d.o_que === 'anuncio') {
      // Criativo não se edita: nasce outro com o que mudou, e o anúncio passa a usar ele.
      const { s, d: velho, link, site, o } = p.atual, cta = structuredClone(velho.call_to_action || {}), destino = d.link ?? link;
      if (site) cta.value = { ...cta.value, link: destino };
      const video_id = d.chave?.endsWith('.mp4') ? d.video_id : undefined;
      if (d.chave?.endsWith('.mp4') && !ehId(video_id)) recusa('O vídeo novo não foi preparado.');
      const arte = d.chave ? await prepararArte(env, acesso, comum.conta, { chave: d.chave, video_id, nome: o_nome(o) }, esperar)
        : s.video_data ? { video_id: String(velho.video_id), ...(velho.image_hash ? { image_hash: velho.image_hash } : { image_url: velho.image_url }) } : { image_hash: velho.image_hash, ...(velho.image_hash ? {} : { picture: velho.picture }) };
      const peca = conteudo({ arte, mensagem: d.texto === undefined ? velho.message : String(d.texto).trim(), cta, link: s.link_data?.link || (site ? destino : cta.value?.link) });
      if (site && peca.link_data) peca.link_data.link = destino;
      if (velho.name && peca.link_data) peca.link_data.name = velho.name;
      if (velho.description && peca.link_data) peca.link_data.description = velho.description;
      const r = await chamarGraph(env, { ...acesso, metodo: 'POST', caminho: `/act_${comum.conta.conta_id}/adcreatives`, corpo: { name: o_nome(o), object_story_spec: { page_id: s.page_id, ...(s.instagram_user_id ? { instagram_user_id: s.instagram_user_id } : {}), ...peca } } });
      if (!ehId(r?.id)) recusa('A Meta não guardou a versão nova do anúncio.', 502);
      corpo = { creative: { creative_id: String(r.id) } };
      confere = async () => String((await ler(env, acesso, comum.conta, d.id, 'creative{id}')).creative?.id) === String(r.id);
    }
    let falha = null;
    enviado = true;
    try { await chamarGraph(env, { ...acesso, metodo: 'POST', caminho: `/${d.id}`, corpo }); } catch (erro) { falha = legivel(erro); }
    // Queda no meio não diz se valeu: quem diz é a Meta, lida de novo.
    const valeu = await confere().catch(() => null);
    if (valeu) return { nome: p.nome, depois: p.depois };
    if (falha && valeu === false) throw falha;
    throw Object.assign(new HttpError(422, 'A Meta não confirmou a mudança. Confira no Gerenciador antes de repetir.'), { incerto: true });
  } catch (erro) { const e = legivel(erro); if (erro?.incerto && enviado) e.incerto = true; throw e; }
  finally { if (String(d.chave || '').startsWith(PREFIXO)) await apagar(env, d.chave).catch(() => {}); }
}
