// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Fast path: the sure rules (core/quick.js, with what Handry knows about this
// Mac) settle the plain commands in milliseconds; for the rest Jev decides in
// one request what kind of command this is and the details it needs (volume
// level, music action…), and whether it is a task Handry learned before
// (core/learn.js). Simple commands then run straight through the Handry tools
// and learned tasks replay, without asking an LLM. A sentence of several
// simple steps ("Safari'yi aç, sonra şunu yaz: …") runs step by step, each
// checked before the next; a step that can't be done hands the rest to the brain.
// Anything longer or unclear goes to the brain, and so does anything that is
// not a plain "do this now": chatting, a complaint or a correction, an answer
// to what Handry asked, or something for later (timers are set by rules here,
// or by the brain with schedule_task).
import * as jev from './jev.js';
import { parseSchedule, listJobs, cancelJobs, describe } from './timers.js';
import { callTool } from './tools.js';
import { installedApps, apps as runningApps } from '../hands/desktop.js';
import { listLearned, learnedQuestion, matchLearned } from './learn.js';
import { pickSpan } from './spans.js';
import * as local from './nojev.js';
import * as quick from './quick.js';
import { choices, resolveName, soundsLike } from './computer.js';
import { profileChromePids } from '../hands/browser.js';
import { frontmost } from '../hands/desktop.js';
import * as memory from './memory.js';
import { arrowsFor, setArrowMode } from './arrows.js';
import { cursorSetting, setCursor } from './cursor.js';
import { silentOn, setSilent } from './silent.js';
import { watchSetting, setWatch } from './watch.js';
import { sightMode, setSightMode } from './sight.js';
import { direct } from '../guard/direct.js';
import { requestPreset, presetLabel } from './presets.js';
import { claudeSessions } from '../hands/claude-sessions.js';
import { T } from './i18n.js';
import { startLoop, stopLoop, startLine } from './loop.js';
import { addTrigger, listTriggers, removeTriggers, refusedPhrase, triggerFailed, MAX_TRIGGERS, MAX_WORDS } from './triggers.js';
import { isStopped } from '../guard/stop.js';
import * as profiles from './profiles.js';
import { showOnlyOn, setShowOnly } from './show-only.js';
import { routeVerdict } from '../guard/show-only.js';
import { siteAddressIn, addressIn } from './webaddress.js';
import { keyFits, keyNeedsApp } from './appkeys.js';

const ROUTE = {
  type: 'choice',
  instructions: 'The user gave their Mac assistant the spoken or typed `command`. Which kind of command is it? Judge `command` by its own words only (not `previous`). Choose the single best option; pick needs_brain whenever it asks for more than one thing or does not say what to do.',
  criteria: {
    volume: 'Change the sound volume: set a level or percentage, or make it louder or quieter. In Turkish "sesi aç" means louder, not opening an app (e.g. "sesi yüzde 30 yap", "sesi kıs", "sesi biraz aç", "sesi sonuna kadar aç", "set the volume to 30%", "turn it down a bit")',
    mute: 'Mute the sound or unmute it (e.g. "sessize al", "sesi geri aç", "mute", "unmute the sound")',
    music: 'Control the music player without naming what to play: play, pause, resume, next song or previous song (e.g. "sonraki şarkı", "müziği durdur", "next song", "pause the music")',
    spotify_play: 'Play something named on Spotify: a song, an artist, an album, a playlist, or the liked songs (e.g. "Spotify\'da Tarkan çal", "beğendiğim şarkıları çal", "Space Echo listesini çal", "play Taylor Swift on Spotify", "play my liked songs")',
    now_playing: 'Ask which song is playing right now (e.g. "what song is this")',
    app_open: 'Open, launch or switch to one Mac application (e.g. "Spotify\'ı aç", "VS Code\'a geç", "hesap makinesini aç", "open Safari", "switch to VS Code")',
    app_quit: 'Quit or close one Mac application (e.g. "quit Xcode")',
    web_open: 'Open one website in the browser (e.g. "YouTube\'u aç", "github.com\'a git", "open YouTube", "go to github.com")',
    web_search: 'Search the web or YouTube for something (e.g. "Google\'da hava durumu ara", "search Google for the weather", "look up lofi music on YouTube")',
    page_click: 'Click one visible thing (a link, tab or button) on the web page that is already open in the browser the assistant uses; only a click',
    press_named: 'Press or click one named button, menu item, tab or option in the Mac app that is in front (e.g. "Kaydet\'e bas", "Dosya menüsünden Yeni\'ye tıkla", "New Session\'a tıkla", "click Save", "press the Export button")',
    open_item: 'Open one folder, file or project by its name, optionally with a named app (e.g. "indirilenler klasörünü aç", "jev projesini VS Code\'da aç", "Marketing klasörünü VS Code ile aç", "open my Downloads folder", "open the jev project in VS Code")',
    settings_open: 'Open one System Settings pane (e.g. "Bluetooth ayarlarını aç", "Wi-Fi ayarlarına git", "open the Bluetooth settings")',
    claude_open: 'Open a new Claude Code session (a Claude tab) in VS Code, with nothing to tell it yet (e.g. "Claude oturumu aç", "yeni bir Claude sekmesi aç", "open a new Claude Code session")',
    space_switch: 'Move to another desktop (Space): left, right, the next one or a numbered one (e.g. "sağdaki masaüstüne geç", "başka bir ekrana geç", "masaüstü 2\'ye geç", "switch to the next desktop")',
    window_action: 'One window or tab action in the app in front: new tab, close the tab, new window, close the window, next or previous tab, reload, go back or forward, full screen, minimize, maximize, snap the window left or right (e.g. "yeni sekme aç", "sekmeyi kapat", "sayfayı yenile", "pencereyi sola yasla", "open a new tab")',
    type_text: 'Type a text that the command itself gives, quoted or after a colon, into the field that has the focus (e.g. "şunu yaz: merhaba dünya", "\'toplantı notları\' yaz", "type: hello world"); not writing or sending a message to someone',
    brightness: 'Change the screen brightness (e.g. "parlaklığı artır", "ekranı biraz karart", "brightness to 50%", "make the screen brighter")',
    dark_mode: 'Switch between dark and light mode',
    lock_screen: 'Lock the screen now (not shutting down or sleeping the Mac)',
    screenshot: 'Take a screenshot of the whole screen',
    note_add: 'Write down one short note in Notes (e.g. "not al: yarın kargo gelecek", "notlarıma süt almayı ekle", "take a note: the package comes tomorrow", "add buy milk to my notes")',
    calendar_show: 'Ask what is on the calendar today, tomorrow or this week (only asking, not adding)',
    reminders_show: 'Ask which reminders or to-dos are open (only asking, not adding)',
    needs_brain: 'Anything else: more than one step, writing a text the assistant has to come up with, sending a message, filling forms, reading or summarizing, finding, moving or changing files, adding reminders or events, questions, or anything unclear'
  }
};

// Asked in the same request: only a plain "do it now" goes down the fast path.
const INTENT = {
  type: 'choice',
  instructions: 'What is the user doing with `command`? `previous` is what the assistant said to the user just before (empty if nothing recent).',
  criteria: {
    do_now: 'Telling the assistant to do something on the Mac right now, or asking it to show something now (e.g. "sesi kıs", "sesi sonuna kadar aç", "Spotify\'ı aç", "ekranı kilitle", "şu an hangi şarkı çalıyor", "yarın takvimde ne var", "turn the volume down", "lock the screen", "what\'s on my calendar tomorrow"); writing a note or a reminder text now counts even if the text mentions another day (e.g. "not al: yarın kargo gelecek", "note: the package comes tomorrow")',
    do_later: 'Telling the assistant to do something at a later time or when something happens (e.g. "saat 3\'te ekranı kilitle", "10 dakika sonra hatırlat", "işler bitince bilgisayarı kapat", "lock the screen at 3", "remind me in 10 minutes", "shut down the Mac when the work is done")',
    reply: 'Answering, correcting or clarifying what the assistant said or asked in `previous` (e.g. "hayır öyle değil", "ikisi de", "kapatma, sadece kilitle", "no, not like that", "both", "don\'t shut it down, just lock it"), or pointing back to something earlier without naming it (e.g. "bunu bir daha yap", "aynısını yap", "onu da", "tekrar dene", "do that again", "the same again", "that one too", "try again")',
    chat: 'Greeting, chatting, a complaint (e.g. "anlamadın", "cümleyi okumadın", "you didn\'t get it"), a question about the assistant itself or about the conversation (e.g. "ne dedim sana", "neler yapabilirsin", "böyle bir becerin var mı", "what did I tell you", "what can you do"), or saying what not to do'
  }
};

