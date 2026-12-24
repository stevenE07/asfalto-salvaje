// Los minijuegos de arena: fútbol, sumo, papa caliente, pintura, corona, refugios.

import { CAR_R, PAINT_CELL, TAU, TEAMS, clamp, ev, r1, rand, vibrate } from './base.js';
import { eliminate } from './golpes.js';
import { wallFx } from './pista.js';

// ================================================================== minijuegos
// Fútbol, sumo, papa caliente, pintura, corona y refugios. Usan las mismas
// arenas, los mismos autos y la misma física; cambia el objetivo.
const BALL_R = 46, BALL_M = 0.4, BALL_DRAG = 0.42;
// Sumo: la plataforma flota en un volcán. Se empieza a desmoronar casi enseguida,
// los choques empujan más y por las grietas salen chorros de vapor que te tiran
// para afuera (avisan antes con un círculo rojo).
const SUMO_FROM = 3, SUMO_LEN = 28, SUMO_MIN = 0.34;    // la plataforma se achica
export const SUMO_HIT = 1.6;                                   // cuánto más empujan los choques
export const GEY_R = 175, GEY_WARN = 1.1, GEY_PUSH = 560;     // chorros de vapor
const geyCada = (t) => Math.max(1.4, 3.2 - t * 0.05);   // cada vez más seguido

function stepGeysers(g, W, dt, t) {
  const A = W.map, cx = A.w / 2, cy = A.h / 2;
  W.geyT -= dt;
  if (t > 2 && W.geyT <= 0) {
    W.geyT = geyCada(t);
    // casi siempre debajo de alguien (si no, nadie se movería), a veces al azar
    const vivos = W.cars.filter((c) => c.alive);
    let x, y;
    if (vivos.length && Math.random() < 0.7) {
      const o = vivos[Math.floor(Math.random() * vivos.length)], a = rand(0, TAU), d = rand(0, 90);
      x = o.x + Math.cos(a) * d; y = o.y + Math.sin(a) * d;
    } else { const a = rand(0, TAU), d = Math.sqrt(Math.random()) * W.platR * 0.85; x = cx + Math.cos(a) * d; y = cy + Math.sin(a) * d; }
    const d = Math.hypot(x - cx, y - cy), lim = Math.max(0, W.platR - 60);
    if (d > lim) { x = cx + ((x - cx) / d) * lim; y = cy + ((y - cy) / d) * lim; }
    W.geys.push({ x: r1(x), y: r1(y), t: GEY_WARN, r: GEY_R });
    ev(g, { e: 'sfx', s: 'gust' });
  }
  for (let i = W.geys.length - 1; i >= 0; i--) {
    const q = W.geys[i];
    q.t -= dt;
    if (q.t > 0) continue;
    W.geys.splice(i, 1);
    ev(g, { e: 'geiser', x: q.x, y: q.y, r: q.r });
    for (const c of W.cars) {
      if (!c.alive) continue;
      const dx = c.x - q.x, dy = c.y - q.y, d = Math.hypot(dx, dy);
      if (d > q.r + CAR_R * 0.5) continue;
      // para afuera del chorro (si estaba justo encima, para afuera de la plataforma)
      let nx, ny;
      if (d > 8) { nx = dx / d; ny = dy / d; } else { const e = Math.hypot(c.x - cx, c.y - cy) || 1; nx = (c.x - cx) / e; ny = (c.y - cy) / e; }
      const k = GEY_PUSH * (0.55 + 0.45 * (1 - d / q.r));
      if (c.shield > 0) { c.shield = 0; c.invuln = 0.35; ev(g, { e: 'block', x: r1(c.x), y: r1(c.y) }); continue; }
      c.vx += nx * k; c.vy += ny * k;
      c.av = clamp(c.av + rand(-4, 4), -11, 11);
      vibrate(g, c.p, [60, 30, 90]);
    }
  }
}

