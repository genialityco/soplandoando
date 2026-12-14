import * as THREE from 'three';
import { skyGLSL, skyUniforms } from './cielo.glsl.js';

// Las mismas olas se calculan en la GPU (dibujo) y aquí (para que el barco flote).
const WAVES = [
  // dirección x, z, altura, longitud
  [0.35, -1.0, 0.24, 23],
  [-0.6, -0.8, 0.15, 13.5],
  [0.9, -0.35, 0.09, 8.2],
  [-0.2, 1.0, 0.05, 5.1],
  [0.75, 0.6, 0.03, 3.4],
].map(([x, z, amp, length]) => {
  const n = Math.hypot(x, z);
  const k = (2 * Math.PI) / length;
  return { x: (x / n) * k, z: (z / n) * k, amp, speed: Math.sqrt(9.8 * k) * 0.75 };
});

export function waveAt(x, z, time) {
  let y = 0;
  for (const w of WAVES) y += w.amp * Math.sin(w.x * x + w.z * z - w.speed * time);
  return y;
}

// Las olas se aplanan con la distancia para que el horizonte quede limpio.
export const waveFade = (distance) => Math.exp(-Math.max(distance - 30, 0) * 0.008);

const f = (n) => n.toFixed(6);
const wavesGLSL = /* glsl */`
vec3 waves(vec2 p, float t) { // altura, pendiente x, pendiente z
  vec3 r = vec3(0.0); float a;
  ${WAVES.map((w) => `a = ${f(w.x)} * p.x + ${f(w.z)} * p.y - ${f(w.speed)} * t;
  r += vec3(sin(a), cos(a) * ${f(w.x)}, cos(a) * ${f(w.z)}) * ${f(w.amp)};`).join('\n  ')}
  return r;
}`;

export function createWater() {
  // Malla muy fina cerca del barco y gruesa hacia el horizonte.
  const geometry = new THREE.PlaneGeometry(2, 2, 320, 320).rotateX(-Math.PI / 2);
  const pos = geometry.attributes.position;
  const stretch = (u) => (u * 0.07 + u ** 3 * 0.93) * 1600;
  for (let i = 0; i < pos.count; i++) pos.setXYZ(i, stretch(pos.getX(i)), 0, stretch(pos.getZ(i)));

  const uniforms = {
    ...skyUniforms,
    uTime: { value: 0 },
    uOrigin: { value: new THREE.Vector2() },
    uSpeed: { value: 0 },
    uWind: { value: 0 },
    uDeep: { value: new THREE.Color('#0b4350') },
    uShallow: { value: new THREE.Color('#2f9c98') },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */`
      uniform float uTime;
      uniform vec2 uOrigin;
      varying vec3 vWorld;
      varying float vFade;
      ${wavesGLSL}
      void main() {
        vec2 p = position.xz + uOrigin;
        vFade = exp(-max(length(position.xz) - 30.0, 0.0) * 0.008);
        vWorld = vec3(p.x, waves(p, uTime).x * vFade, p.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime, uSpeed, uWind;
      uniform vec2 uOrigin;
      uniform vec3 uDeep, uShallow;
      varying vec3 vWorld;
      varying float vFade;
      ${skyGLSL}
      ${wavesGLSL}
      float ripple(vec2 p) {
        return noise(p * 1.7 + vec2(uTime * 0.5, uTime * 0.9))
             + 0.4 * noise(p * 4.3 - vec2(uTime * 0.9, -uTime * 0.6));
      }
      void main() {
        vec2 p = vWorld.xz;
        vec3 view = cameraPosition - vWorld;
        float dist = length(view);
        view /= dist;
        vec3 w = waves(p, uTime);

        // Rizado fino; el viento lo eriza alrededor del barco.
        vec2 local = p - uOrigin;
        vec2 g = local * vec2(0.07, 0.03);
        float gust = uWind * exp(-dot(g, g));
        float detail = exp(-dist * 0.012) * (0.1 + gust * 0.09);
        float e = 0.12, r0 = ripple(p);
        vec2 rip = vec2(ripple(p + vec2(e, 0)) - r0, ripple(p + vec2(0, e)) - r0) / e;
        vec3 n = normalize(vec3(-w.y * vFade - rip.x * detail, 1.0, -w.z * vFade - rip.y * detail));

        // Color propio del agua + reflejo del cielo + brillo del sol.
        float fresnel = 0.03 + 0.97 * pow(1.0 - max(dot(n, view), 0.0), 5.0);
        vec3 refl = reflect(-view, n);
        refl.y = abs(refl.y);
        float crest = smoothstep(-0.35, 0.5, w.x * vFade);
        vec3 body = mix(uDeep, uShallow, crest * 0.55 + 0.1);
        body += uShallow * pow(max(dot(view, -uSun), 0.0), 3.0) * crest * 0.5;
        vec3 color = mix(body, skyColor(refl), fresnel);
        color += vec3(1.0, 0.72, 0.42) * pow(max(dot(refl, uSun), 0.0), 240.0) * 5.0;

        // Sombra del casco sobre el agua.
        float hull = length(local / vec2(1.25, 2.9));
        color *= 1.0 - 0.45 * (1.0 - smoothstep(0.75, 1.45, hull));

        // Espuma: crestas, borde del casco y estela en V.
        float grain = noise(p * 3.2 + uTime * 0.25) * 0.6 + noise(p * 8.0) * 0.4;
        float go = smoothstep(0.3, 5.0, uSpeed);
        float foam = smoothstep(0.36, 0.56, w.x * vFade + gust * 0.12) * smoothstep(0.55, 0.8, grain) * 0.7;
        foam += (1.0 - smoothstep(0.0, 0.28, abs(hull - 0.98))) * smoothstep(0.35, 0.65, grain) * (0.25 + 0.75 * go);
        float back = local.y + 2.2;
        if (back > 0.0) {
          float spread = 0.75 + back * 0.2;
          float life = exp(-back / (2.0 + uSpeed * 2.6)) * go;
          float arm = (abs(local.x) - spread) / (0.22 + back * 0.035);
          float arms = exp(-arm * arm);
          float churn = (1.0 - smoothstep(0.0, spread, abs(local.x))) * smoothstep(1.5, 4.5, back) * 0.65;
          foam += (arms + churn) * life * smoothstep(0.62 - life * 0.45, 0.85 - life * 0.3, grain) * 1.3;
        }
        color = mix(color, vec3(1.0, 0.93, 0.85), clamp(foam, 0.0, 0.92));

        // Se funde con el cielo en el horizonte.
        vec3 far = skyColor(normalize(vec3(-view.x, 0.004, -view.z)));
        color = mix(color, far, smoothstep(120.0, 1100.0, dist));
        gl_FragColor = vec4(color, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  return {
    mesh,
    update({ time, z, speed, wind }) {
      uniforms.uTime.value = time;
      uniforms.uOrigin.value.set(0, z);
      uniforms.uSpeed.value = speed;
      uniforms.uWind.value = wind;
    },
  };
}
