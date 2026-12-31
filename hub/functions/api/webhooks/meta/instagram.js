// Webhook do Instagram. Rota PÚBLICA para a Meta, com autenticação própria.
//
// GET  — handshake: confere hub.mode e hub.verify_token e devolve hub.challenge
//        como texto puro, e só quando o token bate.
// POST — confere X-Hub-Signature-256 (HMAC-SHA256 sobre os BYTES originais, com
//        o App Secret) ANTES de interpretar o JSON. Assinatura ausente ou
//        inválida é recusada sem tocar no banco.
//
// Nada de conteúdo de conversa, identificador de cliente ou segredo vai para
// log, erro ou telemetria: o diagnóstico guarda só o que falhou.

import { ambienteAtual, configMeta, registrar, segredoDoApp, tokenVerificacao } from '../../_hub.js';
import { igualSeguro } from '../../_cripto.js';
import { guardaTexto, hashDoTexto, publicarEvento } from '../../_eventos.js';
import { apagar, ingerirPendentes } from '../../_midia.js';
import { atualizarPerfis } from '../../_perfis.js';
import { normalizarMencoes, receberMencao } from '../../_mencoes.js';
import { assinaturaConfere, normalizarEventos } from '../../_meta.js';

const LIMITE_BYTES = 1_048_576; // 1 MiB: lote da Meta não passa disso.

