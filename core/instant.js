// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Instant words (S19, "başlat diyeceğim oynayacak, dur diyeceğim birden duracak, 'buradan kes' diyeceğim"). In voice
// mode a sentence is handed over only after ~0.7 s of silence, then the rule takes ~0.3 s: a video runs on for about
// a second. While an app with a profile (core/profiles.js: DaVinci Resolve…) is in front, its few short phrases act
// the moment the recognizer writes them in the live words (app/macos/Listener.swift › checkInstant), before the
// sentence ends; the app posts the phrase with when it was said, and the final sentence later says instantDone.
// This module: the list for the app in front (cached ~1 s), the profile module (core/profiles.js: an empty list
// without it), how long ago the user began saying the word (backMs, for "kes"), which phrases ran (so their final is
// dropped), at most 3 a second, the app checked again right before a command runs, and (S19-C) whether a whole
// utterance is a profile command of the app in front (step(): core/talk.js's editing window and "dur" rule). The checks against Handry's own voice, the loop and the job are
// core/talk.js's (talk.instant). Setting voice.instant (handry.config.json), JEVIS_INSTANT=off. No words are logged.
import { config } from './config.js';
import { showOnlyOn } from './show-only.js';
import { liftStop } from '../guard/stop.js';

/** Instant words on? voice.instant (default true); JEVIS_INSTANT=off / on for one run. */
export function instantEnabled() {
  const env = String(process.env.JEVIS_INSTANT || '').toLowerCase();
  if (env === 'off' || env === '0' || env === 'false') return false;
  if (env === 'on' || env === '1' || env === 'true') return true;
  return config().voice?.instant !== false;
}

const PLAIN = { ı: 'i', ş: 's', ğ: 'g', ü: 'u', ö: 'o', ç: 'c', â: 'a', î: 'i', û: 'u', é: 'e' };
/** Lower case the Turkish way, without accents, words of letters and digits (the same as Listener.foldWords). */
export function foldWords(text) {
  return String(text ?? '').toLocaleLowerCase('tr').replace(/[ışğüöçâîûé]/g, c => PLAIN[c]).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}
export const foldPhrase = text => foldWords(text).join(' ');

/** The listed entry for a phrase the app posted (folded the same way on both sides), or null. */
export function findPhrase(phrase, words = []) {
  const f = foldPhrase(phrase);
  return f ? words.find(w => foldPhrase(w.phrase) === f) || null : null;
}

/**
 * The final sentence without the instant phrase that already ran: "dur" → '', "Dur." → '', "dur bir saniye şunu sil"
 * → "bir saniye şunu sil", "tamam dur, şunu sil" → "tamam şunu sil". The phrase is looked for among the first
 * words (the instant fired from at most 3 of them); not found: the text as it was.
 */
export function stripPhrase(text, phrase) {
  const tokens = String(text ?? '').trim().split(/\s+/).filter(Boolean);
  const p = foldWords(phrase);
  if (!p.length) return String(text ?? '').trim();
  const folded = tokens.map(t => foldWords(t).join(' '));
  // (a token of punctuation alone folds to '': skipped when matching)
  const idx = folded.map((f, i) => [f, i]).filter(([f]) => f);
  for (let s = 0; s + p.length <= idx.length && s <= 3; s++) {
    if (p.every((w, k) => idx[s + k][0] === w)) {
      const drop = new Set(idx.slice(s, s + p.length).map(([, i]) => i));
      const rest = tokens.filter((_, i) => !drop.has(i)).join(' ').replace(/^[\s,.;:!?-]+/, '').trim();
      return foldWords(rest).length ? rest : '';
    }
  }
  return String(text ?? '').trim();
}

/** stripPhrase, and the phrase said again right after it too ("dur dur" → '', "başlat başlat şunu" → "şunu"). */
export function stripRepeats(text, phrase) {
  const p = foldWords(phrase);
  let rest = stripPhrase(text, phrase);
  for (let i = 0; i < 3 && rest; i++) {
    const w = foldWords(rest);
    if (!(p.length && w.length >= p.length && p.every((x, k) => w[k] === x))) break;
    rest = stripPhrase(rest, phrase);
  }
  return rest;
}

