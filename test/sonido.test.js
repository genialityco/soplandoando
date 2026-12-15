import assert from 'node:assert/strict';
import test from 'node:test';
import { smoothSea } from '../public/pantalla/sonido.js';
import { BlowDetector, levelDb } from '../public/soplar/detector.js';

const RATE = 24000;
// Olas de mentira: ruido que crece y baja 20 dB cada 8 segundos.
const waves = Float32Array.from({ length: RATE * 36 }, (_, i) =>
  (Math.random() - 0.5) * 0.4 * 10 ** (-Math.cos((i / RATE) * (Math.PI / 4)) / 2));
const levels = (x) => Array.from({ length: Math.floor(x.length / RATE) }, (_, i) => levelDb(x.subarray(i * RATE, (i + 1) * RATE)));
const swing = (x) => { const l = levels(x); return Math.max(...l) - Math.min(...l); };

test('las olas quedan parejas y el bucle no tiene corte', () => {
  const [sea] = smoothSea([waves], RATE);
  assert.ok(swing(waves) > 15 && swing(sea) < 10, `${swing(waves).toFixed(0)} -> ${swing(sea).toFixed(0)} dB`);
  assert.ok(Math.abs(levelDb(sea.subarray(-RATE)) - levelDb(sea.subarray(0, RATE))) < 4);
  // Un tono continuo delataría un salto en la unión.
  const tone = Float32Array.from({ length: RATE * 20 }, (_, i) => Math.sin(i * 0.02) * 0.1);
  const [loop] = smoothSea([tone], RATE);
  assert.ok(Math.abs(loop[0] - loop.at(-1)) < 0.02);
});

test('el mar que sale del parlante no cuenta como soplido', () => {
  const [sea] = smoothSea([waves], RATE);
  for (const gain of [0.02, 0.1, 0.5]) {
    for (const start of [0, 4, 9]) { // el celular se calibra en distintos momentos de la ola
      const detector = new BlowDetector();
      let blown = 0;
      for (let i = start * RATE; i + 2048 < sea.length; i += 400) {
        const mic = sea.subarray(i, i + 2048).map((v) => v * gain);
        if (detector.process(mic, RATE, 400 / RATE) > 0.05) blown += 400 / RATE;
      }
      assert.equal(blown, 0, `volumen ${gain}, desde ${start} s`);
    }
  }
});
