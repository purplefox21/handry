// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The brake (S20-C): a model that is stuck repeats an action that changes nothing (seen in real use: 33 useless waits,
// 112 s). Until now the only limits were prompt text and a 10-minute turn timer. The brake counts, in code, the actions
// whose result says "nothing changed" and answers in three steps:
//   3rd in a row            the tool result ends with an instruction (do not repeat; read again, try another control,
//                           or say what blocks you); a 5th adds "one more and the job stops";
//   same action, 4th time   refused without running (same tool, same resolved target or a point within ~1 % of the
//                           picture, same text or keys);
//   6th in a row            the job is stopped (writeSignal → the app: the pilot's turn is interrupted, the worker's
//                           job is halted; no STOP file, so the session stays usable) and the user gets one short line.
// Only `changed === false` is counted: the action tools say what they changed (hands/desktop.js › treeDiff for Mac
// windows, hands/browser.js › pageSig for pages); `null` / missing = unknown (a window that is only a picture, a failed
// read, no earlier read) and never counts. Scrolling and navigation keys are "soft": an instruction, never a refusal or
// a stop (the end of a list changes nothing). Waits have their own rule: the same text waited for 3 times, or more than
// ~60 s of waiting in all without anything changing → instruction, then refusal (a picture-change wait in a game
// against someone gets 300 s); a model that goes on calling after refusals is stopped too. Reads, files, volume, music,
// memory, watchers, wait_for_user… are never counted.
// Resets: any change, a read that shows something new, 90 s without actions, a new user turn (the pilot's MCP process
// outlives turns: the app writes ~/.jevis/brake-turn.json when a turn begins; markTurn / readTurn). The pilot also gets
// a plain note after 15 tool calls in one turn (hand it to the worker with WORK:), never a cut.
// Where it runs: only in an MCP process of a model (mcp/server.js calls enable()); the app's own fast path, loops and
// triggers call callTool in the app process and are never braked, and the tools a braked tool runs inside itself
// (handry_do) are not either (inside). Config `brake`; JEVIS_BRAKE=off for one run.
// Logging: the existing action log gets a row "brake: …" with the tool and the counts, no text.
import fs from 'node:fs';
import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { config, HOME, loadState } from './config.js';
import { T } from './i18n.js';
import { APP_NAME } from './brand.js';

export const DEFAULTS = {
  enabled: true,
  warnAfter: 3,          // unchanged actions in a row → the instruction
  refuseAfter: 3,        // the same action unchanged this many times → the next one is refused
  stopAfter: 6,          // unchanged actions in a row (refused ones count) → the job stops
  idleSeconds: 90,       // without tracked calls this long → everything starts again
  waitSame: 3,           // the same wait (text) this many times without a change → instruction; the next one refused
  waitSeconds: 60,       // waiting in all without a change → instruction, then refusal
  waitChangeSeconds: 300, // the same for desktop_wait change: true (the other player's move): a longer leash (instruction here, refusal at twice)
  waitRefusalsToStop: 4, // refused waits in a row → the job stops
  pilotCalls: 15,        // tool calls in one pilot turn → "hand it to the worker" (never a cut)
  pointPercent: 1        // two clicks this close (percent of the picture) are the same click
};

/** Settings: defaults ← config `brake` ← JEVIS_BRAKE=off|on. */
export function brakeSettings(env = process.env, cfg = config().brake) {
  const c = cfg && typeof cfg === 'object' ? cfg : {};
  const num = (k, min = 0) => (Number.isFinite(Number(c[k])) && c[k] !== null && c[k] !== '' && Number(c[k]) >= min ? Number(c[k]) : DEFAULTS[k]);
  return {
    enabled: env.JEVIS_BRAKE === 'off' ? false : env.JEVIS_BRAKE === 'on' ? true : c.enabled !== false,
    warnAfter: num('warnAfter', 1), refuseAfter: num('refuseAfter', 1), stopAfter: num('stopAfter', 2), idleSeconds: num('idleSeconds', 1),
    waitSame: num('waitSame', 1), waitSeconds: num('waitSeconds', 1), waitChangeSeconds: num('waitChangeSeconds', 1),
    waitRefusalsToStop: num('waitRefusalsToStop', 1), pilotCalls: num('pilotCalls', 1), pointPercent: num('pointPercent', 0.1)
  };
}
export function brakeOff() { return !brakeSettings().enabled; }

// ---------------------------------------------------------------------------------------------------------------
// What a tool is to the brake

