// Caídas: perder el piso, caer y destruirse sólo al tocar lo que hay abajo;
// los saltos y caminos de los atajos; volver a la pista.

import Tracks from '../../shared/tracks.js';
import { CAR_R, ROAD, WALL, angNorm, clamp, elevAt, ev, hazardAt, pointAt, r1, vibrate } from './base.js';
import { tickTimers } from './fisica.js';
import { eliminate } from './golpes.js';
import { wallFx } from './pista.js';
import { AIR_CURVA, AIR_GIRO } from './vuelo.js';

// ---- caídas: UNA regla (ver Tracks.letalAt). Lo que detecta un borde, un hueco
// o un corte sólo llama a sinPiso: el auto pierde el piso y cae con física. Se
// destruye recién al TOCAR lo que hay abajo (agua, lava, barro, el fondo, el
// terreno); si abajo hay una calle, aterriza y sigue.
// why: el motivo si abajo no hay nada que diga otro (se estrella contra el terreno)
export function sinPiso(g, W, c, why) {
  if (!c.alive || c.cae > 0) return;
  c.cae = 1e-3; c.caeWhy = why || 'vacio'; c.caeZ = c.z || 0;
  c.caeA0 = W.map.alt ? W.map.alt[c.seg] : 0;   // (la altura absoluta es caeA0 + z: z ya trae el tablero)
  c.turbo = 0; c.air = 0; c.airBal = false; c.spin = 0;
  c.av = (Math.random() < 0.5 ? -1 : 1) * (1.5 + Math.random() * 2);
  ev(g, { e: 'sfx', s: 'fall' });
  vibrate(g, c.p, 80);
}
// lo que hay abajo del auto que cae: { h (absoluta, o null sin fondo), k, why }
function abajoDe(W, c) {
  const T = W.map;
  const L = W.arena ? null : Tracks.letalAt(T, c.x, c.y, c.seg);
  if (L && L.h != null) return L;
  // sin nada letal declarado: el terreno (con relieve) o, en el llano, el piso
  if (!L && T.relieve) return { h: Tracks.mundoAlto(T, c.x, c.y), k: 0, why: c.caeWhy };
  if (!L && !W.arena) return { h: c.caeA0 - 6, k: 0, why: c.caeWhy };
  return { h: null, k: 0, why: (L && L.why) || c.caeWhy };
}
// tocó lo que había abajo: el chapuzón (o el golpe) y afuera
function tocoFondo(g, W, c, L) {
  c.cae = 0; c.caeAt = null;
  ev(g, { e: 'splash', x: r1(c.x), y: r1(c.y), k: L.k || 0, c: c.color });
  c.vx = c.vy = c.av = 0; c.air = 0; c.airBal = false;
  eliminate(g, W, c, L.why || c.caeWhy || 'vacio');
  if (c.alive) rescue(W, c);     // el último nunca muere: lo sacamos de ahí
}
// Cayendo al precipicio: sin control, sigue de largo y baja cada vez más rápido
const CAE_T = 1.3, CAE_G = 1300;
// ¿Hay una calle (otro tramo de la vuelta) debajo, a la altura a la que va cayendo?
// Devuelve la muestra donde aterriza, o -1.
// (en el salto de un atajo vale cualquier calle lejos —en la vuelta— de la que saltó)
function calleAbajo(T, c, Hantes, H, desde) {
  if (!T.alt && desde == null) return -1;
  let best = -1, bh = -Infinity;
  const R = desde == null ? ROAD + 10 : WALL, R2 = R * R;
  for (let i = 0; i < T.N; i++) {
    const dx = T.xs[i] - c.x, dy = T.ys[i] - c.y;
    if (dx * dx + dy * dy > R2) continue;
    const a = (T.alt ? T.alt[i] : 0) + elevAt(T, T.cum[i]);
    if (desde == null) { if (a > c.caeA0 - 30) continue; }      // (no es la calle de la que se tiró)
    else { let d = Math.abs(T.cum[i] - desde); if (d > T.L / 2) d = T.L - d; if (d < 700) continue; }
    if (Hantes >= a - 2 && H <= a + 6 && a > bh) { bh = a; best = i; }
  }
  return best;
}

