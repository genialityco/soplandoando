// Lo que se ve en el celular: tu barco desde arriba, con la proa hacia arriba.
// El viento nace en el borde inferior, donde está el micrófono, sube e infla la
// vela. Debajo pasa la pista de verdad, con los demás barcos.

const WIDTH_M = 25; // metros de mar que caben a lo ancho del celular
const SAND = '#fff1dc';
const approach = (from, to, dt, tau) => from + (to - from) * (1 - Math.exp(-dt / tau));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };

export class Scene {
  constructor(canvas, circuit) {
    this.canvas = canvas;
    this.c = canvas.getContext('2d');
    this.circuit = circuit;
    const start = circuit.at(-6);
    this.me = { x: start.x, z: start.z, heading: start.heading, speed: 0 };
    this.view = start.heading;
    this.boats = [];
    this.wind = [];
    this.trail = [];
    this.sail = 0;
    this.sailSpeed = 0;
    this.time = 0;

    const each = Math.round(circuit.length / 9); // las mismas boyas que en la pantalla grande
    this.buoys = Array.from({ length: each * 2 }, (_, i) => {
      const side = i % 2 ? 1 : -1;
      return { ...circuit.at(((Math.floor(i / 2) + 0.5) / each) * circuit.length, side * (circuit.width / 2 + 0.6)), side };
    });
  }

  resize() {
    const ratio = Math.min(devicePixelRatio, 2);
    this.w = innerWidth;
    this.h = innerHeight;
    this.canvas.width = Math.round(this.w * ratio);
    this.canvas.height = Math.round(this.h * ratio);
    this.ratio = ratio;
    this.k = Math.min(this.w, 460) / WIDTH_M;
  }

  // Posiciones que manda la pantalla, unas 10 veces por segundo.
  setBoats(list, myColor) {
    const jump = (a, b) => Math.hypot(a.x - b.x, a.z - b.z) > 9;
    this.boats = list.map((next) => {
      const known = this.boats.find((b) => b.color === next.color);
      return known && !jump(known, next) ? Object.assign(known, { target: next }) : { ...next, target: next };
    });
    const mine = this.boats.find((b) => b.color === myColor);
    if (mine && mine !== this.me) {
      this.me = mine;
      this.view = mine.heading;
      this.trail = [];
    }
  }

  move(dt) {
    // Entre un aviso y el siguiente, cada barco sigue navegando por su cuenta.
    for (const b of this.boats) {
      const t = b.target;
      t.x -= Math.sin(t.heading) * t.speed * dt;
      t.z -= Math.cos(t.heading) * t.speed * dt;
      b.x = approach(b.x, t.x, dt, 0.12);
      b.z = approach(b.z, t.z, dt, 0.12);
      b.heading += wrap(t.heading - b.heading) * (1 - Math.exp(-dt / 0.12));
      b.speed = approach(b.speed, t.speed, dt, 0.2);
    }
    this.view += wrap(this.me.heading - this.view) * (1 - Math.exp(-dt / 0.35));
  }

  // blow 0..1, steer -1..1; boatY y mouthY en píxeles.
  draw(dt, blow, steer, boatY, mouthY) {
    this.time += dt;
    this.move(dt);
    this.sailSpeed += ((blow - this.sail) * 90 - this.sailSpeed * 9) * dt;
    this.sail = Math.max(-0.1, Math.min(1.15, this.sail + this.sailSpeed * dt));

    const { c, w, h } = this;
    this.x0 = w / 2;
    this.y0 = boatY;
    this.sin = Math.sin(this.view);
    this.cos = Math.cos(this.view);
    c.setTransform(this.ratio, 0, 0, this.ratio, 0, 0);
    c.fillStyle = '#0f5f69';
    c.fillRect(0, 0, w, h);
    this.drawTrack();
    this.drawRipples();
    this.drawTrail(dt);
    for (const b of this.boats) if (b !== this.me) this.drawBoat(b, 0.35, wrap(this.view - b.heading));
    this.drawWind(dt, blow, mouthY);
    this.drawBoat(this.me, this.sail, wrap(this.view - this.me.heading) + steer * 0.3, 1.25);
  }

  // Del mar a la pantalla, girando para que la proa mire hacia arriba.
  toScreen(x, z) {
    const dx = x - this.me.x, dz = z - this.me.z;
    return [
      this.x0 + (dx * this.cos - dz * this.sin) * this.k,
      this.y0 + (dx * this.sin + dz * this.cos) * this.k,
    ];
  }

