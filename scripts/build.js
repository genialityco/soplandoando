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

// MAX_PLAYERS: barcos por sala. Sin la variable queda el de public/pantalla/ajustes.js.
// El tope de 30 lo pone el servidor, que solo acepta 32 colores (src/juego.js).
const maxPlayers = process.env.MAX_PLAYERS?.trim();
if (maxPlayers) {
  const n = Number(maxPlayers);
  if (!Number.isInteger(n) || n < 1 || n > 30) {
    console.error(`MAX_PLAYERS debe ser un número entero del 1 al 30, y es "${maxPlayers}".`);
    process.exit(1);
  }
  const file = 'dist/pantalla/ajustes.js';
  const source = fs.readFileSync(file, 'utf8');
  const line = /export const MAX_PLAYERS = \d+;/;
  if (!line.test(source)) throw new Error(`No encontré MAX_PLAYERS en ${file}`);
  fs.writeFileSync(file, source.replace(line, `export const MAX_PLAYERS = ${n};`));
  console.log(`Máximo de jugadores: ${n}`);
}
console.log('dist/ listo');
