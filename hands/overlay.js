// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// What to draw on the screen for Handry.app's drawing layer (app/macos/Overlay.swift):
// lines that appear by themselves out of the dot under the notch: an arrow, a
// circle, an underline, a box (each with a short label if given), and a note: an
// answer written in a dark box beside its target. Places are global top-left
// screen points, the same the desktop hands use. Nothing is clicked.
// A drawing goes after its seconds (counted from when it shows) or as soon as the
// user clicks or types; several places can be shown one after another (steps).
// Written to ~/.jevis/overlay.json in one go (a temp file renamed over it), so
// the app never reads half of it.
import fs from 'node:fs';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { HOME, homeDir } from '../core/config.js';
import { APP_NAME } from '../core/brand.js';

export const SHAPES = ['arrow', 'circle', 'underline', 'box', 'note'];

// The colors a drawing can take; 'auto' picks the one that stands out most from what is under it.
export const PALETTE = { violet: '#AF52DE', pink: '#FF2D78', red: '#FF3B30', orange: '#FF9500', yellow: '#FFD60A', green: '#30D158', teal: '#40C8E0', blue: '#0A84FF' };
const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const luminance = ([r, g, b]) => {
  const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
function hueSat([r, g, b]) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (!d) return { hue: 0, sat: 0 };
  const hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { hue: (hue * 60 + 360) % 360, sat: max ? d / max : 0 };
}

/**
 * The palette color that stands out most on a background ([r, g, b]): far in lightness (WCAG contrast) and,
 * on a colored background, far in hue too (no orange on an orange button). Violet wins a near tie.
 */
export function bestColor(bg) {
  const { hue: bh, sat: bs } = hueSat(bg);
  let best = PALETTE.violet, score = -1;
  for (const [name, hex] of Object.entries(PALETTE)) {
    const c = rgbOf(hex);
    const apart = Math.min(Math.abs(hueSat(c).hue - bh), 360 - Math.abs(hueSat(c).hue - bh)) / 180;
    const s = contrast(c, bg) * (1 - 0.7 * bs * (1 - apart)) * (name === 'violet' ? 1.08 : 1);
    if (s > score) { score = s; best = hex; }
  }
  return best;
}

/** The average color of the screen around rect (screencapture; needs Screen Recording), or null. */
export async function backgroundOf(rect, pad = 24) {
  const file = path.join(homeDir('tmp'), `under-${process.pid}-${counter++}.bmp`);
  try {
    const r = [rect.x - pad, rect.y - pad, rect.w + 2 * pad, rect.h + 2 * pad].map(Math.round);
    // not blocking: a confirmation question opens while this runs
    await promisify(execFile)('screencapture', ['-x', '-t', 'bmp', `-R${r.join(',')}`, file], { timeout: 4000 });
    const b = await fs.promises.readFile(file);
    const start = b.readUInt32LE(10), w = b.readInt32LE(18), h = Math.abs(b.readInt32LE(22)), bytes = b.readUInt16LE(28) / 8;
    if (!w || !h || bytes < 3) return null;
    const stride = Math.ceil((w * bytes) / 4) * 4, step = Math.max(1, Math.floor(Math.sqrt((w * h) / 4000)));
    let red = 0, green = 0, blue = 0, n = 0;
    for (let y = 0; y < h; y += step) {
      for (let x = 0; x < w; x += step) {
        const i = start + y * stride + x * bytes; // rows of blue, green, red
        blue += b[i]; green += b[i + 1]; red += b[i + 2]; n++;
      }
    }
    return n ? [red / n, green / n, blue / n] : null;
  } catch {
    return null;
  } finally {
    fs.rmSync(file, { force: true });
  }
}
const FILE = () => path.join(HOME, 'overlay.json');
let counter = 0;

function shown() {
  try {
    return (JSON.parse(fs.readFileSync(FILE(), 'utf-8')).shapes || []).filter(s => s.until > Date.now());
  } catch {
    return [];
  }
}