  drawTrack() {
    const { c, k, circuit } = this;
    c.beginPath();
    for (let i = 0; i < circuit.points.length; i += 2) c.lineTo(...this.toScreen(circuit.points[i].x, circuit.points[i].z));
    c.closePath();
    c.lineJoin = 'round';
    c.lineWidth = circuit.width * k;
    c.strokeStyle = '#2b8b91';
    c.stroke();
    c.lineWidth = (circuit.width - 0.7) * k;
    c.strokeStyle = '#1a757d';
    c.stroke();

    // Flechas en el sentido de la carrera.
    c.lineWidth = 0.5 * k;
    c.lineCap = 'round';
    c.strokeStyle = '#3f9aa0';
    const gaps = Math.round(circuit.length / 11);
    for (let i = 0; i < gaps; i++) {
      const s = (i / gaps) * circuit.length;
      c.beginPath();
      for (const [back, side] of [[-1.4, -2], [0, 0], [-1.4, 2]]) {
        const p = circuit.at(s + back, side);
        c.lineTo(...this.toScreen(p.x, p.z));
      }
      c.stroke();
    }

    // Línea de meta a cuadros.
    const squares = 14;
    for (let row = 0; row < 2; row++) {
      for (let i = 0; i < squares; i++) {
        const side = ((i + 0.5) / squares - 0.5) * circuit.width;
        const spot = circuit.at(row * 1.35, side);
        const [x, y] = this.toScreen(spot.x, spot.z);
        const size = (circuit.width / squares) * k;
        c.save();
        c.translate(x, y);
        c.rotate(this.view - circuit.at(0).heading);
        c.fillStyle = (i + row) % 2 ? '#0a343d' : SAND;
        c.fillRect(-size / 2, -size / 2, size + 0.5, size + 0.5);
        c.restore();
      }
    }

    for (const b of this.buoys) {
      const [x, y] = this.toScreen(b.x, b.z);
      if (y < -20 || y > this.h + 20 || x < -20 || x > this.w + 20) continue;
      c.beginPath();
      c.arc(x, y, 0.75 * k, 0, 7);
      c.fillStyle = b.side < 0 ? '#e9523a' : SAND;
      c.fill();
      c.beginPath();
      c.arc(x, y, 0.35 * k, 0, 7);
      c.fillStyle = b.side < 0 ? SAND : '#e9523a';
      c.fill();
    }
  }

  // Olitas fijas en el mar: al avanzar, se ven pasar.
  drawRipples() {
    const { c, k, me } = this;
    const cell = 4.5, reach = Math.ceil((Math.max(this.w, this.h) / k / cell) * 0.75);
    const cx = Math.round(me.x / cell), cz = Math.round(me.z / cell);
    c.strokeStyle = '#ffffff30';
    c.lineWidth = 1.6;
    c.beginPath();
    for (let i = -reach; i <= reach; i++) {
      for (let j = -reach; j <= reach; j++) {
        const r = hash(cx + i, cz + j);
        if (r < 0.35) continue;
        const [x, y] = this.toScreen((cx + i + r) * cell, (cz + j + hash(cz + j, cx + i)) * cell);
        if (x < -20 || x > this.w + 20 || y < -20 || y > this.h + 20) continue;
        const size = (0.35 + r * 0.5) * k, bob = Math.sin(this.time * 1.6 + r * 20) * 1.5;
        c.moveTo(x - size, y + bob);
        c.quadraticCurveTo(x, y - size * 0.6 + bob, x + size, y + bob);
      }
    }
    c.stroke();
  }

  drawTrail(dt) {
    const { c, me, k } = this;
    for (const p of this.trail) p.age += dt;
    const last = this.trail[0];
    if (!last || Math.hypot(last.x - me.x, last.z - me.z) > 0.8) this.trail.unshift({ x: me.x, z: me.z, age: 0 });
    while (this.trail.length > 40 || this.trail.at(-1)?.age > 3.5) this.trail.pop();
    for (const p of this.trail) {
      const [x, y] = this.toScreen(p.x, p.z);
      c.beginPath();
      c.arc(x, y, (0.8 + p.age * 0.8) * k, 0, 7);
      c.fillStyle = `rgba(255,241,220,${(0.16 * (1 - p.age / 3.5)).toFixed(3)})`;
      c.fill();
    }
  }

