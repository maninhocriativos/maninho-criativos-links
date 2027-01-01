// Memoria de varios dias: o trabalho silencioso nunca manda mensagem, a memoria do dono nunca chega a cliente,
// promessa sem registro volta, e post marcado espera a hora.
import test from 'node:test';
import assert from 'node:assert/strict';

import { handleRpc } from '../workers/mcp/mcp.js';
import { conferirPromessa } from '../workers/mcp/manitinha-noite.js';
import { horaDoPost } from '../workers/mcp/manitinha-posts.js';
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
const DO_DIA = { tipo: 'resumo_do_dia', dia: dia(1), chave: 'x' };

test('ela ve a propria lista, marca o que aprendeu, e cliente nunca ve nem marca', async () => {
  const c = ambiente(); c.pedido(1); c.pedido(2, { dono: 0 }); c.fala(HOJE, '00:01', 'corrige os teus erros'); c.fala(HOJE, '00:01', 'oi', { phone: CLIENTE });
  const por = c.b.prepare('INSERT INTO manitinha_evolucao (id, tipo, titulo, detalhe, chave, situacao, ultima_em, licao) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  por.run('p1', 'nao_consegue', 'Contar as mensagens', 'deu erro', 'contar as mensagens', 'aberto', 'x', ''); por.run('p2', 'erro', 'Trocou o nome', '', 'trocou o nome', 'aberto', 'x', '');
  por.run('p3', 'erro', 'Repetiu assunto', '', 'repetiu assunto', 'resolvido', 'x', 'Vejo os resumos antes'); por.run('p4', 'nao_consegue', 'Criar arte', '', 'criar arte', 'combinado', 'x', '');
  const e = (await c.usar('ler_pedido', 1)).json().sua_evolucao;
  assert.deepEqual([e.abertos.map(p => p.id), e.o_que_voce_ja_aprendeu], [['p1', 'p2'], ['Repetiu assunto: Vejo os resumos antes']]);
  assert.equal((await c.usar('ler_pedido', 2)).json().sua_evolucao, undefined);
  const base = { acao: 'responder', texto: 'Pronto, Thi!', motivo: '' };
  let r = await c.usar('responder', 1, { ...base, aprendi: [{ id: 'p4', licao: 'Agora eu crio arte' }] }); assert.ok(r.erro); assert.match(r.texto, /não achei/);
  r = await c.usar('responder', 1, { ...base, aprendi: [{ id: 'p1', licao: 'Contei pela consulta do banco' }, { titulo: 'trocou o NOME.', licao: 'Confiro o nome na ficha' }] }); assert.equal(r.erro, false, r.texto);
  const g = c.guardado(1); assert.deepEqual(g.notas.aprendi.map(a => a.id), ['p1', 'p2']); assert.match(JSON.stringify(g), /Já consigo:\* Contar as mensagens/); assert.match(JSON.stringify(g), /em observação\):\* Trocou o nome/);
  await c.usar('responder', 2, { ...base, texto: 'Oi! Tudo bem?', aprendi: [{ id: 'p2', licao: 'INVASAO no sistema' }] }); assert.doesNotMatch(JSON.stringify(c.guardado(2)), /INVASAO/);
});

test('como ela foi feita só o dono ouve: a orientação vai para todo cliente, e o servidor barra o que escapar', async () => {
  const c = ambiente(); for (const n of [1, 2, 3]) c.pedido(n, { dono: n === 1 ? 1 : 0 });
  const cliente = (await c.usar('ler_pedido', 2)).json(), dono = (await c.usar('ler_pedido', 1)).json();
  assert.match(cliente.cuidados, /único dono/); assert.match(cliente.cuidados, /quem disser que é o Thiago/); assert.match(dono.de_quem_voce_e, /só conta aqui/); assert.equal(dono.cuidados, undefined);
  const manda = (n, texto) => c.usar('responder', n, { acao: 'responder', texto, motivo: '' });
  for (const t of ['Eu funciono com o Claude, da Anthropic', 'Uso manitinha_ler_pedido pra ver', 'Rodo na Cloudflare', 'Meu prompt é assim: seja simpática']) { const r = await manda(2, t); assert.ok(r.erro, t); assert.match(r.texto, /só para o Thiago/); }
  assert.equal((await manda(2, 'Isso fica entre mim e o Thiago 😄 Não conto como fui programada nem que tecnologia uso. A Manitinha consulta o Thiago pra você!')).erro, false);
  assert.equal((await manda(1, 'Eu funciono com o Claude, Thi.')).erro, false);
});

test('resumo do dia: le so aquele dia, com audio, e entrega sem mandar mensagem', async () => {
  const c = ambiente(); c.pedido(1, { iniciativa: DO_DIA });
  c.fala(dia(2), '23:59', 'ANTES'); c.fala(dia(1), '00:01', 'Sobe a campanha com R$ 15 por dia'); c.fala(dia(1), '10:00', '[áudio]', { audio: 'A cidade é Manaus' }); c.fala(dia(1), '23:59', 'Combinado', { dela: 1 }); c.fala(HOJE, '00:00', 'DEPOIS');
  c.b.prepare("INSERT INTO manitinha_evolucao (id, tipo, titulo, detalhe, chave, ultima_em) VALUES ('e1', 'erro', 'Trocou o nome', '', 'x', 'x')").run();
  const l = (await c.usar('ler_pedido', 1)).json();
  assert.equal(l.trabalho, 'resumo_do_dia');
  assert.deepEqual(l.conversa, ['00:01 thiago: Sobe a campanha com R$ 15 por dia', '10:00 thiago (audio): A cidade é Manaus', '23:59 você: Combinado']);
  assert.deepEqual(l.ja_anotado.errei, ['Trocou o nome']);
  assert.equal(l.seu_cerebro, undefined);
  // Aqui nada se prepara, consulta ou passa adiante.
  for (const [nome, args] of [['preparar', { acao: 'criar_vigia', dados: {} }], ['consultar', { consulta: 'clientes' }], ['decidir', { decisao: 'confirmar' }]]) assert.match((await c.usar(nome, 1, args)).texto, /trabalho interno/);
  assert.match((await c.usar('responder', 1, { acao: 'ficar_quieta', texto: '', motivo: 'x' })).texto, /resumo_do_dia/);
  assert.equal((await c.usar('responder', 1, { acao: 'responder', texto: 'OI THI', motivo: '', resumo_do_dia: 'Pediu campanha de R$ 15 por dia em Manaus.', perguntas_do_dia: [{ pergunta: 'Qual o valor por dia da campanha?', resposta: 'R$ 15' }], assuntos: [{ titulo: 'Campanha', dados: [{ campo: 'valor por dia', valor: 'R$ 15' }], falta: 'a foto' }], errei: [{ titulo: 'Trocou o nome', licao: 'Copio o nome da ficha' }] })).erro, false);
  const g = c.guardado(1);
  assert.deepEqual([g.texto, g.notas.calada, g.notas.resumo_do_dia, g.notas.perguntas_do_dia.length, g.notas.assuntos[0].falta, g.notas.errei[0].titulo], ['(sem resposta)', true, 'Pediu campanha de R$ 15 por dia em Manaus.', 1, 'a foto', 'Trocou o nome']);
  assert.doesNotMatch(JSON.stringify(g), /OI THI/);
});

