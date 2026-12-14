import * as THREE from 'three';
import { createBoat } from './barco.js';
import { createIslands, createSky, createSpray, createWind } from './entorno.js';
import { createWater, waveAt } from './mar.js';

const $ = (id) => document.getElementById(id);

// --- Escena -------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas: $('escena'), antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 3000);

const sky = createSky();
const water = createWater();
const boat = createBoat();
const wind = createWind();
const spray = createSpray();
const islands = createIslands();
scene.add(sky.mesh, water.mesh, boat.group, wind.mesh, spray.points, islands.group);
scene.fog = new THREE.Fog(sky.horizon, 120, 900);

scene.add(new THREE.HemisphereLight('#ffe3c4', '#1b5a62', 1.9));
const sun = new THREE.DirectionalLight('#ffc98f', 3.2);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.bias = -0.002;
Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 8, bottom: -5, near: 1, far: 60 });
const fill = new THREE.DirectionalLight('#ffe9d2', 1.5); // ilumina la cara que vemos
const FILL_OFFSET = new THREE.Vector3(8, 6, 14);
scene.add(sun, sun.target, fill, fill.target);

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

// --- Estado -------------------------------------------------------------------
const state = {
  time: 0, z: 0, speed: 0, distance: 0,
  wind: 0, sail: 0.08, sailSpeed: 0,
  pitch: 0, pitchSpeed: 0, roll: 0, zoom: 0,
};
window.__barco = state; // para depurar desde la consola

// --- Soplidos -----------------------------------------------------------------
const blows = new Map(); // id del celular -> { intensidad, hora }
let phones = 0;
let emptySince = -Infinity;
let noticeTimer = 0;
let keyboard = false;

// Cada pantalla tiene su sala. Va en la dirección para conservarla al recargar.
const address = new URL(location.href);
if (!/^[A-Z0-9]{4,12}$/.test(address.searchParams.get('sala') ?? '')) {
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sin las que se confunden
  const random = crypto.getRandomValues(new Uint8Array(6));
  address.searchParams.set('sala', Array.from(random, (n) => letters[n % letters.length]).join(''));
  history.replaceState(null, '', address);
}
const sala = address.searchParams.get('sala');
const socket = window.io({ auth: { rol: 'pantalla', sala } });
socket.on('soplido', ({ id, intensidad }) => blows.set(id, { intensidad, hora: performance.now() }));
socket.on('estado', ({ celulares }) => {
  const now = performance.now();
  // Partida nueva solo si no hubo nadie un rato: una reconexión breve no cuenta.
  if (phones === 0 && celulares > 0 && now - emptySince > 15000) state.distance = 0;
  if (phones > 0 && celulares === 0) emptySince = now;
  phones = celulares;
  document.body.classList.toggle('jugando', phones > 0);
  $('gente').textContent = phones === 1 ? '1 celular conectado' : `${phones} celulares conectados`;
});
socket.on('connect', () => { clearTimeout(noticeTimer); $('aviso').hidden = true; });
socket.on('disconnect', () => {
  blows.clear();
  $('aviso').textContent = 'Se perdió la conexión con el servidor. Reintentando…';
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { $('aviso').hidden = false; }, 3000);
});

// Barra espaciadora: soplar sin celular, para probar.
addEventListener('keydown', (e) => { if (e.code === 'Space') { keyboard = true; e.preventDefault(); } });
addEventListener('keyup', (e) => { if (e.code === 'Space') keyboard = false; });
addEventListener('blur', () => { keyboard = false; });

// Una sola persona puede llegar al máximo; varias se suman sin pasarse.
function incomingWind(now) {
  let calm = keyboard ? 0.1 : 1;
  for (const [id, blow] of blows) {
    if (now - blow.hora > 600) blows.delete(id); // el celular dejó de enviar
    else calm *= 1 - blow.intensidad;
  }
  return 1 - calm;
}

fetch(`/api/config?sala=${sala}&origen=${encodeURIComponent(location.origin)}`).then((r) => (r.ok ? r.json() : Promise.reject(r.status))).then(({ phoneUrl, qrSvg }) => {
  $('qr').innerHTML = qrSvg;
  $('url').textContent = phoneUrl;
}).catch(() => { $('url').textContent = 'No se pudo cargar el código QR. Recarga la página.'; });

