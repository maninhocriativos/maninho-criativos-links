// URL temporária que a Meta usa para BUSCAR o arquivo que estamos enviando.
//
// Pública por necessidade: a Meta não aceita upload, ela vai buscar. A proteção
// é o token — aleatório de 32 bytes, de vida curta e descartado depois. Não
// lista nada, não aceita caminho, e serve só o objeto daquele token.

import { ler } from '../api/_midia.js';
import { resolverPublica } from '../api/_midia.js';

export async function onRequestGet({ env, params }) {
  const registro = await resolverPublica(env, String(params.token || ''));
  if (!registro) {
    return new Response('Link expirado.', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  try {
    const objeto = await ler(env, registro.chave);
    return new Response(objeto.body, {
      headers: {
        'Content-Type': registro.mime || 'application/octet-stream',
        'Content-Length': String(objeto.size),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'inline',
      },
    });
  } catch {
    return new Response('Arquivo indisponível.', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
}

// Alguns buscadores conferem o tamanho antes de baixar.
export const onRequestHead = onRequestGet;
