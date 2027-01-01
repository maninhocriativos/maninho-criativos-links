// A leitura nova do "sim" (parte "sim" da tela): os 11 casos pedidos pelo dono, com ações de mentira.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRpc } from '../workers/mcp/mcp.js';
import { lerConfirmacao } from '../workers/mcp/manitinha-sim.js';
import { ambiente as base } from './helpers-mcp-crm.js';

const FONE = '559290000001', uuid = n => `11111111-2222-4333-8444-${String(n).padStart(12, '0')}`, T0 = Math.floor(Date.now() / 1000) - 60;
const f = (body, mais = {}) => ({ body, timestamp: T0, ...mais }), a = ouvido => ({ body: '[áudio]', media: '{}', tipo: 'audio', ouvido, timestamp: T0 });
const le = (falas, n = 1, exigente = false) => lerConfirmacao(falas, n, exigente);

test('o que passa a valer como sim', () => {
  for (const t of ['sim', 'pode', 'pode sim', 'Pode colocar', 'pode postar', 'pode mandar', 'manda', 'confirmo', 'isso, pode fazer', 'Simm', 'SIIIM!!', 'sin', 'pdoe', 'pode colocar 👍', 'Sim, pode publicar, tá?', 'pode agendar.']) assert.deepEqual(le([f(t)]).escolha, [1], t);
  for (const t of ['Pode colocar.', 'Sim. Pode colocar.', 'Pode postar, meu amor, obrigado!']) assert.deepEqual(le([a(t)]).escolha, [1], t);
  for (const t of ['pode?', 'será que pode colocar?', 'pode colocar a azul', 'pode colocar 800 reais', 'sim, mas muda a data', 'sim, espera', 'pode não', 'depois pode', 'pode colocar outra foto', 'sim e cobra o João', 'acho que sim', 'ok', 'colocar', '']) assert.ok(le([f(t)]).motivo, t);
  for (const t of ['Sim. Pode colocar a azul.', 'Pode colocar? Me fala.', 'Pode colocar. Só que é outro dia.']) assert.ok(le([a(t)]).motivo, t);
});

test('sim com outra mensagem junto, antes ou depois', () => {
  for (const falas of [[a('Estou no trânsito, meu bem.'), f('sim')], [f('Sim'), f('Adorei o dia de hoje')], [f('sim'), a('Chegou a minha irmã aqui em casa.')], [f('sim'), f('sim')]]) assert.deepEqual(le(falas).escolha, [1], JSON.stringify(falas));
  for (const [falas, motivo] of [[[f('sim'), f('espera')], 'mudou'], [[f('Sim'), f('pro João')], 'mudou'], [[f('Sim'), f('com a foto da praia')], 'mudou'], [[f('sim'), f('não')], 'mudou'], [[f('sim'), a(null)], 'nao_li'], [[f('sim'), f('[imagem]', { media: '{}', tipo: 'imagem' })], 'nao_li'], [[f('sim'), f('será que fica bom?')], 'mudou'], [[f('tudo bem?')], 'pergunta']]) assert.equal(le(falas).motivo, motivo, JSON.stringify(falas));
  // Dinheiro, anúncio e apagar: só o sim limpo.
  assert.equal(le([f('Sim'), f('Adorei o dia de hoje')], 1, true).motivo, 'exigente');
  assert.equal(le([f('simm')], 1, true).motivo, 'exigente');
  assert.deepEqual(le([f('sim')], 1, true).escolha, [1]);
  assert.deepEqual(le([f('sim, menos a 2')], 3).escolha, [1, 3]);
  assert.deepEqual(le([f('pode colocar')], 2).escolha, [1, 2]);
});

