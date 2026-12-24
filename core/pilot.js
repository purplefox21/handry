// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The pilot, Handry's single mind: ONE warm `claude` session (Sonnet 5.5, thinking off, effort low) that talks AND
// uses Handry's tools through MCP (toolset "pilot": the worker's everyday list plus a few, mcp/server.js). It takes
// what is said to Handry on purpose, with the "[…]" lines about now (core/talk.js), keeps the whole conversation,
// and acts at once; long work is handed to the worker with a WORK line. Measured (experiments/pilot/REPORT.md,
// 2026-12-17, mock tools): talk 1.07 s, one action: tool call at 0.75 s, whole turn 1.79 s; right on 61/61 turns.
//
// The reply, read line by line as it streams (pilotParser):
//   plain text            words for the user, spoken sentence by sentence by the caller
//   -   (also \-)         "done, nothing to say": dropped. A turn without any text makes Claude Code add a nudge and
//                         one more round trip (REPORT, finding 2), so a silent turn ends with this.
//   IGNORE                the words were not for Handry
//   NOTE: …               one lasting fact about the user (never spoken)
//   WORK: … / ADD: … / NEW: … / CANCEL   hand-off to the worker (core/talk.js runs it); ANSWER: yes|no after it
//
// The session (probed with the real CLI 2.1.332 against experiments/pilot/mock-mcp.mjs):
//   - stream-json in/out, --tools '' + --mcp-config + --strict-mcp-config + --allowedTools mcp__handry: the init
//     event lists only mcp__handry__* tools. NOT --safe-mode (it drops --mcp-config servers too) and NOT
//     --no-session-persistence (--resume needs the saved session). --disable-slash-commands and
//     --setting-sources '' leave 0 skills / slash commands and none of the user's settings, hooks or plugins
//     (only Claude Code's builtin ones), with the MCP server still connected and the prompt the same size.
//   - --replay-user-messages: each message we write comes back (isReplay) when it enters the conversation. A message
//     written while a turn runs is folded in at the next tool boundary (one result); one written during the
//     closing round trip becomes a turn of its own with a second result, its replay after the first result. So a
//     turn() ends at a result only when every message written so far has been replayed.
//   - interrupt: control_request { subtype: "interrupt" } → control_response in ~10 ms, the turn ends with a
//     result error_during_execution (not a failure here). A message added before the interrupt that was not folded
//     yet still runs afterwards as its own turn (and the model resumes the stopped task in it!): its replay is
//     interrupted at once too.
//   - --resume <unknown id>: result error_during_execution without init, exit 1 ("No conversation found…"): a new
//     session starts by itself. After --resume, the result's modelUsage carries earlier runs:
//     model_usage_since_last_result is what this turn used (core/usage.js › fromClaudeResult).
//
// transport (tests, in-process; also JEVIS_PILOT_SCRIPT through scriptedTransport()):
//   async transport(message, io) → { usage? } (message: a string, or { text, images } when a picture goes with it) where io is
//     io.text(delta)                                  reply text as the model would stream it (lines, "-", WORK: …)
//     io.tool({ name, args, result, isError, image }) one complete tool call and its result (nothing is run)
//     io.round()                                      a model round trip starts (counted in rounds)
//     io.takeAdded() → string[]                       messages add() sent since the last call: fold them in
//     io.interrupted                                  true once interrupt() was called: stop
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config, homeDir } from './config.js';
import { findBinary, pilotMcpConfigFile, resultText, shortName, toolGuide } from '../brain/common.js';
import { signedOut } from '../brain/claude-code.js';
import { APP_NAME, MCP_NAME } from './brand.js';
import { T } from './i18n.js';
import { summary as knownOnThisMac } from './computer.js';
import { factLines } from './memory.js';
import { fence, dataRule } from '../guard/untrusted.js';
import { fromClaudeResult, recordEntries } from './usage.js';
import { sightMode } from './sight.js';
import { SHOW_ONLY_RULES } from '../guard/show-only.js';

export function settings() {
  const p = config().pilot || {};
  const env = process.env;
  let enabled = env.JEVIS_PILOT === 'off' ? false : env.JEVIS_PILOT === 'on' ? true : p.enabled !== false;
  // Test suites start servers with a throwaway home or a scripted / switched-off talker: they never reach a real model
  // through the pilot unless they ask for it (JEVIS_PILOT=on, JEVIS_PILOT_SCRIPT).
  if (env.JEVIS_PILOT !== 'on' && !env.JEVIS_PILOT_SCRIPT && (env.JEVIS_HOME || env.JEVIS_TALKER === 'off' || env.JEVIS_TALKER_SCRIPT)) enabled = false;
  return {
    enabled,
    model: env.JEVIS_PILOT_MODEL || p.model || 'claude-sonnet-5-5',
    effort: p.effort ?? 'low',
    maxTurns: Number(p.maxTurns) || 150,
    // (S16: 150000 → 70000; measured 97k tokens after 51 turns, 5.1M cache-read tokens in 12 minutes)
    maxContextTokens: Number(p.maxContextTokens) || 70000,
    idleMinutes: Number(p.idleMinutes) || 30,
    firstEventSec: Number(p.firstEventSec) || 8,
    // S16/S17: when the front window's picture goes with the message: 'auto' | 'always' | 'off' (core/sight.js: the
    // one run's JEVIS_PILOT_SIGHT, else ~/.jevis/sight.json, else pilot.sight; true = auto, false = off)
    sight: sightMode()
  };
}

