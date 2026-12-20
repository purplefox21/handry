// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Watch mode: Handry looks at the screen all the time, at a rate the user picks (1-180 times a minute) or "auto"
// (the rate follows what is going on: core/screen.js). ~/.jevis/watch.json { on, perMinute }: written by the
// voice/typed rule (core/router.js 'watch'), the screen_watch tool and the app's menu; the server re-reads it.
// A task may ask for a faster look for a while: ~/.jevis/watch-boost.json { perMinute, until } (the worker's
// tools run in another process, so it goes through a file the server polls).
// While watch is on, the newest picture of the front window is kept ready as ONE overwritten file
// (~/.jevis/screen/latest.jpg + latest.json with what desktop_click_at needs), and desktop_screenshot hands it out
// instead of capturing again when it is younger than 1.5 s and the same window is still in front.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { HOME, saveState } from './config.js';

const execFileAsync = promisify(execFile);

export const RATES = [1, 2, 5, 10, 15, 30, 60, 120, 180];
export const MAX_RATE = 180;
export const MAX_BOOST_MS = 10 * 60 * 1000;

const FILE = () => path.join(HOME, 'watch.json');
const BOOST_FILE = () => path.join(HOME, 'watch-boost.json');
const SHOT_DIR = () => path.join(HOME, 'screen');
export const LATEST_JPG = () => path.join(SHOT_DIR(), 'latest.jpg');
export const LATEST_JSON = () => path.join(SHOT_DIR(), 'latest.json');

function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
export const mtimeOf = file => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };

/** A rate as said or stored → one of RATES (the nearest; between two, the faster), or "auto". */
export function snapRate(value) {
  if (value === 'auto' || value === 'oto' || value === 'otomatik') return 'auto';
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 'auto';
  let best = RATES[0];
  for (const r of RATES) if (Math.abs(r - n) <= Math.abs(best - n)) best = r;
  return best;
}

/** { on, perMinute }; no file (or a broken one): off, auto. */
export function watchSetting() {
  const j = readJson(FILE());
  return { on: j?.on === true, perMinute: j && j.perMinute !== undefined ? snapRate(j.perMinute) : 'auto' };
}

const listeners = new Set();
/** Called in this process when the setting or the boost changes here (other processes: the server polls the files). */
export function onWatchChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const notify = what => { for (const fn of listeners) { try { fn(what); } catch {} } };

/** Changes the setting (a missing field keeps its value); returns the new one. */
export function setWatch({ on, perMinute } = {}) {
  const now = watchSetting();
  const next = { on: on === undefined ? now.on : Boolean(on), perMinute: perMinute === undefined ? now.perMinute : snapRate(perMinute) };
  writeAtomic(FILE(), { ...next, at: Date.now() });
  notify('setting');
  return next;
}

export const watchMtime = () => mtimeOf(FILE());
export const boostMtime = () => mtimeOf(BOOST_FILE());

/** A faster look for a while (a task asked for it): perMinute capped at 180, at most 10 minutes. */
export function setBoost(perMinute, seconds) {
  const n = Math.min(MAX_RATE, Math.max(1, Math.round(Number(perMinute) || 0)));
  const ms = Math.min(MAX_BOOST_MS, Math.max(0, Number(seconds) * 1000 || 0));
  if (!ms || !Number(perMinute)) return clearBoost();
  const boost = { perMinute: n, until: Date.now() + ms };
  writeAtomic(BOOST_FILE(), boost);
  notify('boost');
  return boost;
}

/** The boost still running, or null. */
export function readBoost() {
  const b = readJson(BOOST_FILE());
  return b && Number(b.perMinute) > 0 && Number(b.until) > Date.now() ? { perMinute: Math.min(MAX_RATE, Number(b.perMinute)), until: Number(b.until) } : null;
}

