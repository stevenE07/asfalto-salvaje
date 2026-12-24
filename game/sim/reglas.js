// La cámara que sigue al recorrido y la regla de eliminación del círculo.

import { VIEW_R, WALL, clamp, ev, pointAt, r1, vibrate } from './base.js';
import { damage, eliminate } from './golpes.js';
import { finishByScore } from './juegos.js';
import { AR_SD_LEN, AR_SD_START, KO_SD_LEN, KO_SD_MIN, KO_SD_START } from './mundo.js';

export function updateCamera(W, dt, live) {
  let leader = null, second = null;
  // (el que va por un atajo —en el aire o por el camino de tierra— no arrastra el
  // círculo: si es el único, igual se lo sigue)
  const enAtajo = (c) => c.atj || c.caeAt;
  for (const pasada of [0, 1]) {
    for (const c of W.cars) {
      if (!c.alive || c.cae > 0 || (pasada === 0 && enAtajo(c))) continue;
      if (!leader || c.prog > leader.prog) { second = leader; leader = c; }
      else if (!second || c.prog > second.prog) second = c;
    }
    if (leader) break;
  }
  if (!leader) return;
  W.leader = leader;
  W.lead2 = second ? leader.prog - second.prog : 0;
  const look = 0.28 * W.shrink;
  let tx = leader.x + leader.vx * look, ty = leader.y + leader.vy * look;
  if (!W.arena && W.map && W.map.cum && !enAtajo(leader)) {
    // el círculo sigue el recorrido, no al auto: va por el medio de la pista, a la
    // altura del que va primero (y un poco adelante, según lo rápido que va). Así,
    // en un desvío o en un lugar ancho, no se lleva puesto al que va por el otro lado
    const T = W.map, p = pointAt(T, leader.s);
    const vAl = Math.max(0, leader.vx * p.ux + leader.vy * p.uy);
    const q = pointAt(T, leader.s + vAl * look);
    tx = q.x; ty = q.y;
  }
  const k = live ? Math.min(1, dt * 5) : Math.min(1, dt * 3);
  W.cam.x += (tx - W.cam.x) * k; W.cam.y += (ty - W.cam.y) * k;
}

// qué tan lejos del círculo está un auto, medido sobre el recorrido: su lugar en
// la pista con el costado recortado a la calle común. En un desvío, en una plaza
// ancha o en la otra rama de una isla cuenta como si fuera por la calle de siempre.
function distRecorrido(W, c) {
  const T = W.map;
  if (!T || !T.cum || c.s == null) return Math.hypot(c.x - W.cam.x, c.y - W.cam.y);
  const p = pointAt(T, c.s), lat = clamp((c.x - p.x) * p.nx + (c.y - p.y) * p.ny, -WALL, WALL);
  return Math.hypot(p.x + p.nx * lat - W.cam.x, p.y + p.ny * lat - W.cam.y);
}
export function rules(g, W, dt) {
  const t = W.time - W.raceStart;
  // los minijuegos con tiempo terminan cuando se acaba el reloj
  if (W.dur) {
    if (t >= W.dur && !W.ending) finishByScore(g, W);
    return;
  }
  if (W.game === 'sumo' || W.game === 'papa' || W.game === 'refugio') {
    const alive = W.cars.filter((c) => c.alive);
    if (alive.length <= 1 && !W.ending) { W.ending = 1.6; W.winner = alive[0] || null; W.over = true; }
    return;
  }
  if (!W.arena) {
    W.shrink = 1 - (1 - KO_SD_MIN) * clamp((t - KO_SD_START) / KO_SD_LEN, 0, 1);
    if (t > KO_SD_START && !W.sdOn) { W.sdOn = true; ev(g, { e: 'sfx', s: 'sudden' }); ev(g, { e: 'toast', text: '¡MUERTE SÚBITA! La pantalla se achica', c: '#ff4d4d' }); }
    const R = VIEW_R * W.shrink;
    const out = [];
    for (const c of W.cars) {
      if (!c.alive) continue;
      // (el que va por un atajo se aleja del pelotón por un rato: no queda afuera
      // por eso; cuando vuelve a la calle se le cuenta lo que se ahorró)
      if (c.atj || c.caeAt || c.atjHasta > W.time) { c.warn = 0; continue; }
      const d = distRecorrido(W, c);
      c.warn = d > R - 130 ? 1 : 0;
      if (d > R + 10) out.push(c);
    }
    out.sort((a, b) => a.prog - b.prog).forEach((c) => eliminate(g, W, c, 'camera'));
  } else if (t > AR_SD_START) {
    const A = W.map;
    if (!W.sdOn) { W.sdOn = true; ev(g, { e: 'sfx', s: 'sudden' }); ev(g, { e: 'toast', text: '¡MUERTE SÚBITA! El cerco se cierra', c: '#ff4d4d' }); }
    W.safeR = 1900 - 1580 * clamp((t - AR_SD_START) / AR_SD_LEN, 0, 1);
    for (const c of W.cars) {
      if (!c.alive) continue;
      if (Math.hypot(c.x - A.w / 2, c.y - A.h / 2) > W.safeR) {
        c.sdT += dt;
        if (c.sdT > 0.9) { c.sdT = 0; damage(g, W, c, 1); ev(g, { e: 'spk', x: r1(c.x), y: r1(c.y), n: 10, c: '#ff5050' }); vibrate(g, c.p, 80); }
      } else c.sdT = Math.max(0, c.sdT - dt);
    }
  }
  const alive = W.cars.filter((c) => c.alive);
  if (alive.length <= 1 && !W.ending) { W.ending = 1.6; W.winner = alive[0] || null; W.over = true; }
}
