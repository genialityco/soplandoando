// Ambiente de la pantalla: olas (grabación en bucle) y golondrinas que pasan.
//
// Los celulares escuchan este sonido por su micrófono, y una ola se parece mucho
// a un soplido. Por eso las olas se emparejan (nunca crecen tanto de golpe como
// para contar como soplido) y en carrera suenan más bajo.

const SEA_DB = -21;      // nivel medio de las olas ya emparejadas
const SWELL = 0.35;      // cuánto queda del sube y baja original (1 = todo)
const RACE_VOLUME = 0.5;
const LOOP_FADE = 3;     // segundos de fundido entre el final y el principio

// Recibe los canales y devuelve otros más parejos que se repiten sin corte.
export function smoothSea(channels, rate) {
  const block = Math.round(rate * 0.1);
  const size = channels[0].length - Math.round(rate * 1.2); // el final viene casi en silencio
  const levels = [];
  for (let i = 0; i + block <= size; i += block) {
    let sum = 0;
    for (const x of channels) for (let j = i; j < i + block; j++) sum += x[j] ** 2;
    levels.push(10 * Math.log10(sum / block / channels.length + 1e-7));
  }
  const gains = levels.map((_, i) => {
    const near = levels.slice(Math.max(0, i - 4), i + 5);
    const level = near.reduce((a, b) => a + b, 0) / near.length;
    const wanted = SEA_DB + Math.max(-24, level + 30) * SWELL;
    return 10 ** ((wanted - level) / 20);
  });
  const fade = Math.round(rate * LOOP_FADE), length = size - fade;
  return channels.map((x) => {
    const at = (i) => {
      const f = Math.max(0, Math.min(gains.length - 1.001, i / block - 0.5)), k = Math.floor(f);
      return x[i] * (gains[k] + (gains[k + 1] - gains[k]) * (f - k));
    };
    return Float32Array.from({ length }, (_, i) => {
      if (i >= fade) return at(i);
      const t = (i / fade) * (Math.PI / 2);
      return at(i) * Math.sin(t) + at(length + i) * Math.cos(t);
    });
  });
}

// Una golondrina que cruza el cielo: gorjeo de notas cortas y muy agudas.
export function swallow(context, output, start, random = Math.random) {
  const between = (a, b) => a + random() * (b - a);
  const notes = Math.round(between(7, 16));
  const side = random() < 0.5 ? -1 : 1;
  const length = notes * 0.11 + 0.5;

  const pan = context.createStereoPanner();
  pan.pan.setValueAtTime(side * between(0.4, 0.9), start);
  pan.pan.linearRampToValueAtTime(-side * between(0, 0.8), start + length);
  const distance = context.createGain(); // se acerca y se aleja
  const loud = between(0.05, 0.11);
  distance.gain.setValueAtTime(loud * 0.35, start);
  distance.gain.linearRampToValueAtTime(loud, start + length * between(0.3, 0.6));
  distance.gain.linearRampToValueAtTime(loud * 0.2, start + length);
  distance.connect(pan).connect(output);

  let time = start, base = between(3300, 4300);
  for (let i = 0; i < notes; i++) {
    const last = i === notes - 1;
    const long = last ? between(0.12, 0.2) : between(0.035, 0.085);
    const from = base * between(0.85, 1.3), peak = from * between(1.1, 1.5), to = from * between(0.6, 0.95);
    const tone = context.createOscillator();
    tone.frequency.setValueAtTime(from, time);
    tone.frequency.exponentialRampToValueAtTime(peak, time + long * 0.35);
    tone.frequency.exponentialRampToValueAtTime(to, time + long);
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0, time);
    envelope.gain.linearRampToValueAtTime(between(0.5, 1), time + long * 0.25);
    envelope.gain.exponentialRampToValueAtTime(0.001, time + long);
    tone.connect(envelope).connect(distance);
    tone.start(time);
    tone.stop(time + long + 0.01);
    if (last) tone.onended = () => pan.disconnect();
    time += long + between(0.015, 0.06);
    base *= between(0.95, 1.05);
  }
  return time - start;
}

// onChange recibe 'bloqueado' (falta un toque), 'si' o 'no'.
export function createAmbience(url, onChange) {
  const context = new AudioContext();
  const master = context.createGain();
  master.gain.value = 0;
  master.connect(context.destination);
  let muted = false, racing = false, shown = '';
  try { muted = localStorage.getItem('sonido') === 'no'; } catch { /* modo privado */ }

  const refresh = () => {
    master.gain.setTargetAtTime(muted ? 0 : racing ? RACE_VOLUME : 1, context.currentTime, muted ? 0.1 : 0.8);
    const state = muted ? 'no' : context.state === 'running' ? 'si' : 'bloqueado';
    if (state !== shown) onChange(shown = state);
  };
  context.addEventListener('statechange', refresh);
  refresh();

  fetch(url)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`olas: ${r.status}`))))
    .then((data) => context.decodeAudioData(data))
    .then((sound) => {
      const channels = smoothSea(Array.from({ length: sound.numberOfChannels }, (_, i) => sound.getChannelData(i)), sound.sampleRate);
      const loop = context.createBuffer(channels.length, channels[0].length, sound.sampleRate);
      channels.forEach((x, i) => loop.copyToChannel(x, i));
      const source = new AudioBufferSourceNode(context, { buffer: loop, loop: true });
      source.connect(master);
      source.start();
    })
    .catch((err) => console.error('No se pudo cargar el sonido del mar', err));

  const nextBird = (seconds) => setTimeout(() => {
    if (context.state === 'running' && !muted && !document.hidden) {
      swallow(context, master, context.currentTime + 0.05);
      if (Math.random() < 0.4) swallow(context, master, context.currentTime + 0.4 + Math.random()); // le contesta otra
    }
    nextBird(4 + Math.random() * 9);
  }, seconds * 1000);
  nextBird(3);

  return {
    // El navegador no deja sonar nada hasta que alguien toca la página.
    unlock() { if (context.state !== 'running') context.resume(); },
    toggle() {
      if (!muted && context.state !== 'running') { context.resume(); return; }
      muted = !muted;
      try { localStorage.setItem('sonido', muted ? 'no' : 'si'); } catch { /* modo privado */ }
      if (!muted) context.resume();
      refresh();
    },
    race(on) { if (on !== racing) { racing = on; refresh(); } },
  };
}
