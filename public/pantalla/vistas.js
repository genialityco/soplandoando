import * as THREE from 'three';

// Reparte la pantalla: una cámara detrás de cada barco, o una sola general.
export function gridFor(count, aspect) {
  if (count <= 1) return { cols: 1, rows: 1 };
  const wide = aspect >= 1;
  const [long, short] = count === 2 ? [2, 1] : count <= 4 ? [2, 2] : count <= 6 ? [3, 2] : [4, 2];
  return wide ? { cols: long, rows: short } : { cols: short, rows: long };
}

const approach = (from, to, dt, tau) => from + (to - from) * (1 - Math.exp(-dt / tau));
const toRad = Math.PI / 180;

// En una vista estrecha se abre el ángulo para no perder de vista los lados.
function fit(camera, aspect, vertical, horizontal) {
  const needed = (2 * Math.atan(Math.tan((horizontal * toRad) / 2) / aspect)) / toRad;
  camera.fov = Math.min(78, Math.max(vertical, needed));
  camera.aspect = aspect;
  camera.updateProjectionMatrix();
}

export class ChaseCamera {
  constructor(player) {
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.3, 4000);
    this.heading = player.heading;
    this.zoom = 0;
  }

  update(p, aspect, dt) {
    const turn = Math.atan2(Math.sin(p.heading - this.heading), Math.cos(p.heading - this.heading));
    this.heading += turn * (1 - Math.exp(-dt / 0.4));
    this.zoom = approach(this.zoom, Math.min(1, p.speed / 10), dt, 1);
    const fx = -Math.sin(this.heading), fz = -Math.cos(this.heading);
    const back = 14.5 + this.zoom * 2.5;
    this.camera.position.set(p.x - fx * back, 9.2, p.z - fz * back);
    this.camera.lookAt(p.x + fx * 11, 1.2, p.z + fz * 11);
    fit(this.camera, aspect, 46 + this.zoom * 7, 48);
  }
}

// Sala y resultados: plano tranquilo de la salida con todos los barcos.
export class LobbyCamera {
  constructor(circuit) {
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.3, 4000);
    this.circuit = circuit;
  }

  update(rows, aspect, time) {
    const c = this.circuit.at(-6 - (rows - 1) * 4.5);
    const back = 21 + rows * 5, sway = Math.sin(time * 0.15) * 4;
    // El panel ocupa la izquierda (o abajo): los barcos se encuadran al otro lado.
    const shift = aspect >= 1 ? 6.5 : 0, drop = aspect >= 1 ? 0 : 7;
    const rx = -c.tz, rz = c.tx;
    this.camera.position.set(
      c.x - c.tx * back + rx * (sway - shift), 9 + Math.sin(time * 0.21) * 0.6, c.z - c.tz * back + rz * (sway - shift));
    this.camera.lookAt(c.x - rx * shift, 3 - drop, c.z - rz * shift);
    fit(this.camera, aspect, 42, 48);
  }
}
