// Entrada no Maninho Hub: as mesmas contas do painel (admin_users), sessão
// própria. O painel vive em outro subdomínio e o cookie dele não chega aqui;
// não mexemos no cookie de produção para não derrubar o CRM.

import { errorResponse, json, rateLimit, readJson, text } from '../../../functions/api/_utils.js';
import { verifyPassword } from '../../../functions/api/admin/_auth.js';
import { senhaDoPainel } from '../../../functions/api/admin/_senha-painel.js';
import { chaveDisponivel, hashDe, igualSeguro } from './_cripto.js';
import {
  abrirSessao, ambienteAtual, configMeta, cookieCsrf, cookieDaSessao, cookieVazio,
  empresasAutorizadas, encerrarSessao, enderecos, exigirSessao, registrar, renovarSessao, sessaoAtual,
} from './_hub.js';

/** Retrato da sessão para a interface. Nunca devolve segredo nenhum. */
async function retrato(env, sessao) {
  const empresas = await empresasAutorizadas(env, sessao);
  const config = await configMeta(env);
  const endereco = enderecos(env);
  const segredo = await env.DB.prepare(
    `SELECT escopo, origem, atualizado_em FROM hub_secrets WHERE ambiente = ?`
  ).bind(ambienteAtual(env)).all();
  const guardados = Object.fromEntries((segredo.results || []).map(linha => [linha.escopo, linha]));

  const pendencias = [];
  if (!endereco.definida) pendencias.push('A origem HTTPS do Hub (PUBLIC_HUB_URL) não está configurada no servidor.');
  if (!chaveDisponivel(env)) pendencias.push('A chave de criptografia (HUB_ENCRYPTION_KEY) não está no servidor: não dá para gravar credenciais.');
  if (!config.app_id) pendencias.push('Falta cadastrar o ID do app da Meta em Configurações.');
  if (!config.config_id) pendencias.push('Falta cadastrar o ID da configuração do Login Unificado em Configurações.');
  if (!guardados.meta_app_secret) pendencias.push('Falta cadastrar o App Secret da Meta em Configurações.');
  if (!guardados.webhook_verify_token) pendencias.push('Falta gerar o token de verificação do webhook em Configurações.');

  return {
    usuario: {
      email: sessao.email,
      nome: sessao.nome || sessao.email,
      papel_plataforma: sessao.papel_plataforma,
    },
    ambiente: ambienteAtual(env),
    empresas,
    empresa_ativa: sessao.empresa_ativa,
    enderecos: endereco,
    app_meta: {
      nome: config.nome,
      app_id: config.app_id,
      config_id: config.config_id,
      graph_version: config.graph_version,
      dialogo_url: config.dialogo_url || '',
      app_secret_cadastrado: Boolean(guardados.meta_app_secret),
      app_secret_origem: guardados.meta_app_secret?.origem || null,
      verify_token_cadastrado: Boolean(guardados.webhook_verify_token),
      verify_token_atualizado_em: guardados.webhook_verify_token?.atualizado_em || null,
    },
    pendencias,
  };
}

export async function onRequestGet({ request, env }) {
  try {
    const sessao = await sessaoAtual(request, env);
    if (!sessao) return json({ autenticado: false }, 200);
    const resposta = json({ autenticado: true, ...(await retrato(env, sessao)) });
    for (const cookie of await renovarSessao(request, env, sessao)) resposta.headers.append('Set-Cookie', cookie);
    return resposta;
  } catch (erro) { return errorResponse(erro); }
}

export async function onRequestPost({ request, env }) {
  try {
    await rateLimit(env, request, 'hub-login', 10, 15 * 60);
    const corpo = await readJson(request, 2_048);
    const email = text(corpo.email, { required: true, max: 254 }).toLowerCase();
    const senha = text(corpo.senha, { required: true, max: 256 });

    let userId = null;
    let papelPlataforma = 'operador';
    let autenticado = false;

    const usuario = await env.DB.prepare(
      `SELECT id, role, password_hash FROM admin_users
        WHERE lower(email) = ? AND status = 'active' AND email_verified_at IS NOT NULL`
    ).bind(email).first();
    if (usuario && await verifyPassword(senha, usuario.password_hash)) {
      autenticado = true;
      userId = usuario.id;
      papelPlataforma = usuario.role === 'admin' ? 'plataforma' : 'operador';
    }

    // Acesso do proprietário, igual ao do painel.
    if (!autenticado) {
      const donoEmail = (env.ADMIN_EMAIL || '').trim().toLowerCase();
      const local = env.ADMIN_PASSWORD && donoEmail
          && await igualSeguro(email, donoEmail)
          && await igualSeguro(senha, env.ADMIN_PASSWORD);
      if (local || await senhaDoPainel(env, email, senha)) {
        autenticado = true;
        userId = null;
        papelPlataforma = 'plataforma';
      }
    }

    if (!autenticado) {
      await registrar(env, { ator: email, acao: 'login', resultado: 'negado' });
      return json({ error: 'E-mail ou senha não conferem. Apague a senha preenchida pelo navegador e digite de novo.' }, 401);
    }

    const sessaoProvisoria = { email, papel_plataforma: papelPlataforma };
    const empresas = await empresasAutorizadas(env, sessaoProvisoria);
    const { token, csrf } = await abrirSessao(env, {
      userId, email, papelPlataforma,
      empresaAtiva: empresas.length === 1 ? empresas[0].id : null,
    });
    await registrar(env, { ator: email, acao: 'login', resultado: 'ok' });

    const sessao = await env.DB.prepare(
      `SELECT s.id, s.user_id, s.email, s.papel_plataforma, s.empresa_ativa, s.csrf_hash, u.name AS nome
         FROM hub_sessions s LEFT JOIN admin_users u ON u.id = s.user_id WHERE s.token_hash = ?`
    ).bind(await hashDe(token)).first();

    const resposta = json({ autenticado: true, ...(await retrato(env, sessao)) });
    resposta.headers.append('Set-Cookie', cookieDaSessao(token, request));
    resposta.headers.append('Set-Cookie', cookieCsrf(csrf, request));
    return resposta;
  } catch (erro) { return errorResponse(erro); }
}

export async function onRequestDelete({ request, env }) {
  try {
    const { sessao } = await exigirSessao(request, env);
    if (sessao) await registrar(env, { ator: sessao.email, acao: 'logout', resultado: 'ok' });
    await encerrarSessao(request, env);
    const resposta = json({ autenticado: false });
    for (const cookie of cookieVazio(request)) resposta.headers.append('Set-Cookie', cookie);
    return resposta;
  } catch (erro) { return errorResponse(erro); }
}
