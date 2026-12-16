// Detector de soplido. No depende del navegador, así se puede probar en Node.
//
// Un soplido contra el micrófono es fuerte y NO periódico (turbulencia).
// La voz y los silbidos también pueden ser fuertes, pero se repiten a un tono
// fijo. Por eso combinamos dos medidas: nivel sobre el ruido ambiente y
// periodicidad (función de diferencia normalizada del algoritmo YIN).

export const CONFIG = {
  calibrationSeconds: 1.5,
  marginDb: 14,        // cuánto debe superar al ruido ambiente para contar
  minStartDb: -42,     // nunca empezar por debajo de este nivel
  maxStartDb: -14,     // ni exigir más que esto en sitios ruidosos
  fullDb: -14,         // nivel que equivale a soplar al máximo
  aperiodicLow: 0.22,  // por debajo: es voz o un tono
  aperiodicHigh: 0.45, // por encima: es soplido
  onsetSeconds: 0.09,  // ignora golpes y palmadas
  attack: 0.06,
  release: 0.18,
  tuneSeconds: 1.2,    // cuánto soplido hace falta para calibrar a cada persona
  tuneMarginDb: 10,    // y cuánto debe destacar sobre el ruido ambiente
  headroomDb: 4,       // el máximo queda un poco por encima de su soplido normal
  rangeDb: 24,         // distancia entre empezar a contar y el máximo, ya calibrado
  maxBlowSeconds: 10,  // nadie sopla tanto: si sigue, es ruido ambiente nuevo
};

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const approach = (from, to, dt, tau) => from + (to - from) * (1 - Math.exp(-dt / tau));

export function levelDb(samples) {
  let mean = 0;
  for (const s of samples) mean += s;
  mean /= samples.length;
  let sum = 0;
  for (const s of samples) sum += (s - mean) ** 2;
  return 10 * Math.log10(sum / samples.length + 1e-10);
}

// ~0 = tono puro o voz; ~1 = ruido sin periodo.
export function aperiodicity(samples, sampleRate) {
  const step = Math.max(1, Math.round(sampleRate / 12000));
  const n = Math.floor(samples.length / step);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = 0; j < step; j++) sum += samples[i * step + j];
    x[i] = sum / step;
  }
  const rate = sampleRate / step;
  const minLag = Math.max(2, Math.floor(rate / 900));
  const maxLag = Math.min(Math.floor(n / 2), Math.ceil(rate / 80));
  const window = n - maxLag;

  let running = 0;
  let best = 1;
  for (let lag = 1; lag <= maxLag; lag++) {
    let diff = 0;
    for (let i = 0; i < window; i++) diff += (x[i] - x[i + lag]) ** 2;
    running += diff;
    if (lag >= minLag && running > 0) best = Math.min(best, (diff * lag) / running);
  }
  return best;
}

export class BlowDetector {
  constructor() {
    this.blowDb = null; // nivel del soplido normal de esta persona, si se calibró
    this.recalibrate();
  }

  // Calibración guiada: un momento de silencio y después un soplido normal.
  tune() {
    this.recalibrate();
    this.tuning = { levels: [], heard: 0, noisy: 0, voice: 0, waiting: 0 };
  }

  // Deja la guía a medias y sigue con lo que ya sabía.
  stopTuning() { this.tuning = null; }

  get tuneProgress() { return this.tuning ? Math.min(1, this.tuning.heard / CONFIG.tuneSeconds) : 0; }

  recalibrate() {
    this.tuning = null;
    this.calibrating = true;
    this.calibrationTime = 0;
    this.calibrationLevels = [];
    this.floorDb = -60;
    this.noisy = 0;
    this.activeTime = 0;
    this.intensity = 0;
  }

  // Entre qué niveles va el soplido, del mínimo que cuenta al máximo.
  limits() {
    const c = CONFIG, quiet = this.floorDb + c.marginDb;
    if (this.blowDb === null) {
      const start = Math.min(c.maxStartDb, Math.max(c.minStartDb, quiet));
      return { start, full: Math.max(c.fullDb, start + 9) };
    }
    const full = Math.min(-6, this.blowDb + c.headroomDb);
    // Que su soplido siempre cuente, aunque sea suave, pero nunca el ruido del lugar.
    const start = Math.max(this.floorDb + 6, Math.min(this.blowDb - 6, Math.max(quiet, full - c.rangeDb)));
    return { start, full: Math.max(full, start + 6) };
  }

  // Junta el nivel de un soplido claro. La voz y el ruido de fondo no valen.
  listen(samples, sampleRate, db, dt) {
    const c = CONFIG, t = this.tuning;
    const loud = db > this.floorDb + c.tuneMarginDb;
    const noise = loud ? smoothstep(c.aperiodicLow, c.aperiodicHigh, aperiodicity(samples, sampleRate)) : 0;
    t.noisy = approach(t.noisy, noise, dt, 0.05);
    if (loud && t.noisy > 0.6) {
      t.levels.push(db);
      t.heard += dt;
      t.voice = t.waiting = 0;
    } else {
      t.heard = Math.max(0, t.heard - dt * 0.5);
      t.waiting += dt;
      if (loud && t.noisy < 0.3) t.voice += dt;
      if (t.heard === 0) t.levels = [];
    }
    if (t.heard < c.tuneSeconds) return;
    t.levels.sort((a, b) => a - b);
    this.blowDb = t.levels[Math.floor(t.levels.length * 0.6)];
    this.tuning = null;
  }

  // Devuelve la intensidad del soplido, de 0 a 1.
  process(samples, sampleRate, dt) {
    const c = CONFIG;
    const db = levelDb(samples);

    if (this.calibrating) {
      this.calibrationLevels.push(db);
      this.calibrationTime += dt;
      if (this.calibrationTime >= c.calibrationSeconds) {
        this.calibrationLevels.sort((a, b) => a - b);
        this.floorDb = this.calibrationLevels[this.calibrationLevels.length >> 1];
        this.calibrating = false;
      }
      return 0;
    }

    // Si alguien sopló durante el silencio, el ruido medido era demasiado alto:
    // en cuanto se oye el silencio de verdad, se corrige.
    if (db < this.floorDb - (this.tuning ? 0 : 12)) this.floorDb = approach(this.floorDb, db, dt, 0.4);
    if (this.tuning) this.listen(samples, sampleRate, db, dt);

    const { start, full } = this.limits();
    const level = clamp01((db - start) / (full - start));

    const isNoise = level > 0
      ? smoothstep(c.aperiodicLow, c.aperiodicHigh, aperiodicity(samples, sampleRate))
      : 0;
    this.noisy = approach(this.noisy, isNoise, dt, 0.05);

    const raw = level > 0 ? (0.15 + 0.85 * level) * smoothstep(0.35, 0.8, this.noisy) : 0;
    this.activeTime = raw > 0.02 ? this.activeTime + dt : 0;

    // El ruido del lugar cambia: seguirlo despacio cuando nadie sopla.
    if (this.activeTime === 0) this.floorDb = approach(this.floorDb, Math.min(db, start), dt, 12);
    else if (this.activeTime > c.maxBlowSeconds) this.floorDb = approach(this.floorDb, db, dt, 1);

    const target = this.activeTime >= c.onsetSeconds ? raw : 0;
    this.intensity = approach(this.intensity, target, dt, target > this.intensity ? c.attack : c.release);
    if (this.intensity < 0.005) this.intensity = 0;
    return this.intensity;
  }
}
