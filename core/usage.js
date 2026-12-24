// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The usage counter: how many tokens the talker, the pilot (the single mind) and the worker used, so the user can compare this hour,
// today and this week (Settings › Kullanım, `node cli.js usage`, GET /api/usage).
// One JSON line per model turn in ~/.jevis/usage/<YYYY-MM-DD>.jsonl (local date): numbers and names only,
// never the words that were said. Jev is not a token model: its calls are counted in memory and written as
// one line a minute. Writing is fire and forget (never throws, never holds up a turn); day files older
// than 60 days go when a new day's file is first written.
import fs from 'node:fs';
import path from 'node:path';
import { HOME, homeDir } from './config.js';
import { T, lang } from './i18n.js';
import { PREP_CODES } from './prepare.js';

const KEEP_DAYS = 60;
const DAY = 24 * 60 * 60 * 1000;
const dir = () => path.join(HOME, 'usage');
const pad = n => String(n).padStart(2, '0');
/** The local date of a moment: "2026-12-16". */
export const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const fileOf = t => path.join(dir(), `${dayKey(t)}.jsonl`);

const count = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n) : 0; };
const money = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n * 1e6) / 1e6 : 0; };
const name = v => String(v || '').replace(/[^\w.\-:/[\]]/g, '').slice(0, 60);

/** The keys a line may have (tests check that nothing else is ever written). */
export const LINE_KEYS = ['t', 'who', 'model', 'in', 'out', 'cr', 'cw', 'n', 'cost', 'ms', 'act'];

/** One line, from what a caller gives: unknown keys and text are dropped. */
function lineOf({ who, model, input, output, cacheRead, cacheWrite, costUsd, ms, turns = 1, act } = {}, now = Date.now()) {
  const line = { t: now, who: name(who) || 'unknown', model: name(model) || 'unknown', in: count(input), out: count(output), cr: count(cacheRead), cw: count(cacheWrite), n: count(turns) };
  if (money(costUsd)) line.cost = money(costUsd);
  if (count(ms)) line.ms = count(ms);
  if (act) line.act = true;
  return line;
}

let queue = Promise.resolve();
const seenDays = new Set();

async function append(line) {
  const file = fileOf(line.t);
  await fs.promises.mkdir(dir(), { recursive: true });
  const day = dayKey(line.t);
  if (!seenDays.has(day)) {
    seenDays.add(day);
    const isNew = await fs.promises.access(file).then(() => false, () => true);
    if (isNew) await removeOld(line.t);
  }
  await fs.promises.appendFile(file, `${JSON.stringify(line)}\n`);
}

async function removeOld(now) {
  const oldest = dayKey(now - KEEP_DAYS * DAY);
  for (const f of await fs.promises.readdir(dir()).catch(() => [])) {
    const m = f.match(/^(\d{4}-\d\d-\d\d)\.jsonl$/);
    if (m && m[1] < oldest) await fs.promises.unlink(path.join(dir(), f)).catch(() => {});
  }
}

/**
 * Writes one usage line: { who: 'talker' | 'pilot' | 'worker' | 'eye' (the watcher and desktop_look, core/eye.js) | 'jev', model, input, output, cacheRead, cacheWrite,
 * costUsd?, ms?, turns?, act? }. Never throws, returns at once; `now` is for the tests.
 */
export function recordUsage(rec, { now = Date.now() } = {}) {
  try {
    const line = lineOf(rec, now);
    queue = queue.then(() => append(line)).catch(() => {});
  } catch {}
}

/** Resolves when every line asked for so far is on disk (tests, the CLI). */
export function flushUsage() { flushJev(); return queue; }

// ---------------------------------------------------------------------------------------------------------------
// Jev: calls only, one line a minute.

let jevCalls = 0;
let jevTimer = null;
let exitHooked = false;

function flushJev(now = Date.now()) {
  clearTimeout(jevTimer);
  jevTimer = null;
  if (!jevCalls) return;
  const n = jevCalls;
  jevCalls = 0;
  recordUsage({ who: 'jev', model: 'jev', turns: n }, { now });
}

