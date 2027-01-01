// Busca por sentido: presa a pessoa, conferida no D1, com periodo e sem trazer nada quando nada combina. Sem rede.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { acharPeloSentido, gatilhosPeloSentido, haQuanto, juntarPorPosicao, mostrar, naoPrecisa, periodoCitado } from '../workers/mcp/manitinha-sentido.js';
import { gatilhosDoCliente } from '../workers/mcp/manitinha-clientes.js';
import { buscarNaProva, lerProvaDaMemoria, responderProvaDaMemoria } from '../workers/mcp/manitinha-prova-memoria.js';
import { LugarErrado } from '../workers/mcp/manitinha-partes.js';

const AGORA = Date.parse('2027-01-01T18:00:00Z'), DONO = '559200000009', TS = Date.parse('2026-12-20T15:00:00Z') / 1000;
const dia = ([a, b]) => [a, b].map(t => new Date((t - 4 * 3600) * 1000).toISOString().slice(0, 10));

function ambiente(achados = [], noPeriodo = [], perguntas = []) {
  const b = new DatabaseSync(':memory:'), pedidos = [];
  b.exec(`CREATE TABLE manitinha_pessoas (id TEXT, phone TEXT, dono INTEGER); INSERT INTO manitinha_pessoas VALUES ('p1', 'x', 1), ('p2', 'y', 0);
    CREATE TABLE manitinha_lembrancas (id TEXT, pessoa TEXT, tipo TEXT DEFAULT 'fato', texto TEXT, aconteceu_em TEXT DEFAULT '2026-12-28T12:00:00Z', quem TEXT DEFAULT 'disse', importancia INTEGER DEFAULT 3, situacao TEXT DEFAULT 'valendo', trocada_por TEXT, trocada_em TEXT, origem TEXT DEFAULT 'privado', origem_id TEXT, usos INTEGER DEFAULT 0, usada_em TEXT, alcance TEXT DEFAULT 'dono');
    CREATE TABLE manitinha_diario (id TEXT, texto TEXT); CREATE TABLE manitinha_sobre_ele (id TEXT, texto TEXT); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE manitinha_resumos (phone TEXT, tipo TEXT, dia TEXT, texto TEXT); CREATE TABLE manitinha_periodos (phone TEXT, tipo TEXT, dia TEXT, texto TEXT, momentos TEXT DEFAULT '[]');
    CREATE TABLE manitinha_trechos (id TEXT, pessoa TEXT, de_ts INTEGER, de_id TEXT, ate_ts INTEGER, ate_id TEXT);
    CREATE TABLE manitinha_vetores (id TEXT, pessoa TEXT, fonte TEXT, fonte_id TEXT);
    CREATE TABLE whatsapp_messages (phone TEXT, timestamp INTEGER, id TEXT, body TEXT, from_me INTEGER DEFAULT 0);
    CREATE TABLE manitinha_leituras (phone TEXT, timestamp INTEGER, id TEXT, estado TEXT, texto TEXT);`);
  const CRM_DB = { prepare: sql => { const s = b.prepare(sql); let v = []; const o = { bind: (...x) => { v = x; return o; }, first: async () => s.get(...v) ?? null, all: async () => ({ results: s.all(...v) }), run: async () => ({ meta: { changes: Number(s.run(...v).changes) } }) }; return o; } };
  const por = (id, texto, mais = {}) => { const l = { id, pessoa: 'p1', texto, ...mais }, k = Object.keys(l); b.prepare(`INSERT INTO manitinha_lembrancas (${k}) VALUES (${k.map(() => '?')})`).run(...Object.values(l)); b.prepare("INSERT INTO manitinha_vetores VALUES (?, ?, 'lembranca', ?)").run(`v${id}`, l.pessoa, id); };
  const env = { CRM_DB, AI: { run: async (_m, a) => { pedidos.push(a.text[0]); return { data: [[1]] }; } }, MEMORIA: { query: async (_v, o) => { assert.equal(o.namespace, 'p1'); assert.equal(o.returnValues, true); return { matches: o.filter.tipo.$eq ? perguntas : o.filter.data ? noPeriodo : achados }; } } };
  return { b, env, por, pedidos, achar: (t, o = {}) => acharPeloSentido(env, { do_dono: 1, phone: DONO }, t, { agora: AGORA, ...o }) };
}
const nota = (id, score) => ({ id: `v${id}`, score });