function write(shapes) {
  fs.mkdirSync(HOME, { recursive: true });
  const tmp = `${FILE()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ at: Date.now(), shapes }));
  fs.renameSync(tmp, FILE());
  // tests read every drawing, even ones cleared a moment later
  if (process.env.JEVIS_TEST_OVERLAY_LOG) fs.appendFileSync(process.env.JEVIS_TEST_OVERLAY_LOG, `${JSON.stringify(shapes)}\n`);
}

/**
 * Draws a shape around rect ({ x, y, w, h }); returns its id (to clear it). color: 'auto' (default: the palette
 * color that stands out most from the screen under it), a palette name, or '#RRGGBB'.
 */
async function colorFor(color, rect) {
  if (color === 'auto' || !color) {
    const bg = process.env.JEVIS_TEST_OVERLAY_BG ? JSON.parse(process.env.JEVIS_TEST_OVERLAY_BG) : await backgroundOf(rect);
    return bg ? bestColor(bg) : PALETTE.violet;
  }
  return PALETTE[color] || color;
}

// A note (shape "note"): an answer of one to several sentences in a dark box beside its target (or under the
// notch when it has none). Wrapped here, so the app only draws the lines it is given.
export const NOTE_MAX = 400;
export const NOTE_WIDTH = 46;
export const NOTE_LINES = 8;

/** The note's text in lines of about NOTE_WIDTH characters: at most NOTE_LINES lines and NOTE_MAX characters, then "…". */
export function wrapNote(text, { width = NOTE_WIDTH, lines: most = NOTE_LINES, max = NOTE_MAX } = {}) {
  let t = String(text ?? '').replace(/\s+/g, ' ').trim();
  let cut = false;
  if (t.length > max) { const at = t.lastIndexOf(' ', max); t = t.slice(0, at > max * 0.7 ? at : max).trimEnd(); cut = true; }
  const lines = [];
  let line = '';
  for (let word of t.split(' ').filter(Boolean)) {
    while (word.length > width) { if (line) { lines.push(line); line = ''; } lines.push(word.slice(0, width)); word = word.slice(width); }
    if (!word) continue;
    if (line && line.length + 1 + word.length > width) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  if (lines.length > most) { lines.length = most; cut = true; }
  if (cut && lines.length) lines[lines.length - 1] = `${lines.at(-1).slice(0, width - 1).replace(/[\s.,;:!?…]+$/u, '')}…`;
  return lines.join('\n');
}

/** How long a note stays: about 2 s and 55 ms a character, at most 20 s (or until the user clicks or types). */
export const noteSeconds = text => Math.min(20, Math.round((2 + 0.055 * String(text ?? '').length) * 10) / 10);

const box = rect => ({ x: Math.round(rect.x), y: Math.round(rect.y), w: Math.max(1, Math.round(rect.w)), h: Math.max(1, Math.round(rect.h)) });

async function shape({ shape: kind = 'arrow', rect, note, text, color, seconds }) {
  const id = `s${Date.now().toString(36)}${(counter++).toString(36)}`;
  // a note has its own dark background: no color to pick (and no look at the screen)
  if (kind === 'note') return { id, kind, ...(rect ? { rect: box(rect) } : {}), text: wrapNote(text ?? note), seconds };
  return {
    id,
    kind: SHAPES.includes(kind) ? kind : 'arrow',
    rect: box(rect),
    ...(note ? { text: String(note).slice(0, 80) } : {}),
    color: await colorFor(color, rect),
    seconds
  };
}

const span = seconds => Math.min(Math.max(1, Number(seconds) || 5), 900);
/** A drawing's seconds: as given, else a note's by its length and 5 for the others. */
export const secondsOf = (kind, seconds, text) => span(seconds ?? (kind === 'note' ? noteSeconds(text) : 5));

/**
 * Draws a shape around rect ({ x, y, w, h }); returns its id (to clear it). See bestColor for color 'auto'.
 * A note takes text (its rect is optional: without one it goes under the notch); its seconds default to its length.
 * replace: the id of a drawing this one takes the place of (one write: the app swaps them). key: a caller's name for
 * it; a later drawing with the same key replaces it.
 */
export async function draw({ shape: kind = 'arrow', rect, note, text, color = 'auto', seconds, replace, key }) {
  if (kind === 'note' && !String(text ?? note ?? '').trim()) throw Object.assign(new Error('A note needs text.'), { code: 'BAD_ARGS' });
  const secs = secondsOf(kind, seconds, text ?? note);
  // key: a name the caller gave it (screen_draw id); drawing again under it takes the old one's place
  if (key && !replace) replace = drawnWithKey(key)?.id;
  // the file keeps it a little longer than it shows: the app counts the seconds from when it appears
  const item = { ...(await shape({ shape: kind, rect, note, text, color, seconds: secs })), until: Date.now() + secs * 1000 + 3000, ...(replace ? { replaces: replace } : {}), ...(key ? { key: String(key) } : {}) };
  write([...shown().filter(s => s.id !== replace), item]);
  return item.id;
}

/**
 * Several places one after another ({ shape, rect, note } each): the next one shows when the last one goes
 * (its seconds are up, or the user clicked or typed). The notes are numbered. Returns the ids. A step can be a note
 * ({ shape: 'note', text, rect? }); without seconds given, a note stays as long as its text needs.
 */
export async function drawSteps(steps, { seconds, color = 'auto' } = {}) {
  const group = `g${Date.now().toString(36)}${(counter++).toString(36)}`;
  const numbered = steps.map((st, i) => {
    const kind = st.shape || 'arrow';
    const words = `${i + 1}. ${(kind === 'note' ? st.text ?? st.note : st.note) || ''}`.trim();
    return { ...st, shape: kind, ...(kind === 'note' ? { text: words, note: undefined } : { note: words }), seconds: secondsOf(kind, st.seconds ?? seconds, words) };
  });
  const until = Date.now() + numbered.reduce((sum, st) => sum + (st.seconds + 1) * 1000, 0) + 5000;
  const items = await Promise.all(numbered.map(async (st, i) => ({
    ...(await shape({ ...st, color: st.color || color })),
    group, order: i, until
  })));
  write([...shown(), ...items]);
  return items.map(x => x.id);
}

/** Removes one drawing (id), several (ids) or all of them (all: the pinned labels too). */
export function clear(ids) {
  const gone = ids === undefined ? null : new Set([].concat(ids));
  write(gone ? shown().filter(s => !gone.has(s.id)) : []);
  if (!gone) clearPins();
}

/** The drawing drawn last under a name (draw's key), if it is still on the screen. */
export const drawnWithKey = key => shown().filter(s => s.key === key).at(-1) || null;

// Pinned labels: a short text (a name, a score) that stays on something until it is removed, and can follow it
// (follow "face": the face nearest its point; "thing": whatever is at its point, tracked by its pixels; "control":
// the control at its point, by its accessibility frame). Not cleared by the user's clicks or typing, no seconds;
// gone with remove / clear / the emergency stop / its window or app closing / Handry quitting, after 20 s without
// what it follows, and PIN_MINUTES after it was last pinned or updated. ~/.jevis/pins.json is written here only
// (atomically); Handry.app (app/macos/Track.swift) draws and tracks them and says how each one is doing in
// ~/.jevis/pins-state.json ({ capture, labels: { id: { v, phase, found, gone } } }). Places: global top-left points.
export const PIN_MAX = 12;
export const PIN_MINUTES = 30;
export const FOLLOWS = ['face', 'thing', 'control'];
const PINS = () => path.join(HOME, 'pins.json');
const PIN_STATE = () => path.join(HOME, 'pins-state.json');
const STOP = () => path.join(HOME, 'STOP');
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf-8')); } catch { return null; } };
const stopAt = () => readJson(STOP())?.at || 0;
/** What Handry.app said about the pinned labels last ({} when it said nothing). */
export const pinState = () => readJson(PIN_STATE()) || {};

function pinsInFile() {
  const labels = readJson(PINS())?.labels;
  return Array.isArray(labels) ? labels : [];
}
function writePins(labels) {
  fs.mkdirSync(HOME, { recursive: true });
  const tmp = `${PINS()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ at: Date.now(), labels }));
  fs.renameSync(tmp, PINS());
  if (process.env.JEVIS_TEST_OVERLAY_LOG) fs.appendFileSync(process.env.JEVIS_TEST_OVERLAY_LOG, `${JSON.stringify({ pins: labels })}\n`);
}
/** Is a label still meant to be there: in its time, not stopped after it was last pinned/updated, not dropped by the app. */
function alive(l, state = pinState(), stop = stopAt()) {
  const s = state.labels?.[l.id];
  return l.until > Date.now() && !(stop >= l.updated) && !(s?.gone && s.v === l.v);
}

