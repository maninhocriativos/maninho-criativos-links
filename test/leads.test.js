import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { BUDGETS, normalizeEmail, normalizeInstagram, normalizePhone, onRequestOptions, onRequestPost } from '../functions/api/leads.js';

function ambiente() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE leads (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT NOT NULL,
    instagram TEXT, service TEXT, message TEXT, email TEXT, page TEXT DEFAULT 'links' CHECK (page IN ('links','portfolio')));
    CREATE TABLE rate_limits (key TEXT, bucket INTEGER, count INTEGER, PRIMARY KEY(key, bucket));`);
  for (const m of ['0027_leads_origem', '0028_leads_orcamento']) db.exec(readFileSync(`migrations/${m}.sql`, 'utf8'));
  const prepare = sql => { let args = []; const s = {
    bind: (...a) => { args = a; return s; },
    run: async () => db.prepare(sql).run(...args),
    first: async () => db.prepare(sql).get(...args) ?? null }; return s; };
  return { db, env: { DB: { prepare } } };
}
// DNS simulado: nenhum teste toca a rede.
let dns = { MX: { Status: 0, Answer: [{ type: 15, data: '10 mx.exemplo.com.' }] } };
globalThis.fetch = async url => {
  const r = dns[new URL(url).searchParams.get('type')];
  if (!r) throw new Error('sem rede');
  return Response.json(r);
};
const enviar = (env, body) => onRequestPost({ env, request: new Request('https://x/api/leads', { method: 'POST', body: JSON.stringify(body) }) });
const pedido = { request_id: '7f1c1c52-0a4e-4d3f-9d0e-0a6d3f1b2c3d', name: ' João Conceição ', phone: '(92) 98123-4567', email: 'Joao@Exemplo.com', budget: 'R$ 1.000 a R$ 3.000',
  instagram: 'https://www.instagram.com/Joao.Teste/?hl=pt', message: 'Preciso de um site\nCom loja', service: 'Orçamento', origin: 'Cartão Orçamento' };

test('telefone é guardado com código do país', () => {
  for (const v of ['(92) 98123-4567', '92981234567', '092 98123-4567', '+55 92 98123-4567', '5592981234567'])
    assert.equal(normalizePhone(v), '5592981234567', v);
  assert.equal(normalizePhone('(92) 3234-5678'), '559232345678');
  assert.equal(normalizePhone('(55) 99123-4568'), '5555991234568');
});

test('telefone inventado é recusado', () => {
  for (const v of ['98123-4567', '123', 'abc', '', '(00) 98123-4567', '(20) 98123-4567', '(92) 88123-4567', '(92) 8123-4567',
    '(92) 99999-9999', '(92) 90000-0000', '(92) 91234-5678', '(92) 981234-56789', '+55 92 123', '+1 212', '+00 12 3456'])
    assert.equal(normalizePhone(v), '', v);
});

test('telefone de fora do Brasil é aceito, com o código do país', () => {
  // O dono vai captar cliente estrangeiro: o formulário não pode ser só do Brasil.
  assert.equal(normalizePhone('+351 912 345 678'), '351912345678');
  assert.equal(normalizePhone('+1 212 555 1234'), '12125551234');
  assert.equal(normalizePhone('+54 9 11 2345 6789'), '5491123456789');
  // Com + e 55 continua sendo tratado como brasileiro, com a regra firme.
  assert.equal(normalizePhone('+55 92 98123-4567'), '5592981234567');
  assert.equal(normalizePhone('+55 92 99999-9999'), '');
});

test('a máscara da tela segue a regra do servidor', () => {
  const window = {};
  new Function('window', readFileSync('public/telefone.js', 'utf8'))(window);
  const { formatar, valido } = window.Telefone;
  assert.deepEqual(['9', '92', '929', '92981234567', '9232345678', '+55 92 98123-4567', '929812345678888', 'abc'].map(formatar),
    ['(9', '(92', '(92) 9', '(92) 98123-4567', '(92) 3234-5678', '(92) 98123-4567', '(92) 98123-4567', '']);
  for (const v of ['(92) 98123-4567', '(92) 3234-5678', '(92) 99999-9999', '(20) 98123-4567', '(92) 9812', '(92) 91234-5678', '+351 912 345 678', '+1 212 555 1234', '+1 212', '+55 92 98123-4567'])
    assert.equal(valido(v), !!normalizePhone(v), v);
  const tela = readFileSync('public/formulario.js', 'utf8');
  for (const faixa of BUDGETS) assert.ok(tela.includes(`'${faixa}'`), faixa);
});

test('e-mail precisa ter formato e domínio que recebe mensagens', async () => {
  assert.equal(normalizeEmail(' Ana.B@Empresa.com.br '), 'ana.b@empresa.com.br');
  for (const v of ['', 'ana', 'ana@', 'ana@x', 'a b@x.com', 'ana@@x.com', 'ana@x..com', '.ana@x.com']) assert.equal(normalizeEmail(v), '', v);
  const { db, env } = ambiente(), bom = dns;
  for (const ruim of [{ MX: { Status: 3 } }, { MX: { Status: 0, Answer: [{ type: 15, data: '0 .' }] } }, { MX: { Status: 0 }, A: { Status: 0 } }]) {
    dns = ruim;
    const res = await enviar(env, pedido);
    assert.equal(res.status, 400);
    assert.equal((await res.json()).field, 'email');
  }
  assert.equal(db.prepare('SELECT count(*) n FROM leads').get().n, 0);
  dns = {}; // consulta fora do ar não pode perder o cliente
  assert.equal((await enviar(env, pedido)).status, 201);
  dns = bom;
});

test('Instagram aceita usuário ou endereço do perfil', () => {
  for (const v of ['@Fulano.x', 'fulano.x', 'instagram.com/fulano.x/', 'https://www.instagram.com/fulano.x?igsh=1'])
    assert.equal(normalizeInstagram(v), '@fulano.x', v);
  for (const v of ['', '@', 'nome com espaço', 'https://exemplo.com/x']) assert.equal(normalizeInstagram(v), '', v);
});

test('pedido repetido fica em uma linha só e preserva as quebras de linha', async () => {
  const { db, env } = ambiente();
  assert.equal((await enviar(env, pedido)).status, 201);
  assert.equal((await enviar(env, pedido)).status, 201);
  const linhas = db.prepare('SELECT * FROM leads').all();
  assert.equal(linhas.length, 1);
  assert.equal(linhas[0].name, 'João Conceição');
  assert.equal(linhas[0].phone, '5592981234567');
  assert.equal(linhas[0].instagram, '@joao.teste');
  assert.equal(linhas[0].message, 'Preciso de um site\nCom loja');
  assert.equal(linhas[0].email, 'joao@exemplo.com');
  assert.equal(linhas[0].budget, 'R$ 1.000 a R$ 3.000');
  assert.equal(linhas[0].origin, 'Cartão Orçamento');
});

test('todos os campos são obrigatórios e conferidos no servidor', async () => {
  const { db, env } = ambiente();
  const ruins = [['name', 'Joao'], ['name', '123 456'], ['phone', '(92) 99999-9999'], ['email', 'x@y'], ['instagram', '...'],
    ['budget', 'R$ 1'], ['message', '..........'], ['message', 'oi']];
  for (const c of ['name', 'phone', 'email', 'instagram', 'budget', 'message']) ruins.push([c, ' '], [c, undefined]);
  for (const [campo, valor] of ruins) {
    const { env: limpo } = ambiente();
    const res = await enviar(limpo, { ...pedido, [campo]: valor });
    assert.equal(res.status, 400, campo);
    assert.equal((await res.json()).field, campo);
  }
  // Sem o identificador (formato antigo, sem conferência) nada entra.
  for (const page of ['links', 'portfolio']) assert.equal((await enviar(env, { name: 'Ana', phone: '92 98123-4567', page })).status, 400);
  assert.equal(db.prepare('SELECT count(*) n FROM leads').get().n, 0);
});

test('portfólio usa o mesmo formulário e fica identificado', async () => {
  const { db, env } = ambiente();
  assert.equal((await enviar(env, { ...pedido, page: 'portfolio' })).status, 201);
  assert.equal(db.prepare('SELECT page FROM leads').get().page, 'portfolio');
});

test('Manitinha: quatro formulários sem e-mail nem orçamento, com a mesma conferência', async () => {
  const site = 'https://manitinha.maninhocriativos.com.br';
  const mandar = (env, body, Origin = site) => onRequestPost({ env, request: new Request('https://x/api/leads', { method: 'POST', headers: { Origin }, body: JSON.stringify(body) }) });
  const { email, budget, service, ...base } = pedido;
  const { db, env } = ambiente();
  const publi = { ...base, origin: 'manitinha_publi', reference: 'Perfumaria, foto 2' };
  for (let i = 0; i < 2; i++) {
    const res = await mandar(env, publi);
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), site);
  }
  const [linha, ...resto] = db.prepare('SELECT * FROM leads').all();
  assert.equal(resto.length, 0);
  assert.equal(linha.origin, 'Manitinha: contratar');
  assert.equal(linha.message, 'Campanha: Perfumaria, foto 2\nPreciso de um site\nCom loja');
  assert.deepEqual([linha.email, linha.budget], [null, null]);
  const ids = ['prompts_acesso', 'prompts_duvida', 'maninho_mascote_3d'];
  for (const [i, origin] of ids.entries()) assert.equal((await mandar(env, { ...base, origin, request_id: pedido.request_id.replace(/.$/, i) })).status, 201, origin);
  assert.equal(db.prepare('SELECT count(DISTINCT origin) n FROM leads').get().n, 4);
  for (const [campo, valor] of [['name', 'Joao'], ['phone', '(92) 99999-9999'], ['instagram', ''], ['message', 'oi']]) {
    const res = await mandar(env, { ...publi, [campo]: valor });
    assert.equal(res.status, 400, campo);
    assert.equal((await res.json()).field, campo);
  }
  for (const origin of ['outra', 'constructor', undefined]) assert.equal((await mandar(env, { ...base, origin })).status, 400);
  // Nos outros endereços, usar a origem da Manitinha não dispensa e-mail e orçamento.
  assert.equal((await (await mandar(env, publi, 'https://www.maninhocriativos.com.br')).json()).field, 'email');
});

test('a página de links da Manitinha envia os mesmos formulários', async () => {
  const site = 'https://linksmanitinha.maninhocriativos.com.br';
  const { email, budget, service, ...base } = pedido;
  const { db, env } = ambiente();
  const mandar = body => onRequestPost({ env, request: new Request('https://x/api/leads', { method: 'POST', headers: { Origin: site }, body: JSON.stringify(body) }) });
  const res = await mandar({ ...base, origin: 'manitinha_publi' });
  assert.equal(res.status, 201);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), site);
  assert.equal(db.prepare('SELECT origin FROM leads').get().origin, 'Manitinha: contratar');
  assert.equal((await mandar({ ...base, origin: 'outra' })).status, 400);
  const pre = onRequestOptions({ request: new Request('https://x/api/leads', { method: 'OPTIONS', headers: { Origin: site } }) });
  assert.equal((await pre).headers.get('Access-Control-Allow-Origin'), site);
});

test('só o site principal pode enviar de outro endereço', async () => {
  const { env } = ambiente();
  const de = (origin, method = 'POST') => {
    const request = new Request('https://x/api/leads', { method, headers: { Origin: origin }, body: method === 'POST' ? '{}' : undefined });
    return method === 'POST' ? onRequestPost({ env, request }) : onRequestOptions({ request });
  };
  const www = 'https://www.maninhocriativos.com.br';
  for (const m of ['POST', 'OPTIONS']) {
    assert.equal((await de(www, m)).headers.get('Access-Control-Allow-Origin'), www);
    assert.equal((await de('https://outro.com', m)).headers.get('Access-Control-Allow-Origin'), null);
  }
});
