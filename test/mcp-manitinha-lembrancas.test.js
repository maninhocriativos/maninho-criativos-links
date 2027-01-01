// Memoria arrumada (parte "arrumada"): desligada, a leitura e a de sempre; ligada, os fatos vem de um lugar so; falhou, volta sozinha.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { memoriaArrumada } from '../workers/mcp/manitinha-lembrancas.js';
import { comParte, LugarErrado } from '../workers/mcp/manitinha-partes.js';

function banco() {
  const b = new DatabaseSync(':memory:');
  b.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT, updated_at TEXT);
    CREATE TABLE manitinha_pessoas (id TEXT, phone TEXT, dono INTEGER);
    CREATE TABLE manitinha_lembrancas (id TEXT, pessoa TEXT, tipo TEXT, texto TEXT, aconteceu_em TEXT, quem TEXT, nota TEXT, situacao TEXT DEFAULT 'valendo', trocada_por TEXT, trocada_em TEXT, origem TEXT, origem_id TEXT, alcance TEXT, importancia INTEGER DEFAULT 3);
    INSERT INTO manitinha_pessoas VALUES ('p1', '559200000001', 1), ('p2', '559200000002', 0);`);
  const db = { banco: b, prepare: sql => { const s = b.prepare(sql); let v = []; const o = { bind: (...x) => { v = x; return o; }, first: async () => s.get(...v) ?? null, all: async () => ({ results: s.all(...v) }), run: async () => ({ meta: { changes: Number(s.run(...v).changes) } }) }; return o; } };
  const por = l => { const c = { pessoa: 'p1', tipo: 'fato', aconteceu_em: '2026-12-28T12:00:00Z', quem: 'disse', origem: 'privado', origem_id: l.id, alcance: 'dono', ...l }, k = Object.keys(c); b.prepare(`INSERT INTO manitinha_lembrancas (${k}) VALUES (${k.map(() => '?')})`).run(...Object.values(c)); };
  const ligar = v => b.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('manitinha_partes', ?)").run(JSON.stringify({ arrumada: { dono: v } }));
  return { db, b, por, ligar };
}
const PRIVADO = 'Como falar:\n- Seja leve.\n- Gosta de bolo.\n- Mora na cidade A.\n- Quando for a filha, conversar como familia.';

test('os fatos saem do texto e vao para a lista, com data e sem repetida; a instrucao e o tratamento ficam', async () => {
  const { db, por } = banco();
  por({ id: 'j', origem: 'juntada', texto: 'Gosta muito de bolo.' });
  por({ id: 'a', texto: 'Gosta de bolo.', situacao: 'substituida', trocada_por: 'j', trocada_em: '2027-01-01T12:00:00Z' });
  por({ id: 'n', texto: 'Mora na cidade B.', origem: 'sobre_ele', origem_id: 's1', quem: 'percebi' });
  por({ id: 'v', texto: 'Mora na cidade A.', situacao: 'substituida', nota: 'mudou', trocada_por: 'n', trocada_em: '2027-01-01T12:00:00Z' });
  por({ id: 'i', tipo: 'instrucao', texto: 'Quando for a filha, conversar como familia.' });
  por({ id: 'c', pessoa: 'p2', alcance: 'pessoa', origem: 'ficha', texto: 'Assunto de cliente.' });
  const r = await memoriaArrumada(db, [{ id: 's1', tipo: 'gosto', o_que: 'Mora na cidade B.' }, { id: 't', tipo: 'tratamento', o_que: 'particular' }, { id: 's2', tipo: 'gosto', o_que: 'Aprendido agora.' }], PRIVADO);
  assert.equal(r.privado, 'Como falar:\n- Seja leve.\n- Quando for a filha, conversar como familia.');
  const t = JSON.stringify(r.o_que_sei_dele);
  assert.ok(!t.includes('Gosta de bolo.') && t.includes('Gosta muito de bolo.') && t.includes('particular') && t.includes('Aprendido agora.') && !t.includes('cliente'));
  const b = r.o_que_sei_dele.find(l => l.o_que === 'Mora na cidade B.');
  assert.deepEqual([b.id, b.desde, b.so_percebi, b.antes], ['s1', '2026-12-28', true, 'Mora na cidade A. (até 2027-01-01)']);
});

test('apagado ou corrigido na tela vale na hora, sem esperar a arrumacao', async () => {
  const { db, por } = banco();
  por({ id: 'x', texto: 'Versao velha.', origem: 'sobre_ele', origem_id: 's1' });
  por({ id: 'y', texto: 'Ele apagou esta.', origem: 'sobre_ele', origem_id: 's9' });
  const t = JSON.stringify((await memoriaArrumada(db, [{ id: 's1', tipo: 'gosto', o_que: 'Versao certa.' }], '')).o_que_sei_dele);
  assert.ok(t.includes('Versao certa.') && !t.includes('Versao velha.') && !t.includes('apagou'));
});

test('desligada nem roda; falhou ou demorou, vale a de sempre; na terceira desliga; lugar errado desliga na primeira', async () => {
  const { db, b, ligar } = banco();
  const ligada = () => JSON.parse(b.prepare("SELECT value FROM settings WHERE key = 'manitinha_partes'").get().value).arrumada.dono;
  assert.equal(await comParte(db, 'arrumada', 'dono', () => assert.fail('nao devia rodar'), 'antes'), 'antes');
  ligar(true);
  assert.equal(await comParte(db, 'arrumada', 'dono', async () => 'nova', 'antes'), 'nova');
  const erro = () => comParte(db, 'arrumada', 'dono', async () => { throw new Error('x'); }, 'antes');
  assert.equal(await erro(), 'antes');
  assert.equal(await comParte(db, 'arrumada', 'dono', () => new Promise(r => setTimeout(r, 200, 'tarde')), 'antes', 20), 'antes');
  assert.equal(ligada(), true);
  await erro();
  assert.equal(ligada(), false);
  ligar(true);
  assert.equal(await comParte(db, 'arrumada', 'dono', async () => { throw new LugarErrado('x'); }, 'antes'), 'antes');
  assert.equal(ligada(), false);
});
