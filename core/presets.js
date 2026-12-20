// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Modes ("Mod"): a few ready choices that set the separate switches in one go, so nobody has to set them one by
// one. The app (app/macos/Presets.swift) owns them: it applies a preset through its own menu code (voice mode and
// "Ekranı İzle" still show their first-time notes) and works out which one is on from the real switches. Said or
// typed ("eller serbest moduna geç", "switch to game mode"), the server only asks the app:
// ~/.jevis/preset-request.json { name, at }, which the app reads once a second, applies and deletes.
// "Sormadan Yap" is never part of a preset.
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.js';
import { T } from './i18n.js';

/** The four presets, as the app sets them (watch rate: a number a minute or 'auto'). */
export const PRESETS = {
  everyday: { tr: 'Günlük', en: 'Everyday', voice: false, watch: { on: false }, silent: false, arrows: false, pointer: 'mouse' },
  'hands-free': { tr: 'Eller Serbest', en: 'Hands-free', voice: true, watch: { on: true, perMinute: 'auto' }, silent: false, arrows: false, pointer: 'mouse' },
  'quiet-work': { tr: 'Sessiz Çalışma', en: 'Quiet Work', voice: true, watch: { on: true, perMinute: 'auto' }, silent: true, arrows: false, pointer: 'mouse' },
  game: { tr: 'Oyun', en: 'Game', voice: true, watch: { on: true, perMinute: 5 }, silent: true, arrows: true, pointer: 'mouse' }
};

export const presetLabel = name => (PRESETS[name] ? T(PRESETS[name].tr, PRESETS[name].en) : name);

/** Asks the app to switch to a preset. Returns the name, or null for an unknown one. */
export function requestPreset(name) {
  if (!PRESETS[name]) return null;
  fs.mkdirSync(HOME, { recursive: true });
  const file = path.join(HOME, 'preset-request.json');
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ name, at: Date.now() }));
  fs.renameSync(tmp, file);
  return name;
}

// Turkish: the preset's own name and "moduna geç" ("oyun modu aç" stays game mode's arrow keys, core/arrows.js;
// "sessiz moda geç" stays silent mode). English: "switch to … mode" ("game mode" alone stays the arrow keys).
const TR_NAMES = [['everyday', 'günlük|gündelik|normal'], ['hands-free', 'eller serbest'], ['quiet-work', 'sessiz çalışma'], ['game', 'oyun']];
const EN_NAMES = [['everyday', 'everyday|daily|normal'], ['hands-free', 'hands[- ]?free'], ['quiet-work', 'quiet work(?:ing)?'], ['game', 'game|gaming']];

/** "eller serbest moduna geç" → 'hands-free'; null when the sentence is not one of these. c: lower case. */
export function presetCommand(c) {
  const s = String(c).replace(/[,;]/g, ' ').replace(/\s+/g, ' ').trim().replace(/ (?:lütfen|hadi|artık|please|now)$/u, '').replace(/^(?:hadi|lütfen|please) /u, '');
  for (const [name, words] of TR_NAMES) {
    // "oyun modu aç" / "oyun modunu başlat" are the arrow keys: for the game preset only "moduna geç / gir"
    const verbs = name === 'game' ? '(?:moduna|moda) (?:geç|gir)\\p{L}*' : '(?:moduna|moda) (?:geç|gir)\\p{L}*|modunu (?:aç|başlat|seç)\\p{L}*|modu (?:aç|başlat|seç)\\p{L}*';
    if (new RegExp(`^(?:${words}) (?:${verbs})$`, 'u').test(s)) return name;
  }
  for (const [name, words] of EN_NAMES) {
    const verbs = name === 'game' ? '(?:switch|change|go|move) (?:to|into)|use' : '(?:switch|change|go|move) (?:to|into)|use|turn on|enable|start';
    if (new RegExp(`^(?:${verbs}) (?:the )?(?:${words}) (?:mode|preset)$`, 'u').test(s)) return name;
    if (name !== 'game' && new RegExp(`^(?:${words}) (?:mode|preset)(?: on)?$`, 'u').test(s)) return name;
  }
  return null;
}
