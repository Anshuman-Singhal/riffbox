// Render a song to a WAV file: node bin/render.mjs <seed> [genre] [out.wav]
import { writeFileSync } from 'node:fs';
import { compose, describe } from '../src/song.mjs';
import { renderWav } from '../src/render.mjs';

const seed = process.argv[2] ?? 'riff-42';
const genre = process.argv[3] ?? 'lofi';
const out = process.argv[4] ?? `${seed}-${genre}.wav`;

const song = compose(seed, { genre });
const wav = renderWav(song);
writeFileSync(out, Buffer.from(wav));
console.log(`rendered ${describe(song)}`);
console.log(`wrote ${out} (${(wav.byteLength / 1024).toFixed(0)} KB, ${song.durationSeconds.toFixed(1)}s)`);