// Asked in the same request; only the answer for the chosen route is used.
const DETAILS = {
  volume_how: {
    type: 'choice',
    instructions: 'If `command` changes the volume or the screen brightness, how?',
    criteria: {
      number: 'It gives a number or a percentage',
      up: 'Louder, turn it up, a bit higher ("sesi aç", "biraz aç", "yükselt", "turn it up")',
      down: 'Quieter, turn it down, a bit lower ("sesi kıs", "azalt", "turn it down")',
      max: 'As loud as possible, full volume ("sonuna kadar", "en yüksek", "all the way up")',
      low: 'Very quiet, low volume',
      half: 'Medium, half volume'
    }
  },
  unmute: { type: 'noul', instructions: 'Does `command` ask to turn the sound back on (unmute) rather than to mute it?' },
  music_action: {
    type: 'choice',
    instructions: 'If `command` controls music, which control is it?',
    criteria: {
      play_pause: 'Play, pause, resume or stop',
      next_track: 'Next song, skip',
      previous_track: 'Previous song, go back'
    }
  },
  on_youtube: { type: 'noul', instructions: 'Does `command` ask to search on YouTube (videos) rather than a general web search?' },
  liked: { type: 'noul', instructions: 'Does `command` ask to play the user\'s liked or saved songs (Beğenilen Şarkılar, Liked Songs), rather than something named?' },
  calendar_when: {
    type: 'choice',
    instructions: 'If `command` asks about the calendar, for when?',
    criteria: { today: 'Today', tomorrow: 'Tomorrow', week: 'This week or the next days' }
  },
  space_how: {
    type: 'choice',
    instructions: 'If `command` moves to another desktop (Space), which one?',
    criteria: { right: 'The one on the right, the next one, another one', left: 'The one on the left, the previous one', number: 'A numbered one ("masaüstü 2", "desktop 3")' }
  },
  window_how: {
    type: 'choice',
    instructions: 'If `command` is a window or tab action, which one?',
    criteria: {
      new_tab: 'Open a new tab', close_tab: 'Close the tab', new_window: 'Open a new window', close_window: 'Close the window', next_tab: 'The next tab',
      previous_tab: 'The previous tab', reload: 'Reload or refresh the page', back: 'Go back a page', forward: 'Go forward a page', full_screen: 'Full screen',
      minimize: 'Minimize the window', maximize: 'Maximize or enlarge the window', left_half: 'Snap the window to the left half', right_half: 'Snap the window to the right half'
    }
  }
};

const MIN_CONFIDENCE = 0.6;

// Well-known sites said by name ("YouTube'u aç", "open YouTube") → address.
const sites = () => ({
  youtube: 'youtube.com', google: 'google.com', gmail: 'mail.google.com', github: 'github.com', twitter: 'x.com',
  instagram: 'instagram.com', facebook: 'facebook.com', linkedin: 'linkedin.com', reddit: 'reddit.com', netflix: 'netflix.com',
  whatsapp: 'web.whatsapp.com', chatgpt: 'chatgpt.com', claude: 'claude.ai', wikipedia: 'wikipedia.org', vikipedi: 'tr.wikipedia.org',
  'hacker news': 'news.ycombinator.com', 'app store connect': 'appstoreconnect.apple.com', amazon: T('amazon.com.tr', 'amazon.com'),
  trendyol: 'trendyol.com', hepsiburada: 'hepsiburada.com', sahibinden: 'sahibinden.com', 'ekşi': 'eksisozluk.com', eksi: 'eksisozluk.com',
  'google drive': 'drive.google.com', 'google maps': 'maps.google.com', harita: 'maps.google.com', twitch: 'twitch.tv', figma: 'figma.com',
  'google docs': 'docs.google.com', 'google calendar': 'calendar.google.com', 'youtube music': 'music.youtube.com', ebay: 'ebay.com', imdb: 'imdb.com',
  'stack overflow': 'stackoverflow.com', pinterest: 'pinterest.com', tiktok: 'tiktok.com', outlook: 'outlook.live.com', 'new york times': 'nytimes.com', bbc: 'bbc.com'
});

function siteIn(command) {
  // a dotted word is a site only when it is one ("github.com"); "rapor.pdf" and "main.py" are files (core/webaddress.js)
  const domain = siteAddressIn(command);
  if (domain) return domain;
  if (addressIn(command)?.kind === 'file') return null;
  const key = siteKey(command);
  return key ? sites()[key] : null;
}

/** The well-known site's name said in a command ("youtube", "google drive"), longest first; null when none is said. */
function siteKey(command) {
  const lower = [command.toLocaleLowerCase('tr'), command.toLowerCase()];
  return Object.keys(sites()).sort((a, b) => b.length - a.length).find(k => lower.some(l => l.includes(k))) || null;
}

// "Google'da 'mac mini fiyatları' ara" → "mac mini fiyatları"; "look up lofi music on YouTube" → "lofi music"
// Words around a spoken search that are not what is searched for ("Enes Kirazoğlu yaz bakayım bir aratalım onu").
const SEARCH_FILLER = /(?<![\p{L}\d])(?:yaz|yazıp|yazsana|yazar mısın|bakayım|bakalım|bakıyım|bir|bi|aratalım|arayalım|aratsana|arasana|arar mısın|aratır mısın|onu|şunu|bunu|lütfen|hadi|şimdi|kardeş|dostum|ya|diye|için|bana|videoları|videolarını|kanalını|kanalı)(?![\p{L}\d])/giu;
const BROWSERS = { 'com.apple.Safari': 'Safari', 'com.google.Chrome': 'Google Chrome', 'company.thebrowser.Browser': 'Arc', 'org.mozilla.firefox': 'Firefox', 'com.microsoft.edgemac': 'Microsoft Edge', 'com.brave.Browser': 'Brave Browser', 'com.operasoftware.Opera': 'Opera', 'com.vivaldi.Vivaldi': 'Vivaldi' };

/**
 * The user's own browser when it is the app in front (or the app a step before opened): { app, title }, or null
 * when the front app is no browser or is Handry's own Chrome. "YouTube'a gir" said while Safari is in front
 * opens there, not in Handry's Chrome.
 */
async function userBrowser(ctx = {}) {
  const f = await front().catch(() => null);
  if (ctx.app) {
    const hit = Object.values(BROWSERS).find(n => n.toLowerCase() === String(ctx.app).toLowerCase());
    if (hit) return { app: hit, title: f && BROWSERS[f.bundleId] === hit ? String(f.window || '') : '' };
  }
  if (!f || !BROWSERS[f.bundleId]) return null;
  if (/^com\.google\.Chrome/.test(f.bundleId) && await handryChromeInFront()) return null;
  return { app: BROWSERS[f.bundleId], title: String(f.window || '') };
}

// A sentence about watching or listening is YouTube's; one about a game, a site, a download or a price is not, even
// with a YouTube page in front.
const NOT_WATCHING = /(?<![\p{L}])(?:oyun\p{L}*|oyna\p{L}*|games?|gaming|site\p{L}*|website|indir\p{L}*|download\p{L}*|fiyat\p{L}*|prices?|satın|buy)(?![\p{L}])/iu;
const WATCHING = /(?<![\p{L}])(?:izle\p{L}*|seyret\p{L}*|video\p{L}*|şarkı\p{L}*|dinle\p{L}*|klip\p{L}*|klib\p{L}*|kanal\p{L}*|müzi[kğ]\p{L}*|fragman\p{L}*|watch\p{L}*|videos?|songs?|listen\p{L}*|clips?|channels?|music|trailers?)(?![\p{L}])/iu;

/**
 * Is a web search a YouTube search? When the words say YouTube (or Jev hears it so: `onYouTube`), or when the page in
 * front in the user's browser is YouTube and the sentence is about watching or listening, or names nothing else
 * ("Enes Kirazoğlu arat" there, 2026-11-14); not when it is about a game, a site, a download or a price ("2024
 * oyununu aç"). Never when the sentence names Google (Google Chrome too) or says it is not YouTube ("YouTube'dan
 * değil", "not on YouTube"); "Google'dan değil" is YouTube. (2026-12-17: "Google Chrome'dan 2024 oyununu aç"
 * searched YouTube because a YouTube video was in front.)
 */
export function searchesYouTube(command, onYouTube, own = null) {
  const c = String(command).toLocaleLowerCase('tr');
  if (/youtube\S*\s+(?:değil|olmasın|olmaz)|not (?:on |in |from )?youtube/iu.test(c)) return false;
  if (/google\S*\s+(?:değil|olmasın|olmaz)|not (?:on |in |from |with )?google/iu.test(c) && (/youtube/i.test(c) || WATCHING.test(c) || /youtube/i.test(own?.title || ''))) return true;
  if (/google/i.test(c)) return false;
  if ((onYouTube ?? (/youtube/i.test(c) ? 1 : 0)) >= 0.5) return true;
  return Boolean(own && /youtube/i.test(own.title) && (WATCHING.test(c) || !NOT_WATCHING.test(c)));
}

