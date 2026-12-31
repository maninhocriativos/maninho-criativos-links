// Perfis do Instagram da empresa ativa: confirmar, assinar, testar, reconectar
// e desconectar.
//
// "Testar conexão" NUNCA envia mensagem: confere a autorização e a inscrição no
// campo messages, e nada mais. Desconectar preserva os outros perfis da mesma
// autorização e apaga o segredo quando ele fica sem uso.

import { HttpError, errorResponse, integer, json, readJson, text } from '../../../../../functions/api/_utils.js';
import { ambienteAtual, configMeta, exigirCaixaInterna, exigirCsrf, exigirSessao, registrar, tokenVerificacao } from '../../_hub.js';
import {
  ROTULOS, autorizacoesDaEmpresa, contaAutorizada, contasDaEmpresa,
  marcarReconexao, tokenDaConta,
} from '../../_instagram.js';
import { limparFalhas } from '../../_seguranca.js';
import { assinarMensagens, verificarInscricao } from '../../_meta.js';

async function painel(env, empresa) {
  const ambiente = ambienteAtual(env);
  const autorizacoes = await autorizacoesDaEmpresa(env, empresa.id, ambiente);
  const contas = await contasDaEmpresa(env, empresa.id, ambiente);
  const vinculados = new Set(contas.map(conta => conta.ig_user_id));

  const pendentes = [];
  for (const autorizacao of autorizacoes) {
    if (autorizacao.status === 'revogado') continue;
    let oferecidos = [];
    try { oferecidos = JSON.parse(autorizacao.perfis_oferecidos || '[]'); } catch { oferecidos = []; }
    const restantes = oferecidos.filter(perfil => !vinculados.has(String(perfil.id)));
    if (restantes.length) {
      pendentes.push({
        autorizacao_id: autorizacao.id,
        portfolio: autorizacao.client_business_id || '(não informado pela Meta)',
        perfis: restantes.map(perfil => ({ ig_user_id: String(perfil.id), username: String(perfil.username || '') })),
      });
    }
  }

  const tokenWebhook = await tokenVerificacao(env).catch(() => '');
  return {
    empresa: { id: empresa.id, nome: empresa.nome, papel: empresa.papel },
    ambiente,
    webhook_configurado: Boolean(tokenWebhook),
    perfis: contas.map(conta => ({
      id: conta.id,
      ig_user_id: conta.ig_user_id,
      username: conta.username,
      portfolio: conta.client_business_id || '(não informado pela Meta)',
      status: conta.status,
      status_rotulo: ROTULOS[conta.status] || conta.status,
      autorizacao: conta.status_autorizacao,
      webhook: conta.assinado_em ? 'assinado' : 'pendente',
      assinado_em: conta.assinado_em,
      ultima_atividade_em: conta.ultima_atividade_em,
      ultimo_erro: conta.ultimo_erro || '',
    })),
    aguardando_confirmacao: pendentes,
    estados: ROTULOS,
  };
}

export async function onRequestGet({ request, env }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    const empresa = await exigirCaixaInterna(env, sessao);
    return json(await painel(env, empresa));
  } catch (erro) { return errorResponse(erro); }
}

