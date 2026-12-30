// Cópia de packages/shared/cobranca.ts do CRM, sem os tipos: multa, juros e horários
// têm de ser os mesmos da tela Cobranças. Mudou lá? Gere de novo aqui.

export const HORARIOS_PADRAO = ["09:00", "13:00", "17:00"];
export const TEXTOS_PADRAO = [
  "{Olá|Oi|Bom dia}, {nome}! {Passando para lembrar que o|Lembrando que o|Só para avisar: o} pagamento de *{valor}*, referente a {descricao}, vence hoje.\n\n{Pague por Pix ou cartão neste link|Pix ou cartão, por aqui|O link para pagar é este}:\n{link}\n\n{Qualquer dúvida, é só responder aqui.|Qualquer coisa, é só chamar.|Se precisar de algo, responda aqui.}",
  "{Oi|Olá}, {nome}! O pagamento de *{valor}*, referente a {descricao}, vence hoje e ainda está em aberto.\n\n{O link é o mesmo|Link para pagar|Segue o link de novo}:\n{link}\n\n{Se acabou de pagar, desconsidere.|Se já pagou, pode ignorar.|Já pagou? Desconsidere este aviso.}",
  "{nome}, {este é o último lembrete de hoje|último aviso de hoje|fechando o dia com este lembrete}: o pagamento de *{valor}*, referente a {descricao}, vence hoje.\n\n{link}\n\n{Se já pagou, obrigado e desconsidere esta mensagem.|Se o pagamento já saiu, obrigado e ignore este aviso.|Pagamento feito? Obrigado, e pode ignorar.}"
];
export const DIAS_ANTES_PADRAO = 3;
export const DIAS_DEPOIS_PADRAO = 1;
export const TEXTO_ANTES_PADRAO = "{Olá|Oi}, {nome}! {Passando para lembrar que o|Só para lembrar: o} pagamento de *{valor}*, referente a {descricao}, vence em {vencimento}.\n\n{Se quiser adiantar, o link é este|Para pagar, é por aqui}:\n{link}\n\n{Qualquer dúvida, é só responder aqui.|Se já pagou, pode ignorar.}";
export const TEXTO_DEPOIS_PADRAO = "{Olá|Oi}, {nome}! O pagamento referente a {descricao} venceu em {vencimento} e {ainda aparece em aberto|continua em aberto aqui}. O valor de hoje é *{valor}*.\n\n{Para acertar, o link é este|Dá para pagar por aqui}:\n{link}\n\n{Se já pagou, me mande o comprovante, por favor.|Já pagou? É só mandar o comprovante aqui.}";
export const MULTA_PADRAO = 10;
export const JUROS_PADRAO = 1;
export const TOLERANCIA_MIN = 120;
export const ANTECEDENCIA_DIAS = 10;
const numero = (v, padrao) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : padrao;
const tres = (v, padrao) => padrao.map((p, i) => Array.isArray(v) && typeof v[i] === "string" && v[i] ? v[i] : p);
export function lerConfigCobranca(s) {
  return {
    ligada: s?.billingEnabled === true,
    teste: s?.billingTestMode !== false,
    foneTeste: typeof s?.billingTestPhone === "string" ? s.billingTestPhone : "",
    horarios: tres(s?.billingTimes, HORARIOS_PADRAO),
    textos: tres(s?.billingTexts, TEXTOS_PADRAO),
    multa: numero(s?.lateFeePercent, MULTA_PADRAO),
    juros: numero(s?.lateInterestPercent, JUROS_PADRAO),
    diasAntes: numero(s?.billingBeforeDays, DIAS_ANTES_PADRAO),
    diasDepois: numero(s?.billingAfterDays, DIAS_DEPOIS_PADRAO),
    textoAntes: typeof s?.billingBeforeText === "string" && s.billingBeforeText ? s.billingBeforeText : TEXTO_ANTES_PADRAO,
    textoDepois: typeof s?.billingAfterText === "string" && s.billingAfterText ? s.billingAfterText : TEXTO_DEPOIS_PADRAO
  };
}
const diasEntre = (de, ate) => Math.round((Date.parse(`${ate}T12:00:00Z`) - Date.parse(`${de.slice(0, 10)}T12:00:00Z`)) / 864e5);
export function calcularAtraso(valor, vencimento, hoje, multaPct, jurosPct) {
  const dias = vencimento ? Math.max(0, diasEntre(vencimento, hoje)) : 0;
  const c = Math.round(valor * 100);
  const multa = dias ? Math.round(c * multaPct / 100) : 0;
  const juros = Math.round(c * jurosPct * dias / 3e3);
  return { dias, original: c / 100, multa: multa / 100, juros: juros / 100, total: (c + multa + juros) / 100 };
}
const minutos = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
export function vezDoLembrete(horarios, agora) {
  const m = minutos(agora);
  const vez = horarios.filter((h) => minutos(h) <= m).length;
  return vez && m - minutos(horarios[vez - 1]) < TOLERANCIA_MIN ? vez : 0;
}
export const antecedencia = (recorrencia) => recorrencia === "weekly" ? 3 : ANTECEDENCIA_DIAS;
