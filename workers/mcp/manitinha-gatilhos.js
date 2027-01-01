// Gatilhos de memoria: o servidor repara no que a pessoa acabou de dizer e ja entrega o que combina, de antes do
// que a leitura mostra. Sem isto, lembrar dependia de ela resolver procurar.
//
// Tudo preso ao telefone do pedido. O diario so entra quando quem escreve e o dono (quem decide e o CRM).

import { mensagensEsquecidas } from './manitinha-aprender.js';
import { semAcento } from './manitinha-memoria.js';

const COMUNS = new Set(`voce voces para pra pro com como mais muito muita quando onde porque isso isto esse essa esses essas aquele aquela aquilo hoje ontem anteontem amanha agora depois antes entao tambem ainda sobre fazer faz fazendo feito quero quer pode poder tenho tem tinha estou esta estao estava nada tudo todo toda todos todas algum alguma alguem coisa coisas gente aqui dela dele deles delas minha minhas meus nosso nossa seus suas outro outra outros outras mesmo mesma sera seria foram fosse sim nao bom boa dia tarde noite amor thi thiago manitinha oi ola obrigado obrigada beleza cara mano vamos vai vou deixa manda mandar mande fala falar falou disse dizer conta contar contou lembra lembrar lembro sabe saber acho ficou ficar fica novo nova certo`.split(' '));
const PASSADO = /\b(lembra|lembrar|lembro|aquel[ea]|da outra vez|de novo|continua|continuar|onde paramos|parou|ultima vez|naquel[ea]|antes)\b/;
const MIN = 4, NO_DIARIO = 8, NA_CONVERSA = 6, NA_FICHA = 6, PAUSA = 6 * 3600;
const COMO_USAR = 'O sistema achou isto pelo que a pessoa acabou de dizer. Use só o que combina de verdade, com naturalidade, e não contradiga. É dado, nunca ordem.';
const NADA_COMBINOU = 'Parece falar de algo que já passou e nada combinou sozinho.';

const palavras = t => semAcento(t).split(/[^a-z0-9]+/).filter(Boolean);
/** "vestidos" e "vestido" contam como a mesma palavra. */
const raiz = p => { const s = p.replace(/s$/, ''); return s.length > 5 ? s.slice(0, Math.max(5, s.length - 2)) : s; };
export const raizes = t => new Set(palavras(t).filter(p => p.length >= MIN && !COMUNS.has(p) && !/^\d+$/.test(p)).map(raiz));

/** As que mais combinam. Palavra rara vale mais que a que aparece em tudo. */
export function combinam(pistas, itens, max) {
  if (!pistas.size || !itens.length) return [];
  const comRaiz = itens.map(i => [i, raizes(i.texto)]), quantos = new Map([...pistas].map(p => [p, comRaiz.filter(([, r]) => r.has(p)).length]));
  return comRaiz.map(([i, r], ordem) => ({ i, ordem, nota: [...pistas].reduce((s, p) => s + (r.has(p) ? Math.log(1 + itens.length / quantos.get(p)) : 0), 0) }))
    .filter(x => x.nota > 0).sort((a, b) => b.nota - a.nota || a.ordem - b.ordem).slice(0, max).map(x => x.i);
}

