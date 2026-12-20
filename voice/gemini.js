// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Gemini voice (optional): with the user's own Google AI (Gemini) API key, Handry speaks with a Gemini
// voice instead of the Mac's. Setting `voice.engine`: "mac" (default) | "gemini"; `voice.gemini { model,
// voice }` (~/.jevis/config.json). The key lives in the Keychain (service "jevis", account
// "gemini-api-key"); never in a config file, never in a log, sent only to Google in a header.
//
// geminiEngine has the same shape as speaker.js › helperEngine: the speaker gives it one sentence at a time
// (speak / stop) and, while one sounds, the next one (prefetch) so it is already fetched when its turn comes.
// Short sentences ("Tamam.") are kept in memory per model and voice. Every clip from this model ends with
// ~200 ms of loud noise after the speech: the last 0.21 s is dropped, silence trimmed, a short fade in and
// out (done here on the samples, no ffmpeg), then a WAV in ~/.jevis/tmp is played with afplay.
// Any failure (429 quota, bad key, network, no answer in 4 s) → that sentence and the rest go to the Mac
// voice, and Gemini is not asked again for 60 s. hush → playback stops, waiting requests are cancelled.
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { config, HOME, homeDir, resetConfig } from '../core/config.js';
import { T } from '../core/i18n.js';
import { APP_NAME } from '../core/brand.js';
import { helperEngine } from './speaker.js';

const execFileAsync = promisify(execFile);

export const MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts', 'gemini-3.1-flash-tts-preview', 'gemini-2.5-flash-preview-tts'];
export const DEFAULT_MODEL = MODELS[0];
export const DEFAULT_VOICE = 'Kore';
/** Google's prebuilt voices worth offering, with how Google describes them. */
export const VOICES = [
  { name: 'Kore', tr: 'Kararlı', en: 'Firm' },
  { name: 'Puck', tr: 'Neşeli', en: 'Upbeat' },
  { name: 'Charon', tr: 'Bilgilendirici', en: 'Informative' },
  { name: 'Zephyr', tr: 'Parlak', en: 'Bright' },
  { name: 'Aoede', tr: 'Ferah', en: 'Breezy' },
  { name: 'Fenrir', tr: 'Heyecanlı', en: 'Excitable' },
  { name: 'Leda', tr: 'Genç', en: 'Youthful' },
  { name: 'Orus', tr: 'Sağlam', en: 'Firm' },
  { name: 'Callirrhoe', tr: 'Rahat', en: 'Easy-going' },
  { name: 'Sulafat', tr: 'Sıcak', en: 'Warm' },
  { name: 'Achird', tr: 'Arkadaşça', en: 'Friendly' },
  { name: 'Iapetus', tr: 'Net', en: 'Clear' }
];
export const ENGINES = ['mac', 'gemini'];

