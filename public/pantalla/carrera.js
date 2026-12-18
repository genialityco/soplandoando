// Circuito, física y reglas de la carrera. No usa Three.js ni el navegador,
// así se puede probar en Node. El plano del mar es x/z; el rumbo 0 mira a -z.

import { MAX_PLAYERS } from './ajustes.js';

export { MAX_PLAYERS };

// Hay más colores que jugadores: siempre queda alguno libre para cambiar. Si
// MAX_PLAYERS pasa de la lista, se añaden tonos repartidos por la rueda de color.
export const COLORS = ['#e9523a', '#2757c8', '#f0ae1f', '#2c9a5e', '#8344d6', '#e0518f', '#2b2f3a', '#8a5a2b', '#4fb4ea', '#a5c42f', '#f2ede4'];
while (COLORS.length <= MAX_PLAYERS) COLORS.push(hue(COLORS.length * 137.5));

function hue(degrees) {
  const channel = (n) => {
    const k = (n + degrees / 30) % 12;
    const value = 0.5 - 0.35 * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255).toString(16).padStart(2, '0');
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

export const RULES = {
  push: 4.8,            // empuje de un soplido al máximo
  softBlow: 0.6,        // menor que 1: un soplido suave ya empuja bastante
  drag: 0.05,           // freno proporcional a la velocidad: bajo, para deslizarse entre soplidos
  dragFast: 0.032,      // freno extra cuando va rápido
  turn: 1.15,           // giro máximo, en radianes por segundo
  turnStill: 0.6,       // parte de ese giro disponible casi parado
  edgeTurn: 2.4,        // las boyas enderezan más rápido de lo que gira el timón
  rescueAfter: 1.5,     // segundos trabado (o al revés) antes de ayudar
  lostAfter: 4,         // segundos soplando sin ganar terreno, por ejemplo en círculos
  boatRadius: 2.5,
  countdown: 3,
  lateSeconds: 25,      // margen para los demás cuando llega el primero
  leaveSeconds: 8,      // tiempo para reconectar antes de perder el sitio
  bayRadius: 18,        // bahía donde se navega libre antes de la salida
};

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const approach = (from, to, dt, tau) => from + (to - from) * (1 - Math.exp(-dt / tau));
export const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// --- Circuito -----------------------------------------------------------------
// Corto a propósito: soplar cansa. Las curvas deben ser más abiertas que media
// pista, o los barcos se atascarían en la esquina interior (hay una prueba).
const SHAPE = [
  [0, 30], [26, 30], [45, 16], [42, -8], [22, -18],
  [0, -14], [-22, -22], [-43, -14], [-46, 10], [-27, 28],
].map(([x, z]) => [x * 0.87, z * 0.87]);

export class Circuit {
  constructor(shape = SHAPE, width = 19) {
    this.width = width;
    // Curva suave (Catmull-Rom cerrada) que pasa por los puntos...
    const dense = [];
    const n = shape.length;
    for (let i = 0; i < n; i++) {
      const [a, b, c, d] = [-1, 0, 1, 2].map((k) => shape[(i + k + n) % n]);
      for (let j = 0; j < 80; j++) {
        const t = j / 80;
        dense.push([0, 1].map((k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t
          + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t
          + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3)));
      }
    }
    dense.push(dense[0]);
    // ...repartida en tramos iguales de ~1 m.
    const marks = [0];
    for (let i = 1; i < dense.length; i++) {
      marks.push(marks[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
    }
    this.length = marks.at(-1);
    this.count = Math.round(this.length);
    this.step = this.length / this.count;
    this.points = [];
    for (let i = 0, k = 0; i < this.count; i++) {
      const s = i * this.step;
      while (marks[k + 1] < s) k++;
      const t = (s - marks[k]) / (marks[k + 1] - marks[k]);
      this.points.push({
        x: dense[k][0] + (dense[k + 1][0] - dense[k][0]) * t,
        z: dense[k][1] + (dense[k + 1][1] - dense[k][1]) * t,
      });
    }
    this.points.forEach((p, i) => {
      const a = this.points[(i - 1 + this.count) % this.count];
      const b = this.points[(i + 1) % this.count];
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      p.tx = (b.x - a.x) / len;
      p.tz = (b.z - a.z) / len;
    });

    // Boyas de la pista: rojas a la izquierda (-1) y claras a la derecha (1).
    const each = Math.round(this.length / 9);
    this.buoys = Array.from({ length: each * 2 }, (_, i) => {
      const side = i % 2 ? 1 : -1, s = ((Math.floor(i / 2) + 0.5) / each) * this.length;
      return { ...this.at(s, side * (width / 2 + 0.6)), side, s };
    });
    // Bahía: mar abierto junto a la salida, rodeado de boyas amarillas (0).
    const radius = RULES.bayRadius;
    const { x, z } = this.at(0, width / 2 + 9 + radius);
    this.bay = { x, z, radius };
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      this.buoys.push({ x: x + Math.sin(a) * (radius + 3), z: z + Math.cos(a) * (radius + 3), side: 0, s: i * 1.7 });
    }
  }

  // Punto a `s` metros de la salida, desplazado `side` metros a la derecha.
  at(s, side = 0) {
    const f = (((s / this.step) % this.count) + this.count) % this.count;
    const i = Math.floor(f) % this.count, t = f - Math.floor(f);
    const a = this.points[i], b = this.points[(i + 1) % this.count];
    let tx = a.tx + (b.tx - a.tx) * t, tz = a.tz + (b.tz - a.tz) * t;
    const len = Math.hypot(tx, tz);
    tx /= len; tz /= len;
    return {
      x: a.x + (b.x - a.x) * t - tz * side,
      z: a.z + (b.z - a.z) * t + tx * side,
      tx, tz, heading: Math.atan2(-tx, -tz),
    };
  }

  // Busca solo cerca de donde ya estaba el barco: así no se pueden saltar tramos.
  project(x, z, near, range = 12) {
    const center = Math.round(near / this.step);
    let best = Infinity, index = center;
    for (let i = center - range; i <= center + range; i++) {
      const p = this.points[((i % this.count) + this.count) % this.count];
      const d = (x - p.x) ** 2 + (z - p.z) ** 2;
      if (d < best) { best = d; index = i; }
    }
    const p = this.points[((index % this.count) + this.count) % this.count];
    return {
      s: index * this.step + (x - p.x) * p.tx + (z - p.z) * p.tz,
      side: -(x - p.x) * p.tz + (z - p.z) * p.tx,
    };
  }

  distanceTo(x, z) {
    return Math.sqrt(Math.min(...this.points.map((p) => (x - p.x) ** 2 + (z - p.z) ** 2)));
  }
}

// --- Carrera ------------------------------------------------------------------
// Estados: sala -> cuenta -> carrera -> final -> cuenta -> ...
// En la sala cada uno navega libre por la bahía; al dar la salida, a su puesto.
const AT_REST = { vx: 0, vz: 0, speed: 0, finish: null, wrongWay: 0, stuck: 0, lost: 0, rescue: false, idle: 0, edge: false };

export class Race {
  constructor(circuit, { laps = 1, max = 4 } = {}) {
    this.circuit = circuit;
    this.laps = laps;
    this.max = clamp(max, 1, MAX_PLAYERS);
    this.players = new Map();
    this.state = 'sala';
    this.clock = 0;
    this.time = 0;
    this.countdown = 0;
    this.firstFinish = null;
    this.abandoned = 0;
  }

  // Devuelve el jugador, o null si la sala está llena. `color` es el que prefiere.
  join(id, name, { bot = false, color = null } = {}) {
    const known = this.players.get(id);
    if (known) {
      known.connected = true;
      known.name = name || known.name;
      return known;
    }
    if (this.players.size >= this.max) return null;
    const player = {
      id, bot,
      name: name || `Barco ${this.players.size + 1}`,
      color: this.isFree(color) ? color : COLORS.find((c) => this.isFree(c)),
      connected: true, leftAt: 0, racing: false,
      blow: 0, steer: 0, wind: 0,
      x: 0, z: 0, heading: 0, progress: 0, best: 0, ...AT_REST,
    };
    this.players.set(id, player);
    if (this.state === 'sala') this.placeInBay(player);
    return player;
  }

  isFree(color) {
    return COLORS.includes(color) && ![...this.players.values()].some((p) => p.color === color);
  }

  // Solo en la sala: en carrera el color es lo que identifica a cada barco.
  paint(id, color) {
    const p = this.players.get(id);
    if (!p || this.state !== 'sala' || !this.isFree(color)) return false;
    p.color = color;
    return true;
  }

  leave(id) {
    const p = this.players.get(id);
    if (p) Object.assign(p, { connected: false, leftAt: this.clock, blow: 0, steer: 0 });
  }

  control(id, blow, steer) {
    const p = this.players.get(id);
    if (p) { p.blow = clamp(blow, 0, 1); p.steer = clamp(steer, -1, 1); }
  }

  get captain() {
    return [...this.players.values()].find((p) => p.connected && !p.bot) ?? null;
  }

  // En el hueco más despejado de la bahía, sin mover a los demás.
  placeInBay(player) {
    const { bay } = this.circuit;
    const others = [...this.players.values()].filter((p) => p !== player && p.racing);
    let spot = null, most = -1;
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4, r = Math.sqrt(i / 9) * bay.radius * 0.8;
      const x = bay.x + Math.sin(a) * r, z = bay.z + Math.cos(a) * r;
      const room = Math.min(bay.radius, ...others.map((p) => Math.hypot(p.x - x, p.z - z)));
      if (room > most + 0.01) { most = room; spot = { x, z }; }
    }
    Object.assign(player, AT_REST, spot, { heading: 0, progress: 0, best: 0, racing: true });
  }

  placeOnGrid() {
    const list = [...this.players.values()];
    list.forEach((p, i) => {
      const row = Math.floor(i / 4);
      const inRow = Math.min(4, list.length - row * 4);
      const s = -6 - row * 9;
      const { x, z, heading } = this.circuit.at(s, ((i % 4) - (inRow - 1) / 2) * 4.2);
      Object.assign(p, AT_REST, { x, z, heading, progress: s, best: s, racing: true });
    });
  }

  start() {
    if (this.state !== 'sala' && this.state !== 'final') return false;
    this.dropAbsent(0);
    if (!this.captain) return false;
    this.placeOnGrid();
    this.state = 'cuenta';
    this.countdown = RULES.countdown;
    this.time = 0;
    this.firstFinish = null;
    this.abandoned = 0;
    return true;
  }

  backToLobby() {
    this.state = 'sala';
    this.dropAbsent(0);
    for (const p of this.players.values()) p.racing = false;
    for (const p of this.players.values()) this.placeInBay(p);
  }

  dropAbsent(seconds) {
    let changed = false;
    for (const p of this.players.values()) {
      if (!p.connected && this.clock - p.leftAt >= seconds) { this.players.delete(p.id); changed = true; }
    }
    return changed;
  }

  ranking() {
    return [...this.players.values()].filter((p) => p.racing).sort((a, b) => {
      if (a.finish !== null && b.finish !== null) return a.finish - b.finish;
      if (a.finish !== null) return -1;
      if (b.finish !== null) return 1;
      return b.progress - a.progress;
    });
  }

  lapOf(p) {
    return clamp(Math.floor(p.progress / this.circuit.length) + 1, 1, this.laps);
  }

  step(dt) {
    this.clock += dt;
    const racing = this.state === 'carrera' || this.state === 'final';

    if (this.state === 'sala') this.dropAbsent(RULES.leaveSeconds);
    if (this.state === 'cuenta') {
      this.countdown -= dt;
      if (this.countdown <= 0) this.state = 'carrera';
    }
    if (this.state === 'carrera') this.time += dt;

    const boats = [...this.players.values()].filter((p) => p.racing);
    for (const p of boats) {
      const auto = p.bot || p.finish !== null;
      let { blow, steer } = p;
      if (auto && racing) ({ blow, steer } = this.autopilot(p));
      blow **= RULES.softBlow;
      p.wind = approach(p.wind, blow, dt, blow > p.wind ? 0.1 : 0.45);
      p.idle = racing && p.wind < 0.08 && p.speed < 2 ? p.idle + dt : 0;
      if (racing) this.move(p, steer, dt);
      else if (this.state === 'sala') this.roam(p, steer, dt);
    }
    if (this.state !== 'cuenta') this.separate(boats);
    if (this.state === 'carrera') this.checkFinish(boats, dt);
  }

  // Lo usan los barcos de prueba y los que ya llegaron a la meta.
  autopilot(p) {
    const wobble = p.bot ? Math.sin(this.clock * 0.7 + p.color.charCodeAt(2)) : 0;
    const target = this.circuit.at(p.progress + 8, wobble * 4);
    const want = Math.atan2(-(target.x - p.x), -(target.z - p.z));
    const pace = p.finish !== null ? 0.18 : 0.5 + 0.35 * Math.sin(this.clock * 1.1 + p.color.charCodeAt(1) * 2);
    return { blow: pace, steer: clamp(-wrapAngle(want - p.heading) * 2.2, -1, 1) };
  }

  // Timón, viento y agua: lo mismo en la bahía que en la pista.
  sail(p, steer, turn, dt) {
    p.heading = wrapAngle(p.heading - steer * turn
      * (RULES.turnStill + (1 - RULES.turnStill) * Math.min(1, p.speed / 5)) * dt);

    // Velocidad hacia delante y deriva lateral, que el agua frena enseguida.
    const fx = -Math.sin(p.heading), fz = -Math.cos(p.heading);
    let forward = p.vx * fx + p.vz * fz;
    const drift = (-p.vx * fz + p.vz * fx) * Math.exp(-dt / 0.3);
    forward += (p.wind * RULES.push - RULES.drag * forward - RULES.dragFast * forward * Math.abs(forward)) * dt;
    p.vx = fx * forward - fz * drift;
    p.vz = fz * forward + fx * drift;
    p.x += p.vx * dt;
    p.z += p.vz * dt;
  }

  // Navegar libre: al llegar al borde de la bahía, el barco da la vuelta.
  roam(p, steer, dt) {
    this.sail(p, steer, RULES.turn, dt);
    const { bay } = this.circuit;
    const dx = p.x - bay.x, dz = p.z - bay.z, far = Math.hypot(dx, dz);
    p.edge = far > bay.radius;
    if (p.edge) {
      const nx = dx / far, nz = dz / far;
      p.x = bay.x + nx * bay.radius;
      p.z = bay.z + nz * bay.radius;
      const out = Math.max(0, p.vx * nx + p.vz * nz);
      p.vx -= nx * out;
      p.vz -= nz * out;
      const back = wrapAngle(Math.atan2(nx, nz) - p.heading);
      p.heading = wrapAngle(p.heading + clamp(back, -RULES.edgeTurn * dt, RULES.edgeTurn * dt));
    }
    p.speed = Math.hypot(p.vx, p.vz);
  }

  move(p, steer, dt) {
    const { circuit } = this;
    const before = p.progress;
    let turn = RULES.turn;
    if (p.rescue) { // el barco se endereza solo hacia la pista
      const ahead = circuit.at(p.progress + 9);
      const off = wrapAngle(Math.atan2(-(ahead.x - p.x), -(ahead.z - p.z)) - p.heading);
      steer = clamp(-off * 3, -1, 1);
      turn = RULES.edgeTurn;
      if (Math.abs(off) < 0.25) Object.assign(p, { rescue: false, stuck: 0, lost: 0, wrongWay: 0 });
    }
    this.sail(p, steer, turn, dt);

    // Las boyas son un borde blando: frenan y enderezan, pero no detienen.
    let { s, side } = circuit.project(p.x, p.z, p.progress);
    const limit = circuit.width / 2 - 1.4;
    p.edge = Math.abs(side) > limit;
    if (p.edge) {
      side = Math.sign(side) * limit;
      const c = circuit.at(s, side);
      p.x = c.x; p.z = c.z;
      const out = (-p.vx * c.tz + p.vz * c.tx) * Math.sign(side);
      if (out > 0) { p.vx += c.tz * out * Math.sign(side); p.vz -= c.tx * out * Math.sign(side); }
      const keep = Math.exp(-0.7 * dt);
      p.vx *= keep; p.vz *= keep;
      // Siempre hacia delante y un poco hacia dentro: nunca contra el jugador
      // que intenta volver a la pista.
      const inward = c.heading + Math.sign(side) * 0.2;
      p.heading = wrapAngle(p.heading + clamp(wrapAngle(inward - p.heading), -RULES.edgeTurn * dt, RULES.edgeTurn * dt));
    }
    p.progress = s;
    p.speed = Math.hypot(p.vx, p.vz);

    const t = circuit.at(s);
    const facing = -Math.sin(p.heading) * t.tx - Math.cos(p.heading) * t.tz;
    p.wrongWay = facing < -0.3 ? p.wrongWay + dt : 0;
    // Soplar sin avanzar: está trabado contra las boyas o contra otro barco.
    const blocked = p.wind > 0.2 && (s - before) / dt < 0.7;
    p.stuck = blocked ? p.stuck + dt : Math.max(0, p.stuck - dt * 2);
    if (s > p.best + 3) { p.best = s; p.lost = 0; } else if (p.wind > 0.2) p.lost += dt;
    if (p.stuck > RULES.rescueAfter || p.wrongWay > RULES.rescueAfter || p.lost > RULES.lostAfter) p.rescue = true;
  }

  // Choques: se empujan entre sí sin perder casi velocidad.
  separate(boats) {
    for (let i = 0; i < boats.length; i++) {
      for (let j = i + 1; j < boats.length; j++) {
        const a = boats[i], b = boats[j];
        if (a.finish !== null || b.finish !== null) continue;
        const dx = b.x - a.x, dz = b.z - a.z;
        const d = Math.hypot(dx, dz) || 0.01;
        const overlap = RULES.boatRadius * 2 * 0.8 - d;
        if (overlap <= 0) continue;
        const nx = dx / d, nz = dz / d;
        a.x -= nx * overlap * 0.25; a.z -= nz * overlap * 0.25;
        b.x += nx * overlap * 0.25; b.z += nz * overlap * 0.25;
        const hit = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
        if (hit > 0) {
          a.vx -= nx * hit * 0.5; a.vz -= nz * hit * 0.5;
          b.vx += nx * hit * 0.5; b.vz += nz * hit * 0.5;
        }
      }
    }
  }

  checkFinish(boats, dt) {
    const goal = this.laps * this.circuit.length;
    for (const p of boats) {
      if (p.finish === null && p.progress >= goal) {
        p.finish = this.time;
        this.firstFinish ??= this.time;
      }
    }
    this.abandoned = this.captain ? 0 : this.abandoned + dt;
    if (this.abandoned > 20) { this.backToLobby(); return; }

    const pending = boats.some((p) => p.finish === null && p.connected);
    const late = this.firstFinish !== null && this.time > this.firstFinish + RULES.lateSeconds;
    if (!pending || late) this.state = 'final';
  }
}