/** One Jev call (core/jev.js › ask). */
export function countJev() {
  try {
    jevCalls++;
    if (!jevTimer) { jevTimer = setTimeout(() => flushJev(), 60000); jevTimer.unref?.(); }
    if (!exitHooked) {
      exitHooked = true;
      // the last minute's calls when the server stops (sync: the process is going)
      process.once('exit', () => {
        if (!jevCalls) return;
        try { fs.mkdirSync(dir(), { recursive: true }); fs.appendFileSync(fileOf(Date.now()), `${JSON.stringify(lineOf({ who: 'jev', model: 'jev', turns: jevCalls }))}\n`); } catch {}
      });
    }
  } catch {}
}

// ---------------------------------------------------------------------------------------------------------------
// The talk routing record (S15, for diagnosis: which way each utterance went and how long it took). One JSON line per
// utterance in ~/.jevis/talk/<YYYY-MM-DD>.jsonl: numbers, flags and short route names only, never the words. Day
// files older than 14 days go when a new day's file is first written.

const TALK_KEEP_DAYS = 14;
/** The keys a talk line may have (tests check that nothing else is ever written). */
export const TALK_KEYS = ['t', 'kind', 'path', 'source', 'ms', 'heardMs', 'open', 'named', 'explicit', 'strict', 'duringJob', 'conf', 'words', 'img', 'imgWhy', 'waitMs', 'screenMs', 'picMs', 'prep'];
// (S17) why the pilot's message carried the window's picture: a fixed code (core/sight.js › IMG_WHY), never words
const IMG_WHY_CODES = new Set(['asked', 'app', 'title', 'empty', 'few', 'deictic', 'new', 'miss', 'thin', 'always']);
// what became of the preparation while the user was still talking (core/prepare.js): a fixed code too
const PREP = new Set(PREP_CODES);
const tag = v => (v == null ? null : String(v).replace(/[^a-z_]/gi, '').slice(0, 24) || null);
const flag = v => (v == null ? null : Boolean(v));
const num = v => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
const talkDir = () => path.join(homeDir(), 'talk');
let talkQueue = Promise.resolve();
const talkDays = new Set();

/** One utterance's route: { t, kind, path, source, ms, heardMs, open, named, explicit, strict, duringJob, conf, words, img (0/1: the
 *  pilot's message carried the window's picture), imgWhy (why one was wanted: a code of IMG_WHY_CODES), waitMs (getting the
 *  pilot's message ready: screenMs for the screen block, picMs more for the pointer and the picture), prep (a code of
 *  PREP_CODES) }. Never throws. */
export function recordTalkRoute(rec = {}) {
  try {
    const t = typeof rec.t === 'number' ? rec.t : Date.now();
    const line = { t, kind: tag(rec.kind), path: tag(rec.path), source: tag(rec.source), ms: num(rec.ms), heardMs: num(rec.heardMs), open: flag(rec.open), named: flag(rec.named), explicit: flag(rec.explicit), strict: flag(rec.strict), duringJob: flag(rec.duringJob), conf: num(rec.conf), words: num(rec.words), img: rec.img == null ? null : rec.img ? 1 : 0, imgWhy: IMG_WHY_CODES.has(rec.imgWhy) ? rec.imgWhy : null, waitMs: num(rec.waitMs), screenMs: num(rec.screenMs), picMs: num(rec.picMs), prep: PREP.has(rec.prep) ? rec.prep : null };
    talkQueue = talkQueue.then(async () => {
      const dir = talkDir();
      await fs.promises.mkdir(dir, { recursive: true });
      const day = dayKey(t);
      const file = path.join(dir, `${day}.jsonl`);
      if (!talkDays.has(day)) {
        talkDays.add(day);
        const oldest = dayKey(t - TALK_KEEP_DAYS * DAY);
        for (const f of await fs.promises.readdir(dir).catch(() => [])) {
          const m = f.match(/^(\d{4}-\d\d-\d\d)\.jsonl$/);
          if (m && m[1] < oldest) await fs.promises.unlink(path.join(dir, f)).catch(() => {});
        }
      }
      await fs.promises.appendFile(file, `${JSON.stringify(line)}\n`);
    }).catch(() => {});
  } catch {}
}