const pinText = t => wrapNote(t, { width: 32, lines: 3, max: 90 });
const cleanId = id => String(id ?? '').trim().slice(0, 40);

/** The pinned labels now there, oldest first, each with what Handry.app last said about it (state). */
export function pinnedLabels() {
  const state = pinState(), stop = stopAt();
  return pinsInFile().filter(l => alive(l, state, stop)).map(l => ({ ...l, state: state.labels?.[l.id]?.v === l.v ? state.labels[l.id] : null }));
}

/**
 * The labels the app dropped since they were last asked about (lost for 20 s, window or app closed, stopped, time up):
 * [{ id, text, reason }]. They are taken out of the file, so each is told once.
 */
export function goneLabels() {
  const state = pinState(), stop = stopAt(), all = pinsInFile();
  const gone = [];
  const kept = all.filter(l => {
    if (alive(l, state, stop)) return true;
    const s = state.labels?.[l.id];
    gone.push({ id: l.id, text: l.text, reason: s?.gone && s.v === l.v ? s.gone : stop >= l.updated ? 'stopped' : 'time' });
    return false;
  });
  if (gone.length) writePins(kept);
  return gone;
}

/**
 * Pins a label: { id, text, x, y } (the middle of what it is on, global top-left points; w and h: its size, default
 * 80 × 80 for follow "thing", else 36 × 36), app (the app it is in: it goes when the app quits), follow ("face" |
 * "thing" | "control" | none: it stays where it is, moving with its window), line (a thin line to what it is on),
 * seconds (sooner than PIN_MINUTES). The same id takes the old label's place. Over PIN_MAX, the oldest goes.
 * Returns { id, v, replaced, dropped: [ids] }.
 */
