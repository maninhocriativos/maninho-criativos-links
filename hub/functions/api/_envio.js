// Envio de resposta pelo Direct — um caminho só.
//
// O painel do Hub e a API dos CRMs chamam daqui. Se a regra morasse em dois
// lugares, uma delas ia envelhecer: a janela de resposta da Meta, a resolução
// da conta pela conversa e a decisão de guardar ou não o texto têm de ser
// exatamente as mesmas nos dois.

import { HttpError } from '../../../functions/api/_utils.js';
import { guardaTexto, hashDoTexto, publicarEvento } from './_eventos.js';
import { contaAutorizada, marcarReconexao, tokenDaConta } from './_instagram.js';
import { dentroDaJanela, enviarMensagemDireta, enviarMidiaDireta } from './_meta.js';
import { chaveNova, guardar, publicar, validarEnvio } from './_midia.js';
import {
  consumirLimite, emEspera, limparFalhas, pausaAtiva,
  registrarBloqueio, registrarFalha,
} from './_seguranca.js';

export const LIMITE_TEXTO_BYTES = 1_000;

/**
 * A porta única por onde todo envio passa.
 *
 * Roda imediatamente antes de chamar a Meta — no painel, na API do CRM, em
 * fila, em robô e em reenvio. Nada aqui pode ser conferido no navegador: a
 * conversa já vem resolvida e conferida contra a empresa, e é dela que saem a
 * conta e o destinatário.
 *
 * Ordem de propósito: o que é decisão do dono (pausa) vem antes do que é
 * estado da conta (espera), que vem antes da regra da Meta (janela), que vem
 * antes do limite que consome cota.
 */
async function liberarEnvio(env, { empresa, conversa, origem, instalacaoId }) {
  const comum = {
    companyId: empresa?.id ?? null,
    contaId: conversa?.ig_account_id ?? null,
    instalacaoId: instalacaoId ?? null,
    origem,
  };
  const barrar = async (motivo, status, mensagem) => {
    await registrarBloqueio(env, { ...comum, motivo });
    const erro = new HttpError(status, mensagem);
    erro.codigo = motivo;
    throw erro;
  };

  // 1. A conversa tem de ter vínculo completo. Sem conta de origem resolvida
  // não existe envio: NUNCA se escolhe outro perfil como alternativa.
  if (!conversa?.id || !conversa?.ig_account_id) {
    await barrar('vinculo_incompleto', 409, 'Esta conversa não tem perfil de origem resolvido. O envio foi bloqueado.');
  }
  if (!conversa?.participante_id) {
    await barrar('destinatario_ausente', 409, 'Esta conversa não tem destinatário registrado. O envio foi bloqueado.');
  }
  if (!empresa?.id || Number(conversa.company_id ?? empresa.id) !== Number(empresa.id)) {
    await barrar('empresa_divergente', 403, 'Esta conversa não pertence à empresa da sessão.');
  }

  // 2. Autorização ativa.
  if (conversa.conta_status === 'reconexao_necessaria') {
    await barrar('reconexao_necessaria', 409, 'A conexão desta conta precisa ser refeita antes de responder.');
  }
  if (conversa.conta_status && !['ativo', 'pronto_para_teste', 'webhook_pendente'].includes(conversa.conta_status)) {
    await barrar('conta_inativa', 409, 'Este perfil não está ativo. O envio foi bloqueado.');
  }

  // 3. Pausa: decisão explícita do dono, geral, por empresa ou por perfil.
  // Vale inclusive para o que já estava na fila.
  const pausa = await pausaAtiva(env, { companyId: empresa.id, contaId: conversa.ig_account_id });
  if (pausa) await barrar('envio_pausado', 409, pausa.motivo);

  // 4. Espera progressiva por erro anterior. Permissão negada, revogação ou
  // restrição param de vez — nada de repetição infinita.
  const espera = await emEspera(env, conversa.ig_account_id);
  if (espera?.definitivo) await barrar('envio_interrompido', 409, espera.motivo);
  if (espera) await barrar('aguardando_recuo', 429, espera.motivo);

  // 5. Janela da Meta, do horário ORIGINAL da última mensagem recebida. Eco,
  // evento repetido e entrega atrasada não renovam isto — quem grava
  // ultima_entrada_em é só a mensagem de entrada, no webhook.
  const janela = dentroDaJanela(conversa.ultima_entrada_em);
  if (!janela.permitido) await barrar('janela_fechada', 409, janela.motivo);

  // 6. Limite interno. Consome cota, então fica por último.
  try {
    await consumirLimite(env, {
      companyId: empresa.id, contaId: conversa.ig_account_id, instalacaoId: instalacaoId || 0,
    });
  } catch (erro) {
    await registrarBloqueio(env, { ...comum, motivo: 'limite_interno' });
    throw erro;
  }

  return { janela };
}

