// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Getting started never ends in silence (app/macos/Startup.swift): a page that doesn't come is tried again and then said
// so, a frozen app writes down where, the report has the steps and no home folder. Built into a temporary folder; no
// window, no real ~/.jevis, no permission question.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { APP_SOURCES, APP_FRAMEWORKS } from '../app/macos/build.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-startup-'));
let passed = 0, failed = 0;
const check = (name, ok, more = '') => { ok ? passed++ : failed++; console.log(`${ok ? '✅' : '❌'} ${name}${ok ? '' : ` ${more}`}`); };
const server = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end('<p>ok</p>'); });
await new Promise(done => server.listen(0, '127.0.0.1', done));
try {
  const bin = path.join(dir, 'Handry');
  execFileSync('swiftc', ['-Onone', '-o', bin, ...APP_SOURCES, ...APP_FRAMEWORKS], { cwd: ROOT, stdio: 'pipe' });
  const url = `http://127.0.0.1:${server.address().port}/setup.html`;
  const { stdout } = await promisify(execFile)(bin, ['--test-startup', url], { timeout: 60000, maxBuffer: 1 << 24, env: { ...process.env, CFFIXED_USER_HOME: dir, JEVIS_ROOT: ROOT } });
  const r = JSON.parse(stdout.trim().split('\n').pop());
  check('a page that never comes is given up after three tries, in seconds', r.gaveUpAfter > 1.5 && r.gaveUpAfter < 12 && r.why, JSON.stringify([r.gaveUpAfter, r.why]));
  check('the app does not wait for the microphone, nor the microphone for the app', r.busy.main < 0.1 && r.busy.notice >= 0 && r.busy.notice < 0.1, JSON.stringify(r.busy));
  check('the next page loads', r.page === '/setup.html', r.page);
  check('a frozen app is noticed and noted', /has not answered for \d+ s/.test(r.report) && /answers again/.test(r.report), r.report.slice(0, 1500));
  check('macOS wrote down where it froze', /Call graph|sleep/.test(r.report.split('--- hang.txt')[1] || ''), (r.report.split('--- hang.txt')[1] || '').slice(0, 400));
  check('the report has the Mac and the steps, not the home folder', /macOS .* GB/.test(r.report) && /page test/.test(r.report) && !r.report.includes(dir));
  check('text on the problem page is escaped', r.problem.includes('&lt;b&gt;') && r.problem.includes("go('retry')"));
  const swift = fs.readFileSync(path.join(ROOT, 'app/macos/Handry.swift'), 'utf8');
  check('both web views are kept, and the setup page comes when nothing was ever set up', /webView\.navigationDelegate = mainKeeper/.test(swift) && /barWeb\.navigationDelegate = barKeeper/.test(swift)
    && /needsSetup/.test(swift) && /needsSetup/.test(fs.readFileSync(path.join(ROOT, 'app/public/app.js'), 'utf8')));
} finally {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log(`\n${passed}/${passed + failed} geçti`);
process.exit(failed ? 1 : 0);
