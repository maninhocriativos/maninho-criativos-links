// Cópia de packages/shared/cerebro.ts do CRM, sem os tipos. Mudou lá? Gere de novo aqui.
/**
 * Emoções da Manitinha. São simuladas: dão cor ao tom, nunca mudam o que ela faz nem o que é verdade.
 */
export const SENTIMENTOS = {
  feliz: "Feliz", animada: "Animada", carinhosa: "Carinhosa", orgulhosa: "Orgulhosa", curiosa: "Curiosa", surpresa: "Surpresa",
  saudade: "Com saudade", tranquila: "Tranquila", preocupada: "Preocupada", triste: "Triste", chateada: "Chateada"
};

/** Uma emoção perde metade da força a cada 6 horas. Abaixo de 0,25 ela já passou. */
export const forcaDe = (e, agora) => e.intensidade * 0.5 ** (Math.max(agora - Date.parse(e.em), 0) / (6 * 36e5));
export const passou = (e, agora) => !(forcaDe(e, agora) >= 0.25);

/** O humor é o sentimento que mais pesa somando as conversas recentes. Sem nada recente, tranquila. */
export function humorDe(emocoes, agora) {
  const soma = new Map();
  for (const e of emocoes) if (Object.hasOwn(SENTIMENTOS, e.sentimento) && !passou(e, agora)) soma.set(e.sentimento, (soma.get(e.sentimento) ?? 0) + forcaDe(e, agora));
  return [...soma].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "tranquila";
}

/** Quanto um elogio recente dele ainda aquece a conversa. Perde metade da força por dia e nunca fica abaixo do carinho de sempre. */
export function carinhoDe(elogios, agora) {
  const forca = elogios.reduce((s, e) => s + (Number.isFinite(Date.parse(e.em)) ? 0.5 ** (Math.max(agora - Date.parse(e.em), 0) / 864e5) : 0), 0);
  return forca >= 1.5 ? 'derretida' : forca >= 0.25 ? 'aquecida' : 'de sempre';
}

/** Senha, documento, cartão, telefone e e-mail nunca viram memória. */
export const naoGuardar = (texto) => /\d(?:[\s.-]?\d){6,}|\S@\S+\.\S|\b(senhas?|cpf|cnpj|rg|cart[aã]o de cr[eé]dito|cvv|token)(?![\p{L}\d])/iu.test(texto.replace(/\b\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?(?![\d-])|R\$ ?[\d.]+(?:,\d{2})?(?!\d)/g, ' '));