test('acha com outras palavras, tira a fraca, a trocada e a esquecida, e diz quando foi', async () => {
  const a = ambiente([nota('a', 0.6), nota('b', 0.3), nota('c', 0.7), nota('d', 0.7)]);
  a.por('a', 'O aniversario da esposa e em dezembro'); a.por('b', 'Assunto distante'); a.por('c', 'Valia antes', { situacao: 'substituida' }); a.por('d', null, { situacao: 'esquecida' });
  const r = await a.achar('quando minha mulher faz anos?');
  assert.deepEqual(r.map(x => x.id), ['a']);
  assert.deepEqual(mostrar(r), [{ dia: '2026-12-28', ha_quanto_tempo: 'há 4 dias', o_que: 'O aniversario da esposa e em dezembro' }]);
});

test('lembranca de outra pessoa nunca sai, e isso desliga a parte; cliente nao pede a de outra pessoa', async () => {
  const a = ambiente([nota('x', 0.9)]); a.por('x', 'De cliente', { pessoa: 'p2' });
  await assert.rejects(a.achar('qualquer coisa importante'), LugarErrado);
  await assert.rejects(acharPeloSentido(a.env, { do_dono: 0, phone: 'z' }, 'oi', { de: 'y' }), LugarErrado);
});

test('nada combina: nao entrega nada, e a leitura fica com o de sempre', async () => {
  const a = ambiente([nota('b', 0.4)]); a.por('b', 'Assunto distante');
  assert.deepEqual(await a.achar('receita de pudim'), []);
  const antes = { gatilhos_de_memoria: { do_diario: ['x'] } };
  assert.equal(await gatilhosPeloSentido(a.env, { do_dono: 1, phone: DONO }, ['receita de pudim'], [], antes, { agora: AGORA }), antes);
  assert.equal(await gatilhosPeloSentido(a.env, { do_dono: 1, phone: DONO }, ['ok'], [], antes, { agora: AGORA }), antes);
});

test('uma palavra solta nao traz assunto errado; o sentido perto ou varias palavras, sim', async () => {
  const a = ambiente([nota('c', 0.44)]); a.por('a', 'Ganhou um presente'); a.por('b', 'Comprou passagem para Salvador'); a.por('c', 'Um presente da filha');
  assert.deepEqual(await a.achar('quem ganhou aquela competicao mundial de futebol?'), []);
  assert.deepEqual((await a.achar('e a passagem para Salvador?')).map(x => x.id), ['b']);
  assert.deepEqual((await a.achar('falei daquele presente bonito colorido')).map(x => x.id), ['c']);
});

test('conversa antiga vem em pedaco, com quem falou, e a que ela ja ve fica de fora', async () => {
  const a = ambiente([nota('t', 0.6), nota('n', 0.6)]);
  const fala = (id, ts, body, de = 0) => a.b.prepare('INSERT INTO whatsapp_messages VALUES (?, ?, ?, ?, ?)').run(DONO, ts, id, body, de);
  fala('1', TS, 'vamos para a serra'); fala('2', TS + 1, 'que lindo', 1); fala('3', TS + 9e5, 'agora ha pouco');
  a.b.prepare("INSERT INTO manitinha_trechos VALUES ('t', 'p1', ?, '1', ?, '2'), ('n', 'p1', ?, '3', ?, '3')").run(TS, TS + 1, TS + 9e5, TS + 9e5);
  a.b.prepare("INSERT INTO manitinha_vetores VALUES ('vt', 'p1', 'trecho', 't'), ('vn', 'p1', 'trecho', 'n')").run();
  const r = mostrar(await a.achar('aquela viagem', { desdeTs: TS + 8e5 }));
  assert.deepEqual(r, [{ dia: '2026-12-20', ha_quanto_tempo: 'há 12 dias', conversa_de_voces: 'Thiago: vamos para a serra\nvocê: que lindo' }]);
});

