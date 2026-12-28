// E-mail que a Manitinha envia pelo dono. Daqui nada fala com o Google: depois do "sim" o texto entra em
// `manitinha_emails`, e o CRM envia pelo Gmail (functions/api/_lib/emails.ts). A previa e o proprio e-mail.

import { McpError, requireText } from './_shared.js';
import { crmDb } from './crm.js';

const recusa = (mensagem, codigo = 'campo_invalido') => { throw new McpError(mensagem, codigo); };
const ENDERECO = /^[^\s@<>,;:"()[\]\\]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const MAX_TEXTO = 2000, MAX_DESTINOS = 5;

function enderecos(valor, campo, required) {
  const lista = [...new Set(requireText(valor, campo, { max: 500, required }).split(/[,;]/).map(x => x.trim().toLowerCase()).filter(Boolean))];
  if (lista.length > MAX_DESTINOS) recusa(`No máximo ${MAX_DESTINOS} endereços em ${campo}`);
  const ruim = lista.find(x => !ENDERECO.test(x));
  if (ruim) recusa(`Endereço inválido em ${campo}. Use só o e-mail, como nome@empresa.com`);
  return lista.join(', ');
}

export async function prepararEmail(env, args) {
  // So a Secretaria le o e-mail: sem isso, a resposta seria escrita sem ver a conversa.
  if (!env.SECRETARIA) recusa('E-mail só pela Secretária, e ela não está neste pedido. Diga a ele que não conseguiu agora.', 'sem_secretaria');
  const conta = await crmDb(env).prepare("SELECT value FROM settings WHERE key = 'google_conta'").first();
  let ligada = false;
  try { const c = JSON.parse(conta.value); ligada = c.email === true && !c.erro; } catch { /* nao conectada */ }
  if (!ligada) recusa('O envio de e-mail não está autorizado. Ele conecta o Google em Assistente Claude, Manitinha.', 'sem_google');
  const para = enderecos(args.para, 'para', true), copia = enderecos(args.copia, 'copia', false) || null;
  const texto = requireText(args.texto_do_email, 'texto_do_email', { max: MAX_TEXTO });
  const conversa = requireText(args.conversa_do_email, 'conversa_do_email', { max: 40, required: false }) || null;
  if (conversa && !/^[0-9a-f]{8,40}$/i.test(conversa)) recusa('conversa_do_email deve ser o id da conversa do Gmail (threadId)');
  const respondeA = requireText(args.message_id, 'message_id', { max: 300, required: false }) || null;
  if (respondeA && !/^<[^<>\s]+>$/.test(respondeA)) recusa('message_id deve ser o cabeçalho Message-ID, entre < e >');
  let assunto = requireText(args.assunto, 'assunto', { max: 200 }).replace(/\s+/g, ' ');
  // Sem o mesmo assunto, a resposta abre outra conversa para quem recebe.
  if (conversa && !/^re:/i.test(assunto)) assunto = `Re: ${assunto}`;
  return {
    title: conversa ? 'Responder e-mail' : 'Enviar e-mail', summary: 'Sai do seu Gmail.',
    preview: `Para: ${para}\n${copia ? `Com cópia: ${copia}\n` : ''}Assunto: ${assunto}\n\n${texto}`,
    payload: { id: crypto.randomUUID(), para, copia, assunto, texto, conversa_id: conversa, responde_a: respondeA },
  };
}

export async function enviarEmail(env, p) {
  const t = new Date().toISOString();
  await crmDb(env).prepare('INSERT INTO manitinha_emails (id, para, copia, assunto, texto, conversa_id, responde_a, criado_em, atualizado_em) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)')
    .bind(p.id, p.para, p.copia ?? null, p.assunto, p.texto, p.conversa_id ?? null, p.responde_a ?? null, t).run();
  return `E-mail para ${p.para} na fila. Sai em um ou dois minutos, e o sistema confirma a ele.`;
}