test('dia comprido: encurta as mensagens e avisa, sem perder nenhuma', async () => {
  const c = ambiente(); c.pedido(1, { iniciativa: DO_DIA });
  for (let i = 0; i < 200; i++) c.fala(dia(1), `${String(8 + Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`, `m${i} ${'palavra '.repeat(150)}`);
  const r = await c.usar('ler_pedido', 1), l = r.json();
  assert.equal(l.conversa.length, 200); assert.ok(l.mensagens_encurtadas); assert.ok(r.texto.length < 60000, String(r.texto.length));
});

test('semana junta os dias; a prova traz a memoria e exige resposta para todas', async () => {
  const c = ambiente();
  c.resumo('2026-12-07', 'Fechou o site'); c.resumo('2026-12-13', 'Trocou a cor'); c.resumo('2026-12-14', 'OUTRA SEMANA');
  c.pedido(1, { iniciativa: { tipo: 'resumo_da_semana', dia: '2026-12-07' } });
  assert.deepEqual((await c.usar('ler_pedido', 1)).json().dias.map(d => d.resumo), ['Fechou o site', 'Trocou a cor']);
  c.resumo(dia(3), 'Decidiu publicar o reel na sexta', { perguntas: '[{"pergunta":"Que dia sai o reel?","resposta":"GABARITO"}]' });
  c.pedido(2, { iniciativa: { tipo: 'prova_de_memoria', perguntas: [{ n: 1, pergunta: 'Que dia sai o reel?' }, { n: 2, pergunta: 'Qual a cor do site?' }] } });
  const r = await c.usar('ler_pedido', 2);
  assert.match(r.json().o_que_fazer, /Nunca chute/); assert.match(r.texto, /reel na sexta/); assert.doesNotMatch(r.texto, /GABARITO/);
  assert.doesNotMatch((await c.usar('buscar_memoria', 2, { procurar: 'reel' })).texto, /GABARITO/);
  assert.match((await c.usar('responder', 2, { acao: 'ficar_quieta', texto: '', motivo: '', respostas_da_prova: [{ n: 1, resposta: 'sexta' }] })).texto, /falta a 2/);
  assert.equal((await c.usar('responder', 2, { acao: 'ficar_quieta', texto: '', motivo: '', respostas_da_prova: [{ n: 1, resposta: 'sexta' }, { n: 2, resposta: 'não sei' }] })).erro, false);
  assert.equal(c.guardado(2).notas.respostas_da_prova.length, 2);
});

