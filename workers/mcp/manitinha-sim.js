// A leitura nova do "sim" do dono (parte "sim" da tela). Amplia manitinha-escolha.js sem trocar a regra de la:
// com a parte desligada, ou se algo falhar aqui, vale a de sempre.
// O "sim" continua valendo so na conversa dele, depois da previa, e na duvida ela pergunta.

import { ehSimFalado, frases, lerEscolha, lerRespostas, MUDA, RESTRINGE, semAcento } from './manitinha-escolha.js';

// "Pode colocar" confirma igual a "pode fazer". So vale se a frase inteira for um sim: "pode colocar a azul" e pedido.
const VERBO = /\b(pode|sim|isso)((?:\s+(?:sim|ja|isso|ai|entao))*)\s+(colocar|postar|publicar|agendar|marcar|subir|seguir|continuar|criar|emitir|salvar|gravar|programar|responder)\b/g;
const TORTAS = { sin: 'sim', smi: 'sim', siim: 'sim', pdoe: 'pode', poed: 'pode', pde: 'pode', pod: 'pode', confimo: 'confirmo', confrimo: 'confirmo', confrmo: 'confirmo', mnada: 'manda' };
const CURTAS = new Set(['sim', 'pode', 'confirmo', 'manda', 'mandar', 'fazer', 'faz']);
const endireitar = p => TORTAS[p] || (CURTAS.has(p.replace(/(.)\1+/g, '$1')) ? p.replace(/(.)\1+/g, '$1') : p);

function arrumar(texto) {
  return frases(texto).map(f => {
    const nova = f.replace(/\p{L}+/gu, endireitar).replace(/,/g, ' ').replace(VERBO, '$1$2 fazer');
    return ehSimFalado(nova) ? nova : f;
  }).join(' ');
}

// Dinheiro, anuncio e o que apaga: frase duvidosa nao serve, vale so a regra de sempre.
const EXIGENTE = /^crm\.(lancamento|cobranca|despesa|anuncios|mensagem\.enviar|facebook\.(apagar|moderar)|sistema|categoria)/;
export const ehExigente = lista => lista.some(a => EXIGENTE.test(a.tool));

const HESITA = /\b(sera|talvez|duvida|pensar|pera|perai|aguarda|segura|ainda nao)\b/;
// "Sim" e logo depois "pro João": curto assim, costuma mudar o pedido.
const COMPLEMENTO = /^(e|pra|pro|para|no|na|nos|nas|com|sem|so|a|o|essa|esse)\b/;
const mexe = t => MUDA.test(t) || RESTRINGE.test(t) || HESITA.test(t);

export const MOTIVOS = {
  sem_sim: 'não achei um "sim" claro para a prévia',
  nao_li: 'chegou um áudio ou arquivo que ainda não consegui ler',
  mudou: 'outra mensagem sua parece mudar o pedido ou mandar esperar',
  pergunta: 'a sua frase pareceu uma pergunta',
  exigente: 'é uma ação de dinheiro, anúncio, configuração ou que apaga, e o "sim" veio junto de outra coisa',
  outra_pergunta: 'eu tinha feito outra pergunta depois da prévia, e não sei a qual delas você respondeu',
  sem_previa: 'não tenho certeza de que a prévia chegou a você',
  venceu: 'a prévia passou de 30 minutos',
};

/** { escolha, em, responde_a } quando da para executar, ou { motivo }. */
export function lerConfirmacao(falas, n, exigente) {
  const lidas = falas.map(f => {
    const falado = f.tipo === 'audio', texto = falado ? f.ouvido : f.media ? '' : f.body;
    return { texto: semAcento(texto), escolha: texto ? lerEscolha(arrumar(texto), n, falado) : null, fala: f };
  });
  if (lidas.some(l => !l.texto)) return { motivo: 'nao_li' };
  let i = lidas.length - 1;
  while (i >= 0 && !lidas[i].escolha) i--;
  if (i < 0) return { motivo: lidas.some(l => mexe(l.texto)) ? 'mudou' : lidas.some(l => l.texto.includes('?')) ? 'pergunta' : 'sem_sim' };
  const { escolha, fala } = lidas[i];
  const contradiz = lidas.some((l, k) => k !== i && (l.escolha ? l.escolha.join() !== escolha.join()
    : mexe(l.texto) || (k > i && COMPLEMENTO.test(l.texto) && l.texto.split(/\s+/).length <= 6)));
  if (contradiz) return { motivo: 'mudou' };
  if (exigente && !lerRespostas(falas, n)) return { motivo: 'exigente' };
  return { escolha, em: fala.timestamp, responde_a: fala.responde_a || '' };
}

/** Ligada na tela da Manitinha? Se nao der para saber, vale o jeito de sempre. */
export async function parteLigada(db, parte, quem = 'dono') {
  const l = await db.prepare("SELECT value FROM settings WHERE key = 'manitinha_partes'").first().catch(() => null);
  try { return JSON.parse(l.value)[parte][quem] === true; } catch { return false; }
}

/** Guarda a recusa em "O que deu errado". Sem titulo nem conteudo: pode ser assunto dele ou de cliente. */
export async function anotarRecusa(db, pedido, tools, motivo) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`sim|${pedido}`));
  const impressao = [...new Uint8Array(b)].slice(0, 16).map(x => x.toString(16).padStart(2, '0')).join(''), em = new Date().toISOString();
  await db.prepare(
    `INSERT INTO erros (impressao, onde, rota, mensagem, extra, vezes, primeira_em, ultima_em) VALUES (?1, 'servidor', 'Manitinha: confirmação', ?2, ?3, 1, ?4, ?4)
     ON CONFLICT(impressao) DO UPDATE SET vezes = vezes + 1, mensagem = excluded.mensagem, ultima_em = excluded.ultima_em`
  ).bind(impressao, `Confirmação recusada: ${MOTIVOS[motivo] || motivo}`, JSON.stringify({ acoes: tools }), em).run();
}
