# riffbox, in depth

This document explains how riffbox actually works: what each file does, how
a seed becomes a finished song, why the code is shaped the way it is, and
where the edges are. The README is the short version. This is the version
you read when you want to change something, or when you want to be able to
explain the system without opening the code.

## What it is, and why it exists

riffbox turns a text seed into an 8-bar song. The same seed always produces
the same song, on any machine, with no samples, no API keys, and no network.
A song can be played live in the browser, printed as an ASCII step grid in
the terminal, or rendered to a WAV file.

The point of the project is the determinism, and the way it is achieved:
composition is a pure function from a seed to a data structure. Nothing in
the composition layer knows about audio. Playback, printing, and WAV
rendering are three separate consumers of that one data structure, so they
cannot disagree about what the song is. If a seed ever played differently in
the browser than it rendered to WAV, that would be a bug in a consumer, not
in the song.

There are zero dependencies. Everything is plain ES modules, so the exact
same `src/` files run in Node and in the browser. That is why `server.js`
serves the project root rather than just `web/`: the browser page imports
`../src/song.mjs` directly, and there is no build step to rewrite the path.

## Component map

| File | Responsibility |
| --- | --- |
| `src/rng.mjs` | The seeded random number generator and its helpers. The only source of randomness in composition. |
| `src/theory.mjs` | Music theory as data and integer math: scales, chord qualities, progression templates, voice leading. |
| `src/patterns.mjs` | Per-bar pattern generators for drums, bass, and melody, plus the genre table and the chord progression builder. |
| `src/song.mjs` | `compose()`, which assembles a whole song from a seed, and `events()`, which flattens a song into timed note events. |
| `src/render.mjs` | The offline synth: turns note events into PCM samples and encodes them as a WAV file. Pure math, no WebAudio. |
| `web/app.js` | The browser app: controls, the editable step grid, the WebAudio player, WAV export, share links. |
| `web/index.html` | The page: control elements, the six sequencer rows, explanatory text. |
| `web/style.css` | Page styling only. No behavior. |
| `server.js` | A zero-dependency static file server for the web app. |
| `bin/demo.mjs` | CLI: compose a song and print it as an ASCII step grid, with a determinism self-check. |
| `bin/render.mjs` | CLI: compose a song and write it to a WAV file. |
| `demo.sh` | Runs the tests, the CLI demo, and a WAV render, in that order. |
| `tests/riffbox.test.mjs` | The 19-test suite, built on `node:test`. |

The dependency direction is strict. `rng` depends on nothing. `theory`
depends on nothing. `patterns` imports from `theory`. `song` imports from
all three. `render` imports from `theory` and `song`. The web app and the
CLI tools import from `song`, `render`, and `theory`. Nothing in `src/`
imports from `web/` or `bin/`, and nothing in `src/` touches the DOM, the
filesystem, or an audio context.

## How a seed becomes a song

### The RNG

`hashSeed` runs the seed string through FNV-1a, a small 32-bit hash (offset
basis 2166136261, prime 16777619, using `Math.imul` so the multiplication
stays in 32-bit integer land). The hash feeds `mulberry32`, a compact
generator with a single 32-bit state word. `makeRng` wraps the raw stream
in the helpers the composition code actually uses:

- `float(min, max)` and `int(min, max)`, with `int` inclusive on both ends.
- `pick(arr)`, a uniform choice.
- `weighted(entries)`, where entries are `[value, weight]` pairs. It sums
  the weights, rolls once, and walks the list subtracting weights until the
  roll runs out. This one helper is behind most of the musical feel: small
  melody steps outweigh leaps, the bass root outweighs the fifth, and so on.
- `chance(p)`, a coin flip.
- `shuffle(arr)`, a Fisher-Yates shuffle on a copy. Defined for completeness;
  the current composition code does not call it.

Why these two algorithms: they are tiny, fast, identical in every
JavaScript engine because they only use 32-bit integer ops, and good enough
for choosing notes. The tradeoff is the 32-bit seed space. Two different
seed strings can hash to the same stream, and with only about 4.3 billion
possible streams, collisions stop being surprising somewhere in the tens of
thousands of seeds. For a groove box that is fine. It would not be fine for
anything security-adjacent, and nothing here pretends otherwise.

