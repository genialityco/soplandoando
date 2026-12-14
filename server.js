// Servidor local: para desarrollar o para usarlo sin internet en la misma red wifi.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import selfsigned from 'selfsigned';
import { createApi, createRealtime } from './src/juego.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const HTTP_PORT = Number(process.env.HTTP_PORT) || 3000;
const HTTPS_PORT = Number(process.env.HTTPS_PORT) || 3443;

const lanIps = findLanIps();
const lanIp = process.env.LAN_IP || lanIps[0] || 'localhost';
// PUBLIC_URL: para cuando haya un dominio o túnel con certificado válido.
const publicUrl = (process.env.PUBLIC_URL || `https://${lanIp}:${HTTPS_PORT}`).replace(/\/+$/, '');

const app = createApi(publicUrl);
app.use(express.static(path.join(ROOT, 'dist')));

const httpServer = http.createServer(app);
const httpsServer = https.createServer(await loadCertificate(), app);
createRealtime(httpServer, httpsServer);

for (const [server, port] of [[httpServer, HTTP_PORT], [httpsServer, HTTPS_PORT]]) {
  server.on('error', (err) => {
    console.error(err.code === 'EADDRINUSE'
      ? `El puerto ${port} ya está en uso. Cierra el otro programa o cambia HTTP_PORT / HTTPS_PORT.`
      : err);
    process.exit(1);
  });
  server.listen(port);
}

console.log(`
  Pantalla (en este PC):  http://localhost:${HTTP_PORT}
  Celular (misma red):    ${publicUrl} (escanea el QR de la pantalla)
`);
if (lanIps.length > 1 && !process.env.LAN_IP && !process.env.PUBLIC_URL) {
  console.log(`  Hay varias redes (${lanIps.join(', ')}). Si el celular no llega, usa LAN_IP para elegir otra.\n`);
}

function findLanIps() {
  return Object.values(os.networkInterfaces()).flat()
    .filter((i) => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
    .map((i) => i.address);
}

// El micrófono solo funciona con HTTPS. En la red local usamos un certificado
// propio, guardado en disco para que el celular solo tenga que aceptarlo una vez.
async function loadCertificate() {
  const file = path.join(ROOT, '.cert', 'cert.json');
  const hosts = [...new Set(['127.0.0.1', lanIp, ...lanIps])].filter((h) => h !== 'localhost').sort();
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (saved.hosts.join() === hosts.join() && saved.expires > Date.now()) return saved;
  } catch { /* aún no existe */ }

  const days = 365;
  const pems = await selfsigned.generate([{ name: 'commonName', value: 'soplandoando' }], {
    days,
    notAfterDate: new Date(Date.now() + days * 864e5),
    keySize: 2048,
    algorithm: 'sha256',
    extensions: [{
      name: 'subjectAltName',
      altNames: [{ type: 2, value: 'localhost' }, ...hosts.map((ip) => ({ type: 7, ip }))],
    }],
  });
  const saved = { key: pems.private, cert: pems.cert, hosts, expires: Date.now() + (days - 1) * 864e5 };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(saved));
  return saved;
}
