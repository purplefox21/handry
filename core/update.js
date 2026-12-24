// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The update notice (S20-H). Once a day, and when the menu says "Check for Updates…", Handry fetches
// https://handry.purpfox.studio/latest.json and its detached Ed25519 signature latest.json.sig, checks the
// signature against the public key built in below, and, only when the version is newer than this one, tells the
// user in one quiet line (bar, window) with a button that opens the download page. Nothing is downloaded or
// installed by itself.
//
// What is sent: two plain GET requests with the User-Agent "Handry-update-check/1". No version, no id, no cookie,
// no body. Redirects are followed only inside the same host (https). The files are small (size limit) and the
// whole request has a short timeout. The setting `update.check` (config, Settings › General › Updates) turns the daily check
// off; the menu's manual check always works. A development copy (not PACKAGED) checks only when asked.
// The key pair is made once by `node notes/release-info.mjs --new-key` (see site/handry/README.md).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { ROOT, HOME, PACKAGED, config, resetConfig } from './config.js';
import { APP_NAME } from './brand.js';
import { T, lang } from './i18n.js';

/**
 * THE public key (base64 of the 32 raw Ed25519 bytes) that latest.json.sig has to match. Made once
 * by node notes/release-info.mjs --new-key (the private half lives in the owner's Keychain); if it were empty the app would never claim an update.
 */
export const UPDATE_PUBLIC_KEY = '51gpUE5y9wVE8DrlWjpyKeRYX/rhl9vCyZyKw352Hzg=';

export const SITE_URL = 'https://handry.purpfox.studio';
export const PAGE_URL = `${SITE_URL}/#install`;
const INFO_PATH = '/latest.json';
const SIG_PATH = '/latest.json.sig';
export const USER_AGENT = 'Handry-update-check/1';
const MAX_INFO_BYTES = 16 * 1024;
const MAX_SIG_BYTES = 512;
const TIMEOUT_MS = 8000;
const DAY = 24 * 3600 * 1000;
const LATER_MS = 7 * DAY;
const RETRY_MS = 6 * 3600 * 1000; // after a failed daily check

/**
 * Test hooks. They only exist in a copy that is not the downloaded app (PACKAGED), and the site address can only be
 * 127.0.0.1 over http: a real Mac can't be pointed anywhere else, or at another key, by an environment variable.
 */
function testing() {
  if (PACKAGED) return {};
  const base = process.env.JEVIS_UPDATE_BASE;
  if (!base || !/^http:\/\/127\.0\.0\.1(:\d{1,5})?$/.test(base)) return {};
  return {
    base,
    pubkey: process.env.JEVIS_UPDATE_PUBKEY,
    current: process.env.JEVIS_UPDATE_CURRENT,
    macos: process.env.JEVIS_UPDATE_MACOS,
    timeoutMs: Number(process.env.JEVIS_UPDATE_TIMEOUT_MS) || undefined,
    maxInfo: Number(process.env.JEVIS_UPDATE_MAX_BYTES) || undefined
  };
}

const siteBase = () => testing().base || SITE_URL;
const publicKey = () => (testing().base && testing().pubkey !== undefined ? testing().pubkey : UPDATE_PUBLIC_KEY).trim();
/** Is a key built in (or given to a test)? Without one nothing is ever fetched. */
export const hasPublicKey = () => publicKey() !== '';

