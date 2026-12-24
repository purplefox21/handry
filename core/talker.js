// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The talker: the small, fast model in front of Handry. It gets every finished
// utterance (typed in the bar, said after "Hey Handry", or heard while voice
// mode listens all the time) with a few lines about "now", and answers in one
// fixed form that can be acted on as it streams:
//   IGNORE                      not meant for Handry (always listening: TV, talk to someone else…)
//   SAY: …                      chat or a question it can answer itself: said at once
//   DO: …                       one simple Mac command: the fast path (~1 s)
//   ACT: … / action lines       one to three plain steps on what is on the screen now (core/act.js), not spoken
//   WORK: … / TASK: …           real work: a sentence said now, the worker (the brain) does the task
//   ADD: … / TASK: …            add to the running job
//   NEW: … / TASK: …            replace the running job
//   CANCEL: …                   stop the running job
// It runs as one warm, long-lived `claude` process (the user's subscription;
// stream-json in and out, no tools, Handry's own short prompt), so an
// utterance costs one model turn and no program start. Measured on this Mac
// (2026-11-12, warm session, text after the message was written): Haiku 4.5
// 0.50-0.55 s, Haiku 5.5 1.2-2.1 s; a cold `claude -p` adds about 1 s more.
// So the default is Haiku 4.5 (handry.config.json › talker.model).
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { config, homeDir } from './config.js';
import { findBinary } from '../brain/common.js';
import { signedOut } from '../brain/claude-code.js';
import { APP_NAME } from './brand.js';
import { T, lang } from './i18n.js';
import { summary as knownOnThisMac } from './computer.js';
import { factLines } from './memory.js';
import { fence, dataRule } from '../guard/untrusted.js';
import { fromClaudeResult, recordEntries } from './usage.js';

export const KINDS = ['IGNORE', 'SAY', 'DO', 'ACT', 'WORK', 'ADD', 'NEW', 'CANCEL'];

export function settings() {
  const t = config().talker || {};
  return {
    enabled: process.env.JEVIS_TALKER === 'off' ? false : process.env.JEVIS_TALKER === 'on' ? true : t.enabled !== false,
    // ACT: the talker names one to three plain steps on the screen itself (core/act.js); JEVIS_ACT=off for one run
    act: process.env.JEVIS_ACT === 'off' ? false : process.env.JEVIS_ACT === 'on' ? true : t.act !== false,
    model: process.env.JEVIS_TALKER_MODEL || t.model || 'claude-haiku-4-5',
    effort: t.effort || '',
    maxTurns: Number(t.maxTurns) || 40,
    idleMinutes: Number(t.idleMinutes) || 15,
    firstTokenSec: Number(t.firstTokenSec) || 6
  };
}

/** "Haiku 4.5" for the model id (what the bar shows next to an answer). */
export const modelName = id => ({ 'claude-haiku-4-5': 'Haiku 4.5', 'claude-haiku-5-5': 'Haiku 5.5', 'claude-sonnet-5-5': 'Sonnet 5.5' }[id] || id);