### One stream, fixed order

`compose()` creates exactly one RNG from the seed and threads it through
everything, in a fixed order:

1. Mood, if it needs choosing.
2. Scale, if it needs choosing.
3. Key, if it needs choosing.
4. Tempo, if it needs choosing.
5. The progression template pick, inside `chordProgression`.
6. For each bar, in order: drums, then bass, then melody.

This ordering is part of the output. Every draw shifts every later draw, so
adding one new random choice early in `compose()` would change the whole
song for every existing seed. Determinism here means "same seed and same
options give the same song with this code", not "a seed names a song
forever, across versions".

Pinning an option also changes the stream, because a pinned option consumes
no draws. A seed composed with the tempo left to the RNG is a different
song from the same seed with the tempo pinned, even if the pinned tempo
equals the one the RNG would have picked. The web app always pins the tempo
(the slider always has a value), so a seed typed into the web app and the
same seed typed into the CLI can produce different songs. Each interface is
self-consistent: a share link replays exactly, because it carries the same
pinned options.

One subtlety on the mood default: `defaultOptions()` sets mood to `chill`.
If the caller passes no mood key at all, the song is always chill. The web
app passes `mood: undefined` explicitly when its mood control is on Auto,
which erases the default and lets `compose()` pick from the genre's mood
list instead. An unrecognized mood string gets the same treatment.

Invalid values fall back rather than throw: an unknown genre becomes lofi,
an unknown scale is replaced by a pick from the genre's scale list, and the
key is taken modulo 12. The one place that does throw is `theory.mjs`:
`scaleNotes` and `chordFromDegree` throw on an unknown scale or chord
quality name, because those are programmer errors inside the codebase, not
user input.

### The theory layer

All pitch math is integer MIDI numbers. A note is a number like 60 (middle
C), a pitch class is that number mod 12, and frequency conversion
(`midiToFreq`, the standard `440 * 2^((m - 69) / 12)`) happens only at the
rendering edge. Working in integers makes scale membership an exact set
lookup and makes the whole composition layer trivially testable.

`SCALES` holds seven scales as semitone interval lists: major, natural
minor, dorian, phrygian, major and minor pentatonic, and blues.
`CHORD_QUALITIES` holds nine qualities as semitone offsets from a root:
major, minor, sus4, diminished triads, major7, minor7, dominant7, and the
two 9 chords. `chordFromDegree` takes a 1-based scale degree, finds that
degree's pitch class in the scale, places it at `12 * baseOctave + pitchClass`
(baseOctave 4 in practice), and stacks the quality's intervals on top.

Note what that means: the quality is applied literally, whether or not its
intervals belong to the scale. The progression templates pair degrees with
qualities that sound right together, but the code does not check that a
template chord is diatonic, and for 7th and 9th chords it usually is not,
strictly. The test suite checks diatonic behavior only for the triad
quality each degree would naturally take in major, minor, dorian, and
phrygian, which is the part the code can honestly promise.

`PROGRESSIONS` holds three 4-chord templates per mood (chill, bright, dark,
driving), each a list of scale degrees plus a quality per chord.
`chordProgression` picks one template with the RNG and cycles it across the
8 bars, so bars 1 to 4 and bars 5 to 8 have the same chords in the same
order. Each chord is labeled with `chordLabel` (a root name plus a suffix
like `m7` or `maj7`).

Voice leading is `voiceLead`. Given the previous chord's voicing, it moves
each new chord tone to whichever of (note - 12, note, note + 12) is closest
to the previous voicing's tone at the same index. It is a greedy per-tone
choice, not a search over all voicings, and it never reorders tones. That
is enough to keep pads gliding instead of jumping, at almost no code cost.
The first chord of a song has no predecessor and is used as built.

