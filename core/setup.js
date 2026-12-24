// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// First launch, for someone who has never opened a terminal (the setup page, app/public/setup.html): which AI they
// have (Claude, ChatGPT or Gemini, on their own plan), and the buttons that install it and sign in. Each company's
// own installer runs, and signing in happens in its own window and the browser: Handry never sees the password.
// All of it is optional: simple commands work without an AI.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { HOME, config, homeDir, loadState, resetConfig, saveState } from './config.js';
import { findBinary } from '../brain/common.js';
import { PLAN_BRAINS } from '../brain/index.js';
import * as claude from '../brain/claude-code.js';
import * as codex from '../brain/codex.js';
import * as agy from '../brain/agy.js';
import { APP } from './brand.js';
import { T } from './i18n.js';

const BUNDLE_ID = 'studio.purpfox.foxie'; // Handry.app: comes back to the front once the sign-in is done

// The installers are the ones the companies' own pages give for a Mac without npm or Homebrew (read 2026-12-22);
// all three put the program in ~/.local/bin, where findBinary looks.
const AIS = {
  'claude-code': {
    name: 'Claude', command: 'claude', login: ['auth', 'login'], module: claude,
    installer: 'https://claude.ai/install.sh', shell: 'bash',
    plan: () => T('Claude Pro ya da Max aboneliğinle', 'With your Claude Pro or Max plan'),
    note: () => T('En hızlısı: sesli sohbet ve ekrana bakma da bununla çalışır.', 'The fastest: talking out loud and looking at the screen work with it too.')
  },
  codex: {
    name: 'ChatGPT', command: 'codex', login: ['login'], module: codex,
    installer: 'https://chatgpt.com/codex/install.sh', shell: 'CODEX_NON_INTERACTIVE=1 sh',
    plan: () => T('ChatGPT Plus, Pro ya da Business aboneliğinle', 'With your ChatGPT Plus, Pro or Business plan'),
    note: () => T('İşleri yapar. Bağlantı yeni: bir sorun görürsen bize yaz.', 'Does the tasks. This connection is new: tell us if something goes wrong.')
  },
  google: {
    name: 'Gemini', command: 'agy', login: ['login'], module: agy,
    installer: 'https://antigravity.google/cli/install.sh', shell: 'bash',
    plan: () => T('Google hesabınla (Antigravity)', 'With your Google account (Antigravity)'),
    note: () => T('İşleri yapar.', 'Does the tasks.')
  }
};

const progress = Object.fromEntries(PLAN_BRAINS.map(id => [id, { installing: false, installError: '', loginOpened: false }]));

const find = id => {
  if (!Object.hasOwn(AIS, id)) throw Object.assign(new Error(T('Bilinmeyen yapay zekâ.', 'Unknown AI.')), { code: 'BAD_ARGS' });
  return AIS[id];
};

/** Everything the setup page shows, except the macOS permissions (those the app itself knows). */
export async function setupState() {
  const ais = await Promise.all(PLAN_BRAINS.map(async id => {
    const ai = AIS[id];
    // while the sign-in window is open the answer is asked anew each time
    const d = await ai.module.detect({ fresh: progress[id].loginOpened }).catch(() => ({ installed: false, loggedIn: false }));
    if (d.loggedIn) progress[id].loginOpened = false;
    return { id, name: ai.name, plan: ai.plan(), note: ai.note(), installed: d.installed, ready: Boolean(d.installed && d.loggedIn), ...progress[id] };
  }));
  const brain = config().brain?.default || 'claude-code';
  return {
    ais,
    brain,
    // some AI can do bigger tasks (a chosen one that isn't connected hands over to one that is: core/runner.js)
    ready: ais.some(a => a.ready),
    chrome: fs.existsSync(config().browser.chromePath),
    dismissed: Boolean(loadState().setupDismissed)
  };
}

