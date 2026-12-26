// Áudio e imagem do Direct: guardar, servir e publicar.
//
// Duas pontas, e as duas têm a mesma pegadinha: **as URLs da Meta expiram**.
//
//   Recebendo — o webhook traz uma URL assinada e temporária. Se a gente só
//   guardasse o endereço, o áudio de hoje não tocaria amanhã. Então baixamos o
//   arquivo e guardamos no R2.
//
//   Enviando — a Meta não aceita upload: ela quer uma URL pública e vai buscar
//   o arquivo. Então subimos para o R2 e publicamos um link aleatório, de vida
//   curta, que some depois.

import { HttpError } from '../../../functions/api/_utils.js';
import { hashDe, valorAleatorio } from './_cripto.js';
import { baixarAnexo, limparParaLog } from './_meta.js';
import { contextoDoToken } from './_instagram.js';
import { decifrar } from './_cripto.js';

export const LIMITE_BYTES = 25 * 1024 * 1024;
export const PREFIXO = 'hub-midia';
// Tempo que a Meta tem para buscar o arquivo que estamos enviando.
export const MINUTOS_PUBLICO = 20;

const POR_MIME = [
  [/^image\//, 'imagem'],
  [/^audio\//, 'audio'],
  [/^video\//, 'video'],
];

const EXTENSOES = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg',
  'audio/webm': 'webm', 'audio/wav': 'wav',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
};

export function tipoPorMime(mime) {
  const limpo = String(mime || '').split(';')[0].trim().toLowerCase();
  for (const [padrao, tipo] of POR_MIME) if (padrao.test(limpo)) return tipo;
  return 'arquivo';
}

export function extensaoPorMime(mime) {
  const limpo = String(mime || '').split(';')[0].trim().toLowerCase();
  return EXTENSOES[limpo] || 'bin';
}

export function chaveNova({ companyId, conversaId, mime }) {
  return `${PREFIXO}/${companyId}/${conversaId}/${Date.now()}-${valorAleatorio(10)}.${extensaoPorMime(mime)}`;
}

function bucket(env) {
  if (!env?.MIDIA) throw new HttpError(503, 'O armazenamento de mídia não está configurado no servidor.');
  return env.MIDIA;
}

export async function guardar(env, { chave, corpo, mime }) {
  const tamanho = corpo?.byteLength ?? corpo?.length ?? 0;
  if (!tamanho) throw new HttpError(400, 'Arquivo vazio.');
  if (tamanho > LIMITE_BYTES) throw new HttpError(413, 'Arquivo grande demais. O limite é 25 MB.');
  await bucket(env).put(chave, corpo, {
    httpMetadata: { contentType: mime || 'application/octet-stream' },
  });
  return { chave, bytes: tamanho, mime };
}

export async function ler(env, chave) {
  const objeto = await bucket(env).get(chave);
  if (!objeto) throw new HttpError(404, 'Arquivo não encontrado.');
  return objeto;
}

/**
 * Baixa da Meta o que ainda está pendente e guarda no R2.
 * Nunca lança: roda em segundo plano e não pode derrubar o webhook.
 */
export async function ingerirPendentes(env, { limite = 5 } = {}) {
  const resultado = { tentadas: 0, guardadas: 0, falharam: 0 };
  let pendentes = [];
  try {
    const linhas = await env.DB.prepare(
      `SELECT m.id, m.midia_origem, m.midia_tipo, c.company_id, c.id AS conversa_id,
              a.id AS autorizacao_id, a.ambiente, a.meta_app_id, a.company_id AS autorizacao_empresa,
              a.token_cifra, a.token_iv, a.token_versao_chave, a.token_aad
         FROM hub_messages m
         JOIN hub_conversations c ON c.id = m.conversation_id
         JOIN hub_ig_accounts ig ON ig.id = c.ig_account_id
         JOIN hub_authorizations a ON a.id = ig.authorization_id
        WHERE m.midia_status = 'pendente' AND m.midia_origem <> '' AND a.token_cifra <> ''
        ORDER BY m.id DESC LIMIT ?`
    ).bind(limite).all();
    pendentes = linhas.results || [];
  } catch (erro) {
    console.error(JSON.stringify({ level: 'error', scope: 'hub:midia', message: limparParaLog(erro?.message) }));
    return resultado;
  }

  const tokens = new Map();
  for (const linha of pendentes) {
    resultado.tentadas += 1;
    try {
      if (!tokens.has(linha.autorizacao_id)) {
        tokens.set(linha.autorizacao_id, await decifrar(env, {
          cifra: linha.token_cifra, iv: linha.token_iv,
          versao_chave: linha.token_versao_chave, aad: linha.token_aad,
        }, contextoDoToken({
          id: linha.autorizacao_id, ambiente: linha.ambiente,
          meta_app_id: linha.meta_app_id, company_id: linha.autorizacao_empresa,
        })));
      }
      const { corpo, mime } = await baixarAnexo(env, { url: linha.midia_origem, token: tokens.get(linha.autorizacao_id) });
      const chave = chaveNova({ companyId: linha.company_id, conversaId: linha.conversa_id, mime });
      const guardada = await guardar(env, { chave, corpo, mime });

      await env.DB.prepare(
        `UPDATE hub_messages
            SET midia_chave = ?, midia_mime = ?, midia_bytes = ?, midia_status = 'guardada',
                midia_erro = '', midia_origem = ''
          WHERE id = ?`
      ).bind(guardada.chave, guardada.mime, guardada.bytes, linha.id).run();
      resultado.guardadas += 1;
    } catch (erro) {
      resultado.falharam += 1;
      // A URL da Meta expira rápido: depois de falhar, não adianta insistir.
      await env.DB.prepare(
        `UPDATE hub_messages SET midia_status = 'falhou', midia_erro = ? WHERE id = ?`
      ).bind(String(erro?.message || 'falha ao baixar').slice(0, 180), linha.id).run().catch(() => {});
      console.error(JSON.stringify({ level: 'error', scope: 'hub:midia', message: limparParaLog(erro?.message) }));
    }
  }
  return resultado;
}

/**
 * Publica uma URL temporária e opaca para a Meta buscar o arquivo.
 * O link é aleatório, vale poucos minutos e some sozinho.
 */
export async function publicar(env, { chave, mime, companyId, origem, minutos = MINUTOS_PUBLICO }) {
  const token = valorAleatorio(32);
  await env.DB.prepare(`DELETE FROM hub_midia_publica WHERE expira_em <= datetime('now')`).run().catch(() => {});
  await env.DB.prepare(
    `INSERT INTO hub_midia_publica (token_hash, chave, mime, company_id, expira_em)
     VALUES (?, ?, ?, ?, datetime('now', ?))`
  ).bind(await hashDe(token), chave, mime || 'application/octet-stream', companyId, `+${minutos} minutes`).run();
  return { token, url: `${origem}/midia-publica/${token}` };
}

export async function resolverPublica(env, token) {
  if (!token || String(token).length < 20) return null;
  const linha = await env.DB.prepare(
    `SELECT chave, mime FROM hub_midia_publica WHERE token_hash = ? AND expira_em > datetime('now')`
  ).bind(await hashDe(token)).first();
  if (!linha) return null;
  await env.DB.prepare(`UPDATE hub_midia_publica SET acessos = acessos + 1 WHERE token_hash = ?`)
    .bind(await hashDe(token)).run().catch(() => {});
  return linha;
}

/** Só estes tipos entram no envio, e só até o limite. */
export function validarEnvio({ mime, bytes }) {
  const tipo = tipoPorMime(mime);
  if (!['imagem', 'audio', 'video'].includes(tipo)) {
    throw new HttpError(400, 'Só dá para enviar imagem, áudio ou vídeo por aqui.');
  }
  if (!bytes) throw new HttpError(400, 'Arquivo vazio.');
  if (bytes > LIMITE_BYTES) throw new HttpError(413, 'Arquivo grande demais. O limite é 25 MB.');
  return tipo;
}
