// Campanhas: ler a situação de agora e pausar, ativar ou mudar o orçamento. Mexe em dinheiro de verdade:
// só age na conta ligada, só se nada mudou desde que a pessoa viu, e confere na Meta antes de dizer que deu certo.

import { HttpError } from '../../../functions/api/_utils.js';
import { acessoDaConta, paginas, texto } from './_anuncios.js';
import { conferirMudanca } from './_limites.js';
import { chamarGraph } from './_meta.js';

export const TIPOS = {
  campanha: { rota: 'campaigns', campos: 'id,name,account_id,status,effective_status,daily_budget,lifetime_budget,budget_remaining,objective' },
  conjunto: { rota: 'adsets', campos: 'id,name,account_id,status,effective_status,daily_budget,lifetime_budget,budget_remaining,start_time,end_time,campaign_id,destination_type,optimization_goal' },
  anuncio: { rota: 'ads', campos: 'id,name,account_id,status,effective_status,adset_id,campaign_id' },
};
// Nestas moedas a Meta conta em centavos, como o Hub. Nas outras a conta seria diferente.
const MOEDAS = new Set(['BRL', 'USD', 'EUR']);
const MAXIMO_CENTAVOS = 10_000_000;

const orcamentoDe = o => (Number(o.daily_budget) > 0 ? { tipo: 'diario', centavos: Number(o.daily_budget) }
  : Number(o.lifetime_budget) > 0 ? { tipo: 'total', centavos: Number(o.lifetime_budget), ...(o.budget_remaining === undefined ? {} : { resta: Number(o.budget_remaining) }) } : null);
export const lido = o => ({
  id: String(o.id), nome: texto(o.name) || 'Sem nome', ligada: o.status === 'ACTIVE', situacao: texto(o.effective_status, 40),
  orcamento: orcamentoDe(o), campanha_id: texto(o.campaign_id, 40), conjunto_id: texto(o.adset_id, 40),
  ...(o.start_time ? { comeca: String(o.start_time) } : {}), ...(o.end_time ? { termina: String(o.end_time) } : {}),
  // Só no conjunto: ele leva a pessoa para uma conversa?
  ...(o.destination_type || o.optimization_goal ? { conversa: /WHATSAPP|MESSENGER|INSTAGRAM_DIRECT|MESSAGING/.test(o.destination_type || '') || o.optimization_goal === 'CONVERSATIONS' } : {}),
});

/** 502 na resposta seria trocado pela página de erro da Cloudflare, e a pessoa não veria o motivo. */
export const legivel = erro => (erro instanceof HttpError && erro.status >= 500 ? new HttpError(422, erro.message) : erro);

export async function lerCampanhas(env, { conta, companyId, graphVersion }) {
  try {
    const { token } = await acessoDaConta(env, conta.id, companyId);
    const [campanhas, conjuntos, anuncios] = await Promise.all(Object.values(TIPOS).map(t =>
      paginas(env, { caminho: `/act_${conta.conta_id}/${t.rota}`, token, graphVersion, params: { fields: t.campos, limit: 200 } })));
    const visiveis = lista => lista.map(lido).filter(o => !['DELETED', 'ARCHIVED'].includes(o.situacao));
    const [cs, js, as] = [campanhas, conjuntos, anuncios].map(visiveis);
    return cs.map(c => ({ ...c, conjuntos: js.filter(j => j.campanha_id === c.id).map(j => ({ ...j, anuncios: as.filter(a => a.conjunto_id === j.id) })) }));
  } catch (erro) { throw legivel(erro); }
}

/** `antes` é o que a pessoa viu na tela: { ligada } para pausar e ativar, { tipo, centavos } para o orçamento. */
export async function mudarCampanha(env, { conta, companyId, graphVersion, tipo, id, acao, centavos, antes }) {
  if (!Object.hasOwn(TIPOS, tipo) || !/^\d{1,30}$/.test(id)) throw new HttpError(400, 'Campanha não reconhecida.');
  if (!['pausar', 'ativar', 'orcamento'].includes(acao) || (acao === 'orcamento' && tipo === 'anuncio')) throw new HttpError(400, 'Essa mudança não existe.');
  if (acao === 'orcamento') {
    if (!MOEDAS.has(conta.moeda)) throw new HttpError(400, 'O orçamento desta moeda só pode ser mudado no Gerenciador de Anúncios.');
    if (!Number.isSafeInteger(centavos) || centavos < 100) throw new HttpError(400, 'Informe um orçamento de pelo menos 1,00.');
    if (centavos > MAXIMO_CENTAVOS) throw new HttpError(400, 'Valor alto demais para mudar por aqui. Use o Gerenciador de Anúncios.');
  }
  const { token } = await acessoDaConta(env, conta.id, companyId);
  const ler = async () => {
    const o = await chamarGraph(env, { caminho: `/${id}`, token, graphVersion, params: { fields: TIPOS[tipo].campos } });
    // A chave pode alcançar outras contas: aqui só vale a que está ligada nesta empresa.
    if (String(o.account_id) !== String(conta.conta_id) || String(o.id) !== id) throw new HttpError(404, 'Essa campanha não é desta conta de anúncios.');
    return lido(o);
  };
  let atual;
  try { atual = await ler(); } catch (erro) { throw legivel(erro); }

  const mudou = acao === 'orcamento'
    ? !atual.orcamento || atual.orcamento.tipo !== antes?.tipo || atual.orcamento.centavos !== antes?.centavos
    : atual.ligada !== antes?.ligada;
  if (mudou) throw new HttpError(409, 'Isso mudou na Meta depois que você abriu a tela. Confira o valor de agora e tente de novo.');

  // Gastar mais passa pelo teto do dono; pausar e reduzir, nunca.
  if (acao === 'ativar' || (acao === 'orcamento' && centavos > atual.orcamento.centavos)) await conferirMudanca(env, { conta, companyId, graphVersion }, { tipo, id, acao, centavos });

  const corpo = acao === 'orcamento' ? { [atual.orcamento.tipo === 'diario' ? 'daily_budget' : 'lifetime_budget']: centavos } : { status: acao === 'ativar' ? 'ACTIVE' : 'PAUSED' };
  let falha = null;
  try { await chamarGraph(env, { metodo: 'POST', caminho: `/${id}`, token, graphVersion, corpo }); } catch (erro) { falha = legivel(erro); }

  // Queda no meio não diz se valeu: quem diz é a Meta, lida de novo.
  let depois = null;
  try { depois = await ler(); } catch { /* fica sem confirmação */ }
  const valeu = depois && (acao === 'orcamento' ? depois.orcamento?.centavos === centavos && depois.orcamento.tipo === atual.orcamento.tipo : depois.ligada === (acao === 'ativar'));
  if (valeu) return { antes: atual, depois };
  if (falha && depois) throw falha;
  throw new HttpError(422, 'A Meta não confirmou a mudança. Confira no Gerenciador de Anúncios antes de repetir.');
}
