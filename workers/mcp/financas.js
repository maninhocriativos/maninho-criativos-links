// Cópia de packages/shared/financas.ts do CRM, sem os tipos: as contas do assistente
// têm de bater com as da tela Início. Mudou lá? Gere de novo aqui.

const MESES_POR = { monthly: 1, bimonthly: 2, quarterly: 3, semiannual: 6, annual: 12 };
const DIAS_POR = { weekly: 7, biweekly: 14 };
export const repete = (t) => Boolean(t.recurrence && (MESES_POR[t.recurrence] || DIAS_POR[t.recurrence]));
export function proximaData(iso, recorrencia, vezes = 1, diaCombinado) {
  const [ano, mes, dia] = iso.slice(0, 10).split("-").map(Number);
  const dias = DIAS_POR[recorrencia];
  if (dias) return new Date(Date.UTC(ano, mes - 1, dia + dias * vezes)).toISOString().slice(0, 10);
  const meses = (MESES_POR[recorrencia] ?? 1) * vezes;
  const ultimo = new Date(Date.UTC(ano, mes + meses, 0)).getUTCDate();
  return new Date(Date.UTC(ano, mes - 1 + meses, Math.min(diaCombinado || dia, ultimo))).toISOString().slice(0, 10);
}
export const somarMeses = (mes, n) => proximaData(`${mes}-01`, "monthly", n).slice(0, 7);
export const mesesEntre = (de, quantos) => Array.from({ length: quantos }, (_, i) => somarMeses(de, i));
export const emAberto = (t) => t.status === "pendente" || t.status === "atrasado";
const vence = (t) => (t.due_date ?? t.competence_date).slice(0, 10);
export const dataDe = (t) => t.status === "pago" ? (t.paid_at ?? vence(t)).slice(0, 10) : vence(t);
export const vencido = (t, hoje) => emAberto(t) && !t.prevista && vence(t) < hoje;
export const chaveDaSerie = (t) => [t.type, t.description.trim().toLowerCase(), t.client_id, t.recurrence].join("|");
export function preverRepeticoes(todos, hoje, ate) {
  const ultimas = /* @__PURE__ */ new Map();
  for (const t of todos) {
    if (!repete(t)) continue;
    const chave = chaveDaSerie(t), atual = ultimas.get(chave);
    if (!atual || vence(t) > vence(atual)) ultimas.set(chave, t);
  }
  const previstas = [], paradas = [];
  const limite = new Date(Date.parse(`${hoje}T12:00:00Z`) - 31 * 864e5).toISOString().slice(0, 10);
  for (const t of ultimas.values()) {
    if (t.status === "cancelado") continue;
    const base = vence(t), rec = t.recurrence;
    if (proximaData(base, rec, 1, t.recurrence_day) < limite) {
      let n = 1;
      while (proximaData(base, rec, n, t.recurrence_day) < hoje) n++;
      paradas.push({ lancamento: t, retoma: proximaData(base, rec, n, t.recurrence_day) });
      continue;
    }
    for (let n = 1; n < 400; n++) {
      const data = proximaData(base, rec, n, t.recurrence_day);
      if (data.slice(0, 7) > ate) break;
      if (data.slice(0, 7) < hoje.slice(0, 7)) continue;
      previstas.push({ ...t, amount: t.original_amount ?? t.amount, id: `prevista-${t.id}-${n}`, status: "pendente", paid_at: null, due_date: data, competence_date: data, prevista: true });
    }
  }
  return { previstas, paradas };
}
const soma = (l) => Math.round(l.reduce((s, t) => s + t.amount, 0) * 100) / 100;
export function doMes(todos, mes, hoje) {
  const atual = hoje.slice(0, 7);
  return todos.filter((t) => {
    if (t.status === "pago") return dataDe(t).slice(0, 7) === mes;
    if (!emAberto(t)) return false;
    if (vencido(t, hoje)) return t.type === "saida" && mes === atual;
    return vence(t).slice(0, 7) === mes;
  });
}
export function resumirMes(todos, mes, hoje) {
  const l = doMes(todos, mes, hoje);
  const parte = (tipo, pago) => soma(l.filter((t) => t.type === tipo && t.status === "pago" === pago));
  const entrou = parte("entrada", true), saiu = parte("saida", true), vaiEntrar = parte("entrada", false), vaiSair = parte("saida", false);
  const c = (v) => Math.round(v * 100) / 100;
  return { mes, entrou, saiu, lucro: c(entrou - saiu), vaiEntrar, vaiSair, previsto: c(entrou - saiu + vaiEntrar - vaiSair) };
}
export function porCategoria(lista, tipo) {
  const grupos = /* @__PURE__ */ new Map();
  for (const t of lista) if (t.type === tipo) grupos.set(t.category_id, [...grupos.get(t.category_id) ?? [], t]);
  return [...grupos].map(([id, l]) => ({ id, total: soma(l), quantos: l.length })).sort((a, b) => b.total - a.total);
}
