# What Claude fixed in v1.0.25 – v1.0.27 (and why)

Written for the next agent working on this repo (Freebuff). Each section gives the
symptom, the real cause, how it was proven, the fix, and the files involved.
The most useful part is the lessons at the end.

---

## 1. Headphones (PFL / cue) silent on the Numark Mixtrack Go

### Symptom
PFL on a deck sent nothing to the Go's headphone jack. 15+ hours of changes to the
cue routing in `js/engine.js` never fixed it.

### Root cause: not in the app's routing at all
The app's routing was already right: PFL → `cueBus` → channels 3-4 of a 4-channel
AudioContext, master on 1-2. The audio never got to channels 3-4 because of two
layers *below* the page:

1. **Windows endpoint layout.** The Go shows in Windows as one endpoint, "Speakers",
   4 channels, with channel mask **0xF = FL | FR | FC | LFE (3.1)**. You can read this in
   `tdj-log.txt` (the launcher reads `PKEY_AudioEngine_DeviceFormat` from the registry).
2. **Chrome's channel mixer.** In Chromium, `renderer_webaudiodevice_impl.cc` gives
   the Web Audio output `GuessChannelLayout(channels)`, and for 4 channels that is
   **QUAD** (FL FR BL BR). On a 3.1 endpoint, Chrome remixes QUAD into 3.1: the
   rear pair (our channels 3-4) is folded into front L/R, and nothing goes to FC/LFE.
   So the headphone channels got silence, and the cue leaked into the main pair.

The one discrete-layout override in that file only applies when more channels are
asked for than the hardware has. `maxChannelCount` is 4, so it can't be used.
**No setting inside the page can put audio on channels 3-4 of this card.**

### What was tried and failed (don't repeat it)
- v1.0.25 tried to switch the endpoint to Quadraphonic (0x33) with
  `IPolicyConfig::SetDeviceFormat` (`tools/set-endpoint-quad.ps1`). Windows refused:
  `hr=0x88890008` = **AUDCLNT_E_UNSUPPORTED_FORMAT**. The Go's driver only accepts
  0xF. The script is still in the package, but it can't succeed on this card. Its
  `FAILED` line in the log is expected and harmless.

### Fix (v1.0.26): the cue bridge, which goes around Chrome
The cue bus is streamed out of the page to a small native helper that writes it
**directly into channels 3-4 of the Go, in the endpoint's own mix format** (4 ch,
float32, mask 0xF). The stream format matches the mix format exactly, so Windows
does no remixing.

Data path:
```
cuePan ─► AudioWorklet "cue-tap" (js/worklets/cue-tap.js)
        ─► MessagePort ─► Worker (js/cue-worker.js) owns the WebSocket
        ─► ws://127.0.0.1:<port>/cue?rate=<ctx.sampleRate>   (launch.mjs)
        ─► stdin of powershell tools/cue-bridge.ps1 (C# via Add-Type, WASAPI shared mode)
        ─► Go endpoint, channels 3-4
```
- **Worklet → worker by MessagePort**, so the UI thread is never in the audio path
  (the log shows the main thread / rAF stalling).
- **Wire format**: raw little-endian float32, interleaved stereo, 256-frame blocks.
- **launch.mjs**: a minimal hand-written WebSocket server (`server.on('upgrade')`,
  SHA-1 accept key, unmasking client frames, ping/pong, close). No dependencies.
  One helper process per connection. It's killed when the socket closes and when
  the launcher exits. The helper's `READY …` / `FAIL …` line goes back to the page
  as a text frame.
- **cue-bridge.ps1**: COM interop for IMMDeviceEnumerator, IMMDevice, IAudioClient
  and IAudioRenderClient, every method marked `[PreserveSig]`. It uses `GetMixFormat()`
  and requires float32. It opens in shared mode with a 30 ms buffer and polls every
  2 ms (`timeBeginPeriod(1)`). A ring buffer holds the incoming audio. The backlog is
  capped at about 2 buffers, and older audio is dropped so the headphones never drift
  late. It does linear resampling if the page's rate differs from the device rate,
  and writes zeros on 1-2 so Chrome's master is untouched.
  The C# is kept to **C# 5** because Windows PowerShell 5.1's Add-Type compiler is
  that old (verified with `mcs -langversion:5`).
