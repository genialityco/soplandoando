# Sopla el barco

La pantalla grande muestra un barco 3D. Cada persona escanea el QR con su celular, sopla al micrófono y el barco avanza.

## Arrancar

```
npm install
npm start
```

1. En el PC de la pantalla, abre http://localhost:3000
2. Si Windows pregunta por el firewall, permite el acceso a Node en la red.
3. Con el celular en la **misma red**, escanea el QR.
4. El celular avisará de que el certificado no es de confianza (es propio, para la red local). Entra en las opciones avanzadas y continúa.

Sin celular: en la pantalla, mantén pulsada la barra espaciadora.

## Publicar en Netlify

Las páginas van a la CDN y el tiempo real (Socket.IO) corre en Netlify Server (`netlify/server/index.mjs`).

```
npx netlify-cli login
npx netlify-cli deploy --prod
```

- Cada pantalla abierta tiene su propia sala, que viaja en el QR. Para usar siempre el mismo QR, fija la sala en la dirección: `/pantalla/?sala=BARCO1`.
- Las salas viven en memoria, por eso `netlify.toml` limita el servidor a una instancia.
- Mientras haya una pantalla o un celular abierto, el servidor sigue encendido y consume créditos. Cierra la pantalla al terminar.

Para probar el entorno de Netlify en local: `npx netlify-cli dev`.

Si usas el servidor local con un túnel o dominio propio, indica la dirección con `PUBLIC_URL`.

Otras variables: `LAN_IP` (si el PC tiene varias redes), `HTTP_PORT`, `HTTPS_PORT`.

## Qué ajustar

| Qué | Dónde |
|---|---|
| Sensibilidad y umbrales del soplido | `CONFIG` en `public/soplar/detector.js` |
| Empuje, freno e inercia del barco | `simulate` en `public/pantalla/pantalla.js` |
| Olas | `WAVES` en `public/pantalla/mar.js` |
| Barco (o cambiarlo por un GLB) | `public/pantalla/barco.js` |

`npm test` prueba el detector con soplidos, voz, golpes y ruido sintéticos.
