// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Talking with Handry: the talker in front, the worker behind ("two AIs").
// Every finished utterance — typed in the bar,
// said after "Hey Handry" / push to talk, or heard while voice mode listens all
// the time — comes here:
//   1. rules first, no model: Handry hearing itself, "dur" / "sus" (stop
//      talking), "işi durdur" / "vazgeç" (stop the job), a yes/no while a
//      confirmation dialog is open (never approved by voice), the pen,
//      recipes, "yeni sohbet";
//   2. the talker (core/talker.js) decides: ignore, answer itself (said at once,
//      sentence by sentence), a simple command for the fast path, or work for
//      the worker (one sentence now, the job in the background), or add to /
//      replace / cancel the running job. For explicit input (typed, wake word,
//      the name said) the fast path's own judgment runs at the same time and
//      takes simple commands without waiting for the talker;
//   3. the job (runner.js: fast path, then the brain) runs one at a time; the
//      user can keep talking: questions about it are answered from its latest
//      steps, additions wait for it, "vazgeç, onun yerine…" replaces it, a
//      question it asks is said aloud and the reply goes back to it, its
//      result is said briefly.
// With the pilot (S14, core/pilot.js: one warm Sonnet session that talks and uses Handry's tools itself), step 2
// is the pilot for what is said on purpose (cold unnamed speech passes the talker first, as a doorkeeper); it
// hands long work to the worker with WORK / ADD / NEW / CANCEL. Pilot down: the talker, as below.
// Without the talker (turned off, no `claude`, not answering) it is today's
// behaviour (the fast path, then the brain), with a note saying so; while
// listening all the time, only what starts with Handry's name is acted on then.
// Speech that wasn't for Handry is never written anywhere.
// Instant words (S19, core/instant.js): while an app with a profile is in front, voice mode's live words fire one of
// its short phrases at once (instant(): not while Handry speaks a hush word over it, not Handry's own word, not a
// loop's stop word while a loop runs; never cancels a job); the final sentence then comes with instantDone and is
// dropped (or only its other words go on). S19-C, the editing window: after a profile command of the app in front
// ran (instant or not), for voice.mode.editSeconds (60 s) its other commands said without the name run at once,
// without the talker (like playing; recognizer at least 0.5 sure when it says); outside it cold unnamed speech stays
// the talker's. "dur" / "kes" / "stop" that are the front app's commands go to its rule instead of ending as hush,
// when Handry isn't speaking (then hush wins) and no loop runs (the loop's) — said on purpose or in the window; an
// unnamed one never cancels Handry's job, a typed or named one still does (and the bar says so).
import fs from 'node:fs';
import path from 'node:path';
import { T } from './i18n.js';
import { APP, APP_NAME, WAKE_SOURCE, NAME_VARIANTS, WAKE_VARIANTS } from './brand.js';
import { config, HOME } from './config.js';
import { modelName, settings as talkerSettings } from './talker.js';
import { parseActs, isActLine } from './act.js';
import { quickStep } from './quick.js';
import { arrowMode } from './arrows.js';
import { looping, stopLoop, onLoop, startLine, startSpoken } from './loop.js';
import { matchTrigger, triggerFailed } from './triggers.js';
import { ANSWERS } from './router.js';
import { setActivity } from './activity.js';
import { stepText } from './chats.js';
import { noAsk as noAskMode } from '../guard/no-ask.js';
import { liftStop } from '../guard/stop.js';
import { fence, plain } from '../guard/untrusted.js';
import { showOnlyOn, showOnlyLine, routesAllowed } from '../guard/show-only.js';
import { recordTalkRoute } from './usage.js';
import { backgroundLine } from './background.js';
import { visualWhy, windowKey, pointerWithin, pointerLine } from './screen.js';
import { whyCode } from './sight.js';
import * as candidateList from './candidates.js';
import { stripRepeats, findPhrase, backMsFor } from './instant.js';
import { createHash } from 'node:crypto';

const fold = s => String(s ?? '').toLocaleLowerCase('tr').replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const secs = ms => Math.max(0, Math.round(ms / 1000));

const WAKE = new RegExp(WAKE_SOURCE, 'iu');
const NAMED = new RegExp(`(?<![\\p{L}])(?:${[...NAME_VARIANTS, ...WAKE_VARIANTS.filter(w => w.length > 3)].join('|')})(?![\\p{L}])`, 'iu');

/** "dur", "sus", "yeter", "stop": stop talking (and, when Handry isn't talking, the job: today's "dur"). */
export const HUSH = /^(?:dur|dur dur|sus|yeter|kes|tamam yeter|tamam tamam|sessiz ol|sus artık|stop|stop it|quiet|be quiet|shut up|enough|hush)$/u;
/** Stopping the job itself. */
export const CANCEL_JOB = /^(?:(?:işi|işini|görevi|hepsini|her şeyi|bunu)\s+)?(?:durdur|iptal et|bırak)$|^(?:vazgeç|vazgeçtim|iptal|boşver|boş ver|durdur)$|^(?:stop|cancel)\s+(?:it|that|the (?:task|job|work)|everything|all)$|^(?:cancel|never ?mind)$/u;
/** Words that would answer a confirmation dialog: the dialog's own buttons do that, never the voice. */
const YES_NO = /^(?:evet|hayır|onayla|onaylıyorum|onay|olur|tamam|kabul|reddet|yes|no|approve|confirm|ok|okay|deny)(?:\s+(?:onayla|lütfen|please|do it|yap))?$/u;
const HUSH_WORD = /^(?:dur|sus|yeter|stop|quiet|enough)$/u;
/** While a loop runs (core/loop.js): these stop it, however they were heard. */
const LOOP_STOP = /^(?:(?:tamam|ok|okay|hadi|handry)\s+)?(?:dur|sus|yeter|kes|stop|enough|durdur|bırak|halt)(?:\s+(?:artık|lütfen|please|now|it|dur|bu kadar))?$|^(?:bu kadar|tamam bu kadar|that'?s enough|that'?s it)$/u;
// a trigger said unnamed in voice mode needs the recognizer at least this sure (the user set it on purpose)
const TRIGGER_MIN_CONFIDENCE = 0.5;
// at most this many trigger fires a second
const TRIGGER_PER_SECOND = 2;
// why a loop stopped by itself, for the line in the bar
const LOOP_WHY = {
  front_changed: ['öndeki uygulama değişti', 'the app in front changed'], failed: ['bir adım olmadı', 'a step failed'], max_time: ['5 dakika doldu', '5 minutes passed'],
  max_beats: ['500 kez oldu', '500 times'], stop_flag: ['acil durdurma', 'emergency stop'], new_command: ['yeni komut', 'a new command'],
  user_took_over: ['sen fareye ya da klavyeye dokundun', 'you touched the mouse or keyboard']
};
/** "Durdum: 42 kez." */
export function loopLine(end) {
  const w = LOOP_WHY[end?.reason];
  return T(`Durdum${w ? ` (${w[0]})` : ''}: ${end?.beats ?? 0} kez.`, `Stopped${w ? ` (${w[1]})` : ''}: ${end?.beats ?? 0} times.`);
}

/** A short line in the bar when no answer stream is open (Handry.app shows ~/.jevis/attention.json, then lets go). */
function barNotice(message) {
  const file = path.join(HOME, 'attention.json');
  const entry = { id: `n${Date.now().toString(36)}`, at: Date.now(), title: APP_NAME, message };
  try { fs.mkdirSync(HOME, { recursive: true }); fs.writeFileSync(file, JSON.stringify(entry)); } catch { return; }
  const t = setTimeout(() => {
    try { const cur = JSON.parse(fs.readFileSync(file, 'utf8')); if (cur.id === entry.id) fs.writeFileSync(file, JSON.stringify({ ...cur, resolved: true })); } catch {}
  }, 4000);
  t.unref?.();
}
// ---------------------------------------------------------------------------------------------------------------
// Speaking only when there is something to tell (2026-12-17, the user: "her şeye kutuyla cevap vermesine gerek yok,
// 'tamam' demesine de gerek yok; kutuyu anlama göre, ben bir şey sorduğumda kullanalım"). A command that worked says
// nothing (the action on the screen is the answer); failures, refusals, questions back and results that are the
// information asked for are said. voice.confirmations: true is the old talkative way.

// words that only acknowledge: a spoken line made of nothing else (at most 3 words) is never said
const ACK_WORDS = new Set(['tamam', 'tamamdır', 'tamamdir', 'anladım', 'anlaşıldı', 'hemen', 'bakıyorum', 'bakayım', 'tabii', 'tabi', 'tabiki', 'peki', 'olur', 'oldu', 'hallediyorum', 'hallederim', 'hallettim', 'yapıyorum', 'yaparım', 'başlıyorum', 'şimdi', 'geliyor', 'sorun', 'yok', 'ok', 'okay', 'okey', 'sure', 'alright', 'right', 'got', 'it', 'on', 'will', 'do', 'i', 'll', 'understood', 'gotcha', 'done', 'yes', 'evet']);
/** Is this line only an acknowledgement ("Tamam.", "Hemen!", "On it.", "Sure, will do")? */
export function ackOnly(text) {
  const w = fold(text).split(' ').filter(Boolean);
  return w.length > 0 && w.length <= 3 && w.every(x => ACK_WORDS.has(x));
}
/** The line without a leading acknowledgement ("Tamam, yarın 3'te toplantın var." → "Yarın 3'te…"); '' when nothing else. */
export function dropAck(text) {
  const t = String(text ?? '').trim();
  if (!t || ackOnly(t)) return '';
  const m = t.match(/^([^.,!?;:]{1,30})[.,!?;:]+\s*([\s\S]+)$/u);
  if (m && ackOnly(m[1])) return dropAck(m[2].charAt(0).toLocaleUpperCase('tr') + m[2].slice(1));
  return t;
}
/** The user asked something and wants to be told (used when the talker gave no ANSWER line, or there is no talker). */
export const ASKS = /\?\s*$|(?<![\p{L}])(?:ne|neler|neden|niye|niçin|nasıl|kaç|hangi|hangisi|kim|nerede|nereye|ne zaman|var mı|yok mu|mı|mi|mu|mü|mısın|misin|musun|müsün|söyle|söyler misin|what|why|how|which|who|where|when|is there|are there|tell me|do i|does|did|can you tell)(?![\p{L}])/iu;
// a worker's answer that says it didn't work (said even when the user only gave a command)
const FAILED_TEXT = /(?<![\p{L}])(?:yapamadım|yapılamadı|olmadı|bulamadım|bulunamadı|açamadım|başaramadım|başarısız|hata|maalesef|izin vermedi|couldn['’]?t|could not|can['’]?t|cannot|unable|failed|not found|didn['’]?t work|wasn['’]?t able)/iu;

/** Words that point back at something said before ("onu kapat", "bir öncekini aç", "do that again"). */
const REFERS = /(?<![\p{L}])(?:onu|bunu|şunu|onları|bunları|bir öncekini|öncekini|önceki|aynısını|it|that|this|them|the same|the previous one)(?![\p{L}])/iu;
const NAME_WORD = new RegExp(`^(?:${NAME_VARIANTS.join('|')})$`, 'u');
/** How far back Handry's own words count when telling its voice from the user's (a phrase lasts at most 20 s). */
const ECHO_MS = 30000;
// after a direction, the next ones need no name for this long ("sağ" … "aşağı" … "bir daha")
const PLAY_MS = 30000;
// S19-C: an unnamed profile command in the editing window needs the recognizer at least this sure (when it says)
const EDIT_MIN_CONFIDENCE = 0.5;
const PLAY_ROUTES = new Set(['direction', 'repeat']);
// after the pilot asked something back, the answer needs no name for this long
const PILOT_ASKED_MS = 2 * 60 * 1000;
// S16: a sign in the bar / island when words said inside the conversation were taken as not for Handry (at most this often)
const IGNORE_SIGN_MS = 10000;
// the full screen block goes to the pilot again at least every this many turns, also when it didn't change
const FULL_BLOCK_EVERY = 5;
const hashOf = text => createHash('sha1').update(String(text)).digest('hex').slice(0, 16);
/** Is the window in front (desktop.frontmost()) the one the snapshot is about? (the bundle, or the app's name; the title) */
const sameWindow = (f, s) => (f.bundleId && s.bundleId ? f.bundleId === s.bundleId : fold(f.app) === fold(s.app)) && fold(f.window) === fold(s.window);
/** (S17) the app in front is the candidates' app (unknown on either side: taken as the same) */
const sameApp = (front, app) => !fold(front) || !fold(app) || fold(front) === fold(app);
// the pilot's tools that are fine while a worker job runs (they don't touch what the job works on)
const PILOT_SIDE_TOOLS = /^(?:memory_\w+|screen_draw)$/;
// (S17) a tool that looked for a name on the screen and didn't find it (NOT_FOUND / LOW_CONFIDENCE answers)
const MISS_TOOL = /(?:desktop|browser)_(?:click|type|select|check|scroll|drag|fill)|screen_draw/;
const MISS_TEXT = /bulunamadı|bulunamıyor|wasn't found|was not found|not found|emin değil|isn't sure|is not sure|eşleşen öğe yok|No element matches|ekranda tam yok|isn't on the screen|Adaylar:|Candidates:/i;
// ACT steps that need no read of the front window's controls (a block of only the visible windows is enough)
const VISIBLE_ONLY_OPS = new Set(['show', 'note', 'open']);
// Sure-rule routes that still wait for the talker when heard while listening all the time without the name (even
// in conversation): they type text, hand text to another program, or set up something that repeats by itself, so a
// sentence from the room or a video must never be typed, sent or made a loop/trigger on the rules alone. Typed or
// named input still runs them at once.
const TALKER_FIRST_ROUTES = new Set(['type_text', 'claude_send', 'claude_start', 'loop', 'trigger_add']);
// the talker's ACT needs a read of the screen at most 5 s old (core/screen.js), or up to 10 s old when the light
// tick (every second) saw the same window still in front a moment ago (screenCheckedMs ≤ 2 s)
const ACT_FRESH_MS = 5000;
const ACT_SAME_MS = 10000;
const ACT_CHECKED_MS = 2000;
const screenFresh = c => typeof c.screenAgeMs === 'number' && (c.screenAgeMs <= ACT_FRESH_MS || (c.screenAgeMs <= ACT_SAME_MS && typeof c.screenCheckedMs === 'number' && c.screenCheckedMs <= ACT_CHECKED_MS));

