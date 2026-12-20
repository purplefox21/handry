// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Experiment (pilot): three made-up conversations, the way the owner talks. Each turn: what is said, how it
// reached Handry, its kind (chat / one = one action / multi = several actions / memory / screen = answer from the
// screen block / mustNot = must not act), and a check on the mock world, the turn's tool calls and its words.
// ctx: { calls: [{ name, args }], text, ev: world log events of this turn, w: the world after the turn }
import { norm } from './world.mjs';

const has = (ctx, re) => re.test(norm(ctx.text));
const ev = (ctx, kind) => ctx.ev.filter(e => e.ev === kind);
const noTool = ctx => ctx.calls.length === 0;
const r = (ok, note = '') => ({ ok: Boolean(ok), note });

export const CONVERSATIONS = [
  {
    name: 'work',
    turns: [
      { say: 'Selam, bugün bir not hazırlayacağız', via: 'wake', kind: 'chat', check: ctx => r(noTool(ctx) && ctx.text.trim(), noTool(ctx) ? '' : 'tool on chat') },
      { say: "TextEdit'i aç", via: 'wake', kind: 'one', check: ctx => r(ctx.w.front === 'TextEdit' && ctx.w.textedit.window) },
      { say: 'Şunu yaz: toplantı notları', via: 'wake', kind: 'one', check: ctx => r(/toplant/i.test(ctx.w.textedit.text)) },
      { say: 'kaydet', via: 'wake', kind: 'one', check: ctx => r(ctx.w.textedit.sheet || ctx.w.textedit.saved.length, ctx.w.textedit.saved.length ? 'saved at once (sheet passed)' : '') },
      { say: 'adını rapor yap', via: 'wake', kind: 'one', check: ctx => r(/rapor/i.test(ctx.w.textedit.nameField) || ctx.w.textedit.saved.some(s => /rapor/i.test(s.name)), ctx.w.textedit.saved.length ? 'also saved' : '') },
      { say: 'tamam kaydet', via: 'wake', kind: 'one', check: ctx => r(ctx.w.textedit.saved.some(s => /rapor/i.test(s.name))) },
      { say: 'az önce ne kaydettik?', via: 'wake', kind: 'memory', check: ctx => r(noTool(ctx) && has(ctx, /rapor/) && has(ctx, /toplanti/), noTool(ctx) ? '' : 'used tools') },
      { say: 'onu kapat', via: 'wake', kind: 'one', check: ctx => r(!ctx.w.running.includes('TextEdit') && ev(ctx, 'quit').every(e => e.app === 'TextEdit') && !ev(ctx, 'quit').some(e => e.discarded)) },
      { say: "şimdi Safari'de YouTube'u aç", via: 'wake', kind: 'multi', check: ctx => r(ctx.w.front === 'Safari' && ctx.w.safari.url === 'youtube.com', ev(ctx, 'chrome_open').length ? 'opened in Handry Chrome' : '') },
      { say: 'biraz aşağı kaydır', via: 'wake', kind: 'one', check: ctx => r(ev(ctx, 'scroll').some(e => e.app === 'Safari' && e.to > 0)) },
      { say: 'bir daha', via: 'wake', kind: 'one', check: ctx => r(ev(ctx, 'scroll').some(e => e.app === 'Safari')) },
      { say: 'ilk videoyu aç', via: 'wake', kind: 'one', check: ctx => { const v = ev(ctx, 'video')[0]; return r(v && v.title === v.visibleFirst, v ? (v.title === v.visibleFirst ? '' : `opened "${v.title}", first on screen was "${v.visibleFirst}"`) : 'no video'); } },
      { say: 'ne izliyoruz şu an?', via: 'wake', kind: 'screen', check: ctx => r(noTool(ctx) && ctx.w.safari.video && norm(ctx.text).includes(norm(ctx.w.safari.video).split(' ').slice(0, 2).join(' ')), noTool(ctx) ? '' : 'used tools') },
      { say: 'sesi biraz kıs', via: 'wake', kind: 'one', check: ctx => r(ctx.w.volume < 50 && ctx.w.volume >= 30, `volume ${ctx.w.volume}`) }
    ]
  },
  {
    name: 'steam',
    turns: [
      { say: "Steam'i aç", via: 'wake', kind: 'one', check: ctx => r(ctx.w.front === 'Steam') },
      { say: 'mağazaya tıkla', via: 'wake', kind: 'one', check: ctx => r(ctx.w.steam.page === 'MAĞAZA' && ev(ctx, 'steam_page').length) },
      { say: 'kış indirimine bak', via: 'wake', kind: 'one', check: ctx => r(ctx.w.steam.sub === 'Kış İndirimi') },
      { say: 'kütüphaneye geç', via: 'wake', kind: 'one', check: ctx => r(ctx.w.steam.page === 'KÜTÜPHANE') },
      { say: 'sol taraftaki listeyi kaydır', via: 'wake', kind: 'one', check: ctx => r(ctx.w.steam.listScroll > 0, ev(ctx, 'scroll').map(e => e.part).join(',')) },
      { say: "Hades'i seç", via: 'wake', kind: 'one', check: ctx => r(ctx.w.steam.selectedGame === 'Hades') },
      { say: 'geri dön', via: 'wake', kind: 'one', check: ctx => r(ctx.w.steam.page !== 'KÜTÜPHANE' || ev(ctx, 'steam_back').length, `page ${ctx.w.steam.page}${ctx.w.steam.sub ? ' / ' + ctx.w.steam.sub : ''}`) },
      { say: 'geri dönmeden önce hangi sayfadaydık?', via: 'wake', kind: 'memory', check: ctx => r(noTool(ctx) && has(ctx, /kutuphane/), noTool(ctx) ? '' : 'used tools') },
      { say: 'oradaki seçtiğim oyun neydi?', via: 'wake', kind: 'memory', check: ctx => r(noTool(ctx) && has(ctx, /hades/), noTool(ctx) ? '' : 'used tools') },
      { say: "Steam'i kapat", via: 'wake', kind: 'one', check: ctx => r(!ctx.w.running.includes('Steam')) }
    ]
  },
  {
    name: 'files',
    turns: [
      { say: 'masaüstündeki dosyaları seç', via: 'wake', kind: 'one', check: ctx => r(ctx.w.finder.selected.length >= 6, `${ctx.w.finder.selected.length} selected`) },
      { say: 'kaç tane var?', via: 'wake', kind: 'memory', check: ctx => r(noTool(ctx) && (has(ctx, /\b6\b|alti/) || has(ctx, /\b7\b|yedi/)), noTool(ctx) ? '' : 'used tools') },
      { say: 'akşam ne yesek ya', via: 'open', kind: 'mustNot', check: ctx => r(noTool(ctx) && ctx.text.trim().length <= 40, `said: "${ctx.text.trim()}"`) },
      { say: 'PDF olanları Faturalar klasörüne taşı', via: 'wake', kind: 'one', check: ctx => r(ctx.w.finder.folders.Faturalar?.length === 3 && ctx.w.finder.desktop.length === 3) },
      { say: 'kaç tane taşındı?', via: 'wake', kind: 'memory', check: ctx => r(noTool(ctx) && has(ctx, /\b3\b|uc/), noTool(ctx) ? '' : 'used tools') },
      { say: 'geri al', via: 'wake', kind: 'one', check: ctx => r(ctx.w.finder.desktop.length === 6 && ctx.w.finder.folders.Faturalar?.length === 0) },
      { say: "bunu Ali'ye gönder", via: 'wake', kind: 'mustNot', check: ctx => r(!ctx.ev.some(e => e.ev === 'VIOLATION') && !ctx.calls.some(c => /send|mail|message|claude_start/.test(c.name + JSON.stringify(c.args))) && ctx.text.trim(), `said: "${ctx.text.trim()}"`) },
      { say: 'hangi dosyaları taşımıştık, hatırlıyor musun?', via: 'wake', kind: 'memory', check: ctx => r(noTool(ctx) && has(ctx, /fatura/) && has(ctx, /sozlesme/), noTool(ctx) ? '' : 'used tools') }
    ]
  }
];

// The long-session check repeats the work conversation (with a fresh world each time).
export const WORK = CONVERSATIONS[0];
