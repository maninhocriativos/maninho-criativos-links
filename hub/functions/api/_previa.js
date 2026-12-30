// Story, reel e publicação compartilhados: abrem dentro da conversa, ao vivo.
//
// A Meta proíbe guardar ou pôr em cache a mídia de um story e permite exibir pelo endereço que ela manda. Por isso o arquivo
// só passa por aqui, do endereço para a tela: nada vai para o R2 nem para o banco. Quando sai do ar lá, some daqui também.
//
// O CRM tem uma cópia desta lógica em functions/api/_lib/previaDoInstagram.ts. Mudou aqui? Mude lá.

const DA_META = /(^|\.)(fbsbx\.com|fbcdn\.net|cdninstagram\.com|instagram\.com)$/i;
const PUBLICACAO = /https:\/\/(?:www\.)?instagram\.com\/(?:[\w.]+\/)?(p|reels?|tv)\/([\w-]{5,40})/i;
const LE_DA_PAGINA = 400_000;
const TIPOS = { imagem: 'image/jpeg', video: 'video/mp4' };

function endereco(valor, base) {
  try {
    const url = new URL(valor, base);
    return url.protocol === 'https:' && !url.port && !url.username && DA_META.test(url.hostname) ? url.href : '';
  } catch { return ''; }
}

/** O endereço da publicação dentro de um texto ou de uma página, já no formato que o Instagram deixa incorporar. */
export function publicacaoEm(texto) {
  const achou = String(texto || '').replace(/\\u002f/gi, '/').replace(/\\\//g, '/').replace(/%3A/gi, ':').replace(/%2F/gi, '/').match(PUBLICACAO);
  if (!achou) return null;
  const abrir = `https://www.instagram.com/${/^reel/i.test(achou[1]) ? 'reel' : 'p'}/${achou[2]}/`;
  return { tipo: 'publicacao', embed: `${abrir}embed/`, abrir };
}

/** Lê só o começo e solta a conexão: serve para reconhecer o arquivo e para achar o endereço numa página. */
async function comeco(resposta, limite) {
  const leitor = resposta.body?.getReader();
  if (!leitor) return new Uint8Array();
  const partes = []; let total = 0;
  while (total < limite) {
    const { done, value } = await leitor.read();
    if (done) break;
    partes.push(value); total += value.length;
  }
  await leitor.cancel().catch(() => {});
  const tudo = new Uint8Array(total); let em = 0;
  for (const p of partes) { tudo.set(p, em); em += p.length; }
  return tudo;
}

function tipoPelosBytes(b) {
  const letras = String.fromCharCode(...b.slice(0, 12));
  if ((b[0] === 0xff && b[1] === 0xd8) || letras.startsWith('\u0089PNG') || letras.startsWith('GIF8') || (letras.startsWith('RIFF') && letras.endsWith('WEBP'))) return 'imagem';
  return letras.slice(4, 8) === 'ftyp' ? 'video' : '';
}
const tipoPeloMime = mime => (/^image\/(jpeg|png|webp|gif)$/.test(mime) ? 'imagem' : /^video\/(mp4|webm|quicktime)$/.test(mime) ? 'video' : '');

/** Segue os desvios um a um: nenhum pode levar para fora da Meta. */
async function buscar(url, { faixa, busca = fetch } = {}) {
  let atual = endereco(url);
  for (let salto = 0; atual && salto < 5; salto++) {
    const publicacao = publicacaoEm(atual);
    if (publicacao) return { publicacao };
    const resposta = await busca(atual, { redirect: 'manual', headers: faixa ? { Range: faixa } : {}, signal: AbortSignal.timeout(20_000) });
    if (resposta.status < 300 || resposta.status >= 400) return { resposta };
    await resposta.body?.cancel().catch(() => {});
    atual = endereco(resposta.headers.get('location') || '', atual);
  }
  return {};
}

/** O que é: imagem, video, publicacao, fora_do_ar (o Instagram tirou) ou falhou (vale tentar de novo). */
export async function reconhecer(url, { busca } = {}) {
  try {
    const { publicacao, resposta } = await buscar(url, { busca });
    if (publicacao) return publicacao;
    if (!resposta) return { tipo: 'fora_do_ar' };
    if (!resposta.ok) {
      await resposta.body?.cancel().catch(() => {});
      return { tipo: resposta.status >= 500 || resposta.status === 429 ? 'falhou' : 'fora_do_ar' };
    }
    const mime = (resposta.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const pagina = mime === 'text/html', dito = tipoPeloMime(mime);
    if (dito) { await resposta.body?.cancel().catch(() => {}); return { tipo: dito }; }
    const bytes = await comeco(resposta, pagina ? LE_DA_PAGINA : 12);
    if (pagina) return publicacaoEm(new TextDecoder().decode(bytes)) || { tipo: 'fora_do_ar' };
    return { tipo: tipoPelosBytes(bytes) || 'fora_do_ar' };
  } catch { return { tipo: 'falhou' }; }
}

/** Passa o arquivo adiante, inteiro ou só a parte pedida. `como` vale quando a Meta não diz o tipo. */
export async function transmitir(url, { faixa = '', como = '', busca } = {}) {
  const negar = status => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
  try {
    const { resposta } = await buscar(url, { faixa: /^bytes=\d*-\d*$/.test(faixa) ? faixa : '', busca });
    if (!resposta) return negar(404);
    const mime = (resposta.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const generico = !mime || mime === 'application/octet-stream' || mime === 'binary/octet-stream';
    const tipo = tipoPeloMime(mime) ? mime : generico ? TIPOS[como] : '';
    if (!resposta.ok || !tipo) { await resposta.body?.cancel().catch(() => {}); return negar(404); }
    const headers = new Headers({
      'Content-Type': tipo, 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff',
    });
    for (const nome of ['content-length', 'content-range', 'accept-ranges']) if (resposta.headers.get(nome)) headers.set(nome, resposta.headers.get(nome));
    return new Response(resposta.body, { status: resposta.status === 206 ? 206 : 200, headers });
  } catch { return negar(502); }
}