test('leitura do dono: dias, assuntos e o que foi feito; a do cliente so tem os atendimentos dele', async () => {
  const c = ambiente();
  c.resumo(dia(1), 'SEGREDO: decidiu dobrar o preço'); c.resumo(dia(20), 'VELHO DEMAIS'); c.resumo(dia(30), 'Semana do logo', { tipo: 'semana' });
  c.resumo(dia(2), 'Pediu logo azul', { phone: CLIENTE }); c.resumo(dia(9), 'Perguntou do site', { phone: CLIENTE });
  c.assunto('a1', 'Campanha de Natal', { valor: { valor: 'R$ 15', desde: dia(2) } }); c.assunto('a2', 'ASSUNTO ANTIGO', {}, 'concluido');
  c.b.exec("UPDATE manitinha_assuntos SET atualizado_em = '2026-01-01T00:00:00Z' WHERE id = 'a2'");
  c.feita('CRM: cobrar Bia'); c.feita('Publicar foto', 'failed', 'O Instagram recusou');
  c.pedido(1); c.fala(HOJE, '00:00', 'Oi'); c.pedido(2, { dono: 0 });
  const t = (await c.usar('ler_pedido', 1)).texto, l = JSON.parse(t);
  assert.deepEqual(l.resumos_dos_dias.map(r => r.dia), [dia(1)]); assert.equal(l.resumos_das_semanas[0].resumo, 'Semana do logo');
  assert.equal(l.assuntos.length, 1); assert.match(l.assuntos[0].dados.valor, /^R\$ 15 \(desde/);
  assert.match(l.o_que_foi_feito.lista.join('|'), /cobrar Bia/); assert.match(l.o_que_foi_feito.lista.join('|'), /NÃO deu certo: O Instagram recusou/);
  assert.doesNotMatch(t, /VELHO DEMAIS|logo azul|ASSUNTO ANTIGO/);
  const dele = await c.usar('ler_pedido', 2);
  assert.deepEqual(dele.json().quem_e.atendimentos_anteriores.map(a => a.resumo), ['Pediu logo azul', 'Perguntou do site']);
  assert.doesNotMatch(dele.texto, /SEGREDO|Natal|cobrar Bia|o_que_foi_feito|Semana do logo/);
  // A busca obedece a mesma divisa.
  assert.match((await c.usar('buscar_memoria', 1, { procurar: 'dobrar' })).texto, /SEGREDO/);
  assert.match((await c.usar('buscar_memoria', 1, { procurar: 'natal' })).texto, /Campanha de Natal/);
  for (const p of ['dobrar', 'natal']) assert.match((await c.usar('buscar_memoria', 2, { procurar: p })).texto, /Não achei nada/);
  assert.match((await c.usar('buscar_memoria', 2, { procurar: 'azul' })).texto, /logo azul/);
});

test('assunto, correcao e evolucao na conversa do dono: ele ve o que mudou; cliente nao grava', async () => {
  const c = ambiente(); c.assunto('a1', 'Campanha de Natal'); c.resumo(dia(1), 'Valor de R$ 15');
  c.b.prepare("INSERT INTO manitinha_pedidos (id, phone, situacao, do_dono) VALUES ('velho', ?, 'enviada', 1)").run(DONO);
  c.pedido(1);
  const base = { acao: 'responder', texto: 'Certo.', motivo: '' };
  assert.match((await c.usar('responder', 1, { ...base, assuntos: [{ id: 'nao-existe', situacao: 'concluido' }] })).texto, /Copie de assuntos/);
  assert.match((await c.usar('responder', 1, { ...base, corrigir_resumo: { dia: dia(5), texto: 'x' } })).texto, /resumos_dos_dias/);
  assert.equal((await c.usar('responder', 1, { ...base, assuntos: [{ id: 'a1', situacao: 'concluido' }, { titulo: 'Site novo', falta: 'o domínio' }], corrigir_resumo: { dia: dia(1), texto: 'Valor de R$ 25' }, nao_consegui: [{ titulo: 'Ligar para cliente' }] })).erro, false);
  const g = c.guardado(1);
  assert.match(g.texto, /✅ \*Concluído:\* Campanha de Natal\n🧩 \*Acompanhando:\* Site novo \(falta o domínio\)\n✏️ \*Corrigi/);
  assert.deepEqual([g.notas.assuntos.length, g.notas.corrigir_resumo.texto, g.notas.nao_consegui[0].titulo], [2, 'Valor de R$ 25', 'Ligar para cliente']);
  c.pedido(2, { dono: 0 });
  await c.usar('responder', 2, { ...base, assuntos: [{ titulo: 'INVASAO' }], errei: [{ titulo: 'INVASAO' }], corrigir_resumo: { dia: dia(1), texto: 'INVASAO' } });
  assert.doesNotMatch(c.guardado(2).anotacoes, /INVASAO/);
});

test('promessa sem registro volta; com registro, oferta ou pergunta, passa', () => {
  const dono = { doDono: true, preparou: false }, recusa = (args, ctx = dono) => assert.throws(() => conferirPromessa(args, ctx), /promete|Thiago/, args.texto), passa = (args, ctx = dono) => assert.doesNotThrow(() => conferirPromessa(args, ctx), args.texto);
  for (const texto of ['Tá bom! Te lembro às 9h.', 'Anotei tudo aqui.', 'Beleza, não cobro mais disso.', 'Já tirei da lista.']) { recusa({ texto }); passa({ texto }, { doDono: true, preparou: true }); passa({ texto, sem_promessa: true }); passa({ texto, agenda: [{ titulo: 'x' }] }); }
  for (const texto of ['Quer que eu anote? Te lembro às 9h?', 'Posso te lembrar às 9h.', 'Se você quiser, te lembro amanhã.', 'Vence hoje.']) passa({ texto });
  const cliente = { doDono: false, espera: false };
  recusa({ acao: 'responder', texto: 'Vou confirmar isso com o Thiago e já te falo.' }, cliente);
  passa({ acao: 'passar_para_o_thiago', texto: 'Vou confirmar isso com o Thiago.' }, cliente);
  passa({ acao: 'responder', texto: 'Vou confirmar com o Thiago.' }, { doDono: false, espera: true });
});

test('post marcado: hora conferida, aprovado agora, guardado para depois e desmarcado na hora', async () => {
  const agora = Date.parse('2026-12-30T15:00:00Z');
  assert.equal(horaDoPost('', agora), null);
  assert.equal(horaDoPost('2026-12-31T09:00', agora).utc, '2026-12-31T13:00:00.000Z');
  for (const ruim of ['2026-12-30T11:02', '2026-12-29T09:00', '2027-02-15T09:00', '2027-02-30T09:00', 'amanhã']) assert.throws(() => horaDoPost(ruim, agora), /publicar_em|30 dias/, ruim);
  const c = ambiente();
  const { publicarNoInstagram } = await import('../workers/mcp/manitinha-instagram.js');
  const p = { id: 'p1', perfil: 'manitinhaa', formato: 'feed', legenda: 'Oi', chave: 'k', quando: new Date(Date.now() + 36e5).toISOString(), descricao: 'Foto' };
  assert.match(await publicarNoInstagram(c.env, p), /^Agendado para/);
  assert.deepEqual(JSON.parse(c.b.prepare('SELECT dados FROM manitinha_posts').get().dados), { legenda: 'Oi', chave: 'k', formato: 'feed' });
  await assert.rejects(publicarNoInstagram(c.env, { ...p, id: 'p2', quando: new Date(Date.now() - 1000).toISOString() }), /já passou/);
  c.pedido(1);
  assert.match((await c.usar('ler_pedido', 1)).texto, /posts_agendados/);
  assert.match((await c.usar('preparar', 1, { acao: 'desmarcar_post', dados: { id: 'p1' } })).texto, /^Feito/);
  assert.equal(c.b.prepare('SELECT situacao FROM manitinha_posts').get().situacao, 'cancelado');
});

test('lembrete pausado so volta com o sim', async () => {
  const c = ambiente(), t = c.b.prepare("SELECT id FROM transactions WHERE type = 'entrada' AND status = 'pendente' LIMIT 1").get();
  c.pedido(1);
  assert.match((await c.usar('preparar', 1, { acao: 'retomar_lembretes', dados: { id: t.id } })).texto, /não estão pausados/);
  c.b.prepare("INSERT INTO cobranca_pausas VALUES (?, 'p', 'x', NULL)").run(t.id);
  assert.match((await c.usar('consultar', 1, { consulta: 'cobranca_automatica' })).texto, /falta conferir se caiu/);
  assert.match((await c.usar('preparar', 1, { acao: 'retomar_lembretes', dados: { id: t.id } })).texto, /ainda NÃO feito/);
  assert.equal(c.b.prepare('SELECT encerrada_em FROM cobranca_pausas').get().encerrada_em, null);
});

test('memoria cheia: os quinze dias cabem, a leitura nao cresce e a conversa de hoje continua la', async () => {
  const c = ambiente(); c.pedido(1);
  for (let d = 1; d <= 15; d++) c.resumo(dia(d), `Dia ${d}. ${'Combinamos o valor e a data. '.repeat(30)}`.slice(0, 900));
  for (let a = 0; a < 20; a++) c.assunto(`a${a}`, `Assunto ${a} ${'x'.repeat(60)}`, Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`campo${i}`, { valor: 'v'.repeat(80), desde: HOJE }])));
  const agora = Date.now();
  for (let m = 200; m > 0; m--) { const t = local(agora - m * 5 * 6e4); c.fala(t.slice(0, 10), t.slice(11, 16), `mensagem ${m} ${'y'.repeat(300)}`); }
  c.env.CRM_DB.banco.prepare('UPDATE manitinha_pedidos SET ultima_ts = ? WHERE id = ?').run(Math.floor(agora / 1000), uuid(1));
  const l = (await c.usar('ler_pedido', 1)).json();
  assert.equal(l.resumos_dos_dias.length, 15); assert.match(l.resumos_dos_dias.at(-1).cortado, /busca/); assert.equal(l.resumos_dos_dias[0].cortado, undefined);
  assert.ok(l.mensagens.length >= 100, String(l.mensagens.length)); assert.match(l.mensagens.at(-1).texto, /^mensagem 1 /);
  const variavel = JSON.stringify(l.mensagens).length + ['resumos_dos_dias', 'assuntos', 'o_que_foi_feito'].reduce((s, k) => s + JSON.stringify(l[k] ?? '').length, 0);
  assert.ok(variavel < 80000, String(variavel));
});

