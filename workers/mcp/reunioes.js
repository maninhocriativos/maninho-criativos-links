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

const horas = (r, fuso) => { const de = relogio(r.inicio, fuso).slice(11); return r.fim ? `${de} às ${relogio(r.fim, fuso).slice(11)}` : de; };
const maiuscula = (t) => t.charAt(0).toUpperCase() + t.slice(1);
/** "Terça-feira, 29/12", em Manaus. */
export const diaDaReuniao = (utc) => `${maiuscula(new Intl.DateTimeFormat("pt-BR", { timeZone: MANAUS, weekday: "long" }).format(new Date(utc)))}, ${diaMes(relogio(utc, MANAUS))}`;

/**
 * Dia e hora, uma informação por linha. O horário da pessoa só aparece quando é outro:
 * 📅 *Terça-feira, 29/12*
 * 🕒 *15:00 às 15:30* (horário de Manaus)
 * 🌎 *16:00 às 16:30* (em Brasília)
 */
export function linhasDoHorario(r) {
  const linhas = [`📅 *${diaDaReuniao(r.inicio)}*`, `🕒 *${horas(r, MANAUS)}* (horário de Manaus)`], fuso = r.fuso || fusoDoTelefone(r.phone);
  if (fuso && fusoValido(fuso)) {
    const la = relogio(r.inicio, fuso), aqui = relogio(r.inicio, MANAUS);
    if (la !== aqui) linhas.push(`🌎 *${la.slice(0, 10) === aqui.slice(0, 10) ? "" : `${diaMes(la)}, `}${horas(r, fuso)}* (${fuso === "America/Sao_Paulo" ? "em Brasília" : "no seu horário"})`);
  }
  return linhas.join("\n");
}
const entrar = (link) => `🎥 *Google Meet*\n${link}`;
const blocos = (...b) => b.filter(Boolean).join("\n\n");
const oi = (nome) => `Oi${nome && !/\d{4}/.test(nome) ? ` ${nome.trim().split(/\s+/)[0]}` : ""}!`;

export const textoDoConvite = (r, link) => blocos(`${oi(r.nome)} Sua reunião com a Maninho está marcada 💜`, linhasDoHorario(r), entrar(link), "Se precisar mudar o horário, é só me responder por aqui.");
export const textoDaMudanca = (r, novo, link) => blocos(`${oi(r.nome)} Sua reunião com a Maninho mudou de horário.`, linhasDoHorario({ ...r, ...novo }), `Antes era ${quandoEmManaus(r.inicio)}.`, link && `${entrar(link)}\n(o link continua o mesmo)`);
export const textoDoCancelamento = (r) => blocos(`${oi(r.nome)} Nossa reunião foi cancelada:`, linhasDoHorario(r), "Se quiser, me diz outro horário bom pra você.");
export const textoDoLembrete = (r, link) => blocos(`${oi(r.nome)} Nossa reunião começa daqui a ${REUNIAO.lembreteMin} minutos ⏰`, linhasDoHorario(r), entrar(link));

/** O aviso ao dono, no mesmo formato. `fim`: a linha do que já foi avisado à pessoa. */
export const avisoDaReuniao = (feito, r, link, fim) =>
  blocos(`*${feito}*`, [`📌 ${r.titulo}`, ...(r.nome ? [`👤 ${r.nome}`] : []), linhasDoHorario({ ...r, phone: null, fuso: null })].join("\n"), link && entrar(link), fim);