function textoPuro(corpo, status = 200) {
  return new Response(corpo, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

/** A pessoa apagou a mensagem no Instagram: o texto e o arquivo somem daqui também. Fica só o aviso. */
async function apagarMensagem(env, conta, evento) {
  const { results } = await env.DB.prepare(
    `SELECT m.id, m.midia_chave, m.conversation_id FROM hub_messages m JOIN hub_conversations c ON c.id = m.conversation_id
      WHERE c.ig_account_id = ? AND (m.mid = ? OR substr(m.mid, 1, length(?) + 1) = ? || '#')`
  ).bind(conta.id, evento.mid, evento.mid, evento.mid).all();
  for (const m of results || []) {
    await env.DB.prepare(
      `UPDATE hub_messages SET tipo = 'anexo_nao_suportado', texto = '', texto_hash = '', aviso = 'Mensagem apagada por quem enviou.',
              midia_tipo = '', midia_chave = '', midia_mime = '', midia_bytes = 0, midia_origem = '', midia_status = '', midia_erro = '', midia_nome = '', midia_link = ''
        WHERE id = ?`
    ).bind(m.id).run();
    await apagar(env, m.midia_chave);
  }
  if (results?.length) await publicarEvento(env, {
    companyId: conta.company_id, tipo: 'mensagem.apagada', conversaId: results[0].conversation_id, contaId: conta.id,
    dados: { mid: evento.mid, ocorrido_em: evento.ocorridoEm },
  });
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const modo = url.searchParams.get('hub.mode') || '';
  const desafio = url.searchParams.get('hub.challenge') || '';
  const enviado = url.searchParams.get('hub.verify_token') || '';

  if (modo !== 'subscribe') return textoPuro('Verificação inválida', 403);

  let esperado = '';
  try {
    esperado = await tokenVerificacao(env);
  } catch {
    console.error(JSON.stringify({ level: 'error', scope: 'hub:webhook', message: 'token de verificacao ilegivel' }));
    return textoPuro('Verificação indisponível', 503);
  }
  if (!esperado) {
    console.error(JSON.stringify({ level: 'warn', scope: 'hub:webhook', message: 'token de verificacao nao cadastrado' }));
    return textoPuro('Verificação não configurada', 503);
  }
  if (!(await igualSeguro(enviado, esperado))) {
    await registrar(env, { ator: 'meta', acao: 'verificar_webhook', resultado: 'negado' });
    return textoPuro('Verificação inválida', 403);
  }

  await registrar(env, { ator: 'meta', acao: 'verificar_webhook', resultado: 'ok' });
  // Texto puro, exatamente o desafio recebido.
  return textoPuro(desafio);
}

export async function onRequestPost(contexto) {
  const { request, env } = contexto;
  const tamanho = Number(request.headers.get('content-length') || 0);
  if (tamanho > LIMITE_BYTES) return textoPuro('Payload muito grande', 413);

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > LIMITE_BYTES) return textoPuro('Payload muito grande', 413);

  const segredo = await segredoDoApp(env).catch(() => ({ valor: '' }));
  if (!segredo.valor) {
    console.error(JSON.stringify({ level: 'error', scope: 'hub:webhook', message: 'app secret ausente' }));
    return textoPuro('Assinatura não verificável', 503);
  }

  // Primeiro a assinatura, depois o JSON. Nunca o contrário.
  const confere = await assinaturaConfere(segredo.valor, bytes, request.headers.get('X-Hub-Signature-256'));
  if (!confere) {
    console.error(JSON.stringify({ level: 'warn', scope: 'hub:webhook', message: 'assinatura invalida ou ausente' }));
    return textoPuro('Assinatura inválida', 401);
  }

  let payload;
  try {
    payload = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    console.error(JSON.stringify({ level: 'warn', scope: 'hub:webhook', message: 'json invalido' }));
    return textoPuro('JSON inválido', 400);
  }

  const ambiente = ambienteAtual(env);
  const eventos = normalizarEventos(payload);
  let gravados = 0;
  let repetidos = 0;
  let desconhecidos = 0;
  let falhas = 0;
  let precisaBaixarMidia = false;
  const empresas = new Set();

  for (const evento of eventos) {
    let marcado = false;
    try {
      // A empresa é resolvida pela conta profissional destinatária do evento já
      // validado — nunca pelo remetente e nunca por algo escrito no corpo.
      const conta = await env.DB.prepare(
        `SELECT ig.id, ig.company_id, ig.authorization_id, ig.ig_user_id, ig.username,
                c.retencao_mensagens
           FROM hub_ig_accounts ig
           JOIN hub_companies c ON c.id = ig.company_id
          WHERE ig.ig_user_id = ? AND ig.ambiente = ? AND ig.status <> 'desconectado'`
      ).bind(evento.igUserId, ambiente).first();
      if (!conta) {
        // Conta desconhecida: ignora de forma controlada, sem dado pessoal.
        desconhecidos += 1;
        console.error(JSON.stringify({ level: 'info', scope: 'hub:webhook', message: 'conta fora do Hub', tipo: evento.tipo }));
        continue;
      }

      // Idempotência por conta + tipo + identificador do evento.
      const marca = await env.DB.prepare(
        `INSERT OR IGNORE INTO hub_webhook_events (ig_user_id, tipo, evento_id) VALUES (?, ?, ?)`
      ).bind(evento.igUserId, evento.tipo, evento.eventoId).run();
      if (!marca?.meta?.changes) { repetidos += 1; continue; }
      marcado = true;

      if (evento.tipo === 'mensagem_apagada') {
        await apagarMensagem(env, conta, evento);
        continue;
      }
      empresas.add(conta.company_id);

      await env.DB.prepare(
        `INSERT INTO hub_conversations (ig_account_id, company_id, participante_id, ultima_mensagem_em)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(ig_account_id, participante_id) DO UPDATE SET ultima_mensagem_em = excluded.ultima_mensagem_em`
      ).bind(conta.id, conta.company_id, evento.participanteId, evento.ocorridoEm).run();

      const conversa = await env.DB.prepare(
        `SELECT id FROM hub_conversations WHERE ig_account_id = ? AND participante_id = ?`
      ).bind(conta.id, evento.participanteId).first();
      if (!conversa) continue;

      // De qual anúncio a pessoa veio. Perdeu agora, a Meta não conta de novo.
      if (evento.anuncio) {
        await env.DB.prepare(
          'INSERT OR IGNORE INTO hub_ad_entradas (conversation_id, company_id, mid, ad_id, titulo, ocorrido_em) VALUES (?, ?, ?, ?, ?, ?)'
        ).bind(conversa.id, conta.company_id, evento.mid, evento.anuncio.ad_id, evento.anuncio.titulo, evento.ocorridoEm).run();
      }

      // Quem tem CRM próprio não guarda histórico aqui: o texto vai no evento
      // e no banco do Hub fica só a impressão dele, que basta para barrar
      // duplicata e reconciliar o eco.
      const guardar = guardaTexto(conta.retencao_mensagens);
      const impressao = await hashDoTexto(evento.texto);

      // O eco da nossa própria resposta NÃO traz o mesmo identificador do
      // envio: a Meta devolve "new_ig_dm_item:..." no POST e manda
      // "ig_dm_item:..." no webhook. Comparar mid não resolve, então o eco é
      // reconciliado com a mensagem que acabamos de enviar — mesma conversa,
      // mesma impressão do texto, ainda sem eco e recente.
      if (evento.direcao === 'saida') {
        const aguardando = await env.DB.prepare(
          `SELECT id FROM hub_messages
            WHERE conversation_id = ? AND direcao = 'saida' AND eco_confirmado = 0
              AND tipo = 'texto' AND texto_hash = ?
              AND ocorrido_em >= datetime('now', '-15 minutes')
            ORDER BY id LIMIT 1`
        ).bind(conversa.id, impressao).first();
        if (aguardando) {
          await env.DB.prepare(
            `UPDATE hub_messages SET mid = ?, eco_confirmado = 1, status = 'enviada' WHERE id = ?`
          ).bind(evento.mid, aguardando.id).run();
          await publicarEvento(env, {
            companyId: conta.company_id, tipo: 'mensagem.confirmada',
            conversaId: conversa.id, contaId: conta.id,
            dados: { mid: evento.mid, ocorrido_em: evento.ocorridoEm },
          });
          repetidos += 1;
          continue;
        }
      }

      // Anexo: a URL da Meta expira, então guardamos o endereço só para
      // baixar o arquivo logo em seguida e ficar com a cópia no R2.
      const midia = evento.midia || null;
      const insercao = await env.DB.prepare(
        `INSERT OR IGNORE INTO hub_messages
           (conversation_id, direcao, mid, tipo, texto, texto_hash, aviso, status, ocorrido_em, eco_confirmado,
            midia_tipo, midia_origem, midia_status, midia_nome, midia_link)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        conversa.id, evento.direcao, evento.mid, evento.tipo,
        guardar ? evento.texto : '', impressao,
        evento.aviso, evento.direcao === 'saida' ? 'enviada' : 'recebida',
        evento.ocorridoEm, evento.direcao === 'saida' ? 1 : 0,
        midia ? midia.tipo : '', midia ? midia.url : '', midia ? 'pendente' : '',
        guardar ? evento.nome || '' : '', guardar ? evento.link || '' : '',
      ).run();
      if (!insercao?.meta?.changes) { repetidos += 1; continue; }
      if (midia) precisaBaixarMidia = true;

      if (evento.direcao === 'entrada') {
        await env.DB.prepare(
          // MAX: uma entrega atrasada de evento ANTIGO não pode puxar a janela
          // para trás nem para frente. Vale sempre o horário original da
          // mensagem de entrada mais recente.
          `UPDATE hub_conversations
              SET nao_lidas = nao_lidas + 1,
                  ultima_entrada_em = MAX(COALESCE(ultima_entrada_em, ''), ?)
            WHERE id = ?`
        ).bind(evento.ocorridoEm, conversa.id).run();
      }
      await env.DB.prepare(
        `UPDATE hub_ig_accounts SET ultima_atividade_em = ?, status = CASE WHEN status IN ('webhook_pendente','pronto_para_teste') THEN 'ativo' ELSE status END WHERE id = ?`
      ).bind(evento.ocorridoEm, conta.id).run();

      // Encaminha para o CRM da empresa. O conteúdo viaja aqui, mesmo quando o
      // Hub não o guarda.
      await publicarEvento(env, {
        companyId: conta.company_id,
        tipo: evento.direcao === 'entrada' ? 'mensagem.recebida' : 'mensagem.enviada',
        conversaId: conversa.id,
        contaId: conta.id,
        dados: {
          mid: evento.mid,
          tipo: evento.tipo,
          midia_tipo: evento.midia ? evento.midia.tipo : '',
          texto: evento.texto,
          aviso: evento.aviso,
          link: evento.link || '',
          nome: evento.nome || '',
          ocorrido_em: evento.ocorridoEm,
          participante_id: evento.participanteId,
          conta: { id: conta.id, ig_user_id: conta.ig_user_id, username: conta.username },
        },
      });
      gravados += 1;
    } catch (erro) {
      console.error(JSON.stringify({ level: 'error', scope: 'hub:webhook', message: 'falha ao persistir evento', tipo: evento.tipo }));
      falhas += 1;
      // Sem isto, o reenvio da Meta seria descartado como repetido e a mensagem sumiria.
      if (marcado) {
        await env.DB.prepare('DELETE FROM hub_webhook_events WHERE ig_user_id = ? AND tipo = ? AND evento_id = ?')
          .bind(evento.igUserId, evento.tipo, evento.eventoId).run().catch(() => {});
      }
    }
  }

  for (const mencao of normalizarMencoes(payload)) if (!(await receberMencao(env, mencao))) falhas += 1;

  if (gravados || desconhecidos) {
    await registrar(env, {
      ator: 'meta', acao: 'webhook_instagram', resultado: 'ok',
      detalhe: `gravados=${gravados} repetidos=${repetidos} desconhecidos=${desconhecidos}`,
    });
  }

  // Baixar o anexo da CDN da Meta fica FORA do caminho da resposta: a Meta
  // espera confirmação rápida, e a URL dela expira em minutos.
  // Pelo mesmo motivo, quem escreveu também é identificado aqui, sem depender de alguém abrir a caixa.
  if (precisaBaixarMidia || empresas.size) {
    const tarefa = Promise.all([
      precisaBaixarMidia ? ingerirPendentes(env, { limite: 10 }) : null,
      empresas.size ? configMeta(env).then(config => Promise.all([...empresas].map(companyId => atualizarPerfis(env, {
        companyId, ambiente, graphVersion: config.graph_version, limite: 5,
      })))) : null,
    ]).catch(() => {});
    if (typeof contexto.waitUntil === 'function') contexto.waitUntil(tarefa); else await tarefa;
  }

  // Confirmação só depois da persistência durável. Falhou algum: a Meta reenvia, e o que já entrou não repete.
  if (falhas) return textoPuro('Tente de novo', 500);
  return textoPuro('EVENT_RECEIVED');
}
