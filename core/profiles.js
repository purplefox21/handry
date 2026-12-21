// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// App profiles (S19): while a known app is in front, short spoken commands are that app's keys or menu items,
// decided by sure rules (no model, with or without Jev). "dur" in DaVinci Resolve stops playback, "buradan kes"
// cuts at the playhead, "3 kare ileri" steps three frames, "12. saniyeye git" types a timecode.
//
// A profile is data: core/profiles/*.json (built in) and ~/.jevis/profiles/*.json (the user's: a file with the id of
// a built-in one changes it command by command, a new id adds a profile, "replace": true replaces it whole; a broken
// file is skipped and `node cli.js doctor` says so). Shape:
//   { id, name, apps: [bundle ids / app names], verified, note, settings: { fps, timelineStart, timecode, relative,
//     stopKey, cutCommand, maxRepeat }, commands: [{ id, label: { tr, en }, say: { tr: [...], en: [...] },
//     do: { key } | { keys: [...] } | { menu: 'A > B' } | { type } | { timecode } | { steps: [...] },
//     count?, repeatable?, instant?, instantSay?: { tr: [...], en: [...] }, jump?: '+1f' | '-1s', note? }] }
// instant: true makes the command's one- or two-word phrases instant; with instantSay only those phrases are (S19-C:
// "bekle", "devam", "wait", "continue" are everyday words and must not fire from live speech). The other phrases
// still work as ordinary profile phrases (named, typed, in the editing window).
// A command's phrase must be the whole sentence (polite and filler words around it are dropped; a count before it
// or "N kere" after it when the command takes a count). Negatives, questions and "later" are never one.
//
// Contract with the instant-words path (app/server.js, core/instant.js): instantWords(front) lists the few one- or
// two-word phrases that may run before the sentence ends; runProfileCommand(profileId, commandId, { count, backMs })
// runs one ("buradan kes" with backMs: stop, go back that long, then cut).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOME, config } from './config.js';
import { T, lang } from './i18n.js';
import { fold } from './nojev.js';
import { direct } from '../guard/direct.js';
import { planRefusal, guarded } from '../guard/show-only.js';

const BUILTIN_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'profiles');
const userDir = () => path.join(HOME, 'profiles');
const settingsFile = () => path.join(HOME, 'profile-settings.json');
const OWN_BUNDLE = 'studio.purpfox.foxie'; // Handry.app itself: its bar in front means the app behind it

const DEFAULTS = { fps: 25, timelineStart: '00:00:00:00', timecode: false, relative: false, stopKey: null, cutCommand: null, maxRepeat: 20 };
const MAX_BACK_MS = 3000;
const ACTION_KINDS = ['key', 'keys', 'menu', 'type', 'timecode', 'steps'];

// ---------------------------------------------------------------------------------------------------------------
// Loading

let cache = null; // { stamp, checkedAt, profiles: [compiled], problems: [{ file, why }] }

function stampOf(dir) {
  try {
    return fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort().map(f => {
      const s = fs.statSync(path.join(dir, f));
      return `${f}:${s.mtimeMs}:${s.size}`;
    }).join('|');
  } catch { return ''; }
}

function readDir(dir, source, problems) {
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort(); } catch { return []; }
  const out = [];
  for (const f of files) {
    const file = path.join(dir, f);
    let p;
    try { p = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { problems.push({ file, why: T(`JSON okunamadı (${String(err.message).slice(0, 80)})`, `not valid JSON (${String(err.message).slice(0, 80)})`) }); continue; }
    if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !p.id.trim()) { problems.push({ file, why: T('"id" yok', 'no "id"') }); continue; }
    out.push({ ...p, file, source });
  }
  return out;
}

/** A command is usable when it has an id, some phrases and one action. */
function commandProblem(c) {
  if (!c || typeof c !== 'object' || typeof c.id !== 'string') return T('komutun "id"si yok', 'a command has no "id"');
  const said = [...(c.say?.tr || []), ...(c.say?.en || [])];
  if (!said.length || said.some(s => typeof s !== 'string')) return T(`"${c.id}": "say" yok`, `"${c.id}": no "say"`);
  if (!c.do || !ACTION_KINDS.some(k => c.do[k] !== undefined)) return T(`"${c.id}": "do" yok (key, keys, menu, type, timecode ya da steps)`, `"${c.id}": no "do" (key, keys, menu, type, timecode or steps)`);
  return null;
}

/** Built-in profiles, then the user's on top (same id: command by command; "replace": true: whole). */
function merge(builtins, users, problems) {
  const byId = new Map(builtins.map(p => [p.id, p]));
  for (const u of users) {
    const base = byId.get(u.id);
    if (!base || u.replace) {
      if (!Array.isArray(u.apps) || !u.apps.length || !Array.isArray(u.commands)) { problems.push({ file: u.file, why: T('"apps" ya da "commands" yok', 'no "apps" or "commands"') }); continue; }
      byId.set(u.id, { ...u, source: base ? 'user (replaces built-in)' : 'user' });
      continue;
    }
    const commands = [...(base.commands || [])];
    for (const c of u.commands || []) {
      const i = commands.findIndex(x => x.id === c?.id);
      if (i >= 0) commands[i] = { ...commands[i], ...c };
      else commands.push(c);
    }
    byId.set(u.id, { ...base, ...u, apps: u.apps || base.apps, settings: { ...(base.settings || {}), ...(u.settings || {}) }, commands, source: 'built-in + user', file: u.file });
  }
  return [...byId.values()];
}

