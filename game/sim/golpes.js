// Golpes, explosiones, congelar, daño y eliminación.

import { CAR_R, clamp, ev, r1, rand, vibrate } from './base.js';
import { dropCrown } from './juegos.js';

export function hit(g, W, c, kind, sx, sy) {
  if (!c.alive || c.invuln > 0) return false;
  if (kind === 'oil' && c.oilImm > 0) return false;
  if (c.shield > 0) {
    c.shield = 0; c.invuln = 0.35;
    ev(g, { e: 'block', x: r1(c.x), y: r1(c.y) });
    return false;
  }
  // Nada de trompo armado: el golpe es un empujón aplicado donde pega, y lo que
  // gira sale de ahí (un golpe de lleno atrás empuja derecho; uno en una punta
  // te cruza). Los controles nunca se cortan: se puede contravolantear.
  if (kind === 'oil') {
    // el aceite no gira el auto: le saca el agarre un rato (si ibas doblando o
    // frenando, la cola se va sola)
    c.oilT = OIL_T; c.oilImm = 1.4; c.invuln = 0.2;
    ev(g, { e: 'sfx', s: 'slip' });
    vibrate(g, c.p, 120);
  } else {
    c.spin = kind === 'wave' ? GOLPE_T * 0.7 : GOLPE_T; c.invuln = 0.9; c.hitFlash = 0.5;
    // (lo que explota pegado al auto —el cohete, la mina que pisás— no es un
    // empujón: te frena casi todo, te despide de costado y te hace trompear)
    if (kind === 'missile' || kind === 'mine') reventarEn(c, sx, sy);
    else empujon(c, sx, sy, kind === 'wave' ? 260 : 300);
    vibrate(g, c.p, [90, 40, 180]);
    if (W.game === 'battle') damage(g, W, c, 1);
    if (W.game === 'corona' && W.crown.holder === c) dropCrown(g, W);         // y la corona sale volando
  }
  return true;
}
// el auto como una caja (CAJA_L × CAJA_W, masa 1): el impulso J entra por el
// punto de la carrocería más cercano a donde vino el golpe, apuntando al centro;
// cambia la velocidad (J) y el giro (r × J / I)
const CAJA_L = 24, CAJA_W = 11, CAJA_I = ((2 * CAJA_L) ** 2 + (2 * CAJA_W) ** 2) / 12;
const GOLPE_T = 0.3, OIL_T = 1.0;
function empujon(c, sx, sy, J, queda = 0.35) {
  if (sx == null) { sx = c.x - Math.cos(c.a) * 30; sy = c.y - Math.sin(c.a) * 30; }
  const ca = Math.cos(c.a), sa = Math.sin(c.a);
  // dónde está la fuente, en ejes del auto (x adelante, y al costado)
  const wx = sx - c.x, wy = sy - c.y, lx = wx * ca + wy * sa, ly = -wx * sa + wy * ca;
  // el punto de la carrocería más cercano a la fuente (si está adentro, el borde más cercano)
  let rx = clamp(lx, -CAJA_L, CAJA_L), ry = clamp(ly, -CAJA_W, CAJA_W);
  if (Math.abs(lx) <= CAJA_L && Math.abs(ly) <= CAJA_W) {
    if (CAJA_L - Math.abs(lx) < CAJA_W - Math.abs(ly)) rx = Math.sign(lx || 1) * CAJA_L; else ry = Math.sign(ly || 1) * CAJA_W;
  }
  // la dirección: desde la fuente hacia el centro del auto
  let jx = -lx, jy = -ly; const d = Math.hypot(jx, jy) || 1; jx = (jx / d) * J; jy = (jy / d) * J;
  // (la mayor parte de lo que traía se pierde en el golpe)
  c.vx = c.vx * queda + jx * ca - jy * sa; c.vy = c.vy * queda + jx * sa + jy * ca;
  c.av = clamp(c.av + (rx * jy - ry * jx) / CAJA_I, -11, 11);
}
// Una explosión pegada al auto (en x, y): pierde casi todo lo que traía, sale
// despedido para el costado contrario a donde reventó (y un poco para adelante o
// atrás) y trompea para ese lado, con las gomas sueltas un rato largo.
function reventarEn(o, x, y) {
  if (x == null) { x = o.x - Math.cos(o.a) * 30; y = o.y - Math.sin(o.a) * 30; }
  const dx = o.x - x, dy = o.y - y, ca = Math.cos(o.a), sa = Math.sin(o.a);
  const lx = dx * ca + dy * sa, ly = -dx * sa + dy * ca;
  const lado = Math.abs(ly) > 2 ? Math.sign(ly) : (Math.random() < 0.5 ? -1 : 1);
  o.vx = o.vx * 0.2 + (-sa * lado) * 330 + ca * Math.sign(lx || 1) * 90;
  o.vy = o.vy * 0.2 + (ca * lado) * 330 + sa * Math.sign(lx || 1) * 90;
  o.av = clamp(o.av + lado * (lx >= 0 ? -1 : 1) * rand(7, 10), -11, 11);
  o.spin = GOLPE_T * 2;
}
// La explosión de una mina: una onda expansiva. Al que la pisó lo levanta (las
// gomas quedan en el aire: pierde casi todo lo que traía y sale cruzado, girando
// para el lado que le pegó la onda) y a los de alrededor los empuja para afuera,
// más cuanto más cerca, con un golpe de costado si les pega en una punta.
const MINA_R = 230;
export function explotar(g, W, x, y, z, pisa) {
  ev(g, { e: 'wave', x: r1(x), y: r1(y), mina: 1 });
  for (const o of W.cars) {
    if (!o.alive || o.air > 0 || Math.abs((o.z || 0) - (z || 0)) > 40) continue;
    const dx = o.x - x, dy = o.y - y, d = Math.hypot(dx, dy);
    if (o !== pisa && d > MINA_R) continue;
    if (o === pisa) {
      hit(g, W, o, 'mine', x, y);      // (reventarEn: la explosión pegada al auto)
    } else {
      const k = 1 - d / MINA_R;
      if (d < MINA_R * 0.45) { hit(g, W, o, 'wave', x, y); continue; }
      if (o.shield > 0) continue;
      empujon(o, x, y, 120 + 260 * k, 0.85);
    }
  }
}
// El estallido de la bola de hielo: todos los que están en el área (también el
// que la tiró, si está ahí) quedan congelados HIELO_T segundos. El escudo lo para.
const HIELO_R = 175, HIELO_T = 2.4;
export function congelar(g, W, m) {
  ev(g, { e: 'hielo', x: r1(m.x), y: r1(m.y), r: HIELO_R });
  for (const c of W.cars) {
    if (!c.alive || c.air > 0 || Math.abs(c.z - (m.z || 0)) > 40) continue;
    if ((c.x - m.x) ** 2 + (c.y - m.y) ** 2 > (HIELO_R + CAR_R) ** 2) continue;
    if (c.shield > 0) { c.shield = 0; c.invuln = 0.35; ev(g, { e: 'block', x: r1(c.x), y: r1(c.y) }); continue; }
    c.frz = HIELO_T; c.spin = 0; c.oilT = 0;
    vibrate(g, c.p, [60, 40, 160]);
  }
}
export function damage(g, W, c, n) {
  c.hp -= n; c.hitFlash = 0.5;
  if (c.hp <= 0) eliminate(g, W, c, 'destroyed');
}
const MOTIVOS = {
  camera: 'quedó atrás', pozo: 'se tragó el pozo', agua: 'se fue al agua', vacio: 'se cayó al vacío',
  barranco: 'se cayó al barranco', lava: 'se derritió en la lava', hielo: 'se hundió en el agua helada',
  puente: 'se cayó del puente', barro: 'se hundió en el barro', arena: 'se lo tragó la arena', obra: 'se cayó en la obra',
  plataforma: 'se cayó de la plataforma', bomba: 'explotó con la bomba', tren: 'lo arrolló el tren', refugio: 'no llegó a una plataforma y se lo tragó la lava', lavaRef: 'lo tiraron de la plataforma a la lava',
};
export function eliminate(g, W, c, why) {
  if (!c.alive || W.over) return;
  if (W.cars.filter((x) => x.alive).length <= 1) { c.hp = Math.max(c.hp, 1); return; } // el último nunca muere
  c.alive = false; c.frz = 0; c.item = null; c.roll = 0; c.anti = null; c.inv = c.mud = c.chk = c.fog = c.smk = c.esp = 0;
  W.elimOrder.push(c);
  ev(g, { e: 'elim', id: c.p.id, x: r1(c.x), y: r1(c.y), c: c.color, h: c.z < -60 ? 1 : 0 });
  ev(g, { e: 'toast', text: `${c.name} ${MOTIVOS[why] || 'explotó'}`, c: c.color });
  vibrate(g, c.p, [220, 80, 320]);
}
