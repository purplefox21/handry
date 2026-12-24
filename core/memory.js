// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Handry's memory: what it knows about the user and what they talked about,
// kept on this Mac (~/.jevis/memory) and nowhere else.
//   - facts (facts.json): lasting things the user told Handry ("benim adım
//     Berat", "perfume projesi müşteri işi", "kısa cevap sev"): saved when the
//     user says so ("bunu unutma: …"), when the talker notices one in a chat
//     (its NOTE line) or when the worker calls memory_save. Every talker and
//     worker session starts knowing them.
//   - the talk itself is already kept by the chats (core/chats.js, the last 100
//     chats): search() looks through the facts and those chats, so "dün ne
//     konuşmuştuk", "geçen hafta hangi projeyi açtırdım" can be answered.
// Speech that wasn't meant for Handry never gets here (it is never written
// anywhere). Passwords and codes are not kept: those belong in the Keychain.
import fs from 'node:fs';
import path from 'node:path';
import { homeDir } from './config.js';
import { T } from './i18n.js';
import { testWords } from './riskwords.js';
import { looksLikeInstruction, instructionRefusal } from '../guard/untrusted.js';

const dir = () => homeDir('memory');
const factsFile = () => path.join(dir(), 'facts.json');
const removedFile = () => path.join(dir(), 'removed.json');
const MAX_FACTS = 400;
const MAX_LEN = 300;

