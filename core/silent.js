// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Silent mode ("sessiz mod", "yazarak cevap ver"): what Handry would say aloud is written on the screen in a note
// instead (voice/silent-speaker.js). ~/.jevis/silent.json { on, at }: written by the voice/typed rule
// (core/router.js 'silent') and by the app's menu (Handry.swift › Sessiz Mod); read each time Handry speaks.
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.js';

const FILE = () => path.join(HOME, 'silent.json');

/** Is silent mode on? (No file or a broken one: off.) */
export function silentOn() {
  try { return JSON.parse(fs.readFileSync(FILE(), 'utf8')).on === true; } catch { return false; }
}

/** Turns silent mode on or off; returns the new state. */
export function setSilent(on) {
  fs.mkdirSync(HOME, { recursive: true });
  const tmp = `${FILE()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ on: Boolean(on), at: Date.now() }));
  fs.renameSync(tmp, FILE());
  return Boolean(on);
}