/** Confirma quais perfis do portfólio pertencem mesmo a esta empresa. */
export async function onRequestPost({ request, env }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);
    const empresa = await exigirCaixaInterna(env, sessao);
    const ambiente = ambienteAtual(env);
    const config = await configMeta(env);

    const corpo = await readJson(request, 8_192);
    const autorizacaoId = integer(corpo.autorizacao_id, { min: 1, max: 100_000_000 });
    const escolhidos = Array.isArray(corpo.ig_user_ids) ? corpo.ig_user_ids.slice(0, 50) : [];
    if (!escolhidos.length) throw new HttpError(400, 'Escolha pelo menos um perfil para vincular.');

    const autorizacao = await env.DB.prepare(
      `SELECT id, company_id, ambiente, perfis_oferecidos, status FROM hub_authorizations
        WHERE id = ? AND company_id = ? AND ambiente = ?`
    ).bind(autorizacaoId, empresa.id, ambiente).first();
    if (!autorizacao) throw new HttpError(404, 'Conexão não encontrada nesta empresa');
    if (autorizacao.status === 'revogado') throw new HttpError(409, 'Esta conexão precisa ser refeita.');

    let oferecidos = [];
    try { oferecidos = JSON.parse(autorizacao.perfis_oferecidos || '[]'); } catch { oferecidos = []; }
    const porId = new Map(oferecidos.map(perfil => [String(perfil.id), String(perfil.username || '')]));

    const vinculados = [];
    const recusados = [];
    for (const bruto of escolhidos) {
      const igUserId = text(bruto, { max: 64 });
      // Só vincula o que a Meta ofereceu nesta autorização: um ID digitado na
      // requisição não vira vínculo.
      if (!igUserId || !porId.has(igUserId)) { recusados.push({ ig_user_id: igUserId, motivo: 'fora da autorização' }); continue; }
      try {
        await env.DB.prepare(
          `INSERT INTO hub_ig_accounts (authorization_id, company_id, ig_user_id, username, meta_app_id, ambiente, status)
           VALUES (?, ?, ?, ?, ?, ?, 'webhook_pendente')
           ON CONFLICT(authorization_id, ig_user_id) DO UPDATE SET
             username = excluded.username,
             status = CASE WHEN hub_ig_accounts.status = 'desconectado' THEN 'webhook_pendente' ELSE hub_ig_accounts.status END,
             ultimo_erro = ''`
        ).bind(autorizacaoId, empresa.id, igUserId, porId.get(igUserId), config.app_id, ambiente).run();
        vinculados.push(igUserId);
      } catch {
        recusados.push({ ig_user_id: igUserId, motivo: 'já vinculado a outra empresa neste aplicativo' });
      }
    }

    await registrar(env, {
      ator: sessao.email, acao: 'confirmar_perfis', companyId: empresa.id,
      alvo: vinculados.join(','), resultado: recusados.length ? 'parcial' : 'ok',
    });
    return json({ ...(await painel(env, empresa)), vinculados: vinculados.length, recusados });
  } catch (erro) { return errorResponse(erro); }
}