const ACT = new Set(['browser_click', 'browser_type', 'browser_select', 'browser_check', 'browser_press', 'browser_upload',
  'desktop_click', 'desktop_type', 'desktop_key', 'desktop_click_at', 'desktop_drag', 'desktop_focus_window', 'window_arrange']);
const SOFT = new Set(['browser_scroll', 'desktop_scroll']);
const WAIT = new Set(['desktop_wait', 'browser_wait']);
// reading, looking and going somewhere: a result that shows something new (another page, another window) starts over
const READ = new Set(['browser_read', 'desktop_read', 'desktop_screenshot', 'desktop_look', 'browser_screenshot', 'browser_verify', 'browser_table', 'desktop_windows', 'desktop_apps', 'screen_marks',
  'browser_open', 'browser_back', 'browser_tabs', 'desktop_open_app', 'desktop_space']);
const USER = new Set(['wait_for_user']);
// keys that move around without changing anything at an edge (the end of a list, the first character of a field)
const NAV_KEY = /^(?:up|down|left|right|arrow(?:up|down|left|right)|page(?:up|down)|home|end|space|spacebar|tab|pgup|pgdn)$/i;

const lastKey = keys => String(keys ?? '').split('+').pop().trim();
const isNavKeys = keys => NAV_KEY.test(lastKey(keys));

/** 'act' | 'soft' | 'wait' | 'read' | 'user' | 'other' */
export function classify(name, args = {}) {
  if (SOFT.has(name)) return 'soft';
  if (name === 'desktop_key') return isNavKeys(args.keys) ? 'soft' : 'act';
  if (name === 'browser_press') return isNavKeys(args.key) ? 'soft' : 'act';
  if (ACT.has(name)) return 'act';
  if (WAIT.has(name)) return 'wait';
  if (READ.has(name)) return 'read';
  if (USER.has(name)) return 'user';
  return 'other';
}

const fold = s => String(s ?? '').toLocaleLowerCase('tr').replace(/\s+/g, ' ').trim();
const clip = (s, n = 60) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const REST_OMIT = new Set(['target', 'x', 'y', 'text', 'from', 'to', 'from_x', 'from_y', 'to_x', 'to_y']);

/** The identity of an action, for "the same action again": { tool, target, res, rest, x, y }. res: the element it resolved to. */
export function actionKey(name, args = {}, element = '') {
  const rest = {};
  for (const [k, v] of Object.entries(args)) if (!REST_OMIT.has(k) && v !== undefined) rest[k] = v;
  const hasPoint = Number.isFinite(Number(args.x)) && Number.isFinite(Number(args.y)) && args.x !== undefined;
  const target = fold(args.target ?? [args.from ?? [args.from_x, args.from_y].filter(v => v !== undefined).join(','), args.to ?? [args.to_x, args.to_y].filter(v => v !== undefined).join(',')].join('>'));
  return {
    tool: name,
    target: target === '>' ? '' : target,
    res: fold(element),
    label: String(element ?? ''),
    // the text typed counts as part of the action (typing something else in the same field is not "the same")
    rest: JSON.stringify(rest) + (args.text !== undefined ? `|${fold(args.text)}` : ''),
    ...(hasPoint ? { x: Number(args.x), y: Number(args.y) } : {})
  };
}

function sameAction(a, b, tolOf) {
  if (!a || !b || a.tool !== b.tool || a.rest !== b.rest) return false;
  if (a.x !== undefined || b.x !== undefined) {
    if (a.x === undefined || b.x === undefined) return false;
    const tol = tolOf();
    return Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol;
  }
  const mine = [a.target, a.res].filter(Boolean);
  const theirs = [b.target, b.res].filter(Boolean);
  if (!mine.length && !theirs.length) return true; // keys, no target at all
  return mine.some(m => theirs.includes(m));
}