/** Resolves when every talk line asked for so far is on disk (tests). */
export function flushTalkRoutes() { return talkQueue; }

// ---------------------------------------------------------------------------------------------------------------
// Claude Code's result event → usage entries.

const fromModelUsage = (model, m = {}) => ({ model, input: count(m.inputTokens), output: count(m.outputTokens), cacheRead: count(m.cacheReadInputTokens), cacheWrite: count(m.cacheCreationInputTokens), costUsd: money(m.costUSD) });
const hasTokens = e => e.input || e.output || e.cacheRead || e.cacheWrite;

/**
 * The tokens one `result` event of the claude CLI stands for, per model.
 *  - model_usage_since_last_result (newer CLIs): exactly the calls since the previous result: used as is;
 *  - modelUsage: running total of the process (and, after --resume, of the session): minus `prev` (the last
 *    result's modelUsage of the same process); not used after a resume;
 *  - usage: the main loop only (per turn in a streaming session): the last way.
 * Returns { entries, snapshot } (snapshot: this result's modelUsage, the next prev).
 */
export function fromClaudeResult(ev, { prev = {}, resumed = false, model = '' } = {}) {
  const snapshot = ev?.modelUsage && typeof ev.modelUsage === 'object' ? ev.modelUsage : prev;
  let entries = [];
  try {
    if (ev?.model_usage_since_last_result && typeof ev.model_usage_since_last_result === 'object') {
      entries = Object.entries(ev.model_usage_since_last_result).map(([m, u]) => fromModelUsage(m, u));
    } else if (ev?.modelUsage && typeof ev.modelUsage === 'object' && !resumed) {
      entries = Object.entries(ev.modelUsage).map(([m, u]) => {
        const now = fromModelUsage(m, u);
        const before = fromModelUsage(m, prev?.[m]);
        return { model: m, input: Math.max(0, now.input - before.input), output: Math.max(0, now.output - before.output), cacheRead: Math.max(0, now.cacheRead - before.cacheRead), cacheWrite: Math.max(0, now.cacheWrite - before.cacheWrite), costUsd: Math.max(0, now.costUsd - before.costUsd) };
      });
    } else if (ev?.usage && typeof ev.usage === 'object') {
      const u = ev.usage;
      entries = [{ model: model || 'claude', input: count(u.input_tokens), output: count(u.output_tokens), cacheRead: count(u.cache_read_input_tokens), cacheWrite: count(u.cache_creation_input_tokens), costUsd: 0 }];
    }
  } catch { entries = []; }
  return { entries: entries.filter(hasTokens), snapshot };
}

/** Writes the entries of one turn: the first carries the turn, the others (a second model in the same turn) none. */
export function recordEntries(who, entries, { ms, act, now } = {}) {
  try {
    (entries || []).forEach((e, i) => recordUsage({ ...e, who, ms: i ? 0 : ms, act, turns: i ? 0 : 1 }, now ? { now } : {}));
  } catch {}
}

// ---------------------------------------------------------------------------------------------------------------
// The summary

const empty = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, turns: 0, costUsd: 0 });
const add = (s, l) => {
  s.input += l.in || 0; s.output += l.out || 0; s.cacheRead += l.cr || 0; s.cacheWrite += l.cw || 0;
  s.total += (l.in || 0) + (l.out || 0) + (l.cr || 0) + (l.cw || 0);
  s.turns += l.n || 0;
  s.costUsd += l.cost || 0;
};

/** What really counts against the limit: read fresh (input + cache write) and written (output); cache reads apart. */
const freshOf = s => s.input + s.cacheWrite + s.output;

/** "Sonnet 5.5" for "claude-sonnet-5-5" (also with a date or "[1m]" after it); other ids as they are. */
export function displayName(id = '') {
  const m = String(id).match(/^claude-(haiku|sonnet|opus|fable)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[1m\])?$/i);
  if (m) return `${m[1][0].toUpperCase()}${m[1].slice(1).toLowerCase()} ${m[2]}${m[3] ? `.${m[3]}` : ''}`;
  if (!id || id === 'claude' || id === 'unknown') return 'Claude';
  // other brains ("gemini-4-hydrogen-low" → "Gemini 4 Hydrogen Low")
  return String(id).split(/[-_]/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
}