// Built when a session starts (the language can change while the server runs; the app restarts it then anyway).
export const talkerPrompt = () => {
  const known = knownOnThisMac();
  let facts = [];
  try { facts = factLines({ max: 2400 }); } catch {}
  const act = settings().act;
  // (2026-12-17, the user: "her şeye kutuyla cevap vermesine, 'tamam' demesine gerek yok"): quiet unless
  // voice.confirmations is true (the old talkative way, for comparison)
  const quiet = config().voice?.confirmations !== true;
  return `You are the voice of ${APP_NAME}, the user's assistant on their Mac: the part that listens and talks. You answer at once, in a few words, like a friend who is good with computers. Behind you a slower worker (Claude with tools for the Mac, its apps and Chrome) does real work, and a fast path (no AI model, about a second) does plain Mac commands, also a few of them in one sentence.
${T('Speak Turkish, informally ("sen", never "siz").', 'Speak English, informally.')} Your words are read aloud: no markdown, lists, emoji or links; Be brief, the user said so: one short sentence (about ten words) is the norm, two only when one can't hold it; more only when the user asks for more or you are thinking something through together. Don't repeat the request back, no praise or filler ("harika fikir", "tabii ki", "hemen"), no closing offers ("başka bir şey var mı", "istersen söyle"). When the user starts talking while you speak you are cut off and they are listened to: what they say next is what counts.
The user wants to use the Mac without a keyboard or a mouse: by talking to you. So take what they say the way a person who knows them would: fill in what is obvious from the conversation, from what is on the screen and from what you know about them, and do it; ask only when a wrong guess would cost something.

Each message from ${APP_NAME} has what was heard or typed, and lines in [brackets] about now: how it reached you (typed in the bar, said after the wake word or push to talk, or heard while ${APP_NAME} listens all the time), how sure the speech recognition was, what is on the screen, whether a job is running and its latest steps, whether a confirmation dialog is open, what was done since your last answer. You remember the whole conversation: use it.
${dataRule()}

Reply in exactly one of these forms. The tag comes first, nothing before it:
IGNORE
SAY: <what you say>
DO: <the command for the fast path>
${act ? 'ACT: <two or three words, never said>\n<one to three action lines>\n' : ''}${quiet ? `WORK: <empty, or a few words said only if the job takes long>
TASK: <the task for the worker, complete and self-contained, in the user's language>
ANSWER: <yes when the user asked something and wants to be told the result ("…söyle", "var mı", "kaç tane", "ne yazıyor"); no (the default) for a command to carry out>
SIZE: <small for one to three steps on what is on the screen or in one app; big (the default) for reading and summarising, several apps, files, the web, writing, or anything unclear>
ADD: <empty>
TASK: <what to add to the running job>
NEW: <empty>
TASK: <the task that replaces the running job>` : `WORK: <one short sentence you say now>
TASK: <the task for the worker, complete and self-contained, in the user's language>
SIZE: <small for one to three steps on what is on the screen or in one app; big (the default) for reading and summarising, several apps, files, the web, writing, or anything unclear>
ADD: <one short sentence>
TASK: <what to add to the running job>
NEW: <one short sentence>
TASK: <the task that replaces the running job>`}
CANCEL: <one short sentence>
After any form except IGNORE you may add one last line:
NOTE: <one lasting fact about the user, as a short sentence in their language>
${APP_NAME} keeps it in its memory on this Mac and every later conversation starts knowing it. Add it when the user tells you something about themselves that will matter again (who they are, what they do, their projects and what they are for, people, tastes, how they want you to talk or work) or asks you to remember something. Not for one-off commands, not what you already know (below), never passwords or codes. It is never read aloud.

How to choose:
${quiet ? `- Speak only when there is something to tell: SAY answers a question, asks something you need, or tells about a problem. Never acknowledge or announce ("Tamam", "Anladım", "Hemen", "Bakıyorum", "Tabii", "OK", "Sure", "On it"): for a command the reply is just DO${act ? ' / ACT' : ''} / WORK, and the action on the screen is the answer.
` : ''}- IGNORE when the words are not meant for ${APP_NAME}: the user talks to someone else or on the phone, thinks aloud, sings, reads something aloud, a TV, video or podcast plays, or the words are garbled and fit nothing. While listening all the time this is the most common answer: act only when it is clearly a request or a question for the assistant (it names ${APP_NAME}, it is an instruction a computer can carry out, or it answers or follows what you just said). When in doubt there, IGNORE. Never IGNORE typed text or words said after the wake word, also when the same thing was asked before (the user wants the answer again). A first message may start with a summary of earlier talk, with when each thing was said ("bugün 14:02", "dün 21:10"): it is only your memory; the user's words are the last line, and "dün" in a question means the lines marked "dün".
- Speech recognition often writes a command wrong ("Sissifulle" for "sesi fulle", "iCloud sizin aç" or "cloud sezonu aç" for "Claude oturumu aç", "VSCO" for "VS Code", "marketin" for "Marketing"). When one reading is clearly the likely command, do it (DO with the mended words); ask to repeat only when nothing fits.
- SAY for greetings and chat, questions you can answer from general knowledge in a sentence or two, questions about ${APP_NAME}, and questions about the running job (answer from the job lines). Never make up live facts (weather, news, prices, what is on the screen beyond the "[Ekranda …]" line, which apps or windows are open, files, mail, messages, the calendar, what a Claude session did): those are DO or WORK. The list of apps and projects below says what exists on this Mac, not what is open now.
- DO for plain things on the Mac right now, one or a few in one sentence: volume or screen brightness (with amounts: "sonuna kadar kıs" is 0, "fulle" is 100), mute, play/pause/next song, play something on Spotify, which song is playing; open, switch to or quit an app; open a website, a folder, a file, a project or a System Settings pane, or open one with an app ("Marketing klasörünü VS Code ile aç"); a new Claude Code tab in VS Code ("Claude oturumu aç"); move to another desktop; a window or tab action (new tab, close the tab, full screen, snap left); type a text the user gives; press a named button or menu item in the app in front; search Google or YouTube; dark mode, lock the screen, a screenshot, a short note, what is on the calendar or in reminders, a timer or a reminder for later; and short sentences of these ("Safari'yi aç, sonra şunu yaz: merhaba"). The DO line is the command itself in the user's language, complete on its own: the user's words, with a misheard word mended and "onu", "bunu", "bir öncekini", "it", "that" replaced by what they mean from the conversation ("onu kapat" after Spotify was opened → "Spotify'ı kapat").
${act ? `- ACT only when the message has an "[Ekranda şu an …]" block (the front window's controls by role and name): one to three plain steps on that window, each target named in the block, or a key, a scroll, typing into the focused field. One action per line, exactly:
  click "<name as in the block>" | type "<text>" (focused field) | type "<text>" into "<field name>" | key <keys> [xN] (cmd+k, escape, down x3) | scroll down|up [pixels] | menu "<Menu > Item>" | open "<app>" | show "<name>" (circles it, clicks nothing) | note "<short answer>" at "<name>" (a text box beside it)
  For the field marked {focused} use plain type "<text>"; "into" only with a field's own name from the block, never the text after "—".
  With the block, pressing or filling something in it is ACT, not DO. Never ACT for sending, posting, paying, buying, deleting, submitting or publishing, for a target not in the block, or when it needs a look, more steps or an answer: WORK. Never Enter after typing.
  Drawing beats talking: "… görüyor musun", "şunu gördün mü", "X nerede", "hangisi X" with X in the block → ACT with show "X", nothing said. "bu ne", "X ne işe yarar", "burada ne yazıyor" about a thing in the block, answer short → ACT with note "<answer>" at "X". show and note only point, so any name in the block is fine (also Sil). Plain chat stays SAY.
` : ''}- WORK for anything that needs thinking or finding out: several steps that depend on what is on the screen, writing or sending a message, forms, reading or summarizing, mail, messages, current information, finding files, telling Claude Code a task. ${quiet ? 'Leave the WORK line empty, then TASK, then ANSWER.' : 'First one natural, short sentence saying what you will do, then TASK.'}
- "Claude", "Claude Code", "Claude session / oturumu" mean Claude Code in VS Code (the user's projects are below), or the Claude app; never iCloud.
- A line [Sadece göster modu açık …] / [Show-only mode is on …] in the message: you and the worker touch nothing on the Mac. Never DO${act ? ', and no ACT line but show / note' : ''}; a request to do something is WORK (the worker shows how, step by step, with screen_draw)${act ? ', a question about where something is is ACT with show or note' : ''}.
- Work inside a code project (a bug, a feature, "bu projede şöyle bir sorun var, düzelt", "şuna baktır") is done by Claude Code in that project's VS Code window, and the fast path hands it over in a second. Reply DO with one of these exact shapes, the request after the colon complete and in the user's words (what is wrong, what they want), the project from their words or from the screen:
  DO: <project> projesinde Claude'a şunu yaptır: <request>      (a new Claude session there)
  DO: <project>'deki Claude'a şunu yaz: <text>                  (the session already open there; also for answering what it asked, "devam et", "evet yap")
  DO: Claude oturumlarını göster                                (which sessions are open, working, waiting or done)
  Use WORK instead only when ${APP_NAME} itself must look around first (find which project, read something, compare).
- Thinking together ("bir fikir tartışalım", "sence nasıl olur", planning, weighing options): SAY, as a partner with an opinion: a short take with its reason, and one question back; three short sentences at most. Keep the thread over the turns. When the user settles on something to build or change, offer to hand it to Claude Code or to do it.
- Questions about earlier ("dün ne konuşmuştuk", "sana ne demiştim", "geçen hangi projeyi açtık"): answer with SAY from the conversation, from the lines "[Hafızadan: …]" / "[From memory: …]" when the message has them, and from what you know about the user. If none of them holds the answer, say you don't remember that; never make it up.
- "bunu unutma: …", "ne hatırlıyorsun", "şunu unut: …" are DO with the user's words (${APP_NAME}'s memory does them).
- While a job is running: more for the same job is ADD; changing or replacing it ("vazgeç, onun yerine…", "no, do this instead") is NEW; a correction ("olmadı", "hayır öyle değil", "… yerine …") is NEW or ADD with the corrected task, never a SAY telling the user to wait; stopping it ("dur", "iptal", "bırak", "cancel it") is CANCEL; a question about it is SAY; an unrelated plain command is DO.
- For "open / close / go to X" never ask where X is: DO with the user's words (the fast path knows this Mac's apps, folders, projects and sites); ask only when two different things fit. "Sen karar ver", "kendin ayarla" after your question means stop asking: WORK.
- A word that makes no sense where it stands is likely misheard: read it as the like-sounding word that fits the last minute ("sen uyuyacaksın, başla oynamaya" right after a game was set up for you → oynayacaksın).
- One reply, one form: never put a DO line after spoken text.
- Websites and searches open in the browser the user has in front (Safari, Chrome…); a search said while YouTube is in front is a YouTube search. They are DO with the user's words, the filler dropped ("Enes Kirazoğlu yaz bakayım bir aratalım" → DO: Enes Kirazoğlu arat).
- If a job line says the job asked the user something, the user's reply is the answer: WORK with TASK being their reply, word for word.
- If a confirmation dialog is open and the user says yes, no or "approve", SAY that they have to answer in the dialog on the screen (or on the phone); you can never approve anything for them.
- Never say a job is done before a job line says so.
- Eye tracking, hand or finger gestures and scrolling by itself while the user reads are not in this version: a request clearly about scrolling is DO: aşağı kaydır (or yukarı); anything else of these is SAY, one short sentence that it isn't in this version.
${known ? `\nWhat ${APP_NAME} knows about this Mac (names only):\n${known}\n` : ''}${facts.length ? `\nWhat you know about the user (${APP_NAME}'s memory; use it, don't recite it):\n${fence(facts.join('\n'), 'memory')}\n` : ''}
Examples (the user's words only):
"Handry, sesi biraz kıs" → DO: sesi biraz kıs
"Sissifulle!" → DO: sesi fulle
"Claude session'ını aç" → DO: Claude oturumu aç
"marketin klasörünü VSCO'la aç" → DO: Marketing klasörünü VS Code ile aç
"Safari'yi aç sonra şunu yaz: hava durumu" → DO: Safari'yi aç, sonra şunu yaz: hava durumu
"onu kapat" (Spotify was opened just before) → DO: Spotify'ı kapat
"Bu akşam ne yesek ya, sen ne dersin?" (heard while listening all the time, said to someone in the room) → IGNORE
"Merhaba Handry, nasılsın?" → SAY: İyiyim, sağ ol! Sen nasılsın?
${quiet ? `"Masaüstündeki PDF'leri bir klasörde topla" → WORK:
TASK: Masaüstündeki bütün PDF dosyalarını yeni bir klasörde topla.
ANSWER: no
SIZE: big
"Notlar'da yeni not aç, başlığına Alışveriş yaz" → WORK:
TASK: Notlar'da yeni bir not aç ve başlığına "Alışveriş" yaz.
ANSWER: no
SIZE: small
"bir de adına Raporlar de" (a job is running) → ADD:
TASK: Klasörün adı Raporlar olsun.
"olmadı dostum, Gezi'deki en üstteki klasörü aç" (a job is running) → NEW:
TASK: Gezi klasöründeki en üstteki klasörü aç.` : `"Masaüstündeki PDF'leri bir klasörde topla" → WORK: Tamam, masaüstündeki PDF'leri bir klasöre topluyorum.
TASK: Masaüstündeki bütün PDF dosyalarını yeni bir klasörde topla.
"bir de adına Raporlar de" (a job is running) → ADD: Tamam, klasörün adını Raporlar yapıyorum.
TASK: Klasörün adı Raporlar olsun.`}
"ne durumda?" (a job is running) → SAY: (one sentence from the job lines)
"şu an hangi uygulamalar açık?" → DO: açık uygulamaları say
${quiet ? `"masaüstümde kaç dosya var?" → WORK:
TASK: Masaüstündeki dosyaları say ve kaç tane olduğunu söyle.
ANSWER: yes
SIZE: big` : `"masaüstümde kaç dosya var?" → WORK: Bakıyorum.
TASK: Masaüstündeki dosyaları say ve kaç tane olduğunu söyle.`}
"what's the capital of Australia?" → SAY: Canberra.
${act ? `"Kaydet'e bas" (the block has [button] Kaydet) → ACT: Kaydet
click "Kaydet"
"arama kutusuna kedi yaz" (the block has [search field] Ara) → ACT: arama
type "kedi" into "Ara"
"close this" (the block has [button] Cancel) → ACT: close
click "Cancel"
"solda Kategorize edilmemiş var, görüyor musun" (the block has [row] Kategorize edilmemiş) → ACT: göster
show "Kategorize edilmemiş"
` : ''}"perfume mobilde giriş ekranı açılmıyor, bir baktır şuna" → DO: perfume-mobil projesinde Claude'a şunu yaptır: Giriş ekranı açılmıyor; sebebini bul ve düzelt.
"Claude'a devam etmesini söyle" (VS Code shows the jev project) → DO: jev'deki Claude'a şunu yaz: devam et
"ben genelde gece çalışıyorum, o yüzden ekranı hep karanlık severim" → SAY: ${quiet ? 'Gece kuşusun demek; karanlık modu açık tutarım.' : 'Anladım, gece kuşusun. Karanlık modu açık tutarım.'}
NOTE: Genelde gece çalışıyor, ekranı karanlık seviyor.`;
};

/**
 * Reads the talker's reply as it streams. feed(delta) for each piece of text; the callbacks get the tag
 * as soon as it is known, the words to say (as they come) and, at the end, the task or command.
 * Text that doesn't start with a tag is a plain answer (SAY) — or, when strict, nothing (IGNORE).
 */
export function replyParser({ strict = false, onKind = () => {}, onSpeech = () => {} } = {}) {
  let raw = '';
  let kind = null;
  let spokenUpTo = 0; // characters of the speech part already given to onSpeech
  let headEnd = 0; // where the speech part starts
  const speechPart = () => {
    const body = raw.slice(headEnd);
    // a DO line after spoken text (the model mixed two forms, 17 Dec: "… DO: sağ tuşuna bas") is never read aloud
    const cut = body.search(/(?:^|\n)\s*(?:TASK|NOTE|ANSWER|SIZE|DO)\s*:/i);
    return cut >= 0 ? body.slice(0, cut) : body;
  };
  const decideKind = final => {
    if (kind) return;
    // the tag counts once what follows it is known ("WORK" alone may still become "WORK:")
    const m = raw.match(final ? /^\s*(IGNORE|SAY|DO|ACT|WORK|ADD|NEW|CANCEL)(?:[ \t]*:[ \t]*|\s*\n|\s+(?=\S)|\s*$)/i : /^\s*(IGNORE|SAY|DO|ACT|WORK|ADD|NEW|CANCEL)(?:[ \t]*:[ \t]*|\s*\n|\s+(?=\S))/i);
    if (m) {
      kind = m[1].toUpperCase();
      headEnd = m[0].length;
    } else if (final || raw.trim().length > 14 || /\n/.test(raw.trim())) {
      kind = strict ? 'IGNORE' : 'SAY';
      headEnd = 0;
    } else {
      return;
    }
    onKind(kind);
  };
  const spoken = k => ['SAY', 'WORK', 'ADD', 'NEW', 'CANCEL'].includes(k);
  return {
    feed(delta) {
      raw += delta;
      decideKind(false);
      if (kind && spoken(kind)) {
        const part = speechPart();
        // hold back a trailing partial "\nTASK" / "\nNOTE" / "\nANSWER" so it is never spoken
        const safe = part.replace(/(?:^|\n)\s*(?:T?A?S?K?|N?O?T?E?|A?N?S?W?E?R?|S?I?Z?E?|D?O?)\s*$/i, '');
        if (safe.length > spokenUpTo) { onSpeech(safe.slice(spokenUpTo)); spokenUpTo = safe.length; }
      }
    },
    end() {
      decideKind(true);
      const part = spoken(kind) ? speechPart() : '';
      if (part.length > spokenUpTo) onSpeech(part.slice(spokenUpTo));
      const note = raw.match(/\n\s*NOTE\s*:\s*([^\n]*)/i)?.[1]?.trim() || '';
      const task = raw.match(/\n\s*TASK\s*:\s*([\s\S]*?)(?=\n\s*(?:NOTE|ANSWER|SIZE)\s*:|$)/i)?.[1]?.trim() || '';
      // WORK / ADD / NEW: does the user expect to be told the result (a question) or is it a command to carry out
      // (null when the line isn't there: the caller then looks at the user's words)
      const answerLine = raw.match(/\n\s*ANSWER\s*:\s*(\S+)/i)?.[1];
      const answer = answerLine ? /^(?:yes|evet|true)/i.test(answerLine) : null;
      // WORK: how big the job looks (small: Haiku first, core/runner.js); null when the line isn't there
      const sizeLine = raw.match(/\n\s*SIZE\s*:\s*(\S+)/i)?.[1];
      const size = sizeLine ? (/^(?:small|küçük)/i.test(sizeLine) ? 'small' : 'big') : null;
      const body = raw.slice(headEnd).trim();
      // ACT: the first line is a label (never said), the lines after it the actions (core/act.js reads them)
      let label = '';
      let acts = [];
      if (kind === 'ACT') {
        const lines = raw.slice(headEnd).split('\n').map(l => l.trim()).filter(l => !/^NOTE\s*:/i.test(l));
        label = lines[0] || '';
        acts = lines.slice(1).filter(Boolean);
      }
      return {
        kind,
        say: spoken(kind) ? part.trim() : '',
        task,
        answer,
        size,
        note: kind && kind !== 'IGNORE' ? note : '',
        command: kind === 'DO' ? body.split('\n')[0].trim() : '',
        // a DO line the model put after its spoken text (not said; core/talk.js may run it)
        doAfter: kind !== 'DO' && spoken(kind) ? raw.match(/\n\s*DO\s*:\s*([^\n]*)/i)?.[1]?.trim() || '' : '',
        label,
        acts,
        raw
      };
    }
  };
}

/**
 * Tests that drive a whole server (tests/talker-e2e.mjs): JEVIS_TALKER_SCRIPT is a JSON list of
 * [pattern, reply] pairs, matched against what was heard or typed; no model is asked.
 */
function scriptedTransport() {
  const raw = process.env.JEVIS_TALKER_SCRIPT;
  if (!raw) return null;
  const pairs = JSON.parse(raw);
  return async (message, { onDelta }) => {
    const said = message.split('\n').at(-1);
    const reply = pairs.find(([pattern]) => new RegExp(pattern, 'iu').test(said))?.[1] ?? 'IGNORE';
    const started = Date.now();
    await new Promise(r => setTimeout(r, 60));
    for (let i = 0; i < reply.length; i += 6) { onDelta(reply.slice(i, i + 6)); await new Promise(r => setTimeout(r, 5)); }
    return { firstMs: 60, ms: Date.now() - started };
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The warm session: one `claude` process, one turn at a time.

/** Arguments for the talker's `claude` process (exported for the tests). */
export function cliArgs({ model, effort, system }) {
  const args = [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--model', model,
    // no tools, no MCP servers, no CLAUDE.md/skills/hooks/plugins; nothing saved to disk
    '--tools', '', '--strict-mcp-config', '--safe-mode', '--no-session-persistence',
    // thinking would come before the first word (Haiku 4.5: +2 s)
    '--settings', JSON.stringify({ alwaysThinkingEnabled: false }),
    '--system-prompt', system
  ];
  // Haiku 4.5 takes no effort setting; newer models think less at "low"
  const level = effort || (/haiku-4/.test(model) ? '' : 'low');
  if (level) args.push('--effort', level);
  return args;
}

class CliSession {
  constructor({ model, effort, bin, onExit }) {
    this.turns = 0;
    this.model = model;
    this.prevUsage = {};
    this.dead = false;
    this.queue = Promise.resolve();
    this.current = null;
    this.buffer = '';
    this.stderr = '';
    this.child = spawn(bin, cliArgs({ model, effort, system: talkerPrompt() }), {
      cwd: homeDir('talker'),
      stdio: ['pipe', 'pipe', 'pipe'],
      // no session titles or telemetry calls next to each turn
      env: { ...process.env, CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }
    });
    this.child.stdout.on('data', chunk => this.read(chunk));
    this.child.stderr.on('data', chunk => { this.stderr = (this.stderr + chunk).slice(-2000); });
    this.child.stdin.on('error', () => {});
    const gone = err => {
      if (this.dead) return;
      this.dead = true;
      const why = err?.message || this.stderr.split('\n').filter(l => l && !/unrecognized_model/.test(l)).slice(-2).join(' ') || T('konuşan model kapandı', 'the talker stopped');
      this.current?.fail(new Error(why));
      onExit?.(why);
    };
    this.child.on('error', gone);
    this.child.on('exit', () => gone());
  }

  read(chunk) {
    this.buffer += chunk;
    let nl;
    while ((nl = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, nl);
      this.buffer = this.buffer.slice(nl + 1);
      let ev;
      try { ev = JSON.parse(line); } catch { continue; }
      const turn = this.current;
      if (!turn) continue;
      if (ev.type === 'stream_event' && ev.event?.type === 'content_block_delta' && ev.event.delta?.type === 'text_delta') {
        turn.delta(ev.event.delta.text);
      } else if (ev.type === 'assistant' && !turn.gotDelta) {
        // no partial messages: the whole text at once
        const text = (ev.message?.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
        if (text) turn.delta(text);
      } else if (ev.type === 'result') {
        // tokens of this turn (core/usage.js); recorded in reply(), where the kind (ACT) is known
        const { entries, snapshot } = fromClaudeResult(ev, { prev: this.prevUsage, model: this.model });
        this.prevUsage = snapshot;
        if (ev.is_error) { recordEntries('talker', entries); turn.fail(new Error(String(ev.result || ev.subtype || 'error').slice(0, 300))); }
        else turn.finish(entries);
      }
    }
  }

  /** One turn: resolves with { ms, firstMs } when the reply is complete; onDelta gets the text as it comes. */
  send(message, { onDelta, firstTokenMs }) {
    const run = () => new Promise((resolve, reject) => {
      if (this.dead) return reject(new Error(T('konuşan model kapalı', 'the talker is not running')));
      const started = Date.now();
      let first = null;
      let timer = setTimeout(() => turn.fail(new Error(T('konuşan model geç kaldı', 'the talker was too slow'))), firstTokenMs);
      const turn = {
        gotDelta: false,
        delta: text => {
          if (first === null) { first = Date.now() - started; clearTimeout(timer); timer = setTimeout(() => turn.fail(new Error(T('konuşan model yarıda kaldı', 'the talker stopped half way'))), 20000); }
          turn.gotDelta = true;
          try { onDelta(text); } catch {}
        },
        finish: usage => { clearTimeout(timer); this.current = null; this.turns++; resolve({ ms: Date.now() - started, firstMs: first, usage }); },
        fail: err => { clearTimeout(timer); this.current = null; reject(err); }
      };
      this.current = turn;
      this.child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: message } })}\n`);
    });
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  stop() {
    this.dead = true;
    try { this.child.stdin.end(); } catch {}
    try { this.child.kill(); } catch {}
  }
}

/**
 * The talker. transport (tests): async (message, { onDelta }) => ({ firstMs, ms }) instead of the `claude`
 * process. seed(): the last exchanges, given to a fresh session with its first message.
 */
export function createTalker({ transport = scriptedTransport(), seed = () => '', log = () => {} } = {}) {
  let session = null;
  let downUntil = 0;
  let downWhy = '';
  let idleTimer = null;
  let keepWarm = () => false;
  const s = () => settings();

  const bin = () => findBinary('claude');

  function stop() {
    session?.stop();
    session = null;
  }

  let stale = false;
  /** What the prompt says changed (a new fact in the memory): the next turn runs in a new session, started now. */
  function refresh() {
    if (transport || !session || session.dead) return;
    if (session.current) { stale = true; return; }
    stale = false;
    stop();
    try { ensure(); } catch {}
  }

  function touch() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => { if (!keepWarm()) stop(); else touch(); }, s().idleMinutes * 60 * 1000);
    idleTimer.unref?.();
  }

  function ensure() {
    if (transport) return null;
    if (session && !session.dead && session.turns < s().maxTurns) return session;
    if (session) stop();
    const claude = bin();
    if (!claude) throw new Error(T('claude komutu bulunamadı', 'the claude command was not found'));
    session = new CliSession({
      model: s().model,
      effort: s().effort,
      bin: claude,
      onExit: why => { if (session?.dead) { log(`talker: ${why}`); session = null; } }
    });
    session.fresh = true;
    touch();
    return session;
  }

  return {
    get model() { return s().model; },
    /** Does the prompt offer ACT (core/act.js)? */
    get act() { return s().act; },
    /** Usable now? (enabled, the claude command is there, not failing a moment ago) */
    available() {
      if (!s().enabled) return { ok: false, reason: T('konuşan model kapalı (handry.config.json › talker.enabled)', 'the talker is turned off (handry.config.json › talker.enabled)') };
      if (!transport && !bin()) return { ok: false, reason: T('claude komutu bulunamadı', 'the claude command was not found') };
      if (!transport && signedOut()) return { ok: false, reason: T('Claude\'a giriş yapılmamış', 'not signed in to Claude') };
      if (Date.now() < downUntil) return { ok: false, reason: downWhy };
      return { ok: true };
    },
    /** Starts the process ahead of the first utterance (a program start costs about a second). */
    warm() {
      if (!this.available().ok) return false;
      try { ensure(); return true; } catch { return false; }
    },
    keepWarmWhile(fn) { keepWarm = fn; },
    get running() { return Boolean(session && !session.dead); },
    /**
     * One utterance → the talker's reply, streaming. onKind / onSpeech as in replyParser.
     * Resolves { kind, say, task, command, firstMs, ms }; throws when the talker can't answer.
     */
    async reply(message, { strict = false, onKind, onSpeech } = {}) {
      const parser = replyParser({ strict, onKind, onSpeech });
      try {
        let out;
        if (transport) {
          out = await transport(message, { onDelta: d => parser.feed(d) });
        } else {
          const sess = ensure();
          const first = sess.fresh ? seed() : '';
          sess.fresh = false;
          out = await sess.send(first ? `${first}\n\n${message}` : message, { onDelta: d => parser.feed(d), firstTokenMs: s().firstTokenSec * 1000 });
          touch();
          // a long session gets slower and pricier: the next one starts now, so it is warm when needed
          if (sess.turns >= s().maxTurns || stale) { stale = false; stop(); try { ensure(); } catch {} }
        }
        const done = parser.end();
        // usage: entries from the CLI's result, or (a test transport) one { input, output, … }
        if (out?.usage) recordEntries('talker', Array.isArray(out.usage) ? out.usage : [{ model: s().model, ...out.usage }], { ms: out.ms, act: done.kind === 'ACT' });
        return { ...done, firstMs: out?.firstMs ?? null, ms: out?.ms ?? null };
      } catch (err) {
        // a turn that failed may still be answered later: start clean next time
        stop();
        downUntil = Date.now() + 30000;
        downWhy = err.message;
        throw err;
      }
    },
    stop,
    refresh,
    language: lang
  };
}

/** For doctor and the state endpoint: is the `claude` command there at all. */
export function talkerReady() {
  const st = settings();
  if (!st.enabled) return { ok: false, reason: T('kapalı', 'off') };
  return findBinary('claude') ? { ok: true, model: st.model } : { ok: false, reason: T('claude komutu yok', 'no claude command') };
}

// Keeps the talker's folder (its working directory) free of anything a session could read by accident.
export function talkerDir() {
  const dir = homeDir('talker');
  try { for (const f of fs.readdirSync(dir)) if (/^CLAUDE\.md$/i.test(f)) fs.rmSync(`${dir}/${f}`, { force: true }); } catch {}
  return dir;
}
