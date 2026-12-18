# Regata a soplidos

Carrera de barcos en una pantalla grande. Cada persona escanea el QR con su celular, sopla para avanzar e inclina el celular para girar.

1. En la pantalla se elige el número de jugadores (1 a 10, o el máximo que fije `MAX_PLAYERS`) y las vueltas (1 a 3), y se crea la sala.
2. Cada celular entra con su nombre y navega libre por la bahía, soplando y girando de verdad, mientras llegan los demás.
3. Da la salida la pantalla o el primer jugador que entró, desde su celular. En ese momento cada barco pasa a su puesto en la línea de salida.
4. En carrera la pantalla se divide: una cámara por barco. Las boyas frenan, no eliminan, y si un barco queda trabado o al revés se endereza solo.
5. Cuando llega el primero, los demás tienen 25 segundos para terminar.

## Arrancar

```
npm install
npm start
```

1. En el PC de la pantalla, abre http://localhost:3000
2. Si Windows pregunta por el firewall, permite el acceso a Node en la red.
3. Con el celular en la **misma red**, escanea el QR.
4. El celular avisará de que el certificado no es de confianza (es propio, para la red local). Entra en las opciones avanzadas y continúa.

Para probar sin celular: espacio sopla (y en la sala añade un barco), las flechas giran, Intro da la salida y Escape vuelve a la sala. Con `&bots=3` al final de la dirección de la pantalla compiten barcos automáticos (ocupan sitio en la sala).

## Calibrar el soplido y elegir color

La primera vez que un celular entra en la sala, pide un segundo de silencio y un soplido normal, y con eso ajusta la sensibilidad a esa persona. El celular lo recuerda; si lo usa otra persona, el botón "Calibrar soplido" lo repite.

El color se elige en el celular mientras se está en la sala. No se repite: los que ya lleva otro barco salen apagados.

## Sonido

La pantalla reproduce olas en bucle y golondrinas que pasan cada pocos segundos. El navegador no deja sonar nada hasta el primer clic o tecla en la página; el botón de arriba a la derecha (o la tecla M) lo apaga y lo enciende.

Las olas se emparejan al cargarlas y bajan de volumen en carrera, para que los celulares no las confundan con un soplido. Aun así, conviene que el parlante no quede pegado a los jugadores.

Olas: `olas-del-mar` de mesacbertrand. Las golondrinas se generan por código.

## Publicar en Netlify

Las páginas van a la CDN y el tiempo real (Socket.IO) corre en Netlify Server (`netlify/server/index.mjs`).

```
npx netlify-cli login
npx netlify-cli deploy --prod
```

- Cada pantalla abierta tiene su propia sala, que viaja en el QR. Para usar siempre el mismo QR, fija la sala en la dirección: `/pantalla/?sala=BARCO1&jugadores=4&vueltas=1`.
- Las salas viven en memoria, por eso `netlify.toml` limita el servidor a una instancia.
- Mientras haya una pantalla o un celular abierto, el servidor sigue encendido y consume créditos. Cierra la pantalla al terminar.

Para probar el entorno de Netlify en local: `npx netlify-cli dev`.

Si usas el servidor local con un túnel o dominio propio, indica la dirección con `PUBLIC_URL`.

Otras variables: `LAN_IP` (si el PC tiene varias redes), `HTTP_PORT`, `HTTPS_PORT`.

`MAX_PLAYERS` fija cuántos barcos caben en una sala (de 1 a 30; por defecto 10). Se aplica al construir `dist/`, así que en local basta con definirla antes de `npm start` (en PowerShell: `$env:MAX_PLAYERS=12; npm start`), y en Netlify se define en las variables de entorno del sitio y se vuelve a publicar. Con muchos barcos la pantalla dividida se llena de vistas pequeñas y cuesta más dibujarla.

## Qué ajustar

| Qué | Dónde |
|---|---|
| Umbrales y calibración del soplido | `CONFIG` en `public/soplar/detector.js` |
| Empuje, freno, giro y tiempos de carrera | `RULES` en `public/pantalla/carrera.js` |
| Forma y ancho del circuito | `SHAPE` y `Circuit` en `public/pantalla/carrera.js` |
| Dibujo del celular (barco, viento, pista) | `public/soplar/escena.js` |
| Grados de inclinación para girar | `public/soplar/timon.js` |
| Volumen de las olas y golondrinas | `public/pantalla/sonido.js` |
| Tamaño de la bahía | `bayRadius` en `RULES`, `public/pantalla/carrera.js` |
| Olas | `WAVES` en `public/pantalla/mar.js` |
| Barco (o cambiarlo por un GLB) | `public/pantalla/barco.js` |

`npm test` prueba el detector de soplido, el timón, las reglas de la carrera, el sonido y las salas.
