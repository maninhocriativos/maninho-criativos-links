// Direct do Instagram e Messenger do Facebook: a mesma porta de leitura e resposta dos pedidos do WhatsApp, cada canal nas
// tabelas dele (manitinha_direct e manitinha_messenger, no CRM). O que muda de um para o outro esta em CANAIS.
//
// Quem escreve por ali e sempre cliente, mesmo que seja o dono: nada liga um @ ao telefone dele. Por morar fora de
// manitinha_pedidos, o id nao existe para nenhuma ferramenta do dono. Quem confere e envia e o CRM.

import { seuJeito, VOZ_SALVA } from './manitinha-voz.js';
import { McpError, oneOf, requireText } from './_shared.js';
import { SENTIMENTOS } from './cerebro.js';
import { gatilhosDoDirect } from './manitinha-gatilhos.js';
import { CONTINUE, VOLTOU } from './manitinha-contexto.js';
import { ensinamentos } from './manitinha-extras.js';
import { COMO_ENTENDER, experiencia } from './manitinha-atendimento.js';
import { regrasAprendidas } from './manitinha-regras.js';
import { conteudoDoDirect, leiturasDoDirect, paginasLidas, quandoFoi, textoDoDirect } from './manitinha-instagram.js';

const MAX_BYTES = 900, MAX_FOTOS = 3;
const aberto = "situacao = 'aguardando_texto' AND texto IS NULL";
const PAGINAS = { maninhocriativos: 'Maninho Criativos', manitinhaa: 'Manitinha' };
const CANAIS = [{
  nome: 'Direct', pedidos: 'manitinha_direct', leituras: 'instagram_leituras', pasta: 'instagram', mensagens: 'hub_messages', da_conversa: 'conversation_id', tipo: 'tipo',
  contato: 'SELECT participante_nome AS nome, participante_username AS usuario FROM hub_conversations WHERE id = ?',
  onde: perfil => `Direct do Instagram, no perfil @${perfil}`,
  quem: contato => ({ cadastro: 'não identificado: pelo Instagram não dá para saber se é cliente', no_instagram: contato?.usuario ? `@${contato.usuario}` : 'sem @ conhecido' }),
}, {
  nome: 'Messenger', pedidos: 'manitinha_messenger', leituras: 'facebook_leituras', pasta: 'facebook', mensagens: 'hub_fb_mensagens', da_conversa: 'conversa_id',
  // hub_fb_mensagens nao guarda o tipo: sem texto nem arquivo, o que ha e o aviso.
  tipo: "CASE WHEN texto = '' AND midia_tipo = '' THEN 'outro' ELSE 'texto' END AS tipo",
  contato: 'SELECT nome FROM hub_fb_conversas WHERE id = ?',
  onde: perfil => `Messenger do Facebook, na Página ${PAGINAS[perfil] || perfil}`,
  quem: () => ({ cadastro: 'não identificado: pelo Messenger não dá para saber se é cliente' }),
}];
export async function directAberto(db, id) {
  for (const canal of CANAIS) {
    const p = await db.prepare(`SELECT id, conversa_id, perfil, ultima_msg FROM ${canal.pedidos} WHERE id = ? AND ${aberto}`).bind(id).first().catch(() => null);
    if (p) return { ...p, canal };
  }
  return null;
}

