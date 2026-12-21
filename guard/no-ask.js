// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// "Sormadan yap" (no-ask) mode. By default Handry asks the user before risky actions; with this mode on it
// does everything without judging risk at all (no Jev risk question, no word list, no card, no phone): that
// is where the speed comes from. Still asked: money (confirm.noAskKeepsMoney, default true) and consent
// questions passed keep: true (reading a login code).
//
// The state is ~/.jevis/no-ask.json = { on: true, pid: <Handry.app's pid>, at: <ms> }, written ONLY by the
// app's menu. It holds while that app process lives (with the real ~/.jevis, only a pid that is Handry.app itself): when the app quits, the pid is gone and the mode is off;
// the server clears the file when it starts (a fresh start is the default again). Nothing here turns it on:
// no tool, route, rule, config key or environment variable does.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { AsyncLocalStorage } from 'node:async_hooks';
import { HOME, config } from '../core/config.js';
import { APP_NAME } from '../core/brand.js';
import { T } from '../core/i18n.js';
import { matchWords } from '../core/riskwords.js';

const REAL_HOME = path.join(os.homedir(), '.jevis');
const CACHE_MS = 500;
let cache = { at: 0, on: false };

// Only a process we may signal counts: EPERM (someone else's process, e.g. a reused pid) is not Handry.app.
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** The executable of a process (macOS ps gives its full path), or '' when it can't be read. */
export function commOf(pid) {
  try { return execFileSync('/bin/ps', ['-o', 'comm=', '-p', String(pid)], { encoding: 'utf-8', timeout: 2000 }).trim(); } catch { return ''; }
}

/** Is this executable the Handry app (current name only: not the old JEVIS / Foxie / Inaro)? */
export const isHandryApp = exe => String(exe || '').endsWith(`.app/Contents/MacOS/${APP_NAME}`);

// The pid already looked at with ps (once per pid, not on every call).
let checked = { pid: 0, ok: false };

/**
 * Does this state file turn the mode on? on: true, and its pid lives. With the user's real Handry folder the pid
 * must also be the Handry app itself (not any process that wrote the file); a test's own folder (JEVIS_HOME
 * elsewhere) accepts any live pid. home, strict and commOf can be given (tests).
 */
export function isOn({ home = HOME, strict = path.resolve(home) === REAL_HOME, commOf: comm = commOf } = {}) {
  let s;
  try { s = JSON.parse(fs.readFileSync(path.join(home, 'no-ask.json'), 'utf-8')); } catch { return false; }
  if (s?.on !== true || !Number.isInteger(s.pid) || s.pid <= 1 || !alive(s.pid)) return false;
  if (!strict) return true;
  if (checked.pid !== s.pid || checked.comm !== comm) {
    const exe = comm(s.pid);
    if (!exe) return false; // couldn't look: off, and looked at again next time
    checked = { pid: s.pid, comm, ok: isHandryApp(exe) };
  }
  return checked.ok;
}

/** Is the no-ask mode on? The file says so and the app that wrote it still runs. Cached ~500 ms (asked on every click). */
export function noAsk() {
  const now = Date.now();
  if (now - cache.at < CACHE_MS) return cache.on;
  const on = isOn();
  cache = { at: now, on };
  return on;
}

/** Back to the default (ask on important things): the server calls it when it starts. */
export function clearNoAsk() {
  try { fs.rmSync(path.join(HOME, 'no-ask.json'), { force: true }); } catch {}
  cache = { at: 0, on: false };
}

/** Forgets the cached answer (tests). */
export function resetNoAskCache() {
  cache = { at: 0, on: false };
}

// ---------------------------------------------------------------------------
// The money floor: a cheap word list, no Jev. A button or target whose words say pay / buy / order / subscribe
// still gets the normal question in no-ask mode (confirm.noAskKeepsMoney: false drops it).
// ---------------------------------------------------------------------------

// pay / buy / purchase / order / checkout / subscribe; öde, ödeme yap, satın al, sipariş ver, siparişi tamamla, abone ol
// (Turkish with its endings: "ödemeyi", "satın alın", "siparişi"; not "ödev").
const MONEY = /(?<![\p{L}])(?:(?:pay|payment|purchase|buy|order|checkout|check out|subscribe|öde|ödeyin)(?![\p{L}])|(?:ödeme|satın al|sipariş|abone ol)\p{L}*)/iu;

/** The money word in these words, or null. */
export function moneyWord(text) {
  // the text is made plain first (upper case Turkish, look-alike letters, invisible characters: core/riskwords.js)
  const m = matchWords(MONEY, text);
  return m ? m[0] : null;
}

/** In no-ask mode: does this target still have to be asked about (money)? → the word, or null. */
export function keepsAsking(text) {
  if (config().confirm?.noAskKeepsMoney === false) return null;
  return moneyWord(text);
}

// ---------------------------------------------------------------------------
// The log: an action done without asking says so ("Yapılanlar" shows it). core/tools.js runs each tool inside
// noAskScope; whatever skipped a question during it calls noteNoAsk, and the log line gets noAskNote.
// ---------------------------------------------------------------------------

const scope = new AsyncLocalStorage();

/** Runs fn with a list that noteNoAsk adds to. */
export const noAskScope = (list, fn) => scope.run(list, fn);

/** A question was skipped because of the mode (what: a short text of the action, optional). */
export function noteNoAsk(what = '') {
  const list = scope.getStore();
  if (list && list.length < 20) list.push(String(what || '').slice(0, 120));
}

/** The words the log line starts with when something was done without asking, or ''. */
export function noAskNote(list) {
  if (!list?.length) return '';
  return T('⚡ Sorulmadan yapıldı (sormadan yap modu)', '⚡ Done without asking (no-ask mode)');
}
