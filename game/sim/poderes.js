// Los poderes: qué toca en la caja, a quién apuntan y qué hace cada uno al usarlo.

import { ANTIS, CAR_R, GAMES, ROAD, WAVE_HIT, WAVE_R, clamp, ev, r1, vibrate } from './base.js';
import { hit } from './golpes.js';
import { wallFx } from './pista.js';

export function rollItem(W, c) {
  let w;
  const set = W.game && GAMES[W.game] && GAMES[W.game].items;
  if (set) return set[Math.floor(Math.random() * set.length)];   // cada minijuego tiene los suyos
  if (W.arena) w = { missile: 4, mine: 3, oil: 2, shield: 2, wave: 3, turbo: 2, grapple: 2, barrier: 2, smoke: 2, swap: 1, bumper: 3, hielo: 3 };
  else {
    const alive = W.cars.filter((x) => x.alive).sort((a, b) => b.prog - a.prog);
    const rank = alive.indexOf(c), n = alive.length;
    // la barrera, el humo y el rebote son para defenderse: le tocan más al que va adelante;
    // el intercambio y el gancho son para remontar: le tocan a los de atrás
    if (rank === 0) w = { mine: 3, oil: 3, shield: 3, wave: 1, turbo: 1, missile: 1, barrier: 3, smoke: 3, bumper: 3 };
    else if (rank < n / 2) w = { turbo: 3, missile: 3, mine: 2, oil: 2, shield: 1, wave: 2, grapple: 2, barrier: 2, smoke: 2, bumper: 1, swap: 1, hielo: 3 };
    else w = { turbo: 4, missile: 3, wave: 2, shield: 1, grapple: 4, smoke: 1, swap: 3, hielo: 3 };
  }
  const total = Object.values(w).reduce((a, b) => a + b, 0);
  let r = Math.random() * total;
  for (const [k, v] of Object.entries(w)) { r -= v; if (r <= 0) return k; }
  return 'turbo';
}

function chooseMissileTarget(W, c) {
  let best = null, bestScore = Infinity;
  const fx = Math.cos(c.a), fy = Math.sin(c.a);
  for (const o of W.cars) {
    if (o === c || !o.alive) continue;
    const dx = o.x - c.x, dy = o.y - c.y, d = Math.hypot(dx, dy);
    if (d > 1500) continue;
    const cos = (dx * fx + dy * fy) / (d || 1);
    let score;
    if (!W.arena) {
      const ahead = o.prog - c.prog;
      if (ahead <= 0 && cos < 0.5) continue;
      score = ahead > 0 ? ahead : d + 800;
    } else {
      if (cos < 0.2) continue;
      score = d * (1.6 - cos);
    }
    if (score < bestScore) { bestScore = score; best = o; }
  }
  return best;
}

// El gancho es para remontar, no para escapar: en pista se cuelga del auto más
// adelantado al que llegue la soga, así el que viene último pega el salto grande.
const HOOK_RANGE = 1500, HOOK_MIN = 220;   // más cerca que eso no vale la pena engancharse
export function chooseHookTarget(W, c) {
  let best = null, score = -Infinity;
  const fx = Math.cos(c.a), fy = Math.sin(c.a);
  for (const o of W.cars) {
    if (o === c || !o.alive) continue;
    const dx = o.x - c.x, dy = o.y - c.y, d = Math.hypot(dx, dy);
    if (d < HOOK_MIN || d > HOOK_RANGE) continue;
    if (!W.arena) {
      const ahead = o.prog - c.prog;
      if (ahead <= 30) continue;             // tiene que ir adelante de verdad
      if (ahead > score) { score = ahead; best = o; }
    } else {
      const cos = (dx * fx + dy * fy) / (d || 1);
      if (cos < 0.35 || -d < score) continue; // en la arena, el más cercano de frente
      score = -d; best = o;
    }
  }
  return best;
}