/**
 * Traduz a falha da Meta em decisão: esperar ou parar. Nunca em "tentar por
 * outra conta, outro token ou outro canal".
 */
async function tratarFalhaDeEnvio(env, { conversa, erro, empresa, origem, instalacaoId }) {
  const status = Number(erro?.status || 0);
  await registrarFalha(env, {
    contaId: conversa.ig_account_id, status,
    motivo: status === 429 ? 'limite da Meta' : status >= 500 ? 'instabilidade da Meta' : 'recusa da Meta',
  });
  await registrarBloqueio(env, {
    companyId: empresa?.id ?? null, contaId: conversa.ig_account_id,
    instalacaoId: instalacaoId ?? null, origem, motivo: `meta_${status || 'erro'}`,
  });
  if (status === 409) {
    await marcarReconexao(env, { autorizacaoId: conversa.autorizacao_id || null, motivo: 'autorização revogada no envio' });
  }
}

/** Valida o texto antes de qualquer chamada externa. */
export function validarTexto(texto) {
  const limpo = typeof texto === 'string' ? texto.trim() : '';
  if (!limpo) throw new HttpError(400, 'Escreva a mensagem antes de enviar.');
  if (limpo.length > 1_000) throw new HttpError(400, 'A Meta aceita até 1.000 bytes por mensagem. Encurte o texto.');
  if (new TextEncoder().encode(limpo).byteLength > LIMITE_TEXTO_BYTES) {
    throw new HttpError(400, 'A Meta aceita até 1.000 bytes por mensagem. Encurte o texto.');
  }
  return limpo;
}

/**
 * Envia e registra. `conversa` já vem resolvida e conferida contra a empresa:
 * nunca receba aqui um id vindo direto do cliente.
 */
export async function enviarResposta(env, { empresa, conversa, texto, ambiente, graphVersion, instalacaoId = null }) {
  const mensagem = validarTexto(texto);
  const origem = instalacaoId ? 'crm' : 'painel';

  // Porta única: identidade, vínculo, autorização, pausa, espera, janela e
  // limite — tudo antes de qualquer byte sair para a Meta.
  await liberarEnvio(env, { empresa, conversa, origem, instalacaoId });

  // A conta sai da CONVERSA, e a autorização sai da conta. Só então o token
  // daquela autorização é decifrado em memória.
  const conta = await contaAutorizada(env, { companyId: empresa.id, contaId: conversa.ig_account_id, ambiente });
  const token = await tokenDaConta(env, conta);

  let enviado;
  try {
    enviado = await enviarMensagemDireta(env, {
      igUserId: conta.ig_user_id,
      destinatarioId: conversa.participante_id,
      texto: mensagem,
      token,
      graphVersion,
      host: env.HUB_GRAPH_HOST_ENVIO || undefined,
    });
  } catch (erro) {
    await tratarFalhaDeEnvio(env, {
      conversa: { ...conversa, autorizacao_id: conta.autorizacao_id },
      erro, empresa, origem, instalacaoId,
    });
    throw erro;
  }
  // Deu certo: a conta sai da espera.
  await limparFalhas(env, conversa.ig_account_id);

  const mid = enviado.mid || `local:${crypto.randomUUID()}`;
  const agora = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const guardar = guardaTexto(conversa.retencao_mensagens);
  const impressao = await hashDoTexto(mensagem);

  // eco_confirmado = 0: a Meta devolve um identificador aqui e outro no eco do
  // webhook, então é esta marca que permite reconciliar os dois.
  const gravacao = await env.DB.prepare(
    `INSERT OR IGNORE INTO hub_messages
       (conversation_id, direcao, mid, tipo, texto, texto_hash, status, ocorrido_em, eco_confirmado)
     VALUES (?, 'saida', ?, 'texto', ?, ?, 'enviada', ?, 0)`
  ).bind(conversa.id, mid, guardar ? mensagem : '', impressao, agora).run();

  await env.DB.prepare(`UPDATE hub_conversations SET ultima_mensagem_em = ?, nao_lidas = 0 WHERE id = ?`)
    .bind(agora, conversa.id).run();

  const linha = await env.DB.prepare(
    `SELECT id FROM hub_messages WHERE conversation_id = ? AND mid = ?`
  ).bind(conversa.id, mid).first();

  await publicarEvento(env, {
    companyId: empresa.id,
    tipo: 'mensagem.enviada',
    conversaId: conversa.id,
    contaId: conta.id,
    dados: {
      mid, tipo: 'texto', texto: mensagem, ocorrido_em: agora,
      participante_id: conversa.participante_id,
      origem: instalacaoId ? 'crm' : 'painel',
      conta: { id: conta.id, ig_user_id: conta.ig_user_id, username: conta.username },
    },
  });

  return {
    id: linha?.id ?? null,
    mid,
    ocorrido_em: agora,
    status: 'enviada',
    nova: Boolean(gravacao?.meta?.changes),
    conta: { id: conta.id, ig_user_id: conta.ig_user_id, username: conta.username },
  };
}