export function pinLabel({ id, text, x, y, w, h, app, follow, line, seconds } = {}) {
  const words = pinText(text);
  if (!words) throw Object.assign(new Error('A pinned label needs text.'), { code: 'BAD_ARGS' });
  if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) throw Object.assign(new Error('A pinned label needs x and y.'), { code: 'BAD_ARGS' });
  const how = FOLLOWS.includes(follow) ? follow : '';
  const side = how === 'thing' ? 80 : 36;
  const bw = Math.max(4, Math.round(Number(w) || side)), bh = Math.max(4, Math.round(Number(h) || side));
  const key = cleanId(id) || `p${Date.now().toString(36)}${(counter++).toString(36)}`;
  const now = Date.now();
  const keep = Math.min(PIN_MINUTES * 60, Math.max(5, Number(seconds) || PIN_MINUTES * 60));
  const state = pinState(), stop = stopAt();
  const before = pinsInFile().filter(l => alive(l, state, stop));
  const replaced = before.some(l => l.id === key);
  const label = {
    id: key, v: `${now.toString(36)}${(counter++).toString(36)}`, text: words,
    rect: { x: Math.round(Number(x) - bw / 2), y: Math.round(Number(y) - bh / 2), w: bw, h: bh },
    follow: how, ...(app ? { app: String(app) } : {}), ...(line ? { line: true } : {}),
    at: now, updated: now, until: now + keep * 1000
  };
  let labels = [...before.filter(l => l.id !== key), label];
  const dropped = [];
  while (labels.length > PIN_MAX) dropped.push(labels.shift().id);
  writePins(labels);
  return { id: key, v: label.v, replaced, dropped };
}

/** A pinned label's new text (a score: "Berat 2"); its place and what it follows stay. The label, or null if there is none. */
export function updateLabel(id, { text } = {}) {
  const key = cleanId(id), words = pinText(text);
  if (!words) throw Object.assign(new Error('A pinned label needs text.'), { code: 'BAD_ARGS' });
  const state = pinState(), stop = stopAt();
  const labels = pinsInFile().filter(l => alive(l, state, stop));
  const l = labels.find(x => x.id === key);
  if (!l) return null;
  const now = Date.now();
  Object.assign(l, { text: words, updated: now, until: Math.max(l.until, now + PIN_MINUTES * 60 * 1000) });
  writePins(labels);
  return l;
}

/** Takes one pinned label away; false if there was none. */
export function removeLabel(id) {
  const key = cleanId(id);
  const labels = pinsInFile();
  const there = labels.some(l => l.id === key);
  if (there) writePins(labels.filter(l => l.id !== key));
  return there;
}

/** Takes every pinned label away. */
export function clearPins() {
  if (fs.existsSync(PINS())) writePins([]);
}

/**
 * What the app says about a label just pinned (id and its v), waiting up to ms for its first word:
 * { phase, found, ... } or null (the app said nothing in time); { capture: 'denied' } when it may not look at the screen.
 */
export async function labelState(id, v, ms = 350) {
  const end = Date.now() + ms;
  for (;;) {
    const state = pinState();
    const s = state.labels?.[id];
    if (s && s.v === v && (s.found !== undefined || s.gone)) return { ...s, capture: state.capture };
    if (Date.now() >= end) return state.capture === 'denied' ? { capture: 'denied' } : null;
    await new Promise(r => setTimeout(r, 25));
  }
}

/** Is Handry.app running (it draws the layer)? -a: when the bar asked, Handry.app is one of this process's
 *  parents, and pgrep leaves its own parents out unless told otherwise. */
export function appRunning() {
  if (process.env.JEVIS_TEST_APP_RUNNING) return process.env.JEVIS_TEST_APP_RUNNING === '1';
  try {
    execFileSync('pgrep', ['-a', '-f', `${APP_NAME}.app/Contents/MacOS/`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
