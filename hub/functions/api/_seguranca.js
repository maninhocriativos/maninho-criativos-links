// Trava externa, pausas e limites de envio — um lugar só.
//
// Regra que vale acima de tudo: **a integração externa está desligada até
// alguém ligar de propósito**. Falta de configuração é "desligado", nunca
// "ligado por omissão". Esconder o botão não é bloquear: toda rota externa
// passa por aqui, inclusive o callback e as tarefas de segundo plano.
//
// O que a trava NÃO impede, de propósito: revogar uma conexão e atender
// pedido de exclusão autorizado. Fechar a porta não pode prender ninguém
// dentro.

import { HttpError } from '../../../functions/api/_utils.js';

export const FLAG_EXTERNO = 'integracao_externa';

/** Marca de tempo no formato que o banco usa. */
function agora() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

/**
 * A integração externa está liberada?
 *
 * Exige DUAS coisas ao mesmo tempo: a variável de ambiente `HUB_EXTERNO` em
 * `ligado` e a decisão gravada no banco. Uma sozinha não basta — assim nem um
 * deploy com variável errada nem uma escrita indevida no banco abrem a porta.
 */
export async function externoLiberado(env) {
  const porAmbiente = String(env?.HUB_EXTERNO || '').trim().toLowerCase() === 'ligado';
  if (!porAmbiente) return { liberado: false, motivo: 'A integração externa está desligada neste ambiente.' };

  let linha = null;
  try {
    linha = await env.DB.prepare('SELECT valor FROM hub_flags WHERE chave = ?').bind(FLAG_EXTERNO).first();
  } catch {
    // Tabela ausente (banco antigo) = desligado. Falha fecha, não abre.
    return { liberado: false, motivo: 'A integração externa está desligada.' };
  }
  if (String(linha?.valor || '').toLowerCase() !== 'ligado') {
    return { liberado: false, motivo: 'A integração externa está desligada por decisão do proprietário.' };
  }

  // Ambiente de produção da Meta é exigido para abrir ao cliente: em `teste`
  // as credenciais e autorizações são outras, e o app não passou pela análise.
  if (String(env?.HUB_AMBIENTE || 'teste').trim().toLowerCase() !== 'producao') {
    return { liberado: false, motivo: 'A integração externa só abre com o Hub em ambiente de produção.' };
  }
  return { liberado: true, motivo: '' };
}

/** Barra qualquer fluxo externo quando a trava está ativa. */
export async function exigirExternoLiberado(env, { acao = 'externo' } = {}) {
  const estado = await externoLiberado(env);
  if (estado.liberado) return estado;
  const erro = new HttpError(403, estado.motivo);
  erro.codigo = 'integracao_externa_desligada';
  erro.acao = acao;
  throw erro;
}

// ──────────────────────────────────────────────
// Pausa de envio
// ──────────────────────────────────────────────

/**
 * Procura uma pausa ativa que alcance este envio. A geral vem primeiro: é a
 * parada de emergência.
 */
export async function pausaAtiva(env, { companyId = 0, contaId = 0 } = {}) {
  let linhas = null;
  try {
    linhas = await env.DB.prepare(
      `SELECT escopo, referencia, motivo FROM hub_envio_pausas
        WHERE liberado_em IS NULL
          AND (escopo = 'geral'
            OR (escopo = 'empresa' AND referencia = ?)
            OR (escopo = 'perfil' AND referencia = ?))
        ORDER BY CASE escopo WHEN 'geral' THEN 0 WHEN 'empresa' THEN 1 ELSE 2 END
        LIMIT 1`
    ).bind(Number(companyId) || 0, Number(contaId) || 0).all();
  } catch {
    return null; // Tabela ausente: sem pausa configurada.
  }
  const pausa = linhas?.results?.[0];
  if (!pausa) return null;
  const alvo = pausa.escopo === 'geral' ? 'Todo o envio pelo Instagram está pausado.'
    : pausa.escopo === 'empresa' ? 'O envio desta empresa está pausado.'
      : 'O envio por este perfil está pausado.';
  // A mensagem diz o QUE aconteceu antes do PORQUÊ: só o motivo solto
  // ('emergência') não explica a quem está tentando responder.
  const porque = pausa.motivo ? ` Motivo: ${pausa.motivo}` : '';
  return { escopo: pausa.escopo, motivo: `${alvo}${porque}`, texto: alvo };
}