/**
 * How long ago the user began saying the word (ms, at most 3000): since the recognizer wrote it (now − wordAt), plus
 * how long the word itself took: from the phrase's first sound when the phrase is that word alone (heardAt), else
 * an estimate of 300 ms.
 */
export function backMsFor({ heardAt, wordAt, now = Date.now(), alone = true } = {}) {
  const word = Number(wordAt) || now;
  const since = Math.max(0, now - word);
  const heard = Number(heardAt);
  const saying = alone && heard > 0 && heard <= word ? word - heard : 300;
  return Math.min(3000, Math.round(since + Math.min(saying, 3000)));
}

let profilesModule; // undefined: not tried; null: not there
let profilesTriedAt = 0;
/** core/profiles.js (instantWords, runProfileCommand, profileCommand, profileFor, effectiveFront, noteFront…), or null. */
export async function loadProfiles() {
  // (tried again after a minute: a server running while the file appears)
  if (profilesModule === undefined || (profilesModule === null && Date.now() - profilesTriedAt > 60000)) {
    profilesTriedAt = Date.now();
    try { profilesModule = await import('./profiles.js'); } catch { profilesModule = null; }
  }
  return profilesModule;
}

/** { app, bundleId } from what frontApp() gives (an object or a name). */
const frontOf = f => (!f ? null : typeof f === 'string' ? { app: f } : f.app || f.bundleId ? { app: f.app || '', bundleId: f.bundleId || '', ...(f.pid ? { pid: f.pid } : {}) } : null);

/**
 * deps:
 *   frontApp   () => { app, bundleId } | name | Promise of one: the app in front (core/screen.js's sense; no slow call
 *              per request)
 *   voiceMode  () => bool: voice mode is on (~/.jevis/voice-mode.json)
 *   dialogOpen () => bool: a confirmation card is open
 *   profiles   () => Promise<module | null>: core/profiles.js (or a fake with the same functions)
 *   callTool   (name, args) => result: the tools a command runs with (core/tools.js; null: profiles.js imports it)
 *   enabled    () => bool (instantEnabled)
 *   now, cacheMs (1000), perSecond (3)
 */
