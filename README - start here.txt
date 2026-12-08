Take DJ Over - how to start it
==============================

1. Double-click the file named   Take DJ Over   (it shows as "Take DJ Over.vbs").
2. Your browser opens by itself, the logo intro plays, and the console appears.
3. To stop it: just close the browser tab. It shuts itself down - nothing keeps running.

Use Chrome or Edge. Firefox cannot see MIDI controllers at all.
A controller only appears once you click the MIDI button in the top bar and allow access.
A Numark Mixtrack Go needs no setup: plug it in, allow MIDI once, and its pads, buttons,
faders and knobs are already mapped. Any other controller can be bound by hand with LEARN.

Video (mp4, mov, mkv, avi, wmv, flv, webm, mpg, ts, vob, 3gp)
-------------------------------------------------------------
Drop a video on deck A or B, whatever the format. Chrome plays mp4/mov/webm
itself; for mkv, avi, wmv, flv, mpeg and the rest, the app converts the file
once in the background first (a minute or so for a music video), then it plays
like any other, and the picture follows the sound: scratching, looping, cues and
speed pull the picture along with it.
The VIDEO tab (bottom right, beside REMIX PADS) is the video mixer:
  FADE   how deck A hands over to deck B - cut, fade, slide, zoom, whip, glitch, blur, pixel
  AUTO   runs that hand-over for you
  FX     negative, strobe, boom, colorize, pixelate, mirror, kaleido, rgb split, posterize, scanlines
  V1-4   pads that splice a clip in over the top. Drop a video file on one, or drag a
         video row down from the library.
  WINDOW its own window. Drag it to the TV, size it as you like - next time it opens
         in exactly the same spot. FULL goes fullscreen.
  REC    records the picture with the master audio into a .webm file.

AI stems (ACAPELLA / INSTRUMENTAL)
----------------------------------
Every song you load on a deck is separated once, in the background, into vocals
and music by an AI model (runs on the graphics card if it can, else the CPU).
The badge beside ACAP / INST shows the progress; when it says AI STEMS ✓ the two
buttons remove the voice or the music completely. Until then they use a quick
filter version. Results are cached, so the same song is instant next time.

Library
-------
+ FOLDER adds a music folder to the tree on the left; every folder you add stays
there with its subfolders. Click a folder to see just its songs, ✕ to take it out
of the list (nothing is deleted). Covers, artist, album and file date come from
the songs themselves.

Your music folder
-----------------
Map a folder once with FOLDER and the app remembers it: next time a RESTORE chip
sits beside FOLDER, and one click (Chrome asks for access) reloads the whole
folder. Nothing is copied - it reads the folder where it already is.

The library itself is saved too: close the app, open it again, and your tracks are
still listed with their BPM, waveform and hot cues. Nothing is re-analysed. Track
rows point back at the files in that folder, so press RESTORE once and they play.
A file dropped in by hand has no folder to go back to: drop it in again and the app
matches it to its row instantly, analysis and all.

Audio (wav, mp3, flac, ogg, m4a, aac, wma, aiff, ape, wv, ac3, dts, mka...)
--------------------------------------------------------------------------
Same rule: anything Chrome cannot read is converted on import. Tracks longer
than about 20 minutes are refused - a whole album side is fine, a film is not.

The SYNTH tab (bottom right, beside VIDEO) is a built-in subtractive synth:
two oscillators and noise, a resonant filter, two ADSR envelopes, an LFO, glide, 12 patches
to start from, and your own saved patches. It plays through the master fader and REC.
  - Play it with the on-screen keys, the computer keyboard (A-L white keys, W-P black
    keys, Z / X shift the octave) or a MIDI keyboard. While the SYNTH tab is open the
    keyboard letters play notes instead of DJ shortcuts; the KEYS button turns that off.
  - WIDE gives the synth most of the bottom of the screen (the library shrinks to make room).
  - Mod wheel and pitch bend work on a MIDI keyboard, or with the BEND and MOD sliders.
  - LOOP MAKER (top rows of the SYNTH tab): press REC LOOP, play, press STOP. The loop is
    rendered as audio; PLAY loops it, and the numbers 1-8 under TO PAD put it on a remix pad
    (switch LOOP on in REMIX PADS so it repeats). WAV saves it as a file; SAVE keeps it
    under a name and the saved-loops list brings it back.
      CLICK     metronome in your headphones while recording (BPM box; a deck with a known BPM wins)
      COUNT-IN  one bar of count-in before recording starts
      QUANT     snaps what you play to 1/16 steps
      SNAP      rounds the loop up to whole beats (whole bars with CLICK) so it lands in time
      LAYER     the next recording plays along with the loop and is added on top of it
      UNDO      removes the last layer
      RE-SOUND  plays the last layer's notes again with the sound now on the panel

The STUDIO button (top bar) opens a full-screen music studio for making a whole song:
  - Tracks and clips on a timeline: double-click a lane to make a clip, drag to move it,
    drag its right edge to resize, right-click to delete. Drag on the ruler to set the loop.
  - Piano roll for synth tracks, step grid for the drum machine: click to add a note,
    drag to move, drag the right edge to resize, right-click to delete.
  - Every synth track has the full synth panel; the drum machine has 16 synthesized pads
    (keys Z X C V / A S D F / Q W E R / T Y U I when a drum track is selected).
  - Mixer with volume, pan, reverb and delay sends, mute and solo for every track.
  - Space = play / stop, Home = rewind, REC records what you play (keyboard or MIDI).
  - NEW, DEMO, SAVE, OPEN keep songs in this browser; EXPORT WAV renders the song to a
    file; FILE down / up saves or loads a song as a file you can send to someone.
  - The studio plays through the DJ master fader and REC, so you can record it too.
  - SOUND FILES (rain, wind, thunder, effects, any audio): drop files onto the studio, or press
    IMPORT SOUND FILES. Each one becomes a clip on an audio track (drop it on a lane to place it
    there). Drag a clip to move it, drag its edge to resize it. Select it to edit:
      GAIN, FADE IN / OUT   level and fades for that clip
      START, USE            which part of the sound file the clip plays
      LOOP + LOOP CROSSFADE repeat the used part to fill the clip; the crossfade blends the end
                            into the start so the loop has no seam (try 0.5-3 seconds)
      NORMALIZE, FIT CLIP, PREVIEW, DUPLICATE
    Each audio track has LOW CUT and HIGH CUT filters, a fader, pan and reverb/delay sends.
    The sound files are kept in this browser, so a saved song finds them again after a reload
    (FILE down / up songs do not carry the sounds; import them again on another computer).
  - EXPORT WAV... asks for: whole song or the loop range, mono or stereo, 44.1 or 48 kHz,
    16 or 24 bit, normalize level, ring-out, and SEAMLESS LOOP (folds the ring-out onto the
    start, so a loop-range export repeats with no gap).
  - BOUNCE (above the timeline): turn the selected clip, or the loop range of all tracks,
    into an audio loop on a remix pad (1-8) or a WAV file.

If nothing happens:
  Double-click  "Take DJ Over with console.cmd"  instead. Same program, messages visible.
  A file called tdj-log.txt in this folder records what it tried to do.

If Windows says "Windows protected your PC":
  Click "More info", then "Run anyway". That only happens if the folder was
  downloaded from the internet; a copy from a network folder will not ask.
