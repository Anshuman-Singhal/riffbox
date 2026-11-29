import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeRng, hashSeed } from '../src/rng.mjs';
import { midiToFreq, midiToName, scaleNotes, scalePitchClasses, chordFromDegree, voiceLead, SCALES } from '../src/theory.mjs';
import { GENRES, drumBar, bassBar, melodyBar, chordProgression, BARS } from '../src/patterns.mjs';
import { compose, events, describe } from '../src/song.mjs';
import { renderSong, renderWav, encodeWav, SAMPLE_RATE } from '../src/render.mjs';

test('rng: same seed gives same stream', () => {
  const a = makeRng('riff-42');
  const b = makeRng('riff-42');
  for (let i = 0; i < 50; i++) assert.equal(a.next(), b.next());
});

test('rng: different seeds diverge', () => {
  const a = makeRng('riff-42');
  const b = makeRng('riff-43');
  assert.notEqual(a.next(), b.next());
  assert.notEqual(hashSeed('a'), hashSeed('b'));
});

test('theory: A4 is 440 Hz, C4 is middle C', () => {
  assert.equal(midiToFreq(69), 440);
  assert.equal(midiToName(60), 'C4');
  assert.equal(midiToName(69), 'A4');
});

test('theory: every scale has the right number of notes', () => {
  assert.equal(SCALES.major.intervals.length, 7);
  assert.equal(SCALES.minorPentatonic.intervals.length, 5);
  assert.equal(SCALES.blues.intervals.length, 6);
  const notes = scaleNotes(60, 'major');
  assert.deepEqual(notes, [60, 62, 64, 65, 67, 69, 71]);
});

test('theory: chord tones stay in the scale for diatonic qualities', () => {
  // Diatonic triad quality per scale degree (1-based). A chord built from
  // the scale's own degrees with its diatonic quality must stay in scale.
  const diatonic = {
    major: ['major', 'minor', 'minor', 'major', 'major', 'minor', 'diminished'],
    minor: ['minor', 'diminished', 'major', 'minor', 'minor', 'major', 'major'],
    dorian: ['minor', 'minor', 'major', 'major', 'minor', 'diminished', 'major'],
    phrygian: ['minor', 'major', 'major', 'minor', 'diminished', 'major', 'minor'],
  };
  for (const [scale, qualities] of Object.entries(diatonic)) {
    const pcs = scalePitchClasses(60, scale);
    qualities.forEach((quality, i) => {
      const chord = chordFromDegree(60, scale, i + 1, quality);
      assert.equal(chord.length, 3);
      for (const midi of chord) {
        assert.ok(pcs.has(midi % 12), `${scale} degree ${i + 1} ${quality}: ${midiToName(midi)} not in scale`);
      }
    });
  }
});

test('theory: seventh-chord qualities build the right number of notes', () => {
  assert.equal(chordFromDegree(60, 'major', 1, 'major7').length, 4);
  assert.equal(chordFromDegree(60, 'minor', 1, 'minor9').length, 5);
  assert.equal(chordFromDegree(60, 'minor', 5, 'dominant7').length, 4);
});

test('theory: voice leading never jumps more than needed', () => {
  const prev = [60, 64, 67];
  const next = voiceLead([62, 65, 69], prev);
  // Each note should be within an octave shift of the closest previous note.
  for (let i = 0; i < next.length; i++) {
    assert.ok(Math.abs(next[i] - prev[i]) <= 12);
  }
});

test('patterns: kick always lands on the downbeat', () => {
  for (const genre of Object.keys(GENRES)) {
    for (let i = 0; i < 20; i++) {
      const rng = makeRng(`${genre}-${i}`);
      const bar = drumBar(rng, genre);
      assert.ok(bar.kick.includes(0), `${genre} bar ${i} missing downbeat kick`);
      assert.ok(bar.snare.includes(4) && bar.snare.includes(12), `${genre} snare off the backbeat`);
      for (const step of [...bar.kick, ...bar.snare, ...bar.hat, ...bar.openHat]) {
        assert.ok(step >= 0 && step < 16, `step ${step} out of range`);
      }
    }
  }
});

test('patterns: bass notes sit below the pad voicing', () => {
  const rng = makeRng('bass-check');
  const bar = bassBar(rng, 60, 'lofi');
  assert.ok(bar.length > 0);
  for (const n of bar) assert.ok(n.midi < 60, `bass note ${n.midi} too high`);
});

