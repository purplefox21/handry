// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Handry's pointer, set by voice ("imleci büyüt", "imleci normal yap"). The app (app/macos/Cursor.swift)
// reads ~/.jevis/cursor.json: { mode: 'off' | 'mouse' | 'always', scale: 1.5…4 }. 'mouse': Handry's purple
// pointer shows only while Handry itself uses the mouse (hands/desktop.js writes mouse.json); 'always': the
// whole time the app runs. The scale sizes that pointer. No file: 'mouse', 2.5. The old 'active' reads as 'mouse'.
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.js';

const FILE = () => path.join(HOME, 'cursor.json');
const MODES = new Set(['off', 'mouse', 'always']);
const modeOf = m => (m === 'active' ? 'mouse' : MODES.has(m) ? m : null);
export const CURSOR_DEFAULT = { mode: 'mouse', scale: 2.5 };
export const SCALE_MIN = 1.5;
export const SCALE_MAX = 4;

const clamp = s => Math.round(Math.min(SCALE_MAX, Math.max(SCALE_MIN, s)) * 10) / 10;

/** { mode, scale } as the app sees it (defaults for a missing or broken file). */
export function cursorSetting() {
  try {
    const c = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
    const scale = Number(c.scale);
    return { mode: modeOf(c.mode) || CURSOR_DEFAULT.mode, scale: Number.isFinite(scale) ? clamp(scale) : CURSOR_DEFAULT.scale };
  } catch { return { ...CURSOR_DEFAULT }; }
}

/** Merges { mode?, scale? } into the setting (scale kept within 1.5…4), writes it and returns it. */
export function setCursor({ mode, scale } = {}) {
  const now = cursorSetting();
  const next = {
    mode: modeOf(mode) || now.mode,
    scale: Number.isFinite(Number(scale)) && scale !== null && scale !== undefined ? clamp(Number(scale)) : now.scale
  };
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  const tmp = `${FILE()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(next));
  fs.renameSync(tmp, FILE());
  return next;
}