// A quién se le roba el lugar: en la pista, al que va justo adelante (cerca);
// en la arena, al más cercano que tengas de frente.
export function swapTarget(W, c) {
  let best = null, bs = Infinity;
  const fx = Math.cos(c.a), fy = Math.sin(c.a);
  for (const o of W.cars) {
    if (o === c || !o.alive || o.air > 0) continue;
    const dx = o.x - c.x, dy = o.y - c.y, d = Math.hypot(dx, dy);
    if (d > 1400) continue;
    if (!W.arena) { const ahead = o.prog - c.prog; if (ahead > 30 && ahead < bs) { bs = ahead; best = o; } }
    else if ((dx * fx + dy * fy) / (d || 1) > 0.3 && d < bs) { bs = d; best = o; }
  }
  return best;
}

export function rollAnti() {
  const ks = Object.keys(ANTIS);
  return ks[Math.floor(Math.random() * ks.length)];
}

// El anti-poder le pega a todos los demás a la vez; el que tiene escudo lo para.
export function useAnti(g, W, c) {
  const a = c.anti;
  if (!a || !c.alive || c.spin > 0) return;
  const otros = W.cars.filter((o) => o !== c && o.alive);
  if (!otros.length) return;                       // solo en la pista: no lo gasta
  c.anti = null;
  const def = ANTIS[a];
  // con el espejo puesto, lo que tirás te rebota a vos (y el espejo se rompe)
  const rebota = c.esp > 0;
  if (rebota) c.esp = 0;
  let pegados = 0;
  for (const t of rebota ? [c] : otros) {
    if (t.shield > 0) {
      t.shield = 0; t.invuln = 0.35;
      ev(g, { e: 'block', x: r1(t.x), y: r1(t.y) });
      continue;
    }
    if (a === 'invert') t.inv = def.time;
    else if (a === 'mud') t.mud = def.time;
    else if (a === 'fog') t.fog = def.time;
    else if (a === 'espejo') t.esp = def.time;
    else t.chk = def.time;
    ev(g, { e: 'anti', id: t.p.id, k: a, x: r1(t.x), y: r1(t.y) });
    vibrate(g, t.p, [70, 50, 70, 50, 200]);
    pegados++;
  }
  ev(g, { e: 'sfx', s: def.sfx });
  ev(g, { e: 'usa', k: 'anti', x: r1(c.x), y: r1(c.y) });
  ev(g, { e: 'toast', text: rebota ? (pegados ? `🪞 A ${c.name} le rebotó ${def.name} en el espejo` : `🪞 A ${c.name} le rebotó ${def.name}, pero tenía escudo`)
    : pegados ? `${c.name} ${def.desc} a todos` : `${c.name} tiró ${def.name} pero todos tenían escudo`, c: c.color });
  vibrate(g, c.p, 40);
}

