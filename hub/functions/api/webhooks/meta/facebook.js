// Webhook das Páginas do Facebook (Messenger). Rota PÚBLICA para a Meta, com as mesmas travas do Instagram:
// primeiro a assinatura sobre os bytes originais, depois o JSON. Nada de conversa vai para log.

import { segredoDoApp } from '../../_hub.js';
import { assinaturaConfere } from '../../_meta.js';
import { completarMessenger, eventosDoMessenger, guardarEvento } from '../../_facebook.js';

// O aperto de mão é o mesmo: um aplicativo, um token de verificação.
export { onRequestGet } from './instagram.js';

const LIMITE_BYTES = 1_048_576;
const texto = (corpo, status = 200) => new Response(corpo, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });

export async function onRequestPost(contexto) {
  const { request, env } = contexto;
  if (Number(request.headers.get('content-length') || 0) > LIMITE_BYTES) return texto('Payload muito grande', 413);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > LIMITE_BYTES) return texto('Payload muito grande', 413);
  const segredo = await segredoDoApp(env).catch(() => ({ valor: '' }));
  if (!segredo.valor) return texto('Assinatura não verificável', 503);
  if (!(await assinaturaConfere(segredo.valor, bytes, request.headers.get('X-Hub-Signature-256')))) return texto('Assinatura inválida', 401);
  let payload;
  try { payload = JSON.parse(new TextDecoder().decode(bytes)); } catch { return texto('JSON inválido', 400); }

  let novos = 0, falhas = 0;
  for (const ev of eventosDoMessenger(payload)) {
    try { if (await guardarEvento(env, ev)) novos += 1; } catch {
      falhas += 1;
      console.error(JSON.stringify({ level: 'error', scope: 'hub:messenger', message: 'falha ao guardar evento' }));
    }
  }
  if (novos) {
    const tarefa = completarMessenger(env);
    if (typeof contexto.waitUntil === 'function') contexto.waitUntil(tarefa); else await tarefa;
  }
  // Falhou algum: a Meta reenvia, e o que já entrou não repete.
  return falhas ? texto('Tente de novo', 500) : texto('EVENT_RECEIVED');
}
