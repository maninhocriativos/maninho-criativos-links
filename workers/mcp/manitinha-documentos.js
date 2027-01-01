// Documento, planilha ou pagina do Notion que o dono pede a ela. Daqui nada fala com o Google nem com o Notion: depois do "sim"
// a linha entra em manitinha_documentos (migracao 0054 do CRM), e o CRM cria (functions/api/_lib/documentos.ts) e devolve o link.

import { McpError, oneOf, requireText } from './_shared.js';
import { crmDb } from './crm.js';
import { json } from './manitinha-fotos.js';

export const DESTINOS = { documento: 'Documento no Google Docs', planilha: 'Planilha no Google', notion: 'Página no Notion' };
const MAX = { texto: 12000, linhas: 300, colunas: 20, celula: 500 }, MOSTRA = 1500;
const recusa = (m, codigo = 'campo_invalido') => { throw new McpError(m, codigo); };

function lerLinhas(valor) {
  const l = typeof valor === 'string' ? json(valor) : valor;
  if (!Array.isArray(l) || !l.length || l.some(x => !Array.isArray(x))) recusa('linhas deve ser uma lista de linhas, cada uma com as suas células; a primeira é o cabeçalho');
  if (l.length > MAX.linhas || l.some(x => x.length > MAX.colunas)) recusa(`A planilha vai até ${MAX.linhas} linhas e ${MAX.colunas} colunas`);
  return l.map(x => x.map(c => String(c ?? '').slice(0, MAX.celula)));
}

export async function prepararDocumento(env, d) {
  const db = crmDb(env), destino = oneOf(d.destino_do_documento, Object.keys(DESTINOS), 'destino_do_documento');
  const titulo = requireText(d.titulo, 'titulo', { max: 120 }).replace(/\s+/g, ' ');
  if (destino === 'notion') {
    const l = await db.prepare("SELECT 1 FROM integrations WHERE provider = 'notion' AND principal = 1 AND json_extract(secret_fields, '$.token') IS NOT NULL").first().catch(() => null);
    if (!l) recusa('O Notion ainda não está ligado. Ele cola a chave em Configurações, API Hub, Notion. Ofereça criar no Google Docs.', 'sem_notion');
  } else {
    const g = json((await db.prepare("SELECT value FROM settings WHERE key = 'google_conta'").first())?.value);
    if (!g || g.erro) recusa('O Google não está conectado. Ele conecta em Assistente Claude, Manitinha.', 'sem_google');
  }
  const corpo = destino === 'planilha' ? JSON.stringify(lerLinhas(d.linhas)) : requireText(d.texto_do_documento, 'texto_do_documento', { max: MAX.texto });
  const ver = destino === 'planilha' ? json(corpo).map(l => l.join(' | ')).join('\n') : corpo;
  return {
    title: `Criar ${DESTINOS[destino].toLowerCase().replace('google docs', 'Google Docs').replace('no google', 'no Google').replace('notion', 'Notion')}: ${titulo}`.slice(0, 200), summary: 'Fica só na sua conta. Ninguém mais recebe.',
    preview: `${ver.slice(0, MOSTRA)}${ver.length > MOSTRA ? `\n\n(mostrei o começo; faltam ${ver.length - MOSTRA} letras, que você lê no arquivo)` : ''}`,
    payload: { id: crypto.randomUUID(), destino, titulo, corpo },
  };
}

export async function criarDocumento(env, p) {
  const db = crmDb(env), t = new Date().toISOString();
  await db.prepare('INSERT INTO manitinha_documentos (id, destino, titulo, corpo, criado_em, atualizado_em) VALUES (?1, ?2, ?3, ?4, ?5, ?5)').bind(p.id, p.destino, p.titulo, p.corpo, t).run();
  if (env.CRM_URL) {
    await fetch(`${env.CRM_URL}/api/manitinha/documento`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: p.id }), signal: AbortSignal.timeout(25000),
    }).catch(() => {});
  }
  const r = await db.prepare('SELECT situacao, link, erro FROM manitinha_documentos WHERE id = ?').bind(p.id).first();
  if (r?.situacao === 'pronto') return `${DESTINOS[p.destino]} criado: "${p.titulo}". Mande o link a ele, inteiro: ${r.link}`;
  if (r?.situacao === 'erro') throw new Error(r.erro || 'Não deu para criar o arquivo');
  return `"${p.titulo}" está sendo criado. O sistema manda o link a ele em um ou dois minutos.`;
}