/** Ações por perfil: assinar o webhook ou testar a conexão. */
export async function onRequestPut({ request, env }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);
    const empresa = await exigirCaixaInterna(env, sessao);
    const ambiente = ambienteAtual(env);
    const config = await configMeta(env);

    const corpo = await readJson(request, 1_024);
    const contaId = integer(corpo.conta_id, { min: 1, max: 100_000_000 });
    const acao = text(corpo.acao, { required: true, max: 20 });
    if (!['assinar', 'testar'].includes(acao)) throw new HttpError(400, 'Ação desconhecida');

    const conta = await contaAutorizada(env, { companyId: empresa.id, contaId, ambiente });
    let token;
    try {
      token = await tokenDaConta(env, conta);
    } catch (erro) {
      if (erro?.status === 409) await marcarReconexao(env, { autorizacaoId: conta.autorizacao_id, motivo: 'token ilegível' });
      throw erro;
    }

    if (acao === 'assinar') {
      if (!(await tokenVerificacao(env))) {
        throw new HttpError(409, 'Gere o token de verificação do webhook e assine o campo "messages" no painel da Meta antes de inscrever os perfis.');
      }
      let ok = false;
      try {
        ok = await assinarMensagens(env, { igUserId: conta.ig_user_id, token, graphVersion: config.graph_version, username: conta.username });
      } catch (erro) {
        if (erro?.status === 409) await marcarReconexao(env, { autorizacaoId: conta.autorizacao_id, motivo: 'autorização revogada' });
        await env.DB.prepare(`UPDATE hub_ig_accounts SET ultimo_erro = ? WHERE id = ?`)
          .bind(String(erro?.message || '').slice(0, 200), conta.id).run();
        throw erro;
      }
      // Cada conta é verificada individualmente: uma não responde pela outra.
      await env.DB.prepare(
        `UPDATE hub_ig_accounts
            SET status = ?, assinado_em = CASE WHEN ? THEN datetime('now') ELSE assinado_em END, ultimo_erro = ''
          WHERE id = ?`
      ).bind(ok ? 'pronto_para_teste' : 'webhook_pendente', ok ? 1 : 0, conta.id).run();
      if (ok) await limparFalhas(env, conta.id);
      await registrar(env, { ator: sessao.email, acao: 'assinar_webhook', companyId: empresa.id, alvo: conta.username, resultado: ok ? 'ok' : 'recusado' });
      return json({ ...(await painel(env, empresa)), resultado: ok ? 'Perfil inscrito no campo messages.' : 'A Meta não confirmou a inscrição. Confira o webhook no painel.' });
    }

    // Testar: confere autorização e inscrição. Nenhuma mensagem é enviada.
    const { inscrito, campos } = await verificarInscricao(env, { igUserId: conta.ig_user_id, token, graphVersion: config.graph_version });
    await env.DB.prepare(`UPDATE hub_ig_accounts SET status = ?, ultimo_erro = '' WHERE id = ?`)
      .bind(inscrito ? 'ativo' : 'webhook_pendente', conta.id).run();
    // A chave voltou a valer: uma recusa antiga não pode segurar os envios para sempre.
    if (inscrito) await limparFalhas(env, conta.id);
    await registrar(env, { ator: sessao.email, acao: 'testar_conexao', companyId: empresa.id, alvo: conta.username, resultado: inscrito ? 'ok' : 'webhook_pendente' });
    return json({
      ...(await painel(env, empresa)),
      resultado: inscrito
        ? 'Autorização válida e perfil inscrito em messages. Nenhuma mensagem foi enviada neste teste.'
        : `Autorização válida, mas o perfil não está inscrito em "messages"${campos.length ? ` (inscrito em: ${campos.join(', ')})` : ''}.`,
    });
  } catch (erro) { return errorResponse(erro); }
}

/** Desconectar um perfil, preservando os demais da mesma autorização. */
export async function onRequestDelete({ request, env }) {
  try {
    const { sessao, negado } = await exigirSessao(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);
    const empresa = await exigirCaixaInterna(env, sessao);
    const ambiente = ambienteAtual(env);

    const corpo = await readJson(request, 1_024);
    const contaId = integer(corpo.conta_id, { min: 1, max: 100_000_000 });
    const conta = await contaAutorizada(env, { companyId: empresa.id, contaId, ambiente });

    await env.DB.prepare(`UPDATE hub_ig_accounts SET status = 'desconectado', ultimo_erro = '' WHERE id = ?`)
      .bind(conta.id).run();

    // Sem nenhum perfil ativo, o segredo fica sem uso: some daqui.
    const restantes = await env.DB.prepare(
      `SELECT COUNT(*) AS total FROM hub_ig_accounts WHERE authorization_id = ? AND status <> 'desconectado'`
    ).bind(conta.autorizacao_id).first();
    let segredoApagado = false;
    if (!restantes?.total) {
      await env.DB.prepare(
        `UPDATE hub_authorizations
            SET token_cifra = '', token_iv = '', token_aad = '', perfis_oferecidos = '[]', status = 'revogado'
          WHERE id = ?`
      ).bind(conta.autorizacao_id).run();
      segredoApagado = true;
    }

    await registrar(env, {
      ator: sessao.email, acao: 'desconectar_perfil', companyId: empresa.id,
      alvo: conta.username, detalhe: segredoApagado ? 'token eliminado: autorização sem perfis' : 'demais perfis preservados',
    });
    return json({ ...(await painel(env, empresa)), token_eliminado: segredoApagado });
  } catch (erro) { return errorResponse(erro); }
}
