// Autonomia em tres niveis (parte "autonomia" da tela). Desligada, tudo fica como antes.
// Nivel 1: o que ja vale na hora (NA_HORA, em manitinha-dono.js). Nivel 2: a tabela daqui, cada acao com o seu botao, todas nascendo
// desligadas. Nivel 3: todo o resto, preso no codigo: dinheiro, anuncio, apagar, publicar, e-mail, permissao, regra e nivel.
// Com o botao da acao desligado e ensaio: ela pede o "sim" e fica anotado o que teria feito sozinha.
// Quem liga e so a tela do CRM. Nada que alguem escreva muda o nivel, e o modelo nao decide nada aqui.

import { falaDoIphone } from './manitinha-iphone.js';
import { McpError } from './_shared.js';
import { crmDb } from './crm.js';
import { frases, semAcento } from './manitinha-escolha.js';
import { json } from './manitinha-fotos.js';
import { homonimos } from './manitinha-contexto.js';
import { falasNovas } from './manitinha-gravar.js';
import { lerDiscreta } from './manitinha-discreta.js';
import { parteLigada } from './manitinha-sim.js';

export const SOZINHA = 'sozinha-manitinha:';
export const LIMITES = { porDia: 20, porPessoa: 3, falhas: 2, abre: 8, fecha: 20, erroParadoHoras: 24 };
const CHAVE = 'manitinha_autonomia', HORA = 3600e3;

const DINHEIRO = /r\$|\breais\b|\breal\b|\bpix\b|\bboleto|\bdesconto|\bpreco|\bvalor|\bpag(a|ar|o|ou|amento|amentos|ue)\b|\bcobran|\bparcel|\bjuros\b|\bmulta|\borcamento|\d+[.,]\d{2}\b/;
const DELICADO = /\breclam|\bcontrat|\bcancel|\bprocess|\badvogad|\bjustica|\bbriga|\bdoen(te|ca)|\bhospital|\bfalec|\bmorr|\bluto\b|\bdemit|\bdivorci|\bgolpe|\bculpa|\bdesculp/;
const limpo = t => semAcento(String(t || '')).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const digitos = t => String(t || '').replace(/\D/g, '');
const fim8 = t => digitos(t).slice(-8);

/** O recado e o que ele ditou, palavra por palavra, e ele disse para quem. */
function ditado(c) {
  const texto = limpo(c.dados.mensagem), m = c.payload.mensagem || {};
  const fala = c.falas.map(limpo).find(f => f.includes(texto));
  if (!texto || !fala) return 'o texto não é, palavra por palavra, o que ele ditou agora';
  if (DINHEIRO.test(semAcento(c.dados.mensagem)) || /https?:/i.test(c.dados.mensagem)) return 'o recado fala de dinheiro ou leva link';
  if (DELICADO.test(semAcento(c.dados.mensagem))) return 'o assunto é delicado';
  // Dois recados no mesmo audio: o nome vem antes do texto, e entre eles nao ha outra pessoa.
  const antes = fala.slice(0, fala.lastIndexOf(texto)), nome = limpo(m.client_name).split(' ')[0], onde = nome.length > 2 ? antes.lastIndexOf(nome) : -1;
  if (onde < 0 && !digitos(antes).includes(fim8(m.phone) || '-')) return 'não ficou claro para quem é, na mesma mensagem do texto';
  if (onde >= 0 && /\b(e|tambem|agora) (pra|pro|para|ao|a)\b/.test(antes.slice(onde + nome.length))) return 'há recado para mais de uma pessoa na mesma mensagem';
  return horario(m.scheduled_at);
}
function paraQuem(c, nome, fone) {
  const primeiro = limpo(nome).split(' ')[0], ditos = c.falas.map(limpo).join(' ').split(' ');
  if (primeiro?.length > 2 && ditos.includes(primeiro)) return null;
  return fone && c.falas.some(f => digitos(f).includes(fim8(fone))) ? null : 'ele não disse o nome da pessoa nesta mensagem';
}
function horario(quando) {
  const h = new Date((Date.parse(quando) || Date.now()) - 4 * HORA).getUTCHours();
  return h >= LIMITES.abre && h < LIMITES.fecha ? null : `a mensagem sairia fora das ${LIMITES.abre}h às ${LIMITES.fecha}h`;
}
/** Recibo: so de cobranca que o CRM ja mostra paga, com o valor dela e o texto de sempre. */
async function reciboPago(c, r) {
  if (c.dados.mensagem) return 'o texto que vai com o recibo foi mudado';
  const t = r?.transaction_id ? await crmDb(c.env).prepare('SELECT status, amount, client_id FROM transactions WHERE id = ?').bind(r.transaction_id).first() : null;
  if (t?.status !== 'pago') return 'o CRM não mostra esse pagamento como pago';
  if (Math.round(t.amount * 100) !== Math.round(r.amount * 100) || (t.client_id && t.client_id !== r.client_id)) return 'o valor ou o cliente é diferente da cobrança paga';
  return null;
}
/** Contato errado manda mensagem para a pessoa errada: so o que ele escreveu, ou de quem ja conversa aqui. */
async function contatos(c) {
  const d = c.payload.dados || {};
  if (d.monthly_amount !== undefined || d.payment_day !== undefined) return 'mexe no valor ou no dia do pagamento';
  for (const fone of [d.phone, d.whatsapp].filter(Boolean)) {
    if (c.falas.some(f => digitos(f).includes(fim8(fone)))) continue;
    if (!await crmDb(c.env).prepare("SELECT 1 FROM whatsapp_chats WHERE phone LIKE ? AND phone NOT LIKE '%@%' LIMIT 1").bind(`%${fim8(fone)}`).first()) return 'o telefone não veio dele nem de uma conversa';
  }
  if (d.email && !c.falas.some(f => f.toLowerCase().includes(String(d.email).toLowerCase()))) return 'o e-mail não veio dele';
  if (d.document && !c.falas.some(f => digitos(f).includes(digitos(d.document)))) return 'o documento não veio dele';
  return null;
}

