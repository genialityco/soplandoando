import * as THREE from 'three';
import { MAX_PLAYERS } from './carrera.js';
import { skyGLSL, skyUniforms } from './cielo.glsl.js';

// Las mismas olas se calculan en la GPU (dibujo) y aquí (para que todo flote).
const WAVES = [
  // dirección x, z, altura, longitud
  [0.35, -1.0, 0.24, 23],
  [-0.6, -0.8, 0.15, 13.5],
  [0.9, -0.35, 0.09, 8.2],
  [-0.2, 1.0, 0.05, 5.1],
].map(([x, z, amp, length]) => {
  const n = Math.hypot(x, z);
  const k = (2 * Math.PI) / length;
  return { x: (x / n) * k, z: (z / n) * k, amp, speed: Math.sqrt(9.8 * k) * 0.75 };
});

// Fuera del circuito las olas se aplanan para que el horizonte quede limpio.
const CALM_FROM = 140;
export function waveAt(x, z, time) {
  let y = 0;
  for (const w of WAVES) y += w.amp * Math.sin(w.x * x + w.z * z - w.speed * time);
  return y * Math.exp(-Math.max(Math.hypot(x, z) - CALM_FROM, 0) * 0.01);
}

const f = (n) => n.toFixed(6);
const surfaceGLSL = /* glsl */`
uniform float uTime;
vec3 waves(vec2 p) { // altura, pendiente x, pendiente z
  vec3 r = vec3(0.0); float a;
  ${WAVES.map((w) => `a = ${f(w.x)} * p.x + ${f(w.z)} * p.y - ${f(w.speed)} * uTime;
  r += vec3(sin(a), cos(a) * ${f(w.x)}, cos(a) * ${f(w.z)}) * ${f(w.amp)};`).join('\n  ')}
  return r * exp(-max(length(p) - ${f(CALM_FROM)}, 0.0) * 0.01);
}`;

export const seaUniforms = { uTime: { value: 0 } };

