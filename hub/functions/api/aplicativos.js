// Catálogo de aplicativos do Hub.
//
// Os cards da Visão geral e as abas do menu saem DAQUI, do mesmo cadastro:
// acrescentar um aplicativo na tabela hub_apps faz aparecer o card e a aba,
// sem duplicar navegação.

import { errorResponse, json } from '../../../functions/api/_utils.js';
import { contasLigadas } from './_anuncios.js';
import { ambienteAtual, empresasAutorizadas, exigirSessao } from './_hub.js';
import { ROTULOS, contasDaEmpresa, situacaoDoConjunto } from './_instagram.js';

export async function onRequestGet({ request, env }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;

    const catalogo = await env.DB.prepare(
      `SELECT slug, nome, finalidade, icone, situacao, ordem, acao_rotulo FROM hub_apps ORDER BY ordem, nome`
    ).all();

    const autorizadas = await empresasAutorizadas(env, sessao);
    const empresa = autorizadas.find(item => item.id === sessao.empresa_ativa) || null;
    const ambiente = ambienteAtual(env);

    let contas = [];
    let resumo = { perfis: 0, perfis_ativos: 0, conversas: 0, nao_lidas: 0, janelas_abertas: 0, ultima_atividade: null };
    if (empresa) {
      contas = await contasDaEmpresa(env, empresa.id, ambiente);
      // Números da Visão geral. Uma consulta só: a tela abre com o estado real,
      // não com um card genérico.
      const numeros = await env.DB.prepare(
        `SELECT COUNT(*) AS conversas,
                COALESCE(SUM(c.nao_lidas), 0) AS nao_lidas,
                COALESCE(SUM(CASE WHEN c.ultima_entrada_em > datetime('now', '-24 hours') THEN 1 ELSE 0 END), 0) AS janelas_abertas,
                MAX(c.ultima_mensagem_em) AS ultima_atividade
           FROM hub_conversations c
           JOIN hub_ig_accounts ig ON ig.id = c.ig_account_id
          WHERE c.company_id = ? AND ig.ambiente = ? AND ig.status <> 'desconectado'`
      ).bind(empresa.id, ambiente).first();
      resumo = {
        perfis: contas.length,
        perfis_ativos: contas.filter(conta => conta.status === 'ativo').length,
        conversas: numeros?.conversas || 0,
        nao_lidas: numeros?.nao_lidas || 0,
        janelas_abertas: numeros?.janelas_abertas || 0,
        ultima_atividade: numeros?.ultima_atividade || null,
      };
    }

    const contasDeAnuncio = empresa ? await contasLigadas(env, empresa.id, ambiente) : [];
    const aplicativos = (catalogo.results || []).map(app => {
      if (app.situacao !== 'ativo') {
        return { ...app, conexao: 'em_breve', conexao_rotulo: 'Em breve', perfis: 0, pode_agir: false };
      }
      if (app.slug === 'anuncios') {
        const conexao = !contasDeAnuncio.length ? 'aguardando_configuracao' : contasDeAnuncio.some(c => c.autorizacao !== 'autorizado') ? 'reconexao_necessaria' : 'ativo';
        return { ...app, conexao, conexao_rotulo: contasDeAnuncio.length ? ROTULOS[conexao] : 'Falta conectar', perfis: contasDeAnuncio.length, pode_agir: Boolean(empresa) };
      }
      if (app.slug !== 'instagram-direct') {
        return { ...app, conexao: 'aguardando_configuracao', conexao_rotulo: ROTULOS.aguardando_configuracao, perfis: 0, pode_agir: Boolean(empresa) };
      }
      const situacao = empresa ? situacaoDoConjunto(contas) : 'aguardando_configuracao';
      return {
        ...app,
        conexao: situacao,
        conexao_rotulo: ROTULOS[situacao] || situacao,
        perfis: contas.length,
        pode_agir: Boolean(empresa) && empresa.papel === 'gestor',
      };
    });

    return json({
      aplicativos,
      empresa_ativa: empresa,
      ambiente,
      papel: empresa?.papel || null,
      resumo,
    });
  } catch (erro) { return errorResponse(erro); }
}
