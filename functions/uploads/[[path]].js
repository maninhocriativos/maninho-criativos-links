export async function onRequestGet({ env, params }) {
  const path = Array.isArray(params.path) ? params.path.join('/') : params.path;
  // O mesmo bucket guarda recibos e anexos de conversas: por aqui só saem as imagens públicas.
  if (!/^(portfolio|signatures)\/[\w-]+\.\w+$/.test(path || '')) return new Response('Not found', { status: 404 });
  const object = await env.STORAGE.get(path);
  if (!object) return new Response('Not found', { status: 404 });
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  return new Response(object.body, { headers });
}
