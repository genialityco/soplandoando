import * as THREE from 'three';
import { mergeGeometries } from 'three/utils';
import { createTrail, waveAt } from './mar.js';

// Barco hecho por código, con la proa hacia -z. El casco es común a todos;
// la vela, el banderín y la estela son de cada jugador.
const SCALE = 1.2;
const LENGTH = 5.4;
const MAST_Z = -0.45, YARD_Y = 4.75, SAIL_W = 3.7, SAIL_H = 3.05;
const COLS = 26, ROWS = 22, FLAG = 14;

// t recorre el barco: 0 = popa, 1 = proa.
const widthAt = (t) => 1.06 * (1 - t ** 3.4) * (0.74 + 0.26 * Math.sin(Math.PI * Math.min(1, t * 1.3)));
const railAt = (t) => 0.62 + 0.62 * Math.abs(t - 0.4) ** 1.8 * (t > 0.4 ? 2.6 : 1.6);
const keelAt = (t) => -0.5 + (railAt(1) + 0.42) * t ** 7;
const zAt = (t) => LENGTH / 2 - t * LENGTH;

function surface(rows, cols, point) {
  const positions = [], uvs = [], index = [];
  for (let i = 0; i <= rows; i++) {
    for (let j = 0; j <= cols; j++) {
      positions.push(...point(i / rows, j / cols));
      uvs.push(j / cols, i / rows);
    }
  }
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const a = i * (cols + 1) + j, b = a + cols + 1;
      index.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

function canvasTexture(w, h, draw) {
  const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
  draw(canvas.getContext('2d'), w, h);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

// Tablones a lo largo del barco (u va de borda a borda).
const planks = (base, line, count) => canvasTexture(512, 64, (c, w, h) => {
  c.fillStyle = base;
  c.fillRect(0, 0, w, h);
  for (let i = 0; i < count; i++) {
    c.fillStyle = `rgba(0,0,0,${((i * 37) % 10) / 110})`;
    c.fillRect((i * w) / count, 0, w / count, h);
    c.fillStyle = line;
    c.fillRect((i * w) / count, 0, 3, h);
  }
});

// Vela a rayas del color del jugador, con su nombre para reconocerlo de lejos.
function sailTexture(color, name) {
  const texture = canvasTexture(512, 512, (c, w, h) => {
    c.fillStyle = '#fff1dc';
    c.fillRect(0, 0, w, h);
    c.fillStyle = color;
    for (const i of [0, 2, 4, 6]) c.fillRect((i * w) / 7, 0, w / 7, h);
    c.fillStyle = 'rgba(70,35,20,.16)';
    for (let i = 1; i < 5; i++) c.fillRect(0, (i * h) / 5, w, 2);
    c.fillStyle = '#fff1dc';
    c.fillRect(0, h * 0.4, w, h * 0.24);
    let size = 110;
    do c.font = `800 ${--size}px Bricolage, sans-serif`; while (c.measureText(name).width > w * 0.9);
    c.fillStyle = '#0a343d';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(name, w / 2, h * 0.525);
  });
  texture.flipY = false; // v = 0 es el borde de arriba
  return texture;
}

// Piezas fijas, unidas por material para dibujarlas de una vez.
let parts;
function staticParts() {
  if (parts) return parts;
  const hull = [], trim = [], spar = [];
  const section = (t, s) => {
    const a = (s - 0.5) * Math.PI;
    const rail = railAt(t), keel = Math.min(keelAt(t), rail - 0.02);
    return [widthAt(t) * Math.sin(a), rail - (rail - keel) * Math.max(0, Math.cos(a)) ** 0.75, zAt(t)];
  };
  hull.push(surface(40, 24, section));
  hull.push(surface(1, 24, (top, s) => {
    const [x, y, z] = section(0, s);
    return [x, top ? railAt(0) : y, z];
  }));
  const deck = surface(30, 6, (v, s) => {
    const t = v * 0.94;
    return [widthAt(t) * 0.95 * (s * 2 - 1), Math.min(railAt(t) - 0.2, 0.55 + t * 0.12), zAt(t)];
  });

  for (const side of [-1, 1]) {
    const rail = [], stripe = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      rail.push(new THREE.Vector3(side * widthAt(t), railAt(t) + 0.02, zAt(t)));
      const [x, y, z] = section(t, side < 0 ? 0.13 : 0.87);
      stripe.push(new THREE.Vector3(x * 1.01, y, z));
    }
    trim.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rail), 50, 0.06, 6));
    trim.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(stripe), 50, 0.035, 5));
  }
  trim.push(new THREE.CylinderGeometry(0.055, 0.055, widthAt(0) * 2, 8).rotateZ(Math.PI / 2).translate(0, railAt(0) + 0.02, zAt(0)));
  for (const z of [0.55, 1.55]) trim.push(new THREE.BoxGeometry(1.75, 0.08, 0.36).translate(0, 0.74, z));
  trim.push(new THREE.SphereGeometry(0.11, 12, 8).translate(0, 5.62, MAST_Z));
  spar.push(new THREE.CylinderGeometry(0.2, 0.2, 0.5, 14).translate(0.42, 0.84, 2.1));
  spar.push(new THREE.CylinderGeometry(0.06, 0.1, 5.3, 12).translate(0, 2.95, MAST_Z));
  spar.push(new THREE.CylinderGeometry(0.055, 0.055, SAIL_W + 0.35, 10).rotateZ(Math.PI / 2).translate(0, YARD_Y, MAST_Z - 0.12));

  const wood = (map) => new THREE.MeshStandardMaterial({ map, roughness: 0.75, side: THREE.DoubleSide });
  const ropes = [];
  const top = [0, 5.4, MAST_Z];
  for (const side of [-1, 1]) ropes.push(...top, side * 1.02, railAt(0.45), zAt(0.45));
  ropes.push(...top, 0, railAt(1), zAt(1));
  parts = {
    meshes: [
      [mergeGeometries(hull), wood(planks('#9a4f2c', 'rgba(40,15,5,.55)', 16))],
      [deck, wood(planks('#d9a66c', 'rgba(80,40,15,.5)', 9))],
      [mergeGeometries(trim), new THREE.MeshStandardMaterial({ color: '#f3d6a8', roughness: 0.6 })],
      [mergeGeometries(spar), new THREE.MeshStandardMaterial({ color: '#a86b3c', roughness: 0.7 })],
    ],
    ropes: new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(ropes, 3)),
    ropeMaterial: new THREE.LineBasicMaterial({ color: '#5b3a22' }),
  };
  return parts;
}

