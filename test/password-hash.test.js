import test from 'node:test';
import assert from 'node:assert/strict';

import { hashPassword, verifyPassword } from '../functions/api/admin/_auth.js';

// O Cloudflare Workers recusa PBKDF2 acima de 100.000 iterações. Passar desse
// teto derrubou o salvamento de senha em produção (e só lá, porque o runtime
// local aceita), e manteve a tabela de usuários vazia por meses sem ninguém
// perceber. Este teste existe para que isso não volte em silêncio.
const TETO_DO_RUNTIME = 100_000;

test('o hash fica dentro do teto de iterações que o Workers aceita', async () => {
  const codificado = await hashPassword('uma-senha-de-teste-123');
  const [algoritmo, iteracoes] = codificado.split('$');
  assert.equal(algoritmo, 'pbkdf2');
  assert.ok(Number(iteracoes) <= TETO_DO_RUNTIME,
    `${iteracoes} iterações: acima do teto, o runtime lança NotSupportedError`);
  assert.ok(Number(iteracoes) >= 100_000, 'abaixo de 100.000 o hash fica fraco demais');
});

test('a senha certa confere e a errada não', async () => {
  const codificado = await hashPassword('senha-correta-2026');
  assert.equal(await verifyPassword('senha-correta-2026', codificado), true);
  assert.equal(await verifyPassword('senha-errada-2026', codificado), false);
});

test('hash com iterações acima do teto é negado, não quebra', async () => {
  // Formato válido, mas com um número que este runtime recusaria derivar.
  const antigo = `pbkdf2$120000$${'c2FsdHNhbHRzYWx0c2E'}$${'aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g'}`;
  assert.equal(await verifyPassword('qualquer-senha', antigo), false);
});

test('entradas malformadas são negadas sem lançar', async () => {
  for (const valor of ['', 'convite', 'pbkdf2$100000', 'bcrypt$100000$a$b', null, undefined]) {
    assert.equal(await verifyPassword('x', valor), false, `deveria negar: ${valor}`);
  }
});