const KEY_SERVICE = 'jevis';
/** The Keychain account of the key (tests use their own name and delete it afterwards). */
export const keyAccount = () => process.env.JEVIS_GEMINI_KEY_ACCOUNT || 'gemini-api-key';
/** Google's address (tests: a fake local server). */
export const geminiBase = () => (process.env.JEVIS_GEMINI_BASE || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');

export const TIMEOUT_MS = 4000;
export const BACKOFF_MS = 60000;
const CACHE_CHARS = 60;        // sentences this short are kept in memory ("Tamam.", "Bitti.")
const CACHE_MAX = 64;

// --- settings ------------------------------------------------------------------------------------------

/** { engine, model, voice } as set now (unknown values → the defaults). */
export function voiceSettings() {
  const v = config().voice || {};
  const g = v.gemini || {};
  return {
    engine: ENGINES.includes(v.engine) ? v.engine : 'mac',
    model: MODELS.includes(g.model) ? g.model : DEFAULT_MODEL,
    voice: VOICES.some(x => x.name === g.voice) ? g.voice : DEFAULT_VOICE
  };
}

const userConfigFile = () => path.join(HOME, 'config.json');

/** Saves engine / model / voice in ~/.jevis/config.json (everything else there stays). Throws on a bad value. */
export function saveVoiceSettings({ engine, model, voice } = {}) {
  const bad = msg => Object.assign(new Error(msg), { code: 'BAD_ARGS' });
  if (engine !== undefined && !ENGINES.includes(engine)) throw bad(T(`Ses motoru "mac" ya da "gemini" olmalı.`, `The voice engine must be "mac" or "gemini".`));
  if (model !== undefined && !MODELS.includes(model)) throw bad(T(`Bilinmeyen model: ${model}`, `Unknown model: ${model}`));
  if (voice !== undefined && !VOICES.some(x => x.name === voice)) throw bad(T(`Bilinmeyen ses: ${voice} (${VOICES.map(x => x.name).join(', ')})`, `Unknown voice: ${voice} (${VOICES.map(x => x.name).join(', ')})`));
  const file = userConfigFile();
  let data = {};
  try { data = JSON.parse(fs.readFileSync(file, 'utf-8')); } catch {}
  data.voice = { ...(data.voice || {}) };
  if (engine !== undefined) data.voice.engine = engine;
  if (model !== undefined || voice !== undefined) {
    data.voice.gemini = { ...(data.voice.gemini || {}) };
    if (model !== undefined) data.voice.gemini.model = model;
    if (voice !== undefined) data.voice.gemini.voice = voice;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
  resetConfig();
  resetBackoff();
  return voiceSettings();
}

// --- the key (Keychain) --------------------------------------------------------------------------------

let keyCache = { at: 0, value: undefined };
const KEY_TTL = 30000; // the CLI may change it while the server runs

/** The key, or null. Read from the Keychain, kept in memory for 30 s. */
export async function geminiKey() {
  if (keyCache.value !== undefined && Date.now() - keyCache.at < KEY_TTL) return keyCache.value;
  let value = null;
  try {
    const { stdout } = await execFileAsync('security', ['find-generic-password', '-a', keyAccount(), '-s', KEY_SERVICE, '-w'], { timeout: 5000 });
    value = stdout.replace(/\n$/, '') || null;
  } catch {}
  keyCache = { at: Date.now(), value };
  return value;
}

/** Plausible as a key: one word, 20–200 characters. Google AI Studio keys start "AIza". */
export function looksLikeKey(value) {
  const v = String(value ?? '').trim();
  return /^[A-Za-z0-9_\-.]{20,200}$/.test(v);
}

/** Saves the key to the Keychain (on `security`'s standard input: never in a process list). */
export function saveGeminiKey(value) {
  const v = String(value ?? '').trim();
  if (!looksLikeKey(v)) throw Object.assign(new Error(T('Bu bir Google AI anahtarına benzemiyor (AIza… ile başlar).', "That doesn't look like a Google AI key (it starts with AIza…).")), { code: 'BAD_ARGS' });
  const res = spawnSync('security', ['-i'], { input: `add-generic-password -a "${keyAccount()}" -s ${KEY_SERVICE} -U -w "${v}"\n`, encoding: 'utf-8' });
  if (res.status !== 0) throw new Error(T("Anahtar Zinciri'ne yazılamadı.", "Couldn't write to the Keychain."));
  keyCache = { at: Date.now(), value: v };
  resetBackoff();
  return keyHint(v);
}

export async function removeGeminiKey() {
  await execFileAsync('security', ['delete-generic-password', '-a', keyAccount(), '-s', KEY_SERVICE]).catch(() => {});
  keyCache = { at: Date.now(), value: null };
}

/** "••••1234": all that is ever shown of the key. */
export const keyHint = value => (value ? `••••${String(value).slice(-4)}` : null);

// --- one request ---------------------------------------------------------------------------------------

/** The request body: only the text to speak (this model reads a style direction aloud), the voice. */
export function requestBody(text, voice) {
  return {
    contents: [{ parts: [{ text }] }],
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } }
  };
}

/**
 * Asks Google for one sentence. Resolves { pcm (cleaned s16le mono), rate, ms }; throws with .status (HTTP)
 * or .code ('TIMEOUT', 'NO_AUDIO', 'NETWORK'). The key goes in a header only; no error message carries it.
 */
