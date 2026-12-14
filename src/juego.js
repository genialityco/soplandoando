// Lógica compartida por el servidor local (server.js) y el de Netlify
// (netlify/server/index.mjs): reenvía la intensidad del soplido de cada
// celular a las pantallas de su misma sala.
import express from 'express';
import QRCode from 'qrcode';
import { Server } from 'socket.io';

const VALID_ROOM = /^[A-Z0-9]{4,12}$/;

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

export function createRealtime(...servers) {
  const io = new Server({
    serveClient: false, // el cliente se entrega como archivo estático
    maxHttpBufferSize: 1000, // solo viajan números
    pingInterval: 5000,
    pingTimeout: 5000,
  });
  for (const server of servers) io.attach(server);

  const count = (name) => io.sockets.adapter.rooms.get(name)?.size ?? 0;

  io.on('connection', (socket) => {
    const { rol, sala } = socket.handshake.auth ?? {};
    if (!VALID_ROOM.test(sala) || !['pantalla', 'celular'].includes(rol)) {
      socket.disconnect(true);
      return;
    }
    const screens = `${sala}:pantalla`;
    const phones = `${sala}:celular`;
    const announce = () => io.to([screens, phones])
      .emit('estado', { celulares: count(phones), pantallas: count(screens) });

    socket.join(`${sala}:${rol}`);
    if (rol === 'celular') {
      socket.on('soplido', (value) => {
        if (typeof value !== 'number' || !Number.isFinite(value)) return;
        const intensidad = Math.min(1, Math.max(0, value));
        const target = intensidad === 0 ? io.to(screens) : io.to(screens).volatile;
        target.emit('soplido', { id: socket.id, intensidad });
      });
    }
    announce();
    socket.on('disconnect', announce);
  });
  return io;
}
