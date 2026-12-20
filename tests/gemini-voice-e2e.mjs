// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Gemini voice (voice/gemini.js) with a FAKE Gemini server (local HTTP, JEVIS_GEMINI_BASE) and fake players:
// nothing is heard, nothing goes to Google, no real key. Request shape (only the text, voice, model, key in a
// header), the noise tail dropped and faded, the next sentence fetched while one plays, short sentences kept,
// 429 / timeout → Mac voice and 60 s pause, hush cancels, Mac setting = Mac voice, the key never in a file
// under the temp home or in the server's output; the /api/voice… endpoints on a server of its own (temp
// JEVIS_HOME, other port, sound into files). The Keychain entry is a test name and is deleted at the end.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-gemini-voice-'));
const KEY_ACCOUNT = `handry-test-gemini-${process.pid}`;
const TEST_KEY = 'AIzaTESTkeyNotRealXXXXXXXXXXXXXXXX9876';
process.env.JEVIS_HOME = home;
process.env.JEVIS_GEMINI_KEY_ACCOUNT = KEY_ACCOUNT;
process.env.JEVIS_LANG = 'tr';

// --- the fake Gemini --------------------------------------------------------------------------------------
const RATE = 24000;
/** 0.1 s silence, 0.5 s tone, 0.1 s silence, then 0.21 s of loud noise (what the real model ends with). */
function clip() {
  const n = Math.round(RATE * 0.91);
  const b = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    let v = 0;
    if (t >= 0.1 && t < 0.6) v = Math.round(8000 * Math.sin(2 * Math.PI * 220 * t));
    else if (t >= 0.7) v = (i % 2 ? 1 : -1) * 20000;
    b.writeInt16LE(v, 2 * i);
  }
  return b;
}
const CLIP = clip();
const fake = { requests: [], mode: {}, delay: 15, aborted: [] };
const gemini = http.createServer((req, res) => {
  let body = '';
  req.on('data', d => { body += d; });
  req.on('end', () => {
    const j = JSON.parse(body || '{}');
    const text = j?.contents?.[0]?.parts?.[0]?.text;
    const r = { at: Date.now(), url: req.url, key: req.headers['x-goog-api-key'], body: j, text };
    fake.requests.push(r);
    const mode = fake.mode[text] || fake.mode['*'];
    const send = () => {
      if (res.destroyed) return;
      if (mode === '429') { res.writeHead(429, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { code: 429, message: 'Quota exceeded' } })); }
      if (mode === '400') { res.writeHead(400, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: { code: 400, message: 'API key not valid' } })); }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: `audio/L16;codec=pcm;rate=${RATE}`, data: CLIP.toString('base64') } }] } }] }));
    };
    const wait = mode === 'slow' ? 400 : fake.delay;
    const timer = setTimeout(send, wait);
    res.on('close', () => { if (!res.writableEnded) { clearTimeout(timer); fake.aborted.push(text); } });
  });
});
await new Promise(r => gemini.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${gemini.address().port}`;
process.env.JEVIS_GEMINI_BASE = BASE;

const g = await import('../voice/gemini.js');
const { createSpeaker } = await import('../voice/speaker.js');

let passed = 0;
let total = 0;
async function check(name, fn) {
  total++;
  let ok = false;
  let note = '';
  try { const r = await fn(); ok = r && typeof r === 'object' && 'ok' in r ? Boolean(r.ok) : Boolean(r); note = r?.note || ''; } catch (err) { note = err.stack || err.message; }
  if (ok) passed++;
  console.log(`${ok ? '✅' : '❌'} ${name}${note ? `\n          → ${note}` : ''}`);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 3000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) if (fn()) return true; return fn(); };

// fake Mac voice: records what it would say
function fakeMac(log) {
  return ({ onStart, onDone }) => ({
    name: () => 'mac-fake',
    speak(id, text) { log.push({ id, text, at: Date.now() }); setTimeout(() => onStart(id), 2); setTimeout(() => onDone(id), 30); },
    stop() { log.push({ stop: true }); },
    warm() {}
  });
}
// fake player: records the WAV it got, "plays" for ms
function fakePlayer(log, ms = 150) {
  return (file, { onStart, onDone }) => {
    const entry = { file, wav: fs.readFileSync(file), at: Date.now(), stopped: false };
    log.push(entry);
    let done = false;
    setTimeout(onStart, 2);
    const t = setTimeout(() => { done = true; entry.endedAt = Date.now(); onDone(); }, ms);
    return { stop: () => { if (!done) { clearTimeout(t); entry.stopped = true; done = true; onDone(); } } };
  };
}
let settingsNow = { engine: 'gemini', model: 'gemini-3.8-flash-tts', voice: 'Kore' };
const tmpDir = path.join(home, 'tmp-test');
function makeSpeaker({ played = [], mac = [], playMs = 150, clock, timeoutMs = 4000, key = async () => TEST_KEY } = {}) {
  const logs = [];
  const speaker = createSpeaker({
    engine: o => g.geminiEngine({ ...o, mac: fakeMac(mac), player: fakePlayer(played, playMs), settings: () => settingsNow, key, now: clock || Date.now, timeoutMs, tmpDir, log: m => logs.push(m) })
  });
  return { speaker, played, mac, logs };
}
const reset = () => { fake.requests.length = 0; fake.aborted.length = 0; fake.mode = {}; fake.delay = 15; g.resetBackoff(); settingsNow = { engine: 'gemini', model: 'gemini-3.8-flash-tts', voice: 'Kore' }; };

try {
  await check('İstek: sadece söylenecek yazı, ses adı, model adreste, anahtar başlıkta', async () => {
    reset();
    settingsNow.voice = 'Puck';
    settingsNow.model = 'gemini-3.8-flash-lite-tts';
    const s = makeSpeaker();
    s.speaker.say('Merhaba dünya.');
    await until(() => s.played.length === 1);
    const r = fake.requests[0];
    const parts = r?.body?.contents?.[0]?.parts;
    const ok = r && r.url === '/v1beta/models/gemini-3.8-flash-lite-tts:generateContent' && r.key === TEST_KEY && parts.length === 1 && parts[0].text === 'Merhaba dünya.'
      && r.body.contents.length === 1 && r.body.generationConfig.responseModalities[0] === 'AUDIO'
      && r.body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName === 'Puck' && !r.url.includes(TEST_KEY);
    return { ok, note: JSON.stringify({ url: r?.url, text: parts?.[0]?.text }) };
  });

  await check('Ses: son 0,21 sn gürültü atılır, sessizlik kırpılır, başta ve sonda yumuşak geçiş', async () => {
    const pcm = g.cleanPcm(CLIP, RATE);
    const n = pcm.length / 2;
    const s = i => pcm.readInt16LE(2 * i);
    let max = 0;
    for (let i = 0; i < n; i++) max = Math.max(max, Math.abs(s(i)));
    const seconds = n / RATE;
    // 0.03 lead + 0.5 tone + 0.08 air ≈ 0.61 s; no 20000-loud noise left; edges faded to 0
    const ok = Math.abs(seconds - 0.61) < 0.02 && max <= 8000 && s(0) === 0 && Math.abs(s(n - 1)) < 50 && Math.abs(s(1)) < 2000;
    const wav = g.toWav(pcm, RATE);
    const wavOk = wav.toString('ascii', 0, 4) === 'RIFF' && wav.readUInt32LE(24) === RATE && wav.readUInt32LE(40) === pcm.length;
    return { ok: ok && wavOk, note: `${seconds.toFixed(3)} sn, en yüksek ${max}, ilk ${s(0)}, son ${s(n - 1)}` };
  });

  await check('Sıradaki cümle bu cümle çalarken istenir (önceden)', async () => {
    reset();
    const s = makeSpeaker({ playMs: 200 });
    s.speaker.say('Birinci cümle burada. İkinci cümle de burada. Üçüncü cümle geliyor.');
    await until(() => s.played.length === 3 && s.played[2].endedAt, 4000);
    const [r1, r2, r3] = fake.requests;
    const p1 = s.played[0];
    // the 2nd is asked together with the 1st (before it ends); only one ahead: the 3rd when the 2nd starts, before it ends
    const ok = fake.requests.length === 3 && r2.at < p1.endedAt && r3.at >= p1.endedAt - 5 && r3.at < s.played[1].endedAt
      && s.played[1].at - p1.endedAt < 30 && s.mac.length === 0;
    return { ok, note: `istekler ${fake.requests.map(r => `${r.text.split(' ')[0]} +${r.at - r1.at} ms`).join(', ')}; 1. bitiş +${p1?.endedAt - r1.at} ms; 1. bitiş→2. başlangıç ${s.played[1]?.at - p1?.endedAt} ms` };
  });

  await check('Kısa cümle bellekte: "Tamam." ikinci kez istenmez (ses başına)', async () => {
    reset();
    const s = makeSpeaker({ playMs: 20 });
    s.speaker.say('Tamam.');
    await until(() => s.played.length === 1 && !s.speaker.speaking());
    s.speaker.say('Tamam.');
    await until(() => s.played.length === 2 && !s.speaker.speaking());
    const same = fake.requests.length === 1;
    settingsNow.voice = 'Charon';
    s.speaker.say('Tamam.');
    await until(() => s.played.length === 3);
    return { ok: same && fake.requests.length === 2 && fake.requests[1].body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName === 'Charon', note: `${fake.requests.length} istek` };
  });

  await check('429: o cümle ve kalanı Mac sesiyle; 60 sn Gemini denenmez, sonra yine Gemini', async () => {
    reset();
    let t = 1_000_000;
    fake.mode['Birinci.'] = '429';
    const s = makeSpeaker({ playMs: 30, clock: () => t });
    s.speaker.say('Birinci. İkinci. Üçüncü.');
    await until(() => s.mac.filter(m => m.text).length === 3, 3000);
    const macTexts = s.mac.filter(m => m.text).map(m => m.text);
    const asked = fake.requests.length;
    const blocked = g.geminiState().blockedUntil === t + 60000;
    s.speaker.say('Dördüncü.');
    await until(() => s.mac.filter(m => m.text).length === 4);
    const stillMac = fake.requests.length === asked;
    t += 61000;
    s.speaker.say('Beşinci.');
    await until(() => s.played.length === 1);
    const ok = macTexts.join(' ') === 'Birinci. İkinci. Üçüncü.' && blocked && stillMac && s.played.length === 1 && asked <= 2 && /429/.test(s.logs.join(' '));
    return { ok, note: `mac: ${macTexts.join(' | ')}; Gemini istekleri ${asked}; kayıt: ${s.logs.join(' ')}` };
  });

  await check('4 sn içinde cevap yoksa (burada 100 ms) Mac sesi ve bekleme', async () => {
    reset();
    fake.mode['*'] = 'slow';
    const s = makeSpeaker({ timeoutMs: 100 });
    const t0 = Date.now();
    s.speaker.say('Yavaş cümle.');
    await until(() => s.mac.some(m => m.text === 'Yavaş cümle.'));
    const ms = Date.now() - t0;
    return { ok: s.mac.some(m => m.text === 'Yavaş cümle.') && s.played.length === 0 && ms < 400 && g.geminiState().lastFailure?.why === 'timeout', note: `${ms} ms` };
  });

  await check('hush: çalan durur, bekleyen istekler iptal, Mac sesi de konuşmaz', async () => {
    reset();
    fake.mode['*'] = 'slow';
    const s = makeSpeaker();
    s.speaker.say('Bir cümle. İki cümle.');
    await until(() => fake.requests.length >= 1);
    await sleep(30);
    s.speaker.hush();
    await sleep(500);
    const cancelled = fake.aborted.includes('Bir cümle.');
    // a playing sentence stops at once
    fake.mode = {};
    const s2 = makeSpeaker({ playMs: 2000 });
    s2.speaker.say('Uzun bir cümle.');
    await until(() => s2.played.length === 1);
    await sleep(20);
    s2.speaker.hush();
    const ok = cancelled && s.played.length === 0 && !s.mac.some(m => m.text) && s2.played[0].stopped && !s2.speaker.speaking() && g.geminiState().blockedUntil === 0;
    return { ok, note: `iptal edilen: ${fake.aborted.join(', ')}` };
  });

  await check('Ayar "mac": Gemini hiç sorulmaz; anahtar yoksa Mac sesi ve bekleme yok', async () => {
    reset();
    settingsNow.engine = 'mac';
    const s = makeSpeaker();
    s.speaker.say('Mac sesiyle.');
    await until(() => s.mac.length === 1);
    settingsNow.engine = 'gemini';
    const s2 = makeSpeaker({ key: async () => null });
    s2.speaker.say('Anahtarsız.');
    await until(() => s2.mac.length === 1);
    return { ok: fake.requests.length === 0 && s.mac[0].text === 'Mac sesiyle.' && s2.mac[0].text === 'Anahtarsız.' && g.geminiState().blockedUntil === 0 };
  });

  // --- a server of its own: settings endpoints -----------------------------------------------------------
  const PORT = 3000 + 900 + Math.floor(Math.random() * 90);
  const srvHome = fs.mkdtempSync(path.join(os.tmpdir(), 'handry-gemini-srv-'));
  const voiceFile = path.join(srvHome, 'voice.jsonl');
  const env = { ...process.env, PORT: String(PORT), JEVIS_HOME: srvHome, JEVIS_TEST_CONFIRM: 'deny', JEVIS_TALKER: 'off', JEVIS_PILOT: 'off', JEVIS_SCREEN: 'off', JEVIS_WATCHER: 'off', JEVIS_TEST_VOICE: voiceFile, JEVIS_LANG: 'tr' };
  let out = '';
  const server = spawn(process.execPath, [new URL('../app/server.js', import.meta.url).pathname], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', d => { out += d; });
  server.stderr.on('data', d => { out += d; });
  try {
    await until(() => /hazır|ready/.test(out), 15000);
    const SRV = `http://127.0.0.1:${PORT}`;
    const page = await (await fetch(`${SRV}/`)).text();
    const token = /name="jevis-token" content="([^"]+)"/.exec(page)?.[1];
    const api = async (p, body) => {
      const res = await fetch(`${SRV}${p}`, { method: body === undefined ? 'GET' : 'POST', headers: { 'x-jevis-token': token, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: res.status, body: await res.json().catch(() => ({})) };
    };

    await check('Uç noktalar: oturum anahtarı olmadan 401; varsayılan Mac sesi, anahtar yok', async () => {
      const no = await fetch(`${SRV}/api/voice/settings`);
      const r = await api('/api/voice/settings');
      return { ok: no.status === 401 && r.status === 200 && r.body.engine === 'mac' && r.body.key === null && r.body.voice === 'Kore' && r.body.voices.length >= 10 && r.body.models.includes('gemini-3.8-flash-lite-tts'), note: JSON.stringify({ engine: r.body.engine, key: r.body.key }) };
    });

    await check('Eski /api/voice (konuşma → yazı durumu) yerinde', async () => {
      const r = await api('/api/voice');
      return { ok: r.status === 200 && 'stt' in r.body && 'tts' in r.body };
    });

    await check('Uç noktalar: motor, ses, model kaydedilir; yanlış değer 400', async () => {
      const a = await api('/api/voice/settings', { engine: 'gemini', voice: 'Zephyr', model: 'gemini-3.8-flash-lite-tts' });
      const bad = await api('/api/voice/settings', { voice: 'Nobody' });
      const cfg = JSON.parse(fs.readFileSync(path.join(srvHome, 'config.json'), 'utf-8'));
      return { ok: a.status === 200 && a.body.engine === 'gemini' && a.body.voice === 'Zephyr' && bad.status === 400 && cfg.voice.engine === 'gemini' && cfg.voice.gemini.model === 'gemini-3.8-flash-lite-tts' };
    });

    await check("Uç noktalar: anahtar Anahtar Zinciri'ne, geri sadece ••••9876; saçma anahtar 400", async () => {
      const bad = await api('/api/voice/key', { key: 'kısa' });
      const r = await api('/api/voice/key', { key: TEST_KEY });
      const inKeychain = spawnSync('security', ['find-generic-password', '-a', KEY_ACCOUNT, '-s', 'jevis'], { encoding: 'utf-8' }).status === 0;
      return { ok: bad.status === 400 && r.status === 200 && r.body.key === '••••9876' && !JSON.stringify(r.body).includes(TEST_KEY) && inKeychain, note: JSON.stringify(r.body.key) };
    });

    await check('Dene: sahte Gemini\'ye istek (anahtar başlıkta), ses dosyaya yazılır, hoparlör yok', async () => {
      reset();
      const r = await api('/api/voice/try', {});
      await sleep(100);
      const dir = path.join(srvHome, 'voice-try');
      const files = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
      const req = fake.requests[0];
      return { ok: r.body.ok && r.body.engine === 'gemini' && files.length === 1 && req?.key === TEST_KEY && req.body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName === 'Zephyr' && /Handry/.test(req.text), note: JSON.stringify(r.body) };
    });

    await check('Dene: 429 ve geçersiz anahtar anlaşılır yazıyla döner', async () => {
      reset();
      fake.mode['*'] = '429';
      const q = await api('/api/voice/try', {});
      fake.mode['*'] = '400';
      const k = await api('/api/voice/try', {});
      fake.mode = {};
      return { ok: q.body.ok === false && /429/.test(q.body.error) && k.body.ok === false && /anahtar/i.test(k.body.error), note: `${q.body.error} | ${k.body.error}` };
    });

    await check('Anahtar hiçbir dosyada ve sunucu çıktısında yok (geçici ev klasörü, kayıtlar, ayarlar)', async () => {
      const hits = [];
      const walk = d => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (fs.readFileSync(p).includes(TEST_KEY)) hits.push(p); } };
      walk(srvHome);
      walk(home);
      return { ok: hits.length === 0 && !out.includes(TEST_KEY) && !out.includes(TEST_KEY.slice(0, 12)), note: hits.join(', ') };
    });

    await check('Anahtarı kaldır: Anahtar Zinciri\'nden gider, motor Mac\'e döner', async () => {
      const r = await api('/api/voice/key/remove', {});
      const gone = spawnSync('security', ['find-generic-password', '-a', KEY_ACCOUNT, '-s', 'jevis'], { encoding: 'utf-8' }).status !== 0;
      return { ok: r.status === 200 && r.body.key === null && r.body.engine === 'mac' && gone };
    });

    await check('Ayar "mac" iken Dene: Mac sesi (test sunucusunda kayda), Google\'a istek yok', async () => {
      reset();
      const r = await api('/api/voice/try', {});
      await sleep(200);
      const recorded = fs.existsSync(voiceFile) ? fs.readFileSync(voiceFile, 'utf-8') : '';
      return { ok: r.body.ok && r.body.engine === 'mac' && fake.requests.length === 0 && /Handry/.test(recorded) };
    });
  } finally {
    server.kill();
  }
} finally {
  spawnSync('security', ['delete-generic-password', '-a', KEY_ACCOUNT, '-s', 'jevis'], { stdio: 'ignore' });
  gemini.close();
  gemini.closeAllConnections?.();
}

console.log(`\n${passed}/${total} geçti`);
process.exit(passed === total ? 0 : 1);
