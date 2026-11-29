// Music theory: notes, scales, chords, progressions.
// All pitch math is integer MIDI numbers, so it is exact and testable.

export const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const SCALES = {
  major: { intervals: [0, 2, 4, 5, 7, 9, 11], label: 'Major' },
  minor: { intervals: [0, 2, 3, 5, 7, 8, 10], label: 'Natural minor' },
  dorian: { intervals: [0, 2, 3, 5, 7, 9, 10], label: 'Dorian' },
  phrygian: { intervals: [0, 1, 3, 5, 7, 8, 10], label: 'Phrygian' },
  majorPentatonic: { intervals: [0, 2, 4, 7, 9], label: 'Major pentatonic' },
  minorPentatonic: { intervals: [0, 3, 5, 7, 10], label: 'Minor pentatonic' },
  blues: { intervals: [0, 3, 5, 6, 7, 10], label: 'Blues' },
};

// Chord qualities as semitone offsets above the root.
export const CHORD_QUALITIES = {
  major: [0, 4, 7],
  minor: [0, 3, 7],
  major7: [0, 4, 7, 11],
  minor7: [0, 3, 7, 10],
  dominant7: [0, 4, 7, 10],
  minor9: [0, 3, 7, 10, 14],
  major9: [0, 4, 7, 11, 14],
  sus4: [0, 5, 7],
  diminished: [0, 3, 6],
};

// Progression templates per mood, as scale degrees (1-based) plus quality.
// Degrees are relative to the tonic of the chosen scale.
export const PROGRESSIONS = {
  chill: [
    { degrees: [1, 6, 4, 5], qualities: ['major7', 'minor7', 'major7', 'dominant7'] },
    { degrees: [1, 3, 6, 4], qualities: ['major7', 'minor7', 'minor7', 'major7'] },
    { degrees: [6, 4, 1, 5], qualities: ['minor7', 'major7', 'major7', 'dominant7'] },
  ],
  bright: [
    { degrees: [1, 5, 6, 4], qualities: ['major', 'major', 'minor', 'major'] },
    { degrees: [1, 4, 6, 5], qualities: ['major', 'major', 'minor', 'major'] },
    { degrees: [1, 6, 2, 5], qualities: ['major', 'minor', 'minor', 'dominant7'] },
  ],
  dark: [
    { degrees: [1, 7, 6, 5], qualities: ['minor', 'major', 'major', 'major'] },
    { degrees: [1, 6, 3, 7], qualities: ['minor', 'minor', 'major', 'major'] },
    { degrees: [1, 3, 7, 6], qualities: ['minor', 'major', 'major', 'minor'] },
  ],
  driving: [
    { degrees: [1, 1, 6, 4], qualities: ['minor', 'minor', 'major', 'major'] },
    { degrees: [1, 7, 5, 6], qualities: ['minor', 'major', 'major', 'major'] },
    { degrees: [1, 4, 1, 5], qualities: ['minor', 'major', 'minor', 'major'] },
  ],
};

export function midiToFreq(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function midiToName(midi) {
  const name = NOTE_NAMES[midi % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${name}${octave}`;
}

export function scaleNotes(rootMidi, scaleName) {
  const scale = SCALES[scaleName];
  if (!scale) throw new Error(`unknown scale: ${scaleName}`);
  return scale.intervals.map((i) => rootMidi + i);
}

// The pitch class set of the scale, for membership checks.
export function scalePitchClasses(rootMidi, scaleName) {
  const scale = SCALES[scaleName];
  return new Set(scale.intervals.map((i) => (rootMidi + i) % 12));
}

// Build a chord from a scale degree: root is the scale degree's pitch class,
// quality gives the intervals. Returns MIDI notes in a comfortable octave.
export function chordFromDegree(rootMidi, scaleName, degree, quality, baseOctave = 4) {
  const scale = SCALES[scaleName];
  const degreeIndex = (degree - 1) % scale.intervals.length;
  const rootPc = (rootMidi + scale.intervals[degreeIndex]) % 12;
  const root = 12 * baseOctave + rootPc;
  const intervals = CHORD_QUALITIES[quality];
  if (!intervals) throw new Error(`unknown chord quality: ${quality}`);
  return intervals.map((i) => root + i);
}

// Roman-ish label for a chord, e.g. "Am7" or "Fmaj7".
export function chordLabel(rootMidi, scaleName, degree, quality) {
  const scale = SCALES[scaleName];
  const degreeIndex = (degree - 1) % scale.intervals.length;
  const rootPc = (rootMidi + scale.intervals[degreeIndex]) % 12;
  const rootName = NOTE_NAMES[rootPc];
  const suffix = {
    major: '',
    minor: 'm',
    major7: 'maj7',
    minor7: 'm7',
    dominant7: '7',
    minor9: 'm9',
    major9: 'maj9',
    sus4: 'sus4',
    diminished: 'dim',
  }[quality] ?? '';
  return `${rootName}${suffix}`;
}

// Voice leading: given the previous voicing, choose the octave placement of
// each chord tone that minimizes total movement. Keeps pads smooth instead
// of jumping around the keyboard.
export function voiceLead(chordNotes, prevVoicing) {
  if (!prevVoicing || prevVoicing.length === 0) return chordNotes.slice();
  return chordNotes.map((note, i) => {
    const target = prevVoicing[Math.min(i, prevVoicing.length - 1)];
    let best = note;
    let bestDist = Math.abs(note - target);
    for (const shifted of [note - 12, note + 12]) {
      const dist = Math.abs(shifted - target);
      if (dist < bestDist) {
        best = shifted;
        bestDist = dist;
      }
    }
    return best;
  });
}
