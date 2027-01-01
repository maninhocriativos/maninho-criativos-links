// O aviso do sistema contado por ela: leitura curta, conferencia dos dados e a pergunta da previa. Dados inventados.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

import { conferirRecado, ehLista, lerRecado, textoDoRecado } from '../workers/mcp/manitinha-recados.js';

const ok = (r, dela, nomes) => assert.deepEqual(conferirRecado([r], dela, nomes), [], dela);
const nao = (r, dela, re, nomes) => assert.match(conferirRecado([r], dela, nomes).join('; '), re, dela);

test('os dados do aviso chegam iguais, do jeito que ela escrever', () => {
  const pago = '💰 *Ana Lima pagou* R$ 1.250,00 em 05/01/2027, às 14:30.';
  ok(pago, 'Oba! A Ana pagou os R$ 1.250, caiu dia 5 de janeiro às 14h30.', ['Ana Lima']);
  nao(pago, 'A Ana pagou R$ 1.200,00 dia 05/01 às 14:30', /falta o valor R\$ 1250,00.*R\$ 1200,00 não está/, ['Ana Lima']);
  nao(pago, 'A Ana pagou R$ 1.250,00 dia 06/01 às 14:30', /falta a data 5\/1/, ['Ana Lima']);
  nao(pago, 'A Bia pagou R$ 1.250,00 dia 05/01 às 14:30', /falta o nome Ana Lima/, ['Ana Lima']);
  nao(pago, 'A Ana pagou R$ 1.250,00 dia 05/01, às 14:30, em 3 vezes', /o número 3 não está no aviso/, ['Ana Lima']);
  const post = '📷 O reel já está no ar: https://www.instagram.com/reel/abc123/';
  ok(post, 'Prontinho, seu reel está no ar! https://www.instagram.com/reel/abc123/');
  nao(post, 'Seu reel está no ar!', /falta o link/);
  ok('⏰ *Lia* está há 62 minutos sem resposta.', 'A Lia espera há 62 minutos, tá?', ['Lia']);
  ok('⏰ *Ligar pro contador*\nHoje às 09:00', 'Ei, 9h: hora de ligar pro contador!');
  nao('⏰ *Reunião*\nAmanhã às 09:00', 'A reunião é às 9h', /falta dizer que é amanhã/);
  ok('Faltam 2 fotos do pedido', 'Faltam duas fotos do pedido');
});

test('resultado que o sistema não confirmou nunca vira "deu certo"', () => {
  const r = '📷 Não sei se o reel entrou no ar. Confira no perfil.';
  nao(r, 'Prontinho, seu reel está no ar!', /não deu certo ou não foi confirmado/);
  ok(r, 'Não consegui confirmar se o reel entrou. Dá uma olhadinha no perfil?');
});

function banco() {
  const b = new DatabaseSync(':memory:');
  b.exec("CREATE TABLE clients (name TEXT); CREATE TABLE whatsapp_chats (name TEXT, push_name TEXT, apelido TEXT); CREATE TABLE whatsapp_messages (phone TEXT, timestamp INTEGER, id TEXT, body TEXT, from_me INTEGER, autor TEXT); INSERT INTO clients VALUES ('Ana Lima')");
  return { b, db: { prepare: q => { let v = []; const s = { bind: (...x) => { v = x; return s; }, all: async () => ({ results: b.prepare(q).all(...v) }) }; return s; } } };
}

test('a lista comprida sai inteira do sistema, e dela é só a abertura', async () => {
  const { db } = banco(), lista = `Contas a pagar:\n\n${[1, 2, 3, 4].map(n => `• Conta ${n}, R$ ${n}0,00`).join('\n')}`;
  assert.ok(ehLista(lista));
  const t = await textoDoRecado(db, { tipo: 'recado', recados: [lista] }, 'Tem conta vencendo hoje, olha só:', { esperaSim: false });
  assert.equal(t, `Tem conta vencendo hoje, olha só:\n\n${lista}`);
  await assert.rejects(textoDoRecado(db, { tipo: 'recado', recados: [lista] }, 'Só falta a conta de R$ 99,00', { esperaSim: false }), /R\$ 99,00 não está/);
});

test('com uma prévia esperando o sim, o aviso não faz pergunta', async () => {
  const { db } = banco(), i = { tipo: 'recado', recados: ['*Ana Lima* respondeu: "ok"'] };
  await assert.rejects(textoDoRecado(db, i, 'A Ana respondeu "ok". Quer que eu responda?', { esperaSim: true }), /não faça pergunta/);
  await assert.rejects(textoDoRecado(db, i, 'Chegou resposta: "ok".', { esperaSim: false }), /falta o nome Ana Lima/);
  assert.equal(await textoDoRecado(db, i, 'A Ana respondeu "ok".', { esperaSim: true }), 'A Ana respondeu "ok".');
});

test('a leitura do aviso é curta e traz as últimas frases dela', async () => {
  const { b, db } = banco();
  for (let n = 0; n < 40; n++) b.prepare('INSERT INTO whatsapp_messages VALUES (?, ?, ?, ?, ?, NULL)').run('55', n, `m${n}`, `fala ${n} ${'x'.repeat(900)}`, n % 2);
  const { text } = await lerRecado({ CRM_DB: db }, { phone: '55' }, { tipo: 'recado', recados: ['Reunião marcada'] }, { formato: 'curto', escrita: 'certo', esperaSim: true });
  const l = JSON.parse(text);
  assert.ok(text.length < 9000, `${text.length}`);
  assert.deepEqual(l.avisos_do_sistema, ['Reunião marcada']);
  assert.ok(l.nao_pergunte && l.suas_ultimas_mensagens.length === 5 && !l.lista_que_vai_junto);
});
