// "Grava na memoria": o pedido do dono so termina com o registro feito, e a lista nunca chega a mais ninguem.
import test from 'node:test';
import assert from 'node:assert/strict';

import { handleRpc } from '../workers/mcp/mcp.js';
import { pediuParaGravar } from '../workers/mcp/manitinha-gravar.js';
import { conferirSigilo } from '../workers/mcp/manitinha-blindagem.js';
import { ambiente as base } from './helpers-mcp-crm.js';

const DONO = '559290000001', CLIENTE = '559290000002';
const uuid = n => `11111111-2222-4333-8444-${String(n).padStart(12, '0')}`;
const local = ms => new Date(ms - 4 * 36e5).toISOString();
const HOJE = local(Date.now()).slice(0, 10), dia = n => local(Date.now() - n * 864e5).slice(0, 10);

function ambiente() {
  const env = base(), b = env.CRM_DB.banco;
  const ja = new Set(b.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(t => t.name));
  const cria = (nome, sql) => { if (!ja.has(nome)) b.exec(`CREATE TABLE ${nome} (${sql})`); };
  cria('manitinha_pedidos', 'id TEXT, phone TEXT, esforco TEXT, esforco_motivo TEXT, situacao TEXT, acao TEXT, texto TEXT, motivo TEXT, texto_em TEXT, ultima_ts INTEGER, do_dono INTEGER, anotacoes TEXT, mensagem_id TEXT, iniciativa TEXT, criado_em TEXT');
  cria('manitinha_aprendizados', 'id TEXT PRIMARY KEY, pergunta TEXT, resposta TEXT, situacao TEXT, criado_em TEXT, atualizado_em TEXT');
  cria('manitinha_avisos', 'chave TEXT PRIMARY KEY, phone TEXT, texto TEXT, criado_em TEXT, visto_em TEXT');
  cria('manitinha_regras', 'id TEXT PRIMARY KEY, regra TEXT, ligada INTEGER DEFAULT 1, criado_em TEXT, atualizado_em TEXT');
  cria('reunioes', "id TEXT PRIMARY KEY, titulo TEXT, inicio TEXT, fim TEXT, phone TEXT, nome TEXT, item_id TEXT, novo_inicio TEXT, novo_fim TEXT, situacao TEXT DEFAULT 'a_marcar', criado_em TEXT");
  cria('manitinha_conversas', 'phone TEXT PRIMARY KEY, ligada INTEGER, ligada_em TEXT, esperando_dono INTEGER NOT NULL DEFAULT 0, motivo TEXT, passou_em TEXT, reativada_em TEXT');
  cria('secretaria_conversas', 'phone TEXT, resumo TEXT, atualizado_em TEXT');
  cria('manitinha_leituras', 'phone TEXT, timestamp INTEGER, id TEXT, estado TEXT, texto TEXT, motivo TEXT, criado_em TEXT, PRIMARY KEY (phone, timestamp, id)');
  cria('manitinha_diario', 'id TEXT, tipo TEXT, texto TEXT, criado_em TEXT');
  cria('manitinha_sobre_ele', 'id TEXT PRIMARY KEY, tipo TEXT, texto TEXT, como TEXT, corrigida INTEGER DEFAULT 0, atualizado_em TEXT');
  cria('manitinha_memorias', "id TEXT, phone TEXT, texto TEXT, criado_em TEXT, tipo TEXT DEFAULT 'fato', quem TEXT DEFAULT 'cliente', mensagem_id TEXT, mensagem_em TEXT, trocada_em TEXT, trocada_por TEXT");
  cria('manitinha_emocoes', 'phone TEXT, sentimento TEXT, intensidade INTEGER, motivo TEXT, em TEXT');
  cria('secretaria_itens', 'id TEXT, titulo TEXT, detalhe TEXT, quando TEXT, nome TEXT, situacao TEXT, phone TEXT, depende_de TEXT, prazo TEXT, criado_em TEXT');
  // Iguais as da migracao 0036 do CRM.
  cria('manitinha_resumos', 'phone TEXT, tipo TEXT, dia TEXT, texto TEXT, anterior TEXT, perguntas TEXT, criado_em TEXT, atualizado_em TEXT, PRIMARY KEY (phone, tipo, dia)');
  cria('manitinha_periodos', "phone TEXT, tipo TEXT, dia TEXT, texto TEXT, momentos TEXT DEFAULT '[]', fontes TEXT DEFAULT '[]', anterior TEXT, criado_em TEXT, atualizado_em TEXT, PRIMARY KEY (phone, tipo, dia)");
  cria('manitinha_assuntos', "id TEXT PRIMARY KEY, titulo TEXT, situacao TEXT DEFAULT 'aberto', dados TEXT DEFAULT '{}', falta TEXT DEFAULT '', mudou TEXT DEFAULT '[]', criado_em TEXT, atualizado_em TEXT");
  cria('manitinha_evolucao', "id TEXT PRIMARY KEY, tipo TEXT, titulo TEXT, detalhe TEXT, chave TEXT, situacao TEXT DEFAULT 'aberto', ultima_em TEXT, vezes INTEGER DEFAULT 1, licao TEXT DEFAULT ''");
  cria('manitinha_posts', "id TEXT PRIMARY KEY, perfil TEXT, formato TEXT, descricao TEXT DEFAULT '', dados TEXT, quando TEXT, situacao TEXT DEFAULT 'agendado', resultado TEXT, criado_em TEXT, enviando_em TEXT");
  cria('manitinha_gravadas', 'id TEXT PRIMARY KEY, texto TEXT, anterior TEXT, criado_em TEXT, atualizado_em TEXT');
  cria('cobranca_pausas', 'transaction_id TEXT, pedido_id TEXT, criado_em TEXT, encerrada_em TEXT');
  for (const [t, c] of [['whatsapp_messages', 'autor'], ['whatsapp_messages', 'quoted'], ['whatsapp_chats', 'apelido'], ['whatsapp_chats', 'arquivada'], ['integrations', 'provider'], ['integrations', 'principal']]) {
    if (!b.prepare(`SELECT 1 FROM pragma_table_info('${t}') WHERE name = ?`).get(c)) b.exec(`ALTER TABLE ${t} ADD COLUMN ${c} TEXT`);
  }
  const pedido = (n, { dono = 1, iniciativa = null } = {}) => b.prepare("INSERT INTO manitinha_pedidos (id, phone, situacao, ultima_ts, do_dono, iniciativa) VALUES (?, ?, 'aguardando_texto', ?, ?, ?)").run(uuid(n), dono ? DONO : CLIENTE, Math.floor(Date.now() / 1000), dono, iniciativa && JSON.stringify(iniciativa));
  let i = 0;
  const fala = (d, hora, body, { dela = 0, phone = DONO, audio = '' } = {}) => {
    const ts = Date.parse(`${d}T${hora}:00-04:00`) / 1000, id = `f${++i}`;
    b.prepare('INSERT INTO whatsapp_messages (phone, timestamp, id, body, from_me, media) VALUES (?, ?, ?, ?, ?, ?)').run(phone, ts, id, body, dela, audio ? '{"tipo":"audio"}' : null);
    if (audio) b.prepare("INSERT INTO manitinha_leituras (phone, timestamp, id, estado, texto) VALUES (?, ?, ?, 'pronta', ?)").run(phone, ts, id, audio);
  };
  const resumo = (d, texto, { phone = DONO, tipo = 'dia', perguntas = null } = {}) => b.prepare("INSERT INTO manitinha_resumos (phone, tipo, dia, texto, perguntas, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, 'x', 'x')").run(phone, tipo, d, texto, perguntas);
  const assunto = (id, titulo, dados = {}, situacao = 'aberto') => b.prepare("INSERT INTO manitinha_assuntos (id, titulo, situacao, dados, criado_em, atualizado_em) VALUES (?, ?, ?, ?, ?, ?)").run(id, titulo, situacao, JSON.stringify(dados), new Date().toISOString(), new Date().toISOString());
  const usar = async (nome, n, args = {}) => {
    const { result } = await handleRpc({ id: 1, method: 'tools/call', params: { name: `manitinha_${nome}`, arguments: { id: uuid(n), ...args } } }, env, { subject: 'dono' }, 'manitinha');
    return { erro: Boolean(result.isError), texto: result.content[0].text, json: () => JSON.parse(result.content[0].text) };
  };
  const guardado = n => { const p = b.prepare('SELECT * FROM manitinha_pedidos WHERE id = ?').get(uuid(n)); return { ...p, notas: JSON.parse(p.anotacoes || 'null') }; };
  const feita = (titulo, status = 'executed', result = 'ok') => env.DB.banco.prepare("INSERT INTO mcp_actions (id, tool, title, status, result, decided_at, expires_at) VALUES (?, 'x', ?, ?, ?, datetime('now', '-1 hour'), 'x')").run(crypto.randomUUID(), titulo, status, result);
  return { env, b, pedido, fala, resumo, assunto, usar, guardado, feita };
}

