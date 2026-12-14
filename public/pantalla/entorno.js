import * as THREE from 'three';
import { horizonColor, skyGLSL, skyUniforms, sunDirection } from './cielo.glsl.js';
import { createTrack, seaUniforms, waveAt } from './mar.js';

export function createSky() {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(2500, 48, 24), new THREE.ShaderMaterial({
    uniforms: { ...skyUniforms, ...seaUniforms },
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vDir;
      uniform float uTime;
      ${skyGLSL}
      void main() {
        vec3 d = normalize(vDir);
        vec3 c = skyColor(d);
        c += vec3(1.0, 0.8, 0.5) * smoothstep(0.9988, 0.9992, dot(d, uSun)) * 2.5;
        if (d.y > 0.0) { // nubes alargadas
          vec2 p = d.xz / (d.y + 0.12) * vec2(0.9, 2.0) + uTime * 0.006;
          float n = noise(p) * 0.5 + noise(p * 2.1 + 7.0) * 0.3 + noise(p * 4.3 + 3.0) * 0.2;
          float cloud = smoothstep(0.52, 0.8, n) * smoothstep(0.02, 0.16, d.y);
          c = mix(c, vec3(1.0, 0.78, 0.64), cloud * 0.6);
        }
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  return { mesh, sunDirection, horizon: horizonColor };
}

// Ráfagas: cintas que salen desde el espectador hacia el barco. Hay un solo
// juego, que se coloca detrás del barco de cada cámara antes de dibujarla.
export function createWind(count = 70) {
  const ribbon = new THREE.PlaneGeometry(1, 1, 1, 28).rotateX(-Math.PI / 2);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(ribbon.index);
  geometry.setAttribute('position', ribbon.attributes.position);
  geometry.instanceCount = count;
  const seeds = Float32Array.from({ length: count * 4 }, Math.random);
  geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  const uniforms = { uTravel: { value: 0 }, uWind: { value: 0 } };
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      attribute vec4 aSeed;
      uniform float uTravel;
      varying float vAlpha;
      void main() {
        float along = position.z + 0.5; // 0 = punta, 1 = cola
        float run = fract(aSeed.x + uTravel * (0.7 + aSeed.y * 0.6) / 46.0);
        float z = 14.0 - run * 46.0 + along * (3.0 + aSeed.z * 5.0);
        vec3 p = (modelMatrix * vec4(
          (aSeed.w - 0.5) * 15.0 + sin(z * 0.2 + aSeed.x * 30.0) * 0.3,
          0.9 + aSeed.y * 6.5 + sin(z * 0.28 + aSeed.z * 30.0) * 0.22,
          z, 1.0)).xyz;
        // Grosor siempre de cara a la cámara, para que se vea como un trazo.
        vec3 side = normalize(cross(mat3(modelMatrix) * vec3(0.0, 0.0, 1.0), cameraPosition - p));
        float taper = sin(along * 3.14159);
        p += side * position.x * 0.06 * taper;
        vAlpha = taper * smoothstep(0.0, 0.12, run) * (1.0 - smoothstep(0.65, 1.0, run));
        vAlpha *= smoothstep(4.0, 10.0, distance(cameraPosition, p));
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */`
      varying float vAlpha;
      uniform float uWind;
      void main() {
        gl_FragColor = vec4(1.0, 0.97, 0.92, vAlpha * smoothstep(0.03, 0.7, uWind) * 0.6);
      }`,
  }));
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return {
    mesh,
    follow(boat) {
      mesh.visible = Boolean(boat) && boat.player.wind > 0.03;
      if (!mesh.visible) return;
      uniforms.uTravel.value = boat.travel;
      uniforms.uWind.value = boat.player.wind;
      mesh.position.set(boat.player.x, 0, boat.player.z);
      mesh.rotation.y = boat.player.heading;
      mesh.updateMatrixWorld();
    },
  };
}

// Salpicaduras en la proa de todos los barcos.
export function createSpray(count = 700) {
  const positions = new Float32Array(count * 3);
  const life = new Float32Array(count);
  const velocity = Array.from({ length: count }, () => new THREE.Vector3());
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aLife', new THREE.BufferAttribute(life, 1));
  const points = new THREE.Points(geometry, new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */`
      attribute float aLife;
      varying float vLife;
      void main() {
        vLife = aLife;
        vec4 m = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = (50.0 + 60.0 * aLife) / -m.z;
        gl_Position = aLife > 0.0 ? projectionMatrix * m : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: /* glsl */`
      varying float vLife;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        gl_FragColor = vec4(1.0, 0.95, 0.88, (1.0 - smoothstep(0.2, 0.5, d)) * min(1.0, vLife * 1.6) * 0.75);
      }`,
  }));
  points.frustumCulled = false;

  let next = 0;
  const spot = new THREE.Vector3();
  return {
    points,
    update(boats, time, dt) {
      for (const { group, player } of boats) {
        let amount = Math.max(0, player.speed - 2.5) * 16 * dt + Math.random();
        if (player.speed <= 2.5) continue;
        group.updateMatrixWorld();
        for (; amount >= 1; amount--) {
          const side = Math.random() < 0.5 ? -1 : 1;
          spot.set(side * (0.25 + Math.random() * 0.45), 0.05, -2.1 + Math.random() * 0.7);
          group.localToWorld(spot).toArray(positions, next * 3);
          velocity[next]
            .set(side * (0.8 + Math.random() * 1.8), 1.2 + Math.random() * player.speed * 0.28, -player.speed * (0.4 + Math.random() * 0.3))
            .applyAxisAngle(THREE.Object3D.DEFAULT_UP, player.heading);
          life[next] = 0.6 + Math.random() * 0.4;
          next = (next + 1) % count;
        }
      }
      for (let i = 0; i < count; i++) {
        if (life[i] <= 0) continue;
        const v = velocity[i], k = i * 3;
        life[i] -= dt * 1.1;
        v.y -= 7 * dt;
        positions[k] += v.x * dt;
        positions[k + 1] += v.y * dt;
        positions[k + 2] += v.z * dt;
        if (positions[k + 1] < waveAt(positions[k], positions[k + 2], time) - 0.1) life[i] = 0;
      }
      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.aLife.needsUpdate = true;
    },
  };
}

function rough(geometry, amount, seed) {
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = Math.sin(x * 2.3 + seed) * Math.cos(z * 2.9 - seed) + Math.sin(y * 3.7 + x * 1.7 + seed * 2) * 0.6;
    const k = 1 + n * amount;
    p.setXYZ(i, x * k, y * k, z * k);
  }
  geometry.computeVertexNormals();
  return geometry;
}

// Pista, boyas, arco de salida e islas.
export function createScenery(circuit) {
  const group = new THREE.Group();
  group.add(createTrack(circuit));
  const buoys = createBuoys(circuit);
  const gate = createGate(circuit);
  group.add(...buoys.meshes, gate.group, createIslands(circuit));
  return {
    group,
    update(time) { buoys.update(time); gate.update(time); },
    prepare: gate.prepare,
  };
}

// Boyas rojas a la izquierda y claras a la derecha, para leer las curvas.
function createBuoys(circuit) {
  const each = Math.round(circuit.length / 9);
  const spots = [];
  for (let i = 0; i < each; i++) {
    for (const side of [-1, 1]) {
      const s = ((i + 0.5) / each) * circuit.length;
      spots.push({ ...circuit.at(s, side * (circuit.width / 2 + 0.6)), side, s });
    }
  }
  const material = () => new THREE.MeshStandardMaterial({ roughness: 0.5 });
  const body = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.42, 0.62, 0.9, 14), material(), spots.length);
  const cone = new THREE.InstancedMesh(new THREE.ConeGeometry(0.38, 1.3, 14).translate(0, 1.1, 0), material(), spots.length);
  const red = new THREE.Color('#e9523a'), cream = new THREE.Color('#fff1dc');
  spots.forEach(({ side }, i) => {
    body.setColorAt(i, side < 0 ? red : cream);
    cone.setColorAt(i, side < 0 ? cream : red);
  });
  body.frustumCulled = cone.frustumCulled = false;

  const dummy = new THREE.Object3D();
  return {
    meshes: [body, cone],
    update(time) {
      spots.forEach(({ x, z, s }, i) => {
        dummy.position.set(x, waveAt(x, z, time) + 0.2, z);
        dummy.rotation.set(Math.sin(time * 1.1 + s) * 0.09, 0, Math.sin(time * 1.3 + s * 2) * 0.12);
        dummy.updateMatrix();
        body.setMatrixAt(i, dummy.matrix);
        cone.setMatrixAt(i, dummy.matrix);
      });
      body.instanceMatrix.needsUpdate = cone.instanceMatrix.needsUpdate = true;
    },
  };
}

function createGate(circuit) {
  const group = new THREE.Group();
  const { x, z, heading } = circuit.at(0);
  group.position.set(x, 0, z);
  group.rotation.y = heading;
  const half = circuit.width / 2 + 0.6, HEIGHT = 10.5;

  const canvas = Object.assign(document.createElement('canvas'), { width: 1024, height: 128 });
  const c = canvas.getContext('2d');
  c.fillStyle = '#0a343d';
  c.fillRect(0, 0, 1024, 128);
  for (let i = 0; i < 32; i++) {
    for (let j = 0; j < 4; j++) {
      if (i > 9 && i < 22) continue;
      c.fillStyle = (i + j) % 2 ? '#0a343d' : '#fff1dc';
      c.fillRect(i * 32, j * 32, 32, 32);
    }
  }
  c.fillStyle = '#fff1dc';
  c.font = '800 104px Bricolage, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('META', 512, 70);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const banner = new THREE.MeshStandardMaterial({ map, roughness: 0.9, emissive: '#ffffff', emissiveMap: map, emissiveIntensity: 0.25 });
  const faces = new THREE.Group();
  group.add(faces);
  for (const back of [0, 1]) { // dos caras, para que el texto nunca salga al revés
    const face = new THREE.Mesh(new THREE.PlaneGeometry(half * 2, 2.3), banner);
    face.position.set(0, HEIGHT - 1.2, back ? -0.05 : 0.05);
    face.rotation.y = back * Math.PI;
    faces.add(face);
  }
  const wood = new THREE.MeshStandardMaterial({ color: '#f3d6a8', roughness: 0.7 });
  const red = new THREE.MeshStandardMaterial({ color: '#e9523a', roughness: 0.6 });
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.28, HEIGHT + 2, 12), wood);
    post.position.set(side * half, HEIGHT / 2 - 1, 0);
    const float = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.4, 1.1, 18), red);
    float.position.set(side * half, 0.1, 0);
    group.add(post, float);
  }
  return {
    group,
    update(time) { group.position.y = waveAt(x, z, time) * 0.5; },
    // La cámara cruza a la altura de la pancarta: de cerca no se dibuja.
    prepare(camera) { faces.visible = Math.hypot(camera.position.x - x, camera.position.z - z) > 13; },
  };
}

function createIslands(circuit) {
  const group = new THREE.Group();
  const rock = new THREE.MeshStandardMaterial({ color: '#8a6a62', flatShading: true, roughness: 1 });
  const grass = new THREE.MeshStandardMaterial({ color: '#5f8f68', flatShading: true, roughness: 1 });
  const sand = new THREE.MeshStandardMaterial({ color: '#e8c48f', roughness: 1 });
  const shapes = [0, 1, 2].map((i) => ({
    base: rough(new THREE.IcosahedronGeometry(1, 3), 0.13, i * 3.1),
    top: rough(new THREE.IcosahedronGeometry(1, 3), 0.16, i * 5.7 + 1),
  }));
  const disc = new THREE.CylinderGeometry(1, 1.15, 1, 28);

  // Siempre las mismas islas, colocadas donde no estorban a la pista.
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const placed = [];
  for (let i = 0; i < 900 && placed.length < 34; i++) {
    const far = placed.length >= 22;
    const angle = random() * Math.PI * 2;
    const radius = far ? 230 + random() * 420 : Math.sqrt(random()) * 190;
    const size = far ? 14 + random() * 26 : 3 + random() * 9;
    const x = Math.cos(angle) * radius, z = Math.sin(angle) * radius;
    if (circuit.distanceTo(x, z) < circuit.width / 2 + size * 1.9 + 3) continue;
    if (placed.some((o) => Math.hypot(o.x - x, o.z - z) < (o.size + size) * 1.7)) continue;
    placed.push({ x, z, size });

    const { base, top } = shapes[i % 3];
    const island = new THREE.Group();
    const beach = new THREE.Mesh(disc, sand);
    beach.scale.set(size * 1.6, 1.1, size * 1.15);
    beach.position.y = -0.2;
    const a = new THREE.Mesh(base, rock);
    a.scale.set(size * 1.3, size * 0.5, size * 0.9);
    const b = new THREE.Mesh(top, grass);
    b.scale.set(size * 0.95, size * 0.55, size * 0.68);
    b.position.y = size * 0.24;
    island.add(beach, a, b);
    island.position.set(x, 0, z);
    island.rotation.y = random() * 6;
    island.updateMatrixWorld();
    group.add(island);
  }
  return group;
}
