// Passo 3: retorno do login da Meta — para os DOIS fluxos.
//
// É o mesmo endereço registrado na Meta, e ele atende tanto o painel do Hub
// quanto a conexão iniciada no CRM de um cliente. O que decide é de onde veio o
// `state`: a tabela do painel (hub_oauth_states) ou a transação do CRM
// (hub_connect_transactions).
//
// Em qualquer caminho: o state é consumido atomicamente, o vínculo é
// revalidado antes de salvar, e o redirecionamento final é limpo — sem code e
// sem token na URL.

import { HttpError } from '../../../../../functions/api/_utils.js';
import { cifrar, chaveDisponivel, hashDe, valorAleatorio } from '../../_cripto.js';
import {
  ambienteAtual, configMeta, empresasAutorizadas, enderecos, lerCookie, origemConfiavel,
  registrar, segredoDoApp, sessaoAtual,
} from '../../_hub.js';
import { contextoDaTransacao, registrarAuditoria } from '../../_instalacoes.js';
import { contextoDoToken } from '../../_instagram.js';
import { consultarMe, limparParaLog, listarContasAtribuidas, trocarCodePorToken } from '../../_meta.js';
import { listarContasDeAnuncio } from '../../_anuncios.js';
import { externoLiberado, registrarBloqueio } from '../../_seguranca.js';