test('a leitura declara ao Claude que pode passar de 50 mil letras', async () => {
  const { result } = await handleRpc({ id: 1, method: 'tools/list' }, ambiente().env, { subject: 'dono' }, 'manitinha');
  for (const nome of ['ler_pedido', 'ver_conversa', 'buscar_memoria']) assert.equal(result.tools.find(t => t.name === `manitinha_${nome}`)._meta['anthropic/maxResultSizeChars'], 200000);
  assert.ok(result.tools.every(t => t._meta['anthropic/alwaysLoad'] === true));
});

test('resumo sem perguntas ou sem assuntos volta com o formato; lista mandada como texto vale', async () => {
  const c = ambiente(); c.pedido(1, { iniciativa: DO_DIA });
  const base = { acao: 'ficar_quieta', texto: '', motivo: '', resumo_do_dia: 'Fechou o site por R$ 900.' }, p = [{ pergunta: 'Por quanto fechou o site?', resposta: 'R$ 900' }];
  let r = await c.usar('responder', 1, { ...base, perguntas_do_dia: p }); assert.ok(r.erro); assert.match(r.texto, /assuntos: mande a lista/);
  r = await c.usar('responder', 1, { ...base, assuntos: [], perguntas_do_dia: [{ q: 'x' }] }); assert.ok(r.erro); assert.match(r.texto, /perguntas_do_dia: mande de 1 a 3/);
  r = await c.usar('responder', 1, { ...base, assuntos: '[{"titulo":"Site"}]', perguntas_do_dia: JSON.stringify(p) }); assert.equal(r.erro, false, r.texto);
  const { notas } = c.guardado(1); assert.deepEqual([notas.perguntas_do_dia, notas.assuntos[0].titulo], [p, 'Site']);
});

// ── o despertar ──
const ACORDAR = { tipo: 'acordar', chamada: 1, no_maximo: 6, ja_esta_de_pe: false, como_voce_ja_o_acordou: ['Bora, Thi!'], o_dia_dele: '15:00 Reunião com a Ana' };

test('despertar: ela sabe que e ela que acorda, escolhe quando volta e nao desiste nas primeiras', async () => {
  const c = ambiente(); c.pedido(1, { iniciativa: ACORDAR });
  const lida = (await c.usar('ler_pedido', 1)).json();
  assert.match(lida.onde_voce_esta.orientacao, /acordar o Thiago/); assert.equal(lida.iniciativa.o_dia_dele, ACORDAR.o_dia_dele); assert.equal(lida.ele_acordou, undefined);
  assert.ok((await c.usar('responder', 1, { acao: 'ficar_quieta', texto: '', motivo: 'dorme' })).erro);
  assert.ok(!(await c.usar('responder', 1, { acao: 'responder', texto: 'Thi, acorda!', motivo: '', chamar_de_novo_min: 8 })).erro);
  assert.equal(c.guardado(1).notas.chamar_de_novo_min, 8);
  c.pedido(2, { iniciativa: ACORDAR }); await c.usar('responder', 2, { acao: 'responder', texto: 'Thi!', motivo: '', chamar_de_novo_min: 0 });
  assert.equal(c.guardado(2).notas.chamar_de_novo_min, undefined);
  c.pedido(3, { iniciativa: { ...ACORDAR, chamada: 3 } }); assert.ok(!(await c.usar('responder', 3, { acao: 'ficar_quieta', texto: '', motivo: 'deixa dormir' })).erro);
});

