// Identidade do contato: troca o IGSID do webhook por nome, @usuário e foto.
//
// O webhook da Meta entrega só um número (o IGSID). A Instagram User Profile
// API troca esse número por perfil, mas com três ressalvas que moldam este
// arquivo:
//
//   • A URL da foto EXPIRA. Guardar para sempre não funciona: por isso existe
//     `perfil_atualizado_em` e uma validade curta.
//   • A consulta FALHA para parte dos contatos (privacidade, conta de teste,
//     acesso do app). Falhar é normal; a conversa segue funcionando com o
//     identificador. Contamos as tentativas para não bater na API à toa.
//   • É uma chamada por contato. Fazemos em lote pequeno e fora do caminho da
//     resposta, para a caixa de entrada não ficar lenta.

import { decifrar } from './_cripto.js';
import { contextoDoToken } from './_instagram.js';
import { baixarAnexo, consultarPerfilUsuario, limparParaLog } from './_meta.js';
import { PREFIXO, guardar, tipoReal } from './_midia.js';

// A foto vale menos de um dia: renovamos antes de a URL morrer.
export const VALIDADE_HORAS = 20;
// Depois disso, só tenta de novo passada uma semana.
export const MAX_TENTATIVAS = 4;
export const ESPERA_APOS_FALHAS_HORAS = 24 * 7;

/**
 * Conversas que precisam de perfil: nunca buscadas, vencidas, ou que falharam
 * poucas vezes. Traz junto o material do token, para decifrar uma vez por
 * autorização em vez de uma vez por conversa.
 */
export async function conversasPendentes(env, { companyId, ambiente, limite = 8 }) {
  const linhas = await env.DB.prepare(
    `SELECT c.id, c.company_id, c.participante_id, c.perfil_tentativas, c.perfil_atualizado_em,
            ig.ig_user_id, ig.status AS conta_status,
            a.id AS autorizacao_id, a.ambiente AS autorizacao_ambiente,
            a.meta_app_id AS autorizacao_app, a.company_id AS autorizacao_empresa,
            a.token_cifra, a.token_iv, a.token_versao_chave, a.token_aad, a.status AS autorizacao_status
       FROM hub_conversations c
       JOIN hub_ig_accounts ig ON ig.id = c.ig_account_id
       JOIN hub_authorizations a ON a.id = ig.authorization_id
      WHERE c.company_id = ?
        AND ig.ambiente = ?
        AND ig.status NOT IN ('desconectado', 'reconexao_necessaria')
        AND a.status = 'autorizado'
        AND a.token_cifra <> ''
        AND (
          c.perfil_atualizado_em IS NULL
          OR (c.perfil_tentativas < ?
              AND c.perfil_atualizado_em <= datetime('now', ?))
          OR (c.perfil_tentativas >= ?
              AND c.perfil_atualizado_em <= datetime('now', ?))
        )
      ORDER BY c.perfil_atualizado_em IS NOT NULL, c.ultima_mensagem_em DESC
      LIMIT ?`
  ).bind(
    companyId, ambiente,
    MAX_TENTATIVAS, `-${VALIDADE_HORAS} hours`,
    MAX_TENTATIVAS, `-${ESPERA_APOS_FALHAS_HORAS} hours`,
    limite,
  ).all();
  return linhas.results || [];
}

/** Guarda uma cópia da foto, sempre no mesmo lugar: a nova entra por cima da antiga. Sem foto, fica a que havia. */
async function guardarFoto(env, conversa, url) {
  if (!url || !env.MIDIA) return;
  try {
    const { corpo, mime } = await baixarAnexo(env, { url });
    const tipo = tipoReal(corpo, mime);
    if (!/^image\/(jpeg|png|webp)$/.test(tipo) || corpo.byteLength > 2_000_000) return;
    const chave = `${PREFIXO}/${conversa.company_id}/${conversa.id}/perfil`;
    await guardar(env, { chave, corpo, mime: tipo });
    await env.DB.prepare('UPDATE hub_conversations SET foto_chave = ? WHERE id = ?').bind(chave, conversa.id).run();
  } catch (erro) {
    console.error(JSON.stringify({ level: 'warn', scope: 'hub:foto', message: limparParaLog(erro?.message) }));
  }
}

