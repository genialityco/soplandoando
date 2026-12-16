import * as THREE from 'three';
import { createBoat } from './barco.js';
import { Circuit, COLORS, MAX_PLAYERS, Race } from './carrera.js';
import { createScenery, createSky, createSpray, createWind } from './entorno.js';
import { createMap } from './mapa.js';
import { createWater } from './mar.js';
import { createAmbience } from './sonido.js';
import { ChaseCamera, gridFor, LobbyCamera } from './vistas.js';

const $ = (id) => document.getElementById(id);
const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
const formatTime = (t) => `${Math.floor(t / 60)}:${(Math.floor((t % 60) * 10) / 10).toFixed(1).padStart(4, '0')}`;

// La vela lleva el nombre escrito: hace falta la letra antes de crear barcos.
await document.fonts.load('800 100px Bricolage').catch(() => {});

// --- Sala ---------------------------------------------------------------------
// Todo lo que define la sala va en la dirección, para conservarla al recargar.
const address = new URL(location.href);
const VALID_ROOM = /^[A-Z0-9]{4,12}$/;
const numberParam = (name, max) => {
  const n = Number(address.searchParams.get(name));
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
};
const randomText = (length, letters) =>
  Array.from(crypto.getRandomValues(new Uint8Array(length)), (n) => letters[n % letters.length]).join('');

const settings = { max: numberParam('jugadores', MAX_PLAYERS), laps: numberParam('vueltas', 3) };
let room = address.searchParams.get('sala')?.toUpperCase() ?? '';
if (!VALID_ROOM.test(room)) room = randomText(5, 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'); // sin letras que se confunden

const circuit = new Circuit();
let race = new Race(circuit, { max: settings.max ?? 4, laps: settings.laps ?? 1 });
let socket = null;
const present = new Map(); // celulares conectados: id -> { nombre, color } (con o sin sitio)
const lastControl = new Map();

function fillOptions(id, count, selected) {
  $(id).append(...Array.from({ length: count }, (_, i) => {
    const label = document.createElement('label');
    const input = Object.assign(document.createElement('input'), { type: 'radio', name: id, value: i + 1, checked: i + 1 === selected });
    label.append(input, Object.assign(document.createElement('span'), { textContent: i + 1 }));
    return label;
  }));
}
fillOptions('jugadores', MAX_PLAYERS, settings.max ?? 4);
fillOptions('vueltas', 3, settings.laps ?? 1);

$('crear').addEventListener('submit', (e) => {
  e.preventDefault();
  const form = new FormData($('crear'));
  settings.max = Number(form.get('jugadores'));
  settings.laps = Number(form.get('vueltas'));
  openRoom();
});

function openRoom() {
  address.searchParams.set('sala', room);
  address.searchParams.set('jugadores', settings.max);
  address.searchParams.set('vueltas', settings.laps);
  history.replaceState(null, '', address);

  race = new Race(circuit, settings);
  for (let i = 1; i <= (Number(address.searchParams.get('bots')) || 0); i++) race.join(`bot-${i}`, `Bot ${i}`, { bot: true });
  admitWaiting();

  setText($('codigo'), room);
  fetch(`/api/config?sala=${room}&origen=${encodeURIComponent(location.origin)}`)
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
    .then(({ phoneUrl, qrSvg }) => { $('qr').innerHTML = qrSvg; $('url').textContent = phoneUrl; })
    .catch(() => { $('url').textContent = 'No se pudo cargar el código QR. Recarga la página.'; });
  if (!socket) connect();
}

// --- Conexión con los celulares -------------------------------------------------
function connect() {
  let id = sessionStorage.getItem('pantalla');
  if (!id) sessionStorage.setItem('pantalla', (id = crypto.randomUUID?.() ?? randomText(20, 'abcdefghijkmnpqrstuvwxyz23456789')));
  socket = window.io({ auth: { rol: 'pantalla', sala: room, id } });
  let noticeTimer = 0;
  const notice = (text, wait = 0) => {
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { $('aviso').textContent = text; $('aviso').hidden = !text; }, wait);
  };

  socket.on('presentes', (list) => {
    notice('');
    const now = new Set(list.map((p) => p.id));
    for (const gone of [...present.keys()].filter((key) => !now.has(key))) phoneLeft(gone);
    for (const p of list) phoneArrived(p);
  });
  socket.on('entra', phoneArrived);
  socket.on('sale', phoneLeft);
  socket.on('control', (phone, blow, steer) => {
    race.control(phone, blow, steer);
    lastControl.set(phone, performance.now());
  });
  socket.on('color', (phone, color) => {
    const guest = present.get(phone);
    if (guest) guest.color = color;
    race.paint(phone, COLORS[color]);
  });
  socket.on('empezar', (phone) => { if (race.captain?.id === phone) race.start(); });
  socket.on('ocupada', () => notice(`La sala ${room} ya está abierta en otra pantalla. Cierra esa pantalla o crea otra sala.`));
  socket.on('disconnect', (reason) => {
    if (reason !== 'io server disconnect') notice('Se perdió la conexión con el servidor. Reintentando…', 3000);
    else if ($('aviso').hidden) notice('Esta sala se abrió en otra pestaña.', 300);
  });
}