/** Liga uma pausa. Idempotente: pausar duas vezes não duplica. */
export async function pausar(env, { escopo, referencia = 0, motivo = '', por = '' }) {
  await env.DB.prepare(
    `INSERT INTO hub_envio_pausas (escopo, referencia, motivo, criado_por)
     VALUES (?, ?, ?, ?)
     ON CONFLICT (escopo, referencia) WHERE liberado_em IS NULL DO NOTHING`
  ).bind(escopo, Number(referencia) || 0, String(motivo).slice(0, 200), String(por).slice(0, 160)).run();
}

/**
 * Libera a pausa. Não dispara nada acumulado: quem voltar a enviar passa pela
 * validação inteira de novo, janela incluída.
 */
export async function liberarPausa(env, { escopo, referencia = 0, por = '' }) {
  await env.DB.prepare(
    `UPDATE hub_envio_pausas SET liberado_em = ?, liberado_por = ?
      WHERE escopo = ? AND referencia = ? AND liberado_em IS NULL`
  ).bind(agora(), String(por).slice(0, 160), escopo, Number(referencia) || 0).run();
}

// ──────────────────────────────────────────────
// Limites internos
// ──────────────────────────────────────────────

const LIMITE_PADRAO = { por_minuto: 20, por_hora: 200, por_dia: 1000 };

async function limiteDe(env, escopo, referencia) {
  try {
    const linha = await env.DB.prepare(
      'SELECT por_minuto, por_hora, por_dia FROM hub_envio_limites WHERE escopo = ? AND referencia = ?'
    ).bind(escopo, Number(referencia) || 0).first();
    return linha || null;
  } catch { return null; }
}

/**
 * Conta e confere as janelas de minuto, hora e dia. O limite mais restritivo
 * entre aplicativo, empresa, perfil e instalação é o que vale.
 *
 * Importante: **nunca** troque de conta, token ou canal para contornar um
 * limite — o alvo é o mesmo perfil, sempre.
 */
export async function consumirLimite(env, { companyId = 0, contaId = 0, instalacaoId = 0 }) {
  const alvos = [
    ['aplicativo', 0], ['empresa', companyId], ['perfil', contaId],
    ...(instalacaoId ? [['instalacao', instalacaoId]] : []),
  ];
  const configurados = await Promise.all(alvos.map(([escopo, ref]) => limiteDe(env, escopo, ref)));
  const efetivo = { ...LIMITE_PADRAO };
  for (const limite of configurados) {
    if (!limite) continue;
    for (const campo of ['por_minuto', 'por_hora', 'por_dia']) {
      if (Number(limite[campo]) > 0) efetivo[campo] = Math.min(efetivo[campo], Number(limite[campo]));
    }
  }

  const momento = new Date();
  const janelas = [
    ['minuto', efetivo.por_minuto, momento.toISOString().slice(0, 16), 120],
    ['hora', efetivo.por_hora, momento.toISOString().slice(0, 13), 7200],
    ['dia', efetivo.por_dia, momento.toISOString().slice(0, 10), 172800],
  ];

  for (const [nome, teto, carimbo, vidaSegundos] of janelas) {
    const chave = `perfil:${contaId}:${nome}:${carimbo}`;
    const expira = new Date(Date.now() + vidaSegundos * 1000).toISOString().replace('T', ' ').slice(0, 19);
    let total = 1;
    try {
      await env.DB.prepare(
        `INSERT INTO hub_envio_contagem (chave, total, expira_em) VALUES (?, 1, ?)
         ON CONFLICT (chave) DO UPDATE SET total = total + 1`
      ).bind(chave, expira).run();
      const linha = await env.DB.prepare('SELECT total FROM hub_envio_contagem WHERE chave = ?').bind(chave).first();
      total = Number(linha?.total || 1);
    } catch { return { permitido: true, motivo: '' }; }

    if (total > teto) {
      const erro = new HttpError(429, `Limite interno de envio atingido: ${teto} por ${nome}. Isto protege a conta contra restrição da Meta.`);
      erro.codigo = 'limite_interno';
      throw erro;
    }
  }
  return { permitido: true, limite: efetivo };
}