function ambiente(ligada = true) {
  const env = base(), b = env.CRM_DB.banco, ja = new Set(b.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map(t => t.name));
  const cria = (nome, sql) => { if (!ja.has(nome)) b.exec(`CREATE TABLE ${nome} (${sql})`); };
  cria('manitinha_pedidos', 'id TEXT, phone TEXT, esforco TEXT, esforco_motivo TEXT, situacao TEXT, acao TEXT, texto TEXT, motivo TEXT, texto_em TEXT, ultima_ts INTEGER, do_dono INTEGER, anotacoes TEXT, mensagem_id TEXT, iniciativa TEXT, criado_em TEXT');
  cria('manitinha_leituras', 'phone TEXT, timestamp INTEGER, id TEXT, estado TEXT, texto TEXT, motivo TEXT, criado_em TEXT, PRIMARY KEY (phone, timestamp, id)');
  cria('manitinha_aprendizados', 'id TEXT PRIMARY KEY, pergunta TEXT, resposta TEXT, situacao TEXT, criado_em TEXT, atualizado_em TEXT');
  cria('manitinha_conversas', 'phone TEXT PRIMARY KEY, ligada INTEGER, ligada_em TEXT, esperando_dono INTEGER NOT NULL DEFAULT 0, motivo TEXT, passou_em TEXT, reativada_em TEXT');
  cria('settings', 'key TEXT PRIMARY KEY, value TEXT');
  b.exec('DROP TABLE IF EXISTS erros; CREATE TABLE erros (impressao TEXT PRIMARY KEY, onde TEXT, rota TEXT, metodo TEXT, mensagem TEXT, pilha TEXT, usuario TEXT, navegador TEXT, extra TEXT, vezes INTEGER, primeira_em TEXT, ultima_em TEXT)');
  for (const c of ['autor', 'quoted']) if (!b.prepare("SELECT 1 FROM pragma_table_info('whatsapp_messages') WHERE name = ?").get(c)) b.exec(`ALTER TABLE whatsapp_messages ADD COLUMN ${c} TEXT`);
  if (ligada) b.exec(`INSERT OR REPLACE INTO settings (key, value) VALUES ('manitinha_partes', '{"sim":{"dono":true}}')`);
  const msg = (ts, id, body, meu, mais = {}) => b.prepare('INSERT INTO whatsapp_messages (phone, timestamp, id, body, from_me, media, quoted) VALUES (?, ?, ?, ?, ?, ?, ?)').run(mais.phone || FONE, ts, id, body, meu, mais.media || null, mais.quoted || null);
  const pedido = (n, ts, dono = 1) => b.prepare("INSERT INTO manitinha_pedidos (id, phone, situacao, ultima_ts, do_dono) VALUES (?, ?, 'aguardando_texto', ?, ?)").run(uuid(n), FONE, ts, dono);
  const usar = async (nome, n, args = {}) => { const { result } = await handleRpc({ id: 1, method: 'tools/call', params: { name: `manitinha_${nome}`, arguments: { id: uuid(n), ...args } } }, env, { subject: 'dono' }, 'manitinha'); return { erro: Boolean(result.isError), texto: result.content[0].text }; };
  const previa = n => b.prepare('SELECT texto FROM manitinha_pedidos WHERE id = ?').get(uuid(n)).texto;
  const mostrar = async (n, ts, { id = `eco${n}`, anotar = true } = {}) => {
    await usar('responder', n, { acao: 'responder', texto: 'Olha só', motivo: '' });
    b.prepare("UPDATE manitinha_pedidos SET situacao = 'enviada', mensagem_id = ? WHERE id = ?").run(anotar ? id : null, uuid(n)); msg(ts, id, previa(n) || 'dela', 1);
  };
  const ensinar = (n, pergunta = 'Fazem cardápio?') => usar('preparar', n, { acao: 'aprender', dados: { pergunta, resposta: 'Fazemos sim.' }, recomecar: false });
  const feitos = () => b.prepare("SELECT COUNT(*) n FROM manitinha_aprendizados WHERE resposta <> ''").get().n;
  const sim = n => usar('decidir', n, { decisao: 'confirmar' });
  return { env, b, msg, pedido, usar, mostrar, ensinar, feitos, sim, previa, erros: () => b.prepare('SELECT * FROM erros').all() };
}
async function comPrevia(c) { c.pedido(1, T0); const r = await c.ensinar(1); assert.equal(r.erro, false, r.texto); await c.mostrar(1, T0 + 5); }