test('fala curta leva as ultimas da conversa, e o que houve hoje continua na leitura', async () => {
  const a = ambiente([nota('a', 0.6)]); a.por('a', 'Combinaram a viagem');
  const r = await gatilhosPeloSentido(a.env, { do_dono: 1, phone: DONO }, ['e depois?'], ['falamos da viagem'], { gatilhos_de_memoria: { do_diario: [1], hoje_entre_voces: ['y'] } }, { agora: AGORA });
  assert.match(a.pedidos[0], /falamos da viagem\ne depois\?/);
  assert.deepEqual(Object.keys(r.gatilhos_de_memoria), ['como_usar', 'lembrancas', 'hoje_entre_voces']);
  assert.equal(a.b.prepare('SELECT usos FROM manitinha_lembrancas').get().usos, 1);
});

test('periodo: o que aconteceu nele vem, o de fora nao, no horario de Manaus', async () => {
  assert.deepEqual(dia(periodoCitado('o que fizemos semana passada?', AGORA)), ['2026-12-21', '2026-12-28']);
  assert.deepEqual(dia(periodoCitado('lembra do natal?', AGORA)), ['2026-12-24', '2026-12-26']);
  assert.deepEqual(dia(periodoCitado('em dezembro a gente falou', AGORA)), ['2026-12-01', '2027-01-01']);
  assert.deepEqual(dia(periodoCitado('e ontem?', AGORA)), ['2026-12-31', '2027-01-01']);
  assert.equal(periodoCitado('quero um bolo', AGORA), null);
  const a = ambiente([nota('v', 0.6)], [nota('n', 0.5)]); a.por('v', 'Antiga', { aconteceu_em: '2026-10-01T12:00:00Z' }); a.por('n', 'Do natal', { aconteceu_em: '2026-12-25T12:00:00Z' });
  assert.deepEqual((await a.achar('lembra do natal?', { periodo: periodoCitado('natal', AGORA) })).map(x => x.id), ['n']);
  const s = ambiente(); s.b.prepare("INSERT INTO manitinha_resumos VALUES (?, 'dia', '2026-12-25', 'O natal deles'), (?, 'dia', '2026-12-27', 'Outro dia')").run(DONO, DONO);
  assert.deepEqual((await s.achar('lembra do natal?', { periodo: periodoCitado('natal', AGORA) })).map(x => x.texto), ['O natal deles']);
});

test('miudezas: ok nao procura, posicao soma, e o tempo vem em palavras', () => {
  for (const t of ['ok', 'Boa noite!', '👍', '[figurinha]', 'sim, sim', 'kkkk']) assert.ok(naoPrecisa(t), t);
  for (const t of ['e depois?', 'sim, e a viagem?', 'lembra?']) assert.ok(!naoPrecisa(t), t);
  const n = juntarPorPosicao([[['a', 'b'], 1], [['b'], 1]]); assert.ok(n.get('b') > n.get('a'));
  assert.deepEqual([haQuanto(AGORA / 1000, AGORA), haQuanto(AGORA / 1000 - 100 * 86400, AGORA), haQuanto(AGORA / 1000 - 800 * 86400, AGORA)], ['hoje', 'há 3 meses', 'há 2 anos']);
});

test('a pergunta guardada acha o fato que o texto nao achou; a fraca nao, e a de outra pessoa desliga', async () => {
  const p = (id, score) => ({ id, score });
  const a = ambiente([nota('a', 0.43)], [], [p('a.0', 0.6), p('a.3', 0.85), p('b.1', 0.55), p('velha.0', 0.9)]);
  a.por('a', 'Nasceu na Bahia'); a.por('b', 'Assunto distante'); a.por('velha', 'Valia antes', { situacao: 'substituida' });
  assert.deepEqual((await a.achar('qual o meu estado de origem?')).map(x => x.id), ['a']);
  const x = ambiente([], [], [p('x.0', 0.9)]); x.por('x', 'De cliente', { pessoa: 'p2' });
  await assert.rejects(x.achar('qual o meu estado de origem?'), LugarErrado);
});

