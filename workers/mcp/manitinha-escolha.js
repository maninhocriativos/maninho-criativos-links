// O que o dono respondeu a uma previa: "sim", "sim, menos a 2", "so a 1 e a 3" ou "nao", escrito ou em audio.
// Quem le e o servidor, com regra fechada. Na duvida devolve null, e nada roda.

export const semAcento = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const partir = t => t.replace(/[^\p{L}\p{N}\s?]/gu, ' ').trim().split(/\s+/).filter(Boolean);

const SIM = new Set('sim s pode confirmo confirmado autorizo manda mande faz faca'.split(' '));
const ENFEITE = new Set('pode mandar enviar fazer lancar cadastrar cobrar isso ai ta bom certo ok claro por favor pfv meu minha amor linda querida manitinha viu ja agora'.split(' '));
export function ehSim(texto) {
  const palavras = partir(semAcento(texto));
  return palavras.length <= 8 && palavras.some(p => SIM.has(p)) && palavras.every(p => SIM.has(p) || ENFEITE.has(p));
}

// Falando, ninguem diz so "sim": o audio vale se a PRIMEIRA frase for inteira um sim e o resto nao mudar nada.
// Negacao, correcao, espera ou numero no resto derrubam: ele pode estar pedindo outra coisa. O que roda e sempre a previa que ele viu.
const FALADO = new Set('oi ola entao beleza perfeito certinho tudo bem obrigado obrigada valeu vai la com certeza fazer confirmar pra mim mim o a'.split(' '));
// Apontar para a previa ("manda pra ele, essa mesmo") so vale quando ha uma acao so.
const APONTA = new Set('que ele ela eles elas essa esse isso dai mesmo mesma aqui'.split(' '));
export const MUDA = /\d|\b(nao|nem|mas|porem|so que|espera|calma|antes|depois|amanha|mud\w*|troc\w*|alter\w*|corrig\w*|coloc\w*|bot[ae]\w*|tir[ae]\w*|acrescent\w*|adicion\w*|cancel\w*|deix\w*|outr[oa]s?|errad[oa]|em vez|ao inves|se)\b/;
// "Pode fazer, ta?" e um sim; "pode fazer?" e uma pergunta.
export const frases = t => semAcento(t).replace(/\b(ta|ta bom|ok|viu|ne|beleza)\s*\?/g, '$1.').split(/(?<=[.!?…])\s+/);
export function ehSimFalado(texto) {
  const [primeira = '', ...resto] = frases(texto), palavras = partir(primeira);
  return palavras.length <= 12 && palavras.some(p => SIM.has(p)) && palavras.every(p => SIM.has(p) || ENFEITE.has(p) || FALADO.has(p) || APONTA.has(p)) && !MUDA.test(resto.join(' '));
}

const NUMERO = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5 };
const ORDEM = { primeira: 1, primeiro: 1, segunda: 2, segundo: 2, terceira: 3, terceiro: 3, quarta: 4, quarto: 4, quinta: 5, quinto: 5 };
const TIRA = new Set(['menos', 'exceto', 'tirando', 'fora']), SO = new Set(['so', 'somente', 'apenas']), TODAS = new Set(['todas', 'todos', 'tudo']);
const LIGA = new Set('a o as os e acao acoes numero numeros'.split(' '));
const NEGA = new Set(['nao', 'cancela', 'cancelar', 'deixa', 'n']);
export const RESTRINGE = /\b(menos|exceto|tirando|fora|so|somente|apenas|sem|uma?|dois|duas|tres|quatro|cinco|primeir[oa]|segund[oa]|terceir[oa]|quart[oa]|quint[oa]|ultim[oa])\b/;