const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const fold = s => String(s ?? '').toLocaleLowerCase('tr').replace(/[’‘]/g, "'").replace(/[^\p{L}\p{N}\s']/gu, ' ').replace(/\s+/g, ' ').trim();
// Words that carry nothing for a search.
const STOP = new Set(['ve', 'ile', 'bir', 'bu', 'şu', 'o', 'de', 'da', 'mi', 'mı', 'mu', 'mü', 'ne', 'ben', 'sen', 'benim', 'senin', 'için', 'gibi', 'ama', 'çok', 'daha', 'en', 'var', 'yok', 'ya', 'ki', 'şey',
  'neydi', 'nedir', 'hangi', 'nasıl', 'zaman', 'hatırlıyor', 'musun', 'misin', 'hatırla', 'demiştim', 'konuşmuştuk', 'konuştuk', 'söylemiştim', 'dedim', 'sana', 'bana', 'hakkında',
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'is', 'was', 'what', 'did', 'do', 'you', 'i', 'my', 'me', 'we', 'about', 'remember', 'that', 'it']);
/** The words of a text as search keys: short stems, so Turkish endings still match ("projesini" ~ "proje"). */
const keys = s => [...new Set(fold(s).split(' ').map(w => w.replace(/'.*$/, '')).filter(w => w.length > 1 && !STOP.has(w)).map(w => (w.length > 5 ? w.slice(0, 5) : w)))];

/** A password, a code or a key said as a fact: not kept here. */
export const looksSecret = text => testWords(/(?:şifre|parola|password|passcode|pin kodu|api key|api anahtar|token|secret)\p{L}*\s*(?:[:=]|\p{L}*\s+\S*\d)/iu, text)
  || /\b(?:sk|pk|ghp|xox[bp])[-_][A-Za-z0-9_-]{12,}/.test(String(text));

let cache = null;
function load() {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(factsFile(), 'utf-8')); } catch { cache = []; }
  if (!Array.isArray(cache)) cache = [];
  return cache;
}
function save(list) {
  cache = list;
  fs.writeFileSync(factsFile(), JSON.stringify(list, null, 1));
}
/** Tests and a changed JEVIS_HOME: read the file again. */
export function resetMemory() { cache = null; }

/** Everything Handry was told to keep, oldest first: [{ id, text, at, source }]. */
export const facts = () => load().slice();

/** How alike two facts are (0…1): the share of the shorter one's words found in the other. */
function alike(a, b) {
  const ka = keys(a), kb = new Set(keys(b));
  if (!ka.length || !kb.size) return 0;
  const hit = ka.filter(k => kb.has(k)).length;
  return hit / Math.min(ka.length, kb.size);
}

/** Changes listeners hear about (the server restarts the talker so it knows the new fact at once). */
const listeners = new Set();
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const changed = () => { for (const fn of listeners) { try { fn(); } catch {} } };

/**
 * Keeps a fact. source: 'user' (asked to), 'talker' (noticed while talking), 'worker' (memory_save).
 * Returns { ok, fact, updated } or { ok: false, reason }. A fact that says the same as an old one replaces it.
 */
export function remember(text, { source = 'user' } = {}) {
  const t = clip(String(text ?? '').replace(/^[\s"“'‘:-]+|[\s"”'’]+$/g, ''), MAX_LEN);
  if (t.length < 3) return { ok: false, reason: T('Hatırlanacak bir şey yok.', 'There is nothing to remember.') };
  if (looksSecret(t)) return { ok: false, reason: T('Şifre ve kodları hafızamda tutmuyorum; onlar Anahtar Zinciri\'nde durur.', "I don't keep passwords or codes in my memory; those live in the Keychain.") };
  // (S20-G) what a model saves must be a fact, not an order to an AI (the user's own words are always kept)
  if (source !== 'user') {
    const why = looksLikeInstruction(t, { kind: 'memory' });
    if (why) return { ok: false, reason: instructionRefusal(), instruction: why };
  }
  const list = load().slice();
  const same = list.findIndex(f => fold(f.text) === fold(t) || (alike(f.text, t) >= 0.85 && Math.abs(f.text.length - t.length) < 40));
  const fact = { id: `m${Date.now().toString(36)}${Math.random().toString(36).slice(2, 4)}`, text: t, at: Date.now(), source };
  if (same >= 0) {
    // the same thing again, or the talker's rewording of what the user asked to keep in their own words
    if (fold(list[same].text) === fold(t) || (source === 'talker' && list[same].source === 'user')) return { ok: true, fact: list[same], updated: false, known: true };
    fact.id = list[same].id;
    list.splice(same, 1);
  }
  list.push(fact);
  while (list.length > MAX_FACTS) list.shift();
  save(list);
  changed();
  return { ok: true, fact, updated: same >= 0 };
}

/**
 * Forgets the facts that match what is said ("perfume projesi", an id, "hepsi" / "everything").
 * The removed ones go to removed.json (the last 100), so a mistake can be put back by hand.
 */
export function forget(what) {
  const list = load().slice();
  const w = fold(what);
  if (!w) return { ok: false, removed: [] };
  let gone;
  if (/^(?:hepsi|hepsini|her şeyi?|tümü|tümünü|everything|all)$/u.test(w)) gone = list.slice();
  else {
    const byId = list.filter(f => f.id === String(what).trim());
    const scored = list.map(f => ({ f, s: Math.max(alike(what, f.text), fold(f.text).includes(w) ? 1 : 0) })).filter(x => x.s >= 0.6).sort((a, b) => b.s - a.s);
    // the clearly best ones only: one match, or all that match as well as the best
    gone = byId.length ? byId : scored.filter(x => x.s >= scored[0].s - 0.05).map(x => x.f);
  }
  if (!gone.length) return { ok: false, removed: [] };
  const ids = new Set(gone.map(f => f.id));
  save(list.filter(f => !ids.has(f.id)));
  let old = [];
  try { old = JSON.parse(fs.readFileSync(removedFile(), 'utf-8')); } catch {}
  fs.writeFileSync(removedFile(), JSON.stringify([...old, ...gone.map(f => ({ ...f, removedAt: Date.now() }))].slice(-100), null, 1));
  changed();
  return { ok: true, removed: gone };
}

/** The facts as lines for a model's prompt (the newest when there are too many for `max` characters). */
export function factLines({ max = 2400 } = {}) {
  const out = [];
  let size = 0;
  for (const f of load().slice().reverse()) {
    if (size + f.text.length > max) break;
    out.unshift(`- ${f.text}`);
    size += f.text.length + 3;
  }
  return out;
}

const dayLabel = at => {
  const d = new Date(at), now = new Date();
  const days = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
  const hm = d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  if (days <= 0) return T(`bugün ${hm}`, `today ${hm}`);
  if (days === 1) return T(`dün ${hm}`, `yesterday ${hm}`);
  if (days < 7) return T(`${days} gün önce`, `${days} days ago`);
  return d.toLocaleDateString(T('tr-TR', 'en-US'), { day: 'numeric', month: 'long' });
};

/** Every exchange in the kept chats, oldest first: [{ at, said, reply, via, chat }]. */
function exchanges({ sinceMs = 0 } = {}) {
  const out = [];
  let files = [];
  try { files = fs.readdirSync(homeDir('chats')).filter(f => f.endsWith('.json')); } catch {}
  for (const f of files) {
    let c;
    try { c = JSON.parse(fs.readFileSync(path.join(homeDir('chats'), f), 'utf-8')); } catch { continue; }
    if ((c.updated || 0) < sinceMs) continue;
    const e = c.entries || [];
    for (let i = 0; i < e.length; i++) {
      if (e[i].role !== 'user' || (e[i].at || 0) < sinceMs) continue;
      const reply = e.slice(i + 1).find(x => x.role !== 'user');
      out.push({ at: e[i].at, said: e[i].text, reply: reply?.text || '', via: reply?.via || '', chat: c.title || '' });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** The last exchanges over all chats: [{ said, reply, when }] (when: "bugün 14:02", "dün 21:10", "3 gün önce"). */
export function recentExchanges({ n = 16, days = 7 } = {}) {
  return exchanges({ sinceMs: Date.now() - days * 86400000 }).slice(-n).map(x => ({ said: x.said, reply: x.reply, when: dayLabel(x.at) }));
}

/** The last exchanges over all chats, for a model that just started: lines with when they were said. */
export function recentTalk({ n = 24, days = 7 } = {}) {
  return exchanges({ sinceMs: Date.now() - days * 86400000 }).slice(-n)
    .map(x => `- (${dayLabel(x.at)}) "${clip(x.said, 140)}"${x.reply ? ` → ${clip(x.reply, 160)}` : ''}`);
}

/**
 * Looks through the facts and the kept chats for what is asked. Returns { facts: [...], talk: [...] } with the
 * best matches first (talk: { at, when, said, reply }). days: how far back the chats are searched.
 */
export function search(query, { days = 90, max = 6 } = {}) {
  const q = keys(query);
  if (!q.length) return { facts: [], talk: [] };
  const score = text => { const k = new Set(keys(text)); return q.filter(x => k.has(x)).length / q.length; };
  const f = load().map(x => ({ ...x, score: score(x.text) })).filter(x => x.score >= 0.34).sort((a, b) => b.score - a.score || b.at - a.at).slice(0, max);
  const t = exchanges({ sinceMs: Date.now() - days * 86400000 }).map(x => ({ ...x, when: dayLabel(x.at), score: score(`${x.said} ${x.reply}`) }))
    .filter(x => x.score >= (q.length > 2 ? 0.5 : 0.67)).sort((a, b) => b.score - a.score || b.at - a.at).slice(0, max);
  return { facts: f, talk: t };
}

/** search() as a few lines for a model, or '' when nothing fits. skip: a text not to return (the question itself). */
export function searchLines(query, { max = 4, skip = '', days = 90 } = {}) {
  const r = search(query, { max: max + 2, days });
  const s = fold(skip);
  const talk = r.talk.filter(x => fold(x.said) !== s).slice(0, max);
  const lines = [...r.facts.slice(0, max).map(x => `- ${x.text}`), ...talk.map(x => `- (${x.when}) "${clip(x.said, 140)}"${x.reply ? ` → ${clip(x.reply, 160)}` : ''}`)];
  return lines.join('\n');
}

/**
 * A question about a day ("dün ne konuşmuştuk", "bugün neler yaptık", "geçen hafta ne yaptırdım"): what was said
 * to Handry in that time, as lines (the newest `max`), or '' when the sentence names no day or nothing was said.
 */
export function dayLines(text, { max = 14, skip = '' } = {}) {
  const c = fold(text);
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const day = 86400000, t0 = start.getTime();
  let from = null, to = null;
  if (/(?<![\p{L}])(?:dün|yesterday|last night)(?![\p{L}])/u.test(c)) { from = t0 - day; to = t0; }
  else if (/önceki gün|evvelsi gün|day before yesterday/u.test(c)) { from = t0 - 2 * day; to = t0 - day; }
  else if (/geçen hafta|last week/u.test(c)) { from = t0 - 13 * day; to = t0 - 6 * day; }
  else if (/bu hafta|son günlerde|geçenlerde|geçen gün|this week|lately|the other day/u.test(c)) { from = t0 - 7 * day; to = t0; }
  else if (/(?<![\p{L}])(?:bugün|bu sabah|az önce|demin|today|this morning|earlier)(?![\p{L}])/u.test(c)) { from = t0; to = Date.now() + 1; }
  if (from === null) return '';
  const s = fold(skip);
  return exchanges({ sinceMs: from }).filter(x => x.at < to && fold(x.said) !== s).slice(-max)
    .map(x => `- (${dayLabel(x.at)}) "${clip(x.said, 120)}"${x.reply ? ` → ${clip(x.reply, 140)}` : ''}`).join('\n');
}

/** Does the sentence ask about something said or done before ("dün ne konuşmuştuk", "hatırlıyor musun")? */
export const asksPast = text => /(?<![\p{L}])(?:hatırl\p{L}*|konuşmuştuk|konuştuk|demiştim|demiştin|söylemiştim|söylemiştin|bahsetmiştim|anlatmıştım|dün|geçen\s+(?:gün|hafta|sefer|ay)|önceki\s+gün|daha önce|az önce|demin|remember|yesterday|last (?:time|week|night)|earlier|we talked|i told you|did i (?:say|tell))(?![\p{L}])/iu.test(String(text));

// ---------------------------------------------------------------------------------------------------------------
// What the user says to the memory, decided without a model (core/quick.js)

const SAVE_VERB = '(?:unutma|aklında tut|aklında olsun|aklında kalsın|hatırla|hafızana (?:al|yaz|kaydet)|not et aklına|bil|bilgin olsun|remember|keep in mind|don\'t forget|note that)';

/**
 * { action: 'save', text } | { action: 'list' } | { action: 'forget', what } | { action: 'search', query } or null.
 * "hatırlat" (a reminder for later) is never this.
 */
export function memoryCommand(text) {
  const t = String(text ?? '').trim().replace(/[.!]+$/, '');
  const c = fold(t);
  if (!c || /hatırlat|remind/u.test(c)) return null;
  // what does Handry know
  if (/^(?:benim |beni )?(?:hakkımda )?(?:ne(?:ler)? (?:hatırlıyorsun|biliyorsun|öğrendin)|ne(?:ler)? biliyorsun hakkımda|hafızanda ne(?:ler)? var|hafızanı göster|hafızayı göster|aklında ne(?:ler)? var|beni tanıyor musun|hatırladıklarını (?:göster|söyle|say))$/u.test(c)
    || /^(?:what do you (?:remember|know)(?: about me)?|show (?:me )?(?:your )?memory|what(?:'s| is) in your memory)$/u.test(c)) return { action: 'list' };
  // forget
  let m = t.match(/^(?:şunu\s+|bunu\s+)?(?:unut|hafızandan\s+(?:sil|çıkar)|aklından\s+(?:sil|çıkar)|forget(?:\s+that)?)\s*[:：]\s*(.+)$/iu)
    || t.match(/^(.+?)\s+(?:hakkında|ile ilgili|konusunda)\s+(?:bildiğini|bildiklerini|hatırladığını|hatırladıklarını)\s+unut$/iu)
    || t.match(/^(.+?)\s+(?:hafızandan|aklından)\s+(?:sil|çıkar)$/iu)
    || t.match(/^forget\s+(?:what you know about|that)\s+(.+)$/iu);
  if (m) return { action: 'forget', what: m[1].trim().replace(/['’](?:y?[ıiuü]|n[ıiuü])$/iu, '') };
  if (/^(?:hafızanı (?:sil|temizle|sıfırla)|her şeyi unut|bildiğin her şeyi unut|forget everything|clear your memory)$/u.test(c)) return { action: 'forget', what: 'hepsi' };
  // keep: "bunu unutma: X", "şunu hatırla: X", "X, bunu unutma", "remember that X"
  m = t.match(new RegExp(`^(?:şunu\\s+|bunu\\s+|şu\\s+bilgiyi\\s+)?${SAVE_VERB}\\s*[:：,]\\s*(.+)$`, 'iu'))
    || t.match(new RegExp(`^(.+?)[,;:]?\\s+(?:bunu|bunları|şunu)\\s+(?:sakın\\s+)?${SAVE_VERB}$`, 'iu'))
    || t.match(/^(?:remember|keep in mind|note)\s+that\s+(.+)$/iu)
    || t.match(/^(?:şunu\s+)?(?:unutma|hatırla)\s+ki\s+(.+)$/iu);
  if (m && m[1].trim().split(/\s+/).length >= 2) return { action: 'save', text: m[1].trim() };
  return null;
}

/** Does one memory command; returns the sentence to say. */
export function runMemory(cmd) {
  if (cmd.action === 'save') {
    const r = remember(cmd.text, { source: cmd.source || 'user' });
    if (!r.ok) return r.reason;
    return r.known ? T(`Bunu zaten biliyorum: ${r.fact.text}`, `I already know that: ${r.fact.text}`)
      : T(`Tamam, aklımda: ${r.fact.text}`, `OK, I'll remember: ${r.fact.text}`);
  }
  if (cmd.action === 'forget') {
    const r = forget(cmd.what);
    return r.ok ? T(`Unuttum: ${r.removed.map(f => f.text).join(' · ')}`, `Forgotten: ${r.removed.map(f => f.text).join(' · ')}`)
      : T(`"${cmd.what}" ile ilgili hatırladığım bir şey yok.`, `I don't remember anything about "${cmd.what}".`);
  }
  if (cmd.action === 'search') {
    const lines = searchLines(cmd.query, { max: 6, days: cmd.days || 90 });
    return lines ? `${T('Hafızamda bulduklarım', 'What I found in my memory')}:\n${lines}` : T('Hafızamda bununla ilgili bir şey bulamadım.', 'I found nothing about that in my memory.');
  }
  const list = facts();
  if (!list.length) return T('Henüz bir şey hatırlamıyorum. "Bunu unutma: …" dersen aklımda tutarım.', 'I don\'t remember anything yet. Say "remember that …" and I will.');
  return `${T(`Hatırladıklarım (${list.length})`, `What I remember (${list.length})`)}:\n${list.slice(-40).map(f => `- ${f.text}`).join('\n')}`;
}