export function createWater() {
  // Malla fina en el circuito y gruesa hacia el horizonte.
  const geometry = new THREE.PlaneGeometry(2, 2, 360, 360).rotateX(-Math.PI / 2);
  const pos = geometry.attributes.position;
  const stretch = (u) => (u * 0.14 + u ** 5 * 0.86) * 1700;
  for (let i = 0; i < pos.count; i++) pos.setXYZ(i, stretch(pos.getX(i)), 0, stretch(pos.getZ(i)));

  const boats = Array.from({ length: MAX_PLAYERS }, () => new THREE.Vector4());
  const winds = new Float32Array(MAX_PLAYERS);
  const uniforms = {
    ...skyUniforms,
    ...seaUniforms,
    uBoats: { value: boats }, // x, z, seno y coseno del rumbo
    uWinds: { value: winds },
    uCount: { value: 0 },
    uDeep: { value: new THREE.Color('#0b4350') },
    uShallow: { value: new THREE.Color('#2f9c98') },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */`
      varying vec3 vWorld;
      ${surfaceGLSL}
      void main() {
        vWorld = vec3(position.x, waves(position.xz).x, position.z);
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform vec4 uBoats[${MAX_PLAYERS}];
      uniform float uWinds[${MAX_PLAYERS}];
      uniform int uCount;
      uniform vec3 uDeep, uShallow;
      varying vec3 vWorld;
      ${skyGLSL}
      ${surfaceGLSL}
      float ripple(vec2 p) {
        return noise(p * 1.7 + vec2(uTime * 0.5, uTime * 0.9))
             + 0.4 * noise(p * 4.3 - vec2(uTime * 0.9, -uTime * 0.6));
      }
      void main() {
        vec2 p = vWorld.xz;
        vec3 view = cameraPosition - vWorld;
        float dist = length(view);
        view /= dist;
        vec3 w = waves(p);

        // Cada barco eriza el agua con su viento, la oscurece y hace espuma.
        float gust = 0.0, shade = 0.0, rim = 0.0;
        for (int i = 0; i < ${MAX_PLAYERS}; i++) {
          if (i >= uCount) break;
          vec2 d = p - uBoats[i].xy;
          float d2 = dot(d, d);
          if (d2 > 900.0) continue;
          gust = max(gust, uWinds[i] * exp(-d2 * 0.006));
          vec2 local = vec2(dot(d, vec2(uBoats[i].w, -uBoats[i].z)), dot(d, uBoats[i].zw));
          float hull = length(local / vec2(1.5, 3.5));
          shade = max(shade, 1.0 - smoothstep(0.75, 1.45, hull));
          rim = max(rim, 1.0 - smoothstep(0.0, 0.28, abs(hull - 0.98)));
        }

        float detail = exp(-dist * 0.012) * (0.1 + gust * 0.09);
        float e = 0.12, r0 = ripple(p);
        vec2 rip = vec2(ripple(p + vec2(e, 0)) - r0, ripple(p + vec2(0, e)) - r0) / e;
        vec3 n = normalize(vec3(-w.y - rip.x * detail, 1.0, -w.z - rip.y * detail));

        // Color propio del agua + reflejo del cielo + brillo del sol.
        float fresnel = 0.03 + 0.97 * pow(1.0 - max(dot(n, view), 0.0), 5.0);
        vec3 refl = reflect(-view, n);
        refl.y = abs(refl.y);
        float crest = smoothstep(-0.35, 0.5, w.x);
        vec3 body = mix(uDeep, uShallow, crest * 0.55 + 0.1);
        body += uShallow * pow(max(dot(view, -uSun), 0.0), 3.0) * crest * 0.5;
        vec3 color = mix(body, skyColor(refl), fresnel);
        color += vec3(1.0, 0.72, 0.42) * pow(max(dot(refl, uSun), 0.0), 240.0) * 5.0;
        color *= 1.0 - 0.45 * shade;

        float grain = noise(p * 3.2 + uTime * 0.25) * 0.6 + noise(p * 8.0) * 0.4;
        float foam = smoothstep(0.36, 0.56, w.x + gust * 0.12) * smoothstep(0.55, 0.8, grain) * 0.7;
        foam += rim * smoothstep(0.35, 0.65, grain) * 0.7;
        color = mix(color, vec3(1.0, 0.93, 0.85), clamp(foam, 0.0, 0.92));

        // Se funde con el cielo en el horizonte.
        vec3 far = skyColor(normalize(vec3(-view.x, 0.004, -view.z)));
        color = mix(color, far, smoothstep(160.0, 1200.0, dist));
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return {
    mesh,
    update(time, players) {
      seaUniforms.uTime.value = time;
      uniforms.uCount.value = players.length;
      players.forEach((p, i) => {
        boats[i].set(p.x, p.z, Math.sin(p.heading), Math.cos(p.heading));
        winds[i] = p.wind;
      });
    },
  };
}

// Material para cintas pegadas a la superficie del mar (pista y estelas).
// `body` recibe vUv, vExtra y p (posición en el mundo) y debe definir `alpha`.
function ribbonMaterial(body, lift) {
  return new THREE.ShaderMaterial({
    uniforms: { ...skyUniforms, ...seaUniforms },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
    vertexShader: /* glsl */`
      attribute float aExtra;
      varying vec2 vUv, vPos;
      varying float vExtra;
      ${surfaceGLSL}
      void main() {
        vUv = uv;
        vPos = position.xz;
        vExtra = aExtra;
        gl_Position = projectionMatrix * viewMatrix * vec4(position.x, waves(position.xz).x + ${f(lift)}, position.z, 1.0);
      }`,
    fragmentShader: /* glsl */`
      varying vec2 vUv, vPos;
      varying float vExtra;
      uniform float uTime;
      ${skyGLSL}
      void main() {
        vec2 p = vPos;
        float alpha = 0.0;
        ${body}
        gl_FragColor = vec4(vec3(1.0, 0.93, 0.85), clamp(alpha, 0.0, 0.9));
      }`,
  });
}

// Pista: borde suave y flechas que avanzan en el sentido de la carrera.
export function createTrack(circuit) {
  const ROWS = Math.round(circuit.length / 1.5), COLS = 8;
  const position = [], uv = [], index = [];
  for (let i = 0; i <= ROWS; i++) {
    const s = (i / ROWS) * circuit.length;
    for (let j = 0; j <= COLS; j++) {
      const u = (j / COLS) * 2 - 1;
      const { x, z } = circuit.at(s, (u * circuit.width) / 2);
      position.push(x, 0, z);
      uv.push((u * circuit.width) / 2, s);
      if (i < ROWS && j < COLS) {
        const a = i * (COLS + 1) + j, b = a + COLS + 1;
        index.push(a, a + 1, b, b, a + 1, b + 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('aExtra', new THREE.Float32BufferAttribute(new Float32Array(position.length / 3), 1));
  geometry.setIndex(index);
  const gaps = Math.round(circuit.length / 14); // número entero: la flecha encaja al cerrar
  const mesh = new THREE.Mesh(geometry, ribbonMaterial(/* glsl */`
    float side = abs(vUv.x);
    float wave = fract((vUv.y + side * 0.9) / ${f(circuit.length / gaps)} - uTime * 0.25);
    float arrow = smoothstep(0.0, 0.04, wave) * (1.0 - smoothstep(0.1, 0.14, wave));
    alpha += arrow * (1.0 - smoothstep(2.4, 2.8, side)) * 0.34;
    alpha += 0.05 + smoothstep(${f(circuit.width / 2 - 1.3)}, ${f(circuit.width / 2)}, side) * 0.28;
  `, 0.08));
  mesh.frustumCulled = false;
  return mesh;
}

// Estela de un barco: una cinta que recuerda por dónde pasó.
const TRAIL = 64, EVERY = 0.1, FADE = 6;
const trailMaterial = ribbonMaterial(/* glsl */`
  float age = vUv.y, side = abs(vUv.x);
  float grain = noise(p * 2.6 + uTime * 0.2) * 0.6 + noise(p * 6.5) * 0.4;
  float life = vExtra * exp(-age * 0.55) * smoothstep(${f(FADE)}, ${f(FADE * 0.6)}, age);
  float arms = exp(-pow((side - 0.78) / 0.16, 2.0));
  float churn = (1.0 - smoothstep(0.1, 0.8, side)) * exp(-age * 0.5);
  alpha = (arms + churn * 0.9) * life * smoothstep(0.62 - life * 0.5, 0.85 - life * 0.35, grain) * 1.3;
`, 0.12);

export function createTrail() {
  const n = TRAIL + 1;
  const position = new THREE.BufferAttribute(new Float32Array(n * 6), 3).setUsage(THREE.DynamicDrawUsage);
  const uv = new THREE.BufferAttribute(new Float32Array(n * 4), 2).setUsage(THREE.DynamicDrawUsage);
  const extra = new THREE.BufferAttribute(new Float32Array(n * 2), 1).setUsage(THREE.DynamicDrawUsage);
  const index = [];
  for (let i = 0; i < TRAIL; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', position);
  geometry.setAttribute('uv', uv);
  geometry.setAttribute('aExtra', extra);
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, trailMaterial);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;

  let points = [], since = 0;
  return {
    mesh,
    dispose: () => geometry.dispose(),
    update(p, dt) {
      const fx = -Math.sin(p.heading), fz = -Math.cos(p.heading);
      const now = { x: p.x - fx * 2.2, z: p.z - fz * 2.2, rx: -fz, rz: fx, force: Math.min(1, p.speed / 6), age: 0 };
      // Si el barco salta (vuelta a la salida), se borra la estela.
      if (points.length && Math.hypot(points[0].x - now.x, points[0].z - now.z) > 8) points = [];
      for (const q of points) q.age += dt;
      since += dt;
      if (since >= EVERY || !points.length) {
        since = 0;
        points.unshift(now);
        points.length = Math.min(points.length, TRAIL);
      }
      for (let i = 0; i < n; i++) {
        const q = i === 0 ? now : points[Math.min(i - 1, points.length - 1)];
        const half = 1.1 + q.age * 0.62;
        for (const k of [0, 1]) {
          const side = k * 2 - 1, v = i * 2 + k;
          position.setXYZ(v, q.x + q.rx * half * side, 0, q.z + q.rz * half * side);
          uv.setXY(v, side, q.age);
          extra.setX(v, q.force);
        }
      }
      position.needsUpdate = uv.needsUpdate = extra.needsUpdate = true;
    },
  };
}
