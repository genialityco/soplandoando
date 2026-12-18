import { Circuit, COLORS } from '/pantalla/carrera.js';
import { createMap } from '/pantalla/mapa.js';
import { BlowDetector } from './detector.js';
import { Scene } from './escena.js';
import { Helm } from './timon.js';

const $ = (id) => document.getElementById(id);
const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
const SEND_EVERY_MS = 40;
const COLOR_NAMES = ['Rojo', 'Azul', 'Amarillo', 'Verde', 'Morado', 'Rosado', 'Negro', 'Café', 'Celeste', 'Lima', 'Blanco']; // en el orden de COLORS
const BUTTON_BLOW = 0.5; // sin micrófono se avanza menos: no es una ventaja

const detector = new BlowDetector();
const helm = new Helm();
const circuit = new Circuit();
const scene = new Scene($('escena'), circuit);
const map = createMap($('mapa'), circuit);

let socket = null;
let audio = null; // { context, analyser, samples }
let playing = false;
let holding = false;
let lastFrame = 0;
let game = { estado: 'conectando' }; // lo último que contó la pantalla
let screenOpen = false;
let quiet = 0; // segundos sin soplar durante la carrera
const practice = { blow: 0, left: false, right: false };
let tuneOffered = false; // la calibración guiada sale sola la primera vez
let tunedFor = 0; // segundos que quedan mostrando que ya quedó calibrado

// Lo que este celular recuerda de una vez a otra.
const recall = (key) => { try { return localStorage.getItem(key); } catch { return null; } }; // modo privado
const remember = (key, value) => { try { localStorage.setItem(key, value); } catch { /* modo privado */ } };
const recallNumber = (key) => { const text = recall(key); return text === null || !Number.isFinite(Number(text)) ? null : Number(text); };
detector.blowDb = recallNumber('soplido');

// --- Conexión -----------------------------------------------------------------
const sala = new URLSearchParams(location.search).get('sala')?.toUpperCase() ?? '';
if (!sala) {
  $('entrar').disabled = true;
  $('conexion').textContent = 'Escanea el código QR de la pantalla para entrar.';
}
$('nombre').value = recall('nombre') ?? '';

// El mismo celular conserva su barco si se corta la conexión o se recarga.
function myId() {
  let id = null;
  try { id = sessionStorage.getItem('celular'); } catch { /* modo privado */ }
  if (!id) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => n.toString(16).padStart(2, '0')).join('');
    try { sessionStorage.setItem('celular', id); } catch { /* modo privado */ }
  }
  return id;
}

function connect() {
  const nombre = $('nombre').value.trim();
  remember('nombre', nombre);
  if (socket) return;
  socket = window.io({ auth: { rol: 'celular', sala, id: myId(), nombre, color: recallNumber('color') } });
  socket.on('connect', () => { lastBlow = lastSteer = null; setText($('conexion'), ''); });
  socket.on('pantalla', (open) => {
    screenOpen = open;
    setText($('conexion'), open ? '' : 'Esperando a que se abra la pantalla…');
  });
  socket.on('juego', (message) => {
    const before = game;
    game = message;
    if (message.estado === 'carrera' && before.estado === 'cuenta') {
      // La postura en que cada uno sostiene el celular al salir es su "recto".
      helm.center(8);
      quiet = 0;
      navigator.vibrate?.(200);
    }
    if (message.tiempo && !before.tiempo) navigator.vibrate?.([120, 80, 120, 80, 300]);
    showGame();
  });
  // Cada barco llega como [color, x, z, rumbo, velocidad].
  socket.on('barcos', (list) => scene.setBoats(
    list.map(([color, x, z, heading, speed]) => ({ color: COLORS[color], x, z, heading, speed })), game.color));
  socket.on('disconnect', (reason) => {
    setText($('conexion'), reason === 'io server disconnect' ? 'Este barco se abrió en otra pestaña.' : 'Sin conexión. Reintentando…');
  });
  socket.on('connect_error', () => setText($('conexion'), 'No encuentro el servidor. Revisa tu conexión. Reintentando…'));
}