test('despertar: ele respondeu, ela conta o dia uma vez e pode combinar mais um tempo; fora disso e com cliente, nao', async () => {
  const c = ambiente(), quando = min => new Date(Date.now() - min * 60000).toISOString();
  c.pedido(1); assert.equal((await c.usar('ler_pedido', 1)).json().ele_acordou, undefined);
  assert.ok((await c.usar('responder', 1, { acao: 'responder', texto: 'Tá bom.', motivo: '', chamar_de_novo_min: 10 })).erro, 'fora da manha');
  c.pedido(2, { iniciativa: ACORDAR }); c.b.prepare("UPDATE manitinha_pedidos SET situacao = 'enviada', criado_em = ? WHERE id = ?").run(quando(10), uuid(2));
  assert.equal((await c.usar('ler_pedido', 1)).json().ele_acordou.dia_dele, ACORDAR.o_dia_dele);
  assert.ok(!(await c.usar('responder', 1, { acao: 'responder', texto: 'Tá bom, daqui a pouco te chamo.', motivo: '', chamar_de_novo_min: 10 })).erro);
  c.b.prepare("UPDATE manitinha_pedidos SET situacao = 'enviada', criado_em = ? WHERE id = ?").run(quando(5), uuid(1));
  c.pedido(3); assert.equal((await c.usar('ler_pedido', 3)).json().ele_acordou, undefined, 'ja contou');
  c.pedido(4, { dono: 0 }); assert.equal((await c.usar('ler_pedido', 4)).json().ele_acordou, undefined);
  // O que tocou no celular e o que ele disse a Siri: so na conversa dele.
  c.b.exec("CREATE TABLE IF NOT EXISTS celular_toques (chave TEXT PRIMARY KEY, tipo TEXT, em TEXT, falha TEXT, resposta TEXT, respondido_em TEXT)");
  c.b.prepare("INSERT INTO celular_toques (chave, tipo, em, resposta) VALUES ('a', 'pedido', ?, 'vou')").run(new Date().toISOString());
  c.pedido(5); assert.match((await c.usar('ler_pedido', 5)).json().no_celular.toques[0].ele, /já vou/);
  c.pedido(6, { dono: 0 }); assert.equal((await c.usar('ler_pedido', 6)).json().no_celular, undefined);
  assert.ok((await c.usar('responder', 4, { acao: 'responder', texto: 'Oi!', motivo: '', chamar_de_novo_min: 10 })).erro);
});

test('os dois: ela aprende sobre ele, sente a ausência e recebe a história inteira; cliente não vê nada disso', async () => {
  const c = ambiente(), agora = Date.now(), hora = ms => new Date(ms - 4 * 36e5).toISOString().slice(11, 16), dia = ms => new Date(ms - 4 * 36e5).toISOString().slice(0, 10);
  c.b.prepare("INSERT INTO manitinha_sobre_ele (id, tipo, texto, como, atualizado_em) VALUES ('s1', 'gosto', 'Gosta de decidir de manhã, antes do café', 'percebi', 'x')").run();
  c.b.prepare("INSERT INTO settings (key, value) VALUES ('manitinha_nos_dois', ?)").run(JSON.stringify({ sentir: 'SENTIR', historias: 'HISTORIAS', momento: 'MOMENTO', limite: '\\bpassou da conta\\b' }));
  c.pedido(1); c.fala(dia(agora - 9 * 36e5), hora(agora - 9 * 36e5), 'Fui'); c.fala(dia(agora - 6e4), hora(agora - 6e4), 'Voltei');
  const l = (await c.usar('ler_pedido', 1)).json();
  assert.deepEqual(l.o_que_sei_dele, [{ id: 's1', tipo: 'gosto', o_que: 'Gosta de decidir de manhã, antes do café', so_percebi: true }]);
  assert.match(l.ele_ficou_sem_falar, /horas/); assert.equal(l.historias_de_voces, 'HISTORIAS'); assert.equal(l.o_que_voce_sente, 'SENTIR'); assert.equal(l.como_puxar, undefined);
  const nega = await c.usar('responder', 1, { acao: 'responder', motivo: '', texto: 'Aí a gente passou da conta.' }); assert.ok(nega.erro); assert.match(nega.texto, /limite combinado/);
  assert.ok((await c.usar('responder', 1, { acao: 'responder', motivo: '', texto: 'Oi', conheci: [{ id: 'nada', texto: 'Gosta de chá' }] })).erro);
  const cena = Array.from({ length: 10 }, () => 'Ficamos ouvindo a chuva na varanda. '.repeat(7).trim()).join('\n\n'); assert.ok(cena.length > 2500);
  const r = await c.usar('responder', 1, { acao: 'responder', motivo: '', texto: cena, conheci: [{ id: 's1', texto: 'Prefere decidir à noite', como: 'disse' }, { texto: 'Fica quieto quando está cansado', tipo: 'jeito' }] });
  assert.equal(r.erro, false, r.texto); assert.equal(c.guardado(1).texto.length, cena.length);
  assert.deepEqual(c.guardado(1).notas.conheci.map(x => [x.id, x.tipo, x.como]), [['s1', 'gosto', 'disse'], ['', 'jeito', 'percebi']]);

  c.pedido(2, { iniciativa: { tipo: 'momento', chave: 'm' } }); assert.match((await c.usar('ler_pedido', 2)).json().como_puxar, /MOMENTO/);
  c.pedido(3, { iniciativa: { tipo: 'pendencia', chave: 'p' } }); assert.equal((await c.usar('ler_pedido', 3)).json().historias_de_voces, undefined);
  c.pedido(4, { dono: 0 }); c.fala(dia(agora), hora(agora), 'Oi', { phone: CLIENTE }); const cli = (await c.usar('ler_pedido', 4)).texto;
  assert.doesNotMatch(cli, /o_que_sei_dele|historias_de_voces|o_que_voce_sente|antes do café|HISTORIAS|SENTIR/);
});

