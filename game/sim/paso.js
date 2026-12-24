// Un paso del mundo: mueve todo (autos, poderes, proyectiles) y resuelve choques.

import { CAR_R, WALL, angNorm, clamp, elevAt, ev, project, r1, trackWalls, vibrate } from './base.js';
import { botThink } from './bots.js';
import { stepCaida, stepCamino } from './caidas.js';
import { carCollisions } from './choques.js';
import { trackTrait } from './clima.js';
import { stepCar } from './fisica.js';
import { congelar, explotar, hit } from './golpes.js';
import { stepGame } from './juegos.js';
import { endRound } from './partida.js';
import { arenaConstrain, trackConstrain, wallFx } from './pista.js';
import { MAGNET_F, MAGNET_R, MISSILE_CONE, MISSILE_TURN, barrierDist, barrierHit, rollAnti, rollItem, useAnti, useItem } from './poderes.js';
import { rules, updateCamera } from './reglas.js';

// ------------------------------------------------------------------ paso del mundo
export function stepWorld(g, W, dt) {
  W.time += dt;
  const live = g.phase === 'race' || g.phase === 'roundover' || g.phase === 'matchover';
  for (const c of W.cars) {
    if (!c.alive) continue;
    if (c.cae > 0) { if (live) stepCaida(g, W, c, dt); continue; }
    if (c.bot) botThink(W, c, dt);
    if (!live) { c.p.input.fire = false; continue; }
    if (c.p.input.fire) { c.p.input.fire = false; useItem(g, W, c); }
    if (c.p.input.fire2) { c.p.input.fire2 = false; useAnti(g, W, c); }
    stepCar(g, W, c, dt);
    if (W.game === 'sumo') {
      // la plataforma no tiene paredes: el borde de la arena es lejísimo
    } else if (W.arena) {
      const imp = arenaConstrain(c, W.map, CAR_R, 0.45);
      if (imp > 0) wallFx(g, c, c.x, c.y, imp);
      // refugios: con la lava abajo, no se puede bajar de la plataforma
    } else if (c.atj) stepCamino(g, W, c);      // por el camino de tierra de un atajo
    else trackConstrain(g, W, c);
  }
  if (live) carCollisions(g, W);
  if (live && g.phase === 'race' && !W.over && W.game !== 'race' && W.game !== 'battle') stepGame(g, W, dt);

  // cajas
  for (const b of W.boxes) {
    if (!b.active) { b.t -= dt; if (b.t <= 0) b.active = true; continue; }
    for (const c of W.cars) {
      if (!c.alive || c.item || c.roll > 0) continue;
      if ((c.x - b.x) ** 2 + (c.y - b.y) ** 2 < (CAR_R + 22) ** 2) {
        b.active = false; b.t = W.arena ? 5 : 7;
        c.roll = 0.7; c.rollItem = rollItem(W, c);
        ev(g, { e: 'pick', x: b.x, y: b.y });
        break;
      }
    }
  }

  // cajas negras (anti-poderes)
  for (const b of W.abox) {
    if (!b.active) { b.t -= dt; if (b.t <= 0) b.active = true; continue; }
    for (const c of W.cars) {
      if (!c.alive || c.anti) continue;
      if ((c.x - b.x) ** 2 + (c.y - b.y) ** 2 < (CAR_R + 22) ** 2) {
        b.active = false; b.t = W.arena ? 8 : 11;
        c.anti = rollAnti();
        ev(g, { e: 'apick', x: b.x, y: b.y });
        vibrate(g, c.p, 40);
        break;
      }
    }
  }

  // ganchos: la soga sale, engancha y te lleva hasta el otro auto
  for (let i = W.hooks.length - 1; i >= 0; i--) {
    const h = W.hooks[i];
    h.t += dt; h.life -= dt;
    const c = h.owner, o = h.target;
    const dx = o.x - c.x, dy = o.y - c.y, d = Math.hypot(dx, dy) || 1;
    if (h.life <= 0 || !c.alive || !o.alive || c.spin > 0 || d > 2600) { W.hooks.splice(i, 1); continue; }
    if (d < 110) {                                  // llegó: lo suelta con envión
      c.turbo = Math.max(c.turbo, 0.5);
      ev(g, { e: 'sfx', s: 'hookHit' });
      vibrate(g, c.p, 60);
      W.hooks.splice(i, 1); continue;
    }
    if (h.t > 0.18) {                               // la soga tardó en llegar
      if (!h.hit) { h.hit = true; ev(g, { e: 'spk', x: r1(o.x), y: r1(o.y), n: 8, c: '#ffd34d' }); }
      const nx = dx / d, ny = dy / d;
      const want = 1300 * (c.offroad ? 0.7 : 1);
      const k = Math.min(1, 3.4 * dt);
      c.vx += (nx * want - c.vx) * k;
      c.vy += (ny * want - c.vy) * k;
      c.a = angNorm(c.a + clamp(angNorm(Math.atan2(ny, nx) - c.a), -5 * dt, 5 * dt));
      c.av *= 0.82;
    }
  }

  // bolas de hielo
  for (let i = W.hielos.length - 1; i >= 0; i--) {
    const m = W.hielos[i];
    m.age += dt; m.life -= dt;
    // (en la pista sigue la calle de a poco, como el misil que perdió el objetivo)
    // (por el mismo carril por el que se tiró: no se va al medio de la calle)
    if (!W.arena && m.age > 0.1) { const T = W.map, k = (m.seg + 10) % T.N, kx = T.xs[k] - T.ty[k] * m.lat, ky = T.ys[k] + T.tx[k] * m.lat; m.a = angNorm(m.a + clamp(angNorm(Math.atan2(ky - m.y, kx - m.x) - m.a), -2.2 * dt, 2.2 * dt)); }
    m.x += Math.cos(m.a) * m.v * dt; m.y += Math.sin(m.a) * m.v * dt;
    let boom = m.life <= 0;
    if (!W.arena) {
      const pr = project(W.map, m.x, m.y, m.seg, 10);
      m.seg = pr.seg; m.z = elevAt(W.map, pr.s);
      if (Math.abs(pr.lat) > (trackWalls(W.map, pr.s)[pr.lat < 0 ? 0 : 1] || WALL) - 4) boom = true;
    } else {
      const o = { x: m.x, y: m.y, vx: 0, vy: 0 };
      arenaConstrain(o, W.map, 6, 0);
      if (Math.abs(o.x - m.x) > 0.01 || Math.abs(o.y - m.y) > 0.01) boom = true;
    }
    for (const c of W.cars) {
      if (!c.alive || (c === m.owner && m.age < 0.5) || Math.abs(c.z - (m.z || 0)) > 35) continue;
      if ((c.x - m.x) ** 2 + (c.y - m.y) ** 2 < (CAR_R + 12) ** 2) { boom = true; break; }
    }
    if (boom) { congelar(g, W, m); W.hielos.splice(i, 1); }
  }
  // misiles
  for (let i = W.missiles.length - 1; i >= 0; i--) {
    const m = W.missiles[i];
    m.age += dt; m.life -= dt;
    // dirigido, pero no tanto: gira despacio y sólo mientras tenga al objetivo
    // más o menos de frente; si lo esquivás de costado, lo pierde para siempre
    let sigue = false;
    if (m.target && m.target.alive && m.age > 0.12 && !m.perdido) {
      const want = Math.atan2(m.target.y - m.y, m.target.x - m.x);
      const err = angNorm(want - m.a);
      if (Math.abs(err) < MISSILE_CONE) { m.a += clamp(err, -MISSILE_TURN * dt, MISSILE_TURN * dt); sigue = true; }
      else m.perdido = true;
    }
    if (!sigue && !W.arena && m.age > 0.12) {
      const T = W.map, k = (m.seg + 10) % T.N;
      m.a += clamp(angNorm(Math.atan2(T.ys[k] - m.y, T.xs[k] - m.x) - m.a), -3 * dt, 3 * dt);
    }
    m.a = angNorm(m.a);
    m.x += Math.cos(m.a) * m.v * dt; m.y += Math.sin(m.a) * m.v * dt;
    let boom = m.life <= 0;
    if (!W.arena) {
      const pr = project(W.map, m.x, m.y, m.seg, 10);
      m.seg = pr.seg;
      m.z = elevAt(W.map, pr.s);
      if (Math.abs(pr.lat) > WALL - 4) boom = true;
    } else {
      const o = { x: m.x, y: m.y, vx: 0, vy: 0 };
      arenaConstrain(o, W.map, 6, 0);
      if (Math.abs(o.x - m.x) > 0.01 || Math.abs(o.y - m.y) > 0.01) boom = true;
    }
    for (const c of W.cars) {
      if (!c.alive || (c === m.owner && m.age < 0.5)) continue;
      if (Math.abs(c.z - (m.z || 0)) > 35) continue;
      if ((c.x - m.x) ** 2 + (c.y - m.y) ** 2 < (CAR_R + 9) ** 2) { hit(g, W, c, 'missile', m.x - Math.cos(m.a) * 30, m.y - Math.sin(m.a) * 30); boom = true; break; }
    }
    if (boom) { ev(g, { e: 'boom', x: r1(m.x), y: r1(m.y) }); W.missiles.splice(i, 1); }
  }

  // minas
  for (let i = W.mines.length - 1; i >= 0; i--) {
    const m = W.mines[i];
    m.arm -= dt; m.ownArm -= dt; m.life -= dt;
    let boom = false;
    for (const c of W.cars) {
      if (!c.alive) continue;
      if (c.air > 0) continue;                   // la mina no alcanza al que está volando
      if (c === m.owner ? m.ownArm > 0 : m.arm > 0) continue;
      if (Math.abs(c.z - m.z) > 30) continue;
      if ((c.x - m.x) ** 2 + (c.y - m.y) ** 2 < (CAR_R + 13) ** 2) { explotar(g, W, m.x, m.y, m.z, c); boom = true; break; }
    }
    for (const o of W.missiles) if ((o.x - m.x) ** 2 + (o.y - m.y) ** 2 < 24 * 24) boom = true;
    if (boom) { ev(g, { e: 'boom', x: r1(m.x), y: r1(m.y) }); W.mines.splice(i, 1); }
    else if (m.life <= 0) { ev(g, { e: 'spk', x: r1(m.x), y: r1(m.y), n: 6, c: '#888888' }); W.mines.splice(i, 1); }
  }

  // aceite
  for (let i = W.oils.length - 1; i >= 0; i--) {
    const o = W.oils[i];
    o.life -= dt; o.ownT -= dt;
    if (o.life <= 0) { W.oils.splice(i, 1); continue; }
    for (const c of W.cars) {
      if (!c.alive || c.spin > 0 || c.air > 0 || (c === o.owner && o.ownT > 0)) continue;
      if (Math.abs(c.z - o.z) > 30) continue;
      if ((c.x - o.x) ** 2 + (c.y - o.y) ** 2 < (o.r + 6) ** 2) hit(g, W, c, 'oil', o.x, o.y);
    }
  }

  // imán: los que están cerca vienen hacia el que lo usó
  for (const c of W.cars) {
    if (!c.alive || c.magnet <= 0) continue;
    for (const o of W.cars) {
      if (o === c || !o.alive || o.air > 0 || Math.abs(o.z - c.z) > 40) continue;
      const dx = c.x - o.x, dy = c.y - o.y, d = Math.hypot(dx, dy);
      if (d > MAGNET_R || d < 50) continue;
      const k = (o.shield > 0 ? 0.3 : 1) * MAGNET_F * (1 - d / MAGNET_R) * dt;
      o.vx += (dx / d) * k; o.vy += (dy / d) * k;
    }
  }
  // cadenas: una soga elástica; si se estira, tira de los dos (y el más rápido arrastra al otro)
  for (let i = W.chains.length - 1; i >= 0; i--) {
    const ch = W.chains[i], a = ch.a, b = ch.b;
    ch.life -= dt;
    if (ch.life <= 0 || !a.alive || !b.alive || a.spin > 0 && b.spin > 0) { W.chains.splice(i, 1); continue; }
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
    if (d > 900) { W.chains.splice(i, 1); ev(g, { e: 'spk', x: r1((a.x + b.x) / 2), y: r1((a.y + b.y) / 2), n: 10, c: '#cccccc' }); continue; }
    if (d <= ch.len) continue;
    const nx = dx / d, ny = dy / d, estira = d - ch.len;
    const rv = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    const j = (estira * 16 + Math.max(0, rv) * 3) * dt;   // resorte + amortiguador
    a.vx += nx * j; a.vy += ny * j; b.vx -= nx * j; b.vy -= ny * j;
  }

  // barreras: una valla cruzada que se choca como una pared (y un misil la rompe)
  for (let i = W.barriers.length - 1; i >= 0; i--) {
    const b = W.barriers[i];
    b.life -= dt; b.ownT -= dt;
    let rota = b.life <= 0;
    for (const m of W.missiles) if (barrierDist(b, m.x, m.y) < 8) rota = true;
    if (rota) { ev(g, { e: 'spk', x: r1(b.x), y: r1(b.y), n: 12, c: '#f2701a' }); W.barriers.splice(i, 1); continue; }
    for (const c of W.cars) {
      if (!c.alive || c.air > 0 || (c === b.owner && b.ownT > 0) || Math.abs(c.z - b.z) > 30) continue;
      barrierHit(g, c, b);
    }
  }

  // humo: el que está adentro de la nube no ve nada (y un rato más al salir)
  for (let i = W.smokes.length - 1; i >= 0; i--) {
    const s = W.smokes[i];
    s.life -= dt; s.ownT -= dt;
    if (s.life <= 0) { W.smokes.splice(i, 1); continue; }
    const r = s.r * Math.min(1, s.life / 1.5 + 0.4);   // al final se va disipando
    for (const c of W.cars) {
      if (!c.alive || (c === s.owner && s.ownT > 0) || Math.abs(c.z - s.z) > 40) continue;
      if ((c.x - s.x) ** 2 + (c.y - s.y) ** 2 < r * r) c.smk = 1.2;
    }
  }

  // bombas de lava: avisan dónde van a caer y después revientan
  for (let i = W.bombs.length - 1; i >= 0; i--) {
    const b = W.bombs[i];
    b.t -= dt;
    if (b.t > 0) continue;
    ev(g, { e: 'boom', x: r1(b.x), y: r1(b.y) });
    ev(g, { e: 'spk', x: r1(b.x), y: r1(b.y), n: 14, c: '#ff7a1a' });
    for (const c of W.cars) {
      if (!c.alive || c.air > 0 || Math.abs(c.z - (b.z || 0)) > 40) continue;
      if ((c.x - b.x) ** 2 + (c.y - b.y) ** 2 < (b.r + CAR_R) ** 2) hit(g, W, c, 'mine', b.x, b.y);
    }
    W.bombs.splice(i, 1);
  }

  if (live && g.phase === 'race' && W.trait) trackTrait(g, W, dt);
  if (!W.arena) updateCamera(W, dt, live);
  if (g.phase === 'race' && !W.over) rules(g, W, dt);
  if (W.ending > 0) { W.ending -= dt; if (W.ending <= 0) endRound(g); }
}
