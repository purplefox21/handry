# S18 — Göze sor (desktop_look): ölçüm

Setup: real `claude` CLI, Haiku 4.5 with desktop_look's prompt (core/eye.js › lookPrompt), one warm session rotated
every 15 looks, one look at a time. Frames generated in code (frames.mjs, tests/fixtures/eye-frames.mjs block font;
chess.swift with the Mac's Apple Symbols glyphs), sent as JPEG ≤ 1000 px like the tool. No real screen.
`node experiments/eye/probe.mjs`.

## Reading accuracy and time

| set | truth | result | time per look (median) |
|---|---|---|---|
| (a) 2048 board, `grid 4x4`, 20 boards (1000×750) | 320 cells | **320/320 cells right, 20/20 boards fully right** | 1.35 s (1.04–1.47) |
| (b) "SKOR n" + progress bar, 10 frames (900×300) | 10 scores, 10 bars | scores 9/10 (one read 13029 as 130229); bar error median 3 points, 10/10 within ±5 | 0.97 s |
| (c) chess, `grid 8x8`, 10 positions (Unicode glyphs, 700×700) | 640 squares, 224 pieces | **633/640 squares, 217/224 pieces, 4/10 positions fully right** | 1.80 s |

The chess errors are systematic, not random: 6 of 7 are the WHITE king (outlined ♔) read as black `k`, one is the white
queen read as black `q`. Empty squares and every other piece were right. A position fed to a chess decision with the
wrong king colour is a wrong position, so for chess the eye needs a check (see below).

Eye tokens per look: the first look of a session ~1.8k input; after that each look writes ~1.1k to the cache (the new
picture + question) and re-reads the session so far (5k → 16k cache read, growing until the rotation at 15 looks).
Output ~34 tokens for a 4×4 grid.

## Loop comparison: 2048, 10 moves, Sonnet 5.5 deciding

`node experiments/eye/loop.mjs --way A|B`. One Sonnet 5.5 session per way with the worker's settings (thinking off,
effort low), a short worker prompt plus the real "Mac apps" tool guide line, and ONLY the mock MCP (mock-mcp.mjs:
desktop_screenshot, desktop_look, desktop_key with the real names, descriptions and schemas; a made-up 2048 window with
real 2048 rules, the same start board and the same new tiles). Way A: "take desktop_screenshot before each move";
way B: "read the board with desktop_look (grid 4x4) before each move". The picture is the same 1000×750 JPEG in both
ways (A puts it into Sonnet's context; B gives it to the real Haiku eye, Sonnet gets the grid text). desktop_key
returns text only in the mock (see the caveat below). Two runs per way.

Run 1, per step (a step = Sonnet's API calls from one key press to the next; tokens are Sonnet's input / cache read /
cache write / output; context = the last call's whole prompt; eye = Haiku input / cache read / cache write / output):

| step | A wall s | A tokens | A context | B wall s | B tokens | B context | B eye tokens |
|---|---|---|---|---|---|---|---|
| 1 | 2.8 | 4 / 3157 / 4251 / 154 | 4253 | 4.5 | 4 / 5627 / 904 / 195 | 3352 | 1819 / 0 / 0 / 32 |
| 2 | 2.1 | 4 / 8611 / 1203 / 270 | 5456 | 3.3 | 4 / 6794 / 263 / 346 | 3615 | 2926 / 0 / 0 / 32 |
| 3 | 2.1 | 2 / 5454 / 1318 / 240 | 6774 | 3.6 | 2 / 3613 / 362 / 245 | 3977 | 4033 / 0 / 0 / 32 |
| 4 | 2.8 | 2 / 6772 / 1348 / 136 | 8122 | 3.3 | 2 / 3975 / 421 / 192 | 4398 | 3 / 0 / 5137 / 32 |
| 5 | 1.4 | 2 / 8120 / 1244 / 256 | 9366 | 3.2 | 2 / 4396 / 324 / 314 | 4722 | 3 / 5137 / 1107 / 32 |
| 6 | 2.8 | 2 / 9364 / 1408 / 170 | 10774 | 4.4 | 2 / 4720 / 447 / 226 | 5169 | 3 / 6244 / 1107 / 32 |
| 7 | 1.8 | 2 / 10772 / 1278 / 157 | 12052 | 3.5 | 2 / 5167 / 359 / 211 | 5528 | 3 / 7351 / 1107 / 33 |
| 8 | 1.5 | 2 / 12050 / 1265 / 159 | 13317 | 2.8 | 2 / 5526 / 345 / 225 | 5873 | 3 / 8458 / 1108 / 34 |
| 9 | 1.5 | 2 / 13315 / 1267 / 168 | 14584 | 3.5 | 2 / 5871 / 359 / 212 | 6232 | 3 / 9566 / 1109 / 34 |
| 10 | 1.4 | 2 / 14582 / 1276 / 100 | **15860** | 3.3 | 2 / 6230 / 346 / 79 | **6578** | 3 / 10675 / 1109 / 34 |
| end | 1.7 | 2 / 15858 / 115 / 81 | 15975 | 1.3 | 2 / 6576 / 94 / 78 | 6672 | – |

Totals (both runs):

| | run | wall | Sonnet in / cache read / cache write / out | Sonnet $ (CLI) | eye in / cr / cw / out | eye $ (list price) | context at step 10 | board read right | best move* |
|---|---|---|---|---|---|---|---|---|---|
| A screenshot | 1 | 22.1 s | 26 / 108,055 / 15,973 / 1,891 | 0.094 | – | – | 15,860 | (Sonnet's own) | 9/10 |
| A screenshot | 2 | 32.3 s | 26 / 109,882 / 16,255 / 2,098 | 0.097 | – | – | 16,129 | (Sonnet's own) | 9/10 |
| B desktop_look | 1 | 36.7 s | 26 / 58,495 / 4,224 / 2,323 | 0.046 | 8,799 / 47,431 / 11,784 / 327 | 0.030 | 6,578 | 10/10 grids exact | 9/10 |
| B desktop_look | 2 | 32.2 s | 24 / 53,692 / 3,998 / 2,258 | 0.044 | 8,796 / 36,775 / 10,681 / 296 | 0.027 | 6,437 (step 9) | 9/9 grids exact | 8/9 |

\* "best move" = the move with the highest simple value (merged points + 4 × empty cells) among the moves that change
the board. The moves were sensible in both ways: in run 1 both ways started with "left" on a board already packed to
the left (nothing moved; the board had been read right, so this is Sonnet's decision, not the eye), the rest were
the best by that measure; in run 2 way B stopped after 9 moves (Sonnet miscounted and said so) and one move was
second best. No difference in play quality between the ways was visible in 10 moves.

## Reading

- Context: a picture costs ~1,270 tokens per step in A (the 1000×750 JPEG plus text), the grid ~350 in B. At step 10
  A's session is 2.4× B's (15.9k vs 6.6k) and it grows with every step, so A's cache reads grow quadratically: 10 steps
  108k vs 58k (+ the eye's 47k, all Haiku). Extrapolated to 100 moves: A ~6.3 M cache-read tokens of Sonnet, B ~1.8 M
  of Sonnet plus the eye (its own session is replaced every 15 looks, so its cost per look stays flat).
  Real screenshots are larger (a 1400 px window ≈ 2–2.5k tokens), which makes A's growth bigger than measured here.
- Money for 10 steps: A $0.094–0.097; B $0.044–0.046 (Sonnet) + ~$0.03 (eye, Haiku list price) ≈ $0.07–0.08, about
  20–25 % less, and the gap widens with every step.
- Time: B is slower per step by the eye's turn, 1.1–1.9 s (median ~1.3 s): run 1 22 s vs 37 s; run 2 32 s vs 32 s
  (Sonnet's own turns varied more between runs than the eye added). A picture adds no measurable delay to Sonnet.
- Accuracy: the eye read every 2048 board exactly (320/320 cells in the probe, 19/19 grids in the loops), scores 9/10,
  bars within ±5 points. Chess glyphs: 633/640 squares, but 6 of 10 positions had the white king (once a queen) read
  as black; the tool's description and the tool guide now say piece colours on a chess board must be verified with the
  model's own screenshot or the move list.

Worth it: for loops (games, a progress bar, a score, waiting for a state) where the same kind of state is read again
and again and the answer fits in a short text: B keeps the deciding session small (no picture piles up), costs less
and the saving grows with the length of the loop; it costs ~1.3 s per step. Not worth it for one-off questions
(slower, and a description loses detail), nor where exact pixels are needed (clicks: one screenshot for the layout,
then the eye for the state), nor for chess without a check on colours.

Caveat for real use: in Handry the results of desktop_key / desktop_click_at on a window without readable controls
already carry a small picture (core/tools.js › acted, hands/desktop.js › after). In a real game the session would get
that picture after every move in both ways, which would eat most of B's saving. To get the measured gain, those
results should leave the picture out when the session has just used desktop_look for that window. Done in the S18
follow-up: for 120 s after a desktop_look on a window (pid + window id or title, per MCP process) those results carry
one line instead of the picture (`eye.quietActions`, default true); desktop_screenshot and desktop_wait change still
give pictures.
