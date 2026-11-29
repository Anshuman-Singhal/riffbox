// Compose a full song from a seed and options.
// A song is pure data: no audio, no DOM, no side effects. The same seed and
// options always produce the identical song object, which the web player,
// the CLI demo, and the WAV renderer all consume.

import { makeRng } from './rng.mjs';
import { NOTE_NAMES, SCALES, scaleNotes, midiToName } from './theory.mjs';
import {
  BARS,
  STEPS_PER_BAR,
  GENRES,
  drumBar,
  bassBar,
  melodyBar,
  chordProgression,
} from './patterns.mjs';

export const MOODS = ['chill', 'bright', 'dark', 'driving'];

export function defaultOptions() {
  return { genre: 'lofi', mood: 'chill', key: null, scale: null, bpm: null, seed: 'riff-42' };
}

// Sections shape the arrangement: intro is sparse, the middle is full,
// the outro thins out again. Density multiplies how busy each track is.
const SECTIONS = [
  { bars: [0, 1], drums: 0.5, bass: 0.6, melody: 0.4, chords: 1 },
  { bars: [2, 3, 4, 5], drums: 1, bass: 1, melody: 1, chords: 1 },
  { bars: [6, 7], drums: 0.6, bass: 0.7, melody: 0.6, chords: 1 },
];

function sectionForBar(bar) {
  return SECTIONS.find((s) => s.bars.includes(bar)) ?? SECTIONS[1];
}

export function compose(seed, options = {}) {
  const opts = { ...defaultOptions(), ...options, seed: String(seed) };
  const rng = makeRng(opts.seed);

  const genre = GENRES[opts.genre] ? opts.genre : 'lofi';
  const g = GENRES[genre];
  const mood = MOODS.includes(opts.mood) ? opts.mood : rng.pick(g.moods);
  const scaleName = opts.scale && SCALES[opts.scale] ? opts.scale : rng.pick(g.scales);
  const keyPc = opts.key !== null && opts.key !== undefined
    ? (Number(opts.key) % 12)
    : rng.int(0, 11);
  const rootMidi = 60 + keyPc; // tonic in octave 4
  const bpm = opts.bpm ?? rng.int(g.bpm[0], g.bpm[1]);
  const swing = g.swing;

  const scaleMidi = scaleNotes(rootMidi, scaleName);
  const chords = chordProgression(rng, rootMidi, scaleName, mood);

  const bars = [];
  for (let bar = 0; bar < BARS; bar++) {
    const section = sectionForBar(bar);
    const chord = chords[bar];
    bars.push({
      bar,
      chord: chord.label,
      chordNotes: chord.notes,
      drums: drumBar(rng, genre, section.drums),
      bass: bassBar(rng, chord.notes[0], genre, section.bass),
      melody: melodyBar(rng, scaleMidi, section.melody),
    });
  }

  const stepSeconds = 60 / bpm / 4; // one 16th note
  return {
    seed: opts.seed,
    genre,
    genreLabel: g.label,
    mood,
    key: NOTE_NAMES[keyPc],
    scale: scaleName,
    scaleLabel: SCALES[scaleName].label,
    bpm,
    swing,
    bars: BARS,
    stepsPerBar: STEPS_PER_BAR,
    stepSeconds,
    durationSeconds: BARS * STEPS_PER_BAR * stepSeconds,
    progression: chords.map((c) => c.label),
    barsData: bars,
  };
}

// Flatten a song into a list of note events the renderers can play.
// Each event: { at (seconds), midi, len (seconds), track, velocity }.
export function events(song) {
  const out = [];
  const { stepSeconds, swing } = song;
  const swingOffset = (step) => (step % 2 === 1 ? swing * stepSeconds * 0.5 : 0);

  song.barsData.forEach((barData, bar) => {
    const barStart = bar * 16 * stepSeconds;
    const at = (step) => barStart + step * stepSeconds + swingOffset(step);

    for (const step of barData.drums.kick) out.push({ at: at(step), track: 'kick', midi: 36, len: 0.2, velocity: 1 });
    for (const step of barData.drums.snare) out.push({ at: at(step), track: 'snare', midi: 38, len: 0.15, velocity: 0.9 });
    for (const step of barData.drums.hat) out.push({ at: at(step), track: 'hat', midi: 42, len: 0.05, velocity: 0.5 });
    for (const step of barData.drums.openHat) out.push({ at: at(step), track: 'openHat', midi: 46, len: 0.25, velocity: 0.6 });

    for (const n of barData.bass) {
      out.push({ at: at(n.step), track: 'bass', midi: n.midi, len: n.len * stepSeconds * 0.9, velocity: 0.9 });
    }
    for (const midi of barData.chordNotes) {
      out.push({ at: at(0), track: 'pad', midi, len: 16 * stepSeconds * 0.95, velocity: 0.35 });
    }
    for (const n of barData.melody) {
      out.push({ at: at(n.step), track: 'lead', midi: n.midi, len: n.len * stepSeconds * 0.9, velocity: 0.75 });
    }
  });

  out.sort((a, b) => a.at - b.at);
  return out;
}

export function describe(song) {
  return `${song.genreLabel} in ${song.key} ${song.scaleLabel} at ${song.bpm} BPM, ` +
    `${song.mood} mood, progression ${song.progression.slice(0, 4).join(' - ')}`;
}

export { midiToName };
