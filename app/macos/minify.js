// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Makes the copy of the code that goes into the downloadable app hard to read: comments gone, names shortened,
// everything on a few lines. Only the package's copy (app/macos/package.js); the project's files stay as they are.
// Files keep their places and what they export, so nothing about how the server finds its parts changes.
// What this does not hide: the texts inside the code (sentences, instructions for the models).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { ROOT } from '../../core/config.js';

const ESBUILD = '0.28.2';
const BANNER = 'Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry · PolyForm Shield 1.0.0';

/** esbuild lives beside the other packaging tools in dist/, not in node_modules: that folder goes into the app. */
function esbuild() {
  const dir = path.join(ROOT, 'dist', 'minify-tools');
  const home = path.join(dir, 'node_modules', 'esbuild');
  let have = '';
  try { have = JSON.parse(fs.readFileSync(path.join(home, 'package.json'), 'utf-8')).version; } catch {}
  if (have !== ESBUILD) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), '{ "private": true }\n');
    execFileSync('npm', ['install', '--no-audit', '--no-fund', '--save-exact', `esbuild@${ESBUILD}`], { cwd: dir, stdio: 'pipe', timeout: 180000 });
  }
  return createRequire(path.join(dir, 'package.json'))('esbuild');
}

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') yield* walk(p); } else if (e.isFile()) yield p;
  }
}

/** Minifies Handry's own code under dir (a copy!), never node_modules. Returns { files, before, after }. */
export function minifyTree(dir) {
  if (path.resolve(dir) === path.resolve(ROOT)) throw new Error('minifyTree works on a copy, not on the project');
  const { transformSync } = esbuild();
  const done = { files: 0, before: 0, after: 0 };
  for (const file of walk(dir)) {
    const ext = path.extname(file);
    if (!['.js', '.mjs', '.css', '.html'].includes(ext)) continue;
    const source = fs.readFileSync(file, 'utf-8');
    let out;
    if (ext === '.html') {
      out = source.replace(/<!--[\s\S]*?-->\n?/g, '').replace(/^(<!DOCTYPE[^>]*>)/i, `$1\n<!-- ${BANNER} -->`);
    } else {
      // The pages' scripts share one set of names (common.js defines what app.js uses): no format given, so
      // esbuild leaves their outermost names alone. The server's files are modules and lose those as well.
      const page = path.relative(dir, file).startsWith(path.join('app', 'public') + path.sep);
      const { code } = transformSync(source, {
        loader: ext === '.css' ? 'css' : 'js', minify: true, legalComments: 'none', charset: 'utf8', target: 'esnext', sourcefile: path.relative(dir, file),
        ...(ext !== '.css' && !page ? { format: 'esm' } : {})
      });
      const shebang = code.startsWith('#!') ? code.slice(0, code.indexOf('\n') + 1) : '';
      out = `${shebang}/* ${BANNER} */\n${code.slice(shebang.length)}`;
    }
    const mode = fs.statSync(file).mode;
    fs.writeFileSync(file, out);
    fs.chmodSync(file, mode);
    done.files++; done.before += Buffer.byteLength(source); done.after += Buffer.byteLength(out);
  }
  return done;
}