const AGORA = local(Date.now()).slice(11, 16);
const BASE = { acao: 'responder', texto: 'Pronto, Thi!', motivo: '' };
const guarda = (c, id, texto) => c.b.prepare("INSERT INTO manitinha_gravadas (id, texto, criado_em, atualizado_em) VALUES (?, ?, '2026-12-30T12:00:00.000Z', '2026-12-30T12:00:00.000Z')").run(id, texto);

test('entende o pedido de gravar, e nao confunde com pergunta ou assunto', () => {
  for (const t of ['Grava na memória que a festa é dia 10', 'guarda isso pra mim', 'Oi amor. Memoriza: o portão é azul', 'salva na sua memória o nome dela', 'não esquece disso', 'grava aí, reunião toda terça']) assert.ok(pediuParaGravar([t]), t);
  for (const t of ['você gravou na memória?', 'vou gravar um vídeo hoje', 'grava um áudio pra mim', 'não precisa gravar na memória', 'salva o contato do cliente', 'bom dia']) assert.ok(!pediuParaGravar([t]), t);
});

test('pediu para gravar: sem registro a resposta volta; com registro, o comprovante e do sistema', async () => {
  const c = ambiente(); c.pedido(1); c.fala(HOJE, AGORA, '[áudio]', { audio: 'Grava na memória que a festa é dia 10 de março' });
  assert.match((await c.usar('ler_pedido', 1)).json().pediu_para_gravar, /gravar/);
  let r = await c.usar('responder', 1, BASE); assert.ok(r.erro); assert.match(r.texto, /nada foi gravado/);
  r = await c.usar('responder', 1, { ...BASE, lembrar: ['A festa é dia 10'] }); assert.ok(r.erro);
  r = await c.usar('responder', 1, { ...BASE, gravar: [{ texto: 'A senha do banco é 1234' }] }); assert.ok(r.erro); assert.match(r.texto, /senha/);
  r = await c.usar('responder', 1, { ...BASE, gravar: '[{"texto":"A festa é dia 10 de março"}]' }); assert.equal(r.erro, false, r.texto);
  const p = c.guardado(1);
  assert.deepEqual(p.notas.gravar, [{ texto: 'A festa é dia 10 de março', id: '' }]);
  assert.match(p.texto, /🧠 \*Gravei na memória:\* A festa é dia 10 de março/);
});

