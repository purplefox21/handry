// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// `node cli.js background probe <app>`: tries background mode (core/background.js) on one app that is open but not in
// front, with harmless steps only: read the window, scroll down and back, give a text field the focus; with type: true
// also write a few letters into an empty field and take them out again (never Enter). Says which way worked and whether
// the front app and the user's pointer stayed where they were. Nothing runs without yes: true.
import * as desktop from './desktop.js';
import { modelCall, waysFor } from '../core/background.js';
import { JevisError } from '../core/errors.js';
import { T } from '../core/i18n.js';

const LETTERS = 'handry';
/** An empty, ordinary field of the window (never a password field). */
const emptyField = elements => elements.find(e => /^(?:TextField|TextArea|ComboBox)$/.test(e.role || '') && !/Secure/i.test(e.subrole || '') && !e.disabled && !String(e.value ?? '').trim());

export async function probe(app, { yes = false, type = false } = {}) {
  const wanted = String(app || '').trim().toLocaleLowerCase('tr');
  const found = (await desktop.apps()).find(a => [a.name, a.bundleId].some(n => String(n).toLocaleLowerCase('tr') === wanted));
  if (!found) throw new JevisError('NO_APP', T(`"${app}" açık değil. Önce kendin aç, sonra başka bir uygulamaya geç.`, `"${app}" isn't open. Open it yourself first, then go to another app.`));
  const front = await desktop.frontmost();
  if (String(front.pid) === String(found.pid)) throw new JevisError('BAD_ARGS', T(`${found.name} şu an önde. Başka bir uygulamaya geç, sonra dene.`, `${found.name} is in front now. Go to another app, then try.`));
  const steps = [
    T('penceresini okurum', 'read its window'),
    T('300 piksel aşağı, sonra yukarı kaydırırım', 'scroll 300 pixels down, then up again'),
    T('boş bir yazı alanı varsa onu odağa alırım', 'give an empty text field the focus, if there is one'),
    ...(type ? [T(`o alana "${LETTERS}" yazar, sonra silerim (Enter'a basmam)`, `write "${LETTERS}" into it and take it out again (no Enter)`)] : [])
  ];
  const plan = T(`${found.name} arkadayken (önde: ${front.app}): ${steps.join('; ')}.`, `With ${found.name} behind (in front: ${front.app}) I: ${steps.join('; ')}.`);
  if (!yes) return { ran: false, text: `${plan}\n${T('Hiçbir şey yapmadım. Başlatmak için sonuna --yes ekle.', 'I did nothing. Add --yes to start.')}` };

  const before = process.env.JEVIS_BACKGROUND;
  process.env.JEVIS_BACKGROUND = 'on'; // for this run only
  desktop.lookAfterActions(true);
  const lines = [plan];
  const results = [];
  const at = await desktop.cursorAt();
  const run = async (label, fn) => {
    try {
      const r = await modelCall('desktop_click', () => desktop.withLook(fn));
      const way = r?.way === 'ax' ? T('erişilebilirlik', 'accessibility') : r?.way === 'event' ? T('sadece o uygulamaya gönderilen olay', 'an event sent to that app only') : '';
      const seen = r?.changed === true ? T('pencerede değişti', 'the window changed') : r?.changed === false ? T('pencerede bir şey değişmedi', 'nothing changed in the window') : '';
      results.push({ label, ok: true, way: r?.way, changed: r?.changed });
      lines.push(`✓ ${label}${[way, seen].filter(Boolean).length ? `: ${[way, seen].filter(Boolean).join(', ')}` : ''}`);
      return r;
    } catch (err) {
      results.push({ label, ok: false, code: err.code });
      lines.push(`✗ ${label}: ${err.code || ''} ${err.message}`);
      return null;
    }
  };
  try {
    const r = await run(T('okuma', 'reading'), () => desktop.read({ app: found.pid }));
    if (r) lines.push(T(`  ${r.elements.length} öğe, ${r.texts.length} metin`, `  ${r.elements.length} controls, ${r.texts.length} texts`));
    const down = await run(T('aşağı kaydırma', 'scrolling down'), () => desktop.scroll('down', 300, { app: found.pid }));
    if (down) await run(T('yukarı kaydırma', 'scrolling up'), () => desktop.scroll('up', 300, { app: found.pid }));
    const field = r && emptyField(r.elements);
    if (!field) lines.push(T('– boş yazı alanı yok', '– no empty text field'));
    else {
      await run(T('alanı odağa alma', 'focusing the field'), () => desktop.focusPath(field.path, { pid: found.pid }));
      if (type) {
        const wrote = await run(T('yazma', 'typing'), () => desktop.type(`#${field.id}`, LETTERS, { app: found.pid }));
        if (wrote) await run(T('yazılanı silme', 'taking it out again'), () => desktop.type(`#${field.id}`, '', { app: found.pid }));
      }
    }
  } finally {
    if (before === undefined) delete process.env.JEVIS_BACKGROUND; else process.env.JEVIS_BACKGROUND = before;
  }
  const now = await desktop.frontmost();
  const end = await desktop.cursorAt();
  const sameFront = String(now.pid) === String(front.pid);
  const samePointer = Boolean(at && end && at.x === end.x && at.y === end.y);
  lines.push(sameFront ? T(`Öndeki uygulama aynı kaldı (${now.app}).`, `The front app stayed the same (${now.app}).`) : T(`Öndeki uygulama DEĞİŞTİ: ${front.app} → ${now.app}.`, `The front app CHANGED: ${front.app} → ${now.app}.`));
  lines.push(samePointer ? T('İmleç yerinde kaldı.', 'The pointer stayed where it was.') : T('İmlecin yeri değişti (sen oynatmadıysan bir hata).', 'The pointer is somewhere else (a fault, unless you moved it).'));
  return { ran: true, app: found.name, results, sameFront, samePointer, text: lines.join('\n') };
}

/** What is remembered about each app, one line each (`background show`). */
export function rememberedLines(known) {
  const names = { click: T('tıklama', 'click'), keys: T('tuşlar', 'keys'), scroll: T('kaydırma', 'scroll') };
  return Object.entries(known).map(([id, e]) => `${id} (${e.version || '?'}): ` + (Object.keys(names).filter(k => e[k]).map(k => {
    const ways = waysFor(id, e.version, k);
    const say = w => (e[k][w] ? `${w === 'ax' ? T('erişilebilirlik', 'accessibility') : T('olay', 'events')} ${e[k][w].works}/${e[k][w].works + e[k][w].none}${ways[w] ? '' : T(' (artık denenmiyor)', ' (not tried any more)')}` : '');
    return `${names[k]} ${['ax', 'event'].map(say).filter(Boolean).join(', ')}`;
  }).join(' · ') || '–'));
}