let lastSent = 0, lastBlow = null, lastSteer = null;
function send(blow, steer, force = false) {
  const now = performance.now();
  if (!socket?.connected || !screenOpen) return;
  if (!force && now - lastSent < SEND_EVERY_MS) return;
  blow = Math.round(blow * 1000) / 1000;
  steer = Math.round(steer * 100) / 100;
  // Mientras sopla se envía siempre: si se corta, la pantalla lo nota.
  if (blow === 0 && lastBlow === 0 && steer === lastSteer) return;
  // El cero final no puede perderse: el barco seguiría avanzando.
  (blow === 0 ? socket : socket.volatile).emit('control', blow, steer);
  lastSent = now; lastBlow = blow; lastSteer = steer;
}

// --- Micrófono y sensor -------------------------------------------------------
async function openMicrophone(context) {
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'InsecureError');
  const resumed = context.resume();
  const stream = await navigator.mediaDevices.getUserMedia({
    // Estos filtros están hechos para borrar justo lo que queremos oír.
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  await resumed;
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  const mute = context.createGain();
  mute.gain.value = 0;
  // Algunos Safari no procesan el audio si la cadena no llega a la salida.
  context.createMediaStreamSource(stream).connect(analyser).connect(mute).connect(context.destination);
  stream.getAudioTracks()[0].addEventListener('ended', () => {
    audio = null;
    context.close();
    fail('Se perdió el micrófono. Vuelve a activarlo.');
  });
  return { context, analyser, samples: new Float32Array(analyser.fftSize) };
}

const ERRORS = {
  NotAllowedError: 'El micrófono está bloqueado. Permítelo en los ajustes del navegador para esta página y vuelve a intentarlo.',
  NotFoundError: 'No encontramos un micrófono en este dispositivo.',
  NotReadableError: 'Otra app está usando el micrófono. Ciérrala y vuelve a intentarlo.',
  InsecureError: 'Este navegador no da acceso al micrófono. Abre el enlace en Safari o Chrome, con https.',
};

function showPlaying(on) {
  playing = on;
  $('inicio').hidden = on;
  $('juego').hidden = $('escena').hidden = !on;
}

function fail(text) {
  showPlaying(false);
  send(0, 0, true);
  $('error').textContent = text;
  $('error').hidden = false;
  $('sinMicro').hidden = false;
}

$('entrar').addEventListener('click', async () => {
  $('entrar').disabled = true;
  $('error').hidden = true;
  // Todo se pide dentro del mismo toque, que es lo que exige iOS.
  const context = new (window.AudioContext || window.webkitAudioContext)();
  context.resume();
  if (!helm.available) await helm.enable();
  try {
    audio = await openMicrophone(context);
    play();
  } catch (err) {
    console.error(err);
    context.close();
    fail(ERRORS[err.name] || 'No se pudo activar el micrófono. Vuelve a intentarlo.');
  } finally {
    $('entrar').disabled = false;
  }
});
$('sinMicro').addEventListener('click', play);

function play() {
  connect();
  detector.recalibrate();
  showPlaying(true);
  $('girar').hidden = helm.available;
  $('soplarBoton').hidden = Boolean(audio);
  $('boca').hidden = $('calibrar').hidden = !audio;
  $('centrar').hidden = !helm.available;
  resize();
  lastFrame = performance.now();
  showGame();
  keepAwake();
  requestAnimationFrame(frame);
}

// --- Lo que cuenta la pantalla --------------------------------------------------
function showGame() {
  const g = game;
  document.documentElement.style.setProperty('--jugador', g.color ?? '#f2644b');
  $('quien').style.visibility = g.nombre ? '' : 'hidden';
  setText($('quien').lastElementChild, g.nombre ?? '');
  const resting = g.estado === 'sala' || g.estado === 'final';
  if (!resting) detector.stopTuning(); // empezó la carrera: seguir con lo que había
  const tuning = Boolean(detector.tuning);
  $('avance').hidden = $('saltar').hidden = !tuning;
  $('ajustes').hidden = !resting || tuning;
  showColors(g);
  $('mapa').hidden = g.estado === 'sala'; // en la bahía no hay recorrido que mostrar
  $('empezar').hidden = !(g.capitan && resting) || tuning;
  $('empezar').textContent = g.estado === 'final' ? 'Otra carrera' : 'Empezar carrera';

  const [big, detail, huge] = tuning ? tuneStep() : describe(g);
  setText($('grande'), big);
  setText($('detalle'), detail);
  $('grande').classList.toggle('enorme', Boolean(huge));
}

// Los colores que ya lleva otro barco no se pueden elegir.
$('colores').append(...COLORS.map((color, i) => {
  const button = document.createElement('button');
  button.setAttribute('role', 'radio');
  button.setAttribute('aria-label', COLOR_NAMES[i] ?? `Color ${i + 1}`);
  button.style.setProperty('--c', color);
  button.append(document.createElement('i'));
  button.addEventListener('click', () => { remember('color', i); socket?.emit('color', i); });
  return button;
}));
function showColors(g) {
  $('colores').hidden = g.estado !== 'sala';
  if (g.estado !== 'sala') return;
  [...$('colores').children].forEach((button, i) => {
    const mine = COLORS[i] === g.color;
    button.setAttribute('aria-checked', mine);
    button.disabled = !mine && !g.libres?.includes(i);
  });
}

function tuneStep() {
  if (detector.calibrating) return ['Un segundo en silencio…', 'Medimos el ruido del lugar'];
  const { voice, waiting } = detector.tuning;
  const hint = voice > 0.4 ? 'Eso sonó a voz. Solo aire, sin hablar.'
    : waiting > 4 ? 'Casi no te escucho. Acerca la parte de abajo a tu boca.'
    : 'Con tu fuerza normal, sin agotarte';
  return ['Ahora sopla como en la carrera', hint];
}

function describe(g) {
  switch (g.estado) {
    case 'llena': return ['Sala llena', `Ya hay ${g.max} barcos. Entrarás si alguien se va.`];
    case 'espera': return ['Carrera en marcha', 'Entras en la próxima.'];
    case 'sala': return [practiceStep(), g.capitan
      ? `${g.jugadores} de ${g.max} a bordo. Tú das la salida.`
      : `${g.jugadores} de ${g.max} a bordo. Esperando la salida.`];
    case 'cuenta': return [String(g.cuenta), 'Sostén el celular recto', true];
    case 'carrera':
      if (g.tiempo) return [`¡Meta! ${g.total > 1 ? `${g.puesto}.º` : ''}`, g.tiempo];
      if (g.ayuda) return ['Te enderezamos', 'Sigue soplando'];
      if (quiet > 3) return ['¡Sopla!', 'El barco avanza con cada soplido'];
      if (g.total === 1) return ['', g.vueltas > 1 ? `Vuelta ${g.vuelta} de ${g.vueltas}` : ''];
      return [`${g.puesto}.º`, g.vueltas > 1 ? `Vuelta ${g.vuelta} de ${g.vueltas}` : '', true];
    case 'final': return g.tiempo
      ? [g.puesto === 1 && g.total > 1 ? '¡Ganaste!' : g.total > 1 ? `${g.puesto}.º de ${g.total}` : '¡Llegaste!', g.tiempo]
      : ['No llegaste a la meta', 'La próxima sale mejor.'];
    default: return ['Subiendo a bordo…', ''];
  }
}

// En la sala se practica: primero soplar, después girar.
function practiceStep() {
  if (tunedFor > 0) return '¡Soplido calibrado!';
  if (audio && detector.calibrating) return 'Un segundo en silencio…';
  if (practice.blow < 0.5) return audio ? 'Prueba a soplar' : 'Mantén el botón para soplar';
  if (!practice.left || !practice.right) return helm.available ? 'Bien. Ahora inclina a los dos lados' : 'Bien. Ahora gira a los dos lados';
  return '¡Listo! Navega libre';
}

// --- Bucle --------------------------------------------------------------------
let sizes = { boat: 300, mouth: 700 };
function resize() {
  scene.resize();
  map.resize(Math.min(innerWidth * 0.46, innerHeight * 0.2 * map.ratio, 210));
}
// El sitio libre entre el mapa y los textos cambia según lo que se muestre.
function measure(dt) {
  const gap = $('hueco').getBoundingClientRect();
  const boat = gap.top + Math.max(gap.height * 0.5, 70);
  const mouth = audio ? $('boca').getBoundingClientRect().top + 8 : innerHeight;
  const ease = 1 - Math.exp(-dt / 0.25);
  sizes = { boat: sizes.boat + (boat - sizes.boat) * ease, mouth: sizes.mouth + (mouth - sizes.mouth) * ease };
}
addEventListener('resize', () => { if (playing) resize(); });

function frame(now) {
  if (!playing) return;
  const dt = Math.min(0.1, Math.max(0, now - lastFrame) / 1000);
  lastFrame = now;

  let blow = 0;
  if (audio && dt > 0) {
    audio.analyser.getFloatTimeDomainData(audio.samples);
    if (!tuneOffered && game.estado === 'sala') {
      tuneOffered = true;
      if (detector.blowDb === null) startTuning();
    }
    const tuning = Boolean(detector.tuning);
    blow = detector.process(audio.samples, audio.context.sampleRate, dt);
    tunedFor = Math.max(0, tunedFor - dt);
    if (tuning) showTuning();
  }
  if (holding && !audio) blow = BUTTON_BLOW;
  const steer = helm.read(dt);
  send(blow, steer);

  if (game.estado === 'sala') {
    if (blow > 0.1) practice.blow += dt;
    practice.left ||= steer < -0.4;
    practice.right ||= steer > 0.4;
    if (!detector.tuning) setText($('grande'), practiceStep());
  }
  const racing = game.estado === 'carrera' && !game.tiempo;
  const wasQuiet = quiet > 3;
  quiet = racing && blow < 0.05 ? quiet + dt : 0;
  if (wasQuiet !== quiet > 3) showGame();
  $('boca').classList.toggle('llama', blow < 0.05 && (quiet > 3 || (detector.tuning && !detector.calibrating) || (game.estado === 'sala' && practice.blow < 0.5 && !detector.calibrating)));

  measure(dt);
  scene.draw(dt, blow ** 0.6, steer, sizes.boat, sizes.mouth);
  map.draw(scene.boats.toSorted((a, b) => (a === scene.me) - (b === scene.me)), scene.me);
  requestAnimationFrame(frame);
}

// --- Calibrar el soplido --------------------------------------------------------
function startTuning() {
  tunedFor = 0;
  detector.tune();
  showGame();
}
function showTuning() {
  if (detector.tuning) {
    const [big, detail] = tuneStep();
    setText($('grande'), big);
    setText($('detalle'), detail);
    $('avance').firstElementChild.style.transform = `scaleX(${detector.tuneProgress})`;
    return;
  }
  remember('soplido', detector.blowDb.toFixed(1));
  practice.blow = 1; // ya sopló: lo que sigue es probar el timón
  tunedFor = 1.6;
  navigator.vibrate?.([80, 60, 80]);
  showGame();
}

// --- Controles ----------------------------------------------------------------
$('calibrar').addEventListener('click', startTuning);
$('saltar').addEventListener('click', () => { detector.stopTuning(); showGame(); });
$('centrar').addEventListener('click', () => { helm.center(); navigator.vibrate?.(60); });
$('empezar').addEventListener('click', () => socket?.emit('empezar'));

function whileHeld(id, on, off) {
  const end = (e) => { e.preventDefault(); off(); };
  $(id).addEventListener('pointerdown', (e) => { e.preventDefault(); on(); });
  for (const type of ['pointerup', 'pointercancel', 'pointerleave', 'blur']) $(id).addEventListener(type, end);
  $(id).addEventListener('contextmenu', (e) => e.preventDefault());
}
whileHeld('soplarBoton', () => { holding = true; }, () => { holding = false; });
whileHeld('izquierda', () => { helm.pressed = -1; }, () => { helm.pressed = 0; });
whileHeld('derecha', () => { helm.pressed = 1; }, () => { helm.pressed = 0; });

async function keepAwake() {
  try { await navigator.wakeLock?.request('screen'); } catch { /* opcional */ }
}
document.addEventListener('visibilitychange', () => {
  holding = false;
  helm.pressed = 0;
  if (document.hidden) { send(0, 0, true); return; }
  if (!playing) return;
  audio?.context.resume();
  keepAwake();
});
