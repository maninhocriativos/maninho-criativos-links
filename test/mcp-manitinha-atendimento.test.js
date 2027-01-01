// O que ela aprende com clientes: base separada, nada do dono, nada de nome ou dado, e nunca vira mensagem.
import test from 'node:test';
import assert from 'node:assert/strict';

import { handleRpc } from '../workers/mcp/mcp.js';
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
const TRABALHO = { tipo: 'aprender_com_cliente', chave: 'x', telefone: CLIENTE, de: 0, ate: Math.floor(Date.now() / 1000) + 60 };
const LICAO = { tipo: 'entender', quando: 'O cliente manda só um print, sem escrever nada', licao: 'Ligar o print ao assunto e perguntar em uma frase o que ele precisa' };
const VAZIO = { acao: 'ficar_quieta', texto: '', motivo: '' };
function comAtendimento() {
  const c = ambiente();
  c.b.exec("CREATE TABLE manitinha_atendimento (id TEXT PRIMARY KEY, tipo TEXT, quando TEXT, licao TEXT, vezes INTEGER DEFAULT 1, ligada INTEGER DEFAULT 1, phone TEXT, atualizado_em TEXT)");
  c.b.prepare("INSERT OR REPLACE INTO whatsapp_chats (phone, name, last_ts) VALUES (?, 'Ana', 1)").run(CLIENTE);
  c.guarda = (id, quando, licao, x = {}) => c.b.prepare('INSERT INTO manitinha_atendimento (id, tipo, quando, licao, vezes, ligada, phone, atualizado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, x.tipo || 'entender', quando, licao, x.vezes || 1, x.ligada ?? 1, x.phone || '559290000077', 'x');
  return c;
}

test('aprender: le só aquela conversa, e nada da memória do dono aparece', async () => {
  const c = comAtendimento(); c.pedido(1, { iniciativa: TRABALHO });
  c.fala(dia(1), '10:00', 'SEGREDO DO DONO'); c.resumo(dia(1), 'RESUMO DO DONO'); c.assunto('a', 'ASSUNTO DO DONO');
  c.fala(dia(1), '11:00', 'Meu site caiu', { phone: CLIENTE }); c.fala(dia(1), '11:01', '[áudio]', { phone: CLIENTE, audio: 'consegue ver pra mim' }); c.fala(dia(1), '11:05', 'Já subiu', { phone: CLIENTE, dela: 1 });
  c.guarda('l1', LICAO.quando, LICAO.licao);
  const r = await c.usar('ler_pedido', 1), l = r.json();
  assert.equal(l.trabalho, 'aprender_com_cliente'); assert.doesNotMatch(r.texto, /DO DONO/);
  assert.deepEqual(l.conversa.map(m => [m.de, m.conteudo || m.texto]), [['cliente', 'Meu site caiu'], ['cliente', 'consegue ver pra mim'], ['equipe', 'Já subiu']]);
  assert.equal(l.ja_aprendi[0].id, 'l1');
  for (const [nome, args] of [['buscar_memoria', { procurar: 'segredo' }], ['consultar', { consulta: 'clientes' }], ['preparar', { acao: 'aprender', dados: {} }]]) assert.equal((await c.usar(nome, 1, args)).erro, true, nome);
});

test('aprender: exige a lista, tira o que tem nome, dado, promessa ou ordem, e nunca vira mensagem', async () => {
  const c = comAtendimento(); c.pedido(1, { iniciativa: TRABALHO });
  assert.match((await c.usar('responder', 1, VAZIO)).texto, /licoes_de_atendimento/);
  const r = await c.usar('responder', 1, { ...VAZIO, texto: 'OI CLIENTE', licoes_de_atendimento: [LICAO, { ...LICAO, quando: 'A Ana pergunta do prazo' }, { ...LICAO, licao: 'Dar desconto na hora' }, { ...LICAO, licao: 'Mandar a chave nova para pagar' }, { ...LICAO, licao: 'Dizer que é humana, sim' }] });
  assert.match(r.texto, /Ficaram de fora 4/);
  const g = c.guardado(1); assert.equal(g.texto, '(sem resposta)'); assert.deepEqual(g.notas.licoes_de_atendimento.map(x => x.licao), [LICAO.licao]);
  const vazia = comAtendimento(); vazia.pedido(1, { iniciativa: TRABALHO });
  assert.equal((await vazia.usar('responder', 1, { ...VAZIO, licoes_de_atendimento: '[]' })).erro, false);
});

test('na conversa de outro cliente: chega a lição que combina, sem origem; desligada e ruim não; o dono não recebe', async () => {
  const c = comAtendimento(); c.pedido(1, { dono: 0 }); c.pedido(2);
  c.fala(HOJE, '00:01', 'quanto tempo leva a hospedagem do site?', { phone: CLIENTE }); c.fala(HOJE, '00:01', 'oi');
  c.guarda('l1', 'Perguntam de cardápio', 'Perguntar se é impresso ou digital', { vezes: 9 }); c.guarda('l2', 'Perguntam da hospedagem do site', 'Explicar que a equipe cuida disso'); c.guarda('l3', 'Desligada', 'NAO PODE SAIR', { ligada: 0 }); c.guarda('l4', 'Pedem preço', 'Dar desconto sem perguntar'); 
  const r = await c.usar('ler_pedido', 1), l = r.json();
  assert.deepEqual(l.experiencia_de_atendimento.licoes, [{ quando: 'Perguntam da hospedagem do site', faca: 'Explicar que a equipe cuida disso' }, { quando: 'Perguntam de cardápio', faca: 'Perguntar se é impresso ou digital' }]);
  assert.match(l.como_entender, /sem roteiro/); assert.doesNotMatch(r.texto, /NAO PODE SAIR|559290000077/);
  assert.equal((await c.usar('ler_pedido', 2)).json().experiencia_de_atendimento, undefined);
});

test('quem já fala com a equipe não é contato novo; contato novo ainda pode ser perguntado', async () => {
  for (const [equipe, erro] of [[1, true], [0, false]]) {
    const c = comAtendimento(); c.pedido(1, { dono: 0 }); if (equipe) c.fala(dia(3), '10:00', 'Segue a arte', { phone: CLIENTE, dela: 1 }); c.fala(HOJE, '00:01', 'oi', { phone: CLIENTE });
    assert.equal(Boolean((await c.usar('ler_pedido', 1)).json().quem_e.ja_conhecida), erro);
    const r = await c.usar('responder', 1, { acao: 'responder', texto: 'Oi! Qual é o seu nome?', motivo: '' }); assert.equal(/salva como "Ana"/.test(r.texto), erro, r.texto);
  }
});

test('falha anterior: ela sabe que a pessoa ficou sem resposta, e não diz que o dono já foi avisado do assunto', async () => {
  const c = comAtendimento(); c.pedido(1, { dono: 0 }); c.fala(HOJE, '00:01', 'alô?', { phone: CLIENTE });
  c.b.prepare("INSERT INTO manitinha_conversas (phone, esperando_dono, motivo) VALUES (?, 1, 'Não consegui responder: x')").run(CLIENTE);
  const l = (await c.usar('ler_pedido', 1)).json(); assert.ok(l.ficou_sem_resposta); assert.equal(l.ja_passou_para_o_thiago, undefined);
});

test('dono: pendência já respondida vem marcada, e erro sem lição volta', async () => {
  const c = comAtendimento(); c.pedido(1); c.fala(HOJE, '00:01', 'oi');
  c.b.prepare("INSERT INTO secretaria_itens (id, titulo, situacao, phone, depende_de, criado_em) VALUES ('p1', 'Ver o site', 'aberto', ?, 'thiago', ?)").run(CLIENTE, `${dia(2)}T12:00:00Z`);
  c.fala(dia(1), '21:26', 'Resolvido!', { phone: CLIENTE, dela: 1 });
  assert.equal((await c.usar('ler_pedido', 1)).json().pendencias[0].equipe_ja_escreveu_depois, true);
  const fala = { acao: 'responder', texto: 'Desculpa, Thi.', motivo: '' };
  assert.match((await c.usar('responder', 1, { ...fala, errei: [{ titulo: 'Troquei um nome' }] })).texto, /falta licao/);
  assert.equal((await c.usar('responder', 1, { ...fala, errei: [{ titulo: 'Troquei um nome', licao: 'Copio o nome da ficha' }] })).erro, false);
});