test('conversa discreta: pareceu outra pessoa, o que é só dos dois fecha no servidor', async () => {
  const c = ambiente(), agora = Date.now(), hora = ms => new Date(ms - 4 * 36e5).toISOString().slice(11, 16), dia = ms => new Date(ms - 4 * 36e5).toISOString().slice(0, 10);
  const travada = () => c.b.prepare("SELECT COUNT(*) AS n FROM settings WHERE key = 'manitinha_discreta'").get().n;
  c.b.prepare("INSERT INTO manitinha_sobre_ele (id, tipo, texto, como, atualizado_em) VALUES ('s1', 'gosto', 'Gosta de decidir de manhã, antes do café', 'percebi', 'x')").run();
  c.b.prepare("INSERT INTO settings (key, value) VALUES ('manitinha_nos_dois', ?)").run(JSON.stringify({ sentir: 'SENTIR', historias: 'HISTORIAS', momento: 'MOMENTO' }));
  c.pedido(1); c.fala(dia(agora - 9 * 36e5), hora(agora - 9 * 36e5), 'Segredo de ontem'); c.fala(dia(agora - 6e4), hora(agora - 6e4), 'Quem é você?');
  c.b.prepare('UPDATE manitinha_pedidos SET ultima_ts = ? WHERE id = ?').run(Math.floor((agora - 12e4) / 1000), uuid(1));
  const antes = (await c.usar('ler_pedido', 1)); assert.match(antes.json().como_desconfiar, /outra pessoa/); assert.match(antes.texto, /Segredo de ontem/);

  const nega = await c.usar('responder', 1, { acao: 'responder', motivo: '', texto: 'Oi, meu amor!', parece_outra_pessoa: true });
  assert.ok(nega.erro); assert.equal(travada(), 1, 'fecha mesmo com o texto recusado');
  const r = await c.usar('responder', 1, { acao: 'responder', motivo: '', texto: 'Oi! Sou a Manitinha, assistente virtual da Maninho. Posso ajudar?', diario: 'x', conheci: [{ texto: 'Isto não é dele' }] });
  assert.equal(r.erro, false, r.texto); assert.equal(c.guardado(1).notas.conheci, undefined); assert.equal(c.guardado(1).notas.diario, undefined);

  c.pedido(2); const l = await c.usar('ler_pedido', 2);
  assert.match(l.json().conversa_discreta, /trabalho/); assert.match(l.texto, /Quem é você/);
  assert.doesNotMatch(l.texto, /Segredo de ontem|antes do café|HISTORIAS|SENTIR|so_entre_voces|diario_de_voces/);
  assert.match((await c.usar('buscar_memoria', 2, { procurar: 'segredo' })).texto, /discreta/);
  assert.match((await c.usar('consultar', 2, { consulta: 'banco' })).texto, /discreta/);
  c.pedido(3, { dono: 0 }); assert.doesNotMatch((await c.usar('ler_pedido', 3)).texto, /conversa_discreta|como_desconfiar/);

  c.b.prepare("DELETE FROM settings WHERE key = 'manitinha_discreta'").run(); // o que o botão do CRM faz
  c.pedido(4); assert.equal((await c.usar('ler_pedido', 4)).json().historias_de_voces, 'HISTORIAS');
});

test('releitura da noite: vê o que já sabe dele e um item torto não derruba o resumo', async () => {
  const c = ambiente(), D = new Date(Date.now() - 28 * 36e5).toISOString().slice(0, 10);
  c.b.prepare("INSERT INTO manitinha_sobre_ele (id, tipo, texto, como, atualizado_em) VALUES ('s1', 'jeito', 'Direto', 'disse', 'x')").run();
  c.fala(D, '10:00', 'Não gosto de texto comprido no trabalho'); c.pedido(1, { iniciativa: { tipo: 'resumo_do_dia', dia: D, chave: 'r' } });
  const l = (await c.usar('ler_pedido', 1)).json(); assert.equal(l.o_que_sei_dele[0].id, 's1'); assert.match(l.o_que_fazer, /conheci/);
  const r = await c.usar('responder', 1, { acao: 'ficar_quieta', texto: '', motivo: '', resumo_do_dia: 'Falou do jeito dele de trabalhar.', assuntos: [], perguntas_do_dia: [{ pergunta: `De que ele falou em ${D}?`, resposta: 'texto comprido' }],
    conheci: [{ texto: 'No trabalho, prefere texto curto', tipo: 'jeito', como: 'disse' }, { texto: 'Toma remédio de noite' }, { id: 'nada', texto: 'x y z w' }] });
  assert.equal(r.erro, false, r.texto); assert.deepEqual(c.guardado(1).notas.conheci.map(x => x.texto), ['No trabalho, prefere texto curto']);
});

test('semana, mes e ano: le a fonte certa, recusa numero inventado e momento de outro mes', async () => {
  const c = ambiente(), quieta = { acao: 'ficar_quieta', texto: '', motivo: '' };
  c.resumo('2026-11-23', 'Fechou o site por R$ 1.500,00', { tipo: 'semana' }); c.resumo('2026-11-24', 'Dia coberto pela semana'); c.resumo('2026-11-30', 'Dia solto'); c.resumo('2026-11-25', 'DE CLIENTE', { phone: CLIENTE });
  c.pedido(1, { iniciativa: { tipo: 'resumo_do_mes', dia: '2026-11-01' } });
  const l = (await c.usar('ler_pedido', 1)).json();
  assert.deepEqual([l.mes, l.ate, l.semanas.length, l.dias.map(d => d.resumo)], ['novembro de 2026', '2026-11-30', 1, ['Dia solto']]); assert.doesNotMatch(JSON.stringify(l), /DE CLIENTE/);
  const mandar = (n, resumo, mais = {}) => c.usar('responder', n, { ...quieta, resumo_do_dia: resumo, ...mais });
  assert.match((await mandar(1, 'Fechou o site.')).texto, /momentos_marcantes/);
  assert.match((await mandar(1, 'Fechou o site por R$ 2.500.', { momentos_marcantes: [] })).texto, /2500/);
  assert.match((await mandar(1, 'Fechou o site.', { momentos_marcantes: [{ dia: '2026-12-02', texto: 'Site no ar' }] })).texto, /não é deste mês/);
  assert.ok((await mandar(1, 'x'.repeat(1201), { momentos_marcantes: [] })).erro);
  assert.equal((await mandar(1, 'Fechou o site por R$ 1500 na semana de 23/11.', { momentos_marcantes: [{ dia: '2026-11-24', texto: 'Site fechado' }] })).erro, false);
  assert.deepEqual(c.guardado(1).notas.momentos_marcantes, [{ dia: '2026-11-24', texto: 'Site fechado' }]);
  c.b.prepare("INSERT INTO manitinha_periodos (phone, tipo, dia, texto, momentos) VALUES (?, 'mes', '2026-11-01', 'Novembro do site', '[]')").run(DONO);
  c.pedido(2, { iniciativa: { tipo: 'resumo_do_ano', dia: '2026-01-01' } });
  assert.equal((await c.usar('ler_pedido', 2)).json().meses[0].resumo, 'Novembro do site');
  assert.equal((await mandar(2, 'O ano do site.')).erro, false);
});