const stateFile = () => path.join(HOME, 'update.json');
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf-8')); } catch { return {}; } };
function writeState(patch) {
  const next = { ...readJson(stateFile()), ...patch };
  try {
    fs.mkdirSync(HOME, { recursive: true });
    const tmp = `${stateFile()}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
    fs.renameSync(tmp, stateFile());
  } catch {}
  return next;
}

// --- versions ---------------------------------------------------------------------------------------------------

const VERSION_RE = /^\d{1,4}(\.\d{1,4}){0,3}$/;
export const validVersion = v => typeof v === 'string' && VERSION_RE.test(v);

/** -1, 0, 1 by numbers, part by part ("1.0.10" > "1.0.9", "1.1" = "1.1.0"). null when either is not a plain dotted number. */
export function compareVersions(a, b) {
  if (!validVersion(a) || !validVersion(b)) return null;
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

export function currentVersion() {
  if (testing().current) return testing().current;
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8')).version; } catch { return '0'; }
}

let macosCache;
/** "15.2" and so on; '' when it can't be read (then the minimum is not enforced). */
function macosVersion() {
  if (testing().macos) return testing().macos;
  if (macosCache === undefined) {
    try { macosCache = execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf-8', timeout: 2000 }).trim(); } catch { macosCache = ''; }
  }
  return macosCache;
}

// --- the signature ----------------------------------------------------------------------------------------------

const SPKI_ED25519_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

/** A KeyObject from the 32 raw bytes in base64; null when it isn't one. */
export function publicKeyObject(rawBase64) {
  try {
    const raw = Buffer.from(String(rawBase64).trim(), 'base64');
    if (raw.length !== 32) return null;
    return crypto.createPublicKey({ key: Buffer.concat([SPKI_ED25519_PREFIX, raw]), format: 'der', type: 'spki' });
  } catch {
    return null;
  }
}

/** Does the base64 signature (64 bytes) belong to exactly these bytes under this key? */
export function verifySignature(bytes, signatureText, rawBase64Key) {
  const key = publicKeyObject(rawBase64Key);
  if (!key) return false;
  const sig = Buffer.from(String(signatureText).trim(), 'base64');
  if (sig.length !== 64) return false;
  try { return crypto.verify(null, bytes, key, sig); } catch { return false; }
}

// --- what latest.json says --------------------------------------------------------------------------------------

const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** Checks the shape of latest.json. Returns { version, minMacOS, size, sha256, url, date, notes: { tr, en } } or null. */
export function parseInfo(bytes) {
  let j;
  try { j = JSON.parse(Buffer.from(bytes).toString('utf-8')); } catch { return null; }
  if (!j || typeof j !== 'object') return null;
  if (!validVersion(j.version) || !validVersion(j.minMacOS)) return null;
  if (!Number.isFinite(j.size) || j.size <= 0) return null;
  if (typeof j.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(j.sha256)) return null;
  if (typeof j.url !== 'string' || !(j.url.startsWith('https://') || j.url.startsWith('/'))) return null;
  const notes = j.notes && typeof j.notes === 'object' ? { tr: clean(j.notes.tr, 240), en: clean(j.notes.en, 240) } : { tr: '', en: '' };
  return { version: j.version, minMacOS: j.minMacOS, size: j.size, sha256: j.sha256, url: j.url, date: clean(j.date, 40), notes };
}

// --- fetching ---------------------------------------------------------------------------------------------------

const sameOrigin = (a, b) => a.protocol === b.protocol && a.host === b.host;

/** GET with a size limit, a timeout and redirects only inside the same host. Throws Error with .code 'TOO_BIG' | 'REDIRECT' | 'HTTP' | 'TIMEOUT' | 'NET'. */
async function getLimited(url, maxBytes, timeoutMs) {
  const first = new URL(url);
  let current = first;
  const signal = AbortSignal.timeout(timeoutMs);
  for (let hops = 0; hops < 3; hops++) {
    let res;
    try {
      res = await fetch(current, { redirect: 'manual', signal, headers: { 'User-Agent': USER_AGENT, Accept: '*/*', 'Cache-Control': 'no-cache' } });
    } catch (err) {
      throw Object.assign(new Error(err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'timeout' : 'network'), { code: err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'TIMEOUT' : 'NET' });
    }
    if (res.status >= 300 && res.status < 400) {
      let next;
      try { next = new URL(res.headers.get('location') || '', current); } catch { next = null; }
      res.body?.cancel().catch(() => {});
      if (!next || !sameOrigin(next, first)) throw Object.assign(new Error('redirect elsewhere'), { code: 'REDIRECT' });
      current = next;
      continue;
    }
    if (res.status !== 200) { res.body?.cancel().catch(() => {}); throw Object.assign(new Error(`HTTP ${res.status}`), { code: 'HTTP' }); }
    const declared = Number(res.headers.get('content-length'));
    if (declared > maxBytes) { res.body?.cancel().catch(() => {}); throw Object.assign(new Error('too big'), { code: 'TOO_BIG' }); }
    const chunks = [];
    let total = 0;
    try {
      for await (const chunk of res.body) {
        total += chunk.length;
        if (total > maxBytes) { throw Object.assign(new Error('too big'), { code: 'TOO_BIG' }); }
        chunks.push(chunk);
      }
    } catch (err) {
      if (err.code === 'TOO_BIG') throw err;
      throw Object.assign(new Error('timeout'), { code: err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'TIMEOUT' : 'NET' });
    }
    return Buffer.concat(chunks);
  }
  throw Object.assign(new Error('too many redirects'), { code: 'REDIRECT' });
}

// --- the check --------------------------------------------------------------------------------------------------

/** Is the daily check on? (config update.check, default true) */
export const checkEnabled = () => config().update?.check !== false;

/** May the app look by itself (not only when asked)? Not in a development copy. */
const autoAllowed = () => (PACKAGED || process.env.JEVIS_UPDATE_AUTO === 'on') && checkEnabled();

/**
 * One look at the site. Never throws.
 * `manual`: the user asked (the menu, Settings), which also ends a "Later" for that version.
 * { status: 'no_key' | 'available' | 'current' | 'later' | 'needs_macos' | 'bad_signature' | 'bad_info' | 'too_big' | 'redirect' | 'offline' | 'timeout' | 'error', version?, … }
 */
export async function checkNow({ now = Date.now(), manual = false } = {}) {
  if (!hasPublicKey()) return { status: 'no_key' };
  const base = siteBase();
  const t = testing();
  const timeoutMs = t.timeoutMs || TIMEOUT_MS;
  let info;
  try {
    const bytes = await getLimited(`${base}${INFO_PATH}`, t.maxInfo || MAX_INFO_BYTES, timeoutMs);
    const sig = await getLimited(`${base}${SIG_PATH}`, MAX_SIG_BYTES, timeoutMs);
    if (!verifySignature(bytes, sig.toString('utf-8'), publicKey())) return failed('bad_signature', now);
    info = parseInfo(bytes);
  } catch (err) {
    return failed(err.code === 'TOO_BIG' ? 'too_big' : err.code === 'REDIRECT' ? 'redirect' : err.code === 'TIMEOUT' ? 'timeout' : err.code === 'HTTP' ? 'error' : 'offline', now);
  }
  if (!info) return failed('bad_info', now);
  // asking by hand ends a "Later": the user wants to see it now
  writeState({ checkedAt: now, error: null, latest: info, ...(manual ? { later: null } : {}) });
  return describe(info, now);
}

function failed(status, now) {
  writeState({ triedAt: now, error: status });
  return { status };
}

/** What a known latest.json means for this copy: available / current / later / needs_macos. */
function describe(info, now = Date.now()) {
  const cmp = compareVersions(info.version, currentVersion());
  if (cmp === null || cmp <= 0) return { status: 'current', version: info.version };
  const mac = macosVersion();
  if (mac && compareVersions(info.minMacOS, mac) === 1) return { status: 'needs_macos', version: info.version, minMacOS: info.minMacOS };
  const later = readJson(stateFile()).later;
  if (later?.version === info.version && later.until > now) return { status: 'later', version: info.version };
  return { status: 'available', version: info.version, note: noteFor(info), date: info.date, size: info.size, minMacOS: info.minMacOS };
}

/** One sentence in the app's language (the other when missing). */
const noteFor = info => (lang() === 'tr' ? info.notes.tr || info.notes.en : info.notes.en || info.notes.tr);

/** "Not now" for this version: the line stays away for a week. */
export function later(version, now = Date.now()) {
  const known = readJson(stateFile()).latest;
  const v = version || known?.version;
  if (!validVersion(v)) return null;
  writeState({ later: { version: v, until: now + LATER_MS } });
  return v;
}

/** The daily check is due: a day since the last good look, six hours since a failed one. */
export function due(now = Date.now()) {
  const s = readJson(stateFile());
  if (s.checkedAt && now - s.checkedAt < DAY) return false;
  if (s.triedAt && now - s.triedAt < RETRY_MS && (!s.checkedAt || s.triedAt > s.checkedAt)) return false;
  return true;
}

/** One tick of the background timer: checks when it may and should. `busy()`: a job is running, so wait. */
export async function tick({ busy = () => false, now = Date.now() } = {}) {
  if (!autoAllowed() || !hasPublicKey() || !due(now) || busy()) return null;
  return checkNow({ now });
}

let timer = null;
/** Starts the background check: first look a minute after the server starts, then every half hour asks "is it due?". */
export function startUpdateChecks({ busy } = {}) {
  if (timer) return;
  const go = () => tick({ busy }).catch(() => {});
  setTimeout(go, 60 * 1000).unref();
  timer = setInterval(go, 30 * 60 * 1000);
  timer.unref();
}

/** What the pages show: nothing unless something newer is waiting and wasn't put off. */
export function updateState(now = Date.now()) {
  const s = readJson(stateFile());
  const base = { enabled: checkEnabled(), hasKey: hasPublicKey(), auto: autoAllowed(), current: currentVersion(), pageUrl: PAGE_URL, checkedAt: s.checkedAt || null, available: null };
  if (!hasPublicKey() || !s.latest) return base;
  const d = describe(s.latest, now);
  return d.status === 'available' ? { ...base, available: { version: d.version, note: d.note, date: d.date, size: d.size } } : base;
}

/** For `doctor`: what the update notice does in this copy. */
export function doctorDetail() {
  if (!hasPublicKey()) return T("henüz kapalı (sürüm anahtarı konmadı); Handry güncelleme iddia etmez", "not on yet (no release key built in); Handry won't claim an update");
  if (!checkEnabled()) return T('günlük denetim kapalı (Ayarlar › Genel › Güncelleme); menüden elle denetlenir', 'the daily check is off (Settings › General › Updates); check by hand from the menu');
  if (!PACKAGED) return T('geliştirme kopyası, sadece istenince denetler', 'development copy, checks only when asked');
  return T('günde bir kez denetler (imzalı; Ayarlar › Genel › Güncelleme)', 'checks once a day (signed; Settings › General › Updates)');
}

/** The words for a manual check's result. */
export function resultText(r) {
  switch (r.status) {
    case 'available': return T(`${APP_NAME} ${r.version} hazır.`, `${APP_NAME} ${r.version} is ready.`);
    case 'current': return T(`${APP_NAME} güncel (${currentVersion()}).`, `${APP_NAME} is up to date (${currentVersion()}).`);
    case 'later': return T(`${r.version} sürümü var; "Sonra" demiştin, bir hafta sonra yeniden hatırlatırım.`, `Version ${r.version} is out; you said "Later", I'll mention it again after a week.`);
    case 'needs_macos': return T(`${r.version} sürümü var ama macOS ${r.minMacOS} ya da yenisi ister.`, `Version ${r.version} is out but needs macOS ${r.minMacOS} or later.`);
    case 'no_key': return T('Güncelleme denetimi bu sürümde henüz açık değil.', 'Update checking is not turned on in this version yet.');
    case 'bad_signature': return T('Sürüm bilgisinin imzası tutmadı; hiçbir şey yapılmadı.', "The release information's signature didn't match; nothing was done.");
    case 'bad_info': return T('Sürüm bilgisi okunamadı.', "The release information couldn't be read.");
    case 'too_big': return T('Sürüm bilgisi beklenenden büyük; yok sayıldı.', 'The release information is bigger than expected; ignored.');
    case 'redirect': return T('Site başka bir adrese yönlendirdi; yok sayıldı.', 'The site redirected somewhere else; ignored.');
    case 'timeout': return T('Site zamanında cevap vermedi.', "The site didn't answer in time.");
    case 'offline': return T('Siteye ulaşılamadı (internet?).', "Couldn't reach the site (internet?).");
    default: return T('Denetlenemedi.', "Couldn't check.");
  }
}

