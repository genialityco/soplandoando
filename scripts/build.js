// Reúne en dist/ las páginas y las librerías que usa el navegador.
import fs from 'node:fs';

const modules = 'node_modules';
fs.rmSync('dist', { recursive: true, force: true });
fs.cpSync('public', 'dist', { recursive: true });
for (const [from, to] of [
  ['three/build/three.module.js', 'three/three.module.js'],
  ['three/build/three.core.js', 'three/three.core.js'],
  ['three/examples/jsm/utils/BufferGeometryUtils.js', 'three/BufferGeometryUtils.js'],
  ['socket.io/client-dist/socket.io.min.js', 'socket.io.min.js'],
  ['@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2', 'bricolage.woff2'],
]) fs.cpSync(`${modules}/${from}`, `dist/vendor/${to}`);
console.log('dist/ listo');
