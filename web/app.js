// riffbox web app: WebAudio player, editable step grid, WAV export.
// Imports the same composition and rendering modules as the CLI, so the
// browser song and the exported WAV are the same song.
import { compose, events, describe } from '../src/song.mjs';
import { renderWav } from '../src/render.mjs';
import { midiToFreq, midiToName } from '../src/theory.mjs';

const $ = (id) => document.getElementById(id);
const TRACKS = ['kick', 'snare', 'hat', 'bass', 'lead', 'pad'];

let song = null;
let playing = false;
let audioCtx = null;
let master = null;
let delaySend = null;
let schedulerTimer = null;
let rafId = null;

function readControls() {
  return {
    seed: $('seed').value.trim() || 'riff-42',
    genre: $('genre').value,
    mood: $('mood').value === 'auto' ? undefined : $('mood').value,
    key: $('key').value === 'auto' ? undefined : Number($('key').value),
    bpm: Number($('bpm').value),
  };
}

function hashFromControls() {
  const c = readControls();
  const params = new URLSearchParams({
    seed: c.seed, genre: c.genre, bpm: String(c.bpm),
  });
  if (c.mood) params.set('mood', c.mood);
  if (c.key !== undefined) params.set('key', String(c.key));
  return params.toString();
}

function applyHash() {
  const params = new URLSearchParams(location.hash.slice(1));
  if (params.get('seed')) $('seed').value = params.get('seed');
  if (params.get('genre')) $('genre').value = params.get('genre');
  if (params.get('mood')) $('mood').value = params.get('mood');
  if (params.get('key')) $('key').value = params.get('key');
  if (params.get('bpm')) {
    $('bpm').value = params.get('bpm');
    $('bpm-value').textContent = params.get('bpm');
  }
}

function regenerate() {
  stop();
  const opts = readControls();
  song = compose(opts.seed, {
    genre: opts.genre,
    mood: opts.mood,
    key: opts.key,
    bpm: opts.bpm,
  });
  $('song-line').textContent = describe(song);
  $('chord-line').innerHTML = song.progression
    .map((c, i) => `<span data-bar="${i}">${c}</span>`)
    .join(' &nbsp; ');
  renderGrid();
  history.replaceState(null, '', `#${hashFromControls()}`);
}

// ---- Step grid ----

function trackSteps(barData, track) {
  switch (track) {
    case 'kick': return barData.drums.kick;
    case 'snare': return barData.drums.snare;
    case 'hat': return [...barData.drums.hat, ...barData.drums.openHat];
    case 'bass': return barData.bass.map((n) => n.step);
    case 'lead': return barData.melody.map((n) => n.step);
    case 'pad': return [0]; // pad holds the whole bar
    default: return [];
  }
}

function renderGrid() {
  for (const track of TRACKS) {
    const container = $(`cells-${track}`);
    container.innerHTML = '';
    for (let bar = 0; bar < 8; bar++) {
      const on = new Set(trackSteps(song.barsData[bar], track));
      for (let step = 0; step < 16; step++) {
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'cell' + (on.has(step) ? ' on' : '');
        cell.dataset.bar = String(bar);
        cell.dataset.step = String(step);
        cell.dataset.track = track;
        cell.setAttribute('aria-label', `${track} bar ${bar + 1} step ${step + 1}`);
        cell.addEventListener('click', () => toggleCell(track, bar, step, cell));
        container.appendChild(cell);
      }
    }
  }
  const ruler = $('ruler');
  ruler.innerHTML = '';
  for (let bar = 0; bar < 8; bar++) {
    const span = document.createElement('span');
    span.textContent = `Bar ${bar + 1}`;
    ruler.appendChild(span);
  }
}

