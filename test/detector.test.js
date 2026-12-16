import assert from 'node:assert/strict';
import test from 'node:test';
import { BlowDetector } from '../public/soplar/detector.js';

const RATE = 48000;
const FRAME = 2048;
const HOP = 800; // 60 cuadros por segundo

// Generador con semilla para que las pruebas sean repetibles.
function random(seed = 1) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return (s / 2147483647) * 2 - 1; };
}
function scaled(seconds, db, next) {
  const out = Float32Array.from({ length: RATE * seconds }, (_, i) => next(i / RATE));
  const rms = Math.sqrt(out.reduce((a, b) => a + b * b, 0) / out.length);
  return out.map((v) => Math.max(-1, Math.min(1, (v / rms) * 10 ** (db / 20))));
}
const white = (seconds, db, seed) => { const r = random(seed); return scaled(seconds, db, () => r()); };
const blow = (seconds, db, seed, pole = 0.985) => {
  const r = random(seed); let low = 0;
  return scaled(seconds, db, () => { low = pole * low + (1 - pole) * r(); return low + r() * 0.01; });
};
const voice = (seconds, db, f0 = 140) => {
  let phase = 0; const r = random(9);
  return scaled(seconds, db, (t) => {
    phase += (2 * Math.PI * f0 * (1 + 0.06 * Math.sin(2 * Math.PI * 3 * t))) / RATE;
    let v = 0;
    for (let h = 1; h < 14; h++) v += Math.sin(h * phase) / h;
    return v + r() * 0.05;
  });
};

// Calibra con ruido ambiente y devuelve la curva de intensidad de la señal.
function run(signal, ambientDb = -60) {
  const d = new BlowDetector();
  const feed = (x) => {
    const out = [];
    for (let i = 0; i + FRAME <= x.length; i += HOP) out.push(d.process(x.subarray(i, i + FRAME), RATE, HOP / RATE));
    return out;
  };
  feed(white(2, ambientDb, 3));
  assert.equal(d.calibrating, false);
  return feed(signal);
}
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

test('el silencio no mueve el barco', () => assert.equal(Math.max(...run(white(3, -60, 5))), 0));

test('un soplido fuerte se detecta con fuerza y rápido', () => {
  for (const pole of [0.9, 0.985, 0.995]) {
    const r = run(blow(2, -12, 7, pole));
    assert.ok(mean(r.slice(30)) > 0.7, `polo ${pole}: media ${mean(r.slice(30))}`);
    assert.ok(r.findIndex((v) => v > 0.3) < 20, `polo ${pole}: tardó demasiado`);
  }
});

test('soplar suave da menos que soplar fuerte', () => {
  const soft = mean(run(blow(2, -32, 7)).slice(30));
  const hard = mean(run(blow(2, -12, 7)).slice(30));
  assert.ok(soft > 0.1 && soft < hard * 0.7, `suave ${soft}, fuerte ${hard}`);
});

test('la voz casi no mueve el barco', () => {
  for (const f0 of [100, 140, 220, 350]) {
    const r = run(voice(3, -14, f0));
    assert.ok(Math.max(...r) < 0.1, `${f0} Hz: máximo ${Math.max(...r)}`);
  }
});

test('un golpe corto se ignora', () => {
  const x = white(1, -60, 4);
  x.set(white(0.03, -8, 8), 12000);
  assert.ok(Math.max(...run(x)) < 0.15);
});

test('con ambiente ruidoso solo cuenta lo que lo supera', () => {
  assert.equal(Math.max(...run(white(3, -30, 6), -30)), 0);
  assert.ok(mean(run(blow(2, -8, 7), -30).slice(30)) > 0.5);
});

// --- Calibración guiada ---
const feed = (d, x) => {
  const out = [];
  for (let i = 0; i + FRAME <= x.length; i += HOP) out.push(d.process(x.subarray(i, i + FRAME), RATE, HOP / RATE));
  return out;
};
function tuned(blowDb, ambientDb = -60) {
  const d = new BlowDetector();
  d.tune();
  feed(d, white(2, ambientDb, 3));
  feed(d, blow(2, blowDb, 11));
  assert.equal(d.tuning, null, `no calibró a ${blowDb} dB`);
  feed(d, white(1, ambientDb, 4));
  return d;
}

test('calibrado, el soplido normal de cada persona rinde parecido', () => {
  const results = [-42, -34, -24, -14, -8].map((db) => mean(feed(tuned(db), blow(2, db, 7)).slice(30)));
  console.log('  ', results.map((r) => r.toFixed(2)).join(' '));
  assert.ok(Math.min(...results) > 0.65 && Math.max(...results) - Math.min(...results) < 0.3);
});

test('calibrado, soplar más flojo rinde menos y el silencio nada', () => {
  for (const db of [-34, -24, -14]) {
    const d = tuned(db);
    const normal = mean(feed(d, blow(2, db, 7)).slice(30));
    const soft = mean(feed(d, blow(2, db - 8, 7)).slice(30));
    assert.ok(soft < normal * 0.85, `${db} dB: ${soft.toFixed(2)} y ${normal.toFixed(2)}`);
    assert.equal(Math.max(...feed(d, white(3, -60, 5)).slice(60)), 0);
  }
});

test('en un sitio ruidoso también calibra, y el ruido sigue sin contar', () => {
  const d = tuned(-14, -34);
  assert.ok(mean(feed(d, blow(2, -14, 7)).slice(30)) > 0.6);
  assert.equal(Math.max(...feed(d, white(3, -34, 6)).slice(60)), 0);
});

test('ni la voz ni el ruido de fondo sirven para calibrar', () => {
  for (const sound of [voice(5, -16), white(5, -50, 8)]) {
    const d = new BlowDetector();
    d.tune();
    feed(d, white(2, -50, 3));
    feed(d, sound);
    assert.ok(d.tuning && d.blowDb === null);
  }
});

test('si alguien sopla durante el silencio, la calibración se recupera', () => {
  const d = new BlowDetector();
  d.tune();
  feed(d, blow(2, -20, 3));
  feed(d, white(2, -60, 4));
  feed(d, blow(2, -20, 7));
  assert.equal(d.tuning, null);
  assert.ok(Math.abs(d.blowDb + 20) < 4, `${d.blowDb}`);
});

test('soplar durante el silencio sin terminar la guía no deja el barco parado', () => {
  for (const blowDb of [null, -14]) {
    const d = new BlowDetector();
    d.blowDb = blowDb;
    d.tune();
    feed(d, blow(1, -14, 3));
    d.stopTuning(); // empieza la carrera
    feed(d, blow(1, -14, 5));
    feed(d, white(1, -60, 4)); // toma aire
    assert.ok(mean(feed(d, blow(2, -14, 7)).slice(30)) > 0.5);
  }
});