export function initGame(W) {
  const A = W.map;
  if (W.game === 'futbol') {
    W.ball = { x: A.w / 2, y: A.h / 2, vx: 0, vy: 0, r: BALL_R, last: null };
    W.goals = [0, 0]; W.kickoff = 0;
  } else if (W.game === 'sumo') {
    W.platR = A.round;
    W.geys = []; W.geyT = 0;
  } else if (W.game === 'papa') {
    W.potato = null; W.potT = 0; W.passCd = 0;
  } else if (W.game === 'pintura') {
    W.pw = Math.ceil(A.w / PAINT_CELL); W.ph = Math.ceil(A.h / PAINT_CELL);
    W.paint = new Uint8Array(W.pw * W.ph);
  } else if (W.game === 'corona') {
    W.crown = { holder: null, x: A.w / 2, y: A.h / 2 - 230, t0: 0 };
    W.crownCd = 0;
  } else if (W.game === 'refugio') {
    // est: 0 = calma (sin plataformas), 1 = cuenta regresiva, 2 = lava (encerrados arriba)
    W.ref = { est: 0, t: 1.2, n: 0, total: 0, zonas: [], lava: false };
    for (const c of W.cars) c.refZ = -1;
  }
  for (const c of W.cars) { c.goals = 0; c.pts = 0; }
}