/** A word Handry said (or nearly: the recognizer writes a long word a little differently, the first 5 letters agree). */
function ownTest(spoken) {
  const own = new Set(fold(spoken).split(' ').filter(Boolean));
  const stems = new Set([...own].filter(x => x.length >= 5).map(x => x.slice(0, 5)));
  return { size: own.size, mine: w => own.has(w) || (w.length >= 5 && stems.has(w.slice(0, 5))) };
}

/**
 * Handry hearing itself through the speakers: how much of what was heard is what Handry said just then,
 * and what is left (the user's own words). Only used when the phrase overlapped Handry's voice.
 */
export function echoCheck(heard, spoken) {
  const h = fold(heard).split(' ').filter(Boolean);
  const own = ownTest(spoken);
  if (!h.length || !own.size) return { echo: false, ratio: 0, residual: String(heard || '').trim() };
  const rest = h.filter(w => !own.mine(w));
  const ratio = 1 - rest.length / h.length;
  return { echo: ratio >= 0.7 && !rest.some(w => HUSH_WORD.test(w)), ratio, residual: ratio >= 0.3 ? rest.join(' ') : String(heard).trim() };
}

/**
 * The words heard so far while Handry talks (voice mode's live text): is the user talking over it? Only the
 * newest words count (the phrase also holds everything Handry said before): "dur" / "sus" among the last
 * four, Handry's name, or at least three of the last five words not Handry's, the last two among them. The
 * recognizer writing Handry's own voice a little wrong now and then is not enough.
 */
export function talksOver(heard, spoken) {
  const words = fold(heard).split(' ').filter(Boolean);
  if (!words.length) return false;
  const own = ownTest(spoken);
  const foreign = w => !own.mine(w);
  const tail = words.slice(-6);
  if (tail.slice(-4).some(w => HUSH_WORD.test(w) && foreign(w))) return true;
  if (words.some(w => NAME_WORD.test(w) && foreign(w))) return true;
  // (2026-11-14, the user: "ben konuşmaya başlarsam sussun ve dinlesin": three of the last five words not
  // Handry's, the last two among them; it was four of six with the last three)
  const last5 = tail.slice(-5), last2 = tail.slice(-2);
  return last5.filter(foreign).length >= 3 && last2.length === 2 && last2.every(foreign);
}

function voiceSettings() {
  const m = config().voice?.mode || {};
  return {
    minConfidence: m.minConfidence ?? 0.35,
    conversationSec: m.conversationSeconds ?? 25,
    maxPerMinute: m.maxPerMinute ?? 12,
    progressSec: m.progressSeconds ?? 25,
    // a job still running after this long says one short line (WORK, or a command that went to the worker)
    waitSec: m.waitSeconds ?? 4,
    // S19-C: after an app profile's command, its other commands said without the name run at once this long
    editSec: m.editSeconds ?? 60,
    // true: the old talkative way (every result and acknowledgement said)
    confirmations: config().voice?.confirmations === true
  };
}

/**
 * deps:
 *   talker     core/talker.js createTalker() (or a fake), null when there is none
 *   speaker    voice/speaker.js createSpeaker() (or a fake)
 *   startJob   ({ text, command, note, source, fast, decision, model, effort, brainId, chatId, onEvent }) =>
 *              { done: Promise<done event>, abort() } or null when Handry is busy with something else
 *   sideFast   (text, { decision, onEvent }) => Promise<{ handled, text }>: the fast path alone (while a job runs)
 *   guessFast  (text, { sureOnly }) => Promise<{ fast, decision }>: the fast path's judgment (Jev or the rules), ahead
 *              of the talker; sureOnly (the pilot is used): the sure rules alone, no Jev and no loose reading
 *   context    ({ full }) => Promise<{ screen, screenFull, screenAgeMs, screenCheckedMs, screenRead }>: short lines about now
 *              (screenRead false: the block holds only the visible windows, no controls read); full: the front
 *              window's controls by name too (freshly read when it can be), for the talker's ACT
 *   startActs  ({ actions, text, source, onEvent, … }) => { done, abort } or null when Handry is busy: runs the
 *              talker's ACT lines (core/act.js actJob) as one job, like startJob; the worker goes on when a step fails
 *   direct     (text, source) => true when this must skip the talker (the pen, recipes…)
 *   record     ({ text, answer, source, via, ms, model }) => void: into the chat
 *   recall     () => [{ said, reply }]: the last exchanges of the current chat, for a fresh talker session when
 *              this server hasn't heard any yet (it restarted, or the talker restarted)
 *   dialogOpen () => bool: a confirmation dialog is waiting
 *   memorize   (fact) => void: keeps a lasting fact about the user the talker noticed (its NOTE line; core/memory.js)
 *   remembered (text) => string: lines from the memory and earlier chats that fit what was said ('' when none)
 *   notice     (text) => void: a line in the bar when no answer stream is open (a loop that stopped by itself)
 *   pilot      core/pilot.js createPilot() (or a fake), null when there is none: the single mind (S14). For what is
 *              said to Handry on purpose it takes the talker's place after the sure rules: one warm session that
 *              talks and uses Handry's tools itself; long work it hands to the worker (WORK / ADD / NEW / CANCEL).
 *              Not used (today's talker) when it isn't available, for fast: false, the pen, or a brain other than
 *              Claude Code
 *   pilotActing (on, { abort }) => bool: the pilot started (true) / ended (false) acting; on: takes the one-job lock
 *              (false when Handry is busy with something else), abort stops the pilot's turn (the Stop button)
 *   busyElsewhere () => bool: a run that isn't this talk's own is going (a timer, the window, the phone)
 *   defaultBrain () => brain id used when the utterance names none ('claude-code': the pilot may answer)
 *   noAsk      () => bool: "Sormadan Yap" is on (guard/no-ask.js; read only: nothing here can turn it on)
 *   talkLog    true / (line) => void: one line of numbers per utterance (core/usage.js › recordTalkRoute, no words);
 *              off unless given, or when JEVIS_HOME is set (a test's own folder: written there)
 *   sight      () => Promise<picture | null>: the front window's picture for the pilot's message (core/screen.js ›
 *              createSight: { base64, mimeType, width, height, at, app, window, reused, mapping }); null: no sight
 *   rememberShot (mapping) => void: a picture taken for the pilot is used: its pixels become the last screenshot's
 *   pointer    () => Promise<{ x, y, window, control } | null>: where the mouse pointer is (hands/desktop.js ›
 *              pointer), for the [İmleç …] line of the pilot's screen block; null: no line
 *   watchers   core/watcher.js createWatchers() ({ count, stopAll }) or null: "vazgeç" with no job stops them
 *   sightMode  () => 'auto' | 'always' | 'off' (S17, core/sight.js › sightMode): when the picture goes with the pilot's
 *              message; default auto when sight is given, else off
 *   candidates core/candidates.js (or a fake): the numbered candidates of an undecided click ({ freshCandidates,
 *              pickCandidate, stillThere, clearCandidates, candidatesLine }); null: none
 *   instant    core/instant.js createInstant() (or a fake) or null: the front app's instant words (S19): { current,
 *              listed, allow, accept, forget, take, run }
 *   preparing  core/prepare.js createPrepare() (or a fake) or null: what the pilot's turn would wait for, got ready while
 *              the user still talks or types ({ sign, take }; prepare() below decides how much); null: nothing is
 *   snapshot   () => core/screen.js snapshot: what is known about the screen right now, without waiting (is the window
 *              in front mostly a picture)
 *   brakeTurn  () => void: a new pilot turn begins (core/brake.js › markTurn: the pilot's MCP process, which outlives
 *              turns, starts counting again); null: not told
 */