/** Runs the company's own installer in the background; setupState shows how it goes. */
export function installAI(id) {
  const ai = find(id), p = progress[id];
  if (p.installing || findBinary(ai.command)) return { installing: p.installing };
  p.installing = true;
  p.installError = '';
  const script = `set -o pipefail; curl -fsSL ${ai.installer} | ${ai.shell}`;
  if (process.env.JEVIS_SETUP_DRY === '1') return { installing: true, script };
  const child = spawn('/bin/bash', ['-c', script], { stdio: ['ignore', 'ignore', 'pipe'] });
  let errors = '';
  child.stderr.on('data', d => { errors = (errors + d).slice(-400); });
  const stop = setTimeout(() => child.kill(), 10 * 60 * 1000);
  child.on('error', err => { errors = err.message; });
  child.on('close', code => {
    clearTimeout(stop);
    p.installing = false;
    ai.module.resetDetect();
    if (code !== 0 || !findBinary(ai.command)) p.installError = errors.trim().split('\n').pop() || T('internet bağlantına bak', 'check your internet connection');
  });
  return { installing: true };
}

const quoted = s => `'${String(s).replace(/'/g, `'\\''`)}'`;

/**
 * Signing in wants a real terminal window: a small script that opens in Terminal, runs the AI's own login (which
 * opens the browser), says how it went and brings Handry back to the front.
 */
export function loginAI(id) {
  const ai = find(id);
  const bin = findBinary(ai.command);
  if (!bin) return { opened: false };
  const file = path.join(homeDir('setup'), `${ai.command}-login.command`);
  fs.writeFileSync(file, `#!/bin/zsh
clear
echo ${quoted(T(`Tarayıcında ${ai.name} girişi açılıyor. Girişi orada yap.`, `The ${ai.name} sign-in is opening in your browser. Sign in there.`))}
echo
if ${quoted(bin)} ${ai.login.join(' ')}; then
  echo
  echo ${quoted(T(`Bitti. Bu pencereyi kapatıp ${APP.dative} dönebilirsin.`, `All done. You can close this window and go back to ${APP.name}.`))}
  open -b ${BUNDLE_ID} 2>/dev/null
else
  echo
  echo ${quoted(T(`Giriş tamamlanmadı. ${APP.dative} dönüp "Giriş Yap"a yeniden bas.`, `The sign-in didn't finish. Go back to ${APP.name} and click "Sign In" again.`))}
fi
`, { mode: 0o755 });
  fs.chmodSync(file, 0o755);
  if (process.env.JEVIS_SETUP_DRY !== '1') spawn('/usr/bin/open', [file], { stdio: 'ignore', detached: true }).unref();
  progress[id].loginOpened = true;
  return { opened: true, file };
}

/** The AI that does the bigger tasks from now on (~/.jevis/config.json › brain.default; everything else there stays). */
export function useAI(id) {
  find(id);
  const file = path.join(HOME, 'config.json');
  let data = {};
  if (fs.existsSync(file)) {
    try { data = JSON.parse(fs.readFileSync(file, 'utf-8')); } catch { throw new Error(T('~/.jevis/config.json okunamadı; dokunmadım.', "~/.jevis/config.json couldn't be read; I left it alone.")); }
  }
  data.brain = { ...(data.brain || {}), default: id };
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2));
  fs.renameSync(`${file}.tmp`, file);
  resetConfig();
  return { brain: id };
}

export function dismissSetup() {
  saveState({ setupDismissed: true });
  return { dismissed: true };
}

/** The server's POST /api/setup/* routes: { status, body }. */
export function setupRequest(action, { id } = {}) {
  try {
    if (action === 'install') return { status: 200, body: installAI(id) };
    if (action === 'login') return { status: 200, body: { opened: loginAI(id).opened } };
    if (action === 'use') return { status: 200, body: useAI(id) };
    if (action === 'dismiss') return { status: 200, body: dismissSetup() };
    return { status: 404, body: { error: 'unknown' } };
  } catch (err) {
    return { status: err.code === 'BAD_ARGS' ? 400 : 500, body: { error: err.message } };
  }
}
