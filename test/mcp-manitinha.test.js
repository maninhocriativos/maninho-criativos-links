// Porta /manitinha/mcp: duas ferramentas, um pedido por vez, e nenhum caminho para o resto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { ALL_TOOLS, handleRpc } from '../workers/mcp/mcp.js';
import { authenticateBearer, autorizarPedido, lerPedido, protectedResourceMetadata, tokenEndpoint, unauthorized } from '../workers/mcp/oauth.js';
import { sha256Base64Url } from '../workers/mcp/_shared.js';

function d1(sql) {
  const d = new DatabaseSync(':memory:');
  d.exec(sql);
  const prepare = q => {
    let v = [];
    const o = {
      bind: (...x) => { v = x; return o; },
      first: async () => d.prepare(q).get(...v) ?? null,
      all: async () => ({ results: d.prepare(q).all(...v) }),
      run: async () => ({ meta: { changes: Number(d.prepare(q).run(...v).changes) } }),
    };
    return o;
  };
  return { d, prepare };
}

const FONE = '5592900000001', ID = '11111111-2222-4333-8444-555555555555';
function ambiente() {
  const CRM_DB = d1(`
    CREATE TABLE manitinha_pedidos (id TEXT, phone TEXT, situacao TEXT, acao TEXT, texto TEXT, motivo TEXT, texto_em TEXT);
    CREATE TABLE whatsapp_chats (phone TEXT, apelido TEXT, name TEXT, push_name TEXT);
    CREATE TABLE whatsapp_messages (phone TEXT, timestamp INTEGER, id TEXT, body TEXT, from_me INTEGER, autor TEXT);
    CREATE TABLE settings (key TEXT, value TEXT);
    INSERT INTO settings VALUES ('manitinha', '{"informacoes":"Logo: R$ 500","numeroTeste":"${FONE}"}'), ('company', '{"pixKey":"chave-secreta"}');
    INSERT INTO manitinha_pedidos (id, phone, situacao) VALUES ('${ID}', '${FONE}', 'aguardando_texto');
    INSERT INTO whatsapp_chats VALUES ('${FONE}', NULL, 'Ana', 'x');`);
  const grava = CRM_DB.d.prepare('INSERT INTO whatsapp_messages VALUES (?, ?, ?, ?, ?, ?)');
  for (let i = 1; i <= 25; i++) grava.run(FONE, 1000 + i, `m${i}`, `texto ${i}`, i % 2, null);
  grava.run('5592900000002', 2000, 'z', 'conversa de outra pessoa', 0, null);
  const DB = d1(`
    CREATE TABLE mcp_audit (kind, tool, detail, subject);
    CREATE TABLE rate_limits (key TEXT, bucket INTEGER, count INTEGER, PRIMARY KEY (key, bucket));
    CREATE TABLE mcp_oauth_clients (client_id, client_secret_hash, client_name, redirect_uris);
    CREATE TABLE mcp_oauth_codes (code_hash, client_id, redirect_uri, code_challenge, scope, subject, expires_at);
    CREATE TABLE mcp_oauth_tokens (id INTEGER PRIMARY KEY, token_hash, refresh_hash, client_id, subject, scope, expires_at, refresh_expires_at, revoked_at, last_used_at);
    INSERT INTO mcp_oauth_clients VALUES ('c1', '', 'Claude', '["https://claude.ai/volta"]');`);
  return { DB, CRM_DB, PUBLIC_MCP_URL: 'https://mcp.exemplo' };
}
const chamar = async (env, name, args) => (await handleRpc({ id: 1, method: 'tools/call', params: { name, arguments: args } }, env, { subject: 'x' }, 'manitinha')).result;

test('a porta tem só as duas ferramentas, e a principal não as conhece', async () => {
  const env = ambiente();
  const { result } = await handleRpc({ id: 1, method: 'tools/list' }, env, {}, 'manitinha');
  assert.deepEqual(result.tools.map(t => t.name), ['manitinha_ler_pedido', 'manitinha_responder']);
  assert.ok(!ALL_TOOLS.some(t => t.name.startsWith('manitinha')));
  for (const nome of ['crm_listar_clientes', 'aprovar_acao', 'crm_propor_resposta']) assert.equal((await chamar(env, nome, {})).isError, true);
});