export function createTalk(deps) {
  const {
    talker = null, speaker, startJob, startActs = null, sideFast = null, guessFast = null, context = async () => ({}),
    direct = () => false, record = () => {}, dialogOpen = () => false, now = Date.now, log = () => {}, recall = () => [],
    memorize = null, remembered = null, gameMode = () => arrowMode().on, notice = barNotice,
    pilot = null, pilotActing = () => true, busyElsewhere = () => false, defaultBrain = () => 'claude-code',
    noAsk = noAskMode, talkLog = process.env.JEVIS_HOME ? true : null,
    sight = null, rememberShot = () => {}, pointer = null, watchers = null,
    sightMode = null, candidates = candidateList, instant = null, brakeTurn = null,
    preparing = null, snapshot = () => null
  } = deps;
  const sightNow = () => { if (!sight) return 'off'; try { return (sightMode ? sightMode() : 'auto') || 'auto'; } catch { return 'auto'; } };
  const routeLog = typeof talkLog === 'function' ? talkLog : talkLog ? recordTalkRoute : null;

  let seq = 0;
  let job = null;                 // the running job
  let lastJob = null;             // the one before: { text, status, answer, endedAt, asking }
  const notes = [];               // what happened without the talker since its last answer
  const history = [];             // the last exchanges (for a fresh talker session)
  const pendingRecords = [];      // talk to write into the chat once the job is done (the job holds the chat)
  const latencies = [];           // timings only, never the words
  let lastExchangeAt = 0;
  let openCalls = [];             // when the talker was asked about speech that didn't name Handry
  let fallbackSaidAt = 0;
  let lastPlayAt = 0;             // when a direction or "bir daha" was last done (playing goes on without the name)
  let lastVoice = false;          // the latest utterance was spoken (a loop it started says its end aloud)
  let loopVoice = false;
  let triggerFires = [];          // when triggers fired (at most TRIGGER_PER_SECOND a second)
  let pilotTurn = null;           // the pilot's turn now running: { id, text, startedAt, steps, voice, sinks, … }
  let lastProfileAt = 0;          // S19-C: when an app profile's command last ran (the editing window)
  let pilotAskedAt = 0;           // the pilot's last reply ended with a question (the answer needs no name for 2 min)
  let ignoreSignAt = -Infinity;   // the last "Duydum; bana söylenmedi sandım." sign
  // what the pilot's session already holds (S16): the last full screen block (its session gen, hash, shortened turns
  // since) and the last picture (gen, hash; only while turn after turn carries one)
  // (S17) picWin: { gen, key } the window of the last picture the session saw (core/screen.js › windowKey): a picture
  // of another window is 'new'
  let pilotSeen = { gen: null, hash: null, since: 0, pic: null, picWin: null };
  let pilotMiss = false;          // (S17) the last pilot turn's tool didn't find a name on the screen: the next one looks

  /**
   * Words said inside the conversation (explicit, heard while listening all the time, not called by name first) that
   * the pilot or the talker took as not for Handry: a short line for the bar and the island, never spoken, at most
   * once per 10 s (real use, S16: two people talked, 11 such words got nothing and the user thought Handry was deaf).
   */
  function ignoreSign(onEvent, why = 'ignored') {
    if (now() - ignoreSignAt < IGNORE_SIGN_MS) return false;
    ignoreSignAt = now();
    try { onEvent({ type: 'talk', phase: 'note', sign: 'ignored', text: why === 'unsure' ? T('Tam anlayamadım, bir daha söyler misin?', "I didn't catch that, say it again?") : T('Duydum; bana söylenmedi sandım.', 'Heard it; took it as not for me.') }); } catch {}
    return true;
  }

  /**
   * The pilot's screen block (S16): the same block (same app, window and content) as in its last turn on the same
   * session goes as one line; full again on a new session (rotation, resume, restart) and at least every 5th turn.
   * → the line to use instead of the block, or '' (send it whole).
   */
  function pilotBlock(screenFull, ctx) {
    const info = typeof pilot?.sessionInfo === 'function' ? pilot.sessionInfo() : undefined;
    if (!screenFull || info === undefined) return '';
    const hash = hashOf(screenFull);
    if (info && info.turns > 0 && pilotSeen.gen === info.gen && pilotSeen.hash === hash && pilotSeen.since < FULL_BLOCK_EVERY - 1) {
      pilotSeen.since++;
      const app = ctx.snap?.app || '';
      const win = ctx.snap?.window ? ` — ${clip(ctx.snap.window, 60)}` : '';
      return T(`[Ekran aynı: ${app}${win}; değişen yok]`, `[Screen unchanged: ${app}${win}; nothing changed]`);
    }
    pilotSeen = { ...pilotSeen, gen: info ? info.gen : 'next', hash, since: 0 };
    return '';
  }

  // "dur diyene kadar …" (core/loop.js): a loop that stops by itself (the app in front changed, a step failed, the
  // time or the count ran out, the emergency stop, a command from elsewhere) says so with one line
  const offLoop = onLoop(ev => {
    if (ev.type === 'start') { loopVoice = lastVoice; return; }
    if (ev.type !== 'end' || ev.quiet) return;
    const line = loopLine(ev);
    try { notice(line); } catch {}
    if (loopVoice && ev.reason !== 'new_command') speaker?.say(line);
  });

  const note = text => { notes.push(text); while (notes.length > 6) notes.shift(); };
  const loud = () => voiceSettings().confirmations;
  /** The talker's words, as they stream: held until it is clear they are more than an acknowledgement. */
  function talkStream(tag) {
    const real = speaker?.stream?.({ tag });
    if (!real || loud()) return real;
    let held = '';
    let open = false;
    const flush = () => {
      // (the held text's own trailing space stays: the next piece may go on mid-word)
      const t = dropAck(held);
      const tail = held.match(/\s*$/)[0];
      held = '';
      open = true;
      if (t) real.push(`${t}${tail}`);
    };
    return {
      push(delta) {
        if (open) return real.push(delta);
        held += delta;
        // enough words to know (and the first piece ended, so a leading "Tamam," can be told apart)
        if (fold(held).split(' ').filter(Boolean).length >= 5 || (/[.!?,;:]/.test(held) && fold(held).split(' ').filter(Boolean).length >= 4)) flush();
      },
      end() { if (!open) flush(); real.end(); },
      cancel() { held = ''; open = true; real.cancel?.(); }
    };
  }
  const remember = (said, kind, reply) => { history.push({ said: clip(said, 160), kind, reply: clip(reply, 200), at: now() }); while (history.length > 8) history.shift(); };
  const recordTalk = entry => { if (job) pendingRecords.push(entry); else record(entry); };

  function stamp(lat, key) { if (lat && lat[key] == null) lat[key] = now() - lat.t0; }
  speaker?.on?.(ev => {
    if (ev.type !== 'audio' || !ev.tag) return;
    const lat = latencies.find(l => l.id === ev.tag);
    if (lat && lat.audioMs == null) lat.audioMs = ev.at - lat.t0;
  });

  // ---------------------------------------------------------------------------------------------------------
  // The job

  function jobLines() {
    const lines = [];
    if (job) {
      const steps = job.steps.slice(-4).join(', ');
      lines.push(T(
        `[İş sürüyor (${secs(now() - job.startedAt)} sn): "${clip(job.text, 120)}"${steps ? `; son adımlar: ${steps}` : '; henüz adım yok'}${job.adds.length ? `; işe eklendi: ${job.adds.map(a => `"${clip(a.text, 60)}"`).join(', ')}` : ''}${job.queue.length ? `; bitince eklenecek: ${job.queue.map(q => `"${clip(q.text, 60)}"`).join(', ')}` : ''}]`,
        `[A job is running (${secs(now() - job.startedAt)} s): "${clip(job.text, 120)}"${steps ? `; latest steps: ${steps}` : '; no steps yet'}${job.adds.length ? `; added to it: ${job.adds.map(a => `"${clip(a.text, 60)}"`).join(', ')}` : ''}${job.queue.length ? `; to add when it ends: ${job.queue.map(q => `"${clip(q.text, 60)}"`).join(', ')}` : ''}]`
      ));
    } else if (lastJob?.asking && now() - lastJob.endedAt < 10 * 60 * 1000) {
      lines.push(T(`[İş kullanıcıya bir şey sordu ve cevabını bekliyor: "${clip(lastJob.answer, 220)}"]`, `[The job asked the user something and waits for the reply: "${clip(lastJob.answer, 220)}"]`));
    } else if (lastJob && now() - lastJob.endedAt < 5 * 60 * 1000) {
      lines.push(T(`[Son iş (${secs(now() - lastJob.endedAt)} sn önce ${lastJob.status === 'stopped' ? 'durduruldu' : 'bitti'}): "${clip(lastJob.text, 100)}" → "${clip(lastJob.answer, 160)}"]`,
        `[Last job (${lastJob.status === 'stopped' ? 'stopped' : 'finished'} ${secs(now() - lastJob.endedAt)} s ago): "${clip(lastJob.text, 100)}" → "${clip(lastJob.answer, 160)}"]`));
    } else {
      lines.push(T('[Çalışan iş yok]', '[No job is running]'));
    }
    return lines;
  }

  /** Starts the worker. Resolves with its done event (or { busy: true } when Handry is busy elsewhere). */
  /**
   * answer: the user expects to be told the result (the talker's ANSWER line; null: judged from their words).
   * waitLine: a WORK job: a line said once if it is still running after voice.mode.waitSeconds ('' → "Bakıyorum.").
   */
  function startWork({ text, command = '', note: taskNote, source, voice, fast = true, decision, opts, onEvent, lat, acked = false, quiet = false, acts = null, answer = null, waitLine = null, size = null }) {
    const id = `j${++seq}`;
    const steps = [];
    const send = ev => { try { onEvent({ ...ev, jobId: id }); } catch {} };
    const startedAt = now();
    let brainSeen = false;
    let played = false;
    // the wait isn't silent forever: one short line once the job has run a while (never at its start)
    const sayWait = () => {
      if (acked || !voice || job?.id !== id || speaker?.speaking()) return;
      acked = true;
      lastExchangeAt = now();
      speaker?.say(dropAck(waitLine || '') || T('Bakıyorum.', 'On it.'), { tag: lat?.id });
    };
    const waitMs = voiceSettings().waitSec * 1000;
    const waitTimer = voice && !loud() ? setTimeout(() => { if (waitLine !== null || brainSeen) sayWait(); }, waitMs) : null;
    waitTimer?.unref?.();
    // the brain takes messages while it works (brain/claude-code.js 'input' event): what the user adds goes in at once
    let input = null;
    // the talker's ACT lines (core/act.js) run as a job of their own; the rest goes to the runner
    const handle = (acts ? startActs : startJob)({
      ...opts, text, command, note: taskNote, source, fast: fast && opts?.fast !== false, decision, ...(acts ? { actions: acts } : {}), ...(size ? { size } : {}),
      onEvent: ev => {
        if (ev.type === 'input') {
          input = typeof ev.add === 'function' ? ev.add : null;
          if (job?.id === id) job.input = input;
          return;
        }
        // a direction or "bir daha" ran (any lane: the fast path, the talker's DO, a trigger): the bare "sağ" /
        // "aşağı" that follow are playing
        if (ev.type === 'route' && [ev.route, ...(ev.routes || [])].some(r => PLAY_ROUTES.has(r))) { played = true; lastPlayAt = now(); }
        if (ev.type === 'tool') steps.push(`${ev.name}${ev.args?.url || ev.args?.target || ev.args?.name ? `(${clip(ev.args.url || ev.args.target || ev.args.name, 40)})` : ''}`);
        if (ev.type === 'route' && lat) stamp(lat, 'routeMs');
        // the fast path couldn't do it and the brain will think: a word, so the wait isn't silent (said at once the old
        // way; now only once the job has run voice.mode.waitSeconds)
        if (ev.type === 'route' && ev.route === 'needs_brain' && voice) {
          brainSeen = true;
          if (loud() && !acked && !speaker?.speaking()) { acked = true; speaker?.say(T('Bakıyorum.', 'On it.'), { tag: lat?.id }); }
          else if (!loud() && now() - startedAt >= waitMs) sayWait();
        }
        send(ev);
      }
    });
    if (!handle) {
      clearTimeout(waitTimer);
      const msg = T(`${APP_NAME} şu an başka bir işi yapıyor (zamanlayıcı ya da pencere). Bitince tekrar söyle.`, `${APP_NAME} is busy with another task (a timer or the window). Say it again when it's done.`);
      send({ type: 'talk', phase: 'note', text: msg });
      if (voice) speaker?.say(msg, { tag: lat?.id });
      return Promise.resolve({ type: 'done', text: msg, busy: true, jobId: id });
    }
    if (lat) stamp(lat, 'jobMs');
    let resolveFinished;
    job = { id, text, source, voice, steps, startedAt: now(), queue: [], adds: [], input, handle, send, finished: new Promise(r => { resolveFinished = r; }) };
    const mine = job;
    send({ type: 'job', phase: 'start', text });
    // a long job: once, a few words so the silence doesn't feel like nothing is happening
    const progress = voice ? setTimeout(() => {
      if (job === mine && !speaker?.speaking() && now() - lastExchangeAt > 8000) speaker?.say(T('Hâlâ üzerindeyim.', 'Still on it.'));
    }, voiceSettings().progressSec * 1000) : null;
    progress?.unref?.();

    return handle.done.then(done => done, err => ({ type: 'error', message: err.message })).then(done => {
      clearTimeout(progress);
      clearTimeout(waitTimer);
      if (played) lastPlayAt = now();
      if (lat) {
        lat.path = done.act ? 'act' : done.learnedReplay ? 'learned' : done.fast ? (done.fastVia === 'jev' ? 'jev' : 'rules') : done.brain ? 'brain' : done.recipe ? 'recipe' : lat.path || null;
        lat.doneMs = now() - lat.t0;
        done = { ...done, sinceMs: lat.doneMs + (lat.heardMs || 0) };
      }
      const result = done.text || done.message || '';
      const stopped = Boolean(done.stopped) || done.type === 'error' && /Durduruldu|Stopped/.test(result);
      const asking = !stopped && done.type !== 'error' && /\?\s*$/.test(String(result).trim());
      lastJob = { text, status: stopped ? 'stopped' : done.type === 'error' ? 'failed' : 'done', answer: result, endedAt: now(), asking };
      if (job === mine) job = null;
      send(done);
      note(T(`İş ${stopped ? 'durduruldu' : 'bitti'}: "${clip(text, 80)}" → "${clip(result, 160)}"`, `Job ${stopped ? 'stopped' : 'finished'}: "${clip(text, 80)}" → "${clip(result, 160)}"`));
      // the result, briefly (a question from the worker is said whole: the user answers it); now only when there is
      // something to tell (tellResult)
      if (voice && !mine.silenced && !stopped && result && tellResult(done, { result, asking, quiet, answer, text })) {
        lastExchangeAt = now();
        // a loop's start is said without its "dur" hint (the bar shows it): a real "dur" over it isn't Handry's echo
        const words = String(result).startsWith(startLine()) ? startSpoken() : asking ? result : firstSentences(result);
        speaker?.say(words, { tag: `${id}-done` });
      }
      for (const r of pendingRecords.splice(0)) record(r);
      resolveFinished(done);
      // what the user added while it ran and the job never took in (a brain without input, or the job ended before
      // it got there): one more job, once this one is done. What the job took in is never run again.
      const late = mine.adds.filter(a => a.taken !== true);
      const queued = [...late.map(a => a.entry), ...mine.queue.splice(0)];
      if (queued.length && !stopped && done.type !== 'error') {
        const last = queued.at(-1);
        // (added while it ran, but the job ended first: the situation may have changed since; the brain looks first)
        const lateNote = late.length ? T(' [Bu ek, iş sürerken söylendi ama iş onu almadan bitti; durum değişmiş olabilir: önce ekrana bak, artık anlamı yoksa bir şey yapma ve kısaca söyle.]', ' [This was said while the job ran, but the job ended before taking it in; things may have changed: look at the screen first, and if it no longer makes sense do nothing and say so briefly.]') : '';
        startWork({
          text: queued.map(q => q.text).join(T('; bir de: ', '; also: ')),
          note: T(`[Az önceki işe ek olarak istendi: ${queued.map(q => q.task || q.text).join(' / ')}]`, `[Asked as an addition to the job before: ${queued.map(q => q.task || q.text).join(' / ')}]`) + lateNote,
          source: last.source, voice: queued.some(q => q.voice), opts: last.opts, onEvent: last.onEvent,
          answer: queued.some(q => q.answer === true) ? true : queued.every(q => q.answer === false) ? false : null
        }).then(d => queued.forEach(q => q.resolve(d)));
      } else {
        for (const q of queued) q.resolve({ type: 'done', text: T('Ek yapılmadı: iş durdu.', 'The addition was not done: the job stopped.'), stopped: true });
      }
      return { ...done, jobId: id };
    });
  }

  function firstSentences(text, max = 220) {
    const plain = String(text).replace(/\s+/g, ' ').trim();
    if (plain.length <= max) return plain;
    let out = '';
    for (const s of plain.match(/[^.!?]+[.!?]+/g) || [plain]) { if ((out + s).length > max) break; out += s; }
    return (out || plain.slice(0, max)).trim();
  }

  /**
   * Is a finished job's result worth saying? The old way (voice.confirmations): everything but a quiet fast step.
   * Now: failures, refusals and questions back always; a fast step, ACT or learned replay only when its result is
   * the information asked for (core/router.js ANSWERS → done.answer); the worker's result when the user asked
   * something (ANSWER: yes, or their words are a question) or when it says it didn't work.
   */
  function tellResult(done, { result, asking, quiet, answer, text }) {
    if (loud()) return !(quiet && done.type !== 'error' && done.fast);
    if (done.type === 'error') return true;
    if (done.failed || done.refused || done.busy || asking) return true;
    if (done.fast || done.act || (done.learnedReplay && !done.brain) || (done.recipe && !done.brain)) return Boolean(done.answer);
    if (answer === true) return true;
    if (answer === null && ASKS.test(text)) return true;
    return FAILED_TEXT.test(result);
  }

  // halt: the job ends without the emergency stop's flag (the brake: the session goes on, nothing else is blocked)
  function cancelJob({ silent = false, halt = false } = {}) {
    if (!job) return false;
    job.queue.splice(0).forEach(q => q.resolve({ type: 'done', text: T('Durduruldu.', 'Stopped.'), stopped: true }));
    job.silenced = silent;
    if (halt && typeof job.handle.halt === 'function') job.handle.halt(); else job.handle.abort();
    return true;
  }

  // ---------------------------------------------------------------------------------------------------------
  // The pilot (S14): one warm session that talks and uses Handry's tools itself (core/pilot.js). Its tools run in
  // its own MCP process (the guard, the dialogs, the log are there); here: what it says, what it did, the lock.

  /** Does the pilot take this utterance? (there is one, it can answer, the fast lane allowed, no pen, Claude Code) */
  function pilotFits(u) {
    if (!pilot || u.fast === false || u.marks) return false;
    const brain = u.brainId || defaultBrain();
    if (brain && brain !== 'claude-code') return false;
    try { return Boolean(pilot.available()?.ok); } catch { return false; }
  }

  /** Stops the pilot's running turn (its turn() then resolves interrupted). silent: its words aren't said either. */
  function stopPilot({ silent = false } = {}) {
    const pt = pilotTurn;
    if (!pt) return false;
    pt.stopped = true;
    if (silent) { pt.silenced = true; pt.stream?.cancel?.(); }
    Promise.resolve().then(() => pilot.interrupt()).catch(() => {});
    return true;
  }

  /**
   * The picture for the pilot's message (S16): its line, and whether it goes with it (not when the last pilot turn on
   * the same session carried the same picture: "[Görüntü aynı]"). Its pixels become the last screenshot's.
   */
  function sightFor(picture, why) {
    const hash = hashOf(picture.base64);
    const info = typeof pilot?.sessionInfo === 'function' ? pilot.sessionInfo() : null;
    try { if (picture.mapping) rememberShot(picture.mapping); } catch {}
    if (info && info.turns > 0 && pilotSeen.pic && pilotSeen.pic.gen === info.gen && pilotSeen.pic.hash === hash) {
      pilotSeen.pic.kept = true;
      return { attach: false, line: T('[Görüntü aynı: pencerenin görüntüsü son gönderdiğimden beri değişmedi]', '[Picture unchanged: the window looks the same as in the last picture]') };
    }
    pilotSeen.pic = { gen: info ? info.gen : 'next', hash, kept: true };
    const sec = (Math.max(0, now() - (picture.at || now())) / 1000).toFixed(1);
    const win = `${picture.app || ''}${picture.window && picture.window !== picture.app ? ` — ${clip(picture.window, 60)}` : ''}`;
    const reason = why === 'asked' ? T('sözler görmeyi soruyor', 'the words ask about seeing')
      : why === 'deictic' ? T('sözler ekranda bir yeri ya da şeyi gösteriyor', 'the words point at a place or a thing on the screen')
      : why === 'new' ? T('bu pencereyi bu konuşmada ilk kez görüyorsun', 'you see this window for the first time in this conversation')
      : why === 'miss' ? T('az önceki aracın aradığı ad ekranda yoktu; belki adsız bir simge', "the last tool didn't find the name on the screen; maybe an icon without a name")
      : why === 'thin' ? T('yazılı blok pencerenin büyüklüğüne göre az şey söylüyor', "the text block says little for the window's size")
      : why === 'always' ? T('her turda ekrana bakma modu', 'the always-look mode')
      : T('pencere çoğunlukla resim', 'the window is mostly a picture');
    return {
      attach: true,
      line: T(`[Görüntü: ${win} penceresinin görüntüsü ekte (${reason}; ${picture.width}×${picture.height} piksel, ${sec.replace('.', ',')} sn önce alındı). desktop_click_at ve screen_draw x, y bu görüntünün pikselleriyle çalışır (son ekran görüntüsü bu).]`,
        `[Picture: the ${win} window's picture is attached (${reason}; ${picture.width}×${picture.height} pixels, taken ${sec} s ago). desktop_click_at and screen_draw x, y take this picture's pixels (it is the last screenshot).]`)
    };
  }

  /**
   * Would the turn these unfinished words lead to want the window's picture? The words point at the screen or ask about
   * seeing; or, from the second word on, the window is mostly a picture (or the always-look mode is on). Not for a plain
   * command ("aşağı kaydır"): the rules do that one without a look. ('new' and 'miss' aren't prepared for: only the
   * whole sentence shows whether it is a turn at all.)
   */
  function picturedWords(text) {
    const mode = sightNow();
    if (mode === 'off') return false;
    const words = String(text || '').replace(WAKE, '').trim();
    if (!words || quickStep(words)?.route) return false;
    if (visualWhy({}, words)) return true;
    if (fold(words).split(' ').length < 2) return false;
    let snap = null;
    try { snap = snapshot(); } catch {}
    return Boolean(snap?.app && (mode === 'always' || visualWhy(snap, words)));
  }

  /** "Yaptım: desktop_click(Kaydet), desktop_type(rapor)": a silent turn's line in the bar and in the chat. */
  const didLine = steps => {
    const list = steps.slice(0, 4).join(', ') + (steps.length > 4 ? ', …' : '');
    return T(`Yaptım: ${list}`, `Done: ${list}`);
  };

  /**
   * One utterance for the pilot. Resolves with the finish() event, or null when the pilot couldn't answer (it
   * rejected before doing anything): the caller then goes on with today's talker.
   */
  async function pilotPath({ u, id, t0, text, said, voice, opts, onEvent, lat, calledFirst, explicit, finish, contextNow, compose }) {
    const began = Date.now(); // (real time, like the stop file's)
    const extra = [];
    if (busyElsewhere()) extra.push(T('[Başka bir iş çalışıyor; şimdi araç kullanma, sadece konuş]', '[Another task is running; use no tools now, only talk]'));
    const kept = notes.slice();
    // what was got ready while the user was still talking or typing (core/prepare.js): used only when it still holds
    const waitFrom = now();
    let held = null;
    try { held = preparing?.take({ endedAt: u.endedAt }) || null; } catch { held = null; }
    // (S16) the screen, the pointer and, for a window that is mostly a picture, its picture: side by side
    const askPointer = () => pointerWithin(pointer, 150);
    const pointerP = !pointer ? Promise.resolve(null) : held ? held.pointer(askPointer).catch(() => null) : askPointer();
    const lookNow = () => (dialogOpen() ? Promise.resolve(null) : Promise.resolve().then(sight).catch(() => null));
    const look = () => (!sight || dialogOpen() ? Promise.resolve(null) : held ? held.picture(lookNow).catch(() => null) : lookNow());
    // (S17) the picture balance: off never, always on every turn with the screen block, auto when visualWhy finds a
    // reason. The words alone (asked, deictic) start the picture at once, beside the read of the screen.
    const mode = sightNow();
    const textWhy = mode === 'off' ? '' : visualWhy({}, text);
    const early = textWhy ? look() : null;
    let ctx = await contextNow(true);
    // (the front window was asked just now: a block of another one, read a moment before a switch, is read again)
    if (held && ctx.snap?.app) {
      const f = await held.front();
      if (f && !sameWindow(f, ctx.snap)) ctx = await contextNow(true, { changed: true });
    }
    lat.screenMs = now() - waitFrom;
    let why = textWhy;
    if (mode !== 'off' && !why) {
      const info = typeof pilot?.sessionInfo === 'function' ? pilot.sessionInfo() : null;
      const known = Boolean(info && info.turns > 0 && pilotSeen.picWin && pilotSeen.picWin.gen === info.gen);
      why = visualWhy(ctx.snap || {}, text, { lastWindow: known ? pilotSeen.picWin.key : null, miss: pilotMiss });
      if (!why && mode === 'always' && (ctx.screenFull || ctx.snap?.app)) why = 'always';
    }
    pilotMiss = false;
    const [where, picture] = await Promise.all([pointerP, early || (why ? look() : Promise.resolve(null))]);
    lat.picMs = now() - waitFrom - lat.screenMs;
    lat.prep = held ? held.how : 'none';
    const pic = picture?.base64 ? sightFor(picture, why) : null;
    const { message: words } = compose(ctx, { full: true, mem: true, extra, forPilot: true, pointerText: pointerLine(where), pictureText: pic?.line || '' });
    const message = pic?.attach ? { text: words, images: [{ base64: picture.base64, mimeType: picture.mimeType || 'image/jpeg' }] } : words;
    // the routing record: a picture went (0/1) and why it was wanted (a fixed code)
    lat.img = pic?.attach ? 1 : 0;
    lat.imgWhy = whyCode(why);
    if (pic) {
      lat.sight = pic.attach ? (picture.reused ? 'reused' : 'taken') : 'same';
      const info = typeof pilot?.sessionInfo === 'function' ? pilot.sessionInfo() : null;
      pilotSeen.picWin = { gen: info ? info.gen : 'next', key: windowKey(ctx.snap) || windowKey(picture) };
    } else pilotSeen.pic = null; // (a turn without a picture: the next one sends it whole again)
    lat.lane = 'pilot';
    lat.waitMs = now() - waitFrom;

    // a turn runs: the new words join it (one answer for both); the newest request gets its events
    const running = pilotTurn;
    if (running && !running.stopped) {
      let joined = false;
      try { joined = pilot.add(message) !== false; } catch { joined = false; }
      if (joined) {
        running.sinks.push(onEvent);
        running.added.push(text);
        lastExchangeAt = now();
        const r = await running.finished;
        lat.doneMs = now() - lat.t0;
        return finish('pilot', { added: true, model: pilot.model, text: r?.text || '' });
      }
      // (it ended just now: a turn of its own)
    }

    // (a turn of its own is a new request: an old stop is over. ⌥Esc pressed while this one was getting ready: nothing starts)
    if (!liftStop(began)) return finish('cancel');
    let resolveFinished;
    const pt = { id, text, startedAt: now(), steps: [], voice, sinks: [onEvent], added: [], stream: null, shown: '', locked: false, stopped: false, silenced: false, offTool: false, finished: new Promise(r => { resolveFinished = r; }) };
    pilotTurn = pt;
    try { brakeTurn?.(); } catch {} // (S20-C) a new turn: the brake in the pilot's MCP process counts again from nothing
    lastExchangeAt = now();
    const emit = ev => { try { pt.sinks.at(-1)(ev); } catch {} };
    const show = (kind, t) => emit({ type: 'talk', phase: 'end', kind, text: t, model: modelName(pilot.model) });
    let toolErrors = 0;
    const sentAt = now();
    let res = null;
    let failed = null;
    try {
      res = await pilot.turn(message, {
        onSpeech: delta => {
          if (!delta || pt.silenced) return;
          stamp(lat, 'firstWordMs');
          pt.shown += delta;
          if (pt.voice && !pt.stream) pt.stream = talkStream(id);
          pt.stream?.push(delta);
          emit({ type: 'talk', phase: 'reply', kind: 'SAY', delta });
        },
        onTool: ({ name, args } = {}) => {
          stamp(lat, 'firstToolMs');
          pt.steps.push(stepText(name, args || {}));
          emit({ type: 'tool', name, args: args || {} });
          if (pt.stopped) return;
          // from the first tool to the end of the turn the pilot holds the one-job lock (a timer or the window waits)
          if (!pt.locked) {
            try { pt.locked = pilotActing(true, { abort: () => stopPilot() }) !== false; } catch { pt.locked = false; }
          }
          // a worker job runs (or something else holds the lock): the pilot only talks then
          if (!PILOT_SIDE_TOOLS.test(String(name)) && (job || !pt.locked)) {
            pt.offTool = true;
            note(T(`[Az önce iş sürerken ${name} kullanmaya başladın; durdurdum. İş sürerken sadece konuş; ekrana dokunacak bir şey için ADD ya da NEW de.]`,
              `[You started ${name} while a job was running; I stopped it. While a job runs only talk; for something on the screen say ADD or NEW.]`));
            stopPilot();
          }
        },
        onToolResult: ({ name, text: out, isError } = {}) => {
          if (isError) toolErrors++;
          // (S17) a name the tool didn't find on the screen (an icon without a name): the next turn takes a picture
          if (isError && MISS_TOOL.test(String(name)) && MISS_TEXT.test(String(out))) pt.miss = true;
          emit({ type: 'tool_result', name, isError: Boolean(isError), text: clip(out, 400) });
        }
      });
    } catch (err) {
      failed = err;
    } finally {
      if (pt.locked) { try { pilotActing(false); } catch {} pt.locked = false; }
      if (pilotTurn === pt) pilotTurn = null;
      pilotMiss = Boolean(pt.miss);
    }
    // (S16) the session that took this turn: what was sent to it now counts as seen there; a failed turn: nothing is
    const after = typeof pilot?.sessionInfo === 'function' ? pilot.sessionInfo() : null;
    if (failed || !after) pilotSeen = { gen: null, hash: null, since: 0, pic: null, picWin: null };
    else {
      if (pilotSeen.gen === 'next') pilotSeen.gen = after.gen;
      if (pilotSeen.pic?.gen === 'next') pilotSeen.pic.gen = after.gen;
      if (pilotSeen.picWin?.gen === 'next') pilotSeen.picWin.gen = after.gen;
    }
    // the island at the notch: the pilot's tools wrote "tool", the end is written here
    if (pt.steps.length) setActivity(failed || toolErrors >= pt.steps.length ? 'error' : res?.interrupted || pt.stopped ? 'idle' : 'done');
    lat.talkerMs = now() - sentAt;

    if (failed) {
      pt.stream?.cancel?.();
      resolveFinished({ text: '', failed: true });
      if (!pt.steps.length) {
        // nothing done yet: today's talker answers this one (the notes it would have heard go back)
        if (!notes.length) notes.push(...kept);
        lat.lane = null;
        return null;
      }
      const line = T(`Yarıda kaldı (${clip(failed.message, 80)}): ${pt.steps.join(', ')}`, `It stopped halfway (${clip(failed.message, 80)}): ${pt.steps.join(', ')}`);
      show('SAY', line);
      if (voice) speaker?.say(T('Yarıda kaldı.', 'It stopped halfway.'), { tag: id });
      recordTalk({ text, answer: line, source: u.source, via: 'pilot', ms: now() - t0, model: pilot.model, steps: pt.steps });
      return finish('pilot', { text: line, model: pilot.model, failed: true });
    }
    lat.talkerFirstMs = res?.firstMs ?? null;
    if (lat.firstToolMs == null && typeof res?.firstToolMs === 'number') lat.firstToolMs = res.firstToolMs;
    const texts = [text, ...pt.added];
    const userText = texts.join(' · ');

    if (res?.interrupted || pt.stopped) {
      pt.stream?.cancel?.();
      resolveFinished({ text: '', stopped: true });
      if (pt.offTool) emit({ type: 'talk', phase: 'note', text: T('İş sürerken ekrana dokunmuyorum; iş bitince söyle ya da işe ekle.', "I don't touch the screen while a job runs; say it when it's done, or add it to the job.") });
      return finish('cancel');
    }
    pt.stream?.end();
    const say = String(res?.say ?? pt.shown ?? '').trim();
    if (res?.note && memorize && !res.ignore) { try { memorize(res.note); } catch {} }

    if (res?.ignore) {
      resolveFinished({ text: '' });
      if (!u.open || calledFirst) {
        // explicit input is never dropped silently
        const line = T('Bunu tam anlayamadım, bir daha söyler misin?', "I didn't quite get that, could you say it again?");
        show('SAY', line);
        if (voice) speaker?.say(line, { tag: id });
        return finish('unclear');
      }
      // said inside the conversation: a quiet sign that it was heard (S16)
      if (explicit) ignoreSign(onEvent);
      return finish('ignore');
    }
    lastExchangeAt = now();
    lat.doneMs = now() - lat.t0;

    const work = res?.work?.kind ? res.work : null;
    if (work) {
      // long work for the worker: the user's own words, the pilot's task line as what it understood
      const task = String(work.task || '').trim();
      const answer = work.answer ?? null;
      const sink = ev => emit(ev);
      if (say) show(work.kind, say);
      resolveFinished({ text: say });
      // (its words were said as they streamed: no second line for a long wait)
      const spokeAlready = Boolean(voice && pt.stream && (loud() ? say : dropAck(say)));
      const waiting = spokeAlready ? { acked: true, answer } : loud() ? { acked: false, answer } : { waitLine: say || '', answer };
      switch (work.kind) {
        case 'WORK': {
          remember(text, 'WORK', say);
          if (job) {
            const done = await queue(text, task, { u, voice, opts, onEvent: sink, answer });
            return finish('add', { jobId: done?.jobId });
          }
          const taskNote = task && fold(task) !== said ? T(`[${APP.genitive} konuşan yanı bunu şöyle anladı: ${task}]`, `[${APP_NAME}'s talking side understood this as: ${task}]`) : '';
          // (the pilot judged it long work: straight to the worker, no fast path; a reply to the job's question too)
          const done = await startWork({ text: userText, note: taskNote, source: u.source, voice, fast: false, opts, onEvent: sink, lat, ...waiting, size: 'big' });
          return finish('work', { jobId: done?.jobId });
        }
        case 'ADD': {
          remember(text, 'ADD', say);
          if (!job) {
            const done = await startWork({ text: userText, note: task ? T(`[Ek olarak istendi: ${task}]`, `[Asked as an addition: ${task}]`) : '', source: u.source, voice, fast: false, opts, onEvent: sink, lat, ...waiting, size: 'big' });
            return finish('work', { jobId: done?.jobId });
          }
          const done = await queue(text, task, { u, voice, opts, onEvent: sink, answer });
          return finish('add', { jobId: done?.jobId });
        }
        case 'NEW': {
          remember(text, 'NEW', say);
          if (job) {
            const old = job;
            cancelJob({ silent: true });
            await old.finished;
          }
          const done = await startWork({ text: userText, note: task ? T(`[Kullanıcı önceki işi bıraktırdı; yerine bu: ${task}]`, `[The user dropped the job before; this instead: ${task}]`) : '', source: u.source, voice, fast: false, opts, onEvent: sink, lat, ...waiting, size: 'big' });
          return finish('new', { jobId: done?.jobId });
        }
        case 'CANCEL': {
          remember(text, 'CANCEL', say);
          cancelJob();
          return finish('cancel', { text: say });
        }
        default:
          break;
      }
    }

    // the turn was the answer: its words were said as they streamed; a silent turn that did something gets a line in
    // the bar only (and in the chat, so "az önce ne yaptık" finds it)
    const did = !say && pt.steps.length ? didLine(pt.steps) : '';
    const answerText = say || did;
    if (answerText) show('SAY', answerText);
    if (voice && say && !pt.stream && !pt.silenced) {
      const t = loud() ? say : dropAck(say);
      if (t) speaker?.say(t, { tag: id });
    }
    // (a question back: the answer needs no name for a while; any other answer ends that)
    pilotAskedAt = /\?\s*$/.test(say) ? now() : 0;
    remember(userText, pt.steps.length ? 'DO' : 'SAY', answerText);
    if (answerText) recordTalk({ text: userText, answer: answerText, source: u.source, via: 'pilot', ms: now() - t0, model: pilot.model, steps: pt.steps });
    resolveFinished({ text: answerText });
    return finish('pilot', { text: answerText, model: pilot.model, steps: pt.steps.length });
  }

  // ---------------------------------------------------------------------------------------------------------
  // One utterance

  /**
   * u: { text, source ('bar' | 'voice' | 'window'…), open (heard while listening all the time), confidence
   * (0…1, -1 unknown), startedAt / endedAt (when the phrase was said, ms), model, effort, brainId, chatId }.
   * onEvent gets everything to show; resolves when this utterance's part is done (a job's end included).
   */
  async function handle(u, onEvent = () => {}) {
    const id = `u${++seq}`;
    const t0 = now();
    const voice = u.source === 'voice';
    lastVoice = voice;
    const lat = { id, at: t0, t0, source: u.source, open: Boolean(u.open), heardMs: u.endedAt ? Math.max(0, t0 - u.endedAt) : null };
    latencies.push(lat);
    while (latencies.length > 100) latencies.shift();
    // fast: false (the window's settings) keeps everything on the brain, as /api/run does
    const opts = { model: u.model, effort: u.effort, brainId: u.brainId, chatId: u.chatId, marks: Boolean(u.marks), fast: u.fast !== false };
    const finish = (kind, extra = {}) => {
      lat.kind = kind;
      lat.totalMs = now() - t0;
      if (kind === 'say' || kind === 'unclear' || kind === 'pilot') { lat.path = lat.lane === 'pilot' ? 'pilot' : 'talker'; lat.doneMs ??= lat.totalMs; }
      const ev = { type: 'done', talk: true, kind, ms: lat.totalMs, sinceMs: lat.totalMs + (lat.heardMs || 0), path: lat.path || null, ...extra };
      // the routing record (numbers and flags only, never the words): ~/.jevis/talk/<day>.jsonl
      if (routeLog) {
        try {
          routeLog({ t: t0, kind, path: lat.path || lat.lane || null, ms: lat.totalMs, heardMs: lat.heardMs, open: Boolean(u.open), named: lat.named ?? null, explicit: lat.explicit ?? null, strict: lat.strict ?? null, duringJob: lat.duringJob ?? null, conf: typeof u.confidence === 'number' && u.confidence >= 0 ? u.confidence : null, words: lat.words ?? null, source: u.source || null, img: lat.img ?? null, imgWhy: lat.imgWhy ?? null, waitMs: lat.waitMs ?? null, screenMs: lat.screenMs ?? null, picMs: lat.picMs ?? null, prep: lat.prep ?? null });
        } catch {}
      }
      onEvent(ev);
      return ev;
    };
    const show = (kind, text) => onEvent({ type: 'talk', phase: 'end', kind, text, model: talker?.model ? modelName(talker.model) : null });

    let text = String(u.text || '').trim();
    // Handry hearing itself: only for a phrase that overlapped its voice
    let overHandry = false;
    if (voice && speaker) {
      const overlapped = speaker.speaking() || (u.startedAt && u.startedAt < speaker.lastSpokeAt() + 700);
      overHandry = Boolean(overlapped);
      if (overlapped) {
        const e = echoCheck(text, speaker.recent(ECHO_MS));
        if (e.echo) return finish('echo');
        text = e.residual;
      }
    }
    // S19: this phrase's instant word already ran (POST /api/talk/instant): the final is dropped when it is just that
    // word; with more words ("dur bir saniye şunu sil") the rest goes on as a normal utterance, without it
    // (an instant the server refused for this phrase: Handry was speaking, a loop's word, too many: the final's
    // profile word isn't sent to the app either)
    let instantRefused = false;
    if (u.instantDone && instant) {
      const ran = instant.take(u.startedAt);
      instantRefused = !ran;
      if (ran) {
        // ("dur dur" after an instant "dur": the repeat isn't a second command)
        const rest = stripRepeats(text, ran);
        if (!fold(rest)) { lat.lane = 'instant'; return finish('instant_done'); }
        text = rest;
      }
    }
    // something new typed or said on purpose (the bar, push to talk, the wake word) while Handry talks: it stops
    // and listens (in voice mode the live words already did that: partial())
    const cut = Boolean(!u.open && speaker?.speaking() && String(text).trim() && speaker.hush());
    const named = NAMED.test(text);
    const calledFirst = WAKE.test(text); // "Handry, …" (not just a Henry somewhere in the sentence)
    text = text.replace(WAKE, '').trim();
    const said = fold(text);
    lat.named = named;
    lat.words = said ? said.split(' ').length : 0;
    if (!said) return finish('empty');
    // A loop runs ("dur diyene kadar aşağı kaydır"): "dur" / "sus" / "yeter" / "stop" stop it first, however they were
    // heard (typed, named, or unnamed in voice mode, even when the recognizer isn't sure): that is the whole point
    const loopNow = Boolean(looping());
    if (loopNow && (HUSH.test(said) || LOOP_STOP.test(said) || CANCEL_JOB.test(said))) {
      speaker?.hush();
      const end = stopLoop('hush', { quiet: true });
      const line = loopLine(end);
      show('SAY', line);
      if (voice) speaker?.say(line, { tag: id });
      lastExchangeAt = now();
      return finish('loop_stop', { text: line });
    }
    // A trigger the user set ("her 'sonraki' dediğimde sağ ok'a bas", core/triggers.js): the whole utterance is its
    // phrase. Run like a typed command through the fast lane (the guard still asks before risky presses). A hush
    // word that is also a trigger ("kes") hushes first when there is something to hush.
    const trig = showOnlyOn() ? null : matchTrigger(said); // (show-only mode: a trigger would press something)
    if (trig && !(HUSH.test(said) && (cut || speaker?.speaking() || job))) {
      if (u.open && !named && u.confidence != null && u.confidence >= 0 && u.confidence < TRIGGER_MIN_CONFIDENCE) return finish('unsure');
      if (dialogOpen()) return finish('ignore');
      triggerFires = triggerFires.filter(t => now() - t < 1000);
      if (triggerFires.length >= TRIGGER_PER_SECOND) return finish('ignore');
      triggerFires.push(now());
      if (looping()) { const end = stopLoop('new_command', { quiet: true }); if (end) onEvent({ type: 'talk', phase: 'note', text: loopLine(end) }); }
      lat.lane = 'trigger';
      // plan.trigger: a failing command is one short line from the fast path, never a job for the brain
      const plan = { steps: [{ text: trig.command, decision: { route: trig.route, confidence: 1, intent: 'do_now', answers: {}, args: trig.args || {}, ms: 0, local: true, certain: true } }], fast: true, single: true, trigger: trig.said };
      const failed = t => String(t || '').startsWith(triggerFailed(trig.said, ''));
      if (job || pilotTurn) {
        const out = sideFast ? await sideFast(trig.command, { decision: plan, onEvent: ev => onEvent({ ...ev, side: true }) }).catch(() => ({ handled: false })) : { handled: false };
        if (out.handled) onEvent({ type: 'talk', phase: 'end', kind: 'DO', text: out.text });
        if (out.handled && PLAY_ROUTES.has(trig.route)) lastPlayAt = now();
        if (out.handled && voice && failed(out.text)) speaker?.say(out.text, { tag: id });
        return finish('trigger');
      }
      const done = await startWork({ text, command: trig.command, source: u.source, voice, fast: true, decision: plan, opts: { ...opts, fast: true }, onEvent, lat, quiet: true });
      // (quiet keeps a done trigger silent; its failure is said once: here the old way, by startWork now)
      if (voice && loud() && failed(done?.text)) speaker?.say(done.text, { tag: id });
      note(T(`"${clip(text, 40)}" tetikleyicisi: ${clip(done?.text || done?.message || '', 80)}`, `the "${clip(text, 40)}" trigger: ${clip(done?.text || done?.message || '', 80)}`));
      return finish('trigger', { jobId: done?.jobId });
    }
    // (S17) numbered candidates on the screen (an undecided click marked them 1, 2, 3; core/candidates.js): a bare number
    // or ordinal ("iki", "ikincisi", "2", "the second"; "soldaki" for two side by side) chooses one
    let cands = null;
    let candPick = null;
    try { cands = candidates?.freshCandidates?.({ now }) || null; candPick = cands ? candidates.pickCandidate(text, cands.items) : null; } catch { cands = null; candPick = null; }
    // Playing (game mode, or a direction a moment ago): "sağ", "aşağı", "bir daha" said without the name are done
    // at once and quietly, one after another, like a game controller; anything else still needs the name
    const playWord = ['direction', 'repeat'].includes(quickStep(text)?.route);
    const playing = playWord && u.open && !named && (gameMode() || now() - lastPlayAt < PLAY_MS);
    // S19-C: the whole utterance is a command of the front app's profile (DaVinci Resolve: "sil", "bir kare ileri",
    // "dur"); the editing window lets it run unnamed (a "sil" from the room outside it never deletes a clip)
    let profileWord = null;
    if (instant && !instantRefused) {
      try { profileWord = await Promise.race([instant.step(text), new Promise(r => setTimeout(() => r(null), 300))]); } catch { profileWord = null; }
    }
    const sureEnough = !(u.confidence != null && u.confidence >= 0 && u.confidence < EDIT_MIN_CONFIDENCE);
    const editing = Boolean(profileWord) && u.open && !named && !playing && now() - lastProfileAt < voiceSettings().editSec * 1000 && sureEnough;
    const explicit = !u.open || named || playing || editing || now() - lastExchangeAt < voiceSettings().conversationSec * 1000 || Boolean(lastJob?.asking)
      || now() - pilotAskedAt < PILOT_ASKED_MS;
    // Unnamed speech while a job or the pilot's turn runs is not cold (S15, real use: four words to a chess game got
    // IGNORE): the user is most likely watching it. The talker (and the pilot's doorkeeper) still decides, without
    // strict mode and told so. It stays non-explicit for the rest: the sure rules don't run on it (a "kapat şunu"
    // from the room or a video must not close anything) and it doesn't stop a loop; the talker's DO / ADD / CANCEL do.
    const duringJob = Boolean(job || pilotTurn);
    const watching = Boolean(u.open && !explicit && duringJob);
    const strict = Boolean(u.open && !explicit && !duringJob);
    Object.assign(lat, { explicit, duringJob, strict });
    // anything else said to Handry on purpose (typed, push to talk, the name; not just "we were talking a moment
    // ago": a video or the room must not stop it) ends the loop, then is handled as usual
    if (loopNow && (!u.open || named || playing)) {
      const end = stopLoop('new_command', { quiet: true });
      if (end) onEvent({ type: 'talk', phase: 'note', text: loopLine(end) });
    }
    // speech recognition not sure while listening to everything: nothing is done with it
    if (u.open && !named && !playing && !(candPick && explicit) && u.confidence != null && u.confidence >= 0 && u.confidence < voiceSettings().minConfidence) {
      if (explicit) ignoreSign(onEvent, 'unsure'); // (in a conversation the user is told; a real use: 33 of 169 were dropped without a word)
      return finish('unsure');
    }

    // "dur" / "sus": stop talking; with nothing being said, "dur" stops the job (as in the bar)
    if (HUSH.test(said)) {
      const was = cut || speaker?.hush();
      if (was) { lastExchangeAt = now(); return finish('hush'); }
      // typed or named while Handry works: its job stops, as before (the bar says it wasn't the app's stop)
      if ((job || pilotTurn) && (!u.open || named)) {
        cancelJob(); stopPilot();
        show('CANCEL', profileWord ? T(`Durduruyorum: ${APP.genitive} işini (${profileWord.name} için değil).`, `Stopping ${APP_NAME}'s job (not ${profileWord.name}).`) : T('Durduruyorum.', 'Stopping.'));
        lastExchangeAt = now(); return finish('cancel');
      }
      // (S19-C) Handry is silent (its voice didn't overlap the word), no loop, and "dur" is the front app's command
      // (DaVinci's stop), said on purpose or in the editing window: it goes on to the app's rule; unnamed, it never
      // cancels a job
      if (!(profileWord && !overHandry && (explicit || editing))) return finish(u.open ? 'ignore' : 'hush');
    }
    if (CANCEL_JOB.test(said) && (job || pilotTurn) && explicit && !(profileWord && u.open && !named)) {
      speaker?.hush();
      cancelJob();
      stopPilot();
      const line = T('Tamam, durdurdum.', 'OK, I stopped it.');
      show('CANCEL', line);
      // (a command that worked: the voice stopping is the answer, the bar shows the line)
      if (voice && loud()) speaker?.say(line, { tag: id });
      lastExchangeAt = now();
      remember(text, 'CANCEL', line);
      return finish('cancel');
    }
    // S16-C: no job, but a watcher runs ("izle, olunca yap", core/watcher.js): "vazgeç" / "işi durdur" stops the watchers
    if (CANCEL_JOB.test(said) && !job && !pilotTurn && explicit && watchers?.count?.()) {
      speaker?.hush();
      watchers.stopAll('cancel');
      const line = T('Tamam, izlemeyi bıraktım.', 'OK, I stopped watching.');
      show('CANCEL', line);
      if (voice && loud()) speaker?.say(line, { tag: id });
      lastExchangeAt = now();
      remember(text, 'CANCEL', line);
      return finish('cancel');
    }
    // a confirmation dialog waits: its buttons (or the phone) answer it, never a spoken "evet"
    if (dialogOpen() && YES_NO.test(said) && explicit) {
      const line = T('Onayı ekrandaki pencereden ver (ya da telefondan); sesle onaylayamam.', 'Answer the confirmation on the screen (or on your phone); I can\'t approve it by voice.');
      show('SAY', line);
      if (voice) speaker?.say(line, { tag: id });
      lastExchangeAt = now();
      return finish('dialog');
    }
    // (S17) the answer to "hangisi?" with numbered candidates: that #id is clicked on the fast path, no model, quietly;
    // within the conversation also unnamed (like playing). A stale one (another app in front, renumbered) → the pilot.
    if (candPick && explicit && !dialogOpen()) {
      const out = await chooseCandidate({ u, text, voice, opts, onEvent, lat, cands, pick: candPick, finish });
      if (out) return out;
    }
    // the pen, recipes, "yeni sohbet": straight to the runner, as before
    if (direct(text, u)) {
      if (u.open && !explicit) return finish('ignore');
      lastExchangeAt = now();
      const done = job ? await queueOrSide(text, '', { u, voice, opts, onEvent, lat, deliver: false }) : await startWork({ text, source: u.source, voice, opts, onEvent, lat });
      return finish('direct', { jobId: done?.jobId });
    }

    // ------------------------------------------------------------------------------------------------------
    // No talker: today's behaviour, saying so
    const usable = talker ? talker.available() : { ok: false, reason: T('konuşan model yok', 'no talker') };
    const fallback = async why => {
      if (u.open && !named) return finish('ignore');
      lat.lane = 'fallback';
      const msg = T(`Konuşan modele ulaşılamadı (${why}); doğrudan yapıyorum.`, `Couldn't reach the talker (${why}); doing it directly.`);
      onEvent({ type: 'talk', phase: 'note', text: msg });
      if (voice && now() - fallbackSaidAt > 10 * 60 * 1000) { fallbackSaidAt = now(); speaker?.say(T('Konuşan modele ulaşamadım, doğrudan yapıyorum.', "I can't reach the talker, so I'm doing it directly."), { tag: id }); }
      lastExchangeAt = now();
      const done = job ? await queueOrSide(text, '', { u, voice, opts, onEvent, lat }) : await startWork({ text, source: u.source, voice, opts, onEvent, lat });
      return finish('fallback', { jobId: done?.jobId });
    };
    // the single mind (S14) answers what is said on purpose; cold unnamed speech still passes the talker first
    const pilotOn = pilotFits(u);
    if (!usable.ok && !(pilotOn && explicit)) return fallback(usable.reason);

    // listening to everything: short noise, or more than a few a minute that don't name Handry, never leave the Mac
    if (u.open && !explicit) {
      if (said.split(' ').length < 2) return finish('ignore');
      openCalls = openCalls.filter(t => now() - t < 60000);
      if (openCalls.length >= voiceSettings().maxPerMinute) return finish('ignore');
      openCalls.push(now());
    }

    // ------------------------------------------------------------------------------------------------------
    // The talker, and for explicit input the fast path's own judgment next to it
    // the fast path's judgment starts first: a plain command decided by the sure rules runs in milliseconds
    // (not for a reply to the job's question: that goes to the worker as it is). With the pilot also while a job
    // or the pilot's own turn runs: a sure command then runs next to it on the fast path (sideFast).
    // (with the pilot: the sure rules alone, no Jev: whatever they don't settle is the pilot's)
    let guess = explicit && (!job || pilotOn || editing) && !lastJob?.asking && u.fast !== false && guessFast ? guessFast(text, pilotOn ? { sureOnly: true } : undefined).catch(() => null) : null;
    // Settled by the sure rules alone (no Jev, no model: "sesi kıs", "kopyala", "aşağı kaydır", "Safari'yi aç,
    // sonra şunu yaz: …"): done at once and the talker isn't asked at all; it hears about it with the next message.
    // Also heard without the name while in conversation (2026-12-17, real use: "Sağa bas", "şu Gezi klasörünü
    // açsana" waited ~0.7 s for the talker's DO); except what types or sends text or repeats (TALKER_FIRST_ROUTES).
    // (guess exists only for explicit input: cold unnamed speech still goes to the talker alone, strictly)
    if (guess) {
      // (a profile command: the router may ask which app is in front first, ≤ 250 ms)
      const g = await Promise.race([guess, new Promise(r => setTimeout(() => r(null), profileWord ? 400 : 60))]);
      const steps = g?.decision?.steps || [];
      const profileStep = steps.some(st => st.decision?.route === 'profile');
      const waitsForTalker = u.open && !named && steps.some(st => TALKER_FIRST_ROUTES.has(st.decision?.route));
      // (show-only mode: a sure rule that would act isn't done; the pilot shows how)
      if (g?.fast && steps.length && steps.every(st => st.decision?.certain) && !waitsForTalker && routesAllowed(steps.map(st => st.decision?.route), steps.map(st => st.decision?.args))) {
        if (job || pilotTurn) {
          // (the pilot is on: next to the running job or pilot turn, on the fast path alone; not done → the pilot)
          const out = await trySide(text, { u, voice, onEvent, lat, decision: g.decision });
          if (out) {
            lat.lane = 'fast';
            lastExchangeAt = now();
            if (playWord) lastPlayAt = now();
            if (profileStep) {
              lastProfileAt = now();
              // (the app's command ran next to Handry's job, which goes on: the bar says so)
              if (job && u.open && !named) onEvent({ type: 'talk', phase: 'note', text: T(`${profileWord?.name || ''}: komut yapıldı; ${APP.genitive} işi sürüyor.`, `${profileWord?.name || ''}: done; ${APP_NAME}'s job goes on.`) });
            }
            remember(text, 'DO', out.text || '');
            return finish('fast');
          }
        } else {
          lat.lane = 'fast';
          lastExchangeAt = now();
          if (playWord) lastPlayAt = now();
          if (profileStep) lastProfileAt = now();
          const done = await startWork({ text, source: u.source, voice, fast: true, decision: g.decision, opts, onEvent, lat, quiet: playWord || profileStep });
          if (playWord) lastPlayAt = now();
          if (profileStep) lastProfileAt = now();
          note(T(`hızlı yol "${clip(text, 60)}" komutunu yaptı${done?.text ? `: ${clip(done.text, 80)}` : ''}`, `the fast path did "${clip(text, 60)}"${done?.text ? `: ${clip(done.text, 80)}` : ''}`));
          remember(text, 'DO', done?.text || '');
          return finish('fast', { jobId: done?.jobId });
        }
      }
    }

    /** What is on the screen now (full: the front window's controls too), at most 250 ms of waiting. */
    const contextNow = (full, more = {}) => Promise.race([Promise.resolve().then(() => context({ full, ...more })).catch(() => ({})), new Promise(r => setTimeout(() => r({}), 250))]);
    /**
     * The message for the talker or the pilot: how it came, the screen (the full block when fresh), the job,
     * a dialog, what happened while it was quiet (consume: false leaves those for the next message), memory lines.
     */
    const compose = (ctx, { full, consume = true, mem = explicit, extra = [], forPilot = false, pointerText = '', pictureText = '' }) => {
      const screenFull = full && ctx.screenFull && screenFresh(ctx) ? clip(ctx.screenFull.replace(/\n/g, '\u0001'), 1800).replace(/\u0001/g, '\n') : '';
      const recently = now() - lastExchangeAt < voiceSettings().conversationSec * 1000;
      const why = named ? T(`${APP_NAME} adı geçti`, `${APP_NAME}'s name was said`)
        : recently ? T('az önce konuşuyordunuz', 'you were just talking') : T(`${APP_NAME} adı geçmedi`, `${APP_NAME}'s name was not said`);
      let how = T('çubuğa yazıldı', 'typed in the bar');
      if (u.source === 'voice') how = u.open ? T(`sürekli dinlerken duyuldu (${why})`, `heard while listening all the time (${why})`) : T('uyandırma sözüyle ya da bas-konuşla söylendi', 'said after the wake word or with push to talk');
      const conf = u.confidence != null && u.confidence >= 0 ? T(`, tanıma güveni %${Math.round(u.confidence * 100)}`, `, recognition ${Math.round(u.confidence * 100)}% sure`) : '';
      const lines = [T(`[Nasıl geldi: ${how}${conf}]`, `[How it came: ${how}${conf}]`)];
      const same = forPilot ? pilotBlock(screenFull, ctx) : '';
      if (same) lines.push(same);
      else if (screenFull) {
        const sec = (Math.max(0, ctx.screenAgeMs) / 1000).toFixed(1);
        lines.push(fence(T(`[Ekranda şu an (${sec.replace('.', ',')} sn önce okundu):\n${screenFull}]`, `[Ekranda şu an / on screen now (read ${sec} s ago):\n${screenFull}]`), 'screen'));
      } else if (ctx.screen) lines.push(T(`[Ekranda: ${plain(ctx.screen)}]`, `[On screen: ${plain(ctx.screen)}]`));
      // (S16) where the mouse pointer is and what is under it; the front window's picture with this message
      if (pointerText) lines.push(pointerText);
      if (pictureText) lines.push(pictureText);
      // (S17) numbered candidates still on the screen (the user said something other than a number)
      if (forPilot && cands && sameApp(ctx.snap?.app, cands.app)) { try { lines.push(candidates.candidatesLine(cands.items)); } catch {} }
      lines.push(...jobLines());
      if (watching) lines.push(T(`[Bu söz iş sürerken duyuldu: kullanıcı büyük ihtimalle işi izliyor. İşle ilgili sözler ${APP.dative} söylenmiş sayılır (ADD / NEW / CANCEL ya da kısa cevap); odadaki ya da videodaki alakasız konuşma yine IGNORE]`,
        `[This was heard while the job runs: the user is most likely watching it. Words about the job are meant for ${APP_NAME} (ADD / NEW / CANCEL or a short answer); unrelated talk in the room or from a video is still IGNORE]`));
      // "Sormadan Yap" (read only here: only the app's menu turns it on)
      let askOff = false;
      try { askOff = Boolean(noAsk()); } catch {}
      // "Sadece göster" (read only here: the app's menu and the voice rule turn it on): nothing is done to the Mac, only shown
      if (showOnlyOn()) lines.push(showOnlyLine());
      if (forPilot && backgroundLine()) lines.push(backgroundLine());
      if (askOff) lines.push(T(`[Kullanıcı Sormadan Yap modunu açtı: para dışındaki işler için "emin misin", "silinsin mi" diye sorma, yap. Para (öde, satın al, sipariş, abone ol) yine ${APP.genitive} kendi penceresiyle sorulur.]`,
        `[The user turned on do-without-asking: for anything but money don't ask "are you sure", "should I delete it": do it. Money (pay, buy, order, subscribe) is still asked by ${APP_NAME}'s own dialog.]`));
      if (dialogOpen()) lines.push(T('[Bir onay penceresi açık ve kullanıcının cevabını bekliyor]', '[A confirmation dialog is open, waiting for the user]'));
      if (notes.length) {
        const quiet = (consume ? notes.splice(0) : notes.slice()).join(' · ');
        lines.push(T(`[Sen konuşmazken: ${quiet}]`, `[While you were quiet: ${quiet}]`));
      }
      lines.push(...extra);
      // what the memory and the earlier chats hold about this (only for explicit input: a few lines, found in milliseconds)
      if (remembered && mem) {
        let found = '';
        try { found = remembered(text) || ''; } catch {}
        if (found) lines.push(T(`[Hafızadan:\n${fence(found, 'memory')}]`, `[From memory:\n${fence(found, 'memory')}]`));
      }
      return { screenFull, message: `${lines.join('\n')}\n${voice ? T('Duyulan', 'Heard') : T('Yazılan', 'Typed')}: "${text}"` };
    };

    // ------------------------------------------------------------------------------------------------------
    // The pilot (S14, core/pilot.js): one warm session that talks and does things itself
    if (pilotOn) {
      // Cold unnamed speech: the talker keeps the door (strict, as today). Only what it doesn't IGNORE goes on, and
      // its own words aren't used: the room's talk never reaches the pilot's session (kept on disk), and Sonnet
      // turns aren't spent on it.
      if (u.open && !explicit) {
        if (!usable.ok) return finish('ignore');
        let door = null;
        try { door = await talker.reply(compose(await contextNow(false), { full: false, consume: false, mem: false }).message, { strict }); } catch { door = null; }
        if (!door?.kind || door.kind === 'IGNORE') return finish('ignore');
      }
      const out = await pilotPath({ u, id, t0, text, said, voice, opts, onEvent, lat, calledFirst, explicit, finish, show: (kind, t) => onEvent({ type: 'talk', phase: 'end', kind, text: t, model: modelName(pilot.model) }), contextNow, compose });
      if (out) return out;
      // the pilot couldn't answer: today's talker for this one (with today's full judgment next to it)
      if (!usable.ok) return fallback(usable.reason);
      guess = explicit && !job && !lastJob?.asking && u.fast !== false && guessFast ? guessFast(text).catch(() => null) : null;
    }

    // ACT (the talker does one to three plain steps on the screen itself, core/act.js): only for what was typed or
    // said to Handry on purpose (the name, or in conversation), with nothing running, and only with a read of the
    // screen at most 5 s old. The full screen block goes with every explicit utterance (also while a job runs, so
    // "ekranda ne var" is answered from it); cold unnamed speech gets only the one-line summary.
    const actOn = Boolean(startActs) && (talker.act ?? talkerSettings().act) !== false && explicit && !job && !lastJob?.asking && u.fast !== false && !u.marks;
    const ctx = await contextNow(explicit);
    const { screenFull, message } = compose(ctx, { full: explicit });

    // Heard while listening all the time without the name ("explicit" only because Handry spoke a moment
    // ago): the talker decides whether it was a follow-up, so "kapat şunu" said to someone in the room
    // doesn't go straight to the fast path. Its judgment is still asked now, for a DO.
    const raceFast = !u.open || named;
    // what is said as it streams: the old way every spoken form; now only SAY (a WORK line waits for a long job)
    const streamed = k => (loud() ? ['SAY', 'WORK', 'ADD', 'NEW', 'CANCEL'] : ['SAY']).includes(k);
    // a job the talker started: the old way its line was said already (acked); now it is the line for a long wait
    // size: the talker's SIZE line (small: Haiku first, core/runner.js); missing means big
    const waiting = (line, answer) => ({ ...(loud() ? { acked: Boolean(line), answer } : { waitLine: line || '', answer }), size: reply.size || 'big' });
    let lane = null;                      // who took it: 'fast' (the fast path's judgment came first) or 'talker'
    let lanePromise = null;
    let kind = null;
    let stream = null;
    let shown = '';
    const sentAt = now();
    if (guess && raceFast && !job) {
      guess.then(g => {
        if (lane || !g?.fast) return;
        lane = 'fast';
        lat.lane = 'fast';
        lastExchangeAt = now();
        lanePromise = startWork({ text, source: u.source, voice, fast: true, decision: g.decision, opts, onEvent, lat });
      });
    }
    let reply;
    try {
      reply = await talker.reply(message, {
        strict,
        onKind: k => {
          stamp(lat, 'tagMs');
          kind = k;
          if (lane) return;
          lane = 'talker';
          lat.lane = 'talker';
          if (voice && streamed(k)) stream = talkStream(id);
        },
        onSpeech: delta => {
          if (lane !== 'talker') return;
          stamp(lat, 'firstWordMs');
          shown += delta;
          stream?.push(delta);
          onEvent({ type: 'talk', phase: 'reply', kind, delta });
        }
      });
    } catch (err) {
      stream?.end();
      if (lane === 'fast') { const done = await lanePromise; return finish('fast', { jobId: done?.jobId }); }
      if (!kind) return fallback(clip(err.message, 80));
      reply = { kind, say: shown, task: '', command: '' };
    }
    // Typed or called by name and the talker still said IGNORE (a fresh session that saw the same question in
    // its summary of earlier talk does that now and then): asked once more, told that it must answer.
    if (reply?.kind === 'IGNORE' && lane !== 'fast' && (!u.open || calledFirst)) {
      try {
        const again = await talker.reply(`${message}\n${T('[Bu söz sana söylendi ve şimdi söylendi; IGNORE olmaz. Daha önce sorulmuş olsa da yeniden cevap ver.]', '[This was said to you, just now; IGNORE is not an answer. Answer it again even if it was asked before.]')}`, {
          strict: false,
          onKind: k => { kind = k; lane = 'talker'; lat.lane = 'talker'; if (voice && streamed(k)) stream = talkStream(id); },
          onSpeech: delta => { stamp(lat, 'firstWordMs'); shown += delta; stream?.push(delta); onEvent({ type: 'talk', phase: 'reply', kind, delta }); }
        });
        stream?.end();
        if (again?.kind && again.kind !== 'IGNORE') reply = again;
      } catch {}
    }
    // a lasting fact about the user the talker noticed
    if (reply.note && memorize && reply.kind !== 'IGNORE') { try { memorize(reply.note); } catch {} }
    lat.talkerFirstMs = reply.firstMs ?? null;
    lat.talkerMs = now() - sentAt;
    stream?.end();

    if (lane === 'fast') {
      // the talker's words aren't used; it hears what happened with the next message
      note(T(`hızlı yol "${clip(text, 60)}" komutunu yaptı`, `the fast path did "${clip(text, 60)}"`));
      const done = await lanePromise;
      remember(text, 'DO', done?.text || '');
      return finish('fast', { jobId: done?.jobId });
    }

    kind = reply.kind || 'IGNORE';
    // ACT runs only when its lines read cleanly and the screen block was in this message; otherwise it is WORK with
    // the user's own words (never half a run)
    let acts = null;
    if (kind === 'ACT') {
      const actLines = [...(isActLine(reply.label) ? [reply.label] : []), ...(reply.acts || [])];
      acts = actOn && screenFull && !job && !dialogOpen() ? parseActs(actLines) : null;
      // a block with only the visible windows (no controls of the front window read, core/screen.js read: false)
      // is told to the talker but isn't enough to click or type on; showing, a note box and opening an app are
      if (acts && ctx.screenRead === false && !acts.every(a => VISIBLE_ONLY_OPS.has(a.op))) acts = null;
      // (one to three plain steps by the talker's own judgment: a small job for the worker, Haiku first)
      if (!acts) { kind = 'WORK'; reply = { ...reply, kind, task: '', size: reply.size || 'small' }; }
    }
    if (kind === 'IGNORE') {
      if (!u.open || calledFirst) {
        // explicit input is never dropped silently
        const line = T('Bunu tam anlayamadım, bir daha söyler misin?', "I didn't quite get that, could you say it again?");
        show('SAY', line);
        if (voice) speaker?.say(line, { tag: id });
        return finish('unclear');
      }
      // said inside the conversation: a quiet sign that it was heard (S16)
      if (explicit) ignoreSign(onEvent);
      return finish('ignore');
    }
    lastExchangeAt = now();
    const spoken = reply.say || shown;
    if (spoken) show(kind, spoken);

    switch (kind) {
      case 'SAY': {
        remember(text, 'SAY', spoken);
        recordTalk({ text, answer: spoken, source: u.source, via: 'talk', ms: now() - t0, model: talker.model });
        // a DO line after the spoken words ("Tamam, ben oynarım.\n\nDO: sağ tuşuna bas"): that command, as the DO
        // case runs one (the fast path; next to a running job), only for input said to Handry on purpose
        const after = String(reply.doAfter || '').trim();
        if (after && explicit) {
          const done = job
            ? await queueOrSide(after, '', { u, voice, opts, onEvent, lat })
            : await startWork({ text, command: after, source: u.source, voice, fast: true, opts, onEvent, lat });
          return finish('say', { text: spoken, jobId: done?.jobId });
        }
        return finish('say', { text: spoken });
      }
      case 'DO': {
        // The user's own words go to the fast path when it can do them. Otherwise the talker's DO line: it mends
        // a misheard command ("Sissifulle" → "sesi fulle") and fills in "onu" / "bir öncekini" from the
        // conversation ("onu kapat" → "Spotify'ı kapat"). The chat keeps the user's words either way.
        const own = String(reply.command || '').trim();
        remember(text, 'DO', own);
        const g = guess ? await Promise.race([guess, new Promise(r => setTimeout(() => r(null), 1500))]) : null;
        const first = g?.decision?.steps?.[0]?.decision || g?.decision;
        const leans = REFERS.test(text) || ['reply', 'chat'].includes(first?.intent) || (first?.route === 'needs_brain' && first?.intent === 'do_now');
        const command = own && fold(own) !== said && !g?.fast && (leans || !guess) ? own : '';
        if (job) {
          const done = await queueOrSide(command || text, '', { u, voice, opts, onEvent, lat, decision: command ? undefined : g?.decision });
          return finish('do', { jobId: done?.jobId });
        }
        const done = await startWork({ text, command, source: u.source, voice, fast: true, decision: command ? undefined : g?.decision, opts, onEvent, lat });
        return finish('do', { jobId: done?.jobId });
      }
      case 'ACT': {
        remember(text, 'ACT', reply.label || '');
        lat.lane = 'act';
        const done = await startWork({ text, acts, source: u.source, voice, fast: false, opts, onEvent, lat });
        if (done?.act) recordTalk({ text, answer: done.text, source: u.source, via: 'act', ms: now() - t0 });
        note(T(`hızlı beyin "${clip(text, 60)}" için: ${clip(done?.text || done?.message || '', 100)}`, `the fast brain, for "${clip(text, 60)}": ${clip(done?.text || done?.message || '', 100)}`));
        return finish('act', { jobId: done?.jobId });
      }
      case 'WORK': {
        remember(text, 'WORK', spoken);
        const taskNote = reply.task && fold(reply.task) !== said ? T(`[${APP.genitive} konuşan yanı bunu şöyle anladı: ${reply.task}]`, `[${APP_NAME}'s talking side understood this as: ${reply.task}]`) : '';
        if (job) {
          const done = await queue(text, reply.task, { u, voice, opts, onEvent, answer: reply.answer });
          return finish('add', { jobId: done?.jobId });
        }
        // the reply to a question the job asked goes to the worker as it is (not to the fast path)
        const answering = Boolean(lastJob?.asking);
        const g = guess && !answering ? await Promise.race([guess, new Promise(r => setTimeout(() => r(null), 1500))]) : null;
        const done = await startWork({ text, note: taskNote, source: u.source, voice, fast: !answering, decision: g?.decision, opts, onEvent, lat, ...waiting(spoken, reply.answer) });
        return finish('work', { jobId: done?.jobId });
      }
      case 'ADD': {
        remember(text, 'ADD', spoken);
        if (!job) {
          const done = await startWork({ text, note: reply.task ? T(`[Ek olarak istendi: ${reply.task}]`, `[Asked as an addition: ${reply.task}]`) : '', source: u.source, voice, opts, onEvent, lat, ...waiting(spoken, reply.answer) });
          return finish('work', { jobId: done?.jobId });
        }
        const done = await queue(text, reply.task, { u, voice, opts, onEvent, answer: reply.answer });
        return finish('add', { jobId: done?.jobId });
      }
      case 'NEW': {
        remember(text, 'NEW', spoken);
        if (job) {
          const old = job;
          cancelJob({ silent: true });
          await old.finished;
        }
        const done = await startWork({ text, note: reply.task ? T(`[Kullanıcı önceki işi bıraktırdı; yerine bu: ${reply.task}]`, `[The user dropped the job before; this instead: ${reply.task}]`) : '', source: u.source, voice, opts, onEvent, lat, ...waiting(spoken, reply.answer) });
        return finish('new', { jobId: done?.jobId });
      }
      case 'CANCEL': {
        remember(text, 'CANCEL', spoken);
        cancelJob();
        return finish('cancel', { text: spoken });
      }
      default:
        return finish('ignore');
    }
  }

  /** The fast path alone, next to a running job (or the pilot's turn): the done event, or null when it can't. */
  /**
   * (S17) A number chose one of the numbered candidates: its #id is clicked on the fast path (press_named, no model,
   * quiet on success), the marks go. → the finish() event, or null when the candidates are stale (another app in
   * front, or a read since renumbered them): then the utterance goes on as usual (the pilot gets the candidates line).
   */
  async function chooseCandidate({ u, text, voice, opts, onEvent, lat, cands, pick, finish }) {
    const ctx = await Promise.race([Promise.resolve().then(() => context({ full: false })).catch(() => ({})), new Promise(r => setTimeout(() => r({}), 250))]);
    if (!sameApp(ctx?.snap?.app, cands.app)) return null;
    let there = false;
    try { there = candidates.stillThere ? candidates.stillThere(pick) : true; } catch { there = false; }
    if (!there) return null;
    try { candidates.clearCandidates?.(); } catch {}
    const decision = { steps: [{ text, decision: { route: 'press_named', confidence: 1, intent: 'do_now', answers: {}, args: { target: `#${pick.id}` }, ms: 0, local: true, certain: true } }], fast: true, single: true };
    // (what the brain gets if the click fails on the fast path: the candidate by its name, not the bare number)
    const command = T(`"${pick.name}" öğesine tıkla (#${pick.id})`, `Click "${pick.name}" (#${pick.id})`);
    lat.lane = 'fast';
    lastExchangeAt = now();
    pilotAskedAt = 0;
    note(T(`kullanıcı ${pick.n}. adayı seçti: "${clip(pick.name, 60)}"`, `the user chose candidate ${pick.n}: "${clip(pick.name, 60)}"`));
    if (job || pilotTurn) {
      const out = await trySide(command, { u, voice, onEvent, lat, decision });
      if (out) { remember(text, 'DO', out.text || ''); return finish('fast'); }
      return null;
    }
    const done = await startWork({ text, command, source: u.source, voice, fast: true, decision, opts: { ...opts, fast: true }, onEvent, lat, quiet: true });
    remember(text, 'DO', done?.text || '');
    return finish('fast', { jobId: done?.jobId });
  }

  async function trySide(text, { u, voice, onEvent, lat, decision }) {
    if (!sideFast) return null;
    const routes = [];
    const out = await sideFast(text, { decision, onEvent: ev => { if (ev.type === 'route') routes.push(ev.route, ...(ev.routes || [])); onEvent({ ...ev, side: true }); } }).catch(() => ({ handled: false }));
    if (!out.handled) return null;
    if (routes.some(r => PLAY_ROUTES.has(r))) lastPlayAt = now();
    if (lat) stamp(lat, 'jobMs');
    // (the fast path alone writes no end for the island at the notch; the running job keeps its own look)
    if (!job && !pilotTurn) setActivity(out.failed ? 'error' : 'done');
    onEvent({ type: 'talk', phase: 'end', kind: 'DO', text: out.text });
    // (said only when it is the information asked for; memory only when it lists or searches)
    const tells = loud() || out.answer || out.failed || routes.some(r => ANSWERS.has(r) && (r !== 'memory' || ASKS.test(text)));
    if (voice && tells) speaker?.say(firstSentences(out.text), { tag: lat?.id });
    recordTalk({ text, answer: out.text, source: u.source, via: 'fast' });
    note(T(`hızlı yol iş sürerken "${clip(text, 60)}" komutunu yaptı`, `the fast path did "${clip(text, 60)}" while the job ran`));
    return { type: 'done', text: out.text };
  }

  /**
   * While a job runs: a simple command runs on the fast path next to it; anything else goes into the job when its
   * brain takes input (deliver: false for the pen, recipes, "yeni sohbet"), else waits for the job.
   */
  async function queueOrSide(text, task, { u, voice, opts, onEvent, lat, decision, deliver = true }) {
    const side = await trySide(text, { u, voice, onEvent, lat, decision });
    if (side) return side;
    if (deliver && job?.input) {
      const added = addToJob(text, task, { u, voice, opts, onEvent });
      if (added) return added;
    }
    const line = T('Şu anki iş bitince bunu da yaparım.', "I'll do that too when this job is done.");
    onEvent({ type: 'talk', phase: 'end', kind: 'ADD', text: line });
    if (voice) speaker?.say(line, { tag: lat?.id });
    return queue(text, task, { u, voice, opts, onEvent });
  }

  function queue(text, task, { u, voice, opts, onEvent, answer = null }) {
    if (!job) return startWork({ text, note: task ? T(`[Ek olarak istendi: ${task}]`, `[Asked as an addition: ${task}]`) : '', source: u.source, voice, opts, onEvent, answer });
    const added = addToJob(text, task, { u, voice, opts, onEvent, answer });
    if (added) return added;
    return new Promise(resolve => job.queue.push({ text, task, source: u.source, voice, opts, onEvent, answer, resolve }));
  }

  /**
   * Into the running job, now (S15; the user in a chess game: "iş yaparken beni dinlemiyor"): its brain gets the
   * words at its next tool boundary. Resolves at once with a quiet result (a line in the bar, nothing said); null
   * when the job's brain takes no input. Taken in: done. Not taken before the job ended: runs once after it, as the
   * old queue did (startWork's end).
   */
  function addToJob(text, task, { u, voice, opts, onEvent, answer = null }) {
    const into = job;
    if (!into?.input) return null;
    const understood = task && fold(task) !== fold(text) ? T(` (${APP.genitive} konuşan yanı şöyle anladı: ${task})`, ` (${APP_NAME}'s talking side understood: ${task})`) : '';
    const message = T(`[Kullanıcı iş sürerken ekledi: "${text}"${understood}. Bunu şu anki işe kat; işi baştan başlatma.]`,
      `[The user added this while the job runs: "${text}"${understood}. Fold it into the current job; don't start it over.]`);
    let r = null;
    try { r = into.input(message); } catch { r = null; }
    if (!r?.ok) return null;
    const a = { text, taken: null, entry: { text, task, source: u.source, voice, opts, onEvent, answer, resolve: () => {} } };
    into.adds.push(a);
    Promise.resolve(r.taken).then(v => { a.taken = v === true; }, () => { a.taken = false; });
    const line = T('İşe ekledim.', 'Added to the job.');
    onEvent({ type: 'talk', phase: 'end', kind: 'ADD', text: line });
    return Promise.resolve({ type: 'done', text: line, added: true, quiet: true, jobId: into.id });
  }

  // ---------------------------------------------------------------------------------------------------------

  return {
    handle,
    /** Lets go of the loop's announcements (tests make many talks in one process). */
    dispose: () => offLoop(),
    /**
     * Live words while Handry talks (voice mode): the user speaking over it stops it at once ("dur", or a
     * few words that aren't Handry's own). The finished phrase comes to handle() as usual.
     */
    partial(text) {
      if (!speaker?.speaking()) return { hushed: false };
      const stop = talksOver(text, speaker.recent(ECHO_MS));
      if (stop) { speaker.hush(); lastExchangeAt = now(); }
      return { hushed: stop };
    },
    /**
     * The user is still talking (live words: voice mode, push to talk, after the wake word) or typing in the bar: what
     * the turn will wait for is got ready on this Mac (core/prepare.js). open: heard while listening all the time.
     * The words only decide how much, here and now: never kept, logged or sent on. The room's talk (open, no name, no
     * conversation going, or Handry's own voice in the microphone) gets a read of the screen's names and nothing else.
     */
    prepare({ text = '', open = false, brainId } = {}) {
      if (!preparing) return { on: false };
      const t = now();
      const meant = !open || (!speaker?.speaking() && (NAMED.test(text) || t - lastExchangeAt < voiceSettings().conversationSec * 1000
        || Boolean(lastJob?.asking) || t - pilotAskedAt < PILOT_ASKED_MS));
      // (no pilot: today's talker takes names only)
      const hot = meant && pilotFits({ brainId });
      return preparing.sign({ hot, picture: () => picturedWords(text) });
    },
    hush: () => speaker?.hush() || false,
    /** GET /api/talk/instant: the instant words of the app in front now ([] unless voice mode, no card, a profile). */
    async instantList() {
      if (!instant) return { words: [], reason: 'off' };
      const cur = await instant.current();
      return { app: cur.app || null, words: cur.words.map(w => ({ phrase: w.phrase, commandId: w.commandId })), reason: cur.reason || null };
    },
    /**
     * POST /api/talk/instant { phrase, heardAt, wordAt, utteranceAt, confidence, alone }: the app heard an instant
     * word in the live words. Checked again (on, voice mode, no card, listed for the app in front), at most 3 a
     * second; Handry's own voice: its own word is an echo, a hush word over it hushes it (as today) and the app's
     * command doesn't run; a loop's stop word while a loop runs is the loop's (the final stops it as today). A
     * running job is never cancelled. Then the profile's command, quietly, with backMs (how long ago the user
     * began saying it); the final with instantDone is dropped. Recorded: latency lane and route kind "instant".
     */
    async instant(b = {}) {
      const t0 = now();
      const refuse = reason => ({ ok: false, ran: false, reason });
      if (!instant) return refuse('off');
      const phrase = String(b.phrase || '').trim();
      if (!phrase) return refuse('empty');
      const cur = await instant.current();
      if (!cur.words.length) return refuse(cur.reason || 'none');
      const entry = findPhrase(phrase, cur.words);
      if (!entry) return refuse('not_listed');
      const said = fold(phrase);
      const heardAt = Number(b.heardAt) || 0;
      const wordAt = Number(b.wordAt) || t0;
      if (speaker) {
        // Handry's voice over the word (the same overlap rule as handle()'s echo check)
        const overlapped = speaker.speaking() || (heardAt && heardAt < speaker.lastSpokeAt() + 700);
        if (overlapped) {
          const own = ownTest(speaker.recent(ECHO_MS));
          if (own.size && said.split(' ').every(own.mine)) return refuse('echo');
          if (HUSH.test(said) || said.split(' ').some(w => HUSH_WORD.test(w))) {
            if (speaker.speaking()) speaker.hush();
            lastExchangeAt = now();
            return refuse('hush');
          }
        }
      }
      if (looping() && (HUSH.test(said) || LOOP_STOP.test(said) || CANCEL_JOB.test(said))) return refuse('loop');
      if (!instant.allow()) return refuse('rate');
      const backMs = backMsFor({ heardAt, wordAt, now: t0, alone: b.alone !== false });
      instant.accept(b.utteranceAt, entry.phrase);
      const lat = { id: `i${++seq}`, at: t0, t0, source: 'voice', open: true, lane: 'instant', path: 'instant', heardMs: Math.max(0, t0 - wordAt), backMs, duringJob: Boolean(job || pilotTurn) };
      latencies.push(lat);
      while (latencies.length > 100) latencies.shift();
      let out;
      try {
        out = await instant.run(entry, { backMs });
      } catch (err) {
        out = { ok: false, error: err.message };
      }
      const ok = Boolean(out && out.ok !== false && !out.error);
      // didn't run: the final goes the usual way
      if (!ok) instant.forget(b.utteranceAt);
      // ran: the editing window opens (or goes on); the talker / the pilot hear about it with the next message
      else { lastProfileAt = now(); if (out.text) note(T(`anında komut: ${clip(out.text, 80)}`, `instant command: ${clip(out.text, 80)}`)); }
      lat.kind = 'instant';
      lat.totalMs = lat.doneMs = now() - t0;
      if (routeLog) {
        try { routeLog({ t: t0, kind: 'instant', path: 'instant', ms: lat.totalMs, heardMs: lat.heardMs, open: true, named: false, explicit: null, strict: null, duringJob: lat.duringJob, conf: typeof b.confidence === 'number' && b.confidence >= 0 ? b.confidence : null, words: said.split(' ').length, source: 'voice' }); } catch {}
      }
      return { ok, ran: ok, commandId: entry.commandId, backMs, ms: lat.totalMs, ...(ok ? {} : { reason: 'failed' }) };
    },
    /**
     * The brake (core/brake.js) stopped something: sig { role: 'pilot' | 'worker', line, … } from an MCP process.
     * The pilot's running turn is interrupted (the session lives); the worker's job is halted (no STOP flag). One short
     * line to the user (the bar, and the voice when the turn was spoken). false: nothing of this talk's was running
     * (abortActive, when given, ends a run that isn't the talk's own: the window, a timer, the phone).
     */
    brake(sig = {}, { abortActive = null } = {}) {
      const line = String(sig.line || T('Takıldım; durdum.', 'I got stuck; I stopped.'));
      if (sig.role === 'pilot' && pilotTurn && !pilotTurn.stopped) {
        const pt = pilotTurn;
        try { pt.sinks.at(-1)({ type: 'talk', phase: 'note', text: line }); } catch {}
        if (pt.voice && !pt.silenced) speaker?.say(line);
        stopPilot();
        return true;
      }
      if (sig.role === 'worker' && job) {
        const j = job;
        try { j.send?.({ type: 'talk', phase: 'note', text: line }); } catch {}
        if (j.voice && !j.silenced) speaker?.say(line);
        cancelJob({ halt: true });
        return true;
      }
      if (sig.role === 'worker' && abortActive) {
        let ended = false;
        try { ended = abortActive() !== false; } catch { ended = false; }
        if (ended) { try { notice(line); } catch {} }
        return ended;
      }
      return false;
    },
    /** ⌥Esc / the Stop button: quiet, and the job's result isn't said. */
    stopped() { speaker?.hush(); stopLoop('stop_flag', { quiet: true }); if (job) job.silenced = true; stopPilot({ silent: true }); },
    /** A line the talker / the pilot hears with its next message (a new fact in the memory…). */
    // key (S16-C, the watcher): a line starting with it replaces the earlier one with the same key (its latest event)
    tell(line, key) {
      if (!String(line || '').trim()) return;
      if (key) for (let i = notes.length - 1; i >= 0; i--) if (notes[i].startsWith(key)) notes.splice(i, 1);
      note(String(line).trim());
    },
    state() {
      return {
        speaking: Boolean(speaker?.speaking()),
        job: job ? { id: job.id, text: job.text, seconds: secs(now() - job.startedAt), steps: job.steps.slice(-5), queued: job.queue.length } : null,
        asking: Boolean(lastJob?.asking && !job),
        pilotTurn: pilotTurn ? { id: pilotTurn.id, text: pilotTurn.text, seconds: secs(now() - pilotTurn.startedAt), steps: pilotTurn.steps.slice(-5), added: pilotTurn.added.length } : null,
        busy: Boolean(job || pilotTurn),
        loop: looping(),
        lastExchangeAt
      };
    },
    latency() {
      const recent = latencies.slice(-50).map(({ id, t0, ...rest }) => rest);
      const median = key => {
        const v = recent.map(l => l[key]).filter(x => typeof x === 'number').sort((a, b) => a - b);
        return v.length ? v[Math.floor(v.length / 2)] : null;
      };
      const byPath = {};
      for (const l of recent) if (l.path && typeof l.doneMs === 'number') (byPath[l.path] ||= []).push(l.doneMs);
      const paths = Object.fromEntries(Object.entries(byPath).map(([k, v]) => [k, { n: v.length, medianMs: v.sort((a, b) => a - b)[Math.floor(v.length / 2)] }]));
      return { recent, median: { heardMs: median('heardMs'), talkerFirstMs: median('talkerFirstMs'), tagMs: median('tagMs'), firstWordMs: median('firstWordMs'), firstToolMs: median('firstToolMs'), audioMs: median('audioMs'), jobMs: median('jobMs'), routeMs: median('routeMs'), doneMs: median('doneMs') }, paths };
    },
    /** The last exchanges, for a fresh talker session's first message. */
    seed({ max = 16 } = {}) {
      // what this server heard; after a restart, the current chat's last exchanges
      // the chats hold everything that was answered (with when); what this server heard is the fallback
      // (max: the pilot's new session takes 10, S16)
      let list = [];
      try { list = (recall() || []).slice(-max).map(h => `- ${h.when ? `(${h.when}) ` : ''}"${clip(h.said, 160)}"${h.reply ? ` → ${clip(h.reply, 200)}` : ''}`); } catch { list = []; }
      if (!list.length) list = history.slice(-max).map(h => `- "${h.said}" → ${h.kind}${h.reply ? `: ${h.reply}` : ''}`);
      if (!list.length) return '';
      return T(`[Önceki konuşmadan (${APP.genitive} özeti):\n${list.join('\n')}]`,
        `[From the conversation before (${APP_NAME}'s summary):\n${list.join('\n')}]`);
    }
  };
}
