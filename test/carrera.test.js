import assert from 'node:assert/strict';
import test from 'node:test';
import { Circuit, COLORS, Race, RULES } from '../public/pantalla/carrera.js';

const DT = 1 / 60;
const circuit = new Circuit();
const run = (race, seconds, each) => {
  for (let t = 0; t < seconds; t += DT) { each?.(t); race.step(DT); if (race.state === 'final') return t; }
  return seconds;
};

test('el circuito es cerrado, sin tramos que se toquen', () => {
  assert.ok(circuit.length > 180 && circuit.length < 260, `largo ${circuit.length}`);
  const { points, count, step, width } = circuit;
  for (let i = 0; i < count; i += 4) {
    for (let j = i; j < count; j += 4) {
      const along = Math.min(j - i, count - (j - i)) * step;
      if (along < width * 3) continue;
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
  race.start();
  const boats = [...race.players.values()];
  assert.equal(new Set(boats.map((p) => p.color)).size, 8);
  for (const a of boats) {
    assert.ok(circuit.distanceTo(a.x, a.z) < circuit.width / 2 - 1.4);
    for (const b of boats) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= 4);
  }
});

test('la bahía no toca la pista', () => {
  const { bay, width } = circuit;
  assert.ok(circuit.distanceTo(bay.x, bay.z) > bay.radius + width / 2 + 3);
});

test('en la sala se navega libre, sin salir de la bahía ni quedarse trabado', () => {
  const { bay } = circuit;
  for (const turn of [0, 0.3, -1, 1]) {
    const race = new Race(circuit, { max: 8 });
    const boats = Array.from({ length: 8 }, (_, i) => race.join(`p${i}`, ''));
    for (const a of boats) for (const b of boats) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 4);
    const sailed = boats.map(() => 0);
    run(race, 60, (t) => boats.forEach((p, i) => {
      race.control(p.id, (t + i) % 3 < 1.5 ? 0.8 : 0, turn);
      sailed[i] += p.speed * DT;
      assert.ok(Math.hypot(p.x - bay.x, p.z - bay.z) < bay.radius + 1.5);
    }));
    assert.ok(Math.min(...sailed) > 150, `giro ${turn}: ${Math.min(...sailed).toFixed(0)} m`);
  }
});

