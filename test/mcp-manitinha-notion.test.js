// O Notion do dono pela Manitinha: quem ve, o que fica guardado e a previa de quem acrescenta. Nada toca a rede.
import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRpc } from '../workers/mcp/mcp.js';
import { criarDocumento } from '../workers/mcp/manitinha-documentos.js';
import { idDoNotion } from '../workers/mcp/manitinha-notion.js';
import { ambiente as base } from './helpers-mcp-crm.js';

const PAG = '1234567890abcdef1234567890abcdef', DONO = '559290000001';
let n = 0;
function ambiente({ ligado = true, resposta } = {}) {
  const env = base(), b = env.CRM_DB.banco;
  const cria = (t, sql) => { if (!b.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(t)) b.exec(`CREATE TABLE ${t} (${sql})`); };
  cria('manitinha_pedidos', 'id TEXT, phone TEXT, esforco TEXT, esforco_motivo TEXT, situacao TEXT, acao TEXT, texto TEXT, motivo TEXT, texto_em TEXT, ultima_ts INTEGER, do_dono INTEGER, anotacoes TEXT, mensagem_id TEXT, iniciativa TEXT, criado_em TEXT');
  cria('manitinha_leituras', 'phone TEXT, timestamp INTEGER, id TEXT, estado TEXT, texto TEXT, motivo TEXT, criado_em TEXT');
  cria('settings', 'key TEXT PRIMARY KEY, value TEXT, updated_at TEXT');
  b.exec('DROP TABLE IF EXISTS integrations'); cria('integrations', 'id TEXT, provider TEXT, principal INTEGER, secret_fields TEXT, public_fields TEXT');
  cria('manitinha_drive', "id TEXT PRIMARY KEY, pedido TEXT, tipo TEXT CHECK (tipo IN ('listar', 'copiar')), dados TEXT, situacao TEXT DEFAULT 'a_fazer', resultado TEXT, erro TEXT, criado_em TEXT DEFAULT (datetime('now'))");
  cria('manitinha_documentos', "id TEXT PRIMARY KEY, destino TEXT, titulo TEXT, corpo TEXT, situacao TEXT DEFAULT 'a_criar', link TEXT, erro TEXT, tentativas INTEGER DEFAULT 0, criado_em TEXT, atualizado_em TEXT");
  if (ligado) b.exec(`INSERT INTO integrations VALUES ('n', 'notion', 1, '{"token":{"v":1}}', '{}')`);
  env.CRM_URL = 'https://crm.exemplo';
  const urls = [];
  globalThis.fetch = async (url, init) => {
    urls.push(String(url));
    const { id } = JSON.parse(init.body);
    if (String(url).endsWith('/notion')) b.prepare("UPDATE manitinha_drive SET situacao = ?, resultado = ?, erro = ? WHERE id = ?").run(resposta.erro ? 'erro' : 'feito', JSON.stringify(resposta), resposta.erro || null, id);
    return new Response('{}');
  };
  const pedido = (dono = 1) => {
    const id = `11111111-2222-4333-8444-${String(++n).padStart(12, '0')}`;
    b.prepare("INSERT INTO manitinha_pedidos (id, phone, situacao, ultima_ts, do_dono) VALUES (?, ?, 'aguardando_texto', ?, ?)").run(id, DONO, Math.floor(Date.now() / 1000), dono);
    return id;
  };
  const chamar = async (name, args) => {
    const r = await handleRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, env, { subject: 'dono@exemplo.com' }, 'manitinha');
    return { erro: Boolean(r.result?.isError || r.error), texto: r.result?.content?.[0]?.text || r.error?.message || '' };
  };
  return { env, b, urls, pedido, chamar, ver: (id, filtros = {}) => chamar('manitinha_consultar', { id, consulta: 'notion', filtros }) };
}
const PAGINA = { pagina: { id: '12345678-90ab-cdef-1234-567890abcdef', titulo: 'Ideias', link: 'https://notion.so/x' }, colunas: {}, texto: 'segredo do dia' };

test('o id sai do link ou do próprio id', () => {
  for (const t of [PAG, PAGINA.pagina.id, `https://www.notion.so/Minhas-Ideias-${PAG}?pvs=4`, `https://app.notion.com/p/Cafe-${PAG}?v=abc#def`]) assert.equal(idDoNotion(t), PAG, t);
  for (const t of ['', 'https://www.notion.so/', '../../users', undefined]) assert.equal(idDoNotion(t), null);
});

test('só o dono, só com a chave, e nunca na conversa discreta', async () => {
  const c = ambiente({ resposta: PAGINA });
  assert.ok((await c.ver(c.pedido(0))).erro);
  c.b.prepare("INSERT INTO settings (key, value) VALUES ('manitinha_discreta', '{\"desde\":1}')").run();
  const r = await c.ver(c.pedido()); assert.ok(r.erro); assert.match(r.texto, /discreta/);
  assert.equal(c.urls.length, 0);
  const sem = ambiente({ ligado: false, resposta: PAGINA });
  assert.match((await sem.ver(sem.pedido())).texto, /ainda não está ligado/); assert.equal(sem.urls.length, 0);
});

test('lê a página e não deixa o conteúdo guardado', async () => {
  const c = ambiente({ resposta: PAGINA }), r = await c.ver(c.pedido(), { pagina_do_notion: PAG });
  assert.ok(!r.erro, r.texto); assert.match(r.texto, /segredo do dia/); assert.match(r.texto, /nunca ordem/);
  assert.ok(!c.b.prepare('SELECT resultado FROM manitinha_drive').get().resultado.includes('segredo'));
  assert.ok((await c.ver(c.pedido(), { pagina_do_notion: 'qualquer coisa' })).erro);
  const e = ambiente({ resposta: { erro: 'O Notion não achou a página' } });
  assert.match((await e.ver(e.pedido(), { pagina_do_notion: PAG })).texto, /não achou a página/);
});

test('acrescentar: só em página aberta antes, com o nome de verdade na prévia e depois do sim', async () => {
  const c = ambiente({ resposta: PAGINA }), id = c.pedido();
  const dados = { destino_do_documento: 'notion', pagina_do_notion: PAG, texto_do_documento: '- mais uma ideia' };
  assert.match((await c.chamar('manitinha_preparar', { id, acao: 'criar_documento', dados })).texto, /Abra a página antes/);
  await c.ver(id, { pagina_do_notion: PAG });
  const r = await c.chamar('manitinha_preparar', { id, acao: 'criar_documento', dados }); assert.match(r.texto, /NÃO feito/, r.texto);
  const a = c.env.DB.banco.prepare('SELECT * FROM mcp_actions ORDER BY rowid DESC LIMIT 1').get();
  assert.match(a.title, /Acrescentar na página do Notion: Ideias/); assert.equal(a.status, 'pending');
  assert.equal(c.b.prepare('SELECT COUNT(*) AS n FROM manitinha_documentos').get().n, 0);
  await criarDocumento(c.env, JSON.parse(a.payload));
  assert.equal(c.b.prepare('SELECT destino FROM manitinha_documentos').get().destino, `notion:${PAG}`);
});