function compile(p, problems) {
  const commands = [];
  for (const c of p.commands || []) {
    const why = commandProblem(c);
    if (why) { problems.push({ file: p.file, why }); continue; }
    commands.push(c);
  }
  const phrases = new Map();
  for (const c of commands) {
    for (const s of [...(c.say.tr || []), ...(c.say.en || [])]) {
      const key = fold(s);
      if (key && !phrases.has(key)) phrases.set(key, c);
    }
  }
  return { ...p, apps: (p.apps || []).map(String), commands, phrases };
}

/** All profiles (cached; the folders are looked at again at most every 2 s). */
export function loadProfiles({ fresh = false } = {}) {
  const now = Date.now();
  if (!fresh && cache && now - cache.checkedAt < 2000) return cache;
  const stamp = `${stampOf(BUILTIN_DIR)}#${stampOf(userDir())}`;
  if (!fresh && cache && cache.stamp === stamp) { cache.checkedAt = now; return cache; }
  const problems = [];
  const builtins = readDir(BUILTIN_DIR, 'built-in', problems);
  const users = readDir(userDir(), 'user', problems);
  const profiles = merge(builtins, users, problems).map(p => compile(p, problems));
  cache = { stamp, checkedAt: now, profiles, problems };
  return cache;
}
export const reloadProfiles = () => loadProfiles({ fresh: true });
export const listProfiles = () => loadProfiles().profiles;
export const getProfile = id => listProfiles().find(p => p.id === id) || null;
/** Files that were skipped, for the doctor: [{ file, why }]. */
export const profileProblems = () => loadProfiles().problems;

/** The doctor's lines: how many profiles, and each skipped file. */
export function profileDoctorLines() {
  const { profiles, problems } = loadProfiles({ fresh: true });
  const names = profiles.map(p => `${p.name || p.id}${p.verified === false ? T(' (doğrulanmadı)', ' (not verified)') : ''}`).join(', ');
  return [
    `✅ ${T('Uygulama profilleri', 'App profiles')}: ${profiles.length}${names ? ` — ${names}` : ''}`,
    ...problems.map(pr => `⚠️  ${T('Uygulama profili atlandı', 'App profile skipped')}: ${pr.file} — ${pr.why}`)
  ];
}

// ---------------------------------------------------------------------------------------------------------------
// Settings: the profile's own, then config profiles.<id>, then what was said ("saniyede 30 kare")

function readSaved() {
  try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) || {}; } catch { return {}; }
}

/** { fps, timelineStart, timecode, relative, stopKey, cutCommand, maxRepeat } for a profile. */
export function profileSettings(id) {
  const p = getProfile(id);
  let fromConfig = {};
  try { fromConfig = config().profiles?.[id] || {}; } catch {}
  return { ...DEFAULTS, ...(p?.settings || {}), ...fromConfig, ...(readSaved()[id] || {}) };
}

export function setProfileSetting(id, patch) {
  const all = readSaved();
  all[id] = { ...(all[id] || {}), ...patch };
  fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(all, null, 2));
  return profileSettings(id);
}

// ---------------------------------------------------------------------------------------------------------------
// Which profile the front app has

let known = null; // { front, at }: the last app in front that is not Handry itself
let seenAt = 0;
const isOwn = f => Boolean(f && (f.bundleId === OWN_BUNDLE || /^(?:Handry|JEVIS|Foxie|Inaro)$/i.test(String(f.app || ''))));

/** The router tells what is in front (Handry's own bar in front: the app behind it stays the one known). */
export function noteFront(f) {
  if (!f) return;
  seenAt = Date.now();
  if (isOwn(f)) return;
  known = { front: { app: f.app, bundleId: f.bundleId, pid: f.pid, window: f.window }, at: seenAt };
}
/** The front app last noted, when it is fresh (maxAgeMs; behind Handry's bar it may be up to 2 min old). */
export function knownFront(maxAgeMs = 3000) {
  if (!known) return null;
  const age = Date.now() - known.at;
  if (age <= maxAgeMs) return known.front;
  // Handry's bar was in front a moment ago: the app behind it
  return Date.now() - seenAt <= maxAgeMs && age <= 120000 ? known.front : null;
}
/** Was the front app noted in the last ms milliseconds? */
export const frontFresh = (ms = 1000) => Date.now() - seenAt <= ms;
/** Tests: forget what was noted. */
export function forgetFront() { known = null; seenAt = 0; }
/** The app that counts: Handry's own bar in front stands for the app behind it. */
export function effectiveFront(f) {
  if (!f) return null;
  return isOwn(f) ? knownFront(120000) : f;
}

const lc = s => String(s || '').toLocaleLowerCase('en');
/** The profile of an app ({ bundleId, app } or a bundle id / name), or null. */
export function profileFor(front) {
  if (!front) return null;
  const f = typeof front === 'string' ? { bundleId: front, app: front } : front;
  const id = lc(f.bundleId);
  const name = lc(f.app);
  return listProfiles().find(p => p.apps.some(a => {
    const x = lc(a);
    if (/^[a-z0-9-]+(?:\.[a-z0-9-]+){2,}$/.test(x)) return Boolean(id) && (id === x || id.startsWith(`${x}.`) || (x.length >= 12 && id.startsWith(x)));
    return Boolean(name) && (name === x || name.startsWith(`${x} `));
  })) || null;
}