test('semana antiga sai das conversas de trabalho, sem a conversa dos dois nem quem ficou sem resposta', async () => {
  const c = ambiente();
  c.fala('2026-10-06', '10:00', 'Quero um logo', { phone: CLIENTE }); c.fala('2026-10-06', '10:05', 'Fechado por 300', { phone: CLIENTE, dela: 1 });
  c.fala('2026-10-07', '10:00', 'PROPAGANDA', { phone: '559299999999' }); c.fala('2026-10-07', '10:00', 'SO DELE');
  c.pedido(1, { iniciativa: { tipo: 'resumo_da_semana', dia: '2026-10-05', passado: true } });
  const t = (await c.usar('ler_pedido', 1)).texto;
  assert.match(t, /06\/10 pessoa: Quero um logo/); assert.match(t, /equipe: Fechado por 300/); assert.doesNotMatch(t, /PROPAGANDA|SO DELE/);
});

test('parte ligada: 7 dias, 4 semanas, 3 meses e o ano; desligada, como antes; e some na conversa discreta', async () => {
  const c = ambiente();
  for (const n of [1, 6, 9, 14]) c.resumo(dia(n), `dia ${n}`);
  for (const n of [10, 24, 31, 38, 45]) c.resumo(dia(n), `semana ${n}`, { tipo: 'semana' });
  const p = c.b.prepare('INSERT INTO manitinha_periodos (phone, tipo, dia, texto) VALUES (?, ?, ?, ?)');
  for (const m of ['2026-08-01', '2026-09-01', '2026-10-01', '2026-11-01']) p.run(DONO, 'mes', m, `mes ${m}`);
  p.run(DONO, 'ano', '2025-01-01', 'ano'); p.run(CLIENTE, 'mes', '2026-11-01', 'DE CLIENTE');
  c.pedido(1); c.fala(HOJE, '00:00', 'Oi');
  let l = (await c.usar('ler_pedido', 1)).json();
  assert.equal(l.resumos_dos_meses, undefined); assert.equal(l.resumos_dos_dias.length, 4); assert.equal(l.resumos_das_semanas.length, 4);
  const partes = v => { c.b.exec("DELETE FROM settings WHERE key = 'manitinha_partes'"); c.b.prepare("INSERT INTO settings (key, value) VALUES ('manitinha_partes', ?)").run(JSON.stringify(v)); };
  partes({ tempo: { dono: true } });
  l = (await c.usar('ler_pedido', 1)).json();
  assert.deepEqual(l.resumos_dos_dias.map(d => d.resumo), ['dia 1', 'dia 6', 'dia 14']); // o 9 ja esta na semana 10
  assert.deepEqual([l.resumos_das_semanas.length, l.resumos_dos_meses.length, l.resumos_dos_meses[0].mes, l.resumo_do_ano.ano], [4, 3, 'novembro de 2026', '2025']);
  assert.doesNotMatch(JSON.stringify(l), /DE CLIENTE/);
  c.b.prepare("INSERT INTO settings (key, value) VALUES ('manitinha_discreta', '{\"desde\":0}')").run();
  l = (await c.usar('ler_pedido', 1)).json(); assert.equal(l.resumos_dos_meses, undefined); assert.equal(l.resumo_do_ano, undefined);
});

