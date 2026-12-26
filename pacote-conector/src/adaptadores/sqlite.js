// Adaptador de referência para CRMs sobre SQLite (node:sqlite, better-sqlite3
// e compatíveis: basta ter `exec` e `prepare().run/get/all`).
//
// É UM adaptador por família de plataforma, não um por cliente. Um CRM em
// Postgres escreve o seu com o mesmo contrato e reusa todo o resto.

import { CANAIS } from '../canal.js';

export function adaptadorSqlite(db, { nome = 'sqlite' } = {}) {
  const run = (sql, ...valores) => db.prepare(sql).run(...valores);
  const get = (sql, ...valores) => db.prepare(sql).get(...valores);
  const all = (sql, ...valores) => db.prepare(sql).all(...valores);

  return {
    nome,

    // ── schema ──
    schemaAtual() {
      try { return get('SELECT MAX(numero) AS n FROM conector_schema')?.n || 0; } catch { return 0; }
    },
    executarSql(sql) { db.exec(sql); },
    registrarSchema(migracao) {
      run('INSERT OR IGNORE INTO conector_schema (numero, nome) VALUES (?, ?)', migracao.numero, migracao.nome);
    },

    // ── cursor ──
    lerCursor(empresa) {
      return get('SELECT valor FROM conector_cursores WHERE empresa = ?', empresa)?.valor || 0;
    },
    gravarCursor(empresa, valor) {
      run(`INSERT INTO conector_cursores (empresa, valor, atualizado_em) VALUES (?, ?, datetime('now'))
           ON CONFLICT (empresa) DO UPDATE SET valor = excluded.valor, atualizado_em = excluded.atualizado_em`,
        empresa, Number(valor) || 0);
    },

    // ── conversas ──
    acharConversa(empresa, { chave }) {
      return get('SELECT * FROM conector_conversas WHERE empresa = ? AND chave = ?', empresa, chave) || null;
    },
    registrarConversa(empresa, dados) {
      run(`INSERT INTO conector_conversas
             (empresa, chave, canal, conta_receptora, conta_arroba, externo_id, hub_conversa_id, ultima_em)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (empresa, chave) DO UPDATE SET
             hub_conversa_id = excluded.hub_conversa_id,
             conta_arroba = excluded.conta_arroba`,
        empresa, dados.chave, dados.canal, dados.contaReceptora, dados.contaArroba || '',
        dados.externoId, Number(dados.hubConversaId) || 0, dados.ocorridoEm || null);
      return get('SELECT * FROM conector_conversas WHERE empresa = ? AND chave = ?', empresa, dados.chave);
    },
    atualizarContato(empresa, { conversaLocalId, nome, arroba, foto }) {
      // Identificação só por chave externa. Nome, @ e foto são enfeite da
      // tela: NUNCA servem para unir históricos.
      run(`UPDATE conector_conversas SET contato_nome = ?, contato_arroba = ?, contato_foto = ?
            WHERE empresa = ? AND id = ?`,
        nome || '', arroba || '', foto || '', empresa, conversaLocalId);
    },

    // ── mensagens ──
    registrarMensagem(empresa, dados) {
      if (dados.confirmacao) {
        run(`UPDATE conector_mensagens SET status = 'enviada'
              WHERE empresa = ? AND externo_id = ?`, empresa, dados.externoId);
        return { novo: false, id: 0 };
      }
      const antes = get('SELECT id FROM conector_mensagens WHERE empresa = ? AND conversa_id = ? AND externo_id = ?',
        empresa, dados.conversaLocalId, dados.externoId);
      if (antes) return { novo: false, id: antes.id };

      run(`INSERT INTO conector_mensagens
             (empresa, conversa_id, canal, direcao, externo_id, texto, aviso, midia_tipo, status, ocorrido_em)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        empresa, dados.conversaLocalId, dados.canal, dados.direcao, dados.externoId,
        dados.texto || '', dados.aviso || '', dados.midiaTipo || '',
        dados.direcao === 'saida' ? 'enviada' : 'recebida', dados.ocorridoEm);

      const criada = get('SELECT id FROM conector_mensagens WHERE empresa = ? AND conversa_id = ? AND externo_id = ?',
        empresa, dados.conversaLocalId, dados.externoId);
      run(`UPDATE conector_conversas
              SET ultima_em = ?,
                  ultima_entrada_em = CASE WHEN ? = 'entrada' THEN ? ELSE ultima_entrada_em END,
                  nao_lidas = nao_lidas + CASE WHEN ? = 'entrada' THEN 1 ELSE 0 END
            WHERE empresa = ? AND id = ?`,
        dados.ocorridoEm, dados.direcao, dados.ocorridoEm, dados.direcao, empresa, dados.conversaLocalId);
      return { novo: true, id: criada.id };
    },

    // ── mídias ──
    registrarTarefaMidia(empresa, dados) {
      run(`INSERT OR IGNORE INTO conector_midias (empresa, mensagem_id, hub_conversa_id, externo_id, tipo)
           VALUES (?, ?, ?, ?, ?)`,
        empresa, dados.mensagemLocalId, Number(dados.hubConversaId) || 0, dados.externoId, dados.tipo);
    },
    tarefasDeMidiaPendentes(empresa, { limite = 5 } = {}) {
      return all(`SELECT * FROM conector_midias WHERE empresa = ? AND estado = 'pendente' ORDER BY id LIMIT ?`,
        empresa, limite);
    },
    concluirTarefaMidia(empresa, { id, referencia, mime, bytes }) {
      run(`UPDATE conector_midias SET estado = 'guardada', erro = '' WHERE empresa = ? AND id = ?`, empresa, id);
      run(`UPDATE conector_mensagens SET midia_referencia = ?, midia_mime = ?, midia_bytes = ?
            WHERE id = (SELECT mensagem_id FROM conector_midias WHERE empresa = ? AND id = ?)`,
        referencia || '', mime || '', Number(bytes) || 0, empresa, id);
    },
    falharTarefaMidia(empresa, { id, tentativas, desistir, erro }) {
      run(`UPDATE conector_midias SET tentativas = ?, erro = ?, estado = ? WHERE empresa = ? AND id = ?`,
        Number(tentativas) || 0, String(erro || '').slice(0, 200), desistir ? 'desistiu' : 'pendente', empresa, id);
    },

    // ── diagnóstico ──
    isolarEvento(empresa, { evento, motivo }) {
      // Sem vínculo válido o evento fica AQUI. Nunca numa empresa padrão.
      run('INSERT INTO conector_eventos_isolados (empresa, corpo, motivo) VALUES (?, ?, ?)',
        empresa, JSON.stringify(evento).slice(0, 4000), String(motivo || '').slice(0, 300));
    },

    // ── consulta combinada: a MESMA interface para os dois canais ──
    listarConversas(empresa, { canal = 'todos', busca = '', limite = 100 } = {}) {
      const filtroCanal = canal && canal !== 'todos' ? ' AND canal = ?' : '';
      const filtroBusca = busca ? ' AND (contato_nome LIKE ? OR contato_arroba LIKE ? OR externo_id LIKE ?)' : '';
      const valores = [empresa];
      if (filtroCanal) valores.push(canal);
      if (filtroBusca) { const alvo = `%${busca}%`; valores.push(alvo, alvo, alvo); }
      valores.push(limite);
      return all(
        `SELECT * FROM conector_conversas WHERE empresa = ?${filtroCanal}${filtroBusca}
          ORDER BY COALESCE(ultima_em, criado_em) DESC LIMIT ?`, ...valores);
    },
    listarMensagens(empresa, conversaId, { limite = 40 } = {}) {
      const linhas = all(`SELECT * FROM conector_mensagens WHERE empresa = ? AND conversa_id = ?
                           ORDER BY id DESC LIMIT ?`, empresa, conversaId, limite);
      return linhas.reverse();
    },
    marcarLida(empresa, conversaId) {
      run('UPDATE conector_conversas SET nao_lidas = 0 WHERE empresa = ? AND id = ?', empresa, conversaId);
    },
    conversaPorId(empresa, conversaId) {
      return get('SELECT * FROM conector_conversas WHERE empresa = ? AND id = ?', empresa, conversaId) || null;
    },
    /** Grava a resposta que o atendente escreveu, nos dois canais. */
    registrarSaida(empresa, { conversaLocalId, canal, externoId, texto, ocorridoEm }) {
      run(`INSERT OR IGNORE INTO conector_mensagens
             (empresa, conversa_id, canal, direcao, externo_id, texto, status, ocorrido_em)
           VALUES (?, ?, ?, 'saida', ?, ?, 'enviada', ?)`,
        empresa, conversaLocalId, canal || CANAIS.WHATSAPP, externoId, texto, ocorridoEm);
      run('UPDATE conector_conversas SET ultima_em = ? WHERE empresa = ? AND id = ?', ocorridoEm, empresa, conversaLocalId);
    },
  };
}