// ---------------------------------------------------------------------------------------------------------------
// Reading what was said

// Words around a command that say nothing about which one (folded: no Turkish letters, no endings)
const FILL = new Set(['tamam', 'tamamdir', 'peki', 'simdi', 'hadi', 'haydi', 'hade', 'lutfen', 'okay', 'ok', 'okey', 'evet', 'please', 'now', 'just', 'bakalim', 'bakayim', 'bakiyim',
  'ya', 'hemen', 'bro', 'kanka', 'dostum', 'abi', 'hocam', 'sey', 'e', 'ee', 'eee', 'hmm', 'so', 'alright', 'sunu', 'bunu', 'artik', 'yeah', 'yes', 'handry', 'hendri', 'hey']);
const NEG = /(?<![\p{L}])(?:yapma|etme|basma|silme|durma|oynatma|başlatma|açma|kapatma|don'?t|do not|never|not)(?![\p{L}])/iu;
const ASK = /\?\s*$|(?<![\p{L}])(?:neden|niye|niçin|nasıl|ne zaman|mı|mi|mu|mü|mısın|misin|musun|müsün|why|how|what|when)(?![\p{L}])/iu;
const LATER = /(?<![\p{L}])(?:sonra|yarın|birazdan|bitince|olunca|bittiğinde|hatırlat\p{L}*|later|tomorrow|tonight|remind|after)(?![\p{L}])/iu;

const UNITS = { bir: 1, iki: 2, uc: 3, dort: 4, bes: 5, alti: 6, yedi: 7, sekiz: 8, dokuz: 9, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, a: 1, an: 1 };
const TEENS = { ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19 };
const TENS = { on: 10, yirmi: 20, otuz: 30, kirk: 40, elli: 50, altmis: 60, yetmis: 70, seksen: 80, doksan: 90, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const ORD_UNITS = { birinci: 1, ikinci: 2, ucuncu: 3, dorduncu: 4, besinci: 5, altinci: 6, yedinci: 7, sekizinci: 8, dokuzuncu: 9, first: 1, second: 2, third: 3, fourth: 4, fifth: 5 };
const ORD_TENS = { onuncu: 10, yirminci: 20, otuzuncu: 30, kirkinci: 40, ellinci: 50, altmisinci: 60 };

/** A number said at ws[i] ("12", "on iki", "on ikinci", "twenty five"): { n, next } or null. */
function numberAt(ws, i, { ordinals = true } = {}) {
  const w = ws[i];
  if (w === undefined) return null;
  if (/^\d{1,4}$/.test(w)) return { n: Number(w), next: i + 1 };
  if (ordinals && ORD_TENS[w] !== undefined) return { n: ORD_TENS[w], next: i + 1, ordinal: true };
  if (ordinals && ORD_UNITS[w] !== undefined && w !== 'second') return { n: ORD_UNITS[w], next: i + 1, ordinal: true };
  if (TEENS[w] !== undefined) return { n: TEENS[w], next: i + 1 };
  if (TENS[w] !== undefined) {
    const u = ws[i + 1];
    if (UNITS[u] !== undefined && u !== 'a' && u !== 'an') return { n: TENS[w] + UNITS[u], next: i + 2 };
    if (ordinals && ORD_UNITS[u] !== undefined && u !== 'second' && u !== 'first') return { n: TENS[w] + ORD_UNITS[u], next: i + 2, ordinal: true };
    return { n: TENS[w], next: i + 1 };
  }
  if (UNITS[w] !== undefined) return { n: UNITS[w], next: i + 1 };
  return null;
}

/** The words of an utterance, folded, the filler around them dropped. */
function wordsOf(text) {
  const ws = fold(text).split(' ').filter(Boolean);
  while (ws.length && FILL.has(ws[0])) ws.shift();
  while (ws.length && FILL.has(ws.at(-1))) ws.pop();
  return ws;
}

const TIMES = /^(?:kere|kez|defa|sefer|times?)$/;

/** One profile's command in the words: { cmd, count } or null. */
function commandIn(p, ws) {
  if (!ws.length || ws.length > 9) return null;
  const exact = p.phrases.get(ws.join(' '));
  if (exact) return { cmd: exact, count: 1 };
  // a count before ("3 kare ileri", "iki kere geri al"), "N kere" after ("kare ileri 3 kere")
  const num = numberAt(ws, 0, { ordinals: false });
  if (num) {
    let rest = ws.slice(num.next);
    if (TIMES.test(rest[0] || '')) rest = rest.slice(1);
    const c = rest.length ? p.phrases.get(rest.join(' ')) : null;
    if (c?.count) return { cmd: c, count: num.n };
    // "bir kes", "bi dur": "bir" as filler
    if (c && num.n === 1 && /^(?:bir|bi)$/.test(ws[0])) return { cmd: c, count: 1 };
  }
  if (ws[0] === 'bi') {
    const c = p.phrases.get(ws.slice(1).join(' '));
    if (c) return { cmd: c, count: 1 };
  }
  if (ws.length >= 3 && TIMES.test(ws.at(-1))) {
    for (let k = ws.length - 2; k >= 1; k--) {
      const n = numberAt(ws, k, { ordinals: false });
      if (!n || n.next !== ws.length - 1) continue;
      const c = p.phrases.get(ws.slice(0, k).join(' '));
      if (c?.count) return { cmd: c, count: n.n };
    }
  }
  return null;
}

// Timecodes ("12. saniyeye git", "1 dakika 5 saniyeye git", "on ikinci saniyeden kes", "şu saniyeden kes: 12",
// "1:05'e git", "go to 12 seconds", "cut at 1 minute 5 seconds")
const UNIT_RE = [[/^(?:saat\p{L}*|sa|hours?|hrs?)$/u, 3600], [/^(?:dakika\p{L}*|dk|minutes?|mins?)$/u, 60], [/^(?:saniye\p{L}*|sn|seconds?|secs?)$/u, 1]];
const unitOf = w => UNIT_RE.find(([re]) => re.test(w))?.[1] ?? null;
const GOTO_TR = /^(?:git|gel|gec|atla|getir|gidelim|gider misin|git hemen)$/;
const CUT_TR = /^(?:kes|bol|kesiver|kes hemen|keselim)$/;
const GOTO_EN = /^(?:go to|jump to|move to|skip to|go)$/;
const CUT_EN = /^(?:cut at|split at|cut from|cut|split)$/;

/** "1 dakika 5 saniye", "on ikinci saniye", "second 12" in ws[from..to): seconds, or null when anything is left over. */
function amountIn(ws, { bareSeconds = false } = {}) {
  if (!ws.length || ws.length > 8) return null;
  let total = 0;
  let i = 0;
  let any = false;
  while (i < ws.length) {
    // "second 12", "minute 1 second 5"
    const u0 = unitOf(ws[i]);
    if (u0 !== null) {
      const n = numberAt(ws, i + 1);
      if (!n) return null;
      total += u0 * n.n; i = n.next; any = true; continue;
    }
    const n = numberAt(ws, i);
    if (!n) return null;
    const u = unitOf(ws[n.next] || '');
    if (u === null) {
      // a bare number at the end: seconds ("şu saniyeden kes: 12") or, after minutes, seconds ("1 dakika 5")
      if (n.next === ws.length && (bareSeconds || any)) { total += n.n; i = n.next; any = true; continue; }
      return null;
    }
    total += u * n.n; i = n.next + 1; any = true;
  }
  return any ? total : null;
}

/** A timecode sentence: { action: 'goto' | 'cut', seconds } or null. */
export function timecodeIn(text) {
  let raw = String(text || '').toLocaleLowerCase('tr').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  if (!raw || NEG.test(raw) || ASK.test(raw) || LATER.test(raw)) return null;
  const verbOf = rest => {
    const v = rest.join(' ');
    return GOTO_TR.test(v) ? 'goto' : CUT_TR.test(v) ? 'cut' : null;
  };
  // "1:05'e git", "go to 1:05", "0:12:30'dan kes"
  const clock = raw.match(/(?<![\d:])(\d{1,2}):(\d{2})(?::(\d{2}))?(?![\d:])(?:'?\p{L}*)?/u);
  if (clock) {
    const seconds = clock[3] !== undefined ? Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3]) : Number(clock[1]) * 60 + Number(clock[2]);
    const rest = wordsOf(raw.replace(clock[0], ' '));
    const en = rest.join(' ');
    const action = verbOf(rest) || (GOTO_EN.test(en) ? 'goto' : CUT_EN.test(en) ? 'cut' : null);
    return action ? { action, seconds } : null;
  }
  // "şu saniyeden kes: 12", "buradan kes 12. saniye", "şu ana git: 1 dakika 5"
  const at = raw.match(/^(?:(?:evet|tamam|peki|şimdi|hadi)\s+)*(?:şu|bu|o)?\s*(?:saniyeden|saniyeye|saniyede|andan|ana|anda|noktadan|noktaya|zamandan|zamana|yerden|yere)\s+(kes|böl|git|atla|gel)\s*[:,]?\s*(.+)$/u);
  if (at) {
    const seconds = amountIn(wordsOf(at[2]), { bareSeconds: true });
    if (seconds === null) return null;
    return { action: /^(?:kes|böl)$/u.test(at[1]) ? 'cut' : 'goto', seconds };
  }
  const ws = wordsOf(raw);
  if (ws.length < 2 || ws.length > 10) return null;
  // English: the verb first ("go to 12 seconds", "cut at second 12")
  for (const k of [2, 1]) {
    const head = ws.slice(0, k).join(' ');
    if (!GOTO_EN.test(head) && !CUT_EN.test(head)) continue;
    let rest = ws.slice(k);
    if (rest[0] === 'the') rest = rest.slice(1);
    const seconds = amountIn(rest);
    if (seconds !== null) return { action: GOTO_EN.test(head) ? 'goto' : 'cut', seconds };
  }
  // Turkish: the verb last ("12 saniyeye git", "on ikinci saniyeden kes", "1 dakika 5 saniyeye git")
  for (const k of [2, 1]) {
    if (ws.length <= k) continue;
    const action = verbOf(ws.slice(-k));
    if (!action) continue;
    const amount = ws.slice(0, -k);
    // the last unit says where ("saniyeye", "saniyeden", "dakikaya"…): a step ("5 saniye ileri") isn't a place
    const last = amount.at(-1) || '';
    if (!/^(?:saniye|dakika|saat|sn|dk)(?:\p{L}+)$/u.test(last) && !/^(?:saniye|dakika)$/u.test(last)) continue;
    const seconds = amountIn(amount);
    if (seconds !== null) return { action, seconds };
  }
  return null;
}

/** "saniyede 30 kare", "kare hızı 24", "30 fps", "frame rate 30": the frame rate said, or null. */
export function fpsIn(text) {
  const raw = String(text || '').toLocaleLowerCase('tr').trim().replace(/[.!]+$/, '');
  const dec = raw.match(/(\d{2,3})[.,](\d{2,3})/);
  const ws = wordsOf(raw.replace(/(\d{2,3})[.,](\d{2,3})/, m => String(Math.round(Number(m.replace(',', '.'))))));
  const s = ws.join(' ');
  const patterns = [/^saniyede (.+) kare(?: (?:olsun|yap|ayarla|var))?$/, /^kare hizi (.+?)(?: (?:olsun|yap|ayarla))?$/, /^(.+?) fps(?: (?:olsun|yap|ayarla))?$/,
    /^(?:set )?(?:the )?(?:frame rate|fps) (?:to |is )?(.+)$/, /^(.+?) frames per second$/];
  for (const re of patterns) {
    const m = s.match(re);
    if (!m) continue;
    const parts = m[1].split(' ');
    const n = numberAt(parts, 0, { ordinals: false });
    if (!n || n.next !== parts.length || n.n < 1 || n.n > 240) return null;
    return dec ? Math.round(Number(`${dec[1]}.${dec[2]}`)) : n.n;
  }
  return null;
}

/**
 * The sure rule: a profile command for the app in front. ctx.front: { app, bundleId } (hands/desktop.js frontmost);
 * ctx.anyProfile: match every profile (only "could this be one?", no front needed).
 * → { route: 'profile', args: { profile, kind: 'command' | 'timecode' | 'fps', command?, count?, action?, seconds?, fps?,
 *     label, repeatable? } } or null.
 */
export function profileCommand(text, ctx = {}) {
  const t = String(text || '').trim();
  if (!t || t.length > 120) return null;
  const pool = ctx.anyProfile ? listProfiles() : [profileFor(effectiveFront(ctx.front))].filter(Boolean);
  if (!pool.length) return null;
  const c = t.toLocaleLowerCase('tr');
  if (NEG.test(c) || ASK.test(c) || LATER.test(c)) return null;
  const ws = wordsOf(t);
  for (const p of pool) {
    const hit = commandIn(p, ws);
    if (hit) {
      const count = Math.min(999, Math.max(1, hit.count || 1));
      return { route: 'profile', args: { profile: p.id, kind: 'command', command: hit.cmd.id, ...(count > 1 ? { count } : {}), label: hit.cmd.label || null, ...(hit.cmd.repeatable ? { repeatable: true } : {}) } };
    }
    const s = { ...DEFAULTS, ...(p.settings || {}) };
    if (!s.timecode) continue;
    const tc = timecodeIn(t);
    if (tc) return { route: 'profile', args: { profile: p.id, kind: 'timecode', action: tc.action, seconds: tc.seconds } };
    const fps = fpsIn(t);
    if (fps) return { route: 'profile', args: { profile: p.id, kind: 'fps', fps } };
  }
  return null;
}

/** Could some piece of this sentence be a profile command in some app? (cheap; the router then asks what is in front) */
export function mayBeProfile(text) {
  const pieces = String(text || '').split(/\s*[,;]\s*|\s+(?:ve\s+|and\s+)?(?:sonra|ardından|daha sonra|then)\s+|\s+(?:ve|and)\s+/iu).filter(Boolean);
  return pieces.some(p => profileCommand(p.replace(/(?<![\p{L}])(?:sonra|then)(?![\p{L}])/giu, ' '), { anyProfile: true }));
}

/** Is this one whole step of a profile command for the app in front (for cutting "kes sonra sil" into steps)? */
export function isProfileStep(text, front = knownFront()) {
  return Boolean(front && profileCommand(text, { front }));
}

// ---------------------------------------------------------------------------------------------------------------
// Doing it: the tools, in order ([tool, args]; ['wait', { ms }])

const pad = n => String(Math.trunc(n)).padStart(2, '0');
/** 'HH:MM:SS:FF' → frames at fps. */
export function framesOf(tc, fps) {
  const m = String(tc || '').match(/^(\d{1,2})[:;.](\d{2})[:;.](\d{2})(?:[:;.](\d{2}))?$/);
  if (!m) return 0;
  return ((Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * fps) + Number(m[4] || 0);
}
/** frames at fps → the HHMMSSFF digits Resolve takes for an absolute jump. */
export function digitsOf(frames, fps) {
  const ff = frames % fps;
  const secs = Math.floor(frames / fps);
  return `${pad(Math.floor(secs / 3600))}${pad(Math.floor(secs / 60) % 60)}${pad(secs % 60)}${pad(ff)}`;
}
const clock = s => (s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`);
const labelOf = c => (c?.label ? (lang() === 'en' ? c.label.en || c.label.tr : c.label.tr || c.label.en) : c?.id || '');

function actionSteps(d, app) {
  const k = keys => ['desktop_key', app ? { keys, app } : { keys }];
  if (d.steps) return d.steps.flatMap(s => (s.wait ? [['wait', { ms: Number(s.wait) || 0 }]] : actionSteps(s, app)));
  if (d.key) return [k(d.key)];
  if (d.keys) return d.keys.map(k);
  if (d.menu) return [['desktop_click', app ? { target: d.menu, app } : { target: d.menu }]];
  if (d.type !== undefined) return [['desktop_type', app ? { text: String(d.type), app } : { text: String(d.type) }]];
  return [];
}

/** Absolute jump: stop, type HHMMSSFF, Enter. */
function gotoSteps(seconds, s, app) {
  const fps = Number(s.fps) || 25;
  const frames = framesOf(s.timelineStart, fps) + Math.round(seconds * fps);
  const k = keys => ['desktop_key', app ? { keys, app } : { keys }];
  return [...(s.stopKey ? [k(s.stopKey)] : []), ['desktop_type', app ? { text: digitsOf(frames, fps), app } : { text: digitsOf(frames, fps) }], k('return')];
}
/** Relative jump of n frames: "+n" / "-n", Enter. */
function relativeSteps(frames, app) {
  const k = keys => ['desktop_key', app ? { keys, app } : { keys }];
  const text = `${frames < 0 ? '-' : '+'}${Math.abs(frames)}`;
  return [['desktop_type', app ? { text, app } : { text }], k('return')];
}

/**
 * The plan for one decided profile step: { steps, text, set? } or null. args: the route's args ({ profile, kind,
 * command, count, action, seconds, fps }), plus backMs (cut: go back that long first) and app (send keys to it).
 */
export function profilePlan(args = {}) {
  const p = getProfile(args.profile);
  if (!p) return null;
  const s = profileSettings(p.id);
  const fps = Number(s.fps) || 25;
  const app = args.app || undefined;
  const name = p.name || p.id;
  if (args.kind === 'fps') {
    const n = Math.round(Number(args.fps));
    if (!(n >= 1 && n <= 240)) return null;
    return { steps: [], profile: p.id, set: { fps: n }, text: T(`${name}: saniyede ${n} kare olarak hesaplayacağım.`, `${name}: I'll count ${n} frames a second.`) };
  }
  if (args.kind === 'timecode') {
    if (!s.timecode) return null;
    const seconds = Math.max(0, Math.round(Number(args.seconds) || 0));
    const assumed = T(`zaman çizelgesi ${s.timelineStart}'da başlıyor, saniyede ${fps} kare varsayıldı`, `assuming the timeline starts at ${s.timelineStart}, ${fps} frames a second`);
    const steps = gotoSteps(seconds, s, app);
    if (args.action === 'cut') {
      const cut = p.commands.find(c => c.id === s.cutCommand);
      if (!cut) return null;
      return { steps: [...steps, ['wait', { ms: 120 }], ...actionSteps(cut.do, app)], text: T(`${name}: ${clock(seconds)} noktasından kesildi (${assumed}).`, `${name}: cut at ${clock(seconds)} (${assumed}).`) };
    }
    return { steps, text: T(`${name}: ${clock(seconds)} noktasına gidildi (${assumed}).`, `${name}: went to ${clock(seconds)} (${assumed}).`) };
  }
  const cmd = p.commands.find(c => c.id === args.command);
  if (!cmd) return null;
  const label = labelOf(cmd);
  const count = Math.min(999, Math.max(1, Math.round(Number(args.count) || 1)));
  // "buradan kes" said a moment ago: stop, back to the moment it was said, then cut
  const backMs = Math.min(MAX_BACK_MS, Math.max(0, Number(args.backMs) || 0));
  if (backMs && cmd.id === s.cutCommand && s.relative) {
    const frames = Math.round(backMs * fps / 1000);
    const k = keys => ['desktop_key', app ? { keys, app } : { keys }];
    const steps = [...(s.stopKey ? [k(s.stopKey)] : []), ...(frames ? relativeSteps(-frames, app) : []), ...actionSteps(cmd.do, app)];
    return { steps, text: T(`${name}: ${label} (${frames} kare geri sarılarak; saniyede ${fps} kare varsayıldı).`, `${name}: ${label} (${frames} frames back first; assuming ${fps} frames a second).`) };
  }
  if (cmd.do.timecode !== undefined && s.timecode) {
    const at = typeof cmd.do.timecode === 'number' ? cmd.do.timecode : framesOf(cmd.do.timecode, fps) / fps;
    return { steps: gotoSteps(at, s, app), text: `${name}: ${label}.` };
  }
  // many frames or seconds at once: one relative jump instead of a long run of keys
  const jump = String(cmd.jump || '').match(/^([+-])1([fs])$/);
  if (count > (Number(s.maxRepeat) || 20) && jump && s.relative) {
    const frames = (jump[1] === '-' ? -1 : 1) * count * (jump[2] === 's' ? fps : 1);
    return { steps: relativeSteps(frames, app), text: `${name}: ${label} ×${count}.` };
  }
  const once = actionSteps(cmd.do, app);
  const times = Math.min(count, Number(s.maxRepeat) || 20);
  const steps = [];
  for (let i = 0; i < times; i++) {
    if (i) steps.push(['wait', { ms: 40 }]);
    steps.push(...once);
  }
  const capped = times < count ? T(` (en çok ${times})`, ` (at most ${times})`) : '';
  return { steps, text: `${name}: ${label}${count > 1 ? ` ×${times}` : ''}${capped}.` };
}

/** profilePlan for a profile's command by id (the instant path's view). */
export const profileActions = (profileId, commandId, opts = {}) => profilePlan({ ...opts, profile: profileId, kind: 'command', command: commandId });

const sleep = ms => new Promise(r => setTimeout(r, ms));
const textOf = r => (r?.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');

/**
 * Runs a plan's steps through the tools (callTool: core/tools.js unless given; onEvent gets tool / tool_result
 * events). → { ok, text }. A failing step stops the rest.
 */
export async function runPlan(plan, { callTool = null, onEvent = () => {} } = {}) {
  if (!plan) return { ok: false, text: T('Böyle bir profil komutu yok.', 'There is no such profile command.') };
  // "sadece göster" modu: the whole command is refused before its first key (guard/show-only.js)
  const refused = planRefusal(plan);
  if (refused) return { ok: false, text: refused.split('\n')[0] };
  const call = guarded(callTool || (await import('./tools.js')).callTool);
  for (const [tool, a] of plan.steps) {
    if (tool === 'wait') { await sleep(a.ms); continue; }
    onEvent({ type: 'tool', name: tool, args: a });
    const r = await direct(() => call(tool, a)); // the user's own words read by a profile's rule (guard/direct.js)
    const text = textOf(r);
    onEvent({ type: 'tool_result', name: tool, text, isError: Boolean(r?.isError) });
    if (r?.isError) return { ok: false, text: String(text).split('\n')[0] };
  }
  if (plan.set && plan.profile) setProfileSetting(plan.profile, plan.set);
  return { ok: true, text: plan.text };
}

/**
 * For the server's instant words: runs one command of a profile now. opts: { count, backMs, app, callTool, onEvent }.
 * The caller makes sure the profile's app is in front (instantWords(front) gave the command).
 */
export async function runProfileCommand(profileId, commandId, opts = {}) {
  const plan = profileActions(profileId, commandId, opts);
  return runPlan(plan, opts);
}

/** The front app's instant phrases (one or two words): [{ phrase, commandId, profileId }]; [] without a profile. */
export function instantWords(front) {
  const p = profileFor(typeof front === 'string' ? front : effectiveFront(front));
  if (!p) return [];
  const out = [];
  const seen = new Set();
  for (const c of p.commands.filter(x => x.instant)) {
    const only = c.instantSay && typeof c.instantSay === 'object' ? [...(c.instantSay.tr || []), ...(c.instantSay.en || [])] : null;
    for (const phrase of only || [...(c.say.tr || []), ...(c.say.en || [])]) {
      const said = String(phrase).toLocaleLowerCase('tr').trim();
      if (said.split(/\s+/).length > 2 || seen.has(said)) continue;
      seen.add(said);
      out.push({ phrase: said, commandId: c.id, profileId: p.id });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// `profile check`: the app's menus against the profile

const GLYPHS = [['⌘', 'cmd+'], ['⇧', 'shift+'], ['⌥', 'option+'], ['⌃', 'ctrl+'], ['⌫', 'delete'], ['⌦', 'forwarddelete'], ['←', 'left'], ['→', 'right'], ['↑', 'up'], ['↓', 'down'], ['␣', 'space'], ['↩', 'return']];
const MOD_NAMES = { cmd: 'cmd', command: 'cmd', meta: 'cmd', ctrl: 'ctrl', control: 'ctrl', alt: 'option', option: 'option', opt: 'option', shift: 'shift' };
const MOD_ORDER = ['cmd', 'ctrl', 'option', 'shift'];
const KEY_NAMES = { backspace: 'delete', esc: 'escape', enter: 'return' };
/** "Cmd+Shift+Z", "⌘⇧Z", "shift+cmd+z" → "cmd+shift+z". */
export function normalKeys(s) {
  let x = String(s || '').trim();
  if (!x) return '';
  for (const [g, w] of GLYPHS) x = x.split(g).join(w);
  const parts = x.toLowerCase().split('+').map(v => v.trim()).filter(Boolean);
  const mods = new Set();
  let key = '';
  for (const part of parts) {
    if (MOD_NAMES[part]) mods.add(MOD_NAMES[part]);
    else key = KEY_NAMES[part] || part;
  }
  return [...MOD_ORDER.filter(m => mods.has(m)), key].filter(Boolean).join('+');
}

const menuKey = s => String(s || '').split(/\s*(?:>|›|→)\s*/).map(fold).filter(Boolean).join(' > ');

/**
 * The profile's commands against the app's menu items ([{ path: 'Timeline > Razor', shortcut? }]): one row each,
 * { id, label, action, status: 'ok' | 'missing' | 'different' | 'unknown', found?, shows?, want? }.
 */
export function checkProfile(profileId, menuItems = []) {
  const p = getProfile(profileId);
  if (!p) return null;
  const items = menuItems.map(m => ({ ...m, key: menuKey(m.path), shortcut: m.shortcut ? normalKeys(m.shortcut) : '' }));
  const shortcutsKnown = items.some(m => m.shortcut);
  const rows = [];
  for (const c of p.commands) {
    const d = c.do || {};
    const row = { id: c.id, label: labelOf(c), action: d.menu ? `menu ${d.menu}` : d.key ? d.key : d.keys ? d.keys.join(', ') : d.timecode !== undefined ? `timecode ${d.timecode}` : d.steps ? 'steps' : d.type !== undefined ? `type ${d.type}` : '' };
    if (d.menu) {
      const want = menuKey(d.menu);
      const tail = want.split(' > ').slice(-2).join(' > ');
      const hit = items.find(m => m.key === want) || items.find(m => m.key.endsWith(tail) && m.key.split(' > ')[0] === want.split(' > ')[0]);
      row.found = hit?.path || null;
      row.shows = hit?.shortcut || '';
      row.want = d.key ? normalKeys(d.key) : '';
      row.status = !hit ? 'missing' : row.want && row.shows && row.shows !== row.want ? 'different' : 'ok';
    } else if (d.key) {
      const want = normalKeys(d.key);
      row.want = want;
      const hit = items.find(m => m.shortcut === want);
      row.found = hit?.path || null;
      row.shows = hit ? want : '';
      row.status = hit ? 'ok' : shortcutsKnown ? 'missing' : 'unknown';
    } else row.status = 'unknown';
    rows.push(row);
  }
  return { profile: p, rows, shortcutsKnown };
}

/** The check as a printable table. */
export function checkTable(result) {
  const { profile: p, rows, shortcutsKnown } = result;
  const mark = { ok: '✅', missing: '❌', different: '⚠️ ', unknown: '➖' };
  const lines = [`${p.name || p.id} — ${T('menülerle karşılaştırma', 'compared with its menus')}${p.verified === false ? T(' (profil taslak, doğrulanmadı)', ' (draft profile, not verified)') : ''}`];
  lines.push(`   ${T('komut', 'command').padEnd(16)} ${T('eylem', 'action').padEnd(40)} ${T('menüde', 'in the menus')}`);
  for (const r of rows) {
    const where = r.status === 'missing' ? T('yok', 'not found') : r.status === 'unknown' ? T('bilinmiyor', 'unknown') : `${r.found}${r.shows ? ` (${r.shows})` : ''}`;
    const diff = r.status === 'different' ? T(` — profilde ${r.want}, menüde ${r.shows}`, ` — the profile says ${r.want}, the menu ${r.shows}`) : '';
    lines.push(`${mark[r.status]} ${r.id.padEnd(16)} ${r.action.slice(0, 40).padEnd(40)} ${where}${diff}`);
  }
  if (!shortcutsKnown) lines.push(T('ℹ️  Menü okuması kısayolları vermiyor: sadece tuşla yapılan komutlar (➖) burada doğrulanamaz; elle dene.', "ℹ️  The menu read gives no shortcuts: commands done with a key only (➖) can't be checked here; try them by hand."));
  return lines.join('\n');
}

/** A profile in words (`profile show`). */
export function describeProfile(id) {
  const p = getProfile(id);
  if (!p) return null;
  const s = profileSettings(id);
  const out = [`${p.name || p.id} (${p.id}) — ${p.source || ''}`, `${T('Uygulamalar', 'Apps')}: ${p.apps.join(', ')}`];
  if (p.verified === false) out.push(T('⚠️  DOĞRULANMADI: tuş tablosu taslak, gerçek programda denenmedi (node cli.js profile check <id>).', '⚠️  NOT VERIFIED: the key table is a draft, not tried in the real program (node cli.js profile check <id>).'));
  if (p.note) out.push(p.note);
  if (s.timecode) out.push(T(`Zaman kodu: zaman çizelgesi ${s.timelineStart}'da başlıyor, saniyede ${s.fps} kare (değiştirmek: "saniyede 30 kare" ya da config profiles.${p.id}).`, `Timecode: the timeline starts at ${s.timelineStart}, ${s.fps} frames a second (change: "30 fps" or config profiles.${p.id}).`));
  for (const c of p.commands) {
    const d = c.do || {};
    const action = d.menu ? `menu "${d.menu}"${d.key ? ` (${d.key})` : ''}` : d.key || (d.keys || []).join(', ') || (d.steps ? 'steps' : d.timecode !== undefined ? `timecode ${d.timecode}` : '');
    const flags = [c.instant && T('anında', 'instant'), c.count && T('sayılı', 'count'), c.repeatable && T('tekrarlanır', 'repeatable')].filter(Boolean).join(', ');
    out.push(`• ${labelOf(c)} [${c.id}] → ${action}${flags ? ` · ${flags}` : ''}`);
    out.push(`    tr: ${(c.say.tr || []).join(' / ')}`);
    if (c.say.en?.length) out.push(`    en: ${c.say.en.join(' / ')}`);
    if (c.note) out.push(`    ${c.note}`);
  }
  return out.join('\n');
}