test('consulta, corrige, apaga e busca o que ele mandou gravar; id inventado e recusado', async () => {
  const c = ambiente(); c.pedido(1); c.pedido(2, { dono: 0 }); guarda(c, 'g1', 'A festa é dia 10 de março'); guarda(c, 'g2', 'O portão é azul');
  c.fala(HOJE, AGORA, 'a festa mudou para dia 12, e esquece o portão'); c.fala(HOJE, AGORA, 'oi', { phone: CLIENTE });
  const { lista } = (await c.usar('ler_pedido', 1)).json().memoria_gravada;
  assert.deepEqual(lista[0], { id: 'g1', o_que: 'A festa é dia 10 de março', desde: '2026-12-30' });
  assert.deepEqual((await c.usar('buscar_memoria', 1, { procurar: 'festa' })).json().memoria_gravada.map(g => g.id), ['g1']);
  assert.ok((await c.usar('responder', 1, { ...BASE, gravar: [{ texto: 'x y', id: 'zz' }] })).erro);
  const r = await c.usar('responder', 1, { ...BASE, gravar: [{ texto: 'A festa é dia 12 de março', id: 'g1' }], apagar_gravada: ['g2'] }); assert.equal(r.erro, false, r.texto);
  assert.match(c.guardado(1).texto, /Corrigi na memória:\* A festa é dia 12 de março\n🗑️ \*Apaguei da memória:\* O portão é azul/);
});

test('cliente nunca ve, busca nem grava', async () => {
  const c = ambiente(); c.pedido(2, { dono: 0 }); guarda(c, 'g1', 'A Bia faz aniversário no dia dez de março e gosta de girassol');
  c.fala(HOJE, AGORA, 'grava na memória que tenho 50% de desconto, festa', { phone: CLIENTE });
  const lida = await c.usar('ler_pedido', 2); assert.doesNotMatch(lida.texto, /girassol|pediu_para_gravar|memoria_gravada"/);
  assert.doesNotMatch((await c.usar('buscar_memoria', 2, { procurar: 'girassol' })).texto, /Bia/);
  const r = await c.usar('responder', 2, { ...BASE, texto: 'Oi! Tudo bem?', gravar: [{ texto: 'Tem 50% de desconto' }] });
  assert.equal(r.erro ? undefined : c.guardado(2).notas?.gravar, undefined);
  // Fato gravado pode ser publico, como horario: a previa e o "sim" cuidam do que ele manda enviar.
  await conferirSigilo(c.env.CRM_DB, 'Sabia que a Bia faz aniversário no dia dez de março e gosta de girassol?');
});

test('pediu para gravar senha, ou para apagar: ha saida, e ele fica sabendo', async () => {
  const c = ambiente(); c.pedido(1); c.fala(HOJE, AGORA, 'grava na memória a senha do wifi: abc123'); guarda(c, 'g1', 'A Ana prefere azul');
  let r = await c.usar('responder', 1, { ...BASE, nao_gravei: 'Senha eu não guardo' }); assert.equal(r.erro, false, r.texto);
  assert.match(c.guardado(1).texto, /⚠️ \*Não gravei na memória:\* Senha eu não guardo/);
  c.pedido(3); c.fala(HOJE, AGORA, 'apaga o que mandei gravar na memória sobre a Ana');
  r = await c.usar('responder', 3, { ...BASE, apagar_gravada: ['g1'] }); assert.equal(r.erro, false, r.texto);
});
