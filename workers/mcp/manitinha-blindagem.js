// O que e so da conversa dela com o dono nao sai por texto nenhum que outra pessoa va ler.
//
// Em pedido de cliente ela ja nem recebe esse conteudo. Isto e a segunda tranca, e a unica quando e o dono quem
// pede uma mensagem, legenda ou anuncio: ali ela esta com as duas coisas na cabeca. Quem confere e o servidor.

import { McpError } from './_shared.js';

const PALAVRAS = 8;
const palavrasDe = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const trechosDe = t => { const p = palavrasDe(t); return p.length < PALAVRAS ? [] : p.slice(0, p.length - PALAVRAS + 1).map((_, i) => p.slice(i, i + PALAVRAS).join(' ')); };
// So na resposta a quem nao e o dono: jeito de falar que ela tem apenas com ele.
const INTIMO = /\b(meu amor|sonhei (contigo|com voce)|minha lingerie|so entre voces dois|so_entre_voces|diario_de_voces)\b/;

const textos = v => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(textos) : []);

/** `conteudo`: texto ou objeto que outra pessoa vai ler. `paraFora`: quem escreveu nao e o dono. */
export async function conferirSigilo(db, conteudo, { paraFora = false } = {}) {
  const lista = textos(conteudo);
  const recusa = () => { throw new McpError('Campo inválido: este texto tem algo que é só da sua conversa com o Thiago. Escreva de novo, no jeito normal de atendimento, sem nada disso.', 'so_do_dono'); };
  if (paraFora && lista.some(t => INTIMO.test(palavrasDe(t).join(' ')) || /so_entre_voces|diario_de_voces/.test(t))) recusa();
  const pedacos = lista.flatMap(trechosDe);
  if (!pedacos.length) return;
  const [privado, diario] = await Promise.all([
    db.prepare("SELECT value ->> 'sobrePrivado' AS t FROM settings WHERE key = 'manitinha'").first(),
    db.prepare("SELECT texto AS t FROM manitinha_diario WHERE tipo = 'momento' ORDER BY criado_em DESC LIMIT 500").all(),
  ]);
  const secreto = new Set([privado, ...(diario.results || [])].flatMap(l => trechosDe(l?.t)));
  if (pedacos.some(p => secreto.has(p))) recusa();
}