export function useItem(g, W, c) {
  const it = c.item;
  if (!it || !c.alive || c.spin > 0) return;
  c.item = null; c.heldT = 0;
  const fx = Math.cos(c.a), fy = Math.sin(c.a);
  // dónde se usó (para el estallido de luz; la onda y el intercambio tienen el suyo)
  if (it !== 'wave' && it !== 'swap') ev(g, { e: 'usa', k: it, x: r1(c.x), y: r1(c.y) });
  switch (it) {
    case 'turbo':
      c.turbo = 1.35; ev(g, { e: 'sfx', s: 'turbo' }); break;
    case 'missile': {
      const sp = Math.max(980, Math.hypot(c.vx, c.vy) + 520);
      W.missiles.push({ id: ++g.oid, x: c.x + fx * 34, y: c.y + fy * 34, a: c.a, v: sp, owner: c, target: chooseMissileTarget(W, c), life: 2.8, age: 0, seg: c.seg, z: c.z });
      ev(g, { e: 'sfx', s: 'missile' }); break;
    }
    case 'hielo': {
      // la bola de hielo sale derecho para adelante (no busca a nadie) y revienta
      // al tocar a alguien, una pared o a los ~900 de recorrido
      const sp = Math.max(900, Math.hypot(c.vx, c.vy) + 430);
      const T = W.map, lat = W.arena ? 0 : (c.x - T.xs[c.seg]) * -T.ty[c.seg] + (c.y - T.ys[c.seg]) * T.tx[c.seg];
      W.hielos.push({ id: ++g.oid, x: c.x + fx * 34, y: c.y + fy * 34, a: c.a, v: sp, owner: c, life: 900 / sp, age: 0, seg: c.seg, z: c.z, lat: clamp(lat, -ROAD, ROAD) });
      ev(g, { e: 'sfx', s: 'missile' }); break;
    }
    case 'mine':
      // (lo que se deja tirado no se va solo: queda todo el torneo, hasta que alguien lo pisa)
      W.mines.push({ id: ++g.oid, x: c.x - fx * 38, y: c.y - fy * 38, owner: c, arm: 0.2, ownArm: 0.9, life: Infinity, z: c.z });
      ev(g, { e: 'sfx', s: 'mine' }); break;
    case 'oil':
      W.oils.push({ id: ++g.oid, x: c.x - fx * 46, y: c.y - fy * 46, r: 48, life: Infinity, owner: c, ownT: 0.8, z: c.z });
      ev(g, { e: 'sfx', s: 'oil' }); break;
    case 'shield':
      c.shield = 6; ev(g, { e: 'sfx', s: 'shield' }); break;
    case 'barrier': {
      // una valla atrás, donde estaba el auto, cruzada a la dirección del auto
      // (perpendicular a hacia dónde iba: tapa justo la línea que trae el de atrás)
      const bx = c.x - fx * 80, by = c.y - fy * 80, ba = c.a + Math.PI / 2;
      W.barriers.push({ id: ++g.oid, x: bx, y: by, a: ba, hl: 72, hw: 13, life: Infinity, owner: c, ownT: 0.8, z: c.z });
      ev(g, { e: 'sfx', s: 'barrier' }); break;
    }
    case 'smoke':
      W.smokes.push({ id: ++g.oid, x: c.x - fx * 70, y: c.y - fy * 70, r: 125, life: 6, owner: c, ownT: 1.2, z: c.z });
      ev(g, { e: 'sfx', s: 'smoke' }); break;
    case 'swap': {
      // cambiás de lugar con el que va justo adelante (en la arena, el más cercano de frente)
      const t = swapTarget(W, c);
      if (!t || t.shield > 0) {
        if (t) { t.shield = 0; t.invuln = 0.35; ev(g, { e: 'block', x: r1(t.x), y: r1(t.y) }); }
        else c.turbo = Math.max(c.turbo, 0.8);
        break;
      }
      const ax = c.x, ay = c.y, aa = c.a, avx = c.vx, avy = c.vy;
      const campos = ['seg', 's', 'prog', 'z'];
      const guardo = campos.map((k) => c[k]);
      c.x = t.x; c.y = t.y; c.a = t.a; c.vx = t.vx; c.vy = t.vy;
      campos.forEach((k) => { c[k] = t[k]; });
      t.x = ax; t.y = ay; t.a = aa; t.vx = avx; t.vy = avy;
      campos.forEach((k, i) => { t[k] = guardo[i]; });
      c.invuln = t.invuln = 0.6;
      ev(g, { e: 'swap', ax: r1(ax), ay: r1(ay), bx: r1(c.x), by: r1(c.y) });
      ev(g, { e: 'sfx', s: 'swap' });
      ev(g, { e: 'toast', text: `🔀 ${c.name} cambió de lugar con ${t.name}`, c: c.color });
      vibrate(g, t.p, [60, 40, 120]);
      break;
    }
    case 'chain': {
      // te encadenás al auto más cercano: una soga elástica que tira de los dos
      let t = null, bd = 520;
      for (const o of W.cars) { if (o === c || !o.alive) continue; const d = Math.hypot(o.x - c.x, o.y - c.y); if (d < bd && Math.abs(o.z - c.z) < 40) { bd = d; t = o; } }
      if (!t) { c.turbo = Math.max(c.turbo, 0.8); break; }
      if (t.shield > 0) { t.shield = 0; t.invuln = 0.35; ev(g, { e: 'block', x: r1(t.x), y: r1(t.y) }); break; }
      W.chains.push({ id: ++g.oid, a: c, b: t, life: 5, len: Math.max(150, bd) });
      ev(g, { e: 'sfx', s: 'chain' });
      ev(g, { e: 'toast', text: `⛓️ ${c.name} se encadenó a ${t.name}`, c: c.color });
      vibrate(g, t.p, [40, 30, 40]);
      break;
    }
    case 'magnet':
      c.magnet = 3; ev(g, { e: 'sfx', s: 'magnet' }); break;
    case 'bumper':
      c.bumper = 6; ev(g, { e: 'sfx', s: 'bumper' }); break;
    case 'grapple': {
      const t = chooseHookTarget(W, c);
      if (!t) {                                    // nadie adelante: al menos un empujón
        c.turbo = Math.max(c.turbo, 1);
        ev(g, { e: 'sfx', s: 'grappleMiss' });
        ev(g, { e: 'toast', text: `${c.name} tiró el gancho al aire`, c: c.color });
        break;
      }
      W.hooks.push({ id: ++g.oid, owner: c, target: t, t: 0, life: 2, hit: false });
      ev(g, { e: 'sfx', s: 'grapple' });
      ev(g, { e: 'toast', text: `${c.name} se enganchó a ${t.name}`, c: c.color });
      break;
    }
    case 'wave': {
      W.waves.push({ x: c.x, y: c.y });
      ev(g, { e: 'wave', x: r1(c.x), y: r1(c.y) });
      for (const o of W.cars) {
        if (o === c || !o.alive) continue;
        const dx = o.x - c.x, dy = o.y - c.y, d = Math.hypot(dx, dy) || 1;
        if (d > WAVE_R || Math.abs(o.z - c.z) > 40) continue;   // la onda no pasa de un piso al otro
        const f = 240 + 460 * (1 - d / WAVE_R);
        if (o.shield > 0 && d < WAVE_HIT) { hit(g, W, o, 'wave', c.x, c.y); continue; }
        o.vx += (dx / d) * f; o.vy += (dy / d) * f;
        if (d < WAVE_HIT) hit(g, W, o, 'wave', c.x, c.y);
      }
      break;
    }
  }
}

