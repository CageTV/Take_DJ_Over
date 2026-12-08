# Take DJ Over: usage guide

A two-deck DJ console, a synth, a loop maker and a small music studio, all in one
browser page that runs from a double-click. This guide says what each part does and
how to use it. Free to use, provided as is (see [LICENSE](LICENSE)).

- [Start it](#start-it)
- [The screen](#the-screen)
- [Playing records: the DJ basics](#playing-records-the-dj-basics)
- [Headphones and cueing](#headphones-and-cueing)
- [The library](#the-library)
- [Remix pads](#remix-pads)
- [Video](#video)
- [MIDI controllers](#midi-controllers)
- [Recording](#recording)
- [The SYNTH tab and the loop maker](#the-synth-tab-and-the-loop-maker)
- [The STUDIO](#the-studio)
- [Recipe: an ambient weather loop for a game](#recipe-an-ambient-weather-loop-for-a-game)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [If something goes wrong](#if-something-goes-wrong)

---

## Start it

Windows and Chrome or Edge only.

1. Extract the release zip anywhere (for example `C:\Projects\T-DJ`).
2. Double-click **Take DJ Over** (`Take DJ Over.vbs`). Chrome opens on `127.0.0.1` with the console.
3. If nothing happens, double-click **Take DJ Over with console.cmd** instead. It is the same program
   with its messages visible. A file called `tdj-log.txt` next to the app records what it tried to do.

The zip carries its own Node runtime and ffmpeg, so nothing has to be installed. Nothing leaves your
computer: the app only talks to `127.0.0.1`.

Click anywhere in the page once after it opens. Browsers do not let a page make sound until you do.

---

## The screen

**Top bar**

| Control | What it does |
|---|---|
| **REC** | Records the master output to a 16-bit WAV. |
| **CANS** | Chooses where the headphone (cue) sound goes, with tests for each output. |
| **DIAG** | One screen showing what the PC reports: outputs, channels, sample rate, latency, MIDI devices. |
| **MIDI** | Controller panel: devices, mapping, learn mode. |
| **STUDIO** | Opens the full-screen music studio. |
| **KEYS** | Opens the console guide: the keyboard shortcuts and a short how-it-works. |
| **UI FIT** | Changes the page zoom so the console fits your screen. |
| **MASTER** | Master volume. |
| Logo links | YouTube, iHeart, Amazon Music and Spotify pages for TAKEOVER70. |

**Decks A and B** (left and right) hold the track, waveform, jog wheel, play, cue, sync, tempo fader,
hot cues, loops, pad pages and per-deck effects.

**Mixer** (middle): channel faders, 3-band EQ per deck, filter, trim, PFL buttons, crossfader with
Fade FX, and the mix effect.

**Bottom area**: the **Library** on the left; on the right three tabs: **REMIX PADS**, **VIDEO** and **SYNTH**.

---

## Playing records: the DJ basics

1. **Get tracks in.** Drop files (or a whole folder) on the page, or use **IMPORT** / **+ FOLDER** in the library.
   Each track is analysed for its waveform and tempo.
2. **Load a track** onto deck A or B (LOAD button, or drag it from the library). Double-tap LOAD on
   one deck to clone the other deck onto it at the same tempo and position.
3. **Play** with the play button (or Space for the focused deck).
4. **SYNC** matches the tempo and beat phase of the other deck. **TAP** sets the tempo by hand, and the
   BEND buttons nudge it.
5. **Tempo fader** changes speed like a turntable. **KEY** (master tempo / keylock) shifts the pitch back so
   the key stays put. Large tempo jumps can add slight artefacts.
6. **Jog wheel**: drag it to grab and scratch the waveform like a record. With vinyl mode off, the jog only bends the tempo.
7. **Hot cues** (1-8): press to set or jump to a cue. Shift + number clears it.
8. **Loops**: the 1/4, 1/2, 1, 2, 4, 8 buttons make beat-length loops that snap to the grid. **IN** and
   **OUT** set a manual loop, **EXIT** leaves it, and the % / x2 buttons halve or double it. **QUANT** keeps cues and loops on the beat.
9. **EQ**: LOW, MID, HIGH on every deck. Far left is a hard kill, 12 o'clock is flat, far right is +12 dB.
   Double-click a band to reset it. Right-click to kill it, and again to bring it back.
10. **Filter and trim** per deck. **MIX FX** at the bottom of each channel picks the mix effect.
11. **Crossfader** blends A and B. **CURVE** changes how it blends. **KNOB FILTER** makes the controller's one knob switch between filter and bass.
12. **FADE FX** turns the crossfader into an effect: the deck being faded out takes ECHO, REVERB, FLANGER or CRUSH,
    deeper the further you move the fader.
13. **AUTO MIX** does an 8-beat automatic mix to the other deck.
14. **Deck effects** (FX box with DEPTH and a time division): DELAY, BEATGRID, REVERB, FLANGER, PHASER, CRUSH, STUTTER.
    Drag a knob vertically, Shift-drag for fine control, double-click to reset.
15. **Pad pages** (the **PADS** button on each deck): hot cues, loops in three banks (small 1/8-1, normal 1-8, large 8-64 beats),
    pad effects, sampler, and stem pads. The stem pads split a track into bands of the deck (vocals, melody, bass, drums) rather than separating it.

---

## Headphones and cueing

- **PFL** (pre-fade listen) sends a deck to your headphones without changing what the audience hears. It is tapped before the channel fader
  and the crossfader, so a deck faded out is still heard.
- Pick the headphone output under **CANS**. If your controller's sound card shows four channels (the Numark Mixtrack Go does once
  Windows is set to Quadraphonic), the app puts the master on 1-2 and the headphones on 3-4.
- If Windows reports a single output, pressing PFL switches **SPLIT CUE** on: the cued deck in one ear, the mix in the other.
  A second output (a USB headset or the PC's headphone jack) gives true cueing.
- Each deck can also leave on its own output for a DAW or a second sound card.

---

## The library

- **IMPORT** adds files, **+ FOLDER** scans a whole music folder including subfolders, **DEMO** adds two synthesized demo tracks to try the decks with. The search box filters by title, artist or album.
- The library is saved: close the app and open it again and your tracks, BPMs, waveforms, hot cues and loops are still there.
  A remembered folder comes back with one click on **RESTORE**.
- **Audio** that works: wav, mp3, flac, ogg, opus, m4a, aac, wma, aiff, ape, wv, ac3, dts, mka (wma and similar are converted automatically).
- **Video** that works: mp4, mov, m4v, webm, mkv, avi, divx, wmv, flv, mpg, mpeg, ts, m2ts, vob, ogv. Anything Chrome cannot play itself is
  converted once and streamed back.
- Longer than about 20 minutes is refused (a whole album side is fine, a film is not).

---

## Remix pads

The **REMIX PADS** tab has eight pads.

- Drop an audio file on a pad, or drag a track from the library onto it. Click the pad to fire it, click again to stop it.
  Shift-click clears the pad.
- **SYNC**: fire on the next beat of the playing deck. **LOOP**: the sample repeats until stopped. **LAYER**: several pads can play together
  (off means a new pad stops the last one). **STOP** stops all.
- Pads hold sound for this session. Loops made in the SYNTH tab or the STUDIO go straight onto pads (see below).

---

## Video

- Put any video on a deck. The **VIDEO** tab mixes A and B with 8 transitions and beat-synced effects, and has 4 clip pads.
- The **projector window** reopens on the screen and at the size you left it.
- The mixed video output can be recorded to a file.

## Video Studio

Open it with the **VIDEO STUDIO** button in the top bar. It cuts clips out of full-length films, then you mix the clips on the decks.

1. **Find a video** in the file list on the left (any drive or folder; mkv, mp4, avi, mov, wmv, ts, vob and more). Nothing is uploaded, so a 4 GB movie opens straight away. The first time a file is opened a preview copy is built (about a minute for a long episode, with a progress bar); it is reused afterwards.
2. **Pick the audio** language in the AUDIO box. English is chosen automatically when the file has it.
3. **Mark the part:** play or drag the bar, press **I** (SET IN) and **O** (SET OUT), then **Enter** (+ ADD TO CUT LIST). Use , and . to step one frame, Space to play and pause, Shift+arrows to jump 10 s.
4. **Export:** EXACT CUT (the default) starts on the exact frame you marked; FAST CUT is instant but can start a few seconds early. You can also change the size (original, 1080p, 720p, 480p), add a fade, or mute the audio.
5. Every clip is saved in **Video Projects/<project name>/Clips** next to the app, and (if ticked) added to the DJ library so you can load it on a deck or a video pad. The project name defaults to the film's name; change it any time. OPEN CLIPS FOLDER shows the files.

A film loaded straight onto a deck also uses the English audio by default, but cutting clips first is lighter on memory.

---

## MIDI controllers

- A **Numark Mixtrack Go** maps itself as soon as it is plugged in.
- For any other controller: open **MIDI**, switch **LEARN** on, click a knob, fader, pad or button on screen, then move the control on your
  device. Bindings are saved in this browser and remember the MIDI channel.
- **IMPORT MIXXX MAP...** loads a Mixxx `.midi.xml` mapping and translates its direct controls. Controls whose logic lives in the mapping's
  JavaScript cannot cross into a browser, so the panel reports how many were skipped.
- **LED** turns controller lights on or off, **TRACE** shows messages as they arrive, **CLEAR** removes all bindings.
- While the STUDIO is open, unmapped MIDI notes play the selected studio track; in the DJ view they play the SYNTH tab.

---

## Recording

- **REC** (top bar, or the R key) records the master output after the limiter and saves a 16-bit WAV.
  It captures everything you hear: decks, remix pads, the SYNTH tab and the STUDIO.

---

## The SYNTH tab and the loop maker

The **SYNTH** tab (bottom right) is a subtractive synthesizer. It plays through the master fader, so REC catches it.

**Sound**
- **OSC 1 and OSC 2**: wave shape (14 to choose from), octave, semitones, fine tune, level. **NOISE** adds a noise source.
- **FILTER**: type (low-pass 12 or 24 dB, high-pass, band-pass, notch), cutoff, resonance, key tracking, and how much the filter envelope opens it.
- **FILTER ENV** and **AMP ENV**: attack, decay, sustain, release.
- **LFO**: rate, wave, and how much it moves pitch, filter and volume (the mod wheel adds vibrato).
- **GLOBAL**: level, glide, pitch-bend range, number of voices.
- **Patches**: pick one from the list (Init, Deep Sub, Afro Bass, Marimba Pluck, Warm Pad, Glass Keys, Organ Stab, Rave Hoover,
  Acid Lead, Vowel Lead, Noise Hat, Wobble), or type a name and **SAVE** your own. **DEL** removes a saved one.

**Playing it**
- On-screen keys, the computer keyboard (**A W S E D F T G Y H U J K O L P ; '** are the notes, **Z** / **X** shift the octave),
  or a MIDI keyboard (pitch bend and mod wheel work).
- The **KEYS** and **MIDI** chips inside the SYNTH tab switch those two inputs on or off. **WIDE** gives the synth more of the screen. **OFF** silences stuck notes.
  While the SYNTH tab is open, the keyboard letters play notes instead of DJ shortcuts.

**The loop maker** (top rows of the SYNTH tab) turns what you play into a loop for a remix pad:

1. Press **REC LOOP** and play. With CLICK off, the clock starts on your first note. Press **STOP**.
2. **PLAY** repeats it. The numbers **1-8** under **TO PAD** put it on that remix pad (turn **LOOP** on in REMIX PADS so it repeats).
   **WAV** saves it as a file. **SAVE** keeps it under a name, and the saved-loops list brings it back.
3. Options:
   - **CLICK**: a metronome in your headphones while you record (set the **BPM**; a deck with a known BPM overrides it).
   - **COUNT-IN**: one bar of count-in first.
   - **QUANT**: snaps what you play to 1/16 steps.
   - **SNAP**: rounds the loop up to whole beats (whole bars with CLICK) so it lands in time.
   - **LAYER**: the next recording plays along with the loop and is added on top. **UNDO** removes the last layer.
   - **RE-SOUND**: plays the last layer's notes again with the sound now on the panel.

---

## The STUDIO

Press **STUDIO** in the top bar. **BACK TO DJ** (top left) or **Esc** returns to the decks, and the studio keeps playing.
Everything in the studio plays through the DJ master, so you can REC it.

**Transport** (top): rewind, stop, play, **REC** (records notes you play), **LOOP**, **CLICK**, **QUANT** (snap recorded notes to 1/16),
the position and time display, and **BPM**.

**Arrangement** (middle): tracks down the side, bars across.
- **Add tracks** with **+ SYNTH TRACK**, **+ DRUM TRACK** or **+ AUDIO TRACK**. **M** mutes, **S** solos, **✕** removes. Double-click a name to rename.
- **Clips**: double-click an empty spot on a synth or drum lane to make a 2-bar clip. Drag to move (snaps to bars; hold Shift for beats),
  drag the right edge to resize, right-click to delete, **Ctrl+D** duplicates.
- Click the ruler to move the playhead. Drag on the ruler to set the loop range.
- **+** and **-** zoom. **RACK** shows or hides the instrument panel.

**Synth tracks** have the full synth panel above the arrangement. Click or draw notes in the **piano roll** (bottom): click to add,
drag to move, drag the right edge to resize, right-click to delete. **GRID** sets the snap, **VEL** the loudness of new notes,
**LEN -/+** the clip length, **DOUBLE** repeats the notes into a clip twice as long, **QUANTIZE** snaps notes, **-12 -1 +1 +12** transpose.

**Drum tracks** have 16 synthesized pads (kick, snare, clap, rim, hats, shaker, cowbell, toms, congas, ride, crash, perc) with tune, decay and level.
Play them with the keys **Z X C V / A S D F / Q W E R / T Y U I**, then edit in the **step grid**.

**Audio tracks** hold sound files: rain, wind, thunder, effects, any audio.
- Drop files on the studio (or **IMPORT SOUND FILES**). A file dropped on an audio lane lands where you drop it; a file dropped elsewhere gets its own new track.
- Select a clip to edit it:
  - **GAIN**, **FADE IN**, **FADE OUT**.
  - **START** and **USE**: which part of the sound file the clip plays (the waveform shows it).
  - **LOOP**: repeat the used part to fill the clip. **LOOP CROSSFADE** blends the end into the start so the repeat has no seam (try 0.5 to 3 seconds).
  - **NORMALIZE** (sets the loudest point to -1 dB), **FIT CLIP** (makes the clip as long as the used sound), **PREVIEW**, **DUPLICATE**.
- Each audio track has **LOW CUT** (removes rumble) and **HIGH CUT** (softens hiss) filters.
- The sound files are kept in your browser, so a saved song finds them again after a reload. Songs saved with **FILE down** do not carry the sounds.

**Mixer** (right): every track has pan, reverb send, delay send, fader, meter, M and S. Cards for **REVERB** (size, return),
**DELAY** (time, feedback, return) and **MASTER**.

**Songs** (top right): **NEW**, **DEMO** (an example song), **SAVE** (keeps it in the app under its name), the list **OPEN**s a saved song.
**FILE down / FILE up** save or open a song as a file you can send to someone.

**EXPORT WAV...** opens a dialog:
- **Range**: whole song, or the loop range.
- **Channels**: stereo or mono. **Sample rate**: 44.1 or 48 kHz. **Bit depth**: 16 or 24.
- **Normalize**: off, or a peak of -0.1, -1, -3 or -6 dB.
- **Ring-out**: seconds of tail after the last sound.
- **Seamless loop**: folds the ring-out back onto the start, so the exported file repeats with no gap (use it with a loop range).

**BOUNCE** (above the arrangement): turn the selected clip, or the loop range of all tracks, into an audio loop on a remix pad (1-8) or a WAV file.

---

## Recipe: an ambient weather loop for a game

This makes a file that loops cleanly, for example light rain with distant wind.

1. Open **STUDIO**. Press **NEW** for an empty song.
2. Drop your rain, wind and thunder files on the studio. Each gets its own audio track.
3. For each clip: turn **LOOP** on, set **LOOP CROSSFADE** to about 1-3 seconds, and set the clip length by dragging its edge (for example 8 bars).
   Use **NORMALIZE**, then lower the level of the quieter layers with the track faders.
4. Give the tracks **LOW CUT** (rain and wind rarely need anything under 80-150 Hz) and **HIGH CUT** if there is hiss.
   Add a little **reverb send** to thunder.
5. Drag on the ruler to set the loop range around exactly the bars you want, and press play to listen to it loop.
6. **EXPORT WAV...** with range **loop range**, **SEAMLESS LOOP** on, **mono** (usual for sounds placed in a game world),
   44.1 kHz, 16 bit, normalize -1 dB.
7. Use the WAV in your game or mod. Skyrim can play loose WAV files; how you wire the file into a sound record is done in the mod, not in this app.

---

## Keyboard shortcuts

**DJ view** (the **KEYS** button in the top bar lists them)

| Key | Action |
|---|---|
| Space | Play / pause the focused deck |
| A / B | Focus deck A or B |
| 1-8 | Trigger hot cue on the focused deck; Shift + 1-8 clears it |
| Q / P | Play / pause deck A / deck B |
| Z / ÷ | Cue deck A / deck B |
| S | Sync the focused deck to the other |
| L / Shift+L | 1-beat loop / exit loop |
| K | Toggle keylock |
| Left / Right | Jump 4 beats back / forward |
| Up / Down | Nudge tempo by 0.2 % |
| C | Slam the crossfader to the other side |
| R | Start / stop recording |
| Esc | Close a panel |

**SYNTH tab open**: the computer keyboard plays notes (see above) instead of the DJ shortcuts.

**STUDIO open** (DJ shortcuts are off)

| Key | Action |
|---|---|
| Space | Play / stop |
| Home | Back to the start |
| Delete | Delete the selected note, or the selected clip |
| Ctrl+D | Duplicate the selected clip |
| Z X C V / A S D F / Q W E R / T Y U I | Drum pads (when a drum track is selected) |
| Esc | Back to the DJ view |

---

## If something goes wrong

- **No sound at all**: click anywhere in the page once; check the output in **CANS** and **DIAG**.
- **Page loads but nothing starts**: use **Take DJ Over with console.cmd** and read the messages; open `tdj-log.txt`.
- **Windows says "Windows protected your PC"**: click **More info**, then **Run anyway**. This only happens if the folder was downloaded from the internet.
- **A file will not load**: check its type against the lists above. Conversion needs `runtime\ffmpeg.exe`.
- **Headphones play the master too**: set the cue output under **CANS**, or use **SPLIT CUE**.
- **A studio clip says MISSING**: the sound is no longer in this browser's storage (the song came from a file, or storage was cleared). Import the sound again.
- **MIDI does nothing**: open **MIDI**, check the device is listed and the message counter rises when you move a control, then use **LEARN**.