One honest limitation lives here: degrees are taken modulo the scale
length. The templates use degrees up to 7, written with 7-note scales in
mind. In a pentatonic scale (5 notes) degree 6 wraps to degree 1 and degree
7 wraps to degree 2, and in the blues scale (6 notes) degree 7 wraps to
degree 1. Songs in those scales still work, but some template chords alias
to the same root.

### The pattern generators

Everything is built on a grid of 8 bars, 16 sixteenth-note steps per bar
(`BARS` and `STEPS_PER_BAR` in `patterns.mjs`). A bar of music is plain
data: step indexes for drums, and `{ step, midi, len }` note lists for bass
and melody, with `len` in steps.

`GENRES` is the table that defines a genre's character:

| Genre | BPM | Swing | Kick density | Hat density | Moods | Scales |
| --- | --- | --- | --- | --- | --- | --- |
| lofi | 68-82 | 0.55 | 0.5 | 0.7 | chill, dark | minor, dorian, minor pentatonic |
| house | 118-126 | 0 | 1 | 0.9 | bright, driving | major, minor, dorian |
| boombap | 86-96 | 0.6 | 0.6 | 0.8 | dark, chill, driving | minor, blues, minor pentatonic |
| dnb | 168-176 | 0 | 0.6 | 1 | driving, dark | minor, phrygian, blues |

The table is not the whole story, though. `drumBar` and `bassBar` also
branch on the genre name for their signature moves, so a new genre added to
the table alone gets the generic syncopated behavior, not a feel of its
own. See the extension notes below.

`drumBar(rng, genre, density)` returns `{ kick, snare, hat, openHat }` as
step index arrays, built on two invariants that the tests enforce: the kick
always contains step 0, and the snare always contains the genre's backbeat
steps (4 and 12 in every current genre). Around those anchors:

- House adds kicks at 4, 8, and 12: four on the floor. Other genres roll
  each of the syncopation candidates (3, 6, 7, 10, 11, 14) with probability
  `kickDensity * density`, weighted 1.2x in the second half of the bar and
  0.8x in the first, capped at 0.95. Drum and bass then gets an extra 50
  percent chance of a kick at step 7.
- Closed hats roll on every even step at `hatDensity * density`.
- Open hats: house and drum and bass roll steps 2, 6, 10, and 14 at 0.6
  times density. Lofi and boom-bap instead get a 40 percent chance of a
  single open hat at step 6 or 14.
- Drum and bass adds ghost snares at steps 7 and 15, each at 40 percent,
  for the breakbeat feel. Ghosts ignore the density multiplier.

