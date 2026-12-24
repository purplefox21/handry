// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Emergency stop: a flag file every tool checks before acting. It expires on
// its own so a forgotten stop doesn't block tomorrow's work.
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from '../core/config.js';

const STOP_FILE = path.join(HOME, 'STOP');
const EXPIRES_MS = 10 * 60 * 1000;
/** The reason of a flag that only ends one job ("vazgeç"), not everything. */
export const CANCELLED = 'konuşma';

export function requestStop(reason = 'kullanıcı') {
  fs.mkdirSync(HOME, { recursive: true });
  fs.writeFileSync(STOP_FILE, JSON.stringify({ at: Date.now(), reason }));
}

export function clearStop() {
  fs.rmSync(STOP_FILE, { force: true });
}

/**
 * A new request from the user means "go on": lifts the flag, so the tools work again. Not when the emergency stop
 * was pressed at or after `since` (ms, when this request began): then false, and nothing should start.
 */
export function liftStop(since = Infinity) {
  try {
    const { at, reason } = JSON.parse(fs.readFileSync(STOP_FILE, 'utf-8'));
    if (at >= since && reason !== CANCELLED) return false;
  } catch {}
  clearStop();
  return true;
}

/** The job cancelled by voice or in the bar has ended: its flag goes too (a real emergency stop stays). */
export function endCancel() {
  try {
    if (JSON.parse(fs.readFileSync(STOP_FILE, 'utf-8')).reason === CANCELLED) clearStop();
  } catch {}
}

export function isStopped() {
  try {
    const { at } = JSON.parse(fs.readFileSync(STOP_FILE, 'utf-8'));
    if (Date.now() - at < EXPIRES_MS) return true;
    clearStop();
  } catch {}
  return false;
}

/** Was the emergency stop pressed at or after `since` (ms)? For countdowns that must not see an older stop. */
export function stopRequestedSince(since) {
  try {
    const { at } = JSON.parse(fs.readFileSync(STOP_FILE, 'utf-8'));
    return at >= since;
  } catch {
    return false;
  }
}
