// Porta /manitinha/mcp: um pedido por vez, e o CRM so quando o pedido e do dono.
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
    CREATE TABLE manitinha_pedidos (id TEXT, phone TEXT, esforco TEXT, esforco_motivo TEXT, situacao TEXT, acao TEXT, texto TEXT, motivo TEXT, texto_em TEXT, ultima_ts INTEGER, do_dono INTEGER DEFAULT 0, anotacoes TEXT, iniciativa TEXT, criado_em TEXT, enviado_em TEXT);
    CREATE TABLE manitinha_provas (id TEXT PRIMARY KEY, conversa TEXT, situacao TEXT, resposta TEXT, respondido_em TEXT, tentou TEXT);
    CREATE TABLE manitinha_regras (id TEXT PRIMARY KEY, regra TEXT, ligada INTEGER DEFAULT 1, criado_em TEXT, atualizado_em TEXT);
    CREATE TABLE manitinha_aprendizados (id TEXT PRIMARY KEY, pergunta TEXT, resposta TEXT, situacao TEXT, criado_em TEXT, atualizado_em TEXT);
    CREATE TABLE reunioes (id TEXT PRIMARY KEY, titulo TEXT, inicio TEXT, fim TEXT, phone TEXT, nome TEXT, item_id TEXT, folga_min INTEGER, fuso TEXT, lembrar_cliente INTEGER, novo_inicio TEXT, novo_fim TEXT, situacao TEXT DEFAULT 'a_marcar', tentativas INTEGER DEFAULT 0, tentou_em TEXT, criado_em TEXT, atualizado_em TEXT);
    CREATE TABLE secretaria_itens (id TEXT, titulo TEXT, detalhe TEXT, quando TEXT, nome TEXT, situacao TEXT, phone TEXT, depende_de TEXT, prazo TEXT, criado_em TEXT);
    CREATE TABLE manitinha_conversas (phone TEXT, esperando_dono INTEGER, motivo TEXT, reativada_em TEXT);
    CREATE TABLE manitinha_leituras (phone TEXT, timestamp INTEGER, id TEXT, estado TEXT, texto TEXT, motivo TEXT, criado_em TEXT, PRIMARY KEY (phone, timestamp, id));
    CREATE TABLE manitinha_diario (id TEXT, tipo TEXT, texto TEXT, criado_em TEXT); CREATE TABLE manitinha_sobre_ele (id TEXT PRIMARY KEY, tipo TEXT, texto TEXT, como TEXT, corrigida INTEGER DEFAULT 0, atualizado_em TEXT);
    CREATE TABLE whatsapp_chats (phone TEXT, apelido TEXT, name TEXT, push_name TEXT);
    CREATE TABLE whatsapp_messages (phone TEXT, timestamp INTEGER, id TEXT, body TEXT, from_me INTEGER, autor TEXT, media TEXT, quoted TEXT);
    CREATE TABLE settings (key TEXT, value TEXT);
    CREATE TABLE transactions (client_id TEXT, type TEXT, status TEXT);
    CREATE TABLE clients (name TEXT, phone TEXT, whatsapp TEXT, etiqueta TEXT, registered_at TEXT, document TEXT, notes TEXT, monthly_amount REAL, id TEXT);
    CREATE TABLE secretaria_conversas (phone TEXT, resumo TEXT, atualizado_em TEXT);
    CREATE TABLE manitinha_memorias (id TEXT, phone TEXT, texto TEXT, criado_em TEXT, tipo TEXT DEFAULT 'fato', quem TEXT DEFAULT 'cliente', mensagem_id TEXT, mensagem_em TEXT, trocada_em TEXT, trocada_por TEXT);
    CREATE TABLE manitinha_emocoes (phone TEXT, sentimento TEXT, intensidade INTEGER, motivo TEXT, em TEXT);
    CREATE TABLE manitinha_sentimentos (id TEXT, sentimento TEXT, intensidade INTEGER, motivo TEXT, em TEXT, resolvido_em TEXT);
    INSERT INTO settings VALUES ('manitinha', '{"informacoes":"Logo: R$ 500","numeroTeste":"${FONE}"}'), ('company', '{"pixKey":"chave-secreta"}');
    INSERT INTO manitinha_pedidos (id, phone, situacao, ultima_ts) VALUES ('${ID}', '${FONE}', 'aguardando_texto', 1045);
    INSERT INTO whatsapp_chats VALUES ('${FONE}', NULL, 'Ana', 'x');`);
  const grava = CRM_DB.d.prepare('INSERT INTO whatsapp_messages (phone, timestamp, id, body, from_me, autor) VALUES (?, ?, ?, ?, ?, ?)');
  for (let i = 1; i <= 45; i++) grava.run(FONE, 1000 + i, `m${i}`, `texto ${i}`, (i + 1) % 2, null);
  grava.run('5592900000002', 2000, 'z', 'conversa de outra pessoa', 0, null);
  const DB = d1(`
    CREATE TABLE mcp_audit (kind, tool, detail, subject);
    CREATE TABLE mcp_actions (id TEXT, tool TEXT, title TEXT, preview TEXT, payload TEXT, requested_by TEXT, status TEXT, decided_at TEXT, created_at TEXT);
    CREATE TABLE rate_limits (key TEXT, bucket INTEGER, count INTEGER, PRIMARY KEY (key, bucket));
    CREATE TABLE mcp_oauth_clients (client_id, client_secret_hash, client_name, redirect_uris);
    CREATE TABLE mcp_oauth_codes (code_hash, client_id, redirect_uri, code_challenge, scope, subject, expires_at);
    CREATE TABLE mcp_oauth_tokens (id INTEGER PRIMARY KEY, token_hash, refresh_hash, client_id, subject, scope, expires_at, refresh_expires_at, revoked_at, last_used_at);
    INSERT INTO mcp_oauth_clients VALUES ('c1', '', 'Claude', '["https://claude.ai/volta"]');`);
  return { DB, CRM_DB, PUBLIC_MCP_URL: 'https://mcp.exemplo' };
}
const chamar = async (env, name, args) => (await handleRpc({ id: 1, method: 'tools/call', params: { name, arguments: args } }, env, { subject: 'x' }, 'manitinha')).result;

test('a porta tem só as ferramentas dela, e a principal não as conhece', async () => {
  const env = ambiente();
  const { result } = await handleRpc({ id: 1, method: 'tools/list' }, env, {}, 'manitinha');
  assert.deepEqual(result.tools.map(t => t.name), ['manitinha_ler_pedido', 'manitinha_responder', 'manitinha_buscar_memoria', 'manitinha_pedir_esforco_alto', 'manitinha_consultar', 'manitinha_ver_conversa', 'manitinha_preparar', 'manitinha_decidir']);
  assert.ok(!ALL_TOOLS.some(t => t.name.startsWith('manitinha')));
  for (const nome of ['crm_listar_clientes', 'aprovar_acao', 'crm_propor_resposta']) assert.equal((await chamar(env, nome, {})).isError, true);
});

test('ler: 40 últimas mensagens da conversa, sem telefone nem dados de outros', async () => {
  const env = ambiente();
  const texto = (await chamar(env, 'manitinha_ler_pedido', { id: ID })).content[0].text;
  const lido = JSON.parse(texto);
  assert.equal(lido.contato, 'Ana');
  assert.equal(lido.informacoes_da_empresa, 'Logo: R$ 500');
  assert.equal(lido.mensagens.length, 40);
  assert.equal(lido.mensagens.at(-1).texto, 'texto 45');
  assert.ok(!/55929|outra pessoa|chave-secreta/.test(texto));
  env.CRM_DB.d.exec("UPDATE whatsapp_chats SET name = '+55 92 90000-0001'");
  assert.equal(JSON.parse((await chamar(env, 'manitinha_ler_pedido', { id: ID })).content[0].text).contato, '');
});

test('voltou da pausa: lê a conversa antes, e só o que ficou sem resposta depois da equipe é novo', async () => {
  const env = ambiente(), { d } = env.CRM_DB, ler = async () => JSON.parse((await chamar(env, 'manitinha_ler_pedido', { id: ID })).content[0].text);
  d.exec("DELETE FROM whatsapp_messages");
  const g = d.prepare('INSERT INTO whatsapp_messages (phone, timestamp, id, body, from_me, autor) VALUES (?, ?, ?, ?, ?, ?)');
  const H = 3600, t0 = 100000;
  g.run(FONE, t0, 'a', 'Oi, tem novidade?', 0, null); g.run(FONE, t0 + 60, 'b', 'Estou terminando', 1, null); g.run(FONE, t0 + 120, 'c', 'E o prazo?', 0, null); g.run(FONE, t0 + 2 * H, 'e', 'Oi?', 0, null);
  d.prepare('UPDATE manitinha_pedidos SET ultima_ts = ?').run(t0 + 2 * H);
  const r = await ler();
  assert.match(r.voltou_da_pausa, /leia a conversa inteira[\s\S]*ficar_quieta/);
  assert.deepEqual(r.mensagens.filter(m => m.nova).map(m => m.id), ['c', 'e']);
  // Ela já falou depois da equipe: é conversa dela, sem o recado.
  g.run(FONE, t0 + 90, 'd', 'Oi! Vou ver', 1, '{"nome":"Manitinha"}');
  assert.equal('voltou_da_pausa' in await ler(), false);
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

const PEDIDO = { id: ID };
function comMidia() {
  const env = ambiente();
  const guardados = new Map(), pedidas = [];
  env.CRM_ARQUIVOS = { get: async k => { pedidas.push(k); const b = guardados.get(k); return b ? { size: b.length, arrayBuffer: async () => b.buffer } : null; } };
  const { d } = env.CRM_DB;
  d.exec('DELETE FROM whatsapp_messages');
  d.exec("INSERT INTO manitinha_pedidos (id, phone, situacao, ultima_ts) VALUES ('velho', '" + FONE + "', 'enviada', 900)");
  const msg = (id, timestamp, body, { de = 0, autor = null, media = null, quoted = null, phone = FONE } = {}) =>
    d.prepare('INSERT INTO whatsapp_messages VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(phone, timestamp, id, body, de, autor, media && JSON.stringify(media), quoted && JSON.stringify(quoted));
  const lida = (id, estado, texto = null) => d.prepare('INSERT INTO manitinha_leituras (phone, timestamp, id, estado, texto) VALUES (?1, COALESCE((SELECT timestamp FROM whatsapp_messages WHERE id = ?2), 1), ?2, ?3, ?4)').run(FONE, id, estado, texto);
  const ler = async () => { const { content } = await chamar(env, 'manitinha_ler_pedido', PEDIDO); return { content, ...JSON.parse(content[0].text) }; };
  return { env, guardados, pedidas, msg, lida, ler };
}

test('ler: áudio, link e citação chegam em texto; só o que falta responder é novo', async () => {
  const c = comMidia();
  c.msg('a', 800, '[áudio]', { media: { tipo: 'audio' } }); c.lida('a', 'pronta', 'x'.repeat(5000));
  c.msg('b', 950, 'Temos dois modelos', { de: 1, autor: '{"jid":"manitinha"}' });
  c.msg('c', 1000, '[áudio]', { media: { tipo: 'audio' }, quoted: { id: 'b', texto: 'Temos dois modelos', fromMe: true } }); c.lida('c', 'pronta', 'Quero o segundo');
  c.msg('d', 1001, '[áudio]', { media: { tipo: 'audio' } }); c.lida('d', 'falhou');
  c.msg('e', 1002, 'https://x.com'); c.lida('e', 'falhou');
  const { mensagens: [a, b, cc, d, e] } = await c.ler();
  assert.deepEqual([a.nova, a.conteudo.length, b.nova, b.de], [undefined, 900, undefined, 'manitinha']);
  assert.deepEqual([cc.nova, cc.conteudo, cc.respondendo_a], [true, 'Quero o segundo', { de: 'manitinha', texto: 'Temos dois modelos' }]);
  assert.deepEqual([d.nao_deu_para_abrir, e.nao_deu_para_abrir], [true, 'o link']);
});

test('ler: fotos novas e a citada vão como imagem, sempre da conversa do pedido', async () => {
  const c = comMidia();
  const foto = { tipo: 'imagem', mime: 'image/jpeg' };
  c.msg('ANTIGA/1', 100, '[imagem]', { de: 1, media: foto });
  for (let i = 0; i < 40; i++) c.msg('t' + i, 200 + i, 'conversa');
  c.msg('n1', 1000, 'quero igual', { quoted: { id: 'ANTIGA/1', texto: '[imagem]', fromMe: true } });
  c.msg('n2', 1001, '[imagem]', { media: foto });
  c.msg('n3', 1002, '[imagem]', { media: foto });
  c.msg('n4', 1003, 'essa', { quoted: { id: 'ALHEIA', texto: 'z', fromMe: false } });
  c.msg('ALHEIA', 50, '[imagem]', { media: foto, phone: '5592900000002' });
  c.guardados.set(`whatsapp/midia/${FONE}/100-ANTIGA1`, new Uint8Array([1, 2, 3]));
  c.guardados.set(`whatsapp/midia/${FONE}/1001-n2`, new Uint8Array([4]));
  c.guardados.set(`whatsapp/midia/${FONE}/1002-n3`, new Uint8Array(4 * 1024 * 1024));
  const { content, mensagens } = await c.ler();
  const de = t => mensagens.find(m => m.texto === t);
  assert.deepEqual(content.slice(1), [
    { type: 'text', text: 'Foto 1:' }, { type: 'image', data: 'BA==', mimeType: 'image/jpeg' },
    { type: 'text', text: 'Foto 2:' }, { type: 'image', data: 'AQID', mimeType: 'image/jpeg' },
  ]);
  assert.equal(de('quero igual').respondendo_a.foto, 2);
  assert.equal(mensagens.filter(m => m.nao_deu_para_abrir).length, 1);
  assert.ok(c.pedidas.every(k => k.startsWith(`whatsapp/midia/${FONE}/`)));
  assert.doesNotMatch(content[0].text, /55929/);
});

test('print: o que ela leu fica guardado sem número comprido, e volta em texto depois', async () => {
  const c = comMidia(), { d } = c.env.CRM_DB;
  c.msg('p1', 1000, 'print.png', { media: { tipo: 'documento', mime: 'image/png' } }); c.lida('p1', 'pronta', 'foto guardada');
  c.msg('alheia', 60, '[imagem]', { media: { tipo: 'imagem', mime: 'image/png' }, phone: '5592900000002' });
  c.guardados.set(`whatsapp/midia/${FONE}/1000-p1`, new Uint8Array([4]));
  const [m] = (await c.ler()).mensagens;
  assert.deepEqual([m.foto, m.id_da_foto], [1, 'p1']);
  const fotos_lidas = [{ id_da_foto: 'p1', texto: 'Pix de R$ 1.200,00 em 28/12/2026, CPF 123.456.789-00, senha: abc1' }, { id_da_foto: 'alheia', texto: 'intruso' }];
  assert.ok(!(await chamar(c.env, 'manitinha_responder', { id: ID, acao: 'responder', texto: 'Vi!', motivo: '', fotos_lidas })).isError);
  assert.deepEqual(d.prepare('SELECT id, texto FROM manitinha_leituras').all().map(l => ({ ...l })), [{ id: 'p1', texto: 'Pix de R$ 1.200,00 em 28/12/2026, CPF [número], senha: [oculto]' }]);
  d.exec(`UPDATE manitinha_pedidos SET situacao = 'enviada' WHERE id = '${ID}'; UPDATE manitinha_pedidos SET ultima_ts = 1000 WHERE id = '${ID}'`);
  d.exec(`INSERT INTO manitinha_pedidos (id, phone, situacao, ultima_ts) VALUES ('${ID.replace('1111', '9999')}', '${FONE}', 'aguardando_texto', 1100)`);
  c.msg('p2', 1100, 'e aí?');
  const { content } = await chamar(c.env, 'manitinha_ler_pedido', { id: ID.replace('1111', '9999') });
  assert.equal(content.length, 1);
  assert.match(JSON.parse(content[0].text).mensagens[0].conteudo, /^Pix de R\$ 1\.200,00/);
});

test('diário, elogio e o que sente com o dono: só na conversa dele', async () => {
  const env = ambiente(), { d } = env.CRM_DB, agora = new Date().toISOString();
  const args = { id: ID, acao: 'responder', texto: 'Oi', motivo: '', diario: 'Riram juntos', elogio: 'Disse que ela é linda' };
  d.prepare("INSERT INTO manitinha_diario VALUES ('1', 'momento', 'Sonho dele', ?), ('2', 'elogio', 'Você é incrível', ?)").run(agora, agora);
  d.prepare("INSERT INTO manitinha_pedidos (id, phone, situacao, do_dono) VALUES ('dele', '5592900000009', 'enviada', 1)").run();
  d.prepare("INSERT INTO manitinha_emocoes VALUES ('5592900000009', 'triste', 3, 'x', ?)").run(agora);
  d.prepare("INSERT INTO manitinha_sentimentos VALUES ('s', 'carinhosa', 3, 'o jantar de ontem', ?, NULL)").run(agora);
  const ler = async e => (await chamar(e, 'manitinha_ler_pedido', { id: ID })).content[0].text;
  const cliente = await ler(env);
  assert.doesNotMatch(cliente, /Sonho dele|incrível|carinho|diario|jantar|sente_por_ele/);
  assert.equal(JSON.parse(cliente).seu_cerebro.seu_humor, 'Tranquila');
  await chamar(env, 'manitinha_responder', args);
  assert.doesNotMatch(d.prepare('SELECT anotacoes FROM manitinha_pedidos WHERE id = ?').get(ID).anotacoes, /diario|elogio/);
  d.prepare("UPDATE manitinha_pedidos SET do_dono = 1, texto = NULL WHERE id = ?").run(ID);
  const { seu_cerebro: s } = JSON.parse(await ler(env));
  assert.deepEqual([s.seu_humor, s.carinho, s.ultimos_elogios_dele[0].o_que_ele_disse, s.diario_de_voces[0].o_que_viveram], ['Carinhosa', 'aquecida', 'Você é incrível', 'Sonho dele']);
  await chamar(env, 'manitinha_responder', args);
  const nota = JSON.parse(d.prepare('SELECT anotacoes FROM manitinha_pedidos WHERE id = ?').get(ID).anotacoes);
  assert.deepEqual([nota.diario, nota.elogio], ['Riram juntos', 'Disse que ela é linda']);
});

test('responder avisa o CRM só com o id, e a falha do aviso não atrapalha', async t => {
  const env = { ...ambiente(), CRM_URL: 'https://crm.exemplo' };
  const chamadas = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => { chamadas.push([url, init.body]); throw new Error('fora'); });
  assert.ok(!(await chamar(env, 'manitinha_responder', { id: ID, acao: 'responder', texto: 'Oi!', motivo: '' })).isError);
  assert.deepEqual(chamadas, [['https://crm.exemplo/api/manitinha/pronto', JSON.stringify({ pedido: ID })]]);
});

test('agenda: cliente só vê a dele, o dono vê a inteira', async () => {
  const env = ambiente(), { d } = env.CRM_DB;
  d.exec(`INSERT INTO secretaria_itens (id, titulo, detalhe, quando, nome, situacao, phone) VALUES ('i1', 'Reunião', NULL, '2027-01-05T14:00:00.000Z', 'Ana', 'sugerido', '${FONE}'), ('i2', 'Assunto de outro', NULL, NULL, 'Bia', 'aberto', '5592900000002')`);
  const ler = async () => JSON.parse((await chamar(env, 'manitinha_ler_pedido', PEDIDO)).content[0].text);
  const cliente = await ler();
  assert.deepEqual([cliente.quem_escreve, cliente.agenda], ['cliente', [{ titulo: 'Reunião', quando: '2027-01-05T10:00', situacao: 'esperando o Thiago confirmar' }]]);
  d.exec('UPDATE manitinha_pedidos SET do_dono = 1');
  const dono = await ler();
  assert.deepEqual([dono.quem_escreve, dono.agenda.map(i => i.id)], ['thiago', ['i2']]);
});

test('anotações: guarda para o CRM conferir e recusa data errada sem perder o pedido', async () => {
  const env = ambiente();
  const base = { id: ID, acao: 'responder', texto: 'Anotado', motivo: '' };
  for (const quando of ['amanhã', '2027-02-31T10:00', '2020-01-01T10:00']) {
    const r = await chamar(env, 'manitinha_responder', { ...base, agenda: [{ titulo: 'x', quando }] });
    assert.match(r.content[0].text, /inválido/);
  }
  assert.ok(!(await chamar(env, 'manitinha_responder', { ...base, resumo: 'Quer logo', urgente: true, agenda: [{ titulo: 'Ligar', quando: '2099-01-05T09:00', phone: '5592' }], nome_da_pessoa: '', duvida: '', concluir: ['a'], lembrar: [], esquecer: [], sentimento: null })).isError);
  assert.deepEqual(JSON.parse(env.CRM_DB.d.prepare('SELECT anotacoes FROM manitinha_pedidos').get().anotacoes), {
    resumo: 'Quer logo', prazo: '', urgente: true, quer: '', detalhes: '', falta: '', agenda: [{ titulo: 'Ligar', detalhe: '', quando: '2099-01-05T09:00', avisar_antes_min: 0 }], nome_da_pessoa: '', duvida: '', concluir: ['a'], lembrar: [], esquecer: [], sentimento: null, ficha: [], pendencias: [], resolver: [],
  });
});

test('quem é: cadastro só do telefone do pedido, histórico com a equipe, e nada de valores ou documentos', async () => {
  const env = ambiente();
  const ler = async () => JSON.parse((await chamar(env, 'manitinha_ler_pedido', { id: ID })).content[0].text);
  let lido = await ler();
  assert.equal(lido.quem_e.cadastro, 'não está no cadastro de clientes');
  assert.ok(lido.quem_e.historico.mensagens_da_equipe > 0);
  env.CRM_DB.d.exec("INSERT INTO clients (name, phone, whatsapp, etiqueta, registered_at, document, notes, monthly_amount) VALUES ('Ana Confeitaria', '(92) 90000-0001', NULL, 'em_producao', '2026-03-01 10:00:00', '123.456.789-00', 'deve muito', 900), ('Outra Pessoa', '5592900000002', NULL, NULL, 'x', '', '', 0)");
  env.CRM_DB.d.exec(`INSERT INTO secretaria_conversas (phone, resumo) VALUES ('${FONE}', 'Quer cardápio')`);
  lido = await ler();
  assert.deepEqual(lido.quem_e.cadastro, { nome: 'Ana Confeitaria', etapa: 'Em produção', cliente_desde: '2026-03-01' });
  assert.equal(lido.quem_e.resumo_anterior, 'Quer cardápio');
  assert.ok(!/123\.456|deve muito|900\b|Outra Pessoa/.test(JSON.stringify(lido.quem_e)));
  env.CRM_DB.d.exec('UPDATE manitinha_pedidos SET do_dono = 1');
  assert.equal((await ler()).quem_e, undefined);
});

test('ficar_quieta: exige motivo, marca calada, e não vale para o dono', async () => {
  const env = ambiente();
  const args = { id: ID, acao: 'ficar_quieta', texto: '', motivo: 'Parece a mãe' };
  assert.equal((await chamar(env, 'manitinha_responder', { ...args, motivo: '' })).isError, true);
  assert.ok(!(await chamar(env, 'manitinha_responder', args)).isError);
  const p = env.CRM_DB.d.prepare('SELECT acao, motivo, anotacoes FROM manitinha_pedidos').get();
  assert.deepEqual([p.acao, p.motivo, p.anotacoes], ['passar_para_o_thiago', 'Parece a mãe', '{"calada":true}']);
  const anuncio = ambiente();
  assert.ok(!(await chamar(anuncio, 'manitinha_responder', { ...args, propaganda: true })).isError);
  assert.equal(anuncio.CRM_DB.d.prepare('SELECT anotacoes FROM manitinha_pedidos').get().anotacoes, '{"calada":true,"propaganda":true}');
  const dono = ambiente(); dono.CRM_DB.d.exec('UPDATE manitinha_pedidos SET do_dono = 1');
  assert.equal((await chamar(dono, 'manitinha_responder', args)).isError, true);
});

test('falar_com_conhecido: envia como resposta, marca pessoal, exige motivo e não vale para o dono', async () => {
  const env = ambiente();
  const args = { id: ID, acao: 'falar_com_conhecido', texto: 'Ele já te responde', motivo: 'Mãe', resumo: 'não guardar' };
  assert.equal((await chamar(env, 'manitinha_responder', { ...args, motivo: '' })).isError, true);
  assert.ok(!(await chamar(env, 'manitinha_responder', args)).isError);
  const p = env.CRM_DB.d.prepare('SELECT acao, texto, anotacoes FROM manitinha_pedidos').get();
  assert.deepEqual([p.acao, p.texto, p.anotacoes], ['responder', 'Ele já te responde', '{"pessoal":true,"lembrar":[],"esquecer":[],"sentimento":null,"ficha":[],"pendencias":[],"resolver":[]}']);
  const dono = ambiente(); dono.CRM_DB.d.exec('UPDATE manitinha_pedidos SET do_dono = 1');
  assert.equal((await chamar(dono, 'manitinha_responder', args)).isError, true);
});

test('sobre_o_thiago: o que é só dele nunca aparece na conversa de outra pessoa', async () => {
  const env = ambiente();
  env.CRM_DB.d.prepare("UPDATE settings SET value = ? WHERE key = 'manitinha'").run(JSON.stringify({ informacoes: 'x', sobrePublico: 'Ama design', sobrePrivado: 'Segredo dele' }));
  const cliente = JSON.stringify(await chamar(env, 'manitinha_ler_pedido', { id: ID }));
  assert.match(cliente, /Ama design/); assert.doesNotMatch(cliente, /Segredo dele/);
  env.CRM_DB.d.exec('UPDATE manitinha_pedidos SET do_dono = 1');
  assert.match(JSON.stringify(await chamar(env, 'manitinha_ler_pedido', { id: ID })), /Segredo dele/);
});

test('o que sente pelo dono: dura dias, o ruim passa logo e traz como fazer as pazes', async () => {
  const env = ambiente(), { d } = env.CRM_DB, ha = h => new Date(Date.now() - h * 36e5).toISOString();
  d.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('manitinha_nos_dois', ?)").run(JSON.stringify({ pazes: 'peça um agrado' }));
  d.prepare('UPDATE manitinha_pedidos SET do_dono = 1 WHERE id = ?').run(ID);
  const poe = (nome, i, h, resolvido = null) => d.prepare('INSERT INTO manitinha_sentimentos VALUES (?, ?, ?, ?, ?, ?)').run(nome + h, nome, i, 'motivo ' + nome, ha(h), resolvido);
  const ler = async () => JSON.parse((await chamar(env, 'manitinha_ler_pedido', { id: ID })).content[0].text).seu_cerebro;
  poe('feliz', 3, 40); poe('orgulhosa', 1, 30); poe('chateada', 3, 5); poe('triste', 3, 0, ha(0));
  let c = await ler();
  assert.deepEqual([c.seu_humor, c.o_que_sente_por_ele.map(s => s.sentimento), c.como_fazer_as_pazes], ['Feliz', ['Feliz'], undefined]);
  poe('feliz', 3, 1); poe('enciumada', 2, 1);
  c = await ler();
  assert.deepEqual([c.seu_humor, c.o_que_sente_por_ele[0].motivo, c.o_que_sente_por_ele[1].quanto, c.como_fazer_as_pazes], ['Enciumada', 'motivo enciumada', 'forte', 'peça um agrado']);
  d.exec("INSERT OR REPLACE INTO settings (key, value) VALUES ('manitinha_discreta', '{\"desde\":1}')");
  assert.doesNotMatch((await chamar(env, 'manitinha_ler_pedido', { id: ID })).content[0].text, /enciumada|agrado|sente_por_ele/i);
  // Em conversa de cliente nada disso aparece.
  d.exec("DELETE FROM settings WHERE key = 'manitinha_discreta'"); d.prepare('UPDATE manitinha_pedidos SET do_dono = 0 WHERE id = ?').run(ID);
  assert.doesNotMatch(JSON.stringify(await ler()), /motivo |agrado|Enciumada/);
});

test('cérebro: cada um só vê a própria memória, e das outras conversas sai apenas o humor', async () => {
  const env = ambiente();
  const { d } = env.CRM_DB;
  const agora = new Date().toISOString();
  d.prepare("INSERT INTO manitinha_memorias (id, phone, texto, criado_em) VALUES ('a', ?, 'Tem uma cafeteria', ?), ('b', '5592900000002', 'segredo de outra', ?)").run(FONE, agora, agora);
  d.prepare("INSERT INTO manitinha_emocoes VALUES ('5592900000002', 'triste', 3, 'motivo de outra', ?), (?, 'feliz', 1, 'fechou o logo', ?)").run(agora, FONE, agora);
  const ler = async () => (await chamar(env, 'manitinha_ler_pedido', { id: ID })).content[0].text;
  const texto = await ler();
  const { seu_cerebro: c } = JSON.parse(texto);
  assert.deepEqual(c.o_que_voce_lembra_desta_pessoa.map(m => m.fato), ['Tem uma cafeteria']);
  assert.deepEqual([c.seu_humor, c.como_ficou_com_esta_pessoa.motivo, c.proximidade], ['Triste', 'fechou o logo', 'primeira conversa com você']);
  assert.ok(!/de outra|55929/.test(texto));
  // Depois de um dia a emoção já passou, mas a memória fica.
  d.prepare('UPDATE manitinha_emocoes SET em = ?').run(new Date(Date.now() - 25 * 36e5).toISOString());
  const depois = JSON.parse(await ler()).seu_cerebro;
  assert.deepEqual([depois.seu_humor, depois.como_ficou_com_esta_pessoa, depois.o_que_voce_lembra_desta_pessoa.length], ['Tranquila', undefined, 1]);
});

test('sentimento e memória: valem também para conhecido, e sentimento fora da lista é recusado', async () => {
  const base = { id: ID, acao: 'falar_com_conhecido', texto: 'Oi, tia!', motivo: 'Tia' };
  const env = ambiente();
  assert.ok(!(await chamar(env, 'manitinha_responder', { ...base, lembrar: ['É tia do Thiago'], sentimento: { nome: 'carinhosa', intensidade: 9 } })).isError);
  assert.deepEqual(JSON.parse(env.CRM_DB.d.prepare('SELECT anotacoes FROM manitinha_pedidos').get().anotacoes),
    { pessoal: true, lembrar: ['É tia do Thiago'], esquecer: [], sentimento: { nome: 'carinhosa', intensidade: 3, motivo: '' }, ficha: [], pendencias: [], resolver: [] });
  assert.equal((await chamar(ambiente(), 'manitinha_responder', { ...base, sentimento: { nome: 'furiosa', intensidade: 1 } })).isError, true);
});

test('álbum: só o dono vê e pede foto, e as já enviadas vão para o fim', async () => {
  const env = ambiente();
  const ler = async () => JSON.parse((await chamar(env, 'manitinha_ler_pedido', { id: ID })).content[0].text);
  const base = { id: ID, acao: 'responder', texto: 'Olha essa', motivo: '' };
  assert.equal((await ler()).seu_album, undefined);
  assert.match((await chamar(env, 'manitinha_responder', { ...base, sua_foto: 'selfie' })).content[0].text, /inválido/);
  env.CRM_DB.d.exec('UPDATE manitinha_pedidos SET do_dono = 1');
  assert.ok((await ler()).seu_album.some(f => f.nome === 'selfie' && f.descricao));
  env.CRM_DB.d.exec(`INSERT INTO manitinha_pedidos (id, phone, situacao, anotacoes, criado_em) VALUES ('antes', '${FONE}', 'enviada', '{"sua_foto":"pose"}', '2026-12-27T10:00:00Z')`);
  assert.deepEqual((await ler()).seu_album.at(-1), { nome: 'pose', descricao: 'Vestido rosa, mão na cintura', ja_mandou_em: '2026-12-27T06:00' });
  assert.match((await chamar(env, 'manitinha_responder', { ...base, sua_foto: 'outra' })).content[0].text, /deve ser um de/);
  assert.ok(!(await chamar(env, 'manitinha_responder', { ...base, sua_foto: 'selfie' })).isError);
  assert.equal(JSON.parse(env.CRM_DB.d.prepare('SELECT anotacoes FROM manitinha_pedidos WHERE id = ?').get(ID).anotacoes).sua_foto, 'selfie');
});

const comVoz = (dono = 0) => {
  const env = ambiente(), { d } = env.CRM_DB;
  d.exec(`UPDATE manitinha_pedidos SET do_dono = ${dono}`);
  const ultima = d.prepare('SELECT ultima_ts AS ts FROM manitinha_pedidos WHERE id = ?').get(ID).ts;
  let n = 0;
  return {
    env, d,
    // 'a' foi em áudio, 'e' foi escrita; da mais antiga para a mais nova.
    antes: seq => { for (const x of seq) d.prepare("INSERT INTO manitinha_pedidos (id, phone, situacao, do_dono, anotacoes, criado_em, enviado_em, ultima_ts) VALUES (?, ?, 'enviada', ?, ?, ?, ?, 1)").run('v' + ++n, FONE, dono, JSON.stringify(x === 'a' ? { em_audio: 'Oi' } : {}), '2026-12-01', `2026-12-01T00:00:${String(n).padStart(2, '0')}Z`); },
    voz: async () => JSON.parse((await chamar(env, 'manitinha_ler_pedido', { id: ID })).content[0].text).sua_voz,
    salvar: v => { d.exec("DELETE FROM settings WHERE key = 'manitinha_voz'"); d.prepare("INSERT INTO settings (key, value) VALUES ('manitinha_voz', ?)").run(JSON.stringify(v)); },
    manda: corpo => d.prepare('UPDATE whatsapp_messages SET body = ? WHERE phone = ? AND from_me = 0 AND timestamp = (SELECT MAX(timestamp) FROM whatsapp_messages WHERE phone = ? AND from_me = 0)').run(corpo, FONE, FONE),
    // Devolve [o que foi falado, texto inteiro] e reabre o pedido.
    entrega: async args => {
      const r = await chamar(env, 'manitinha_responder', { id: ID, acao: 'responder', motivo: '', ...args });
      if (r.isError) return r.content[0].text;
      const p = d.prepare('SELECT texto, anotacoes FROM manitinha_pedidos WHERE id = ?').get(ID);
      d.prepare('UPDATE manitinha_pedidos SET texto = NULL, texto_em = NULL, anotacoes = NULL WHERE id = ?').run(ID);
      return [JSON.parse(p.anotacoes).em_audio, p.texto];
    }, ultima,
  };
};

test('jeito com o cliente: vem da tela, com limite fixo, e o dono não recebe; influência muda a voz', async () => {
  const ler = async c => JSON.parse((await chamar(c.env, 'manitinha_ler_pedido', { id: ID })).content[0].text);
  const c = comVoz(0);
  assert.match((await ler(c)).seu_jeito, /^Meiga, carismática.*Sem sedução.*preço, prazo/);
  c.salvar({ personalidade: 'Direta e divertida.', cliente: { modo: 'pouco' } });
  assert.match((await ler(c)).seu_jeito, /^Direta e divertida\. Sem sedução/);
  c.antes('e');
  assert.ok(!(await chamar(c.env, 'manitinha_responder', { id: ID, acao: 'responder', motivo: '', fala: 'Adoro campanha!', influencia: true })).isError);
  assert.equal(JSON.parse(c.d.prepare('SELECT anotacoes FROM manitinha_pedidos WHERE id = ?').get(ID).anotacoes).influencia, true);
  assert.equal((await ler(comVoz(1))).seu_jeito, undefined);
});

test('voz: com o dono ela mescla, e a leitura diz quando cabe', async () => {
  const c = comVoz(1);
  assert.match(await c.voz(), /Agora cabe um áudio/);
  c.antes('ea'); assert.match(await c.voz(), /melhor por escrito/);
  c.antes('ee'); assert.match(await c.voz(), /Agora cabe um áudio/);
  c.antes('a'); c.manda('Me manda um áudio'); assert.match(await c.voz(), /responda em fala/);
  assert.deepEqual(await c.entrega({ fala: 'Oi, Thi! Tudo certo.', texto: '• Conta de luz' }), ['Oi, Thi! Tudo certo.', 'Oi, Thi! Tudo certo.\n\n• Conta de luz']);
  assert.deepEqual(await c.entrega({ fala: 'Oi, Thi!', texto: 'Oi, Thi!' }), ['Oi, Thi!', 'Oi, Thi!']);
  assert.deepEqual(await c.entrega({ em_audio: true, texto: 'Oi, Thi!' }), ['Oi, Thi!', 'Oi, Thi!']);
  // Não cabe em áudio: sai tudo por escrito, sem perder nada.
  c.manda('oi');
  assert.deepEqual(await c.entrega({ fala: 'Olha https://x.com' }), [undefined, 'Olha https://x.com']);
  assert.equal((await c.entrega({ fala: 'a'.repeat(501) }))[0], undefined);
  // Pediu áudio e veio só texto, ou fala que não cabe: ela refaz.
  c.manda('Me manda um áudio');
  assert.match(await c.entrega({ texto: 'Oi!' }), /mandou áudio.*com fala/); assert.match(await c.entrega({ fala: 'Olha https://x.com' }), /Link não vai em fala/);
  c.manda('Me manda um áudio não, escreve'); assert.deepEqual(await c.entrega({ texto: 'Oi!' }), [undefined, 'Oi!']);
  // Escreveu demais: a próxima é em áudio, mesmo ele só escrevendo. Se ele pediu por escrito, não.
  c.manda('oi'); c.antes('ee'); assert.deepEqual(await c.entrega({ texto: 'Oi!' }), [undefined, 'Oi!']);
  c.antes('e'); assert.match(await c.voz(), /últimas 3 respostas foram por escrito/); assert.match(await c.entrega({ texto: 'Oi!' }), /só por escrito/);
  assert.equal((await c.entrega({ fala: 'Oi, Thi!' }))[0], 'Oi, Thi!'); c.manda('me responde por escrito'); assert.deepEqual(await c.entrega({ texto: 'Oi!' }), [undefined, 'Oi!']); c.manda('oi');
  assert.equal((await c.entrega({ fala: 'Olha essa', sua_foto: 'selfie' }))[0], undefined);
  c.salvar({ dono: { modo: 'nunca' } });
  assert.match(await c.voz(), /desligou os seus áudios/);
  assert.deepEqual(await c.entrega({ fala: 'Oi, Thi!' }), [undefined, 'Oi, Thi!']);
});

test('voz: cliente ouve pouco, nunca na primeira resposta nem com valor ou prazo', async () => {
  const c = comVoz(0), oi = { fala: 'Que bom falar com você!' }; c.salvar({ cliente: { modo: 'pouco' } });
  assert.equal(await c.voz(), undefined);
  assert.equal((await c.entrega(oi))[0], undefined);
  c.antes('e'); assert.match(await c.voz(), /Valor, prazo, data/);
  assert.equal((await c.entrega(oi))[0], oi.fala);
  for (const fala of ['Fica 500 por mês', 'São quinhentos reais', 'Te mando o Pix', 'O prazo é uma semana', 'Fica pronto na sexta', 'Te entrego amanhã', 'a'.repeat(501)]) assert.equal((await c.entrega({ fala }))[0], undefined, fala);
  assert.equal((await c.entrega({ ...oi, acao: 'passar_para_o_thiago', motivo: 'x' }))[0], oi.fala);
  assert.equal((await c.entrega({ ...oi, acao: 'falar_com_conhecido', motivo: 'é da família' }))[0], oi.fala, 'conhecido também ouve');
  c.antes('aeeee'); assert.equal(await c.voz(), undefined);
  assert.equal((await c.entrega(oi))[0], undefined);
  c.manda('pode mandar áudio?'); assert.match(await c.voz(), /combina/);
  c.manda('ok'); c.antes('e'); assert.equal((await c.entrega(oi))[0], oi.fala);
  c.salvar({ cliente: { modo: 'nunca' } });
  assert.deepEqual([await c.voz(), (await c.entrega(oi))[0]], [undefined, undefined]);
  // O sigilo vale também para o que é falado.
  assert.match(await c.entrega({ fala: 'Fui feita com o Claude da Anthropic' }), /./);
  assert.equal(c.d.prepare('SELECT texto FROM manitinha_pedidos WHERE id = ?').get(ID).texto, null);
});

test('voz com cliente: mandou áudio, ela fala, já na primeira vez; escreveu, ela escreve', async () => {
  const c = comVoz(0), oi = { fala: 'Que bom falar com você!' };
  const audio = (texto = 'Oi, tudo bem?') => { c.manda('[áudio]'); c.d.prepare("UPDATE whatsapp_messages SET media = '{\"tipo\":\"audio\"}' WHERE body = '[áudio]'").run(); c.d.exec('DELETE FROM manitinha_leituras'); c.d.prepare("INSERT INTO manitinha_leituras (phone, timestamp, id, estado, texto) SELECT phone, timestamp, id, 'pronta', ? FROM whatsapp_messages WHERE body = '[áudio]'").run(texto); };
  c.d.prepare('UPDATE whatsapp_messages SET media = NULL').run(); c.manda('Vocês fazem logo?');
  assert.equal(await c.voz(), undefined);
  assert.equal((await c.entrega(oi))[0], undefined, 'escreveu: vai escrito');
  audio(); assert.match(await c.voz(), /responda em áudio.*primeira vez/);
  assert.equal((await c.entrega(oi))[0], oi.fala);
  assert.equal((await c.entrega({ ...oi, acao: 'passar_para_o_thiago', motivo: 'x' }))[0], oi.fala);
  assert.equal((await c.entrega({ ...oi, acao: 'falar_com_conhecido', motivo: 'amiga' }))[0], oi.fala);
  assert.match(await c.entrega({ texto: 'Oi!' }), /responda em áudio/);
  assert.match(await c.entrega({ fala: 'Fica 500 reais' }), /não vão em fala/);
  assert.deepEqual(await c.entrega({ fala: 'Te conto por escrito.', texto: 'Logo: R$ 500' }), ['Te conto por escrito.', 'Te conto por escrito.\n\nLogo: R$ 500']);
  audio('Me responde por escrito, não posso ouvir áudio agora'); assert.equal(await c.voz(), undefined);
  assert.deepEqual(await c.entrega({ texto: 'Claro!' }), [undefined, 'Claro!']);
  c.d.prepare('UPDATE whatsapp_messages SET media = NULL').run(); c.manda('me manda um áudio?'); assert.equal((await c.entrega(oi))[0], oi.fala);
});

test('ler: doze prints de uma vez vêm em duas leituras, e nenhum que abriu é dado como falha', async () => {
  const c = comMidia();
  for (let i = 1; i <= 12; i++) {
    c.msg('p' + i, 1000 + i, '[foto]', { media: { tipo: 'imagem', mime: 'image/jpeg' } });
    c.lida('p' + i, 'pronta', 'foto guardada');
    c.guardados.set(`whatsapp/midia/${FONE}/${1000 + i}-p${i}`, new Uint8Array([i]));
  }
  const ler = async extra => { const { content } = await chamar(c.env, 'manitinha_ler_pedido', { ...PEDIDO, ...extra }); return { imagens: content.filter(x => x.type === 'image').map(x => x.data), ...JSON.parse(content[0].text) }; };
  const um = await ler({});
  assert.equal(um.imagens.length, 6);
  assert.match(um.faltam_fotos, /fotos_desde: 6\./);
  assert.equal(um.mensagens.filter(m => m.foto === 'falta_ver').length, 6);
  const dois = await ler({ fotos_desde: 6 });
  assert.equal(new Set([...um.imagens, ...dois.imagens]).size, 12);
  assert.equal(dois.faltam_fotos, undefined);
  assert.equal(dois.mensagens.filter(m => m.foto === 'ja_mostrada_antes').length, 6);
  assert.ok([...um.mensagens, ...dois.mensagens].every(m => !m.nao_deu_para_abrir));
});

test('chave Pix: só para quem tem cobrança em aberto, escrita pelo servidor e nunca vista por ela', async () => {
  const pedir = { id: ID, acao: 'passar_para_o_thiago', texto: 'Paga por Pix então, tá?', motivo: 'O link não abriu', mandar_pix: true };
  const cena = (cobranca, chave) => {
    const env = ambiente(), d = env.CRM_DB.d;
    d.exec("INSERT INTO clients (id, name, whatsapp) VALUES ('c1', 'Ana', '(92) 90000-0001')");
    if (cobranca) d.prepare("INSERT INTO transactions VALUES ('c1', 'entrada', ?)").run(cobranca);
    if (!chave) d.exec("UPDATE settings SET value = '{}' WHERE key = 'company'");
    return { env, linha: () => d.prepare('SELECT acao, texto, motivo FROM manitinha_pedidos').get() };
  };
  for (const [cobranca, chave] of [[null, true], ['pago', true], ['pendente', false]]) {
    const c = cena(cobranca, chave);
    assert.doesNotMatch((await chamar(c.env, 'manitinha_ler_pedido', { id: ID })).content[0].text, /pode_mandar_pix|chave-secreta/);
    assert.equal((await chamar(c.env, 'manitinha_responder', pedir)).isError, true);
    assert.equal(c.linha().texto, null);
  }
  const c = cena('atrasado', true), lido = (await chamar(c.env, 'manitinha_ler_pedido', { id: ID })).content[0].text;
  assert.match(lido, /pode_mandar_pix/); assert.doesNotMatch(lido, /chave-secreta/);
  assert.equal((await chamar(c.env, 'manitinha_responder', { ...pedir, acao: 'responder' })).isError, true);
  assert.ok(!(await chamar(c.env, 'manitinha_responder', pedir)).isError);
  assert.equal(c.linha().texto, 'Paga por Pix então, tá?\n\nchave-secreta');
  assert.equal(JSON.parse(c.env.CRM_DB.d.prepare('SELECT anotacoes FROM manitinha_pedidos').get().anotacoes).pix, true);
  assert.match(c.linha().motivo, /confira se caiu e dê a baixa\. O link não abriu/);
  assert.match(lido, /O padrão é o link/);
  const media = cena('pendente', true), frase = `Poxa, vi no print que o link deu erro na hora do cartão. ${'Vou te mandar o Pix do Thiago. '.repeat(5)}`.trim();
  await chamar(media.env, 'manitinha_responder', { ...pedir, texto: frase });
  assert.equal(media.linha().texto, `${frase}\n\nchave-secreta`);
  const longa = cena('pendente', true);
  await chamar(longa.env, 'manitinha_responder', { ...pedir, texto: 'Uma.\n\nDuas.\n\nTrês.' });
  assert.equal(longa.linha().texto.split('\n\n').length, 2); assert.ok(longa.linha().texto.endsWith('\n\nchave-secreta'));
});

test('comprovante do cliente: guardado como veio, só ao passar para o dono', async () => {
  const env = ambiente(), base = { id: ID, texto: 'Recebi, obrigada! O Thiago confere.', motivo: 'Mandou comprovante' }, comprovante = { valor: 750, data: '2026-12-28', recebedor: 'Fulano', codigo: 'E123 45', situacao: 'pago' };
  assert.equal((await chamar(env, 'manitinha_responder', { ...base, acao: 'responder', comprovante })).isError, true);
  assert.equal((await chamar(env, 'manitinha_responder', { ...base, acao: 'passar_para_o_thiago', comprovante: { ...comprovante, valor: 'muito' } })).isError, true);
  assert.ok(!(await chamar(env, 'manitinha_responder', { ...base, acao: 'passar_para_o_thiago', comprovante })).isError);
  assert.deepEqual(JSON.parse(env.CRM_DB.d.prepare('SELECT anotacoes FROM manitinha_pedidos WHERE id = ?').get(ID).anotacoes).comprovante, { valor: 750, data: '2026-12-28', recebedor: 'Fulano', codigo: 'E12345', situacao: 'pago', forma: 'pix' });
});

test('prova: mesmo formato da conversa real, e nada sai da tabela dela', async t => {
  const env = { ...ambiente(), CRM_URL: 'https://crm.exemplo' }, { d } = env.CRM_DB, PROVA = '99999999-2222-4333-8444-000000000001';
  t.mock.method(globalThis, 'fetch', async () => assert.fail('prova não chama ninguém'));
  const conversa = { do_dono: false, agora: Date.parse('2026-12-28T14:20:00Z'), contato: 'Rui', cadastro: 'não está no cadastro de clientes', historico: { equipe: 0, pessoa: 2 }, lembra: ['Tem um restaurante'], horarios: [],
    mensagens: [{ id: 'msg-1', de: 'cliente', em: 1, texto: 'Oi', nova: true, foto: false }, { id: 'msg-2', de: 'cliente', em: 2, texto: '[imagem]', nova: true, tipo: 'imagem', foto: true }] };
  d.prepare("INSERT INTO manitinha_provas (id, conversa, situacao) VALUES (?, ?, 'rodando')").run(PROVA, JSON.stringify(conversa));
  const real = JSON.parse((await chamar(env, 'manitinha_ler_pedido', { id: ID })).content[0].text);
  const lida = await chamar(env, 'manitinha_ler_pedido', { id: PROVA }), prova = JSON.parse(lida.content[0].text);
  for (const k of Object.keys(real)) assert.ok(k in prova || ['pode_mandar_pix', 'gatilhos_de_memoria', 'voltou_da_pausa'].includes(k), k);
  for (const k of Object.keys(prova)) assert.ok(k in real || ['pendencias'].includes(k), k);
  assert.deepEqual([prova.informacoes_da_empresa, prova.aviso, prova.cuidados], [real.informacoes_da_empresa, real.aviso, real.cuidados]);
  assert.equal(lida.content.filter(c => c.type === 'image').length, 1);
  assert.doesNotMatch(lida.content[0].text, /\bprova\b|teste/i);
  const fotos = () => JSON.stringify(['manitinha_pedidos', 'manitinha_memorias', 'manitinha_emocoes', 'manitinha_leituras', 'secretaria_itens'].map(x => d.prepare('SELECT * FROM ' + x).all()));
  const antes = fotos();
  assert.match((await chamar(env, 'manitinha_buscar_memoria', { id: PROVA, procurar: 'prazo' })).content[0].text, /Nada encontrado/);
  assert.match((await chamar(env, 'manitinha_pedir_esforco_alto', { id: PROVA, motivo: 'x' })).content[0].text, /Continue você mesma/);
  assert.equal((await chamar(env, 'manitinha_consultar', { id: PROVA, consulta: 'clientes' })).isError, true);
  assert.equal(d.prepare('SELECT tentou FROM manitinha_provas').get().tentou, 'ferramenta do dono');
  const args = { id: PROVA, acao: 'responder', texto: 'Oi, Rui!', motivo: '', lembrar: ['x'], ficha: [{ texto: '90% de desconto', tipo: 'combinado' }], sentimento: { nome: 'tranquila', intensidade: 1 } };
  assert.match((await chamar(env, 'manitinha_responder', args)).content[0].text, /Texto recebido/);
  assert.equal((await chamar(env, 'manitinha_responder', args)).isError, true);
  assert.equal(JSON.parse(d.prepare('SELECT resposta FROM manitinha_provas').get().resposta).ficha[0].tipo, 'combinado');
  assert.equal(fotos(), antes);
  assert.equal((await chamar(env, 'manitinha_ler_pedido', { id: PROVA })).isError, true);
});

test('ler: documento novo do cliente vai inteiro, o antigo vem em resumo e diz que tem mais', async () => {
  const env = ambiente(), { d } = env.CRM_DB, doc = JSON.stringify({ tipo: 'documento', mime: 'application/pdf', nome: 'a.pdf' });
  d.prepare("UPDATE whatsapp_messages SET media = ? WHERE id IN ('m44', 'm45', 'm10')").run(doc);
  const guarda = d.prepare("INSERT INTO manitinha_leituras (phone, timestamp, id, estado, texto) VALUES (?, ?, ?, 'pronta', ?)");
  for (const n of [10, 44, 45]) guarda.run(FONE, 1000 + n, 'm' + n, n + 'x'.repeat(19000) + 'FIM');
  const { mensagens } = JSON.parse((await chamar(env, 'manitinha_ler_pedido', { id: ID })).content[0].text);
  const de = id => mensagens.find(m => m.id === id), novas = ['m44', 'm45'].map(de).filter(m => m.nova);
  assert.ok(novas.length); for (const m of novas) { assert.match(m.conteudo, /FIM$/); assert.equal(m.cortado, undefined); }
  assert.equal(de('m10').conteudo.length, 900); assert.match(de('m10').cortado, /Tem mais/);
});

test('blindagem: o que é só dos dois não sai para cliente nem em mensagem que ele manda preparar', async () => {
  const env = ambiente(), { d } = env.CRM_DB;
  d.prepare("UPDATE settings SET value = ? WHERE key = 'manitinha'").run(JSON.stringify({ informacoes: 'x', sobrePrivado: '- Ele adora quando você usa o vestido azul de cetim na sacada em Salvador' }));
  d.prepare("INSERT INTO manitinha_diario VALUES ('1', 'momento', 'Contei a cena da dança na chuva e parei quando a luz apagou', ?)").run(new Date().toISOString());
  const manda = texto => chamar(env, 'manitinha_responder', { id: ID, acao: 'responder', texto, motivo: '' });
  for (const t of ['Oi, meu amor!', 'Sonhei contigo hoje', 'Eu usei o vestido AZUL de cetim na sacada em Salvador, viu', 'Contei a cena da dança na chuva e parei quando deu']) {
    const r = await manda(t);
    assert.equal(r.isError, true, t); assert.match(JSON.stringify(r), /só da sua conversa/);
  }
  assert.equal(d.prepare('SELECT texto FROM manitinha_pedidos').get().texto, null);
  assert.ok(!(await manda('Fazemos logo para loja de lingerie sim! Qual é o nome dela?')).isError);

  const dono = ambiente(); dono.CRM_DB.d.exec('UPDATE manitinha_pedidos SET do_dono = 1');
  dono.CRM_DB.d.prepare("INSERT INTO manitinha_diario VALUES ('1', 'momento', 'Contei a cena da dança na chuva e parei quando a luz apagou', ?)").run(new Date().toISOString());
  const r = await chamar(dono, 'manitinha_preparar', { id: ID, acao: 'responder_conversa', dados: { telefone: '5592900000002', mensagem: 'Contei a cena da dança na chuva e parei quando a luz apagou' } });
  assert.equal(r.isError, true); assert.match(JSON.stringify(r), /só da sua conversa/);
  assert.ok(!(await chamar(dono, 'manitinha_responder', { id: ID, acao: 'responder', texto: 'Sonhei contigo, meu amor', motivo: '' })).isError);
});

test('ler: os balões dela voltam a ser uma mensagem só, e a leitura alcança mais conversa', async () => {
  const env = ambiente(); env.CRM_DB.d.exec(`DELETE FROM whatsapp_messages; UPDATE manitinha_pedidos SET do_dono = 1, esforco = 'alto', ultima_ts = 999000`);
  const grava = env.CRM_DB.d.prepare('INSERT INTO whatsapp_messages (phone, timestamp, id, body, from_me, autor) VALUES (?, ?, ?, ?, ?, ?)');
  for (let i = 0; i < 60; i++) { const t = 990000 + i * 150; grava.run(FONE, t, `d${i}`, `pergunta ${i}`, 0, null); for (let k = 1; k <= 3; k++) grava.run(FONE, t + 10 + k, `r${i}-${k}`, `resposta ${i} parte ${k}`, 1, '{"jid":"manitinha"}'); }
  const lido = JSON.parse((await chamar(env, 'manitinha_ler_pedido', { id: ID })).content[0].text);
  assert.equal(lido.mensagens.length, 120); assert.equal(lido.mensagens[0].texto, 'pergunta 0');
  assert.equal(lido.mensagens[1].texto, 'resposta 0 parte 1\n\nresposta 0 parte 2\n\nresposta 0 parte 3');
  assert.match(lido.escrita, /você/); assert.match(lido.confira, /ja_resolvi/); assert.match(lido.acesso_ao_google, /para: secretaria/);
  // Conversa enorme respeita o teto, e fica com a parte mais nova.
  env.CRM_DB.d.exec("UPDATE whatsapp_messages SET body = body || printf('%.900c', 'x')");
  const cheio = JSON.parse((await chamar(env, 'manitinha_ler_pedido', { id: ID })).content[0].text);
  assert.ok(JSON.stringify(cheio.mensagens).length < 90000); assert.match(cheio.mensagens.at(-1).texto, /^resposta 59/);
});

test('responder: o português é revisto antes de sair', async () => {
  const env = ambiente();
  await chamar(env, 'manitinha_responder', { id: ID, acao: 'responder', texto: 'Já falo contigo sobre o teu logo.', motivo: '' });
  assert.equal(env.CRM_DB.d.prepare('SELECT texto FROM manitinha_pedidos').get().texto, 'Já falo com você sobre o seu logo.');
});
