// Configurações do aplicativo da Meta e lista de conexões por empresa.
//
// As credenciais do APLICATIVO (ID, ID da configuração, versão, App Secret) são
// do administrador da plataforma. As AUTORIZAÇÕES de cada empresa são outra
// coisa e aparecem no card "Conexões e tokens", abaixo.

import { HttpError, errorResponse, httpUrl, json, readJson, text } from '../../../functions/api/_utils.js';
import { chaveDisponivel } from './_cripto.js';
import {
  ambienteAtual, configMeta, empresasAutorizadas, enderecos, exigirCsrf,
  exigirPlataforma, exigirSessao, registrar,
} from './_hub.js';
import { ROTULOS, autorizacoesDaEmpresa, contasDaEmpresa } from './_instagram.js';
import { PERMISSOES, USOS, versaoGraph } from './_meta.js';

export async function onRequestGet({ request, env }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    const ambiente = ambienteAtual(env);
    const config = await configMeta(env);

    const segredos = await env.DB.prepare(
      `SELECT escopo, origem, atualizado_em, atualizado_por FROM hub_secrets WHERE ambiente = ?`
    ).bind(ambiente).all();
    const guardados = Object.fromEntries((segredos.results || []).map(linha => [linha.escopo, linha]));
    const temCofre = Boolean(String(env?.META_APP_SECRET || '').trim());

    // Conexões: só das empresas que esta sessão pode ver.
    const autorizadas = await empresasAutorizadas(env, sessao);
    const conexoes = [];
    for (const empresa of autorizadas) {
      const autorizacoes = await autorizacoesDaEmpresa(env, empresa.id, ambiente);
      const contas = await contasDaEmpresa(env, empresa.id, ambiente);
      for (const autorizacao of autorizacoes) {
        const perfis = contas.filter(conta => conta.authorization_id === autorizacao.id);
        conexoes.push({
          id: autorizacao.id,
          empresa: empresa.nome,
          empresa_id: empresa.id,
          portfolio: autorizacao.client_business_id || '(não informado pela Meta)',
          contas: perfis.map(conta => ({ id: conta.id, username: conta.username, ig_user_id: conta.ig_user_id, status: conta.status, status_rotulo: ROTULOS[conta.status] })),
          origem: autorizacao.token_origem === 'teste_manual' ? 'Token de teste colado pelo administrador' : 'Login na Meta',
          validade: autorizacao.token_expira_em || 'Não informada pela Meta',
          validado_em: autorizacao.validado_em,
          status: autorizacao.status,
          pode_reconectar: empresa.papel === 'gestor',
        });
      }
    }

    return json({
      ambiente,
      permissoes: PERMISSOES,
      usos: USOS,
      app_meta: {
        nome: config.nome,
        app_id: config.app_id,
        config_id: config.config_id,
        config_id_anuncios: config.config_id_anuncios,
        graph_version: config.graph_version,
        dialogo_url: config.dialogo_url || '',
        atualizado_em: config.atualizado_em || null,
        atualizado_por: config.atualizado_por || '',
      },
      app_secret: {
        cadastrado: temCofre || Boolean(guardados.meta_app_secret),
        origem: temCofre ? 'cofre' : (guardados.meta_app_secret?.origem || null),
        atualizado_em: guardados.meta_app_secret?.atualizado_em || null,
        gerenciado_pelo_servidor: temCofre,
      },
      verify_token: {
        cadastrado: Boolean(guardados.webhook_verify_token),
        atualizado_em: guardados.webhook_verify_token?.atualizado_em || null,
      },
      enderecos: enderecos(env),
      conexoes,
      chave_criptografia: chaveDisponivel(env),
      pode_editar_app: sessao.papel_plataforma === 'plataforma',
    });
  } catch (erro) { return errorResponse(erro); }
}

export async function onRequestPut({ request, env }) {
  try {
    const { sessao, negado } = await exigirPlataforma(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);
    const corpo = await readJson(request, 4_096);

    const nome = text(corpo.nome, { max: 80 }) || 'Maninho Hub';
    // IDs vão como TEXTO. O ID do app e o ID da configuração são diferentes:
    // se vierem iguais, é quase certo que a pessoa colou o mesmo duas vezes.
    const appId = text(corpo.app_id, { max: 64 });
    const configId = text(corpo.config_id, { max: 64 });
    if (appId && !/^\d{5,}$/.test(appId)) throw new HttpError(400, 'O ID do app da Meta é só números.');
    if (configId && !/^\d{5,}$/.test(configId)) throw new HttpError(400, 'O ID da configuração do Login Unificado é só números.');
    const configAnuncios = text(corpo.config_id_anuncios, { max: 64 });
    if (configAnuncios && !/^\d{5,}$/.test(configAnuncios)) throw new HttpError(400, 'O ID da configuração de anúncios é só números.');
    // Pode ser a mesma do Instagram: a Meta mantém uma conexão só por empresa.
    if (configAnuncios && configAnuncios === appId) throw new HttpError(400, 'O ID do app e o da configuração de anúncios são diferentes. Confira no painel da Meta.');
    if (appId && configId && appId === configId) {
      throw new HttpError(400, 'O ID do app e o ID da configuração do Login Unificado são diferentes. Confira no painel da Meta.');
    }
    const graphVersion = versaoGraph(corpo.graph_version);
    const dialogoUrl = httpUrl(corpo.dialogo_url, { max: 1_024 });
    if (dialogoUrl && !/^https:\/\//i.test(dialogoUrl)) throw new HttpError(400, 'A URL do diálogo da Meta precisa ser https.');

    await env.DB.prepare(
      `UPDATE hub_meta_app
          SET nome = ?, app_id = ?, config_id = ?, config_id_anuncios = ?, graph_version = ?, dialogo_url = ?,
              atualizado_em = datetime('now'), atualizado_por = ?
        WHERE ambiente = ?`
    ).bind(nome, appId, configId, configAnuncios, graphVersion, dialogoUrl, sessao.email, ambienteAtual(env)).run();

    await registrar(env, { ator: sessao.email, acao: 'configurar_app_meta', alvo: ambienteAtual(env) });
    return json({ ok: true, app_meta: await configMeta(env) });
  } catch (erro) { return errorResponse(erro); }
}
