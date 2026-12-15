// Mapa pequeño del circuito. Lo usan la pantalla grande y los celulares.
const MARGIN = 13;

export function createMap(canvas, circuit) {
  const c = canvas.getContext('2d');
  const xs = circuit.points.map((p) => p.x), zs = circuit.points.map((p) => p.z);
  const left = Math.min(...xs) - MARGIN, top = Math.min(...zs) - MARGIN;
  const width = Math.max(...xs) + MARGIN - left, height = Math.max(...zs) + MARGIN - top;
  let scale = 1;

  return {
    ratio: width / height,

    // Ancho y alto en píxeles de la página.
    resize(w) {
      const h = w / this.ratio;
      Object.assign(canvas.style, { width: `${w}px`, height: `${h}px` });
      canvas.width = Math.round(w * devicePixelRatio);
      canvas.height = Math.round(h * devicePixelRatio);
      scale = canvas.width / width;
    },

    // El último barco de la lista queda encima; `me` se dibuja destacado.
    draw(boats, me = null) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.clearRect(0, 0, canvas.width, canvas.height);
      c.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);
      c.beginPath();
      for (const p of circuit.points) c.lineTo(p.x, p.z);
      c.closePath();
      c.lineJoin = 'round';
      c.lineWidth = 8;
      c.strokeStyle = '#3d7f88';
      c.stroke();
      const a = circuit.at(0, -6.5), b = circuit.at(0, 6.5);
      c.beginPath();
      c.moveTo(a.x, a.z);
      c.lineTo(b.x, b.z);
      c.lineWidth = 2;
      c.strokeStyle = '#fff1dc';
      c.stroke();
      for (const boat of boats) {
        c.beginPath();
        c.arc(boat.x, boat.z, boat === me ? 5.4 : 3.6, 0, 7);
        c.fillStyle = boat.color;
        c.fill();
        c.lineWidth = boat === me ? 1.8 : 1;
        c.stroke();
      }
    },
  };
}