function phoneArrived({ id, nombre, color }) {
  present.set(id, { nombre, color });
  sent.delete(id); // hay que volver a contarle cómo va todo
  race.join(id, nombre, { color: COLORS[color] });
}
function phoneLeft(id) {
  present.delete(id);
  sent.delete(id);
  lastControl.delete(id);
  race.leave(id);
}
// Si se libera un sitio, entra quien estaba esperando.
function admitWaiting() {
  for (const [id, { nombre, color }] of present) {
    if (!race.players.has(id)) race.join(id, nombre, { color: COLORS[color] });
  }
}

// A cada celular le llega solo lo suyo, y solo cuando cambia.
const sent = new Map();
function tellPhones() {
  if (!socket?.connected) return;
  const ranking = race.ranking();
  const captain = race.captain;
  for (const id of present.keys()) {
    const p = race.players.get(id);
    let message;
    if (!p) message = { estado: 'llena', max: race.max };
    else {
      message = { estado: race.state, nombre: p.name, color: p.color, capitan: p === captain };
      if (!p.racing) message.estado = 'espera';
      else if (race.state === 'sala') {
        const libres = COLORS.flatMap((c, i) => (race.isFree(c) ? [i] : []));
        Object.assign(message, { jugadores: race.players.size, max: race.max, libres });
      }
      else if (race.state === 'cuenta') message.cuenta = Math.ceil(race.countdown);
      else {
        Object.assign(message, { puesto: ranking.indexOf(p) + 1, total: ranking.length });
        if (p.finish !== null) message.tiempo = formatTime(p.finish);
        else Object.assign(message, { vuelta: race.lapOf(p), vueltas: race.laps, ayuda: p.rescue });
      }
    }
    const text = JSON.stringify(message);
    if (sent.get(id) === text) continue;
    sent.set(id, text);
    socket.emit('para', id, message);
  }
}

// Posiciones de todos, para que cada celular dibuje su barco, la pista y el mapa.
function sharePositions() {
  if (!socket?.connected || !present.size) return;
  const round = (n, d) => Math.round(n * d) / d;
  socket.volatile.emit('barcos', [...race.players.values()].filter((p) => p.racing)
    .map((p) => [COLORS.indexOf(p.color), round(p.x, 10), round(p.z, 10), round(p.heading, 100), round(p.speed, 10)]));
}

// --- Botones y teclado ----------------------------------------------------------
$('empezar').addEventListener('click', () => race.start());
$('otra').addEventListener('click', () => race.start());
$('volver').addEventListener('click', () => race.backToLobby());
$('ajustes').addEventListener('click', () => { settings.max = null; });

