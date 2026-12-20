// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Numbered candidates (S17; the user: "soru sorarken çizse, böylece gördüğünü anlatabilir"). When desktop_click can't
// decide between several controls (LOW_CONFIDENCE with candidates), each candidate gets a box with its number on the
// screen (hands/overlay.js › draw: drawings without a group show at once), they are written to
// ~/.jevis/candidates.json { at, app, pid, items: [{ n, id, name, frame, drawn }] } and the tool's answer says so.
// The user answers with the number ("iki", "ikincisi", "2", "the second"; "soldaki" / "sağdaki" only for two side by
// side): core/talk.js clicks that #id on the fast path, no model. The marks go when one is chosen, on the tool's next
// click, after CAND_TTL_MS. Setting: overlay.numberCandidates (default true). Never while a confirmation card is open.
import fs from 'node:fs';
import path from 'node:path';
import * as realOverlay from '../hands/overlay.js';
import { config, homeDir, loadState } from './config.js';
import { T } from './i18n.js';

export const CAND_MAX = 6;
export const CAND_TTL_MS = 30000;
const FILE = () => path.join(homeDir(), 'candidates.json');
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const clean = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const frameOk = f => f && [f.x, f.y, f.w, f.h].every(v => Number.isFinite(Number(v))) && Number(f.w) > 0 && Number(f.h) > 0;

export function candidatesOn() {
  try { return config().overlay?.numberCandidates !== false; } catch { return true; }
}

/** The candidates written last, while younger than maxAgeMs; null otherwise. */
export function freshCandidates({ now = Date.now, maxAgeMs = CAND_TTL_MS } = {}) {
  const c = readJson(FILE());
  if (!c || !Array.isArray(c.items) || !c.items.length || !(now() - c.at < maxAgeMs) || now() < c.at - 1000) return null;
  return c;
}

/** Takes the numbered marks off the screen and forgets the candidates. → true when there were some. */
export function clearCandidates({ overlay = realOverlay } = {}) {
  const c = readJson(FILE());
  try { fs.rmSync(FILE(), { force: true }); } catch {}
  if (!c) return false;
  const ids = (c.items || []).map(i => i.drawn).filter(Boolean);
  if (ids.length) { try { overlay.clear(ids); } catch {} }
  return true;
}
/** The tool's next click: cheap when there is nothing (one stat). */
export function dropCandidates(opts) {
  if (!fs.existsSync(FILE())) return false;
  return clearCandidates(opts);
}

/**
 * A LOW_CONFIDENCE error with candidates (alternatives: [{ id, label, p, frame }], app, pid): the ones with a place on
 * the screen get a box and their number (1…CAND_MAX), the list is written. → the line for the tool's answer, '' when
 * nothing was marked (off, a confirmation card open, fewer than two with a place).
 */
export async function markCandidates(err, { overlay = realOverlay, dialogOpen = () => false, now = Date.now } = {}) {
  if (!candidatesOn() || err?.code !== 'LOW_CONFIDENCE') return '';
  try { if (dialogOpen()) return ''; } catch { return ''; }
  const list = (err.alternatives || []).filter(a => a?.id && frameOk(a.frame)).slice(0, CAND_MAX);
  if (list.length < 2) return '';
  clearCandidates({ overlay });
  const items = [];
  for (const [i, a] of list.entries()) {
    const n = i + 1;
    let drawn = null;
    try {
      drawn = await overlay.draw({ shape: 'box', rect: { x: Number(a.frame.x), y: Number(a.frame.y), w: Number(a.frame.w), h: Number(a.frame.h) }, note: String(n), color: 'violet', seconds: CAND_TTL_MS / 1000 });
    } catch {}
    items.push({ n, id: String(a.id).replace(/^#/, ''), name: clean(a.name ?? a.label).slice(0, 80), frame: a.frame, drawn });
  }
  if (!items.some(i => i.drawn)) return '';
  const file = FILE();
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ at: now(), app: clean(err.app), pid: err.pid ?? null, items }));
  fs.renameSync(tmp, file);
  const nums = items.map(i => i.n).join(', ');
  const map = items.map(i => `${i.n} = #${i.id}`).join(', ');
  return T(`Ekranda ${nums} diye numaralandı (${map}). Kullanıcıya hangisi olduğunu sor (numarayla cevap verebilir).`, `Marked on the screen as ${nums} (${map}). Ask the user which one (they can answer with the number).`);
}

