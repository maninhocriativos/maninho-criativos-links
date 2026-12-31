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

import { HttpError, json } from '../../../functions/api/_utils.js';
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
  'application/pdf': 'pdf', 'text/plain': 'txt', 'text/csv': 'csv', 'application/zip': 'zip',
  'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
};

/** Só estes abrem dentro da página. O resto, inclusive HTML, é sempre baixado. */
export const ABRE_NA_TELA = /^(image\/(jpeg|png|webp|gif)|audio\/[\w.+-]+|video\/(mp4|quicktime|webm|3gpp|ogg))$/i;

/**
 * O tipo de verdade, pelos primeiros bytes: a CDN às vezes responde genérico, e áudio de voz chega como video/mp4.
 * Uma página no lugar do arquivo não é mídia: devolve text/html e quem chama recusa.
 */
export function tipoReal(corpo, mime, declarado = '') {
  const b = new Uint8Array(corpo.slice(0, 64)), letras = String.fromCharCode(...b);
  const de = (inicio, texto) => letras.slice(inicio, inicio + texto.length) === texto;
  if (/^\s*(<!doctype html|<html|<head|<script)/i.test(letras.replace(/^\u00ef\u00bb\u00bf/, ''))) return 'text/html';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (de(0, '\u0089PNG')) return 'image/png';
  if (de(0, 'GIF8')) return 'image/gif';
  if (de(0, 'RIFF') && de(8, 'WEBP')) return 'image/webp';
  if (de(0, 'RIFF') && de(8, 'WAVE')) return 'audio/wav';
  if (de(0, '%PDF')) return 'application/pdf';
  if (de(4, 'ftyp')) return declarado === 'audio' || de(8, 'M4A') ? 'audio/mp4' : de(8, 'qt') ? 'video/quicktime' : 'video/mp4';
  if (de(0, 'OggS')) return declarado === 'video' ? 'video/ogg' : 'audio/ogg';
  if (de(0, 'ID3')) return 'audio/mpeg';
  const limpo = String(mime || '').split(';')[0].trim().toLowerCase();
  if (declarado === 'audio' && /^video\//.test(limpo)) return limpo.replace('video/', 'audio/');
  return limpo || 'application/octet-stream';
}

/** Apaga um arquivo guardado. Falhar aqui não pode parar quem chamou. */
export const apagar = (env, chave) => (chave ? env?.MIDIA?.delete(chave).catch(() => {}) : undefined);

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
      const baixar = () => baixarAnexo(env, { url: linha.midia_origem, token: tokens.get(linha.autorizacao_id) });
      const { corpo, mime: dito } = await baixar().catch(baixar);
      const mime = tipoReal(corpo, dito, linha.midia_tipo);
      if (mime === 'text/html') throw new HttpError(415, 'A Meta entregou uma página no lugar do arquivo.');
      const chave = chaveNova({ companyId: linha.company_id, conversaId: linha.conversa_id, mime });
      const guardada = await guardar(env, { chave, corpo, mime });

      const gravada = await env.DB.prepare(
        `UPDATE hub_messages
            SET midia_chave = ?, midia_mime = ?, midia_bytes = ?, midia_status = 'guardada',
                midia_erro = '', midia_origem = '', midia_tipo = ?
          WHERE id = ? AND midia_status = 'pendente'`
      ).bind(guardada.chave, guardada.mime, guardada.bytes, tipoPorMime(mime) === 'arquivo' ? linha.midia_tipo : tipoPorMime(mime), linha.id).run();
      // Apagada pela pessoa, ou guardada por outra chamada, enquanto baixava: esta cópia não fica.
      if (!gravada.meta?.changes) { await apagar(env, chave); continue; }
      resultado.guardadas += 1;
    } catch (erro) {
      resultado.falharam += 1;
      // A URL da Meta expira rápido: depois de falhar, não adianta insistir.
      await env.DB.prepare(
        `UPDATE hub_messages SET midia_status = 'falhou', midia_erro = ? WHERE id = ? AND midia_status = 'pendente'`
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

/** Entrega o arquivo de uma mensagem que a rota JÁ autorizou. Suporta Range, para áudio e vídeo pularem no meio. */
export async function servirArquivo(request, env, linha, id) {
  if (linha.midia_status !== 'guardada' || !linha.midia_chave) {
    return json({ error: 'Arquivo ainda não disponível', estado: linha.midia_status || 'ausente' }, 409);
  }

  const faixa = request.headers.get('Range');
  const objeto = await ler(env, linha.midia_chave);
  const mime = linha.midia_mime || objeto.httpMetadata?.contentType || 'application/octet-stream';

  const abre = ABRE_NA_TELA.test(mime), nome = linha.midia_nome || `arquivo-${id}.${extensaoPorMime(mime)}`;
  const cabecalhos = {
    'Content-Type': abre ? mime : 'application/octet-stream',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    // Mídia de conversa não entra em cache compartilhado.
    'Cache-Control': 'private, max-age=600',
    'Accept-Ranges': 'bytes',
    // O arquivo é exibido, nunca executado.
    'Content-Disposition': abre ? 'inline' : `attachment; filename*=UTF-8''${encodeURIComponent(nome).replace(/['()*]/g, '_')}`,
    'X-Content-Type-Options': 'nosniff',
  };

  if (faixa) {
    const encontrado = faixa.match(/bytes=(\d*)-(\d*)/);
    const total = objeto.size;
    const inicio = encontrado?.[1] ? Number(encontrado[1]) : 0;
    const fim = encontrado?.[2] ? Number(encontrado[2]) : total - 1;
    if (inicio < total && fim >= inicio) {
      const parcial = await env.MIDIA.get(linha.midia_chave, { range: { offset: inicio, length: fim - inicio + 1 } });
      return new Response(parcial.body, {
        status: 206,
        headers: { ...cabecalhos, 'Content-Range': `bytes ${inicio}-${fim}/${total}`, 'Content-Length': String(fim - inicio + 1) },
      });
    }
  }

  return new Response(objeto.body, { headers: { ...cabecalhos, 'Content-Length': String(objeto.size) } });
}