test('falou do mes ou do ano: o resumo daquele periodo vem primeiro, com o que marcou', async () => {
  const a = ambiente();
  for (const [tipo, d, x] of [['dia', '2026-12-05', 'Um dia'], ['semana', '2026-12-07', 'Uma semana']]) a.b.prepare('INSERT INTO manitinha_resumos VALUES (?, ?, ?, ?)').run(DONO, tipo, d, x);
  const p = a.b.prepare('INSERT INTO manitinha_periodos VALUES (?, ?, ?, ?, ?)');
  p.run(DONO, 'mes', '2026-12-01', 'Fechou o site', '[{"dia":"2026-12-20","texto":"Primeira venda"}]'); p.run(DONO, 'ano', '2026-01-01', 'O ano da mudança', '[]'); p.run('outro', 'mes', '2026-12-01', 'DE OUTRA PESSOA', '[]');
  const mes = mostrar(await a.achar('como foi aquilo?', { periodo: periodoCitado('em dezembro', AGORA) }));
  assert.equal(mes[0].e_o_mes_de, '2026-12'); assert.match(mes[0].resumo, /Fechou o site Marcou: 2026-12-20 Primeira venda/);
  const ano = mostrar(await a.achar('como foi aquilo?', { periodo: periodoCitado('ano passado', AGORA) }));
  assert.equal(ano[0].e_o_ano_de, '2026'); assert.doesNotMatch(JSON.stringify([mes, ano]), /OUTRA PESSOA/);
});

test('cliente: so o que e dele, ate 8 e 2400 letras; lembranca do dono na conversa dele desliga a parte', async () => {
  const a = ambiente([nota('c1', 0.7), nota('c2', 0.66)]);
  a.por('c1', 'Pediu o cardápio em azul', { pessoa: 'p2', alcance: 'pessoa', quem: 'disse' }); a.por('c2', 'Logotipo entregue em novembro', { pessoa: 'p2', alcance: 'pessoa', quem: 'equipe' });
  a.por('d1', 'Gosta de cafe e de cardapio azul', { pessoa: 'p1' });
  a.b.exec("INSERT INTO manitinha_periodos (phone, tipo, dia, texto) VALUES ('x', 'mes', '2026-12-01', 'Mes do dono: cardapio azul'), ('y', 'mes', '2026-12-01', 'Mes do cliente: cardapio azul')");
  const env = { ...a.env, MEMORIA: { query: async (_v, o) => { assert.equal(o.namespace, 'p2'); return { matches: o.filter.tipo.$eq ? [] : [nota('c1', 0.7), nota('c2', 0.66)] }; } } };
  const pedido = { do_dono: 0, phone: 'y' }, r = await gatilhosDoCliente(env, pedido, ['lembra do cardapio azul em dezembro?'], [], { gatilhos_de_memoria: { da_ficha: [1], de_conversas_antigas: [2] } }, { agora: AGORA });
  const t = JSON.stringify(r); assert.match(t, /cardápio em azul/); assert.match(t, /Mes do cliente/); assert.doesNotMatch(t, /cafe|Mes do dono|de_conversas_antigas/); assert.ok(r.gatilhos_de_memoria.da_ficha);
  assert.deepEqual(r.gatilhos_de_memoria.lembrancas.filter(l => l.quem_disse).map(l => l.quem_disse).sort(), ['cliente', 'thiago_ou_equipe']);
  // O dono procura na memoria de uma pessoa: so a dela.
  assert.doesNotMatch(JSON.stringify(await acharPeloSentido(env, { do_dono: 1, phone: 'x' }, 'cardapio azul', { de: 'y', agora: AGORA })), /cafe|Mes do dono/);
  assert.deepEqual(await acharPeloSentido(env, { do_dono: 0, phone: 'novo' }, 'cardapio azul', {}), [], 'gente nova');
  for (let i = 0; i < 20; i++) a.por(`m${i}`, `Pedido ${i} ${'de cartaz grande '.repeat(20)}`, { pessoa: 'p2', alcance: 'pessoa' });
  const muitas = { ...env, MEMORIA: { query: async (_v, o) => ({ matches: o.filter.tipo.$eq ? [] : [...Array(20).keys()].map(i => nota(`m${i}`, 0.8)) }) } };
  const l = await acharPeloSentido(muitas, pedido, 'cartaz', { agora: AGORA }); assert.ok(l.length <= 8 && l.reduce((s, x) => s + x.texto.length, 0) <= 2400, String(l.length));
  a.b.exec("UPDATE manitinha_lembrancas SET alcance = 'dono' WHERE id = 'c1'");
  await assert.rejects(acharPeloSentido(env, pedido, 'cardapio azul', { agora: AGORA }), LugarErrado);
});

