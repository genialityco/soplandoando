import * as THREE from 'three';

// Reparte la pantalla: una cámara detrás de cada barco, o una sola general.
export function gridFor(count, aspect) {
  if (count <= 1) return { cols: 1, rows: 1 };
  const wide = aspect >= 1;
  // Dos de largo por cada uno de corto: 2×1, 2×2, 3×2, 4×2, 4×3, 5×3…
  const short = Math.ceil(Math.sqrt(count / 2));
  const long = Math.ceil(count / short);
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

// Sala: la bahía entera desde lo alto, con la pista al fondo.
export class LobbyCamera {
  constructor({ bay }) {
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.3, 4000);
    this.bay = bay;
  }

  update(aspect, time) {
    const { camera, bay } = this;
    const sway = Math.sin(time * 0.12) * 3;
    camera.position.set(bay.x + sway, 19 + Math.sin(time * 0.21) * 0.5, bay.z + 42);
    camera.lookAt(bay.x, 0, bay.z);
    // El panel ocupa la izquierda (o abajo): la bahía se encuadra en lo que queda.
    const wide = aspect >= 1;
    const half = (bay.radius + 5.5) / 46 / (wide ? 0.6 : 1);
    camera.fov = Math.max(34, (2 * Math.atan(half / aspect)) / toRad);
    camera.setViewOffset(aspect, 1, wide ? -0.18 * aspect : 0, wide ? 0 : 0.17, aspect, 1);
  }
}
