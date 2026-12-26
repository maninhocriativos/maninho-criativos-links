// Empresas autorizadas e troca da empresa ativa.
// A empresa ativa fica na linha da sessão: o navegador pede a troca, o servidor
// decide se pode. Toda rota depois lê a empresa de lá, nunca do corpo.

import { errorResponse, integer, json, readJson } from '../../../functions/api/_utils.js';
import { empresasAutorizadas, exigirCsrf, exigirSessao, registrar, trocarEmpresa } from './_hub.js';

export async function onRequestGet({ request, env }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    return json({ empresas: await empresasAutorizadas(env, sessao), empresa_ativa: sessao.empresa_ativa });
  } catch (erro) { return errorResponse(erro); }
}

export async function onRequestPut({ request, env }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);
    const corpo = await readJson(request, 1_024);
    const empresaId = integer(corpo.empresa_id, { min: 1, max: 1_000_000 });
    const empresa = await trocarEmpresa(env, sessao, empresaId);
    await registrar(env, { ator: sessao.email, acao: 'trocar_empresa', companyId: empresa.id, alvo: empresa.slug });
    return json({ empresa_ativa: empresa.id, empresa });
  } catch (erro) { return errorResponse(erro); }
}
