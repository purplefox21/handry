// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// "Hey Handry" (and the older "Hey Foxie" / "Hey Fox") and live speech in the app (Handry.app), without a microphone: phrases are
// spoken by macOS (Yelda) into files and run through the app's own listener
// (Handry --test-listener), the same steps the microphone goes through. Then
// the phrase audio it keeps goes through whisper, as in the bar.
// Voice mode (always listening, --open): every phrase is handed over as text when it ends, with how sure
// the recognizer was and when it was said; nothing is written to disk.
// Voice mode over a sound that never pauses (an ad, music, a fan): a phrase spoken over a noise bed still comes out.
// The listener's counters (numbers only, what ~/.jevis/listener.json holds) come with each run's events.
// Handry --test-listener-sim (made-up sound, fake clock, no recognizer): the watchdog and the no-pause rule.
// Needs the app (Handry.app) installed and its Speech Recognition permission (the test mode never asks for it).
// HANDRY_APP=dist/Handry.app runs a fresh build instead of the installed one (same identity, same permission).
// Usage: node tests/listener-e2e.mjs [--open-only]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { INSTALLED } from '../app/macos/build.js';
import { transcribe, stripWake } from '../voice/stt.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jevis-listener-'));
const APP_TO_RUN = process.env.HANDRY_APP ? path.resolve(process.env.HANDRY_APP) : INSTALLED;
const OPEN_ONLY = process.argv.includes('--open-only');
const norm = s => String(s).toLocaleLowerCase('tr').replace(/[.,!?;:'’"]/g, ' ').replace(/\s+/g, ' ').trim();

function speak(name, text) {
  const aiff = path.join(dir, `${name}.aiff`);
  const wav = path.join(dir, `${name}.wav`);
  execFileSync('say', ['-v', 'Yelda', '-o', aiff, text]);
  execFileSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16@48000', '-c', '1', aiff, wav]);
  return wav;
}

function listen(wav, { active = false, open = false } = {}) {
  const out = `${wav}.json`;
  execFileSync('open', ['-n', '-W', '-a', APP_TO_RUN, '--args', '--test-listener', wav, '--out', out, ...(active ? ['--active'] : []), ...(open ? ['--open'] : [])], { timeout: 60000 });
  return JSON.parse(fs.readFileSync(out, 'utf-8')).events;
}

// 16-bit mono WAV in and out (afconvert writes LEI16@48000; its header may carry extra chunks)
function readWav(file) {
  const b = fs.readFileSync(file);
  let at = 12, rate = 48000;
  while (at + 8 <= b.length) {
    const id = b.toString('ascii', at, at + 4), size = b.readUInt32LE(at + 4);
    if (id === 'fmt ') rate = b.readUInt32LE(at + 12);
    if (id === 'data') {
      const n = Math.floor(Math.min(size, b.length - at - 8) / 2);
      const pcm = new Float32Array(n);
      for (let i = 0; i < n; i++) pcm[i] = b.readInt16LE(at + 8 + i * 2) / 32768;
      return { rate, pcm };
    }
    at += 8 + size + (size % 2);
  }
  throw new Error(`no data chunk: ${file}`);
}
function writeWav(file, pcm, rate) {
  const b = Buffer.alloc(44 + pcm.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + pcm.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(pcm.length * 2, 40);
  for (let i = 0; i < pcm.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, pcm[i])) * 32767), 44 + i * 2);
  fs.writeFileSync(file, b);
}
const rmsDb = a => { let s = 0; for (const v of a) s += v * v; return 10 * Math.log10(s / Math.max(1, a.length) || 1e-12); };
/** The phrase with a steady noise bed under it: `lead` seconds of noise first (so it never pauses), `tail` after. */
function overNoise(name, wav, { lead = 6.5, tail = 2, below = 15 } = {}) {
  const { rate, pcm } = readWav(wav);
  // the speech's own loudness, from its loud part (frames above -45 dB)
  const loud = [];
  for (let i = 0; i + 480 <= pcm.length; i += 480) { const f = pcm.subarray(i, i + 480); if (rmsDb(f) > -45) loud.push(...f); }
  const speechDb = rmsDb(loud);
  const out = new Float32Array(Math.round((lead + tail) * rate) + pcm.length);
  let seed = 12345, lp = 0;
  for (let i = 0; i < out.length; i++) { seed = (seed * 1103515245 + 12345) >>> 0; lp = lp * 0.6 + ((seed / 2 ** 32) * 2 - 1) * 0.4; out[i] = lp; }
  const gain = 10 ** ((speechDb - below - rmsDb(out)) / 20);
  for (let i = 0; i < out.length; i++) out[i] *= gain;
  const start = Math.round(lead * rate);
  for (let i = 0; i < pcm.length; i++) out[start + i] += pcm[i];
  const file = path.join(dir, `${name}.wav`);
  writeWav(file, out, rate);
  return { file, speechDb, noiseDb: speechDb - below };
}
/** The counters hold numbers only (and the mode's name): never a word that was said. */
const countersOk = (c, { delivered }) => c && c.open === true && c.phrasesDelivered === delivered && c.phrasesBegun >= delivered
  && c.buffersInLast5s > 0 && c.lastBufferAgoMs >= 0 && c.lastBufferAgoMs < 5000 && typeof c.noiseFloorDb === 'number'
  && c.watchdogRestarts === 0 && Object.entries(c).every(([k, v]) => ['type', 'mode'].includes(k) || typeof v === 'number' || typeof v === 'boolean');
