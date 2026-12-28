// Copia de packages/shared/reunioes.ts do CRM, sem os tipos. Mudou la? Mude aqui: o texto da previa e o que o dono confirma.
export const REUNIAO = { minutos: 30, folga: 15, lembreteMin: 15 };
const MANAUS = "America/Manaus";

/** "2026-12-29 16:00" no fuso pedido. */
const relogio = (utc, fuso) => new Intl.DateTimeFormat("sv-SE", { timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(utc));
export function fusoValido(fuso) {
  if (!/^[A-Za-z]+(?:\/[A-Za-z_-]+){1,2}$/.test(fuso)) return false;
  try { relogio("2026-01-01T00:00:00Z", fuso); return true; } catch { return false; }
}
/** Pelo DDD, só no Brasil. Número de fora fica sem palpite. */
export function fusoDoTelefone(phone) {
  const ddd = /^55(\d{2})\d{8,9}$/.exec(phone ?? "")?.[1];
  if (!ddd) return null;
  return ddd === "68" ? "America/Rio_Branco" : ["65", "66", "67", "69", "92", "95", "97"].includes(ddd) ? MANAUS : "America/Sao_Paulo";
}
const diaMes = (l) => `${l.slice(8, 10)}/${l.slice(5, 7)}`;
export const quandoEmManaus = (utc) => { const l = relogio(utc, MANAUS); return `${diaMes(l)} às ${l.slice(11)}`; };

/** "29/12 às 15:00, horário de Manaus (16:00 em Brasília)". O parêntese só aparece quando a hora da pessoa é outra. */
export function quandoPara(r) {
  const base = `${quandoEmManaus(r.inicio)}, horário de Manaus`, fuso = r.fuso || fusoDoTelefone(r.phone);
  if (!fuso || !fusoValido(fuso)) return base;
  const la = relogio(r.inicio, fuso), aqui = relogio(r.inicio, MANAUS);
  if (la === aqui) return base;
  const dia = la.slice(0, 10) === aqui.slice(0, 10) ? "" : `${diaMes(la)} às `;
  return `${base} (${dia}${la.slice(11)} ${fuso === "America/Sao_Paulo" ? "em Brasília" : "no seu horário"})`;
}
const oi = (nome) => `Oi${nome && !/\d{4}/.test(nome) ? ` ${nome.trim().split(/\s+/)[0]}` : ""}!`;

export const textoDoConvite = (r, link) => `${oi(r.nome)} Sua reunião com a Maninho ficou marcada para ${quandoPara(r)}. O link para entrar é este: ${link}`;
export const textoDaMudanca = (r, novoInicio, link) => `${oi(r.nome)} Sua reunião com a Maninho mudou de ${quandoEmManaus(r.inicio)} para ${quandoPara({ ...r, inicio: novoInicio })}. O link continua o mesmo: ${link}`;
export const textoDoCancelamento = (r) => `${oi(r.nome)} A reunião de ${quandoPara(r)}, com a Maninho foi cancelada. Se quiser, me diz outro horário bom pra você.`;
export const textoDoLembrete = (r, link) => `${oi(r.nome)} Nossa reunião começa daqui a ${REUNIAO.lembreteMin} minutos. O link é este: ${link}`;