// Toggle a step. Drums toggle in place; bass uses the chord root; lead uses
// the chord's third so a toggled-on note is always consonant; pad is fixed.
function toggleCell(track, bar, step, cell) {
  const barData = song.barsData[bar];
  const on = cell.classList.contains('on');
  if (track === 'kick' || track === 'snare' || track === 'hat') {
    const key = track === 'hat' ? 'hat' : track;
    const arr = barData.drums[key];
    if (on) {
      const i = arr.indexOf(step);
      if (i >= 0) arr.splice(i, 1);
    } else {
      arr.push(step);
      arr.sort((a, b) => a - b);
    }
  } else if (track === 'bass') {
    if (on) {
      barData.bass = barData.bass.filter((n) => n.step !== step);
    } else {
      barData.bass.push({ step, midi: barData.chordNotes[0] - 24, len: 1 });
      barData.bass.sort((a, b) => a.step - b.step);
    }
  } else if (track === 'lead') {
    if (on) {
      barData.melody = barData.melody.filter((n) => n.step !== step);
    } else {
      // Chord third, one octave up: always in key, always musical.
      barData.melody.push({ step, midi: barData.chordNotes[1] + 12, len: 2 });
      barData.melody.sort((a, b) => a.step - b.step);
    }
  } else {
    return; // pad is not editable
  }
  cell.classList.toggle('on');
}

// ---- WebAudio player ----

function ensureAudio() {
  if (audioCtx) return;
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  master = audioCtx.createGain();
  master.gain.value = 0.8;
  master.connect(audioCtx.destination);
  // Feedback delay for lead and pad.
  const delay = audioCtx.createDelay(1);
  delay.delayTime.value = (60 / song.bpm) * 0.75; // dotted eighth
  const feedback = audioCtx.createGain();
  feedback.gain.value = 0.35;
  const wet = audioCtx.createGain();
  wet.gain.value = 0.25;
  delay.connect(feedback);
  feedback.connect(delay);
  delay.connect(wet);
  wet.connect(master);
  delaySend = delay;
}

function noiseBuffer() {
  const len = audioCtx.sampleRate * 0.5;
  const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return buf;
}
let noiseBuf = null;