test('llegar o irse de la sala no mueve a los demás; la salida pone a todos en su puesto', () => {
  const race = new Race(circuit, { max: 4 });
  const ana = race.join('ana', 'Ana');
  race.join('luis', 'Luis');
  run(race, 4, () => race.control('ana', 1, 0.2));
  const { x, z } = ana;
  race.join('eva', 'Eva');
  assert.deepEqual([ana.x, ana.z], [x, z]);
  race.start();
  for (const p of race.players.values()) {
    assert.ok(circuit.distanceTo(p.x, p.z) < circuit.width / 2);
    assert.equal(p.speed, 0);
    assert.ok(p.progress < 0);
  }
  race.backToLobby();
  assert.ok(Math.hypot(ana.x - circuit.bay.x, ana.z - circuit.bay.z) <= circuit.bay.radius);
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
  for (let i = 0; i < 7; i++) race.join(`bot-${i}`, '', { bot: true });
  race.start();
  const ana = race.players.get('ana');
  const seconds = run(race, 600, () => {
    const a = race.autopilot(ana);
    race.control('ana', 0.95, a.steer);
  });
  assert.equal(race.state, 'final');
  const ranking = race.ranking();
  assert.equal(ranking[0].id, 'ana');
  assert.ok(ranking[0].finish > 40, `llegó en ${ranking[0].finish}`);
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

test('las curvas son más abiertas que media pista', () => {
  const { points, count, step, width } = circuit;
  for (let i = 0; i < count; i++) {
    const a = points[i], b = points[(i + 4) % count];
    const bend = Math.abs(Math.atan2(a.tx * b.tz - a.tz * b.tx, a.tx * b.tx + a.tz * b.tz));
    assert.ok(bend * (width / 2) < 4 * step, `curva muy cerrada en el metro ${Math.round(i * step)}`);
  }
});

// Choca en todo el circuito, por los dos lados y en todos los ángulos.
function crashes(steer, blow, limit) {
  let worst = 0;
  for (let s = 4; s < circuit.length - 30; s += 7) {
    for (const side of [-1, 1]) {
      for (let k = 0; k < 12; k++) {
        const race = new Race(circuit, { max: 1 });
        const p = race.join('ana', 'Ana');
        race.state = 'carrera';
        const spot = circuit.at(s, side * (circuit.width / 2 - 1.5));
        Object.assign(p, { x: spot.x, z: spot.z, heading: spot.heading + (k * Math.PI) / 6, progress: s, best: s });
        let t = 0;
        for (; t < limit && p.progress < s + 12; t += DT) { race.control('ana', blow(t), steer(race, p)); race.step(DT); }
        assert.ok(t < limit, `trabado en el metro ${s}, lado ${side}, ángulo ${k * 30}`);
        worst = Math.max(worst, t);
      }
    }
  }
  return worst;
}
test('ningún choque deja el barco trabado', () => {
  const puffs = (t) => (t % 3 < 1.5 ? 0.6 : 0);
  console.log(`  peor caso girando bien: ${crashes((race, p) => race.autopilot(p).steer, puffs, 10).toFixed(1)} s`);
  console.log(`  peor caso sin girar: ${crashes(() => 0, puffs, 15).toFixed(1)} s`);
});

test('quien queda al revés vuelve solo al sentido correcto, y lo andado atrás no cuenta', () => {
  const race = new Race(circuit, { max: 1 });
  const p = race.join('ana', 'Ana');
  race.start();
  run(race, RULES.countdown + 0.1);
  p.heading += Math.PI;
  run(race, 1, () => race.control('ana', 1, 0));
  assert.ok(p.progress < p.best);
  run(race, 8, () => race.control('ana', 1, 0));
  assert.ok(p.progress > 10);
  assert.equal(p.finish, null);
});

test('una vuelta no agota: se sopla menos de 20 segundos', () => {
  const race = new Race(circuit, { max: 1 });
  const p = race.join('ana', 'Ana');
  race.start();
  let blown = 0;
  run(race, 120, (t) => {
    const blow = t % 3 < 1.2 ? 0.6 : 0;
    if (blow && race.state === 'carrera') blown += DT;
    race.control('ana', blow, race.autopilot(p).steer);
  });
  console.log(`  a soplidos normales: vuelta de ${p.finish.toFixed(0)} s, soplando ${blown.toFixed(0)} s`);
  assert.ok(blown < 20 && p.finish < 45);
});

test('si todos se van, la pantalla vuelve a la sala', () => {
  const race = new Race(circuit, { max: 2 });
  race.join('ana', 'Ana');
  race.join('bot-1', '', { bot: true });
  race.start();
  run(race, 5);
  race.leave('ana');
  for (let t = 0; t < 22; t += DT) race.step(DT);
  assert.equal(race.state, 'sala');
  assert.equal(race.players.has('ana'), false);
});

test('cada uno elige su color, sin repetir y solo en la sala', () => {
  const race = new Race(circuit, { max: 8 });
  const ana = race.join('ana', 'Ana', { color: COLORS[4] });
  const luis = race.join('luis', 'Luis', { color: COLORS[4] }); // ya lo tiene Ana
  assert.equal(ana.color, COLORS[4]);
  assert.notEqual(luis.color, COLORS[4]);
  assert.equal(race.paint('luis', COLORS[4]), false);
  assert.equal(race.paint('luis', 'rosa chillón'), false);
  assert.equal(race.paint('luis', COLORS[7]), true);
  assert.equal(luis.color, COLORS[7]);
  for (let i = 0; i < 6; i++) race.join(`p${i}`, '');
  const free = COLORS.find((c) => race.isFree(c));
  assert.ok(free, 'con la sala llena aún se puede cambiar');
  race.start();
  assert.equal(race.paint('ana', free), false);
});