/** What the action was, in words for the user (no typed text: it could be anything). */
export function describeAction(name, args = {}, element = '') {
  const el = clip(element || args.target || '');
  if (name === 'desktop_click_at') return T(`(${Math.round(args.x)}, ${Math.round(args.y)}) noktasına tıklamak`, `clicking at (${Math.round(args.x)}, ${Math.round(args.y)})`);
  if (name === 'desktop_key') return T(`${clip(args.keys, 30)} tuşlarına basmak`, `pressing ${clip(args.keys, 30)}`);
  if (name === 'browser_press') return T(`${clip(args.key, 30)} tuşuna basmak`, `pressing ${clip(args.key, 30)}`);
  if (name === 'desktop_wait' || name === 'browser_wait') return args.change ? T('ekranın değişmesini beklemek', 'waiting for the screen to change') : args.text ? T(`"${clip(args.text, 40)}" yazısını beklemek`, `waiting for "${clip(args.text, 40)}"`) : T('beklemek', 'waiting');
  if (name === 'desktop_type' || name === 'browser_type') return el ? T(`"${el}" alanına yazmak`, `typing into "${el}"`) : T('yazmak', 'typing');
  if (name === 'desktop_drag') return T('sürüklemek', 'dragging');
  if (name === 'browser_scroll' || name === 'desktop_scroll') return T('kaydırmak', 'scrolling');
  return el ? T(`"${el}" öğesini kullanmak (${name})`, `using "${el}" (${name})`) : name;
}

// ---------------------------------------------------------------------------------------------------------------
// The texts

const textInstruct = n => T(
  `⚠️ ${APP_NAME} freni: üst üste ${n} hareket sonrası hiçbir şey değişmedi. Aynısını tekrarlama. Pencereyi / sayfayı yeniden oku, başka bir öğeyi dene ya da kullanıcıya seni neyin engellediğini söyle.`,
  `⚠️ ${APP_NAME} brake: nothing has changed after ${n} actions in a row. Do not repeat it. Read the window / page again, try another control, or tell the user what blocks you.`);
const textLast = n => T(
  `⚠️ ${APP_NAME} freni: ${n} hareket üst üste hiçbir şeyi değiştirmedi. Bir tane daha olursa iş durdurulur. Başka bir yol dene ya da kullanıcıya neyin engellediğini söyle.`,
  `⚠️ ${APP_NAME} brake: ${n} actions in a row changed nothing. One more and the job is stopped. Try another way, or tell the user what blocks you.`);
const textSoft = n => T(
  `ℹ️ ${n} kaydırma / gezinme üst üste hiçbir şeyi değiştirmedi; muhtemelen sonuna geldin. Tekrarlama.`,
  `ℹ️ ${n} scrolls / navigation keys in a row changed nothing; this is probably the end. Do not repeat it.`);
const textRefuse = (what, n) => T(
  `⛔ Yapılmadı: aynı hareket (${what}) ${n} kez denendi ve hiçbir şey değişmedi. Tekrarlama; pencereyi / sayfayı oku, başka bir öğe dene ya da kullanıcıya neyin engellediğini söyle.`,
  `⛔ Not done: the same action (${what}) was tried ${n} times and nothing changed. Do not repeat it; read the window / page, try another control, or tell the user what blocks you.`);
const textStop = () => T(
  `⛔ ${APP_NAME} freni bu işi durdurdu: hareketler üst üste hiçbir şeyi değiştirmedi. Artık araç çağırma; kullanıcıya tek cümleyle neye takıldığını söyle.`,
  `⛔ The ${APP_NAME} brake stopped this job: the actions in a row changed nothing. Call no more tools; tell the user in one sentence what you got stuck on.`);
const textWait = (what, ms) => T(
  `⚠️ ${APP_NAME} freni: ${what} için ${Math.round(ms / 1000)} sn boşuna beklendi, bir şey değişmedi. Aynı beklemeyi tekrarlama; ekrana bak (desktop_read / desktop_screenshot), neyin engellediğini anla ya da kullanıcıya söyle.`,
  `⚠️ ${APP_NAME} brake: ${Math.round(ms / 1000)} s of waiting for ${what} and nothing changed. Do not wait the same way again; look at the screen (desktop_read / desktop_screenshot), find out what blocks it, or tell the user.`);
const textWaitRefuse = what => T(
  `⛔ Yapılmadı: ${what} için beklemek bir şey değiştirmiyor. Bir daha bekleme; ekrana bak ya da kullanıcıya neyin engellediğini söyle.`,
  `⛔ Not done: waiting for ${what} changes nothing. Do not wait again; look at the screen or tell the user what blocks it.`);
const textPilot = n => T(
  `ℹ️ ${APP_NAME} freni: bu turda ${n} araç çağrısı yaptın. Bu kadar süren iş çalışanındır: bu adımı bitir, sonra cevabını son satırda "WORK: <görev>" ile bitir; kendin sürdürme.`,
  `ℹ️ ${APP_NAME} brake: this turn has used ${n} tool calls. A job this long belongs to the worker: finish this step, then end your reply with a "WORK: <task>" line; do not go on yourself.`);