test('recusa diz o motivo, repete a mesma prévia, anota a hora, e o próximo sim executa uma vez só', async () => {
  const c = ambiente(); await comPrevia(c);
  c.msg(T0 + 10, 'x1', 'sim', 0); c.msg(T0 + 11, 'x2', 'espera', 0); c.pedido(2, T0 + 11);
  const r = await c.sim(2);
  assert.match(r.texto, /Nada foi feito: outra mensagem sua/); assert.equal(c.feitos(), 0);
  assert.match(c.erros()[0].mensagem, /^Confirmação recusada/); assert.doesNotMatch(JSON.stringify(c.erros()), /cardápio/);
  assert.equal((await c.sim(2)).erro, true); assert.equal(c.feitos(), 0);
  await c.mostrar(2, T0 + 15); assert.match(c.previa(2), /^Olha só[\s\S]*cardápio[\s\S]*Posso fazer\?/);
  c.msg(T0 + 20, 'x3', 'pode colocar', 0); c.pedido(3, T0 + 20);
  assert.match((await c.sim(3)).texto, /^Feito/); assert.equal(c.feitos(), 1);
  c.msg(T0 + 25, 'x4', 'sim', 0); c.pedido(4, T0 + 25);
  assert.equal((await c.sim(4)).erro, true); assert.equal(c.feitos(), 1);
});

test('prévia vencida volta; envio sem anotação é achado na conversa; prévia que não chegou não vale', async () => {
  const v = ambiente(); await comPrevia(v); v.env.DB.banco.exec("UPDATE mcp_actions SET created_at = datetime('now', '-40 minutes')");
  v.msg(T0 + 10, 'x1', 'sim', 0); v.pedido(2, T0 + 10);
  assert.match((await v.sim(2)).texto, /passou de 30 minutos/); assert.equal(v.feitos(), 0);
  await v.mostrar(2, T0 + 15); v.msg(T0 + 20, 'x2', 'sim', 0); v.pedido(3, T0 + 20); assert.match((await v.sim(3)).texto, /^Feito/);

  const s = ambiente(); s.pedido(1, T0); await s.ensinar(1); await s.mostrar(1, T0 + 5, { anotar: false });
  s.msg(T0 + 10, 'x1', 'sim', 0); s.pedido(2, T0 + 10); assert.match((await s.sim(2)).texto, /^Feito/);

  const n = ambiente(); await comPrevia(n); n.b.exec("DELETE FROM whatsapp_messages"); n.b.exec('UPDATE manitinha_pedidos SET mensagem_id = NULL');
  n.msg(T0 + 10, 'x1', 'sim', 0); n.pedido(2, T0 + 10); assert.match((await n.sim(2)).texto, /não tenho certeza/); assert.equal(n.feitos(), 0);
});

test('sim a outra pergunta dela não vale, a menos que ele marque a prévia', async () => {
  for (const [quoted, feitos] of [[null, 0], ['{"id":"eco1","texto":"x"}', 1]]) {
    const c = ambiente(); await comPrevia(c); c.msg(T0 + 8, 'outra', 'Você já almoçou?', 1);
    c.msg(T0 + 10, 'x1', 'sim', 0, { quoted }); c.pedido(2, T0 + 10); await c.sim(2); assert.equal(c.feitos(), feitos);
  }
});

test('sim de outra pessoa não executa; duas ações mostram a lista; desligada, tudo como antes', async () => {
  const o = ambiente(); await comPrevia(o); o.msg(T0 + 10, 'x1', 'sim', 0, { phone: '559290000009' }); o.pedido(2, T0 + 10, 0);
  assert.equal((await o.sim(2)).erro, true); assert.equal(o.feitos(), 0);
  const d = ambiente(); d.pedido(1, T0); await d.ensinar(1); await d.ensinar(1, 'Fazem convite?'); await d.mostrar(1, T0 + 5);
  assert.match(d.previa(1), /Posso fazer as 2\?/); d.msg(T0 + 10, 'x1', 'só a 2', 0); d.pedido(2, T0 + 10); assert.match((await d.sim(2)).texto, /^Feito: 1 de 2/);
  const c = ambiente(false); await comPrevia(c); c.msg(T0 + 10, 'x1', 'pode colocar', 0); c.pedido(2, T0 + 10);
  assert.match((await c.sim(2)).texto, /Ele ainda não confirmou/); assert.equal(c.erros().length, 0); assert.equal(c.previa(2), null);
});
