// Timón: convierte la inclinación del celular en giro, de -1 (izquierda) a 1.
//
// Se mide cuánto baja el lado derecho del celular respecto al izquierdo usando
// la dirección de la gravedad. Así funciona igual con el celular tumbado, en
// diagonal o de pie como un volante, que es como varía al soplar.

const FULL_TILT = 30; // grados para girar al máximo
const DEAD_ZONE = 3;
const toRad = Math.PI / 180;

export function tiltDegrees(beta, gamma) {
  return Math.asin(Math.max(-1, Math.min(1, Math.cos(beta * toRad) * Math.sin(gamma * toRad)))) / toRad;
}

export function steerFromTilt(degrees) {
  const size = Math.max(0, Math.abs(degrees) - DEAD_ZONE) / (FULL_TILT - DEAD_ZONE);
  return Math.sign(degrees) * Math.min(1, size);
}

export class Helm {
  constructor() {
    this.available = false;
    this.tilt = 0;
    this.posture = 0; // inclinación media del último par de segundos
    this.neutral = 0;
    this.pressed = 0; // botones de repuesto: -1, 0 o 1
    this.smooth = 0;
  }

  // Debe llamarse dentro de un toque: iOS pide permiso para usar el sensor.
  async enable() {
    if (!window.DeviceOrientationEvent) return false;
    try {
      if (DeviceOrientationEvent.requestPermission && await DeviceOrientationEvent.requestPermission() !== 'granted') return false;
    } catch {
      return false;
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(this.available), 1200); // hay navegadores que no avisan si no hay sensor
      window.addEventListener('deviceorientation', (e) => {
        if (e.beta === null || e.gamma === null) return;
        this.tilt = tiltDegrees(e.beta, e.gamma);
        if (!this.available) { this.available = true; clearTimeout(timer); resolve(true); }
      });
    });
  }

  // Toma la postura actual como "recto". En la salida el margen es pequeño: si
  // alguien ya está girando, no debe perder el giro hacia ese lado.
  center(limit = 20) { this.neutral = Math.max(-limit, Math.min(limit, this.posture)); }

  read(dt) {
    this.posture += (this.tilt - this.posture) * (1 - Math.exp(-dt / 0.8));
    const target = this.pressed || (this.available ? steerFromTilt(this.tilt - this.neutral) : 0);
    this.smooth += (target - this.smooth) * (1 - Math.exp(-dt / 0.06));
    return Math.abs(this.smooth) < 0.01 ? 0 : this.smooth;
  }
}
