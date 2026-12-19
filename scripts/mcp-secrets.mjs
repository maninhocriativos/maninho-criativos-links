// Grava no Worker maninho-mcp os secrets que estao no .env.local.
//
// Le o arquivo literalmente (aspas e CRLF tratados aqui), em vez de deixar o
// shell interpretar: `source .env.local` remove aspas e expande $ e crases,
// o que ja gravou senha errada uma vez. Nunca imprime valores.
//
//   node scripts/mcp-secrets.mjs            grava todos
//   node scripts/mcp-secrets.mjs ADMIN_PASSWORD   grava so o que for pedido

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CONFIG = 'wrangler.mcp.jsonc';
const WRANGLER = 'node_modules/wrangler/bin/wrangler.js';

// Nome do secret no Worker -> nome da chave no .env.local
const MAPA = {
  ADMIN_EMAIL: 'ADMIN_EMAIL',
  ADMIN_PASSWORD: 'ADMIN_PASSWORD',
  RESEND_API_KEY: 'RESEND_API_KEY',
  RESEND_FROM_EMAIL: 'RESEND_FROM_EMAIL',
  GH_TOKEN: 'GH_TOKEN',
  CF_API_TOKEN: 'CLOUDFLARE_API_TOKEN',
};

function lerEnv(caminho = '.env.local') {
  const valores = {};
  for (const linha of readFileSync(caminho, 'utf8').split(/\r?\n/)) {
    const limpa = linha.trim();
    if (!limpa || limpa.startsWith('#')) continue;
    const corte = limpa.indexOf('=');
    if (corte < 1) continue;
    let valor = limpa.slice(corte + 1).trim();
    // Tira um par de aspas que envolva o valor inteiro, e so ele.
    if (valor.length > 1 && ((valor.startsWith('"') && valor.endsWith('"'))
        || (valor.startsWith("'") && valor.endsWith("'")))) {
      valor = valor.slice(1, -1);
    }
    valores[limpa.slice(0, corte).trim()] = valor;
  }
  return valores;
}

const env = lerEnv();
const pedidos = process.argv.slice(2);
const alvos = pedidos.length ? pedidos : Object.keys(MAPA);

// Um .env vazio para o wrangler nao transformar o .env.local em vars publicas.
const vazio = join(tmpdir(), `maninho-mcp-vazio-${process.pid}.env`);
writeFileSync(vazio, '');

let falhou = false;
try {
  for (const secret of alvos) {
    const chave = MAPA[secret];
    if (!chave) { console.error(`Secret desconhecido: ${secret}`); falhou = true; continue; }
    const valor = env[chave];
    if (!valor) { console.error(`FALTA no .env.local: ${chave} (secret ${secret})`); falhou = true; continue; }
    const impressao = createHash('sha256').update(valor).digest('hex').slice(0, 8);
    try {
      execFileSync(process.execPath,
        [WRANGLER, 'secret', 'put', secret, '--config', CONFIG, '--env-file', vazio],
        { input: valor, stdio: ['pipe', 'ignore', 'ignore'] });
      console.log(`gravado  ${secret.padEnd(18)} ${valor.length} caracteres · impressão ${impressao}`);
    } catch {
      console.error(`FALHOU   ${secret}`);
      falhou = true;
    }
  }
} finally {
  try { unlinkSync(vazio); } catch { /* nada a fazer */ }
}

console.log(falhou ? '\nAlgum secret não foi gravado.' : '\nSecrets em dia.');
process.exit(falhou ? 1 : 0);
