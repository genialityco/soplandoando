import assert from 'node:assert/strict';
import test from 'node:test';
import { Helm, steerFromTilt, tiltDegrees } from '../public/soplar/timon.js';

test('inclinar a la derecha gira a la derecha, tumbado o en diagonal', () => {
  for (const beta of [0, 30, 60]) {
    assert.ok(tiltDegrees(beta, 25) > 10, `beta ${beta}`);
    assert.ok(tiltDegrees(beta, -25) < -10, `beta ${beta}`);
  }
  // De pie como un volante: girado 30° a la derecha, el sensor da beta 60, gamma 90.
  assert.ok(Math.abs(tiltDegrees(60, 90) - 30) < 0.01);
});

test('pequeños temblores no giran y hay un tope', () => {
  assert.equal(Math.abs(steerFromTilt(2.5)), 0);
  assert.equal(steerFromTilt(45), 1);
  assert.equal(steerFromTilt(-45), -1);
  assert.ok(steerFromTilt(16) > 0.4 && steerFromTilt(16) < 0.6);
});

test('salir con el celular inclinado no quita giro hacia ningún lado', () => {
  const helm = new Helm();
  helm.available = true;
  const hold = (tilt) => { helm.tilt = tilt; let steer; for (let i = 0; i < 180; i++) steer = helm.read(1 / 60); return steer; };
  for (const start of [-35, 0, 35]) {
    hold(start);
    helm.center(8);
    assert.ok(hold(38) > 0.95 && hold(-38) < -0.95, `salida a ${start}°`);
    assert.ok(Math.abs(hold(0)) < 0.2);
  }
});