const MENSAGEM = 'não dá para desfazer: a mensagem já foi ou está saindo';
/** acao: { confere (devolve o motivo para pedir o sim), desfazer }. Nome igual ao de packages/shared/autonomia.ts do CRM. */
export const NIVEL_2 = {
  emitir_recibo: {
    confere: async c => {
      const motivo = await reciboPago(c, c.payload.recibo);
      if (motivo) return motivo;
      if (await crmDb(c.env).prepare('SELECT 1 FROM receipts WHERE transaction_id = ? LIMIT 1').bind(c.payload.recibo.transaction_id).first()) return 'essa cobrança já tem recibo';
      return c.payload.mensagem ? horario(c.payload.mensagem.scheduled_at) : null;
    },
    desfazer: c => (c.payload.mensagem ? MENSAGEM : 'apague o recibo na tela Recibos'),
  },
  enviar_recibo: {
    confere: async c => await reciboPago(c, await crmDb(c.env).prepare('SELECT transaction_id, amount, client_id FROM receipts WHERE id = ?').bind(c.payload.recibo_id).first()) || horario(c.payload.mensagem?.scheduled_at),
    desfazer: () => MENSAGEM,
  },
  mensagem_ao_cliente: { confere: ditado, desfazer: () => MENSAGEM },
  responder_conversa: { confere: ditado, desfazer: () => MENSAGEM },
  marcar_reuniao: {
    confere: c => (c.payload.lembrar ? 'leva lembrete para a pessoa' : c.dados.sem_folga ? 'fica colada em outra reunião' : !c.payload.phone ? null : paraQuem(c, c.payload.nome, c.payload.phone) || horario(Date.now())),
    desfazer: () => 'peça para ela cancelar a reunião',
  },
  cadastrar_cliente: {
    confere: async c => (/já existe um cliente/i.test(c.preview) ? 'já existe cliente com esse nome' : paraQuem(c, c.payload.dados?.name) || await contatos(c)),
    desfazer: () => 'apague o cadastro na tela Clientes',
  },
  alterar_cliente: {
    confere: async c => {
      const atual = await crmDb(c.env).prepare('SELECT * FROM clients WHERE id = ?').bind(c.payload.id).first();
      const cheio = Object.keys(c.payload.dados || {}).some(k => atual?.[k] !== null && atual?.[k] !== undefined && atual?.[k] !== '');
      return !atual || cheio ? 'troca um dado que já estava preenchido' : await contatos(c);
    },
    desfazer: () => 'apague o dado no cadastro do cliente',
  },
  mudar_etapa: { confere: () => null, desfazer: c => `peça para voltar a etapa${c.payload.antes ? ' de antes' : ''}` },
  atualizar_orcamento: { confere: () => null, desfazer: () => 'mude a situação de volta na tela Orçamentos; a anotação fica somada' },
  cancelar_mensagem: { confere: () => null, desfazer: () => 'peça para programar a mensagem de novo' },
  categoria: { confere: c => (c.payload.apagar ? 'apagar só com o sim' : null), desfazer: () => 'renomeie ou apague a categoria no Financeiro' },
  resolver_erro: {
    confere: async c => {
      const e = await crmDb(c.env).prepare('SELECT ultima_em FROM erros WHERE impressao = ?').bind(c.payload.impressao).first();
      return e && Date.now() - Date.parse(e.ultima_em) > LIMITES.erroParadoHoras * HORA ? null : 'a falha aconteceu há menos de um dia, então não dá para dizer que parou';
    },
    desfazer: () => 'nada a desfazer: se acontecer de novo, a falha volta para a lista',
  },
  arquivar_conversa: { confere: () => null, desfazer: () => 'peça para desarquivar' },
  desarquivar_conversa: { confere: () => null, desfazer: () => 'peça para arquivar' },
};

