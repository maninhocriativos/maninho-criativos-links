// App Secret da Meta: entrada só para gravação.
//
// O valor salvo NUNCA volta para o navegador — nem mascarado, nem no GET de
// configurações. Campo vazio preserva o que já estava. Quando a infraestrutura
// fornece o segredo por cofre (segredo do Worker META_APP_SECRET), a tela só
// mostra a origem e o estado, e gravar no banco fica bloqueado.

import { HttpError, errorResponse, json, readJson, text } from '../../../../functions/api/_utils.js';
import { chaveDisponivel, cifrar } from '../_cripto.js';
import { ambienteAtual, contextoSegredo, exigirCsrf, exigirPlataforma, registrar } from '../_hub.js';

export async function onRequestPut({ request, env }) {
  try {
    const { sessao, negado } = await exigirPlataforma(request, env);
    if (negado) return negado;
    await exigirCsrf(request, sessao);

    if (String(env?.META_APP_SECRET || '').trim()) {
      throw new HttpError(409, 'O App Secret já vem do cofre do servidor. Troque-o lá, não por aqui.');
    }
    if (!chaveDisponivel(env)) {
      throw new HttpError(503, 'A chave de criptografia do servidor não está configurada. Sem ela o segredo não pode ser gravado.');
    }

    const corpo = await readJson(request, 2_048);
    const valor = text(corpo.app_secret, { max: 256 });
    if (!valor) throw new HttpError(400, 'Informe o App Secret para substituir o atual.');
    if (valor.length < 16) throw new HttpError(400, 'Esse valor é curto demais para ser um App Secret.');

    const ambiente = ambienteAtual(env);
    const cifrado = await cifrar(env, valor, contextoSegredo('meta_app_secret', ambiente));

    await env.DB.prepare(
      `INSERT INTO hub_secrets (escopo, ambiente, cifra, iv, versao_chave, aad, origem, atualizado_em, atualizado_por)
       VALUES ('meta_app_secret', ?, ?, ?, ?, ?, 'banco', datetime('now'), ?)
       ON CONFLICT(escopo, ambiente) DO UPDATE SET
         cifra = excluded.cifra, iv = excluded.iv, versao_chave = excluded.versao_chave,
         aad = excluded.aad, origem = 'banco', atualizado_em = datetime('now'),
         atualizado_por = excluded.atualizado_por`
    ).bind(ambiente, cifrado.cifra, cifrado.iv, cifrado.versao_chave, cifrado.aad, sessao.email).run();

    await registrar(env, { ator: sessao.email, acao: 'gravar_app_secret', alvo: ambiente });
    // Resposta sem o valor, de propósito.
    return json({ ok: true, cadastrado: true, origem: 'banco' });
  } catch (erro) { return errorResponse(erro); }
}
