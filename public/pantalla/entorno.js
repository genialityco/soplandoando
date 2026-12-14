import * as THREE from 'three';
import { horizonColor, skyGLSL, skyUniforms, sunDirection } from './cielo.glsl.js';
import { waveAt, waveFade } from './mar.js';

export function createSky() {
  const uniforms = { ...skyUniforms, uTime: { value: 0 } };
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(2500, 48, 24), new THREE.ShaderMaterial({
    uniforms,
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
  return {
    mesh,
    sunDirection,
    horizon: horizonColor,
    update(camera, { time }) {
      mesh.position.copy(camera.position);
      uniforms.uTime.value = time;
    },
  };
}

// Ráfagas: cintas que salen desde el espectador hacia el horizonte.
export function createWind(count = 90) {
  const ribbon = new THREE.PlaneGeometry(1, 1, 1, 28).rotateX(-Math.PI / 2);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(ribbon.index);
  geometry.setAttribute('position', ribbon.attributes.position);
  geometry.instanceCount = count;
  const seeds = Float32Array.from({ length: count * 4 }, Math.random);
  geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  const uniforms = { uTravel: { value: 0 }, uWind: { value: 0 }, uZ: { value: 0 } };
  const mesh = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      attribute vec4 aSeed;
      uniform float uTravel, uZ;
      varying float vAlpha;
      void main() {
        float along = position.z + 0.5; // 0 = punta, 1 = cola
        float run = fract(aSeed.x + uTravel * (0.7 + aSeed.y * 0.6) / 46.0);
        float z = 12.0 - run * 46.0 + along * (3.0 + aSeed.z * 5.0);
        vec3 p;
        p.x = (aSeed.w - 0.5) * 13.0 + sin(z * 0.2 + aSeed.x * 30.0) * 0.3;
        p.y = 0.9 + aSeed.y * 5.6 + sin(z * 0.28 + aSeed.z * 30.0) * 0.22;
        p.z = z + uZ;
        // Grosor siempre de cara a la cámara, para que se vea como un trazo.
        vec3 side = normalize(cross(vec3(0.0, 0.0, 1.0), cameraPosition - p));
        float taper = sin(along * 3.14159);
        p += side * position.x * 0.05 * taper;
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
    update({ wind, z }, dt) {
      uniforms.uTravel.value += dt * (8 + wind * 34);
      uniforms.uWind.value = wind;
      uniforms.uZ.value = z;
      mesh.visible = wind > 0.03;
    },
  };
}

// Salpicaduras en la proa.
export function createSpray(count = 260) {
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
        gl_PointSize = (40.0 + 50.0 * aLife) / -m.z;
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

  let next = 0, pending = 0;
  const spot = new THREE.Vector3();
  return {
    points,
    update({ speed, time }, dt, boat) {
      boat.updateMatrixWorld();
      pending += Math.max(0, speed - 2.5) * 22 * dt;
      for (; pending >= 1; pending--) {
        const side = Math.random() < 0.5 ? -1 : 1;
        spot.set(side * (0.25 + Math.random() * 0.45), 0.05, -2.1 + Math.random() * 0.7);
        boat.localToWorld(spot).toArray(positions, next * 3);
        velocity[next].set(side * (0.8 + Math.random() * 1.8), 1.2 + Math.random() * speed * 0.28, -speed * (0.4 + Math.random() * 0.3));
        life[next] = 0.6 + Math.random() * 0.4;
        next = (next + 1) % count;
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

// Islas y boyas: dan la referencia de que el barco avanza. Al quedar atrás
// vuelven a aparecer en el horizonte, así el mar no se acaba nunca.
export function createIslands() {
  const group = new THREE.Group();
  const rock = new THREE.MeshStandardMaterial({ color: '#8a6a62', flatShading: true, roughness: 1 });
  const grass = new THREE.MeshStandardMaterial({ color: '#5f8f68', flatShading: true, roughness: 1 });
  const red = new THREE.MeshStandardMaterial({ color: '#e9523a', roughness: 0.5 });
  const cream = new THREE.MeshStandardMaterial({ color: '#fff1dc', roughness: 0.5 });
  const items = [];

  const ISLANDS = 9, ISLAND_LOOP = 900;
  for (let i = 0; i < ISLANDS; i++) {
    const island = new THREE.Group();
    const size = 9 + ((i * 7) % 5) * 4.5;
    const base = new THREE.Mesh(rough(new THREE.IcosahedronGeometry(1, 3), 0.13, i * 3.1), rock);
    base.scale.set(size * 1.5, size * 0.5, size);
    const top = new THREE.Mesh(rough(new THREE.IcosahedronGeometry(1, 3), 0.16, i * 5.7 + 1), grass);
    top.scale.set(size * 1.05, size * 0.5, size * 0.75);
    top.position.y = size * 0.24;
    island.add(base, top);
    island.position.x = (i % 2 ? 1 : -1) * (66 + ((i * 53) % 90));
    island.rotation.y = i * 1.9;
    group.add(island);
    items.push({ object: island, offset: -(i + 0.4) * (ISLAND_LOOP / ISLANDS), loop: ISLAND_LOOP, behind: 60 });
  }

  const BUOYS = 12, BUOY_LOOP = 420;
  for (let i = 0; i < BUOYS; i++) {
    const buoy = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.5, 0.7, 16), i % 2 ? red : cream);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.95, 16), i % 2 ? cream : red);
    cone.position.y = 0.82;
    buoy.add(body, cone);
    buoy.position.x = i % 2 ? 7.5 : -7.5;
    group.add(buoy);
    items.push({ object: buoy, offset: -(i + 0.5) * (BUOY_LOOP / BUOYS), loop: BUOY_LOOP, behind: 25, floats: true });
  }

  return {
    group,
    update({ z, time }) {
      for (const it of items) {
        const turns = Math.max(0, Math.ceil((it.offset - z - it.behind) / it.loop));
        const p = it.object.position;
        p.z = it.offset - turns * it.loop;
        if (it.floats) {
          p.y = waveAt(p.x, p.z, time) * waveFade(Math.hypot(p.x, p.z - z)) + 0.15;
          it.object.rotation.z = Math.sin(time * 1.3 + it.offset) * 0.12;
        }
      }
    },
  };
}