export function createInstant({ frontApp = () => null, voiceMode = () => false, dialogOpen = () => false, profiles = loadProfiles, callTool = null, enabled = instantEnabled, now = Date.now, cacheMs = 1000, perSecond = 3 } = {}) {
  let cache = { at: -Infinity, app: '', words: [], pending: null };
  let seen = { at: -Infinity, front: null, pending: null };
  let fires = [];
  const accepted = []; // { at: utteranceAt, phrase, kept }

  /** The app in front, at most cacheMs old (fresh: asked now); the profiles module hears it (noteFront). */
  async function frontNow({ fresh = false } = {}) {
    if (fresh || now() - seen.at > cacheMs) {
      seen.pending ||= Promise.resolve().then(frontApp).then(f => frontOf(f), () => null).then(async front => {
        const mod = await profiles().catch(() => null);
        try { if (front) mod?.noteFront?.(front); } catch {}
        seen = { at: now(), front, pending: null };
        return front;
      });
      return seen.pending;
    }
    return seen.front;
  }

  async function lookup() {
    const mod = await profiles().catch(() => null);
    const front = await frontNow();
    const app = front?.app || front?.bundleId || '';
    if (!front) return { app, words: [], reason: 'no_app' };
    if (!mod || typeof mod.instantWords !== 'function') return { app, words: [], reason: 'no_profiles' };
    let list = [];
    try { list = await mod.instantWords(front); } catch { list = []; }
    const words = (Array.isArray(list) ? list : [])
      .filter(w => w && typeof w.phrase === 'string' && foldPhrase(w.phrase) && w.commandId != null && w.profileId != null)
      .slice(0, 40)
      .map(w => ({ phrase: w.phrase, commandId: w.commandId, profileId: w.profileId }));
    return { app, words, reason: words.length ? null : 'no_profile' };
  }

  /** The list for the app in front now ({ app, words, reason }); empty unless on, voice mode on, no card open. */
  async function current() {
    if (!enabled()) return { app: '', words: [], reason: 'off' };
    // "sadece göster" modu: an app's commands press keys; no instant words at all (guard/show-only.js)
    if (showOnlyOn()) return { app: '', words: [], reason: 'show_only' };
    if (!voiceMode()) return { app: '', words: [], reason: 'voice_off' };
    if (dialogOpen()) return { app: '', words: [], reason: 'dialog' };
    if (now() - cache.at > cacheMs) {
      cache.pending ||= lookup().then(r => { cache = { at: now(), ...r, pending: null }; return r; }, () => { cache = { at: now(), app: '', words: [], reason: 'error', pending: null }; });
      await cache.pending;
    }
    return { app: cache.app, words: cache.words, reason: cache.reason || null };
  }

  return {
    current,
    frontNow,
    /** The phrase is one of the last list's (at most 5 s old), without waiting. */
    listed(text) {
      if (!enabled() || now() - cache.at > 5000) return false;
      return Boolean(findPhrase(text, cache.words));
    },
    /**
     * Is the whole utterance a command of the profile of the app in front (core/profiles.js › profileCommand)?
     * → { route: 'profile', args, name } or null. Cheap when the words can't be one anywhere (mayBeProfile); the app
     * in front is the cached one (≤ cacheMs), asked for when older. Not tied to voice mode (typed "dur" too).
     */
    async step(text) {
      if (!enabled() || showOnlyOn()) return null;
      const mod = await profiles().catch(() => null);
      if (!mod || typeof mod.profileCommand !== 'function') return null;
      try { if (mod.mayBeProfile && !mod.mayBeProfile(text)) return null; } catch { return null; }
      const front = await frontNow();
      if (!front) return null;
      let d = null;
      try { d = mod.profileCommand(text, { front }); } catch { d = null; }
      if (!d) return null;
      let name = d.args?.profile || '';
      try { name = mod.getProfile?.(d.args.profile)?.name || name; } catch {}
      return { ...d, name };
    },
    /** At most perSecond fires a second: true when this one may go. */
    allow() {
      const t = now();
      fires = fires.filter(x => t - x < 1000);
      if (fires.length >= perSecond) return false;
      fires.push(t);
      return true;
    },
    /** This phrase ran for the phrase that began at utteranceAt (the final's startedAt). */
    accept(utteranceAt, phrase) {
      const t = now();
      while (accepted.length && (t - accepted[0].kept > 60000 || accepted.length > 20)) accepted.shift();
      if (Number(utteranceAt)) accepted.push({ at: Number(utteranceAt), phrase, kept: t });
    },
    forget(utteranceAt) {
      const i = accepted.findIndex(a => Math.abs(a.at - Number(utteranceAt)) < 1);
      if (i >= 0) accepted.splice(i, 1);
    },
    /** The phrase that ran for the final that began at startedAt (once), or null. */
    take(startedAt) {
      const i = accepted.findIndex(a => Math.abs(a.at - Number(startedAt)) < 1);
      return i >= 0 ? accepted.splice(i, 1)[0].phrase : null;
    },
    /**
     * Runs the profile's command (core/profiles.js › runProfileCommand), after looking at the app in front again (it
     * doesn't): another app in front now → nothing ({ ok: false, reason: 'front_changed' }). Handry's own bar in
     * front: the keys go to the app behind it. → { ok, text }.
     */
    async run(entry, { backMs, onEvent = () => {} } = {}) {
      if (showOnlyOn()) return { ok: false, reason: 'show_only' };
      const mod = await profiles().catch(() => null);
      if (!mod || typeof mod.runProfileCommand !== 'function') return { ok: false, reason: 'no_profiles' };
      const f = await frontNow({ fresh: true });
      const app = mod.effectiveFront ? mod.effectiveFront(f) : f;
      if (!app || mod.profileFor?.(app)?.id !== entry.profileId) return { ok: false, reason: 'front_changed' };
      liftStop(); // the user's own word: an old stop is over
      return await mod.runProfileCommand(entry.profileId, entry.commandId, { backMs, onEvent, ...(callTool ? { callTool } : {}), ...(f && app !== f && app.app ? { app: app.app } : {}) });
    }
  };
}
