// CLI demo: compose a song from a seed, print the arrangement as an ASCII
// step sequencer, and verify determinism by composing twice.
import { compose, events, describe } from '../src/song.mjs';
import { midiToName } from '../src/theory.mjs';

const seed = process.argv[2] ?? 'riff-42';
const genre = process.argv[3] ?? 'lofi';

const song = compose(seed, { genre });
const again = compose(seed, { genre });
const deterministic = JSON.stringify(song) === JSON.stringify(again);

console.log(`riffbox demo: ${describe(song)}`);
console.log(`seed: ${song.seed} | swing: ${Math.round(song.swing * 100)}% | duration: ${song.durationSeconds.toFixed(1)}s`);
console.log(`determinism check: ${deterministic ? 'PASS' : 'FAIL'} (same seed composes the same song)`);
console.log('');

const evs = events(song);
const counts = {};
for (const ev of evs) counts[ev.track] = (counts[ev.track] ?? 0) + 1;
console.log(`events: ${evs.length} total (${Object.entries(counts).map(([t, n]) => `${t} ${n}`).join(', ')})`);
console.log('');

// ASCII step sequencer: one row per track, one column per step, bar by bar.
function gridRow(barData, getSteps) {
  let row = '';
  for (let bar = 0; bar < 8; bar++) {
    const steps = new Set(getSteps(barData[bar]));
    for (let step = 0; step < 16; step++) {
      row += steps.has(step) ? 'X' : '.';
    }
    row += ' ';
  }
  return row;
}

const bars = song.barsData;
console.log('chords: ' + song.progression.join('  '));
console.log('');
console.log('kick  ' + gridRow(bars, (b) => b.drums.kick));
console.log('snare ' + gridRow(bars, (b) => b.drums.snare));
console.log('hat   ' + gridRow(bars, (b) => b.drums.hat));
console.log('bass  ' + gridRow(bars, (b) => b.bass.map((n) => n.step)));
console.log('lead  ' + gridRow(bars, (b) => b.melody.map((n) => n.step)));
console.log('');
console.log('lead notes, bar 3: ' + bars[2].melody.map((n) => `${midiToName(n.midi)}@${n.step}`).join(' '));
console.log('bass notes, bar 3: ' + bars[2].bass.map((n) => `${midiToName(n.midi)}@${n.step}`).join(' '));
console.log('');
console.log('Tip: node bin/render.mjs riff-42 lofi  -> writes riff-42-lofi.wav');
console.log('     node server.js                    -> web groove box at http://localhost:4197');