- **Engine** (`js/engine.js` `setCueBridge`): turns the in-browser jack pair OFF
  (`setCueJack(false)`) so no cue can fold into the room. `setCueJack(true)` is
  refused while the bridge is live.
- **App** (`js/app.js` `reportAudioOutputs` / `startCueBridge`): when the 4-ch endpoint's
  mask is not 0x33, the bridge starts automatically and a toast reports the result.
  The CANS panel shows the bridge state, and TEST JACKS sends the 880 Hz tone through it.

Expected log on a working start:
```
speaker layout: Speakers 0xf -> quad: FAILED … hr=0x88890008   (expected, harmless)
cue bridge: Speakers - READY rate=48000 in=48000 ch=4 pair=3-4 buffer=1440
page: audio: cue bridge live - READY …
```
(The `controller jack … live` text in the first `page: audio:` line is written a
moment before the bridge takes over. It's out of date by the next line.)

Confirmed working by the user on Win 11 with the Go.

---

## 2. The EQ was nearly a no-op (bug in `Deck.setEQ`)

`eq.high/mid/low` are `BiquadFilterNode`s (highshelf / peaking / lowshelf). Their
`.gain` is in **decibels**. The code sent a **linear multiplier**
(`U.dbToGain(db)`, and 0 for a kill). So a full kill set 0 dB (no change) and a full
boost set about +4 dB. Fix: send dB, with a kill clamped to −40 dB.
Measured after the fix: −19 to −32 dB on the killed band.

**Lesson:** a Web Audio `GainNode.gain` is linear; a shelf or peaking
`BiquadFilterNode.gain` is dB. Low-pass and high-pass `.Q` are also in dB
(−3.0103 = Butterworth).

---

## 3. VirtualDJ-style EQ modes (new)

A `HIGH · MID · LOW ▾` button at the top of the mixer opens "Equalizer controls" with
VirtualDJ's three modes. The same three knobs (and the same MIDI bindings) drive
whichever mode is on:

| Mode     | Knobs (top → bottom)   | DSP |
|----------|------------------------|-----|
| Disabled | HIGH / MID / LOW       | the original shelf/peaking EQ (now in dB) |
| EZRemix  | VOCAL / INSTRU / BEAT  | LR4 split at 180 Hz and 6 kHz. BEAT = below 180 Hz + above 6 kHz. The 180 Hz–6 kHz band is split into centre (VOCAL) and side (INSTRU) |
| ModernEQ | HIHAT / MEL/VOX / KICK | LR4 three-way split at 150 Hz and 5 kHz (clean kills) |

- `js/deck.js` `_buildEqModes` / `setEqMode`: three parallel paths after `stemSum`
  into `eqOut`. Switching ramps the path gains over 60 ms (no click).
  `setEQ(band)` drives the band in all three paths.
- Side is rebuilt correctly: L gets +(L−R)/2 and R gets −(L−R)/2, so centre + side
  equals the original. (The old INSTRUMENTAL button sums side as mono. That's fine
  there, but it's not reversible.)
- With all knobs centred, every mode plays the track back at the same level as the
  original (measured).
- `js/app.js`: `EQ_MODES`, `eqLabel()`, `setEqMode()` (saved in `U.store 'eqMode'`), and
  `openEqModes()` (the picker). Knob labels follow the mode, and so do the kill toasts.
- This is not AI stem separation. A vocal mixed wide only partly goes away when
  VOCAL is killed.

Measured with an OfflineAudioContext, in dB relative to all knobs centred:
ModernEQ kills −24 to −36 dB on their own band with less than 0.3 dB leaking into
the others. EZRemix VOCAL kill on a centred source: −35 dB. BEAT kill: kick −26 dB,
hats −22 dB.

---

## 4. Crossfader colours

`DJ.Fader` takes a new `split` option (`js/ui.js`), used by the crossfader. The line
from the left end to the cap is deck A's colour (`--a`, cyan), and from the cap to
the right end is deck B's (`--b`, pink). Both stay lit whichever way you move it, and
the side the cap is closer to is brighter. CSS: `.fader.xsplit .fill / .fill-b` in
`styles.css`.
The old version drew one fill from the left only, so it looked like it "glowed one
way".

---

## 5. Shortcuts (`Take DJ Over.vbs`)

- `Take DJ Over.lnk` in the app folder is rebuilt on every launch, so it always points
  at the current folder.
- On the first launch on a PC, a **Desktop** shortcut is made. It's re-pointed if it
  exists and points elsewhere. If the user deletes it, it stays deleted (marker file
  `%LOCALAPPDATA%\TakeDJOver\desktop-shortcut-made.txt`).
- The icon is copied to `%LOCALAPPDATA%\TakeDJOver\favicon.ico`, because Explorer often
  shows a blank icon for an .ico on a network share (`\\SPARK\…`).
- The file must keep **CRLF** line endings.

---

## 6. Files touched

| File | Change |
|------|--------|
| `launch.mjs` | endpoint layout attempt, `/cue` WebSocket server, cue-bridge helper lifecycle |
| `tools/set-endpoint-quad.ps1` | new. Tries 0x33 through IPolicyConfig; fails on the Go (kept for other cards) |
| `tools/cue-bridge.ps1` | new. Native WASAPI writer for channels 3-4 |
| `js/worklets/cue-tap.js` | new. Taps the cue bus into 256-frame blocks |
| `js/cue-worker.js` | new. Owns the WebSocket |
| `js/engine.js` | `setCueBridge`, jack lock-out, test tone through the bridge |
| `js/deck.js` | EQ dB fix, `_buildEqModes`, `setEqMode`, kill toast label |
| `js/app.js` | bridge auto-start, CANS panel text, EQ modes + picker |
| `js/ui.js` | `Fader` `split` option |
| `styles.css` | crossfader colours, EQ button, EQ picker |
| `Take DJ Over.vbs` | Desktop + folder shortcut, local icon |
| `index.html` | title `v1.0.27` |

Releases: `C:\TataShare\Take DJ Over-portable v1.0.25.zip` (layout attempt, superseded),
`v1.0.26.zip` (cue bridge), `v1.0.27.zip` (EQ modes, crossfader, shortcuts).

---

## 7. How these were tested (copy this approach)

- **Read the log before changing code.** The fault was obvious in `tdj-log.txt`: the
  endpoint mask was 0xF. The cue bus meter showed audio was being sent, so the page
  wasn't at fault.
- **Read the browser's source when the browser is the suspect.** Chromium's
  `renderer_webaudiodevice_impl.cc` and `core_audio_util_win.cc` explained the fold.
  Guessing at app routing would never have fixed it.
- **End-to-end test without the hardware**: run `launch.mjs` with a stand-in
  `powershell.exe` on PATH (a shell script that returns fake endpoint JSON, prints
  `READY` and counts or analyses stdin). Drive the page with headless Chrome
  (puppeteer-core). Push a tone through `cueBus` and check the bytes and frequency
  that arrive (byte-exact; about 880 Hz).
- **Measure DSP offline.** Headless Chrome's real-time audio clock barely runs, so
  live analyser readings are garbage. Build the `Deck` on an
  `OfflineAudioContext` (stub `createMediaStreamDestination`, and give the fake engine
  `masterIn`, `cueBus` and `meterSink`), feed seeded noise, render, and compare band energy.
- **Compile-check PowerShell's C#** with `mcs -langversion:5` before shipping.

## 8. Lessons

1. If 15 hours of changes in one layer don't fix it, the bug is probably in another
   layer. Check what the OS and browser actually do with your output.
2. `navigator`/Web Audio can't see the speaker layout, so trust the Windows registry
   reading in the log.
3. A Windows endpoint's channel layout comes from the device driver. You can't always
   change it (AUDCLNT_E_UNSUPPORTED_FORMAT); plan a route that doesn't need it.
4. Check the units of every AudioParam (dB vs linear, Q in dB for LP/HP).
5. A log line written before an async step finishes can contradict the next one.
   Read lines in order.

---

## 9. v1.0.28 — Mixtrack Go lights stuck in the demo light show

**Symptom:** the Go's LEDs kept cycling through a light show instead of showing the
console's state.

**Cause:** out of the box the Go runs a demo ("Vegas") light show until DJ software
takes it over. The app never did that:
- it opened Web MIDI with `sysex: false`, so it couldn't send the wake-up message;
- it never set the lights at startup;
- its only LED code flashed a light for 90 ms on a button press, and only when
  "LED feedback" was on (off by default) and an imported mapping listed the LED.

**Fix** (`js/midi.js`, plus an 80 ms timer in `js/app.js`):
- `requestMIDIAccess({ sysex: true })`, falling back to `sysex: false` if refused.
  Chrome asks the person once.
- `wakeController()`: when an output named like "Mixtrack" appears, it sends the
  universal MIDI Device Identity Request (`F0 7E 00 06 01 F7`, plus the broadcast form
  `F0 7E 7F 06 01 F7`), which stops the demo show (as reported for Traktor on
  DJTechTools). It then turns every known light off. The log line is
  `midi: Mixtrack Go lights taken over - wake-up sent`.
- `updateLeds()`: each light follows the console and is re-sent only when it changes.
  PLAY = playing. CUE = loaded and paused. SYNC = BPM matches the other deck.
  PFL = cue on. ACAPELLA / INSTRUMENTAL = stem mode. Pads = hotcue set (hotcue mode),
  loop active (loop mode) or stems engaged (stems mode). LOAD A/B = deck loaded.
  FADE FX = armed.
- LED addresses (`GO_LEDS`): each light is on its own button's note: deck ch1/ch2
  (play 0, cue 1, sync 2, pfl 27, acapella 70, instrumental 72), pads ch5/ch6 notes
  20–23, mixer ch16 (load A 2, load B 3, fade fx 70). 127 = on, 0 = off.
  **This follows the Numark convention; it hasn't been confirmed on the hardware.**
  The VirtualDJ mapping (`Numark Mixtrack GO - Custom Mapping.xml`) lists the same
  lights (`LED_PLAY`, `LED_CUE`, `LED_SYNC`, `LED_LOAD`, `LED_FADE_FX`, …) but only by
  name, not MIDI number. The PAD MODE lights (`LED_MODE1-4`) aren't driven yet
  because their notes are unknown.
- The old 90 ms press-flash is skipped while the Go's lights are managed, so it
  can't switch a lit PLAY or PFL off.
- Test: `tools/go-led-check.mjs` (also run by `BUILD ON SPARK.cmd`) uses a fake port
  named "Numark MixTrack Go" and checks the wake-up, the lights going dark, and the
  state → light messages.

If a light stays dark on the hardware, its note differs. Press the button, read
the note in `tdj-log.txt` (unbound presses are logged), and fix `GO_LEDS`.

---

## 10. v1.0.29 — AI stems, VirtualDJ-style mixer EQ, library tree

### AI stems (ACAPELLA / INSTRUMENTAL now fully separate)
The old ACAP/INST were centre/side + band filters. Without an AI model they can
only muffle, not remove. Now:
- **Model:** UVR MDX-Net `models/UVR-MDX-NET-Inst_HQ_3.onnx` (67 MB, from
  github.com/TRvlvr/model_repo releases). It outputs the instrumental; vocals = mix − instrumental.
- **Engine:** `vendor/node_modules/onnxruntime-node` 1.31.1, trimmed to
  `bin/napi-v6/win32/x64` (onnxruntime.dll + DirectML.dll + dxcompiler.dll), plus
  `onnxruntime-common`. Install with `npm pack` + copy; `npm i` runs a script that downloads
  from nuget, which isn't needed for the CPU/DirectML build.
- **`tools/stems.mjs`** (separate Node process): reads f32le 44.1 kHz stereo and writes a
  4-channel 16-bit WAV (1-2 instrumental, 3-4 vocals). STFT/iSTFT are written in JS
  (6144-point FFT = 3 × 2048 radix-2 + one radix-3 step). The layout matches the MDX-Net
  reference: torch.stft centre/reflect, periodic Hann, hop 1024, bins 0..3071, packed
  [L re, L im, R re, R im] × 3072 × 256. Chunks are 261120 samples with 3072 trimmed at
  each edge. `--selftest` checks the FFT against a direct DFT (error ~1e-10) and the
  STFT→iSTFT round trip (~2e-6). Tries DirectML (GPU) first, then CPU.
- **launch.mjs** `/stems`: POST the file (sha1 = cache key) → ffmpeg to f32 → spawn
  stems.mjs at BELOW_NORMAL priority with cpus−2 threads, one job at a time →
  `%LOCALAPPDATA%\TakeDJOver\stems\<sha1>.wav` (cache capped at 6 GB, oldest dropped).
  `/stems/status?id=` reports progress; `/stems/file?id=` serves the result.
- **Page:** `js/stems.js` (StemService) runs on every deck load and polls the job, then
  calls `deck.setAiBuffer(buf)`. The deck plays the 4-channel buffer through the
  **same** `_startSource` / `_grain` paths (so scratch, loops, sync and cues stay in step) into
  `aiIn` (4ch discrete) → splitter → instrumental pair / vocal pair → `srcGain`.
  `_applyAiGains()`: ACAPELLA = instrumental 0, INSTRUMENTAL = vocals 0. In EZRemix mode
  the VOCAL / INSTRU knobs drive the real stems, and EZRemix's centre/side slots are set to 1.
  A badge beside ACAP/INST shows `AI STEMS 37%` / `✓` / `✗`.
- **Measured** on Spleeter's example clip: the vocal stem is silent in the 2 s intro,
  vocal-band energy moves out of the instrumental, and the bass stays in the instrumental
  (−33 dB in vocals). Full page test: upload → progress → 4ch buffer → gains → playback;
  a second load of the same file is ready in 0.3 s (cache).
- **Speed:** ~2 s of CPU per 6 s of audio on a 2-core VM. It should be much faster on a
  desktop CPU and faster still on DirectML. **DirectML hasn't been tested on real
  Windows yet** (the log says `separated on directml|cpu in N s`).

### Mixer EQ like VirtualDJ
- Each deck's 3 EQ knobs moved from the deck panel into the mixer, between the channel
  faders (`.eq-col`), under the `▾` mode button. Labels follow the mode.
- New **MIX FX** knob per deck (bipolar) plus one shared list: none / filter / echo /
  reverb / loop roll / noise / echo out (`deck._buildMixFx`, `setMixFxType`, `setMixFx`).
  It sits between the deck filter and the deck FX. The list is saved in `U.store 'mixFxType'`.

### Library
- **Bug (old songs listed but couldn't play):** there was one remembered folder handle and
  rows only stored a path inside it. Picking a new folder replaced the handle, so old
  rows pointed nowhere. Now each folder is a **root** with its own handle in IndexedDB
  (`handles/roots`, `handles/root:<id>`); rows store `root` + `rel`; `fileFor()` uses
  the row's own root. A rescan drops rows whose file has gone. Old single-folder
  libraries migrate from `handles/last`.
- **Bug (rows squashed):** `.track-row` never had the `.lib-row` grid class, so the title,
  BPM and time ran together.
- **Tree:** Collection, each folder with its subfolders, Imported files, Videos. Each
  has a coloured icon and a count; ✕ takes a folder out (nothing is deleted); 🔒 = needs
  access (click it, or RESTORE).
- **Tags + covers:** `js/tags.js` reads ID3v2.2/2.3/2.4 (+ID3v1), MP4/M4A atoms, FLAC
  Vorbis comments + PICTURE, and ASF/WMA (`WM/Picture`, `WM/AlbumTitle`, …). Only the tag
  bytes are read. Covers become 96 px JPEG data URLs stored with the rows; the fallback
  is cover/folder/front/album.jpg in the song's folder. Tested on generated files of
  every format; the WMA cover was tested with a hand-built `WM/Picture`, because
  ffmpeg doesn't write one.
- **Columns:** cover, Title, Artist, Album, BPM, Key, Time, file Date. All sortable.
  Search covers title/artist/album/genre. A song loaded on deck A/B shows in that deck's colour.

### Lessons from v1.0.28 – v1.0.29
1. **If a feature only sounds "muffled", filters have hit their limit.** Vocal removal
   needs an AI model. Check whether one can run locally (ONNX + onnxruntime-node next
   to the bundled node.exe) instead of tuning filters for hours.
2. **Prove the maths before trusting the model.** Self-test the FFT against a direct
   DFT, and make sure STFT → iSTFT gives back the input. Then run the model on a clip
   that clearly has vocals. A clip with almost no singing makes a working model look
   broken: the first test clip did exactly that.
3. **Measure, don't guess.** Band energies (bass in the vocal stem, vocal band in the
   instrumental) say whether a separation is real without anyone listening.
4. **Keep one transport.** The stems play as a 4-channel copy of the same track through
   the same source code, so loops, scratch, sync and cues need no new code.
5. **Every stored path needs its own anchor.** A path is only meaningful next to the
   folder handle it came from. One shared handle broke every older row.
6. **Look at the actual rendered page.** The library rows had never had their grid
   class; one screenshot shows that, while reading the code didn't.
7. **Heavy work goes out of process and at low priority** (separation runs as its own
   Node process at BELOW_NORMAL), so live audio never starves.