function windowOf(lines) {
  const w = { ...empty(), jevCalls: 0, byWho: {}, byModel: {}, answers: 0, jobs: 0, fastAnswers: 0 };
  const who = {};
  for (const l of lines) {
    if (l.who === 'jev') { w.jevCalls += l.n || 0; (w.byWho.jev ??= empty()).turns += l.n || 0; continue; }
    add(w, l);
    add(w.byWho[l.who] ??= empty(), l);
    add(w.byModel[l.model] ??= empty(), l);
    if (l.who === 'talker') { w.answers += l.n || 0; if (l.act) w.fastAnswers += l.n || 0; }
    // the single mind (core/pilot.js): its turns are answers too (it talks and acts in one)
    if (l.who === 'pilot') w.answers += l.n || 0;
    if (l.who === 'worker') w.jobs += l.n || 0;
    const m = (who[l.model] ??= {});
    m[l.who] = (m[l.who] || 0) + (l.in || 0) + (l.cw || 0) + (l.out || 0) + (l.cr || 0) / 100 + 1e-9;
  }
  const round = s => { s.costUsd = s.costUsd ? Math.round(s.costUsd * 1e4) / 1e4 : null; s.fresh = freshOf(s); };
  round(w);
  Object.values(w.byWho).forEach(round);
  Object.values(w.byModel).forEach(round);
  // per model, biggest first, with the part it plays (the one that used it most)
  w.models = Object.entries(w.byModel).map(([id, s]) => {
    const roles = Object.entries(who[id] || {}).sort((a, b) => b[1] - a[1]).map(([r]) => r);
    const role = roles.includes('talker') && roles.includes('worker') ? 'both' : roles.includes('pilot') && roles.includes('worker') ? 'pilot_worker' : roles[0] || 'worker';
    return { id, name: displayName(id), role, fresh: s.fresh, cacheRead: s.cacheRead, turns: s.turns };
  }).filter(m => m.fresh || m.cacheRead).sort((a, b) => b.fresh - a.fresh);
  return w;
}

function readDay(key) {
  let text = '';
  try { text = fs.readFileSync(path.join(dir(), `${key}.jsonl`), 'utf8'); } catch { return []; }
  const out = [];
  for (const raw of text.split('\n')) {
    if (!raw.trim()) continue;
    try { const l = JSON.parse(raw); if (l && typeof l.t === 'number' && typeof l.who === 'string') out.push(l); } catch {}
  }
  return out;
}

/**
 * { hour, today, week, lastWeek, weekChange } — hour: the last 60 minutes, week: the last 7 days, lastWeek:
 * the 7 before; each { input, output, cacheRead, cacheWrite, total, turns, costUsd (null when no cost was
 * reported), jevCalls, byWho, byModel } plus fresh (input + cacheWrite + output: what counts against the
 * limit), answers / fastAnswers (talker and pilot turns, the talker's ACT ones) / jobs (worker runs) and models [{ id, name, role,
 * fresh, cacheRead, turns }]. weekChange: per cent against last week on total, weekChangeFresh on fresh
 * (null without last week). view: the rows a person reads (usageView).
 */
export function usageSummary({ now = Date.now() } = {}) {
  const from = now - 14 * DAY;
  const keys = [];
  // half-day steps: a day that is 23 or 25 hours long is never skipped
  for (let t = from; t <= now; t += DAY / 2) { const k = dayKey(t); if (!keys.includes(k)) keys.push(k); }
  if (!keys.includes(dayKey(now))) keys.push(dayKey(now));
  const lines = keys.flatMap(readDay).filter(l => l.t > from && l.t <= now);
  const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
  const pick = (a, b) => windowOf(lines.filter(l => l.t > a && l.t <= b));
  const week = pick(now - 7 * DAY, now);
  const lastWeek = pick(from, now - 7 * DAY);
  const summary = {
    now,
    hour: pick(now - 60 * 60 * 1000, now),
    today: windowOf(lines.filter(l => l.t >= midnight.getTime() && l.t <= now)),
    week,
    lastWeek,
    weekChange: lastWeek.total ? Math.round(((week.total - lastWeek.total) / lastWeek.total) * 100) : null,
    // the same on the number that counts (fresh), which the page and the CLI show
    weekChangeFresh: lastWeek.fresh ? Math.round(((week.fresh - lastWeek.fresh) / lastWeek.fresh) * 100) : null
  };
  summary.view = usageView(summary);
  return summary;
}

