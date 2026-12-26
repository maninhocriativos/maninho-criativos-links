// Serve um vídeo da Manitinha direto do nosso R2 (prefixo manitinha-videos/).
// O arquivo chega aqui por importação do Drive, feita no painel
// (functions/api/admin/manitinha-videos.js do site de links) — nunca pelo deploy.
//
// Atende Range porque é o que faz o vídeo tocar sem baixar tudo e deixa arrastar
// a linha do tempo; sem isso o Safari nem começa a tocar.
const PREFIXO = 'manitinha-videos/';
const TIPOS = { mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };

const comum = tipo => ({
  'content-type': tipo,
  'accept-ranges': 'bytes',
  'cache-control': 'public, max-age=31536000, immutable',
  'x-content-type-options': 'nosniff',
});

export async function onRequestGet({ params, env, request }) {
  const arquivo = String(params.arquivo || '');
  // Nome fechado: sem barra, sem "..", só o que a importação sabe gravar.
  const casa = arquivo.match(/^([a-z0-9-]{1,40})\.(mp4|webm|mov)$/);
  if (!casa) return new Response('Vídeo não encontrado', { status: 404 });
  if (!env.STORAGE) return new Response('Armazenamento não configurado', { status: 503 });

  const chave = PREFIXO + arquivo;
  const tipo = TIPOS[casa[2]];
  const faixa = request.headers.get('range');

  if (!faixa) {
    const objeto = await env.STORAGE.get(chave);
    if (!objeto) return new Response('Vídeo não encontrado', { status: 404 });
    return new Response(objeto.body, {
      headers: { ...comum(tipo), 'content-length': String(objeto.size), etag: objeto.httpEtag },
    });
  }

  const pedaco = faixa.match(/^bytes=(\d*)-(\d*)$/);
  if (!pedaco || (!pedaco[1] && !pedaco[2])) return new Response('Range inválido', { status: 416 });
  const cabeca = await env.STORAGE.head(chave);
  if (!cabeca) return new Response('Vídeo não encontrado', { status: 404 });

  const total = cabeca.size;
  // "bytes=-500" são os últimos 500; "bytes=100-" é do 100 até o fim.
  const inicio = pedaco[1] ? Number(pedaco[1]) : Math.max(0, total - Number(pedaco[2]));
  const fim = pedaco[1] ? (pedaco[2] ? Math.min(Number(pedaco[2]), total - 1) : total - 1) : total - 1;
  if (!Number.isFinite(inicio) || inicio > fim || inicio >= total) {
    return new Response('Range fora do arquivo', { status: 416, headers: { 'content-range': `bytes */${total}` } });
  }

  const objeto = await env.STORAGE.get(chave, { range: { offset: inicio, length: fim - inicio + 1 } });
  if (!objeto) return new Response('Vídeo não encontrado', { status: 404 });
  return new Response(objeto.body, {
    status: 206,
    headers: {
      ...comum(tipo),
      'content-length': String(fim - inicio + 1),
      'content-range': `bytes ${inicio}-${fim}/${total}`,
      etag: cabeca.httpEtag,
    },
  });
}