`bassBar(rng, chordRootMidi, genre, density)` plays the chord root dropped
24 semitones (two octaves below the pad voicing's first tone). House plays
on every even step; other genres use the steps 0, 3, 6, 8, 10, 11, 14.
Step 0 always sounds; the rest roll at 0.55 times density. Pitch is a
weighted pick: the root (weight 6), the fifth above it (2), the octave
(1.5), and the root plus 3 semitones (0.5). Note lengths are 1 step, or 2
steps a third of the time. That root-plus-3 color note is a fixed minor
third regardless of the chord's quality, so over a major chord it rubs
against the chord's major third in the pad. It is rare (weight 0.5 of 10),
and it is a real property of the current code, not a designed voicing rule.

`melodyBar(rng, scaleMidiNotes, density)` is the random walk. The walk
lives on scale degree indexes spanning two octaves of the scale, and it
starts in the middle of that range on every bar. Each iteration either
rests (probability `0.35 * (1 - density * 0.5)`, advancing 1 or 2 steps) or
plays a note:

- The move is a weighted pick: steps of 1 are most likely (weight 4 each
  direction), staying put has weight 2, steps of 2 have weight 1, and leaps
  of 3 are rare (weight 0.4).
- Mean reversion: if the walk drifts more than 2 degrees above or below
  the center, it is pulled back by 1 or 2 degrees. Then it is clamped to
  the range.
- The degree maps back to a MIDI note one octave above the scale's base
  octave, plus another 12 semitones per wrapped octave.
- Note length is weighted toward 1 step (weights: 1 step 3, 2 steps 2,
  3 steps 0.6, 4 steps 0.4), clamped so the note ends inside the bar, and
  after each note there is a 30 percent chance of an extra step of space.

The walk is stateless across bars. Each bar restarts at the center degree,
so melodies have local shape (small moves, rests, a pull home) but no
memory: no motif comes back in bar 6 because it appeared in bar 2. That is
the main musical limitation of the current design, and it is a deliberate
tradeoff for keeping `melodyBar` a small pure function.

### Arrangement: sections and density

`compose()` shapes the 8 bars into three sections, and each section scales
how busy the generators are:

| Bars | Drums | Bass | Melody |
| --- | --- | --- | --- |
| 0-1 (intro) | 0.5 | 0.6 | 0.4 |
| 2-5 (main) | 1 | 1 | 1 |
| 6-7 (outro) | 0.6 | 0.7 | 0.6 |

Density is just a probability multiplier handed to each generator, so the
arrangement needs no separate pattern logic: the intro is the same kind of
bar as the main section, only sparser. The section table also carries a
`chords` density, but nothing reads it: the pad always plays the full bar.
Treat that field as a leftover, not a feature.

### The song object and the event list

`compose()` returns the song as one plain object: the seed, genre and its
label, mood, key name, scale name and label, bpm, swing, `stepSeconds`
(`60 / bpm / 4`, the length of one 16th note), `durationSeconds` (128
steps), the 8 chord labels, and `barsData`. Each entry of `barsData` holds
the bar's chord label, its voice-led chord notes, and the drum, bass, and
melody patterns for that bar. `describe()` renders the one-line summary
("Lo-fi in D Minor pentatonic at 79 BPM, chill mood, progression ...") that
every interface shows.

`events(song)` is the bridge between composition and sound. It flattens
`barsData` into a time-sorted list of `{ at, midi, len, track, velocity }`:

- Swing is applied here, and only here: any event on an odd step is delayed
  by `swing * stepSeconds * 0.5`. With lofi swing at 0.55 that is a delay of
  about 28 percent of a step on every off-beat 16th. The grid data itself
  stays unswung, which is why the web grid can show plain steps.
- Drums get fixed General MIDI note numbers (kick 36, snare 38, hat 42,
  open hat 46) and fixed lengths in seconds and per-track velocities (kick
  1, snare 0.9, hat 0.5, open hat 0.6). The renderers mostly key off the
  track name; the number matters for the offline renderer's noise seed.
- Bass and lead notes keep their composed pitches, with lengths converted
  to seconds and shortened to 90 percent so notes separate slightly.
- The pad becomes one event per chord tone at step 0 of each bar, at
  velocity 0.35, lasting 95 percent of the bar.

Anything that makes sound consumes this event list, never `barsData`
directly. That is the seam the whole system hangs on.

## A full run, three ways

CLI demo (`node bin/demo.mjs riff-42 lofi`): compose the song, compose it
again, and compare the two objects with `JSON.stringify` as a printed
PASS/FAIL determinism check. Then print the description, the per-track
event counts from `events()`, an ASCII grid (one row per track, `X` for an
on step, bars side by side), and the actual note names for bar 3's bass and
lead.

Web playback: `regenerate()` reads the controls, calls `compose()`, draws
the grid from `barsData`, and writes the share hash. Pressing play computes
`events(song)` once, then a lookahead scheduler (a 25 ms interval that
schedules every event falling in the next 0.12 seconds) feeds WebAudio
voices, while a `requestAnimationFrame` loop derives the playhead position
from the audio clock and highlights the current step and chord. When the
event list runs out, the start time advances by the song's duration and
playback loops.

WAV export (browser button or `node bin/render.mjs`): `renderWav(song)`
runs the offline renderer over the same `events()` output and hands back a
complete WAV file as an `ArrayBuffer`. In the browser it becomes a download
named `<seed>-<genre>.wav`. The CLI writes the same bytes to disk.

## Two synths, one event list

There are two independent implementations of the instruments, and keeping
them straight matters:

The offline renderer (`src/render.mjs`) is pure math over a `Float32Array`
at 44,100 Hz, mono. `renderVoice` writes one event into the mix buffer with
an exponential decay envelope, at a per-track decay rate (hats die fast at
60, pads ring at 0.8). The voices:

- Kick: a sine whose pitch falls from 150 Hz to 50 Hz exponentially. The
  event's MIDI number is ignored; the thump is the pitch drop.
- Snare: a 190 Hz sine burst plus noise, each with its own faster decay,
  under the track envelope.
- Hat and open hat: noise passed through a one-sample difference (a crude
  highpass), which is what makes it bright and short.
- Bass: a sawtooth at pitch plus a square wave an octave down.
- Pad: two saws, one detuned by a factor of 1.005, with a 0.4 second attack
  swell so chords fade in.
- Lead: a triangle wave plus a sine one octave up at lower weight.

Noise in the offline renderer comes from a mulberry32 generator seeded per
voice from `midi * 7919 + startSample`. That is what makes renders
reproducible sample-for-sample: the noise a snare makes is a function of
which note it is and where it sits, not of when the render ran. One quirk
to know: `makeNoise` maintains a lowpass state variable as it goes, but
returns the raw white noise; the filtered value is computed and never used.
The hats get their brightness from the differencing step instead.

After all voices are summed, `renderSong` runs a feedback delay over the
whole mix (0.375 seconds, feedback 0.35, wet level 0.25), then soft-clips
every sample through `tanh(x * 0.8)`, and if the resulting peak exceeds 0.9
it scales the whole buffer down so the peak is exactly 0.9. It never scales
up. The buffer includes 1.5 seconds of tail past the song's end for the
delay to die into. `encodeWav` writes the standard 44-byte RIFF header and
16-bit PCM samples, clamped to (-1, 1).

The WebAudio player (`web/app.js`) re-implements the same voices with
oscillator and filter nodes: the kick is the same pitch drop done with
`exponentialRampToValueAtTime`, the snare is bandpassed noise at 1800 Hz
with no tone component, hats are noise highpassed at 7500 Hz, the bass is a
saw through a 900 Hz lowpass, pads are two saws detuned by plus and minus
4 cents through a 1400 Hz lowpass, and the lead is a single triangle. Its
feedback delay is a dotted eighth at the song's tempo (`60 / bpm * 0.75`
seconds), and only the lead and pad are sent to it. Its noise is a single
half-second buffer of `Math.random()` noise, created once and reused by
every drum hit.

