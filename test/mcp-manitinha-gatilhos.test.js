// O servidor lembra por ela: acha pelo que a pessoa disse, preso ao telefone, e o diario so para o dono.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { combinam, diaCitado, gatilhos, gatilhosDoDirect, ondeParou, raizes } from '../workers/mcp/manitinha-gatilhos.js';

const AGORA = Date.parse('2026-12-29T20:00:00Z'), DONO = '5592900000001', OUTRO = '5592900000002';
function banco() {
  const d = new DatabaseSync(':memory:');
  d.exec(`CREATE TABLE whatsapp_messages (phone TEXT, timestamp INTEGER, id TEXT, body TEXT, from_me INTEGER, autor TEXT, media TEXT);
    CREATE TABLE manitinha_leituras (phone TEXT, timestamp INTEGER, id TEXT, estado TEXT, texto TEXT);
    CREATE TABLE manitinha_memorias (phone TEXT, texto TEXT, tipo TEXT, quem TEXT, criado_em TEXT, trocada_em TEXT);
    CREATE TABLE manitinha_diario (id TEXT, tipo TEXT, texto TEXT, criado_em TEXT); CREATE TABLE manitinha_sobre_ele (id TEXT PRIMARY KEY, tipo TEXT, texto TEXT, como TEXT, corrigida INTEGER DEFAULT 0, atualizado_em TEXT);`);
  const prepare = q => { let v = []; const o = { bind: (...x) => { v = x; return o; }, all: async () => ({ results: d.prepare(q).all(...v) }) }; return o; };
  const diz = (phone, dias, id, body, from_me = 0) => d.prepare('INSERT INTO whatsapp_messages VALUES (?, ?, ?, ?, ?, NULL, NULL)').run(phone, (AGORA - dias * 864e5) / 1000, id, body, from_me);
  const viveu = (dias, texto) => d.prepare("INSERT INTO manitinha_diario VALUES (?, 'momento', ?, ?)").run(texto, texto, new Date(AGORA - dias * 864e5).toISOString());
  return { d, prepare, diz, viveu };
}
const ler = (b, dono, ditas) => gatilhos(b, { phone: dono ? DONO : OUTRO, do_dono: dono ? 1 : 0 }, ditas, { desdeTs: AGORA / 1000 - 3600, agora: AGORA }).then(r => r.gatilhos_de_memoria);

test('acha pelo assunto, sem acento e no plural, e a palavra rara vale mais', () => {
  const itens = [{ texto: 'Falamos do vestido azul' }, { texto: 'Falamos do vestido e da sacada em Salvador' }, { texto: 'Cobrança do cliente' }];
  assert.deepEqual(combinam(raizes('Os VESTIDOS de Sálvador'), itens, 2), [itens[1], itens[0]]);
  assert.equal(diaCitado('e ontem?', AGORA), '2026-12-28'); assert.equal(diaCitado('no dia 30/12', AGORA), '2025-12-30'); assert.equal(diaCitado('1/2 xícara? 45/99', AGORA), '2026-02-01');
});

test('para o dono: diario antigo, conversa antiga, o dia citado e onde pararam', async () => {
  const b = banco();
  b.viveu(60, 'Contei da sacada em Salvador e parei no ouvido dele'); b.viveu(1, 'Ele adorou o body vinho'); b.viveu(30, 'Rimos do gato');
  b.diz(DONO, 90, 'a', 'Meu sonho é morar perto da praia de Itapuã'); b.diz(OUTRO, 90, 'b', 'Itapuã é segredo do outro cliente');
  let g = await ler(b, true, ['Continua aquela dos Vestidos na sacada']);
  assert.match(g.do_diario[0].o_que_viveram, /sacada em Salvador/); assert.equal(g.onde_pararam.o_que_viveram, 'Ele adorou o body vinho');
  g = await ler(b, true, ['lembra da praia de itapua?']);
  assert.match(g.de_conversas_antigas[0].trecho, /Itapuã/); assert.doesNotMatch(JSON.stringify(g), /outro cliente/);
  assert.match((await ler(b, true, ['o que a gente fez ontem?'])).do_diario[0].o_que_viveram, /body vinho/);
  assert.match((await ler(b, true, ['lembra do dinossauro?'])).fala_de_algo_antigo, /buscar_memoria/);
  b.viveu(0, 'Troquei para o vestido vermelho');
  assert.deepEqual((await ler(b, true, ['oi'])).hoje_entre_voces, ['Troquei para o vestido vermelho']);
});

