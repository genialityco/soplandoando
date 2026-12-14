import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { createApi } from '../src/juego.js';

async function config(api, query) {
  const server = createServer(api).listen(0);
  try {
    const res = await fetch(`http://localhost:${server.address().port}/api/config?${query}`);
    return { status: res.status, body: await res.json() };
  } finally {
    server.close();
  }
}

test('el QR usa la dirección pública de la pantalla', async () => {
  const { body } = await config(createApi(), 'sala=BARCO1&origen=https%3A%2F%2Febarco.netlify.app');
  assert.equal(body.phoneUrl, 'https://ebarco.netlify.app/soplar/?sala=BARCO1');
  assert.match(body.qrSvg, /^<svg/);
});

test('en local manda la dirección de la red', async () => {
  const { body } = await config(createApi('https://192.168.1.5:3443'), 'sala=BARCO1&origen=http%3A%2F%2Flocalhost');
  assert.equal(body.phoneUrl, 'https://192.168.1.5:3443/soplar/?sala=BARCO1');
});

test('rechaza salas y orígenes no válidos', async () => {
  assert.equal((await config(createApi(), 'sala=%3Cx%3E&origen=https%3A%2F%2Fa.com')).status, 400);
  assert.equal((await config(createApi(), 'sala=BARCO1&origen=javascript%3Aalert(1)')).status, 400);
});