/**
 * Envia um anexo. O caminho é inverso ao do recebimento: o arquivo sobe para o
 * nosso armazenamento, ganha uma URL temporária e opaca, e é a Meta quem vai
 * buscar — ela não aceita upload direto.
 */
export async function enviarAnexo(env, { empresa, conversa, corpo, mime, duracao = 0, ambiente, graphVersion, origem, instalacaoId = null }) {
  const bytes = corpo?.byteLength ?? 0;
  const tipo = validarEnvio({ mime, bytes });

  const deOnde = instalacaoId ? 'crm' : 'painel';
  await liberarEnvio(env, { empresa, conversa, origem: deOnde, instalacaoId });
  if (!origem) throw new HttpError(503, 'A origem HTTPS do Hub não está configurada: a Meta não teria de onde buscar o arquivo.');

  const conta = await contaAutorizada(env, { companyId: empresa.id, contaId: conversa.ig_account_id, ambiente });
  const token = await tokenDaConta(env, conta);

  const chave = chaveNova({ companyId: empresa.id, conversaId: conversa.id, mime });
  const guardada = await guardar(env, { chave, corpo, mime });
  const publicada = await publicar(env, { chave, mime, companyId: empresa.id, origem });

  let enviado;
  try {
    enviado = await enviarMidiaDireta(env, {
      igUserId: conta.ig_user_id,
      destinatarioId: conversa.participante_id,
      tipo, url: publicada.url, token, graphVersion,
      host: env.HUB_GRAPH_HOST_ENVIO || undefined,
    });
  } catch (erro) {
    await tratarFalhaDeEnvio(env, {
      conversa: { ...conversa, autorizacao_id: conta.autorizacao_id },
      erro, empresa, origem: deOnde, instalacaoId,
    });
    throw erro;
  }
  await limparFalhas(env, conversa.ig_account_id);

  const mid = enviado.mid || `local:${crypto.randomUUID()}`;
  const agora = new Date().toISOString().replace('T', ' ').slice(0, 19);
  // A impressão do anexo é a da chave: dois envios do mesmo arquivo continuam
  // sendo duas mensagens, mas o eco encontra a certa.
  const impressao = await hashDoTexto(`anexo:${chave}`);

  await env.DB.prepare(
    `INSERT OR IGNORE INTO hub_messages
       (conversation_id, direcao, mid, tipo, texto, texto_hash, status, ocorrido_em, eco_confirmado,
        midia_tipo, midia_chave, midia_mime, midia_bytes, midia_duracao, midia_status)
     VALUES (?, 'saida', ?, 'texto', '', ?, 'enviada', ?, 0, ?, ?, ?, ?, ?, 'guardada')`
  ).bind(conversa.id, mid, impressao, agora, tipo, guardada.chave, guardada.mime, guardada.bytes, Math.max(0, Math.round(duracao) || 0)).run();

  await env.DB.prepare(`UPDATE hub_conversations SET ultima_mensagem_em = ?, nao_lidas = 0 WHERE id = ?`)
    .bind(agora, conversa.id).run();
  const linha = await env.DB.prepare(`SELECT id FROM hub_messages WHERE conversation_id = ? AND mid = ?`)
    .bind(conversa.id, mid).first();

  await publicarEvento(env, {
    companyId: empresa.id, tipo: 'mensagem.enviada', conversaId: conversa.id, contaId: conta.id,
    dados: {
      mid, tipo: 'texto', midia_tipo: tipo, texto: '', ocorrido_em: agora,
      participante_id: conversa.participante_id,
      origem: instalacaoId ? 'crm' : 'painel',
      conta: { id: conta.id, ig_user_id: conta.ig_user_id, username: conta.username },
    },
  });

  return {
    id: linha?.id ?? null, mid, ocorrido_em: agora, status: 'enviada',
    midia_tipo: tipo, midia_bytes: guardada.bytes,
    conta: { id: conta.id, ig_user_id: conta.ig_user_id, username: conta.username },
  };
}
