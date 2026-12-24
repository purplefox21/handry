// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Runs one user command: a recipe ("tarif: isim"), the Jev fast path, or the
// chosen brain. Shared by the chat server and the CLI (`do`, `listen --do`).
import { config, saveState } from './config.js';
import { tryFast } from './router.js';
import { runRecipe, listRecipes, slug } from './recipes.js';
import { learnFromRun, recordOutcome } from './learn.js';
import { getBrain, otherUsableBrain } from '../brain/index.js';
import { clearStop } from '../guard/stop.js';
import { setActivity } from './activity.js';
import { currentChat, newChat, addUser, addAnswer, brainTurn, brainDone, stepText, NEW_CHAT } from './chats.js';
import * as desktop from '../hands/desktop.js';
import * as marks from '../hands/marks.js';
import { APP_NAME } from './brand.js';
import { T } from './i18n.js';
import { screenSense, screenBlock } from './screen.js';
import { plain } from '../guard/untrusted.js';
import { showOnlyOn, showOnlyLine } from '../guard/show-only.js';
import { backgroundLine } from './background.js';

// Brains get the local date and time with each message ("yarın 9'da" needs
// it). It rides in the message, not the system prompt, so prompt caching holds.
const withNow = text => T(
  `${text}\n\n[Şu an: ${new Date().toLocaleString('tr-TR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}]`,
  `${text}\n\n[Now: ${new Date().toLocaleString('en-US', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' }).replace(/\u202f/g, ' ')}]`
);

// Jobs that run while nobody watches the screen: no "on screen now" block for them.
const UNWATCHED = new Set(['phone', 'timer']);

/**
 * The front window's controls by name (core/screen.js keeps them fresh in the server while Handry is used), so the
 * worker can act in its first turn instead of reading first. Only a read from the last 5 s; '' otherwise.
 */
async function screenSeen(sense, source) {
  if (!sense || UNWATCHED.has(source)) return '';
  try {
    const s = await (sense.fresh ? sense.fresh(5000, 700) : sense.now());
    return s?.full && s.ageMs <= 5000 ? screenBlock(s) : '';
  } catch {
    return '';
  }
}

const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/**
 * What is on screen now, told to the brain with each message: the front app
 * and window, and the Handry Chrome tab (Chrome is only asked, never started).
 */
async function screenNow() {
  const parts = [];
  // the front app and Chrome's tab list are asked at the same time
  const tabsP = fetch(`http://127.0.0.1:${config().browser.cdpPort}/json/list`, { signal: AbortSignal.timeout(600) }).then(r => r.json());
  tabsP.catch(() => {});
  const front = await desktop.frontmost().catch(() => null);
  if (front?.app) parts.push(`${T('önde', 'in front:')} ${front.app}${front.window ? ` — "${clip(front.window, 60)}"` : ''}`);
  try {
    const tabs = await tabsP;
    const ui = process.env.JEVIS_UI_PORT ? `:${process.env.JEVIS_UI_PORT}/` : null;
    const tab = tabs.find(t => t.type === 'page' && !/^(devtools|chrome-extension|chrome):/.test(t.url) && !(ui && t.url.includes(ui)));
    if (tab) parts.push(T(`${APP_NAME} Chrome'da açık sekme "${clip(tab.title, 60)}" (${clip(tab.url, 90)})`, `open tab in ${APP_NAME}'s Chrome: "${clip(tab.title, 60)}" (${clip(tab.url, 90)})`));
  } catch {}
  // (S20-G) the window and tab titles are the screen's words: look-alike marks made plain, an order tagged (guard/untrusted.js)
  return plain(parts.join('; '));
}

