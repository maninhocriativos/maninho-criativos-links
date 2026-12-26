// Criptografia dos segredos e verificação de assinatura do webhook.

import test from 'node:test';
import assert from 'node:assert/strict';

import { cifrar, decifrar, chaveDisponivel, contextoAad, igualSeguro, valorAleatorio, versaoAtual } from '../hub/functions/api/_cripto.js';
import { assinaturaConfere } from '../hub/functions/api/_meta.js';
import { chaveDeTeste } from './helpers/hub-ambiente.mjs';

const contexto = { escopo: 'authorization_token', ambiente: 'teste', registro: 'autorizacao:1', app: '111', empresa: 1 };

test('cifra e decifra com o mesmo contexto', async () => {
  const env = { HUB_ENCRYPTION_KEY: chaveDeTeste() };
  const guardado = await cifrar(env, 'token-secreto-da-meta', contexto);
  assert.equal(guardado.versao_chave, 1);
  assert.notEqual(guardado.cifra, 'token-secreto-da-meta');
  assert.equal(await decifrar(env, guardado, contexto), 'token-secreto-da-meta');
});

test('cada gravacao usa um IV diferente', async () => {
  const env = { HUB_ENCRYPTION_KEY: chaveDeTeste() };
  const a = await cifrar(env, 'mesmo-valor', contexto);
  const b = await cifrar(env, 'mesmo-valor', contexto);
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.cifra, b.cifra);
});

test('token de uma empresa nao abre no contexto de outra', async () => {
  const env = { HUB_ENCRYPTION_KEY: chaveDeTeste() };
  const guardado = await cifrar(env, 'token-da-empresa-A', contexto);
  // Mesma cifra, empresa trocada: o AAD muda e o GCM recusa.
  const alvo = { ...guardado, aad: '' };
  await assert.rejects(
    () => decifrar(env, alvo, { ...contexto, empresa: 2 }),
    erro => erro.status === 409,
  );
});

test('aad divergente e recusado antes mesmo de tentar decifrar', async () => {
  const env = { HUB_ENCRYPTION_KEY: chaveDeTeste() };
  const guardado = await cifrar(env, 'valor', contexto);
  await assert.rejects(
    () => decifrar(env, guardado, { ...contexto, registro: 'autorizacao:999' }),
    erro => erro.status === 409,
  );
});

test('sem chave mestra a gravacao e bloqueada, nao silenciosa', async () => {
  assert.equal(chaveDisponivel({}), false);
  assert.equal(versaoAtual({}), 0);
  await assert.rejects(() => cifrar({}, 'valor', contexto), erro => erro.status === 503);
});

test('chave de tamanho errado nao e aceita', async () => {
  const env = { HUB_ENCRYPTION_KEY: Buffer.from('curta demais').toString('base64') };
  assert.equal(chaveDisponivel(env), false);
  await assert.rejects(() => cifrar(env, 'valor', contexto), erro => erro.status === 503);
});

test('rotacao: grava na maior versao e le na versao do registro', async () => {
  const antigo = { HUB_ENCRYPTION_KEY: chaveDeTeste(3) };
  const guardadoV1 = await cifrar(antigo, 'valor-antigo', contexto);

  const novo = { HUB_ENCRYPTION_KEY: chaveDeTeste(3), HUB_ENCRYPTION_KEY_V2: chaveDeTeste(11) };
  assert.equal(versaoAtual(novo), 2);
  const guardadoV2 = await cifrar(novo, 'valor-novo', contexto);
  assert.equal(guardadoV2.versao_chave, 2);

  // O registro antigo continua legível pela chave 1.
  assert.equal(await decifrar(novo, guardadoV1, contexto), 'valor-antigo');
  assert.equal(await decifrar(novo, guardadoV2, contexto), 'valor-novo');
});

test('o app secret nunca serve de chave mestra', async () => {
  // Chave ausente mesmo havendo App Secret no ambiente: são coisas separadas.
  const env = { META_APP_SECRET: 'segredo-do-app-da-meta-123456' };
  assert.equal(chaveDisponivel(env), false);
});

test('contexto autenticado tem ordem fixa', () => {
  assert.equal(
    contextoAad({ empresa: 1, app: '111', registro: 'r', ambiente: 'teste', escopo: 'e' }),
    'escopo=e|ambiente=teste|registro=r|app=111|empresa=1',
  );
  assert.equal(contextoAad({}), 'escopo=|ambiente=|registro=|app=|empresa=');
});

test('comparacao segura nao aceita vazio', async () => {
  assert.equal(await igualSeguro('abc', 'abc'), true);
  assert.equal(await igualSeguro('abc', 'abd'), false);
  assert.equal(await igualSeguro('', ''), false);
  assert.equal(await igualSeguro(null, undefined), false);
});

test('valor aleatorio e opaco e de tamanho util', () => {
  const a = valorAleatorio(32);
  const b = valorAleatorio(32);
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z0-9_-]{40,}$/);
});

// ── Assinatura do webhook ──

async function assinaturaDe(segredo, texto) {
  const chave = await crypto.subtle.importKey('raw', new TextEncoder().encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bits = await crypto.subtle.sign('HMAC', chave, new TextEncoder().encode(texto));
  return 'sha256=' + [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
}

test('assinatura valida confere sobre os bytes originais', async () => {
  const corpo = '{"object":"instagram","entry":[]}';
  const bytes = new TextEncoder().encode(corpo);
  const cabecalho = await assinaturaDe('segredo-do-app', corpo);
  assert.equal(await assinaturaConfere('segredo-do-app', bytes, cabecalho), true);
});

test('assinatura de outro segredo e recusada', async () => {
  const corpo = '{"object":"instagram"}';
  const cabecalho = await assinaturaDe('outro-segredo', corpo);
  assert.equal(await assinaturaConfere('segredo-do-app', new TextEncoder().encode(corpo), cabecalho), false);
});

test('corpo alterado invalida a assinatura', async () => {
  const cabecalho = await assinaturaDe('segredo-do-app', '{"a":1}');
  assert.equal(await assinaturaConfere('segredo-do-app', new TextEncoder().encode('{"a":2}'), cabecalho), false);
});

test('assinatura ausente, sem prefixo ou malformada e recusada', async () => {
  const bytes = new TextEncoder().encode('{}');
  assert.equal(await assinaturaConfere('s', bytes, null), false);
  assert.equal(await assinaturaConfere('s', bytes, ''), false);
  assert.equal(await assinaturaConfere('s', bytes, 'abc'), false);
  assert.equal(await assinaturaConfere('s', bytes, 'sha1=abc'), false);
  assert.equal(await assinaturaConfere('s', bytes, 'sha256=naohex'), false);
  assert.equal(await assinaturaConfere('s', bytes, 'sha256=' + 'a'.repeat(63)), false);
});

test('sem app secret nenhuma assinatura confere', async () => {
  const corpo = '{}';
  const cabecalho = await assinaturaDe('segredo', corpo);
  assert.equal(await assinaturaConfere('', new TextEncoder().encode(corpo), cabecalho), false);
});
