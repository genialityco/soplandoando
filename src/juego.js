// Lógica compartida por el servidor local (server.js) y el de Netlify
// (netlify/server/index.mjs). El servidor solo conecta a los celulares con la
// pantalla de su sala; quién entra, la carrera y las reglas las lleva la pantalla.
import express from 'express';
import QRCode from 'qrcode';
import { Server } from 'socket.io';

const VALID_ROOM = /^[A-Z0-9]{4,12}$/;
const VALID_ID = /^[\w-]{8,40}$/;

// phoneBase: dirección por la que entran los celulares. Sin ella se usa la misma
// que la pantalla tiene en el navegador (detrás de un proxy, Host no es fiable).
export function createApi(phoneBase) {
  const app = express();
  app.disable('x-powered-by');
  app.get('/', (_req, res) => res.redirect('/pantalla/'));
  app.get('/api/config', async (req, res) => {
    const room = String(req.query.sala ?? '');
    if (!VALID_ROOM.test(room)) return res.status(400).json({ error: 'Sala no válida' });
    const base = phoneBase ?? webOrigin(req.query.origen);
    if (!base) return res.status(400).json({ error: 'Origen no válido' });
    const phoneUrl = `${base}/soplar/?sala=${room}`;
    const qrSvg = await QRCode.toString(phoneUrl, { type: 'svg', margin: 0, errorCorrectionLevel: 'M' });
    res.set('Cache-Control', 'no-store').json({ phoneUrl, qrSvg });
  });
  return app;
}

function webOrigin(value) {
  try {
    const url = new URL(String(value));
    return /^https?:$/.test(url.protocol) ? url.origin : null;
  } catch {
    return null;
  }
}

const cleanName = (name) => String(name ?? '').replace(/[\p{C}]/gu, '').trim().slice(0, 12);
const cleanColor = (n) => (Number.isInteger(n) && n >= 0 && n < 32 ? n : undefined); // posición en COLORS
const phoneInfo = ({ data: { id, nombre, color } }) => ({ id, nombre, color });
const isNumber = (n) => typeof n === 'number' && Number.isFinite(n);
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

export function createRealtime(...servers) {
  const io = new Server({
    serveClient: false, // el cliente se entrega como archivo estático
    maxHttpBufferSize: 4000, // solo viajan mensajes pequeños
    pingInterval: 5000,
    pingTimeout: 5000,
  });
  for (const server of servers) io.attach(server);

  const rooms = new Map(); // sala -> { screen, phones: Map(id -> socket) }

  io.on('connection', (socket) => {
    const { rol, sala, id, nombre, color } = socket.handshake.auth ?? {};
    if (!VALID_ROOM.test(sala) || !VALID_ID.test(id)) return socket.disconnect(true);
    if (!rooms.has(sala)) rooms.set(sala, { screen: null, phones: new Map() });
    const room = rooms.get(sala);
    Object.assign(socket.data, { id, nombre: cleanName(nombre), color: cleanColor(color) });

    if (rol === 'pantalla') connectScreen(socket, room, id);
    else if (rol === 'celular') connectPhone(socket, room, id);
    else socket.disconnect(true);

    const cleanUp = () => {
      if (!room.screen && room.phones.size === 0 && rooms.get(sala) === room) rooms.delete(sala);
    };
    socket.on('disconnect', cleanUp);
    cleanUp();
  });
  return io;
}

function connectScreen(socket, room, id) {
  // Una pantalla por sala. Si es la misma que se recargó, toma el relevo.
  if (room.screen && room.screen.data.id !== id) {
    socket.emit('ocupada');
    socket.disconnect();
    return;
  }
  const previous = room.screen;
  room.screen = socket;
  previous?.disconnect();

  const toPhones = (...args) => { for (const phone of room.phones.values()) phone.emit(...args); };
  socket.emit('presentes', [...room.phones.values()].map(phoneInfo));
  toPhones('pantalla', true);

  // Mensaje de la pantalla a un celular concreto.
  socket.on('para', (phoneId, message) => room.phones.get(phoneId)?.emit('juego', message));
  // Posiciones de los barcos, para todos. Si alguna se pierde, llega la siguiente.
  socket.on('barcos', (list) => {
    if (!Array.isArray(list)) return;
    for (const phone of room.phones.values()) phone.volatile.emit('barcos', list);
  });
  socket.on('disconnect', () => {
    if (room.screen !== socket) return;
    room.screen = null;
    toPhones('pantalla', false);
  });
}

function connectPhone(socket, room, id) {
  const previous = room.phones.get(id);
  room.phones.set(id, socket);
  previous?.disconnect();

  socket.emit('pantalla', Boolean(room.screen));
  room.screen?.emit('entra', phoneInfo(socket));

  socket.on('control', (blow, steer) => {
    if (!isNumber(blow) || !isNumber(steer) || !room.screen) return;
    const target = blow === 0 ? room.screen : room.screen.volatile; // el cero no puede perderse
    target.emit('control', id, clamp(blow, 0, 1), clamp(steer, -1, 1));
  });
  socket.on('color', (value) => {
    const color = cleanColor(value);
    if (color === undefined) return;
    socket.data.color = color; // por si la pantalla se recarga
    room.screen?.emit('color', id, color);
  });
  socket.on('empezar', () => room.screen?.emit('empezar', id));
  socket.on('disconnect', () => {
    if (room.phones.get(id) !== socket) return;
    room.phones.delete(id);
    room.screen?.emit('sale', id);
  });
}