test('ler: 20 últimas mensagens da conversa, sem telefone nem dados de outros', async () => {
  const env = ambiente();
  const texto = (await chamar(env, 'manitinha_ler_pedido', { id: ID })).content[0].text;
  const lido = JSON.parse(texto);
  assert.equal(lido.contato, 'Ana');
  assert.equal(lido.informacoes_da_empresa, 'Logo: R$ 500');
  assert.equal(lido.mensagens.length, 20);
  assert.equal(lido.mensagens.at(-1).texto, 'texto 25');
  assert.ok(!/55929|outra pessoa|chave-secreta/.test(texto));
  env.CRM_DB.d.exec("UPDATE whatsapp_chats SET name = '+55 92 90000-0001'");
  assert.equal(JSON.parse((await chamar(env, 'manitinha_ler_pedido', { id: ID })).content[0].text).contato, '');
});

test('responder: uma vez, só pedido aberto, e nenhum destinatário é aceito', async () => {
  const env = ambiente();
  const args = { id: ID, acao: 'responder', texto: 'Oi!', motivo: '', phone: '5592900000002', telefone: '5592900000002' };
  assert.ok(!(await chamar(env, 'manitinha_responder', args)).isError);
  const p = env.CRM_DB.d.prepare('SELECT * FROM manitinha_pedidos').get();
  assert.deepEqual([p.phone, p.texto, p.acao, p.situacao], [FONE, 'Oi!', 'responder', 'aguardando_texto']);
  assert.match(p.texto_em, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
  assert.equal((await chamar(env, 'manitinha_responder', { ...args, texto: 'Outro' })).isError, true);
  assert.equal(env.CRM_DB.d.prepare('SELECT texto FROM manitinha_pedidos').get().texto, 'Oi!');
  const fechado = JSON.parse((await chamar(env, 'manitinha_ler_pedido', { id: ID })).content[0].text);
  assert.equal(fechado.mensagens, undefined);
  for (const ruim of [{ id: 'x' }, { acao: 'apagar' }, { texto: 'a'.repeat(1001) }, { acao: 'passar_para_o_thiago', motivo: '' }]) {
    assert.equal((await chamar(ambiente(), 'manitinha_responder', { ...args, ...ruim })).isError, true);
  }
});

test('o token de uma porta não abre a outra, e a tela mostra o que será liberado', async () => {
  const env = ambiente();
  const verificador = 'v'.repeat(50);
  const base = { client_id: 'c1', redirect_uri: 'https://claude.ai/volta', code_challenge: await sha256Base64Url(verificador), code_challenge_method: 'S256', response_type: 'code' };
  async function token(extra) {
    const { url } = await autorizarPedido(env, { ...base, ...extra }, 'dono', true);
    const corpo = new URLSearchParams({ grant_type: 'authorization_code', code: new URL(url).searchParams.get('code'), code_verifier: verificador, client_id: 'c1' });
    return (await (await tokenEndpoint(new Request('https://mcp.exemplo/oauth/token', { method: 'POST', body: corpo }), env)).json()).access_token;
  }
  const entra = async (t, manitinha) => Boolean(await authenticateBearer(new Request('https://mcp.exemplo', { headers: { Authorization: `Bearer ${t}` } }), env, { manitinha }));
  const casos = [
    [{ resource: 'https://mcp.exemplo/manitinha/mcp', scope: 'manitinha maninho.leitura maninho.propor' }, true],
    [{ scope: 'manitinha' }, true],
    [{ resource: 'https://mcp.exemplo/mcp', scope: 'maninho.leitura maninho.propor manitinha' }, false],
    [{}, false],
  ];
  for (const [extra, restrito] of casos) {
    assert.equal((await lerPedido(env, { ...base, ...extra })).restrito ?? false, restrito);
    const t = await token(extra);
    assert.deepEqual([await entra(t, true), await entra(t, false)], [restrito, !restrito]);
  }
});

test('a descoberta aponta cada porta para o próprio endereço', async () => {
  const env = ambiente();
  const ler = async c => (await protectedResourceMetadata(new Request(`https://mcp.exemplo/.well-known/oauth-protected-resource${c}`), env)).json();
  assert.deepEqual([(await ler('/manitinha/mcp')).resource, (await ler('/manitinha/mcp')).scopes_supported], ['https://mcp.exemplo/manitinha/mcp', ['manitinha']]);
  assert.equal((await ler('')).resource, 'https://mcp.exemplo/mcp');
  assert.equal((await ler('/mcp')).resource, 'https://mcp.exemplo/mcp');
  assert.match(unauthorized(new Request('https://x'), env, '/manitinha/mcp').headers.get('WWW-Authenticate'), /oauth-protected-resource\/manitinha\/mcp"/);
});
