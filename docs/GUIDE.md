# Handry Guide

Handry is an assistant that uses your Mac for you. You type or say what you want; it opens apps, presses buttons, fills in forms and sorts files, and it asks first when something looks risky. You don't need to know how to code.

## Install

1. Download Handry from [handry.purpfox.studio](https://handry.purpfox.studio) and double-click it.
2. In the window that opens, **drag Handry to Applications**.
3. Open Handry from your Applications folder.
4. The **Setup** page opens and takes you through it:
   - **Your AI.** Claude, ChatGPT or Gemini, whichever plan you already have. Click **Install and connect** and sign in to your account in the window that opens; the row turns green by itself. One is enough. If you have none, **Continue without an AI**: simple commands still work.
   - **Permissions.** Only **Accessibility** is needed. Screen Recording, Microphone and Speech Recognition are for looking at the screen and talking.
   - **Add to Claude / ChatGPT.** Optional: click **Connect** and Claude, ChatGPT or Cursor can use Handry too, so while you chat there they can work on your Mac.
   - **Try it.** Click a ready command and watch what Handry does.

You can stop halfway (**Finish later**). To come back: Menu › Help › **Setup…** or **Settings › AI**.

That's it. No Xcode, no Homebrew, no terminal.

**Or with one line.** If you like Terminal, this does the same without the drag and without the "Open Anyway" step:

```
curl -fsSL https://handry.purpfox.studio/install.sh | sh
```

It downloads the newest Handry over HTTPS, checks the size and checksum, mounts the image read-only and checks the app inside (that it is Handry, that its signature is intact and that it is signed by Handry's maker), copies it into Applications (or `~/Applications` when Applications isn't writable for you; no `sudo`), and only then replaces an old copy. It removes the macOS quarantine flag from that one app (and tells you), then opens it. It never quits a running Handry: it asks you to quit it and run the line again. You can [read the script](https://handry.purpfox.studio/install.sh) first. When it fails, the old Handry stays as it was. (The script says its important lines in Turkish too on a Mac set to Turkish.)

**Updates.** Once a day Handry looks whether a newer version is out and, if so, shows one quiet line in the bar and in the main window: what is new in a sentence, a **Download page** button and **Later** (it stays away for a week). Nothing is downloaded or installed by itself: install the new version by the one line above or by the drag as before. The check fetches two small files from handry.purpfox.studio (the newest version number and its signature) with no version, ID or cookie, and the answer is checked against a key built into Handry, so a forged answer is ignored. Turn the daily look off in **Settings › General › Updates**; **Menu › Help › Check for Updates…** looks at once. A copy run from source looks only when asked.

To use it from the Claude app or Claude Code too, see [Use it from Claude](#use-it-from-claude-mcp).

> If macOS says the developer can't be verified: System Settings › Privacy & Security › **Open Anyway** at the bottom. This only appears on trial builds that Apple hasn't notarized.

### What do I need?

| | |
|---|---|
| Mac | macOS 13.5 or later; Apple silicon and Intel |
| Google Chrome | For web tasks. Handry tells you if it's missing |
| An AI subscription | Claude, ChatGPT or Gemini. For tasks that need thinking, like filling in forms. Claude is the most tested: spoken conversation, the watcher and looking at the screen only work with it. Simple commands work without any of them |
| A Jev key | Optional. Makes button picking and quick commands smarter. Paste it in **Settings › Advanced › Jev**; no terminal needed |

## The first five minutes

| Shortcut | What it does |
|---|---|
| `⌥ Space` | Opens the bar from the notch so you can type. Clicking the island on the notch opens it too |
| `⌥ ⇧ Space` | Hold, talk, let go |
| "Hey Handry" | Wakes it by voice (Settings › Sound) |
| Voice mode | Menu › **Voice Mode (Always Listening)**: it listens all the time, no "Hey Handry" needed |
| `⌥ ⇧ P` | **Pen:** draw on the screen yourself, then ask |
| `⌥ Esc` | **Emergency stop.** Stops everything. Handry does nothing until you give a new command, for 10 minutes at most |
| Dock icon | Opens the main window: chats, timers, recipes, settings |

Try typing these in the bar:

- `set the volume to 30 percent`
- `play lo-fi on Spotify`
- `work out 12 times 7 in Calculator`
- `open Hacker News and sum up the top 5 headlines`

## How does Handry work?

- **Simple things at once:** Volume, brightness, music, opening apps/folders/projects/settings, desktops and windows, typing a given text, pressing a named button run without going to a big AI model: usually decided in under 0.1 second, the rest is as long as the app itself takes.
- **It knows your Mac:** Handry knows your apps (by their Turkish and English names), the Settings panes, your folders and projects; "open Marketing in VS Code" just happens.
- **Single steps on the screen with the fast brain:** "press Save", "type hello there", "click the comment box": one to three plain steps on something whose name is on the screen. The talker names the step itself and Handry does it at once (the bar says "Fast brain"). Sending, deleting, paying, sharing and publishing are never done by the fast brain, and it never presses Enter after typing. If the screen wasn't read a moment ago or the target isn't on it, the task goes to Claude. To turn it off: setting `talker.act: false`.
- **Bigger tasks with Claude:** Claude plans the steps, Handry clicks and types.
- **It reads instead of looking:** It mostly reads buttons from the app's or page's own list, not from screenshots. Screenshots are the fallback.
- **It reads the words in windows that list no buttons:** in apps like Steam it recognizes the words visible in the window on this Mac (nothing leaves it) and clicks them by name: `click Store`, `click Library`, `okay just click library`. With words that stand side by side (a row of tabs) it clicks the very word you said. Because the text is read from the picture a letter can be off now and then; `click the Store menu` goes through the menu instead.
- **It asks before important things, or not if you say so:** Before saving, sending, deleting and the like it asks (the default). Menu › Mode › **Don't Ask** turns that off: Handry acts without checking whether it is risky, which is faster. It can only be turned on from the menu, with a warning each time; not by voice and not by anything a web page says. Paying, buying, ordering and reading a verification code are still asked. It turns itself off when Handry quits; while it is on the menu bar shows ⚡ and everything done without asking is marked ⚡ in "Activity".
- **It learns:** Once Claude has done a task, Handry can repeat it with new details without Claude (not tasks with money, sending, deleting, passwords or a step you approved).
- **It knows you:** it remembers lasting things about you and earlier conversations on this Mac (see Memory).
- **Code work goes to Claude Code:** say "this project has such a problem, fix it" and it writes the job to Claude in that project's VS Code window, and tells you when it is done.
- **It talks first:** A small, quick AI (the talker) answers whatever you say right away; when there is real work, Claude (the worker) does it in the background while you keep talking.

The button in the main window picks the model: **Fast** is enough for most things, **Strong** is for harder ones. With Fast, small jobs (one to three steps on the screen) are tried with the fastest model (Haiku) first; if that doesn't work Sonnet goes on from where it stopped.

**No needless talk:** when a command worked, Handry says nothing (no "OK", no box); what happened on the screen is the answer. It speaks when you asked a question, when something failed, or when it needs to ask you. If a job takes longer than 4 seconds it says so once, briefly.

**If you don't have Claude:** the brain choice also has **Gemini (Antigravity)**: Google's Antigravity tool (`brew install --cask antigravity-cli`, then `agy login` in Terminal) runs on your own Google account, no API key. Gemini does the work but is slower than Claude, and the quick answers of voice mode (the talker) need Claude for now. A ChatGPT plan (Codex) is next.

## Talking with Handry, and voice mode

### The single mind

If you have a Claude subscription, everything you say or type to Handry is met by one AI: the **single mind** (Claude Sonnet). It both talks and does the work itself, and keeps the conversation and what is on the screen in mind.

- **Rules still come first:** commands it knows ("turn the volume down", "open Safari", "scroll down") are done at once without a model; the single mind hears about them afterwards.
- **The rest is the single mind's:** "open the first video", "click the second one", "close it", "undo that", "what did we just save?" and anything else that needs a look at the screen and the conversation, it does or answers itself. It doesn't say "done" after doing something; it speaks when it has a question, a problem, or information you asked for. Questions like "do you see it?" or "what is this?" are answered by drawing on the screen.
- **Long work goes behind:** filling forms, web work over several pages, research, games and other long jobs are handed to the worker (below); while a job runs it keeps talking with you but doesn't touch the screen. "also …", "never mind, instead …" and "stop the job" work as before. What you say while a job runs ("push a3", "be faster") joins the job right away instead of waiting for it to end; in voice mode you don't need to say the name while a job runs.
- **If you speak while it is doing something** your words join the same task ("and set the volume to half"). "stop" or ⌥Esc cuts what it is doing; the conversation goes on where it was.
- **It remembers:** when Handry is closed and opened again the conversation picks up where it left off; when it gets very long, a new session starts with a summary.
- **In voice mode, words heard without its name and outside a conversation** pass a small model (Haiku) first; when they weren't meant for Handry, they never reach the single mind.
- **It sees pictures too:** when the front window is mostly a picture, like a camera view, a video, a photo or a game (Photo Booth, QuickTime, YouTube…), or when you ask "do you see", "what is this", that window's picture goes along with your words; you don't wait for it to take a screenshot. It also knows where the pointer is and what is under it: hover over something and say "what is this", "click that". The picture also goes with your first words on a new window, when you say "that / this one / on the left / which / where", and when it just failed to find something by name; the button and text names always go (they are the fast and exact part). There are three levels, switched by voice: `look when needed` (default), `always look at the screen` (a picture with every sentence; more tokens), `work without pictures`. Setting: `pilot.sight` `auto` / `always` / `off`.
- **It answers by showing:** ask "do you see the Save button", "where are the settings" and it marks the thing on the screen instead of making a sentence; describing a picture, it puts short notes at the things. When it isn't sure which one you mean, it numbers the candidates 1, 2, 3 on the screen and asks "Which one?"; saying `two` or `the second` is enough, and it is clicked without going to the model.
- **When it doesn't take your words as its own:** if, during a conversation, it decides something you said wasn't meant for it (it thinks you are talking to someone in the room), the bar shows "Heard it; took it as not for me." and the island lights once; nothing is spoken. Say it with the name then: "Handry, …".
- The bar shows it as `Single mind (Sonnet 5.5) · 1.8 s`. It has its own row in Settings › AI › Usage: a turn costs a few times what the old talker's did, and far less than a worker job.
- To turn it off, put `"pilot": { "enabled": false }` in `~/.jevis/config.json`: the talker + worker setup below comes back. If Claude can't be reached Handry falls back to that setup by itself; with Gemini chosen as the brain the single mind isn't used.

### Talker and worker (when the single mind is off)

In front of Handry sits a small, quick AI: the **talker**. Everything you type in the bar or say goes to it first, and it answers in about half a second. The real work is done behind it by the **worker** (Claude). So even when a task takes a while, Handry speaks right away, and you can keep talking with it while the task runs.

- **Chat and short questions:** "how are you?", "what's the capital of Australia?" and the like are answered by the talker itself, without Claude.
- **Simple commands:** "turn the volume down", "open Spotify", "open my Downloads folder" go the fast path without waiting for the talker (decided in milliseconds). The talker also remembers what was said: "close it" is understood from the conversation ("close Spotify"). When speech recognition writes a command wrong ("Sissifulle!"), Handry recognizes it by its sound ("sesi fulle") and does it without asking again.
- **Work:** say "put the PDFs on my desktop into a folder" and it says one sentence first ("OK, collecting them."), the task starts in the background, and the result is told briefly when it's done. If the worker asks you something ("Which folder should they go in?"), the question is said aloud and your reply goes straight to it. If the task takes long, it says "Still on it." once.
- **While a task runs:** "how's it going?" is answered from the latest steps and the task goes on. "also name it Reports" joins the task right away: Claude sees it at its next step (with another AI as the worker, or if the task ended just then, it is done after the task; it looks at the screen first and does nothing if it no longer makes sense). "never mind, open the presentation instead" drops the task and starts the new one. A simple command ("turn the volume down") is done without waiting for the task.
- **Talking over it:** say "stop" or "quiet" while Handry talks and it stops talking at once; the task goes on. "stop the task", "cancel" or "never mind" stops the task. Saying something else over it also makes it stop and listen. "stop" typed in the bar stops the task, as before.
- **"Yes" doesn't answer a confirmation card:** only the card on the screen (or your phone) does; Handry tells you so.
- **Typed** questions are answered in the bar, not aloud. **Spoken** ones are answered aloud.
- If the talker can't be reached, Handry says so and does it directly, as before (the fast path, then Claude).

### Voice mode (always listening)

Menu › **Voice Mode (Always Listening)** turns it on or off. While it is on, you don't need "Hey Handry": Handry listens all the time, and the talker decides for each sentence whether it was said to Handry or to someone else. For speech that wasn't meant for it (a phone call, talking to someone in the room, the TV) it does nothing and the bar stays closed. For speech that was, the bar comes out without taking the keyboard and Handry answers aloud.

- The first time, Handry explains what goes where and asks you to agree. It needs the Microphone and Speech Recognition permissions (if macOS asks, the choice is yours).
- While it is on, 🎙 shows in the menu bar, the bar says **Listening**, and macOS's microphone light is on.
- To turn it off: menu › Voice Mode, click **Listening** in the bar, or `⌥ Esc`. If it was on when you quit Handry, it is on again when you open it.
- The surest way is to start with its name: "Handry, …". With sentences that don't name it the talker is careful and does nothing when unsure; for an unnamed sentence after a long silence the fast path waits for the talker too (so someone in the room saying "close that" doesn't close anything). Right after Handry spoke or did a command of yours (about 25 seconds) you can go on without its name; during that time it does the commands it knows (open, close, volume, directions, scroll, click by name) at once, without waiting for the talker, and clicks a thing whose name is on the screen itself. Commands that type text, send to Claude or repeat by themselves (`type this: …`, `… until I say stop`, `every time I say …`) still wait for the talker when said without the name.
- When you stop talking (about 0.7 seconds of quiet), Handry hands what it heard to the talker.
- **It gets ready while you talk:** while you are still talking or typing, Handry already reads the names on the screen and, if needed, takes the window's picture, so it doesn't wait for them when your sentence ends. This happens on this Mac, spends nothing from your AI plan and is saved nowhere. For talk in the room that doesn't name it and is outside a conversation, no picture is prepared.
- Handry hears its own voice too, but doesn't take it for yours: it knows what it said. Headphones mix less than speakers.
- It tries to catch your speech over sound that never pauses too (an ad, music, a game); when that sound is not much quieter than your voice it can miss you, and headphones are the sure way then. If the microphone stream stalls, it restarts it by itself.

**Privacy:**
- The audio stays on this Mac: speech is turned into text by the Mac's own speech recognition, and the sound is never saved or sent. (If the Mac can't recognize the language on the device, the audio goes to Apple's servers, as with Dictation; Handry tells you so the first time.)
- The **text** of each sentence goes to the talker so it can decide whether it was meant for Handry: Claude Haiku, with your Claude subscription. What you type in the bar goes to it first too. The talker remembers the latest sentences in a short session (40 at most, then a new one starts); the session is not saved to disk. With the single mind on, only words that don't name Handry and fall outside a conversation go to Haiku; what you say to Handry and what you type goes to the single mind (Claude Sonnet). The single mind's session (what you said to it, the names read from the screen, what it did) is kept on this Mac in Claude Code's own session file (under `~/.claude/projects/`), so it can pick up where it left off.
- Speech that wasn't meant for Handry is not written anywhere by Handry: not to the chat, the log or a file. What was said to it goes into the chat, like what you type.
- Single words and speech the recognizer wasn't sure of never go to the model. Of the sentences that don't name it, at most 12 a minute go (`voice.mode.maxPerMinute`). With the TV on, that is up to 12 short model calls a minute, which counts against your Claude plan's usage limits.
- If you'd rather not use the talker at all, put `"talker": { "enabled": false }` in `~/.jevis/config.json`: the bar works directly as before, and in voice mode only sentences that start with its name are acted on.

## Quick commands

These work without Claude, right away (also without Jev).

| Area | Examples |
|---|---|
| Volume | `turn it down`, `turn it up a bit`, `set the volume to 40 percent`, `max volume` (100), `turn the volume all the way down` (0), `half volume`, `mute` |
| Brightness | `brightness up`, `make the screen a bit darker`, `brightness to 50%` (the Mac's own screen) |
| Music | `play Tarkan on Spotify`, `pause the music`, `next song`, `what's playing` |
| Apps | `open Notes`, `quit Safari`, `open Calculator`, `open settings` |
| Folders, files, projects | `open my Downloads folder`, `open the jev project`, `open Marketing in VS Code` |
| Settings | `open the Bluetooth settings`, `open the Wi-Fi settings` |
| Claude Code | `open a Claude session` (a new, empty Claude tab in VS Code; you can name the project), `show the Claude sessions`, `tell Claude in jev: run the tests`, `tell Claude: go on` |
| Instead of the keyboard | `copy`, `paste`, `cut`, `undo`, `undo twice`, `redo`, `select all`, `save`, `open spotlight`, `press enter`, `escape`, `press tab`, `down arrow`, `delete the last word` (in the front app) |
| Scrolling | `scroll down`, `scroll up a little`, `scroll down a lot`, `go to the bottom`, `go to the top`, `scroll the left list down`, `scroll the right panel up`, `page down`, `page up`, `half a page down`, `scroll down a page`. A page is about 85 % of the front window's height (800 pixels when the window isn't known). When a scroll moved nothing the bar says "Scrolled, but nothing moved (it may be at the end)" (not spoken). |
| Zoom | `zoom in`, `zoom out`, `zoom in a bit`, `zoom out a lot`, `zoom in 3 times`, `actual size`, `reset zoom`, `make the text bigger` (⌘= ⌘- ⌘0; `once more`, `a bit more` and `keep zooming in until I say stop` work; where the app in front has its own zoom commands, such as DaVinci Resolve, those run). `make the cursor bigger` is the cursor, `maximize the window` the window; vague ones like `make it bigger` go to Claude |
| Presets | `switch to hands-free mode`, `switch to everyday mode`, `switch to quiet work mode`, `switch to game mode` |
| Directions and games | `right`, `swipe left`, `right right down`, `go up`. If the app in front is a game, slides, a photo viewer or a video editor (or the page title says 2048, game, slides…), the arrow key is pressed; otherwise the page scrolls. `game mode on` makes every direction an arrow key in any app (`game mode off`). In voice mode, after one direction you can keep saying `right`, `down`, `once more` without "Handry" for 30 seconds; the result is not spoken. |
| Again | `once more`, `again`, `two more times`: the last plain command (volume, brightness, scrolling, a direction, a key, a desktop, a song) again. Sending, typing and pressing buttons are never repeated. |
| Until I say stop | `keep scrolling down until I say stop`, `keep going until I say stop` (the last command), `slowly …`, `fast …`, `every 2 seconds …`. Saying `stop` (also without the name) ends it; so do a new command, the app in front changing, ⌥Esc, 5 minutes or 500 repeats. Only plain, harmless commands repeat (scrolling, directions and arrow keys, volume, brightness); closing, deleting, pasting and saving never do. |
| Triggers | `whenever I say next press the right arrow`, `every time I say cut press cmd+k`: afterwards the word alone is enough (in voice mode without the name too). `list the triggers`, `remove the 'next' trigger`, `stop the triggers`. At most 8; plain commands only; cleared when Handry starts again. A risky button such as Send is still asked about each time. |
| Key shortcut | `press cmd+k`, `press command shift p` |
| A bit more | `a bit more`, `more`, `10 more`, `less`, `a lot more`: goes on with the volume or brightness change just made; after scrolling, `more` or `3 more` scrolls again. After a set level such as `full volume` the direction isn't known, so it does nothing and asks. |
| Watching the screen | `watch the screen`, `stop watching`, `look 60 times a minute`, `watch rate auto` |
| Silent mode | `turn on silent mode`, `answer out loud` |
| Show only | `show only`, `show me, don't do it`, `turn off show only mode`, `you can do it now` |
| Handry's pointer | `make the cursor bigger`, `make the cursor even bigger`, `make the cursor smaller`, `normal cursor` |
| Memory | `remember that meetings are on Tuesday`, `what do you remember`, `forget: meetings` (see Memory) |
| What is open | `which apps are open` |
| Desktops | `switch to the next desktop`, `go to desktop 2` |
| Windows and tabs | `open a new tab`, `close this tab`, `reload`, `go back`, `go forward`, `reopen closed tab`, `full screen`, `snap left`, `close the window` (the front one), `close all windows` (every window of the front app). `reload`, `go back`, `go forward`, `new tab` and tab switching are done at once only in an app where the key means that (browsers; in Finder back, forward and new tab; in Terminal new tab); in Mail, where ⌘R is Reply, or when the app in front isn't known, the sentence goes to Claude. Name the app (`open a new tab in Chrome`) and that app is checked instead |
| In your own browser | `open the 2048 game in Chrome`, `open Trendyol in Safari` (in the browser you name: a Google search or the site itself; a YouTube search only when you want to watch or listen) |
| Typing | `type: meeting notes` (where the cursor is in the front app; it doesn't press Enter). Text after a colon or in quotes is typed as it is; `type reply to Anna and send it` (no colon, no quotes) reads like a job, so it goes to Claude |
| Pressing | `click Save`, `press Export` (in the front app; risky buttons are still asked) |
| Sites and search | `open YouTube`, `go to github.com`, `search Google for Mac shortcuts`. A dotted name is a site only when it is a real web address (`github.com`, `claude.ai`, `example.com.tr`); `open report.pdf` and `open main.py` look for a file (endings that are both a domain and a file ending, such as `.py`, `.sh`, `.md`, `.zip`, `.app`, count as files; say `open the main.py site` for the site). A file that isn't found never opens a site: the sentence goes to Claude |
| Notes | `note: buy milk` |
| Calendar | `what's on my calendar today` |
| System | `turn on dark mode`, `lock the screen` |

**Several steps in one sentence:** `open Safari and then type: weather`, `open Calculator and press 7`. The steps run one after the other and each one is checked; if one doesn't work, nothing done is redone and Claude takes over the rest. If a step needs thinking ("…and summarize the top 5 stories"), Claude does all of it.

**The line in the bar:** under every task it says which way it went and how long it took from the end of your words: `Fast path · 0.2 s`, `Fast path (Jev) · 0.6 s`, `Fast path · 2 steps · 1.1 s`, `Claude (Sonnet 5.5) · 6.2 s`, `Talker (Haiku 4.5) · 0.7 s`, `Single mind (Sonnet 5.5) · 1.8 s`. If something is slow, you can tell.

Tasks that need a date and time, like `remind me tomorrow at 10: meeting` or `add a call on Friday at 3`, go to Claude.

### Video editing and app profiles

While certain apps are in front, short commands turn into that app's shortcut and are done at once, without a model. For DaVinci Resolve (a draft: Resolve was not installed on the Mac Handry was written on, so it has not been checked in the real program):

| Say | What happens |
|---|---|
| `play` / `stop` | plays / stops |
| `cut`, `cut here` | cuts at the playhead |
| `one frame forward`, `3 frames back`, `one second back` | steps by frames or seconds |
| `delete`, `ripple delete`, `undo` | deletes the selected clip, undoes |
| `go to 12 seconds`, `cut at 12 seconds` | jumps to that time (and cuts) |
| `mark in`, `mark out`, `add marker` | marks |
| `color page`, `edit page`, `save` | switches page, saves |

- **Instant words:** in voice mode `stop`, `play`, `cut`, `cut here` and `undo` act the moment they are heard, without waiting for the sentence to end; you don't need to say the name. With `cut here` the video is taken back to the moment you started speaking and cut there (3 seconds at most; frames per second default 25, change it by saying `30 fps`).
- **Editing window:** for 60 seconds after an editing command the other commands (`delete`, `one frame forward`…) also work without the name; after a long silence say `Handry, delete`. That way a "delete" from someone in the room doesn't delete a clip.
- **Who is "stop" for?** If Handry is speaking it quiets Handry; typed or said with the name while Handry is doing a job it stops the job; otherwise, with the editor in front, it stops the video.
- Jumping by time assumes the timeline starts at 01:00:00:00 (Resolve's default).
- Things that need looking ("delete that clip", "remove this transition") go to the single mind with the window's picture; those take a few seconds.
- You can put your own profile as JSON under `~/.jevis/profiles/`. `node cli.js profile list`, `profile show davinci-resolve`, and with the program open `profile check davinci-resolve`: it reads the menus and shows whether each command really exists and its shortcut. There are small profiles for QuickTime Player and IINA too.

### How Handry knows your Mac

When it starts and every few hours, Handry looks at: the installed apps (with the names the Mac shows), the System Settings panes, your home folder and the first two levels of Desktop, Documents and Downloads, the projects you open in VS Code and Claude Code, the files you used lately, your Chrome bookmarks and the sites most opened in Handry's Chrome. It writes them to `~/.jevis/computer.json`; nothing is sent anywhere and no permission is asked (protected folders are looked at through Spotlight). App and project names also go to speech recognition, so "Claude session" isn't written as "iCloud".

- To see what it knows: `node cli.js computer`; to try a name: `node cli.js computer find "downloads"`.
- To make it forget: `node cli.js computer forget` (it learns again at the next start). To turn it off: `~/.jevis/config.json` › `"computer": { "enabled": false }`; to leave Chrome out: `"browser": false`.
- What it learned from tasks Claude did once is in the recipe panel of the big window, and can be deleted there. Tasks with money, sending, deleting, a password or a step you had to approve are never learned by themselves.

## Getting work done on the web

Handry uses its own Chrome window. You sign in to a site once by hand and the login stays.

- **Filling in forms:** `fill in this form with: …`
- **Reading:** `sum up this page`, `list the prices in this table`
- **Downloads and uploads:** `download the invoice and put it in my Projects folder`, `upload this file to the form`
- **Waiting:** `continue when this text appears`
- **Checking logins first:** `check that I'm signed in to App Store Connect and Firebase`: before starting, it tells you which sites you need to sign in to.
- **Tabs and windows:** `open this in a separate window`, `list the open tabs`
- **Saving a value:** `save this API key to the Keychain`: it saves a key or ID shown on the page directly.
- **Human-like use:** If a site notices automation, the mouse moves slowly along a curve and text is typed letter by letter. It is off by default because it is slower. You can also turn it on with `use this site like a human`.
- **Site notes:** When a hidden setting turns up on a site, a note is left, and it comes back when you return to that site.

Buttons it sees as risky, like save, send, publish, delete or pay, get a question first.

### App Store Connect

This is the job Handry was started for: pricing, the age rating questionnaire, the privacy questionnaire, descriptions and screenshots. Say `fill in my app's App Store details`; it asks for what's missing and works through section by section. It presses **Submit for Review** only when you explicitly ask.

## Using Mac apps

In Spotify, Slack, VS Code, Notes, Finder and most other apps it uses buttons and menus by name. It can also drag and drop: move a file onto a folder, pull a slider, select several icons with a frame; before dropping onto the Trash or into another app it asks.

While Handry is in use (voice mode on, the bar used in the last two minutes, or a job running) it reads the names of the front window's buttons and fields in the background and keeps them ready, so Claude starts a job without first spending time looking at the screen. What is read is not written to disk, the contents of password fields are never read, and nothing is read while Handry isn't being used. To turn it off: setting `screen.enabled: false`.

### Watch the Screen mode

With Menu › **Watch the Screen**, Handry looks at the screen all the time, also while you aren't using it, so when you say something it already knows the screen. You pick how often it looks: 180, 120, 60, 30, 15, 10, 5, 2 or 1 times a minute. In **Auto** Handry sets the rate: 120 a minute while a job runs and while you are talking to it, 60 when the window changes, 10 on a quiet screen, 5 and then 2 when the screen hasn't changed for a while. Claude can also raise the rate for a while for a hard task. By voice: `watch the screen`, `stop watching`, `look 60 times a minute`, `watch rate auto`.

While it is on, the last screenshot is kept ready too, for apps with no list of buttons (games, canvases): at most 30 a minute, `~/.jevis/screen/latest.jpg`, always the same file written over, deleted when the mode is turned off. The menu bar shows 👁, and ⌥Esc turns it off. High rates (120, 180) use more battery and CPU.

- `open a new document in TextEdit and write: …`
- `find the "shopping" note in Notes`
- `open my liked songs in Spotify`
- `play my jazz playlist in Music`
- `list my reminders`

In apps that draw everything themselves, such as games, it looks at a screenshot.

## Windows and desktops

- `put Safari on the left and Notes on the right`
- `make this window full size`, `center it`, `minimize it`, `bring it back`
- `put Safari, Notes and Slack side by side`: three or more windows are laid out in a grid
- `go to the desktop on the right`, `go to desktop 3`
- `go to the window of this project`: it finds it even on another desktop or display

## Files

- `find the last PDF in Downloads`, `what's in this folder`
- `move these files to a folder called Invoices`
- `select all the files on the desktop`, `select the folders in this folder` (selects them in Finder)
- `which files did I change last`, `open this file`
- `copy this file to Backups`, `rename it Invoice 2026`
- `move this file to the Trash`, `undo that`

The rules protect you: nothing is deleted for good (it goes to the Trash), nothing is overwritten, it works only in your home folder, it stays out of system and hidden folders, and bigger changes ask first. **Activity** in the main window also has an **Undo the last file change** button.

## Ask "where?" and it shows you

For questions like `where is the dark mode setting` or `how do I log out of this site`, it draws on your screen without clicking anything: an arrow, a circle, an underline, a box and a short label. Several steps come one after another. The drawing goes as soon as you click or type. While a risky step waits for your OK, the button it is about is circled too.

**Ask "do you see it?" and it draws:** for questions like `there is Uncategorized on the left, do you see it`, `where is Library`, `which one is Save`, when that thing is on the screen by name it circles it instead of saying "yes".

**The answer on the screen, next to what you asked about:** for questions like `what is this`, `what does that button do`, `what does it say here`, it writes the answer in a dark box beside that thing (a thin line runs from the box to it). It goes when you click or type; a longer answer stays longer.

**Silent mode:** with Settings › Sound › **Silent Mode**, or `turn on silent mode`, Handry doesn't speak: everything it would say is written in a box at the top of the screen, under the notch. `answer out loud` makes it speak again. (`mute` is something else: it turns the Mac's sound off.)

### Stop when I touch it: if you take the mouse or keyboard, Handry lets go

While Handry is really using the mouse or the keyboard (typing, dragging, clicking, a "keep going until I say stop" loop) and you touch the mouse or the keyboard, it stops at once and says so: the text it was typing is cut off, held keys and the mouse button are let go, and it tells you "you used the mouse, so I stopped". Settings › General › **Stop when I touch it** turns it off (on by default). A small bump doesn't count: moving the mouse less than 12 pixels doesn't stop anything; a click, a scroll, more movement or a key press does. ⌥Esc is the emergency stop and is handled on its own; typing or clicking in Handry's own windows and its confirmation card doesn't count (typing a command into Handry's bar stops nothing).

Nothing stays locked afterwards: before Handry's AI does its next mouse or keyboard job it waits until you have been still for 1.5 seconds (at most 10), then goes on with a note, "the user used the mouse, look at the screen again"; if you keep using it, it does nothing and briefly says "I stopped while you were using it". Your own commands ("turn the volume down", "copy") are never held back, and reading, looking and screenshots don't wait either. Listening happens only while Handry is using input; what you type, which key you press or where you click is never kept, only that you touched and when. No extra permission is needed; without the app's Accessibility permission the feature is quietly off (`node cli.js doctor` says so).

### Work in the background while I work (a second mouse)

With it on, Handry can do a job in an app behind your window: it doesn't take your mouse, keyboard or window, and a second, purple pointer shows where it is working (also while it types or uses a shortcut). If another window covers that spot, the purple pointer isn't drawn; the job still gets done. Putting the windows side by side is the easiest way to use it. Some steps (opening menus, for example) can't be done from behind, and then it asks before bringing the app forward. If you go into that app yourself, Handry stops and says so.

While it is on, Handry **never moves your mouse**, even when the app is in front: it clicks and scrolls with the second one. If a step only works with the real mouse (dragging, a game that ignores the second one), a card asks first: "May it use your mouse?" Say yes and it does the step, puts your pointer back where it was and doesn't ask again for that app for 10 minutes; say no and it leaves that step. This is asked even with Do It Without Asking on. It works the same with two displays.

Turn it on in **Settings › General › Work in the background while I work**; it is off at first. It is new: some apps and games may not accept clicks while they are behind.

### Show-only mode: Handry shows, you do

To learn how to do something yourself, or to keep Handry's hands off your computer: say `show only` or `show me, don't do it` (or Menu › Mode › **Show Only**). While it is on, 👆 shows in the menu bar. Handry looks, reads, draws on the screen, waits and asks, but presses, types, scrolls, opens, closes, sends, moves, deletes, plays, schedules and changes no settings. This is in code, not in the prompt: every Handry tool and the fast path check the rule first, and a tool that isn't on the list (a new one) is refused too.

If you ask for something like `open Safari`, it shows how in **small steps**: one at a time, the current step marked on the screen with its number (e.g. "1. Click the Safari icon in the Dock"), then it watches the screen and waits until you've done it, then shows the next one; at the end it says in one short sentence that it's finished. When the next place doesn't exist yet (a window that will open, a menu) it draws only the step in front of you. When everything is already on the screen it may show several numbered steps at once.

Still working while it is on: reading ("which apps are open", "what's playing", calendar and reminders lists, searching memory), Handry's own modes (silent mode, watch the screen, pointer, game mode), stopping and hushing, and cancelling. Not working: changing the volume or brightness, opening an app, pressing keys, replaying recipes, app profiles ("cut", "stop"), instant words, triggers, the "until I say stop" loop, scheduled power actions and commands, and the watcher's click, key and photo. A job that is already running stops at its next action when the mode is switched on.

To leave: `you can do it now`, `turn off show only mode`. The mode survives a restart (like silent mode).

### Labels that stay and follow

You can ask for a name or a score to stay on something that moves: `write Berat above the person on the left`, `keep the score above our heads`, `write "waiting" above this window`. The label stays until it is removed (clicking or typing doesn't clear it), follows the face, the thing you pointed at or the button, and can be updated later ("Berat 2"). `remove the labels` or `⌥ Esc` clears them; a label also goes when its window closes, when its target isn't found for 20 seconds, or after 30 minutes; at most 12 at a time.

To follow, Handry watches that window's picture on the screen, not the camera (with the Screen Recording permission, only while a following label exists); the screen-recording sign may show in the menu bar meanwhile. There is no face recognition: only where a face is; the name comes from you; no picture is kept.

### The watcher: "watch, and when it happens, do"

Handry can watch a window for you and act when something happens: `we'll play rock paper scissors, keep watching, keep the score above our heads, take a photo when someone wins`, `tell me when the download is done`, `say when the video ends`, `tell me when the render finishes`. When the window changes (and at least every 20 seconds) a small, fast model (Haiku) looks at a small picture of that window; if something happened it says so, updates a label, or saves the picture of that moment as a photo (`~/Pictures/Handry`). Handry keeps the score. One look takes about 1–2 seconds.

- To stop: `stop watching`, `never mind`, STOP or `⌥ Esc`. It also ends by itself: after 10 minutes (up to 60 if you ask), when its window closes, when the thing it waited for happened.
- How closely it looks is set in **Settings › Screen › "Watch this" jobs**. **Saver** (the default): one picture once the screen settles; enough for a download, a score or a message. **Fast:** it doesn't wait for that and looks at up to four pictures of the last seconds together, for moments of a second or two (a gesture, a goal, a message that comes and goes). On a picture that never stops moving it uses about 1.5–3.5 times as much as Saver (an estimate). **Off:** no watching jobs, and a running one ends.
- When it watches a game, say the rules too ("rock beats scissors…"): the model that looks is small and names the winner more reliably when it knows them. It can still be wrong.
- At most 3 watchers at a time. Clicks and keys happen only if you clearly asked for them; a watcher never presses things like send, delete or pay.
- The pictures go to Claude like screenshots do; nothing but photos is written to disk. Password managers and Keychain are not watched.
- It shows in Settings › AI › Usage as the "eye" row.

### Ask the eye: games and repeated work

When it plays a game or does work that means looking at the same kind of thing again and again (2048, a score, a progress bar), Handry can ask a small model (Haiku) "what is on the board", "what is the score" instead of giving the big model a screenshot every step; the answer comes back as short text. The work gets a little slower (about 1 second a step) but long jobs use far fewer tokens and a long game doesn't run out. Claude decides when to ask; to find where to click it still takes its own screenshot. On a chess board it can misread piece colours, so it isn't used alone there. Setting to turn it off: `eye.enabled: false`.

## The pen: you draw, Claude looks

Circle or underline something and ask "what is this?" or "do I click here?". Claude looks at what you drew and what is under it, and answers.

1. Turn the pen on: `⌥ ⇧ P`, the pen on the left of the island at the notch, menu › **Pen**, or ✏️ in the bar.
2. Draw with the mouse or trackpad. Your lines are lime; Handry's own drawings never use that color. `⌘ Z` takes the last line back, **Clear** at the top takes them all.
3. Leave with `Esc` or **Done**. The bar opens with "✏️ Drawing attached": type your question or say it with `⌥ ⇧ Space`. The question goes with the drawing.
4. To ask an open Claude session in VS Code instead of Handry, click "or send to: → session name" in the bar.

- The lines stay on the screen until you clear them or start a new drawing. The ✕ on the tag clears the drawing.
- With the pen off, the lines don't get in the way: the mouse works as usual.
- It works on two displays too.
- The pen doesn't come on while a question card is open.
- Screenshots are taken only when Claude looks at the drawing, and stay in `~/.jevis/marks`.

> If you opened Claude Code with Handry before this update, the tool that looks at drawings isn't in that session yet. Type `/mcp` there and reconnect handry, or start a new session. A question sent from the bar works either way: the message carries a summary of the drawing and where its pictures are.

## Timers and watches

They keep running after the chat is over; Handry checks by itself.

- `remind me in 10 minutes to turn off the oven`
- `lock the screen at 3 pm`
- `tell me when "done" shows up in that window`
- `shut down the Mac when the Claude tasks are done`: it counts down first, and you can cancel

They are all in the ⏰ list in the main window and in the menu bar, where you can cancel them.

## Recipes and learning

- **Learning by itself:** After Claude does a task, Handry tries to do it without Claude next time, with new details.
- **Recipes:** Save a task and repeat it with one click. It can hold variables: `set the App Store price to {price}`.
- **Saving:** When Claude finishes a task, a **Save as a recipe** button appears in the chat.
- Recipes are in a panel in the main window. They don't use Claude; if a step gets stuck, Claude picks up where it stopped.

## Memory: Handry knows you

Handry keeps lasting things about you on this Mac, in `~/.jevis/memory`; they go nowhere else. Every conversation starts knowing them.

- **You tell it:** `remember that perfume-mobil is client work, written in Flutter`.
- **It notices:** when you talk about yourself ("I usually work at night", "I like short answers") it makes a note. The action log shows it as "noted by the talker".
- **You ask:** `what do you remember`, `which was my most important project`, `what did we talk about yesterday`. Earlier talk is searched in the last 100 chats; when it finds nothing it says so and doesn't make it up.
- **You make it forget:** `forget: perfume`, `forget everything`. What was forgotten stays in `removed.json`, so a mistake can be put back.
- **No passwords or codes:** those live in the Keychain.
- Speech that wasn't meant for Handry (the room, in voice mode) is not written to the memory or anywhere else.

The same memory is open from Claude Code through Handry's tools: `memory_save`, `memory_search`, `memory_list`, `memory_forget`.

## Chats

Each chat has its own Claude session, so it follows things like `this one` or `try again`. The bar, your voice and the main window all write to the same chat.

- When the topic changes, say `new chat` or click **New chat** in the main window. After 2 quiet hours a new one starts by itself.
- Older chats are in the **Chats** list in the main window.

## The hand and the island

- **Hand:** A small hand walking on its fingers moves along the Dock and the tops of your windows and shows what Handry is doing. In Settings › Screen you can hide it, change its size, or pick the fox instead.
- **Island:** It sits at the top of the screen beside the notch. It opens out to both sides while working, and a click opens the bar. In Settings › Screen you choose whether it always shows, shows only while working, or never shows.
- **Handry's pointer:** While Handry itself uses the mouse (clicking, dragging) the cursor turns into Handry's own purple pointer, and a purple ring ripples on each click; when it is done your own cursor is back. While Handry works with the keyboard or without the mouse, the cursor stays yours. Settings › Screen › Handry pointer: Off, While Handry uses the mouse (the default) or Always; size Medium, Large, Very large. By voice: `make the cursor bigger`, `normal cursor`. ⌥Esc and quitting Handry bring your cursor back at once.

## Logins and passwords

- **Passwords stay in the Keychain:** Handry's code types a saved password into the field; it isn't sent to the AI. Each password only works on the sites you allow.
- **New accounts:** When you sign up, Handry makes a strong password, types it and saves it to the Keychain.
- **Two-step codes:** Authenticator (TOTP) codes come from the Keychain. Codes sent by SMS or to Gmail are read after asking you each time.
- **Sites that refuse automation (like Google):** Handry opens Chrome with nothing attached, you sign in by hand, and the login stays. When a login or a check is needed it calls you with a sound, a notification and the bar, sends an iMessage after a minute, and waits.
- **Saving a password:** This needs the terminal for now. The command below asks for the password twice and doesn't show it. Then say `sign in to GitHub with the github password`. An authenticator key is saved with the same command (under a name like `github-2fa`). You don't have to save passwords: you can also sign in to sites by hand, and the login stays.

```bash
/Applications/Handry.app/Contents/Helpers/node /Applications/Handry.app/Contents/Resources/handry/cli.js secret add github --site=github.com
```

> Reading SMS and Gmail codes has only been tried in a test setup so far. Check the result the first time you use it.

## From your phone (experimental)

This needs Full Disk Access and iMessage. It hasn't been tried much on real phones yet.

- **Commands:** Text yourself `Handry, turn the volume down` by iMessage; it does it and texts back. `Handry, show the screen` sends a screenshot.
- **Approvals:** If a question on the Mac gets no answer for 20 seconds, a message with a code comes to your phone. Reply with the code to approve, or "no" to cancel.
- **Sending to your phone:** At the Mac, say `send the screen to my phone` and a screenshot comes to your own address. It is never sent to anyone else.
- Only your own conversation counts, and only new messages that start with the name.

## Use it from Claude (MCP)

You connect Handry's own AI on the Setup page; this section isn't about that. It is for the other direction: Claude using Handry's hands while you chat in the Claude app or Claude Code. MCP is the name of the way tools connect to Claude.

Once connected, you can tell Claude `use Handry to set the volume to 30 percent` or `use Handry to fill in this form`. The question cards, `⌥ Esc` and the Activity log work the same. Keep Handry open for drawing on the screen, the island and the hand.

**The easy way: Settings › Permissions and connections.** Open Settings in the big window; the "Connections" section shows Claude Code, the Claude app, ChatGPT / Codex, Gemini CLI, Antigravity and Cursor with their state (Connected / Not connected / Not installed) and **Connect** / **Remove** buttons. Connect adds only Handry's own entry to that app's settings file (the file as it was is kept once as `.handry-backup`); Remove deletes only that entry. For any other app, "copy the setting" gives the ready text. After connecting, restart that app and give it the macOS Accessibility permission. In the terminal: `node cli.js connect list`. The manual ways below work too.

### The Claude app

1. In the menu bar at the very top of the screen, choose **Claude › Settings… › Developer › Edit Config** (not the settings inside the Claude window).
2. Open the `claude_desktop_config.json` file in TextEdit.
3. If the file is empty or only holds `{}`, paste the text below. If it holds other settings, keep them: add the `"handry"` part inside `mcpServers`, and add `mcpServers` if it isn't there.
4. Save, quit Claude with **⌘ Q** and open it again.
5. In **System Settings › Privacy & Security › Accessibility**, turn on **Claude**. If it will use screenshots too, turn it on under **Screen Recording** as well.

```json
{
  "mcpServers": {
    "handry": {
      "command": "/Applications/Handry.app/Contents/Helpers/node",
      "args": ["/Applications/Handry.app/Contents/Resources/handry/mcp/server.js"]
    }
  }
}
```

To see that it connected, look in the message box under **+** › **Connectors › Manage connectors**; `handry` should be listed.

> Why does Claude need its own permission? macOS asks about the app that starts Handry's tools. Claude starts them here, so the permission you gave Handry doesn't count.

### Claude Code

Run these in the terminal. The second one should say `✔ Connected`. Handry is then on in all your projects.

```bash
claude mcp add --scope user handry -- /Applications/Handry.app/Contents/Helpers/node /Applications/Handry.app/Contents/Resources/handry/mcp/server.js
claude mcp get handry
```

Give the Accessibility permission to the app you run Claude Code in: Terminal or Visual Studio Code.

If Handry isn't in `/Applications` (it may be in the Applications folder in your home folder), change the paths to match, in both methods.

## Safety: what Handry won't do

- **It asks when a step looks risky.** For sending, publishing, deleting, paying or changing prices, a card opens at the top of the screen. If you say no, it stops and doesn't look for another way. Only your click answers the card, and Handry's hands don't touch the screen while it is open.
- **"Always on this site":** You can choose this for a button that keeps being flagged. Money, orders, deleting and anything that goes out to other people (send, publish, share, invite) are never remembered.
- **AI or rules judge the risk,** so they can miss something. Watch the screen on important tasks; `⌥ Esc` always stops it.
- **Text on a page isn't a command.** Text on a site that tries to direct the assistant is hidden.
- **Nothing else can press the approval card.** "Yes" and "Always on this site" only work for a real mouse click or key press; a click or an accessibility press sent by another program or AI agent doesn't approve (the card stays open and says "press with the mouse or keyboard"). Anything may press "No". If VoiceOver or Switch Control is running, their presses are accepted. Voice Control and remote screen sharing aren't recognised: press with the mouse or keyboard there, or approve from your phone. Clicks in the first quarter second after the card appears are ignored. After you approve, if the screen changed (another window, another button), Handry doesn't press and tells the model to read again.
- **Text from the screen and from files isn't a command.** Text that comes from windows, the words read from a picture, files, site notes and memory goes to the model in a block marked as data; a line in it that orders an AI around gets a warning in front (it is not removed). A model can't save something that reads like an order into memory or a site note (what you say yourself is saved), and can't draw text on the screen that asks you for a password, a code or a card number or tells you to run a terminal command.
- **A brake for stuck jobs.** If the model keeps repeating a click, a key or a wait and nothing on the screen changes, Handry tells it after the third time to stop and look again, refuses the same action the fourth time, and after the sixth stops the job and tells you in one short line what it got stuck on. Scrolling, arrow keys, games, volume, music, files and your own spoken commands are never braked. `⌥ Esc` still stops everything at once. Settings: `brake` in the config; `JEVIS_BRAKE=off` switches it off for one run.
- **Everything is logged:** who did what, the result, and whether you were asked. See it under **Activity** in the main window. Passwords never go in the log.

## Settings

| Where | What |
|---|---|
| Menu › Mode | Ready-made settings in one choice: **Everyday** (listens only when called), **Hands-free** (always listening, watches the screen, spoken answers), **Quiet Work** (the same, answers written on screen), **Game** (always listening, written answers, directions press arrow keys). Change a switch by hand and it reads "Custom". No mode ever turns on Don't Ask. Show Only and Don't Ask are in this menu too. |
| Menu › Voice Mode (Always Listening) | Listens all the time; 🎙 in the menu bar while it is on |
| Menu › Watch the Screen | On / off; how often is in Settings › Screen |
| Menu › Work in the Background While I Work | Does its job in an app behind yours, without taking your mouse, keyboard or window |
| Menu › Stop When I Touch It | Lets go when you touch the mouse or keyboard while Handry is using them |
| Menu › Silent Mode | Doesn't speak; writes its answers on the screen |
| Menu › "Watch This" Jobs | Off / Saver / Fast |
| Menu › Pen | Draw on the screen and ask (`⌥ ⇧ P`) |
| Menu › Settings… | Every switch, in six tabs (below). Most have a small drawing beside them: rest the mouse on the row and it moves, showing what the switch does (the black pointer is you, the purple one is Handry) |
| Menu › Help | The guide, Setup, Permissions, checking for updates, restarting the server |
| Settings › General | Mode cards, Stop when I touch it, Work in the background while I work, Show Only, language, start at login, updates |
| Settings › Sound | Always listen, "Hey Handry", show the bar while listening, Silent Mode, Handry's voice |
| Settings › Screen | Watch the screen and how often, "Watch this" jobs (Off / Saver / Fast), Handry's pointer, the island at the notch, the hand or fox that walks on the screen |
| Settings › AI | Which AI does the tasks, the Setup page, model, usage |
| Settings › Permissions and connections | macOS permissions; letting Claude and ChatGPT use Handry (MCP); status |
| Settings › Advanced | Fast path, thinking, the Jev key, restarting the server, opening in the browser |
| "free" / "uses your plan" | Next to a switch in Settings: whether leaving it on spends your AI plan |

### A Gemini voice (optional)

Handry speaks with your Mac's voice. If you like, it can speak with one of Google's Gemini voices instead:

1. Get a free API key at **Google AI Studio** (aistudio.google.com › Get API key). It starts with `AIza…`.
2. In Handry: **Settings › Sound**, paste the key and press **Save key**. It goes into your Mac's Keychain; Handry only ever shows `Saved ••••1234`. **Remove key** deletes it (and Handry goes back to the Mac's voice).
3. Choose **Gemini**, pick a voice (Kore is the default; Puck, Charon, Zephyr, Aoede…) and a model, and press **Try it**.

Privacy: with Gemini, the text Handry says is sent to Google to be turned into sound. What you say is not sent there; the key is never written to a file or a log.

Limits: Google's free tier allows only a handful of requests in a short time. When Google answers "quota exceeded", is slow (no sound in 4 seconds) or anything else goes wrong, that sentence and the rest are spoken in the Mac's voice, and Handry tries Gemini again after a minute. While one sentence plays, the next one is already being fetched; short ones ("Done.") are kept in memory.

In the terminal: `node cli.js voice` (show), `node cli.js voice engine gemini|mac`, `node cli.js voice voice Puck`, `node cli.js voice model gemini-3.8-flash-lite-tts`, `node cli.js voice key` (paste it; never on the command line), `node cli.js voice key remove`.

## Troubleshooting

### System Settings shows a permission on, but Handry says it isn't allowed

- **If the row says "Restart",** click it. macOS applies some permissions (Screen Recording above all) only when the app reopens.
- **If the row says "Reset Entry",** click it. The entry in System Settings belongs to an old copy of Handry. Reset it, then allow it again.
- If neither shows, quit Handry, open it again and click **Allow**.

### The app froze, or a row says "Waiting for an answer"

If a permission row says "Waiting for an answer…", that app (Spotify, for example) isn't responding right now. Handry keeps waiting and you can keep using it. Quitting and reopening that app usually fixes it.

If it really freezes: quit Handry with `⌘ ⌥ Esc` and open it again. After opening it again, choose Menu › Help › **Copy Problem Report** and send it to me on LinkedIn: it says where it froze.

### "The server didn't start"

When Handry can't open, its window says why. Click **Try Again**, or choose Menu › Help › **Restart Server**.

If that doesn't help, click **Copy Report** (or Menu › Help › **Copy Problem Report**) and send it to me. It holds versions, the steps of the launch and the error logs; none of your conversations or keys.

### It doesn't hear "Hey Handry"

Check the Microphone and Speech Recognition permissions; every voice command needs both. With those in place, "Hey Fox" is more reliable, and push-to-talk with `⌥ ⇧ Space` needs no wake word.

### In voice mode it doesn't answer, or talks for no reason

- Start the sentence with "Handry"; it is careful with sentences that don't name it.
- If it "didn't hear you", look at `~/.jevis/listener.json` (written every 5 seconds while voice mode is on; numbers only, never words): if `phrasesBegun` doesn't grow, the microphone can't tell your speech apart (background sound, a far microphone); if `buffersInLast5s` is 0, no sound is coming from the microphone; if `phrasesDelivered` grows but there is no answer, the sentence arrived and Handry decided it wasn't meant for it. When voice mode goes off the last numbers stay in `~/.jevis/listener-last.json`. Which way each sentence went is also written to `~/.jevis/talk/<day>.jsonl` (again numbers only: ignored or not, which path, how many ms, during a job or not; never the words, kept 14 days).
- If its own voice from the speakers gets mixed in, use headphones or turn the volume down a little.
- If it did something you didn't want: `⌥ Esc` stops everything and turns voice mode off too.
- If the bar says "Couldn't reach the talker", check that Claude is signed in (Settings › Permissions and connections › Status); meanwhile Handry does things directly, as before.

### Status says "Speech recognition (whisper): not installed"

That's fine. Voice commands work with Apple's recognizer. whisper is optional and hears names like Handry better. The mic button in the main window only shows when whisper is installed; `⌥ ⇧ Space` works either way.

### My AI doesn't connect

Look at Menu › Help › **Setup…**. When an install failed the row says why; click **Try again**. If you closed the sign-in window, click **Open it again**. When the AI you picked isn't signed in, Handry gives the task to another connected one and says so; with none connected, simple commands still work.

### Handry doesn't show up in the Claude app or Claude Code

- Quit Claude completely with **⌘ Q** and open it again.
- The settings file may be missing a comma or a quote. Check that the paths match where Handry is.
- This log says what happened: `~/Library/Logs/Claude/mcp-server-handry.log`. In Claude Code, run `claude mcp get handry`.
- If it says there's no Accessibility permission, give it to Claude, Terminal or Visual Studio Code, not to Handry.

### Handry did something wrong

Press `⌥ Esc` to stop it. File changes can be taken back with `undo that`. The Activity list shows what happened.

## Common questions

**Does it cost money?** Handry is free. Bigger tasks need a Claude subscription.

**Where does my data go?** Logs, settings and what it learned stay on your Mac in `~/.jevis`. For bigger tasks the request and what it reads from pages go to Claude. If you use a Jev key, page details also go to Jev for picking buttons.

**Does Handry download things by itself?** No. Once a day it looks at two small files (the newest version number and its signature) and, if there is a newer one, only tells you; downloading and installing is your decision. Turn it off in Settings › General › Updates.

**What is Jev?** A small model that decides quickly: which of these 300 buttons is "Save", is this click risky? Without a key Handry makes the same calls with words and rules, and asks a little more often.

**Where do I put a Jev key?** Get a key from [TypeSafe](https://typesafe.ai), open **Settings › Advanced › Jev**, paste it and press **Save key**, then **Test** (it says: works / the key was not accepted / Jev didn't answer). It works at once, no restart. Handry only ever shows `••••1234`; the key is kept on your Mac in `~/.jevis/.env`. **Remove key** goes back to working without Jev. From the terminal instead: `node cli.js jev key` (paste it; never put it on the command line), `node cli.js jev test`.

**Can I sell it?** You can use it and tinker with it, but not sell it. License: PolyForm Shield 1.0.0.

**Does it run on Windows?** No, Mac only.

## For developers

### Installing from source

The source repository is private for now; this is for people who have access to it.

You need Node.js 20+, Google Chrome and the Xcode Command Line Tools.

```bash
git clone https://github.com/purplefox21/handry.git
cd handry
npm install
node cli.js doctor
node cli.js app install
node cli.js app open
```

Without an Apple certificate, macOS treats each new build of a source copy as a new app and asks for its permissions again. Don't rebuild it needlessly.

To connect a source copy to Claude Code (for the downloaded app, see [Use it from Claude](#use-it-from-claude-mcp)):

```bash
claude mcp add --scope user handry -- node "$(pwd)/mcp/server.js"
```

Optional whisper, to hear names better in voice commands: `brew install whisper-cpp` and a model. `node cli.js doctor` says what is missing.

### Giving Claude Code work

- `have Claude run the tests in jev`: Handry opens a visible Claude tab in that project's VS Code window and starts the task. Nothing runs hidden in the background.
- `write "go on" to the Claude session in jev`: It writes to an open session.
- `what did we do in jev`: It sums up recent work and Claude sessions.
- When a session finishes or waits for an answer, it tells you on the bar and by iMessage.
- The first time, VS Code asks whether the Claude extension may open a link. That's your call: Handry circles the **Open** button and waits, and takes its request back after 2 minutes without an answer.

### Claude Code from your phone

Run `claude remote-control` in this folder and talk to that session from the Claude app. The session uses Handry's tools.

### Terminal

```bash
node cli.js do "play lo-fi on Spotify"
node cli.js read
node cli.js desk read --app=Notes
node cli.js stop
node cli.js secret add github --site=github.com
node cli.js doctor
node cli.js app package
node appstore/privacy-scan.js <code-folder>   # a draft for the App Store privacy questionnaire
```

The brain can be swapped: Claude Code, Codex, the Claude API, OpenAI-compatible APIs, Ollama.

---

Handry · Berat Olekli ([purplefox](https://github.com/purplefox21)) · [handry.purpfox.studio](https://handry.purpfox.studio) · [LinkedIn](https://www.linkedin.com/in/berat-olekli/)
