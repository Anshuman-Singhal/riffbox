# riffbox

A generative groove box: type a seed, get a song. Every seed is a different
groove, and the same seed always plays the same song, on every machine, with
no API keys, no samples, and no network.

The idea is deterministic generative music. A seeded RNG drives the key, the
chord progression, a random-walk melody, and syncopated drum patterns per
genre. The browser plays it live with WebAudio synthesis, and the same note
events render offline to a real WAV file through a pure-JavaScript synth, so
the file you download is exactly the song you heard.

For the deep version (how the RNG stream is ordered, how the pattern
generators and the two synths work, what the tests do and do not prove, and
the known limitations), read [ARCHITECTURE.md](ARCHITECTURE.md).

## What it does

- **Seeded composition.** `compose('riff-42', { genre: 'lofi' })` returns a
  full 8-bar song: key, scale, tempo, swing, chord progression, and per-bar
  drum, bass, melody, and pad patterns. Same seed, same song, verified by
  test.
- **Real music theory, not random notes.** Scales (major, minor, dorian,
  phrygian, pentatonics, blues), diatonic chord qualities, and voice-led pad
  voicings so chords move smoothly instead of jumping around the keyboard.
- **Melodies that wander without drifting.** A random walk over scale degrees
  with mean reversion toward the middle of the range, plus rests as part of
  the melody, so phrases breathe.
- **Four genres with distinct feels.** Lo-fi (swing, jazzy 7ths), house
  (four on the floor), boom-bap (syncopated kicks), drum and bass
  (breakbeat ghost snares). Each genre has its own tempo range, drum
  density, and scale palette.
- **Arrangement with sections.** Intro bars are sparse, the middle is full,
  the outro thins out again, so a 24-second song has shape instead of
  looping the same density for 8 bars.
- **Editable step sequencer.** The web app shows every track as a grid of
  128 steps. Click any cell to toggle it: drums toggle in place, bass uses
  the chord root, lead uses the chord third so a toggled-on note is always
  consonant. Your edits play live and export with the WAV.
- **Offline WAV rendering.** A pure-math synth (oscillators with envelopes,
  pitch-dropping kick, filtered-noise hats and snare, detuned pad saws,
  feedback delay) renders the song to 16-bit PCM WAV in Node and in the
  browser. No WebAudio needed, so the render is deterministic and testable.
- **Shareable songs.** The URL hash carries seed, genre, mood, key, and
  tempo, so a link always replays the same song.

## Run it (under 5 minutes)

Requires Node 18 or newer. Nothing to install.

```bash
sh demo.sh
```

That runs the 19-test suite, prints a song as an ASCII step sequencer, and
renders `riff-42-lofi.wav`. For the web groove box:

```bash
node server.js
```

Then open http://localhost:4197. Try seeds `midnight-drive`, `sunrise-7`,
`basement-tape`, or `neon-rain`, or type your own.

Other commands:

```bash
node bin/demo.mjs <seed> [genre]        # print a song as a step grid
node bin/render.mjs <seed> [genre] [out.wav]  # render a song to WAV
npm test                                  # test suite
```

## How it works

- `src/rng.mjs`: mulberry32 seeded RNG with pick, weighted choice, and
  shuffle helpers. The seed string is hashed with FNV-1a first.
- `src/theory.mjs`: notes, scales, chord construction from scale degrees,
  and voice leading (each chord tone placed in the octave closest to the
  previous voicing).
- `src/patterns.mjs`: per-genre drum patterns (kick always on the downbeat,
  snare on the backbeat), bass lines that walk the chord root, and the
  melody random walk.
- `src/song.mjs`: `compose()` assembles the song object; `events()` flattens
  it into timed note events with swing applied to off-beat steps.
- `src/render.mjs`: offline PCM renderer plus WAV encoder. Deterministic
  noise source, so the same song renders the same samples every time.
- `web/app.js`: WebAudio player with a lookahead scheduler, the editable
  step grid, and WAV export through the same renderer the CLI uses.
- `server.js`: zero-dependency static server for the web app.

## What a recruiter should notice

This is a small system with real invariants, not a demo that happens to make
sound. Composition is pure data, separated from playback and rendering, so
three different consumers (CLI demo, web player, WAV renderer) agree on what
a song is. Determinism is a tested property, not a hope: the same seed
composes the same song object and renders the same samples. Music theory is
encoded as data (scale intervals, chord qualities, progression templates)
and enforced by tests (melody notes stay in scale, diatonic chords stay
diatonic, the kick always lands on the downbeat). And the whole thing ships
with zero dependencies and zero keys, which is the point: a generative
system you can actually run, inspect, and reason about.

## Tech stack

Node.js 18+ (ES modules, `node:test`), WebAudio, vanilla HTML/CSS/JS.
Zero dependencies.