function playVoice(ev, when) {
  const t = when;
  const dur = Math.max(0.03, ev.len);
  if (ev.track === 'kick') {
    const osc = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    osc.frequency.setValueAtTime(150, t);
    osc.frequency.exponentialRampToValueAtTime(50, t + 0.12);
    g.gain.setValueAtTime(1.0 * ev.velocity, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    osc.connect(g).connect(master);
    osc.start(t);
    osc.stop(t + 0.3);
  } else if (ev.track === 'snare') {
    if (!noiseBuf) noiseBuf = noiseBuffer();
    const src = audioCtx.createBufferSource();
    src.buffer = noiseBuf;
    const bp = audioCtx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1800;
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.7 * ev.velocity, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    src.connect(bp).connect(g).connect(master);
    src.start(t);
    src.stop(t + 0.2);
  } else if (ev.track === 'hat' || ev.track === 'openHat') {
    if (!noiseBuf) noiseBuf = noiseBuffer();
    const src = audioCtx.createBufferSource();
    src.buffer = noiseBuf;
    const hp = audioCtx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7500;
    const g = audioCtx.createGain();
    const len = ev.track === 'openHat' ? 0.25 : 0.05;
    g.gain.setValueAtTime(0.35 * ev.velocity, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + len);
    src.connect(hp).connect(g).connect(master);
    src.start(t);
    src.stop(t + len + 0.02);
  } else if (ev.track === 'bass') {
    const osc = audioCtx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = midiToFreq(ev.midi);
    const lp = audioCtx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.5 * ev.velocity, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(lp).connect(g).connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  } else if (ev.track === 'pad') {
    for (const detune of [-4, 4]) {
      const osc = audioCtx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = midiToFreq(ev.midi);
      osc.detune.value = detune;
      const lp = audioCtx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1400;
      const g = audioCtx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.09 * ev.velocity, t + 0.4);
      g.gain.setValueAtTime(0.09 * ev.velocity, t + dur - 0.2);
      g.gain.linearRampToValueAtTime(0, t + dur);
      osc.connect(lp).connect(g);
      g.connect(master);
      g.connect(delaySend);
      osc.start(t);
      osc.stop(t + dur + 0.05);
    }
  } else if (ev.track === 'lead') {
    const osc = audioCtx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = midiToFreq(ev.midi);
    const g = audioCtx.createGain();
    g.gain.setValueAtTime(0.45 * ev.velocity, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(g).connect(delaySend);
    g.connect(master);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }
}

// Lookahead scheduler: precompute the event list once per play, keep an
// index pointer, and schedule every event whose time falls in the next
// 0.12 s. The playhead is derived from the audio clock, not the scheduler.
let songEvents = [];
let eventIndex = 0;
let songStartTime = 0;

function scheduler() {
  if (!playing) return;
  const ahead = audioCtx.currentTime + 0.12;
  while (eventIndex < songEvents.length) {
    const ev = songEvents[eventIndex];
    const when = songStartTime + ev.at;
    if (when > ahead) break;
    playVoice(ev, Math.max(when, audioCtx.currentTime));
    eventIndex++;
  }
  if (eventIndex >= songEvents.length) {
    // Loop the song: restart the event list one bar-length later.
    songStartTime += song.durationSeconds;
    eventIndex = 0;
  }
}

function play() {
  ensureAudio();
  if (audioCtx.state === 'suspended') audioCtx.resume();
  playing = true;
  songEvents = events(song);
  eventIndex = 0;
  songStartTime = audioCtx.currentTime + 0.1;
  schedulerTimer = setInterval(scheduler, 25);
  $('play').textContent = 'Stop';
  $('play').classList.add('playing');
  rafId = requestAnimationFrame(playheadLoop);
}

function stop() {
  playing = false;
  if (schedulerTimer) clearInterval(schedulerTimer);
  if (rafId) cancelAnimationFrame(rafId);
  $('play').textContent = 'Play';
  $('play').classList.remove('playing');
  document.querySelectorAll('.cell.playhead').forEach((c) => c.classList.remove('playhead'));
  document.querySelectorAll('.chords .active').forEach((c) => c.classList.remove('active'));
}

function playheadLoop() {
  if (!playing) return;
  const elapsed = audioCtx.currentTime - songStartTime;
  const step = elapsed < 0 ? 0 : Math.floor(elapsed / song.stepSeconds) % 128;
  document.querySelectorAll('.cell.playhead').forEach((c) => c.classList.remove('playhead'));
  document.querySelectorAll(`.cell[data-bar="${Math.floor(step / 16)}"][data-step="${step % 16}"]`)
    .forEach((c) => c.classList.add('playhead'));
  const bar = Math.floor(step / 16);
  document.querySelectorAll('.chords .active').forEach((c) => c.classList.remove('active'));
  const chordEl = document.querySelector(`.chords [data-bar="${bar}"]`);
  if (chordEl) chordEl.classList.add('active');
  rafId = requestAnimationFrame(playheadLoop);
}

// ---- WAV export and sharing ----

function exportWav() {
  const wav = renderWav(song);
  const blob = new Blob([wav], { type: 'audio/wav' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${song.seed}-${song.genre}.wav`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function share() {
  const url = `${location.origin}${location.pathname}#${hashFromControls()}`;
  try {
    await navigator.clipboard.writeText(url);
    $('share').textContent = 'Link copied';
    setTimeout(() => { $('share').textContent = 'Copy share link'; }, 2000);
  } catch {
    prompt('Copy this link:', url);
  }
}

// ---- Wiring ----

$('play').addEventListener('click', () => (playing ? stop() : play()));
$('export-wav').addEventListener('click', exportWav);
$('share').addEventListener('click', share);
$('random-seed').addEventListener('click', () => {
  $('seed').value = `riff-${Math.floor(Math.random() * 100000)}`;
  regenerate();
});
$('bpm').addEventListener('input', (e) => {
  $('bpm-value').textContent = e.target.value;
  regenerate();
});
for (const id of ['seed', 'genre', 'mood', 'key']) {
  $(id).addEventListener('change', regenerate);
}
document.querySelectorAll('.seed-link').forEach((btn) => {
  btn.addEventListener('click', () => {
    $('seed').value = btn.dataset.seed;
    regenerate();
  });
});

applyHash();
regenerate();
