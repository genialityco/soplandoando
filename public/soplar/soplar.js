import { BlowDetector } from './detector.js';
import { Helm } from './timon.js';

const $ = (id) => document.getElementById(id);
const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
const SEND_EVERY_MS = 40;
const BUTTON_BLOW = 0.6; // sin micrófono se avanza menos: no es una ventaja

const detector = new BlowDetector();
const helm = new Helm();

let socket = null;
let audio = null; // { context, analyser, samples }
let playing = false;
let holding = false;
let lastFrame = 0;
let sail = 0;
let game = { estado: 'conectando' }; // lo último que contó la pantalla
let screenOpen = false;

// --- Conexión -----------------------------------------------------------------
const sala = new URLSearchParams(location.search).get('sala')?.toUpperCase() ?? '';
if (!sala) {
  $('entrar').disabled = true;
  $('conexion').textContent = 'Escanea el código QR de la pantalla para entrar.';
}
try { $('nombre').value = localStorage.getItem('nombre') ?? ''; } catch { /* modo privado */ }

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
  try { localStorage.setItem('nombre', nombre); } catch { /* modo privado */ }
  if (socket) return;
  socket = window.io({ auth: { rol: 'celular', sala, id: myId(), nombre } });
  socket.on('connect', () => { lastBlow = lastSteer = null; setText($('conexion'), ''); });
  socket.on('pantalla', (open) => {
    screenOpen = open;
    setText($('conexion'), open ? '' : 'Esperando a que se abra la pantalla…');
  });
  socket.on('juego', (message) => {
    const before = game;
    game = message;
    showGame();
    if (message.estado === 'carrera' && before.estado === 'cuenta') navigator.vibrate?.(200);
    if (message.tiempo && !before.tiempo) navigator.vibrate?.([120, 80, 120, 80, 300]);
  });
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

function fail(text) {
  playing = false;
  send(0, 0, true);
  $('juego').hidden = true;
  $('inicio').hidden = false;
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
  $('inicio').hidden = true;
  $('juego').hidden = false;
  $('girar').hidden = helm.available;
  $('soplarBoton').hidden = Boolean(audio);
  playing = true;
  lastFrame = performance.now();
  showGame();
  keepAwake();
  requestAnimationFrame(frame);
}

// --- Lo que cuenta la pantalla --------------------------------------------------
function showGame() {
  const g = game;
  document.documentElement.style.setProperty('--jugador', g.color ?? '#f2644b');
  $('quien').hidden = !g.nombre;
  setText($('quien').lastElementChild, g.nombre ?? '');
  const resting = g.estado === 'sala' || g.estado === 'final';
  $('ajustes').hidden = !resting && g.estado !== 'espera';
  $('ajusteMicro').hidden = !audio;
  $('empezar').hidden = !(g.capitan && resting);
  $('empezar').textContent = g.estado === 'final' ? 'Otra carrera' : 'Empezar carrera';

  const [big, detail, huge] = describe(g);
  setText($('grande'), big);
  setText($('detalle'), detail);
  $('grande').classList.toggle('enorme', Boolean(huge));
}

function describe(g) {
  switch (g.estado) {
    case 'llena': return ['Sala llena', `Ya hay ${g.max} barcos. Entrarás si alguien se va.`];
    case 'espera': return ['Carrera en marcha', 'Entras en la próxima.'];
    case 'sala': return ['Prueba a soplar', g.capitan
      ? `${g.jugadores} de ${g.max} a bordo. Tú das la salida.`
      : `${g.jugadores} de ${g.max} a bordo. Esperando la salida.`];
    case 'cuenta': return [String(g.cuenta), 'Mira la pantalla grande', true];
    case 'carrera':
      if (g.tiempo) return [`¡Meta! ${g.puesto}.º`, g.tiempo];
      if (g.reves) return ['Vas al revés', 'Da la vuelta'];
      if (g.total === 1) return ['¡Sopla!', g.vueltas > 1 ? `Vuelta ${g.vuelta} de ${g.vueltas}` : 'Inclina para girar'];
      return [`${g.puesto}.º`, g.vueltas > 1 ? `Vuelta ${g.vuelta} de ${g.vueltas}` : `de ${g.total}`, true];
    case 'final': return g.tiempo ? [g.puesto === 1 && g.total > 1 ? '¡Ganaste!' : `${g.puesto}.º de ${g.total}`, g.tiempo] : ['No llegaste a la meta', 'La próxima sale mejor.'];
    default: return ['Subiendo a bordo…', ''];
  }
}

// --- Bucle --------------------------------------------------------------------
function frame(now) {
  if (!playing) return;
  const dt = Math.min(0.1, Math.max(0, now - lastFrame) / 1000);
  lastFrame = now;

  let blow = 0;
  if (audio && dt > 0) {
    audio.analyser.getFloatTimeDomainData(audio.samples);
    blow = detector.process(audio.samples, audio.context.sampleRate, dt);
  }
  if (holding && !audio) blow = BUTTON_BLOW;
  const steer = helm.read(dt);
  send(blow, steer);

  if (audio && game.estado === 'sala') {
    setText($('grande'), detector.calibrating ? 'Un segundo en silencio…' : blow > 0.7 ? '¡Qué pulmones!' : blow > 0.05 ? '¡Eso, sigue!' : 'Prueba a soplar');
  }
  sail += (blow - sail) * Math.min(1, dt * 10);
  drawSail(sail, steer, now / 1000);
  requestAnimationFrame(frame);
}

function drawSail(v, steer, t) {
  const flutter = (1 - v) * Math.sin(t * 3) * 3;
  const edge = (y) => {
    const arc = Math.sin(Math.PI * Math.min(1, Math.max(0, (y - 10) / 160))) ** 0.8;
    return 66 + (28 + v * 108) * arc + flutter;
  };
  const band = (top, bottom) => {
    let d = `M64 ${top}`;
    for (let i = 0; i <= 16; i++) {
      const y = top + ((bottom - top) * i) / 16;
      d += `L${edge(y).toFixed(1)} ${y.toFixed(1)}`;
    }
    return `${d}L64 ${bottom}Z`;
  };
  $('tela').setAttribute('d', band(24, 156));
  $('franja').setAttribute('d', band(72, 108));
  $('giro').setAttribute('transform', `rotate(${(steer * 22).toFixed(1)} 100 185)`);
  $('timon').firstElementChild.style.left = `${50 + steer * 46}%`;
}

// --- Controles ----------------------------------------------------------------
$('sensibilidad').addEventListener('input', (e) => { detector.sensitivityDb = Number(e.target.value); });
$('recalibrar').addEventListener('click', () => { detector.recalibrate(); helm.center(); });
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
