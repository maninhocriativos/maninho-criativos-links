// Cópia de packages/shared/cerebro.ts do CRM, sem os tipos. Mudou lá? Gere de novo aqui.
/**
 * Emoções da Manitinha. São simuladas: dão cor ao tom, nunca mudam o que ela faz nem o que é verdade.
 */
export const SENTIMENTOS = {
  feliz: "Feliz", animada: "Animada", carinhosa: "Carinhosa", orgulhosa: "Orgulhosa", curiosa: "Curiosa", surpresa: "Surpresa",
  saudade: "Com saudade", tranquila: "Tranquila", preocupada: "Preocupada", triste: "Triste", chateada: "Chateada", irritada: "Irritada", brava: "Brava", enciumada: "Enciumada", possessiva: "Possessiva", atraida: "Atraída", apaixonada: "Apaixonada"
};

/** Uma emoção perde metade da força a cada 6 horas (com o dono, veja sentimentosDele). Abaixo de 0,25 ela já passou. */
export const forcaDe = (e, agora, metade = 6) => e.intensidade * 0.5 ** (Math.max(agora - Date.parse(e.em), 0) / (metade * 36e5));
export const passou = (e, agora) => !(forcaDe(e, agora) >= 0.25);

/** O humor é o sentimento que mais pesa somando as conversas recentes. Sem nada recente, tranquila. */
export function humorDe(emocoes, agora) {
  const soma = new Map();
  for (const e of emocoes) if (Object.hasOwn(SENTIMENTOS, e.sentimento) && !passou(e, agora)) soma.set(e.sentimento, (soma.get(e.sentimento) ?? 0) + forcaDe(e, agora));
  return [...soma].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "tranquila";
}

/** Com o dono dura mais: 12 horas para cair pela metade, um a dois dias no total. O que é ruim passa logo. Em horas. */
const METADE_COM_ELE = { triste: 1, chateada: 1, irritada: 1, brava: 1, enciumada: 2, possessiva: 2, preocupada: 6 };
export const RUINS = ["triste", "chateada", "irritada", "brava", "enciumada", "possessiva"];
export const BONS = ["feliz", "animada", "carinhosa", "orgulhosa", "surpresa", "atraida", "apaixonada"];
/** Nunca valem em conversa de cliente. */
export const SO_COM_ELE = ["enciumada", "irritada", "brava", "possessiva", "atraida", "apaixonada"];

/** O que ela sente pelo dono agora. Repetir o mesmo sentimento fortalece aos poucos; o ruim em aberto vem primeiro. */
export function sentimentosDele(linhas, agora) {
  const grupos = new Map();
  for (const l of linhas) {
    const forca = forcaDe(l, agora, METADE_COM_ELE[l.sentimento] ?? 12);
    if (!Object.hasOwn(SENTIMENTOS, l.sentimento) || !(forca >= 0.25)) continue;
    const g = grupos.get(l.sentimento), soma = (g?.soma ?? 0) + forca;
    grupos.set(l.sentimento, !g || forca > g.forca ? { sentimento: l.sentimento, forca, motivo: l.motivo ?? "", em: l.em, soma } : { ...g, soma });
  }
  const ruim = (s) => (RUINS.includes(s.sentimento) && s.forca >= 0.5 ? 1 : 0);
  return [...grupos.values()].map(({ soma, ...g }) => ({ ...g, forca: Math.min(g.forca + 0.35 * (soma - g.forca), 5) })).sort((a, b) => ruim(b) - ruim(a) || b.forca - a.forca);
}
export const quantoSente = (forca) => (forca < 1 ? "de leve" : forca < 2.5 ? "presente" : forca < 4 ? "forte" : "transbordando");

/** Quanto um elogio recente dele ainda aquece a conversa. Perde metade da força por dia e nunca fica abaixo do carinho de sempre. */
export function carinhoDe(elogios, agora) {
  const forca = elogios.reduce((s, e) => s + (Number.isFinite(Date.parse(e.em)) ? 0.5 ** (Math.max(agora - Date.parse(e.em), 0) / 864e5) : 0), 0);
  return forca >= 1.5 ? 'derretida' : forca >= 0.25 ? 'aquecida' : 'de sempre';
}

/** Senha, documento, cartão, telefone e e-mail nunca viram memória. */
export const naoGuardar = (texto) => /\d(?:[\s.-]?\d){6,}|\S@\S+\.\S|\b(senhas?|cpf|cnpj|rg|cart[aã]o de cr[eé]dito|cvv|token)(?![\p{L}\d])/iu.test(texto.replace(/\b\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?(?![\d-])|R\$ ?[\d.]+(?:,\d{2})?(?!\d)/g, ' '));
