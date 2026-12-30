// A revisao do texto dela: corrige o que e certo corrigir e nao mexe no resto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { arrumarPortugues as a, nomeLimpo } from '../workers/mcp/portugues.js';

test('você do começo ao fim, sem dois-pontos dobrado nem palavra repetida', () => {
  assert.equal(a('Toma teu café. Tua agenda tá livre e eu falo contigo.'), 'Toma seu café. Sua agenda tá livre e eu falo com você.');
  assert.equal(a('Pensando em ti, Thi. Isso é pra ti!'), 'Pensando em você, Thi. Isso é pra você!');
  assert.equal(a('📝 *Meu numero::* teste de de novo'), '📝 *Meu numero:* teste de novo');
  assert.equal(a('Tava com o link da Infinite'), 'Estava com o link da InfinitePay');
});

test('não toca em endereço, fala entre aspas, nem em palavra parecida', () => {
  for (const t of ['https://site.com/tua::pagina', 'Ele disse "falo contigo amanhã"', 'A estátua e o ateu, tipo assim', 'me manda pro teu@exemplo.com', 'InfinitePay às 09:00', '•  item\n\nlinha']) assert.equal(a(t), t);
  assert.equal(a(undefined), ''); assert.equal(nomeLimpo('Meu numero: '), 'Meu numero');
});
