// Publica a Área do Atleta no próprio endereço: https://apollovoleibol.github.io/area-do-atleta/
// A fonte continua aqui (management_panel_v2): app-atleta/ tem as páginas e o manifesto; o resto (js, css, assets,
// service worker) é o mesmo arquivo usado pelo Huddle. Este script monta a pasta do repositório area-do-atleta:
//   node scripts/publicar-area-do-atleta.mjs ../area-do-atleta
// Depois: conferir, commit e push no repositório area-do-atleta (o GitHub Pages publica a branch main).
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PAGES = ['index.html', 'login.html'];
// Arquivos que o código pede em tempo de execução (não aparecem como src/href nas páginas)
const EXTRA = ['sw.js', 'offline.html', 'js/version.js', 'assets/icon-192.png', 'assets/icon-512.png', 'assets/favicon-32.png'];

const read = f => readFileSync(join(ROOT, f), 'utf8');
// Na fonte, app-atleta/ aponta para ../js, ../assets...; publicado, tudo fica na raiz do app
export const flatten = html => html.replace(/((?:src|href)=")\.\.\//g, '$1');
const localRefs = html => [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(m => m[1])
  .filter(u => !/^(?:https?:|#|data:|mailto:|tel:)/.test(u)).map(u => u.split(/[?#]/)[0]).filter(Boolean);

export function build() {
  const out = new Map(); // caminho publicado -> conteúdo (string) ou caminho de origem (cópia)
  const files = new Set(EXTRA);
  for (const p of PAGES) {
    const html = flatten(read('app-atleta/' + p));
    out.set(p, html);
    for (const r of localRefs(html)) if (r !== 'manifest.webmanifest') files.add(r);
  }
  const manifest = JSON.parse(read('app-atleta/manifest.webmanifest'));
  for (const i of manifest.icons) { i.src = i.src.replace(/^\.\.\//, ''); files.add(i.src); }
  out.set('manifest.webmanifest', JSON.stringify(manifest, null, 2) + '\n');
  for (const r of localRefs(read('offline.html'))) files.add(r);
  for (const m of read('sw.js').matchAll(/'(assets\/[^']+)'/g)) files.add(m[1]);
  for (const f of [...files].sort()) {
    if (!existsSync(join(ROOT, f))) throw new Error('Arquivo pedido pelo app não existe: ' + f);
    out.set(f, { from: join(ROOT, f) });
  }
  out.set('.nojekyll', '');
  out.set('README.md', '# Área do Atleta · Apollo Voleibol\n\nPublicado em https://apollovoleibol.github.io/area-do-atleta/\n\n'
    + 'Não edite aqui: a fonte fica no repositório `management_panel_v2` (pasta `app-atleta/` e os arquivos compartilhados). '
    + 'Para publicar: `node scripts/publicar-area-do-atleta.mjs <pasta deste repositório>`, depois commit e push.\n');
  return out;
}

export function publish(dest) {
  const target = resolve(dest);
  if (!existsSync(target)) mkdirSync(target, { recursive: true });
  // Limpa a publicação anterior, sem tocar no .git
  for (const name of readdirSync(target)) if (name !== '.git') rmSync(join(target, name), { recursive: true, force: true });
  const out = build();
  for (const [path, body] of out) {
    const to = join(target, path);
    mkdirSync(dirname(to), { recursive: true });
    if (typeof body === 'string') writeFileSync(to, body); else copyFileSync(body.from, to);
  }
  return [...out.keys()];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dest = process.argv[2];
  if (!dest) { console.error('Uso: node scripts/publicar-area-do-atleta.mjs <pasta do repositório area-do-atleta>'); process.exit(1); }
  const list = publish(dest);
  console.log(`Área do Atleta: ${list.length} arquivos em ${resolve(dest)}`);
}