export function createBoat(player) {
  const group = new THREE.Group();
  group.scale.setScalar(SCALE);
  group.rotation.order = 'YXZ';
  const add = (geometry, material) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const { meshes, ropes, ropeMaterial } = staticParts();
  for (const [geometry, material] of meshes) add(geometry, material);
  group.add(new THREE.LineSegments(ropes, ropeMaterial));

  const map = sailTexture(player.color, player.name);
  const sailGeometry = surface(ROWS, COLS, (v, u) => [(u - 0.5) * SAIL_W, -v * SAIL_H, 0]);
  const sailMaterial = new THREE.MeshStandardMaterial({
    map, emissiveMap: map, emissive: '#ff9d6a', emissiveIntensity: 0.22, // luz que atraviesa la tela
    roughness: 0.9, side: THREE.DoubleSide,
  });
  // Vista de frente, la tela saldría en espejo: se le da la vuelta para leer el nombre.
  sailMaterial.onBeforeCompile = (shader) => {
    for (const [chunk, uv] of [['map_fragment', 'vMapUv'], ['emissivemap_fragment', 'vEmissiveMapUv']]) {
      shader.fragmentShader = shader.fragmentShader.replace(`#include <${chunk}>`,
        THREE.ShaderChunk[chunk].replaceAll(uv, `vec2(gl_FrontFacing ? 1.0 - ${uv}.x : ${uv}.x, ${uv}.y)`));
    }
  };
  const sail = add(sailGeometry, sailMaterial);
  sail.position.set(0, YARD_Y - 0.05, MAST_Z - 0.18);

  // Cabos que siguen las puntas de la vela.
  const sheetGeometry = new THREE.BufferGeometry().setFromPoints([-1, 1].flatMap((side) => [
    new THREE.Vector3(), new THREE.Vector3(side * 0.85, railAt(0.12), zAt(0.12)),
  ]));
  group.add(new THREE.LineSegments(sheetGeometry, ropeMaterial));

  const flagGeometry = surface(FLAG, 2, (v) => [0, 0, v]);
  const flagMaterial = new THREE.MeshStandardMaterial({ color: player.color, side: THREE.DoubleSide, roughness: 0.9 });
  const flag = add(flagGeometry, flagMaterial);
  flag.position.set(0, 5.4, MAST_Z);
  for (const child of group.children) child.frustumCulled = false;

  const trail = createTrail();
  const s = { sail: 0.08, sailSpeed: 0, pitch: 0, pitchSpeed: 0, roll: 0, lean: 0, flutter: Math.random() * 9, heading: player.heading };

  return {
    player,
    name: player.name,
    color: player.color,
    group,
    trail: trail.mesh,
    travel: 0, // recorrido de las ráfagas de viento

    update(p, time, dt) {
      const { wind } = p;
      this.travel += dt * (8 + wind * 34);
      s.flutter += dt * (2 + wind * 12);

      // La vela es un resorte: se infla de golpe y rebota un poco.
      for (let left = dt; left > 0; left -= 1 / 60) {
        const h = Math.min(left, 1 / 60);
        s.sailSpeed += ((0.08 + wind * 0.92 - s.sail) * 70 - s.sailSpeed * 8) * h;
        s.sail += s.sailSpeed * h;
      }

      // Flota sobre las olas reales: se mide la altura en proa, popa y costados.
      const fx = -Math.sin(p.heading), fz = -Math.cos(p.heading);
      const h = (ahead, side) => waveAt(p.x + fx * ahead - fz * side, p.z + fz * ahead + fx * side, time);
      const bow = h(2.6, 0), stern = h(-2.6, 0), port = h(0, -1.1), starboard = h(0, 1.1);
      const ease = 1 - Math.exp(-dt / 0.2);
      const turning = dt > 0 ? Math.atan2(Math.sin(p.heading - s.heading), Math.cos(p.heading - s.heading)) / dt : 0;
      s.heading = p.heading;
      s.lean += (Math.max(-1, Math.min(1, turning)) * Math.min(1, p.speed / 5) * 0.16 - s.lean) * ease;
      s.pitch += (Math.atan2(bow - stern, 5.2) * 0.8 - wind * 0.06 + Math.min(0.05, p.speed * 0.004) - s.pitch) * ease;
      s.roll += (Math.atan2(starboard - port, 2.2) * 0.7 + Math.sin(time * 0.9 + p.x) * 0.02 - s.roll) * ease;
      group.position.set(p.x, (bow + stern + port + starboard) / 4 - 0.16, p.z);
      group.rotation.set(s.pitch, p.heading, s.roll + s.lean);

      shapeSail(sailGeometry.attributes.position, s, wind, time);
      sailGeometry.computeVertexNormals();
      const q = sailGeometry.attributes.position, ends = sheetGeometry.attributes.position;
      for (const k of [0, 1]) {
        const corner = ROWS * (COLS + 1) + k * COLS;
        ends.setXYZ(k * 2, q.getX(corner), q.getY(corner) + sail.position.y, q.getZ(corner) + sail.position.z);
      }
      ends.needsUpdate = true;
      shapeFlag(flagGeometry.attributes.position, s, wind);
      flagGeometry.computeVertexNormals();
      trail.update(p, dt);
    },

    dispose() {
      trail.dispose();
      for (const thing of [map, sailGeometry, sailMaterial, sheetGeometry, flagGeometry, flagMaterial]) thing.dispose();
    },
  };
}