// --- Simulación ---------------------------------------------------------------
const approach = (from, to, dt, tau) => from + (to - from) * (1 - Math.exp(-dt / tau));

function simulate(dt, now) {
  const s = state;
  s.time += dt;
  const target = incomingWind(now);
  s.wind = approach(s.wind, target, dt, target > s.wind ? 0.1 : 0.4);

  // Inercia: tarda en arrancar y sigue deslizándose al dejar de soplar.
  const push = s.wind * 4.6;
  const drag = 0.3 * s.speed + 0.012 * s.speed * s.speed;
  s.speed = Math.max(0, s.speed + (push - drag) * dt);
  s.z -= s.speed * dt;
  s.distance += s.speed * dt;

  // La vela es un resorte: se infla de golpe y rebota un poco.
  s.sailSpeed += ((0.08 + s.wind * 0.92 - s.sail) * 70 - s.sailSpeed * 8) * dt;
  s.sail += s.sailSpeed * dt;

  // Flota sobre las olas reales: se mide la altura en proa, popa y costados.
  const h = (x, dz) => waveAt(x, s.z + dz, s.time);
  const bow = h(0, -2.2), stern = h(0, 2.2), port = h(-0.9, 0), starboard = h(0.9, 0);
  const targetPitch = Math.atan2(bow - stern, 4.4) * 0.8 - s.wind * 0.07 + Math.min(0.05, s.speed * 0.004);
  s.pitchSpeed += ((targetPitch - s.pitch) * 30 - s.pitchSpeed * 7) * dt;
  s.pitch += s.pitchSpeed * dt;
  s.roll = approach(s.roll, Math.atan2(starboard - port, 1.8) * 0.7 + Math.sin(s.time * 0.9) * 0.025, dt, 0.25);

  boat.group.position.set(0, (bow + stern + port + starboard) / 4 - 0.14, s.z);
  boat.group.rotation.set(s.pitch, Math.sin(s.time * 0.31) * 0.05, s.roll);
}

function moveCamera(dt) {
  const s = state;
  s.zoom = approach(s.zoom, Math.min(1, s.speed / 10), dt, 1.2);
  const portrait = camera.aspect < 1;
  const eye = camera.position;
  eye.set(
    5.2 + Math.sin(s.time * 0.17) * 0.5,
    3.1 + Math.sin(s.time * 0.23) * 0.2 - s.zoom * 0.5,
    s.z + (portrait ? 17 : 11.5) + s.zoom * 2.5,
  );
  eye.y = Math.max(eye.y, waveAt(eye.x, eye.z, s.time) + 1.2);
  const shake = s.wind * s.wind * 0.03; // con mucho viento, un leve temblor
  camera.lookAt(-0.6 + Math.sin(s.time * 31) * shake, 2.3 + Math.sin(s.time * 37) * shake, s.z - 3);
  camera.fov = 42 + s.zoom * 9;
  camera.updateProjectionMatrix();
}

let last = performance.now();
let shownMeters = -1;
renderer.setAnimationLoop(() => {
  const now = performance.now();
  const total = Math.min(0.1, (now - last) / 1000);
  last = now;
  // Pasos cortos para que los resortes sean estables aunque baje la fluidez.
  for (let left = total; left > 0; left -= 1 / 60) simulate(Math.min(left, 1 / 60), now);
  moveCamera(total);

  boat.update(state, total);
  water.update(state);
  sky.update(camera, state);
  wind.update(state, total);
  spray.update(state, total, boat.group);
  islands.update(state);
  sun.target.position.copy(boat.group.position);
  sun.position.copy(boat.group.position).addScaledVector(sky.sunDirection, 30);
  fill.target.position.copy(boat.group.position);
  fill.position.copy(boat.group.position).add(FILL_OFFSET);

  const meters = Math.floor(state.distance);
  if (meters !== shownMeters) { shownMeters = meters; $('metros').textContent = `${meters} m`; }
  renderer.render(scene, camera);
});
