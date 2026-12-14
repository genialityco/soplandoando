import * as THREE from 'three';

// Barco hecho por código. Proa hacia -z. Para usar un modelo GLB, basta con
// devolver { group, update } igual que aquí.
const LENGTH = 5.4;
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

const sailTexture = () => canvasTexture(1024, 1024, (c, w, h) => {
  c.fillStyle = '#fff1dc';
  c.fillRect(0, 0, w, h);
  c.fillStyle = '#e9523a';
  for (const i of [1, 3, 5]) c.fillRect((i * w) / 7, 0, w / 7, h);
  c.fillStyle = 'rgba(70,35,20,.16)';
  for (let i = 1; i < 5; i++) c.fillRect(0, (i * h) / 5, w, 4);
});

export function createBoat() {
  const group = new THREE.Group();
  const add = (geometry, material) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const wood = (map) => new THREE.MeshStandardMaterial({ map, roughness: 0.75, side: THREE.DoubleSide });
  const trim = new THREE.MeshStandardMaterial({ color: '#f3d6a8', roughness: 0.6 });
  const spar = new THREE.MeshStandardMaterial({ color: '#a86b3c', roughness: 0.7 });

  // Casco, espejo de popa y cubierta.
  const section = (t, s) => {
    const a = (s - 0.5) * Math.PI;
    const rail = railAt(t), keel = Math.min(keelAt(t), rail - 0.02);
    return [widthAt(t) * Math.sin(a), rail - (rail - keel) * Math.max(0, Math.cos(a)) ** 0.75, zAt(t)];
  };
  const hullWood = wood(planks('#9a4f2c', 'rgba(40,15,5,.55)', 16));
  add(surface(40, 24, section), hullWood);
  add(surface(1, 24, (top, s) => {
    const [x, y, z] = section(0, s);
    return [x, top ? railAt(0) : y, z];
  }), hullWood);
  const deckY = (t) => Math.min(railAt(t) - 0.2, 0.55 + t * 0.12);
  add(surface(30, 6, (v, s) => {
    const t = v * 0.94;
    return [widthAt(t) * 0.95 * (s * 2 - 1), deckY(t), zAt(t)];
  }), wood(planks('#d9a66c', 'rgba(80,40,15,.5)', 9)));

  for (const side of [-1, 1]) {
    const rail = [], stripe = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      rail.push(new THREE.Vector3(side * widthAt(t), railAt(t) + 0.02, zAt(t)));
      const [x, y, z] = section(t, side < 0 ? 0.13 : 0.87);
      stripe.push(new THREE.Vector3(x * 1.01, y, z));
    }
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(rail), 60, 0.06, 8), trim);
    add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(stripe), 60, 0.035, 6), trim);
  }
  add(new THREE.CylinderGeometry(0.055, 0.055, widthAt(0) * 2, 8).rotateZ(Math.PI / 2), trim)
    .position.set(0, railAt(0) + 0.02, zAt(0));
  const bench = new THREE.BoxGeometry(1.75, 0.08, 0.36);
  for (const z of [0.55, 1.55]) add(bench, trim).position.set(0, 0.74, z);
  add(new THREE.CylinderGeometry(0.2, 0.2, 0.5, 14), spar).position.set(0.42, 0.84, 2.1);

  // Mástil y verga.
  const MAST_Z = -0.45, YARD_Y = 4.75, SAIL_W = 3.7, SAIL_H = 3.05;
  add(new THREE.CylinderGeometry(0.06, 0.1, 5.3, 12), spar).position.set(0, 2.95, MAST_Z);
  add(new THREE.CylinderGeometry(0.055, 0.055, SAIL_W + 0.35, 10).rotateZ(Math.PI / 2), spar)
    .position.set(0, YARD_Y, MAST_Z - 0.12);
  add(new THREE.SphereGeometry(0.11, 12, 8), trim).position.set(0, 5.62, MAST_Z);

  // Vela cuadrada: se deforma en cada cuadro según el viento.
  const COLS = 26, ROWS = 22;
  const sailGeometry = surface(ROWS, COLS, (v, u) => [(u - 0.5) * SAIL_W, -v * SAIL_H, 0]);
  const map = sailTexture();
  const sail = add(sailGeometry, new THREE.MeshStandardMaterial({
    map, emissiveMap: map, emissive: '#ff9d6a', emissiveIntensity: 0.22, // luz que atraviesa la tela
    roughness: 0.9, side: THREE.DoubleSide,
  }));
  sail.position.set(0, YARD_Y - 0.05, MAST_Z - 0.18);
  sail.frustumCulled = false;

  // Cabos: dos siguen las puntas de la vela, tres sujetan el mástil.
  const ropeMaterial = new THREE.LineBasicMaterial({ color: '#5b3a22' });
  const rope = (from, to) => {
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([from, to]), ropeMaterial);
    line.frustumCulled = false;
    group.add(line);
    return line;
  };
  const sheets = [-1, 1].map((side) => rope(new THREE.Vector3(), new THREE.Vector3(side * 0.85, railAt(0.12), zAt(0.12))));
  const mastTop = new THREE.Vector3(0, 5.4, MAST_Z);
  for (const side of [-1, 1]) rope(mastTop, new THREE.Vector3(side * 1.02, railAt(0.45), zAt(0.45)));
  rope(mastTop, new THREE.Vector3(0, railAt(1), zAt(1)));

  // Banderín.
  const FLAG = 14;
  const flagGeometry = surface(FLAG, 2, (v) => [0, 0, v]);
  const flag = add(flagGeometry, new THREE.MeshStandardMaterial({ color: '#f2644b', side: THREE.DoubleSide, roughness: 0.9 }));
  flag.position.copy(mastTop);
  flag.frustumCulled = false;

  let flutter = 0;
  return {
    group,
    update({ sail: amount, wind, time }, dt) {
      flutter += dt * (2 + wind * 12);
      const full = Math.max(0, amount);

      const p = sailGeometry.attributes.position;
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
            -(amount * (belly * 1.35 + v * 0.35) + loose + tremble));
        }
      }
      p.needsUpdate = true;
      sailGeometry.computeVertexNormals();

      sheets.forEach((line, k) => {
        const corner = ROWS * (COLS + 1) + (k ? COLS : 0);
        const ends = line.geometry.attributes.position;
        ends.setXYZ(0, p.getX(corner), p.getY(corner) + sail.position.y, p.getZ(corner) + sail.position.z);
        ends.needsUpdate = true;
      });

      const q = flagGeometry.attributes.position;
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
      flagGeometry.computeVertexNormals();
    },
  };
}