function searchQuery(command) {
  const quoted = command.match(/["“'‘]([^"”'’]{2,})["”'’]/)?.[1];
  if (quoted) return quoted.trim();
  let query = command
    .replace(SEARCH_FILLER, ' ')
    .replace(/\b(google|youtube|internet|web)\s*'?(da|de|ta|te|dan|den)?\b/gi, ' ')
    .replace(/(?<![\p{L}\d])(araştır|aratır mısın|arat|ara|bul|search)(?=\s|$)/giu, ' ')
    .replace(/[,.!?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // only an ending or a filler was left ("da", "bir"): nothing to search for
  if (query.length < 3 && !/\d/.test(query)) return '';
  // English: the words around the query ("search Google for …", "… on YouTube")
  if (/\b(search|look\s+(up|for)|find)\b|^\s*google\s+(?!['’])/i.test(command)) {
    query = query
      .replace(/^(?:(?:please|can you|could you|would you|go|and|look\s+up|look\s+for|find|search|for|me)\s+)+/i, '')
      .replace(/(?:\s+(?:on|in|at|the web|online|for me|please))+[.!?]?$/i, '')
      .trim();
  }
  return query;
}

async function pickApp(command, { running = false } = {}) {
  const names = running
    ? (await runningApps()).map(a => a.name)
    : [...new Set([...(await runningApps()).map(a => a.name), ...installedApps()])];
  const pick = await jev.pickOption('Mac application the user means', command, names);
  if (pick.index === null || !jev.isConfident(pick)) return null;
  return names[pick.index];
}

// Tests run the fast path against stand-ins: nothing on the Mac is touched (tests/speed-e2e.mjs).
let fakes = null;
/** Tests: { callTool(name, args), frontmost() } instead of the real ones; null puts the real ones back. */
export function useFakes(f) { fakes = f; lastDone = null; profiles.forgetFront(); }
const front = () => (fakes?.frontmost ? fakes.frontmost() : frontmost());

/**
 * App profiles (core/profiles.js) need the app in front when the sure rules decide: asked (≤ 250 ms) only when the
 * words could be a profile command somewhere and nothing was noted in the last 300 ms.
 */
async function noteFrontFor(command) {
  // (a test's own server, JEVIS_HOME set, never asks the real Mac unless JEVIS_PROFILES=on; JEVIS_PROFILES=off: never)
  if (!fakes && (process.env.JEVIS_PROFILES === 'off' || (process.env.JEVIS_HOME && process.env.JEVIS_PROFILES !== 'on'))) return;
  // (an app's profile commands, and the keys that mean something only in some apps: "yenile", "geri git", "yeni sekme", zoom)
  if (profiles.frontFresh(300) || !(profiles.mayBeProfile(command) || quick.needsFront(command))) return;
  const f = await Promise.race([front().catch(() => null), sleep(250).then(() => null)]);
  profiles.noteFront(f);
}

/** Jev picks one of the things Handry knows on this Mac (folders, projects, Settings panes…) for a sentence the rules couldn't read. */
async function pickThing(command, kinds, field) {
  if (jev.jevOff()) return null;
  const list = choices(kinds);
  if (!list.length) return null;
  const pick = await jev.pickOption(field, command, list.map(c => c.label));
  return pick.index !== null && jev.isConfident(pick) ? list[pick.index] : null;
}

/** Runs one tool as a visible step; returns its text, or throws on error. */
async function step(onEvent, name, args) {
  onEvent({ type: 'tool', name, args });
  const result = await (fakes?.callTool || callTool)(name, args);
  const text = result.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
  onEvent({ type: 'tool_result', name, text, isError: Boolean(result.isError) });
  if (result.isError) throw new Error(text);
  return text;
}

const firstLine = text => String(text).split('\n')[0];

// The page guard notices logins, 2FA and CAPTCHAs ("⚠️ …"): tell the user.
const needsUserNote = text => (String(text).includes('⚠️') ? T(' Sayfa giriş ya da doğrulama (CAPTCHA) istiyor; tarayıcıda senin halletmen gerekiyor.', ' The page wants a login or a check (CAPTCHA); you need to do that in the browser.') : '');
// The page title in a browser tool's result: "Şu an: <title> (<url>)" / "Now: <title> (<url>)"
const pageTitle = text => text.match(/(?:Şu an|\bNow): (.+?) \(/)?.[1];

/**
 * What kind of command this is: { route, confidence, intent, answers, args?, ms, local?, certain?, mended? }.
 * The sure rules (core/quick.js) first, in milliseconds, with or without Jev; a short sentence the speech
 * recognizer got wrong is mended by its sound first ("Sissifulle" → "sesi fulle"); then Jev, or without a Jev
 * key the plainer rules (core/nojev.js).
 */
export async function classify(command, learned = listLearned(), { previous = '', sureOnly = false } = {}) {
  await noteFrontFor(command);
  const sure = sureDecision(command);
  if (sure) return sure;
  // sureOnly (the pilot takes what the sure rules don't settle): no Jev, no loose reading
  if (sureOnly) return { route: 'needs_brain', confidence: 0, intent: 'do_now', answers: {}, ms: 0, local: true, sureOnly: true };
  // Without Jev the rules decide (core/nojev.js); learned tasks need Jev to match, so they wait.
  if (jev.jevOff()) return local.classify(command, { previous, apps: installedApps(), siteIn, siteKey });
  const question = learnedQuestion(learned);
  const { answers, ms } = await jev.ask({ command, previous }, { route: ROUTE, intent: INTENT, ...DETAILS, ...(question ? { learned: question } : {}) });
  let route = answers.route?.choice || 'needs_brain';
  // "videoyu oynat", "pause the video" are about the video, not Spotify or the Music app: the brain presses its button
  if ((route === 'spotify_play' || route === 'music') && local.namesVideo(command)) route = 'needs_brain';
  return { route, confidence: answers.route?.confidence ?? 0, intent: answers.intent?.choice || 'do_now', answers, ms };
}

/** The sure rules' decision (mending a misheard short sentence first when they don't know it), or null. */
export function sureDecision(command) {
  const decide = text => {
    const q = quick.quickStep(text, { siteIn, siteKey, front: profiles.knownFront() });
    return q && { route: q.route, confidence: 1, intent: 'do_now', answers: {}, args: q.args, ms: 0, local: true, certain: true };
  };
  const sure = decide(command);
  if (sure) return sure;
  const mended = quick.mendHeard(command);
  const again = mended && decide(mended.text);
  return again ? { ...again, mended } : null;
}

/** Does this decision go down the fast path? */
/**
 * Routes whose result is itself the answer the user asked for (it reads something out): Handry says these. Every
 * other fast-path result is a report of what was done ("Kaydırıldı: aşağı.") and stays quiet in voice mode
 * (core/talk.js; voice.confirmations: true says them all). The done event carries answer: true for these.
 */
export const ANSWERS = new Set(['apps_list', 'claude_list', 'now_playing', 'memory', 'trigger_list', 'calendar_show', 'reminders_show']);
/** memory is an answer when it lists or searches, not when it keeps or forgets something. */
const isAnswer = (route, decision, command) => ANSWERS.has(route) && (route !== 'memory' || ['list', 'search'].includes((decision?.args?.action ? decision.args : memory.memoryCommand(command))?.action));

export const goesFast = c => c.intent === 'do_now' && c.route !== 'needs_brain' && c.confidence >= MIN_CONFIDENCE;

/**
 * The command as fast-path steps: { steps: [{ text, decision }], fast }. One step for a plain command; a
 * sentence of several plain steps ("Safari'yi aç, sonra şunu yaz: …") is split and each step is decided on
 * its own (the sure rules, Jev for the rest, at the same time). fast: every step goes down the fast path.
 */
export async function planCommand(command, { previous = '', decision = null, learned = listLearned(), sureOnly = false } = {}) {
  // ("kes sonra sil" is two steps only in an app with a profile: the app in front first)
  if (!decision) await noteFrontFor(command);
  const parts = quick.splitSteps(command);
  if (sureOnly) learned = [];
  if (parts.length <= 1) {
    const d = decision || await classify(command, learned, { previous, sureOnly });
    return { steps: [{ text: command, decision: d }], fast: goesFast(d), single: true };
  }
  // a learned task may be a whole sentence of steps ("adını X yap, fiyatı Y seç ve kaydet"): Jev looks at the
  // whole sentence too, at the same time; a learned task it names wins over the steps
  const whole = learned.length && !jev.jevOff() ? (decision ? Promise.resolve(decision) : classify(command, learned, { previous }).catch(() => null)) : null;
  const [decisions, w] = await Promise.all([Promise.all(parts.map(p => classify(p, [], { previous: '', sureOnly }))), whole]);
  // (Jev being sure that it is none of the learned tasks is not a match)
  const named = w?.answers?.learned?.choice;
  if (named && named !== 'none' && w.intent === 'do_now' && jev.isConfident(jev.asPick(w.answers.learned))) return { steps: [{ text: command, decision: w }], fast: true, single: true };
  const steps = parts.map((text, i) => ({ text, decision: decisions[i] }));
  // typing after a web page opened would type into whatever has the focus there: that is the brain's
  const typesAfterWeb = steps.some((st, i) => st.decision.route === 'type_text' && steps.slice(0, i).some(b => b.decision.route === 'web_open'));
  const fast = !typesAfterWeb && steps.every(st => goesFast(st.decision) && quick.CHAINABLE.has(st.decision.route));
  return { steps, fast, chain: true };
}

/**
 * guessFast for core/talk.js: { fast, decision } where decision is the whole plan. sureOnly: the sure rules alone
 * (no Jev, no loose reading: what they don't settle is needs_brain), for when the pilot takes the rest.
 */
export async function judge(command, { previous = '', sureOnly = false } = {}) {
  const plan = await planCommand(command, { previous, sureOnly });
  const learned = plan.single && plan.steps[0].decision.answers?.learned;
  return { fast: plan.fast || Boolean(learned && learned.choice !== 'none' && plan.steps[0].decision.intent === 'do_now' && jev.isConfident(jev.asPick(learned))), decision: plan };
}

const localTime = t => { const d = new Date(t); const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };

// Timers and power commands that the rules in timers.js understood.
async function scheduleFast(parsed, command, onEvent) {
  if (parsed.type === 'list') return { handled: true, answer: true, text: await step(onEvent, 'scheduled_tasks', {}) };
  if (parsed.type === 'cancel') return { handled: true, text: await step(onEvent, 'cancel_scheduled', { all: true }) };
  if (parsed.type === 'negated') {
    // "bilgisayarı kapatma": cancels a waiting shutdown; otherwise it is just talk.
    const gone = cancelJobs(j => parsed.actions.includes(j.action));
    return { handled: true, text: T(`Tamam, yapmıyorum. İptal edildi: ${gone.map(describe).join('; ')}`, `OK, I won't. Cancelled: ${gone.map(describe).join('; ')}`) };
  }
  const args = { action: parsed.action, said: command };
  if (parsed.at) args.at = localTime(parsed.at);
  if (parsed.claude) args.until = { claude_done: true };
  return { handled: true, text: await step(onEvent, 'schedule_task', args) };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Is the app in front Handry's own Chrome (its web pages are clicked with the browser tools)? */
export async function handryChromeInFront() {
  const f = await front().catch(() => null);
  if (!f || !/^com\.google\.Chrome/.test(f.bundleId || '')) return false;
  if (fakes) return Boolean(f.handryChrome);
  try { return profileChromePids().map(Number).includes(Number(f.pid)); } catch { return false; }
}

/** Waits (≤ 3 s) until `app` is in front: the next step types or presses there. */
async function frontIs(app) {
  const want = String(app || '').toLocaleLowerCase('tr');
  // "Calculator" shows as "Hesap Makinesi" on a Turkish Mac: the bundle id settles it
  const bundleId = resolveName(app, { kinds: ['app'] })?.bundleId;
  for (let i = 0; i < 15; i++) {
    const f = await front().catch(() => null);
    const name = String(f?.app || '').toLocaleLowerCase('tr');
    if (name && (name === want || want.includes(name) || (bundleId && f.bundleId === bundleId))) return true;
    await sleep(200);
  }
  return false;
}

// What a scroll's own result says when the window did not change (hands/desktop.js changeLines): there was nothing more
// to scroll to, or the wheel did nothing here.
const NO_CHANGE_LINE = /Pencerede hiçbir şey değişmedi|Nothing changed in the window/;
const nothingMoved = text => NO_CHANGE_LINE.test(String(text || ''));
const NOTHING_MOVED = () => T('Kaydırıldı ama bir şey oynamadı (sonuna gelmiş olabilir)', 'Scrolled, but nothing moved (it may be at the end)');

const amountText = a => (a.level !== undefined ? `%${a.level}` : `${a.delta > 0 ? '+' : ''}${a.delta}`);

/**
 * Does one decided step. Returns { text, app? } (app: the app now in front, for the next step), or null when the
 * fast path can't do it after all (the caller hands it to the brain); throws when the tool fails.
 * ctx: what the steps before left ({ app }).
 */
async function runRoute(route, decision, command, onEvent, ctx = {}) {
  const { answers = {}, args = {} } = decision;
  // "sadece göster" modu: bilgisayara bir şey yapan hiçbir rota çalışmaz (guard/show-only.js); not beyne / kullanıcıya gider
  const shown = routeVerdict(route, args);
  if (!shown.ok) return { text: null, note: shown.note };
  switch (route) {
    case 'volume': {
      // the amount the words say wins over Jev's guess ("sonuna kadar kıs" is 0, not a step down)
      const amount = args.level !== undefined || args.delta !== undefined ? args : quick.amountOf(command);
      if (amount?.level !== undefined) return { text: firstLine(await step(onEvent, 'mac_action', { action: 'volume', value: String(amount.level) })) };
      if (amount?.delta !== undefined) return { text: firstLine(await step(onEvent, 'mac_action', { action: amount.delta > 0 ? 'volume_up' : 'volume_down', value: String(Math.abs(amount.delta)) })) };
      const how = answers.volume_how?.choice;
      const number = command.match(/(\d{1,3})/)?.[1];
      if (how === 'up' || how === 'down') return { text: firstLine(await step(onEvent, 'mac_action', { action: `volume_${how}`, value: number || '10' })) };
      const level = number ?? { max: '100', low: '15', half: '50' }[how];
      if (level === undefined) return null;
      return { text: firstLine(await step(onEvent, 'mac_action', { action: 'volume', value: String(level) })) };
    }
    case 'brightness': {
      const amount = args.level !== undefined || args.delta !== undefined ? args : quick.amountOf(command)
        || { up: { delta: 15 }, down: { delta: -15 }, max: { level: 100 }, low: { level: 15 }, half: { level: 50 } }[answers.volume_how?.choice];
      if (!amount) return null;
      return { text: firstLine(await step(onEvent, 'mac_action', amount.level !== undefined ? { action: 'brightness', value: String(amount.level) } : { action: amount.delta > 0 ? 'brightness_up' : 'brightness_down', value: String(Math.abs(amount.delta)) })) };
    }
    case 'mute':
      return { text: firstLine(await step(onEvent, 'mac_action', { action: (args.unmute ?? (answers.unmute?.noul ?? 0) >= 0.5) ? 'unmute' : 'mute' })) };
    case 'music':
      return { text: firstLine(await step(onEvent, 'mac_action', { action: answers.music_action?.choice || 'play_pause' })) };
    case 'now_playing':
      return { text: firstLine(await step(onEvent, 'mac_action', { action: 'now_playing' })) };
    case 'dark_mode':
      return { text: firstLine(await step(onEvent, 'mac_action', { action: 'dark_mode' })) };
    case 'lock_screen':
      return { text: firstLine(await step(onEvent, 'mac_action', { action: 'lock_screen' })) };
    case 'screenshot':
      return { text: firstLine(await step(onEvent, 'mac_action', { action: 'screenshot' })) };
    case 'app_open':
    case 'app_quit': {
      const name = args.name || quick.looseOpenTarget(command, ['app'])?.target || await pickApp(command, { running: route === 'app_quit' });
      if (!name) return { text: null, note: T('Hangi uygulama olduğundan emin olamadım.', 'I could not tell which app you mean.') };
      await step(onEvent, route === 'app_open' ? 'desktop_open_app' : 'desktop_quit_app', { name });
      return { text: route === 'app_open' ? T(`${name} açıldı.`, `${name} opened.`) : T(`${name} kapatıldı.`, `${name} closed.`), app: route === 'app_open' ? name : null };
    }
    case 'open_item': {
      const target = args.path ? args : quick.looseOpenTarget(command, ['folder', 'project', 'file']) || await pickThing(command, ['folder', 'project', 'file'], 'folder, project or file the user wants to open');
      if (!target?.path && !target?.target) return null;
      const where = target.path || target.target;
      const app = args.app || target.app;
      await step(onEvent, 'files_open', app ? { path: where, app } : { path: where });
      return { text: T(`Açıldı: ${where}${app ? ` (${app})` : ''}.`, `Opened: ${where}${app ? ` (${app})` : ''}.`), app: app || 'Finder' };
    }
    case 'settings_open': {
      const pane = args.pane || quick.looseOpenTarget(command, ['pane'])?.target || (await pickThing(command, ['pane'], 'System Settings pane the user wants to open'))?.target;
      if (!pane) return null;
      return { text: firstLine(await step(onEvent, 'settings_open', { pane })), app: 'System Settings' };
    }
    case 'claude_open': {
      const text = await step(onEvent, 'claude_start', args.project ? { project: args.project } : {});
      return { text: firstLine(text), app: 'Code' };
    }
    case 'space_switch': {
      let a = args.direction || args.to ? args : null;
      if (!a) {
        const how = answers.space_how?.choice;
        const n = command.match(/(\d)/)?.[1];
        a = how === 'number' && n ? { to: Number(n) } : how === 'left' ? { direction: 'left' } : how === 'right' ? { direction: 'right' } : null;
      }
      if (!a) return null;
      return { text: firstLine(await step(onEvent, 'desktop_space', a)) };
    }
    case 'window_action': {
      const action = args.keys || args.arrange ? args : quick.windowAction(answers.window_how?.choice);
      if (!action) return null;
      const app = action.app || ctx.app;
      // "yenile" is ⌘R, which is Reply in Mail: only where the key means that (core/appkeys.js); the front app is asked
      // here, now, because what the sentence before it opened may have changed it; elsewhere the brain does it
      if (keyNeedsApp(action.keys)) {
        const f = app ? null : await front().catch(() => null);
        if (!keyFits(action.keys, app ? { app } : profiles.effectiveFront(f))) return { note: T('Bu tuş bu uygulamada başka bir işe yarıyor; ekrana bakıp Claude yapsın.', 'That key does something else in this app; Claude will look at the screen and do it.') };
      }
      if (action.arrange) {
        const inFront = app || (await front().catch(() => null))?.app;
        if (!inFront) return null;
        await step(onEvent, 'window_arrange', { app: inFront, yer: action.arrange });
      } else {
        // "3 kere aşağı ok": the same key a few times
        for (let n = 0; n < (action.times || 1); n++) await step(onEvent, 'desktop_key', app ? { keys: action.keys, app } : { keys: action.keys });
      }
      return { text: `${T(action.tr, action.en)}.`, app };
    }
    case 'type_text': {
      const said = args.text || quick.typedText(command);
      if (!said) return null;
      if (ctx.app) await frontIs(ctx.app);
      await step(onEvent, 'desktop_type', ctx.app ? { text: said, app: ctx.app } : { text: said });
      return { text: T(`Yazıldı: "${said}"`, `Typed: "${said}"`), app: ctx.app };
    }
    case 'press_named': {
      const target = args.target || quick.pressTarget(command) || command;
      if (ctx.app) await frontIs(ctx.app);
      if (!ctx.app && await handryChromeInFront()) {
        const text = await step(onEvent, 'browser_click', { target });
        const clicked = text.match(/(?:Öğe|Element): "([^"]+)"/)?.[1] || target;
        return { text: T(`"${clicked}" tıklandı.`, `Clicked "${clicked}".`) };
      }
      const text = await step(onEvent, 'desktop_click', ctx.app ? { target, app: ctx.app } : { target });
      const pressed = text.match(/(?:Öğe|Element): "([^"]+)"/)?.[1] || target;
      return { text: T(`"${pressed}" basıldı.`, `Pressed "${pressed}".`), app: ctx.app };
    }
    case 'web_open': {
      const site = args.url || siteIn(command);
      if (!site) return null;
      // the user's own browser in front (or just opened by the step before, or named: "Safari'den Trendyol'u aç"):
      // there, in a new tab
      const own = await userBrowser(args.app ? { ...ctx, app: args.app } : ctx);
      if (own) {
        await step(onEvent, 'open_in_browser', { url: site, app: own.app });
        return { text: T(`Açıldı (${own.app}): ${site}.`, `Opened (${own.app}): ${site}.`), app: own.app };
      }
      const text = await step(onEvent, 'browser_open', { url: site });
      return { text: `${T('Açıldı', 'Opened')}: ${pageTitle(text) || site}.${needsUserNote(text)}`, web: true };
    }
    case 'web_search': {
      const query = args.query || searchQuery(command);
      if (!query) return null;
      // "Google Chrome'dan 2024 oyununu aç": in the browser named (core/quick.js browserOpenRule)
      const own = await userBrowser(args.app ? { ...ctx, app: args.app } : ctx);
      const youtube = searchesYouTube(command, answers.on_youtube?.noul, own);
      const url = youtube
        ? `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`
        : `https://www.google.com/search?q=${encodeURIComponent(query)}`;
      if (own) {
        await step(onEvent, 'open_in_browser', { url, app: own.app });
        return { text: T(`${youtube ? 'YouTube' : 'Google'}'da arandı (${own.app}): ${query}.`, `Searched ${youtube ? 'YouTube' : 'Google'} (${own.app}) for: ${query}.`), app: own.app };
      }
      const text = await step(onEvent, 'browser_open', { url });
      return { text: T(`${youtube ? 'YouTube' : 'Google'}'da arandı: ${query}.`, `Searched ${youtube ? 'YouTube' : 'Google'} for: ${query}.`) + needsUserNote(text), web: true };
    }
    case 'spotify_play': {
      const liked = (answers.liked?.noul ?? 0) >= 0.5;
      const what = liked ? null : jev.jevOff() ? local.pickSpan(command, 'play') : await pickSpan(command, 'What should be played: the name of the song, artist, album or playlist?');
      if (!liked && !what) return null;
      return { text: firstLine(await step(onEvent, 'spotify_play', liked ? { liked: true } : { what })) };
    }
    case 'note_add': {
      // "not al: …" / "take a note: …" gives the text after the colon, "add … to my notes" the words between; otherwise Jev picks it out.
      const body = command.match(/\bnot[^:]{0,30}:\s+(.+)$/i)?.[1]?.trim()
        || command.match(/^\s*(?:please\s+)?(?:add|put|write)\s+(.+?)\s+(?:to|in|into)\s+(?:my\s+|the\s+)?notes\s*[.!]?\s*$/i)?.[1]?.trim()
        || (jev.jevOff() ? local.pickSpan(command, 'note') : null)
        || (!jev.jevOff() && await pickSpan(command, T('What is the text of the note to write down, without words like "not al" or "notlarıma ekle"?', 'What is the text of the note to write down, without words like "take a note" or "add to my notes"?'), { maxWords: 16 }));
      if (!body) return null;
      return { text: firstLine(await step(onEvent, 'notes_add', { text: body })) };
    }
    case 'calendar_show': {
      const range = { today: { from: 0, days: 1 }, tomorrow: { from: 1, days: 1 }, week: { from: 0, days: 7 } }[answers.calendar_when?.choice] || { from: 0, days: 1 };
      return { text: await step(onEvent, 'calendar_events', range) };
    }
    case 'reminders_show':
      return { text: await step(onEvent, 'reminders_list', {}) };
    case 'page_click': {
      const text = await step(onEvent, 'browser_click', { target: command });
      const clicked = text.match(/(?:Öğe|Element): "([^"]+)"/)?.[1] || command;
      const opened = /Sayfa değişti|Yeni sekme|Page changed|New tab/.test(text) ? pageTitle(text) : null;
      return { text: T(`"${clicked}" tıklandı.${opened ? ` Açılan sayfa: ${opened}` : ''}`, `Clicked "${clicked}".${opened ? ` New page: ${opened}` : ''}`) };
    }
    case 'scroll': {
      if (!args.direction) return null;
      if (ctx.app) await frontIs(ctx.app);
      // the very top or bottom: the keys every app knows; otherwise the wheel over the front window
      if (args.end) await step(onEvent, 'desktop_key', { keys: args.direction === 'down' ? 'cmd+down' : 'cmd+up' });
      // side: one part of the window ("sol taraftaki listeyi aşağı kaydır"): the wheel at 20% / 80% of its width
      let scrolled = '';
      if (!args.end) {
        // "bir sayfa aşağı": about 85 % of the front window's height when the window is known, else the fixed pixels
        let pixels = args.pixels || 600;
        if (args.page) {
          const height = (await front().catch(() => null))?.bounds?.Height;
          if (height > 0) pixels = Math.min(3000, Math.max(200, Math.round(height * args.page)));
        }
        scrolled = await step(onEvent, 'desktop_scroll', { direction: args.direction, pixels, ...(args.side ? { side: args.side } : {}) });
      }
      const where = { down: T('aşağı', 'down'), up: T('yukarı', 'up'), left: T('sola', 'left'), right: T('sağa', 'right') }[args.direction];
      const part = args.side ? T(args.side === 'left' ? 'sol taraf ' : 'sağ taraf ', args.side === 'left' ? 'left side ' : 'right side ') : '';
      // the result of the scroll already said "nothing changed in the window" (it is read only where the tool reads the window
      // after an action): the user is told, on the bar, not aloud, and nothing is read again for it
      if (!args.end && nothingMoved(scrolled)) return { text: `${NOTHING_MOVED()}.`, app: ctx.app };
      return { text: args.end ? T(`En ${args.direction === 'down' ? 'alta' : 'üste'} gidildi.`, `Went to the ${args.direction === 'down' ? 'bottom' : 'top'}.`) : T(`Kaydırıldı: ${part}${where}.`, `Scrolled ${part}${where}.`), app: ctx.app };
    }
    case 'apps_list': {
      // the names only, the front one marked (the tool's own lines carry bundle ids)
      const lines = String(await step(onEvent, 'desktop_apps', {})).split('\n').map(l => l.trim()).filter(Boolean);
      const names = [...new Set(lines.map(l => l.replace(/^▶\s*/, '').replace(/\s*\([^)]*\)\s*$/, '').trim()).filter(Boolean))];
      const inFront = lines.find(l => l.startsWith('▶'))?.replace(/^▶\s*/, '').replace(/\s*\([^)]*\)\s*$/, '').trim();
      if (!names.length) return null;
      return { text: T(`Açık uygulamalar: ${names.join(', ')}.${inFront ? ` Önde: ${inFront}.` : ''}`, `Open apps: ${names.join(', ')}.${inFront ? ` In front: ${inFront}.` : ''}`) };
    }
    case 'claude_list':
      return { text: await step(onEvent, 'claude_sessions', {}) };
    case 'claude_start': {
      if (!args.task) return null;
      return { text: firstLine(await step(onEvent, 'claude_start', args.project ? { project: args.project, task: args.task } : { task: args.task })), app: 'Code' };
    }
    case 'claude_send': {
      if (!args.text) return null;
      // no project said: the only open session, else the one whose VS Code window is in front, else the newest
      let session = args.session;
      const open = claudeSessions().filter(x => !x.jevis && x.where === 'VS Code');
      if (session) {
        // the name as it was said ("perfume mobil" for "perfume-mobil-d8", a little misheard too)
        const flat = v => String(v || '').toLocaleLowerCase('tr').replace(/[-_.]/g, ' ').replace(/\s+/g, ' ').trim();
        const want = flat(session);
        const hit = open.filter(x => flat(x.project) === want || flat(x.name) === want);
        const near = hit.length ? hit : open.filter(x => flat(x.project).includes(want) || flat(x.name).includes(want) || soundsLike(want, flat(x.project)) >= 0.8);
        if (near.length) session = near[0].sessionId || near[0].name;
        else if (!open.length) return { text: firstLine(await step(onEvent, 'claude_start', { project: args.session, task: args.text })), app: 'Code' };
      }
      if (!session) {
        if (!open.length) return { text: firstLine(await step(onEvent, 'claude_start', { task: args.text })), app: 'Code' };
        const f = open.length > 1 ? await front().catch(() => null) : null;
        const inFront = f && /Code/.test(f.app || '') ? open.find(x => String(f.window || '').includes(x.project)) : null;
        session = (inFront || open[0]).sessionId || (inFront || open[0]).name;
      }
      return { text: firstLine(await step(onEvent, 'claude_send', { session, text: args.text })), app: 'Code' };
    }
    case 'memory': {
      const a = args.action ? args : memory.memoryCommand(command);
      if (!a) return null;
      const tool = { save: ['memory_save', { text: a.text }], forget: ['memory_forget', { what: a.what }], search: ['memory_search', { query: a.query }], list: ['memory_list', {}] }[a.action];
      return tool ? { text: await step(onEvent, tool[0], tool[1]) } : null;
    }
    case 'direction': {
      const moves = args.moves || quick.directionMoves(command)?.moves;
      if (!moves?.length) return null;
      if (ctx.app) await frontIs(ctx.app);
      const f = await front().catch(() => null);
      // a game, slides, a video editor or game mode: arrow keys; a page: the wheel
      const why = args.keys ? 'said' : (fakes?.arrowsFor || arrowsFor)(f);
      const arrow = { right: '→', left: '←', down: '↓', up: '↑' };
      if (why) {
        for (let i = 0; i < moves.length; i++) {
          await step(onEvent, 'desktop_key', { keys: moves[i] });
          if (i < moves.length - 1) await sleep(60);
        }
        return { text: T(`Basıldı: ${moves.map(m => arrow[m]).join(' ')}`, `Pressed ${moves.map(m => arrow[m]).join(' ')}`), app: ctx.app };
      }
      const results = [];
      for (const m of moves) results.push(await step(onEvent, 'desktop_scroll', { direction: m, pixels: 600 }));
      const where = { down: T('aşağı', 'down'), up: T('yukarı', 'up'), left: T('sola', 'left'), right: T('sağa', 'right') };
      if (results.every(nothingMoved)) return { text: `${NOTHING_MOVED()}.`, app: ctx.app };
      return { text: T(`Kaydırıldı: ${moves.map(m => where[m]).join(', ')}.`, `Scrolled ${moves.map(m => where[m]).join(', ')}.`), app: ctx.app };
    }
    case 'arrow_mode': {
      const on = args.on !== false;
      setArrowMode(on);
      return { text: on ? T('Oyun modu açık: yönler ok tuşu. Kapatmak için "oyun modunu kapat".', 'Game mode on: directions are arrow keys. Say "game mode off" to stop.') : T('Oyun modu kapandı.', 'Game mode off.') };
    }
    case 'repeat': {
      const last = lastDone;
      if (!last) return { text: T('Tekrarlanacak bir komut yok (bir daha, sadece az önceki ses, kaydırma, yön, tuş gibi basit komutları tekrarlar).', 'There is nothing to repeat ("again" repeats only plain commands such as volume, scrolling, directions, keys).') };
      const times = Math.min(20, Math.max(1, args.times || 1));
      let out = null;
      for (let i = 0; i < times; i++) {
        out = await runRoute(last.route, last.decision, last.command, onEvent, ctx);
        if (!out?.text) return out;
        if (i < times - 1) await sleep(60);
      }
      return { ...out, text: times > 1 ? `${out.text} (×${times})` : out.text };
    }
    case 'more': {
      // "biraz daha", "10 daha kıs", "daha": more of the last volume / brightness change, or the last scroll again
      const last = lastDone;
      if (last && (last.route === 'volume' || last.route === 'brightness')) {
        const what = last.route === 'volume' ? T('ses', 'the volume') : T('parlaklık', 'the brightness');
        const prev = lastStep(last);
        const sign = args.dir === 'up' ? 1 : args.dir === 'down' ? -1 : prev?.delta ? Math.sign(prev.delta) : 0;
        if (!sign) return { text: T(`Az önce ${what} belli bir seviyeye ayarlandı; "daha" ne yöne, bilmiyorum. "Biraz aç" ya da "biraz kıs" de.`, `${what[0].toUpperCase()}${what.slice(1)} was just set to a level; I don't know which way "more" is. Say "a bit up" or "a bit down".`) };
        const size = args.n || (args.size === 'lots' ? 25 : 10);
        const decision = { ...last.decision, args: { delta: sign * size } };
        const out = await runRoute(last.route, decision, last.command, onEvent, ctx);
        // "biraz daha" again and again: the last command is now this step
        if (out?.text) lastDone = { route: last.route, decision, command: last.command };
        return out;
      }
      if (last && (last.route === 'scroll' || last.route === 'direction' || (last.route === 'window_action' && /^cmd\+(?:plus|minus)$/.test(String(last.decision?.args?.keys)))) && !args.dir) {
        const times = Math.min(20, Math.max(1, args.n || 1));
        let out = null;
        for (let i = 0; i < times; i++) {
          out = await runRoute(last.route, last.decision, last.command, onEvent, ctx);
          if (!out?.text) return out;
          if (i < times - 1) await sleep(60);
        }
        return { ...out, text: times > 1 ? `${out.text} (×${times})` : out.text };
      }
      return { text: T('Neyin daha fazlası, bilmiyorum ("daha", sadece az önceki ses, parlaklık ya da kaydırmayı sürdürür).', 'More of what? ("more" only goes on with the volume, the brightness or scrolling just done.)') };
    }
    case 'loop': {
      // "ben dur diyene kadar devam et" / "dur diyene kadar aşağı kaydır": one plain step again and again on a beat
      // (core/loop.js), in this process; the job ends at once so the user can speak ("dur" stops it: core/talk.js)
      let target = null;
      if (args.inner) {
        await noteFrontFor(args.inner);
        const d = sureDecision(args.inner);
        if (d && !['repeat', 'more'].includes(d.route)) target = { route: d.route, decision: d, command: d.mended?.text || args.inner };
        else if (d) target = lastDone;
        if (!target || !quick.loopable(target.route, target.decision?.args)) return { text: T('Sadece basit komutları tekrar tekrar yaparım (kaydırma, yön, ok tuşu, ses, parlaklık, masaüstü).', 'I only repeat plain commands (scrolling, directions, arrow keys, volume, brightness, desktops).') };
      } else {
        target = lastDone;
        if (!target) return { text: T('Neyi tekrarlayacağımı bilmiyorum: önce bir komut ver (ör. "aşağı kaydır"), sonra "dur diyene kadar devam et" de.', 'I don\'t know what to repeat: give a command first (e.g. "scroll down"), then say "keep going until I say stop".') };
        if (!quick.loopable(target.route, target.decision?.args)) return { text: T('Sadece basit komutları tekrar tekrar yaparım (kaydırma, yön, ok tuşu, ses, parlaklık, masaüstü).', 'I only repeat plain commands (scrolling, directions, arrow keys, volume, brightness, desktops).') };
      }
      const { route: r, decision: d, command: said } = target;
      // the first beat now, here: when it fails the user hears why at once and nothing goes to the brain
      const f = await front().catch(() => null);
      let first = null;
      let why = '';
      try { first = await runRoute(r, d, said, onEvent, {}); } catch (err) { why = firstLine(err.message); }
      if (!first?.text) return { text: T(`"${said}" olmadı: ${why || first?.note || 'yapılamadı'}. Tekrarlamıyorum.`, `"${said}" didn't work: ${why || first?.note || "it couldn't be done"}. Not repeating it.`), failed: true };
      const everyMs = args.everyMs || 600;
      startLoop({
        run: () => runRoute(r, d, said, () => {}, {}),
        everyMs,
        delayMs: everyMs,
        beats: 1,
        app: f?.bundleId || f?.app || undefined,
        front: () => front(),
        stopped: () => isStopped(),
        label: said
      });
      remember(r, d, said);
      return { text: startLine() };
    }
    case 'trigger_add': {
      // "her 'sonraki' dediğimde sağ ok'a bas": the command is decided now, by the sure rules alone
      const phrase = String(args.phrase || '').trim();
      const why = refusedPhrase(phrase);
      if (why === 'long') return { text: T(`Tetikleyici en çok ${MAX_WORDS} kelime olabilir.`, `A trigger can be at most ${MAX_WORDS} words.`) };
      if (why) return { text: T(`"${phrase}" tetikleyici olamaz: durdurma, evet/hayır ya da benim adım gibi çok sık söylenen bir söz.`, `"${phrase}" can't be a trigger: it is said too often (stop, yes/no, my name).`) };
      if (args.command) await noteFrontFor(args.command);
      const d = args.command ? sureDecision(args.command) : null;
      // (closing every window at once is never a trigger's: one stray word would close them all)
      if (!d || !quick.CHAINABLE.has(d.route) || quick.NOT_TRIGGERABLE.has(d.route) || (d.route === 'window_action' && quick.CLOSES_ALL.has(String(d.args?.keys)))) return { text: T('Bunu tetikleyici yapamam: sadece basit komutlar (tuş, düğme, kaydırma, ses…).', "I can't make that a trigger: only plain commands (keys, buttons, scrolling, volume…).") };
      const command = d.mended?.text || args.command;
      const out = addTrigger({ said: phrase, command, route: d.route, args: d.args || {} });
      if (!out.ok) return { answer: true, text: T(`En çok ${MAX_TRIGGERS} tetikleyici olabilir; önce birini sil (ör. "'${listTriggers()[0]?.said || 'sonraki'}' tetikleyicisini sil").`, `There can be at most ${MAX_TRIGGERS} triggers; remove one first (e.g. "remove the '${listTriggers()[0]?.said || 'next'}' trigger").`) };
      return { text: T(`Tamam: "${phrase}" dediğinde: ${command}.${out.replaced ? ' (Eskisinin yerine.)' : ''}`, `OK: when you say "${phrase}": ${command}.${out.replaced ? ' (Replacing the old one.)' : ''}`) };
    }
    case 'trigger_list': {
      const list = listTriggers();
      if (!list.length) return { text: T('Tetikleyici yok.', 'There are no triggers.') };
      return { text: T(`Tetikleyiciler: ${list.map(t => `"${t.said}" → ${t.command}`).join('; ')}.`, `Triggers: ${list.map(t => `"${t.said}" → ${t.command}`).join('; ')}.`) };
    }
    case 'trigger_remove': {
      const before = listTriggers().length;
      const gone = removeTriggers(args.phrase || null);
      if (!gone.length) return { answer: true, text: args.phrase && before ? T(`"${args.phrase}" diye bir tetikleyici yok.`, `There is no "${args.phrase}" trigger.`) : T('Tetikleyici yok.', 'There are no triggers.') };
      return { text: T(`Silindi: ${gone.map(t => `"${t.said}"`).join(', ')}.`, `Removed: ${gone.map(t => `"${t.said}"`).join(', ')}.`) };
    }
    case 'show_only': {
      // "sadece göster" modu: Handry gösterir, kendisi bir şey yapmaz (core/show-only.js, guard/show-only.js)
      const was = showOnlyOn();
      // "tamam artık sen yap" / "you can do it now" mean this only while the mode is on; otherwise it is just talk
      if (args.on === false && args.soft && !was) return null;
      setShowOnly(Boolean(args.on));
      if (args.on) return { text: was ? T('Sadece göster modu zaten açık.', 'Show-only mode is already on.') : T('Sadece göster modu açık: nasıl yapılacağını göstereceğim, kendim bir şey yapmayacağım.', "Show-only mode is on: I'll show you how, I won't do anything myself.") };
      return { text: was ? T('Sadece göster modu kapandı, yine ben yaparım.', "Show-only mode is off, I'll do things myself again.") : T('Sadece göster modu zaten kapalı.', 'Show-only mode is already off.') };
    }
    case 'silent': {
      // silent mode: answers written on the screen instead of spoken (core/silent.js, voice/silent-speaker.js)
      const was = silentOn();
      setSilent(Boolean(args.on));
      if (args.on) return { text: was ? T('Sessiz mod zaten açık.', 'Silent mode is already on.') : T('Sessiz mod açık, cevapları ekrana yazacağım.', "Silent mode is on, I'll write my answers on the screen.") };
      return { text: was ? T('Sessiz mod kapandı, yine sesli cevap vereceğim.', "Silent mode is off, I'll answer out loud again.") : T('Sessiz mod zaten kapalı.', 'Silent mode is already off.') };
    }
    case 'watch': {
      // watch mode: Handry looks at the screen all the time (core/watch.js, core/screen.js); a rate said while it is off turns it on
      const was = watchSetting();
      const next = setWatch(args);
      const rate = next.perMinute === 'auto' ? T('otomatik hızla', 'at an automatic rate') : T(`dakikada ${next.perMinute} kez`, `${next.perMinute} times a minute`);
      if (!next.on) return { text: was.on ? T('Ekranı izlemeyi bıraktım.', 'I stopped watching the screen.') : T('Ekranı zaten izlemiyordum.', "I wasn't watching the screen.") };
      if (was.on && was.perMinute === next.perMinute) return { text: T(`Ekranı zaten izliyorum (${rate}).`, `I'm already watching the screen (${rate}).`) };
      return { text: was.on ? T(`İzleme hızı: ${rate}.`, `Watch rate: ${rate}.`) : T(`Ekranı izliyorum, ${rate}.`, `Watching the screen, ${rate}.`) };
    }
    case 'sight': {
      // the pilot's picture balance (core/sight.js): always / auto / off, stored in ~/.jevis/sight.json
      const was = sightMode();
      const mode = setSightMode(args.mode);
      const line = mode === 'always' ? T('Her turda ekrana resimle bakacağım.', "I'll look at the screen's picture every turn.")
        : mode === 'off' ? T('Resimsiz çalışacağım; sadece yazılı ekranla.', "I'll work without pictures, only the text of the screen.")
          : T('Ekrana gerekince resimle bakacağım.', "I'll look at the screen's picture when needed.");
      return { text: was === mode ? T(`Zaten öyle. ${line}`, `Already so. ${line}`) : line };
    }
    case 'preset': {
      // a preset ("eller serbest moduna geç"): the app applies it (core/presets.js, app/macos/Presets.swift)
      const name = requestPreset(args.name);
      if (!name) return { text: T('Böyle bir mod yok (Günlük, Eller Serbest, Sessiz Çalışma, Oyun).', 'There is no such mode (Everyday, Hands-free, Quiet Work, Game).') };
      return { text: T(`${presetLabel(name)} moduna geçiyorum.`, `Switching to ${presetLabel(name)} mode.`) };
    }
    case 'cursor': {
      const now = cursorSetting();
      const a = args.action;
      let next;
      if (a === 'off') next = setCursor({ mode: 'off' });
      else if (a === 'smaller') {
        if (now.mode === 'off') return { text: T('Handry imleci zaten kapalı; imleç senin kendi imlecin.', "Handry's pointer is already off; the cursor is your own.") };
        next = setCursor({ scale: now.scale - 0.5 });
      } else if (a === 'more' || now.mode === 'always') next = setCursor({ mode: 'always', scale: now.scale + 0.5 });
      else next = setCursor({ mode: 'always' });
      const x = T(`×${String(next.scale).replace('.', ',')}`, `×${next.scale}`);
      const text = next.mode === 'off' ? T('Handry imleci kapalı; imleç senin kendi imlecin.', "Handry's pointer is off; the cursor is your own.")
        : next.mode === 'always' ? T(`Handry imleci hep açık (${x}).`, `Handry's pointer is always on (${x}).`)
          : T(`Handry fareyi kullanırken kendi imleci görünür (${x}).`, `Handry's own pointer shows while it uses the mouse (${x}).`);
      return { text };
    }
    case 'profile': {
      // an app profile's command (core/profiles.js): that app's key, menu item or timecode, if the app is still in front
      const p = profiles.getProfile(args.profile);
      if (!p) return null;
      const f = await front().catch(() => null);
      profiles.noteFront(f);
      const app = profiles.effectiveFront(f);
      if (profiles.profileFor(app)?.id !== p.id) return { text: null, note: T(`${p.name} önde değil; "${command}" onun komutu.`, `${p.name} isn't in front; "${command}" is its command.`) };
      // Handry's own bar in front: the keys go to the app behind it
      const plan = profiles.profilePlan({ ...args, ...(f && app !== f ? { app: app.app } : {}) });
      if (!plan) return null;
      for (const [tool, a] of plan.steps) {
        if (tool === 'wait') await sleep(a.ms);
        else await step(onEvent, tool, a);
      }
      if (plan.set) profiles.setProfileSetting(p.id, plan.set);
      return { text: plan.text, app: ctx.app };
    }
    default:
      return null;
  }
}

// The last plain command the fast path did, for "bir daha" (only routes harmless to do twice)
let lastDone = null;
function remember(route, decision, command) {
  // closing every window is never done "bir daha" (and the command before it isn't the last one any more)
  if (route === 'window_action' && quick.CLOSES_ALL.has(String(decision?.args?.keys))) lastDone = null;
  else if (quick.REPEATABLE.has(route) || (route === 'profile' && decision?.args?.repeatable)) lastDone = { route, decision, command };
}
/** What the last volume / brightness command did: { level } or { delta }, or null. */
function lastStep(last) {
  const a = last.decision?.args || {};
  if (a.level !== undefined) return { level: a.level };
  if (a.delta !== undefined) return { delta: a.delta };
  const said = quick.amountOf(last.command);
  if (said) return said;
  const how = last.decision?.answers?.volume_how?.choice;
  return how === 'up' ? { delta: 10 } : how === 'down' ? { delta: -10 } : null;
}

/**
 * Tries the fast path. Returns { handled: true, text, via, steps } when done,
 * { handled: false, learned: { recipe, vars } } for a learned task, or
 * { handled: false, note, brainNote? } so the caller hands the command to a brain (brainNote: what the steps
 * of a sentence already did, for the brain to go on from).
 * decision: classify()'s answer or planCommand()'s plan (or a promise of either), asked already next to the
 * talker (core/talk.js), so Jev isn't asked twice.
 */
export function tryFast(command, onEvent, opts = {}) {
  // the user's own words read by the rules: the keys and text they ask for are not asked about again (guard/direct.js)
  return direct(() => tryFastBody(command, onEvent, opts));
}

async function tryFastBody(command, onEvent, { previous = '', decision: given = null } = {}) {
  // "sonra" between two steps is "then", not "later": each step is read on its own; a timer or a power command
  // inside a sentence of several steps is the brain's
  // a new command of any kind ends "dur diyene kadar …" (core/loop.js)
  stopLoop('new_command');
  // ("kes sonra sil" in DaVinci Resolve is two steps, not "later": the app in front first)
  await noteFrontFor(command);
  const parts = quick.splitSteps(command);
  // "keep scrolling until I say stop", "whenever I say next …" are no timers (they are the loop's and the triggers')
  const own = quick.loopCommand(command) || quick.triggerCommand(command);
  const parsed = own ? null : parts.length > 1 ? (parts.some(p => parseSchedule(p)) ? { type: 'brain' } : null) : parseSchedule(command);
  if (parsed?.type === 'brain') {
    onEvent({ type: 'route', route: 'needs_brain', confidence: 100, ms: 0 });
    return { handled: false };
  }
  // "sadece göster" modu: a task for later and "şimdi kapat / uyut" act on the Mac; listing and cancelling stay
  if (parsed && showOnlyOn() && !['list', 'cancel', 'negated'].includes(parsed.type)) {
    onEvent({ type: 'route', route: 'needs_brain', why: 'show_only', confidence: 100, ms: 0 });
    return { handled: false, note: routeVerdict('timer').note };
  }
  if (parsed && parsed.type !== 'now') {
    // "bilgisayarı kapatma" with nothing waiting is talk, not a command.
    if (parsed.type === 'negated' && !listJobs().some(j => parsed.actions.includes(j.action))) {
      onEvent({ type: 'route', route: 'needs_brain', why: 'negated', confidence: 100, ms: 0 });
      return { handled: false };
    }
    onEvent({ type: 'route', route: 'timer', confidence: 100, ms: 0 });
    try {
      return { ...await scheduleFast(parsed, command, onEvent), via: 'rules' };
    } catch (err) {
      return { handled: false, note: T(`Hızlı yol olmadı: ${firstLine(err.message)}`, `The fast path did not work: ${firstLine(err.message)}`) };
    }
  }
  const learned = listLearned();
  let plan;
  try {
    const g = given && await given;
    plan = g?.steps ? g : await planCommand(command, { previous, decision: g || null, learned });
  } catch (err) {
    // No Jev (busy, offline, no key): the fast path can't judge the command, so the brain does it.
    onEvent({ type: 'route', route: 'needs_brain', why: 'jev_unavailable', confidence: 0, ms: 0 });
    const why = err.code === 'JEV_DOWN' ? T('Jev şu an cevap vermiyor', 'Jev is not answering right now') : T(`Jev'e sorulamadı (${firstLine(err.message).slice(0, 120)})`, `Could not ask Jev (${firstLine(err.message).slice(0, 120)})`);
    return { handled: false, note: T(`${why}; hızlı yol yerine Claude yapıyor.`, `${why}; Claude does it instead of the fast path.`) };
  }
  if (plan.chain) return runChain(plan, onEvent);

  const decision = plan.steps[0].decision;
  const { confidence, answers = {}, ms, intent } = decision;
  const via = decision.local ? 'rules' : 'jev';
  // "bilgisayarı kapat" & co. were read by the rules; Jev still has to agree that it is meant now.
  const route = parsed?.type === 'now' ? `power_${parsed.action}` : decision.route;
  if (intent !== 'do_now') {
    onEvent({ type: 'route', route: 'needs_brain', why: intent, confidence: Math.round((answers.intent?.confidence ?? 0) * 100), ms });
    return { handled: false };
  }
  if (parsed?.type === 'now') {
    onEvent({ type: 'route', route, confidence: 100, ms });
    try {
      const action = parsed.action === 'lock' ? 'lock_screen' : parsed.action;
      return { handled: true, text: firstLine(await step(onEvent, 'mac_action', { action })), via };
    } catch (err) {
      return { handled: false, note: T(`Hızlı yol olmadı: ${firstLine(err.message)}`, `The fast path did not work: ${firstLine(err.message)}`) };
    }
  }
  // A learned task is more specific than any simple route ("Spotify'da X listesini çal" is not just "play").
  const match = answers.learned ? await matchLearned(command, answers.learned, learned).catch(() => null) : null;
  if (match) {
    onEvent({ type: 'route', route: 'learned', confidence: Math.round((answers.learned.confidence ?? 0) * 100), ms });
    return { handled: false, learned: match };
  }
  onEvent({ type: 'route', route, confidence: Math.round(confidence * 100), ms, via, ...(decision.mended ? { mended: decision.mended.text } : {}) });
  if (route === 'needs_brain' || confidence < MIN_CONFIDENCE) return { handled: false };

  // a spoken trigger (core/talk.js, plan.trigger: its phrase) never becomes a brain job: a failure is one short line
  const trigger = plan.trigger;
  try {
    const out = await runRoute(route, decision, decision.mended?.text || command, onEvent);
    if (!out?.text) {
      if (trigger) return { handled: true, failed: true, text: triggerFailed(trigger, out?.note || T('yapılamadı', "it couldn't be done")), via, steps: 1 };
      return { handled: false, ...(out?.note ? { note: out.note } : {}) };
    }
    remember(route, decision, decision.mended?.text || command);
    const heard = decision.mended ? T(` (Anladığım: "${decision.mended.text}")`, ` (What I took it for: "${decision.mended.text}")`) : '';
    return { handled: true, text: `${out.text}${heard}`, via, steps: 1, ...(isAnswer(route, decision, command) || out.answer ? { answer: true } : {}) };
  } catch (err) {
    if (trigger) return { handled: true, failed: true, text: triggerFailed(trigger, firstLine(err.message)), via, steps: 1 };
    return { handled: false, note: T(`Hızlı yol olmadı: ${firstLine(err.message)}`, `The fast path did not work: ${firstLine(err.message)}`) };
  }
}

/** A sentence of several plain steps, one after the other; a step that can't be done hands the rest to the brain. */
async function runChain(plan, onEvent) {
  const { steps } = plan;
  if (!plan.fast) {
    const hard = steps.find(st => !goesFast(st.decision) || !quick.CHAINABLE.has(st.decision.route));
    onEvent({ type: 'route', route: 'needs_brain', why: 'chain', steps: steps.length, confidence: 0, ms: Math.max(...steps.map(st => st.decision.ms || 0)) });
    return { handled: false, note: hard ? T(`"${hard.text}" hızlı yolun işi değil; hepsini Claude yapıyor.`, `"${hard.text}" isn't a fast-path step; Claude does all of it.`) : undefined };
  }
  const via = steps.every(st => st.decision.local) ? 'rules' : 'jev';
  onEvent({ type: 'route', route: 'chain', steps: steps.length, routes: steps.map(st => st.decision.route), confidence: 100, ms: Math.max(...steps.map(st => st.decision.ms || 0)), via });
  const done = [];
  let answer = false;
  let ctx = {};
  for (let i = 0; i < steps.length; i++) {
    const st = steps[i];
    onEvent({ type: 'status', text: T(`Adım ${i + 1}/${steps.length}: ${st.text}`, `Step ${i + 1}/${steps.length}: ${st.text}`) });
    let out = null;
    let failed = '';
    try {
      out = await runRoute(st.decision.route, st.decision, st.text, onEvent, ctx);
    } catch (err) {
      failed = firstLine(err.message);
    }
    if (!out?.text) {
      // what was done stays done; the brain goes on from this step
      const rest = steps.slice(i).map(x => x.text).join(T(', sonra ', ', then '));
      const brainNote = T(`[Hızlı yol bu cümlenin ${i ? `ilk ${i} adımını yaptı: ${done.join(' ')}; ` : ''}"${st.text}" adımı olmadı${failed ? ` (${failed})` : out?.note ? ` (${out.note})` : ''}. Yapılanları tekrarlama; kalanı sen yap: ${rest}]`,
        `[The fast path did ${i ? `the first ${i} steps of this sentence: ${done.join(' ')}; ` : ''}the step "${st.text}" did not work${failed ? ` (${failed})` : out?.note ? ` (${out.note})` : ''}. Don't redo what was done; do the rest: ${rest}]`);
      return { handled: false, note: T(`Hızlı yol ${i + 1}. adımda durdu${failed ? `: ${failed}` : ''}; kalanı Claude yapıyor.`, `The fast path stopped at step ${i + 1}${failed ? `: ${failed}` : ''}; Claude does the rest.`), brainNote };
    }
    done.push(out.text);
    answer ||= isAnswer(st.decision.route, st.decision, st.text) || Boolean(out.answer);
    remember(st.decision.route, st.decision, st.text);
    if (out.app) ctx = { ...ctx, app: out.app };
    else if (out.web) ctx = { ...ctx, app: null, web: true };
    // the window that just opened gets a moment before the next step uses it
    if (i < steps.length - 1 && ['app_open', 'open_item', 'settings_open', 'claude_open', 'window_action', 'space_switch'].includes(st.decision.route)) await sleep(250);
  }
  return { handled: true, text: done.join(' '), via, steps: steps.length, ...(answer ? { answer: true } : {}) };
}