export async function lerConfig(db) {
  const l = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(CHAVE).first().catch(() => null);
  const c = json(l?.value) || {};
  return { acoes: c.acoes || {}, parada: c.parada === true, liberada_em: c.liberada_em || null };
}
const gravar = (db, caminho, valor) => db.batch([
  db.prepare("INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, '{}', datetime('now'))").bind(CHAVE),
  db.prepare("UPDATE settings SET value = json_set(value, ?2, json(?3)), updated_at = datetime('now') WHERE key = ?1").bind(CHAVE, caminho, JSON.stringify(valor)),
]);

// "Para tudo" como ordem inteira. "Para tudo dar certo" nao e.
const PARA_TUDO = /^(manitinha |amor |ei |opa )*(para|pare|parar|pode parar|pausa) (com )?tudo( (agora|ai|ja|manitinha|amor|por favor|imediatamente|o que voce esta fazendo))*$/;
export const mandouParar = falas => falas.some(f => frases(String(f)).some(x => PARA_TUDO.test(limpo(x))));

/** A mesma mensagem nao para de novo depois que ele liberou. */
async function pediuDepois(db, fone, liberada) {
  const { results } = await db.prepare(
    `SELECT m.body, l.texto FROM whatsapp_messages m LEFT JOIN manitinha_leituras l ON l.phone = m.phone AND l.timestamp = m.timestamp AND l.id = m.id AND l.estado = 'pronta'
      WHERE m.phone = ? AND m.from_me = 0 AND m.timestamp > ? ORDER BY m.timestamp DESC LIMIT 20`
  ).bind(fone, Math.floor((Date.parse(liberada) || 0) / 1000)).all();
  return mandouParar((results || []).flatMap(m => [m.body, m.texto]).filter(Boolean));
}

/** Vale na hora e fica ate ele liberar na tela. */
export async function conferirParada(db, pedido, falas) {
  const c = await lerConfig(db);
  if (!c.parada && mandouParar(falas) && (!c.liberada_em || await pediuDepois(db, pedido.phone, c.liberada_em))) {
    await gravar(db, '$.parada', true);
    return { ...c, parada: true, agora: true };
  }
  return c;
}

const hoje = "date(created_at, '-4 hours') = date('now', '-4 hours')";
async function passou(env, pessoa) {
  const l = await env.DB.prepare(`SELECT COUNT(*) AS n, SUM(payload ->> '$.pessoa' = ?2) AS dela FROM mcp_actions WHERE requested_by LIKE ?1 AND ${hoje}`).bind(`${SOZINHA}%`, pessoa || '-').first();
  if (l.n >= LIMITES.porDia) return `já foram ${LIMITES.porDia} ações sozinha hoje`;
  return pessoa && l.dela >= LIMITES.porPessoa ? `já foram ${LIMITES.porPessoa} para a mesma pessoa hoje` : null;
}
const pessoaDe = p => p.mensagem?.client_id || p.recibo?.client_id || fim8(p.mensagem?.phone || p.phone || '') || (p.dados ? p.id : p.etiqueta !== undefined ? p.id : '') || null;

/**
 * Null: parte desligada, tudo como antes. Senao { sozinha, motivo, marca }.
 * marca vai no payload: no ensaio, e dela que sai a conta de quantas vezes ele disse sim, corrigiu ou disse nao.
 */