So "the WAV is exactly the song you heard" is true at the level that
matters here: same seed, same notes, same timing, same arrangement. It is
not sample-identical audio. The two synths approximate each other, the live
noise is random, the offline delay is fixed at 0.375 seconds while the live
delay follows the tempo, and the offline delay covers the whole mix while
the live delay only carries lead and pad. A track added or changed in one
synth has to be mirrored in the other by hand.

Why two synths at all: live playback needs scheduled, low-latency voices
tied to an audio clock, and offline rendering needs a function from events
to samples that can run in a test with no audio device. Sharing one
implementation would mean giving up one of those. The price is the drift
described above, paid knowingly.

## The web app, in detail

The step grid is 6 rows (kick, snare, hat, bass, lead, pad) by 128 cells,
one button per step, rebuilt from `barsData` on every `regenerate()`. The
hat row displays closed and open hats merged into one set of steps, because
two rows of hats would be hard to read.

Editing mutates `song.barsData` in place, and since both play and export
recompute `events(song)` from `barsData`, edits are heard and exported
without any extra wiring. The toggle rules are chosen so an edited note can
never clash with the harmony:

- Drums toggle the step in or out of the drum arrays, kept sorted.
- A bass note toggled on plays the bar's chord root, two octaves down (the
  same convention `bassBar` uses), length 1 step.
- A lead note toggled on plays the bar's second chord tone, one octave up,
  length 2 steps. The second tone of a chord voicing is its third, so the
  note is consonant by construction.
- The pad row is display-only: it shows step 0 of each bar and ignores
  clicks.

