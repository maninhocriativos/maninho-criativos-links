// Importa para o nosso R2 um vídeo que está no Google Drive, e lista ou apaga
// o que já foi importado. Depois da importação o Drive sai do caminho: quem
// serve o vídeo é a própria página da Manitinha, pelo bucket.
//
// Por que importar em vez de apontar para o Drive a cada visualização: buscar
// no Drive toda vez faz o Google estrangular o tráfego ("download quota
// exceeded") e o vídeo para de abrir. Aqui o Drive é lido UMA vez.
import { requireAuth } from './_auth.js';
import { errorResponse, HttpError, json, readJson, text } from '../_utils.js';

export const PREFIXO = 'manitinha-videos/';
const MAX_BYTES = 300 * 1024 * 1024;

const TIPOS = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
};

/** O id do arquivo em qualquer uma das formas de link que o Drive gera. */
export function idDoDrive(link) {
  const texto = String(link || '');
  const achado = texto.match(/\/file\/d\/([\w-]{10,})/) || texto.match(/[?&]id=([\w-]{10,})/);
  return achado ? achado[1] : null;
}

/** Nome do arquivo no bucket: só minúsculas, números e hífen. */
function nomeDoVideo(value) {
  const limpo = text(value, { required: true, max: 40 })
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (!limpo) throw new HttpError(400, 'Dê um nome ao vídeo (ex.: sol-de-verao)');
  return limpo;
}

/**
 * Os dois caminhos para ler o arquivo, em ordem. O primeiro só existe se houver
 * GOOGLE_API_KEY configurada; o segundo é o endereço público, que já traz o
 * "confirm" do aviso de antivírus que aparece em arquivo grande.
 */
function enderecos(id, env) {
  const chave = String(env?.GOOGLE_API_KEY || '').trim();
  return [
    ...(chave ? [`https://www.googleapis.com/drive/v3/files/${id}?alt=media&key=${encodeURIComponent(chave)}`] : []),
    `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`,
  ];
}

/**
 * Busca o arquivo no Drive. Confere que veio vídeo de verdade: o Drive responde
 * 200 com uma PÁGINA HTML quando o arquivo não é público ou quando quer
 * confirmação, e gravar esse HTML como se fosse o vídeo seria pior que falhar.
 */
async function buscarNoDrive(id, env) {
  const motivos = [];
  for (const endereco of enderecos(id, env)) {
    let resposta;
    try {
      resposta = await fetch(endereco, { redirect: 'follow' });
    } catch {
      motivos.push('não foi possível falar com o Google');
      continue;
    }
    if (!resposta.ok) {
      motivos.push(`o Google respondeu ${resposta.status}`);
      continue;
    }
    const tipo = (resposta.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!TIPOS[tipo]) {
      // Quase sempre text/html: arquivo não está como "qualquer pessoa com o link".
      motivos.push(tipo.includes('html')
        ? 'o Google devolveu uma página em vez do arquivo (o vídeo provavelmente não está compartilhado com "qualquer pessoa com o link")'
        : `o arquivo não é vídeo (${tipo || 'tipo desconhecido'})`);
      continue;
    }
    const tamanho = Number(resposta.headers.get('content-length') || 0);
    if (tamanho > MAX_BYTES) {
      throw new HttpError(413, `O vídeo tem ${(tamanho / 1048576).toFixed(0)} MB; o limite aqui é ${MAX_BYTES / 1048576} MB.`);
    }
    return { corpo: resposta.body, tipo, tamanho };
  }
  throw new HttpError(502, `Não consegui baixar o vídeo do Drive: ${motivos.join('; ')}.`);
}

function balde(env) {
  if (!env?.STORAGE) throw new HttpError(503, 'O armazenamento (R2) não está ligado neste ambiente');
  return env.STORAGE;
}

async function listar(env) {
  const { objects } = await balde(env).list({ prefix: PREFIXO });
  return json({
    videos: (objects || []).map(o => ({
      nome: o.key.slice(PREFIXO.length).replace(/\.[a-z0-9]+$/, ''),
      arquivo: o.key.slice(PREFIXO.length),
      bytes: o.size,
      enviado_em: o.uploaded,
      endereco: `https://linksmanitinha.maninhocriativos.com.br/video/${o.key.slice(PREFIXO.length)}`,
    })),
  });
}

async function importar(request, env) {
  const corpo = await readJson(request, 4096);
  const nome = nomeDoVideo(corpo?.nome);
  const id = idDoDrive(corpo?.link);
  if (!id) throw new HttpError(400, 'Cole o link de compartilhamento do vídeo no Google Drive');

  const { corpo: fluxo, tipo, tamanho } = await buscarNoDrive(id, env);
  const arquivo = `${nome}.${TIPOS[tipo]}`;
  // Vai direto do Google para o R2, sem passar inteiro pela memória do Worker.
  await balde(env).put(PREFIXO + arquivo, fluxo, {
    httpMetadata: { contentType: tipo, cacheControl: 'public, max-age=31536000, immutable' },
    customMetadata: { origem: `drive:${id}`, importado_em: new Date().toISOString() },
  });
  const salvo = await balde(env).head(PREFIXO + arquivo);
  if (!salvo) throw new HttpError(502, 'O vídeo não ficou salvo no bucket. Tente de novo.');
  return json({
    ok: true,
    arquivo,
    bytes: salvo.size,
    esperado: tamanho || null,
    endereco: `https://linksmanitinha.maninhocriativos.com.br/video/${arquivo}`,
  }, 201);
}

async function apagar(request, env) {
  const arquivo = new URL(request.url).searchParams.get('arquivo') || '';
  if (!/^[a-z0-9-]+\.(mp4|webm|mov)$/.test(arquivo)) throw new HttpError(400, 'Informe o arquivo a apagar');
  await balde(env).delete(PREFIXO + arquivo);
  return json({ ok: true });
}

export async function onRequestGet({ request, env }) {
  try {
    const negado = await requireAuth(request, env); if (negado) return negado;
    return await listar(env);
  } catch (erro) { return errorResponse(erro); }
}

export async function onRequestPost({ request, env }) {
  try {
    const negado = await requireAuth(request, env); if (negado) return negado;
    return await importar(request, env);
  } catch (erro) { return errorResponse(erro); }
}

export async function onRequestDelete({ request, env }) {
  try {
    const negado = await requireAuth(request, env); if (negado) return negado;
    return await apagar(request, env);
  } catch (erro) { return errorResponse(erro); }
}