export const MAGNET_R = 650, MAGNET_F = 900;
export const MISSILE_TURN = 1.7;     // rad/s que puede doblar el misil buscando al objetivo
export const MISSILE_CONE = 1.0;     // si el objetivo queda a más de ~57° de su nariz, lo pierde
export const DRAFT_D = 300, DRAFT_K = 0.12;     // rebufo: hasta 300 de distancia, 12 % más de velocidad tope
// ------------------------------------------------------------------ barreras
// La valla es un rectángulo: hl de largo (de costado a costado) y hw de espesor.
function barrierLocal(b, x, y) {
  const ux = Math.cos(b.a), uy = Math.sin(b.a), dx = x - b.x, dy = y - b.y;
  return [dx * ux + dy * uy, -dx * uy + dy * ux, ux, uy];
}
export function barrierDist(b, x, y) {
  const [u, v] = barrierLocal(b, x, y);
  return Math.hypot(Math.max(0, Math.abs(u) - b.hl), Math.max(0, Math.abs(v) - b.hw));
}
export function barrierHit(g, c, b) {
  const [u, v, ux, uy] = barrierLocal(b, c.x, c.y);
  const R = CAR_R * 0.8;
  const cu = clamp(u, -b.hl, b.hl), cv = clamp(v, -b.hw, b.hw);
  let du = u - cu, dv = v - cv, d = Math.hypot(du, dv);
  if (d >= R) return;
  if (d < 1e-6) { du = 0; dv = v >= 0 ? 1 : -1; d = 0; }      // adentro: sale por la cara más cercana
  const k = d > 0 ? 1 / d : 1;
  const lu = du * k, lv = dv * k;
  const nx = lu * ux - lv * uy, ny = lu * uy + lv * ux;      // normal en el mundo
  const pen = R - d;
  c.x += nx * pen; c.y += ny * pen;
  const vn = c.vx * nx + c.vy * ny;
  if (vn < 0) {
    c.vx -= nx * vn * 1.4; c.vy -= ny * vn * 1.4;
    c.vx *= 0.9; c.vy *= 0.9;
    wallFx(g, c, c.x - nx * CAR_R, c.y - ny * CAR_R, -vn);
  }
}