// ---- atajos (ver buildAtajos en tracks.js)
// Sale volando del labio de la rampa: un tiro de verdad, con algo de control en el
// aire. Cae en otra parte de la vuelta o, si no llega, al vacío.
export function saltoAtajo(g, W, c, f) {
  c.cae = 1e-3; c.caeWhy = 'vacio'; c.caeZ = c.z || Tracks.ATAJO_RAMPA;
  c.caeA0 = f.hi; c.caeAt = f;
  c.air = 0; c.airBal = false; c.spin = 0; c.av *= 0.3;
  ev(g, { e: 'sfx', s: 'jump' });
  ev(g, { e: 'jump', x: r1(c.x), y: r1(c.y) });
  vibrate(g, c.p, 60);
}
// Aterriza en la calle i: queda mirando para donde sigue la calle (derrapando si
// venía cruzado: cuanto más cruzado, más velocidad pierde)
function aterrizarEn(g, W, c, i, keep) {
  const T = W.map;
  let ds = T.cum[i] - c.s; if (ds > T.L / 2) ds -= T.L; else if (ds < -T.L / 2) ds += T.L;
  c.prog += ds; c.s = T.cum[i]; c.seg = i;
  const sp = Math.hypot(c.vx, c.vy), dot = sp > 1 ? (c.vx * T.tx[i] + c.vy * T.ty[i]) / sp : 1;
  const v = sp * keep * (0.55 + 0.45 * Math.max(0, dot));
  c.vx = T.tx[i] * v; c.vy = T.ty[i] * v;
  const giro = angNorm(Math.atan2(T.ty[i], T.tx[i]) - c.a);
  c.a = angNorm(c.a + giro * 0.65); c.av = giro * 2.2;           // (el resto lo endereza derrapando)
  if (dot < 0.6) c.drift = Math.max(c.drift || 0, 0.6);
  c.cae = 0; c.caeWhy = null; c.caeAt = null; c.z = 0; c.air = 0; c.airBal = false;
  c.invuln = Math.max(c.invuln, 0.5);
  c.atjHasta = W.time + 1.5;          // (que la cámara llegue antes de que cuente estar afuera)
  ev(g, { e: 'land', x: r1(c.x), y: r1(c.y) });
  ev(g, { e: 'sfx', s: 'land' });
  vibrate(g, c.p, 60);
}
// El camino de tierra: mientras va por ahí, la calle no lo sujeta; lo sujetan los
// bordes del camino. pu: por qué punta entró (0 la del despegue, 1 la otra)
export function entrarCamino(c, f, pu) { c.atj = f; c.atjPu = pu; c.z = 0; }
export function stepCamino(g, W, c) {
  const f = c.atj, T = W.map;
  const dx = f.px - f.lx, dy = f.py - f.ly, D = f.D, ux = dx / D, uy = dy / D;
  const rx = c.x - f.lx, ry = c.y - f.ly;
  const u = rx * ux + ry * uy, w = -rx * uy + ry * ux;
  c.surf = 0.82; c.surfMax = 0.84; c.offroad = false; c.z = 0;
  // los bordes del camino
  const lim = Tracks.CAMINO_W - CAR_R * 0.8;
  if (Math.abs(w) > lim && u > 0 && u < D) {
    const sg = Math.sign(w), nx = -uy * sg, ny = ux * sg;
    c.x -= nx * (Math.abs(w) - lim); c.y -= ny * (Math.abs(w) - lim);
    const vn = c.vx * nx + c.vy * ny;
    if (vn > 0) { c.vx -= nx * vn * 1.35; c.vy -= ny * vn * 1.35; c.vx *= 0.97; c.vy *= 0.97; wallFx(g, c, c.x + nx * CAR_R, c.y + ny * CAR_R, vn); }
  }
  // llegó a una punta: vuelve a la calle de ese lado
  if (u < -4 || u > D + 4) {
    const fin = u > D ? f.j : f.i;
    c.atj = null; c.atjHasta = W.time + 1.5;
    let ds = T.cum[fin] - c.s; if (ds > T.L / 2) ds -= T.L; else if (ds < -T.L / 2) ds += T.L;
    c.prog += ds; c.s = T.cum[fin]; c.seg = fin;
    ev(g, { e: 'sfx', s: 'land' });
  }
}

