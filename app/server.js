// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Handry app server: the chat UI, the Jev playground proxy and the run API.
// Listens on 127.0.0.1 only and every /api call needs the per-start token.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { ROOT, config, homeDir } from '../core/config.js';
import { jevOff } from '../core/jev.js';
import { jevRequest } from '../core/jev-key.js';
import { updateRequest, startUpdateChecks, currentVersion } from '../core/update.js';
import { findBinary } from '../brain/common.js';
import { runCommand } from '../core/runner.js';
import { listChats, peekChat, newChat, switchChat, deleteChat, IDLE_MS } from '../core/chats.js';
import { listBrains } from '../brain/index.js';
import { setupState, setupRequest } from '../core/setup.js';
import { detect as detectClaude } from '../brain/claude-code.js';
import { guidePage } from '../core/guide.js';
import { requestStop, endCancel, CANCELLED } from '../guard/stop.js';
import { startScheduler, sortedJobs, jobView, cancelJobs } from '../core/timers.js';
import { APP, FOX, WAKE_LABEL, CREDIT, COPYRIGHT, HANDLE, AUTHOR_URL, REPO_URL, LINKEDIN_URL } from '../core/brand.js';
import { recentActions } from '../guard/log.js';
import { undo as undoFiles } from '../hands/files.js';
import { sttStatus, transcribe, stripWake } from '../voice/stt.js';
import { ttsStatus, speak, stopSpeaking } from '../voice/tts.js';
import { listRecipes, loadRecipe, saveFromRun, deleteRecipe } from '../core/recipes.js';
import { APP_NAME } from '../core/brand.js';
import { startPhoneCommands } from '../core/phone.js';
import { createPrepare } from '../core/prepare.js';
import { screenshot, pointer as pointerNow, cursorAt, rememberShot, restoreAccessSwitches } from '../hands/desktop.js';
import * as marks from '../hands/marks.js';
import { T, lang, languageSetting, macLanguage, setLanguage } from '../core/i18n.js';
import { createTalk } from '../core/talk.js';
import { createTalker, settings as talkerSettings, modelName } from '../core/talker.js';
import { createPilot, settings as pilotSettings } from '../core/pilot.js';
import { createSpeaker, recordEngine } from '../voice/speaker.js';
import { createSilentSpeaker } from '../voice/silent-speaker.js';
import { geminiEngine, voiceRequest, afplayPlayer, filePlayer } from '../voice/gemini.js';
import { tryFast, judge } from '../core/router.js';
import { getIndex, buildIndex, indexEnabled } from '../core/computer.js';
import { NEW_CHAT, currentChat, addUser, addAnswer } from '../core/chats.js';
import { dialogOpen } from '../guard/confirm.js';
import { clearNoAsk, noAsk } from '../guard/no-ask.js';
import { clearTriggers } from '../core/triggers.js';
import { frontmost } from '../hands/desktop.js';
import { callTool } from '../core/tools.js';
import { logAction } from '../guard/log.js';
import * as memory from '../core/memory.js';
import { screenSense, createSight } from '../core/screen.js';
import { watchSetting, watchMtime, readBoost, boostMtime, onWatchChange, reuseLatest, LATEST_JPG, mtimeOf } from '../core/watch.js';
import { actJob } from '../core/act.js';
import { handryChromeInFront } from '../core/router.js';
import { usageSummary } from '../core/usage.js';
import { connectionsRequest } from '../core/connect.js';
import { createWatchers, createEye, serveWatchQueue, liveDesktop, watcherMode, setWatcherMode } from '../core/watcher.js';
import { backgroundMode, setBackgroundMode } from '../core/background.js';
import { createLookPool, serveEyeQueue } from '../core/eye.js';
import * as overlay from '../hands/overlay.js';
import { alertUser } from '../guard/notify.js';
import { createInstant } from '../core/instant.js';
import { markTurn, watchSignals } from '../core/brake.js';

const PORT = Number(process.env.PORT) || config().server.port || 4263;
process.env.JEVIS_UI_PORT = String(PORT); // browser hands skip this app's own tab
const HOST = '127.0.0.1';
const PUBLIC_DIR = path.join(ROOT, 'app', 'public');

// A fresh secret per server start. It is embedded only in pages this server
// serves; without CORS headers no other website can read it, so other sites
// can't drive the API even though it listens on this machine.
const SESSION_TOKEN = crypto.randomBytes(24).toString('hex');
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);

