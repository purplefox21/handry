// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The fast brain: the talker's ACT reply. When the screen was read a moment ago (core/screen.js) and the user
// asks for one to three plain steps on it ("Kaydet'e bas", "şuraya merhaba yaz", "yorum kutusuna tıkla"), the
// talker names the steps itself in a tiny fixed grammar and they run here at once, through the same tools the
// worker uses, without the worker (words → done in about a second instead of 3-4 s):
//   click "<name>"                    a control in the "[Ekranda şu an …]" block (desktop_click / browser_click)
//   type "<text>"                     into the focused field (desktop_type)
//   type "<text>" into "<name>"       into a named field
//   key <keys> [xN]                   cmd+k, escape, down x3 (desktop_key, N ≤ 10)
//   scroll down|up|left|right [px]    (desktop_scroll; browser_scroll in Handry's Chrome)
//   menu "<Menu > Item>"              a menu item (desktop_click finds menu paths)
//   open "<app>"                      (desktop_open_app)
//   show "<name>"                     circle it on the screen, no click (screen_draw; "görüyor musun", "X nerede")
//   note "<text>" at "<name>"         a text box next to it (screen_draw shape note; "bu ne"); note "<text>" alone:
//                                     under the notch
// At most three lines. A line the parser doesn't fully understand makes the whole reply null: the caller hands
// the user's words to the worker instead (never half a run). The tools ask the user before risky presses as
// always; a "no" stops everything (no other way is looked for); a failing step hands the rest to the worker
// with what was already done.
import { T } from './i18n.js';
import { APP, APP_NAME } from './brand.js';
import { clearStop } from '../guard/stop.js';
import { setActivity } from './activity.js';
import { testWords } from './riskwords.js';
import { firstActing, guarded, showOnlyLine, routeVerdict } from '../guard/show-only.js';