// ---- refugios: el fondo de un volcán. Cada tanda suben unas plataformas de
// piedra y arranca la cuenta; cuando llega a cero, revienta el volcán y la
// lava tapa todo el piso. El que no está arriba de una plataforma se derrite,
// y los que llegaron tienen que aguantar arriba hasta que la lava baja: la
// plataforma se va desarmando por los bordes y el que se cae (o lo tiran) se derrite.
// La cuenta arranca larga y se va achicando.
const REF_T0 = 8, REF_DT = 0.7, REF_TMIN = 2.4;     // segundos de cuenta: 8, 7.3, 6.6... hasta 2.4
const REF_R0 = 175, REF_RMIN = 115;                 // las plataformas también se achican un poco
export const REF_LAVA = 5;                                 // segundos de lava (aguantando arriba)
const REF_ENCOGE = 0.72;                            // con la lava, la plataforma se achica (después del primer segundo)
export const REF_HIT = 1.25;                               // y los choques empujan más fuerte
const REF_AMAGUE = 1.6, REF_CALMA = 1.5;            // si nadie llegó el volcán solo amaga; la lava tarda en bajar
const refTiempo = (n) => Math.max(REF_TMIN, REF_T0 - REF_DT * n);
export const vivosEn = (W) => W.cars.reduce((n, c) => n + (c.alive ? 1 : 0), 0);
const zonaDe = (W, c) => W.ref.zonas.findIndex((z) => Math.hypot(c.x - z.x, c.y - z.y) < z.r);
function refZonas(W) {
  const A = W.map, R = W.ref;
  const vivos = W.cars.filter((c) => c.alive);
  // con muchos autos hay más plataformas, así se reparten (y se empujan)
  const cant = clamp(Math.ceil(vivos.length / 2), 1, 3);
  const r = Math.max(REF_RMIN, REF_R0 - 8 * R.n);
  R.zonas = [];
  for (let k = 0; k < cant; k++) {
    let best = null, bs = -Infinity;
    for (let i = 0; i < 30; i++) {
      const [x, y] = freeSpot(A, r + 50);
      // lejos de las otras plataformas y sin nadie ya parado encima (hay que moverse)
      let sc = 0;
      for (const z of R.zonas) sc -= Math.max(0, 560 - Math.hypot(x - z.x, y - z.y)) * 3;
      for (const c of vivos) sc -= Math.max(0, r + 220 - Math.hypot(x - c.x, y - c.y)) * 2;
      sc += Math.random() * 60;
      if (sc > bs) { bs = sc; best = { x: r1(x), y: r1(y), r }; }
    }
    R.zonas.push(best);
  }
  R.T = refTiempo(R.n); R.t = R.T; R.est = 1; R.lava = false;
}
// el primer segundo de lava el borde todavía sostiene (para acomodarse el que llegó justo)
export const REF_BARANDA = 1;
function refEncerrar(g, W, c) {
  const z = W.ref.zonas[c.refZ];
  if (!z) return;
  const dx = c.x - z.x, dy = c.y - z.y, d = Math.hypot(dx, dy) || 1, lim = z.r - CAR_R * 0.7;
  if (d <= lim) return;
  const nx = dx / d, ny = dy / d;
  c.x = z.x + nx * lim; c.y = z.y + ny * lim;
  const vn = c.vx * nx + c.vy * ny;
  if (vn > 0) {
    c.vx -= 1.4 * vn * nx; c.vy -= 1.4 * vn * ny;
    if (vn > 120) wallFx(g, c, c.x + nx * CAR_R, c.y + ny * CAR_R, vn);
  }
}
function stepRefugio(g, W, dt) {
  const R = W.ref;
  R.t -= dt;
  if (R.est === 1) {
    // el pip de los últimos segundos (y el volcán que retumba)
    const s = Math.ceil(R.t);
    if (s <= 3 && s >= 1 && s !== R.pip) { R.pip = s; ev(g, { e: 'sfx', s: 'tick' }); ev(g, { e: 'sfx', s: 'erupt' }); }
  }
  if (R.est === 2 && R.lava) {
    // la plataforma se desarma por los bordes; el que queda afuera se derrite
    const k = 1 - (1 - REF_ENCOGE) * clamp((REF_LAVA - REF_BARANDA - R.t) / (REF_LAVA - REF_BARANDA), 0, 1);
    for (const z of R.zonas) z.r = z.r0 * k;
    for (const c of W.cars) {
      if (!c.alive) continue;
      if (R.t > REF_LAVA - REF_BARANDA) { refEncerrar(g, W, c); continue; }
      const z = R.zonas[c.refZ];
      if (z && Math.hypot(c.x - z.x, c.y - z.y) < z.r + CAR_R * 0.4) continue;   // (con media rueda afuera todavía aguanta)
      if (zonaDe(W, c) >= 0) { c.refZ = zonaDe(W, c); continue; }
      ev(g, { e: 'quema', x: r1(c.x), y: r1(c.y) });
      eliminate(g, W, c, 'lavaRef');
    }
  }
  if (R.t > 0) return;
  if (R.est === 0) {
    refZonas(W); R.pip = 0;
    ev(g, { e: 'sfx', s: 'zone' });   // (el aviso lo da el HUD con la cuenta)
    return;
  }
  if (R.est === 1) {
    const vivos = W.cars.filter((c) => c.alive);
    for (const c of vivos) c.refZ = zonaDe(W, c);
    const afuera = vivos.filter((c) => c.refZ < 0);
    R.n++; R.total++;
    if (afuera.length === vivos.length) {
      // nadie llegó: el volcán solo amaga (si no, se terminaría sin ganador)
      ev(g, { e: 'sfx', s: 'erupt' });   // (el HUD avisa que amagó)
      for (const c of vivos) c.refZ = -1;
      R.est = 2; R.t = REF_AMAGUE; R.lava = false;
      return;
    }
    // ¡revienta! la lava tapa el piso
    R.est = 2; R.t = REF_LAVA; R.lava = true;
    for (const z of R.zonas) z.r0 = z.r;
    ev(g, { e: 'lava' });
    for (const c of afuera) {
      ev(g, { e: 'quema', x: r1(c.x), y: r1(c.y) });
      eliminate(g, W, c, 'refugio');
    }
    if (!afuera.length) ev(g, { e: 'toast', text: '🌋 ¡Todos arriba! La próxima, más rápido', c: '#7dffb0' });
    return;
  }
  // la lava baja: se hunden las plataformas y al rato salen otras
  for (const c of W.cars) c.refZ = -1;
  R.est = 0; R.t = REF_CALMA; R.zonas = []; R.lava = false;
}