const sameWindow = (a, b) => a.fresh === b.fresh && a.cacheRead === b.cacheRead && a.turns === b.turns;

/**
 * What a person reads, in the current language (Settings › Kullanım and `node cli.js usage` show the same):
 * { rows: [{ key, label, main, lines: [...] }], note }. "Bugün" always; "Bu saat" and "Bu hafta" only
 * when they differ from it (the week also when there is a last week to compare with). No Jev, no dollars.
 */
export function usageView(s) {
  const tok = n => formatTokens(n, lang());
  const role = r => (r === 'talker' ? T('konuşan, hızlı cevap', 'talker, quick answers') : r === 'both' ? T('konuşan ve iş yapan', 'talker and worker')
    : r === 'pilot' ? T('tek akıl, konuşur ve yapar', 'single mind, talks and acts') : r === 'pilot_worker' ? T('tek akıl ve iş yapan', 'single mind and worker')
    : r === 'eye' ? T('göz', 'eye') : T('iş yapan', 'does the work'));
  const row = (key, label, w, compare) => {
    const lines = [];
    if (!w.answers && !w.jobs && !w.fresh) {
      lines.push(T('kullanılmadı', 'not used'));
    } else {
      const counts = [];
      if (w.answers) counts.push(`${w.answers} ${T('cevap', w.answers === 1 ? 'answer' : 'answers')}${w.fastAnswers ? ` (${T('hızlı beyin', 'fast brain')}: ${w.fastAnswers})` : ''}`);
      if (w.jobs) counts.push(`${w.jobs} ${T('iş', w.jobs === 1 ? 'job' : 'jobs')}`);
      if (counts.length) lines.push(counts.join(' · '));
      if (w.models.length) lines.push(w.models.map(m => `${m.name} (${role(m.role)}): ${tok(m.fresh)}`).join(' · '));
      if (w.cacheRead) lines.push(T(`ayrıca önbellekten tekrar okunan: ${tok(w.cacheRead)} (limitten çok az düşer)`, `also re-read from cache: ${tok(w.cacheRead)} (counts very little against your limit)`));
    }
    if (compare && s.weekChangeFresh !== null) lines.push(`${T('geçen haftaya göre', 'vs last week')} ${s.weekChangeFresh >= 0 ? '↑' : '↓'} %${Math.abs(s.weekChangeFresh)}`);
    return { key, label, main: `${tok(w.fresh)} ${T('token', 'tokens')}`, lines };
  };
  const rows = [];
  if (!sameWindow(s.hour, s.today)) rows.push(row('hour', T('Bu saat', 'This hour'), s.hour));
  rows.push(row('today', T('Bugün', 'Today'), s.today));
  if (!sameWindow(s.week, s.today) || s.weekChangeFresh !== null) rows.push(row('week', T('Bu hafta', 'This week'), s.week, true));
  return { rows, note: T('Token, modelin okuduğu ve yazdığı metnin ölçüsüdür; Claude aboneliğinin limitinden düşer.', "Tokens measure the text a model reads and writes; they count against your Claude subscription's limit.") };
}

/** "12,4 bin" / "1,2 milyon" (tr), "12.4k" / "1.2M" (en). */
export function formatTokens(n, language = 'tr') {
  const tr = language !== 'en';
  const one = v => { const s = (Math.round(v * 10) / 10).toFixed(v >= 100 ? 0 : 1).replace(/\.0$/, ''); return tr ? s.replace('.', ',') : s; };
  if (n >= 1e6) return `${one(n / 1e6)}${tr ? ' milyon' : 'M'}`;
  if (n >= 1e3) return `${one(n / 1e3)}${tr ? ' bin' : 'k'}`;
  return String(n || 0);
}