// "Claude (Sonnet 5.5)" rather than the name of the program Claude runs in.
const MODEL_NAMES = { 'claude-sonnet-5-5': 'Sonnet 5.5', 'claude-sonnet-5': 'Sonnet 5', 'claude-opus-5-5': 'Opus 5.5', 'claude-haiku-4-5': 'Haiku 4.5' };
function thinker(brain, model) {
  if (brain.id !== 'claude-code') return brain.label;
  const id = model || config().brain.providers['claude-code']?.model;
  return `Claude (${MODEL_NAMES[id] || id || T('abonelik', 'subscription')})`;
}

// "tarif: sabah-rutini isim=Berat site=example.com"
function recipeCall(text) {
  const m = text.trim().match(/^(?:tarif|recipe)\s*[:\-]?\s*(\S+)(.*)$/i);
  const name = m ? m[1] : text.trim();
  if (!listRecipes().some(r => r.name === slug(name))) return null;
  const vars = Object.fromEntries([...(m?.[2] || '').matchAll(/(\w+)=("[^"]*"|\S+)/g)].map(([, k, v]) => [k, v.replace(/^"|"$/g, '')]));
  return { name, vars };
}

/** Replays a recipe; if a step fails, the brain continues from there. */
export async function runRecipeWithHandoff({ name, vars, brain, sessionId, onEvent, signal, model, effort, doneText }) {
  let session = sessionId;
  const askBrain = async prompt => {
    const out = await brain.run({ text: prompt, sessionId: session, onEvent, signal, model, effort });
    session = out.sessionId;
    return out;
  };
  const res = await runRecipe(name, { vars, onEvent, signal, askBrain });
  if (res.ok || res.stopped) return { text: res.ok ? (doneText || T(`"${name}" tarifi bitti.`, `The "${name}" recipe is done.`)) : T('Durduruldu.', 'Stopped.'), sessionId: session, stopped: res.stopped, ok: res.ok };
  onEvent({ type: 'status', text: T(`Tarif ${res.failedAt + 1}. adımda takıldı; ${brain.label} kaldığı yerden devam ediyor.`, `The recipe got stuck at step ${res.failedAt + 1}; ${brain.label} goes on from there.`) });
  const out = await askBrain(T([
    `"${name}" tarifini adım adım çalıştırıyordum. ${res.failedAt + 1}. adım olmadı:`,
    `${JSON.stringify(res.step)} → ${res.error}`,
    `Yapılması gereken kalan adımlar: ${JSON.stringify(res.remaining)}`,
    'Sayfaya ya da uygulamaya bakıp kalan adımları tamamla. Sayfa değişmiş olabilir; aynı amaca giden yolu bul.'
  ], [
    `I was running the "${name}" recipe step by step. Step ${res.failedAt + 1} did not work:`,
    `${JSON.stringify(res.step)} → ${res.error}`,
    `Steps still to do: ${JSON.stringify(res.remaining)}`,
    'Look at the page or the app and finish the remaining steps. The page may have changed; find the way to the same goal.'
  ]).join('\n'));
  return { text: out.text, sessionId: out.sessionId, handedOff: true };
}

/** The learner, after the answer: never throws, resolves with what was learned (or why not). */
function learning0(learn, { on, command, runId, answer }) {
  if (!on) return Promise.resolve(undefined);
  return Promise.resolve().then(() => learn({ command, runId, answer })).then(
    res => (res?.recipe ? { name: res.recipe.name, pattern: res.recipe.pattern, updated: res.updated } : { skipped: res?.skipped }),
    err => ({ skipped: err.message })
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Haiku first for small jobs (2026-12-17, measured: worker jobs took ~24 s each, most of them one or two clicks).
// With the "Hızlı" model and a job that looks small, the small model tries first; the configured model takes over
// when it fails, gives up (ESCALATE), or has used SMALL_MAX_TOOLS tool calls without finishing.

const SMALL_MAX_TOOLS = 4;
// what makes a job big when the talker didn't say: several steps, a question
const MANY_STEPS = /(?<![\p{L}])(?:ve sonra|sonra|ardından|daha sonra|and then|then|after that)(?![\p{L}])/iu;
const ASKING = /\?\s*$|(?<![\p{L}])(?:ne|neden|niye|nasıl|kaç|hangi|kim|nerede|ne zaman|mı|mi|mu|mü|what|why|how|which|who|where|when)(?![\p{L}])/iu;
// the small model's answer when it couldn't do it
const GAVE_UP = /ESCALATE|(?<![\p{L}])(?:yapamadım|yapılamadı|olmadı|bulamadım|bulunamadı|başaramadım|maalesef|couldn['’]?t|could not|can['’]?t|cannot|unable|failed|wasn['’]?t able)/iu;

/** Is this a small job ("looks small": the talker's SIZE line, or a short command without steps or a question)? */
export function looksSmall(size, text) {
  if (size) return size === 'small';
  const t = String(text || '').trim();
  return t.split(/\s+/).filter(Boolean).length <= 8 && !MANY_STEPS.test(t) && !ASKING.test(t);
}

/**
 * The small model to try first, or '' (another brain, the "Güçlü" model, a big job, turned off).
 * Off by default (2026-12-17): in real use small jobs through Haiku first took 20.1 s, 15.5 s, and 10.3 s plus
 * 6.4 s more after handing over to Sonnet, while Sonnet alone did comparable jobs in 4.7–7.3 s. The setting stays:
 * brain.providers.claude-code.smallModel "claude-haiku-4-5" turns it on.
 */
function smallModelFor({ brain, model, size, text, drawing }) {
  if (brain.id !== 'claude-code' || drawing) return '';
  const p = config().brain.providers['claude-code'] || {};
  const small = p.smallModel ?? '';
  if (!small || (model && model !== p.model) || small === (model || p.model)) return '';
  return looksSmall(size, text) ? small : '';
}

async function smallFirst({ small, asked, runBrain, model, emit, signal }) {
  const ctl = new AbortController();
  const stopAll = () => ctl.abort();
  signal?.addEventListener('abort', stopAll, { once: true });
  const did = [];
  let tools = 0;
  let tooLong = false;
  let first;
  let why = '';
  try {
    first = await runBrain({
      message: `${asked}\n\n${T('[Bu iş küçük görünüyor: kısa yoldan yap. Yapamıyorsan ya da emin değilsen sadece ESCALATE yaz.]', '[This job looks small: do it the short way. If you can\'t, or you are not sure, write only ESCALATE.]')}`,
      model: small,
      signal: ctl.signal,
      onEvent: ev => {
        if (ev.type === 'tool') {
          tools++;
          if (tools > SMALL_MAX_TOOLS && !tooLong) { tooLong = true; ctl.abort(); return; }
        }
        if (ev.type === 'tool_result' && !ev.isError) did.push(ev.name);
        if (!tooLong) emit(ev);
      }
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    why = tooLong ? '' : String(err.message || err).split('\n')[0];
  } finally {
    signal?.removeEventListener('abort', stopAll);
  }
  if (signal?.aborted) return first || { out: { text: T('Durduruldu.', 'Stopped.'), stopped: true }, usedModel: small };
  const text = first?.out?.text || '';
  if (first && !tooLong && !first.out.stopped && !GAVE_UP.test(text)) return first;
  why = tooLong ? T(`${SMALL_MAX_TOOLS} araç çağrısında bitmedi`, `not done after ${SMALL_MAX_TOOLS} tool calls`) : why || (/ESCALATE/.test(text) ? T('daha güçlü model istedi', 'asked for a stronger model') : clip(text, 120));
  const name = MODEL_NAMES[small] || small;
  emit({ type: 'status', text: T(`${name} bitiremedi (${why}); ${thinker({ id: 'claude-code' }, model)} devam ediyor.`, `${name} didn't finish (${why}); ${thinker({ id: 'claude-code' }, model)} goes on.`) });
  const brainNote = T(`[Hızlı model (${name}) bu işe başladı${did.length ? ` ve şunları yaptı: ${did.join(', ')}` : ''}; bitiremedi (${why}). Yapılanları tekrarlama; kalanı sen yap.]`,
    `[The fast model (${name}) started this job${did.length ? ` and did: ${did.join(', ')}` : ''}; it didn't finish (${why}). Don't redo what was done; do the rest.]`);
  const second = await runBrain({ message: `${asked}\n\n${brainNote}`, model });
  return { out: { ...second.out, escalated: true }, usedModel: second.usedModel };
}

const sources = () => T(
  { bar: 'çubuk', window: 'pencere', voice: 'ses', cli: 'terminal', timer: 'zamanlayıcı', phone: 'telefon (iMessage)' },
  { bar: 'bar', window: 'window', voice: 'voice', cli: 'terminal', timer: 'timer', phone: 'phone (iMessage)' }
);

/**
 * chat: false keeps the command out of the chats (tests, jevis_do from other
 * Claude sessions). chatId picks a chat; otherwise the current one is used.
 */
/**
 * decision: the fast path's judgment asked already (core/talk.js asks it next to the talker); note: a line
 * for the brain only (what the talker understood), not shown in the chat.
 */
/**
 * command: what the fast path reads when it differs from what the user said (the talker mended a misheard word or
 * filled in "onu" from the conversation); the chat keeps the user's own words.
 */
/**
 * size: how big the job looks, from the talker's SIZE line ('small' | 'big'); null: judged from the words (a short
 * command is small). A small job with the "Hızlı" model runs on the small model (Haiku) first: smallFirst().
 * learn: (tests) the learner, run after the answer is out (the done event has a `learning` promise, not enumerable).
 */
export async function runCommand({ text, command = '', brainId = config().brain.default, sessionId, fast = true, model, effort, onEvent = () => {}, signal, brainOverride, chatId, switchChat = true, source, marks: withMarks = false, decision, note = '', size = null, learn = learnFromRun, sense = screenSense(), chat: useChat = process.env.JEVIS_NO_CHAT !== '1' }) {
  const started = Date.now();
  const runId = `run-${Date.now().toString(36)}`;
  const finish = (out, extra = {}) => ({ type: 'done', runId, ms: Date.now() - started, ...out, ...extra });
  // "Yeni sohbet": a clean page, nothing else to do.
  if (useChat && NEW_CHAT.test(text)) {
    const fresh = newChat();
    return finish({ text: T('Yeni sohbet açıldı. Ne yapayım?', 'New chat started. What should I do?') }, { newChat: true, chat: { id: fresh.id, title: T('Yeni sohbet', 'New chat') } });
  }
  const previousRun = process.env.JEVIS_RUN_ID;
  process.env.JEVIS_RUN_ID = runId; // every logged action of this run carries it
  saveState({ lastRunId: runId });
  clearStop(); // a new command from the user means "go on"
  const chat = useChat ? currentChat(chatId, { switchTo: switchChat }) : null;
  // Who is asking, for the action log: the app itself and where the command came from.
  const previousCaller = process.env.JEVIS_CALLER;
  process.env.JEVIS_CALLER = `${APP_NAME} · ${sources()[source] || source || T('komut', 'command')}`;
  const previousChat = process.env.JEVIS_CHAT_ID;
  if (chat) process.env.JEVIS_CHAT_ID = chat.id; // a timer set now remembers the chat it was asked in
  else delete process.env.JEVIS_CHAT_ID;
  if (chat) addUser(chat, text, source);
  const steps = [];
  const emit = ev => { if (ev.type === 'tool') steps.push(stepText(ev.name, ev.args)); onEvent(ev); };
  // Into the chat, with how it was done; the answer names the chat.
  const record = (done, via) => {
    // (the island at the notch reads it: every end of a job writes its final state; a trigger's failed step is an error)
    setActivity(done.stopped ? 'idle' : done.failed ? 'error' : 'done');
    if (!chat) return done;
    addAnswer(chat, { text: done.text || '', via, steps, ms: done.ms, runId, model: done.model, ok: !done.stopped });
    return { ...done, chat: { id: chat.id, title: chat.title } };
  };
  // A question about the user's drawing (the pen): it goes to the brain, which looks at the drawing first.
  const drawing = withMarks ? marks.current() : null;
  if (drawing) {
    marks.setQuestion(text, source || 'bar', drawing.id);
    fast = false;
  }
  try {
    const recipe = drawing ? null : recipeCall(text);
    if (recipe) {
      const out = await runRecipeWithHandoff({ ...recipe, brain: getBrain(brainId), onEvent: emit, signal, model, effort });
      return record(finish(out, { recipe: recipe.name, brain: brainId, stopped: Boolean(out.stopped) }), 'recipe');
    }
    const brainFor = () => brainOverride || getBrain(brainId);
    const learning = fast && config().learn?.enabled !== false; // (the learner runs after the answer: learning0)
    if (fast) {
      // What Handry said just before, so an answer to it isn't taken for a new command.
      const before = chat?.entries.slice(0, -1).findLast(e => e.role === 'jevis');
      const previous = before && Date.now() - before.at < 10 * 60 * 1000 ? String(before.text || '').slice(0, 400) : '';
      const quick = await tryFast(command || text, emit, { previous, decision });
      // answer: the result is what was asked for (core/router.js ANSWERS); failed: a trigger's step didn't work
      if (quick.handled) return record(finish({ text: quick.text }, { fast: true, fastVia: quick.via, steps: quick.steps, ...(quick.answer ? { answer: true } : {}), ...(quick.failed ? { failed: true } : {}) }), 'fast');
      if (quick.learned && learning) {
        const { recipe: task, vars } = quick.learned;
        const brain = brainFor();
        const out = await runRecipeWithHandoff({ name: task.name, vars, brain, onEvent: emit, signal, model, effort, doneText: T('Tamam, öğrendiğim yoldan yaptım.', 'Done, the way I learned it.') });
        if (!out.stopped) recordOutcome(task.name, Boolean(out.ok));
        return record(finish(out, { recipe: task.name, learnedReplay: true, brain: out.handedOff ? brain.id : undefined, stopped: Boolean(out.stopped) }), 'learned');
      }
      if (quick.note) emit({ type: 'status', text: quick.note });
      // a sentence whose first steps the fast path did: the brain goes on from there
      if (quick.brainNote) note = [note, quick.brainNote].filter(Boolean).join('\n');
      if (command && command !== text) note = [note, T(`[Konuşan model bunu şöyle anladı: ${command}]`, `[The talker understood this as: ${command}]`)].filter(Boolean).join('\n');
    }
    let brain = brainFor();
    // What is prepared before the brain starts, all at once (it was one after the other): is the brain there, the
    // screen block (a read at most 5 s old, waiting up to 700 ms for one), the front app and the Chrome tab (≤ 600 ms)
    const usableP = brain.available ? brain.available().catch(err => ({ ok: false, reason: err.message })) : Promise.resolve({ ok: true });
    const seenP = drawing ? Promise.resolve('') : screenSeen(sense, source);
    const nowP = chat ? screenNow() : Promise.resolve('');
    // The chosen AI isn't connected: another one the user signed in to takes the job (said in a status line). With
    // none at all, say what to do instead of an error from a program that isn't there.
    const usable = await usableP;
    if (!usable.ok) {
      const other = brainOverride ? null : await otherUsableBrain(brain.id);
      if (!other) {
        return record(finish({ text: T(`Bu iş için bir yapay zekâ gerekiyor ve henüz bağlı değil. Ses, müzik, uygulama açma gibi basit komutları onsuz yapabilirim. Claude, ChatGPT ya da Gemini'yi bağlamak için menüden ${APP_NAME} › Kurulum'u aç.`,
          `This needs an AI, and none is connected yet. I can do simple commands like volume, music or opening apps without one. To connect Claude, ChatGPT or Gemini, open ${APP_NAME} › Setup in the menu.`) }, { noBrain: true }), 'fast');
      }
      emit({ type: 'status', text: T(`${brain.label} bağlı değil (${usable.reason}); bunu ${other.label} yapıyor.`, `${brain.label} isn't connected (${usable.reason}); ${other.label} does this one.`) });
      brain = other;
    }
    const [seen, onScreen] = await Promise.all([seenP, nowP]);
    let asked = (drawing ? `${text}\n\n${T('[Kullanıcı ekranda bir yer çizdi/işaretledi ve bunu onun hakkında soruyor: önce screen_marks çağır.]', '[The user drew on / marked something on the screen and asks this about it: call screen_marks first.]')}`
      : text) + (note ? `\n\n${note}` : '');
    if (seen) asked += `\n\n${seen}`;
    if (backgroundLine()) asked += `\n\n${backgroundLine()}`; // "arkada çalış" (core/background.js)
    if (showOnlyOn()) asked += `\n\n${showOnlyLine()}`; // "sadece göster" modu (guard/show-only.js)
    // one brain run in the chat's own session for that model, told what happened without it and what is on screen now
    const runBrain = async ({ message, model: m, onEvent: ev = emit, signal: sig = signal }) => {
      const usedModel = brain.id === 'claude-code' ? (m || config().brain.providers['claude-code']?.model) : undefined;
      emit({ type: 'status', text: T(`${thinker(brain, m)} düşünüyor…`, `${thinker(brain, m)} is thinking…`) });
      setActivity('thinking');
      const key = `${brain.id}|${usedModel || m || ''}`;
      const turn = chat ? brainTurn(chat, message, { key, screen: onScreen }) : { message, sessionId, fresh: !sessionId };
      const out = await brain.run({ text: withNow(turn.message), sessionId: turn.sessionId, onEvent: ev, signal: sig, model: m, effort });
      if (chat) brainDone(chat, { sessionId: out.sessionId, key, fresh: turn.fresh });
      return { out, usedModel };
    };
    const small = smallModelFor({ brain, model, size, text: command || text, drawing });
    const { out, usedModel } = small ? await smallFirst({ small, asked, runBrain, model, emit, signal }) : await runBrain({ message: asked, model });
    const done = record(finish({ text: out.text, sessionId: out.sessionId }, { brain: brain.id, model: usedModel, stopped: Boolean(out.stopped), ...(small ? { smallFirst: out.escalated ? 'escalated' : 'done' } : {}) }), 'brain');
    // The answer first, learning after (it took 0.4-1 s before the answer went out): next time the same task (with
    // other details) runs without the brain. Its result: done.learning (a promise; not sent anywhere).
    const learned = learning0(learn, { on: learning && !out.stopped && !signal?.aborted, command: text, runId, answer: out.text });
    Object.defineProperty(done, 'learning', { value: learned, enumerable: false });
    return done;
  } catch (err) {
    setActivity(signal?.aborted ? 'idle' : 'error');
    if (chat) addAnswer(chat, { text: signal?.aborted ? T('Durduruldu.', 'Stopped.') : T(`Olmadı: ${err.message}`, `That did not work: ${err.message}`), via: 'error', steps, runId, ok: false });
    throw err;
  } finally {
    if (previousRun === undefined) delete process.env.JEVIS_RUN_ID;
    else process.env.JEVIS_RUN_ID = previousRun;
    if (previousChat === undefined) delete process.env.JEVIS_CHAT_ID;
    else process.env.JEVIS_CHAT_ID = previousChat;
    if (previousCaller === undefined) delete process.env.JEVIS_CALLER;
    else process.env.JEVIS_CALLER = previousCaller;
  }
}
