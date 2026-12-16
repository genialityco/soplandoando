import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { io as connect } from 'socket.io-client';
import { createRealtime } from '../src/juego.js';

let server, realtime, url;
const open = [];
const client = (auth) => {
  const socket = connect(url, { auth, transports: ['websocket'], reconnection: false, forceNew: true });
  open.push(socket);
  return socket;
};
const next = (socket, event) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`no llegó "${event}"`)), 2000);
  socket.once(event, (...args) => { clearTimeout(timer); resolve(args); });
});

before(async () => {
  server = createServer();
  realtime = createRealtime(server);
  await new Promise((r) => server.listen(0, r));
  url = `http://localhost:${server.address().port}`;
});
after(() => { open.forEach((s) => s.close()); return realtime.close(); });

test('la pantalla recibe a los celulares de su sala y solo de su sala', async () => {
  const screen = client({ rol: 'pantalla', sala: 'SALA1', id: 'pantalla-1' });
  assert.deepEqual(await next(screen, 'presentes'), [[]]);
  const other = client({ rol: 'pantalla', sala: 'SALA2', id: 'pantalla-2' });
  await next(other, 'presentes');
  other.onAny((event) => assert.fail(`la otra sala recibió ${event}`));

  const phone = client({ rol: 'celular', sala: 'SALA1', id: 'celular-1', nombre: ' Ana\u0007 con nombre largo' });
  assert.deepEqual(await next(screen, 'entra'), [{ id: 'celular-1', nombre: 'Ana con nomb' }]);

  phone.emit('control', 5, -3);
  assert.deepEqual(await next(screen, 'control'), ['celular-1', 1, -1]);
  phone.emit('control', 'x', 0); // se ignora
  phone.emit('empezar');
  assert.deepEqual(await next(screen, 'empezar'), ['celular-1']);

  phone.emit('color', 99); // se ignora
  phone.emit('color', 3);
  assert.deepEqual(await next(screen, 'color'), ['celular-1', 3]);

  screen.emit('para', 'celular-1', { estado: 'sala' });
  assert.deepEqual(await next(phone, 'juego'), [{ estado: 'sala' }]);

  screen.emit('barcos', [[0, 1.5, 2, 0.1, 3]]);
  assert.deepEqual(await next(phone, 'barcos'), [[[0, 1.5, 2, 0.1, 3]]]);

  phone.close();
  assert.deepEqual(await next(screen, 'sale'), ['celular-1']);
});

test('una segunda pantalla no puede quedarse con la sala, pero la misma sí al recargar', async () => {
  const first = client({ rol: 'pantalla', sala: 'SALA3', id: 'pantalla-a' });
  await next(first, 'presentes');
  await next(client({ rol: 'pantalla', sala: 'SALA3', id: 'pantalla-b' }), 'ocupada');
  assert.equal(first.connected, true);
  const phone = client({ rol: 'celular', sala: 'SALA3', id: 'celular-9', nombre: 'Eva', color: 5 });
  await next(first, 'entra');
  const again = client({ rol: 'pantalla', sala: 'SALA3', id: 'pantalla-a' });
  assert.deepEqual(await next(again, 'presentes'), [[{ id: 'celular-9', nombre: 'Eva', color: 5 }]]);
  phone.emit('control', 0.5, 0);
  assert.deepEqual(await next(again, 'control'), ['celular-9', 0.5, 0]);
});