// Barco de teclado para probar sin celular: espacio sopla, flechas giran.
const keys = new Set();
addEventListener('keydown', (e) => {
  if (e.code === 'KeyM') ambience.toggle();
  if (e.target.closest?.('button, input')) return;
  if (['Space', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
    e.preventDefault();
    keys.add(e.code);
    if (settings.max && !race.players.has('teclado')) race.join('teclado', 'Teclado');
  }
  if (e.code === 'Enter' && settings.max) race.start();
  if (e.code === 'Escape' && race.state !== 'sala') race.backToLobby();
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

// --- Sonido ---------------------------------------------------------------------
const SOUND = { si: 'Sonido activado', no: 'Sonido apagado', bloqueado: 'Activar sonido' };
const ambience = createAmbience('sonido/olas-del-mar.mp3', (state) => {
  $('sonido').dataset.estado = state;
  $('sonido').lastElementChild.textContent = SOUND[state];
});
$('sonido').addEventListener('click', () => ambience.toggle());
for (const type of ['pointerdown', 'keydown']) {
  addEventListener(type, (e) => { if (!e.target.closest?.('#sonido')) ambience.unlock(); });
}

// --- Escena -------------------------------------------------------------------
const renderer = new THREE.WebGLRenderer({ canvas: $('escena'), antialias: true });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.enabled = true;
renderer.setScissorTest(true);

const scene = new THREE.Scene();
const sky = createSky();
const water = createWater();
const wind = createWind();
const spray = createSpray();
const scenery = createScenery(circuit);
scene.add(sky.mesh, water.mesh, wind.mesh, spray.points, scenery.group);
scene.fog = new THREE.Fog(sky.horizon, 160, 1000);
scene.add(new THREE.HemisphereLight('#ffe3c4', '#1b5a62', 2.1));
const sun = new THREE.DirectionalLight('#ffc98f', 3);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.bias = -0.002;
const fill = new THREE.DirectionalLight('#ffe9d2', 1.7); // ilumina la cara que ve la cámara
scene.add(sun, sun.target, fill, fill.target);

const boats = new Map(); // id -> barco 3D
const chasers = new Map(); // id -> cámara que lo sigue
const lobbyCamera = new LobbyCamera(circuit);

function syncBoats() {
  for (const [id, boat] of boats) {
    const p = race.players.get(id);
    if (p === boat.player && p.racing && p.name === boat.name && p.color === boat.color) continue;
    scene.remove(boat.group, boat.trail);
    boat.dispose();
    boats.delete(id);
    if (p !== boat.player) chasers.delete(id);
  }
  for (const p of race.players.values()) {
    if (!p.racing || boats.has(p.id)) continue;
    const boat = createBoat(p);
    scene.add(boat.group, boat.trail);
    boats.set(p.id, boat);
  }
}

const chaserFor = (p) => {
  if (!chasers.has(p.id)) chasers.set(p.id, new ChaseCamera(p));
  return chasers.get(p.id);
};

// --- Marcadores -----------------------------------------------------------------
const huds = new Map();
let layoutKey = '';

function createHud(p) {
  const root = document.createElement('div');
  root.className = 'vista';
  root.innerHTML = '<div class="arriba"><div class="quien"><i class="color"></i><span></span></div><div class="sitio"><b></b><span></span></div></div><div class="aviso" hidden></div>';
  root.querySelector('.color').style.setProperty('--c', p.color);
  $('vistas').append(root);
  return {
    root, name: root.querySelector('.quien span'), place: root.querySelector('b'),
    lap: root.querySelector('.sitio span'), note: root.querySelector('.aviso'),
  };
}

// Coloca las vistas y el mapa solo cuando cambia quién corre o el tamaño.
function layout(views) {
  const { cols, rows } = gridFor(views.length, innerWidth / innerHeight);
  const key = `${views.map((p) => p.id + p.color)}|${innerWidth}x${innerHeight}`;
  const cells = views.map((p, i) => ({ p, x: (i % cols) / cols, y: Math.floor(i / cols) / rows, w: 1 / cols, h: 1 / rows }));
  if (key !== layoutKey) {
    layoutKey = key;
    $('vistas').replaceChildren();
    huds.clear();
    for (const { p, x, y, w, h } of cells) {
      const hud = createHud(p);
      Object.assign(hud.root.style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` });
      huds.set(p.id, hud);
    }
    renderer.setPixelRatio(Math.min(devicePixelRatio, views.length > 4 ? 1.25 : 1.75));
    renderer.setSize(innerWidth, innerHeight, false);
    if (views.length) placeMap(cols, rows, views.length < cols * rows);
  }
  return cells;
}

const map = createMap($('mapa'), circuit);

// El mapa va en el hueco libre, en el cruce de las vistas o en una esquina.
function placeMap(cols, rows, emptyCell) {
  const { ratio } = map;
  let width = Math.min(innerWidth * 0.17, innerHeight * 0.3 * ratio);
  let x, y;
  if (cols * rows === 1) {
    x = innerWidth - width / 2 - innerWidth * 0.02;
    y = innerHeight - width / ratio / 2 - innerWidth * 0.02;
  } else if (emptyCell) {
    width = Math.min((innerWidth / cols) * 0.8, (innerHeight / rows) * 0.75 * ratio);
    x = innerWidth * (1 - 0.5 / cols);
    y = innerHeight * (1 - 0.5 / rows);
  } else {
    x = (innerWidth * Math.max(1, Math.floor(cols / 2))) / cols;
    // Encima del cruce: abajo taparía el nombre y el puesto de las otras vistas.
    width = Math.min(width, (innerWidth / cols) * 0.6);
    y = innerHeight / rows - width / ratio / 2 - 8;
    if (cols === 1) x = innerWidth - width / 2 - 8;
  }
  const height = width / ratio;
  Object.assign($('mapa').style, { left: `${x}px`, top: `${y}px` });
  map.resize(width);
  Object.assign($('cronometro').style, { left: `${x}px`, top: `${y - height / 2 + 1}px` });
}

function updateHuds(views, ranking) {
  for (const p of views) {
    const hud = huds.get(p.id);
    setText(hud.name, p.name);
    setText(hud.place, race.state === 'carrera' && ranking.length > 1 ? `${ranking.indexOf(p) + 1}.º` : '');
    setText(hud.lap, race.laps > 1 ? `Vuelta ${race.lapOf(p)} de ${race.laps}` : '');
    const note = p.finish !== null ? `¡Meta! ${formatTime(p.finish)}`
      : !p.connected ? 'Sin conexión'
      : p.rescue ? 'Enderezando…'
      : p.idle > 3 ? 'Sopla para avanzar' : '';
    setText(hud.note, note);
    hud.note.hidden = !note;
  }
}

// --- Paneles --------------------------------------------------------------------
let listKey = '', resultsShown = false;

function updatePanels() {
  const configuring = !settings.max && race.state === 'sala';
  $('crear').hidden = !configuring;
  $('sala').hidden = configuring || race.state !== 'sala';
  $('resultados').hidden = configuring || race.state !== 'final';

  if (race.state === 'sala') {
    const players = [...race.players.values()];
    const key = JSON.stringify([players.map((p) => [p.name, p.color, p.connected]), race.max, race.captain?.id]);
    if (key !== listKey) {
      listKey = key;
      $('lista').replaceChildren(...Array.from({ length: race.max }, (_, i) => {
        const p = players[i];
        const li = document.createElement('li');
        li.className = !p ? 'libre' : p.connected ? '' : 'fuera';
        const dot = Object.assign(document.createElement('i'), { className: 'color' });
        if (p) dot.style.setProperty('--c', p.color);
        li.append(dot, Object.assign(document.createElement('span'), { className: 'nombre', textContent: p?.name ?? 'Libre' }));
        return li;
      }));
      $('empezar').disabled = !race.captain;
      $('empezar').textContent = !race.captain ? 'Esperando jugadores'
        : players.length < race.max ? `Empezar con ${players.length}` : 'Empezar carrera';
    }
  }
  if ((race.state === 'final') !== resultsShown) {
    resultsShown = race.state === 'final';
    if (resultsShown) {
      const ranking = race.ranking();
      const winner = ranking[0];
      $('ganador').textContent = ranking.length > 1 ? `Gana ${winner.name}` : '¡Llegaste!';
      $('tabla').replaceChildren(...ranking.map((p, i) => {
        const li = document.createElement('li');
        const part = (className, textContent) => Object.assign(document.createElement('span'), { className, textContent });
        const dot = part('color', '');
        dot.style.setProperty('--c', p.color);
        li.append(part('puesto', `${i + 1}.º`), dot, part('nombre', p.name), part('tiempo', p.finish === null ? 'No llegó' : formatTime(p.finish)));
        return li;
      }));
    }
  }

  const counting = race.state === 'cuenta' || (race.state === 'carrera' && race.time < 0.9);
  $('cuenta').hidden = !counting;
  if (counting) {
    const text = race.state === 'cuenta' ? String(Math.ceil(race.countdown)) : '¡Sopla!';
    const label = $('cuenta').firstElementChild;
    if (label.textContent !== text) {
      label.textContent = text;
      $('cuenta').style.fontSize = text.length > 1 ? 'min(24vh, 20vw)' : '';
      $('cuenta').classList.remove('late');
      void $('cuenta').offsetWidth; // reinicia la animación
      $('cuenta').classList.add('late');
    }
  }
  $('cronometro').hidden = race.state !== 'carrera';
  if (race.state === 'carrera') setText($('cronometro'), formatTime(race.time));
}

// --- Dibujo -----------------------------------------------------------------------
const fillOffset = new THREE.Vector3();
function draw(camera, focus, boat, { x, y, w, h }, shadowSize) {
  const left = Math.round(x * innerWidth), right = Math.round((x + w) * innerWidth);
  const top = Math.round(y * innerHeight), bottom = Math.round((y + h) * innerHeight);
  renderer.setViewport(left, innerHeight - bottom, right - left, bottom - top);
  renderer.setScissor(left, innerHeight - bottom, right - left, bottom - top);
  sky.mesh.position.copy(camera.position);
  wind.follow(boat);
  scenery.prepare(camera);
  sun.target.position.set(focus.x, 0, focus.z);
  sun.position.copy(sun.target.position).addScaledVector(sky.sunDirection, 60);
  const shadow = sun.shadow.camera;
  if (shadow.right !== shadowSize) {
    Object.assign(shadow, { left: -shadowSize, right: shadowSize, top: shadowSize, bottom: -shadowSize, near: 1, far: 140 });
    shadow.updateProjectionMatrix();
  }
  // La luz de relleno sale de detrás de la cámara, mire hacia donde mire.
  fill.target.position.copy(sun.target.position);
  camera.getWorldDirection(fillOffset).multiplyScalar(-20);
  fill.position.copy(sun.target.position).add(fillOffset).setY(10);
  if (boat) hideBoatsInTheWay(boat);
  renderer.render(scene, camera);
  for (const other of boats.values()) other.group.visible = true;
}

// En la vista de un barco no se dibujan los que van pegados detrás: lo taparían.
function hideBoatsInTheWay({ player: me }) {
  const fx = -Math.sin(me.heading), fz = -Math.cos(me.heading);
  for (const { player: p, group } of boats.values()) {
    if (p === me) continue;
    const dx = p.x - me.x, dz = p.z - me.z;
    const behind = -(dx * fx + dz * fz), side = Math.abs(dx * fz - dz * fx);
    group.visible = !(behind > 2 && behind < 24 && side < 6);
  }
}

const FULL = { x: 0, y: 0, w: 1, h: 1 };
let last = performance.now(), time = 0, sinceTold = 0;

renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  time += dt;

  // Si un celular deja de enviar mientras sopla, el soplido se apaga.
  for (const p of race.players.values()) {
    if (p.blow > 0 && p.id !== 'teclado' && now - (lastControl.get(p.id) ?? 0) > 600) p.blow = 0;
  }
  if (race.players.has('teclado')) {
    race.control('teclado', keys.has('Space') ? 0.9 : 0, (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0));
  }
  for (let left = dt; left > 0; left -= 1 / 60) race.step(Math.min(left, 1 / 60));
  if (present.size) admitWaiting();

  syncBoats();
  const fleet = [...boats.values()];
  for (const boat of fleet) boat.update(boat.player, time, dt);
  water.update(time, fleet.map((b) => b.player));
  scenery.update(time);
  spray.update(fleet, time, dt);

  const onTrack = race.state === 'cuenta' || race.state === 'carrera';
  const views = onTrack ? [...race.players.values()].filter((p) => p.racing && !p.bot) : [];
  const cells = layout(views);
  const ranking = race.ranking();
  updatePanels();
  updateHuds(views, ranking);
  $('mapa').hidden = !views.length;
  $('sonido').hidden = onTrack;
  ambience.race(onTrack);

  if (views.length) {
    map.draw(ranking.toReversed());
    for (const cell of cells) {
      const chaser = chaserFor(cell.p);
      chaser.update(cell.p, (cell.w * innerWidth) / (cell.h * innerHeight), dt);
      draw(chaser.camera, cell.p, boats.get(cell.p.id), cell, 11);
    }
    if (views.length % 2 && views.length > 1) clearEmptyCell(views.length);
  } else if (race.state === 'final' && ranking.length) {
    const chaser = chaserFor(ranking[0]);
    chaser.update(ranking[0], innerWidth / innerHeight, dt);
    draw(chaser.camera, ranking[0], boats.get(ranking[0].id), FULL, 11);
  } else {
    chasers.clear(); // la próxima carrera empieza con las cámaras en su sitio
    lobbyCamera.update(innerWidth / innerHeight, time);
    draw(lobbyCamera.camera, circuit.bay, null, FULL, 26);
  }

  sinceTold += dt;
  if (sinceTold > 0.1) { sinceTold = 0; tellPhones(); sharePositions(); }
});

function clearEmptyCell(count) {
  const { cols, rows } = gridFor(count, innerWidth / innerHeight);
  const w = innerWidth / cols, h = innerHeight / rows;
  renderer.setScissor(innerWidth - w, 0, w, h);
  renderer.setClearColor('#0f4a55');
  renderer.clear();
}

if (settings.max && settings.laps) openRoom();
else settings.max = null;

window.__regata = { get race() { return race; } }; // para depurar desde la consola