/** Is candidate #id still the same control in the last read (its name)? A read since may have renumbered them. */
export function stillThere(item) {
  const saved = loadState().desktop;
  // (a word of a seen text, "t3.2": its line "t3" holds it)
  const entry = saved?.ids?.[String(item?.id || '').replace(/^#/, '').replace(/\..*$/, '')];
  if (!entry) return false;
  const was = clean(item.name).toLocaleLowerCase('tr');
  const now = clean(entry.name).toLocaleLowerCase('tr');
  return !was || now === was || now.includes(was);
}

/** "[Ekranda numaralı adaylar: 1 = "Kaydet", 2 = "Kaydet ve Kapat"]" for the pilot's message. */
export const candidatesLine = items => T(
  `[Ekranda numaralı adaylar: ${items.map(i => `${i.n} = "${i.name}"`).join(', ')}]`,
  `[Numbered candidates on the screen: ${items.map(i => `${i.n} = "${i.name}"`).join(', ')}]`
);

// ---------------------------------------------------------------------------------------------------------------
// The answer: only a number or an ordinal (with a click verb or "lütfen" at most)

const CARDINAL = { bir: 1, iki: 2, üç: 3, dört: 4, beş: 5, altı: 6, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const ORDINAL = { birinci: 1, ilk: 1, ikinci: 2, üçüncü: 3, dördüncü: 4, beşinci: 5, altıncı: 6, first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, '1st': 1, '2nd': 2, '3rd': 3, '4th': 4, '5th': 5, '6th': 6 };
// Turkish endings on a number word: "ikiye", "ikiyi", "üçe", "ikincisi", "ikincisine", "üçüncüsünü", "2'ye", "ilkine"
const ENDING = "(?:'?(?:s[ıiuü]n[ae]|s[ıiuü]n[ıiuü]|s[ıiuü]|y[ae]|y[ıiuü]|[ae]|[ıiuü]n[ae]|[ıiuü]n[ıiuü]|[ıiuü]))?";
const LEAD = '(?:(?:tamam|peki|evet|o zaman|şey|hmm|okay|ok|so|um|uh|the|pick|click|press|choose|select|take|numara|number|no)\\s+)*';
const TAIL = '(?:\\s+(?:numara(?:lı|ya|yı)?|nolu|olan|olsun|tane|tıkla\\p{L}*|bas\\p{L}*|seç\\p{L}*|aç\\p{L}*|lütfen|onu|one|please|it))*';
const WORD = Object.keys({ ...CARDINAL, ...ORDINAL }).sort((a, b) => b.length - a.length).join('|');
const NUMBER = new RegExp(`^${LEAD}(\\d|${WORD}|son(?:uncu)?|last)${ENDING}${TAIL}$`, 'u');
const SIDE = new RegExp(`^${LEAD}(sol|sağ|left|right)(?:daki(?:ne|ni|nde)?|(?:\\s+(?:one|taraftaki${ENDING})))${TAIL}$|^${LEAD}(?:(?:the\\s+)?one\\s+)?on\\s+the\\s+(left|right)${TAIL}$`, 'u');

const lowerTr = s => String(s ?? '').toLocaleLowerCase('tr').replace(/[.!?,;:]+/g, ' ').replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();

/**
 * Which candidate the words choose, or null: "2", "iki", "ikincisi", "ikinciye tıkla", "the second", "number two",
 * "sonuncusu"; "soldaki" / "sağdaki" / "the left one" only with exactly two candidates clearly side by side.
 */
export function pickCandidate(said, items = []) {
  const s = lowerTr(said);
  if (!s || !items.length) return null;
  const m = s.match(NUMBER);
  if (m) {
    const w = m[1];
    const n = /^\d$/.test(w) ? Number(w) : CARDINAL[w] ?? ORDINAL[w] ?? (/^(?:son|sonuncu|last)$/.test(w) ? items.length : null);
    return items.find(i => i.n === n) || null;
  }
  const side = s.match(SIDE);
  if (side && items.length === 2) {
    const which = side[1] || side[2];
    const [a, b] = items;
    const cx = i => Number(i.frame?.x) + Number(i.frame?.w) / 2;
    const cy = i => Number(i.frame?.y) + Number(i.frame?.h) / 2;
    const dx = cx(b) - cx(a), dy = cy(b) - cy(a);
    if (!Number.isFinite(dx) || Math.abs(dx) < 20 || Math.abs(dx) <= Math.abs(dy)) return null;
    const left = dx > 0 ? a : b;
    return /^(?:sol|left)$/.test(which) ? left : left === a ? b : a;
  }
  return null;
}