/** Endereço da foto dentro do próprio Hub. A versão muda quando a foto é renovada. */
export const fotoDeExibicao = linha => (linha.foto_chave ? `/api/foto/${linha.id}?v=${encodeURIComponent(linha.perfil_atualizado_em || '')}` : linha.participante_foto || '');

async function gravarSucesso(env, conversaId, perfil) {
  await env.DB.prepare(
    `UPDATE hub_conversations
        SET participante_nome = ?, participante_username = ?, participante_foto = ?,
            perfil_atualizado_em = datetime('now'), perfil_tentativas = 0, perfil_erro = ''
      WHERE id = ?`
  ).bind(perfil.nome || '', perfil.username || '', perfil.foto || '', conversaId).run();
}

async function gravarFalha(env, conversaId, motivo) {
  await env.DB.prepare(
    `UPDATE hub_conversations
        SET perfil_atualizado_em = datetime('now'),
            perfil_tentativas = perfil_tentativas + 1,
            perfil_erro = ?
      WHERE id = ?`
  ).bind(String(motivo || '').slice(0, 180), conversaId).run();
}

/**
 * Atualiza o perfil de até `limite` conversas da empresa.
 * Nunca lança: é chamado em segundo plano e uma falha aqui não pode derrubar a
 * caixa de entrada.
 */
export async function atualizarPerfis(env, { companyId, ambiente, graphVersion, limite = 8 }) {
  const resultado = { tentadas: 0, resolvidas: 0, falharam: 0 };
  let pendentes = [];
  try {
    pendentes = await conversasPendentes(env, { companyId, ambiente, limite });
  } catch (erro) {
    console.error(JSON.stringify({ level: 'error', scope: 'hub:perfis', message: limparParaLog(erro?.message) }));
    return resultado;
  }
  if (!pendentes.length) return resultado;

  // Um token por autorização, decifrado uma vez só.
  const tokens = new Map();
  for (const conversa of pendentes) {
    resultado.tentadas += 1;
    try {
      if (!tokens.has(conversa.autorizacao_id)) {
        tokens.set(conversa.autorizacao_id, await decifrar(env, {
          cifra: conversa.token_cifra,
          iv: conversa.token_iv,
          versao_chave: conversa.token_versao_chave,
          aad: conversa.token_aad,
        }, contextoDoToken({
          id: conversa.autorizacao_id,
          ambiente: conversa.autorizacao_ambiente,
          meta_app_id: conversa.autorizacao_app,
          company_id: conversa.autorizacao_empresa,
        })));
      }
      const token = tokens.get(conversa.autorizacao_id);
      const perfil = await consultarPerfilUsuario(env, {
        igsid: conversa.participante_id,
        token,
        graphVersion,
        host: env.HUB_GRAPH_HOST_ENVIO || undefined,
      });

      if (perfil.ok) {
        await gravarSucesso(env, conversa.id, perfil);
        await guardarFoto(env, conversa, perfil.foto);
        resultado.resolvidas += 1;
      } else {
        await gravarFalha(env, conversa.id, perfil.motivo);
        resultado.falharam += 1;
      }
    } catch (erro) {
      // Token ilegível, rede fora, qualquer coisa: conta a tentativa e segue.
      resultado.falharam += 1;
      try { await gravarFalha(env, conversa.id, erro?.message); } catch { /* nada a fazer */ }
      console.error(JSON.stringify({ level: 'error', scope: 'hub:perfis', message: limparParaLog(erro?.message) }));
    }
  }
  return resultado;
}

/** Nome que aparece na tela, na melhor forma disponível. */
export function nomeDeExibicao(conversa) {
  if (conversa.participante_nome) return conversa.participante_nome;
  if (conversa.participante_username) return `@${conversa.participante_username}`;
  return 'Contato do Instagram';
}

/** Segunda linha do cabeçalho: o @ quando ele não é o próprio título. */
export function arrobaDeExibicao(conversa) {
  if (!conversa.participante_username) return '';
  if (!conversa.participante_nome) return '';
  return `@${conversa.participante_username}`;
}