/** The one short line for the user when the job is stopped. */
export function stopLine(sig) {
  const what = clip(sig?.what || '', 70);
  if (sig?.reason === 'wait') return T(`Takıldım: ${what || 'bekleme'} sonuç vermedi. Durdum.`, `I got stuck: ${what || 'the wait'} led nowhere. I stopped.`);
  return T(`Takıldım: ${what || 'bir hareket'} ${sig?.n || ''} kez denendi, hiçbir şey değişmedi. Durdum.`.replace(/ {2}/g, ' '), `I got stuck: ${what || 'an action'} was tried ${sig?.n || 'several'} times and nothing changed. I stopped.`);
}

// ---------------------------------------------------------------------------------------------------------------
// The state machine (pure; the clock, the turn and the signal are injected)

/**
 * opts: now () => ms; settings (default brakeSettings()); role 'pilot' | 'worker' | 'external'; turn () => any (changes when
 * a new user turn begins); pictureSize () => { w, h } (the last screenshot; default 1000×1000); onSignal (sig) (the stop,
 * to the app); onEvent (ev) ({ kind: 'instruct' | 'refuse' | 'stop' | 'soft' | 'wait' | 'pilot', tool, n }: for the log).
 */
export function createBrake({ now = Date.now, settings = brakeSettings(), role = 'external', turn = () => 0, pictureSize = () => null, onSignal = () => {}, onEvent = () => {} } = {}) {
  const S = settings;
  const fresh = () => ({
    streak: 0, same: null, soft: 0,
    wait: { key: '', n: 0, ms: 0, msChange: 0, refused: 0, warned: false, warnedChange: false },
    reads: {}, calls: 0, halted: false, lastAt: 0
  });
  let st = fresh();
  st.turn = turn();
  const tol = () => { const p = pictureSize(); const big = Math.max(Number(p?.w) || 1000, Number(p?.h) || 1000); return Math.max(2, (S.pointPercent / 100) * big); };

  function resetAll() {
    st.streak = 0; st.same = null; st.soft = 0;
    st.wait = { key: '', n: 0, ms: 0, msChange: 0, refused: 0, warned: false, warnedChange: false };
  }
  // idle: only at the start of a call (a long wait must not look like a pause before its own result is counted)
  function sync(idle = true) {
    const t = turn();
    if (t !== st.turn) { const reads = st.reads; st = fresh(); st.reads = reads; st.turn = t; return; }
    if (idle && st.lastAt && now() - st.lastAt > S.idleSeconds * 1000) { resetAll(); st.halted = false; }
  }
  function stop({ tool, what, n, reason = 'streak' }) {
    st.halted = true;
    st.lastAt = now();
    const sig = { id: `b${now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, at: now(), role, tool, what, n, reason };
    sig.line = stopLine(sig);
    try { onSignal(sig); } catch {}
    try { onEvent({ kind: 'stop', tool, n, reason }); } catch {}
    return sig;
  }

  return {
    get state() { return st; },
    /** Before a tool runs: null (go ahead) or { refuse: text, kind }. */
    before(name, args = {}) {
      sync();
      if (st.halted) { try { onEvent({ kind: 'refuse', tool: name, n: st.streak, halted: true }); } catch {} return { refuse: textStop(), kind: 'halted' }; }
      const cls = classify(name, args);
      if (cls !== 'other') st.lastAt = now();
      if (cls === 'act') {
        const k = actionKey(name, args);
        if (st.same && st.same.n >= S.refuseAfter && sameAction(st.same.key, k, tol)) {
          st.lastAt = now();
          st.streak++;
          try { onEvent({ kind: 'refuse', tool: name, n: st.streak }); } catch {}
          const text = textRefuse(describeAction(name, args, st.same.key.label), st.same.n) + (st.streak === S.stopAfter - 1 ? `\n${textLast(st.streak)}` : '');
          if (st.streak >= S.stopAfter) { stop({ tool: name, what: describeAction(name, args, st.same.key.label), n: st.same.n }); return { refuse: `${text}\n${textStop()}`, kind: 'stop' }; }
          return { refuse: text, kind: 'same' };
        }
      } else if (cls === 'wait') {
        const w = st.wait;
        const key = waitKey(name, args);
        // (the call that crosses a line still runs and gets the instruction from after(); the next one is refused)
        const tooMany = !args.change && w.key === key && w.n >= S.waitSame && w.warned;
        const tooLong = args.change ? w.msChange >= S.waitChangeSeconds * 2000 : w.warned && w.ms >= S.waitSeconds * 1000;
        if (tooMany || tooLong) {
          st.lastAt = now();
          w.refused++;
          try { onEvent({ kind: 'refuse', tool: name, n: w.refused, wait: true }); } catch {}
          const what = describeAction(name, args);
          const text = textWaitRefuse(what);
          if (w.refused >= S.waitRefusalsToStop) { stop({ tool: name, what, n: w.refused, reason: 'wait' }); return { refuse: `${text}\n${textStop()}`, kind: 'stop' }; }
          return { refuse: text, kind: 'wait' };
        }
      }
      return null;
    },
    /**
     * After a tool ran. res: { ok, changed (true | false | null | undefined), element (the name it resolved to), fingerprint
     * (a read's result), ms (how long a wait took) }. Returns { note } (text for the end of the result) or null.
     */
    after(name, args = {}, res = {}) {
      sync(false);
      const cls = classify(name, args);
      const notes = [];
      st.calls++;
      if (role === 'pilot' && st.calls >= S.pilotCalls && (st.calls - S.pilotCalls) % 10 === 0) {
        notes.push(textPilot(st.calls));
        try { onEvent({ kind: 'pilot', tool: name, n: st.calls }); } catch {}
      }
      if (cls === 'other') return notes.length ? { note: notes.join('\n') } : null;
      st.lastAt = now();
      if (st.halted) return notes.length ? { note: notes.join('\n') } : null;

      if (cls === 'user') resetAll();
      else if (cls === 'read') {
        if (res.fingerprint !== undefined && st.reads[name] !== res.fingerprint) { st.reads[name] = res.fingerprint; resetAll(); }
      } else if (cls === 'act' || cls === 'soft') {
        if (res.ok === false || (res.changed !== true && res.changed !== false)) { /* unknown: never counted */ }
        else if (res.changed === true) resetAll();
        else if (cls === 'soft') {
          st.soft++;
          if (st.soft % S.warnAfter === 0) { notes.push(textSoft(st.soft)); try { onEvent({ kind: 'soft', tool: name, n: st.soft }); } catch {} }
        } else {
          st.streak++;
          const key = actionKey(name, args, res.element);
          if (st.same && sameAction(st.same.key, key, tol) && st.same.key.res === key.res) st.same.n++; else st.same = { key, n: 1 };
          const what = describeAction(name, args, res.element);
          if (st.streak >= S.stopAfter) {
            stop({ tool: name, what, n: st.same.n });
            notes.push(textStop());
          } else if (st.streak === S.warnAfter) {
            notes.push(textInstruct(st.streak)); try { onEvent({ kind: 'instruct', tool: name, n: st.streak }); } catch {}
          } else if (st.streak === S.stopAfter - 1 && st.streak > S.warnAfter) {
            notes.push(textLast(st.streak)); try { onEvent({ kind: 'instruct', tool: name, n: st.streak }); } catch {}
          }
        }
      } else if (cls === 'wait') {
        const w = st.wait;
        const change = Boolean(args.change);
        const timedOut = res.ok === false && (res.code === 'TIMEOUT' || res.code === 'NOT_FOUND');
        // unchanged: the picture didn't change / the text didn't show up / a plain sleep; found or changed: the world moved
        const unchanged = change ? res.changed === false : args.text ? timedOut : res.ok !== false;
        const moved = change ? res.changed === true : args.text ? res.ok !== false : false;
        if (moved) resetAll();
        else if (unchanged) {
          const key = waitKey(name, args);
          const ms = Math.max(0, Number(res.ms) || 0);
          const what = describeAction(name, args);
          if (change) {
            w.msChange += ms;
            if (w.msChange >= S.waitChangeSeconds * 1000 && !w.warnedChange) { w.warnedChange = true; notes.push(textWait(what, w.msChange)); try { onEvent({ kind: 'wait', tool: name, n: w.n }); } catch {} }
          } else {
            w.n = w.key === key ? w.n + 1 : 1; w.key = key;
            w.ms += ms;
            if ((w.n === S.waitSame || w.ms >= S.waitSeconds * 1000) && !(w.warned && w.n !== S.waitSame)) {
              w.warned = true;
              notes.push(textWait(what, w.ms)); try { onEvent({ kind: 'wait', tool: name, n: w.n }); } catch {}
            }
          }
        }
      }
      return notes.length ? { note: notes.join('\n') } : null;
    },
    /** A new user turn began (a test or an app that knows it can say so directly). */
    newTurn() { const reads = st.reads; st = fresh(); st.reads = reads; st.turn = turn(); },
    reset() { st = fresh(); st.turn = turn(); }
  };
}

function waitKey(name, args) { return `${name}|${fold(args.text)}|${args.gone ? 'gone' : ''}|${args.change ? 'change' : ''}`; }

// ---------------------------------------------------------------------------------------------------------------
// The process-wide brake (an MCP process of a model) and the files between that process and the app

const SIGNAL_FILE = () => path.join(HOME, 'brake.json');
const TURN_FILE = () => path.join(HOME, 'brake-turn.json');

/** The app, when a new user turn of the pilot begins: the pilot's MCP process reads it (readTurn). */
export function markTurn(at = Date.now()) {
  try { fs.mkdirSync(HOME, { recursive: true }); fs.writeFileSync(TURN_FILE(), JSON.stringify({ n: `${at.toString(36)}`, at })); } catch {}
}
let turnCache = { mtime: 0, n: 0 };
/** In the MCP process: which turn is it? (a tiny file, one stat per call; 0 when the app never wrote one) */
export function readTurn() {
  try {
    const f = TURN_FILE();
    const m = fs.statSync(f).mtimeMs;
    if (m !== turnCache.mtime) turnCache = { mtime: m, n: JSON.parse(fs.readFileSync(f, 'utf-8')).n ?? m };
    return turnCache.n;
  } catch { return 0; }
}

/** The MCP process tells the app the job must stop. */
export function writeSignal(sig) {
  try { fs.mkdirSync(HOME, { recursive: true }); fs.writeFileSync(SIGNAL_FILE(), JSON.stringify(sig)); } catch {}
}

/**
 * The app: calls onSignal(sig) once for every stop an MCP process wrote after this was started (polled by file time;
 * only role 'pilot' / 'worker' signals: a Claude Code session using the MCP server alone never stops anything of the app).
 * Returns a function that ends the watching.
 */
export function watchSignals({ onSignal, intervalMs = 500, since = Date.now() } = {}) {
  let seen = '';
  let mtime = 0;
  const tick = () => {
    try {
      const f = SIGNAL_FILE();
      const m = fs.statSync(f).mtimeMs;
      if (m === mtime) return;
      mtime = m;
      const sig = JSON.parse(fs.readFileSync(f, 'utf-8'));
      if (!sig?.id || sig.id === seen || !(sig.at >= since)) return;
      seen = sig.id;
      if (sig.role !== 'pilot' && sig.role !== 'worker') return;
      onSignal(sig);
    } catch {}
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

let logger = () => {};
/** The action log's writer for the brake's rows (core/tools.js sets it: rows carry the tool and the counts, no text). */
export function setLogger(fn) { logger = typeof fn === 'function' ? fn : () => {}; }
/** The last screenshot's size (its pixels are what desktop_click_at takes), for "within 1 % of the picture". */
function lastPictureSize() {
  try { const i = loadState().shot?.image; return i?.w ? { w: i.w, h: i.h } : null; } catch { return null; }
}

let current = null;
/** Called by mcp/server.js: this process is a model's hands; the brake applies to its tool calls. */
export function enable(opts = {}) {
  const settings = opts.settings || brakeSettings();
  if (!settings.enabled) { current = null; return null; }
  const role = opts.role || (process.env.JEVIS_TOOLSET === 'pilot' ? 'pilot' : process.env.JEVIS_TOOLSET ? 'worker' : 'external');
  current = createBrake({
    settings, role,
    turn: opts.turn || (role === 'pilot' ? readTurn : () => 0),
    now: opts.now,
    pictureSize: opts.pictureSize || lastPictureSize,
    onEvent: opts.onEvent || (ev => logger(ev)),
    onSignal: opts.onSignal || (sig => writeSignal({ ...sig, run: process.env.JEVIS_RUN_ID || '' }))
  });
  return current;
}
export function disable() { current = null; }
/** The brake of this process (null: not enabled, or switched off by JEVIS_BRAKE / the config). */
export function brakeNow() { return current && brakeSettings().enabled ? current : null; }

/** Set while a braked tool runs: the tools it calls itself (handry_do's fast path) are the user's own commands. */
export const inside = new AsyncLocalStorage();
