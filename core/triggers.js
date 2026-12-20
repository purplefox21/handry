// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Standing spoken triggers ("from now on, every time I say X, do Y"): "her 'sonraki'
// dediğimde sağ ok'a bas". A word or a short phrase said on its own, in any way (typed, named, or unnamed in voice
// mode), runs a plain command the sure rules decided when the trigger was made. Kept in ~/.jevis/triggers.json
// until removed, and cleared when the server starts again (app/server.js).
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.js';
import { NAME_VARIANTS, WAKE_VARIANTS } from './brand.js';

import { T } from './i18n.js';

/** A trigger whose command didn't work: one short line (it never becomes a job for the brain). */
export const triggerFailed = (said, reason) => T(`"${said}" tetikleyicisi olmadı: ${reason}`, `The "${said}" trigger didn't work: ${reason}`);

export const MAX_TRIGGERS = 8;
export const MAX_WORDS = 4;
const FILE = () => path.join(HOME, 'triggers.json');

/** As core/talk.js folds what was heard: lower case (Turkish), no punctuation, single spaces. */
export const foldPhrase = s => String(s ?? '').toLocaleLowerCase('tr').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();

// Stop, yes/no and Handry's own name: never a trigger (they have their own meaning, said often)
// ("kes" may be one: said while Handry talks, a job or a loop runs, it still hushes / stops first: core/talk.js)
const REFUSED = new Set(['dur', 'sus', 'yeter', 'evet', 'hayır', 'tamam', 'olur', 'peki', 'iptal', 'vazgeç', 'durdur', 'onayla',
  'yes', 'no', 'ok', 'okay', 'stop', 'quiet', 'enough', 'cancel', 'yeah', 'yep', 'nope', 'hey', 'merhaba', 'selam', 'hi', 'hello',
  ...NAME_VARIANTS, ...WAKE_VARIANTS]);

export function listTriggers() {
  try {
    const list = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
    return Array.isArray(list) ? list.filter(t => t && t.phrase && t.route) : [];
  } catch { return []; }
}

function save(list) {
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  fs.writeFileSync(FILE(), JSON.stringify(list, null, 2));
}

/** Why this phrase can't be a trigger: 'common' | 'long' | 'empty', or null when it can. */
export function refusedPhrase(phrase) {
  const p = foldPhrase(phrase);
  if (!p) return 'empty';
  const words = p.split(' ');
  if (words.length > MAX_WORDS) return 'long';
  if (words.every(w => REFUSED.has(w))) return 'common';
  return null;
}

/**
 * Adds (or replaces, for the same phrase) a trigger: { said, command, route, args }.
 * { ok: true, trigger, replaced } or { ok: false, reason: 'common' | 'long' | 'empty' | 'full' }.
 */
export function addTrigger({ said, command, route, args = {} }) {
  const why = refusedPhrase(said);
  if (why) return { ok: false, reason: why };
  const phrase = foldPhrase(said);
  const list = listTriggers();
  const replaced = list.some(t => t.phrase === phrase);
  const rest = list.filter(t => t.phrase !== phrase);
  if (!replaced && rest.length >= MAX_TRIGGERS) return { ok: false, reason: 'full' };
  const trigger = { phrase, said: String(said).trim(), command: String(command).trim(), route, args, at: Date.now() };
  save([...rest, trigger]);
  return { ok: true, trigger, replaced };
}

/** Removes one trigger (by its phrase) or all of them: the removed ones. */
export function removeTriggers(phrase = null) {
  const list = listTriggers();
  const p = phrase ? foldPhrase(phrase) : null;
  const gone = p ? list.filter(t => t.phrase === p) : list;
  if (gone.length) save(list.filter(t => !gone.includes(t)));
  return gone;
}

/** At server start: the triggers last until removed or until Handry starts again. */
export function clearTriggers() {
  try { fs.rmSync(FILE(), { force: true }); } catch {}
}

/** The trigger whose phrase is the whole of what was said (already folded the same way), or null. */
export function matchTrigger(folded) {
  const said = foldPhrase(folded);
  if (!said || said.split(' ').length > MAX_WORDS) return null;
  return listTriggers().find(t => t.phrase === said) || null;
}
