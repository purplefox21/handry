// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The pilot's picture balance (S17; the user: "bazı şeylerde illa ss almasına gerek yok, yazı mantığı da iyi çünkü
// daha hızlı ve ucuz; bunun dengesini kurmamız lazım"). The text screen block always goes; the window's picture goes
// with it as the mode says:
//   auto   (default) when core/screen.js › visualWhy finds a reason (the words point or ask, a picture-like window, a new
//          window, a name the last turn didn't find, a block thin for the window's size)
//   always every pilot turn with the screen block (an unchanged picture is still not sent twice)
//   off    never (the pilot can still call desktop_screenshot itself)
// Where the mode comes from: JEVIS_PILOT_SIGHT (one run) › ~/.jevis/sight.json (the voice rule "her zaman ekrana bak",
// "gerekince bak", "resimsiz çalış"; wins over the config until changed) › config pilot.sight (true = auto, false = off).
import fs from 'node:fs';
import path from 'node:path';
import { config, homeDir } from './config.js';

export const SIGHT_MODES = ['auto', 'always', 'off'];
/** The reason codes of the routing record's imgWhy (core/usage.js): a fixed list, never the user's words. */
export const IMG_WHY = ['asked', 'app', 'title', 'empty', 'few', 'deictic', 'new', 'miss', 'thin', 'always'];

const FILE = () => path.join(homeDir(), 'sight.json');

/** true / "on" → auto, false → off, a mode's name → itself; anything else → null. */
export function normSight(v) {
  if (v === true) return 'auto';
  if (v === false) return 'off';
  const s = String(v ?? '').trim().toLowerCase();
  if (s === 'on') return 'auto';
  return SIGHT_MODES.includes(s) ? s : null;
}

/** The mode the voice rule stored (null: none stored, or a broken file). */
export function storedSight() {
  try { return normSight(JSON.parse(fs.readFileSync(FILE(), 'utf8')).mode); } catch { return null; }
}

/** The mode now: the one run's setting, else the stored one, else the config's; auto by default. */
export function sightMode() {
  const env = normSight(process.env.JEVIS_PILOT_SIGHT);
  if (env) return env;
  const stored = storedSight();
  if (stored) return stored;
  let p = {};
  try { p = config().pilot || {}; } catch {}
  return normSight(p.sight) || 'auto';
}

/** Stores a mode (it wins over the config until changed); returns it. */
export function setSightMode(mode) {
  const m = normSight(mode);
  if (!m) throw new Error(`Unknown sight mode: ${mode}`);
  const file = FILE();
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ mode: m, at: Date.now() }));
  fs.renameSync(tmp, file);
  return m;
}

/** A reason code for the routing record, or null when it isn't one of the fixed list. */
export const whyCode = why => (IMG_WHY.includes(why) ? why : null);
