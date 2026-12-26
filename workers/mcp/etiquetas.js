// Cópia de packages/shared/etiquetas.ts do CRM, sem os tipos. Mudou lá? Gere de novo aqui.
/**
 * Etiqueta do cliente: em que pé está a relação com ele.
 *
 * É UMA por cliente, não várias: ela troca conforme o momento (em negociação →
 * aguardando pagamento → pago). O dono pediu assim ("muda o status dele para
 * pagamento feito"), e é o que deixa filtrar e o assistente mudar por nome.
 *
 * A chave é o que fica no banco e o que o conector usa; o rótulo é o que
 * aparece na tela. Não renomeie chave já em uso: o histórico fica órfão.
 */

export const ETIQUETAS = [
  { chave: "novo", rotulo: "Novo cliente", cor: "#2563eb" },
  { chave: "negociacao", rotulo: "Em negociação", cor: "#a16207" },
  { chave: "aguardando_pagamento", rotulo: "Aguardando pagamento", cor: "#c2410c" },
  { chave: "pago", rotulo: "Pagamento feito", cor: "#0f9d6b" },
  { chave: "em_producao", rotulo: "Em produção", cor: "#7c3aed" },
  { chave: "concluido", rotulo: "Concluído", cor: "#0e7490" },
  { chave: "pausado", rotulo: "Pausado", cor: "#64748b" }
];

export const CHAVES_ETIQUETA = ETIQUETAS.map((e) => e.chave);

export const etiquetaDe = (chave) =>
  ETIQUETAS.find((e) => e.chave === chave) ?? null;

/**
 * Aceita a chave ou o rótulo, com ou sem acento: o assistente recebe o pedido
 * em palavras ("marca como aguardando pagamento") e não deve errar por acento.
 */
export function lerEtiqueta(valor) {
  const t = String(valor ?? "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (!t || t === "nenhuma" || t === "sem etiqueta") return null;
  const achada = ETIQUETAS.find((e) =>
    e.chave === t
    || e.chave.replace(/_/g, " ") === t
    || e.rotulo.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "") === t
  );
  return achada?.chave ?? null;
}
