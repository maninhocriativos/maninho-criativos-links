// Campanhas da conta ligada: situação de agora (GET) e mudança confirmada pela pessoa (PUT).

import { HttpError, errorResponse, integer, json, readJson } from '../../../../functions/api/_utils.js';
import { contasLigadas } from '../_anuncios.js';
import { lerCampanhas, mudarCampanha } from '../_campanhas.js';
import { ambienteAtual, configMeta, exigirCsrf, exigirSessao, registrar } from '../_hub.js';
import { exigirAnuncios } from '../_recursos.js';

async function contaDaEmpresa(env, empresa, id) {
  const conta = (await contasLigadas(env, empresa.id, ambienteAtual(env))).find(c => c.id === id);
  if (!conta) throw new HttpError(404, 'Conta de anúncios não encontrada nesta empresa.');
  return conta;
}

export async function onRequestGet({ request, env }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    const { empresa, pode } = await exigirAnuncios(env, sessao, 'anuncios.ver');
    const conta = await contaDaEmpresa(env, empresa, Number(new URL(request.url).searchParams.get('conta')));
    const { graph_version: graphVersion } = await configMeta(env);
    return json({ conta_id: conta.id, pode, campanhas: await lerCampanhas(env, { conta, companyId: empresa.id, graphVersion }) });
  } catch (erro) { return errorResponse(erro); }
}

const emPalavras = (acao, o) => (acao === 'orcamento' ? `${o.orcamento.tipo} ${o.orcamento.centavos}` : o.ligada ? 'ativa' : 'pausada');

export async function onRequestPut({ request, env }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);
    const corpo = await readJson(request, 2_048);
    const acao = String(corpo.acao || '');
    const { empresa } = await exigirAnuncios(env, sessao, acao === 'orcamento' ? 'anuncios.orcamento' : 'anuncios.pausar');
    const conta = await contaDaEmpresa(env, empresa, integer(corpo.conta_id, { min: 1, max: 100_000_000 }));
    const { graph_version: graphVersion } = await configMeta(env);
    const tipo = String(corpo.tipo || ''), id = String(corpo.id || '');
    const anotar = (resultado, detalhe) => registrar(env, { ator: sessao.email, acao: `anuncio_${acao}`.slice(0, 40), companyId: empresa.id, alvo: `${tipo}:${id}`.slice(0, 80), resultado, detalhe });
    try {
      const { antes, depois } = await mudarCampanha(env, { conta, companyId: empresa.id, graphVersion, tipo, id, acao, centavos: corpo.centavos, antes: corpo.antes });
      await anotar('ok', `${emPalavras(acao, antes)} -> ${emPalavras(acao, depois)}`);
      return json({ ok: true, item: depois });
    } catch (erro) {
      await anotar('falhou', erro instanceof HttpError ? erro.message : 'erro interno');
      throw erro;
    }
  } catch (erro) { return errorResponse(erro); }
}