/** Volta para uma página interna limpa. Só sinalizadores, nunca segredo. */
function voltar(env, caminho, parametros = {}) {
  const origem = origemConfiavel(env) || '';
  const destino = new URL(`${origem}${caminho}`);
  for (const [chave, valor] of Object.entries(parametros)) {
    if (valor !== undefined && valor !== null && valor !== '') destino.searchParams.set(chave, String(valor));
  }
  return new Response(null, {
    status: 302,
    headers: { Location: destino.toString(), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
}

/** Volta para o CRM, só no endereço que a instalação cadastrou. */
function voltarAoCrm(retornoUrl, parametros = {}) {
  let destino;
  try { destino = new URL(retornoUrl); } catch { return new Response('Retorno inválido', { status: 400 }); }
  for (const [chave, valor] of Object.entries(parametros)) {
    if (valor !== undefined && valor !== null && valor !== '') destino.searchParams.set(chave, String(valor));
  }
  return new Response(null, {
    status: 302,
    headers: {
      Location: destino.toString(),
      'Cache-Control': 'no-store',
      // O CRM não precisa saber de onde o navegador veio.
      'Referrer-Policy': 'no-referrer',
      'Set-Cookie': 'mh_conexao=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0',
    },
  });
}

const diagnostico = (mensagem, extra = {}) => console.error(JSON.stringify({
  level: 'error', scope: 'hub:callback', message: limparParaLog(mensagem), ...extra,
}));

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const state = url.searchParams.get('state') || '';
  const code = url.searchParams.get('code') || '';
  const erroMeta = url.searchParams.get('error') || url.searchParams.get('error_reason') || '';

  if (!state) {
    diagnostico('retorno sem state');
    return voltar(env, '/instagram', { conexao: 'erro', motivo: 'state_ausente' });
  }

  const stateHash = await hashDe(state);

  // O fluxo do CRM tem o state na transação. Se for de lá, trata e sai.
  const transacao = await env.DB.prepare(
    `SELECT id FROM hub_connect_transactions WHERE state_hash = ?`
  ).bind(stateHash).first().catch(() => null);
  if (transacao) {
    // A trava é conferida DE NOVO aqui, no retorno: a autorização pode ter
    // começado antes dela subir. Nenhuma conexão existente é tocada.
    const trava = await externoLiberado(env);
    if (!trava.liberado) {
      await registrarBloqueio(env, { origem: 'callback_crm', motivo: 'trava externa ativa' });
      return voltar(env, '/instagram', { conexao: 'erro', motivo: 'externo_desligado' });
    }
    return callbackDoCrm({ request, env, stateHash, code, erroMeta });
  }

  return callbackDoPainel({ request, env, stateHash, code, erroMeta });
}

// ──────────────────────────────────────────────
// Fluxo do painel (o dono conectando pelo Hub)
// ──────────────────────────────────────────────
async function callbackDoPainel({ request, env, stateHash, code, erroMeta }) {
  let registro;
  try {
    // Uso único: quem chegar segundo não encontra mais nada para consumir.
    const consumo = await env.DB.prepare(
      `UPDATE hub_oauth_states SET usado_em = datetime('now')
        WHERE state_hash = ? AND usado_em IS NULL AND expira_em > datetime('now')`
    ).bind(stateHash).run();
    if (!consumo?.meta?.changes) {
      const existia = await env.DB.prepare(`SELECT usado_em, expira_em FROM hub_oauth_states WHERE state_hash = ?`)
        .bind(stateHash).first();
      const motivo = !existia ? 'state_invalido' : (existia.usado_em ? 'state_reutilizado' : 'state_expirado');
      diagnostico(`state recusado: ${motivo}`);
      return voltar(env, '/instagram', { conexao: 'erro', motivo });
    }
    registro = await env.DB.prepare(
      `SELECT state_hash, session_id, operador, company_id, app_slug, ambiente, meta_app_id, config_id, retorno
         FROM hub_oauth_states WHERE state_hash = ?`
    ).bind(stateHash).first();
  } catch (erro) {
    diagnostico(erro?.message);
    return voltar(env, '/instagram', { conexao: 'erro', motivo: 'state_invalido' });
  }

  // O state tem de pertencer a ESTA sessão, não a outra aba nem a outro usuário.
  const sessao = await sessaoAtual(request, env);
  if (!sessao || sessao.id !== registro.session_id) {
    diagnostico('state de outra sessao');
    await registrar(env, { ator: registro.operador, acao: 'conectar_instagram', companyId: registro.company_id, resultado: 'negado', detalhe: 'state de outra sessao' });
    return voltar(env, '/instagram', { conexao: 'erro', motivo: 'sessao_diferente' });
  }

  const retorno = registro.retorno || '/instagram';
  const anuncios = registro.app_slug === 'anuncios';
  const acao = anuncios ? 'conectar_anuncios' : 'conectar_instagram';

  if (erroMeta) {
    await registrar(env, { ator: sessao.email, acao, companyId: registro.company_id, resultado: 'cancelado' });
    return voltar(env, retorno, { conexao: 'cancelado' });
  }
  if (!code) {
    diagnostico('retorno sem code');
    return voltar(env, retorno, { conexao: 'erro', motivo: 'sem_codigo' });
  }

  try {
    // Revalida o acesso ANTES de salvar: o papel pode ter mudado no meio.
    const autorizadas = await empresasAutorizadas(env, sessao);
    const empresa = autorizadas.find(item => item.id === registro.company_id);
    if (!empresa || empresa.papel !== 'gestor') {
      throw new HttpError(403, 'Seu acesso a esta empresa mudou durante a conexão.');
    }
    if (!chaveDisponivel(env)) throw new HttpError(503, 'A chave de criptografia do servidor não está configurada.');

    const ambiente = ambienteAtual(env);
    const config = await configMeta(env);
    const segredo = await segredoDoApp(env);
    if (!segredo.valor) throw new HttpError(409, 'App Secret da Meta não cadastrado.');

    const { token, expiraEm } = await trocarCodePorToken(env, {
      appId: registro.meta_app_id || config.app_id,
      appSecret: segredo.valor,
      redirectUri: enderecos(env).redirecionamento,
      code,
      graphVersion: config.graph_version,
    });

    const me = await consultarMe(env, { token, graphVersion: config.graph_version });
    const portfolio = String(me?.client_business_id || '');
    const { contas, diagnostico: notas } = anuncios
      ? await listarContasDeAnuncio(env, { token, graphVersion: config.graph_version, appId: registro.meta_app_id || config.app_id, appSecret: segredo.valor })
      : { contas: await listarContasAtribuidas(env, { token, graphVersion: config.graph_version }) };
    const configId = registro.config_id;

    const existente = await env.DB.prepare(
      `SELECT id FROM hub_authorizations
        WHERE company_id = ? AND app_slug = ? AND ambiente = ? AND client_business_id = ?`
    ).bind(empresa.id, registro.app_slug, ambiente, portfolio).first();

    const autorizacaoId = existente?.id ?? (await env.DB.prepare(
      `INSERT INTO hub_authorizations
         (company_id, app_slug, ambiente, meta_app_id, config_id, client_business_id,
          token_cifra, token_iv, token_versao_chave, token_aad, token_origem, token_expira_em,
          status, validado_em, criado_por, origem_fluxo)
       VALUES (?, ?, ?, ?, ?, ?, '', '', 1, '', 'login', ?, 'autorizado', datetime('now'), ?, 'painel')
       RETURNING id`
    ).bind(empresa.id, registro.app_slug, ambiente, config.app_id, configId, portfolio, expiraEm, sessao.email).first())?.id;

    if (!autorizacaoId) throw new HttpError(500, 'Não foi possível registrar a conexão.');

    const cifrado = await cifrar(env, token, contextoDoToken({
      id: autorizacaoId, ambiente, meta_app_id: config.app_id, company_id: empresa.id,
    }));
    const oferecidos = anuncios ? contas : contas.map(conta => ({ id: conta.id, username: conta.username }));

    await env.DB.prepare(
      `UPDATE hub_authorizations
          SET token_cifra = ?, token_iv = ?, token_versao_chave = ?, token_aad = ?,
              token_origem = 'login', token_expira_em = ?, status = 'autorizado',
              validado_em = datetime('now'), meta_app_id = ?, config_id = ?,
              perfis_oferecidos = ?
        WHERE id = ?`
    ).bind(
      cifrado.cifra, cifrado.iv, cifrado.versao_chave, cifrado.aad, expiraEm,
      config.app_id, configId, JSON.stringify(oferecidos), autorizacaoId,
    ).run();

    // Nenhuma conta de anúncio entra sozinha, nem sendo a única: a tela da Meta pode abrir no portfólio de um cliente.
    if (anuncios) {
      await registrar(env, { ator: sessao.email, acao, companyId: empresa.id, resultado: contas.length ? 'ok' : 'sem_contas', detalhe: `${contas.length} contas oferecidas | ${notas}` });
      return voltar(env, retorno, { conexao: contas.length ? 'selecionar' : 'sem_contas' });
    }

    if (!contas.length) {
      await registrar(env, { ator: sessao.email, acao: 'conectar_instagram', companyId: empresa.id, resultado: 'sem_perfis' });
      return voltar(env, retorno, { conexao: 'sem_perfis', autorizacao: autorizacaoId });
    }
    if (contas.length > 1) {
      await registrar(env, { ator: sessao.email, acao: 'conectar_instagram', companyId: empresa.id, resultado: 'ok', detalhe: `${contas.length} perfis para confirmar` });
      return voltar(env, retorno, { conexao: 'selecionar', autorizacao: autorizacaoId });
    }

    const unica = contas[0];
    try {
      await env.DB.prepare(
        `INSERT INTO hub_ig_accounts (authorization_id, company_id, ig_user_id, username, meta_app_id, ambiente, status)
         VALUES (?, ?, ?, ?, ?, ?, 'webhook_pendente')
         ON CONFLICT(authorization_id, ig_user_id) DO UPDATE SET
           username = excluded.username,
           status = CASE WHEN hub_ig_accounts.status = 'desconectado' THEN 'webhook_pendente' ELSE hub_ig_accounts.status END,
           ultimo_erro = ''`
      ).bind(autorizacaoId, empresa.id, unica.id, unica.username, config.app_id, ambiente).run();
    } catch (erro) {
      diagnostico(`conta ja vinculada: ${erro?.message}`);
      await registrar(env, { ator: sessao.email, acao: 'vincular_conta', companyId: empresa.id, alvo: unica.username, resultado: 'conflito' });
      return voltar(env, retorno, { conexao: 'erro', motivo: 'conta_em_outra_empresa', autorizacao: autorizacaoId });
    }

    await registrar(env, { ator: sessao.email, acao: 'conectar_instagram', companyId: empresa.id, alvo: unica.username, resultado: 'ok' });
    return voltar(env, retorno, { conexao: 'ok', autorizacao: autorizacaoId });
  } catch (erro) {
    diagnostico(erro?.message, { status: erro?.status ?? 500 });
    await registrar(env, { ator: sessao.email, acao, companyId: registro.company_id, resultado: 'erro', detalhe: limparParaLog(erro?.message) });
    return voltar(env, retorno, { conexao: 'erro', motivo: 'falha_na_troca' });
  }
}

// ──────────────────────────────────────────────
// Fluxo do CRM (o cliente conectando do sistema dele)
// ──────────────────────────────────────────────
async function callbackDoCrm({ request, env, stateHash, code, erroMeta }) {
  // Consome o state atomicamente. 'aberta' é o único estado de onde se sai.
  const consumo = await env.DB.prepare(
    `UPDATE hub_connect_transactions SET status = 'autorizada'
      WHERE state_hash = ? AND status = 'aberta' AND expira_em > datetime('now')`
  ).bind(stateHash).run();

  const transacao = await env.DB.prepare(
    `SELECT t.id, t.installation_id, t.company_id, t.ambiente, t.meta_app_id, t.config_id,
            t.retorno_url, t.navegador_hash, t.status, t.expira_em,
            i.status AS instalacao_status
       FROM hub_connect_transactions t
       JOIN hub_installations i ON i.id = t.installation_id
      WHERE t.state_hash = ?`
  ).bind(stateHash).first();

  if (!transacao) {
    diagnostico('transacao do CRM nao encontrada');
    return new Response('Conexão não encontrada.', { status: 404 });
  }

  const voltarComErro = (motivo) => voltarAoCrm(transacao.retorno_url, { conexao: 'erro', motivo });

  if (!consumo?.meta?.changes) {
    const motivo = transacao.status === 'aberta' ? 'state_expirado' : 'state_reutilizado';
    diagnostico(`state do CRM recusado: ${motivo}`);
    return voltarComErro(motivo);
  }

  // A conclusão tem de vir do MESMO navegador que abriu o fluxo.
  const marca = lerCookie(request, 'mh_conexao');
  if (!marca || await hashDe(marca) !== transacao.navegador_hash) {
    await env.DB.prepare(`UPDATE hub_connect_transactions SET status = 'falhou', motivo = 'navegador' WHERE id = ?`)
      .bind(transacao.id).run();
    diagnostico('retorno de outro navegador');
    return voltarComErro('navegador_diferente');
  }
  if (transacao.instalacao_status !== 'ativa') {
    await env.DB.prepare(`UPDATE hub_connect_transactions SET status = 'falhou', motivo = 'instalacao' WHERE id = ?`)
      .bind(transacao.id).run();
    return voltarComErro('instalacao_indisponivel');
  }

  if (erroMeta) {
    await env.DB.prepare(`UPDATE hub_connect_transactions SET status = 'cancelada', motivo = 'cancelado na Meta' WHERE id = ?`)
      .bind(transacao.id).run();
    await registrarAuditoria(env, { ator: 'crm', acao: 'conexao_cancelada', instalacao: transacao.installation_id, companyId: transacao.company_id, resultado: 'cancelado' });
    return voltarAoCrm(transacao.retorno_url, { conexao: 'cancelado' });
  }
  if (!code) {
    await env.DB.prepare(`UPDATE hub_connect_transactions SET status = 'falhou', motivo = 'sem code' WHERE id = ?`)
      .bind(transacao.id).run();
    return voltarComErro('sem_codigo');
  }

  try {
    if (!chaveDisponivel(env)) throw new HttpError(503, 'Chave de criptografia ausente.');
    const config = await configMeta(env);
    const segredo = await segredoDoApp(env);
    if (!segredo.valor) throw new HttpError(409, 'App Secret não cadastrado.');

    const { token, expiraEm } = await trocarCodePorToken(env, {
      appId: transacao.meta_app_id || config.app_id,
      appSecret: segredo.valor,
      redirectUri: enderecos(env).redirecionamento,
      code,
      graphVersion: config.graph_version,
    });

    const me = await consultarMe(env, { token, graphVersion: config.graph_version });
    const portfolio = String(me?.client_business_id || '');
    const contas = await listarContasAtribuidas(env, { token, graphVersion: config.graph_version });

    // O resultado fica PENDENTE e cifrado na transação. Nenhuma conexão que já
    // funcionava é tocada antes de o gestor confirmar os perfis.
    const cifrado = await cifrar(env, token, contextoDaTransacao(transacao));
    const referencia = valorAleatorio(32);

    await env.DB.prepare(
      `UPDATE hub_connect_transactions
          SET client_business_id = ?, token_cifra = ?, token_iv = ?, token_versao_chave = ?,
              token_aad = ?, token_expira_em = ?, perfis_oferecidos = ?, referencia_hash = ?
        WHERE id = ?`
    ).bind(
      portfolio, cifrado.cifra, cifrado.iv, cifrado.versao_chave, cifrado.aad, expiraEm,
      JSON.stringify(contas.map(conta => ({ id: conta.id, username: conta.username }))),
      await hashDe(referencia), transacao.id,
    ).run();

    await registrarAuditoria(env, {
      ator: 'crm', acao: 'conexao_autorizada', instalacao: transacao.installation_id,
      companyId: transacao.company_id, detalhe: `${contas.length} perfis oferecidos`,
    });

    // Só uma referência opaca de uso único volta ao CRM. Nunca o token da Meta,
    // nunca o code, nunca o App Secret.
    return voltarAoCrm(transacao.retorno_url, {
      conexao: contas.length ? 'ok' : 'sem_perfis',
      ref: referencia,
    });
  } catch (erro) {
    diagnostico(erro?.message, { status: erro?.status ?? 500 });
    await env.DB.prepare(`UPDATE hub_connect_transactions SET status = 'falhou', motivo = ? WHERE id = ?`)
      .bind(String(erro?.message || 'falha').slice(0, 180), transacao.id).run();
    await registrarAuditoria(env, { ator: 'crm', acao: 'conexao_autorizada', instalacao: transacao.installation_id, companyId: transacao.company_id, resultado: 'erro' });
    return voltarComErro('falha_na_troca');
  }
}
