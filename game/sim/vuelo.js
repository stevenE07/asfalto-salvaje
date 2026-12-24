// En el aire: rampas, el levadizo, las crestas de las lomas y los saltitos.

import { JUMP_H, LEV_ANG, RAMP_H, angNorm, clamp, ev, levadizoAt, r1, spanAt, vibrate } from './base.js';
import { tickTimers } from './fisica.js';
import Tracks from '../../shared/tracks.js';

// El vuelo de verdad (rampas, el levadizo): sale con una velocidad para arriba,
// la gravedad (baja) lo va frenando y aterriza cuando toca el piso que tiene abajo.
const AIR_G = Tracks.AIR_G;          // la gravedad en el aire (la misma con la que la pista mide sus saltos)
export const RAMP_KICK = Tracks.RAMP_KICK;   // sale con la inclinación del labio de la rampa
export function lanzar(g, c, z0, vz, f) {
  c.airBal = true; c.air = 99; c.airTot = 99; c.z = z0; c.vz = vz; c.airF = f || null;
  c.spin = 0; c.zBase = 0;
  ev(g, { e: 'sfx', s: 'jump' });
  ev(g, { e: 'jump', x: r1(c.x), y: r1(c.y) });
  vibrate(g, c.p, 50);
}
// la altura del piso debajo del que vuela (la bajada del otro lado, las hojas)
function sueloVuelo(g, c) {
  const W = g.world, T = W && W.map, f = c.airF;
  if (!T || !f) return 0;
  if (f.t === 'water' && f.land) { const d = spanAt(T, c.s, f.land); if (d >= 0) return RAMP_H * Math.pow(1 - d / f.land.len, 1.3); }
  if (f.t === 'levadizo') {
    const d = spanAt(T, c.s, f);
    if (d >= 0) {
      const lv = levadizoAt(f, W.time - W.raceStart), tg = Math.tan(lv.a * LEV_ANG);
      if (d < lv.tip) return d * tg;
      if (f.len - d < lv.tip) return (f.len - d) * tg;
    }
  }
  return 0;
}

// Mientras vuela no hay gomas: conserva la velocidad y describe una parábola.
export function stepAir(g, c, dt) {
  if (!c.airBal) c.air -= dt;
  // un poco de control en el aire: el volante gira el auto (y lleva de a poco la
  // trayectoria para ese lado) y el freno corta algo de envión
  const inp = c.p.input || {};
  let dirIn = (inp.r ? 1 : 0) - (inp.l ? 1 : 0);
  if (c.inv > 0) dirIn = -dirIn;
  if (inp.l && inp.r) dirIn = 0;
  if (dirIn) {
    c.av += (dirIn * AIR_GIRO - c.av) * Math.min(1, dt * 4);
    const rot = dirIn * AIR_CURVA * dt, co = Math.cos(rot), si = Math.sin(rot);
    const vx = c.vx * co - c.vy * si; c.vy = c.vx * si + c.vy * co; c.vx = vx;
  } else c.av *= Math.exp(-1.6 * dt);
  if (inp.b && !(inp.l && inp.r)) { c.vx *= Math.exp(-0.35 * dt); c.vy *= Math.exp(-0.35 * dt); }
  c.x += c.vx * dt; c.y += c.vy * dt;
  c.a = angNorm(c.a + c.av * dt);
  c.steer += clamp(dirIn * 0.6 - c.steer, -dt * 6, dt * 6);
  c.hold = 0; c.steerDir = 0; c.drift = Math.max(0, c.drift - dt * 2);
  c.turbo = Math.max(0, c.turbo - dt);
  c.offroad = false; c.skid = false; c.brake = false;
  let piso = 0;
  if (c.airBal) {
    c.vz -= AIR_G * dt; c.z += c.vz * dt;
    piso = sueloVuelo(g, c);
    if (c.vz < 0 && c.z <= piso) c.air = 0;
  } else {
    const t = clamp(1 - c.air / (c.airTot || 1), 0, 1);
    // (si despegó desde arriba de algo, esa altura se va perdiendo en el vuelo)
    c.z = (c.zBase || 0) * (1 - t) + 4 * (c.jumpH || JUMP_H) * t * (1 - t);
  }
  if (c.air <= 0) {
    c.air = 0; c.z = piso; c.zBase = 0; c.av *= 0.5; c.airBal = false; c.vz = 0;
    ev(g, { e: 'land', x: r1(c.x), y: r1(c.y) });
    vibrate(g, c.p, 30);
  }
  tickTimers(g, c, dt);
}

// La cresta de una loma del camino: pasada muy rápido, el piso "se va" y el auto
// vuela un poco (más rápido / más cerrada la cresta, más lejos).
// v² · curvatura tiene que pasar de CRESTA_G: a fondo, sólo en las lomas filosas.
export const CRESTA_G = 150;
export function volarCresta(g, c, ex) {
  c.airTot = clamp((0.28 + ex * 0.0035) * AIR_LARGO, 0.3, 1.05);
  c.air = c.airTot;
  c.jumpH = clamp(16 + ex * 0.2, 16, 80);
  c.z = 1; c.spin = 0; c.airBal = false; c.crestaT = c.airTot + 0.8;     // (que no vuelva a despegar al caer en la misma loma)
  ev(g, { e: 'sfx', s: ex > 60 ? 'jump' : 'hop' });
  if (ex > 60) ev(g, { e: 'jump', x: r1(c.x), y: r1(c.y) });
  vibrate(g, c.p, 40);
}

export const LOMA_H = 52;
// Menos gravedad: el mismo salto dura más (y llega más lejos) sin subir tanto más.
const AIR_LARGO = 1.4;     // cuánto más dura cada vuelo
export const AIR_GIRO = 2.6;      // lo que gira el auto en el aire con el volante a fondo (rad/s)
export const AIR_CURVA = 0.45;    // lo que se tuerce la trayectoria (rad/s)
export function launch(g, c, speed, largo, alto, tmin) {
  c.airTot = clamp(((largo + 110) / speed) * AIR_LARGO, tmin || 0.55, 1.9);
  if (tmin) c.airTot = Math.min(c.airTot, 0.62);   // la loma es un saltito, no un vuelo
  c.air = c.airTot;
  c.jumpH = (alto || JUMP_H) * (tmin ? 1 : 1.2);
  c.z = 1; c.spin = 0; c.zBase = 0; c.airBal = false;
  if (tmin) { ev(g, { e: 'sfx', s: 'hop' }); return; }   // la loma: un saltito, sin tanto ruido
  ev(g, { e: 'sfx', s: 'jump' });
  ev(g, { e: 'jump', x: r1(c.x), y: r1(c.y) });
  vibrate(g, c.p, 50);
}
