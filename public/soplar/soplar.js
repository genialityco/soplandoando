import { BlowDetector } from './detector.js';

const $ = (id) => document.getElementById(id);
const SEND_EVERY_MS = 40;

const sala = new URLSearchParams(location.search).get('sala')?.toUpperCase() ?? '';
const socket = window.io({ auth: { rol: 'celular', sala }, autoConnect: false });
const detector = new BlowDetector();

let audio = null; // { context, analyser, samples }
let playing = false;
let holding = false;
let lastFrame = 0;
let lastSent = 0;
let lastValue = 0;
let sail = 0;

// --- Conexión -----------------------------------------------------------------
socket.on('estado', ({ pantallas }) => {
  $('conexion').textContent = pantallas ? 'Conectado a la pantalla' : 'Esperando a que se abra la pantalla…';
});
socket.on('disconnect', () => { $('conexion').textContent = 'Sin conexión. Reintentando…'; });
socket.on('connect_error', () => {
  $('conexion').textContent = 'No encuentro el servidor. Revisa tu conexión. Reintentando…';
});

if (sala) socket.connect();
else {
  $('empezar').hidden = true;
  $('conexion').textContent = 'Escanea el código QR de la pantalla para entrar.';
}

// --- Micrófono ----------------------------------------------------------------
async function openMicrophone() {
  if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'InsecureError');

  // Se crea dentro del toque: iOS no deja arrancar el audio de otra forma.
  const context = new (window.AudioContext || window.webkitAudioContext)();
  try {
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
  } catch (err) {
    context.close();
    throw err;
  }
}

const ERRORS = {
  NotAllowedError: 'El micrófono está bloqueado. Permítelo en los ajustes del navegador para esta página y vuelve a intentarlo.',
  NotFoundError: 'No encontramos un micrófono en este dispositivo.',
  NotReadableError: 'Otra app está usando el micrófono. Ciérrala y vuelve a intentarlo.',
  InsecureError: 'Este navegador no da acceso al micrófono. Abre el enlace en Safari o Chrome, con https.',
};

function fail(text) {
  playing = false;
  send(0, true);
  $('juego').hidden = true;
  $('inicio').hidden = false;
  $('error').textContent = text;
  $('error').hidden = false;
  $('sinMicro').hidden = false;
}

$('empezar').addEventListener('click', async () => {
  $('empezar').disabled = true;
  $('error').hidden = true;
  try {
    audio = await openMicrophone();
    play();
  } catch (err) {
    console.error(err);
    fail(ERRORS[err.name] || 'No se pudo activar el micrófono. Vuelve a intentarlo.');
  } finally {
    $('empezar').disabled = false;
  }
});
$('sinMicro').addEventListener('click', play);

function play() {
  detector.recalibrate();
  $('inicio').hidden = true;
  $('juego').hidden = false;
  $('ajuste').hidden = $('recalibrar').hidden = !audio;
  playing = true;
  lastFrame = performance.now();
  keepAwake();
  requestAnimationFrame(frame);
}

// --- Bucle --------------------------------------------------------------------
function frame(now) {
  if (!playing) return;
  const dt = Math.min(0.1, Math.max(0, now - lastFrame) / 1000);
  lastFrame = now;

  let value = 0;
  if (audio && dt > 0) {
    audio.analyser.getFloatTimeDomainData(audio.samples);
    value = detector.process(audio.samples, audio.context.sampleRate, dt);
  }
  if (holding) value = Math.max(value, 0.85);

  send(value);
  sail += (value - sail) * Math.min(1, dt * 10);
  drawSail(sail, now / 1000);
  say(message(value));
  requestAnimationFrame(frame);
}

function message(value) {
  if (audio && detector.calibrating && !holding) return 'Un segundo en silencio…';
  if (value > 0.7) return '¡Qué pulmones!';
  if (value > 0.05) return '¡Eso, sigue!';
  return audio ? 'Sopla aquí abajo' : 'Mantén el botón';
}

function send(value, force = false) {
  const now = performance.now();
  if (!force && now - lastSent < SEND_EVERY_MS) return;
  if (value === 0 && lastValue === 0) return;
  if (!socket.connected) return;
  lastSent = now;
  lastValue = value;
  // El cero final no puede perderse: el barco seguiría avanzando.
  (value === 0 ? socket : socket.volatile).emit('soplido', Math.round(value * 1000) / 1000);
}

function say(text) {
  if ($('mensaje').textContent !== text) $('mensaje').textContent = text;
}

function drawSail(v, t) {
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
}

// --- Controles ----------------------------------------------------------------
$('sensibilidad').addEventListener('input', (e) => { detector.sensitivityDb = Number(e.target.value); });
$('recalibrar').addEventListener('click', () => detector.recalibrate());
const hold = (on) => (e) => { e.preventDefault(); holding = on; };
$('mantener').addEventListener('pointerdown', hold(true));
for (const type of ['pointerup', 'pointercancel', 'pointerleave', 'blur']) $('mantener').addEventListener(type, hold(false));
$('mantener').addEventListener('contextmenu', (e) => e.preventDefault());

async function keepAwake() {
  try { await navigator.wakeLock?.request('screen'); } catch { /* opcional */ }
}
document.addEventListener('visibilitychange', () => {
  holding = false;
  if (document.hidden) { send(0, true); return; }
  if (!playing) return;
  audio?.context.resume();
  keepAwake();
});
