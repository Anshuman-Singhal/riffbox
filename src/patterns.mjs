// Pattern generators: drums, bass, chords, melody.
// A song is 8 bars of 16 steps (16th notes). Every generator takes the
// seeded RNG, so the same seed always produces the same patterns.

import { chordFromDegree, chordLabel, voiceLead, PROGRESSIONS } from './theory.mjs';

export const STEPS_PER_BAR = 16;
export const BARS = 8;

// Genre presets: tempo range, drum feel, default mood and scale.
export const GENRES = {
  lofi: {
    label: 'Lo-fi',
    bpm: [68, 82],
    moods: ['chill', 'dark'],
    scales: ['minor', 'dorian', 'minorPentatonic'],
    swing: 0.55,
    kickDensity: 0.5,
    hatDensity: 0.7,
    snareOn: [4, 12],
  },
  house: {
    label: 'House',
    bpm: [118, 126],
    moods: ['bright', 'driving'],
    scales: ['major', 'minor', 'dorian'],
    swing: 0,
    kickDensity: 1,
    hatDensity: 0.9,
    snareOn: [4, 12],
  },
  boombap: {
    label: 'Boom-bap',
    bpm: [86, 96],
    moods: ['dark', 'chill', 'driving'],
    scales: ['minor', 'blues', 'minorPentatonic'],
    swing: 0.6,
    kickDensity: 0.6,
    hatDensity: 0.8,
    snareOn: [4, 12],
  },
  dnb: {
    label: 'Drum and bass',
    bpm: [168, 176],
    moods: ['driving', 'dark'],
    scales: ['minor', 'phrygian', 'blues'],
    swing: 0,
    kickDensity: 0.6,
    hatDensity: 1,
    snareOn: [4, 12],
  },
};

// One bar of drums. Returns { kick, snare, hat, openHat } as arrays of step
// indexes (0-15). Kick always lands on step 0: the downbeat is sacred.
export function drumBar(rng, genre, density = 1) {
  const g = GENRES[genre];
  const kick = [0];
  const snare = [...g.snareOn];
  const hat = [];
  const openHat = [];

  if (genre === 'house') {
    kick.push(4, 8, 12); // four on the floor
  } else {
    // Syncopated kick candidates, denser in the second half of the bar.
    const candidates = [3, 6, 7, 10, 11, 14];
    for (const step of candidates) {
      const p = g.kickDensity * density * (step >= 8 ? 1.2 : 0.8);
      if (rng.chance(Math.min(p, 0.95))) kick.push(step);
    }
    if (genre === 'dnb' && rng.chance(0.5)) kick.push(7);
  }

  for (let step = 0; step < 16; step += 2) {
    if (rng.chance(g.hatDensity * density)) hat.push(step);
  }
  if (genre === 'house' || genre === 'dnb') {
    for (let step = 2; step < 16; step += 4) {
      if (rng.chance(0.6 * density)) openHat.push(step);
    }
  } else if (rng.chance(0.4)) {
    openHat.push(rng.pick([6, 14]));
  }

  // DnB gets a ghost snare or two for the breakbeat feel.
  if (genre === 'dnb') {
    for (const step of [7, 15]) {
      if (rng.chance(0.4)) snare.push(step);
    }
  }

  return { kick, snare, hat, openHat };
}

// One bar of bass: walks the chord root with rhythmic movement and the
// occasional fifth or octave jump. Returns [{ step, midi, len }].
export function bassBar(rng, chordRootMidi, genre, density = 1) {
  const notes = [];
  const root = chordRootMidi - 24; // two octaves below the pad voicing
  const fifth = root + 7;
  const octave = root + 12;
  const steps = genre === 'house' ? [0, 2, 4, 6, 8, 10, 12, 14] : [0, 3, 6, 8, 10, 11, 14];
  for (const step of steps) {
    const p = step === 0 ? 1 : 0.55 * density;
    if (!rng.chance(p)) continue;
    const midi = rng.weighted([
      [root, 6],
      [fifth, 2],
      [octave, 1.5],
      [root + 3, 0.5],
    ]);
    notes.push({ step, midi, len: rng.pick([1, 1, 2]) });
  }
  return notes;
}

// One bar of melody: a random walk over scale degrees with phrase shape.
// The walk has a pull back toward the middle of the range (mean reversion),
// so melodies wander but do not drift off the keyboard. Rests are part of
// the melody: sparse bars breathe. Returns [{ step, midi, len }].
export function melodyBar(rng, scaleMidiNotes, density = 1) {
  const notes = [];
  const low = 0;
  const high = scaleMidiNotes.length * 2 - 1; // two octaves of the scale
  let degree = Math.floor((low + high) / 2);
  let step = 0;
  while (step < 16) {
    const restChance = 0.35 * (1 - density * 0.5);
    if (rng.chance(restChance)) {
      step += rng.pick([1, 2]);
      continue;
    }
    // Random walk: small steps are likely, leaps are rare.
    const move = rng.weighted([
      [-2, 1], [-1, 4], [0, 2], [1, 4], [2, 1], [3, 0.4], [-3, 0.4],
    ]);
    degree += move;
    // Mean reversion toward the center degree.
    const center = Math.floor((low + high) / 2);
    if (degree > center + 2) degree -= rng.int(1, 2);
    if (degree < center - 2) degree += rng.int(1, 2);
    degree = Math.max(low, Math.min(high, degree));
    const octave = Math.floor(degree / scaleMidiNotes.length);
    const scaleIndex = degree % scaleMidiNotes.length;
    const midi = scaleMidiNotes[scaleIndex] + 12 * octave + 12; // sing an octave up
    const len = rng.weighted([[1, 3], [2, 2], [3, 0.6], [4, 0.4]]);
    notes.push({ step, midi, len: Math.min(len, 16 - step) });
    step += len + (rng.chance(0.3) ? 1 : 0);
  }
  return notes;
}

// Build the chord progression for the song: 8 bars, one chord per bar,
// cycling the 4-chord template. Returns [{ bar, degree, quality, notes, label }].
export function chordProgression(rng, rootMidi, scaleName, mood) {
  const template = rng.pick(PROGRESSIONS[mood] ?? PROGRESSIONS.chill);
  const bars = [];
  let prevVoicing = null;
  for (let bar = 0; bar < BARS; bar++) {
    const i = bar % template.degrees.length;
    const degree = template.degrees[i];
    const quality = template.qualities[i];
    const raw = chordFromDegree(rootMidi, scaleName, degree, quality, 4);
    const notes = voiceLead(raw, prevVoicing);
    prevVoicing = notes;
    bars.push({
      bar,
      degree,
      quality,
      notes,
      label: chordLabel(rootMidi, scaleName, degree, quality),
    });
  }
  return bars;
}