  // El soplido: sale de abajo, se abre en abanico y empuja la vela.
  drawWind(dt, blow, mouthY) {
    const { c, w, y0 } = this;
    const x0 = w / 2;
    if (blow > 0.02) {
      const glow = c.createRadialGradient(x0, mouthY + 30, 0, x0, mouthY + 30, 90 + blow * 190);
      glow.addColorStop(0, `rgba(255,241,220,${0.15 + blow * 0.45})`);
      glow.addColorStop(1, 'rgba(255,241,220,0)');
      c.fillStyle = glow;
      c.fillRect(0, y0, w, this.h - y0);
    }
    this.pending = (this.pending ?? 0) + blow * 110 * dt;
    for (; this.pending >= 1; this.pending--) {
      const spread = (Math.random() - 0.5) * 2;
      this.wind.push({ spread, at: 0, speed: 1.5 + Math.random() * 0.9 + blow, curl: Math.random() * 7, power: 0.4 + blow * 0.6 });
    }
    const reach = mouthY - y0 + 0.2 * this.h; // sigue un poco más allá de la vela
    const spot = (p, at) => [
      x0 + p.spread * (14 + at * w * 0.36) + Math.sin(at * 7 + p.curl) * 7 * at,
      mouthY - at * reach,
    ];
    c.lineCap = 'round';
    this.wind = this.wind.filter((p) => {
      p.at += p.speed * dt;
      if (p.at > 1.15) return false;
      const alpha = p.power * Math.min(1, p.at * 6) * Math.min(1, (1.15 - p.at) * 3);
      c.strokeStyle = `rgba(255,248,236,${(alpha * 0.8).toFixed(3)})`;
      c.lineWidth = 1.5 + p.power * 2;
      c.beginPath();
      c.moveTo(...spot(p, Math.max(0, p.at - 0.13)));
      c.quadraticCurveTo(...spot(p, Math.max(0, p.at - 0.06)), ...spot(p, p.at));
      c.stroke();
      return true;
    });
  }

  drawBoat(boat, sail, angle, size = 1) {
    const { c } = this;
    const [x, y] = this.toScreen(boat.x, boat.z);
    if (y < -80 || y > this.h + 80 || x < -80 || x > this.w + 80) return;
    const k = this.k * 1.2 * size;
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.scale(k, k);

    const hull = (grow) => {
      c.beginPath();
      c.moveTo(0, -2.7 - grow);
      c.bezierCurveTo(1.1 + grow, -1.4, 1.2 + grow, 0.6, 0.85 + grow, 2.6 + grow);
      c.lineTo(-0.85 - grow, 2.6 + grow);
      c.bezierCurveTo(-1.2 - grow, 0.6, -1.1 - grow, -1.4, 0, -2.7 - grow);
      c.closePath();
    };
    hull(0.3); c.fillStyle = '#ffffff38'; c.fill(); // espuma
    hull(0); c.fillStyle = '#8a3d20'; c.fill();
    hull(-0.17); c.fillStyle = '#d9a66c'; c.fill();
    c.fillStyle = '#f3d6a8';
    for (const z of [0.7, 1.6]) c.fillRect(-0.85, z, 1.7, 0.32);

    // Vela vista desde arriba: se curva hacia la proa, en la dirección del soplo.
    const half = 2.35, yard = -0.1, belly = 0.25 + Math.max(0, sail) * 2.5;
    const flutter = (1 - Math.min(1, Math.max(0, sail) * 2)) * Math.sin(this.time * 5) * 0.12;
    c.beginPath();
    c.moveTo(-half, yard);
    c.bezierCurveTo(-half * 0.75, yard - belly * 1.35 + flutter, half * 0.75, yard - belly * 1.35 - flutter, half, yard);
    c.bezierCurveTo(half * 0.6, yard - belly * 0.28, -half * 0.6, yard - belly * 0.28, -half, yard);
    c.closePath();
    c.save();
    c.shadowColor = '#0a343d80';
    c.shadowBlur = 10;
    c.shadowOffsetY = 5;
    c.fillStyle = SAND;
    c.fill();
    c.restore();
    c.save();
    c.clip();
    c.fillStyle = boat.color ?? '#f2644b';
    for (const i of [0, 2, 4, 6]) c.fillRect(-half + (i * half * 2) / 7, yard - 5, (half * 2) / 7, 6);
    c.restore();
    c.lineWidth = 0.2;
    c.strokeStyle = '#7a4a26';
    c.beginPath();
    c.moveTo(-half - 0.15, yard);
    c.lineTo(half + 0.15, yard);
    c.stroke();
    c.beginPath();
    c.arc(0, yard, 0.24, 0, 7);
    c.fillStyle = '#f3d6a8';
    c.fill();
    c.restore();
  }
}
