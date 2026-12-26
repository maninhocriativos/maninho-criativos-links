// Token de verificação do webhook.
//
// POST gera um valor aleatório dedicado e o devolve UMA ÚNICA VEZ, para o
// administrador copiar e colar no painel da Meta. Depois disso ele some: só
// fica cifrado, para comparação no handshake.
// PUT aceita um valor escolhido pelo administrador.
// Substituir avisa que a configuração da Meta precisa acompanhar a troca.

import { HttpError, errorResponse, json, readJson, text } from '../../../../functions/api/_utils.js';
import { chaveDisponivel, cifrar, valorAleatorio } from '../_cripto.js';
import { ambienteAtual, contextoSegredo, exigirCsrf, exigirPlataforma, registrar } from '../_hub.js';

async function gravar(env, ator, valor) {
  const ambiente = ambienteAtual(env);
  const cifrado = await cifrar(env, valor, contextoSegredo('webhook_verify_token', ambiente));
  const jaExistia = await env.DB.prepare(
    `SELECT 1 AS existe FROM hub_secrets WHERE escopo = 'webhook_verify_token' AND ambiente = ?`
  ).bind(ambiente).first();

  await env.DB.prepare(
    `INSERT INTO hub_secrets (escopo, ambiente, cifra, iv, versao_chave, aad, origem, atualizado_em, atualizado_por)
     VALUES ('webhook_verify_token', ?, ?, ?, ?, ?, 'banco', datetime('now'), ?)
     ON CONFLICT(escopo, ambiente) DO UPDATE SET
       cifra = excluded.cifra, iv = excluded.iv, versao_chave = excluded.versao_chave,
       aad = excluded.aad, atualizado_em = datetime('now'), atualizado_por = excluded.atualizado_por`
  ).bind(ambiente, cifrado.cifra, cifrado.iv, cifrado.versao_chave, cifrado.aad, ator).run();

  await registrar(env, { ator, acao: jaExistia ? 'rotacionar_verify_token' : 'gerar_verify_token', alvo: ambiente });
  return Boolean(jaExistia);
}

function guarda(env) {
  if (!chaveDisponivel(env)) {
    throw new HttpError(503, 'A chave de criptografia do servidor não está configurada. Sem ela o token não pode ser gravado.');
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const { sessao, negado } = await exigirPlataforma(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);
    guarda(env);

    const valor = valorAleatorio(32);
    const substituiu = await gravar(env, sessao.email, valor);
    return json({
      ok: true,
      // Única vez que este valor aparece. Depois daqui, só o hash do uso.
      verify_token: valor,
      substituiu,
      aviso: substituiu
        ? 'Token substituído. Atualize o valor no painel da Meta agora: até lá a verificação do webhook vai falhar.'
        : 'Copie agora: este valor não será mostrado de novo. Cole-o no campo "Verify token" do webhook no painel da Meta.',
    });
  } catch (erro) { return errorResponse(erro); }
}

export async function onRequestPut({ request, env }) {
  try {
    const { sessao, negado } = await exigirPlataforma(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);
    guarda(env);

    const corpo = await readJson(request, 2_048);
    const valor = text(corpo.verify_token, { max: 200 });
    if (valor.length < 12) throw new HttpError(400, 'Use pelo menos 12 caracteres no token de verificação.');
    if (/\s/.test(valor)) throw new HttpError(400, 'O token de verificação não pode ter espaços.');

    const substituiu = await gravar(env, sessao.email, valor);
    return json({
      ok: true,
      substituiu,
      aviso: 'Guardado. Use exatamente este mesmo valor no campo "Verify token" do webhook no painel da Meta.',
    });
  } catch (erro) { return errorResponse(erro); }
}
