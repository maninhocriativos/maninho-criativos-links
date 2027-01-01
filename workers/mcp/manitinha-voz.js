// Quando ela fala em vez de escrever. O dono escolhe no CRM, em Assistente Claude > Voz (packages/shared/voz.ts de la).
// Quem gera e envia o audio e o CRM (_lib/voz.ts). Aqui so se decide se cabe um audio agora.
// espelho (pedido do dono, 2026-12-30): a pessoa mandou audio, ela responde em audio; escreveu, ela escreve.
const ESPACO = { nunca: null, espelho: 0, pouco: 5, equilibrado: 2, bastante: 1 };
const PADRAO = { dono: { modo: 'equilibrado', tamanho: 'normal' }, cliente: { modo: 'espelho', tamanho: 'normal' } };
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

const PEDIU_AUDIO = /\b(mand|respond|fal|grav)\p{L}*[^.?!\n]{0,25}[^\p{L}]([áa]udio|voz)(?!\p{L})/iu;
const SO_ESCRITO = /por escrito|\bescrev[ae]\b|\bdigit[ae]\b|n[ãa]o (posso|consigo|d[áa] (pra|para)|quero|vou|gosto de)[^.?!\n]{0,15}(ouvir|escutar|[áa]udio)/iu;

/** O que chegou desde a ultima resposta: veio audio, ou pediram um? Quem pede por escrito recebe por escrito. */
async function oQueVeio(db, pedido) {
  const { results = [] } = await db.prepare(`SELECT m.media ->> 'tipo' AS tipo, m.body, l.texto FROM whatsapp_messages m
      LEFT JOIN manitinha_leituras l ON l.phone = m.phone AND l.timestamp = m.timestamp AND l.id = m.id
     WHERE m.phone = ?1 AND m.from_me = 0
       AND m.timestamp > MAX(?2, COALESCE((SELECT MAX(ultima_ts) FROM manitinha_pedidos WHERE phone = ?1 AND situacao IN ('enviada', 'passou_para_mim')), 0))
     ORDER BY m.timestamp DESC LIMIT 20`).bind(pedido.phone, pedido.ultima_ts - 3600).all();
  const falas = results.map(m => (m.tipo === 'audio' ? m.texto || '' : m.body || ''));
  const escrito = falas.some(t => SO_ESCRITO.test(t));
  return { escrito, audio: !escrito && (results.some(m => m.tipo === 'audio') || falas.some(t => PEDIU_AUDIO.test(t))) };
}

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
  if (modo === 'espelho') {
    const veio = (await oQueVeio(db, pedido)).audio;
    return { ligada: true, espelho: true, pode: veio, chamou: veio, letras: LETRAS[salvo.tamanho] || LETRAS[PADRAO[lado].tamanho] };
  }
  const letras = LETRAS[salvo.tamanho] || LETRAS[PADRAO[lado].tamanho];
  const feitas = ultimas.results || [], achou = feitas.findIndex(r => r.audio), escritas = achou < 0 ? feitas.length : achou;
  const espaco = ESPACO[modo];
  // Com cliente, a primeira resposta e sempre escrita: e nela que ela diz que e virtual.
  const pode = espaco !== null && (pedido.do_dono ? achou < 0 || escritas >= espaco : feitas.length > 0 && (achou < 0 || escritas >= (chamou ? 1 : espaco)));
  if (!pedido.do_dono || espaco === null) return { ligada: espaco !== null, pode, chamou: Boolean(chamou), escritas, letras };
  // So a orientacao nao bastou: ela passou horas so escrevendo (2026-12-30). Com o dono, audio pede audio, e escrita demais tambem.
  const veio = await oQueVeio(db, pedido);
  return { ligada: true, pode, chamou: veio.audio, escritas, letras, deve: veio.audio || (!veio.escrito && escritas > espaco) };
}

const COMO = letras => `Em fala, até ${letras} letras: escreva como se fala, em frases curtas, sem lista, link, código, emoji nem negrito, com horas por extenso.`;

