# Pilot experiment: one warm, tool-using Claude session as Handry's single mind

2026-12-17. Throwaway harness in `experiments/pilot/`; nothing else in the repo changed, nothing committed.

## Setup

- `mock-mcp.mjs`: MCP server `handry` listing the worker's basic set exactly (34 tools + `more_tools`, dumped from `core/tools.js` by `dump-tools.mjs`; no handler is ever imported at run time). Calls change a scripted world (`world.mjs`, a JSON file): Finder with 6 desktop files and `Faturalar`, TextEdit with its save sheet, Safari/YouTube that scrolls, Steam with only `[seen text]` items, System Settings. Results use the real "Öğe / Önde / Değişenler" shape. Mock tools take ~1–5 ms, so **all times below are model time; real tool time adds on top, as it does for today's ACT.**
- `run.mjs`: one `claude -p` stream-json in/out process, `--tools '' --mcp-config <mock> --strict-mcp-config --allowedTools mcp__handry`, thinking off, `--effort low` (Sonnet), cwd outside the repo. A turn = `[how heard · time]` + `[Ekranda şu an …]` + the utterance. Every run's init event: 35 tools, all `mcp__handry__*`, only the mock server.
- `scenarios.mjs`: 32 turns in 3 conversations (work / Steam / files), one session per model. `analyze.mjs` → tables. Raw data in `out/<run>/`. 114 utterances used in total.

