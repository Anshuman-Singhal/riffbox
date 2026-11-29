// Offline PCM renderer: turns a song's note events into a 16-bit WAV.
// Pure math, no WebAudio, no dependencies, so it runs identically in Node
// and in the browser. Voices are simple subtractive synth voices:
// oscillators with exponential decay envelopes, plus filtered noise for
// drums. A feedback delay over the whole finished mix adds space.

import { midiToFreq } from './theory.mjs';
import { events } from './song.mjs';

export const SAMPLE_RATE = 44100;

function osc(type, phase) {
  switch (type) {
    case 'sine': return Math.sin(phase);
    case 'square': return Math.sin(phase) >= 0 ? 1 : -1;
    case 'saw': return 2 * (phase / (2 * Math.PI) - Math.floor(phase / (2 * Math.PI) + 0.5));
    case 'triangle': return 2 * Math.abs(2 * (phase / (2 * Math.PI) - Math.floor(phase / (2 * Math.PI) + 0.5))) - 1;
    default: return Math.sin(phase);
  }
}

// A deterministic white-noise source, so renders are reproducible.
function makeNoise(rng) {
  let last = 0;
  return () => {
    const white = rng() * 2 - 1;
    last = (last + 0.02 * white) / 1.02; // cheap lowpass for the noise itself
    return white;
  };
}

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Render one voice into the mix buffer. `voice` is an event plus its track.
function renderVoice(mix, ev, sampleRate) {
  const start = Math.floor(ev.at * sampleRate);
  const dur = Math.max(1, Math.floor(ev.len * sampleRate));
  const freq = midiToFreq(ev.midi);
  const noise = makeNoise(mulberry(ev.midi * 7919 + start));
  const gain = ev.velocity;
  let prevNoise = 0;

  for (let i = 0; i < dur && start + i < mix.length; i++) {
    const t = i / sampleRate;
    const env = Math.exp(-t * voiceDecay(ev.track));
    const idx = start + i;
    let sample = 0;

    if (ev.track === 'kick') {
      // Pitch drops from 150 Hz to 50 Hz across the hit: the classic thump.
      const f = 50 + 100 * Math.exp(-t * 30);
      sample = Math.sin(2 * Math.PI * f * t) * env * 1.2;
    } else if (ev.track === 'snare') {
      const tone = Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 40);
      const nz = noise() * Math.exp(-t * 25);
      sample = (tone * 0.6 + nz * 0.8) * env;
    } else if (ev.track === 'hat' || ev.track === 'openHat') {
      // Highpassed noise: difference from the previous sample.
      const nz = noise();
      const hp = nz - prevNoise;
      prevNoise = nz;
      sample = hp * env * 1.4;
    } else if (ev.track === 'bass') {
      const s1 = osc('saw', 2 * Math.PI * freq * t);
      const s2 = osc('square', 2 * Math.PI * (freq / 2) * t);
      sample = (s1 * 0.7 + s2 * 0.3) * env * 0.8;
    } else if (ev.track === 'pad') {
      const s1 = osc('saw', 2 * Math.PI * freq * t);
      const s2 = osc('saw', 2 * Math.PI * freq * 1.005 * t); // slow detune chorus
      const attack = Math.min(1, t / 0.4); // pads swell in
      sample = (s1 + s2) * 0.25 * env * attack;
    } else if (ev.track === 'lead') {
      const s1 = osc('triangle', 2 * Math.PI * freq * t);
      const s2 = osc('sine', 2 * Math.PI * freq * 2 * t);
      sample = (s1 * 0.8 + s2 * 0.2) * env * 0.9;
    }
    mix[idx] += sample * gain;
  }
}

function voiceDecay(track) {
  switch (track) {
    case 'kick': return 12;
    case 'snare': return 18;
    case 'hat': return 60;
    case 'openHat': return 14;
    case 'bass': return 6;
    case 'pad': return 0.8;
    case 'lead': return 4;
    default: return 8;
  }
}

// Render a song to a Float32Array of mono samples, with a feedback delay
// over the whole finished mix for space (fixed 0.375 s, not tempo-based).
export function renderSong(song, sampleRate = SAMPLE_RATE) {
  const totalSeconds = song.durationSeconds + 1.5; // tail for the delay
  const total = Math.floor(totalSeconds * sampleRate);
  const mix = new Float32Array(total);
  const delayTime = Math.floor(0.375 * sampleRate); // fixed time; the live player's delay is the tempo-based one
  const delayBuf = new Float32Array(total);
  const delayFeedback = 0.35;
  const delayMix = 0.25;

  for (const ev of events(song)) {
    renderVoice(mix, ev, sampleRate);
  }

  // Feedback delay pass over the finished mix.
  const out = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const delayed = i >= delayTime ? delayBuf[i - delayTime] * delayFeedback : 0;
    const input = mix[i] + delayed;
    delayBuf[i] = input;
    out[i] = mix[i] + delayed * delayMix;
  }

  // Soft clip and normalize to -1 dBFS peak.
  let peak = 0;
  for (let i = 0; i < total; i++) {
    out[i] = Math.tanh(out[i] * 0.8);
    peak = Math.max(peak, Math.abs(out[i]));
  }
  if (peak > 0.9) {
    const scale = 0.9 / peak;
    for (let i = 0; i < total; i++) out[i] *= scale;
  }
  return out;
}

// Encode mono Float32 samples as a 16-bit PCM WAV (RIFF) ArrayBuffer.
export function encodeWav(samples, sampleRate = SAMPLE_RATE) {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, Math.round(s * 32767), true);
  }
  return buffer;
}

export function renderWav(song, sampleRate = SAMPLE_RATE) {
  return encodeWav(renderSong(song, sampleRate), sampleRate);
}