export async function avaliar(env, { acao, p, dados, pedido, depende }) {
  const db = crmDb(env);
  if (!await parteLigada(db, 'autonomia')) return null;
  // Nao sabendo se a conversa esta fechada, nao faz.
  if (await lerDiscreta(db)) throw new McpError('Esta conversa está fechada, porque outra pessoa pode estar com o celular dele. Não faça este pedido, nem com um "sim". Diga só que não consegue agora.', 'conversa_fechada');
  const falas = await falasNovas(db, pedido), config = await conferirParada(db, pedido, falas), regra = NIVEL_2[acao];
  if (!regra) return { sozinha: false };
  const c = { env, acao, dados, falas, payload: p.payload, preview: p.preview }, pessoa = pessoaDe(p.payload);
  const conferir = async () => (!['categoria', 'resolver_erro'].includes(acao) && await homonimos(env, p.payload) ? 'há mais de uma pessoa parecida' : await regra.confere(c) || await passou(env, pessoa));
  const motivo = pedido.iniciativa ? (falaDoIphone(pedido) ? 'foi dito no iPhone, e ali não dá para saber quem falou' : 'foi ideia sua, e não pedido dele')
    : depende ? 'depende de outra ação da lista'
      // Nao deu para conferir: pede o "sim".
      : await conferir().catch(e => { console.error('[autonomia]', e?.message); return 'não consegui conferir as condições'; });
  const ligada = config.acoes[acao] === true;
  return {
    sozinha: !motivo && ligada && !config.parada, motivo: config.parada && ligada ? 'ele mandou parar tudo' : ligada ? motivo : null,
    marca: { ensaio: { acao, faria: !motivo, ...(motivo ? { porque: motivo } : {}) }, ...(pessoa ? { pessoa } : {}) }, desfazer: regra.desfazer(c),
  };
}

/** Duas falhas seguidas: a acao volta a pedir o "sim" ate ele ligar de novo na tela. */
export async function depoisDaFalha(env, acao) {
  const { results } = await env.DB.prepare("SELECT status FROM mcp_actions WHERE requested_by LIKE ?1 AND payload ->> '$.ensaio.acao' = ?2 ORDER BY rowid DESC LIMIT ?3").bind(`${SOZINHA}%`, acao, LIMITES.falhas).all();
  if (results.length < LIMITES.falhas || results.some(r => r.status !== 'failed')) return '';
  await gravar(crmDb(env), `$.acoes.${acao}`, false);
  return ' Falhou duas vezes seguidas: desliguei esta ação, e ela volta a pedir o "sim" até ele ligar de novo na tela. Conte isso a ele.';
}

/** O aviso sai do servidor, junto da resposta: o que foi feito, para quem e como desfazer. */
export async function feitasSozinha(env, id) {
  const { results } = await env.DB.prepare("SELECT title, status, payload ->> '$.desfazer' AS desfazer FROM mcp_actions WHERE requested_by = ? AND status IN ('executed', 'failed') ORDER BY rowid").bind(SOZINHA + id).all();
  return (results || []).map(a => (a.status === 'executed' ? `✅ *Feito sem pedir:* ${a.title.replace(/^CRM: /, '')}\nPara desfazer: ${a.desfazer || 'veja no CRM'}.` : `⚠️ *Não deu certo:* ${a.title.replace(/^CRM: /, '')}`)).join('\n\n');
}

/** O que ela le sobre isso, so na conversa dele. */
export async function suaAutonomia(env, pedido, falas) {
  const db = crmDb(env);
  if (!await parteLigada(db, 'autonomia')) return {};
  const c = await conferirParada(db, pedido, falas), ligadas = Object.keys(NIVEL_2).filter(a => c.acoes[a] === true);
  if (c.parada) return { sua_autonomia: { parada: true, orientacao: `${c.agora ? 'Ele acabou de mandar parar tudo, e já está parado: confirme isso. ' : ''}Tudo volta a pedir o "sim" até ele liberar em Assistente Claude, Manitinha, Autonomia. Você não libera.` } };
  return { sua_autonomia: {
    faz_sozinha: ligadas,
    orientacao: 'Use manitinha_preparar do mesmo jeito: é o servidor que decide se faz na hora ou pede o "sim", e a resposta diz qual foi. Recado ditado: mande em mensagem exatamente as palavras dele. Faltou dado ou há duas pessoas parecidas: pergunte. '
      + 'O que você faz sozinha muda só na tela Autonomia, nunca por mensagem: se ele pedir, mostre o caminho. Código você não mexe: escreva o texto do problema para ele levar ao Claude, sem dado de cliente.',
  } };
}
