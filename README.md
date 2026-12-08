# Take DJ Over

A self-contained two-deck DJ console that runs in Chrome from a single double-click. No install, no accounts, no server setup: it starts its own tiny local server on `127.0.0.1`, boots a grand logo intro and drops you into a full console.

Built for a brother who wanted his WMA collection, his MIDI controller and a video projector to all work on one 24/7 machine.

## Get it

Download **`Take DJ Over-portable.zip`** from the [latest release](../../releases/latest), extract it anywhere (for example `C:\Projects\T-DJ`), and double-click **Take DJ Over**. That is the whole install.

The zip carries its own Node runtime and its own ffmpeg, so nothing has to be installed on the machine. Windows only.

## Guide

The full **[usage guide](USAGE.md)** explains every part: the decks and mixer, the library, remix pads, video, MIDI, the SYNTH tab and loop maker, and the STUDIO (tracks, sound files, mixer, export).

## What it does

**Decks**
- Two decks with jog-wheel scratching, pitch fader, master tempo (keylock), 8 hot cues, loops (in/out, half, double), the Go's Loops GO pads in three banks (SMALL 1/8–1, NORMAL 1–8, LARGE 8–64 beats), its PadFX GO page (BEATGRID, ECHO 1/2, PHASER 16 and FLANGER 8, with LOOP ROLL 1/2, ECHO OUT, BRAKESTART and SCALEDOWN under SHIFT; tap to latch, hold to apply while held) and its Stems+FX page (pads pull vocals, melody, bass and drums; SHIFT puts Vocal Echo, Vocal Reverb, Instrument BeatGrid and Instrument Echo on one stem only), quantise, SYNC, and an 8-beat AUTO MIX.
- PFL is a pre-fader, pre-crossfader listen: cueing a deck never changes the main output, so the crossfader stays king. The app drives both pairs of the Go's 4-channel card the way Mixxx and Open Jockey do - master on 1-2, headphones on 3-4 - once Windows gives the browser four channels; **CANS** shows the one-time step (`mmsys.cpl` -> Playback -> the Mixtrack Go -> Configure -> Quadraphonic) and whether it is live, plus a tone on each pair to tell the two sockets apart by ear, a swap if the card is wired the other way, and **USE THE STEREO OUTPUT** for a pair that Windows offers but never wired - it hands the card back its main pair with split cue on, no reload. **DIAG** puts what the PC actually reports on one screen: channels offered, sample rate, latency, every output and MIDI input the browser can name, and which route is carrying what. Either deck can also leave on an output of its own, tapped clean, pre-fader or post-fader, for a DAW or a second card. Without that, or on another machine, the cue plays on a second output picked under **CANS**, and split cue (PFL in the left ear, the mix in the right) covers headphones on the main jack, per-channel trim, 3-band EQ, filter, a crossfader Fade FX (echo, reverb, flanger, crush) that works the deck the fader is leaving, and effects.
- Waveform overview and a zoomed beat view, tap tempo, and beat-grid nudging.

**Library**
- Import files or a whole music folder (subfolders included). Everything is analysed for waveform and tempo.
- The library is saved: close the app, open it again, and your tracks, BPMs, waveforms, hot cues and loops are still there. A remembered folder comes back with one click on **RESTORE**.
- Audio: wav, mp3, flac, ogg, opus, m4a, aac, wma, aiff, ape, wv, ac3, dts, mka. WMA and friends are converted automatically.
- Video: mp4, mov, m4v, webm, mkv, avi, divx, wmv, flv, mpg, mpeg, ts, m2ts, vob, ogv. Anything Chrome cannot open itself is converted once and streamed back, so seeking and scratching still work.

**Video**
- Any video on a deck, mixed A/B with 8 transitions and beat-synced effects, 4 clip pads, and a projector window that reopens on the screen and at the size you left it.
- Records the mixed output to a video file.

**Other**
- MIDI controllers over Web MIDI, with click-to-learn mapping and LED feedback. A Numark Mixtrack Go maps itself on plug-in; any other controller can load a **Mixxx .midi.xml** from the MIDI panel (`IMPORT MIXXX MAP…`) and every direct control in it is translated on the spot - the same numbers the Go's own Mixxx mapping uses. Controls whose logic lives in the mapping's JavaScript can't cross into a browser, so the count of those is reported instead of guessed at. The mapping's `<output>` definitions come across too, so the controller lights the buttons it has lights for (note or CC, with the mapping's own on/off values), and the MIDI panel then lists the controls that make a console playable and are still unbound - LEARN on one binds only that one.
- Records the master output to a 16-bit WAV.
- Every page error is written to `tdj-log.txt` next to the app, so a problem can be read back without a developer console.

## Building from source

`BUILD ON SPARK.cmd` stages a folder, bundles `runtime\node.exe` and `runtime\ffmpeg.exe`, runs the syntax and audio/MIDI self-tests, does a live launcher smoke test, zips it, verifies the archive contents `tools\check-zip.ps1` and deletes the staging folder.

`runtime\` is not in this repository (the binaries are large). To build, put a Node.js `node.exe` and an ffmpeg `ffmpeg.exe` in `runtime\` first; the release zip already contains them.

## Notes

- Windows + Chrome/Edge. Web MIDI and the file-folder picker need that browser on `127.0.0.1`.
- Nothing leaves the machine: there is no cloud, no telemetry and no network access beyond `127.0.0.1`.

## License

Free to use, provided as is. Take DJ Over's own code is released under the [MIT License](LICENSE).
The release zip also carries other people's programs (Node.js, ffmpeg, ONNX Runtime) and a stem-separation model that keep their own
licenses: see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
