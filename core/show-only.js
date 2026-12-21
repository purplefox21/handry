// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// "Sadece göster" (show-only) mode: Handry explains and draws where things are, step by step, but does nothing to
// the computer. ~/.jevis/show-only.json { on, at }: written by the voice / typed rule (core/router.js 'show_only')
// and by the app's menu (Handry.swift › Sadece Göster); read each time something would act (guard/show-only.js
// holds the rules: what stays allowed, what is refused). Like silent mode it survives a restart.
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.js';

const FILE = () => path.join(HOME, 'show-only.json');

/** Is show-only mode on? (No file or a broken one: off.) Read every time: the app's menu writes it from another process. */
export function showOnlyOn() {
  try { return JSON.parse(fs.readFileSync(FILE(), 'utf8')).on === true; } catch { return false; }
}

/** Turns show-only mode on or off; returns the new state. */
export function setShowOnly(on) {
  fs.mkdirSync(HOME, { recursive: true });
  const tmp = `${FILE()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ on: Boolean(on), at: Date.now() }));
  fs.renameSync(tmp, FILE());
  return Boolean(on);
}