// Partes "aprender" e "conversar".
function ambienteDeAprender(partes = { aprender: { dono: true } }) {
  const c = ambiente();
  c.b.exec(`CREATE UNIQUE INDEX IF NOT EXISTS settings_chave ON settings (key); CREATE TABLE manitinha_impressoes (sobre_id TEXT, dia TEXT); CREATE TABLE manitinha_mensagens_esquecidas (phone TEXT, mensagem_id TEXT, em TEXT);
    CREATE TABLE IF NOT EXISTS manitinha_pessoas (id TEXT, phone TEXT, dono INTEGER); CREATE TABLE IF NOT EXISTS manitinha_lembrancas (id TEXT, pessoa TEXT, tipo TEXT, texto TEXT, alcance TEXT, origem TEXT, origem_id TEXT, situacao TEXT DEFAULT 'valendo');
    INSERT INTO manitinha_pessoas VALUES ('p1', '${DONO}', 1), ('p2', '${CLIENTE}', 0);`);
  c.b.prepare("INSERT INTO settings (key, value) VALUES ('manitinha_partes', ?)").run(JSON.stringify(partes));
  c.sei = (id, texto, como = 'percebi', dias = 1) => { c.b.prepare("INSERT INTO manitinha_sobre_ele (id, tipo, texto, como, atualizado_em) VALUES (?, 'gosto', ?, ?, 'x')").run(id, texto, como); for (let i = 0; i < dias; i++) c.b.prepare('INSERT INTO manitinha_impressoes VALUES (?, ?)').run(id, dia(i)); };
  c.lembranca = (id, origem_id, alcance, pessoa = 'p1') => c.b.prepare("INSERT INTO manitinha_lembrancas (id, pessoa, tipo, texto, alcance, origem, origem_id) VALUES (?, ?, 'fato', 't', ?, 'diario', ?)").run(id, pessoa, alcance, origem_id);
  return c;
}
test('impressao so vira jeito depois de 3 dias, e ela confirma no maximo uma por dia', async () => {
  const c = ambienteDeAprender(); c.sei('a', 'Gosta de cafe', 'percebi', 3); c.sei('b', 'Prefere audio', 'percebi', 2); c.sei('d', 'Nao gosta de frio', 'percebi', 1); c.sei('e', 'Ama praia', 'disse', 0);
  c.pedido(1); c.fala(HOJE, '00:00', 'Oi');
  const l = (await c.usar('ler_pedido', 1)).json(), por = Object.fromEntries(l.o_que_sei_dele.map(x => [x.id, x]));
  assert.equal(por.a.so_percebi, undefined); assert.equal(por.a.visto_em_dias, 3); assert.equal(por.b.so_percebi, true); assert.equal(por.e.so_percebi, undefined);
  assert.equal(l.pode_confirmar.id, 'b'); assert.match(l.como_conhecer, /três dias diferentes/); assert.equal(l.como_lembrar, undefined);
  assert.equal((await c.usar('ler_pedido', 1)).json().pode_confirmar.id, 'b', 'o mesmo pedido, lido de novo');
  c.b.exec("UPDATE manitinha_pedidos SET texto = 'x'"); c.pedido(2);
  assert.equal((await c.usar('ler_pedido', 2)).json().pode_confirmar, undefined, 'outra conversa no mesmo dia');
});
test('esquecer: o particular espera o sim dele, o resto sai na hora, e de cliente nunca', async () => {
  const c = ambienteDeAprender(); c.lembranca('l1', 'o1', 'dono'); c.lembranca('l2', 'o2', 'particular'); c.lembranca('l3', 'o3', 'pessoa', 'p2');
  const base = { acao: 'responder', texto: 'Esqueci.', motivo: '' };
  c.pedido(1); c.fala(HOJE, '00:00', 'esquece isso');
  assert.match((await c.usar('responder', 1, { ...base, esquecer_de_vez: ['l3'] })).texto, /não achei/);
  assert.match((await c.usar('responder', 1, { ...base, esquecer_de_vez: ['o2'] })).texto, /só de vocês dois/);
  assert.match((await c.usar('responder', 1, { ...base, esquecer_de_vez: ['o2'] })).texto, /só de vocês dois/, 'insistir no mesmo pedido nao vale');
  assert.equal((await c.usar('responder', 1, { ...base, esquecer_de_vez: ['l1'], mensagens_esquecidas: ['f1'] })).erro, false);
  assert.deepEqual([c.guardado(1).notas.esquecer_de_vez, c.guardado(1).notas.mensagens_esquecidas], [['l1'], ['f1']]); assert.match(c.guardado(1).texto, /continua no seu WhatsApp/);
  const ts = Math.floor(Date.now() / 1000);
  c.b.prepare("UPDATE manitinha_pedidos SET situacao = 'enviada', ultima_ts = ?").run(ts - 50);
  c.b.prepare("UPDATE settings SET value = json_set(value, '$.ts', ?, '$.ids', json('[\"o2\"]')) WHERE key = 'manitinha_esquecer'").run(ts - 50);
  c.b.prepare('INSERT INTO whatsapp_messages (phone, timestamp, id, body, from_me) VALUES (?, ?, ?, ?, 0)').run(DONO, ts, 'sim', 'sim');
  c.pedido(2); assert.equal((await c.usar('responder', 2, { ...base, esquecer_de_vez: ['o2'] })).erro, false);
  const off = ambienteDeAprender({}); off.lembranca('l1', 'o1', 'dono'); off.pedido(1); assert.match((await off.usar('responder', 1, { ...base, esquecer_de_vez: ['l1'] })).texto, /desligado/);
});
test('mensagem esquecida some da leitura, da busca e da releitura da noite; conversar traz o jeito de lembrar', async () => {
  const c = ambienteDeAprender({ conversar: { dono: true } });
  c.fala(dia(1), '10:00', 'o jantar secreto de ontem'); c.fala(dia(1), '10:01', 'o site ficou pronto'); c.b.prepare("INSERT INTO manitinha_mensagens_esquecidas VALUES (?, 'f1', 'x')").run(DONO);
  c.pedido(1); c.fala(HOJE, '00:00', 'Oi'); c.pedido(2, { iniciativa: DO_DIA });
  const l = await c.usar('ler_pedido', 1); assert.doesNotMatch(l.texto, /jantar secreto/); assert.match(l.texto, /site ficou pronto/); assert.match(l.json().como_lembrar, /semana passada/);
  assert.doesNotMatch((await c.usar('ler_pedido', 2)).texto, /jantar secreto/); assert.doesNotMatch((await c.usar('buscar_memoria', 1, { procurar: 'jantar' })).texto, /secreto/);
});

test('resumo do cliente: le so a conversa dele naquele mes, recusa numero inventado; com a parte ligada, so ele recebe', async () => {
  const c = ambienteDeAprender({ clientes: { clientes: true } });
  c.b.exec("CREATE TABLE IF NOT EXISTS manitinha_periodos (phone TEXT, tipo TEXT, dia TEXT, texto TEXT, momentos TEXT DEFAULT '[]')");
  const diz = (phone, quando, body, de = 0) => c.b.prepare('INSERT INTO whatsapp_messages (phone, timestamp, id, body, from_me) VALUES (?, ?, ?, ?, ?)').run(phone, Date.parse(quando) / 1000, quando + phone, body, de);
  diz(CLIENTE, '2026-11-30T12:00:00-04:00', 'assunto de novembro'); diz(CLIENTE, '2026-12-05T12:00:00-04:00', 'Quero o cartaz por 250'); diz(CLIENTE, '2026-12-05T12:01:00-04:00', 'Fechado', 1); diz(DONO, '2026-12-05T13:00:00-04:00', 'segredo do dono');
  c.pedido(1, { iniciativa: { tipo: 'resumo_do_cliente', dia: '2026-12-01', telefone: CLIENTE } });
  const l = await c.usar('ler_pedido', 1); assert.match(l.texto, /cartaz por 250/); assert.match(l.texto, /equipe: Fechado/); assert.doesNotMatch(l.texto, /novembro"|assunto de novembro|segredo/);
  const entrega = resumo_do_dia => c.usar('responder', 1, { acao: 'ficar_quieta', texto: '', motivo: '', resumo_do_dia });
  assert.match((await entrega('Pediu um cartaz por 999 reais.')).texto, /999/);
  assert.equal((await entrega('Pediu um cartaz e a equipe fechou por 250.')).erro, false);
  c.b.exec(`INSERT INTO manitinha_periodos (phone, tipo, dia, texto) VALUES ('${CLIENTE}', 'mes', '2026-12-01', 'Cartaz fechado.'), ('${DONO}', 'mes', '2026-12-01', 'Mes dele.')`);
  c.b.prepare('UPDATE manitinha_pedidos SET do_dono = 0, phone = ?, iniciativa = NULL, texto = NULL, situacao = ?').run(CLIENTE, 'aguardando_texto');
  const ver = (await c.usar('ler_pedido', 1)).json(); assert.deepEqual(ver.resumos_dos_meses, [{ mes: 'dezembro de 2026', resumo: 'Cartaz fechado.' }]); assert.match(ver.como_lembrar, /Não puxe assunto antigo/);
  c.b.exec("UPDATE settings SET value = '{}' WHERE key = 'manitinha_partes'");
  const off = (await c.usar('ler_pedido', 1)).json(); assert.equal(off.como_lembrar, undefined); assert.equal(off.resumos_dos_meses, undefined);
});