const MAX = 3;
const Q = '["“”]';
const quoted = `${Q}(.+)${Q}`;
const KEY = /^(?:(?:cmd|command|ctrl|control|alt|option|opt|shift|fn)\+)*(?:[a-z0-9]|f\d{1,2}|return|enter|escape|esc|tab|space|delete|backspace|forwarddelete|up|down|left|right|home|end|pageup|pagedown|[[\];',./`=-])$/;
// what the talker must never do on its own (the prompt says so too): sending, paying, deleting, publishing…
// (tested with testWords: SİL, GÖNDER, look-alike letters and invisible characters count; core/riskwords.js)
const RISKY = /(?<![\p{L}])(?:gönder|yolla|sil|öde|satın|yayınla|paylaş|onayla|teslim|send|delete|remove|pay|buy|purchase|order|publish|post|share|submit|confirm|checkout)/iu;
const unq = s => String(s).trim();
// a note box holds about this much (hands/overlay.js › NOTE_MAX)
const NOTE_MAX = 400;

/** One action line → { op, … } or null. */
function parseLine(line) {
  const l = String(line).trim().replace(/^[-•*]\s*/, '');
  let m;
  if ((m = l.match(new RegExp(`^click\\s+${quoted}$`, 'iu')))) return testWords(RISKY, m[1]) ? null : { op: 'click', target: unq(m[1]) };
  if ((m = l.match(new RegExp(`^type\\s+${Q}(.*)${Q}\\s+into\\s+${quoted}$`, 'iu')))) return m[1] ? { op: 'type', text: m[1], target: unq(m[2]) } : null;
  if ((m = l.match(new RegExp(`^type\\s+${quoted}$`, 'iu')))) return { op: 'type', text: m[1] };
  if ((m = l.match(/^key\s+(\S+)(?:\s+x\s*(\d{1,2}))?$/i))) {
    const keys = m[1].toLowerCase();
    const times = m[2] ? Number(m[2]) : 1;
    return KEY.test(keys) && times >= 1 && times <= 10 ? { op: 'key', keys, times } : null;
  }
  if ((m = l.match(/^scroll\s+(down|up|left|right)(?:\s+(\d{1,5}))?$/i))) return { op: 'scroll', direction: m[1].toLowerCase(), pixels: m[2] ? Math.min(5000, Number(m[2])) : null };
  if ((m = l.match(new RegExp(`^menu\\s+${quoted}$`, 'iu')))) return testWords(RISKY, m[1]) ? null : { op: 'menu', path: unq(m[1]).replace(/\s*(?:>|›|→)\s*/g, ' > ') };
  if ((m = l.match(new RegExp(`^open\\s+${quoted}$`, 'iu')))) return { op: 'open', app: unq(m[1]) };
  // showing harms nothing: the risky words don't apply to show / note ("Sil nerede?" → a circle on Sil)
  if ((m = l.match(new RegExp(`^show\\s+${quoted}$`, 'iu')))) return unq(m[1]) ? { op: 'show', target: unq(m[1]) } : null;
  if ((m = l.match(new RegExp(`^note\\s+${Q}(.*)${Q}\\s+at\\s+${quoted}$`, 'iu')))) return unq(m[1]) && unq(m[2]) && unq(m[1]).length <= NOTE_MAX ? { op: 'note', text: unq(m[1]), target: unq(m[2]) } : null;
  if ((m = l.match(new RegExp(`^note\\s+${quoted}$`, 'iu')))) return unq(m[1]) && unq(m[1]).length <= NOTE_MAX && !new RegExp(`${Q}\\s+at\\s+${Q}`, 'iu').test(m[1]) ? { op: 'note', text: unq(m[1]) } : null;
  return null;
}

/**
 * The action lines of an ACT reply (a string or a list of lines) → [{ op, … }], or null when anything is off:
 * an unknown line, more than three, none at all, or Enter pressed after typing (that would send a message).
 */
export function parseActs(text) {
  const lines = (Array.isArray(text) ? text : String(text ?? '').split('\n')).map(s => String(s).trim()).filter(Boolean);
  if (!lines.length || lines.length > MAX) return null;
  const acts = [];
  for (const line of lines) {
    const a = parseLine(line);
    if (!a) return null;
    acts.push(a);
  }
  const typedAt = acts.findIndex(a => a.op === 'type');
  if (typedAt >= 0 && acts.slice(typedAt + 1).some(a => a.op === 'key' && /(?:^|\+)(?:return|enter)$/.test(a.keys))) return null;
  return acts;
}

/** Can this line be an action (for a reply that put the first action on the ACT line itself)? */
export const isActLine = line => Boolean(parseLine(line));

const clip = (s, n = 40) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/** A short description of an action, for the result line and the note to the worker. */
export function describeAct(a) {
  switch (a.op) {
    case 'click': return T(`"${clip(a.target)}" tıklandı`, `clicked "${clip(a.target)}"`);
    case 'type': return a.target ? T(`"${clip(a.target)}" alanına "${clip(a.text)}" yazıldı`, `typed "${clip(a.text)}" into "${clip(a.target)}"`) : T(`"${clip(a.text)}" yazıldı`, `typed "${clip(a.text)}"`);
    case 'key': return T(`${a.keys}${a.times > 1 ? ` ×${a.times}` : ''} basıldı`, `pressed ${a.keys}${a.times > 1 ? ` ×${a.times}` : ''}`);
    case 'scroll': return T(`${{ down: 'aşağı', up: 'yukarı', left: 'sola', right: 'sağa' }[a.direction]} kaydırıldı`, `scrolled ${a.direction}`);
    case 'menu': return T(`menü: ${clip(a.path, 60)}`, `menu: ${clip(a.path, 60)}`);
    case 'open': return T(`${clip(a.app)} açıldı`, `opened ${clip(a.app)}`);
    case 'show': return T(`"${clip(a.target)}" gösterildi`, `showed "${clip(a.target)}"`);
    case 'note': return a.target ? T(`"${clip(a.target)}" yanına not: "${clip(a.text)}"`, `note at "${clip(a.target)}": "${clip(a.text)}"`) : T(`not: "${clip(a.text)}"`, `note: "${clip(a.text)}"`);
    default: return a.op;
  }
}

/** The line form of an action (for the worker's note: what is still to do). */
const actLine = a => ({
  click: () => `click "${a.target}"`, type: () => (a.target ? `type "${a.text}" into "${a.target}"` : `type "${a.text}"`),
  key: () => `key ${a.keys}${a.times > 1 ? ` x${a.times}` : ''}`, scroll: () => `scroll ${a.direction}${a.pixels ? ` ${a.pixels}` : ''}`,
  menu: () => `menu "${a.path}"`, open: () => `open "${a.app}"`,
  show: () => `show "${a.target}"`, note: () => (a.target ? `note "${a.text}" at "${a.target}"` : `note "${a.text}"`)
}[a.op]?.() || a.op);

/** The tool calls for one action: [[name, args], …]. inChrome: Handry's own Chrome is in front (its pages are clicked with the browser tools). */
function calls(a, inChrome) {
  switch (a.op) {
    case 'click': return [inChrome ? ['browser_click', { target: a.target }] : ['desktop_click', { target: a.target }]];
    case 'type':
      if (a.target) return [inChrome ? ['browser_type', { target: a.target, text: a.text, append: true }] : ['desktop_type', { target: a.target, text: a.text }]];
      return [['desktop_type', { text: a.text }]];
    case 'key': return Array.from({ length: a.times }, () => ['desktop_key', { keys: a.keys }]);
    case 'scroll':
      if (inChrome && (a.direction === 'down' || a.direction === 'up')) return [['browser_scroll', { direction: a.direction, ...(a.pixels ? { pixels: a.pixels } : {}) }]];
      return [['desktop_scroll', { direction: a.direction, ...(a.pixels ? { pixels: a.pixels } : {}) }]];
    case 'menu': return [['desktop_click', { target: a.path }]];
    case 'open': return [['desktop_open_app', { name: a.app }]];
    // screen_draw finds a name in Handry's Chrome page (browser) or in the front app (desktop); nothing is clicked
    case 'show': return [['screen_draw', { shape: 'circle', [inChrome ? 'browser' : 'desktop']: a.target }]];
    case 'note': return [['screen_draw', { shape: 'note', text: a.text, ...(a.target ? { [inChrome ? 'browser' : 'desktop']: a.target } : {}) }]];
    default: return [];
  }
}

const DENIED = /izin vermedi|didn['’]t allow|did not allow|onaylamadı|reddetti|refused/i;
const STOPPED = /⛔|acil durdurma|emergency stop/i;
const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * Runs the actions in order. callTool(name, args) → { content, isError } (core/tools.js); onEvent gets
 * { type: 'tool' } / { type: 'tool_result' } like the fast path's steps; inChrome() → is Handry's Chrome in front.
 * Returns { ok: true, done, text } | { ok: false, refused | stopped, done, text } |
 * { ok: false, failed, done, rest, error, brainNote, note } (the worker goes on from brainNote).
 */
export async function runActs(actions, { callTool, onEvent = () => {}, inChrome = async () => false, signal } = {}) {
  const done = [];
  // "sadece göster" modu (guard/show-only.js): only show / note may run; a line that acts stops the whole reply before
  // anything is done, and the worker goes on from a note that says the mode is on
  const acting = firstActing(actions);
  if (acting) {
    const error = routeVerdict('act').note;
    const rest = actions.map(actLine).join(' · ');
    return { ok: false, failed: acting, done, rest, error, brainNote: `${showOnlyLine()} ${T(`[${APP.genitive} hızlı beyni şunu yapmaya çalıştı: ${rest}]`, `[${APP_NAME}'s fast brain tried: ${rest}]`)}`,
      note: T('Sadece göster modu açık: hızlı beyin bir şey yapmadı, Claude gösteriyor.', 'Show-only mode is on: the fast brain did nothing, Claude shows it.') };
  }
  callTool = guarded(callTool);
  let chrome = false;
  try { chrome = Boolean(await inChrome()); } catch {}
  for (let i = 0; i < actions.length; i++) {
    const a = actions[i];
    if (signal?.aborted) return { ok: false, stopped: true, done, text: T('Durduruldu.', 'Stopped.') };
    let error = '';
    for (const [name, args] of calls(a, chrome)) {
      onEvent({ type: 'tool', name, args });
      let result;
      try { result = await callTool(name, args); } catch (err) { result = { content: [{ type: 'text', text: err.message }], isError: true }; }
      const text = (result?.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
      onEvent({ type: 'tool_result', name, text, isError: Boolean(result?.isError) });
      if (result?.isError) { error = text.split('\n')[0] || T('olmadı', 'it failed'); break; }
      if (a.op === 'key' && a.times > 1) await sleep(60);
    }
    if (error) {
      if (STOPPED.test(error)) return { ok: false, stopped: true, done, text: T('Durduruldu.', 'Stopped.') };
      if (DENIED.test(error)) {
        return { ok: false, refused: true, done, text: T(`Tamam, yapmadım: onay verilmedi (${actLine(a)}).`, `OK, I didn't do it: it was not approved (${actLine(a)}).`) };
      }
      const rest = actions.slice(i).map(actLine).join(' · ');
      const brainNote = T(`[${APP.genitive} hızlı beyni bunu ekranda doğrudan yapmaya çalıştı. ${done.length ? `Yapılanlar: ${done.map(describeAct).join(', ')}. ` : ''}Olmayan adım: ${actLine(a)} (${error}). Yapılanları tekrarlama; kalanı sen yap: ${rest}]`,
        `[${APP_NAME}'s fast brain tried to do this on the screen directly. ${done.length ? `Done: ${done.map(describeAct).join(', ')}. ` : ''}The step that did not work: ${actLine(a)} (${error}). Don't redo what was done; do the rest: ${rest}]`);
      return { ok: false, failed: a, done, rest, error, brainNote, note: T(`Hızlı beyin ${i + 1}. adımda durdu: ${error}; kalanı Claude yapıyor.`, `The fast brain stopped at step ${i + 1}: ${error}; Claude does the rest.`) };
    }
    done.push(a);
    // a window that just opened gets a moment before the next step uses it
    if (a.op === 'open' && i < actions.length - 1) await sleep(300);
  }
  return { ok: true, done, text: T(`Yapıldı: ${done.map(describeAct).join(', ')}.`, `Done: ${done.map(describeAct).join(', ')}.`) };
}

/**
 * One ACT job, for core/talk.js (through the server's startActs): runs the actions; on a failing step the worker
 * (worker({ note, onEvent, signal }) → its done event) goes on from the note. Resolves with a done event:
 * { type: 'done', text, act: true, steps } when the actions did it, the worker's own (with actHandOff) otherwise.
 */
export async function actJob({ actions, text, callTool, inChrome, onEvent = () => {}, signal, worker = null }) {
  const started = Date.now();
  const previousRun = process.env.JEVIS_RUN_ID;
  const previousCaller = process.env.JEVIS_CALLER;
  process.env.JEVIS_RUN_ID = `act-${Date.now().toString(36)}`;
  process.env.JEVIS_CALLER = `${APP_NAME} · ${T('hızlı beyin', 'fast brain')}`;
  let out;
  try {
    clearStop(); // a new command from the user means "go on" (as runCommand does)
    onEvent({ type: 'status', text: T(`Hızlı beyin: ${actions.map(describeAct).join(', ')}`, `Fast brain: ${actions.map(describeAct).join(', ')}`) });
    out = await runActs(actions, { callTool, onEvent, inChrome, signal });
  } finally {
    if (previousRun === undefined) delete process.env.JEVIS_RUN_ID; else process.env.JEVIS_RUN_ID = previousRun;
    if (previousCaller === undefined) delete process.env.JEVIS_CALLER; else process.env.JEVIS_CALLER = previousCaller;
  }
  const ms = () => Date.now() - started;
  // the island at the notch: the tools wrote "tool", the end is written here (a hand-over: the worker writes its own)
  if (out.ok || out.refused) setActivity('done');
  else if (out.stopped) setActivity('idle');
  else if (!worker) setActivity('error');
  if (out.ok) return { type: 'done', text: out.text, act: true, steps: out.done.length, ms: ms() };
  if (out.stopped) return { type: 'done', text: out.text, stopped: true, ms: ms() };
  if (out.refused) return { type: 'done', text: out.text, act: true, refused: true, steps: out.done.length, ms: ms() };
  if (!worker) return { type: 'error', message: out.note, ms: ms() };
  onEvent({ type: 'status', text: out.note });
  const d = await worker({ text, note: out.brainNote, onEvent, signal });
  return { ...d, actHandOff: true, ms: ms() };
}
