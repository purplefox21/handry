// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// The fast path's sure rules: commands whose meaning the words alone settle,
// decided in a few milliseconds with what Handry knows about this Mac
// (core/computer.js), before Jev is asked and with or without a Jev key:
//   - the volume and the screen brightness with their amounts ("sonuna kadar
//     kıs" is 0, "fulle" is 100, "biraz" is a small step, "%30" is 30);
//   - opening an app, a site, a folder, a file, a project or a Settings pane by
//     its name, or a thing with an app ("Marketing'i VS Code ile aç"); quitting
//     an app; a new Claude Code tab in VS Code ("Claude oturumu aç");
//   - moving between desktops, window and tab keys, typing a text that is said
//     in the command, pressing a named button or menu item in the front app;
//   - a sentence of several of these ("Safari'yi aç, sonra şunu yaz: …");
//   - the keyboard and the wheel said aloud: "kopyala", "yapıştır", "geri al", "hepsini seç", "kaydet", "enter'a
//     bas", "aşağı kaydır", "en üste çık"; directions to play or move through slides ("sağ", "sola kaydır", "sağ
//     sağ aşağı": arrow keys in a game, the wheel on a page, core/arrows.js), game mode, "bir daha"; Claude Code sessions: "Claude ne durumda", "jev'deki Claude'a şunu yaz:
//     …", "perfume projesinde Claude'a şunu yaptır: …"; Handry's memory: "bunu unutma: …", "ne hatırlıyorsun".
// Whatever these rules don't settle goes to Jev (core/router.js) or, without a
// Jev key, to the plainer rules in core/nojev.js. A few words the speech
// recognizer got wrong are mended first ("Sissifulle" → "sesi fulle",
// "iCloud sizin aç" → Claude oturumu).
import { fold } from './nojev.js';
import { resolveName, lookup, soundsLike, getIndex } from './computer.js';
import { memoryCommand } from './memory.js';
import { watchCommand } from './watch.js';
import { presetCommand } from './presets.js';
import { showOnlyOn } from './show-only.js';
import { profileCommand, isProfileStep, knownFront, effectiveFront, profileFor } from './profiles.js';
import { addressIn } from './webaddress.js';
import { keyFits, keyNeedsApp } from './appkeys.js';

