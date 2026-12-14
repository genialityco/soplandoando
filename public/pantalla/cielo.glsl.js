import * as THREE from 'three';

// El mar refleja el mismo cielo que se ve, así que ambos comparten esta función.
export const sunDirection = new THREE.Vector3(-0.42, 0.2, -1).normalize();
export const horizonColor = new THREE.Color('#ffc59a');

export const skyUniforms = {
  uSun: { value: sunDirection },
  uHorizon: { value: horizonColor },
  uMid: { value: new THREE.Color('#e9a08c') },
  uZenith: { value: new THREE.Color('#2f7f92') },
};

export const skyGLSL = /* glsl */`
uniform vec3 uSun, uHorizon, uMid, uZenith;
vec3 skyColor(vec3 d) {
  float h = max(d.y, 0.0);
  vec3 c = mix(uHorizon, uMid, smoothstep(0.0, 0.2, h));
  c = mix(c, uZenith, smoothstep(0.08, 0.62, h));
  float s = max(dot(d, uSun), 0.0);
  return c + vec3(1.0, 0.62, 0.3) * (pow(s, 8.0) * 0.22 + pow(s, 60.0) * 0.4);
}
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}`;
