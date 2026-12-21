// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// A dotted word in a command: a web address ("github.com", "claude.ai", "example.com.tr") or the name of a file
// ("rapor.pdf", "main.py")? "rapor.pdf'yi aç" must look for the file, never open http://rapor.pdf in the browser.
//
// A dotted name is a site only when its last part is a real top-level domain. Parts that are both a domain and a
// file ending (.py Paraguay / Python, .sh, .md, .pl, .rs, .zip, .mov, .app) count as files unless the user says site /
// sayfa ("main.py sitesini aç") or gives http(s)://. A name whose ending is no top-level domain at all (.pdf, .txt,
// .html, .png, .docx, .swift …) is a file. Used by core/quick.js (the sure rules) and core/router.js (siteIn).

// Country-code top-level domains: all two-letter ones delegated in the IANA root zone
// (https://data.iana.org/TLD/tlds-alpha-by-domain.txt, version 2026121901, 19 Dec 2026).
const CC_TLDS = `ac ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bv bw by bz
ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg er es et eu fi fj fk fm fo fr
ga gb gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in io iq ir is it je jm jo jp
ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc md me mg mh mk ml mm mn mo mp mq mr ms mt mu
mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pl pm pn pr ps pt pw py qa re ro rs ru rw
sa sb sc sd se sg sh si sj sk sl sm sn so sr ss st su sv sx sy sz tc td tf tg th tj tk tl tm tn to tr tt tv tw tz
ua ug uk us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw`;
// The generic ones people actually type (a compact selection of the ~1,400 in the same list; a rarer one is not
// taken for a site, which only means "open it" goes to Jev or the brain).
const G_TLDS = `com net org edu gov mil int info biz name pro mobi asia tel jobs travel museum aero coop cat
xyz online site tech store shop blog cloud app dev page news live studio design agency digital media network systems
software solutions services company group world today life love club fun top vip icu work space website email art
wiki game games zip mov foo how new run ninja rocks tools guru expert team land city works zone one bio fit
health care bank money finance capital fund law legal tax insure game fan film video music radio audio photo photos
pics pictures gallery events tickets school academy university education institute training courses help support
community social chat link click download direct plus global best pizza coffee cafe bar restaurant food kitchen
bike cars car auto taxi flights hotel hotels tours holiday vacations viajes homes house estate realty rent
build builders construction engineering energy solar eco green organic farm garden pet dog`;
const TLDS = new Set(`${CC_TLDS} ${G_TLDS}`.split(/\s+/).filter(Boolean));

// Endings that are a top-level domain and a file ending at once: a file unless the user says site / page.
const BOTH = new Set(['py', 'sh', 'md', 'pl', 'rs', 'zip', 'mov', 'app', 'so', 'cc']);
// (.ai stays a site: claude.ai; an Illustrator file is "logo.ai dosyası", and a file word makes it a file.)

const SITE_WORD = /(?<![\p{L}])(?:site\p{L}*|web\s?site\p{L}*|sayfa\p{L}*|web\s?page\p{L}*|adres\p{L}*|url|link\p{L}*|domain\p{L}*|page|website|web address)(?![\p{L}])/iu;
const FILE_WORD = /(?<![\p{L}])(?:dosya\p{L}*|belge\p{L}*|file\p{L}*|document|script\p{L}*)(?![\p{L}])/iu;

// A dotted word: optional http(s)://, name parts, optional port and path (a trailing dot or comma is the sentence's).
const TOKEN = /(?<![\p{L}\p{N}@._\/-])((?:https?:\/\/)?[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+(?::\d{2,5})?(?:\/[^\s'’"”“)(,;]*)?)(?![\p{L}\p{N}-])/giu;

/** One dotted word → 'site' | 'file' | null (a number like "v2.5" or "3.14" is neither). */
export function kindOfToken(token, { siteSaid = false, fileSaid = false } = {}) {
  const t = String(token).replace(/[.,;:!?]+$/, '');
  if (/^https?:\/\//i.test(t)) return 'site';
  const host = t.split(/[/:?#]/)[0].toLowerCase();
  const labels = host.split('.');
  if (labels.length < 2 || labels.some(l => !l)) return null;
  if (labels.length === 4 && labels.every(l => /^\d{1,3}$/.test(l))) return 'site'; // 192.168.1.1
  const last = labels.at(-1);
  // ("mp3", "7z", "m4a" are file endings with a digit in them; "5" in "v2.5" or "3.14" is no ending)
  if (!/^[a-z0-9]*[a-z][a-z0-9]*$/.test(last)) return null;
  if (BOTH.has(last)) return siteSaid && !fileSaid ? 'site' : 'file';
  if (TLDS.has(last)) return fileSaid && !siteSaid && last === 'ai' ? 'file' : 'site';
  // "main.py sitesini aç" with an unknown ending is still said to be a site, whatever the ending
  return siteSaid && !fileSaid && last.length >= 2 ? 'site' : 'file';
}

/**
 * The dotted word a command names: { token, kind: 'site' | 'file' } for the first one that is a site (preferred) or
 * else a file; null when there is none. A site comes back as it was said minus the sentence's punctuation.
 */
export function addressIn(text) {
  const s = String(text || '');
  const siteSaid = SITE_WORD.test(s.replace(TOKEN, ' '));
  const fileSaid = FILE_WORD.test(s.replace(TOKEN, ' '));
  let file = null;
  for (const m of s.matchAll(TOKEN)) {
    const token = m[1].replace(/[.,;:!?]+$/, '');
    const kind = kindOfToken(token, { siteSaid, fileSaid });
    if (kind === 'site') return { token, kind };
    if (kind === 'file' && !file) file = { token, kind };
  }
  return file;
}

/** The site's address in a command ("github.com'a git" → "github.com"), or null (a file name is not one). */
export function siteAddressIn(text) {
  const a = addressIn(text);
  return a?.kind === 'site' ? a.token : null;
}

export const isTld = label => TLDS.has(String(label).toLowerCase());
