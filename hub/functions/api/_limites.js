// O teto de gasto do dono, por dia e por mês. Vale para tudo que faz gastar mais: criar, ativar, aumentar o
// orçamento e estender a data, pela Manitinha ou pela tela. Pausar, reduzir e encurtar nunca passam por aqui.
//
// A conta é feita como se a mudança já valesse, com o que a Meta mostra agora. Na dúvida, recusa:
// sem limite gravado, sem número fresco ou sem saber quando termina, não se libera gasto.

import { HttpError } from '../../../functions/api/_utils.js';
import { contasLigadas, fimDoDia, hojeEm, sincronizar, somarDias } from './_anuncios.js';
import { lerCampanhas } from './_campanhas.js';
import { ambienteAtual, empresaInterna } from './_hub.js';

const FRESCO_MIN = 30;
const reais = c => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ');
const diasEntre = (de, ate) => (ate < de ? 0 : Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000) + 1);
const maior = (a, b) => (a > b ? a : b), menor = (a, b) => (a < b ? a : b);
const fimDoMes = dia => { const [a, m] = dia.split('-').map(Number); return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); };

export const limitesDe = (env, contaId) => env.DB.prepare('SELECT dia_centavos, mes_centavos FROM hub_ad_limites WHERE account_id = ?').bind(contaId).first();

/** O que já saiu, por campanha, neste mês e hoje. */
export async function gastoReal(env, conta, hoje = hojeEm(conta.fuso)) {
  const { results } = await env.DB.prepare(
    `SELECT COALESCE(a.campanha_id, '') AS campanha, d.dia = ?2 AS hoje, SUM(d.gasto_centavos) AS gasto FROM hub_ad_dias d
       LEFT JOIN hub_ads a ON a.account_id = d.account_id AND a.ad_id = d.ad_id WHERE d.account_id = ?1 AND d.dia >= ?3 AND d.dia <= ?2 GROUP BY 1, 2`
  ).bind(conta.id, hoje, `${hoje.slice(0, 7)}-01`).all();
  const deHoje = new Map();
  let antes = 0;
  for (const r of results || []) { if (r.hoje) deHoje.set(r.campanha, r.gasto); else antes += r.gasto; }
  const totalHoje = [...deHoje.values()].reduce((t, g) => t + g, 0);
  return { deHoje, antes, hoje: totalHoje, mes: antes + totalHoje };
}

/** Os orçamentos que gastam: um por campanha, ou um por conjunto quando o dinheiro fica nele. */
export function orcamentosLigados(campanhas, { hoje, fuso }) {
  const dia = t => (t ? hojeEm(fuso, Date.parse(t)) : null), linhas = [];
  for (const c of campanhas.filter(x => x.ligada)) {
    const vivos = c.conjuntos.filter(j => j.ligada).map(j => ({ ...j, de: maior(dia(j.comeca) || hoje, hoje), ate: dia(j.termina) })).filter(j => !j.ate || j.ate >= hoje);
    if (!vivos.length) continue;
    const donos = c.orcamento
      ? [{ orcamento: c.orcamento, de: vivos.map(j => j.de).reduce(menor), ate: vivos.some(j => !j.ate) ? null : vivos.map(j => j.ate).reduce(maior) }]
      : vivos.filter(j => j.orcamento);
    for (const d of donos) {
      // Orçamento total: o que ainda resta, espalhado até o fim. Sem fim, conta tudo de uma vez.
      const porDia = d.orcamento.tipo === 'diario' ? d.orcamento.centavos : Math.ceil((d.orcamento.resta ?? d.orcamento.centavos) / Math.max(1, d.ate ? diasEntre(d.de, d.ate) : 1));
      linhas.push({ campanha: c.id, de: d.de, ate: d.orcamento.tipo === 'diario' ? d.ate : d.ate || d.de, porDia });
    }
  }
  return linhas;
}

/** Só a conta: quanto pode sair hoje, em um dia comum, neste mês e no próximo. */
export function projetar(linhas, gasto, hoje) {
  const amanha = somarDias(hoje, 1), fim = fimDoMes(hoje), proximo = somarDias(fim, 1);
  const no = (l, de, ate) => l.porDia * diasEntre(maior(l.de, de), l.ate ? menor(l.ate, ate) : ate);
  const soma = f => linhas.reduce((t, l) => t + f(l), 0);
  const porCampanha = new Map();
  for (const l of linhas) if (l.de <= hoje) porCampanha.set(l.campanha, (porCampanha.get(l.campanha) || 0) + l.porDia);
  // Hoje: o que ainda pode sair de quem está ligado, mais o que já saiu de quem não está.
  let hojeAte = 0;
  for (const id of new Set([...porCampanha.keys(), ...gasto.deHoje.keys()])) hojeAte += Math.max(porCampanha.get(id) || 0, gasto.deHoje.get(id) || 0);
  return { hoje: hojeAte, dia: soma(l => l.porDia), mes: gasto.antes + hojeAte + soma(l => no(l, amanha, fim)), proximo: soma(l => no(l, proximo, fimDoMes(proximo))) };
}

