// Lo distinto de cada pista: lluvia, viento, escarcha, erupción.

import { ROAD, clamp, elevAt, ev, hazardAt, pointAt, rand, trackWalls } from './base.js';

// ------------------------------------------------------------------ lo de cada pista
// (las rondas duran entre 20 y 50 segundos: todo tiene que pasar rápido)
// Están presentes toda la carrera, con picos: un aguacero, una ráfaga fuerte.
const RAIN_BASE = 0.55, RAIN_EVERY = 18, RAIN_LEN = 7;        // llovizna siempre, aguacero 7 s de cada 18
const WIND_BASE = 190, WIND_GUST = 540, GUST_EVERY = 9, GUST_LEN = 3;   // viento siempre, ráfaga 3 s de cada 9
const FROST_START = 0.3, FROST_LEN = 35;  // arranca un poco congelada y en 35 s está todo hielo
const BOMB_EVERY = 2.3, BOMB_WARN = 1.4, BOMB_R = 80;
export function trackTrait(g, W, dt) {
  const t = W.time - W.raceStart;
  if (W.trait === 'lluvia') {
    const aguacero = t > 4 && (t - 4) % RAIN_EVERY < RAIN_LEN;
    const quiere = aguacero ? 1 : RAIN_BASE;
    if (aguacero && W.rain <= RAIN_BASE + 0.01) { ev(g, { e: 'toast', text: '⛈️ ¡Aguacero! La calle es una pista de jabón', c: '#9fd0ff' }); ev(g, { e: 'sfx', s: 'rain' }); }
    W.rain += clamp(quiere - W.rain, -dt * 0.5, dt * 0.8);   // la lluvia sube y baja de a poco
  } else if (W.trait === 'viento') {
    // el viento sopla siempre, girando despacio; cada tanto una ráfaga fuerte
    const racha = t > 3 && (t - 3) % GUST_EVERY < GUST_LEN;
    const a = W.windA + 0.9 * Math.sin(t / 7);
    const fuerza = racha ? WIND_GUST : WIND_BASE;
    W.windF += clamp(fuerza - W.windF, -dt * 500, dt * 900);
    if (racha && !W.racha) { ev(g, { e: 'toast', text: '🌬️ ¡Ráfaga!', c: '#f2d29a' }); ev(g, { e: 'sfx', s: 'gust' }); }
    W.racha = racha;
    W.wind = { x: Math.cos(a) * W.windF, y: Math.sin(a) * W.windF, a, k: W.windF / WIND_GUST };
  } else if (W.trait === 'escarcha') {
    const antes = W.frost;
    W.frost = clamp(FROST_START + (1 - FROST_START) * t / FROST_LEN, 0, 1);
    if (antes < 0.5 && W.frost >= 0.5) ev(g, { e: 'toast', text: '❄️ La calle se está congelando', c: '#cfe8ff' });
    if (antes < 1 && W.frost >= 1) ev(g, { e: 'toast', text: '❄️ Todo congelado', c: '#cfe8ff' });
  } else if (W.trait === 'volcan') {
    if (t > 2 && W.time >= W.nextEv) {
      W.nextEv = W.time + BOMB_EVERY * rand(0.7, 1.2);
      // cae cerca de alguien, un poco adelante de por donde va
      const vivos = W.cars.filter((c) => c.alive);
      const c = vivos[Math.floor(Math.random() * vivos.length)];
      if (c) {
        // siempre sobre la calle: un poco más adelante por la pista (no en línea
        // recta, que en las curvas cae afuera) y a un costado al azar
        const T = W.map, sp = Math.hypot(c.vx, c.vy);
        // probar lugares hasta encontrar piso de verdad: ni el abismo al costado
        // del puente, ni el río de lava, ni la isla de la fundición
        for (let k = 0; k < 12; k++) {
          const s = c.s + sp * rand(0.8, 1.3) + k * 40;
          const [wl, wr] = trackWalls(T, s);
          const lat = rand(-Math.min(ROAD, wl - 40), Math.min(ROAD, wr - 40));
          if (hazardAt(T, s, lat)) continue;
          const p = pointAt(T, s);
          W.bombs.push({ id: ++g.oid, x: p.x + p.nx * lat, y: p.y + p.ny * lat, t: BOMB_WARN, r: BOMB_R, z: elevAt(T, s) });
          break;
        }
        ev(g, { e: 'sfx', s: 'erupt' });
      }
    }
  }
}