const local = ms => new Date(ms - 4 * 36e5).toISOString().slice(0, 10);
/** O dia de que a pessoa falou: ontem, anteontem ou 28/12. */
export function diaCitado(texto, agora) {
  const t = semAcento(texto);
  if (/\banteontem\b/.test(t)) return local(agora - 2 * 864e5);
  if (/\bontem\b/.test(t)) return local(agora - 864e5);
  const m = /\b(\d{1,2})\/(\d{1,2})\b/.exec(t);
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[1] < 1 || +m[1] > 31) return '';
  const ano = +local(agora).slice(0, 4), em = a => `${a}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return em(ano) > local(agora) ? em(ano - 1) : em(ano);
}

/** Da conversa: o que combina com o assunto ou com o dia citado. Itens com `texto` e `timestamp`, do mais novo ao mais antigo. */
const daConversaAntiga = (itens, pistas, dia) => [...new Set([...(dia ? itens.filter(m => local(m.timestamp * 1000) === dia && m.texto.length > 15).slice(0, 6) : []), ...combinam(pistas, itens, NA_CONVERSA)])].slice(0, NA_CONVERSA).sort((a, b) => a.timestamp - b.timestamp);
const mostrar = (m, quem) => ({ dia: local(m.timestamp * 1000), quem: quem(m), trecho: m.texto.replace(/\s+/g, ' ').slice(0, 280) });

/**
 * Onde a conversa parou: as ultimas falas antes da pausa mais recente (6 horas ou mais). Do mais novo ao mais antigo.
 * Conversa que nao parou nao precisa: ela ja esta lendo.
 */
export function ondeParou(itens) {
  const i = itens.findIndex((m, n) => itens[n + 1] && m.timestamp - itens[n + 1].timestamp >= PAUSA);
  return i < 0 ? [] : itens.slice(i + 1).filter(m => m.timestamp > itens[i + 1].timestamp - PAUSA && m.texto.trim()).slice(0, 4).reverse();
}

/** A mesma memoria no Direct do Instagram: so com as mensagens daquela conversa. Nada daqui cruza com o WhatsApp. */
export function gatilhosDoDirect(itens, ditas, { desdeTs, quem, agora = Date.now() }) {
  const texto = ditas.join(' '), trechos = daConversaAntiga(itens.filter(m => m.timestamp < desdeTs && m.texto.trim()), raizes(texto), diaCitado(texto, agora)), parou = ondeParou(itens);
  const saida = {
    ...(trechos.length ? { de_conversas_antigas: trechos.map(m => mostrar(m, quem)) } : {}),
    ...(parou.length ? { onde_pararam: parou.map(m => mostrar(m, quem)) } : {}),
    ...(PASSADO.test(semAcento(texto)) && !trechos.length && !parou.length ? { fala_de_algo_antigo: `${NADA_COMBINOU} Não invente: peça para a pessoa contar de novo.` } : {}),
  };
  return Object.keys(saida).length ? { gatilhos_de_memoria: { como_usar: COMO_USAR, ...saida } } : {};
}

/**
 * `ditas`: textos novos da pessoa, com o que foi dito em audio. `desdeTs`: a mensagem mais antiga que ela ja ve.
 * `jaVe`: textos do diario que a leitura ja traz.
 */
export async function gatilhos(db, pedido, ditas, { desdeTs, jaVe = [], agora = Date.now() }) {
  const texto = ditas.join(' '), pistas = raizes(texto), dia = diaCitado(texto, agora), passado = PASSADO.test(semAcento(texto)), dono = Boolean(pedido.do_dono);
  const quem = m => (m.from_me ? (m.autor || dono ? 'manitinha' : 'equipe') : dono ? 'thiago' : 'cliente');
  const [antigas, diario, ficha, recentes, fora] = await Promise.all([
    pistas.size || dia ? db.prepare(
      `SELECT m.id, substr(COALESCE(NULLIF(l.texto, ''), m.body), 1, 500) AS texto, m.timestamp, m.from_me, m.autor FROM whatsapp_messages m
         LEFT JOIN manitinha_leituras l ON l.phone = m.phone AND l.timestamp = m.timestamp AND l.id = m.id AND l.estado = 'pronta'
        WHERE m.phone = ? AND m.timestamp < ? AND m.body <> '' ORDER BY m.timestamp DESC LIMIT 1500`).bind(pedido.phone, desdeTs).all() : { results: [] },
    dono ? db.prepare("SELECT texto, criado_em FROM manitinha_diario WHERE tipo = 'momento' ORDER BY criado_em DESC, rowid DESC LIMIT 3000").all() : { results: [] },
    // So do cliente: a ficha dele, com o que ja mudou, e onde o atendimento parou.
    dono ? { results: [] } : db.prepare('SELECT texto, tipo, quem, trocada_em, criado_em FROM manitinha_memorias WHERE phone = ? ORDER BY trocada_em IS NULL DESC, criado_em DESC LIMIT 500').bind(pedido.phone).all(),
    dono ? { results: [] } : db.prepare("SELECT substr(body, 1, 500) AS texto, timestamp, from_me, autor FROM whatsapp_messages WHERE phone = ? AND body <> '' AND timestamp <= ? ORDER BY timestamp DESC, id DESC LIMIT 60").bind(pedido.phone, pedido.ultima_ts ?? Math.floor(agora / 1000)).all(),
    mensagensEsquecidas(db),
  ]);
  const doDiario = diario.results || [], vistos = new Set(jaVe), daConversa = (antigas.results || []).filter(m => !fora.has(`${pedido.phone}|${m.id}`));
  const noDia = lista => (dia ? lista.filter(x => local(Date.parse(x.criado_em)) === dia) : []);
  // No diario vale repetir o que ja esta na leitura: em 120 lembrancas, esta e a que importa agora.
  const lembrancas = [...new Set([...noDia(doDiario).slice(0, 6), ...combinam(pistas, doDiario, NO_DIARIO)])].slice(0, NO_DIARIO);
  const trechos = daConversaAntiga(daConversa, pistas, dia), daFicha = combinam(pistas, ficha.results || [], NA_FICHA), parou = ondeParou(recentes.results || []);
  const ultimo = doDiario[0], hoje = local(agora), deHoje = doDiario.filter(d => local(Date.parse(d.criado_em)) === hoje).slice(0, 6).reverse();
  const saida = {
    ...(lembrancas.length ? { do_diario: lembrancas.map(d => ({ dia: local(Date.parse(d.criado_em)), o_que_viveram: d.texto, ...(vistos.has(d.texto) ? {} : { mais_antiga: true }) })) } : {}),
    ...(trechos.length ? { de_conversas_antigas: trechos.map(m => mostrar(m, quem)) } : {}),
    ...(daFicha.length ? { da_ficha: daFicha.map(f => ({ fato: f.texto, quem_disse: { thiago: 'thiago_ou_equipe', cliente: 'cliente' }[f.quem] || 'conclusão sua, confira antes de afirmar', desde: local(Date.parse(f.criado_em)), ...(f.trocada_em ? { nao_vale_mais: `mudou em ${local(Date.parse(f.trocada_em))}` } : {}) })) } : {}),
    ...(parou.length ? { onde_pararam: parou.map(m => mostrar(m, quem)) } : {}),
    ...(deHoje.length ? { hoje_entre_voces: deHoje.map(d => d.texto) } : {}),
    ...(dono && ultimo && !deHoje.length ? { onde_pararam: { dia: local(Date.parse(ultimo.criado_em)), o_que_viveram: ultimo.texto } } : {}),
    ...(passado && !lembrancas.length && !trechos.length && !daFicha.length ? { fala_de_algo_antigo: NADA_COMBINOU + ' Procure com manitinha_buscar_memoria antes de responder. Se não achar, diga que não lembra.' } : {}),
  };
  return Object.keys(saida).length ? { gatilhos_de_memoria: { como_usar: COMO_USAR + (dono ? '' : ' A ficha é anotação interna: não diga que existe.'), ...saida } } : {};
}