// ──────────────────────────────────────────────
// Espera progressiva
// ──────────────────────────────────────────────

const ESPERA_SEGUNDOS = [30, 120, 600, 1800];
const TENTATIVAS_MAXIMAS = ESPERA_SEGUNDOS.length;

/** Esta conta está em espera por erro anterior? */
export async function emEspera(env, contaId) {
  try {
    const linha = await env.DB.prepare(
      'SELECT tentativas, esperar_ate, motivo, definitivo FROM hub_envio_recuo WHERE ig_account_id = ?'
    ).bind(Number(contaId) || 0).first();
    if (!linha) return null;
    if (Number(linha.definitivo) === 1) {
      return { definitivo: true, motivo: linha.motivo || 'Envio interrompido: é preciso refazer a autorização.' };
    }
    if (linha.esperar_ate && linha.esperar_ate > agora()) {
      return { definitivo: false, motivo: `Aguardando antes de tentar de novo (${linha.motivo || 'erro temporário'}).`, ate: linha.esperar_ate };
    }
    return null;
  } catch { return null; }
}

/**
 * Registra a falha. Erro transitório vira espera progressiva; permissão
 * negada, revogação, restrição ou janela fechada param de vez.
 */
export async function registrarFalha(env, { contaId, status, motivo = '' }) {
  const definitivo = [401, 403, 409].includes(Number(status));
  let tentativas = 1;
  try {
    const linha = await env.DB.prepare('SELECT tentativas FROM hub_envio_recuo WHERE ig_account_id = ?')
      .bind(Number(contaId) || 0).first();
    tentativas = Math.min(TENTATIVAS_MAXIMAS, Number(linha?.tentativas || 0) + 1);
    const espera = ESPERA_SEGUNDOS[tentativas - 1] || ESPERA_SEGUNDOS[TENTATIVAS_MAXIMAS - 1];
    const ate = new Date(Date.now() + espera * 1000).toISOString().replace('T', ' ').slice(0, 19);
    await env.DB.prepare(
      `INSERT INTO hub_envio_recuo (ig_account_id, tentativas, esperar_ate, motivo, definitivo, atualizado_em)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (ig_account_id) DO UPDATE SET
         tentativas = excluded.tentativas, esperar_ate = excluded.esperar_ate,
         motivo = excluded.motivo, definitivo = excluded.definitivo, atualizado_em = excluded.atualizado_em`
    ).bind(Number(contaId) || 0, tentativas, definitivo ? null : ate,
      String(motivo).slice(0, 160), definitivo ? 1 : 0, agora()).run();
  } catch { /* o envio já falhou; não piore */ }
  return { definitivo, tentativas };
}

/** Envio deu certo: zera a espera daquela conta. */
export async function limparFalhas(env, contaId) {
  try {
    await env.DB.prepare('DELETE FROM hub_envio_recuo WHERE ig_account_id = ?').bind(Number(contaId) || 0).run();
  } catch { /* nada a limpar */ }
}

// ──────────────────────────────────────────────
// Trilha das tentativas barradas
// ──────────────────────────────────────────────

/**
 * Guarda o que foi impedido. Nunca o texto da mensagem, nem token, URL
 * assinada ou código OAuth — só o motivo e os identificadores.
 */
export async function registrarBloqueio(env, { companyId = null, contaId = null, instalacaoId = null, origem = '', motivo = '', correlacao = '' }) {
  try {
    await env.DB.prepare(
      `INSERT INTO hub_envio_bloqueios (company_id, ig_account_id, installation_id, origem, motivo, correlacao)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(companyId, contaId, instalacaoId, String(origem).slice(0, 40),
      String(motivo).slice(0, 200), String(correlacao).slice(0, 60)).run();
  } catch { /* a trilha não pode derrubar o pedido */ }
}