export function stepCaida(g, W, c, dt) {
  if (c.caeAt) return stepSaltoAtajo(g, W, c, dt);
  c.cae += dt;
  c.x += c.vx * dt; c.y += c.vy * dt;
  c.vx *= Math.exp(-0.6 * dt); c.vy *= Math.exp(-0.6 * dt);
  c.a = angNorm(c.a + c.av * dt);
  const zAntes = c.z;
  c.z = c.caeZ - 0.5 * CAE_G * c.cae * c.cae;
  c.steer = 0; c.offroad = c.skid = c.brake = false; c.drift = 0;
  // cayó sobre una calle de más abajo: aterriza ahí y sigue
  const T = W.map, i = c.caeA0 != null ? calleAbajo(T, c, c.caeA0 + zAntes, c.caeA0 + c.z) : -1;
  if (i >= 0) {
    let ds = T.cum[i] - c.s; if (ds > T.L / 2) ds -= T.L; else if (ds < -T.L / 2) ds += T.L;
    c.prog += ds; c.s = T.cum[i]; c.seg = i;
    c.cae = 0; c.caeWhy = null; c.z = 0; c.air = 0; c.airBal = false;
    c.vx *= 0.6; c.vy *= 0.6; c.av *= 0.3; c.invuln = Math.max(c.invuln, 0.4);
    ev(g, { e: 'land', x: r1(c.x), y: r1(c.y) });
    ev(g, { e: 'sfx', s: 'land' });
    vibrate(g, c.p, 60);
    return;
  }
  // ¿ya tocó lo que hay abajo? (sin fondo: cae un rato y se pierde)
  const L = abajoDe(W, c);
  if (L.h != null ? c.caeA0 + c.z > L.h : c.cae < CAE_T) return;
  if (L.h != null) c.z = L.h - c.caeA0;
  tocoFondo(g, W, c, L);
}

// En el aire del salto: parábola con la gravedad del atajo y el volante gira la
// trayectoria (como en cualquier vuelo); el freno corta algo de envión
function stepSaltoAtajo(g, W, c, dt) {
  const f = c.caeAt, T = W.map;
  c.cae += dt;
  const inp = c.p.input || {};
  let dirIn = (inp.r ? 1 : 0) - (inp.l ? 1 : 0);
  if (c.inv > 0) dirIn = -dirIn;
  if (inp.l && inp.r) dirIn = 0;
  if (dirIn) {
    c.av += (dirIn * AIR_GIRO - c.av) * Math.min(1, dt * 4);
    const rot = dirIn * AIR_CURVA * 1.3 * dt, co = Math.cos(rot), si = Math.sin(rot);
    const vx = c.vx * co - c.vy * si; c.vy = c.vx * si + c.vy * co; c.vx = vx;
  } else c.av *= Math.exp(-1.6 * dt);
  if (inp.b && !(inp.l && inp.r)) { c.vx *= Math.exp(-0.5 * dt); c.vy *= Math.exp(-0.5 * dt); }
  c.x += c.vx * dt; c.y += c.vy * dt;
  c.a = angNorm(c.a + c.av * dt);
  c.steer += clamp(dirIn * 0.6 - c.steer, -dt * 6, dt * 6);
  c.offroad = c.skid = c.brake = false; c.drift = 0;
  const zAntes = c.z;
  c.z = c.caeZ + f.vz * c.cae - 0.5 * Tracks.ATAJO_G * c.cae * c.cae;
  tickTimers(g, c, dt);
  const i = calleAbajo(T, c, c.caeA0 + zAntes, c.caeA0 + c.z, T.cum[f.i]);
  if (i >= 0) { aterrizarEn(g, W, c, i, 0.92); return; }
  // no llegó (o se pasó): se destruye recién al tocar lo que hay abajo
  const L = abajoDe(W, c);
  if ((L.h != null ? c.caeA0 + c.z > L.h : true) && c.cae < 6) return;
  tocoFondo(g, W, c, L);
}

// Lo deja de nuevo en la pista, pasado el obstáculo.
function rescue(W, c) {
  const T = W.map;
  let s = c.s;
  for (let k = 0; k < 24; k++) { s += 80; if (!hazardAt(T, s, 0)) break; }
  const pt = pointAt(T, s);
  c.atj = null; c.caeAt = null;
  c.x = pt.x; c.y = pt.y; c.a = Math.atan2(pt.uy, pt.ux);
  c.vx = 0; c.vy = 0; c.av = 0; c.spin = 0; c.invuln = 1.2;
  // (no se busca la muestra más cercana: en un cruce podría ser la del otro piso)
  c.seg = pt.seg; c.s = ((s % T.L) + T.L) % T.L;
  c.z = elevAt(T, c.s);
}