export async function synthesize(text, { key, model = DEFAULT_MODEL, voice = DEFAULT_VOICE, signal, timeoutMs = TIMEOUT_MS, base = geminiBase(), fetchFn = fetch } = {}) {
  const started = Date.now();
  const timer = AbortSignal.timeout(timeoutMs);
  const both = signal ? AbortSignal.any([signal, timer]) : timer;
  let res, j;
  try {
    res = await fetchFn(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(requestBody(text, voice)), signal: both
    });
    j = await res.json().catch(() => ({}));
  } catch (err) {
    if (timer.aborted && !signal?.aborted) throw Object.assign(new Error(`no answer in ${timeoutMs} ms`), { code: 'TIMEOUT' });
    if (signal?.aborted) throw Object.assign(new Error('cancelled'), { code: 'CANCELLED' });
    throw Object.assign(new Error(String(err?.message || err).replaceAll(key || '\u0000', '…')), { code: 'NETWORK' });
  }
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}: ${String(j?.error?.message || '').slice(0, 160).replaceAll(key || '\u0000', '…')}`), { status: res.status });
  const part = j?.candidates?.[0]?.content?.parts?.find(p => p.inlineData?.data);
  if (!part) throw Object.assign(new Error('no audio in the answer'), { code: 'NO_AUDIO' });
  const rate = Number(/rate=(\d+)/.exec(part.inlineData.mimeType || '')?.[1] || 24000);
  const pcm = cleanPcm(Buffer.from(part.inlineData.data, 'base64'), rate);
  return { pcm, rate, ms: Date.now() - started };
}

// --- the sound -----------------------------------------------------------------------------------------

export const TAIL_SECONDS = 0.21;
const SILENCE = 184;           // -45 dBFS
const LEAD_S = 0.03, AIR_S = 0.08, FADE_IN_S = 0.015, FADE_OUT_S = 0.04;

/**
 * s16le mono → the same, without the noise tail (last 0.21 s), with leading and trailing silence trimmed
 * (30 ms kept before the voice, 80 ms after), a 15 ms fade in and a 40 ms fade out.
 */
export function cleanPcm(pcm, rate = 24000) {
  const n = Math.floor(pcm.length / 2);
  let s = new Int16Array(n);
  for (let i = 0; i < n; i++) s[i] = pcm.readInt16LE(2 * i);
  const tail = Math.round(rate * TAIL_SECONDS);
  if (s.length > tail * 2) s = s.subarray(0, s.length - tail);
  let a = 0;
  while (a < s.length && Math.abs(s[a]) <= SILENCE) a++;
  if (a >= s.length) return Buffer.alloc(0);
  let b = s.length - 1;
  while (b > a && Math.abs(s[b]) <= SILENCE) b--;
  a = Math.max(0, a - Math.round(rate * LEAD_S));
  b = Math.min(s.length - 1, b + Math.round(rate * AIR_S));
  const out = Int16Array.from(s.subarray(a, b + 1));
  const fin = Math.min(out.length, Math.round(rate * FADE_IN_S));
  for (let i = 0; i < fin; i++) out[i] = Math.round(out[i] * (i / fin));
  const fout = Math.min(out.length, Math.round(rate * FADE_OUT_S));
  for (let i = 0; i < fout; i++) { const k = out.length - 1 - i; out[k] = Math.round(out[k] * (i / fout)); }
  const buf = Buffer.alloc(out.length * 2);
  for (let i = 0; i < out.length; i++) buf.writeInt16LE(out[i], 2 * i);
  return buf;
}

/** A WAV file's bytes for s16le mono PCM. */
export function toWav(pcm, rate = 24000) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

/** Plays a WAV with afplay: onStart when it starts, onDone when it ends or is stopped. */
export function afplayPlayer(file, { onStart, onDone }) {
  const child = spawn('/usr/bin/afplay', [file], { stdio: 'ignore' });
  let done = false;
  const end = () => { if (!done) { done = true; onDone(); } };
  child.on('close', end);
  child.on('error', end);
  onStart();
  return { stop: () => { try { child.kill(); } catch {} } };
}

/** Tests and a test server: the WAV is copied into dir, nothing is heard. */
export function filePlayer(dir, { ms = 30 } = {}) {
  return (file, { onStart, onDone }) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(file, path.join(dir, `played-${Date.now()}-${path.basename(file)}`));
    let done = false;
    const t0 = setTimeout(onStart, 2);
    const t1 = setTimeout(() => { if (!done) { done = true; onDone(); } }, ms);
    return { stop: () => { clearTimeout(t0); clearTimeout(t1); if (!done) { done = true; onDone(); } } };
  };
}

// --- the engine ----------------------------------------------------------------------------------------

let blockedUntil = 0;          // after a failure: Mac voice until then (shared, so Settings' "Try it" sees it)
let lastFailure = null;        // { at, why } for Settings (no key in it)
/** A new key or setting: try Gemini again at once. */
export function resetBackoff() { blockedUntil = 0; }
export const geminiState = () => ({ blockedUntil, lastFailure });

const why = err => (err?.status === 429 ? 'quota' : err?.status === 400 || err?.status === 401 || err?.status === 403 ? 'key' : err?.code === 'TIMEOUT' ? 'timeout' : err?.code === 'NO_KEY' ? 'no_key' : 'error');

/**
 * Same shape as helperEngine. mac: the Mac voice factory (fallback, and the engine whenever the setting is
 * "mac"); player(file, { onStart, onDone }) → { stop }; settings / key / synth / now / log: for tests.
 */
export function geminiEngine({ onStart, onDone, mac = helperEngine, player = afplayPlayer, settings = voiceSettings, key = geminiKey, synth = synthesize, now = Date.now, timeoutMs = TIMEOUT_MS, backoffMs = BACKOFF_MS, tmpDir = null, log = m => console.log(m) }) {
  const macEngine = mac({ onStart, onDone });
  const cache = new Map();     // `${model}|${voice}|${text}` → WAV bytes
  const pending = new Map();   // same key → { promise, controller }
  let gen = 0;                 // stop() moves it on: answers of before are dropped
  let playing = null;          // { id, handle, file }
  const dir = () => tmpDir || homeDir('tmp');

  const wantsGemini = () => settings().engine === 'gemini';
  const usable = () => wantsGemini() && now() >= blockedUntil;
  const keyOf = (s, text) => `${s.model}|${s.voice}|${text}`;

  function cancelPending() {
    for (const p of pending.values()) p.controller.abort();
    pending.clear();
  }

  function fail(err) {
    const reason = why(err);
    if (reason === 'no_key') return; // nothing to wait for: a saved key works at once
    if (now() < blockedUntil) return;
    blockedUntil = now() + backoffMs;
    lastFailure = { at: now(), why: reason };
    cancelPending();
    log(T(`Gemini sesi: ${reason === 'quota' ? 'kota doldu (429)' : reason === 'key' ? 'anahtar kabul edilmedi' : reason === 'timeout' ? `${timeoutMs / 1000} sn'de cevap gelmedi` : 'hata'}; ${Math.round(backoffMs / 1000)} sn Mac sesi.`,
      `Gemini voice: ${reason === 'quota' ? 'quota exceeded (429)' : reason === 'key' ? 'key not accepted' : reason === 'timeout' ? `no answer in ${timeoutMs / 1000} s` : 'error'}; Mac voice for ${Math.round(backoffMs / 1000)} s.`));
  }

  /** The WAV of a sentence: from memory, from a request already on its way, or a new request. */
  function fetchWav(text) {
    const s = settings();
    const k = keyOf(s, text);
    if (cache.has(k)) { const wav = cache.get(k); cache.delete(k); cache.set(k, wav); return Promise.resolve(wav); }
    if (pending.has(k)) return pending.get(k).promise;
    const controller = new AbortController();
    const promise = (async () => {
      const apiKey = await key();
      if (!apiKey) throw Object.assign(new Error('no key'), { code: 'NO_KEY' });
      if (controller.signal.aborted) throw Object.assign(new Error('cancelled'), { code: 'CANCELLED' });
      const { pcm, rate } = await synth(text, { key: apiKey, model: s.model, voice: s.voice, signal: controller.signal, timeoutMs });
      if (!pcm.length) throw Object.assign(new Error('silent clip'), { code: 'NO_AUDIO' });
      const wav = toWav(pcm, rate);
      if (text.length <= CACHE_CHARS) {
        cache.set(k, wav);
        while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
      }
      return wav;
    })();
    const entry = { promise, controller };
    pending.set(k, entry);
    promise.then(() => { if (pending.get(k) === entry) pending.delete(k); }, err => {
      if (pending.get(k) === entry) pending.delete(k);
      if (!controller.signal.aborted) fail(err);
    });
    return promise;
  }

  return {
    name: () => (usable() ? 'gemini' : macEngine.name?.() || 'mac'),
    warm() { macEngine.warm?.(); if (wantsGemini()) key().catch(() => {}); },
    /** The sentence after the one sounding: fetched now, so it is ready when its turn comes. */
    prefetch(text) { if (usable()) fetchWav(text).catch(() => {}); },
    speak(id, text) {
      if (!usable()) return macEngine.speak(id, text);
      const mine = gen;
      fetchWav(text).then(wav => {
        if (mine !== gen) return; // hushed meanwhile
        fs.mkdirSync(dir(), { recursive: true });
        const file = path.join(dir(), `gemini-${process.pid}-${id}.wav`);
        fs.writeFileSync(file, wav);
        const me = { id, file, handle: null };
        playing = me;
        me.handle = player(file, {
          onStart: () => { if (playing === me) onStart(id); },
          onDone: () => {
            fs.rm(file, { force: true }, () => {});
            if (playing === me) { playing = null; onDone(id); }
          }
        });
      }, () => {
        if (mine !== gen) return;
        macEngine.speak(id, text); // this sentence (and, for 60 s, the rest) in the Mac's voice
      });
    },
    stop(id) {
      gen++;
      cancelPending();
      const p = playing;
      playing = null;
      p?.handle?.stop();
      macEngine.stop(id);
    },
    close() { this.stop(); macEngine.close?.(); },
    /** Tests. */
    _state: () => ({ cache: cache.size, pending: pending.size, blockedUntil, playing: playing?.id || null })
  };
}

// --- Settings › Voice ----------------------------------------------------------------------------------

const SAMPLE = () => T(`Merhaba, ben ${APP_NAME}. Böyle konuşacağım.`, `Hi, I'm ${APP_NAME}. This is how I'll sound.`);

const failText = err => ({
  quota: T('Google ücretsiz kotası doldu (429). Biraz bekle; o sırada Mac sesi konuşur.', 'Google free-tier quota is used up (429). Wait a little; the Mac voice speaks meanwhile.'),
  key: T('Google anahtarı kabul etmedi. Anahtarı Google AI Studio\'dan yeniden kopyala.', 'Google did not accept the key. Copy it again from Google AI Studio.'),
  timeout: T('Google 8 saniyede cevap vermedi.', 'Google did not answer in 8 seconds.'),
  no_key: T('Önce Google AI anahtarını kaydet.', 'Save a Google AI key first.'),
  error: T('Gemini sesi alınamadı.', "Couldn't get the Gemini voice.")
})[why(err)];

/** What Settings › Voice shows. */
export async function voiceStatus() {
  const s = voiceSettings();
  const k = await geminiKey();
  return {
    ...s,
    key: keyHint(k),
    voices: VOICES.map(v => ({ name: v.name, label: `${v.name} · ${T(v.tr, v.en)}` })),
    models: MODELS,
    fallback: Date.now() < blockedUntil ? { until: blockedUntil, why: lastFailure?.why } : null
  };
}

/**
 * "Try it": one short sentence in the chosen voice. Gemini: asked now (8 s), played with player, so a bad key
 * or the quota shows up here. Mac: speakMac(text).
 */
export async function tryVoice({ player = afplayPlayer, speakMac = () => {}, synth = synthesize, tmpDir = null } = {}) {
  const s = voiceSettings();
  const text = SAMPLE();
  if (s.engine !== 'gemini') { speakMac(text); return { ok: true, engine: 'mac', text }; }
  const k = await geminiKey();
  if (!k) return { ok: false, engine: 'gemini', error: failText({ code: 'NO_KEY' }) };
  try {
    const { pcm, rate, ms } = await synth(text, { key: k, model: s.model, voice: s.voice, timeoutMs: 8000 });
    const dir = tmpDir || homeDir('tmp');
    const file = path.join(dir, `gemini-try-${Date.now()}.wav`);
    fs.writeFileSync(file, toWav(pcm, rate));
    player(file, { onStart: () => {}, onDone: () => fs.rm(file, { force: true }, () => {}) });
    resetBackoff();
    return { ok: true, engine: 'gemini', ms, text };
  } catch (err) {
    return { ok: false, engine: 'gemini', error: failText(err) };
  }
}

/** The /api/voice… endpoints (app/server.js): { status, body }. */
export async function voiceRequest(action, body = {}, { player, speakMac } = {}) {
  try {
    if (action === 'status') return { status: 200, body: await voiceStatus() };
    if (action === 'settings') { saveVoiceSettings(body); return { status: 200, body: await voiceStatus() }; }
    if (action === 'key') { saveGeminiKey(body.key); return { status: 200, body: await voiceStatus() }; }
    if (action === 'removeKey') {
      await removeGeminiKey();
      if (voiceSettings().engine === 'gemini') saveVoiceSettings({ engine: 'mac' });
      return { status: 200, body: await voiceStatus() };
    }
    if (action === 'try') return { status: 200, body: await tryVoice({ player, speakMac }) };
    return { status: 404, body: { error: 'unknown' } };
  } catch (err) {
    return { status: err.code === 'BAD_ARGS' ? 400 : 500, body: { error: err.message } };
  }
}