// ---- la corona: se la roba el que choca al que la tiene
export function grabCrown(g, W, c) {
  W.crown.holder = c; W.crownCd = 1;
  ev(g, { e: 'sfx', s: 'crown' });
  ev(g, { e: 'toast', text: `👑 ${c.name} tiene la corona`, c: c.color });
  vibrate(g, c.p, [40, 30, 80]);
}
export function dropCrown(g, W) {
  const h = W.crown.holder;
  if (!h) return;
  W.crown.holder = null; W.crown.x = h.x; W.crown.y = h.y; W.crown.t0 = 0.8;
  ev(g, { e: 'spk', x: r1(h.x), y: r1(h.y), n: 14, c: '#ffd23f' });
}

// lugar libre adentro de la arena (sin obstáculos)
function freeSpot(A, m) {
  for (let k = 0; k < 40; k++) {
    const x = rand(m, A.w - m), y = rand(m, A.h - m);
    let ok = true;
    for (const q of A.circles) if (Math.hypot(x - q.x, y - q.y) < q.r + m) ok = false;
    for (const q of A.rects) if (x > q.x - m && x < q.x + q.w + m && y > q.y - m && y < q.y + q.h + m) ok = false;
    if (ok) return [x, y];
  }
  return [A.w / 2, A.h / 2 + 300];
}

export function gameScore(W, c) {
  if (W.game === 'corona') return Math.floor(c.pts);
  if (W.game === 'futbol') return c.goals;
  if (W.game === 'pintura') {
    const v = W.cars.indexOf(c) + 1;
    let n = 0;
    for (let i = 0; i < W.paint.length; i++) if (W.paint[i] === v) n++;
    return n;
  }
  return 0;
}

// Se terminó el tiempo: se ordena por puntaje (y en el fútbol, por equipo)
export function finishByScore(g, W) {
  const sc = new Map(W.cars.map((c) => [c, gameScore(W, c)]));
  if (W.game === 'futbol') {
    const [a, b] = W.goals;
    const ganador = a === b ? -1 : a > b ? 0 : 1;
    W.points = new Map();
    for (const c of W.cars) {
      // los del equipo que ganó se llevan 2, empate 1 cada uno, y el goleador 1 más
      W.points.set(c, ganador < 0 ? 1 : c.team === ganador ? 2 : 0);
    }
    const best = Math.max(...W.cars.map((c) => c.goals));
    if (best > 0) for (const c of W.cars) if (c.goals === best) W.points.set(c, W.points.get(c) + 1);
    W.rank = [...W.cars].sort((x, y) => W.points.get(y) - W.points.get(x) || y.goals - x.goals);
    ev(g, { e: 'toast', text: ganador < 0 ? `¡Empate ${a} a ${b}!` : `¡Gana el equipo ${TEAMS[ganador].name} ${Math.max(a, b)} a ${Math.min(a, b)}!`, c: ganador < 0 ? '#ffffff' : TEAMS[ganador].hex });
  } else {
    W.rank = [...W.cars].sort((x, y) => sc.get(y) - sc.get(x));
  }
  W.winner = W.rank[0];
  W.ending = 1.8; W.over = true;
}

// Saque del medio después de un gol: todos a su mitad y la pelota al centro
function kickoff(W) {
  const A = W.map, B = W.ball;
  B.x = A.w / 2; B.y = A.h / 2; B.vx = 0; B.vy = 0; B.last = null;
  const eq = [[], []];
  for (const c of W.cars) if (c.alive) eq[c.team].push(c);
  eq.forEach((lista, t) => lista.forEach((c, k) => {
    const n = lista.length;
    c.x = t === 0 ? A.w * 0.22 : A.w * 0.78;
    c.y = A.h / 2 + (k - (n - 1) / 2) * 170;
    c.a = t === 0 ? 0 : Math.PI; c.vx = c.vy = c.av = 0; c.spin = 0;
  }));
}