/** Uma frase inteira, sem sobra: palavra fora da lista vira duvida. */
function lerFrase(frase, n) {
  if (frase.includes('?')) return null;
  const t = partir(frase).join(' ')
    .replace(/\b(primeir[oa]|segund[oa]|terceir[oa]|quart[oa]|quint[oa])\b/g, p => ORDEM[p]).replace(/\bultim[oa]\b/g, String(n))
    // "a uma" nao existe e "so uma" nao diz qual: numero por extenso so vale com artigo.
    .replace(/\b(a|o|as|os|acao|numero) (um|dois|duas|tres|quatro|cinco)\b/g, (_, a, p) => `${a} ${NUMERO[p]}`)
    .replace(/(\d) e (dois|tres|quatro|cinco)\b/g, (_, d, p) => `${d} e ${NUMERO[p]}`)
    // "as duas" e quantidade, nao a acao 2: so serve se forem todas.
    .replace(/\b(as|os) (\d)\b(?! (e )?((a|o) )?\d)/g, (_, a, d) => (Number(d) === n ? 'todas' : 'duvida'));
  const palavras = t.split(' ').filter(Boolean);
  if (!palavras.length || palavras.length > 20) return null;
  const tem = grupo => palavras.some(p => grupo.has(p));
  if (tem(NEGA)) return palavras.every(p => NEGA.has(p) || ENFEITE.has(p) || TODAS.has(p)) && !tem(SIM) ? [] : null;
  if (!palavras.every(p => /^[1-5]$/.test(p) || SIM.has(p) || ENFEITE.has(p) || FALADO.has(p) || LIGA.has(p) || TIRA.has(p) || SO.has(p) || TODAS.has(p))) return null;
  const citadas = [...new Set(palavras.filter(p => /^\d$/.test(p)).map(Number))].sort();
  const todas = Array.from({ length: n }, (_, i) => i + 1);
  const tira = tem(TIRA), so = tem(SO), sim = tem(SIM) || tem(TODAS);
  if (citadas.some(c => c > n) || (tira && so)) return null;
  if (!citadas.length) return sim && !tira && !so ? todas : null;
  if (tira) {
    // O numero antes do "menos" confunde: "a 1 menos a 2".
    if (!sim || palavras.findIndex(p => /^\d$/.test(p)) < palavras.findIndex(p => TIRA.has(p))) return null;
    const ficam = todas.filter(c => !citadas.includes(c));
    return ficam.length ? ficam : null;
  }
  return (so || tem(SIM)) && !tem(TODAS) ? citadas : null;
}

/** Os numeros das acoes que ele confirmou; [] e um nao; null e duvida. */
export function lerEscolha(texto, n, falado) {
  if (n === 1) {
    if (falado ? ehSimFalado(texto) : ehSim(texto)) return [1];
    return lerFrase(semAcento(texto), 1)?.length === 0 ? [] : null;
  }
  const inteira = lerFrase(frases(texto).join(' '), n);
  if (inteira || !falado) return inteira;
  // No audio, a primeira frase decide se o resto for conversa.
  const [primeira = '', ...resto] = frases(texto), sobra = resto.join(' ');
  return MUDA.test(sobra) || RESTRINGE.test(sobra) ? null : lerFrase(primeira, n);
}

/**
 * Tudo o que ele mandou desde a previa. Vale a ultima fala. As de antes podem ser outra conversa,
 * desde que tenham sido lidas e nao peçam mudanca nem digam o contrario.
 */
export function lerRespostas(falas, n) {
  const lidas = falas.map(f => {
    const falado = f.tipo === 'audio', texto = falado ? f.ouvido : f.media ? '' : f.body;
    return { texto, escolha: texto ? lerEscolha(texto, n, falado) : null };
  });
  const ultima = lidas.at(-1);
  if (!ultima?.escolha) return null;
  const igual = e => e && e.join() === ultima.escolha.join();
  return lidas.slice(0, -1).every(l => l.texto && (l.escolha ? igual(l.escolha) : !MUDA.test(semAcento(l.texto)) && !RESTRINGE.test(semAcento(l.texto)))) ? ultima.escolha : null;
}