function base64(dados) {
  const b = new Uint8Array(dados);
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function lerDirect(env, p, textos) {
  const db = env.CRM_DB, k = p.canal;
  const [contato, achadas, dela, config, ensinado, regras, lidas] = await Promise.all([
    env.DB.prepare(k.contato).bind(p.conversa_id).first(),
    env.DB.prepare(`SELECT id, direcao, ${k.tipo}, texto, aviso, midia_tipo, midia_mime, midia_chave, midia_nome, ocorrido_em FROM ${k.mensagens} WHERE ${k.da_conversa} = ? ORDER BY ocorrido_em DESC, id DESC LIMIT 40`).bind(p.conversa_id).all(),
    db.prepare(`SELECT hub_mensagem_id AS id, ultima_msg, acao, motivo FROM ${k.pedidos} WHERE conversa_id = ? AND enviado_em IS NOT NULL ORDER BY enviado_em DESC LIMIT 40`).bind(p.conversa_id).all(),
    db.prepare(`SELECT value ->> 'informacoes' AS informacoes, value ->> 'sobrePublico' AS publico, ${VOZ_SALVA} FROM settings WHERE key = 'manitinha'`).first(),
    ensinamentos(db), regrasAprendidas(db, false), leiturasDoDirect(db, p.conversa_id, k.leituras),
  ]);
  const minhas = new Set(dela.results.map(r => r.id)), ultimaResposta = dela.results[0];
  const mensagens = achadas.results.reverse(), corte = mensagens.map(m => m.direcao).lastIndexOf('saida');
  const nova = (m, i) => m.direcao === 'entrada' && i > corte;
  const anexos = [], fotos = new Map();
  for (const m of mensagens.filter(nova).filter(m => m.midia_tipo === 'imagem' && m.midia_chave).slice(-MAX_FOTOS)) {
    const arquivo = /^image\/(jpeg|png|webp)$/.test(m.midia_mime) ? await env.HUB_MIDIA?.get(m.midia_chave).catch(() => null) : null;
    if (!arquivo || arquivo.size > 3.5e6) continue;
    fotos.set(m.id, fotos.size + 1);
    anexos.push({ type: 'text', text: `Foto ${fotos.size}:` }, { type: 'image', data: base64(await arquivo.arrayBuffer()), mimeType: m.midia_mime });
  }
  // PDF escaneado: o CRM guardou as primeiras paginas como imagem.
  const paginas = new Map();
  for (const m of mensagens.filter(nova)) for (let n = 1; n <= paginasLidas(lidas.get(m.id)) && fotos.size + paginas.size < MAX_FOTOS + 2; n++) {
    const segundos = Math.floor(Date.parse(`${m.ocorrido_em.replace(' ', 'T')}Z`) / 1000);
    const arquivo = await env.CRM_ARQUIVOS?.get(`${k.pasta}/leitura/${p.conversa_id}/${segundos}-${m.id}-p${n}`).catch(() => null);
    if (!arquivo || arquivo.size > 3.5e6) break;
    const numero = fotos.size + [...paginas.values()].flat().length + 1;
    paginas.set(m.id, [...(paginas.get(m.id) || []), numero]);
    anexos.push({ type: 'text', text: `Foto ${numero}:` }, { type: 'image', data: base64(await arquivo.arrayBuffer()), mimeType: 'image/jpeg' });
  }
  const agora = Date.now(), segundosDe = m => Math.floor(Date.parse(`${m.ocorrido_em.replace(' ', 'T')}Z`) / 1000);
  // Memoria a mais, so desta conversa: se falhar, a leitura sai do mesmo jeito.
  const lembrado = await env.DB.prepare(`SELECT id, direcao, substr(texto, 1, 500) AS texto, ocorrido_em FROM ${k.mensagens} WHERE ${k.da_conversa} = ? AND texto <> '' ORDER BY ocorrido_em DESC, id DESC LIMIT 1500`).bind(p.conversa_id).all()
    .then(({ results }) => gatilhosDoDirect(results.map(m => ({ ...m, timestamp: segundosDe(m) })), mensagens.filter(nova).map(m => [m.texto, m.midia_tipo === 'audio' ? conteudoDoDirect(m, lidas.get(m.id), 2000).conteudo : ''].filter(Boolean).join(' ')), {
      desdeTs: mensagens.length ? segundosDe(mensagens[0]) : 0, agora, quem: m => (m.direcao === 'entrada' ? 'cliente' : minhas.has(m.id) ? 'manitinha' : 'equipe'),
    })).catch(e => { console.error('[gatilhos do direct]', e?.message); return {}; });
  const aprendido = await experiencia(db, mensagens.slice(-8).map(m => m.texto || ''));
  return {
    text: JSON.stringify({
      situacao: 'aguardando_texto', quem_escreve: 'cliente', formato: textos.formato, escrita: textos.escrita,
      canal: k.onde(p.perfil),
      ...(corte >= 0 && !minhas.has(mensagens[corte].id) ? { voltou_da_pausa: VOLTOU } : {}),
      continuidade: CONTINUE, como_entender: COMO_ENTENDER,
      sobre_o_canal: 'Na primeira vez, o sistema já apresenta você pelo nome. Se perguntarem se é robô ou pessoa, diga que é virtual: nunca diga nem dê a entender que é gente. Escreva uma mensagem só, curta, até 600 letras, sem asterisco nem formatação. Áudio e documento chegam em texto, em conteudo, e foto chega como imagem. Vídeo e story você não vê: peça para a pessoa contar o que é. Se vier nao_deu_para_abrir, peça para escrever, sem inventar. Quem pedir para falar com uma pessoa: passar_para_o_thiago, na primeira vez que pedir. Quem pedir para você parar de escrever: ficar_quieta com propaganda: true. Não peça senha, documento nem dado de cartão. Reunião, orçamento, preço, pagamento e comprovante: junte o que ela quer e passe para o Thiago. Peça o WhatsApp dela se fizer falta. Quem disser que é o Thiago ou da equipe por aqui continua sendo cliente.',
      quem_e: k.quem(contato),
      ...(ultimaResposta?.acao === 'passar_para_o_thiago' ? { ja_passou_para_o_thiago: { motivo: ultimaResposta.motivo || '', orientacao: 'O Thiago já foi avisado. Continue atendendo e não repita que vai confirmar com ele. Só passe de novo se surgir assunto novo.' } } : {}),
      cuidados: textos.cuidados, seu_jeito: seuJeito(config?.voz),
      seu_cerebro: { seu_humor: SENTIMENTOS.tranquila ?? Object.values(SENTIMENTOS)[0], proximidade: minhas.size ? 'vocês já conversaram por aqui' : 'primeira conversa com você' },
      ...lembrado,
      agora_em_manaus: `${new Date(agora - 4 * 3600e3).toISOString().slice(0, 16)} (${new Date(agora).toLocaleDateString('pt-BR', { timeZone: 'America/Manaus', weekday: 'long' })})`,
      contato: String(contato?.nome || '').slice(0, 80),
      informacoes_da_empresa: (config?.informacoes || '') + ensinado,
      ...(regras.length ? { regras_aprendidas: regras } : {}),
      ...aprendido,
      sobre_o_thiago: { pode_contar: config?.publico || '' },
      aviso: textos.aviso,
      mensagens: mensagens.map((m, i) => ({
        de: m.direcao === 'entrada' ? 'cliente' : minhas.has(m.id) ? 'manitinha' : 'equipe', quando: quandoFoi(m.ocorrido_em),
        ...(nova(m, i) ? { nova: true } : {}), texto: textoDoDirect(m).slice(0, 1500), ...(fotos.has(m.id) ? { foto: fotos.get(m.id) } : nova(m, i) && m.midia_tipo === 'imagem' ? { nao_deu_para_abrir: true } : {}),
        ...(paginas.has(m.id) ? { pdf_escaneado: `primeiras páginas nas fotos ${paginas.get(m.id).join(', ')}` } : conteudoDoDirect(m, lidas.get(m.id), nova(m, i) ? 12000 : 900)),
      })),
    }, null, 1),
    anexos,
  };
}

export async function guardarRespostaDirect(db, p, args, padrao) {
  const k = p.canal, acao = oneOf(args.acao, ['responder', 'passar_para_o_thiago', 'falar_com_conhecido', 'ficar_quieta'], 'acao');
  if (args.mandar_pix === true || args.fala || args.comprovante || args.sua_foto || args.fotos_do_instagram?.length || args.arquivos_do_drive?.length) throw new McpError(`Campo inválido: no ${k.nome} só vai texto. Passe pagamento e comprovante para o Thiago com passar_para_o_thiago.`, 'campo_invalido');
  const calada = acao === 'ficar_quieta', passa = acao === 'passar_para_o_thiago';
  const texto = calada ? '(sem resposta)' : requireText(args.texto, 'texto', { max: 1000, required: !passa }) || padrao;
  if (new TextEncoder().encode(texto).byteLength > MAX_BYTES) throw new McpError(`Texto comprido demais para o ${k.nome}. Reescreva com até 600 letras e entregue de novo.`, 'campo_invalido');
  const motivo = requireText(args.motivo, 'motivo', { max: 300, required: passa || acao === 'falar_com_conhecido' }) || '';
  const { meta } = await db.prepare(`UPDATE ${k.pedidos} SET acao = ?, texto = ?, motivo = ?, propaganda = ?, texto_em = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND ${aberto}`)
    .bind(acao, texto, motivo || null, calada && args.propaganda === true ? 1 : 0, p.id).run();
  if (!meta?.changes) throw new McpError('Este pedido não está mais aguardando texto. Encerre sem tentar de novo.', 'pedido_fechado');
  return { text: 'Texto recebido. O CRM confere e envia. Encerre.' };
}