function stepBall(g, W, dt) {
  const A = W.map, B = W.ball;
  B.vx *= Math.exp(-BALL_DRAG * dt); B.vy *= Math.exp(-BALL_DRAG * dt);
  B.x += B.vx * dt; B.y += B.vy * dt;
  const enArco = Math.abs(B.y - A.h / 2) < A.goal / 2 - B.r * 0.3;
  // ¿gol? la pelota entera pasó la línea
  for (const lado of [0, 1]) {
    const adentro = lado === 0 ? B.x < -B.r : B.x > A.w + B.r;
    if (!enArco || !adentro) continue;
    const equipo = lado === 0 ? 1 : 0;        // el arco izquierdo es del equipo 0
    W.goals[equipo]++;
    const autor = B.last;
    if (autor && autor.team === equipo) autor.goals++;
    ev(g, { e: 'goal', t: equipo, x: r1(B.x), y: r1(B.y) });
    ev(g, { e: 'toast', text: autor ? (autor.team === equipo ? `⚽ ¡Gol de ${autor.name}!` : `⚽ Gol en contra de ${autor.name}`) : '⚽ ¡Gol!', c: TEAMS[equipo].hex });
    W.kickoff = 1.2;
    kickoff(W);
    return;
  }
  // paredes (salvo la boca del arco) y el fondo del arco
  const e = 0.78;
  // por la boca del arco la pelota pasa; en el resto de la línea de fondo rebota
  if (!enArco && B.x < B.r) { B.x = B.r; B.vx = Math.abs(B.vx) * e; }
  if (!enArco && B.x > A.w - B.r) { B.x = A.w - B.r; B.vx = -Math.abs(B.vx) * e; }
  if (B.y < B.r) { B.y = B.r; B.vy = Math.abs(B.vy) * e; }
  if (B.y > A.h - B.r) { B.y = A.h - B.r; B.vy = -Math.abs(B.vy) * e; }
  // contra los autos: la pelota pesa menos, así que sale despedida
  for (const c of W.cars) {
    if (!c.alive) continue;
    const dx = B.x - c.x, dy = B.y - c.y, d = Math.hypot(dx, dy), m = B.r + 22;
    if (d >= m || d < 1e-6) continue;
    const nx = dx / d, ny = dy / d;
    B.x = c.x + nx * m; B.y = c.y + ny * m;
    const vn = (B.vx - c.vx) * nx + (B.vy - c.vy) * ny;
    if (vn < 0) {
      const j = (-(1 + 0.85) * vn) / (1 + 1 / BALL_M);
      const extra = c.turbo > 0 ? 1.35 : 1;          // con turbo se patea más fuerte
      B.vx += (j / BALL_M) * nx * extra; B.vy += (j / BALL_M) * ny * extra;
      c.vx -= j * nx * 0.6; c.vy -= j * ny * 0.6;
      if (-vn > 250) ev(g, { e: 'kick', v: r1(-vn) });
    }
    B.last = c;
  }
}

function sumoFall(g, W, c) {
  ev(g, { e: 'splash', x: r1(c.x), y: r1(c.y), k: 0, c: c.color });
  ev(g, { e: 'sfx', s: 'fall' });
  eliminate(g, W, c, 'plataforma');
  if (c.alive) { c.x = W.map.w / 2; c.y = W.map.h / 2; c.vx = c.vy = c.av = 0; c.invuln = 1.2; }  // el último no se cae
}

