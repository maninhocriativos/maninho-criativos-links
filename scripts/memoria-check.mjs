// Memória do projeto, usada pelos avisos automáticos do Claude Code
// (.claude/settings.json):
//   --ler <arquivo>            mostra a memória ao iniciar
//   --conferir <pasta> <mem>   ao terminar, avisa se o código mudou depois dela
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const [modo, ...args] = process.argv.slice(2);

if (modo === '--ler') {
  if (existsSync(args[0])) console.log(readFileSync(args[0], 'utf8'));
  process.exit(0);
}

// Já avisou nesta rodada: não prende o agente num laço.
let entrada = {};
try { entrada = JSON.parse(readFileSync(0, 'utf8') || '{}'); } catch { /* rodado à mão */ }
if (entrada.stop_hook_active) process.exit(0);

function git(pasta, ...comando) {
  try {
    return execFileSync('git', ['-c', 'safe.directory=*', '-c', 'core.quotepath=off', ...comando],
      { cwd: pasta, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1e8 });
  } catch { return ''; }
}

const avisos = [];
for (let i = 0; i + 1 < args.length; i += 2) {
  const [pasta, memoria] = [args[i], args[i + 1]];
  if (!existsSync(join(pasta, memoria))) continue;
  const base = git(pasta, 'log', '-1', '--format=%H', '--', memoria).trim();
  const lista = [
    git(pasta, 'diff', '--name-only', '-z', base || 'HEAD'),
    git(pasta, 'ls-files', '--others', '--exclude-standard', '-z'),
  ].join('\0').split('\0').filter(nome => nome && nome !== memoria && !nome.includes('/dist/'));
  const limite = statSync(join(pasta, memoria)).mtimeMs;
  const novos = [...new Set(lista)].filter(nome => {
    const caminho = join(pasta, nome);
    return existsSync(caminho) && statSync(caminho).mtimeMs > limite + 1000;
  });
  if (novos.length) avisos.push(`${join(pasta, memoria)}: ${novos.slice(0, 8).join(', ')}${novos.length > 8 ? ` e mais ${novos.length - 8}` : ''}`);
}

if (avisos.length) {
  console.error(`Atualize a memória do projeto antes de terminar. Estes arquivos mudaram depois dela:\n${avisos.join('\n')}`);
  process.exit(2);
}
