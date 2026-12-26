// Sobe o Maninho Hub local com as variáveis certas.
//
// Existe pelo mesmo motivo de scripts/mcp-secrets.mjs: o wrangler descobre o
// .env.local da raiz e ignora --env-file apontado para hub/.dev.vars, então as
// variáveis do Hub (chave de criptografia, origem, ambiente) nunca chegavam ao
// Worker. Aqui o arquivo é lido literalmente e passado em --binding.
//
// Uso: npm run dev:hub  [-- --port 8788]

import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const ARQUIVO = 'hub/.dev.vars';
const PORTA_PADRAO = '8788';

if (!existsSync(ARQUIVO)) {
  console.error(`Falta ${ARQUIVO}. Copie hub/.dev.vars.example e preencha (o arquivo fica fora do git).`);
  process.exit(1);
}

const variaveis = {};
for (const linha of readFileSync(ARQUIVO, 'utf8').split(/\r?\n/)) {
  const encontrado = linha.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
  if (!encontrado || linha.trimStart().startsWith('#')) continue;
  let valor = encontrado[2].trim();
  if ((valor.startsWith('"') && valor.endsWith('"')) || (valor.startsWith("'") && valor.endsWith("'"))) {
    valor = valor.slice(1, -1);
  }
  if (valor) variaveis[encontrado[1]] = valor;
}

const extras = process.argv.slice(2);
const porta = extras.includes('--port') ? extras[extras.indexOf('--port') + 1] : PORTA_PADRAO;

// A origem local precisa bater com a porta: é dela que saem a URL de
// redirecionamento e a de webhook.
variaveis.PUBLIC_HUB_URL = variaveis.PUBLIC_HUB_URL || `http://127.0.0.1:${porta}`;
variaveis.HUB_AMBIENTE = variaveis.HUB_AMBIENTE || 'teste';

const faltando = ['HUB_ENCRYPTION_KEY'].filter(nome => !variaveis[nome]);
if (faltando.length) {
  console.error(`Falta ${faltando.join(', ')} em ${ARQUIVO}.`);
  process.exit(1);
}

const argumentos = [
  'pages', 'dev', 'public',
  '--cwd', 'hub',
  // NAO passe --d1: a flag cria um banco local com outro id interno, e as
  // migracoes (que usam o database_id do wrangler.toml) iriam para outro
  // arquivo. A binding DB vem da configuracao.
  //
  // --persist-to e relativo ao --cwd acima, ou seja hub/.wrangler/state: o
  // mesmo lugar de npm run db:migrate:hub. Escrever 'hub/.wrangler/state' aqui
  // criaria hub/hub/.wrangler, um banco vazio.
  // Mídia do Direct. Local, o wrangler simula o bucket.
  '--r2', 'MIDIA=maninho-criativos-storage',
  '--persist-to', '.wrangler/state',
  '--port', porta,
  '--binding', ...Object.entries(variaveis).map(([chave, valor]) => `${chave}=${valor}`),
  ...extras.filter((item, indice) => item !== '--port' && extras[indice - 1] !== '--port'),
];

console.log(`Maninho Hub local em http://127.0.0.1:${porta} (variáveis: ${Object.keys(variaveis).join(', ')})`);

const processo = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...argumentos], { stdio: 'inherit' });
processo.on('exit', codigo => process.exit(codigo ?? 0));
