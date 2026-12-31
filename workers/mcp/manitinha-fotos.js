// Fotos e prints que a Manitinha ve, e o que ela anota de cada um para lembrar depois.
// A imagem so vai uma vez para o Claude; nas proximas leituras volta o texto que ela mesma escreveu.

export const MAX_FOTOS = 6;
const MAX_FOTO = 3.5 * 1024 * 1024, MAX_JUNTAS = 10 * 1024 * 1024;
const SO_GUARDADA = 'foto guardada'; // o que o CRM grava quando ainda ninguem leu (manitinhaLeitura.ts)

export function json(texto) {
  try { return texto ? JSON.parse(texto) : null; } catch { return null; }
}

export function base64(dados) {
  const b = new Uint8Array(dados);
  if (b.toBase64) return b.toBase64();
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

const mimeDe = midia => String(midia?.mime || '').split(';')[0].toLowerCase();
/** Foto, ou print mandado como arquivo. */
export const ehVideo = midia => midia?.tipo === 'video' || /^video\//.test(midia?.mime || '');
export const ehFoto = midia => ['imagem', 'documento'].includes(midia?.tipo) && /^image\/(jpeg|png|webp)$/.test(mimeDe(midia));

// PDF escaneado: o CRM guarda as primeiras paginas como imagem e anota quantas sao (pdfEscaneado.ts).
const PAGINAS = /(?:^|\n)paginas:([1-9])$/;
const paginasDe = (midia, lida) => (midia?.tipo === 'documento' && mimeDe(midia) === 'application/pdf' && lida?.estado === 'pronta' ? Number(PAGINAS.exec(String(lida.texto || ''))?.[1] || 0) : 0);

// O CRM ja baixou a foto. A chave e a de chaveDaMidia (functions/api/_lib/conversas.ts, no CRM).
async function buscarFoto(env, phone, m, pagina) {
  const midia = json(m.media);
  if (!env.CRM_ARQUIVOS) return null;
  try {
    const arquivo = await env.CRM_ARQUIVOS.get(`whatsapp/midia/${phone}/${m.timestamp}-${m.id.replace(/[^\w-]/g, '')}${pagina ? `-p${pagina}` : ''}`);
    if (!arquivo || arquivo.size > MAX_FOTO) return null;
    return { tamanho: arquivo.size, abrir: async () => ({ data: base64(await arquivo.arrayBuffer()), mimeType: pagina ? 'image/jpeg' : mimeDe(midia) }) };
  } catch { return null; }
}

/**
 * As fotos da lista que derem para abrir, numeradas: Map de id da mensagem para { numero, dados }. Pagina de PDF escaneado entra como `id#p2`.
 * Cabem poucas por leitura. `puladas` diz de cada uma que ficou de fora se ja foi vista ou se falta ver, e
 * `proxima` e o fotos_desde da leitura seguinte. Ficar de fora nao e falhar: ela ja disse a um cliente que
 * seis prints bons "nao abriram".
 */
export async function juntarFotos(env, phone, mensagens, desde = 0, leituras = new Map()) {
  const fotos = new Map(), puladas = new Map();
  const lista = [...new Map(mensagens.filter(Boolean).map(m => [m.id, m])).values()].flatMap(m => {
    const midia = json(m.media);
    if (ehFoto(midia)) return [{ m, chave: m.id }];
    return Array.from({ length: paginasDe(midia, leituras.get(m.id)) }, (_, i) => ({ m, chave: `${m.id}#p${i + 1}`, pagina: i + 1 }));
  });
  const inicio = Math.min(Math.max(Math.trunc(Number(desde)) || 0, 0), lista.length);
  let cabe = MAX_JUNTAS, proxima = null;
  for (const [i, { m, chave, pagina }] of lista.entries()) {
    if (i < inicio) { puladas.set(chave, 'ja_mostrada_antes'); continue; }
    const f = proxima === null && fotos.size < MAX_FOTOS ? await buscarFoto(env, phone, m, pagina) : null;
    if (proxima !== null || fotos.size >= MAX_FOTOS || (f && f.tamanho > cabe)) { proxima ??= i; puladas.set(chave, 'falta_ver'); continue; }
    if (!f) continue;
    const dados = await f.abrir().catch(() => null);
    if (!dados) continue;
    cabe -= f.tamanho;
    fotos.set(chave, { numero: inicio + fotos.size + 1, dados });
  }
  return Object.assign(fotos, { puladas, proxima });
}
/** Vai junto da leitura quando sobrou foto. */
export const faltamFotos = fotos => (fotos.proxima === null ? {} : {
  faltam_fotos: `Cabem ${MAX_FOTOS} por leitura. As marcadas com falta_ver abriram bem: antes de responder, chame esta ferramenta de novo com fotos_desde: ${fotos.proxima}. Nunca diga que elas falharam nem peça para mandar de novo.`,
});
export const FOTOS_DESDE = { type: 'integer', description: 'Só quando a leitura anterior trouxe faltam_fotos: o número que ela indicou' };
export const anexosDe = fotos => [...fotos.values()].flatMap(f => [{ type: 'text', text: `Foto ${f.numero}:` }, { type: 'image', ...f.dados }]);

/** O que ela ja anotou da foto, ou vazio. */
export const textoDaFoto = lida => {
  const t = lida?.estado === 'pronta' ? String(lida.texto || '') : '';
  return (t.startsWith(SO_GUARDADA) ? t.slice(SO_GUARDADA.length) : t).replace(PAGINAS, '').trim();
};

/** O que mostrar no lugar de uma foto, print ou PDF escaneado. Vazio quando a mensagem nao e nada disso. */
export function fotoDaMensagem(m, fotos, lida, corte) {
  const midia = json(m.media), paginas = paginasDe(midia, lida);
  if (!ehFoto(midia) && !paginas) return null;
  const visto = textoDaFoto(lida);
  if (paginas) {
    const chaves = Array.from({ length: paginas }, (_, i) => `${m.id}#p${i + 1}`), abertas = chaves.flatMap(c => (fotos.has(c) ? [fotos.get(c).numero] : []));
    const resto = chaves.map(c => fotos.puladas.get(c)).find(Boolean);
    if (abertas.length) return { pdf_escaneado: `primeiras páginas nas fotos ${abertas.join(', ')}`, id_da_foto: m.id, ...(resto === 'falta_ver' ? { foto: resto } : {}) };
    return visto ? { conteudo: visto.slice(0, corte) } : resto ? { foto: resto, id_da_foto: m.id } : { nao_deu_para_abrir: 'PDF escaneado: as páginas não abriram' };
  }
  const foto = fotos.get(m.id);
  if (foto) return { foto: foto.numero, id_da_foto: m.id };
  return visto ? { conteudo: visto.slice(0, corte) } : fotos.puladas.has(m.id) ? { foto: fotos.puladas.get(m.id), id_da_foto: m.id } : lida?.estado === 'lendo' || !lida ? null : { nao_deu_para_abrir: lida.motivo || 'a imagem não abriu' };
}

// Numero comprido (cartao, documento, telefone) e e-mail nao ficam guardados, nem se ela copiar do print.
const esconder = t => t.replace(/[^\s@]+@[^\s@]+/g, '[e-mail]').replace(/\d(?:[\s.-]?\d){6,}/g, '[número]').replace(/(\b(?:senhas?|cvv|token|c[oó]digo de (?:acesso|verifica[cç][aã]o))\b\s*(?:é|:|=)?\s*)\S+/giu, '$1[oculto]');

/** Guarda a leitura. So na conversa do pedido; quando e o dono, tambem na conversa que ele pediu para ver. */
export async function guardarFotosLidas(db, pedido, lista) {
  for (const f of (Array.isArray(lista) ? lista : []).slice(0, MAX_FOTOS * 4)) {
    const texto = esconder(String(f?.texto || '').replace(/\s+/g, ' ').trim().slice(0, 1000)).slice(0, 800);
    if (!texto || !f?.id_da_foto) continue;
    await db.prepare(
      `INSERT INTO manitinha_leituras (phone, timestamp, id, estado, texto, criado_em)
       SELECT phone, timestamp, id, 'pronta', ?1, ?2 FROM whatsapp_messages WHERE id = ?3 AND media IS NOT NULL AND (phone = ?4 OR ?5 = 1) LIMIT 1
       ON CONFLICT(phone, timestamp, id) DO UPDATE SET estado = 'pronta', texto = excluded.texto || substr(COALESCE(texto, ''), ${SO_GUARDADA.length + 1})
         WHERE texto IS NULL OR texto LIKE '${SO_GUARDADA}%'`
    ).bind(texto, new Date().toISOString(), String(f.id_da_foto).slice(0, 128), pedido.phone, pedido.do_dono ? 1 : 0).run();
  }
}