export function clearBoost() {
  try { fs.rmSync(BOOST_FILE(), { force: true }); } catch {}
  notify('boost');
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// The newest picture of the front window (only while watch is on). The same pipeline as desktop_screenshot
// (hands/desktop.js: screencapture -l <window>, scaled to 1400 px, area = the window's bounds), so the click mapping
// (shotToScreen) is the same. Writer order: latest.json away, latest.jpg replaced, latest.json written; a reader
// copies the picture and checks latest.json again, so a picture and the wrong numbers never go together.

/** f: { app, pid, window, windowId, bounds: { X, Y, Width, Height } } → the meta written, or null (nothing to capture). */
export async function captureLatest(f, { exec = execFileAsync } = {}) {
  if (!f?.windowId || !f.bounds) return null;
  fs.mkdirSync(SHOT_DIR(), { recursive: true });
  const tmp = path.join(SHOT_DIR(), `capture.${process.pid}.jpg`);
  try {
    await exec('screencapture', ['-x', '-o', '-t', 'jpg', '-l', String(f.windowId), tmp]);
    await exec('sips', ['-Z', '1400', tmp]).catch(() => {});
    const { stdout } = await exec('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', tmp]);
    const image = { w: Number(String(stdout).match(/pixelWidth: (\d+)/)?.[1]), h: Number(String(stdout).match(/pixelHeight: (\d+)/)?.[1]) };
    if (!image.w || !image.h) throw new Error('no picture');
    const meta = { at: Date.now(), app: f.app, pid: f.pid, window: f.window || '', windowId: f.windowId, area: { x: f.bounds.X, y: f.bounds.Y, w: f.bounds.Width, h: f.bounds.Height }, image };
    fs.rmSync(LATEST_JSON(), { force: true });
    fs.renameSync(tmp, LATEST_JPG());
    writeAtomic(LATEST_JSON(), meta);
    return meta;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** Watch turned off: the kept picture goes. */
export function clearLatest() {
  for (const f of [LATEST_JSON(), LATEST_JPG()]) { try { fs.rmSync(f, { force: true }); } catch {} }
}

const sameBounds = (b, area) => b && area && Math.abs(b.X - area.x) < 2 && Math.abs(b.Y - area.y) < 2 && Math.abs(b.Width - area.w) < 2 && Math.abs(b.Height - area.h) < 2;

/**
 * For desktop_screenshot: the kept picture when it is younger than maxAgeMs and front (frontmost()) is still the
 * same window at the same place; it is copied to `dir` and becomes the last screenshot (desktop_click_at maps its
 * pixels as usual). → { path, base64, mimeType, app, window, width, height, reused: true } or null.
 */
export function reuseLatest(front, { dir, maxAgeMs = 1500, now = Date.now } = {}) {
  const meta = readJson(LATEST_JSON());
  if (!meta || !front || now() - meta.at > maxAgeMs || now() < meta.at - 1000) return null;
  if (front.windowId !== meta.windowId || (front.window || '') !== meta.window || !sameBounds(front.bounds, meta.area)) return null;
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `desktop-${new Date(meta.at).toISOString().replace(/[:.]/g, '-')}-w.jpg`);
  try { fs.copyFileSync(LATEST_JPG(), file); } catch { return null; }
  const again = readJson(LATEST_JSON());
  if (!again || again.at !== meta.at) { fs.rmSync(file, { force: true }); return null; }
  saveState({ shot: { at: meta.at, app: meta.app, pid: meta.pid, windowId: meta.windowId, area: meta.area, image: meta.image } });
  return { path: file, base64: fs.readFileSync(file).toString('base64'), mimeType: 'image/jpeg', app: meta.app, window: meta.window, width: meta.image.w, height: meta.image.h, reused: true };
}

// ---------------------------------------------------------------------------------------------------------------
// The sentence ("ekranı izle", "dakikada 60 bak", "izlemeyi otomatik yap", "stop watching") → { on?, perMinute? }.

const NUM = { bir: 1, iki: 2, üç: 3, beş: 5, on: 10, 'on beş': 15, otuz: 30, altmış: 60, yüz: 100, 'yüz yirmi': 120, 'yüz seksen': 180, one: 1, two: 2, three: 3, five: 5, ten: 10, fifteen: 15, thirty: 30, sixty: 60 };
const numOf = s => (/^\d+$/.test(s) ? Number(s) : NUM[s] ?? null);
const NUM_RE = '(\\d{1,3}|bir|iki|üç|beş|on beş|on|otuz|altmış|yüz yirmi|yüz seksen|yüz|one|two|three|five|ten|fifteen|thirty|sixty)';
const W = "[\\p{L}']*";

export function watchCommand(c) {
  const s = String(c || '').toLowerCase().replace(/[,;.!?]/g, ' ').replace(/\s+/g, ' ').trim().replace(/ (?:lütfen|hadi|artık|bakalım|please)$/u, '').replace(/^(?:hadi|lütfen|please) /u, '');
  if (!s) return null;
  if (new RegExp(`^(?:ekranı )?izleme(?:yi|y[ie])? (?:otomatik|oto)(?:ya)? (?:yap${W}|al${W}|olsun|geç${W})$|^oto(?:matik)? izle(?:me)?$|^izleme hız(?:ı|ını) (?:oto|otomatik)(?: yap${W}| olsun)?$|^(?:set )?(?:the )?watch(?:ing)? (?:rate|speed) (?:to )?auto$|^auto(?:matic)? watch(?:ing)?$`, 'u').test(s)) return { on: true, perMinute: 'auto' };
  if (new RegExp(`^(?:ekranı )?izleme(?:yi|y[ie])? (?:bırak${W}|kes${W}|durdur${W}|kapat${W}|kapa|bitir${W})$|^izleme mod(?:u|unu)? (?:kapat${W}|kapa|kapansın|bitir${W})$|^izleme modundan çık${W}$|^stop watching(?: the screen)?$|^(?:turn off |disable )(?:the )?watch(?:ing)?(?: mode)?$|^watch(?:ing)? mode off$`, 'u').test(s)) return { on: false };
  let m = s.match(new RegExp(`^(?:ekrana |ekranı )?dakikada ${NUM_RE} (?:kere |kez |defa |kerre )?(?:bak${W}|izle${W})$|^izleme hız(?:ı|ını) (?:dakikada )?${NUM_RE}(?: yap${W}| olsun)?$|^(?:look|check|watch)(?: at)?(?: the screen)? ${NUM_RE} times (?:a|per) minute$|^(?:set )?(?:the )?watch(?:ing)? (?:rate|speed) (?:to )?${NUM_RE}$`, 'u'));
  if (m) {
    const n = numOf(m.slice(1).find(Boolean));
    return n ? { on: true, perMinute: snapRate(n) } : null;
  }
  m = s.match(new RegExp(`^(?:ekrana |ekranı )?saniyede (bir|iki|üç|1|2|3) (?:kere |kez |defa )?(?:bak${W}|izle${W})$|^(?:look|check)(?: at the screen)? (once|twice|three times) (?:a|per) second$`, 'u'));
  if (m) {
    const per = { bir: 1, iki: 2, üç: 3, 1: 1, 2: 2, 3: 3, once: 1, twice: 2, 'three times': 3 }[m[1] || m[2]];
    return { on: true, perMinute: snapRate(per * 60) };
  }
  if (new RegExp(`^ekranı izle(?:meye başla${W}|r misin|sene|yin)?$|^izleme mod(?:u|unu)? (?:aç${W}|açar mısın|başlat${W}|etkinleştir${W})$|^izleme moduna (?:geç${W}|gir${W})$|^(?:watch|start watching|keep watching) (?:the )?screen$|^start watching$|^(?:turn on |enable )(?:the )?watch(?:ing)? mode$|^watch(?:ing)? mode on$`, 'u').test(s)) return { on: true };
  return null;
}