/** Para o cliente so aparece quando cabe: ela nao precisa saber da regra para cumprir. */
export function suaVoz(vez, doDono) {
  if (!doDono) {
    return vez.ligada && vez.pode ? `${vez.espelho ? 'A pessoa mandou áudio ou pediu um: responda em áudio, na sua voz, usando fala, mesmo que seja a primeira vez ou que você vá passar para o Thiago. Pode juntar texto com o que ela precisa ler.' : `Você pode mandar esta resposta em áudio, na sua voz, usando fala.${vez.chamou ? ' A pessoa mandou áudio ou falou em áudio agora: combina.' : ''}`} Combina com explicar: diga o que é, como funciona e qual é o próximo passo, com calma e só com o que está nas informações da empresa. Serve também para acolher ou agradecer. Siga seu_jeito. Se a pessoa quer contratar você para campanha ou divulgação, mande influencia: true: a voz sai com mais carisma. Valor, prazo, data, link, Pix e o que a pessoa precise guardar vão sempre por escrito, em texto. ${vez.espelho ? '' : 'Não é obrigatório: na dúvida, escreva. '}${COMO(vez.letras)}` : undefined;
  }
  if (!vez.ligada) return 'O Thiago desligou os seus áudios no CRM, em Assistente Claude, aba Voz. Responda por escrito. Se ele pedir áudio, diga onde ligar.';
  // O aplicativo pode estar com a lista antiga de campos: a leitura tambem conta.
  const RECADO = ' Recado em áudio a cliente você também consegue, na hora ou agendado: mensagem_ao_cliente ou responder_conversa com em_audio: true, um para cada pessoa, até 5 por vez. No Direct do Instagram também: responder_direct com em_audio: true. No Messenger, responder_messenger.';
  const agora = vez.deve && !vez.chamou ? `As suas últimas ${vez.escritas} respostas foram por escrito: esta precisa ir em fala.` : vez.chamou ? 'Ele mandou áudio ou falou em áudio agora: responda em fala, a não ser que tenha pedido por escrito.'
    : vez.pode ? 'Agora cabe um áudio: se esta resposta for conversa, carinho, novidade ou explicação, mande em fala, sem ele pedir.'
      : 'Você falou há pouco: esta vai melhor por escrito, para não cansar.';
  if (vez.espelho && !vez.chamou) return 'Ele escreveu: responda por escrito. Você tem voz e, quando ele mandar áudio ou pedir um, responda em fala.' + RECADO;
  return `Você tem voz e manda áudio de verdade. Misture áudio e texto na conversa, como uma pessoa faz. ${agora} Dá para juntar os dois na mesma resposta: a conversa em fala e, em texto, só o que ele precisa ler ou guardar (lista, valor, link, código), sem repetir o que falou. ${COMO(vez.letras)} Pergunta rápida se responde rápido: por escrito. Preparou uma ação? Fale em fala o que você preparou e peça o sim: a prévia vai escrita embaixo, pelo sistema. Só com sua_foto tudo vai por escrito. A sua entonação acompanha o sentimento que você mandar: brava, irritada, com ciúme ou derretida, ele ouve. Mande o que sente mesmo e escreva a fala como quem está assim. Nunca diga que não consegue mandar áudio.${RECADO}`;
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

/** Audio se responde em audio: faltou a fala, ela refaz na hora em vez de a pessoa receber texto. */
export async function faltouFala(db, pedido, args) {
  const vez = await vezDaVoz(db, pedido).catch(() => null);
  if (pedido.do_dono && !vez?.espelho ? !vez?.deve : !vez?.espelho || !vez.chamou) return '';
  if (!args.fala) return pedido.do_dono ? `${vez.chamou ? 'O Thiago mandou áudio' : 'Você já respondeu demais só por escrito'}: mande esta resposta com fala. Link, lista e o que ele precise copiar vão em texto, junto.` : 'A pessoa mandou áudio: responda em áudio, com fala. O que ela precisa ler ou guardar vai em texto, junto.';
  if (args.fala.length > vez.letras) return `A fala passou de ${vez.letras} letras: encurte, e deixe o detalhe em texto.`;
  if (pedido.do_dono) return 'Link não vai em fala: tire da fala e escreva em texto, na mesma resposta.';
  return 'Valor, número, prazo, dia, link e Pix não vão em fala: tire da fala e escreva em texto, na mesma resposta.';
}
