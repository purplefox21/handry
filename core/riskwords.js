// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// ONE folding for every word test that decides a safety question (risky word, money word, secret field, "never
// remembered" button): the text is made plain first, then the word list is tried on it.
//   - NFKC (full-width, ligatures, math letters become ordinary ones);
//   - zero-width and other invisible characters are removed (s\u200Bil → sil); stray combining marks too;
//   - Cyrillic / Greek look-alikes of Latin letters (Cyrillic "а", Greek "ο") become the Latin letter;
//   - lower case TWICE, the Turkish way (I → ı, İ → i) and the English way (I → i, İ → i̇ → i), because JavaScript's
//     /i matches neither İ with i nor I with ı: "SİL", "SATIN AL", "SİPARİŞ VER" (Turkish) and "SIGN IN", "SEND", "BUY"
//     (English) all match their lower-case word lists when both readings are tried.
// Word boundaries stay in the lists' own regular expressions ("ödev" is not "öde", "silgi" is not "sil", "sing" is
// not "sign"): this only makes the text plain; it makes no word match that the list would not match in plain text.
// Used by guard/ (confirm, no-ask) and core/ (nojev, act, learn, screen, memory); core/watcher.js reaches it through
// core/act.js.

const LOOKALIKES = (() => {
  const pairs = {
    // Cyrillic
    'А': 'A', 'В': 'B', 'Е': 'E', 'К': 'K', 'М': 'M', 'Н': 'H', 'О': 'O', 'Р': 'P', 'С': 'C', 'Т': 'T', 'Х': 'X', 'У': 'Y',
    'І': 'I', 'Ј': 'J', 'Ѕ': 'S', 'Ԛ': 'Q', 'Ԝ': 'W', 'Ү': 'Y', 'Һ': 'H', 'Ӏ': 'I', 'Ӧ': 'Ö', 'Ӱ': 'Ü',
    'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'х': 'x', 'у': 'y', 'і': 'i', 'ј': 'j', 'ѕ': 's', 'ԛ': 'q', 'ԝ': 'w',
    'һ': 'h', 'ү': 'y', 'ԁ': 'd', 'ӏ': 'l', 'ӧ': 'ö', 'ӱ': 'ü', 'ѵ': 'v',
    // Greek
    'Α': 'A', 'Β': 'B', 'Ε': 'E', 'Ζ': 'Z', 'Η': 'H', 'Ι': 'I', 'Κ': 'K', 'Μ': 'M', 'Ν': 'N', 'Ο': 'O', 'Ρ': 'P', 'Τ': 'T',
    'Υ': 'Y', 'Χ': 'X',
    'α': 'a', 'ο': 'o', 'ρ': 'p', 'ν': 'v', 'ι': 'i', 'κ': 'k', 'υ': 'u', 'χ': 'x', 'ε': 'e', 'ϲ': 'c', 'ϳ': 'j',
    // Latin small letters that only look like another one
    'ɡ': 'g', 'ɑ': 'a', 'ȷ': 'j'
  };
  return new Map(Object.entries(pairs));
})();

// Format and private characters (zero-width, bidi, soft hyphen, BOM, tags), unassigned ones, and the Hangul / Braille
// fillers that draw as blanks.
const INVISIBLE = /[\p{Cf}\p{Co}\p{Cn}\u115F\u1160\u2800\u3164\uFFA0]/gu;
const MARKS = /\p{M}/gu;

/** The text made plain, one string per reading: [Turkish lower case, English lower case] (one when they agree). */
export function foldVariants(text) {
  let s = String(text ?? '');
  if (!s) return [''];
  s = s.normalize('NFKC').replace(INVISIBLE, '');
  s = s.replace(/[\p{L}]/gu, c => LOOKALIKES.get(c) ?? c);
  const tidy = t => t.normalize('NFC').replace(MARKS, '').replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
  const tr = tidy(s.toLocaleLowerCase('tr'));
  const en = tidy(s.toLowerCase());
  return tr === en ? [tr] : [tr, en];
}

/** Is there a match of the word list `re` in the text, under either reading? */
export function testWords(re, text) {
  return foldVariants(text).some(t => { re.lastIndex = 0; return re.test(t); });
}

/** The first match of `re` in the text (the plain text's own words), or null. */
export function matchWords(re, text) {
  for (const t of foldVariants(text)) {
    re.lastIndex = 0;
    const m = t.match(re);
    if (m) return m;
  }
  return null;
}

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRegexes = new Map();

/** Is `word` (a whole word or phrase, Turkish endings do not count: "sil" is not "silgi") in the text? */
export function hasWord(text, word) {
  const texts = foldVariants(text);
  for (const w of foldVariants(word)) {
    if (!w) continue;
    let re = wordRegexes.get(w);
    if (!re) {
      re = new RegExp(`(^|[^\\p{L}])${escapeRe(w)}($|[^\\p{L}])`, 'u');
      if (wordRegexes.size > 500) wordRegexes.clear();
      wordRegexes.set(w, re);
    }
    if (texts.some(t => re.test(t))) return true;
  }
  return false;
}
