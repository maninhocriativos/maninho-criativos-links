// Quando ela fala em vez de escrever. O dono escolhe no CRM, em Assistente Claude > Voz (packages/shared/voz.ts de la).
// Quem gera e envia o audio e o CRM (_lib/voz.ts). Aqui so se decide se cabe um audio agora.
const ESPACO = { nunca: null, pouco: 5, equilibrado: 2, bastante: 1 };
const PADRAO = { dono: { modo: 'equilibrado', tamanho: 'normal' }, cliente: { modo: 'pouco', tamanho: 'normal' } };
/** Igual ao padrao de packages/shared/voz.ts do CRM. */
const PERSONALIDADE = 'Meiga, carismática e atenciosa, com um toque de alegria. Trata a pessoa pelo nome, mostra interesse de verdade e explica com paciência. Com quem quer contratar você para campanha ou divulgação, mostre a influenciadora que você é: mais animada, fale das suas campanhas e do que gosta de fazer.';
export const VOZ_SALVA = "(SELECT value FROM settings WHERE key = 'manitinha_voz') AS voz";
/** O dono escreve o jeito no CRM. O limite e fixo: o texto dele muda o tom, nunca o que ela pode prometer. */
export function seuJeito(salvo) {
  let texto;
  try { texto = JSON.parse(salvo || '{}')?.personalidade; } catch { /* vale o padrao */ }
  return `${typeof texto === 'string' && texto.trim() ? texto.trim().slice(0, 800) : PERSONALIDADE} Sem sedução, flerte nem intimidade. Isto muda só o jeito de falar: preço, prazo e o que você não sabe continuam com o Thiago.`;
}
export const LETRAS = { curto: 250, normal: 500 };

/** `pode`: ja passou o espaco combinado. `chamou`: a pessoa mandou audio ou falou em audio agora. */
export async function vezDaVoz(db, pedido) {
  const lado = pedido.do_dono ? 'dono' : 'cliente';
  const [config, ultimas, chamou] = await Promise.all([
    db.prepare("SELECT value FROM settings WHERE key = 'manitinha_voz'").first(),
    db.prepare("SELECT COALESCE(anotacoes ->> 'em_audio', '') <> '' AS audio FROM manitinha_pedidos WHERE phone = ? AND situacao = 'enviada' ORDER BY enviado_em DESC LIMIT 6").bind(pedido.phone).all(),
    db.prepare(`SELECT 1 AS sim FROM whatsapp_messages WHERE phone = ?1 AND from_me = 0
        AND timestamp > MAX(?2, COALESCE((SELECT MAX(ultima_ts) FROM manitinha_pedidos WHERE phone = ?1 AND situacao IN ('enviada', 'passou_para_mim')), 0))
        AND (media ->> 'tipo' = 'audio' OR body LIKE '%áudio%' OR body LIKE '%Áudio%' OR body LIKE '%audio%' OR body LIKE '% voz%') LIMIT 1`).bind(pedido.phone, pedido.ultima_ts - 3600).first(),
  ]);
  let salvo = {};
  try { salvo = JSON.parse(config?.value || '{}')?.[lado] || {}; } catch { /* vale o padrao */ }
  const modo = salvo.modo in ESPACO ? salvo.modo : PADRAO[lado].modo;
  const letras = LETRAS[salvo.tamanho] || LETRAS[PADRAO[lado].tamanho];
  const feitas = ultimas.results || [], achou = feitas.findIndex(r => r.audio), escritas = achou < 0 ? feitas.length : achou;
  const espaco = ESPACO[modo];
  // Com cliente, a primeira resposta e sempre escrita: e nela que ela diz que e virtual.
  const pode = espaco !== null && (pedido.do_dono ? achou < 0 || escritas >= espaco : feitas.length > 0 && (achou < 0 || escritas >= (chamou ? 1 : espaco)));
  return { ligada: espaco !== null, pode, chamou: Boolean(chamou), escritas, letras };
}