const showCounters = c => c ? `sayaçlar: başlayan ${c.phrasesBegun} (duraksız ${c.phrasesBegunNoPause}), verilen ${c.phrasesDelivered}, boş ${c.phrasesEmpty}, sözsüz ${c.phrasesNoSpeech}, 20 sn ${c.phrasesCutAt20s}, son 5 sn tampon ${c.buffersInLast5s}, son tampon ${c.lastBufferAgoMs} ms önce, taban ${c.noiseFloorDb} dB` : 'sayaç yok';

let passed = 0;
let total = 0;
async function check(name, fn) {
  total++;
  const started = Date.now();
  let ok = false;
  let note = '';
  try { const r = await fn(); ok = r && typeof r === 'object' && 'ok' in r ? Boolean(r.ok) : Boolean(r); note = r?.note || ''; } catch (err) { note = err.message; }
  if (ok) passed++;
  console.log(`${ok ? '✅' : '❌'} ${String(Date.now() - started).padStart(6)} ms  ${name}${note ? `\n          → ${note}` : ''}`);
}

const final = events => events.find(e => e.type === 'final');
const describe = events => events.filter(e => e.type !== 'partial').map(e => e.type + (e.text ? `: "${e.text}"` : '')).join(' · ');

try {
  await check('Sayaçlar ve bekçi (Handry --test-listener-sim: uydurma ses, sahte saat, mikrofon ve tanıyıcı yok)', async () => {
    const appBin = path.join(APP_TO_RUN, 'Contents', 'MacOS', path.basename(APP_TO_RUN, '.app'));
    const run = spawnSync(appBin, ['--test-listener-sim'], { encoding: 'utf-8', timeout: 30000 });
    const cases = Object.fromEntries(String(run.stdout || '').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)).map(c => [c.case, c]));
    const q = cases['quiet-then-speech'], bed = cases['noise-bed'], ad = cases['speech-over-ad'], long = cases['long-speech'], stall = cases['stalled-tap'];
    const bedFloor = bed?.floorEachSecond || [];
    const ok = q?.phrasesDelivered === 1 && q.watchdogRestarts === 0
      && bed?.phrasesBegunNoPause >= 1 && bedFloor.findIndex(f => f >= -32 - 6) >= 0 && bedFloor.findIndex(f => f >= -32 - 6) <= 10
      && ad?.phrasesBegunNoPause >= 1 && ad.phrasesDelivered === 1
      && long?.phrasesDelivered === 1 && Math.max(...long.floorEachSecond) - long.floorEachSecond[0] < 6
      && stall?.watchdogRestarts === 3 && stall.buffersInLast5s === 0;
    return { ok, note: `sessiz+söz: ${q?.phrasesDelivered} verildi · sürekli gürültü: ${bed?.phrasesBegunNoPause} duraksız başlangıç, taban ${bedFloor.findIndex(f => f >= -38)}. saniyede gürültüye yetişti · reklam üstüne söz: ${ad?.phrasesDelivered} verildi (${(ad?.modes || []).join(', ')}) · 4 sn kesintisiz söz: taban ${long ? (Math.max(...long.floorEachSecond) - long.floorEachSecond[0]).toFixed(1) : '?'} dB yükseldi · takılan dinleme 25 sn: ${stall?.watchdogRestarts} yeniden başlatma${run.status ? ` · çıkış ${run.status}` : ''}` };
  });

  const perm = listen(speak('perm', '[[slnc 300]] deneme'), { active: true }).find(e => e.type === 'permissions');
  if (!perm?.speech) {
    console.log('⏭️  Handry\'in Konuşma Tanıma izni yok: Handry menüsü › İzinleri Kontrol Et. Test atlandı.');
    process.exit(0);
  }

  const heard = events => events.filter(e => e.type === 'heard');
  await check('Ses modu: iki cümle arada susunca ayrı ayrı veriliyor (yazı, güven, ne zaman söylendiği); uyanma yok, ses dosyası yok', async () => {
    const t0 = Date.now();
    const events = listen(speak('open-two', '[[slnc 700]] Bugün hava çok güzel. [[slnc 1500]] Spotify\'da biraz müzik çal. [[slnc 300]]'), { open: true });
    const h = heard(events);
    const timed = h.every(e => e.startedAt > t0 - 5000 && e.endedAt >= e.startedAt && e.endedAt <= Date.now());
    const c = events.find(e => e.type === 'counters');
    return {
      ok: h.length === 2 && /hava/.test(norm(h[0].text)) && /(spotify|müzik)/.test(norm(h[1].text)) && timed && !events.some(e => e.type === 'wake' || e.type === 'final' || e.wav) && h.every(e => typeof e.confidence === 'number')
        && countersOk(c, { delivered: 2 }),
      note: `${describe(events)} · ${showCounters(c)} · güven ${h.map(e => e.confidence.toFixed(2)).join(', ')} · süre ${h.map(e => Math.round(e.endedAt - e.startedAt)).join(', ')} ms · ses bitişinden verilişe ${h.map(e => Math.round(e.at - e.endedAt)).join(', ')} ms`
    };
  });

  await check('Ses modu: adla başlayan cümle de olduğu gibi veriliyor (karar sunucuda)', async () => {
    const events = listen(speak('open-named', '[[slnc 700]] Hey Hendri, Spotify\'ı aç. [[slnc 300]]'), { open: true });
    const h = heard(events);
    return { ok: h.length === 1 && /spotify/.test(norm(h[0].text)) && !events.some(e => e.type === 'wake' || e.type === 'final'), note: describe(events) };
  });

  await check('Ses modu: hiç durmayan gürültünün (reklam, müzik, fan) üstünde söylenen cümle de çıkıyor', async () => {
    const mixed = overNoise('open-noise', speak('open-noise-speech', '[[slnc 300]] Spotify\'da biraz müzik çal. [[slnc 300]]'));
    const events = listen(mixed.file, { open: true });
    const h = heard(events);
    const c = events.find(e => e.type === 'counters');
    return {
      ok: h.some(e => /(spotify|müzik)/.test(norm(e.text))) && countersOk(c, { delivered: h.length }) && c.phrasesBegun >= 2,
      note: `ses ${mixed.speechDb.toFixed(1)} dB, gürültü ${mixed.noiseDb.toFixed(1)} dB, 6,5 sn gürültüden sonra · ${describe(events)} · ${showCounters(c)}`
    };
  });

  await check('Ses modu: sessizlikte hiçbir şey', async () => {
    const events = listen(speak('open-quiet', '[[slnc 2500]]'), { open: true });
    return { ok: !heard(events).length && !events.some(e => e.type === 'final'), note: describe(events) || 'hiçbir şey olmadı' };
  });
  if (OPEN_ONLY) throw Object.assign(new Error('open-only'), { quiet: true });

  await check('"Hey Foxie, sesi yüzde otuz yap": uyanıyor, komut canlı yazılıyor', async () => {
    const events = listen(speak('volume', '[[slnc 700]] Hey Foxie, sesi yüzde otuz yap. [[slnc 300]]'));
    const f = final(events);
    const partials = events.filter(e => e.type === 'partial').length;
    return { ok: events.some(e => e.type === 'wake') && f?.woke && /ses/.test(norm(f.text)) && /(30|otuz)/.test(norm(f.text)) && partials > 0, note: `${describe(events)} · ${partials} canlı parça` };
  });

  // Said the way the user says it ("Hendri"). With this voice (2026-10-10):
  // "…, Spotify'ı aç" every time; "…, müziği durdur" woke but the final text
  // lost "müziği"; "…, karanlık moda geç" did not wake ("Tayland"). Written as
  // "Handry", Yelda reads it "Handrı" (heard "Seyhan", "Android"); the bare name
  // came out as "Camby". The user's own voice is the real test.
  await check('"Hey Hendri, Spotify\'ı aç" uyandırıyor', async () => {
    const events = listen(speak('hey-hendri', '[[slnc 700]] Hey Hendri, Spotify\'ı aç. [[slnc 300]]'));
    const f = final(events);
    return { ok: events.some(e => e.type === 'wake') && f?.woke && /spotify/.test(norm(f.text)), note: describe(events) };
  });

  await check('"Hey Fox" da uyandırıyor', async () => {
    const events = listen(speak('fox', '[[slnc 700]] Hey Fox, ekran görüntüsü al. [[slnc 300]]'));
    const f = final(events);
    return { ok: events.some(e => e.type === 'wake') && f?.woke && /ekran/.test(norm(f.text)), note: describe(events) };
  });

  await check('whisper, "Hey Foxie" kesilmiş sesi doğru yazıyor', async () => {
    const events = listen(speak('spotify', '[[slnc 700]] Hey Foxie. Spotify\'da Tarkan çal. [[slnc 300]]'));
    const f = final(events);
    if (!f?.wav) return { ok: false, note: describe(events) };
    const t0 = Date.now();
    const text = stripWake(await transcribe(f.wav));
    return { ok: /tarkan/.test(norm(text)) && !/^hey/.test(norm(text)), note: `canlı: "${f.text}" · whisper: "${text}" (${Date.now() - t0} ms)` };
  });

  await check('Uyandırma kelimesi olmayan konuşmada uyanmıyor', async () => {
    const events = listen(speak('chat', '[[slnc 700]] Bugün hava çok güzel, dışarı çıkalım mı? Akşam da sinemaya gideriz. [[slnc 300]]'));
    return { ok: !events.some(e => e.type === 'wake' || e.type === 'final'), note: describe(events) || 'hiçbir şey olmadı' };
  });

  await check('"Hey Foxie" … (duraklama) … komut: arada susunca da komutu bekliyor', async () => {
    const events = listen(speak('pause', '[[slnc 700]] Hey Foxie. [[slnc 1300]] bugün takvimimde ne var? [[slnc 300]]'));
    const f = final(events);
    return { ok: f?.woke && /takvim/.test(norm(f.text)), note: describe(events) };
  });

  await check('Mikrofon düğmesi / bas-konuş: uyandırma kelimesi gerekmeden yazıyor, sessizlikte bitiyor', async () => {
    const events = listen(speak('active', '[[slnc 300]] Hesap makinesini aç. [[slnc 300]]'), { active: true });
    const f = final(events);
    return { ok: f && !f.woke && /hesap/.test(norm(f.text)), note: describe(events) };
  });
} catch (err) {
  if (!err.quiet) throw err;
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