const MIME_TYPES = {
  '.mjs': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const readJsonFile = file => { try { return JSON.parse(fs.readFileSync(file, 'utf-8')); } catch { return null; } };

/** A file under dir (never outside it). */
function serveFile(res, dir, name) {
  const file = path.resolve(dir, name);
  if (!file.startsWith(path.resolve(dir) + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('404 Not Found');
  }
  res.writeHead(200, { 'Content-Type': MIME_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'max-age=86400' });
  fs.createReadStream(file).pipe(res);
}

// MediaPipe's models, downloaded once from Google's model store and kept in ~/.jevis/models: the hand and its
// gestures for hand gestures.
const MODEL_STORE = 'https://storage.googleapis.com/mediapipe-models';
const MODELS = {
  'gesture_recognizer.task': { url: `${MODEL_STORE}/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task`, tr: 'El modeli', en: 'The hand model' }
};
const modelLoading = {};
function mediapipeModel(name) {
  const model = MODELS[name];
  const file = path.join(homeDir('models'), name);
  if (fs.existsSync(file) && fs.statSync(file).size > 1e6) return Promise.resolve(file);
  modelLoading[name] ||= (async () => {
    const r = await fetch(model.url, { signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error(T(`${model.tr} indirilemedi (${r.status}).`, `${model.en} could not be downloaded (${r.status}).`));
    const data = Buffer.from(await r.arrayBuffer());
    if (data.length < 1e6) throw new Error(T(`${model.tr} eksik indi.`, `${model.en} came down incomplete.`));
    fs.writeFileSync(`${file}.tmp`, data);
    fs.renameSync(`${file}.tmp`, file);
    return file;
  })().finally(() => { delete modelLoading[name]; });
  return modelLoading[name];
}

// Rejects DNS-rebinding hosts and requests coming from other origins.
function isTrustedRequest(req) {
  if (!ALLOWED_HOSTS.has(req.headers.host)) return false;
  const origin = req.headers.origin;
  if (origin !== undefined && !ALLOWED_HOSTS.has(origin.replace(/^http:\/\//, ''))) return false;
  return true;
}

function hasValidToken(req) {
  const token = req.headers['x-jevis-token'];
  if (typeof token !== 'string' || token.length !== SESSION_TOKEN.length) return false;
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(SESSION_TOKEN));
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readBody(req, limit = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) { reject(new Error(T('İstek çok büyük', 'The request is too big'))); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// ---------------------------------------------------------------------------
// Runs: one at a time; events stream to the page as NDJSON.
// ---------------------------------------------------------------------------

let activeRun = null;

// The last runs, so the chat window can show what was asked in the bar.
const HISTORY = [];
const remember = entry => { HISTORY.push(entry); if (HISTORY.length > 50) HISTORY.shift(); };

async function handleRun(req, res) {
  if (activeRun) return sendJson(res, 409, { error: T(`${APP_NAME} şu an başka bir işi yapıyor. Bitmesini bekle ya da DURDUR'a bas.`, `${APP_NAME} is busy with another task. Wait for it to finish or press STOP.`) });
  const { text, brain: brainId = config().brain.default, fast = true, model, effort, source = 'window', chatId, marks: withMarks = false } = JSON.parse((await readBody(req)).toString() || '{}');
  if (!text?.trim()) return sendJson(res, 400, { error: T('Boş komut.', 'The command is empty.') });

  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
  const send = event => { if (!res.writableEnded) res.write(`${JSON.stringify(event)}\n`); };
  const controller = new AbortController();
  activeRun = { controller };
  sense.want('bar', BAR_WANT_MS);
  sense.want('job', JOB_WANT_MS);
  const entry = { at: Date.now(), source, text, tools: 0 };
  // ('input': the worker's way to take words while it works (core/talk.js uses it); the window has none)
  const onEvent = ev => { if (ev.type === 'input') return; if (ev.type === 'tool') entry.tools++; send(ev); };
  try {
    const done = await runCommand({ text, brainId, fast, model, effort, onEvent, signal: controller.signal, chatId, source, marks: withMarks });
    Object.assign(entry, { id: done.runId, answer: done.text, ms: done.ms, fast: done.fast, fastVia: done.fastVia, learnedReplay: done.learnedReplay, recipe: done.recipe, brain: done.brain, model: done.model, stopped: done.stopped, learned: done.learned });
    send(done);
  } catch (err) {
    entry.error = controller.signal.aborted ? T('Durduruldu.', 'Stopped.') : err.message;
    send({ type: 'error', message: entry.error });
  } finally {
    activeRun = null;
    sense.release('job');
    remember(entry);
    res.end();
  }
}

function handleStop(res) {
  requestStop('arayüz');
  activeRun?.controller.abort();
  stopSpeaking();
  talk.stopped();
  watchers.stopAll('stopped');
  sendJson(res, 200, { stopped: true });
}

// ---------------------------------------------------------------------------
// Talking (core/talk.js): the talker in front, the worker (runCommand) behind.
// The bar sends every utterance here: typed, said after "Hey Handry", or heard
// while voice mode listens all the time. Jobs share activeRun with /api/run,
// timers and the phone, so there is still one job at a time.
// ---------------------------------------------------------------------------

/** Voice mode (always listening) is switched in Handry.app, which writes ~/.jevis/voice-mode.json. */
function voiceModeOn() {
  const m = readJsonFile(path.join(homeDir(), 'voice-mode.json'));
  return Boolean(m?.on);
}

/**
 * Cancels one job ("vazgeç"). The stop flag holds its tools back until its processes are gone, then it is lifted: left
 * on, it would answer "emergency stop" to every later tool call (the pilot's, another Claude session's) for 10 minutes.
 */
function cancelRun(controller, done) {
  requestStop(CANCELLED);
  controller.abort();
  Promise.resolve(done).catch(() => {}).finally(() => setTimeout(endCancel, 2000).unref());
}

function startJob({ text, command, note, source, fast = true, decision, model, effort, brainId = config().brain.default, chatId, marks: withMarks, size, onEvent }) {
  if (activeRun) return null;
  const controller = new AbortController();
  activeRun = { controller, talk: true };
  sense.want('job', JOB_WANT_MS);
  const entry = { at: Date.now(), source, text, tools: 0 };
  // size: the talker's SIZE line (a small job tries Haiku first, core/runner.js)
  const done = runCommand({ text, command, note, brainId, fast, decision, model, effort, chatId, source, marks: withMarks, size, signal: controller.signal, onEvent: ev => { if (ev.type === 'tool') entry.tools++; onEvent(ev); } })
    .then(d => {
      Object.assign(entry, { id: d.runId, answer: d.text, ms: d.ms, fast: d.fast, fastVia: d.fastVia, learnedReplay: d.learnedReplay, recipe: d.recipe, brain: d.brain, model: d.model, stopped: d.stopped, learned: d.learned });
      d.learning?.then(l => { if (l) entry.learned = l; }); // (learning runs after the answer)
      return d;
    }, err => {
      entry.error = controller.signal.aborted ? T('Durduruldu.', 'Stopped.') : err.message;
      return { type: 'error', message: entry.error, stopped: controller.signal.aborted };
    })
    .finally(() => { activeRun = null; sense.release('job'); remember(entry); });
  // halt (S20-C, the brake): ends the job without the emergency stop's flag, so nothing else is blocked afterwards
  return { done, abort: () => cancelRun(controller, done), halt: () => controller.abort() };
}

// What Handry said last in the current chat, so the fast path's judgment knows an answer from a new command.
function previousAnswer() {
  const before = peekChat()?.entries?.findLast(e => e.role === 'jevis');
  return before && Date.now() - before.at < 10 * 60 * 1000 ? String(before.text || '').slice(0, 400) : '';
}

// What is on the screen (core/screen.js): read in the background only while Handry is being used: voice mode on,
// the bar or the window used in the last 2 minutes, a job running. The talker gets a short line, the worker
// (core/runner.js, same process) the front window's controls by name. Idle: no reads at all.
const sense = screenSense();
const BAR_WANT_MS = 2 * 60 * 1000;
const JOB_WANT_MS = 30 * 60 * 1000;
setInterval(() => { if (voiceModeOn()) sense.want('voice', 15000); }, 5000).unref();
if (voiceModeOn()) sense.want('voice', 15000);

// Watch mode (core/watch.js): ~/.jevis/watch.json from the menu, the voice rule or screen_watch; a task's faster look
// from ~/.jevis/watch-boost.json (the worker's tools run in another process). Checked by mtime every 2 s; changes
// made in this process (the voice rule) at once.
let watchSeen = -1;
let boostSeen = -1;
function applyWatch() {
  try {
    const m = watchMtime();
    if (m !== watchSeen) { watchSeen = m; sense.setWatch(watchSetting()); }
    const b = boostMtime();
    if (b !== boostSeen) { boostSeen = b; const boost = readBoost(); sense.boost(boost?.perMinute || 0, boost ? boost.until - Date.now() : 0); }
  } catch {}
}
applyWatch();
setInterval(applyWatch, 2000).unref();
onWatchChange(applyWatch);

// The old cheap look (only the front app and window, at most every 2 s), for when the sense knows nothing yet.
let screenSeen = { at: 0, text: '', app: '', pending: null };
async function talkContext({ full = false, changed = false } = {}) {
  // changed: another window came to the front since the last look (core/talk.js asked): one look now, waiting a moment
  if (changed) await Promise.race([sense.tick(), new Promise(r => setTimeout(r, 200))]);

  // for the talker's ACT (core/act.js): the front window's controls too. A read up to 10 s old of the window still in
  // front (the light tick saw it a moment ago) is used at once; otherwise a read at most 5 s old, waiting a moment
  let s = sense.now();
  // (a block with only what is visible, read: false, is not a read of the front window: one is still asked for)
  if (full && !(s.full && s.read !== false && s.ageMs <= 10000 && s.checkedMs <= 2000)) s = await sense.fresh(5000, 200);
  // (snap: the whole snapshot, for the pilot's sight: core/screen.js › visualWhy)
  if (s.short) return { screen: s.short, snap: s, ...(full && s.full ? { screenFull: s.full, screenAgeMs: s.ageMs, screenCheckedMs: s.checkedMs, screenRead: s.read !== false } : {}) };
  const age = Date.now() - screenSeen.at;
  if (age > 2000 && !screenSeen.pending) {
    screenSeen.pending = frontmost().then(f => {
      screenSeen = { at: Date.now(), text: f?.app ? `${f.app}${f.window ? ` — "${String(f.window).slice(0, 60)}"` : ''}` : '', app: f?.app || '', pending: null };
    }, () => { screenSeen = { ...screenSeen, at: Date.now(), pending: null }; });
  }
  if (age > 15000 && screenSeen.pending) await screenSeen.pending;
  return { screen: screenSeen.text };
}

let talk;
const talker = createTalker({ seed: () => talk?.seed() || '', log: m => console.log(m) });
talker.keepWarmWhile(voiceModeOn);
// the single mind (S14, core/pilot.js): one warm Sonnet session that talks and uses Handry's tools itself; its tools
// run in its own MCP process. Off (pilot.enabled: false, JEVIS_PILOT=off, tests): today's talker as before.
// (a new pilot session starts with a shorter summary than the talker's: S16, smaller context per turn)
const pilot = createPilot({ seed: () => talk?.seed({ max: 10 }) || '', log: m => console.log(m) });
// S16: the pilot sees the picture of a window that is mostly a picture (Photo Booth, a video, a game) on its first turn:
// watch mode's kept picture when young and of the same window, else one taken now (≤ 1000 px, ~0.65 s, given up
// after 900 ms); never while a confirmation dialog is open. S17: when it goes is the mode's (core/sight.js: auto /
// always / off; JEVIS_PILOT_SIGHT, ~/.jevis/sight.json from "her zaman ekrana bak" / "gerekince bak" / "resimsiz
// çalış", else pilot.sight).
const look = createSight({
  screenshot: opts => screenshot(opts),
  reuse: (f, { maxAgeMs }) => {
    const at = mtimeOf(LATEST_JPG());
    const kept = at ? reuseLatest(f, { dir: homeDir('shots'), maxAgeMs }) : null;
    return kept ? { ...kept, at } : null;
  },
  // (no kept picture young enough: straight to the new one)
  mayReuse: () => Date.now() - mtimeOf(LATEST_JPG()) <= 1500,
  frontmost: () => frontmost(),
  dialogOpen: () => dialogOpen(),
  log: m => console.log(m)
});
const pilotSight = () => {
  try { if (pilotSettings().sight === 'off') return Promise.resolve(null); } catch { return Promise.resolve(null); }
  return look().then(p => {
    // the copy on disk isn't needed (the picture goes in the message; its place is the last screenshot's when used)
    if (p?.path) { try { fs.rmSync(p.path, { force: true }); } catch {} }
    return p;
  });
};
// While the user still talks or types, what the turn will wait for is got ready here (core/prepare.js; POST
// /api/talk/partial brings the signs): the screen's names, the pilot's process, the pointer, the picture.
const preparing = createPrepare({
  refresh: opts => sense.refresh(opts),
  front: () => frontmost(),
  cursor: () => cursorAt(),
  pointer: () => pointerNow(),
  picture: pilotSight,
  warm: () => { if (pilotOn() && !pilot.running) pilot.warm(); },
  dialogOpen: () => dialogOpen()
});
pilot.keepWarmWhile(voiceModeOn);
const pilotOn = () => { try { return Boolean(pilotSettings().enabled); } catch { return false; } };
/**
 * The pilot started (on) or ended acting: from its first tool to the end of its turn it holds the one-job lock
 * (activeRun), wants the screen read like a job, and the Stop button / ⌥Esc interrupt it. false: busy elsewhere.
 */
function pilotActing(on, { abort } = {}) {
  if (!on) {
    if (activeRun?.pilot) { activeRun = null; sense.release('job'); }
    return true;
  }
  if (activeRun) return Boolean(activeRun.pilot);
  const controller = new AbortController();
  controller.signal.addEventListener('abort', () => { try { abort?.(); } catch {} }, { once: true });
  activeRun = { controller, talk: true, pilot: true };
  sense.want('job', JOB_WANT_MS);
  return true;
}
// silent mode (core/silent.js): what would be said is written on the screen instead
// The voice: the Mac's, or Gemini when Settings › Voice says so and a key is saved (voice/gemini.js; read per sentence)
const speaker = createSilentSpeaker(createSpeaker({ engine: process.env.JEVIS_TEST_VOICE ? recordEngine(process.env.JEVIS_TEST_VOICE) : geminiEngine }));
// Settings › Voice › "Try it": a test server writes the sound into a file next to JEVIS_TEST_VOICE, nothing is heard
const tryPlayer = process.env.JEVIS_TEST_VOICE ? filePlayer(path.join(path.dirname(process.env.JEVIS_TEST_VOICE), 'voice-try')) : afplayPlayer;
// The watcher (S16-C, core/watcher.js): "izle, olunca yap". Code waits for a window to change, a small vision model
// (Haiku 4.5, one warm `claude` process per watcher) looks at one frame and its whitelisted actions run here: a photo of
// that moment, a pinned label's text, a short line said (silent mode writes it) or shown, a click / key only when
// allowed (the guarded tools, never with a confirmation dialog open or while a job uses the screen). The tools
// (watch_start / watch_stop / watch_list) run in MCP processes and reach this through ~/.jevis/watchers.json; the
// list and the answers are in ~/.jevis/watchers-state.json. Each event is a line in the bar and one for the pilot's
// next message ("[Sen konuşmazken: İzleyici w1: …]").
const watchers = createWatchers({
  desktop: liveDesktop(),
  makeEye: () => createEye({ log: m => console.log(m) }),
  overlay,
  say: line => { try { speaker.say(line); } catch {} },
  notify: line => alertUser(line, { title: APP_NAME, speak: false }),
  tell: (line, key) => talk?.tell(line, key),
  callTool,
  dialogOpen,
  busy: () => Boolean(activeRun),
  log: m => console.log(m)
});
const watchQueue = serveWatchQueue(watchers, { log: m => console.log(m) });
// desktop_look's eye (S18, core/eye.js): one warm Haiku pool here (at most 2 looks at a time), shared by every job and
// the pilot; the tool hands its question and picture over through ~/.jevis/eye-queue (fs.watch). Started on the first
// look, stopped after 15 idle minutes and when the server stops. No server: the tool uses an eye in its own process.
const eyeQueue = serveEyeQueue(createLookPool({ log: m => console.log(m) }), { log: m => console.log(m) });
// Instant words (S19, core/instant.js): the front app's profile words act from voice mode's live words. The app in
// front is the sense's (read every second while voice mode is on); before its first read, frontmost() at most once a
// second. The list is cached ~1 s there; the app asks for it every 2 s (GET /api/talk/instant).
let frontSeenApp = { at: 0, front: null, pending: null };
function frontAppNow() {
  try { const s = sense.now(); if (s?.app) return { app: s.app, bundleId: s.bundleId || '' }; } catch {}
  if (Date.now() - frontSeenApp.at > 1000 && !frontSeenApp.pending) {
    frontSeenApp.pending = frontmost().then(f => { frontSeenApp = { at: Date.now(), front: f?.app ? { app: f.app, bundleId: f.bundleId || '', pid: f.pid } : null, pending: null }; }, () => { frontSeenApp = { ...frontSeenApp, at: Date.now(), pending: null }; });
  }
  return frontSeenApp.pending ? frontSeenApp.pending.then(() => frontSeenApp.front) : frontSeenApp.front;
}
// (the commands run through the same tools as the fast path: guarded and logged)
const instantWords = createInstant({ frontApp: frontAppNow, voiceMode: voiceModeOn, dialogOpen, callTool });
talk = createTalk({
  instant: instantWords,
  talker,
  speaker,
  startJob,
  pilot: pilotOn() ? pilot : null,
  pilotActing,
  sight: pilotSight,
  sightMode: () => pilotSettings().sight,
  rememberShot,
  pointer: () => pointerNow(),
  preparing,
  snapshot: () => sense.now(),
  // "vazgeç" with no job running stops the watchers (core/watcher.js)
  watchers,
  // a run that isn't the talk's own (a timer, the window's /api/run, the phone): the pilot only talks then
  busyElsewhere: () => Boolean(activeRun && !activeRun.talk),
  defaultBrain: () => config().brain.default,
  // the talker's ACT lines (core/act.js): one job like startJob (activeRun), the worker goes on when a step fails
  startActs: ({ actions, text, source, model, effort, brainId = config().brain.default, chatId, onEvent }) => {
    if (activeRun) return null;
    const controller = new AbortController();
    activeRun = { controller, talk: true };
    const entry = { at: Date.now(), source, text, tools: 0 };
    const done = actJob({
      actions, text, callTool, inChrome: handryChromeInFront, signal: controller.signal,
      onEvent: ev => { if (ev.type === 'tool') entry.tools++; onEvent(ev); },
      worker: ({ note, onEvent: emit, signal }) => runCommand({ text, note, brainId, fast: false, model, effort, chatId, source, signal, onEvent: emit })
    }).then(d => {
      Object.assign(entry, { answer: d.text || d.message, ms: d.ms, act: d.act, brain: d.brain, model: d.model, stopped: d.stopped });
      return d;
    }, err => {
      entry.error = controller.signal.aborted ? T('Durduruldu.', 'Stopped.') : err.message;
      return { type: 'error', message: entry.error, stopped: controller.signal.aborted };
    }).finally(() => { activeRun = null; remember(entry); });
    return { done, abort: () => cancelRun(controller, done) };
  },
  sideFast: async (text, { decision, onEvent }) => {
    const quick = await tryFast(text, onEvent, { decision });
    // answer / failed: core/talk.js says a result that is the information asked for, and a step that didn't work
    return quick.handled ? { handled: true, text: quick.text, answer: Boolean(quick.answer), failed: Boolean(quick.failed) } : { handled: false };
  },
  // the sure rules (milliseconds) or Jev; a sentence of plain steps is one plan
  guessFast: (text, { sureOnly = false } = {}) => judge(text, { previous: previousAnswer(), sureOnly }),
  context: talkContext,
  // the pen, recipes and "yeni sohbet" go to the runner as they did
  direct: (text, u) => Boolean(u.marks) || NEW_CHAT.test(text) || /^(?:tarif|recipe)\s*[:\-]?\s*\S+/i.test(text),
  record: ({ text, answer, source, via, ms, model, steps }) => {
    if (process.env.JEVIS_NO_CHAT === '1') return;
    const chat = currentChat();
    addUser(chat, text, source);
    addAnswer(chat, { text: answer, via, ms, model, steps: Array.isArray(steps) ? steps : [], ok: true });
  },
  dialogOpen,
  // Handry's memory (core/memory.js): a fact the talker noticed; what the memory holds about what was said
  memorize: fact => { const r = memory.remember(fact, { source: 'talker' }); if (r.ok && !r.known) logAction({ tool: 'memory_save', args: { text: r.fact.text }, ok: true, summary: T('konuşan model not etti', 'noted by the talker'), ms: 0 }); },
  remembered: text => {
    if (!memory.asksPast(text)) return memory.searchLines(text, { max: 3, skip: text });
    // a question about earlier: what was said that day (when a day is named) and what fits the words
    const day = memory.dayLines(text, { skip: text });
    const found = memory.searchLines(text, { max: 6, skip: text });
    return [day || (/dün|yesterday|geçen|last/i.test(text) ? T('(o zaman için kayıtlı konuşma yok)', '(no talk is kept for that time)') : ''), found].filter(Boolean).join('\n');
  },
  // the last exchanges over all chats (with when they were said), for a talker session that just started:
  // after a restart, after 40 turns, after a new fact; so "az önce", "dün" and "geçen gün" still mean something
  recall: () => memory.recentExchanges({ n: 16, days: 7 }),
  // the routing record, numbers only (~/.jevis/talk/<day>.jsonl, core/usage.js › recordTalkRoute)
  talkLog: true,
  // (S20-C) a new pilot turn: the brake in the pilot's MCP process counts again from nothing
  brakeTurn: markTurn,
  log: m => console.log(m)
});

// a new fact: the talker's next turn starts knowing it (a fresh session, warmed now). The pilot is not restarted (its
// session is long and warm): the memory lines with each message carry what fits. (onChange gives no fact, so no
// "hafızaya eklendi" line goes to its notes: talk.tell(line) is there for when it does.)
memory.onChange(() => { try { talker.refresh(); } catch {} });

// the server stops: the pilot's process goes with it (its session stays on disk for --resume)
// (once: after stopping it the signal is sent again, so the server ends the way it always did)
// (the watchers too: their eye processes go, the state file is removed; desktop_look's eye pool and its service file)
// (the accessibility switches Handry turned on in other apps (Electron, Chromium) are turned back off: the helper's axrestore)
const quitWatchers = () => { try { watchers.stopAll('quit'); watchQueue.stop(); } catch {} try { eyeQueue.stop(); } catch {} try { restoreAccessSwitches(); } catch {} };
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { try { pilot.stop(); } catch {} quitWatchers(); process.kill(process.pid, sig); });
process.once('exit', () => { try { pilot.stop(); } catch {} quitWatchers(); });

async function handleTalk(req, res) {
  const body = JSON.parse((await readBody(req)).toString() || '{}');
  if (!String(body.text || '').trim()) return sendJson(res, 400, { error: T('Boş komut.', 'The command is empty.') });
  // heard while listening all the time: voice mode keeps the sense on by itself; the rest is the bar being used
  if (!body.open) sense.want('bar', BAR_WANT_MS);
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
  const send = event => { if (!res.writableEnded) res.write(`${JSON.stringify(event)}\n`); };
  try {
    await talk.handle({
      text: String(body.text),
      source: body.source || 'bar',
      open: Boolean(body.open),
      confidence: typeof body.confidence === 'number' ? body.confidence : null,
      startedAt: Number(body.startedAt) || null,
      endedAt: Number(body.endedAt) || null,
      model: body.model,
      effort: body.effort,
      brainId: body.brain || config().brain.default,
      chatId: body.chatId,
      marks: Boolean(body.marks),
      fast: body.fast !== false,
      // S19: an instant word of this phrase already ran from its live words (core/instant.js)
      instantDone: body.instantDone === true
    }, send);
  } catch (err) {
    send({ type: 'error', message: err.message });
  } finally {
    res.end();
  }
}

function talkState() {
  const st = talkerSettings();
  let pilotState = { enabled: false, available: { ok: false }, model: null, running: false };
  try { pilotState = { enabled: pilotOn(), available: pilot.available(), model: pilot.model, modelName: modelName(pilot.model), running: pilot.running }; } catch {}
  return {
    // (the bar sends to /api/talk when either the talker or the pilot is on)
    enabled: st.enabled || pilotState.enabled,
    pilot: pilotState,
    available: talker.available(),
    model: st.model,
    modelName: modelName(st.model),
    warm: talker.running,
    voiceMode: voiceModeOn(),
    watch: { ...watchSetting(), rate: sense.rate() },
    voice: speaker.engineName(),
    ...talk.state()
  };
}

// ---------------------------------------------------------------------------
// Voice: 16 kHz WAV from the page → whisper.cpp → text; replies via `say`.
// ---------------------------------------------------------------------------

async function handleVoice(req, res) {
  const audio = await readBody(req);
  const file = path.join(homeDir('tmp'), `voice-${Date.now()}.wav`);
  fs.writeFileSync(file, audio);
  try {
    sendJson(res, 200, { text: await transcribe(file) });
  } finally {
    fs.rmSync(file, { force: true });
  }
}

// Handry.app records the voice itself and leaves a WAV in ~/.jevis/tmp.
async function handleVoiceFile(req, res) {
  const { file, wake } = JSON.parse((await readBody(req)).toString() || '{}');
  const dir = homeDir('tmp');
  const resolved = path.resolve(String(file || ''));
  if (path.dirname(resolved) !== dir || !/^voice-[\w-]+\.wav$/.test(path.basename(resolved)) || !fs.existsSync(resolved)) {
    return sendJson(res, 400, { error: T('Ses dosyası bulunamadı.', "Couldn't find the recording.") });
  }
  try {
    const text = await transcribe(resolved);
    sendJson(res, 200, { text: wake ? stripWake(text) : text });
  } finally {
    fs.rmSync(resolved, { force: true });
  }
}

async function handleSay(req, res) {
  const { text } = JSON.parse((await readBody(req)).toString() || '{}');
  speak(text || '');
  sendJson(res, 200, { ok: true });
}

// ---------------------------------------------------------------------------
// Language: "tr", "en" or "auto" (core/i18n.js). Handry.app notices a change
// and restarts itself with this server; the page waits for that, then reloads.
// ---------------------------------------------------------------------------

let byApp;
/** Did Handry.app start this server (so it restarts on a language change)? Not when it reuses `npm start`. */
function startedByApp() {
  if (byApp === undefined) {
    try {
      byApp = /\.app\/Contents\/MacOS\//.test(execFileSync('ps', ['-o', 'comm=', '-p', String(process.ppid)], { encoding: 'utf-8', timeout: 2000 }));
    } catch {
      byApp = false;
    }
  }
  return byApp;
}

async function handleLanguage(req, res) {
  const { language } = JSON.parse((await readBody(req)).toString() || '{}');
  if (!['tr', 'en', 'auto'].includes(language)) {
    return sendJson(res, 400, { error: T('language: "tr", "en" ya da "auto" olmalı.', 'language must be "tr", "en" or "auto".') });
  }
  const before = lang();
  const now = setLanguage(language);
  sendJson(res, 200, { language: now, restart: now !== before && startedByApp() });
}

// ---------------------------------------------------------------------------

const ROUTES = {
  'POST /api/run': handleRun,
  'POST /api/talk': handleTalk,
  'POST /api/talk/partial': async (req, res) => {
    // The words so far, about once a second: { text, open } from voice mode (over: Handry is talking, then faster),
    // { text, source: 'bar', brain } from the bar (typed, push to talk, after the wake word). They only decide what is
    // got ready before the sentence ends (talk.prepare) and, over Handry's voice, whether it goes quiet; never kept.
    const { text = '', source, brain, over = true } = JSON.parse((await readBody(req)).toString() || '{}');
    const bar = source === 'bar';
    if (bar) sense.want('bar', BAR_WANT_MS);
    const said = bar ? { hushed: false } : talk.partial(String(text));
    const ready = talk.prepare({ text: String(text), open: !bar, brainId: brain });
    // (preparing is off: over Handry's voice the screen is read as before)
    if (!ready.on && !bar && over) sense.refresh({ minGapMs: 2000 });
    sendJson(res, 200, said);
  },
  'POST /api/talk/hush': (req, res) => sendJson(res, 200, { hushed: talk.hush() }),
  // instant words (S19): the list for the app in front (voice mode asks every 2 s), and one heard in the live words
  'GET /api/talk/instant': async (req, res) => sendJson(res, 200, await talk.instantList()),
  'POST /api/talk/instant': async (req, res) => sendJson(res, 200, await talk.instant(JSON.parse((await readBody(req)).toString() || '{}'))),
  // the bar opens, or voice mode comes on: the talker's process starts now, not with the first word
  'POST /api/talk/warm': async (req, res) => {
    const { voice } = JSON.parse((await readBody(req)).toString() || '{}');
    const warm = talker.warm();
    if (pilotOn()) { try { pilot.warm(); } catch {} }
    if (voice) speaker.warm();
    sense.want('bar', BAR_WANT_MS); // the bar just opened: the screen is read before the first word
    // (typing, the wake word and push to talk all open the bar: a read now is done before the sentence ends)
    sense.refresh();
    sendJson(res, 200, { warm });
  },
  'GET /api/talk/state': (req, res) => sendJson(res, 200, talkState()),
  // timings of the last utterances (never the words): end of speech → talker → first word → first sound
  'GET /api/talk/latency': (req, res) => sendJson(res, 200, talk.latency()),
  'POST /api/stop': (req, res) => handleStop(res),
  'GET /api/brains': async (req, res) => {
    const cc = config().brain.providers['claude-code'] || {};
    sendJson(res, 200, { default: config().brain.default, brains: await listBrains(), claudeCode: { model: cc.model, effort: cc.effort, models: cc.models || [], efforts: cc.efforts || [] } });
  },
  'GET /api/setup': async (req, res) => sendJson(res, 200, await setupState()),
  ...Object.fromEntries(['install', 'login', 'use', 'dismiss'].map(action => [`POST /api/setup/${action}`, async (req, res) => {
    const r = setupRequest(action, JSON.parse((await readBody(req)).toString() || '{}'));
    sendJson(res, r.status, r.body);
  }])),
  'GET /api/log': (req, res) => sendJson(res, 200, { actions: recentActions(30) }),
  'GET /api/voice': (req, res) => sendJson(res, 200, { stt: sttStatus(), tts: ttsStatus() }),
  'POST /api/voice': handleVoice,
  'POST /api/voice/file': handleVoiceFile,
  'GET /api/history': (req, res) => sendJson(res, 200, { runs: HISTORY }),
  // Chats: the list, the current one (entries included), a new one, switching, deleting.
  'GET /api/chats': (req, res) => sendJson(res, 200, { current: peekChat()?.id || null, chats: listChats() }),
  'GET /api/chats/current': (req, res) => {
    const chat = peekChat();
    // A chat that went quiet 2 hours ago is shown until the next command starts a new one.
    sendJson(res, 200, { chat, stale: Boolean(chat && chat.entries.length && Date.now() - chat.updated >= IDLE_MS) });
  },
  'POST /api/chats/new': (req, res) => sendJson(res, 200, { chat: newChat() }),
  'POST /api/chats/switch': async (req, res) => sendJson(res, 200, { chat: switchChat(JSON.parse((await readBody(req)).toString()).id) }),
  'POST /api/chats/delete': async (req, res) => {
    deleteChat(JSON.parse((await readBody(req)).toString()).id);
    sendJson(res, 200, { ok: true });
  },
  // The action log (written by the code, not told by the AI): one day, newest first, and which days there are.
  'GET /api/log': (req, res) => {
    const dir = homeDir('logs');
    const days = fs.readdirSync(dir).filter(f => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).map(f => f.slice(0, 10)).sort().reverse();
    const asked = new URL(req.url, 'http://x').searchParams.get('day');
    const day = days.includes(asked) ? asked : days[0];
    let entries = [];
    if (day) {
      entries = fs.readFileSync(path.join(dir, `${day}.jsonl`), 'utf-8').split('\n').filter(Boolean)
        .map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean).reverse().slice(0, 2000);
    }
    sendJson(res, 200, { day: day || null, days: days.slice(0, 30), entries });
  },
  // The last file change (new folder, move, copy, to the Trash) turned back.
  'POST /api/files/undo': async (req, res) => {
    try {
      const r = await undoFiles();
      sendJson(res, 200, { ok: true, text: T(`Geri alındı: ${r.done.join('; ')}`, `Undone: ${r.done.join('; ')}`) });
    } catch (err) {
      sendJson(res, 200, { ok: false, text: err.message });
    }
  },
  // Timers and watches: the list (with what Handry saw last) and cancelling one or all.
  // The pen: the user's drawing, and the Claude Code sessions a question about it can be sent on to.
  'GET /api/marks': async (req, res) => {
    const d = marks.current();
    sendJson(res, 200, { drawing: d ? { id: d.id, at: d.at, active: Boolean(d.active), lines: d.strokes.length } : null, targets: d ? await marks.targets().catch(() => []) : [] });
  },
  'POST /api/marks/forward': async (req, res) => {
    const { session, text } = JSON.parse((await readBody(req)).toString() || '{}');
    if (!session || !String(text || '').trim()) return sendJson(res, 400, { error: T('Oturum ve soru gerekli.', 'A session and a question are needed.') });
    try {
      const r = await marks.forward(session, text);
      sendJson(res, 200, { ok: true, session: r.session?.name || session });
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
  },
  'GET /api/timers': (req, res) => sendJson(res, 200, { now: Date.now(), jobs: sortedJobs().map(jobView) }),
  // tokens used this hour / today / this week, and last week for the comparison (core/usage.js)
  'GET /api/usage': (req, res) => sendJson(res, 200, usageSummary()),
  // Settings › Connections (core/connect.js): Handry's MCP server in other AI apps; changes only on the user's button
  'GET /api/connections': async (req, res) => { const r = await connectionsRequest('GET'); sendJson(res, r.status, r.body); },
  'POST /api/connections': async (req, res) => {
    const r = await connectionsRequest('POST', JSON.parse((await readBody(req)).toString() || '{}'));
    sendJson(res, r.status, r.body);
  },
  // Settings › Ekran (core/watcher.js): the watcher off / saver / fast, for the next one started
  'GET /api/watcher/mode': (req, res) => sendJson(res, 200, { mode: watcherMode() }),
  'POST /api/watcher/mode': async (req, res) => {
    const { mode } = JSON.parse((await readBody(req)).toString() || '{}');
    try { sendJson(res, 200, { mode: setWatcherMode(mode) }); } catch (err) { sendJson(res, 400, { error: err.message }); }
  },
  // Settings › Genel (core/background.js): a model works behind the user's window, off / on, from its next step
  'GET /api/background': (req, res) => sendJson(res, 200, { mode: backgroundMode() }),
  'POST /api/background': async (req, res) => {
    const { mode } = JSON.parse((await readBody(req)).toString() || '{}');
    try { sendJson(res, 200, { mode: setBackgroundMode(mode) }); } catch (err) { sendJson(res, 400, { error: err.message }); }
  },
  // Settings › Voice (voice/gemini.js): Mac or Gemini voice, the Google AI key (Keychain; only ••••1234 comes back), try it
  'GET /api/voice/settings': async (req, res) => { const r = await voiceRequest('status'); sendJson(res, r.status, r.body); },
  'POST /api/voice/settings': async (req, res) => { const r = await voiceRequest('settings', JSON.parse((await readBody(req)).toString() || '{}')); sendJson(res, r.status, r.body); },
  'POST /api/voice/key': async (req, res) => { const r = await voiceRequest('key', JSON.parse((await readBody(req)).toString() || '{}')); sendJson(res, r.status, r.body); },
  // Settings › Jev (core/jev-key.js): the TypeSafe key in ~/.jevis/.env (only ••••1234 comes back), test it; no restart
  'GET /api/jev/settings': async (req, res) => { const r = await jevRequest('status'); sendJson(res, r.status, r.body); },
  'POST /api/jev/key': async (req, res) => { const r = await jevRequest('key', JSON.parse((await readBody(req)).toString() || '{}')); sendJson(res, r.status, r.body); },
  'POST /api/jev/key/remove': async (req, res) => { const r = await jevRequest('removeKey'); sendJson(res, r.status, r.body); },
  'POST /api/jev/test': async (req, res) => { const r = await jevRequest('test'); sendJson(res, r.status, r.body); },
  'GET /api/update': async (req, res) => { const r = await updateRequest('status'); sendJson(res, r.status, r.body); },
  'POST /api/update/check': async (req, res) => { const r = await updateRequest('check'); sendJson(res, r.status, r.body); },
  'POST /api/update/later': async (req, res) => { const r = await updateRequest('later', JSON.parse((await readBody(req)).toString() || '{}')); sendJson(res, r.status, r.body); },
  'POST /api/update/settings': async (req, res) => { const r = await updateRequest('settings', JSON.parse((await readBody(req)).toString() || '{}')); sendJson(res, r.status, r.body); },
  'POST /api/voice/key/remove': async (req, res) => { const r = await voiceRequest('removeKey'); sendJson(res, r.status, r.body); },
  'POST /api/voice/try': async (req, res) => {
    speaker.hush();
    const r = await voiceRequest('try', {}, { player: tryPlayer, speakMac: text => speaker.say(text) });
    sendJson(res, r.status, r.body);
  },
  'POST /api/timers/cancel': async (req, res) => {
    const { id, all } = JSON.parse((await readBody(req)).toString() || '{}');
    if (!id && !all) return sendJson(res, 400, { error: T('id ya da all ver.', 'Give an id or all.') });
    sendJson(res, 200, { cancelled: cancelJobs(all ? 'all' : id).map(jobView) });
  },
  'POST /api/say': handleSay,
  'GET /api/recipes': (req, res) => sendJson(res, 200, { recipes: listRecipes() }),
  'POST /api/recipes': async (req, res) => {
    const { name, runId, description } = JSON.parse((await readBody(req)).toString() || '{}');
    sendJson(res, 200, { recipe: saveFromRun(name, runId, { description }) });
  },
  'POST /api/recipes/show': async (req, res) => sendJson(res, 200, { recipe: loadRecipe(JSON.parse((await readBody(req)).toString()).name) }),
  'POST /api/recipes/delete': async (req, res) => {
    deleteRecipe(JSON.parse((await readBody(req)).toString()).name);
    sendJson(res, 200, { ok: true });
  },
  // "Is this really our server?" The app asks before reusing whatever answers on its port.
  'GET /api/ping': (req, res) => sendJson(res, 200, { jevis: true, name: APP_NAME, version: currentVersion(), by: CREDIT, pid: process.pid, noAsk: noAsk() }), // version: the app doesn't use an older copy's server; noAsk: read-only ("⚡ Sormadan yap açık")
  // What Handry speaks now, what was chosen ("auto" follows the Mac), and the Mac's own language.
  'GET /api/language': (req, res) => sendJson(res, 200, { language: lang(), setting: languageSetting(), mac: macLanguage() }),
  'POST /api/language': handleLanguage,
  'GET /api/status': (req, res) => {
    sendJson(res, 200, {
      jev: !jevOff(),
      claude: Boolean(findBinary('claude')),
      chrome: fs.existsSync(config().browser.chromePath),
      voice: sttStatus().ok
    });
  }
};

export function registerRoute(key, handler) {
  ROUTES[key] = handler;
}

const server = http.createServer(async (req, res) => {
  if (!isTrustedRequest(req)) {
    sendJson(res, 403, { error: T(`Bu sunucuya sadece bu bilgisayardaki ${APP_NAME} arayüzünden erişilebilir.`, `Only ${APP_NAME}'s own window on this computer can use this server.`) });
    return;
  }
  const urlPath = req.url.split('?')[0];

  if (urlPath.startsWith('/api/')) {
    if (urlPath !== '/api/ping' && !hasValidToken(req)) return sendJson(res, 401, { error: T('Geçersiz oturum anahtarı. Sayfayı yenileyin.', 'The session key is not valid. Reload the page.') });
    const handler = ROUTES[`${req.method} ${urlPath}`];
    if (!handler) return sendJson(res, 404, { error: T('Bilinmeyen adres.', 'Unknown address.') });
    try {
      await handler(req, res);
    } catch (err) {
      if (!res.headersSent) sendJson(res, 500, { error: err.message });
      else res.end();
    }
    return;
  }

  // Hand gestures (app/public/hands.html): MediaPipe's files from node_modules, and its hand model, fetched from
  // Google once (8 MB) and kept in ~/.jevis/models. Nothing from the camera leaves the Mac.
  if (urlPath.startsWith('/vendor/mediapipe/')) return serveFile(res, path.join(ROOT, 'node_modules', '@mediapipe', 'tasks-vision'), urlPath.slice('/vendor/mediapipe/'.length));
  const modelName = urlPath.startsWith('/vendor/models/') ? urlPath.slice('/vendor/models/'.length) : null;
  if (modelName && Object.hasOwn(MODELS, modelName)) {
    try { return serveFile(res, homeDir('models'), path.basename(await mediapipeModel(modelName))); } catch (err) { res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end(err.message); }
  }

  if (urlPath === '/guide') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(guidePage());
  }
  const filePath = path.join(PUBLIC_DIR, urlPath === '/' ? '/index.html' : urlPath);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    if (ext === '.html') {
      // The app's name (core/brand.js) goes into the page: {{APP}}, {{APP_DAT}}, {{FOX}}, who made it ({{COPYRIGHT}}, {{HANDLE}}), and a meta tag for the scripts
      // (with the language the page shows: common.js puts in the English texts).
      const brand = encodeURIComponent(JSON.stringify({ ...APP, fox: FOX.name, wake: WAKE_LABEL, lang: lang(), language: languageSetting() }));
      const html = fs.readFileSync(filePath, 'utf-8')
        .replaceAll('{{APP}}', APP.name).replaceAll('{{APP_DAT}}', APP.dative).replaceAll('{{APP_GEN}}', APP.genitive).replaceAll('{{APP_ACC}}', APP.accusative).replaceAll('{{FOX}}', FOX.name)
        .replaceAll('{{VERSION}}', currentVersion()).replaceAll('{{COPYRIGHT}}', COPYRIGHT).replaceAll('{{HANDLE}}', HANDLE).replaceAll('{{AUTHOR_URL}}', AUTHOR_URL).replaceAll('{{REPO_URL}}', REPO_URL)
        // each link only when there is one
        .replace(/<span class="repo"[^>]*>[\s\S]*?<\/span>/g, REPO_URL ? m => m : '')
        .replace(/<span class="linkedin"[^>]*>[\s\S]*?<\/span>/g, LINKEDIN_URL ? m => m.replaceAll('{{LINKEDIN_URL}}', LINKEDIN_URL) : '')
        .replace('</head>', `  <meta name="jevis-token" content="${SESSION_TOKEN}">\n  <meta name="app-brand" content="${brand}">\n</head>`);
      res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
      res.end(html);
      return;
    }
    res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
    fs.createReadStream(filePath).pipe(res);
  });
});

// Scheduled "command" tasks run like a command from the user, once nothing else is running.
async function runScheduled(text, job = {}) {
  for (let i = 0; i < 300 && activeRun; i++) await new Promise(r => setTimeout(r, 2000));
  if (activeRun) throw new Error(T(`${APP_NAME} 10 dakikadır başka bir işle meşgul`, `${APP_NAME} has been busy with another task for 10 minutes`));
  const controller = new AbortController();
  activeRun = { controller };
  const entry = { at: Date.now(), source: 'timer', text, tools: 0 };
  try {
    const done = await runCommand({ text, source: 'timer', chatId: job.chatId, switchChat: false, signal: controller.signal, onEvent: ev => { if (ev.type === 'tool') entry.tools++; } });
    Object.assign(entry, { id: done.runId, answer: done.text, ms: done.ms, fast: done.fast, brain: done.brain });
  } finally {
    activeRun = null;
    remember(entry);
  }
}

// Commands texted from the phone ("Handry, …") run the same way, one at a time; the answer goes back by iMessage.
async function runPhone(text) {
  for (let i = 0; i < 300 && activeRun; i++) await new Promise(r => setTimeout(r, 2000));
  if (activeRun) throw new Error(T(`${APP_NAME} 10 dakikadır başka bir işle meşgul`, `${APP_NAME} has been busy with another task for 10 minutes`));
  const controller = new AbortController();
  activeRun = { controller };
  const entry = { at: Date.now(), source: 'phone', text, tools: 0 };
  try {
    const done = await runCommand({ text, source: 'phone', signal: controller.signal, onEvent: ev => { if (ev.type === 'tool') entry.tools++; } });
    Object.assign(entry, { id: done.runId, answer: done.text, ms: done.ms, fast: done.fast, brain: done.brain });
    return done;
  } finally {
    activeRun = null;
    remember(entry);
  }
}

// The app started this server. When the app is gone without saying goodbye (force quit, crash), go too: the next
// launch would otherwise find this one and keep talking to it, with the old code.
if (process.env.JEVIS_OWNED === '1') {
  const parent = process.ppid;
  setInterval(() => { if (process.ppid !== parent) process.exit(0); }, 2000).unref();
}

server.on('error', err => {
  if (err.code === 'EADDRINUSE') console.error(T(`${APP_NAME} başlamadı: ${PORT} portunu başka bir program kullanıyor (handry.config.json › server.port ile değiştirilebilir).`, `${APP_NAME} didn't start: another program is using port ${PORT} (you can change it in handry.config.json › server.port).`));
  else console.error(err);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  clearNoAsk(); // "sormadan yap" mode: a fresh start is the default again (asks on important things); only the app's menu turns it on
  clearTriggers(); // spoken triggers ("her 'sonraki' dediğimde …") last until removed or until Handry starts again
  console.log(T(`🤖 ${APP_NAME} hazır: http://localhost:${PORT}`, `🤖 ${APP_NAME} is ready: http://localhost:${PORT}`));
  detectClaude().catch(() => {}); // signed in to Claude? the talker and the pilot ask this without waiting (signedOut)
  startScheduler({ run: runScheduled });
  startUpdateChecks({ busy: () => Boolean(activeRun) }); // once a day, signed, only the downloaded app (core/update.js); never during a job
  if (config().phone?.commands !== false) startPhoneCommands({ run: runPhone, shoot: () => screenshot({ fullScreen: true }), log: m => console.log(m) });
  // what Handry knows about this Mac (apps, folders, projects…): built in the background, refreshed every few hours
  if (indexEnabled() && !getIndex()) buildIndex({ reason: 'start' }).then(ix => ix && console.log(T(`Bilgisayarın dizini hazır (${ix.apps.length} uygulama, ${ix.projects.length} proje, ${ix.ms} ms).`, `This Mac's index is ready (${ix.apps.length} apps, ${ix.projects.length} projects, ${ix.ms} ms).`)), () => {});
  setInterval(() => getIndex(), 30 * 60 * 1000).unref();
  // (S20-C) the brake (core/brake.js): a model's MCP process says a job is stuck → the pilot's turn is interrupted, the
  // worker's job halted (a run of the window, a timer or the phone is aborted the same way); one short line to the user
  watchSignals({ onSignal: sig => { talk.brake(sig, { abortActive: () => { if (!activeRun) return false; activeRun.controller.abort(); return true; } }); } });
});

export { server, PORT, SESSION_TOKEN };