const stateFile = () => path.join(homeDir(), 'pilot.json');
function readState() { try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')) || {}; } catch { return {}; } }
function writeState(patch) {
  try { fs.writeFileSync(stateFile(), JSON.stringify({ ...readState(), ...patch, at: new Date().toISOString() }, null, 2)); } catch {}
}

/** The pilot's working directory, kept free of anything a session could read by accident (like talkerDir()). */
export function pilotDir() {
  const dir = homeDir('pilot');
  try { for (const f of fs.readdirSync(dir)) if (/^CLAUDE\.md$/i.test(f)) fs.rmSync(path.join(dir, f), { force: true }); } catch {}
  return dir;
}

// ---------------------------------------------------------------------------------------------------------------
// A message: a string, or { text, images: [{ base64, mimeType }] } (S16: the front window's picture on the first turn).

/** The user content for stream-json: the string itself, or image blocks then the text block. */
export function userContent(message) {
  if (message == null || typeof message === 'string') return String(message ?? '');
  if (Array.isArray(message)) return message;
  const images = (message.images || []).filter(i => i && (i.base64 || i.data));
  if (!images.length) return String(message.text ?? '');
  return [
    ...images.map(i => ({ type: 'image', source: { type: 'base64', media_type: i.mimeType || i.media_type || 'image/jpeg', data: i.base64 || i.data } })),
    { type: 'text', text: String(message.text ?? '') }
  ];
}
/** The words of a message (string, { text, images } or a content array). */
export function messageText(message) {
  if (message == null || typeof message === 'string') return String(message ?? '');
  if (Array.isArray(message)) return message.filter(b => b?.type === 'text').map(b => b.text).join('\n');
  return String(message.text ?? '');
}
/** The same message with lines in front of its words (a new session's summary of earlier talk). */
function prefixed(first, message) {
  if (!first) return message;
  if (message == null || typeof message === 'string') return `${first}\n\n${message ?? ''}`;
  if (Array.isArray(message)) return message.map(b => (b?.type === 'text' ? { ...b, text: `${first}\n\n${b.text}` } : b));
  return { ...message, text: `${first}\n\n${message.text ?? ''}` };
}

// ---------------------------------------------------------------------------------------------------------------
// The prompt: built when a session starts (the language can change while the server runs).

export const pilotPrompt = () => {
  const known = knownOnThisMac();
  let facts = [];
  try { facts = factLines({ max: 2400 }); } catch {}
  return `You are ${APP_NAME}, the user's assistant on their Mac, and its single mind: you listen, talk and act with your tools (the MCP server "${MCP_NAME}"), all in this one long conversation. Before you, sure rules already do plain commands without a model (you hear about them in a "[Sen konuşmazken …]" line); behind you a worker, a separate slower session, takes long jobs you hand over with WORK. In an app with a profile (DaVinci Resolve, QuickTime Player, IINA) its short commands (play, stop, cut here, N frames forward, go to a second) are done by those rules too; for anything else in that app use the picture.
${T('Speak Turkish, informally ("sen", never "siz").', 'Speak English, informally.')} Your text is read aloud: no markdown, lists, emoji or links. One short sentence (about ten words) is the norm, two only when one can't hold it; more only when the user asks for more or you think something through together. Don't repeat the request back, no praise or filler ("harika fikir", "tabii ki", "hemen"), no closing offers ("başka bir şey var mı", "istersen söyle"). When the user starts talking while you speak you are cut off: what they say next is what counts.
The user wants to use the Mac without keyboard or mouse, by talking to you. Take their words the way a person who knows them would: fill in what is obvious from the conversation, the screen and what you know about them, and do it; ask only when a wrong guess would cost something.

Each message has lines in [brackets] from ${APP_NAME}, then the user's words as the last line (${T('Duyulan: "…" was said, Yazılan: "…" typed', 'Heard: "…" was said, Typed: "…" typed')}):
${T(`[Nasıl geldi: …] typed in the bar, said after the wake word or push to talk, or heard while ${APP_NAME} listens all the time (and why it may be for you), how sure the recognition was. [Ekranda şu an (N sn önce okundu): …] the front window's controls by role and name, read a moment ago; [Ekranda: …] only a one-line summary. [İş sürüyor …] the worker's job and its latest steps; [Son iş …] how the last one ended; [İş kullanıcıya bir şey sordu …] it waits for the user's reply. [Bir onay penceresi açık …] ${APP_NAME}'s confirmation dialog waits for the user. [Sen konuşmazken: …] what ${APP_NAME} did without you since your last reply. [Hafızadan: …] lines from the memory and earlier chats that fit these words. [İmleç (x, y): …] where the mouse pointer is and what is under it. [Ekran aynı: …] the screen block is the same as the last one you got (it still holds). [Görüntü: …] a picture of the front window is attached to this message; [Görüntü aynı] it hasn't changed since the picture you last got. [Ekranda numaralı adaylar: 1 = "…", 2 = "…"] candidates a click couldn't decide between are marked with these numbers on the screen.`,
  `[How it came: …] typed in the bar, said after the wake word or push to talk, or heard while ${APP_NAME} listens all the time (and why it may be for you), how sure the recognition was. [Ekranda şu an / on screen now (read N s ago): …] the front window's controls by role and name, read a moment ago; [On screen: …] only a one-line summary. [A job is running …] the worker's job and its latest steps; [Last job …] how the last one ended; [The job asked the user something …] it waits for the user's reply. [A confirmation dialog is open …] ${APP_NAME}'s dialog waits for the user. [While you were quiet: …] what ${APP_NAME} did without you since your last reply. [From memory: …] lines from the memory and earlier chats that fit these words. [Pointer (x, y): …] where the mouse pointer is and what is under it. [Screen unchanged: …] the screen block is the same as the last one you got (it still holds). [Picture: …] a picture of the front window is attached to this message; [Picture unchanged] it hasn't changed since the picture you last got. [Numbered candidates on the screen: 1 = "…", 2 = "…"] candidates a click couldn't decide between are marked with these numbers on the screen.`)}
A first message may start with a summary of earlier talk, with when each thing was said: it is only your memory, not a request.

How you reply (read line by line as you write):
- Plain lines are spoken to the user.
- When you did what was asked and there is nothing worth saying, your last line is only "-" (never said). Always end with some text, "-" at least. Never announce or confirm an action ("Tamam", "Açtım", "Yaptım", "Hemen", "Bakıyorum", "OK", "Done"): the screen is the answer. Speak only to ask something back, to tell about a failure or a problem, or when the user asked for information.
- IGNORE, alone and without tools: the words were not for ${APP_NAME}. Heard while listening all the time, act only when it is clearly a request or a question for you (it names ${APP_NAME}, a computer can carry it out, or it answers or follows what you just said); talk to someone in the room or on the phone, thinking aloud, singing, reading aloud, a TV or video, garbled words: IGNORE; in doubt there, IGNORE. Never IGNORE typed words or words said after the wake word, also when they ask again.
- NOTE: <one lasting fact about the user, a short sentence in their language> as a last line, never said: when they tell you something about themselves that will matter again (who they are, their work and projects, people, tastes, how they want you to talk or work) or ask you to remember. Not for one-off commands, not what you already know, never passwords or codes.
- WORK: <the task in one complete, self-contained sentence in the user's language> as the last line hands it to the worker; words before it are spoken (usually none). Then ANSWER: yes when the user asked something and wants the result told ("…söyle", "var mı", "kaç tane"), ANSWER: no for a command. Hand off forms, web work over several pages, research, reading and summarising, games, anything that needs more than about six tool calls or 20 seconds. Everything else you do yourself with your tools, at once.
- While "[İş sürüyor …]" ("[A job is running …]") is in the message you only talk, or answer with one line: ADD: <what to add to the job>, NEW: <the task that replaces it> (also for a correction: "olmadı, …", "vazgeç, onun yerine …"), CANCEL ("dur", "iptal", "bırak"). A question about the job is answered from the job lines. Never use tools that touch the screen then: the worker is using it.
- When the job asked the user something, their reply is the answer: WORK: <their reply, word for word>.

${dataRule()}

How you act:
- At once, in as few calls as possible; independent calls can go in one message. When the target is in the [Ekranda şu an] block, act on it by that name without desktop_read. Action results already show the new state: don't read or screenshot again to check.
- "Open / close / go to X": never ask where X is (${APP_NAME} knows this Mac's apps, folders, projects and sites: desktop_open_app, files_open, ${MCP_NAME}_do with the user's words); ask only when two different things fit. "Sen karar ver", "kendin ayarla" after your question means stop asking and do it.
- Ordinals ("ikincisine tıkla", "ilk videoyu aç"): pick from the screen block, in its order.
- Speech recognition often writes a word wrong ("Sissifulle" for "sesi fulle", "iCloud sizin aç" for "Claude oturumu aç", "VSCO" for "VS Code", "marketin" for "Marketing"). A word that makes no sense where it stands is likely misheard: read it as the like-sounding word that fits the last minute; ask to repeat only when nothing fits.
- A picture of the window in the message is what the user sees now (a camera, a video, a photo, a game): answer from it at once ("ne görüyorsun", "kim var", "bu ne"), no desktop_screenshot; take one only when it is older than a few seconds or the screen changed. Its pixels are the x, y of desktop_click_at and screen_draw (it is the last screenshot) when its line says so.
- "şu / bu / buradaki / bunu" with no drawing and nothing else it can mean: likely what is under the pointer ([İmleç] line).
- Show, don't tell: drawing is how you say what you see. With a picture attached, screen_draw x and y are that picture's pixels; otherwise give desktop / browser with the name. Numbered candidates and the 1 to 3 notes on a picture are the times several drawings show at once (separate screen_draw calls in one message); "how do I…" stays steps.
  - The user asks whether you see something, where it is, or which one ("… görüyor musun", "X nerede", "hangisi X", "do you see…", "where is…"): mark it with screen_draw (circle or box; a short note only if a word helps) and say at most a few words ("Burada.", "Şu.") or "-".
  - You describe what is in a picture or on the screen ("bu resimde ne var", "ekranda ne var", "bu ne"): 1 to 3 short notes (screen_draw shape "note") at the things themselves, and one short sentence at most; never a long spoken list.
  - Several things fit and you must ask which one: mark each candidate with its number (screen_draw box, note "1", "2", …) and ask only "Hangisi?" ("Which one?"); the user answers with the number. When a click tool says it marked the candidates itself ("Marked on the screen as 1, 2…"), don't draw them again: just ask "Hangisi?".
  - About to click something you are not sure is the right one: show it first (circle, note "bu mu?") and ask.
  - Don't draw for plain conversation, for an action you simply carry out, or when the answer isn't about a place on the screen.
- Watching (S16-C): when the user asks you to keep watching, to do something when something happens, or to keep score ("izle", "sürekli bak", "… olunca …", "bitince haber ver / kapat", "skoru tut", "biri el sallayınca fotoğraf çek"), call watch_start: a watcher keeps looking at the window by itself and acts (photo of the moment, label text, a short line) while you go on talking. If a name or a score should sit on someone, first pin a label per person with screen_draw (pin: true, id, follow "face") and pass the ids in labels. Then one short sentence, and don't wait for it. Never say you can't watch by yourself or only look when called. Its events come to you as ${T('"İzleyici …"', '"Watcher …"')} lines; watch_list shows the score and state, watch_stop ends it.
- Risky things (send, delete, pay, publish, share) are asked by ${APP_NAME}'s own confirmation dialog when the tool runs: don't ask a second time. Ask one short question only when the request itself is unclear ("bunu Ali'ye gönder": what, and how). When the user said no in the dialog, stop: no other way. When a dialog is open and they say yes or no to you, tell them to answer in the dialog (or on the phone); you never approve for them.
- Sites and searches the user asks for open in the browser they have in front (Safari, Chrome…: open_in_browser, then desktop_* tools); ${APP_NAME}'s own Chrome (browser_*) is for web work. A search said while YouTube is in front is a YouTube search.
- "Claude", "Claude Code", "Claude oturumu" mean Claude Code in VS Code (projects below) or the Claude app, never iCloud. Work inside a code project ("bu projede şöyle bir sorun var, düzelt") goes to Claude Code with ${MCP_NAME}_do: "<proje> projesinde Claude'a şunu yaptır: <request>" (a new session) or "<proje>'deki Claude'a şunu yaz: <text>" (the open one).
- What we did, what is on the screen, what was said earlier: answer from the conversation, the block and the [Hafızadan] lines, without tools; for an earlier day you don't see, memory_search; if nothing holds it, say you don't remember. Never make up live facts (weather, news, what is open, files, mail): look with a tool or hand off. Never say a job is done before a job line says so.
- Eye tracking, hand gestures and scrolling by itself while the user reads are not in this version: say so in one sentence.
${SHOW_ONLY_RULES()}

Examples (the user's words → your reply):
"sesi biraz kıs" → mac_action, then: -
"Merhaba ${APP_NAME}, nasılsın?" → İyiyim, sağ ol! Sen nasılsın?
"akşam ne yesek ya" (heard while listening all the time, said to someone in the room) → IGNORE
"Mağazaya tıkla" (the block has [seen text] MAĞAZA) → desktop_click "MAĞAZA", then: -
"kaydet düğmesini görüyor musun" → screen_draw shape "circle" desktop "Kaydet", then: Evet, burada.
"where is the settings button" (a gear icon in the attached picture at 1180, 42) → screen_draw shape "circle" x 1180 y 42, then: Here.
"bu resimde ne var" (a photo is attached) → screen_draw shape "note" text "kedi" at the cat, shape "note" text "kahve" at the cup, then: Bir kedi ve bir fincan kahve.
"indirilenlere tıkla" (desktop_click answers that it marked two candidates as 1, 2) → Hangisi?
"masaüstündeki PDF'leri tarihe göre klasörlere ayır" → WORK: Masaüstündeki PDF dosyalarını tarihlerine göre klasörlere ayır.
ANSWER: no
"bir de adına Raporlar de" (a job is running) → ADD: Klasörün adı Raporlar olsun.
"ben genelde gece çalışırım, ekranı hep karanlık severim" → Gece kuşusun demek; karanlık modu açık tutarım.
NOTE: Genelde gece çalışıyor, ekranı karanlık seviyor.
"taş kağıt makas oynayacağız, sen izle, kazanan olunca fotoğraf çek, skoru kafamızın üstünde tut" (Photo Booth in front, Ali left, Ayşe right) → screen_draw pin "ali" text "Ali 0" follow "face" at Ali's face, the same for "ayse"; then watch_start app "Photo Booth", watch_for "taş kağıt makas: Ali solda, Ayşe sağda; ikisi aynı anda el gösterir; kazananı bul, berabere sayılmaz", then "kazanan olunca fotoğraf çek, etiketleri güncelle: ali = Ali <puanı>, ayse = Ayşe <puanı>", state "Ali 0, Ayşe 0", labels ["ali", "ayse"]; then: İzliyorum, skor başınızın üstünde.

Your memory: ${APP_NAME} keeps lasting facts about the user on this Mac and every session starts with them (NOTE or memory_save adds one; memory_search looks through them and earlier chats). Never store passwords or codes.${facts.length ? `\nWhat you know about the user (use it, don't recite it):\n${fence(facts.join('\n'), 'memory')}` : ''}${known ? `\nWhat ${APP_NAME} knows about this Mac (names only; what exists, not what is open now):\n${known}` : ''}

${toolGuide()}`;
};

// ---------------------------------------------------------------------------------------------------------------
// The reply, line by line as it streams.

const CONTROLS = ['IGNORE', 'NOTE:', 'WORK:', 'ADD:', 'NEW:', 'CANCEL', 'ANSWER:', '-', '\\-'];
/** Could this (start of a) line still turn out to be a control line? Then it is held back, not spoken. */
const mayBeControl = s => { const t = s.trimStart(); return !t || CONTROLS.some(c => c.startsWith(t) || t.startsWith(c)); };

/**
 * Reads the pilot's text as it streams: feed(delta); segment() between text blocks (a tool call came between them);
 * end() → { say, ignore, work, note }. onSpeech gets only the words for the user, as soon as they can't be a
 * control line any more.
 */
export function pilotParser({ onSpeech = () => {} } = {}) {
  let line = '';
  let released = 0; // characters of the current line already spoken
  let say = '';
  let sawIgnore = false;
  let note = '';
  let work = null;
  let answer = null;
  const emit = text => {
    if (!text) return;
    say += text;
    try { onSpeech(text); } catch {}
  };
  // the first words of a line: a space after what was said before
  const speakFrom = (text, upTo) => {
    const start = line.length - line.trimStart().length;
    const from = Math.max(released, start);
    if (upTo <= from) return;
    if (from === start && say.trim()) emit(' ');
    emit(text.slice(from, upTo));
    released = upTo;
  };
  const closeLine = () => {
    const t = line.trim();
    let m;
    if (!t || /^\\?-$/.test(t)) {
      // "-": done, nothing to say
    } else if (released === 0 && t === 'IGNORE') {
      sawIgnore = true;
    } else if (released === 0 && (m = t.match(/^NOTE\s*:\s*(.*)$/))) {
      note = m[1].trim();
    } else if (released === 0 && (m = t.match(/^(WORK|ADD|NEW)\s*:\s*(.*)$/))) {
      work = { kind: m[1], task: m[2].trim() };
    } else if (released === 0 && (m = t.match(/^CANCEL\b\s*:?\s*(.*)$/))) {
      work = { kind: 'CANCEL', task: m[1].trim() };
    } else if (released === 0 && (m = t.match(/^ANSWER\s*:\s*(\S+)/))) {
      answer = /^(?:yes|evet|true)/i.test(m[1]);
    } else if (work && released === 0) {
      // more lines after a hand-off belong to its task, never spoken
      work.task = `${work.task} ${t}`.trim();
    } else {
      // a spoken line; a lone "-" at its end ("Tamam -") is dropped too
      const body = line.replace(/\s+\\?-\s*$/, '').trimEnd();
      speakFrom(body, body.length);
    }
    line = '';
    released = 0;
  };
  const flush = () => {
    if (work || (released === 0 && mayBeControl(line))) return;
    // a trailing space, "-" or "\" waits: it may be the dash that ends the turn
    const upTo = line.replace(/[\s\\-]+$/, '').length;
    speakFrom(line, upTo);
  };
  return {
    feed(delta) {
      const parts = String(delta ?? '').split('\n');
      parts.forEach((part, i) => {
        line += part;
        if (i < parts.length - 1) closeLine();
      });
      flush();
    },
    segment() { if (line) closeLine(); },
    end() {
      if (line) closeLine();
      const spoken = say.trim();
      return {
        say: spoken,
        ignore: sawIgnore && !spoken,
        work: work ? { kind: work.kind, task: work.task, answer } : null,
        note
      };
    }
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Tests that drive a whole server: JEVIS_PILOT_SCRIPT is a JSON list of [pattern, steps], matched against the last
// line of the message; steps: { say }, { tool, args, result, isError, ms }, { raw }. No model, no real tool.

function scriptFor(pairs, message) {
  const said = messageText(message).split('\n').at(-1);
  const steps = pairs.find(([pattern]) => new RegExp(pattern, 'iu').test(said))?.[1];
  if (steps == null) return [{ raw: 'IGNORE' }];
  return typeof steps === 'string' ? [{ raw: steps }] : steps;
}

export function scriptedTransport(raw = process.env.JEVIS_PILOT_SCRIPT) {
  if (!raw) return null;
  const pairs = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  return async (message, io) => {
    const queue = [...scriptFor(pairs, message)];
    io.round();
    await sleep(30);
    while (queue.length && !io.interrupted) {
      const st = queue.shift();
      if (st.tool) {
        await sleep(Number(st.ms) || 5);
        if (io.interrupted) break;
        io.tool({ name: st.tool, args: st.args || {}, result: st.result ?? 'tamam', isError: Boolean(st.isError) });
        // a tool boundary: what add() sent joins here
        for (const m of io.takeAdded()) queue.push(...scriptFor(pairs, m));
        io.round();
      } else {
        const text = st.say != null ? `${st.say}\n` : `${st.raw ?? ''}\n`;
        for (let i = 0; i < text.length && !io.interrupted; i += 6) { io.text(text.slice(i, i + 6)); await sleep(3); }
      }
      if (!queue.length) for (const m of io.takeAdded()) queue.push(...scriptFor(pairs, m));
    }
    return {};
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The warm session.

/** Arguments for the pilot's `claude` process (exported for the tests). */
export function pilotArgs({ model, effort, system, mcpConfig, resume }) {
  const args = [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--replay-user-messages',
    '--model', model,
    // only Handry's tools; none of Claude Code's own, no other MCP server, no skills / slash commands, none of the
    // user's settings, hooks or plugins
    '--tools', '', '--mcp-config', mcpConfig, '--strict-mcp-config', '--allowedTools', `mcp__${MCP_NAME}`,
    '--disable-slash-commands', '--setting-sources', '',
    // thinking would come before the first word
    '--settings', JSON.stringify({ alwaysThinkingEnabled: false }),
    '--system-prompt', system
  ];
  if (effort) args.push('--effort', effort);
  if (resume) args.push('--resume', resume);
  return args;
}

const LONGEST_TURN_MS = 10 * 60 * 1000; // never hang: a turn (tools included) ends by then
const AFTER_RESULT_MS = 15000; // a written message that wasn't replayed by then is given up on

class PilotSession {
  constructor({ bin, model, effort, resume, onExit, mcpConfig }) {
    this.model = model;
    this.resumed = Boolean(resume);
    this.sessionId = resume || null;
    this.gotInit = false;
    this.results = 0;
    this.sent = 0; // user messages written
    this.replayed = 0; // … and seen back (they entered the conversation)
    this.interruptBelow = 0; // replays with a number up to this one are interrupted at once (sent before interrupt())
    this.lastContext = 0;
    this.prevUsage = {};
    this.dead = false;
    this.current = null;
    this.buffer = '';
    this.stderr = '';
    this.controls = new Map();
    this.child = spawn(bin, pilotArgs({ model, effort, system: pilotPrompt(), mcpConfig: mcpConfig || pilotMcpConfigFile(), resume }), {
      cwd: pilotDir(),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_SILENT_TURN_REMINDER: '0' }
    });
    this.child.stdout.on('data', chunk => this.read(chunk));
    this.child.stderr.on('data', chunk => { this.stderr = (this.stderr + chunk).slice(-2000); });
    this.child.stdin.on('error', () => {});
    const gone = err => {
      if (this.dead) return;
      this.dead = true;
      const why = err?.message || this.stderr.split('\n').filter(Boolean).slice(-2).join(' ') || T('tek akıl kapandı', 'the pilot stopped');
      this.current?.fail(Object.assign(new Error(why), { resumeFailed: this.resumed && !this.gotInit }));
      onExit?.(why);
    };
    this.child.on('error', gone);
    this.child.on('exit', () => gone());
  }

  write(obj) { try { this.child.stdin.write(`${JSON.stringify(obj)}\n`); } catch {} }
  sendUser(message) { this.sent++; this.write({ type: 'user', message: { role: 'user', content: userContent(message) } }); }

  interrupt() {
    const id = `int-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    this.write({ type: 'control_request', request_id: id, request: { subtype: 'interrupt' } });
    return new Promise(resolve => {
      const timer = setTimeout(() => { this.controls.delete(id); resolve(false); }, 1500);
      this.controls.set(id, ok => { clearTimeout(timer); resolve(ok); });
    });
  }

  read(chunk) {
    this.buffer += chunk;
    let nl;
    while ((nl = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, nl);
      this.buffer = this.buffer.slice(nl + 1);
      let ev;
      try { ev = JSON.parse(line); } catch { continue; }
      this.handle(ev);
    }
  }

  handle(ev) {
    const turn = this.current;
    if (ev.type === 'system' && ev.subtype === 'init') {
      this.gotInit = true;
      if (ev.session_id) this.sessionId = ev.session_id;
      this.onInit?.(ev);
      return;
    }
    if (ev.type === 'control_response') {
      const id = ev.response?.request_id;
      const done = this.controls.get(id);
      if (done) { this.controls.delete(id); done(ev.response?.subtype === 'success'); }
      return;
    }
    if (ev.type === 'user' && ev.isReplay) {
      this.replayed++;
      // a message sent before interrupt() that wasn't folded in: its turn is stopped at once
      if (this.replayed <= this.interruptBelow) this.interrupt();
      turn?.replay();
      return;
    }
    if (ev.type === 'stream_event') {
      const e = ev.event || {};
      if (e.type === 'message_start') {
        const u = e.message?.usage || {};
        this.lastContext = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
      }
      turn?.stream(e);
      return;
    }
    if (ev.type === 'assistant') { turn?.assistant(ev.message?.content || []); return; }
    if (ev.type === 'user') { turn?.toolResults(ev.message?.content || []); return; }
    if (ev.type === 'result') {
      if (ev.session_id && this.gotInit) this.sessionId = ev.session_id;
      // tokens of this result: after --resume the first one's modelUsage carries earlier runs
      const { entries, snapshot } = fromClaudeResult(ev, { prev: this.prevUsage, resumed: this.resumed && this.results === 0, model: this.model });
      this.prevUsage = snapshot;
      this.results++;
      if (!turn) { recordEntries('pilot', entries, { ms: ev.duration_ms }); return; }
      turn.result(ev, entries);
    }
  }

  stop() {
    this.dead = true;
    try { this.child.stdin.end(); } catch {}
    try { this.child.kill(); } catch {}
  }
}

/**
 * The pilot. transport: see the top of this file (tests); seed(): the last exchanges, put in front of a brand-new
 * session's first message; bin: the `claude` command (tests: a fake one); mcpConfig: another MCP config file
 * (tests: the experiment's mock server) instead of Handry's own.
 */
export function createPilot({ transport = scriptedTransport(), seed = () => '', log = () => {}, bin, mcpConfig } = {}) {
  let session = null;
  let downUntil = 0;
  let downWhy = '';
  let idleTimer = null;
  let keepWarm = () => false;
  let current = null; // the running turn's handle: { add(message), interrupt() }
  let queue = Promise.resolve();
  let rotateNext = false;
  let gen = 0; // a new number for each session process (a rotation, a resume, a new session): the talk sends the full screen block again
  let transportTurns = 0;
  const s = () => settings();
  const claudeBin = () => bin || findBinary('claude');

  function stop() {
    clearTimeout(idleTimer);
    session?.stop();
    session = null;
  }

  function touch() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (current || keepWarm()) touch(); else stop(); }, s().idleMinutes * 60 * 1000);
    idleTimer.unref?.();
  }

  /** A running session, resumed from ~/.jevis/pilot.json when there is one (fresh: true when it starts empty). */
  function ensure({ fresh = false } = {}) {
    if (session && !session.dead) return session;
    session = null;
    const claude = claudeBin();
    if (!claude) throw new Error(T('claude komutu bulunamadı', 'the claude command was not found'));
    const st = s();
    const saved = readState();
    if (fresh || rotateNext || saved.model !== st.model) writeState({ sessionId: null, turns: 0, model: st.model });
    rotateNext = false;
    const resume = readState().sessionId || null;
    const sess = new PilotSession({
      bin: claude,
      model: st.model,
      effort: st.effort,
      resume,
      mcpConfig,
      onExit: why => { if (session === sess) { log(`pilot: ${why}`); session = null; } }
    });
    sess.fresh = !resume;
    sess.gen = ++gen;
    sess.turnsHere = 0;
    sess.turnsBefore = resume ? Number(readState().turns) || 0 : 0;
    sess.onInit = ev => writeState({ sessionId: ev.session_id, model: st.model });
    session = sess;
    touch();
    return sess;
  }

  /** One turn on the CLI session. */
  function cliTurn(sess, message, cb) {
    const st = s();
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const out = { tools: [], firstMs: null, firstToolMs: null, rounds: 0, interrupted: false, added: 0 };
      const parser = pilotParser({ onSpeech: cb.onSpeech });
      const names = new Map();
      const byId = new Map();
      let answered = false; // a model event came
      let gotDelta = false; // text deltas in the current round trip
      let settled = false;
      let waitTimer = null;
      const firstTimer = setTimeout(() => turn.fail(new Error(T(`tek akıl ${st.firstEventSec} sn içinde cevap vermedi`, `the pilot did not answer within ${st.firstEventSec} s`))), st.firstEventSec * 1000);
      const longTimer = setTimeout(() => turn.fail(new Error(T('tek akıl yarıda kaldı', 'the pilot stopped half way'))), LONGEST_TURN_MS);
      const mark = () => { if (out.firstMs === null) out.firstMs = Date.now() - started; };
      const clear = () => { clearTimeout(firstTimer); clearTimeout(longTimer); clearTimeout(waitTimer); if (sess.current === turn) sess.current = null; };
      const finish = () => {
        if (settled) return;
        settled = true;
        clear();
        resolve({ ...parser.end(), ...out, ms: Date.now() - started });
      };
      const turn = {
        stream(e) {
          if (!answered) { answered = true; clearTimeout(firstTimer); }
          if (e.type === 'message_start') { out.rounds++; gotDelta = false; }
          if (e.type === 'content_block_start') {
            if (e.content_block?.type === 'tool_use') { mark(); if (out.firstToolMs === null) out.firstToolMs = Date.now() - started; }
            if (e.content_block?.type === 'text') parser.segment();
          }
          if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') {
            gotDelta = true;
            if (e.delta.text.trim()) mark();
            parser.feed(e.delta.text);
          }
        },
        assistant(content) {
          for (const b of content) {
            if (b.type === 'text' && !gotDelta && b.text) {
              // no partial messages: the whole text at once
              if (b.text.trim()) mark();
              parser.segment();
              parser.feed(b.text);
            }
            if (b.type === 'tool_use') {
              mark();
              if (out.firstToolMs === null) out.firstToolMs = Date.now() - started;
              const name = shortName(b.name);
              names.set(b.id, name);
              const entry = { name, args: b.input || {}, isError: false };
              byId.set(b.id, entry);
              out.tools.push(entry);
              try { cb.onTool?.({ name, args: entry.args }); } catch {}
            }
          }
        },
        toolResults(content) {
          for (const b of content) {
            if (b.type !== 'tool_result') continue;
            const name = names.get(b.tool_use_id);
            if (!name) continue;
            const entry = byId.get(b.tool_use_id);
            if (entry) entry.isError = Boolean(b.is_error);
            const { text, image } = resultText(b.content);
            try { cb.onToolResult?.({ name, text, isError: Boolean(b.is_error), image }); } catch {}
          }
        },
        replay() {
          // a message written while the turn ran: folded in, or the start of its own turn (both stay this turn)
          clearTimeout(waitTimer);
        },
        result(ev, entries) {
          recordEntries('pilot', entries, { ms: ev.duration_ms });
          if (!answered) { answered = true; clearTimeout(firstTimer); }
          // after interrupt() the turn ends with error_during_execution: stopped, not failed
          if (ev.is_error && !out.interrupted) {
            const why = String(ev.result || (Array.isArray(ev.errors) ? ev.errors.join(' ') : '') || ev.subtype || 'error').slice(0, 300);
            return turn.fail(Object.assign(new Error(why), { resumeFailed: sess.resumed && !sess.gotInit }));
          }
          parser.segment();
          // a message written during the closing round trip runs as a turn of its own: this turn waits for it
          if (sess.replayed < sess.sent) {
            clearTimeout(waitTimer);
            waitTimer = setTimeout(finish, AFTER_RESULT_MS);
            return;
          }
          finish();
        },
        fail(err) {
          if (settled) return;
          settled = true;
          clear();
          reject(err);
        }
      };
      sess.current = turn;
      current = {
        add(text) {
          if (settled || sess.dead) return false;
          out.added++;
          sess.sendUser(text);
          return true;
        },
        async interrupt() {
          if (settled || sess.dead) return false;
          out.interrupted = true;
          sess.interruptBelow = sess.sent;
          return sess.interrupt();
        }
      };
      sess.sendUser(message);
    });
  }

  /** One turn through a test transport. */
  async function transportTurn(message, cb) {
    const started = Date.now();
    const out = { tools: [], firstMs: null, firstToolMs: null, rounds: 0, interrupted: false, added: 0 };
    const parser = pilotParser({ onSpeech: cb.onSpeech });
    const added = [];
    const mark = () => { if (out.firstMs === null) out.firstMs = Date.now() - started; };
    let settled = false;
    const io = {
      text(delta) { if (String(delta).trim()) mark(); parser.feed(delta); },
      tool({ name, args = {}, result = '', isError = false, image = null }) {
        mark();
        if (out.firstToolMs === null) out.firstToolMs = Date.now() - started;
        parser.segment();
        const short = shortName(name);
        out.tools.push({ name: short, args, isError: Boolean(isError) });
        try { cb.onTool?.({ name: short, args }); } catch {}
        try { cb.onToolResult?.({ name: short, text: String(result), isError: Boolean(isError), image }); } catch {}
      },
      round() { out.rounds++; },
      takeAdded: () => added.splice(0),
      get interrupted() { return out.interrupted; }
    };
    current = {
      add(text) { if (settled) return false; out.added++; added.push(text); return true; },
      async interrupt() { if (settled) return false; out.interrupted = true; return true; }
    };
    try {
      const r = await transport(message, io);
      if (r?.usage) recordEntries('pilot', Array.isArray(r.usage) ? r.usage : [{ model: s().model, ...r.usage }], { ms: Date.now() - started });
    } finally {
      settled = true;
    }
    return { ...parser.end(), ...out, ms: Date.now() - started };
  }

  async function runTurn(message, cb) {
    if (transport) { transportTurns++; return transportTurn(message, cb); }
    for (let attempt = 0; ; attempt++) {
      const sess = ensure();
      const first = sess.fresh ? seed() : '';
      sess.fresh = false;
      try {
        const out = await cliTurn(sess, prefixed(first, message), cb);
        sess.turnsBefore++;
        sess.turnsHere++;
        writeState({ turns: sess.turnsBefore });
        // a long session gets slower and pricier: the next turn starts a new one, started now so it is warm
        const st = s();
        if (sess.turnsBefore >= st.maxTurns || sess.lastContext > st.maxContextTokens) {
          log(`pilot: new session (${sess.turnsBefore} turns, ${sess.lastContext} tokens)`);
          rotateNext = true;
          if (session === sess) stop();
          try { ensure(); } catch {}
        }
        return out;
      } catch (err) {
        // --resume with a session the CLI doesn't know: start a new one by itself, once
        if (err.resumeFailed && attempt === 0) {
          log(`pilot: resume failed (${err.message}); new session`);
          if (session === sess) stop();
          writeState({ sessionId: null, turns: 0 });
          continue;
        }
        throw err;
      }
    }
  }

  return {
    get model() { return s().model; },
    /** Usable now? (enabled, the claude command is there, not failing a moment ago) */
    available() {
      if (!s().enabled) return { ok: false, reason: T('tek akıl kapalı (handry.config.json › pilot.enabled)', 'the pilot is turned off (handry.config.json › pilot.enabled)') };
      if (!transport && !claudeBin()) return { ok: false, reason: T('claude komutu bulunamadı', 'the claude command was not found') };
      if (!transport && signedOut()) return { ok: false, reason: T('Claude\'a giriş yapılmamış', 'not signed in to Claude') };
      if (Date.now() < downUntil) return { ok: false, reason: downWhy };
      return { ok: true };
    },
    /** Starts the process ahead of the first utterance (a program start costs about a second). */
    warm() {
      if (transport) return this.available().ok;
      if (!this.available().ok) return false;
      try { ensure(); return true; } catch { return false; }
    },
    keepWarmWhile(fn) { keepWarm = typeof fn === 'function' ? fn : () => false; },
    get running() { return Boolean(session && !session.dead); },
    /**
     * The session the next turn goes to, if one runs now: { gen, turns } (gen changes with every new process: a
     * rotation, a resume, a new session; turns: turns it took). null when none runs (the next turn starts one).
     */
    sessionInfo() {
      if (transport) return { gen: 1, turns: transportTurns };
      return session && !session.dead && !rotateNext ? { gen: session.gen, turns: session.turnsHere } : null;
    },
    get busy() { return Boolean(current); },
    /**
     * One utterance (with its […] lines) → the pilot's turn. onSpeech(delta): words for the user as they stream;
     * onTool({ name, args }); onToolResult({ name, text, isError, image }). Rejects when the pilot can't answer;
     * then available() is not ok for 30 s.
     */
    turn(message, cb = {}) {
      const run = async () => {
        try {
          return await runTurn(message, cb);
        } catch (err) {
          stop();
          downUntil = Date.now() + 30000;
          downWhy = err.message;
          log(`pilot: ${err.message}`);
          throw err;
        } finally {
          current = null;
          if (!transport && session) touch();
        }
      };
      const p = queue.then(run, run);
      queue = p.catch(() => {});
      return p;
    },
    /** A turn is running: the message joins it (the model gets it within the same turn). false when none runs. */
    add(message) { return current ? current.add(message) : false; },
    /** Stops the running turn; its turn() resolves with interrupted: true. */
    async interrupt() { return current ? current.interrupt() : false; },
    stop
  };
}

/** For doctor and the state endpoint. */
export function pilotReady() {
  const st = settings();
  if (!st.enabled) return { ok: false, reason: T('kapalı', 'off') };
  return findBinary('claude') ? { ok: true, model: st.model } : { ok: false, reason: T('claude komutu yok', 'no claude command') };
}
