// Fotos e prints que a Manitinha ve, e o que ela anota de cada um para lembrar depois.
// A imagem so vai uma vez para o Claude; nas proximas leituras volta o texto que ela mesma escreveu.

export const MAX_FOTOS = 6;
const MAX_FOTO = 3.5 * 1024 * 1024, MAX_JUNTAS = 10 * 1024 * 1024;
const SO_GUARDADA = 'foto guardada'; // o que o CRM grava quando ainda ninguem leu (manitinhaLeitura.ts)

export function json(texto) {
  try { return texto ? JSON.parse(texto) : null; } catch { return null; }
}

function base64(dados) {
  const b = new Uint8Array(dados);
  if (b.toBase64) return b.toBase64();
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

const mimeDe = midia => String(midia?.mime || '').split(';')[0].toLowerCase();
/** Foto, ou print mandado como arquivo. */
export const ehFoto = midia => ['imagem', 'documento'].includes(midia?.tipo) && /^image\/(jpeg|png|webp)$/.test(mimeDe(midia));

// O CRM ja baixou a foto. A chave e a de chaveDaMidia (functions/api/_lib/conversas.ts, no CRM).
async function buscarFoto(env, phone, m, cabe) {
  const midia = json(m.media);
  if (!env.CRM_ARQUIVOS || !ehFoto(midia)) return null;
  try {
    const arquivo = await env.CRM_ARQUIVOS.get(`whatsapp/midia/${phone}/${m.timestamp}-${m.id.replace(/[^\w-]/g, '')}`);
    if (!arquivo || arquivo.size > MAX_FOTO || arquivo.size > cabe) return null;
    return { tamanho: arquivo.size, dados: { data: base64(await arquivo.arrayBuffer()), mimeType: mimeDe(midia) } };
  } catch { return null; }
}

/** As primeiras fotos da lista que derem para abrir, numeradas: Map de id da mensagem para { numero, dados }. */
export async function juntarFotos(env, phone, mensagens) {
  const fotos = new Map();
  let cabe = MAX_JUNTAS;
  for (const m of mensagens) {
    if (!m || fotos.has(m.id) || fotos.size >= MAX_FOTOS) continue;
    const f = await buscarFoto(env, phone, m, cabe);
    if (!f) continue;
    cabe -= f.tamanho;
    fotos.set(m.id, { numero: fotos.size + 1, dados: f.dados });
  }
  return fotos;
}
export const anexosDe = fotos => [...fotos.values()].flatMap(f => [{ type: 'text', text: `Foto ${f.numero}:` }, { type: 'image', ...f.dados }]);

/** O que ela ja anotou da foto, ou vazio. */
export const textoDaFoto = lida => {
  const t = lida?.estado === 'pronta' ? String(lida.texto || '') : '';
  return (t.startsWith(SO_GUARDADA) ? t.slice(SO_GUARDADA.length) : t).trim();
};

// Numero comprido (cartao, documento, telefone) e e-mail nao ficam guardados, nem se ela copiar do print.
const esconder = t => t.replace(/[^\s@]+@[^\s@]+/g, '[e-mail]').replace(/\d(?:[\s.-]?\d){6,}/g, '[número]').replace(/(\b(?:senhas?|cvv|token|c[oó]digo de (?:acesso|verifica[cç][aã]o))\b\s*(?:é|:|=)?\s*)\S+/giu, '$1[oculto]');

/** Guarda a leitura. So na conversa do pedido; quando e o dono, tambem na conversa que ele pediu para ver. */
export async function guardarFotosLidas(db, pedido, lista) {
  for (const f of (Array.isArray(lista) ? lista : []).slice(0, MAX_FOTOS * 2)) {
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
