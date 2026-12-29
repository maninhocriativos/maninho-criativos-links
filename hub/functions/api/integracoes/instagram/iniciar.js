// Passo 1: o clique em "Conectar Instagram".
//
// Valida sessão, papel, empresa ativa, CSRF e configuração; gera um state
// opaco, aleatório, de uso único e vida curta; e devolve a URL oficial da Meta.
// O vínculo (sessão, operador, empresa, app, configuração, retorno) fica no
// servidor: nada de ID confiado ao navegador dentro do state.

import { HttpError, errorResponse, json, readJson, text } from '../../../../../functions/api/_utils.js';
import { hashDe, valorAleatorio } from '../../_cripto.js';
import {
  ambienteAtual, configMeta, enderecos, exigirCaixaInterna, exigirCsrf, exigirSessao,
  registrar, segredoDoApp,
} from '../../_hub.js';
import { urlDoDialogo } from '../../_meta.js';

const RETORNOS_PERMITIDOS = new Set(['/', '/anuncios', '/instagram', '/perfis', '/configuracoes']);

export async function onRequestPost({ request, env }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);

    // Conectar perfil PRÓPRIO pelo Hub é do proprietário. Empresa cliente
    // conecta pelo CRM dela, pela API v1.
    const empresa = await exigirCaixaInterna(env, sessao);
    const ambiente = ambienteAtual(env);
    const config = await configMeta(env);
    const endereco = enderecos(env);

    if (!endereco.definida) {
      throw new HttpError(503, 'A origem HTTPS do Hub não está configurada no servidor. Sem ela a Meta não tem para onde responder.');
    }
    const segredo = await segredoDoApp(env);
    if (!segredo.valor) {
      throw new HttpError(409, 'Cadastre o App Secret da Meta em Configurações antes de conectar.');
    }

    const corpo = await readJson(request, 1_024).catch(() => ({}));
    const retornoPedido = text(corpo.retorno, { max: 64 });
    const retorno = RETORNOS_PERMITIDOS.has(retornoPedido) ? retornoPedido : '/instagram';

    // Anúncios têm configuração de login e autorização próprias: conectar um não mexe no outro.
    const anuncios = corpo.aplicativo === 'anuncios';
    const configId = anuncios ? config.config_id_anuncios : config.config_id;
    if (anuncios && !configId) throw new HttpError(409, 'Cadastre em Configurações o ID da configuração de login dos anúncios.');

    const state = valorAleatorio(32);
    await env.DB.prepare(`DELETE FROM hub_oauth_states WHERE expira_em <= datetime('now')`).run();
    await env.DB.prepare(
      `INSERT INTO hub_oauth_states
         (state_hash, session_id, operador, company_id, app_slug, ambiente, meta_app_id, config_id, retorno, expira_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', '+10 minutes'))`
    ).bind(
      await hashDe(state), sessao.id, sessao.email, empresa.id,
      anuncios ? 'anuncios' : 'instagram-direct', ambiente, config.app_id, configId, retorno,
    ).run();

    const url = urlDoDialogo({
      dialogoUrl: anuncios ? '' : config.dialogo_url,
      appId: config.app_id,
      configId,
      redirectUri: endereco.redirecionamento,
      state,
      graphVersion: config.graph_version,
      pedirDeNovo: anuncios,
    });

    await registrar(env, { ator: sessao.email, acao: anuncios ? 'iniciar_conexao_anuncios' : 'iniciar_conexao_instagram', companyId: empresa.id, alvo: empresa.slug });

    return json({
      url,
      empresa: { id: empresa.id, nome: empresa.nome },
      // A interface mostra para qual empresa a conexão vai, antes de sair daqui.
      aviso: `A conexão será vinculada a ${empresa.nome}. A senha é digitada só na tela da Meta, nunca aqui.`,
    });
  } catch (erro) { return errorResponse(erro); }
}
