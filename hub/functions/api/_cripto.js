// Criptografia dos segredos do Hub.
//
// AES-256-GCM pela Web Crypto, com IV exclusivo por gravação, tag embutida,
// versão de chave e contexto autenticado (AAD) que identifica o registro, o
// aplicativo e a empresa. Decifrar com outro contexto falha de propósito: um
// token da empresa A não abre no lugar do token da empresa B.
//
// A chave mestra fica FORA do banco, em segredo do Worker, separada por
// ambiente. O App Secret da Meta nunca é usado como chave mestra.
// Rotação: HUB_ENCRYPTION_KEY é a versão 1; HUB_ENCRYPTION_KEY_V2 é a 2, e
// assim por diante. Grava-se sempre na maior versão disponível; lê-se na
// versão que o registro indica.

import { HttpError } from '../../../functions/api/_utils.js';

const PREFIXO_CHAVE = 'HUB_ENCRYPTION_KEY';

function nomeDaChave(versao) {
  return versao === 1 ? PREFIXO_CHAVE : `${PREFIXO_CHAVE}_V${versao}`;
}

/** Maior versão de chave configurada no ambiente, ou 0 se não houver nenhuma. */
export function versaoAtual(env) {
  let maior = 0;
  for (let versao = 1; versao <= 9; versao++) {
    if (bytesDaChave(env, versao)) maior = versao;
  }
  return maior;
}

export function chaveDisponivel(env) {
  return versaoAtual(env) > 0;
}

function bytesDaChave(env, versao) {
  const bruto = String(env?.[nomeDaChave(versao)] || '').trim();
  if (!bruto) return null;
  let bytes;
  try {
    const normalizado = bruto.replace(/-/g, '+').replace(/_/g, '/');
    bytes = Uint8Array.from(atob(normalizado), caractere => caractere.charCodeAt(0));
  } catch {
    return null;
  }
  return bytes.length === 32 ? bytes : null;
}

async function chave(env, versao, usos) {
  const bytes = bytesDaChave(env, versao);
  if (!bytes) {
    throw new HttpError(503, 'Chave de criptografia ausente ou inválida. Configure o segredo do servidor antes de gravar credenciais.');
  }
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, usos);
}

/**
 * Contexto autenticado. A ordem das chaves é fixa para que cifrar e decifrar
 * produzam exatamente o mesmo AAD.
 */
export function contextoAad(contexto = {}) {
  const partes = ['escopo', 'ambiente', 'registro', 'app', 'empresa']
    .map(campo => `${campo}=${contexto[campo] ?? ''}`);
  return partes.join('|');
}

function paraBase64(bytes) {
  let texto = '';
  for (const byte of bytes) texto += String.fromCharCode(byte);
  return btoa(texto);
}

function deBase64(valor) {
  return Uint8Array.from(atob(String(valor || '')), caractere => caractere.charCodeAt(0));
}

/** Cifra um valor e devolve as colunas prontas para gravar. */
export async function cifrar(env, valor, contexto) {
  const texto = String(valor ?? '');
  if (!texto) throw new HttpError(400, 'Nada para cifrar');
  const versao = versaoAtual(env);
  if (!versao) {
    throw new HttpError(503, 'Chave de criptografia ausente. Configure HUB_ENCRYPTION_KEY no servidor antes de gravar credenciais.');
  }
  const aad = contextoAad(contexto);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cifra = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad), tagLength: 128 },
    await chave(env, versao, ['encrypt']),
    new TextEncoder().encode(texto),
  );
  return {
    cifra: paraBase64(new Uint8Array(cifra)),
    iv: paraBase64(iv),
    versao_chave: versao,
    aad,
  };
}

/**
 * Decifra em memória. Recebe o registro como veio do banco e o contexto
 * esperado; se o contexto não bater, a tag do GCM não valida e isto falha.
 */
export async function decifrar(env, registro, contexto) {
  const aad = contextoAad(contexto);
  if (registro?.aad && registro.aad !== aad) {
    throw new HttpError(409, 'Credencial gravada em outro contexto. Refaça a conexão.');
  }
  const versao = Number(registro?.versao_chave || registro?.token_versao_chave || 1);
  try {
    const claro = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: deBase64(registro.iv), additionalData: new TextEncoder().encode(aad), tagLength: 128 },
      await chave(env, versao, ['decrypt']),
      deBase64(registro.cifra),
    );
    return new TextDecoder().decode(claro);
  } catch (erro) {
    if (erro instanceof HttpError) throw erro;
    // Nunca registre o valor nem a cifra: só o que falhou.
    console.error(JSON.stringify({ level: 'error', scope: 'hub:decifrar', versao, message: 'falha ao decifrar' }));
    throw new HttpError(409, 'Não foi possível ler a credencial gravada. Refaça a conexão.');
  }
}

/** Compara dois textos em tempo constante (tokens de verificação, assinaturas). */
export async function igualSeguro(a, b) {
  const codificador = new TextEncoder();
  const [esquerda, direita] = await Promise.all([
    crypto.subtle.digest('SHA-256', codificador.encode(String(a ?? ''))),
    crypto.subtle.digest('SHA-256', codificador.encode(String(b ?? ''))),
  ]);
  const ve = new Uint8Array(esquerda);
  const vd = new Uint8Array(direita);
  let diferenca = 0;
  for (let indice = 0; indice < ve.length; indice++) diferenca |= ve[indice] ^ vd[indice];
  return diferenca === 0 && Boolean(a) && Boolean(b);
}

/** Valor aleatório opaco, em base64url, para state, CSRF e verify token. */
export function valorAleatorio(bytes = 32) {
  const dados = crypto.getRandomValues(new Uint8Array(bytes));
  return paraBase64(dados).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function hashDe(valor) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(valor ?? '')));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
