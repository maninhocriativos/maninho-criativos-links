// Interruptores: o que cada empresa cliente pode usar. Quem decide é o servidor, a cada chamada.
// A empresa interna não passa por aqui: ela é do proprietário e tem tudo.

import { HttpError } from '../../../functions/api/_utils.js';
import { ehProprietario, empresaInterna, exigirCaixaInterna, exigirEmpresa } from './_hub.js';
import { exigirExternoLiberado } from './_seguranca.js';

export const RECURSOS = {
  'perfis.conectar': { nome: 'Conectar perfis do Instagram', grupo: 'Instagram', padrao: true },
  'direct.ler': { nome: 'Ver as mensagens do Direct', grupo: 'Instagram', padrao: true },
  'direct.responder': { nome: 'Responder no Direct', grupo: 'Instagram', padrao: true, precisa: 'direct.ler' },
  'anuncios.ver': { nome: 'Ver campanhas e números', grupo: 'Anúncios', padrao: false },
  'anuncios.pausar': { nome: 'Pausar e ativar', grupo: 'Anúncios', padrao: false, precisa: 'anuncios.ver' },
  'anuncios.orcamento': { nome: 'Mudar o orçamento', grupo: 'Anúncios', padrao: false, precisa: 'anuncios.ver' },
};

/** Todos os interruptores da empresa. Quem depende de outro desligado também conta como desligado. */
export async function recursosDaEmpresa(env, companyId) {
  const { results } = await env.DB.prepare('SELECT recurso, ligado FROM hub_empresa_recursos WHERE company_id = ?').bind(companyId).all();
  const gravado = new Map((results || []).map(l => [l.recurso, Boolean(l.ligado)]));
  const marcado = chave => gravado.get(chave) ?? RECURSOS[chave].padrao;
  return Object.fromEntries(Object.entries(RECURSOS).map(([chave, r]) => [chave, marcado(chave) && (!r.precisa || marcado(r.precisa))]));
}

export async function exigirRecurso(env, companyId, recurso) {
  if ((await recursosDaEmpresa(env, companyId))[recurso] === true) return;
  const erro = new HttpError(403, `"${RECURSOS[recurso]?.nome || recurso}" não está liberado para esta empresa.`);
  erro.codigo = 'recurso_desligado';
  throw erro;
}

export async function mudarRecurso(env, { companyId, recurso, ligado, por }) {
  if (!Object.hasOwn(RECURSOS, recurso)) throw new HttpError(400, 'Interruptor desconhecido.');
  await env.DB.prepare(
    `INSERT INTO hub_empresa_recursos (company_id, recurso, ligado, alterado_por) VALUES (?, ?, ?, ?)
     ON CONFLICT(company_id, recurso) DO UPDATE SET ligado = excluded.ligado, alterado_por = excluded.alterado_por, alterado_em = datetime('now')`
  ).bind(companyId, recurso, ligado ? 1 : 0, por).run();
  return recursosDaEmpresa(env, companyId);
}

/**
 * Quem entra em Anúncios. Na empresa interna, só o proprietário. Na de cliente, só com a integração externa liberada:
 * o proprietário faz tudo, e o gestor dela faz o que o interruptor permitir. `recurso` vazio é coisa só do
 * proprietário (guardar chave, ligar e desligar conta).
 */
export async function exigirAnuncios(env, sessao, recurso = '') {
  const empresa = await exigirEmpresa(env, sessao, 'gestor');
  if (String(empresa.slug).toLowerCase() === empresaInterna(env)) {
    await exigirCaixaInterna(env, sessao);
    return { empresa, pode: { pausar: true, orcamento: true, conectar: true } };
  }
  await exigirExternoLiberado(env, { acao: 'anuncios' });
  if (ehProprietario(env, sessao)) return { empresa, pode: { pausar: true, orcamento: true, conectar: true } };
  if (!recurso) throw new HttpError(403, 'Só o proprietário da plataforma liga e desliga contas de anúncios.');
  await exigirRecurso(env, empresa.id, recurso);
  const r = await recursosDaEmpresa(env, empresa.id);
  return { empresa, pode: { pausar: r['anuncios.pausar'], orcamento: r['anuncios.orcamento'], conectar: false } };
}