const lower = s => String(s ?? '').toLocaleLowerCase('tr').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();
/** A word or phrase on its own (JavaScript's \b does not know Turkish letters). */
const has = (s, re) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${re})(?![\\p{L}\\p{N}])`, 'iu').test(s);
const W = '[\\p{L}\']*'; // the rest of a word (Turkish endings)

// Not "do this now": talk, an answer, or later (core/nojev.js has the same guards for its rules).
const LATER = /\d+\s*(?:dk|dakika|saat|sn|saniye)\s*(?:sonra|içinde)|saat\s*\d+|\d+['’]?\s*(?:te|ta|de|da)\b|yarın|öbür gün|haftaya|akşam|sabah|bitince|olunca|bittiğinde|hatırlat|\bin\s+\d+\s*(?:min|minutes?|hours?|seconds?)|\bat\s+\d|tomorrow|tonight|remind/iu;
const NEGATED = /(?<![\p{L}])(?:açma|kapatma|açmayın|kapatmayın|yapma|dokunma|kaydırma|kaydırmayın|don'?t|do not|never)(?![\p{L}])/iu;
const QUESTION = /\?\s*$|(?<![\p{L}])(?:neden|niye|niçin|nasıl|ne zaman|why|how come|açtın mı|kapattın mı|did you)(?![\p{L}])/iu;

// ---------------------------------------------------------------------------------------------------------------
// Amounts

const DOWN = 'dim|kıs\\p{L}*|kis|azalt\\p{L}*|düşür\\p{L}*|indir\\p{L}*|karart\\p{L}*|down|lower|quieter|dimmer|darker|decrease|reduce';
const UP = 'brighten|aç|açar mısın|açsana|aç biraz|yükselt\\p{L}*|artır\\p{L}*|arttır\\p{L}*|çoğalt\\p{L}*|parlat\\p{L}*|aydınlat\\p{L}*|up|louder|higher|brighter|increase|raise|turn it up';
const FULL = 'f[uü]ll?[eaə]\\p{L}*|f[uü]ll|max|maks|maksimum|maximum|en yüksek\\p{L}*|en yükseğe|en fazla\\p{L}*|son ses|loudest|brightest|all the way up|full volume|full brightness';
const ZERO = 'sıfır\\p{L}*|zero|en düşük\\p{L}*|en düşüğe|en az\\p{L}*|en kısık|lowest|all the way down|completely down';
const TO_END = 'sonuna kadar|sonuna dek|tamamen|bütünüyle|tam|all the way|completely|fully';
const HALF = 'yarıya|yarım|yarı yarıya|ortaya|orta seviye\\p{L}*|half|halfway';
const LITTLE = 'biraz|azıcık|bi tık|bir tık|az|hafif|a bit|a little|slightly|a touch';
const LOTS = 'çok|epey|bayağı|baya|iyice|bolca|a lot|much|way|lots';

/**
 * What a volume or brightness sentence asks for: { level } (0-100) or { delta } (+/-), or null when it says no
 * amount and no direction. "sonuna kadar kıs" → 0, "fulle" / "sonuna kadar aç" → 100, "yarıya" → 50,
 * "%30" → 30, "10 kıs" → -10, "biraz aç" → +10, "çok kıs" → -25.
 */
export function amountOf(text) {
  const c = lower(text);
  const down = has(c, DOWN);
  const up = !down && has(c, UP);
  const number = c.match(/(?:%|yüzde\s*)(\d{1,3})|(\d{1,3})\s*(?:%|percent|yüzde)?/);
  const n = number ? Number(number[1] ?? number[2]) : null;
  if (n !== null && n <= 100) {
    // "sesi 10 kıs" is a step; "sesi 30 yap", "yüzde 30", "%30", "to 30" a level
    const level = /%|yüzde|percent|\byap|ayarla|olsun|seviye|\bto\b|\bset\b|getir/.test(c) || (!down && !up);
    return level ? { level: n } : { delta: down ? -n : n };
  }
  if (has(c, ZERO) || (has(c, TO_END) && down)) return { level: 0 };
  if (has(c, FULL) || (has(c, TO_END) && !down)) return { level: 100 };
  if (has(c, HALF)) return { level: 50 };
  const step = has(c, LOTS) ? 25 : 10;
  if (down) return { delta: -step };
  if (up) return { delta: step };
  return null;
}

const VOLUME_NOUN = 'ses|sesi|sesin|sesini|sesle|sesler|volume|sound|hoparlör\\p{L}*';
const BRIGHT_NOUN = 'parlaklı\\p{L}*|parlak|ekran ışığı|ekranın ışığı|brightness|screen brightness';

function volumeRule(c) {
  if (has(c, 'sessize al|sesi kapat|sesini kapat|sustur|mute|sesi sustur|sound off')) return { route: 'mute', args: { unmute: false } };
  if (has(c, 'sesi geri aç|sesi tekrar aç|sesi açık hale getir|unmute|sesi geri getir')) return { route: 'mute', args: { unmute: true } };
  const noun = has(c, VOLUME_NOUN) || /turn (?:it|the (?:volume|sound|music)) (?:up|down)|^(?:louder|quieter)\b/.test(c);
  // slang said alone: "fulle", "fulle şunu"
  const bare = !noun && c.split(' ').length <= 2 && has(c, FULL) && !has(c, BRIGHT_NOUN) && !has(c, 'screen|ekran\\p{L}*|window|pencere\\p{L}*|size|boyut\\p{L}*|page|sayfa\\p{L}*');
  if (!noun && !bare) return null;
  if (has(c, BRIGHT_NOUN) || has(c, 'ayar\\p{L}*|settings|bölme\\p{L}*')) return null; // "ses ayarlarını aç" is the Settings pane
  if (has(c, 'şarkı\\p{L}*|müzi\\p{L}*|spotify|song|music|tanı\\p{L}*|kayd\\p{L}*|kayıt|record\\p{L}*|not\\p{L}*|mesaj\\p{L}*|neden|niye|why')) return null;
  const amount = amountOf(c);
  return amount ? { route: 'volume', args: amount } : null;
}

function brightnessRule(c) {
  const noun = has(c, BRIGHT_NOUN) || has(c, 'ekranı (?:\\p{L}+ )?(?:karart|parlat|aydınlat)\\p{L}*|(?:make the )?screen (?:brighter|dimmer|darker)|(?:dim|brighten) (?:the |my )?(?:screen|display)');
  if (!noun || has(c, 'ayar\\p{L}*|settings')) return null;
  const amount = amountOf(c);
  return amount ? { route: 'brightness', args: amount } : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Opening and quitting things by name

const OPEN = `aç|açar mısın|açar mısınız|açsana|açın|açıver|açabilir misin|açalım|başlat${W}|çalıştır${W}|göster${W}|gir|girer misin|git|gider misin|geç|geçer misin|geçsene|getir${W}|open|launch|start|run|show|go to|switch to|visit`;
const QUIT = `kapat|kapatır mısın|kapatsana|kapatın|kapatıver|sonlandır${W}|çık|quit|close|exit`;
// Words that carry nothing about which thing: politeness, "come on", "that one", spoken fillers.
const FILLER = new Set(['tamam', 'tamamdır', 'peki', 'şimdi', 'simdi', 'hadi', 'haydi', 'hade', 'bi', 'bir', 'ya', 'yaa', 'şey', 'sey', 'kardeş', 'kardeşim', 'dostum', 'abi', 'abicim', 'baba', 'baboş',
  'lütfen', 'rica', 'etsem', 'bakalım', 'bakayım', 'hemen', 'de', 'da', 'onu', 'bunu', 'şunu', 'birlikte', 'beraber', 'var', 'işte', 'aynen', 'okey', 'ok', 'okay', 'hey', 'benim', 'bana', 'için', 'artık', 'mı', 'mi', 'mu', 'mü', 'mısın', 'misin', 'musun', 'müsün',
  'kanka', 'kanki', 'reis', 'moruk', 'aga', 'hocam', 'canım', 'birader', 'oğlum',
  'please', 'can', 'could', 'would', 'you', 'now', 'just', 'quickly', 'the', 'my', 'a', 'an', 'up', 'for', 'me', 'go', 'ahead', 'and', 'also', 'again', 'yeniden', 'tekrar', 'gene', 'yine', 'şu', 'bu', 'o', 'hızlıca', 'çabuk', 'acele']);
// Words that say what kind of thing (they narrow the search and are not part of the name).
const KIND_WORDS = [
  [/^klas[oö]r\p{L}*$|^folder\p{L}*$|^dizin\p{L}*$/u, ['folder', 'project']],
  [/^proje\p{L}*$|^project\p{L}*$|^repo\p{L}*$/u, ['project', 'folder']],
  [/^dosya\p{L}*$|^file\p{L}*$|^belge(?:si|yi|sini)$|^document$/u, ['file']],
  [/^uygulama\p{L}*$|^program\p{L}*$|^app\p{L}*$|^application\p{L}*$/u, ['app']],
  [/^ayar\p{L}*$|^settings$|^b[oö]lme\p{L}*$|^pane$|^preferences$|^tercih\p{L}*$/u, ['pane', 'app']],
  [/^site\p{L}*$|^sayfa\p{L}*$|^website\p{L}*$|^web$|^page$/u, ['site']]
];
// "VS Code'la", "VS Code ile", "VS Code'da", "in VS Code", "with VS Code": the app to open something with.
const WITH_SUFFIX = /['’](?:y?la|y?le|da|de|ta|te|nda|nde)$/iu;

const words = text => String(text).replace(/[“”"«»]/g, ' ').replace(/[,.!?;:]+(?=\s|$)/g, ' ').split(/\s+/).filter(Boolean);
const isFiller = w => FILLER.has(fold(w)) || FILLER.has(lower(w).replace(/['’].*$/, ''));

/**
 * Names said in a short "open / quit" sentence, matched greedily (the longest run of words that is one known
 * thing). Every word must be a verb, a filler, a kind word or part of a name; otherwise null (not sure).
 */
function namesIn(text, verbRe) {
  const list = words(text);
  const rest = [];
  let kinds = null;
  let verb = false;
  for (let i = 0; i < list.length; i++) {
    const w = list[i];
    const l = lower(w);
    const two = i + 1 < list.length ? `${l} ${lower(list[i + 1])}` : '';
    if (two && new RegExp(`^(?:${verbRe})$`, 'iu').test(two)) { verb = true; i++; continue; }
    if (new RegExp(`^(?:${verbRe})$`, 'iu').test(l)) { verb = true; continue; }
    if (/^(?:ile|with|in|using|on|into)$/iu.test(l)) { if (rest.length) rest[rest.length - 1].with = true; continue; }
    const kind = KIND_WORDS.find(([re]) => re.test(fold(l).replace(/\s/g, '')) || re.test(l));
    if (kind) { kinds = kind[1]; if (rest.length) rest[rest.length - 1].kindAfter = kind[1]; continue; }
    if (isFiller(w)) continue;
    rest.push({ w, with: WITH_SUFFIX.test(w) });
  }
  if (!verb || rest.length > 5) return null;
  if (!rest.length) return { found: [], kinds };
  // greedy: the longest run of words that names one thing
  const found = [];
  for (let i = 0; i < rest.length;) {
    let hit = null;
    for (let j = Math.min(rest.length, i + 4); j > i; j--) {
      const said = rest.slice(i, j).map(x => x.w).join(' ');
      const kindsHere = rest[j - 1].kindAfter || null;
      // said with its kind ("marketin klasörü") a name may be misheard a little
      const r = resolveName(said, { kinds: kindsHere, min: kindsHere ? 0.7 : j - i > 1 ? 0.88 : 0.86 });
      if (r) { hit = { ...r, said, with: rest[j - 1].with, kinds: kindsHere, words: j - i }; i = j; break; }
    }
    if (!hit) return null;
    found.push(hit);
  }
  return { found, kinds };
}

function openRule(c, text, { siteIn = () => null, siteKey = () => null } = {}) {
  if (!has(c, OPEN)) return null;
  // "masaüstünü göster" is "show the desktop" (the windows out of the way), not the Desktop folder: the brain
  if (has(c, `masaüstü${W} göster${W}|masa üstü${W} göster${W}|show (?:the |my )?desktop`)) return null;
  // a web address said as it is: "github.com'a git". A dotted name that is no address ("rapor.pdf", "main.py") is a
  // file: it goes on to the names below (the index); when it isn't found there, it is left to the brain
  const address = addressIn(text);
  if (address?.kind === 'site' && words(text).length <= 4) return { route: 'web_open', args: { url: address.token } };
  const n = namesIn(text, OPEN);
  if (!n) {
    // a well-known site by its name ("YouTube'u aç") when nothing else is said
    const site = siteIn(text);
    const rest = words(text).filter(w => !new RegExp(`^(?:${OPEN})$`, 'iu').test(lower(w)) && !isFiller(w) && !KIND_WORDS.some(([re]) => re.test(lower(w))));
    // the site's own name and a browser are all that may be left ("youtube'da lofi aç" says more than opening YouTube)
    const own = fold(siteKey(text) || '').split(' ');
    const more = rest.filter(w => { const stem = fold(w); return !own.includes(stem) && !BROWSER_NAMES[lower(w).replace(/['’]\p{L}*$/u, '')] && !/^(?:yeni|new|sekme\p{L}*|tab|pencere\p{L}*|window)$/u.test(stem); });
    if (site && rest.length <= 2 && !more.length) {
      // "Safari'den Trendyol'u aç": in that browser
      const browser = rest.map(w => BROWSER_NAMES[lower(w).replace(/['’]\p{L}*$/u, '')]).find(Boolean);
      return { route: 'web_open', args: browser ? { url: site, app: browser } : { url: site } };
    }
    return null;
  }
  const { found } = n;
  // "şu videoyu aç", "bu dosyayı aç", "onu aç": the thing the user points at (on the screen or from the talk),
  // not a folder or a file that happens to be called "video". An app or a site said that way ("şu Spotify'ı
  // aç") is still that app, and so is a thing said with its kind ("şu video klasörünü aç").
  const points = /(?<![\p{L}])(?:şu|bu|o|şunu|bunu|onu|şuna|buna|ona|şuradaki|buradaki|oradaki|baktığım|this|that)(?![\p{L}])/iu.test(c);
  if (points && found.some(f => ['folder', 'project', 'file'].includes(f.kind) && !f.kinds)) return null;
  // "ayarları aç": System Settings itself
  if (!found.length) return n.kinds?.[0] === 'pane' ? { route: 'app_open', args: { name: resolveName('ayarlar', { kinds: ['app'] })?.target || 'System Settings' } } : null;
  if (found.length === 1) return openOne(found[0], siteIn, text);
  if (found.length === 2) {
    // a thing and the app to open it with ("Marketing'i VS Code ile aç", "jev projesini VS Code'da aç")
    const app = found.find(f => f.kind === 'app' && f.with) || (found[1].kind === 'app' ? found[1] : null);
    const thing = found.find(f => f !== app);
    if (app && thing && ['folder', 'project', 'file'].includes(thing.kind)) return { route: 'open_item', args: { path: thing.target, app: app.target, kind: thing.kind, name: thing.name } };
    // "Chrome'da YouTube'u aç", "Safari'den Trendyol'u aç": the site, in that browser (core/router.js userBrowser)
    if (app && thing?.kind === 'site') return { route: 'web_open', args: { url: thing.target, app: app.target } };
  }
  return null;
}

function openOne(f, siteIn, text) {
  switch (f.kind) {
    case 'app': return { route: 'app_open', args: { name: f.target } };
    case 'pane': return { route: 'settings_open', args: { pane: f.target, name: f.name } };
    case 'folder':
    case 'project':
    case 'file': return { route: 'open_item', args: { path: f.target, kind: f.kind, name: f.name } };
    case 'site': return { route: 'web_open', args: { url: siteIn(text) || f.target } };
    default: return null;
  }
}

function quitRule(c, text) {
  if (!has(c, QUIT)) return null;
  // "sekmeyi kapat", "pencereyi kapat", "bilgisayarı kapat", "sesi kapat" are not apps
  if (has(c, `sekme${W}|pencere${W}|tab|window|bilgisayar${W}|mac${W}|ses${W}|ekran${W}`)) return null;
  const n = namesIn(text, QUIT);
  if (!n || n.found.length !== 1 || n.found[0].kind !== 'app') return null;
  return { route: 'app_quit', args: { name: n.found[0].target } };
}

/**
 * For an "open" sentence Jev routed (the sure rules weren't sure): the thing it most likely names, looser than
 * the rules (unknown words are skipped, a misheard name may count). { kind, target, name, app? } or null.
 */
export function looseOpenTarget(text, kinds = ['folder', 'project', 'file', 'pane', 'app']) {
  // "şu videoyu aç": the thing pointed at, never a folder or file that happens to have that name
  if (/(?<![\p{L}])(?:şu|bu|o|şunu|bunu|onu|şuna|buna|şuradaki|buradaki|baktığım|this|that)(?![\p{L}])/iu.test(lower(text)) && !kinds.every(k => k === 'app')) return null;
  const ws = words(text);
  const keep = [];
  let app = null;
  for (const w of ws) {
    const l = lower(w);
    if (new RegExp(`^(?:${OPEN})$`, 'iu').test(l) || isFiller(w) || KIND_WORDS.some(([re]) => re.test(l)) || /^(?:ile|with|in|using)$/iu.test(l)) continue;
    if (WITH_SUFFIX.test(w)) { const a = resolveName(w, { kinds: ['app'], min: 0.8 }); if (a) { app = a; continue; } }
    keep.push(w);
  }
  if (!keep.length) return null;
  const hits = lookup(keep.join(' '), { kinds });
  const [top, next] = hits;
  if (!top || top.score < 0.7 || (next && next.score >= top.score - 0.05 && next.target !== top.target)) return null;
  return { kind: top.kind, target: top.target, name: top.name, ...(app ? { app: app.target } : {}) };
}

// ---------------------------------------------------------------------------------------------------------------
// Claude Code in VS Code

// "Claude" as speech recognition writes it ("cloud", "klod", "iCloud" before "session")
const CLAUDE_WORD = "(?:i\\s?)?(?:claude|cloude|cloud|klod|klot|clod|clot|kloud|klaud|claud|klaude|clode)(?:\\s?code)?(?:['’]?\\p{L}*)?";
const SESSION_WORD = "(?:session|sesyon|seşın|seşın|sezon|sezın|sizin|seçın|oturum|sekme|sohbet|chat|tab|pencere|konuşma)\\p{L}*(?:['’]\\p{L}*)?";

/** "Claude session'ını aç", "yeni bir cloud sezonu aç", "iCloud sizin aç" → a new Claude Code tab in VS Code. */
function claudeRule(c, text) {
  const near = new RegExp(`(?<![\\p{L}])${CLAUDE_WORD}\\s+(?:\\p{L}+\\s+){0,2}?${SESSION_WORD}|(?<![\\p{L}])${SESSION_WORD}\\s+(?:\\p{L}+\\s+){0,1}?${CLAUDE_WORD}`, 'iu');
  if (!near.test(c)) return null;
  if (!has(c, `${OPEN}|yeni|new|aç${W}`)) return null;
  // writing a task into it is real work (claude_start with the task)
  if (has(c, `yaz${W}|söyle${W}|gönder${W}|sor|de ki|type|write|send|tell|ask`)) return null;
  const project = projectIn(text.replace(/(?<![\p{L}])(?:yeni|new|bir|a)(?![\p{L}])/giu, ' '));
  return { route: 'claude_open', args: project ? { project: project.path } : {} };
}

const escapeRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The project a sentence names ("perfume mobil projesindeki…", "jev'deki…"), from the index; the longest name wins. */
function projectIn(text) {
  const flat = lower(text).replace(/[-_]/g, ' ');
  const hits = (getIndex()?.projects || []).filter(p => p.name.length >= 3 && new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(lower(p.name).replace(/[-_]/g, ' '))}(?![\\p{L}\\p{N}])`, 'iu').test(flat));
  if (hits.length) return hits.sort((a, b) => b.name.length - a.name.length)[0];
  // the words before "projesinde / 'deki" or before "Claude", a little misheard ("perfüm mobil projesindeki Claude'a…")
  const before = String(text).split(new RegExp(`(?<![\\p{L}])(?:proje\\p{L}*|repo\\p{L}*|${CLAUDE_WORD})(?![\\p{L}])`, 'iu'))[0];
  const said = words(before).filter(w => !isFiller(w)).map(w => w.replace(/['’]\p{L}*$/u, '')).join(' ').trim();
  if (said.length < 3) return null;
  const r = resolveName(said, { kinds: ['project'], min: 0.8 });
  // not in the index (a project opened only in VS Code): the words as they were said; the open sessions and VS
  // Code's recent projects are asked by name
  return r ? { name: r.name, path: r.target } : { name: said, path: said, hint: true };
}

const TELL = `yaz${W}|söyle${W}|de|dersin|de ki|ilet${W}|gönder${W}|sor|sorar mısın|type|write|send|tell|ask`;
const MAKE = `yaptır${W}|düzelttir${W}|baktır${W}|yazdır${W}|hallettir${W}|incelet${W}|kontrol ettir${W}|çözdür${W}`;

/**
 * Claude Code sessions without the brain:
 *   "Claude oturumlarını göster", "Claude ne durumda", "Claude bitti mi"            → claude_list
 *   "jev'deki Claude'a şunu yaz: testleri çalıştır", "Claude'a de ki devam et"      → claude_send (an open session)
 *   "perfume projesinde yeni Claude oturumu aç ve şunu yaz: …",
 *   "perfume projesinde Claude'a şunu yaptır: …"                                    → claude_start (a new tab with the task)
 * The words after the colon (or after "de ki") go to Claude as they are.
 */
function claudeTalkRule(c, text) {
  const claude = new RegExp(`(?<![\\p{L}])${CLAUDE_WORD}(?![\\p{L}])`, 'iu');
  if (!claude.test(c)) return null;
  // the sessions and what they do
  if (has(c, `${SESSION_WORD}`) && has(c, `göster${W}|listele${W}|say|neler|hangileri|list|show`) && !has(c, `yeni|new|${TELL}`)) return { route: 'claude_list', args: {} };
  if (/(?:ne durumda|ne yapıyor|ne alemde|bitti mi|bitirdi mi|bekliyor mu|çalışıyor mu|durumu ne|nerede kaldı|how is .* doing|is .* (?:done|finished|waiting))\s*\??$/iu.test(c) && c.split(' ').length <= 7) return { route: 'claude_list', args: {} };
  // "…: <words>" or "… de ki <words>": what to tell it
  const m = text.match(/^(.*?)(?:\s*[:：]\s*|\s+(?:de|dersin|söyle)\s+ki\s+)(.+)$/isu);
  if (!m) return null;
  const head = lower(m[1]);
  const said = m[2].trim().replace(/^["“'‘]|["”'’]$/g, '');
  if (!said || said.length > 1500 || !claude.test(head)) return null;
  if (!has(head, `${TELL}|${MAKE}|şunu|şöyle`) && !/\s(?:de|dersin|söyle)\s+ki\s/iu.test(text)) return null;
  const project = projectIn(m[1].replace(new RegExp(`(?<![\\p{L}])(?:yeni|new|başka|bir|sıfırdan|${TELL}|${MAKE}|şunu|şöyle|ve|and|${OPEN})(?![\\p{L}])`, 'giu'), ' '));
  const fresh = has(head, 'yeni|new|başka bir|sıfırdan') || has(head, MAKE) || has(head, `aç${W}|başlat${W}|open|start`);
  if (fresh) return { route: 'claude_start', args: { ...(project ? { project: project.path } : {}), task: said } };
  return { route: 'claude_send', args: { ...(project ? { session: project.name } : {}), text: said } };
}

// ---------------------------------------------------------------------------------------------------------------
// The keyboard and the wheel, said aloud (so a hand never has to reach for them)

// [words, { keys }]: the keys go to the app in front
const KEY_ACTIONS = [
  [`kopyala${W}|copy(?: (?:it|this|that))?`, { keys: 'cmd+c', tr: 'Kopyalandı', en: 'Copied' }],
  [`yapıştır${W}|paste(?: (?:it|here))?`, { keys: 'cmd+v', tr: 'Yapıştırıldı', en: 'Pasted' }],
  [`kes|cut(?: (?:it|this))?`, { keys: 'cmd+x', tr: 'Kesildi', en: 'Cut' }],
  [`(?:son (?:yaptığımı|işlemi) )?geri al${W}|undo(?: that)?`, { keys: 'cmd+z', tr: 'Geri alındı', en: 'Undone' }],
  [`yinele${W}|ileri al${W}|tekrar yap|redo`, { keys: 'cmd+shift+z', tr: 'Yinelendi', en: 'Redone' }],
  [`(?:hepsini|tümünü|her şeyi) seç${W}|select all`, { keys: 'cmd+a', tr: 'Hepsi seçildi', en: 'Selected all' }],
  [`kaydet${W}|save(?: (?:it|this))?`, { keys: 'cmd+s', tr: 'Kaydedildi', en: 'Saved' }],
  [`(?:sayfada )?bul|ara(?:ma)? kutusu${W} aç${W}|find(?: on (?:the )?page)?`, { keys: 'cmd+f', tr: 'Arama açıldı', en: 'Find opened' }],
  [`(?:uygulama${W} |program${W} )?(?:değiştir|arasında geç)|önceki uygulama${W}(?: geç${W})?|switch app|previous app`, { keys: 'cmd+tab', tr: 'Önceki uygulamaya geçildi', en: 'Switched to the previous app' }],
  [`spotlight${W}(?: aç${W})?|(?:open |show |launch )?spotlight(?: search)?|arama${W} aç`, { keys: 'cmd+space', tr: 'Spotlight açıldı', en: 'Spotlight opened' }]
];
// single keys: "enter'a bas", "escape", "tab'a bas", "boşluğa bas", "aşağı ok", "sil"
const NAMED_KEYS = [
  [`enter|entır|giriş tuşu|return|satır başı|alt satır${W}(?: geç${W})?|yeni satır`, 'return', 'Enter'],
  [`escape|esc|eskeyp|çıkış tuşu`, 'escape', 'Esc'],
  [`tab|sekme tuşu|sonraki alan${W}`, 'tab', 'Tab'],
  [`boşluk${W}|space|boşluğa`, 'space', 'Space'],
  [`aşağı ok${W}|ok aşağı|down arrow`, 'down', '↓'],
  [`yukarı ok${W}|ok yukarı|up arrow`, 'up', '↑'],
  [`sol ok${W}|ok sol|left arrow`, 'left', '←'],
  [`sağ ok${W}|ok sağ|right arrow`, 'right', '→'],
  [`sil|silme tuşu|backspace|geri sil|bir harf sil|harf sil|son harfi sil`, 'delete', '⌫'],
  [`son kelimeyi sil|kelimeyi sil|kelime sil|delete (?:the )?(?:last )?word`, 'option+delete', '⌥⌫']
];
const PRESS_VERB = `(?:bas|basar mısın|basıver|basın|tıkla|vur|yap|press|hit|tap)`;

function keyRule(c) {
  // "3 kere aşağı ok", "iki kere geri al", "undo twice": the count before the key
  // (English also after: "undo twice", "paste three times")
  const times = c.match(/^(\d{1,2}|iki|üç|dört|beş|two|three|four|five)\s+(?:kere|kez|defa|times?)\s+/u);
  const after = !times && c.match(/\s+(?:(twice)|(\d{1,2}|two|three|four|five) times)$/u);
  const count = times ? ({ iki: 2, üç: 3, dört: 4, beş: 5, two: 2, three: 3, four: 4, five: 5 }[times[1]] || Number(times[1])) : after ? (after[1] ? 2 : ({ two: 2, three: 3, four: 4, five: 5 }[after[2]] || Number(after[2]))) : 1;
  // a whole short sentence that is one of the actions ("kopyala", "bunu kopyala", "şunu yapıştır", "hepsini seç")
  const bare = (times ? c.slice(times[0].length) : after ? c.slice(0, -after[0].length) : c).replace(/^(?:bunu|şunu|onu|bunları|şuraya|buraya|bu yazıyı|seçili olanı|seçileni|seçimi|dosyayı|belgeyi|değişiklikleri|please|just|now)\s+/u, '').replace(/\s+(?:lütfen|please|hemen|şimdi)$/u, '');
  for (const [re, action] of KEY_ACTIONS) {
    if (new RegExp(`^(?:${re})$`, 'iu').test(bare)) return { route: 'window_action', args: times || after ? { ...action, times: Math.min(20, Math.max(1, count)) } : action };
  }
  // one key by its name, with or without "bas": "enter'a bas", "enter", "3 kere aşağı ok"
  // (the suffix of "enter'a bas" goes with its apostrophe only: "boşluk bas" must keep its "luk")
  const body = (times ? c.slice(times[0].length) : c).replace(/^(?:press|hit|tap)\s+(?:the\s+)?/u, '').replace(new RegExp(`(?:['’]\\p{L}{0,3})?\\s+${PRESS_VERB}$`, 'u'), '').replace(/\s+(?:tuşu|tuşuna|key)$/u, '').trim();
  for (const [re, key, label] of NAMED_KEYS) {
    // (a suffix with its apostrophe, or one vowel / "ya, ye" stuck on as the speech recognizer writes it: "entera bas")
    if (!new RegExp(`^(?:${re})(?:['’]\\p{L}*|[aeıiuü]|y[ae])?$`, 'iu').test(body)) continue;
    // "sil" and "space" alone are too easily something else: they need "bas" or a count ("sil" is fine: it removes one letter)
    const name = label;
    return { route: 'window_action', args: { keys: key, times: Math.min(20, Math.max(1, count)), tr: `${name}${count > 1 ? ` ×${count}` : ''} basıldı`, en: `Pressed ${name}${count > 1 ? ` ×${count}` : ''}` } };
  }
  // a key combination said as it is: "cmd+k'ye bas", "command shift p", "ctrl+tab"
  const verb = /\s+(?:bas\p{L}*|basar mısın|press|hit|tap)$|^(?:press|hit|tap)\s/u;
  const comboBody = (times ? c.slice(times[0].length) : c).replace(/^(?:press|hit|tap)\s+(?:the\s+)?/u, '')
    .replace(/(?:['’]\p{L}{0,3})?\s+(?:bas\p{L}*|basar mısın|press|hit|tap)$/u, '').replace(/\s+(?:tuş\p{L}*|keys?)$/u, '').trim();
  const combo = comboKeys(comboBody);
  if (combo && (verb.test(c) || /[+]/.test(comboBody))) {
    return { route: 'window_action', args: { keys: combo, times: Math.min(20, Math.max(1, count)), tr: `${combo} basıldı`, en: `Pressed ${combo}` } };
  }
  return null;
}

const MOD = { cmd: 'cmd', command: 'cmd', komut: 'cmd', '⌘': 'cmd', ctrl: 'ctrl', control: 'ctrl', kontrol: 'ctrl', alt: 'option', option: 'option', opsiyon: 'option', opt: 'option', shift: 'shift', şift: 'shift' };
const COMBO_KEY = /^(?:[a-z0-9]|enter|return|tab|space|escape|esc|delete|up|down|left|right|f\d{1,2})$/u;
/** "cmd+k", "command shift p" → "cmd+k", "cmd+shift+p"; null when it isn't a modifier combination. */
function comboKeys(body) {
  const parts = String(body).replace(/['’]\p{L}*$/u, '').split(/\s*[+\- ]\s*/u).filter(Boolean);
  if (parts.length < 2 || parts.length > 4) return null;
  const mods = parts.slice(0, -1).map(p => MOD[p]);
  const key = parts.at(-1);
  if (mods.some(m => !m) || !COMBO_KEY.test(key)) return null;
  return [...new Set(mods), key === 'esc' ? 'escape' : key === 'enter' ? 'return' : key].join('+');
}

// Direction words, said one after another to play or to move through slides: "sağ", "sola kaydır", "aşağı aşağı
// sağ", "iki kere sağa sonra yukarı", "swipe left". The app in front decides at once whether they are arrow keys
// (a game, slides, a video editor, game mode on: core/arrows.js) or the wheel (a page).
const DIRECTION = [
  ['sağ|sağa|sağı|right', 'right'], ['sol|sola|solu|left', 'left'],
  ['aşağı|aşağıya|aşşağı|asagi|down', 'down'], ['yukarı|yukarıya|yukari|up', 'up']
];
const COUNT = { bir: 1, iki: 2, üç: 3, dört: 4, beş: 5, altı: 6, yedi: 7, sekiz: 8, dokuz: 9, on: 10, two: 2, three: 3, four: 4, five: 5 };
const DIRECTION_FILLER = new RegExp(`^(?:kaydır${W}|kay|git|gider misin|geç|swipe|scroll|move|go|press|hit|bas|basar mısın|tuş${W}|ok${W}|arrow|key|kere|kez|defa|times?|daha|doğru|hadi|şimdi|bi|ve|sonra|ardından|then|and|please|lütfen|bakalım)$`, 'u');

/** "sağ sağ aşağı" → { moves: ['right', 'right', 'down'], keys } (keys: the arrow keys were named), or null. */
export function directionMoves(text) {
  const ws = lower(text).replace(/[,;.!?]+/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (!ws.length || ws.length > 24) return null;
  const moves = [];
  let pending = 0;
  let keys = false;
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i];
    const dir = DIRECTION.find(([re]) => new RegExp(`^(?:${re})$`, 'u').test(w))?.[1];
    if (dir) {
      for (let n = 0; n < Math.max(1, pending); n++) moves.push(dir);
      pending = 0;
      continue;
    }
    const n = /^\d{1,2}$/.test(w) ? Number(w) : COUNT[w];
    // a number is a count only with "kere"/"times" after it or a direction after it ("3 sağ", "iki kere sola")
    if (n && (ws[i + 1] && (/^(?:kere|kez|defa|times?)$/.test(ws[i + 1]) || DIRECTION.some(([re]) => new RegExp(`^(?:${re})$`, 'u').test(ws[i + 1]))))) {
      // "sağa iki kere": the count belongs to the direction before it
      if (moves.length && !ws.slice(i + 1).some(x => DIRECTION.some(([re]) => new RegExp(`^(?:${re})$`, 'u').test(x)))) {
        const last = moves.at(-1);
        for (let k = 1; k < n; k++) moves.push(last);
      } else pending = n;
      continue;
    }
    if (/^(?:tuş[\p{L}']*|ok[\p{L}']*|arrow|key)$/u.test(w)) keys = true;
    if (DIRECTION_FILLER.test(w)) continue;
    // stutter pieces of "kaydır" the recognizer wrote down ("Kaydı aşağı kaydır kay"), only beside the whole verb
    if (/^(?:ka|kayd|kaydı)$/u.test(w) && ws.some(x => /^kaydır/u.test(x))) continue;
    return null;
  }
  if (!moves.length || moves.length > 20) return null;
  return { moves, keys };
}

function directionRule(c) {
  const d = directionMoves(c);
  return d ? { route: 'direction', args: d } : null;
}

/** "oyun modu aç" / "ok tuşlarıyla oynayacağım" → on; "oyun modunu kapat" → off. */
function arrowModeRule(c) {
  const mode = `(?:oyun|game|ok tuşu|ok tuşları|yön tuşu|yön tuşları|arrow|arrow key)\\s*mod${W}`;
  if (new RegExp(`^${mode}\\s*(?:kapat${W}|bitir${W}|çık${W}|off)$|^${mode}dan çık${W}$|^(?:turn off|stop|disable|exit) (?:the )?(?:game|arrow key|arrow) mode$`, 'iu').test(c)) return { route: 'arrow_mode', args: { on: false } };
  if (new RegExp(`^${mode}\\s*(?:aç${W}|başlat${W}|etkinleştir${W}|on)?$|^(?:ok|yön) tuşlarıyla oyna${W}$|^(?:turn on|start|enable) (?:the )?(?:game|arrow key|arrow) mode$`, 'iu').test(c)) return { route: 'arrow_mode', args: { on: true } };
  return null;
}

/** "bir daha", "tekrar", "iki kere daha", "once more": the last plain command again. */
function repeatRule(c) {
  const m = c.match(/^(?:(bir|iki|üç|dört|beş|\d{1,2}) (?:kere|kez|defa) daha|bir daha|tekrarla|tekrar|yine|once more|again|one more time|(two|three|four|five|\d{1,2}) more times)(?: (?:lütfen|please|hadi))?$/u);
  if (!m) return null;
  const n = m[1] || m[2];
  const times = n ? (/^\d+$/.test(n) ? Number(n) : COUNT[n] || 1) : 1;
  return { route: 'repeat', args: { times: Math.min(20, Math.max(1, times)) } };
}

// "biraz daha", "10 daha artır", "daha da kıs", "a bit more", "less": more of the last plain command (the volume,
// the brightness, a scroll), said without a noun. Only these short sentences: "daha" inside a real sentence ("daha
// sonra bak", "bunu daha iyi yaz") is not one, "bir daha" / "iki kere daha" are repeatRule's.
const MORE_SIZE = 'biraz|azıcık|bi tık|bir tık|hafif|çok|epey|bayağı|baya|iyice';
const MORE_UP = `aç|açsana|açar mısın|artır${W}|arttır${W}|yükselt${W}|çoğalt${W}|parlat${W}|aydınlat${W}`;
const MORE_DOWN = `kıs${W}|azalt${W}|düşür${W}|karart${W}`;
const MORE_TR = new RegExp(`^(?:(${MORE_SIZE}|%\\s?\\d{1,3}|yüzde \\d{1,3}|\\d{1,3}) )?daha(?: (da|fazla|çok|az))?(?: (${MORE_UP}|${MORE_DOWN}))?(?: (?:lütfen|hadi|bakalım))?$`, 'u');
const MORE_EN = /^(?:(a bit|a little|a little bit|a tiny bit|slightly|a lot|much|way|even|some|\d{1,3}\s?%|\d{1,3} percent|\d{1,3}) )?(more|less)(?: please)?$/u;

/** "biraz daha" → { route: 'more', args: { n, size, dir } } (n: a number said; size: little/lots; dir: up/down said). */
function moreRule(c) {
  let m = c.match(MORE_TR);
  let amount, dir = null;
  if (m) {
    amount = m[1];
    if (m[2] === 'az') dir = 'down';
    if (m[3]) dir = new RegExp(`^(?:${MORE_DOWN})$`, 'u').test(m[3]) ? 'down' : 'up';
  } else {
    m = c.match(MORE_EN);
    if (!m) return null;
    amount = m[1];
    if (m[2] === 'less') dir = 'down';
  }
  const num = amount?.match(/\d{1,3}/)?.[0];
  const n = num ? Math.min(100, Number(num)) : null;
  if (n === 0) return null;
  const size = n ? null : amount && /^(?:çok|epey|bayağı|baya|iyice|a lot|much|way)$/u.test(amount) ? 'lots' : amount ? 'little' : null;
  return { route: 'more', args: { n, size, dir } };
}

// The big cursor ("imleci büyüt", "büyük imleç aç", "imleci normal yap", "big cursor off"): ~/.jevis/cursor.json,
// which the app reads (core/cursor.js). Before windowRule: "imleci büyüt" is not maximizing a window.
const CURSOR_NOUN = `(?:imle[cç]${W}|fare${W}|mouse${W})`;
function cursorRule(c) {
  const off = new RegExp(`^${CURSOR_NOUN} (?:normal|eski hal${W}|eski boyut${W}) (?:yap${W}|olsun|getir${W}|dön${W}|döndür${W})$|^(?:normal|küçük) ${CURSOR_NOUN} (?:yap${W}|olsun|aç${W}|getir${W})$|^büyük ${CURSOR_NOUN} (?:kapat${W}|kapansın|olmasın|istemiyorum)$|^${CURSOR_NOUN} büyütme${W} (?:kapat${W}|kapansın)$`, 'u');
  const more = new RegExp(`^${CURSOR_NOUN} (?:biraz )?daha(?: da)? (?:büyüt${W}|büyük (?:yap${W}|olsun))$|^(?:make )?(?:the )?(?:mouse )?(?:cursor|pointer) (?:even|a bit|a little) bigger$`, 'u');
  const bigger = new RegExp(`^${CURSOR_NOUN} (?:büyüt${W}|büyük (?:yap${W}|olsun)|büyüsün)$|^büyük ${CURSOR_NOUN} (?:aç${W}|olsun|getir${W}|ver)$`, 'u');
  const smaller = new RegExp(`^${CURSOR_NOUN} (?:biraz )?(?:daha )?(?:küçült${W}|küçülsün|küçük yap${W})$|^(?:make )?(?:the )?(?:mouse )?(?:cursor|pointer) (?:a bit |a little )?smaller$`, 'u');
  if (/^(?:turn off |disable )?(?:the )?big (?:mouse )?(?:cursor|pointer) off$|^(?:turn off|disable) (?:the )?big (?:mouse )?(?:cursor|pointer)$|^(?:normal|regular) (?:mouse )?(?:cursor|pointer)$|^(?:make )?(?:the )?(?:mouse )?(?:cursor|pointer) normal(?: again)?$|^reset (?:the )?(?:mouse )?(?:cursor|pointer)(?: size)?$/u.test(c) || off.test(c)) return { route: 'cursor', args: { action: 'off' } };
  if (more.test(c)) return { route: 'cursor', args: { action: 'more' } };
  if (smaller.test(c)) return { route: 'cursor', args: { action: 'smaller' } };
  if (/^(?:make |turn )?(?:the )?(?:mouse )?(?:cursor|pointer) (?:bigger|larger|big)$|^(?:turn on |enable )?(?:the )?big (?:mouse )?(?:cursor|pointer)(?: on)?$/u.test(c) || bigger.test(c)) return { route: 'cursor', args: { action: 'bigger' } };
  return null;
}

// Silent mode ("sessiz mod aç", "yazarak cevap ver", "konuşma, yaz" / "sessiz modu kapat", "sesli cevap ver"): answers
// written on the screen instead of spoken (core/silent.js). Whole sentences only: "sessize al", "sesi kapat" stay the
// volume's mute.
function silentRule(c) {
  const s = c.replace(/[,;]/g, ' ').replace(/\s+/g, ' ').replace(/ (?:lütfen|hadi|artık|bakalım)$/u, '').replace(/^(?:hadi|lütfen) /u, '');
  const off = new RegExp(`^sessiz mod(?:u)? (?:kapat${W}|kapa|kapansın|bitir${W}|kaldır${W})$|^sessiz moddan çık${W}$|^(?:bana )?(?:sesli|konuşarak|sesle) (?:cevap ver${W}|cevapla${W}|yanıt ver${W}|konuş${W})$|^(?:turn off |disable )(?:the )?silent mode$|^silent mode off$|^(?:answer|reply|respond|talk) (?:out loud|aloud|with (?:your )?voice)(?: again)?$`, 'u');
  const on = new RegExp(`^sessiz mod(?:u)? (?:aç${W}|açar mısın|başlat${W}|etkinleştir${W})$|^sessiz moda (?:geç${W}|gir${W}|al)$|^(?:bana )?(?:ekrana )?yaz(?:arak|ıyla) (?:cevap ver${W}|cevapla${W}|yanıt ver${W}|anlat${W})$|^konuşma (?:da )?(?:ekrana )?yaz${W}(?: bana)?$|^(?:turn on |enable |switch to )(?:the )?silent mode$|^silent mode on$|^(?:answer|reply|respond) (?:in writing|by writing|on (?:the )?screen)$|^(?:don't|do not) (?:talk|speak)(?: and)? write(?: it)?(?: on (?:the )?screen)?$`, 'u');
  if (off.test(s)) return { route: 'silent', args: { on: false } };
  if (on.test(s)) return { route: 'silent', args: { on: true } };
  return null;
}

// Show-only mode ("sadece göster", "bana göster, sen yapma", "show me, don't do it" / "sadece göster modunu kapat",
// "tamam artık sen yap", "you can do it now"): Handry explains and draws, it does nothing itself (core/show-only.js,
// guard/show-only.js). Whole sentences only: "bana hava durumunu göster", "show me the file", "sadece bunu göster" are
// requests. The way out in plain words ("artık sen yap", "you can do it now") counts only while the mode is on; otherwise
// it is just talk (an answer to a question) and goes on to the pilot.
export function showOnlyRule(c) {
  const s = String(c || '').toLocaleLowerCase('tr').replace(/[,;.!?]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/ (?:lütfen|hadi|please)$/u, '').replace(/^(?:hadi|lütfen|please) /u, '');
  const NAME = '(?:sadece|yalnızca) göster(?: modu(?:nu)?| moda| moduna)?';
  const off = new RegExp(`^(?:sadece|yalnızca) göster modu(?:nu)? (?:kapat${W}|kapa|kapansın|bitir${W}|kaldır${W})$|^(?:sadece|yalnızca) göster modundan çık${W}$|^(?:sadece|yalnızca) göster (?:modu )?(?:olmasın|istemiyorum)$|^(?:turn off|disable|exit|leave|stop) (?:the )?show[ -]only(?: mode)?$|^show[ -]only(?: mode)? off$`, 'u');
  // the way out in plain words: soft (only while the mode is on; otherwise it is just talk)
  const soft = new RegExp(`^(?:(?:tamam|peki) (?:artık )?|artık )sen yap(?:abilirsin)?$|^(?:tamam |peki )?(?:artık )?yapabilirsin(?: artık)?$|^sen yap artık$|^(?:(?:okay|ok|alright) )?you can (?:do it|go ahead)(?: now)?$|^(?:(?:okay|ok|alright) )?(?:now )?you do it(?: now)?$|^(?:okay |ok )?go ahead and do it(?: now)?$`, 'u');
  const on = new RegExp(`^${NAME}$|^${NAME} (?:aç${W}|açar mısın|başlat${W}|etkinleştir${W}|açık olsun|geç${W}|gir${W})$|^(?:bana )?göster(?: ama)?,? (?:sen )?yapma$|^(?:sen )?yapma(?: sadece| yalnızca)? (?:bana )?göster$|^(?:sadece|yalnızca) (?:bana )?göster,? (?:sen )?yapma$|^(?:just |only )?show me(?: how)?,? (?:but )?(?:don'?t|do not) (?:do (?:it|that|anything)|touch (?:anything|it))$|^(?:don'?t|do not) do (?:it|that|anything),? (?:just )?show me(?: how)?$|^(?:turn on|enable|switch to|start) (?:the )?show[ -]only(?: mode)?$|^show[ -]only(?: mode)?(?: on)?$`, 'u');
  if (off.test(s)) return { route: 'show_only', args: { on: false } };
  if (soft.test(s)) return showOnlyOn() ? { route: 'show_only', args: { on: false, soft: true } } : null;
  if (on.test(s)) return { route: 'show_only', args: { on: true } };
  return null;
}

// The pilot's picture balance (S17, core/sight.js): "her zaman ekrana bak" / "hep resimle bak" → always, "gerekince
// bak" / "otomatik bak" → auto, "resimsiz çalış" → off (and English). Whole sentences only, so "ekranı izle" (watch
// mode), "dakikada 60 bak", "şu videoyu izle", "ekrana bak" (a question to look now) stay what they were.
export function sightRule(c) {
  const s = String(c || '').toLocaleLowerCase('tr').replace(/[,;.!?]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/ (?:lütfen|hadi|artık|bundan sonra|please|from now on)$/u, '').replace(/^(?:hadi|lütfen|bundan sonra|artık|please|from now on) /u, '');
  const LOOK = `(?:ekrana |ekranı )?(?:bak${W}|gör${W})`;
  const always = new RegExp(`^(?:her zaman|hep|sürekli|her seferinde|her turda) (?:resimle|resme|görüntüyle|ekran görüntüsüyle|ss ile|screenshotla) ${LOOK}$|^(?:her zaman|hep|her seferinde|her turda) ekrana (?:resimle |görüntüyle )?bak${W}$|^(?:her zaman|hep) (?:resim|görüntü|ekran görüntüsü|ss) (?:al${W}|gönder${W}|kullan${W})$|^always look at the screen$|^always (?:use|send|take) (?:a )?(?:pictures?|screenshots?)$|^always look with (?:a )?pictures?$`, 'u');
  const auto = new RegExp(`^(?:gerekince|gerektiğinde|lazım olunca|lazım olduğunda|ihtiyaç olunca|ihtiyaç olduğunda) (?:resimle |görüntüyle )?${LOOK}$|^(?:ekrana |resme )?otomatik (?:olarak )?bak${W}$|^(?:resim|görüntü) (?:modu |modunu )?otomatik (?:yap${W}|olsun)$|^look (?:at the screen )?(?:only )?when (?:needed|necessary|you need to)$|^(?:look|pictures?) (?:on )?auto(?:matic(?:ally)?)?$`, 'u');
  const off = new RegExp(`^(?:resimsiz|görüntüsüz|ekran görüntüsüz|ss'?siz) (?:çalış${W}|devam et${W}|bak${W})$|^(?:resim|görüntü|ekran görüntüsü) (?:alma|gönderme|kullanma)(?: artık)?$|^(?:resimle|görüntüyle) bakma$|^work without (?:any )?(?:pictures|screenshots|images)$|^(?:no|stop (?:using|sending|taking)) (?:pictures|screenshots|images)$`, 'u');
  if (always.test(s)) return { route: 'sight', args: { mode: 'always' } };
  if (auto.test(s)) return { route: 'sight', args: { mode: 'auto' } };
  if (off.test(s)) return { route: 'sight', args: { mode: 'off' } };
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// "Keep going until I say stop" and standing spoken triggers (core/loop.js, core/triggers.js)

// Said with these the sentence is a loop for sure ("ben dur diyene kadar", "durana kadar", "until I say stop")
const UNTIL_STOP = new RegExp(`(?<![\\p{L}])(?:(?:ben\\s+|sen\\s+)*(?:dur|stop|yeter)\\s+(?:diyene|deyene|diyinceye|deyinceye|dediğim ana)(?:\\s+(?:kadar|dek|değin))?|(?:ben\\s+)?(?:durana|durdurana|duruncaya|durduruncaya)\\s+(?:kadar|dek|değin)|(?:until|till|'til)\\s+i\\s+(?:say|tell you(?:\\s+to)?)\\s+(?:stop|so|enough)|(?:until|till)\\s+i\\s+stop\\s+you|non-?stop)(?![\\p{L}])`, 'u');
// "devam et durma", "durmadan devam et"
const GO_ON_NO_STOP = /(?<![\p{L}])(?:(?:devam et\p{L}*|sürdür\p{L}*)\s+durma|durma(?:dan)?\s+(?:devam et\p{L}*|sürdür\p{L}*))(?![\p{L}])/u;
// weaker, only at the start or the end of the sentence ("sürekli sağa bas", "aşağı kaydır sürekli")
const WEAK_LOOP = 'sürekli|devamlı|durmadan|hiç durmadan|aralıksız|art arda|arka arkaya|continuously|over and over';
const LOOP_NUM = { yarım: 0.5, bir: 1, iki: 2, üç: 3, dört: 4, beş: 5, on: 10, half: 0.5, one: 1, two: 2, three: 3, four: 4, five: 5, ten: 10 };
// nothing but "go on" / "do it again": the last plain command is repeated
const LOOP_ONLY = /^(?:devam et\p{L}*|devam|tekrarla\p{L}*|tekrar et\p{L}*|tekrar|yap\p{L}*|et|bas|bas\p{L}*|sürdür\p{L}*|böyle (?:yap|devam et)|bunu yap|aynısını yap|aynı şeyi yap|keep going(?: on)?|go on|carry on|continue|keep at it|repeat(?: it| that)?|do it|keep doing (?:it|that|this)|keep pressing|keep it up|going)?$/u;
const GERUND = { scrolling: 'scroll', pressing: 'press', swiping: 'swipe', hitting: 'hit', tapping: 'tap', going: 'go', moving: 'move', turning: 'turn', skipping: 'skip', clicking: 'click' };

/**
 * "ben dur diyene kadar devam et" → { everyMs } (the last plain command again and again);
 * "dur diyene kadar aşağı kaydır", "sürekli sağa bas", "keep scrolling down until I say stop" → { everyMs, inner };
 * null when it is not such a sentence. Speed: "yavaş" 1200 ms, default 600, "hızlı" 300, "(N) saniyede bir" N s.
 */
const enI = s => s.replace(/(?<![\p{L}])ı(?![\p{L}])/gu, 'i');

export function loopCommand(text) {
  let c = enI(lower(text)).replace(/[“”"]/g, '').replace(/[.!,;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!c || LATER.test(c) || QUESTION.test(c) || c.split(' ').length > 16) return null;
  let strong = false;
  let rest = c;
  if (UNTIL_STOP.test(rest)) { strong = true; rest = rest.replace(UNTIL_STOP, ' '); }
  if (GO_ON_NO_STOP.test(rest)) { strong = true; rest = rest.replace(GO_ON_NO_STOP, ' devam et '); }
  // "don't stop until I say stop": the "don't stop" belongs to the loop
  if (strong) rest = rest.replace(/(?<![\p{L}'])(?:don'?t|do not|never) stop(?![\p{L}])/u, ' ');
  rest = rest.replace(/\s+/g, ' ').trim();
  if (!strong) {
    const weak = new RegExp(`^(?:${WEAK_LOOP})\\s+|\\s+(?:${WEAK_LOOP})$|^(?:${WEAK_LOOP})$`, 'u');
    if (!weak.test(rest)) return null;
    rest = rest.replace(weak, ' ').trim();
    // "sürekli" alone says nothing to do
    if (!rest) return null;
  }
  if (NEGATED.test(rest)) return null;
  // the beat
  let everyMs = 600;
  const SEC = `(\\d{1,2}(?:[.,]5)?|${Object.keys(LOOP_NUM).join('|')})`;
  const speeds = [
    [new RegExp(`(?<![\\p{L}\\d])(?:her\\s+)?${SEC}\\s+saniyede\\s+bir(?![\\p{L}])|(?<![\\p{L}])her\\s+${SEC}\\s+saniyede(?![\\p{L}])|(?<![\\p{L}])every\\s+${SEC}\\s+seconds?(?![\\p{L}])`, 'u'), m => 1000 * (LOOP_NUM[m[1] || m[2] || m[3]] ?? Number(String(m[1] || m[2] || m[3]).replace(',', '.')))],
    [/(?<![\p{L}])(?:saniyede bir|her saniye|every second|once a second|each second)(?![\p{L}])/u, () => 1000],
    [/(?<![\p{L}])(?:yavaş yavaş|yavaşça|yavaş|slowly|slow)(?![\p{L}])/u, () => 1200],
    [/(?<![\p{L}])(?:hızlı hızlı|hızlıca|hızlı|çabuk çabuk|çabuk|quickly|fast)(?![\p{L}])/u, () => 300]
  ];
  for (const [re, ms] of speeds) {
    const m = rest.match(re);
    if (!m) continue;
    everyMs = ms(m);
    rest = rest.replace(re, ' ').replace(/\s+/g, ' ').trim();
    break;
  }
  everyMs = Math.min(10000, Math.max(200, Math.round(everyMs) || 600));
  // around the command: "ben", "lütfen", "devam et" at the end, "kaydırmaya devam et" → "kaydır", "keep scrolling" → "scroll"
  rest = rest.replace(/^(?:(?:ben|sen|lütfen|hadi|please|just)\s+)+/u, '').replace(/(?:\s+(?:lütfen|hadi|please|bakalım))+$/u, '')
    .replace(/(\p{L}+?)m[ae]y[ae]\s+(?:devam et\p{L}*|sürdür\p{L}*)$/u, '$1')
    .replace(/\s+(?:devam et\p{L}*|tekrarla\p{L}*|tekrar et\p{L}*|sürdür\p{L}*)$/u, '')
    .replace(/^keep\s+on\s+/u, 'keep ').replace(/^keep\s+(?!going(?:\s|$))(\p{L}+ing)(?=\s|$)/u, (m, g) => GERUND[g] || m)
    .trim();
  if (LOOP_ONLY.test(rest)) return { everyMs };
  // a weak word only makes a loop of a command the rules know ("sürekli bana mesaj atıyor" is talk)
  if (!strong && !quickStep(rest)) return null;
  return { everyMs, inner: rest };
}

const SAY_WHEN = '(?:dediğimde|dediğim zaman|dediğim an|dediğim anda|deyince|deyişimde|desem|dersem|diyince|diyende)';
const TRIGGER_TR = new RegExp(`^(?:bundan sonra\\s+|artık\\s+|şu andan itibaren\\s+)?(?:her\\s+(?:sefer(?:inde)?\\s+|ne zaman\\s+)?|ne zaman\\s+)(?:ben\\s+)?["'“‘]?(.+?)["'”’]?\\s+${SAY_WHEN}(?:\\s+(?:de|da|sen))?\\s*,?\\s+(.+)$`, 'u');
const TRIGGER_QUOTED = new RegExp(`^(?:bundan sonra\\s+|artık\\s+)?["'“‘](.+?)["'”’]\\s+${SAY_WHEN}(?:\\s+(?:de|da|sen))?\\s*,?\\s+(.+)$`, 'u');
const TRIGGER_EN = /^(?:from now on\s*,?\s+)?(?:whenever|every time|each time|any ?time)\s+i\s+say\s+(.+)$/u;
const TRIGGER_WORD = `tetikleyici${W}|tetik${W}|triggers?`;

/**
 * Standing spoken triggers:
 *   "her 'sonraki' dediğimde sağ ok'a bas", "ne zaman 'geç' desem sağa kaydır", "whenever I say next press the
 *   right arrow"                                       → { action: 'add', phrase, command }
 *   "tetikleyiciler neler", "list the triggers"         → { action: 'list' }
 *   "'sonraki' tetikleyicisini sil", "tetikleyicileri sil", "stop the triggers" → { action: 'remove', phrase? }
 */
export function triggerCommand(text) {
  const c = enI(lower(text)).replace(/[.!]+$/, '').trim();
  if (!c) return null;
  // matched on the words as they were written, so the command keeps its button's own letters ("Gönder'e bas")
  const said = String(text).replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const ci = re => new RegExp(re.source, 'iu');
  let m = said.match(ci(TRIGGER_TR)) || said.match(ci(TRIGGER_QUOTED));
  if (m) {
    const phrase = m[1].replace(/^["'“‘]|["'”’]$/g, '').trim();
    const command = m[2].trim();
    return phrase && command ? { action: 'add', phrase, command } : null;
  }
  m = said.match(ci(TRIGGER_EN));
  if (m) {
    const rest = m[1].trim();
    const quoted = rest.match(/^["'“‘](.+?)["'”’]\s*,?\s+(.+)$/u) || rest.match(/^([^,]{1,40}),\s*(.+)$/u);
    if (quoted) return { action: 'add', phrase: quoted[1].trim(), command: quoted[2].trim() };
    const ws = rest.split(' ');
    // the phrase is the first words; the command, what the rules know, starts after them
    for (let k = 1; k <= Math.min(4, ws.length - 1); k++) {
      const command = ws.slice(k).join(' ');
      if (quickStep(command)) return { action: 'add', phrase: ws.slice(0, k).join(' '), command };
    }
    return ws.length > 1 ? { action: 'add', phrase: ws[0], command: ws.slice(1).join(' ') } : null;
  }
  if (!has(c, TRIGGER_WORD) || c.split(' ').length > 7) return null;
  if (has(c, `sil${W}|kaldır${W}|kapat${W}|iptal${W}|unut${W}|durdur${W}|remove|delete|stop|clear|cancel|turn off|forget|disable`)) {
    const all = has(c, `tetikleyiciler${W}|triggers|hepsi${W}|tüm${W}|bütün${W}|all|every`);
    const named = c.match(/["'“‘](.+?)["'”’]/u)?.[1]
      || c.match(/(?:remove|delete|stop|clear|cancel|turn off|forget|disable)\s+(?:the\s+)?(.+?)\s+trigger$/u)?.[1]
      || c.match(new RegExp(`^(.+?)\\s+(?:tetikleyici${W}|tetiğ${W}|tetik${W})(?:\\s|$)`, 'u'))?.[1];
    const phrase = named && !has(named, `sil${W}|kaldır${W}|kapat${W}|remove|delete|stop|clear|cancel|turn off|forget|disable|the|bu|şu|o|bütün|tüm|all`) ? named.trim() : null;
    return { action: 'remove', ...(phrase && !all ? { phrase } : {}) };
  }
  if (has(c, `neler|ne|hangi${W}|var|göster${W}|listele${W}|say|list|show|what|which|are there`)) return { action: 'list' };
  return null;
}

/** Routes a trigger may run (plain ones the rules decide alone; never a loop, a trigger, the memory, Claude, a mode). */
export const NOT_TRIGGERABLE = new Set(['loop', 'trigger_add', 'trigger_list', 'trigger_remove', 'memory', 'claude_send', 'claude_start', 'silent', 'watch', 'arrow_mode', 'preset', 'sight']);

/** "aşağı kaydır", "biraz yukarı kaydır", "en alta in", "sayfanın başına çık", "scroll down a lot" → { direction, pixels | end }. */
/**
 * Scrolling one part of the window ("sol taraftaki listeyi aşağı kaydır", "sağdaki paneli yukarı kaydır", "soldaki
 * menüyü kaydır", "scroll the left list down"): { direction, pixels, side }; the wheel goes over the left or right
 * part of the front window (core/router.js). A side word in its place form ("soldaki", "sol taraftaki", "left") and
 * a part ("liste", "panel", "menü"…) are both needed: "sola kaydır" is a direction, "soldaki masaüstüne geç" a desktop.
 */
const PART = `liste${W}|panel${W}|pano${W}|menü${W}|kenar çubuğ${W}|yan menü${W}|sütun${W}|kolon${W}|taraf${W}|bölüm${W}|kısm${W}|kısım${W}|list|pane|panel|sidebar|side ?bar|menu|column|section|side`;
function partScrollRule(c) {
  if (!has(c, `kaydır${W}|scroll`) || !has(c, PART) || has(c, `masaüstü${W}|masa üstü${W}|desktop${W}|space${W}|sekme${W}|tab${W}`)) return null;
  if (c.split(' ').length > 9) return null;
  const side = has(c, `soldaki|solda|sol|left`) ? 'left' : has(c, `sağdaki|sağda|sağ|right`) ? 'right' : null;
  if (!side) return null;
  const up = has(c, `yukarı${W}|up`);
  const pixels = has(c, LITTLE) ? 220 : has(c, LOTS) ? 1400 : 600;
  return { route: 'scroll', args: { direction: up ? 'up' : 'down', pixels, side } };
}

function scrollRule(c) {
  // a page at a time: "bir sayfa aşağı", "sayfa yukarı", "page down", "yarım sayfa aşağı", "scroll down a page" (the
  // verb may be left out when the page is named: it is the key's own name)
  const halfPage = has(c, 'yarım sayfa|half (?:a )?page');
  const wholePage = !halfPage && has(c, 'bir sayfa|sayfa kadar|tam sayfa|one page|a page|full page|(?:^|\\s)sayfa (?:aşağı|yukarı)|page (?:down|up)');
  const verb = has(c, `kaydır${W}|kay|in|iner misin|çık|çıkar mısın|git|gel|scroll|go|move`) || ((halfPage || wholePage) && c.split(' ').length <= 5);
  const down = has(c, `aşağı${W}|alta|alt${W}|sona|sonuna|en son${W}|down|bottom`);
  const up = has(c, `yukarı${W}|üste|üst${W}|başa|başına|en baş${W}|up|top`);
  const side = has(c, 'sağa|right') ? 'right' : has(c, 'sola|left') ? 'left' : null;
  if (!verb || (!down && !up && !side)) return null;
  // only a scroll sentence: a page, an amount, a direction, the verb
  const rest = c.split(' ').filter(w => !new RegExp(`^(?:sayfa${W}|ekran${W}|pencere${W}|liste${W}|biraz|azıcık|az|çok|epey|bayağı|baya|iyice|bir|bi|tık|sayfa|yarım|tam|kadar|doğru|en|daha|hızlı|yavaş|aşağı${W}|yukarı${W}|alta|alt${W}|üste|üst${W}|sona|sonuna|son${W}|başa|başına|baş${W}|sağa|sola|kaydır${W}|kay|in|iner|çık|çıkar|git|gel|mısın|misin|scroll|go|move|down|up|left|right|to|the|a|one|half|bit|little|lot|page|top|bottom|of|all|way|please|lütfen|hadi|şimdi|doğru)$`, 'u').test(w));
  if (rest.length) return null;
  // "aşağı in" / "yukarı çık" need a scroll verb or an end, "git" alone with "yukarı" is fine too; a bare "in" is not enough
  if (!has(c, `kaydır${W}|kay|scroll`) && !has(c, `in|iner misin|çık|çıkar mısın|git|gel|go`) && !halfPage && !wholePage) return null;
  const direction = side || (down ? 'down' : 'up');
  if (!side && has(c, `en alta|en aşağı${W}|sona|sonuna|en son${W}|en üste|en yukarı${W}|başa|başına|en baş${W}|bottom|top|all the way`)) return { route: 'scroll', args: { direction, end: true } };
  // a page is about 85 % of the front window's height when it is known (core/router.js), else 800 px; half a page 40 % / 400 px
  if (wholePage || halfPage) return { route: 'scroll', args: { direction, pixels: halfPage ? 400 : 800, page: halfPage ? 0.4 : 0.85 } };
  const pixels = has(c, LITTLE) ? 220 : has(c, LOTS) ? 1400 : 600;
  return { route: 'scroll', args: { direction, pixels } };
}

// ---------------------------------------------------------------------------------------------------------------
// Desktops, windows and tabs

function spaceRule(c) {
  const place = `(?:masaüstü${W}|masa üstü${W}|ekran${W}|space${W}|desktop${W})`;
  const go = `(?:geç${W}|git${W}|gel${W}|kaydır${W}|dön${W}|move|switch|go)`;
  const num = c.match(new RegExp(`(?:masaüstü|desktop|space)\\s*(\\d)|(\\d)\\.?\\s*(?:masaüstü|desktop|space)`, 'iu'));
  if (num && has(c, go)) return { route: 'space_switch', args: { to: Number(num[1] || num[2]) } };
  if (!new RegExp(`${place}`, 'iu').test(c) || !has(c, go)) return null;
  if (has(c, `sol${W}|önceki${W}|bir önceki|geri${W}|left|previous`)) return { route: 'space_switch', args: { direction: 'left' } };
  if (has(c, `sağ${W}|sonraki${W}|bir sonraki|diğer${W}|başka${W}|yan${W}|öbür${W}|öteki${W}|right|next|other|another`)) return { route: 'space_switch', args: { direction: 'right' } };
  return null;
}

// [words, keys or { arrange }], checked in order; the app is the front one (or the one named: "Chrome'da yeni sekme aç")
const WINDOW_ACTIONS = [
  ['yeni sekme|new tab', { keys: 'cmd+t', tr: 'Yeni sekme', en: 'New tab' }],
  [`(?:bu |şu )?sekme${W} kapat${W}|close (?:this |the )?tab`, { keys: 'cmd+w', tr: 'Sekme kapatıldı', en: 'Tab closed' }],
  ['yeni pencere|new window', { keys: 'cmd+n', tr: 'Yeni pencere', en: 'New window' }],
  // (one window; "pencereleri kapat" is all of them, the last entry)
  [`(?:bu |şu )?pencere(?!ler)${W} kapat${W}|close (?:this |the )?window`, { keys: 'cmd+w', tr: 'Pencere kapatıldı', en: 'Window closed' }],
  [`sonraki sekme${W}|bir sonraki sekme${W}|next tab`, { keys: 'ctrl+tab', tr: 'Sonraki sekme', en: 'Next tab' }],
  [`önceki sekme${W}|bir önceki sekme${W}|previous tab`, { keys: 'ctrl+shift+tab', tr: 'Önceki sekme', en: 'Previous tab' }],
  [`(?:sayfa${W} )?yenile|(?:sayfa${W} )?yeniden yükle|tazele|reload|refresh(?: the page)?`, { keys: 'cmd+r', tr: 'Yenilendi', en: 'Reloaded' }],
  [`(?:sayfada |bir sayfa )?geri git|geri dön|geriye (?:dön|git)|(?:bir )?önceki sayfaya (?:git|dön)|go back`, { keys: 'cmd+[', tr: 'Geri gidildi', en: 'Went back' }],
  ['ileri git|ileriye git|ileri dön|(?:bir )?sonraki sayfaya (?:git|geç)|go forward', { keys: 'cmd+]', tr: 'İleri gidildi', en: 'Went forward' }],
  [`tam ekran${W}|full ?screen`, { keys: 'ctrl+cmd+f', tr: 'Tam ekran', en: 'Full screen' }],
  // (the window, not "yazıyı büyüt" / "resmi küçült": those are zoom, or the brain's)
  [`pencere${W} (?:biraz )?küçült${W}|^küçült${W}$|simge durumuna küçült|dock['’]?a (?:al|indir)|minimi[sz]e`, { arrange: 'kucult', tr: 'Küçültüldü', en: 'Minimized' }],
  [`pencere${W} (?:biraz )?büyüt${W}|^büyüt${W}$|ekranı kaplasın|tüm ekrana yay|maximi[sz]e`, { arrange: 'tam', tr: 'Büyütüldü', en: 'Maximized' }],
  [`(?:pencere${W} )?(?:sola yasla|sol yarı${W}|sola al|sola yerleştir)|(?:snap|move) (?:it )?(?:to the )?left|left half`, { arrange: 'sol', tr: 'Sola yaslandı', en: 'Snapped left' }],
  [`(?:pencere${W} )?(?:sağa yasla|sağ yarı${W}|sağa al|sağa yerleştir)|(?:snap|move) (?:it )?(?:to the )?right|right half`, { arrange: 'sag', tr: 'Sağa yaslandı', en: 'Snapped right' }],
  // every window of the front app ("pencereleri kapat", "bütün açık pencereleri kapat", "close all windows"): ⌥⌘W;
  // not in WINDOW_BY_NAME (no Jev choice), never looped or a trigger (CLOSES_ALL)
  [`pencereler${W} (?:hepsini |tümünü |hep )?kapat${W}|close (?:all |every )(?:the |my |of the )?windows?|close (?:the |my )?windows`, { keys: 'cmd+alt+w', tr: 'Pencereler kapatıldı', en: 'Windows closed' }],
  // the tab just closed ("kapattığım sekmeyi geri aç", "reopen closed tab"): ⌘⇧T in the browsers
  [`(?:son )?kapat\\p{L}* sekme${W} (?:geri|tekrar|yeniden) (?:aç|getir)${W}|(?:geri|tekrar|yeniden) aç(?:ar mısın)? (?:son )?(?:kapat\\p{L}* )?sekme${W}|(?:reopen|restore|undo close(?:d)?) (?:the )?(?:last |recently )?(?:closed )?tab`, { keys: 'cmd+shift+t', tr: 'Kapanan sekme geri açıldı', en: 'Closed tab reopened' }]
];

/** Keys that close every window at once: never repeated by a loop, never a trigger's command. */
export const CLOSES_ALL = new Set(['cmd+alt+w', 'cmd+option+w', 'alt+cmd+w']);

/** Jev's window_how choice → the same action the rules use. */
export const WINDOW_BY_NAME = {
  new_tab: 0, close_tab: 1, new_window: 2, close_window: 3, next_tab: 4, previous_tab: 5, reload: 6, back: 7, forward: 8, full_screen: 9, minimize: 10, maximize: 11, left_half: 12, right_half: 13
};
export const windowAction = name => WINDOW_ACTIONS[WINDOW_BY_NAME[name]]?.[1] || null;

function windowRule(c, text, front = null) {
  for (const [re, action] of WINDOW_ACTIONS) {
    if (!has(c, re)) continue;
    // "Chrome'da yeni sekme aç": in that app
    const app = words(text).map(w => (/['’](?:da|de|ta|te|nda|nde)$/iu.test(w) ? resolveName(w, { kinds: ['app'] }) : null)).find(Boolean)
      || (c.match(/\bin ([\p{L} ]+)$/iu) ? resolveName(c.match(/\bin ([\p{L} ]+)$/iu)[1], { kinds: ['app'] }) : null);
    // "yenile", "geri git", "ileri git", "yeni sekme": ⌘R, ⌘[ ⌘] ⌘T are other things in other apps (⌘R is Reply in
    // Mail): only to the app named, or the one in front (Handry's own bar: the one behind it), when the key means
    // that there (core/appkeys.js); otherwise the brain, who sees the screen
    if (keyNeedsApp(action.keys) && !keyFits(action.keys, app ? { app: app.target, bundleId: app.bundleId } : effectiveFront(front))) return null;
    return { route: 'window_action', args: { ...action, ...(app ? { app: app.target } : {}) } };
  }
  return null;
}

/** Does this sentence say a key that depends on the front app? (core/router.js then asks what is in front, cheaply.) */
export function needsFront(text) {
  const c = lower(text);
  return WINDOW_ACTIONS.some(([re, a]) => keyNeedsApp(a.keys) && has(c, re)) || has(c, `yakınla\\p{L}*|uzakla\\p{L}*|zoom\\p{L}*`);
}

// ---------------------------------------------------------------------------------------------------------------
// Zoom: "yakınlaştır", "uzaklaştır", "biraz yakınlaş", "normal boyut", "zoom in", "zoom out", "actual size". the keypad's
// ⌘+ and ⌘- ("plus" / "minus", the same key on every layout: on Turkish-Q "=" is ⇧0, so ⌘= would not zoom) and ⌘0 to
// the app in front. Not "imleci büyüt" (the big cursor, cursorRule) and not "pencereyi büyüt" (windowRule). Where
// the app in front has a profile with its own zoom commands (DaVinci Resolve) the profile answers, not this.
const ZOOM_OBJECT = '(?:ekranı|sayfayı|yazıyı|yazıları|metni|görüntüyü|resmi|haritayı|belgeyi|fontu|yazı boyutunu|yazı tipini|bunu|şunu|onu|şu|bu|zaman çizelgesini|çizelgeyi|the (?:screen|page|text|font|image|picture|map|writing|document)|it|this|that)';
const ZOOM_SOFT = '(?:lütfen|hadi|şimdi|biraz|azıcık|bi tık|bir tık|bir|bi|hafif|hafifçe|çok|epey|bayağı|baya|iyice|daha|da|please|just|a bit|a little|a lot|slightly|much|more|even|again|some|bakalım)';
const ZOOM_END = '(?:sana|ır mısın|ır mısınız|abilir misin|abilir misiniz|ın|ıver|alım|ar mısın)?';
const ZOOM_IN = `(?:yakınlaş|yakınlaştır|yaklaş)${ZOOM_END}|zoom(?:u)? (?:yap|et|in)|zoom in|(?:yazıyı|yazıları|yazı boyutunu|yazı tipini|metni|fontu|sayfayı|görüntüyü|resmi|haritayı|belgeyi) (?:biraz |azıcık |iyice |çok )?büyüt(?:sene|sana|ür müsün)?|make (?:the )?(?:text|font|page|image|picture|map|writing|document) (?:a bit |a little |much |slightly )?(?:bigger|larger)`;
const ZOOM_OUT = `(?:uzaklaş|uzaklaştır)${ZOOM_END}|zoom(?:u)? out|zoom out|(?:yazıyı|yazıları|yazı boyutunu|yazı tipini|metni|fontu|sayfayı|görüntüyü|resmi|haritayı|belgeyi) (?:biraz |azıcık |iyice |çok )?küçült(?:sene|sana|ür müsün)?|make (?:the )?(?:text|font|page|image|picture|map|writing|document) (?:a bit |a little |much |slightly )?smaller`;
const ZOOM_RESET = `(?:normal|gerçek|asıl|varsayılan|orijinal|%\\s?100|yüzde yüz) boyut(?:a|u)?(?: (?:getir|yap|olsun|döndür|dön|sıfırla))?|boyutu sıfırla|(?:yakınlaştırmayı|zoomu|zoom'u|zoom|yakınlaştırma) sıfırla|zoom(?:u)? normal(?:e)?(?: yap| getir)?|actual size|normal size|(?:reset|default) (?:the )?zoom|zoom (?:to )?(?:normal|actual size|100\s?%|reset)`;
const ZOOM_NUM = { iki: 2, üç: 3, dört: 4, beş: 5, two: 2, three: 3, four: 4, five: 5 };

function zoomRule(c, front = null) {
  let s = c.replace(/[,;]+/g, ' ').replace(/\s+/g, ' ').trim();
  let times = null;
  const count = s.match(/(?:^|\s)(\d{1,2}|iki|üç|dört|beş|two|three|four|five)\s+(?:kere|kez|defa|times?)(?=\s|$)/u);
  if (count) { times = ZOOM_NUM[count[1]] || Number(count[1]); s = s.replace(count[0], ' ').replace(/\s+/g, ' ').trim(); }
  const lots = has(s, 'çok|epey|bayağı|baya|iyice|a lot|much|way');
  const soft = new RegExp(`^(?:${ZOOM_SOFT}\\s+)*`, 'iu');
  const objects = new RegExp(`^(?:${ZOOM_OBJECT}\\s+)?`, 'iu');
  const body = s.replace(soft, '').replace(objects, '').replace(soft, '').replace(new RegExp(`(?:\\s+${ZOOM_SOFT})+$`, 'iu'), '').trim();
  const whole = re => new RegExp(`^(?:${re})$`, 'iu').test(body) || new RegExp(`^(?:${re})$`, 'iu').test(s.replace(soft, '').replace(new RegExp(`(?:\\s+${ZOOM_SOFT})+$`, 'iu'), '').trim());
  let args = null;
  if (whole(ZOOM_RESET)) args = { keys: 'cmd+0', tr: 'Normal boyut', en: 'Actual size' };
  else if (whole(ZOOM_IN)) args = { keys: 'cmd+plus', times: times || (lots ? 3 : 1), tr: 'Yakınlaştırıldı', en: 'Zoomed in' };
  else if (whole(ZOOM_OUT)) args = { keys: 'cmd+minus', times: times || (lots ? 3 : 1), tr: 'Uzaklaştırıldı', en: 'Zoomed out' };
  if (!args) return null;
  // the app in front brings its own zoom commands (a profile): its words are its own
  const profile = profileFor(effectiveFront(front));
  if (profile && [...profile.phrases.keys()].some(k => /zoom|yakin|uzak/.test(k))) return null;
  if (args.times === 1) delete args.times;
  args.times = args.times && Math.min(20, Math.max(1, args.times));
  if (!args.times) delete args.times;
  return { route: 'window_action', args };
}

// ---------------------------------------------------------------------------------------------------------------
// Typing a text that is said, pressing a named control

const DEICTIC = /^(?:bu|şu|o|buna|şuna|ona|bunu|şunu|onu|burası|burasına|buraya|şuraya|orası|oraya|this|that|it|here|there|this one|that one)$/iu;

// What reads like a job for the brain, not a text to type: "type reply to Anna and send it", "type an email to Bob",
// "şunu yaz Anna'ya cevap yaz ve gönder". Only the loose forms ("type X", "şunu yaz X": no colon, no quotes) are
// judged by this; quoted text and "yaz: …" / "type: …" are literal, whatever they say.
const TASK_HEAD = /^(?:(?:a|an|the|my|me|to|out|up|back)\s+)*(?:reply|respond|answer|write|compose|draft|send|e-?mail|mail|message|text|dm|tell|ask|search|google|look up|find|fill|submit|post|comment|review|summari[sz]e|translate|rewrite|cevap|yanıt|mail|e-?posta|mesaj|not|yorum)(?![\p{L}])/iu;
const TASK_TAIL = /(?:\s*(?:,|;|\band\b|\bthen\b|\bve\b|\bsonra\b)\s*)(?:send|submit|post|publish|share|press|hit|click|enter|e-?mail|reply|gönder\p{L}*|yolla\p{L}*|paylaş\p{L}*|yayınla\p{L}*|enter\p{L}*|bas\p{L}*|kaydet\p{L}*)(?:\s+(?:it|that|this|them|enter|return|send|onu|bunu|şunu|mesajı|maili))?\s*[.!]?$|^(?:send|submit|post|gönder\p{L}*)\b/iu;
const looksLikeTask = loose => TASK_HEAD.test(loose) || TASK_TAIL.test(loose);

/** "şunu yaz: merhaba", "'merhaba' yaz", "type hello world" → the text; null when the text isn't said plainly. */
export function typedText(text) {
  const t = String(text).trim();
  let loose = false;
  let m = t.match(/^(?:şunu\s+|şöyle\s+|bunu\s+)?(?:yaz|yazar mısın|yazsana|type|write)\s*[:：]\s*(.+)$/iu); // yaz: …
  if (!m) {
    m = t.match(/^["“'‘](.+?)["”'’]\s*(?:diye\s+)?(?:yaz|yazar mısın|yazsana)$/iu) // "…" yaz
      || t.match(/^(?:type|write)\s+["“'‘](.+?)["”'’]$/iu);
  }
  if (!m) {
    m = t.match(/^(?:şunu|şöyle)\s+(?:yaz|yazar mısın|yazsana)\s+(.+)$/iu) // şunu yaz …
      || t.match(/^type\s+(?!(?:a|an|the|my|me|it)\b)(.+)$/iu);
    loose = Boolean(m);
  }
  const out = m?.[1]?.trim().replace(/^["“'‘]|["”'’]$/g, '');
  if (loose && out && looksLikeTask(out)) return null;
  return out && out.length <= 400 ? out : null;
}

function typeRule(c, text) {
  if (!has(c, 'yaz|yazar mısın|yazsana|type|write')) return null;
  const said = typedText(text);
  return said ? { route: 'type_text', args: { text: said } } : null;
}

const PRESS_TR = /^(.+?)\s+(?:düğme(?:si|sine)|buton(?:u|una)|tuş(?:u|una)|menü(?:sü|süne)|sekme(?:si|sine)|link(?:i|ine)|bağlantı(?:sı|sına)|seçene(?:ği|ğine))?\s*(?:tıkla|tıklar mısın|tıklasana|tıklayın|bas|basar mısın|basın|basıver|basabilir misin|seç|seçer misin)$/iu;
const PRESS_EN = /^(?:please\s+)?(?:click|press|tap|hit|choose|select)\s+(?:on\s+)?(?:the\s+)?(.+?)(?:\s+(?:button|link|tab|menu item|option))?$/iu;

// Spoken filler around a press sentence ("Okay kütüphanelere bir tıkla bakalım"): before it, after it.
// (not before a kind word: "Tamam düğmesine bas" is the button "Tamam")
const PRESS_KIND = '(?:düğme|buton|tuş|menü|sekme|link|bağlantı|seçene)';
const PRESS_LEAD = new RegExp(`^(?:(?:okay|okey|ok|tamam|peki|hadi|haydi|şimdi|ya|bro|kanka|dostum|evet|hmm|ee+)[,\\s]+)+(?!${PRESS_KIND})`, 'iu');
const PRESS_TAIL = /(?:[,\s]+(?:bakalım|bakayım|bakıyım|bi bakalım|bir bakalım|bakar mısın|bakar mısınız|lütfen|ya|hadi|haydi|artık|hemen|şimdi|bro|kanka|dostum|please|now))+$/iu;
// English ("okay just click library", "now press Save"): only right before the verb ("Now Playing'e tıkla" is a name)
const PRESS_LEAD_EN = /^(?:(?:okay|ok|now|just|so|alright|all right)[,\s]+)+(?=(?:please\s+)?(?:click|press|tap|hit|choose|select)\s)/iu;
// Words that send or delete: a sentence with them around a name is the brain's (and its confirmation).
const PRESS_SENDS = `gönder${W}|yolla${W}|paylaş${W}|yayınla${W}|yayımla${W}|sil|silin${W}|sildir${W}|kaldır${W}|çöpe${W}|send|share|publish|post|delete|remove|trash|erase`;

// A place in a list, not a name ("İkincisine tıkla", "ikinci sonuca", "ilk klasöre", "en üsttekine", "the second
// one"): the talker or the worker, who see the screen. A name with such a word and another word stays a name
// ("2. Bölüm'e tıkla", "İlk Adım düğmesine bas"); a bare number is a key ("7'ye bas").
const ORDINAL_STEM = '(?:ilk|birinci|ikinci|üçüncü|dördüncü|beşinci|altıncı|yedinci|sekizinci|dokuzuncu|onuncu|sonuncu|son|üstteki|alttaki|yukarıdaki|aşağıdaki|ortadaki|soldaki|sağdaki|baştaki|sondaki|\\d{1,2}\\.)';
const ORDINAL_END = '(?:s?[ıiuü])?(?:n[ae]|n[ıiuü]|y[ae]|y[ıiuü]|[ae]|nd[ae]n)?';
const ORDINAL_EN = '(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|top|bottom|\\d{1,2}(?:st|nd|rd|th))';
const PLACE_THING = '(?:sonu[çc]|klasör|dosya|video|link|bağlantı|öğe|satır|seçene|sekme|düğme|buton|resim|fotoğraf|görsel|şarkı|mesaj|kart|kutu|haber|ürün|şey|tane|one|result|item|folder|file|row|option|tab|button|image|entry|song|message)\\p{L}*';
const ONLY_PLACE = new RegExp(`^(?:en\\s+)?(?:${ORDINAL_STEM}${ORDINAL_END}|${ORDINAL_EN})(?:\\s+${PLACE_THING})?$`, 'iu');

// Pointing at a name in speech ("Bim IT tracker var ya ona tıkla", "hani şu Kütüphane var ya ona bas", "Mağaza
// var ya"): "var ya" and a trailing "ona / onu / şuna / buna" say "that one", "hani" / "şu" before it the same.
const POINT_PRONOUN = /\s+(?:ona|onu|şuna|şunu|buna|bunu|oraya|şuraya|buraya)$/iu;
const POINT_VAR_YA = /(?:^|\s+)(?:var|vardı)\s+ya(?:\s+hani)?$/iu;
/** The name in "… var ya ona", "hani …", "şu … var ya" (only when a name is left). */
function unpoint(said) {
  let s = said;
  const pronoun = POINT_PRONOUN.test(s);
  if (pronoun) s = s.replace(POINT_PRONOUN, '');
  const varYa = POINT_VAR_YA.test(s);
  if (varYa) s = s.replace(POINT_VAR_YA, '');
  if (varYa || pronoun || /^hani\s/iu.test(s)) {
    const lead = s.match(/^(?:hani\s+(?:şu|bu|o)|hani|şu|bu|o)\s+(?=\S)/iu);
    if (lead) s = s.slice(lead[0].length);
  }
  s = s.trim();
  // nothing but pointing words left ("şu var ya ona tıkla"): no name
  if (!s || DEICTIC.test(s) || /^hani$/iu.test(s)) return varYa || pronoun ? '' : said;
  return s;
}

/** The control a "press / click X" sentence names ("Kaydet'e bas" → "Kaydet"), or null. */
export function pressTarget(text) {
  // "okay", "tamam", "bakalım", "lütfen" around the sentence and "bir", "hemen" before the verb say nothing about
  // which control; "şu" / "şuna" / "şuradaki" before a name point at it ("şu Kütüphane'ye tıkla"), alone they are
  // no name ("şuna tıkla")
  const said = String(text).trim().replace(/[.!]+$/, '').replace(PRESS_TAIL, '');
  // ("Tamam tıkla": nothing but the verb is left without "Tamam", so it is the name)
  const lead = said.replace(PRESS_LEAD_EN, '').replace(PRESS_LEAD, '');
  const t = (/^\S+(?:\s+m[ıi]s[ıi]n)?$/u.test(lead) ? said : lead)
    .replace(new RegExp(`^(?:şu|şuna|şuradaki|şuradakine)\\s+(?!${PRESS_KIND})(?=\\S+\\s+\\S)`, 'iu'), '')
    .replace(/\s+(?:bir|bi|hemen|lütfen|şimdi|da|de)(?=\s+(?:tıkla|bas|seç)\p{L}*(?:\s+m[ıi]s[ıi]n)?$)/iu, '');
  const tr = t.match(PRESS_TR);
  const m = tr || t.match(PRESS_EN);
  if (!m) return null;
  // "select all and copy", "click Save then close": two steps, not a control's name (the English verbs are no step starts)
  if (!tr && /(?:,|;|\s(?:and|then)\s)/iu.test(m[1])) return null;
  let target = unpoint(m[1].trim()).replace(/['’](?:y?[ae]|n[ae]|y?[ıiuü])$/iu, '').replace(/^(?:şuradaki|oradaki|buradaki|ekrandaki|sayfadaki)\s+/iu, '')
    .replace(/\s+(?:düğme|buton|tuş|menü|sekme|link|bağlantı|seçene)\p{L}*$/iu, '').trim();
  target = target.replace(/^["“'‘]|["”'’]$/g, '');
  if (!target || DEICTIC.test(target) || /^(?:bir|bi|hemen|lütfen)$/iu.test(target) || new RegExp(`^${PRESS_KIND}\\p{L}*$`, 'iu').test(target) || target.split(/\s+/).length > 6) return null;
  if (ONLY_PLACE.test(lower(target))) return null;
  // "sonra Kütüphane'ye tıkla" is for later
  if (/^(?:sonra|daha sonra|ardından|birazdan|az sonra|later|then)\s/iu.test(target)) return null;
  // "sesi aç"-like words are other routes; "kapat" buttons are fine
  if (has(lower(target), 'ses|sesi|volume|şarkı|song|müzik|music')) return null;
  // a button named so ("Gönder'e bas", "press Send") is a press (the guard asks before it); a sentence that sends or
  // deletes something ("mesajı gönder tıkla", "dosyayı sil butonuna bas") is not a button's name
  if (target.split(/\s+/).length > 1 && has(lower(target), PRESS_SENDS)) return null;
  return target;
}

// ---------------------------------------------------------------------------------------------------------------
// Something opened in a browser that is named ("Google Chrome'dan 2024 oyununu aç bir tane oynayalım"): a web
// search there (Google; core/router.js), never a YouTube search, unless what is named is a site (then the site).

const BROWSER_NAMES = { 'google chrome': 'Google Chrome', chrome: 'Google Chrome', safari: 'Safari', firefox: 'Firefox', arc: 'Arc', 'microsoft edge': 'Microsoft Edge', edge: 'Microsoft Edge', brave: 'Brave Browser', opera: 'Opera', vivaldi: 'Vivaldi' };
const BROWSER_OPEN = new RegExp(`^(?:(?:okay|okey|ok|tamam|peki|hadi|haydi|şimdi|ya|bro|kanka|dostum|evet)[,\\s]+)*(${Object.keys(BROWSER_NAMES).join('|')})(?:'?(?:dan|den|tan|ten|da|de|ta|te)|\\s+ile)\\s+(.+?)\\s+(?:aç|açsana|açar mısın|açıver|açalım|bul|bulsana|bulur musun|open|find)((?:\\s+(?:bir tane|bi tane|bakalım|bakayım|hadi|lütfen|şimdi|da|de|oynayalım|oynayayım|oynamak istiyorum|oynarız))*)$`, 'iu');

// "open the 2048 game in Chrome", "open Trendyol in Safari", "find the 2048 game in Chrome"
const BROWSER_OPEN_EN = new RegExp(`^(?:(?:okay|ok|now|just|so|alright|please)[,\\s]+)*(?:open|find|search for|search|look up)\\s+(?:the\\s+)?(.+?)\\s+(?:in|on|with|using)\\s+(${Object.keys(BROWSER_NAMES).join('|')})(?:\\s+please)?$`, 'iu');

function browserOpenRule(c, text, { siteIn = () => null } = {}) {
  // the query keeps the user's own capitals ("Tarkan videosu"); the sentence as written, or lower case if that misses
  const said = String(text).trim().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').replace(/[.!]+$/, '');
  const tr = said.match(BROWSER_OPEN) || c.match(BROWSER_OPEN);
  const en = tr ? null : said.match(BROWSER_OPEN_EN);
  if (!tr && !en) return null;
  const app = BROWSER_NAMES[(tr ? tr[1] : en[2]).toLocaleLowerCase('tr')];
  const thing = (tr ? tr[2] : en[1]).trim();
  // English: "a new tab", "it", "this page" are not things to search for
  if (en && /^(?:a |an )?(?:new )?(?:tab|window)s?$|^(?:it|this|that|this one|that one|this page|that page)$/iu.test(thing)) return null;
  // a site by its name alone ("Google Chrome'da YouTube'u aç", "Safari'den Google Drive'ı aç"): the site there
  const bare = thing.replace(/['’]\p{L}*/gu, '').trim();
  const site = bare && bare.split(' ').length <= 2 ? siteIn(bare) : null;
  if (site && (bare.split(' ').length === 1 || siteIn(bare.split(' ')[0]) !== site)) return { route: 'web_open', args: { url: site, app } };
  // "Chrome'dan şunu aç", "Safari'de YouTube'da …": the thing pointed at, YouTube's own words: not this rule's
  if (!thing || thing.split(' ').length > 5 || /(?<![\p{L}])(?:şu|bu|o|şunu|bunu|onu|şuna|buna|ona|şuradaki|buradaki|yeni sekme|sekme\p{L}*|pencere\p{L}*|youtube\p{L}*|google\p{L}*|this|that|it|tabs?|windows?)(?![\p{L}])/iu.test(thing)) return null;
  let query = thing.replace(/['’]\p{L}+$/u, '').replace(/^(?:bir|bi)\s+/u, '').trim();
  // the accusative off a possessive compound's last word ("2024 oyununu" → "2024 oyunu", "hava durumunu" → "hava
  // durumu", "Steam sitesini" → "Steam sitesi"): the two vowels match; a single word is left as it is (unsure)
  const ws = query.split(' ');
  const acc = tr && ws.length >= 2 && ws.at(-1).match(/^(\p{L}{2,}?s?([ıiuü]))n([ıiuü])$/u);
  if (acc && acc[2] === acc[3]) query = [...ws.slice(0, -1), acc[1]].join(' ');
  return query.length >= 2 ? { route: 'web_search', args: { query, app } } : null;
}

function pressRule(c, text) {
  const target = pressTarget(text);
  return target ? { route: 'press_named', args: { target } } : null;
}

// ---------------------------------------------------------------------------------------------------------------
// Several steps in one sentence

const THEN = /\s*(?:,\s*(?:ve\s+)?(?:sonra|ardından|daha sonra|sonrasında|then|and then|after that)?\s*|\s+(?:ve\s+)?(?:sonra|ardından|daha sonra|sonrasında)\s+|\s+(?:and\s+)?then\s+|\s+after that\s+|;\s*|\s+(?:ve|and)\s+)/giu;
// A part is a whole step when it ends with a Turkish verb ("Safari'yi aç, …"; not "bilgisayarı 2 saat sonra kapat",
// not "Notlar ve Takvim'i aç") or starts with an English one ("open Safari and …").
const ENDS_WITH_VERB = new RegExp(`(?:${OPEN}|${QUIT}|tıkla\\p{L}*|bas|basar mısın|yaz|kıs|yükselt|azalt|artır|arttır|geç|git|al|yap|çal|durdur|kilitle|fulle|indir|çıkar|yasla|yenile|getir|göster|karart)\\s*$`, 'iu');
const STARTS_WITH_VERB = /^(?:please\s+)?(?:open|launch|start|quit|close|click|press|tap|type|switch|go|turn|set|play|pause|mute|unmute|take|lock|search|show|make|move|snap|reload|refresh)\b/i;
// (a profile command of the app in front is a whole step too: "kes sonra sil" in DaVinci Resolve, core/profiles.js)
const wholeStep = s => ENDS_WITH_VERB.test(s) || STARTS_WITH_VERB.test(s) || isProfileStep(s);

/** Cuts text at the separators that stand after a whole step. */
function cutSteps(text) {
  const out = [];
  let rest = text;
  for (;;) {
    let cut = null;
    for (const m of rest.matchAll(THEN)) {
      const left = rest.slice(0, m.index).trim();
      if (left && wholeStep(left) && rest.slice(m.index + m[0].length).trim()) { cut = m; break; }
    }
    if (!cut) { out.push(rest.trim()); break; }
    out.push(rest.slice(0, cut.index).trim());
    rest = rest.slice(cut.index + cut[0].length);
  }
  return out.filter(Boolean);
}

/** "Safari'yi aç, sonra şunu yaz: merhaba" → ["Safari'yi aç", "şunu yaz: merhaba"]. One part when it isn't a chain. */
export function splitSteps(text) {
  const t = String(text).trim();
  // a text to type is never split ("şunu yaz: a, b ve c"); a sentence that is only that is one step
  if (typedText(t) || memoryCommand(t) || claudeTalkRule(lower(t), t) || triggerCommand(t)?.action === 'add' || loopCommand(t) || showOnlyRule(t)) return [t]; // ("bana göster, sen yapma" is one sentence)
  const typed = t.match(/^(.*?\S)(?:\s*,\s*|\s+)(?:(?:ve\s+)?(?:sonra|ardından|daha sonra|then|and then)\s+)?((?:şunu\s+|şöyle\s+)?(?:yaz|type|write)\s*[:：].*)$/iu);
  const before = typed?.[1].replace(/(?:\s*(?:,|;|\bve\b|\band\b|\bsonra\b|\bthen\b))+\s*$/iu, '').trim();
  const useTyped = typed && before && !/^(?:şunu|şöyle|bunu)$/iu.test(before) && wholeStep(before.split(/\s*(?:,|;)\s*/).at(-1));
  const head = useTyped ? before : t;
  const tail = useTyped ? [typed[2]] : [];
  const parts = [...(head ? cutSteps(head) : []), ...tail].filter(Boolean);
  // said in one breath, with nothing between the steps: "Chrome'u aç YouTube'a gir", "Spotify'ı aç müziği başlat".
  // Cut after a step's verb when what is left is a whole step too.
  return parts.flatMap(part => breathSteps(part));
}

const STEP_VERB = new RegExp(`^(?:aç|kapat|geç|gir|git|başlat|durdur|kıs|yaz)$`, 'iu');
function breathSteps(part) {
  if (typedText(part)) return [part];
  const ws = part.split(/\s+/);
  for (let i = 1; i < ws.length - 2; i++) {
    if (!STEP_VERB.test(lower(ws[i]).replace(/[,.]$/, ''))) continue;
    const left = ws.slice(0, i + 1).join(' ');
    const right = ws.slice(i + 1).join(' ');
    // "sesi aç biraz", "aç şunu ya" are one step: the rest must end with its own verb and name something
    if (ws.length - i - 1 >= 2 && wholeStep(right) && !/^(?:biraz|şunu|bunu|onu|ya|artık|hemen|lütfen|bakalım|bi|bir)\s/iu.test(right) && !/^(?:diye|dedim|demiştim|der)\b/iu.test(right)) return [left, ...breathSteps(right)];
  }
  return [part];
}

// ---------------------------------------------------------------------------------------------------------------
// Mending what speech recognition wrote

// Whole short commands as they are said; a heard sentence that sounds like one of them is taken for it.
const SPOKEN = [
  'sesi fulle', 'sesi aç', 'sesi kıs', 'sesi kapat', 'sessize al', 'sesi sonuna kadar aç', 'sesi sonuna kadar kıs', 'sesi biraz aç', 'sesi biraz kıs',
  'sonraki şarkı', 'önceki şarkı', 'müziği durdur', 'müziği başlat', 'ekranı kilitle', 'karanlık moda geç', 'ekran görüntüsü al',
  'parlaklığı artır', 'parlaklığı azalt', 'yeni sekme aç', 'sekmeyi kapat', 'sağdaki masaüstüne geç', 'soldaki masaüstüne geç',
  'volume up', 'volume down', 'mute', 'next song', 'previous song', 'pause the music', 'lock the screen'
];

/**
 * A short sentence speech recognition got wrong, mended by its sound: "Sissifulle!" → "sesi fulle",
 * "spotfay aç" → "Spotify aç". Returns { text, from, score } or null when nothing is clearly meant.
 */
export function mendHeard(text) {
  const t = String(text).trim().replace(/[.!?]+$/, '');
  const ws = words(t);
  if (!ws.length || ws.length > 4) return null;
  const scored = SPOKEN.map(p => ({ text: p, score: soundsLike(t, p) })).sort((a, b) => b.score - a.score);
  const [top, next] = scored;
  if (top && top.score >= 0.8 && (!next || top.score - next.score >= 0.06)) return { text: top.text, from: t, score: top.score };
  // "<name> aç" with the name misheard: the closest app
  const verb = ws.at(-1);
  if (ws.length >= 2 && new RegExp(`^(?:${OPEN}|${QUIT})$`, 'iu').test(lower(verb))) {
    const name = ws.slice(0, -1).join(' ');
    const hits = lookup(name, { kinds: ['app', 'project', 'pane'] });
    if (hits[0] && hits[0].score >= 0.6 && hits[0].score < 0.86 && (!hits[1] || hits[0].score - hits[1].score >= 0.08)) return { text: `${hits[0].label?.split(' / ')[0] || hits[0].name} ${verb}`, from: t, score: hits[0].score };
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------------

/**
 * One step decided by the sure rules: { route, args, certain: true } or null (Jev or the plainer rules decide).
 * ctx: { siteIn } (core/router.js's well-known sites), front (the app in front, for app profiles: core/profiles.js;
 * not given: the one the router noted a moment ago).
 */
export function quickStep(text, ctx = {}) {
  const c = lower(text).replace(/[.!]+$/, '');
  if (!c) return null;
  // Handry's memory ("bunu unutma: …", "ne hatırlıyorsun", "şunu unut: …") and Claude Code sessions (what is
  // written to Claude is its own text: "sonra", "yarın" or a question inside it is not Handry's)
  const mem = memoryCommand(text);
  if (mem) return { route: 'memory', args: mem, certain: true };
  // which apps are open: read, not guessed
  if (/^(?:şu an |şimdi |bana )?(?:açık (?:olan )?(?:uygulama|program)\p{L}*(?: (?:neler|hangileri))?(?: (?:say|göster|listele|söyle)\p{L}*)?(?: bakalım)?|hangi (?:uygulama|program)\p{L}* (?:açık|çalışıyor)(?: şu an)?|(?:bilgisayarda |mac'te |şu an |şimdi )*neler? (?:açık|çalışıyor)(?: şu an| bilgisayarda)*|what(?:'s| is) (?:open|running)|which apps are (?:open|running)|list (?:the )?(?:open|running) apps)\s*\??$/u.test(c)) return { route: 'apps_list', args: {}, certain: true };
  const toClaude = claudeTalkRule(c, text);
  if (toClaude) return { ...toClaude, certain: true };
  // presets ("eller serbest moduna geç", "switch to game mode"): a preset's own name, so "sessiz moda geç" and
  // "oyun modu aç" stay silent mode and game mode's arrow keys
  const preset = presetCommand(c);
  if (preset) return { route: 'preset', args: { name: preset }, certain: true };
  // silent mode: before the "don't …" check ("konuşma, yaz" is the command itself)
  const silent = silentRule(c);
  if (silent) return { ...silent, certain: true };
  // show-only mode ("sadece göster", "bana göster, sen yapma" / "tamam artık sen yap"): before the "don't …" check too
  const showOnly = showOnlyRule(c);
  if (showOnly) return { ...showOnly, certain: true };
  // the pilot's picture balance ("her zaman ekrana bak", "gerekince bak", "resimsiz çalış"): before the "don't …" check
  const sight = sightRule(c);
  if (sight) return { ...sight, certain: true };
  // watch mode ("ekranı izle", "dakikada 60 bak", "izlemeyi otomatik yap", "izlemeyi bırak"): whole sentences only
  const watch = watchCommand(c);
  if (watch) return { route: 'watch', args: watch, certain: true };
  // standing triggers ("her 'sonraki' dediğimde sağ ok'a bas", "tetikleyiciler neler") and "dur diyene kadar …":
  // before the question check ("ne zaman 'geç' desem …" is no question)
  const trigger = triggerCommand(text);
  if (trigger) return { route: `trigger_${trigger.action}`, args: trigger, certain: true };
  const loop = loopCommand(text);
  if (loop) return { route: 'loop', args: loop, certain: true };
  // the app in front has a profile (DaVinci Resolve: "dur", "buradan kes", "3 kare ileri", "12. saniyeye git"): its
  // command wins over the same words' generic rule; the profile keeps its own guards (negatives, questions, later),
  // so "cut at 12 seconds" isn't taken for a time of day
  const profile = profileCommand(text, { front: ctx.front !== undefined ? ctx.front : knownFront() });
  if (profile) return { ...profile, certain: true };
  if (LATER.test(c) || NEGATED.test(c) || QUESTION.test(c)) return null;
  // one part of the window ("sol taraftaki listeyi aşağı kaydır"): before the directions ("aşağı kaydır")
  const part = partScrollRule(c);
  if (part) return { ...part, certain: true };
  // directions one after another ("sağ sağ aşağı", "iki kere sağa sonra yukarı") are one step, pressed at once;
  // game mode on/off; "bir daha" repeats the last plain command, "biraz daha" does more of it; the big cursor
  const quickOne = directionRule(c) || arrowModeRule(c) || repeatRule(c) || moreRule(c) || cursorRule(c);
  if (quickOne) return { ...quickOne, certain: true };
  // several steps are a plan (core/router.js planCommand), never one of them alone
  if (splitSteps(text).length > 1) return null;
  // "Enes Kirazoğlu yaz arat", "lofi müzik aratsana": a search ("aratmak" is always searching; "ara" alone can be
  // calling someone, so Jev or the plainer rules decide that)
  if (/(?<![\p{L}])(?:arat|aratsana|aratır mısın|aratalım|aratıver|aratıp)(?:\s+(?:bakalım|bakayım|onu|şunu|bunu|bir|bi|lütfen|hadi|ya))*$/u.test(c) && c.split(' ').length >= 2 && c.split(' ').length <= 12 && !has(c, 'mesaj\\p{L}*|mail\\p{L}*|dosya\\p{L}*|klasör\\p{L}*|not\\p{L}*')) return { route: 'web_search', args: {}, certain: true };
  const front = ctx.front !== undefined ? ctx.front : knownFront();
  const rule = volumeRule(c) || brightnessRule(c) || claudeRule(c, text) || spaceRule(c) || zoomRule(c, front) || windowRule(c, text, front) || typeRule(c, text)
    || keyRule(c) || scrollRule(c) || quitRule(c, text) || openRule(c, text, ctx) || browserOpenRule(c, text, ctx) || pressRule(c, text);
  return rule ? { ...rule, certain: true } : null;
}

/** Routes a chain may be made of (each step does one plain thing on the Mac). */
export const CHAINABLE = new Set(['volume', 'mute', 'music', 'brightness', 'app_open', 'app_quit', 'web_open', 'web_search', 'open_item', 'settings_open', 'claude_open',
  'space_switch', 'window_action', 'type_text', 'press_named', 'page_click', 'dark_mode', 'screenshot', 'spotify_play', 'now_playing',
  'scroll', 'claude_send', 'claude_start', 'claude_list', 'memory', 'apps_list', 'direction', 'arrow_mode', 'repeat', 'more', 'cursor', 'silent', 'watch', 'sight',
  'trigger_list', 'trigger_remove', 'preset', 'profile']);

// show-only mode: a mode, never a chain's or a trigger's step
CHAINABLE.add('show_only');
NOT_TRIGGERABLE.add('show_only');

/** Routes "bir daha" may do again (plain and harmless twice: no sending, typing, pressing a named button, opening). */
export const REPEATABLE = new Set(['volume', 'brightness', 'scroll', 'direction', 'window_action', 'space_switch', 'music']);

// Keys a loop may press again and again: moving, not closing, deleting, pasting or saving
const LOOP_KEYS = /^(?:up|down|left|right|tab|shift\+tab|space|return|escape|ctrl\+tab|ctrl\+shift\+tab|cmd\+\[|cmd\+\]|page_?up|page_?down|cmd\+up|cmd\+down|cmd\+plus|cmd\+minus)$/;
/** May "dur diyene kadar …" repeat this step? The REPEATABLE routes; of the window actions only moving keys. */
export function loopable(route, args = {}) {
  // an app profile's command only when it says so ("bir kare ileri", not "kes")
  if (route === 'profile') return Boolean(args.repeatable);
  if (!REPEATABLE.has(route)) return false;
  if (route === 'window_action') return Boolean(args.keys) && !args.arrange && !CLOSES_ALL.has(String(args.keys)) && LOOP_KEYS.test(String(args.keys));
  return true;
}