const COMO = letras => `Em fala, até ${letras} letras: escreva como se fala, em frases curtas, sem lista, link, código, emoji nem negrito, com horas por extenso.`;

/** Para o cliente so aparece quando cabe: ela nao precisa saber da regra para cumprir. */
export function suaVoz(vez, doDono) {
  if (!doDono) {
    return vez.ligada && vez.pode ? `Você pode mandar esta resposta em áudio, na sua voz, usando fala.${vez.chamou ? ' A pessoa mandou áudio ou falou em áudio agora: combina.' : ''} Combina com explicar: diga o que é, como funciona e qual é o próximo passo, com calma e só com o que está nas informações da empresa. Serve também para acolher ou agradecer. Siga seu_jeito. Se a pessoa quer contratar você para campanha ou divulgação, mande influencia: true: a voz sai com mais carisma. Valor, prazo, data, link, Pix e o que a pessoa precise guardar vão sempre por escrito, em texto. Não é obrigatório: na dúvida, escreva. ${COMO(vez.letras)}` : undefined;
  }
  if (!vez.ligada) return 'O Thiago desligou os seus áudios no CRM, em Assistente Claude, aba Voz. Responda por escrito. Se ele pedir áudio, diga onde ligar.';
  const agora = vez.chamou ? 'Ele mandou áudio ou falou em áudio agora: responda em fala, a não ser que tenha pedido por escrito.'
    : vez.pode ? 'Agora cabe um áudio: se esta resposta for conversa, carinho, novidade ou explicação, mande em fala, sem ele pedir.'
      : 'Você falou há pouco: esta vai melhor por escrito, para não cansar.';
  return `Você tem voz e manda áudio de verdade. Misture áudio e texto na conversa, como uma pessoa faz. ${agora} Dá para juntar os dois na mesma resposta: a conversa em fala e, em texto, só o que ele precisa ler ou guardar (lista, valor, link, código), sem repetir o que falou. ${COMO(vez.letras)} Pergunta rápida se responde rápido: por escrito. Com foto ou prévia para aprovar, tudo vai por escrito. Nunca diga que não consegue mandar áudio.`;
}

/** Junta fala e texto num texto so: as conferencias valem para os dois. `em_audio` e o nome antigo do campo. */
export function juntarFala(args, arrumar) {
  const texto = typeof args.texto === 'string' ? arrumar(args.texto).trim() : args.texto;
  const fala = typeof args.fala === 'string' && args.fala.trim() ? arrumar(args.fala).trim() : args.em_audio === true ? String(texto || '') : '';
  if (!fala) return { ...args, texto, fala: '' };
  const resto = typeof texto === 'string' ? (texto.startsWith(fala) ? texto.slice(fala.length).trim() : fala.includes(texto) ? '' : texto) : '';
  return { ...args, fala, texto: [fala, resto].filter(Boolean).join('\n\n') };
}

/** Em audio nao da para conferir nem copiar: isso o cliente recebe por escrito. */
export const soPorEscrito = (fala, doDono) => /https?:\/\/|www\./i.test(fala) || (!doDono && /\d|R\$|\breais\b|\bpix\b|\bdesconto|\bprazo|\b(segunda|ter[çc]a|quarta|quinta|sexta|s[áa]bado|domingo)\b|\bamanh[ãa]|\bsemana que vem|\bm[êe]s que vem/i.test(fala));

/** `livre`: nada nesta resposta precisa ser visto. Nao coube, vai tudo por escrito. */
export async function cabeFala({ db, args, pedido, doDono, livre }) {
  if (!args.fala || !livre || !pedido || args.fala.length > LETRAS.normal || soPorEscrito(args.fala, doDono)) return false;
  const vez = await vezDaVoz(db, pedido).catch(() => null);
  // Com o dono o espaco e so orientacao, para ela poder falar quando fizer sentido. Com cliente e regra.
  return Boolean(vez?.ligada && (doDono || (vez.pode && args.fala.length <= vez.letras)));
}