test('patterns: melody notes stay in the scale', () => {
  const rng = makeRng('melody-check');
  const scaleMidi = scaleNotes(60, 'minor');
  const pcs = scalePitchClasses(60, 'minor');
  for (let i = 0; i < 10; i++) {
    for (const n of melodyBar(rng, scaleMidi)) {
      assert.ok(pcs.has(n.midi % 12), `melody note ${n.midi} not in scale`);
    }
  }
});

test('patterns: chord progression has one chord per bar, 8 bars', () => {
  const rng = makeRng('prog-check');
  const prog = chordProgression(rng, 60, 'minor', 'chill');
  assert.equal(prog.length, BARS);
  for (const chord of prog) {
    assert.ok(chord.notes.length >= 3);
    assert.ok(chord.label.length > 0);
  }
});

test('song: same seed composes the identical song', () => {
  const a = compose('riff-42', { genre: 'lofi' });
  const b = compose('riff-42', { genre: 'lofi' });
  assert.deepEqual(a, b);
});

test('song: different seeds compose different songs', () => {
  const a = compose('riff-42', { genre: 'lofi' });
  const b = compose('riff-43', { genre: 'lofi' });
  assert.notDeepEqual(a, b);
});

test('song: every genre composes a valid 8-bar song', () => {
  for (const genre of Object.keys(GENRES)) {
    const song = compose(`genre-${genre}`, { genre });
    assert.equal(song.barsData.length, 8);
    assert.ok(song.bpm >= GENRES[genre].bpm[0] && song.bpm <= GENRES[genre].bpm[1]);
    assert.ok(song.durationSeconds > 0);
    assert.equal(describe(song).length > 20, true);
    for (const bar of song.barsData) {
      assert.ok(bar.drums.kick.includes(0));
      assert.ok(bar.chordNotes.length >= 3);
    }
  }
});

test('song: events are sorted, in range, and cover every track', () => {
  const song = compose('riff-42', { genre: 'house' });
  const evs = events(song);
  assert.ok(evs.length > 100);
  for (let i = 1; i < evs.length; i++) assert.ok(evs[i].at >= evs[i - 1].at);
  for (const ev of evs) {
    assert.ok(ev.at >= 0 && ev.at < song.durationSeconds + 0.1);
    assert.ok(ev.len > 0);
  }
  const tracks = new Set(evs.map((e) => e.track));
  for (const t of ['kick', 'snare', 'hat', 'bass', 'pad', 'lead']) {
    assert.ok(tracks.has(t), `missing track ${t}`);
  }
});

test('render: WAV header is valid RIFF PCM', () => {
  const song = compose('riff-42', { genre: 'lofi' });
  const wav = renderWav(song);
  const view = new DataView(wav);
  const str = (off, len) => String.fromCharCode(...new Uint8Array(wav, off, len));
  assert.equal(str(0, 4), 'RIFF');
  assert.equal(str(8, 4), 'WAVE');
  assert.equal(str(12, 4), 'fmt ');
  assert.equal(view.getUint16(20, true), 1); // PCM
  assert.equal(view.getUint16(22, true), 1); // mono
  assert.equal(view.getUint32(24, true), SAMPLE_RATE);
  assert.equal(str(36, 4), 'data');
  assert.equal(wav.byteLength, 44 + Math.floor((song.durationSeconds + 1.5) * SAMPLE_RATE) * 2);
});

test('render: same song renders the same samples', () => {
  const song = compose('riff-42', { genre: 'boombap' });
  const a = renderSong(song);
  const b = renderSong(song);
  assert.deepEqual(a, b);
});

test('render: output is not silent and not clipping flat', () => {
  const song = compose('riff-42', { genre: 'house' });
  const samples = renderSong(song);
  let peak = 0;
  let energy = 0;
  for (const s of samples) {
    peak = Math.max(peak, Math.abs(s));
    energy += s * s;
  }
  assert.ok(peak > 0.2, `peak too low: ${peak}`);
  assert.ok(peak <= 1, `clipping: ${peak}`);
  assert.ok(energy / samples.length > 0.001, 'no audible energy');
});

test('render: encodeWav round-trips sample count', () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
  const wav = encodeWav(samples, 8000);
  assert.equal(wav.byteLength, 44 + 10);
  const view = new DataView(wav);
  assert.equal(view.getInt16(44, true), 0);
  assert.equal(view.getInt16(46, true), 16384);
});