function potatoBoom(g, W) {
  const c = W.potato;
  ev(g, { e: 'boom', x: r1(c.x), y: r1(c.y) });
  ev(g, { e: 'spk', x: r1(c.x), y: r1(c.y), n: 20, c: '#ff5a1a' });
  eliminate(g, W, c, 'bomba');
  W.potato = null;
}
export function givePotato(g, W, c, de) {
  W.potato = c; W.passCd = 0.7;
  c.invuln = 0;
  ev(g, { e: 'sfx', s: 'potato' });
  ev(g, { e: 'spk', x: r1(c.x), y: r1(c.y), n: 10, c: '#ff3a1a' });
  vibrate(g, c.p, [60, 40, 60]);
  if (!de) ev(g, { e: 'toast', text: `🧨 ¡${c.name} tiene la bomba!`, c: c.color });
}

// cada paso de los minijuegos (antes de las reglas)
export function stepGame(g, W, dt) {
  const A = W.map, t = W.time - W.raceStart;
  if (W.game === 'futbol') {
    if (W.kickoff > 0) W.kickoff -= dt;
    stepBall(g, W, dt);
  } else if (W.game === 'sumo') {
    W.platR = A.round * (1 - (1 - SUMO_MIN) * clamp((t - SUMO_FROM) / SUMO_LEN, 0, 1));
    // si igual nadie se cae, después de un rato la plataforma desaparece del todo
    const fin = SUMO_FROM + SUMO_LEN + 8;
    if (t > fin) W.platR = A.round * SUMO_MIN * (1 - clamp((t - fin) / 12, 0, 1));
    if (t > SUMO_FROM && !W.sdOn) { W.sdOn = true; ev(g, { e: 'toast', text: '¡La plataforma se desmorona!', c: '#ff4d4d' }); ev(g, { e: 'sfx', s: 'sudden' }); }
    stepGeysers(g, W, dt, t);
    for (const c of W.cars) {
      if (!c.alive || c.air > 0) continue;
      if (Math.hypot(c.x - A.w / 2, c.y - A.h / 2) > W.platR + CAR_R * 0.3) sumoFall(g, W, c);
    }
  } else if (W.game === 'papa') {
    W.passCd = Math.max(0, W.passCd - dt);
    const vivos = W.cars.filter((c) => c.alive);
    if (!W.potato && vivos.length > 1 && t > 1.5) {
      givePotato(g, W, vivos[Math.floor(Math.random() * vivos.length)]);
      W.potT = rand(9, 13) * (vivos.length > 3 ? 1 : 0.8);
    }
    if (W.potato) {
      if (!W.potato.alive) W.potato = null;
      else { W.potT -= dt; if (W.potT <= 0) potatoBoom(g, W); }
    }
  } else if (W.game === 'pintura') {
    for (let k = 0; k < W.cars.length; k++) {
      const c = W.cars[k];
      if (!c.alive) continue;
      const cx = Math.floor(c.x / PAINT_CELL), cy = Math.floor(c.y / PAINT_CELL);
      for (let j = cy - 1; j <= cy + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) {
        if (i < 0 || j < 0 || i >= W.pw || j >= W.ph) continue;
        const mx = (i + 0.5) * PAINT_CELL, my = (j + 0.5) * PAINT_CELL;
        if ((mx - c.x) ** 2 + (my - c.y) ** 2 < 62 * 62) W.paint[j * W.pw + i] = k + 1;
      }
    }
  } else if (W.game === 'refugio') {
    stepRefugio(g, W, dt);
  } else if (W.game === 'corona') {
    W.crownCd = Math.max(0, W.crownCd - dt);
    const cr = W.crown;
    if (cr.holder && !cr.holder.alive) dropCrown(g, W);
    if (cr.holder) cr.holder.pts += dt;
    else {
      cr.t0 = Math.max(0, cr.t0 - dt);
      if (cr.t0 <= 0) for (const c of W.cars) if (c.alive && Math.hypot(c.x - cr.x, c.y - cr.y) < CAR_R + 28) { grabCrown(g, W, c); break; }
    }
  }
}