test('o que mudou vai com o de antes; a mesma coisa dita de outro jeito, nao', async () => {
  const a = ambiente([nota('a', 0.7), nota('b', 0.7)]);
  a.por('a', 'A hora custa R$ 140'); a.por('a0', 'A hora custa R$ 95', { situacao: 'substituida', trocada_por: 'a', trocada_em: '2026-10-05T12:00:00Z' });
  a.por('b', 'Gosta muito de tapioca quente'); a.por('b0', 'Gosta de tapioca', { situacao: 'substituida', trocada_por: 'b' });
  const r = mostrar(await a.achar('quanto custa a hora?'));
  assert.deepEqual(r.find(x => /140/.test(x.o_que)).antes, { o_que: 'A hora custa R$ 95', mudou_em: '2026-10-05' });
  assert.equal(r.find(x => /tapioca/.test(x.o_que)).antes, undefined);
});

test('prova da memoria: le so o banco da prova, mede o tempo, e so fecha com todas as respostas', async () => {
  const a = ambiente([nota('a', 0.7)]); a.por('a', 'Tem um barco azul');
  const real = new DatabaseSync(':memory:');
  real.exec("CREATE TABLE manitinha_provas_grandes (id TEXT, dados TEXT, situacao TEXT, resposta TEXT, tempos TEXT, respondido_em TEXT); CREATE TABLE settings (key TEXT, value TEXT)");
  const db = { prepare: sql => { const s = real.prepare(sql); let v = []; const o = { bind: (...x) => { v = x; return o; }, first: async () => s.get(...v) ?? null, all: async () => ({ results: s.all(...v) }), run: async () => ({ meta: { changes: Number(s.run(...v).changes) } }) }; return o; } };
  const env = { CRM_DB: db, PROVA_DB: a.env.CRM_DB, PROVA_MEMORIA: a.env.MEMORIA, AI: a.env.AI };
  const prova = { id: 'g1', dados: JSON.stringify({ phone: DONO, agora: '2027-01-01T20:00:00Z', perguntas: [{ n: 1, pergunta: 'que barco eu tenho?' }, { n: 2, pergunta: 'de que cor e o barco?' }] }) };
  real.prepare("INSERT INTO manitinha_provas_grandes (id, dados, situacao) VALUES (?, ?, 'rodando')").run(prova.id, prova.dados);
  const l = JSON.parse((await lerProvaDaMemoria(env, prova, {})).text);
  assert.deepEqual(l.perguntas.map(p => p.lembrancas[0].o_que), ['Tem um barco azul', 'Tem um barco azul']);
  assert.deepEqual(Object.keys(JSON.parse(real.prepare('SELECT tempos FROM manitinha_provas_grandes').get().tempos)), ['1', '2']);
  assert.match((await buscarNaProva(env, prova, 'barco')).text, /barco azul/);
  await assert.rejects(responderProvaDaMemoria(db, prova, { respostas_da_prova: [{ n: 1, resposta: 'azul' }] }), /falta a 2/);
  await responderProvaDaMemoria(db, prova, { respostas_da_prova: [{ n: 1, resposta: 'azul' }, { n: 2, resposta: 'azul' }] });
  await assert.rejects(responderProvaDaMemoria(db, prova, { respostas_da_prova: [{ n: 1, resposta: 'x' }, { n: 2, resposta: 'x' }] }), /não está mais/);
  await assert.rejects(lerProvaDaMemoria({ ...env, PROVA_DB: null }, prova, {}), /banco da prova/);
});

test('citou um dia sem dizer o assunto: o que e daquele dia vem mesmo com nota baixa; fora do dia, nao', async () => {
  const a = ambiente([nota('z', 0.38)], [nota('a', 0.38)]);
  a.por('a', 'Faltou luz na ceia', { aconteceu_em: '2026-12-24T16:00:00Z' }); a.por('z', 'Outra coisa qualquer', { aconteceu_em: '2026-11-01T16:00:00Z' });
  const t = 'o que aconteceu no natal?';
  assert.deepEqual((await a.achar(t, { periodo: periodoCitado(t, AGORA) })).map(x => x.id), ['a']);
  assert.deepEqual(await a.achar('me conta alguma coisa'), []);
});