/** Saves the daily-check switch in ~/.jevis/config.json (everything else there stays). */
export function saveUpdateSettings({ check } = {}) {
  if (check !== undefined && typeof check !== 'boolean') throw Object.assign(new Error(T('check true ya da false olmalı.', 'check must be true or false.')), { code: 'BAD_ARGS' });
  const file = path.join(HOME, 'config.json');
  let data = {};
  try { data = JSON.parse(fs.readFileSync(file, 'utf-8')); } catch {}
  data.update = { ...(data.update || {}) };
  if (check !== undefined) data.update.check = check;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  resetConfig();
  return updateState();
}

/** The server's /api/update* routes: { status, body }. `manual` runs a check at once, whatever the setting. */
export async function updateRequest(action, body = {}) {
  try {
    if (action === 'status') return { status: 200, body: updateState() };
    if (action === 'check') { const r = await checkNow({ manual: true }); return { status: 200, body: { result: r.status, text: resultText(r), ...updateState() } }; }
    if (action === 'later') { later(body.version); return { status: 200, body: updateState() }; }
    if (action === 'settings') return { status: 200, body: saveUpdateSettings(body) };
    return { status: 404, body: { error: 'unknown' } };
  } catch (err) {
    return { status: err.code === 'BAD_ARGS' ? 400 : 500, body: { error: err.code === 'BAD_ARGS' ? err.message : T('Olmadı.', "That didn't work.") } };
  }
}
