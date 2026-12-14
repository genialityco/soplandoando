// Servidor en producción (Netlify Server). Los archivos estáticos los entrega
// la CDN desde dist/; aquí solo llegan /api y /socket.io.
// Se exporta sin llamar a listen(): de eso se encarga Netlify.
import { createServer } from 'node:http';
import { createApi, createRealtime } from '../../src/juego.js';

const server = createServer(createApi());
createRealtime(server);

export default server;
