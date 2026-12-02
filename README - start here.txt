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

If nothing happens:
  Double-click  "Take DJ Over with console.cmd"  instead. Same program, messages visible.
  A file called tdj-log.txt in this folder records what it tried to do.

If Windows says "Windows protected your PC":
  Click "More info", then "Run anyway". That only happens if the folder was
  downloaded from the internet; a copy from a network folder will not ask.