Two editing quirks worth knowing. First, the hat row's merge is display
only: toggling a step edits the closed-hat array, so a step that is on
because of an open hat does not actually turn the open hat off; the cell
just changes appearance until the next regenerate. Second, edits live only
in the in-memory song object. Regenerating (any control change, including
dragging the tempo slider, which regenerates on every input event) throws
them away, and share links do not carry them: a link holds seed, genre,
mood, key, and tempo, so the recipient hears the unedited song.

Playback details: the `AudioContext`, master gain (0.8), and delay are
created lazily on the first play. Stopping clears the scheduler and the
playhead, but voices already scheduled are not cut off; most are short and
ring out quickly, while a pad voice can keep sounding for the rest of its
bar, which is a few seconds at slow tempos. The tempo slider's range is 60 to
180 BPM regardless of genre, so the web app can push a song outside its
genre's natural tempo range in a way the CLI cannot.

`server.js` is 35 lines of `node:http`: it maps `/` to `web/index.html`,
serves files from the project root with a small extension-to-MIME table,
strips leading `../` segments after normalizing the path, and answers 404
for anything it cannot read. The port is `PORT` or 4197. It has no caching,
no logging, and no tests; it is a local demo server, not a deployment
artifact.

## State: what is kept where

Almost nothing is stored, which is a design choice worth stating plainly:

- The song exists only as an in-memory object, in the CLI process or the
  page. There is no database, no file format for songs, and no
  `localStorage`.
- The RNG state is a single integer inside a closure, alive only during
  one `compose()` call.
- The shareable state of a song is its seed plus the pinned options,
  carried in the URL hash by the web app. That works only because
  composition is deterministic: the hash stores a recipe, not data.
- The only file the system ever writes is the WAV output (`bin/render.mjs`,
  or the browser download). WAV files are gitignored in this repo.

## Tests: what they establish, and what they do not

`tests/riffbox.test.mjs` has 19 tests, run with `node --test` (via
`npm test`, or as the first step of `demo.sh`). Grouped by what they prove:

- RNG: the same seed produces the same 50-value stream, and different seeds
  diverge, including at the hash level.
- Theory: A4 is 440 Hz and MIDI 60 names C4; scales have the right lengths
  and C major spells out exactly; diatonic triads stay inside the scale for
  every degree of major, minor, dorian, and phrygian; 7th and 9th chords
  build the right number of notes; voice leading keeps each tone within 12
  semitones of its predecessor in the case tested.
- Patterns: across all four genres and 20 seeds each, the kick always
  contains step 0, the snare always contains 4 and 12, and every drum step
  is in range; bass notes from a root of 60 stay below 60; melody notes
  stay in the scale across 10 bars; a progression has 8 chords with at
  least 3 notes and a label each.
- Song: the same seed and options compose a deep-equal song, and a
  different seed composes a different one; every genre composes an 8-bar
  song with its bpm inside the genre's range; `events()` output for a house
  song is sorted, in range, longer than 100 events, and covers kick, snare,
  hat, bass, pad, and lead.
- Render: the WAV header is byte-checked (RIFF, WAVE, PCM format, mono,
  44,100 Hz) and its total length matches the song duration plus the 1.5
  second tail exactly; the same song renders deep-equal sample arrays
  twice; a house render is neither silent (peak above 0.2, mean energy
  above 0.001) nor clipping (peak at most 1); `encodeWav` round-trips known
  sample values at a small size.

The limits matter as much as the coverage:

- Nothing tests how the music sounds. "Melody notes stay in scale" is
  checkable; "the melody is good" is not, and the suite does not pretend
  otherwise.
- `web/app.js` and `server.js` have no tests at all. The WebAudio voices,
  the scheduler, the grid editing, and the server are exercised only by
  using the page.
- Swing timing is never asserted directly. Event tests check sortedness
  and range, which swing cannot break, but no test pins the actual offset
  of an odd step.
- Render determinism is proven within one process on one machine. The
  integer RNG is portable by construction, but the renderer also uses
  `Math.sin`, `Math.exp`, and `Math.tanh`, whose last-bit results are a
  property of the JavaScript engine. In practice the same Node version
  renders the same samples anywhere; the test cannot promise more than
  that.
