import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

function walk(dir) {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

// Raízes verificadas: o site/painel (functions, public), os Workers e o
// Maninho Hub, que é um projeto Pages próprio em hub/.
const roots = ['functions', 'public', 'workers', 'hub/functions', 'hub/public', 'site/functions', 'site/public', 'manitinha/public', 'manitinha-links/public', 'pacote-conector', 'exemplo-crm', 'scripts'].filter(existsSync);
const files = roots.flatMap(walk).filter(f => ['.js', '.mjs'].includes(extname(f)) && !f.includes('node_modules'));
let failed = false;
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' });
  if (result.status !== 0) failed = true;
}
const forbidden = [/\.innerHTML\s*=\s*`[^`]*\$\{\s*(?:lead|l)\.(?:name|message|phone|service)/s];
for (const file of files) {
  const source = readFileSync(file, 'utf8');
  if (forbidden.some(pattern => pattern.test(source))) {
    console.error(`Unsafe lead interpolation in ${file}`);
    failed = true;
  }
}
for (const staticRoot of ['public', 'hub/public', 'site/public', 'manitinha/public', 'manitinha-links/public'].filter(existsSync)) {
  for (const file of walk(staticRoot).filter(f => extname(f) === '.html')) {
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(/(?:src|href)="([^"#]+)"/g)) {
      const ref = match[1];
      if (/^(?:https?:|mailto:|tel:|\/api\/|\/uploads\/|\/$)/.test(ref)) continue;
      const local = join(staticRoot, ref.split('?')[0].replace(/^\//, ''));
      // O Cloudflare Pages serve /privacidade a partir de privacidade.html, e
      // as rotas internas do Hub (/instagram, /anuncios, /configuracoes) vêm de
      // funções. Um link sem extensão não é referência quebrada.
      const comHtml = `${local}.html`;
      const rotaDeFuncao = existsSync(join(staticRoot, '..', 'functions', `${ref.replace(/^\//, '')}.js`));
      if (!existsSync(local) && !existsSync(comHtml) && !rotaDeFuncao) {
        console.error(`Missing static reference ${ref} in ${file}`);
        failed = true;
      }
    }
  }
}
if (failed) process.exit(1);
console.log(`Checked ${files.length} JavaScript files.`);