function shapeSail(p, { sail, flutter }, wind, time) {
  const full = Math.max(0, sail);
  for (let i = 0; i <= ROWS; i++) {
    for (let j = 0; j <= COLS; j++) {
      const v = i / ROWS, u = j / COLS;
      const arch = Math.max(0, Math.sin(Math.PI * u));
      const belly = arch ** 0.8 * Math.sin(Math.PI * (0.12 + v * 0.74)) ** 0.9 * Math.min(1, v * 5);
      const loose = (1 - Math.min(1, wind * 1.4)) * v * 0.07 * Math.sin(time * 2.1 + u * 7 + v * 3);
      const tremble = wind * 0.018 * Math.sin(flutter * 1.7 + u * 16 + v * 9) * v;
      p.setXYZ(i * (COLS + 1) + j,
        (u - 0.5) * SAIL_W * (1 - full * 0.1 * v),
        -v * SAIL_H * (1 - full * 0.1) + arch * v * v * 0.22,
        -(sail * (belly * 1.35 + v * 0.35) + loose + tremble));
    }
  }
  p.needsUpdate = true;
}

function shapeFlag(q, { flutter }, wind) {
  const lift = Math.min(1, 0.25 + wind * 1.2);
  for (let i = 0; i <= FLAG; i++) {
    for (let j = 0; j <= 2; j++) {
      const v = i / FLAG;
      q.setXYZ(i * 3 + j,
        Math.sin(v * 6 - flutter * 1.5) * 0.14 * v + v * 0.75,
        (j - 1) * 0.24 * (1 - v) - v * (1 - lift) * 0.8,
        -v * 1.5 * (0.35 + 0.65 * lift));
    }
  }
  q.needsUpdate = true;
}