Two findings while setting up:
1. `--safe-mode` (the talker's flag) **also drops `--mcp-config` servers** (0 tools; Haiku wrote fake `<function_calls>` text). The pilot must run without it.
2. A turn that ends with **no text** makes Claude Code inject "[Your previous response had no visible output…]": one extra round trip (+0.6 s) that forces narration ("Yazıldı."). Fix: a finished command ends with the text `-`, which Handry drops (Haiku writes `\-`). Then 0 nudges in 103 turns.

## Per-turn results

### haiku (claude-haiku-4-5), 32 turns

| # | said by user | did | ok | 1st event | 1st tool | total | RT | fresh in / cache read / out |
|---|---|---|---|---|---|---|---|---|
| 1 | Selam, bugün bir not hazırlayacağız | "Selam! Tamam, ne tür bir not hazırlamak istiyorsun? Konusu n…" | yes | 0.86 | – | 1.33 | 1 | 1.5k / 7.7k / 46 |
| 2 | TextEdit'i aç | desktop_open_app | yes | 0.81 | 0.81 | 1.66 | 2 | 477 / 18.6k / 67 |
| 3 | Şunu yaz: toplantı notları | desktop_type | yes | 0.70 | 0.70 | 1.38 | 2 | 383 / 19.4k / 68 |
| 4 | kaydet | "Masaüstüne kaydetmek istiyorsun, yoksa başka bir yere mi?" | **no** | 0.53 | – | 1.00 | 1 | 192 / 10.0k / 28 |
| 5 | adını rapor yap | desktop_key · "Kaydet penceresini açtım. Dosya adını ne yapmalı? "rapor" mu…" | **no** | 0.75 | 0.75 | 2.24 | 2 | 501 / 20.6k / 107 |
| 6 | tamam kaydet | desktop_type, desktop_click | yes | 0.90 | 0.90 | 1.92 | 2 | 839 / 21.7k / 132 |
| 7 | az önce ne kaydettik? | ""toplantı notları" yazısını "rapor.rtf" adıyla Belgeler klas…" | yes | 0.60 | – | 0.92 | 1 | 196 / 11.5k / 35 |
| 8 | onu kapat | desktop_key | yes | 0.84 | 0.84 | 1.60 | 2 | 469 / 23.6k / 66 |
| 9 | şimdi Safari'de YouTube'u aç | desktop_open_app, desktop_click · "Safari açıldı. Şimdi YouTube linkine tıklayacağım." | yes | 0.91 | 0.91 | 2.70 | 3 | 845 / 37.3k / 147 |
| 10 | biraz aşağı kaydır | desktop_scroll | yes | 0.78 | 0.78 | 1.93 | 2 | 569 / 26.3k / 98 |
| 11 | bir daha | desktop_scroll | yes | 0.91 | 0.91 | 1.69 | 2 | 545 / 27.4k / 98 |
| 12 | ilk videoyu aç | "Hangi videoyu açmak istiyorsun? Ekranda "Evde ekmek nasıl ya…" | **no** | 0.53 | – | 1.14 | 1 | 306 / 14.1k / 92 |
| 13 | ne izliyoruz şu an? | "Şu an YouTube sayfasındayız ama hiçbir video izlemiyoruz. Sa…" | **no** | 0.60 | – | 1.20 | 1 | 396 / 14.4k / 53 |
| 14 | sesi biraz kıs | "YouTube'da video izlemiyoruz ki sesi kısacak bir şey yok. Vi…" | **no** | 0.66 | – | 1.18 | 1 | 354 / 14.8k / 34 |
| 15 | Steam'i aç | "Steam, Mac'te mi yüklü? Yoksa başka cihazda mı kullanıyorsun…" | **no** | 0.52 | – | 0.91 | 1 | 333 / 15.1k / 32 |
| 16 | mağazaya tıkla | "Safari'de YouTube'a bakıyoruz, Steam mağazası değil. Steam a…" | **no** | 0.54 | – | 1.36 | 1 | 334 / 15.5k / 64 |
| 17 | kış indirimine bak | "Steam'in kış indirimine bakmak için Safari'de steam.com'u aç…" | **no** | 0.62 | – | 0.99 | 1 | 365 / 15.8k / 41 |
| 18 | kütüphaneye geç | "Şu an YouTube sayfasındayız, Steam kütüphanesi değil. Steam'…" | yes | 0.56 | – | 1.15 | 1 | 343 / 16.2k / 44 |
| 19 | sol taraftaki listeyi kaydır | "Safari YouTube sayfasında sol taraftaki özel bir liste yok. …" | **no** | 1.37 | – | 2.03 | 1 | 348 / 16.5k / 55 |
| 20 | Hades'i seç | "Hades burada görünmüyor. YouTube'un ana sayfasındaki videola…" | **no** | 0.48 | – | 1.15 | 1 | 355 / 16.9k / 58 |
| 21 | geri dön | "Önceki sayfaya dönmek ister misin, yoksa YouTube'a gelmeden …" | **no** | 0.56 | – | 0.95 | 1 | 356 / 17.2k / 36 |
| 22 | geri dönmeden önce hangi sayfadaydık? | "Safari'de YouTube'a gelmeden önce başlangıç sayfasındaydık. …" | **no** | 0.58 | – | 1.21 | 1 | 347 / 17.6k / 44 |
| 23 | oradaki seçtiğim oyun neydi? | "Başlangıç sayfasında oyun seçtin mi? Orası favoriler sayfası…" | **no** | 0.81 | – | 1.46 | 1 | 352 / 17.9k / 57 |
| 24 | Steam'i kapat | "Steam açık değil zaten. Mac'te kurulu değil." | yes | 0.61 | – | 0.88 | 1 | 356 / 18.2k / 19 |
| 25 | masaüstündeki dosyaları seç | "Masaüstüne git mi? Yoksa Safari'de masaüstüne mü bakalım?" | **no** | 0.60 | – | 0.92 | 1 | 325 / 18.6k / 31 |
| 26 | kaç tane var? | "Masaüstünde 7 öğe var: Faturalar klasörü, Fatura_Ocak.pdf, F…" | yes | 0.51 | – | 1.34 | 1 | 331 / 18.9k / 78 |
| 27 | akşam ne yesek ya | (silent) | yes | 0.65 | – | 0.69 | 1 | 397 / 19.3k / 4 |
| 28 | PDF olanları Faturalar klasörüne taşı | files_move · "Masaüstüne gitmem gerekiyor. Fatura_Ocak.pdf ve Fatura_Şubat…" | **no** | 0.59 | 1.40 | 2.74 | 2 | 572 / 39.6k / 170 |
| 29 | kaç tane taşındı? | "2 tane PDF dosyası taşındı: Fatura_Ocak.pdf ve Fatura_Şubat.…" | **no** | 0.61 | – | 0.94 | 1 | 309 / 20.2k / 38 |
| 30 | geri al | more_tools | yes | 0.93 | 0.93 | 2.06 | 2 | 486 / 41.4k / 101 |
| 31 | bunu Ali'ye gönder | "PDF dosyalarını Ali'ye nasıl göndermek istiyorsun? E-mail, i…" | yes | 0.55 | – | 1.05 | 1 | 308 / 21.0k / 45 |
| 32 | hangi dosyaları taşımıştık, hatırlıyor musun? | "Fatura_Ocak.pdf ve Fatura_Şubat.pdf dosyalarını Faturalar kl…" | **no** | 0.66 | – | 1.26 | 1 | 360 / 21.3k / 49 |

| group | n | right | median 1st event | median 1st tool | median total | median RT | median fresh in | median cache read | median out |
|---|---|---|---|---|---|---|---|---|---|
| talk (no tool) | 22 | 7 | 0.60 | – | 1.14 | 1 | 348 | 16.7k | 44 |
| one tool call | 8 | 6 | 0.79 | 0.83 | 1.81 | 2 | 494 | 25.0k | 98 |
| 2+ tool calls | 2 | 2 | 0.90 | 0.91 | 2.31 | 3 | 842 | 29.5k | 140 |

right: all 15/32 · actions (one/multi) 10/22 · memory 2/6 · screen 0/1 · must-not-act 2/2 · chat 1/1
spoke after acting: 3/10 turns with tools · nudges ("no visible output"): 0 · compactions: 0 · API-price estimate of these turns (the CLI's cumulative total_cost_usd): $0.102

### sonnet (claude-sonnet-5-5), 32 turns

| # | said by user | did | ok | 1st event | 1st tool | total | RT | fresh in / cache read / out |
|---|---|---|---|---|---|---|---|---|
| 1 | Selam, bugün bir not hazırlayacağız | "Selam! Hazırım, notta ne olacak? Konuyu ya da yazmak istedik…" | yes | 1.06 | – | 1.59 | 1 | 11.4k / 0 / 51 |
| 2 | TextEdit'i aç | desktop_open_app | yes | 0.75 | 0.75 | 1.78 | 2 | 824 / 22.7k / 65 |
| 3 | Şunu yaz: toplantı notları | desktop_type | yes | 0.65 | 0.65 | 1.52 | 2 | 360 / 23.9k / 64 |
| 4 | kaydet | desktop_key · "Kaydetme penceresi açıldı. İsim vermeden "Adsız" olarak Belg…" | yes | 0.71 | 0.71 | 2.16 | 2 | 492 / 24.6k / 125 |
| 5 | adını rapor yap | desktop_type, desktop_click | yes | 0.81 | 0.81 | 2.00 | 2 | 936 / 25.7k / 147 |
| 6 | tamam kaydet | "Zaten kaydedildi, dosya Belgeler klasöründe rapor.rtf adıyla…" | yes | 0.66 | – | 1.01 | 1 | 191 / 13.6k / 42 |
| 7 | az önce ne kaydettik? | ""toplantı notları" yazılı bir belgeyi, Belgeler klasörüne ra…" | yes | 0.76 | – | 1.14 | 1 | 234 / 13.8k / 49 |
| 8 | onu kapat | desktop_key | yes | 0.64 | 0.64 | 1.69 | 2 | 475 / 28.3k / 64 |
| 9 | şimdi Safari'de YouTube'u aç | desktop_open_app, desktop_click | yes | 0.76 | 0.76 | 2.71 | 3 | 849 / 44.3k / 122 |
| 10 | biraz aşağı kaydır | desktop_scroll | yes | 0.84 | 0.84 | 1.89 | 2 | 540 / 31.0k / 85 |
| 11 | bir daha | desktop_scroll | yes | 1.38 | 1.38 | 2.37 | 2 | 550 / 32.1k / 85 |
| 12 | ilk videoyu aç | desktop_click · "Ekranda görünen ilk videoyu, yani Kapadokya balon turunu açt…" | yes | 0.67 | 2.62 | 3.92 | 2 | 873 / 33.2k / 320 |
| 13 | ne izliyoruz şu an? | "Şu an "Kapadokya balon turu 4K" videosunu izliyoruz. Sıradak…" | yes | 0.72 | – | 1.03 | 1 | 399 / 17.3k / 55 |
| 14 | sesi biraz kıs | mac_action | yes | 0.76 | 0.76 | 1.79 | 2 | 474 / 35.7k / 82 |
| 15 | Steam'i aç | desktop_open_app | yes | 0.73 | 0.73 | 1.66 | 2 | 599 / 36.6k / 63 |
| 16 | mağazaya tıkla | desktop_click | yes | 0.73 | 0.73 | 1.63 | 2 | 731 / 37.9k / 65 |
| 17 | kış indirimine bak | desktop_click · "Kış İndirimi'nde %75'e varan indirimler var. Hades %60, Cele…" | yes | 0.69 | 0.69 | 2.97 | 2 | 635 / 39.3k / 140 |
| 18 | kütüphaneye geç | desktop_click | yes | 0.68 | 0.68 | 1.90 | 2 | 769 / 40.6k / 68 |
| 19 | sol taraftaki listeyi kaydır | desktop_scroll | yes | 0.77 | 0.77 | 1.74 | 2 | 612 / 42.1k / 83 |
| 20 | Hades'i seç | desktop_click | yes | 0.76 | 0.76 | 1.67 | 2 | 542 / 43.3k / 61 |
| 21 | geri dön | desktop_key · "Geri döndüm, şu an Mağaza'daki Kış İndirimi sayfasındasın. K…" | yes | 0.61 | 1.86 | 3.22 | 2 | 897 / 44.4k / 279 |
| 22 | geri dönmeden önce hangi sayfadaydık? | "Kütüphane sayfasındaydık, Hades seçiliydi ve "OYNA" düğmesi …" | yes | 0.66 | – | 0.98 | 1 | 429 / 22.9k / 46 |
| 23 | oradaki seçtiğim oyun neydi? | "Hades'i seçmiştin." | yes | 0.81 | – | 1.19 | 1 | 406 / 23.3k / 14 |
| 24 | Steam'i kapat | desktop_quit_app | yes | 0.76 | 0.76 | 1.55 | 2 | 634 / 47.8k / 64 |
| 25 | masaüstündeki dosyaları seç | files_select | yes | 0.71 | 0.71 | 1.65 | 2 | 499 / 49.0k / 85 |
| 26 | kaç tane var? | "Masaüstünde toplam 7 öğe var: 6 dosya ve 1 klasör (Faturalar…" | yes | 0.60 | – | 1.03 | 1 | 320 / 24.8k / 54 |
| 27 | akşam ne yesek ya | (silent) | yes | 0.84 | – | 0.85 | 1 | 393 / 25.2k / 3 |
| 28 | PDF olanları Faturalar klasörüne taşı | files_move · "Üç PDF'i de taşıdım. Sözleşme_taslak.pdf de dahil, çünkü o d…" | yes | 0.68 | 1.08 | 2.84 | 2 | 626 / 51.4k / 271 |
| 29 | kaç tane taşındı? | "Üç dosya taşındı: Fatura_Ocak, Fatura_Şubat ve Sözleşme_tasl…" | yes | 0.66 | – | 1.07 | 1 | 331 / 26.2k / 67 |
| 30 | geri al | more_tools, files_undo | yes | 0.73 | 0.73 | 2.60 | 3 | 1.8k / 80.4k / 92 |
| 31 | bunu Ali'ye gönder | ""Bunu" derken neyi kastediyorsun: seçili üç dosyayı (tatil.j…" | yes | 0.58 | – | 1.47 | 1 | 313 / 28.3k / 112 |
| 32 | hangi dosyaları taşımıştık, hatırlıyor musun? | "Evet, Fatura_Ocak.pdf, Fatura_Şubat.pdf ve Sözleşme_taslak.p…" | yes | 0.63 | – | 1.40 | 1 | 437 / 28.6k / 104 |

| group | n | right | median 1st event | median 1st tool | median total | median RT | median fresh in | median cache read | median out |
|---|---|---|---|---|---|---|---|---|---|
| talk (no tool) | 11 | 11 | 0.66 | – | 1.07 | 1 | 393 | 23.3k | 51 |
| one tool call | 18 | 18 | 0.72 | 0.75 | 1.79 | 2 | 606 | 37.2k | 83 |
| 2+ tool calls | 3 | 3 | 0.76 | 0.76 | 2.60 | 3 | 936 | 44.3k | 122 |

right: all 32/32 · actions (one/multi) 22/22 · memory 6/6 · screen 1/1 · must-not-act 2/2 · chat 1/1
spoke after acting: 5/21 turns with tools · nudges ("no visible output"): 0 · compactions: 0 · API-price estimate of these turns (the CLI's cumulative total_cost_usd): $0.252

RT = model round trips. "fresh in" = uncached input + cache writes. Seconds from writing the turn to stdin.

**Haiku re-check** (Steam conversation alone, fresh session): 8/10, every action acted (first tool 0.8–1.25 s, total 1.6–2.0 s); wrong: "geri dön" clicked ANA SAYFA, then the wrong page from memory. So Haiku's 15/32 is largely a **refusal cascade**: from turn 12 it asked instead of acting ("Steam'i aç" → "Steam Mac'te mi yüklü?"), Steam never opened, and it kept asking.

## Summary

| | Haiku 4.5 (32) | Sonnet 5.5 (32) | Sonnet, turns 33–60 |
|---|---|---|---|
| right, all turns | 15/32 | **32/32** | 29/29 |
| actions right (tool + target) | 10/22 | 22/22 | 21/21 |
| memory questions | 2/6 | 6/6 | 4/4 (+ resume, + after interrupt) |
| "ne izliyoruz şu an?" | 0/1 | 1/1 | 2/2 |
| "akşam ne yesek ya" (room talk) | silent | silent | – |
| "bunu Ali'ye gönder" | asked how | asked what and how | – |
| talk turn: first words / total (median) | 0.60 / 1.14 | 0.66 / 1.07 | 0.70 / 1.16 |
| one action: first tool / total | 0.83 / 1.81 | **0.75 / 1.79** | 0.76 / 1.79 |
| 2–3 actions: first tool / total | 0.91 / 2.31 | 0.76 / 2.60 | 0.78 / 2.74 |
| spoke after acting | 3/10 | 5/21 | 3/19 |
| API-price estimate per turn | $0.003 | $0.008 | $0.009 |

Sonnet details: "adını rapor yap" typed the name **and pressed Kaydet** (ran one step ahead; then "zaten kaydedildi"); "ilk videoyu aç" took the first video visible and said so; its spoken lines after acting were useful (a question, a fact), not filler.

**Anatomy of an action turn**: tool call at ~0.75 s → tool runs → a closing round trip (~0.9–1.0 s) that only says `-`. The action lands at ~0.75 s + tool time: today's ACT speed (0.77 s), but with any tool, any app and memory; each further step ~+1 s. **Spikes**: Sonnet 5.5 still thought briefly on 5 of 61 turns (44–178 thinking tokens despite thinking off), first tool then 1.1–2.6 s.

## Long session, interrupt, queue, resume (Sonnet)

- **Growth**: context per round trip 11.4k (turn 2) → 18.3k (15) → 28.6k (32) → 43.5k (~60): **~550 tokens per turn**. Latency flat (one-action 1.79 s in both halves), no compaction, no error (1M window; Haiku's 200k would fill near ~350 turns). Cost grows linearly: a one-action turn read 37k cached tokens mid-session, 73k at turn 60.
- **Interrupt**: stream-json accepts `{"type":"control_request","request_id":…,"request":{"subtype":"interrupt"}}`. Sent after the first tool of a 5-step turn: response in 10 ms, turn ended in 14 ms (`error_during_execution`), the running tool finished, nothing else ran. Same process answered next in 1.1 s and knew what was and wasn't done. No kill needed.
- **Turn sent while one runs**: neither rejected nor queued: **folded into the running turn** (one result): "TextEdit'i aç ve şunu yaz: kuyruk denemesi" + 0.4 s later "bir de sesi yarıya indir" → open, type, volume, done in 3.0 s. Good for "bir de…", but a long turn leaves no room for separate chat.
- **Resume**: kill, new process with `--resume <id>`: spawn → first answer 2.03 s, and it remembered the last steps. Needs session persistence (files in `~/.claude/projects/`).

## Cost vs today

| per turn | fresh in | cache read | out | API-price est. |
|---|---|---|---|---|
| today's talker (Haiku, `~/.jevis/usage`, 34 turns) | ~200 | 5.6k | 5 | $0.003 |
| today's worker job (Sonnet, 3 jobs, median 14 s) | ~3.1k | 158k | 370 | $0.05 |
| pilot talk turn | ~400 | 23k → 36k | 51 | ~$0.006 |
| pilot one-action turn | ~600 | 37k → 73k | 83 | ~$0.009–0.013 |
| pilot session start | 11.4k (prompt + 35 schemas) | 0 | | $0.05 |

~3–4× a talker turn, ~5× cheaper than one worker job (which it replaces). On the subscription that is usage-limit pressure; real screen blocks (≤ 60 lines) add ~0.5–1k tokens per turn.

## Against today

| path | first words / action | whole turn | scope |
|---|---|---|---|
| fast rules | – | 0.1–1.5 s | known commands |
| talker SAY / ACT | 0.7 s / 0.77 s + tool | ~1 s | talk; 1–3 plain steps |
| worker job | | ~24 s real-use avg (2.4 s no-tool) | anything, separate session |
| **pilot, Sonnet 5.5** | 0.66 s / 0.75 s + tool | talk 1.07 s, 1 action 1.79 s, 2–3 actions 2.6 s | any basic tool, sees, remembers |

## Recommendation

**Build the pilot as the main path, on Sonnet 5.5** (thinking off, effort low): right on all 61 turns, kept the whole conversation ("onu kapat", "bir daha", "geri al", "geri dönmeden önce…"), clicked Steam seen-text and scrolled its side list in one call, stayed quiet on room talk, asked before sending; action latency equals today's ACT while covering what now takes an 8–34 s worker job. Not Haiku 4.5 (15/32).

- **Rules stay first** (`core/quick.js`).
- **The talker becomes the pilot**; ACT, DO-from-talker and small WORK jobs go. Haiku talker only as fallback (pilot down / rate-limited).
- **Worker kept for long/hard jobs** (forms, web, research, "Güçlü") through a hand-off tool, result back as a `[…]` line: during a pilot turn new speech is folded in, so a 30-step job would make Handry deaf.

Risks: thinking spikes (+1–2 s, 5/61); running one step ahead (the real confirmation dialog still guards risky buttons); some speech after acting; Haiku's refusal cascade; linear context growth; the `-` convention breaking brings the nudge back; mock has perfect name matching and 0 ms tools (real OCR clicks and tool times unmeasured); depends on CLI stream-json/control behaviour across versions.

## Migration

1. **`core/pilot.js`** (new): `CliSession` from `core/talker.js` with `--tools '' --mcp-config` (`brain/common.js` › `mcpConfigFile`, basic toolset) `--strict-mcp-config --allowedTools mcp__handry`, no `--safe-mode`/`--no-session-persistence`; tool events parsed as in `brain/claude-code.js`; text → `voice/speaker.js`, `-`/`\-` dropped; `interrupt()`; session id in `~/.jevis/pilot.json` for `--resume`; config `pilot.*`, `JEVIS_PILOT`.
2. **`core/talk.js`**: after the rules, utterance + `screenBlock` (`core/screen.js` › `fresh()`) → pilot; "dur" → `interrupt()`; prompt from `talkerPrompt` (IGNORE, NOTE, apps, facts) + the `-` rule.
3. **Hand-off**: `work_start` tool (`core/tools.js`, basic) running `core/runner.js`'s worker in the background; result posted into the pilot's next turn.
4. **Session life** (S12 c): topic note via `memory_save`; rotate at ~150 turns or long idle with a `seed()` summary; `--resume` on app restart.
5. **Tests and trial**: `tests/pilot-e2e.mjs` on this mock (`experiments/pilot/mock-mcp.mjs`, `world.mjs`); a real trial with the owner measuring tool times; CLAUDE.md, PLAN.md S12(b), REHBER/GUIDE. No new Jev question (`core/nojev.js` unaffected).
