// A revisao do texto dela. Nasceu em 2026-12-30: em 31 de 186 respostas ela misturou "teu", "contigo" e "voce".
// Aqui so entra troca que nao muda o sentido; o resto e orientacao na leitura.

export const ESCRITA = 'Antes de entregar, releia o texto inteiro e corrija: acento, crase, concordância, pontuação, palavra repetida, frase sem sentido ou pela metade. Trate todo mundo por "você" do começo ao fim: seu, sua, com você, para você. Nunca use teu, tua, contigo nem ti. Informal aceito: "tá", "tô", "pra", "pro", "né", "a gente". Escreva inteiro o resto: "estava", e não "tava"; "estão", e não "tão". Nome de pessoa, empresa e serviço sai como está no cadastro ou como o Thiago escreveu: InfinitePay, Instagram, WhatsApp.';

const TROCAS = { teu: 'seu', tua: 'sua', teus: 'seus', tuas: 'suas', contigo: 'com você', tava: 'estava', tavam: 'estavam', infinite: 'InfinitePay' };
const comoEstava = (antes, depois) => (/^\p{Lu}/u.test(antes) ? depois[0].toUpperCase() + depois.slice(1) : depois);
// Endereco, @perfil e o que esta entre aspas (fala de outra pessoa) ficam como estao.
const INTOCAVEL = /(https?:\/\/\S+|www\.\S+|\S*@\S+|"[^"\n]*"|“[^”\n]*”)/g;

function trocar(t) {
  return t
    .replace(/(?<![\p{L}\p{N}])(teus?|tuas?|contigo|tavam?|infinite)(?![\p{L}\p{N}])/giu, p => comoEstava(p, TROCAS[p.toLowerCase()]))
    .replace(/(?<![\p{L}\p{N}])(pra|para|de|em|por|sem|sobre) ti(?![\p{L}\p{N}])/giu, '$1 você')
    .replace(/:{2,}/g, ':')
    .replace(/(?<![\p{L}\p{N}])(de|da|do|para|pra|com|em|um|uma|que) \1(?![\p{L}\p{N}])/giu, '$1');
}

export const arrumarPortugues = texto => String(texto ?? '').split(INTOCAVEL).map((p, i) => (i % 2 ? p : trocar(p))).join('');
/** "Meu numero:" no WhatsApp vira "Meu numero", para nao sair com dois-pontos dobrado. */
export const nomeLimpo = nome => String(nome || '').replace(/[\s:]+$/, '').trim();