- The open hat track is not required by the events test, and the duplicate
  kick described below is not caught by anything, because the kick checks
  use membership, not counts.

## Extending it

Add a genre: add an entry to `GENRES` in `src/patterns.mjs` (bpm range,
moods, scales, swing, densities, backbeat steps) and an `<option>` to the
genre select in `web/index.html`. That is enough to compose and render. To
give it a feel of its own rather than the generic syncopated fallback, add
branches where the existing genres have theirs: the kick pattern and open
hat treatment in `drumBar`, the step set in `bassBar`.

Add a scale: add an entry to `SCALES` in `src/theory.mjs` and list it in
the `scales` array of whichever genres should use it. Chord building,
labels, and melody generation pick it up automatically. Keep the
progression wrap-around in mind if the scale has fewer than 7 notes.

Add a mood: add templates to `PROGRESSIONS` in `src/theory.mjs`, add the
name to `MOODS` in `src/song.mjs`, and add an `<option>` to the mood select
in `web/index.html`.

Add a chord quality: add its intervals to `CHORD_QUALITIES` and its suffix
to the map in `chordLabel`. Without the suffix the label silently falls
back to the plain root name.

Add a track: this is the expensive one, because a track crosses every
layer. It needs a pattern generator or an `events()` mapping in
`src/song.mjs`, a voice and a decay entry in `src/render.mjs`, a voice in
`web/app.js` plus a `TRACKS` entry, a `trackSteps` and `toggleCell` case,
and a row in `web/index.html`. The event object (`{ at, midi, len, track,
velocity }`) is the contract; nothing else about the layers needs to change
shape.

Add a consumer: call `compose(seed, options)` and then either read
`barsData` (step-level detail) or `events(song)` (performance-ready). A
MIDI exporter, for example, would need only the event list: it already has
times in seconds, MIDI pitches, lengths, and velocities, and the drum
events already carry General MIDI note numbers.

Change the composition: expect every seed's song to change if you add,
remove, or reorder RNG draws in `compose()` or the generators. That is the
known cost of the single-stream design. If stable songs across versions
ever became a requirement, the fix would be to give each bar or each track
its own RNG seeded from the song seed plus its position, so one generator's
draws cannot shift another's.

## Known limitations, plainly

- Songs are always 8 bars, one chord per bar, built from a 4-chord template
  played twice. There are no bridges, key changes, or longer forms.
- The melody has no memory across bars (see the pattern notes above), and
  no motif or repetition is ever constructed on purpose.
- Drum and bass can produce a doubled kick at step 7: step 7 is in the
  syncopation candidate list, and the genre's extra kick roll pushes step 7
  again without checking. The grid hides it (it stores steps in a set), but
  `events()` emits both hits, so that kick plays twice as loud. Rare, real,
  and unfixed.
- Pinning different options changes the RNG stream, so the same seed is
  only the same song under the same options (see the RNG section). The web
  app and the CLI pin different things by default.
- The offline and live synths are approximations of each other, not copies.
  Timbre, delay behavior, and noise differ in the ways listed in the synth
  section.
- Rendering is mono, 16-bit, 44,100 Hz, whole-song in memory. Fine at 8
  bars (a render is a few megabytes); not a design that streams or scales
  to album lengths.
- The render tail is a fixed 1.5 seconds past the song's end, whatever the
  tempo or the delay settings. It is a constant someone picked, not a value
  derived from how long the delay actually takes to fade.
- Genre character is split between the `GENRES` table and name checks in
  the generators, so the table alone does not tell you how a genre plays.
- The server is a local convenience. It does no caching and should not be
  exposed to a network as-is.

## Running it

Node 18 or newer, nothing to install.

```bash
npm test                                   # the 19 tests
node bin/demo.mjs <seed> [genre]           # ASCII step grid for a song
node bin/render.mjs <seed> [genre] [out]   # write a WAV (default <seed>-<genre>.wav)
node server.js                             # web app at http://localhost:4197 (PORT overrides)
sh demo.sh                                 # tests, demo, and a render of riff-42 lofi
```