function recusar(p, limites) {
  const nao = (quanto, quando, teto, qual) => { throw new HttpError(422, `Passa do limite de gasto: com isso, ${quando} pode chegar a ${reais(quanto)}, e o limite por ${qual} é ${reais(teto)}. Nada foi mudado.`); };
  if (p.dia > limites.dia_centavos) nao(p.dia, 'um dia', limites.dia_centavos, 'dia');
  if (p.hoje > limites.dia_centavos) nao(p.hoje, 'o gasto de hoje', limites.dia_centavos, 'dia');
  if (p.mes > limites.mes_centavos) nao(p.mes, 'este mês', limites.mes_centavos, 'mês');
  if (p.proximo > limites.mes_centavos) nao(p.proximo, 'o mês que vem', limites.mes_centavos, 'mês');
}

/** `mudar(campanhas)` aplica a mudança numa cópia do que a Meta mostra. Volta a projeção; passou do limite, recusa. */
export async function conferirGasto(env, { conta, companyId, graphVersion }, mudar) {
  // O limite é do dono: empresa cliente cuida do próprio dinheiro.
  const e = await env.DB.prepare('SELECT slug FROM hub_companies WHERE id = ?').bind(companyId).first();
  if (String(e?.slug || '').toLowerCase() !== empresaInterna(env)) return null;
  const limites = await limitesDe(env, conta.id);
  if (!limites) throw new HttpError(422, 'Ainda não há limite de gasto por dia e por mês. Defina os dois primeiro (monitorar_anuncios); sem eles nada que gaste é liberado.');
  const campanhas = await lerCampanhas(env, { conta, companyId, graphVersion });
  const fresca = async () => (await contasLigadas(env, companyId, ambienteAtual(env))).find(c => c.id === conta.id && c.sincronizado_em && Date.now() - Date.parse(`${c.sincronizado_em.replace(' ', 'T')}Z`) < FRESCO_MIN * 60_000);
  if (!(await fresca())) {
    await sincronizar(env, { conta, companyId, graphVersion }).catch(() => {});
    if (!(await fresca())) throw new HttpError(422, 'Não consegui ler na Meta quanto já foi gasto, então não libero gasto novo. Tente de novo em alguns minutos.');
  }
  const copia = structuredClone(campanhas);
  mudar(copia);
  const hoje = hojeEm(conta.fuso), p = projetar(orcamentosLigados(copia, { hoje, fuso: conta.fuso }), await gastoReal(env, conta, hoje), hoje);
  recusar(p, limites);
  return { ...p, limite_dia: limites.dia_centavos, limite_mes: limites.mes_centavos };
}

export const acharItem = (campanhas, tipo, id) => (tipo === 'campanha' ? campanhas : tipo === 'conjunto' ? campanhas.flatMap(c => c.conjuntos) : campanhas.flatMap(c => c.conjuntos.flatMap(j => j.anuncios))).find(o => o.id === id);

/** Ativar e orçamento, como em mudarCampanha. */
export const conferirMudanca = (env, comum, { tipo, id, acao, centavos }) => conferirGasto(env, comum, campanhas => {
  const o = acharItem(campanhas, tipo, id);
  if (!o) throw new HttpError(404, 'Não achei esse item na conta de anúncios agora.');
  if (acao === 'ativar') o.ligada = true;
  else o.orcamento = { ...o.orcamento, resta: Math.max(0, (o.orcamento.resta ?? o.orcamento.centavos) + centavos - o.orcamento.centavos), centavos };
});

/** Campanha nova: nasce pausada, mas só é criada se couber quando for ativada. */
export const conferirNova = (env, comum, { centavos, termina }) => conferirGasto(env, comum, campanhas => {
  campanhas.push({ id: 'nova', ligada: true, orcamento: { tipo: 'diario', centavos }, conjuntos: [{ id: 'novo', ligada: true, termina: fimDoDia(termina, comum.conta.fuso), anuncios: [] }] });
});
