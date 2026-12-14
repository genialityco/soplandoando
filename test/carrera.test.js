import assert from 'node:assert/strict';
import test from 'node:test';
import { Circuit, Race, RULES } from '../public/pantalla/carrera.js';

const DT = 1 / 60;
const circuit = new Circuit();
const run = (race, seconds, each) => {
  for (let t = 0; t < seconds; t += DT) { each?.(t); race.step(DT); if (race.state === 'final') return t; }
  return seconds;
};

test('el circuito es cerrado, sin tramos que se toquen', () => {
  assert.ok(circuit.length > 300 && circuit.length < 600, `largo ${circuit.length}`);
  const { points, count, step, width } = circuit;
  for (let i = 0; i < count; i += 4) {
    for (let j = i; j < count; j += 4) {
      const along = Math.min(j - i, count - (j - i)) * step;
      if (along < width * 2.5) continue;
      const d = Math.hypot(points[i].x - points[j].x, points[i].z - points[j].z);
      assert.ok(d > width + 4, `tramos ${i} y ${j} a ${d.toFixed(1)} m`);
    }
  }
});

test('la sala respeta el cupo y los que vuelven conservan su barco', () => {
  const race = new Race(circuit, { max: 2 });
  const ana = race.join('ana', 'Ana');
  race.join('luis', 'Luis');
  assert.equal(race.join('eva', 'Eva'), null);
  race.leave('ana');
  assert.equal(race.join('ana', 'Ana'), ana);
  race.leave('ana');
  run(race, RULES.leaveSeconds + 1);
  assert.ok(race.join('eva', 'Eva'));
});

test('los barcos salen dentro del circuito y sin tocarse', () => {
  const race = new Race(circuit, { max: 8 });
  for (let i = 0; i < 8; i++) race.join(`p${i}`, '');
  const boats = [...race.players.values()];
  assert.equal(new Set(boats.map((p) => p.color)).size, 8);
  for (const a of boats) {
    assert.ok(circuit.distanceTo(a.x, a.z) < circuit.width / 2 - 1.4);
    for (const b of boats) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= 4);
  }
});

test('nadie avanza antes de la señal', () => {
  const race = new Race(circuit, { max: 1 });
  const p = race.join('ana', 'Ana');
  race.start();
  const from = p.progress;
  run(race, RULES.countdown - 0.1, () => race.control('ana', 1, 0));
  assert.equal(race.state, 'cuenta');
  assert.equal(p.progress, from);
});

test('una carrera con ocho barcos termina y da una clasificación', () => {
  const race = new Race(circuit, { max: 8, laps: 2 });
  race.join('ana', 'Ana');
  for (let i = 0; i < 7; i++) race.join(`bot-${i}`, '', true);
  race.start();
  const ana = race.players.get('ana');
  const seconds = run(race, 600, () => {
    const a = race.autopilot(ana);
    race.control('ana', 0.95, a.steer);
  });
  assert.equal(race.state, 'final');
  const ranking = race.ranking();
  assert.equal(ranking[0].id, 'ana');
  assert.ok(ranking[0].finish > 60, `llegó en ${ranking[0].finish}`);
  console.log(`  2 vueltas: primero ${ranking[0].finish.toFixed(0)} s, fin ${seconds.toFixed(0)} s`);
});

test('soplar sin girar no termina la carrera más rápido que conducir', () => {
  const time = (drive) => {
    const race = new Race(circuit, { max: 1 });
    const p = race.join('ana', 'Ana');
    race.start();
    run(race, 400, () => race.control('ana', 0.8, drive ? race.autopilot(p).steer : 0));
    return p.finish ?? Infinity;
  };
  const good = time(true), lazy = time(false);
  console.log(`  1 vuelta: conduciendo ${good.toFixed(0)} s, sin girar ${lazy.toFixed(0)} s`);
  assert.ok(good < lazy * 0.9);
});

test('dar la vuelta hacia atrás no cuenta como vuelta', () => {
  const race = new Race(circuit, { max: 1 });
  const p = race.join('ana', 'Ana');
  race.start();
  run(race, RULES.countdown + 0.1);
  p.heading += Math.PI;
  run(race, 20, () => race.control('ana', 1, 0));
  assert.ok(p.progress < -20);
  assert.ok(p.wrongWay > 1);
  assert.equal(p.finish, null);
});

test('si todos se van, la pantalla vuelve a la sala', () => {
  const race = new Race(circuit, { max: 2 });
  race.join('ana', 'Ana');
  race.join('bot-1', '', true);
  race.start();
  run(race, 5);
  race.leave('ana');
  for (let t = 0; t < 22; t += DT) race.step(DT);
  assert.equal(race.state, 'sala');
  assert.equal(race.players.has('ana'), false);
});
