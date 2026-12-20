// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Settings › Jev: the TypeSafe (Jev) key without a terminal. The key is kept where it always was,
// ~/.jevis/.env (the JEV_KEY= line; other lines stay; mode 0600; written atomically), and only
// "••••1234" ever comes back. core/jev.js reads the file again when it changes, so a new key (or none:
// Jev-less mode) works without restarting the server. JEVIS_JEV=off and config jev.enabled: false still win.
import fs from 'node:fs';
import path from 'node:path';
import { HOME, config } from './config.js';
import { T } from './i18n.js';
import * as jev from './jev.js';

export const KEY_URL = 'https://typesafe.ai';
const KEY_RE = /^[A-Za-z0-9_\-.]{16,300}$/;
const KEY_LINE = /^\s*(?:export\s+)?(?:JEV_KEY|TYPESAFE_API_KEY)\s*=/;

/** Plausible as a Jev key: one word of letters, digits, _ - . (16–300 characters). */
export const looksLikeJevKey = value => KEY_RE.test(String(value ?? '').trim());

/** "••••1234": all that is ever shown of the key. */
export const jevKeyHint = value => (value ? `••••${String(value).slice(-4)}` : null);

function readLines(file) {
  try { return fs.readFileSync(file, 'utf-8').split(/\r?\n/); } catch (err) { if (err.code === 'ENOENT') return []; throw err; }
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try { fs.writeSync(fd, text); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, file);
}

const joinLines = lines => {
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  return lines.length ? `${lines.join('\n')}\n` : '';
};

/** Saves (or replaces) the JEV_KEY= line of ~/.jevis/.env. Throws BAD_ARGS for something that isn't a key. */
export function saveJevKey(value) {
  const key = String(value ?? '').trim();
  if (!looksLikeJevKey(key)) throw Object.assign(new Error(T('Bu bir Jev anahtarına benzemiyor (harf, rakam, _ - . ; 16-300 karakter).', "That doesn't look like a Jev key (letters, digits, _ - . ; 16-300 characters).")), { code: 'BAD_ARGS' });
  const file = jev.homeEnvFile();
  const lines = readLines(file);
  const at = lines.findIndex(l => KEY_LINE.test(l));
  const kept = lines.filter(l => !KEY_LINE.test(l)); // an older TYPESAFE_API_KEY= line would win otherwise
  if (at >= 0) kept.splice(at, 0, `JEV_KEY=${key}`);
  else { while (kept.length && !kept[kept.length - 1].trim()) kept.pop(); kept.push(`JEV_KEY=${key}`); }
  writeAtomic(file, joinLines(kept));
  jev.forgetApiKey();
  return jevKeyHint(key);
}

/** Removes the key lines of ~/.jevis/.env (the other lines stay; an empty file is deleted). */
export function removeJevKey() {
  const file = jev.homeEnvFile();
  const lines = readLines(file);
  if (lines.some(l => KEY_LINE.test(l))) {
    const text = joinLines(lines.filter(l => !KEY_LINE.test(l)));
    if (text) writeAtomic(file, text); else fs.rmSync(file, { force: true });
  }
  jev.forgetApiKey();
}

/** Why Jev is off, or null: 'env' (JEVIS_JEV=off), 'config' (jev.enabled: false), 'no_key'. */
function offReason(info) {
  if (process.env.JEVIS_JEV === 'off') return 'env';
  if (process.env.JEVIS_JEV === 'on') return null;
  if (config().jev?.enabled === false) return 'config';
  return info.key ? null : 'no_key';
}

/** What Settings shows: never the key, only its last four characters. */
export function jevKeyStatus() {
  const info = jev.apiKeyInfo();
  let saved = null;
  try { saved = readLines(jev.homeEnvFile()).find(l => KEY_LINE.test(l))?.split('=').slice(1).join('=').trim() || null; } catch {}
  return {
    on: !jev.jevOff(),
    off: offReason(info),
    key: jevKeyHint(info.key),                 // the key in use
    source: info.source,                       // env | project | home | null
    saved: jevKeyHint(saved),                  // the one in ~/.jevis/.env (Settings' own)
    url: KEY_URL
  };
}

/**
 * One small real Jev call with the key in use: { ok, result: 'works' | 'bad_key' | 'no_answer' | 'no_key' | 'off' | 'error', ms, status }.
 * No retries, 8 s at most. The answer never carries the key or the server's text.
 */
export async function testJevKey({ timeoutMs = 8000 } = {}) {
  const info = jev.apiKeyInfo();
  const off = offReason(info);
  if (!info.key && off !== 'env' && off !== 'config') return { ok: false, result: 'no_key' };
  if (off === 'env' || off === 'config') return { ok: false, result: 'off', why: off };
  const started = Date.now();
  try {
    await jev.ask({ t: 'merhaba' }, { q: { type: 'noul', instructions: 'Is `t` a greeting?' } }, { timeoutMs, retry: false });
    return { ok: true, result: 'works', ms: Date.now() - started };
  } catch (err) {
    const status = err.status;
    if (status === 401 || status === 403) return { ok: false, result: 'bad_key', status, ms: Date.now() - started };
    if (err.code === 'JEV_DOWN') return { ok: false, result: 'no_answer', ...(status ? { status } : {}), ms: Date.now() - started };
    return { ok: false, result: 'error', ...(status ? { status } : {}), ms: Date.now() - started };
  }
}

/** The words for a test result (Settings and the CLI). */
export function testText(r) {
  if (r.result === 'works') return T(`Çalışıyor: Jev cevap verdi (${((r.ms || 0) / 1000).toFixed(1)} sn).`, `Works: Jev answered (${((r.ms || 0) / 1000).toFixed(1)} s).`);
  if (r.result === 'bad_key') return T('Anahtar kabul edilmedi. TypeSafe\'ten aldığın anahtarı yeniden yapıştır.', 'The key was not accepted. Paste the key from TypeSafe again.');
  if (r.result === 'no_answer') return T('Jev cevap vermedi (bağlantı ya da Jev meşgul). Biraz sonra yeniden dene.', "Jev didn't answer (connection, or Jev is busy). Try again a little later.");
  if (r.result === 'no_key') return T('Kayıtlı anahtar yok; Handry Jev\'siz çalışıyor.', 'No key saved; Handry works without Jev.');
  if (r.result === 'off') return T('Jev kapalı (JEVIS_JEV=off ya da ayar jev.enabled: false); anahtar denenmedi.', 'Jev is turned off (JEVIS_JEV=off or the setting jev.enabled: false); the key was not tried.');
  return T(`Olmadı${r.status ? ` (${r.status})` : ''}.`, `That didn't work${r.status ? ` (${r.status})` : ''}.`);
}

/** The server's /api/jev/* routes: { status, body }. */
export async function jevRequest(action, body = {}) {
  try {
    if (action === 'status') return { status: 200, body: jevKeyStatus() };
    if (action === 'key') { saveJevKey(body.key); return { status: 200, body: jevKeyStatus() }; }
    if (action === 'removeKey') { removeJevKey(); return { status: 200, body: jevKeyStatus() }; }
    if (action === 'test') { const r = await testJevKey(); return { status: 200, body: { ...r, text: testText(r), ...jevKeyStatus() } }; }
    return { status: 404, body: { error: 'unknown' } };
  } catch (err) {
    return { status: err.code === 'BAD_ARGS' ? 400 : 500, body: { error: err.code === 'BAD_ARGS' ? err.message : T('Anahtar kaydedilemedi.', "Couldn't save the key.") } };
  }
}
