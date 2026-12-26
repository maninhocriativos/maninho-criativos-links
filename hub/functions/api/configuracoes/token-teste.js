// Token de teste colado pelo administrador da plataforma.
//
// Existe só para o ambiente de teste: valida o token na Meta ANTES de associar
// e grava a autorização com origem 'teste_manual', para a trilha nunca
// confundir isso com um login de verdade. No ambiente de produção a rota se
// recusa — um token colado à mão não sobrescreve autorização de produção.

import { HttpError, errorResponse, integer, json, readJson, text } from '../../../../functions/api/_utils.js';
import { chaveDisponivel, cifrar } from '../_cripto.js';
import { ambienteAtual, configMeta, empresasAutorizadas, exigirCsrf, exigirPlataforma, registrar } from '../_hub.js';
import { contextoDoToken } from '../_instagram.js';
import { consultarMe, listarContasAtribuidas } from '../_meta.js';

export async function onRequestPost({ request, env }) {
  try {
    const { sessao, negado } = await exigirPlataforma(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);

    const ambiente = ambienteAtual(env);
    if (ambiente !== 'teste') {
      throw new HttpError(409, 'Token colado à mão só vale no ambiente de teste. Em produção a autorização vem do login na Meta.');
    }
    if (!chaveDisponivel(env)) {
      throw new HttpError(503, 'A chave de criptografia do servidor não está configurada.');
    }

    const corpo = await readJson(request, 8_192);
    const empresaId = integer(corpo.empresa_id, { min: 1, max: 1_000_000 });
    const token = text(corpo.token, { required: true, max: 2_048 });
    if (token.length < 20) throw new HttpError(400, 'Esse valor é curto demais para ser um token da Meta.');

    const empresa = (await empresasAutorizadas(env, sessao)).find(item => item.id === empresaId);
    if (!empresa) throw new HttpError(403, 'Empresa fora do seu acesso');

    const config = await configMeta(env);

    // Valida antes de associar: se a Meta recusar, nada é gravado.
    const me = await consultarMe(env, { token, graphVersion: config.graph_version });
    const portfolio = String(me?.client_business_id || '');
    const contas = await listarContasAtribuidas(env, { token, graphVersion: config.graph_version });

    const existente = await env.DB.prepare(
      `SELECT id, token_origem FROM hub_authorizations
        WHERE company_id = ? AND app_slug = 'instagram-direct' AND ambiente = ? AND client_business_id = ?`
    ).bind(empresa.id, ambiente, portfolio).first();
    if (existente && existente.token_origem === 'login') {
      throw new HttpError(409, 'Já existe uma autorização deste portfólio criada por login. Um token de teste não a substitui.');
    }

    const autorizacaoId = existente?.id ?? (await env.DB.prepare(
      `INSERT INTO hub_authorizations
         (company_id, app_slug, ambiente, meta_app_id, config_id, client_business_id,
          token_cifra, token_iv, token_versao_chave, token_aad, token_origem, status, validado_em, criado_por)
       VALUES (?, 'instagram-direct', ?, ?, ?, ?, '', '', 1, '', 'teste_manual', 'autorizado', datetime('now'), ?)
       RETURNING id`
    ).bind(empresa.id, ambiente, config.app_id, config.config_id, portfolio, sessao.email).first())?.id;
    if (!autorizacaoId) throw new HttpError(500, 'Não foi possível registrar a conexão de teste.');

    const cifrado = await cifrar(env, token, contextoDoToken({
      id: autorizacaoId, ambiente, meta_app_id: config.app_id, company_id: empresa.id,
    }));
    await env.DB.prepare(
      `UPDATE hub_authorizations
          SET token_cifra = ?, token_iv = ?, token_versao_chave = ?, token_aad = ?,
              token_origem = 'teste_manual', status = 'autorizado', validado_em = datetime('now'),
              perfis_oferecidos = ?
        WHERE id = ?`
    ).bind(
      cifrado.cifra, cifrado.iv, cifrado.versao_chave, cifrado.aad,
      JSON.stringify(contas.map(conta => ({ id: conta.id, username: conta.username }))), autorizacaoId,
    ).run();

    await registrar(env, { ator: sessao.email, acao: 'token_teste', companyId: empresa.id, resultado: 'ok', detalhe: `${contas.length} perfis oferecidos` });
    return json({
      ok: true,
      autorizacao_id: autorizacaoId,
      portfolio: portfolio || '(não informado pela Meta)',
      perfis: contas.length,
      aviso: contas.length
        ? 'Token validado. Confirme na aba Instagram Direct quais perfis pertencem a esta empresa.'
        : 'Token validado, mas a Meta não devolveu nenhuma conta atribuída.',
    });
  } catch (erro) { return errorResponse(erro); }
}