test('para cliente: so a conversa dele, nunca o diario', async () => {
  const b = banco();
  b.viveu(2, 'Contei da sacada em Salvador'); b.diz(DONO, 50, 'a', 'sacada em Salvador com ela'); b.diz(OUTRO, 50, 'b', 'Quero o logo com uma sacada antiga');
  const g = await ler(b, false, ['Sobre a sacada do logo']);
  assert.deepEqual(Object.keys(g), ['como_usar', 'de_conversas_antigas']);
  assert.equal(g.de_conversas_antigas.length, 1); assert.match(g.de_conversas_antigas[0].trecho, /logo com uma sacada antiga/);
  assert.equal(await ler(b, false, ['oi']), undefined);
});

test('cliente: a ficha que combina e onde o atendimento parou, sem nada de outra pessoa', async () => {
  const b = banco(), anota = (phone, texto, quem, trocada = null) => b.d.prepare("INSERT INTO manitinha_memorias VALUES (?, ?, 'fato', ?, '2026-12-01T12:00:00Z', ?)").run(phone, texto, quem, trocada);
  b.viveu(0, 'Segredo do diario com a embalagem'); anota(DONO, 'Thiago gosta de embalagem preta', 'cliente'); anota(OUTRO, 'Quer a embalagem verde', 'cliente'); anota(OUTRO, 'Queria a embalagem azul', 'cliente', '2026-12-10T12:00:00Z');
  b.diz(OUTRO, 3.01, 'a', 'Pode ser na sexta?'); b.diz(OUTRO, 3, 'b', 'Combinado, sexta te mostro', 1); b.diz(OUTRO, 0, 'c', 'Oi, e a embalagem?'); b.diz(DONO, 3, 'd', 'coisa nossa');
  const g = await ler(b, false, ['Oi, e a embalagem?']);
  assert.deepEqual(g.da_ficha.map(f => [f.fato, Boolean(f.nao_vale_mais)]), [['Quer a embalagem verde', false], ['Queria a embalagem azul', true]]);
  assert.deepEqual(g.onde_pararam.map(m => [m.quem, m.trecho]), [['cliente', 'Pode ser na sexta?'], ['equipe', 'Combinado, sexta te mostro']]);
  assert.doesNotMatch(JSON.stringify(g), /Segredo|Thiago gosta|coisa nossa|hoje_entre_voces|do_diario/);
  assert.deepEqual(ondeParou([{ timestamp: 100, texto: 'a' }, { timestamp: 50, texto: 'b' }]), []);
});

test('Direct: lembra alem das ultimas 40, so da propria conversa', () => {
  const quem = m => m.quem, itens = [{ texto: 'E aquele cardápio?', timestamp: 9e5, quem: 'cliente' }, { texto: 'Te mando amanhã', timestamp: 5e5, quem: 'equipe' }, { texto: 'Quero um cardápio de sushi', timestamp: 1e5, quem: 'cliente' }];
  const { gatilhos_de_memoria: g } = gatilhosDoDirect(itens, ['E aquele cardápio?'], { desdeTs: 4e5, quem, agora: AGORA });
  assert.deepEqual(g.de_conversas_antigas.map(m => m.trecho), ['Quero um cardápio de sushi']); assert.deepEqual(g.onde_pararam.map(m => m.trecho), ['Te mando amanhã']);
  assert.deepEqual(gatilhosDoDirect(itens.slice(0, 1), ['oi'], { desdeTs: 0, quem, agora: AGORA }), {});
});
