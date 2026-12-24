// El auto contra la pista: bordes, peligros, sólidos (Tracks.solidos), postes e islas.

import Tracks from '../../shared/tracks.js';
import { BRIDGE_FUNNEL, CAR_R, CURB, LEV_ANG, LEV_RAMPA, RAMP_H, RAMP_LEN, ROAD, WALL, clamp, desvioAt, elevAt, ev, forkHalf, hieloAt, holeGap, levadizoAt, narrowHalf, onRamp, pointAt, project, r1, spanAt, vibrate, zoneK, zoneRoad, zoneWall } from './base.js';
import { entrarCamino, saltoAtajo, sinPiso } from './caidas.js';
import { eliminate, hit } from './golpes.js';
import { CRESTA_G, LOMA_H, RAMP_KICK, lanzar, launch, volarCresta } from './vuelo.js';

export function wallFx(g, c, x, y, vn) {
  if (vn < 140 || c.fxT > 0) return;
  c.fxT = 0.12;
  ev(g, { e: 'spk', x: r1(x), y: r1(y), n: Math.min(14, Math.round(vn / 40)) });
  ev(g, { e: 'thud', v: r1(vn) });
}

// Pozos, agua, rampas, puentes y bifurcaciones. Devuelve hasta dónde llega la
// baranda en este punto, o -1 si el auto se acaba de caer.
// Media calle cortada (troncos, rocas, contenedores, vallas de obra). Es un
// bloque en coordenadas de pista: te saca por la cara más cercana.
function blockHit(g, W, c, pr, f) {
  const T = W.map, R = CAR_R * 0.8;
  let ds = pr.s - (f.s0 + f.len / 2);
  if (ds > T.L / 2) ds -= T.L; else if (ds < -T.L / 2) ds += T.L;
  const hl = f.len / 2 + R;
  if (Math.abs(ds) >= hl || pr.lat <= f.la - R || pr.lat >= f.lb + R) return;
  // [profundidad, eje: 0 lateral / 1 a lo largo, signo]
  const opts = [[hl - ds, 1, 1], [ds + hl, 1, -1]];
  if (f.la > -1e3) opts.push([pr.lat - (f.la - R), 0, -1]);
  if (f.lb < 1e3) opts.push([f.lb + R - pr.lat, 0, 1]);
  let best = opts[0];
  for (const o of opts) if (o[0] < best[0]) best = o;
  const nx = (best[1] ? pr.ux : pr.nx) * best[2], ny = (best[1] ? pr.uy : pr.ny) * best[2];
  c.x += nx * best[0]; c.y += ny * best[0];
  const vn = c.vx * nx + c.vy * ny;
  if (vn < 0) {
    c.vx -= nx * vn * 1.4; c.vy -= ny * vn * 1.4;
    c.vx *= 0.92; c.vy *= 0.92;
    wallFx(g, c, c.x - nx * CAR_R, c.y - ny * CAR_R, -vn);
    if (best[1] && -vn > 260) vibrate(g, c.p, 60);   // de frente contra la valla
  }
  // de frente, la punta del bloque te desvía hacia el lado libre: si no, con el
  // motor empujando y sin velocidad para doblar te quedarías clavado ahí
  if (best[1]) {
    const open = -f.side;
    // (sólo hasta ir de costado a 80: sumarlo en cada cuadro de contacto te disparaba)
    const vl = (c.vx * pr.nx + c.vy * pr.ny) * open;
    if (vl < 80) { c.vx += pr.nx * open * (80 - vl); c.vy += pr.ny * open * (80 - vl); }
    c.x += pr.nx * open * 2; c.y += pr.ny * open * 2;
  }
}

// Un poste suelto (bolardo, roca, fuente, pila de contenedores): rebota en redondo.
const PUENTE_ABIERTO = 20;           // desde esta altura, el puente sobre la pista no tiene baranda
// Chocar contra una forma de Tracks.solidos: la forma dice dónde está; ef, qué
// le hace al auto además de frenarlo
const SOLIDOS = Tracks.CHOCAN;
function chocarSolido(g, W, c, pr, S) {
  if (S.ef === 'golpe') {
    // una roca que cruza rodando: no empuja, te tira (trompo y empujón)
    if ((c.x - S.x) ** 2 + (c.y - S.y) ** 2 < (S.r + CAR_R * 0.8) ** 2 && c.invuln <= 0) {
      hit(g, W, c, 'mine', S.x, S.y);
      ev(g, { e: 'boom', x: r1(c.x), y: r1(c.y) });
    }
    return;
  }
  const ax = c.x, ay = c.y;
  if (S.k === 'isla') { islaHit(g, W, c, pr, S); return; }
  if (S.k === 'tramo') blockHit(g, W, c, pr, S);
  else postHit(g, c, S.k === 'caja' ? { x: S.x, y: S.y, forma: S } : { x: S.x, y: S.y, r: S.r });
  if (c.x === ax && c.y === ay) return;
  if (S.ef === 'tren') {
    // si el tren te agarró, te revolea para su lado
    if (c.invuln > 0) return;
    // el tren no te empuja: te arrolla (el escudo te salva una vez: salís revoleado)
    const sg = Math.sign(S.vl), nx = S.nx != null ? S.nx : pr.nx, ny = S.ny != null ? S.ny : pr.ny;   // (para donde va el tren)
    ev(g, { e: 'sfx', s: 'trainHit' });
    if (!hit(g, W, c, 'wave', c.x - nx * sg * 60, c.y - ny * sg * 60)) { c.vx += nx * S.vl * 0.6; c.vy += ny * S.vl * 0.6; c.invuln = 0.8; return; }
    c.vx += nx * S.vl * 0.6; c.vy += ny * S.vl * 0.6;
    ev(g, { e: 'boom', x: r1(c.x), y: r1(c.y) });
    eliminate(g, W, c, 'tren');
  } else if (S.ef === 'vehiculo') {
    // lo arrastra un poco (anda); de frente y rápido, un golpe de verdad
    const hx = Math.cos(S.a), hy = Math.sin(S.a);
    c.vx += (S.vx - c.vx) * 0.25; c.vy += (S.vy - c.vy) * 0.25;
    if ((c.vx * hx + c.vy * hy) < -100 && Math.hypot(c.vx - S.vx, c.vy - S.vy) > 420 && c.invuln <= 0) hit(g, W, c, 'wave', S.x, S.y);
  } else if (S.ef === 'aplasta') {
    // la bola te pasa por arriba: trompo y empujón para adelante
    if (c.invuln > 0) return;
    hit(g, W, c, 'mine', S.x - S.ux * 30, S.y - S.uy * 30);
    c.vx += S.ux * S.v * 0.6; c.vy += S.uy * S.v * 0.6;
  }
}
// la isla del medio de una bifurcación (puede estar corrida para un costado)
function islaHit(g, W, c, pr, S) {
  const d = spanAt(W.map, pr.s, S);
  if (d < 0) return;
  const half = forkHalf(S.fk, d) + CAR_R * 0.6, rl = pr.lat - S.off;
  if (Math.abs(rl) >= half) return;
  const sg = rl >= 0 ? 1 : -1, nx = pr.nx * sg, ny = pr.ny * sg;
  const pen = half - Math.abs(rl);
  c.x += nx * pen; c.y += ny * pen;
  const vn = c.vx * nx + c.vy * ny;
  if (vn < 0) {
    c.vx -= nx * vn * 1.3; c.vy -= ny * vn * 1.3;
    c.vx *= 0.98; c.vy *= 0.98;
    wallFx(g, c, c.x - nx * CAR_R, c.y - ny * CAR_R, -vn);
  }
}
function postHit(g, c, f) {
  let nx, ny;
  const dx = c.x - f.x, dy = c.y - f.y;
  if (f.forma && f.forma.k === 'caja') {
    // caja girada (la misma que se dibuja): el punto de la caja más cercano al auto
    const F = f.forma, ca = Math.cos(F.a), sa = Math.sin(F.a), R = CAR_R * 0.8;
    const u = dx * ca + dy * sa, v = -dx * sa + dy * ca;
    if (Math.abs(u) >= F.hx + R || Math.abs(v) >= F.hz + R) return;
    const qu = clamp(u, -F.hx, F.hx), qv = clamp(v, -F.hz, F.hz), du = u - qu, dv = v - qv, d = Math.hypot(du, dv);
    let lu, lv, pen;
    if (d > 1e-6) { if (d >= R) return; lu = du / d; lv = dv / d; pen = R - d; }
    else {
      // (el centro quedó adentro: sale por el lado más cercano)
      const eu = F.hx - Math.abs(u), evv = F.hz - Math.abs(v);
      if (eu < evv) { lu = Math.sign(u) || 1; lv = 0; pen = eu + R; } else { lu = 0; lv = Math.sign(v) || 1; pen = evv + R; }
    }
    nx = lu * ca - lv * sa; ny = lu * sa + lv * ca;
    c.x += nx * pen; c.y += ny * pen;
  } else {
    const r = f.forma ? f.forma.r : f.r, d = Math.hypot(dx, dy), m = r + CAR_R * 0.8;
    if (d >= m || d < 1e-6) return;
    nx = dx / d; ny = dy / d;
    c.x = f.x + nx * m; c.y = f.y + ny * m;
  }
  const vn = c.vx * nx + c.vy * ny;
  if (vn < 0) {
    c.vx -= nx * vn * 1.45; c.vy -= ny * vn * 1.45;
    c.vx *= 0.93; c.vy *= 0.93;
    wallFx(g, c, c.x - nx * CAR_R, c.y - ny * CAR_R, -vn);
  }
}

// Devuelve los bordes [izquierdo, derecho] en este punto, o null si el auto se
// acaba de caer. Cada costado puede tener su propio borde (desvíos, costa).
// el agarre de cada bioma (el del tema)
const BIOME_GRIP = Object.fromEntries(Object.entries(Tracks.THEMES).map(([k, v]) => [k, v.grip || 1]));
function trackHazards(g, W, c, pr) {
  const T = W.map;
  let limL = WALL - CAR_R * 0.8, limR = limL;
  c.surf = 1; c.surfMax = 1; c.roadL = ROAD; c.roadR = ROAD;
  const tt = W.raceStart ? W.time - W.raceStart : 0;     // tiempo de carrera: mueve trenes, pistones...
  if (!c.air) c.z = Tracks.sueloAt(T, pr.s, pr.lat, tt);   // el piso compartido (puentes, rampas, la hoja del levadizo)
  // el puente que pasa por encima de la pista no tiene baranda: si te pasás del
  // borde del tablero, te caés hasta el piso de abajo
  const elev = T.elev ? elevAt(T, pr.s) : 0;
  if (elev > PUENTE_ABIERTO) {
    limL = limR = WALL + 60;
    if (c.air <= 0 && Math.abs(pr.lat) > WALL + 12) { sinPiso(g, W, c, 'puente'); return null; }
  }
  // en los mapas grandes: la pendiente y el bioma
  if (T.terreno) {
    const i = pr.seg, j = (i + 4) % T.N;
    if (T.alt) {
      let ds = T.cum[j] - T.cum[i]; if (ds <= 0) ds += T.L;
      const pend = (T.alt[j] - T.alt[i]) / ds;         // + subiendo, - bajando
      const dir = c.vx * T.tx[i] + c.vy * T.ty[i] >= 0 ? 1 : -1;
      c.surfMax *= clamp(1 - pend * dir * 2.6, 0.78, 1.18);
      // la cresta: si llegás muy rápido arriba de una loma, el auto se despega del piso
      if (T.cresta && c.air <= 0 && !(c.crestaT > 0) && T.cresta[i] > 0) {
        const sp = Math.hypot(c.vx, c.vy), ex = sp * sp * T.cresta[i] - CRESTA_G;
        if (ex > 0) volarCresta(g, c, ex);
      }
    }
    if (T.biome) c.surf *= (BIOME_GRIP[T.biomeKeys[T.biome[i]]] || 1) / (BIOME_GRIP[T.themeKey] || 1);
  }
  // faroles y árboles: se chocan como un poste (salvo volando o pasando por un puente arriba)
  if (T.props && c.air <= 0 && (c.z || 0) < 30) {
    for (const p of T.props) {
      let ds = Math.abs(p.s - pr.s); if (ds > T.L / 2) ds = T.L - ds;
      if (ds < p.r + CAR_R * 2) postHit(g, c, p);
    }
  }
  if (!T.feats || !T.feats.length) return [limL, limR];
  const air = c.air > 0;
  const ad = Math.abs(pr.lat);
  for (const f of T.feats) {
    if (f.t === 'hole') {
      if (air) continue;
      if (Math.abs(holeGap(T, pr.s, f)) < f.r + CAR_R
        && (c.x - f.x) ** 2 + (c.y - f.y) ** 2 < (f.r + CAR_R * 0.2) ** 2) { sinPiso(g, W, c, f.fall); return null; }
      continue;
    }
    // ---- todo lo que se choca (bloques, postes, pistones, barreras, el tren, el
    // autoelevador, el tráfico, la bola, las rocas) sale de UNA lista: Tracks.solidos.
    // Acá no se escribe ninguna forma: sólo qué le pasa al auto al chocarla.
    if (SOLIDOS.has(f.t)) {
      // (en el aire no se choca nada, salvo la isla: tiene casas, árboles, una fuente)
      if ((air && f.t !== 'fork') || (f.t === 'trafico' && (c.z || 0) > 30)) continue;
      const alc = Tracks.alcanceSolido(f);
      if (alc && spanAt(T, pr.s, alc) < 0) continue;
      for (const S of Tracks.solidos(T, f, tt)) chocarSolido(g, W, c, pr, S);
      continue;
    }
    if (f.t === 'hielofino') {
      if (air || hieloAt(f, tt) < 1) continue;
      if (Math.abs(holeGap(T, pr.s, f)) < f.r + CAR_R && (c.x - f.x) ** 2 + (c.y - f.y) ** 2 < (f.r + CAR_R * 0.2) ** 2) { sinPiso(g, W, c, 'hielo'); return null; }
      continue;
    }
    if (f.t === 'atajo') {
      // el hueco en la baranda (en las dos puntas, si es un camino): por ahí se
      // sale; en el salto, la banquina es la rampa y del borde se vuela
      for (let pu = 0; pu < (f.modo === 'camino' ? 2 : 1); pu++) {
        const sg = pu ? f.sgB : f.sg, d = spanAt(T, pr.s, pu ? { s0: f.s0B, len: f.len } : f);
        if (d < 0 || Math.min(d, f.len - d) < 24) continue;
        const lat = pr.lat * sg;
        // (la rampa y la boca del camino no cuentan como fuera de la calle)
        if (sg > 0) { limR = WALL + 400; c.roadR = Math.max(c.roadR, WALL + 20); } else { limL = WALL + 400; c.roadL = Math.max(c.roadL, WALL + 20); }
        if (air) continue;
        if (f.modo === 'camino') {
          if (lat > WALL + 6) { entrarCamino(c, f, pu); return null; }
          continue;
        }
        if (lat > ROAD + CURB) c.z = Math.max(c.z || 0, Tracks.ATAJO_RAMPA * clamp((lat - ROAD - CURB) / (WALL - ROAD - CURB), 0, 1));
        if (lat > WALL - 6) { saltoAtajo(g, W, c, f); return null; }
      }
      continue;
    }
    if (f.t === 'pad') {
      // franja turbo: pasar por arriba te da un empujón
      if (!air && ad < ROAD && spanAt(T, pr.s, f) >= 0 && c.turbo < 0.55) {
        if (c.turbo <= 0) ev(g, { e: 'sfx', s: 'pad' });
        c.turbo = 0.7;
      }
      continue;
    }
    if (f.t === 'desvio') {
      const d = spanAt(T, pr.s, f);
      if (d < 0) continue;
      const D = desvioAt(f, d), rl = pr.lat * f.sg;
      // la pared de afuera se corre con el carril; la isla, en el medio
      if (f.sg > 0) { limR = Math.max(limR, D.out - CAR_R * 0.8); c.roadR = Math.max(c.roadR, D.out - 30); }
      else { limL = Math.max(limL, D.out - CAR_R * 0.8); c.roadL = Math.max(c.roadL, D.out - 30); }
      if (D.isla) {
        const centro = (D.a + D.b) / 2, half = (D.b - D.a) / 2 + CAR_R * 0.6;
        if (Math.abs(rl - centro) < half) {
          const lado = (rl >= centro ? 1 : -1) * f.sg, nx = pr.nx * lado, ny = pr.ny * lado;
          const pen = half - Math.abs(rl - centro);
          c.x += nx * pen; c.y += ny * pen;
          const vn = c.vx * nx + c.vy * ny;
          if (vn < 0) { c.vx -= nx * vn * 1.3; c.vy -= ny * vn * 1.3; c.vx *= 0.97; c.vy *= 0.97; wallFx(g, c, c.x - nx * CAR_R, c.y - ny * CAR_R, -vn); }
        }
      }
      continue;
    }
    if (f.t === 'levadizo') {
      const d = spanAt(T, pr.s, f);
      if (d < 0) continue;
      const lv = levadizoAt(f, tt);
      if (lv.a < 0.08) continue;
      // cada hoja es un plano que gira en su bisagra: a d de la bisagra está a
      // d·tan(ángulo) de altura (hasta la punta). Poco levantada es una rampa;
      // empinada, una pared.
      const th = lv.a * LEV_ANG, tg = Math.tan(th), z = c.z || 0;
      const pared = th > LEV_RAMPA;
      if (d < lv.tip) {
        const h = d * tg;
        if (pared && (!air || z < h + 4)) {
          // contra la hoja: vuelve a la bisagra y rebota (aunque haya estado
          // subiendo cuando se empinó: se resbala para atrás)
          const p = pointAt(T, f.s0), back = d + CAR_R * 0.9;
          c.x -= p.ux * back; c.y -= p.uy * back;
          const vn = c.vx * p.ux + c.vy * p.uy;
          if (vn > 0) { c.vx -= p.ux * vn * 1.4; c.vy -= p.uy * vn * 1.4; wallFx(g, c, c.x + p.ux * CAR_R, c.y + p.uy * CAR_R, vn); }
          if (air) { c.air = 0; c.z = 0; c.airBal = false; }
          continue;
        }
        if (!air) {
          c.z = h;                                  // va subiendo por la hoja
          if (d > lv.tip - 40) {
            const sp = Math.hypot(c.vx, c.vy);
            // sale de la punta con la inclinación de la hoja (y lo que traía)
            if (sp > 150) lanzar(g, c, lv.tip * tg, sp * Math.sin(th) * 1.1, f);
          }
        }
        continue;
      }
      const dl = f.len - d;                         // desde la bisagra de enfrente
      if (dl < lv.tip) {
        const h = dl * tg;
        // la hoja de enfrente: el que la choca de frente (o vuela más bajo que
        // ella) se va al agua; si es rampa, baja por ella
        if (air && z < h - 6 && pared) { sinPiso(g, W, c, f.fall); return null; }
        if (!air) {
          if (pared) { sinPiso(g, W, c, f.fall); return null; }
          c.z = h;
        }
        continue;
      }
      // entre las dos puntas, el canal
      if (c.air <= 0) { sinPiso(g, W, c, f.fall); return null; }
      continue;
    }
    if (f.t === 'water') {
      // (si el corte es sólo del camino del medio, el que va por el desvío pasa de largo)
      if (f.solo && (pr.lat < f.solo[0] || pr.lat > f.solo[1])) continue;
      // sólo despega el que entra por la rampa; al costado, la calle se corta
      // la rampa: va subiendo por ella y sale volando del labio, con la velocidad
      // que traía y el ángulo de la rampa (si va lento, no llega al otro lado)
      if (!air && onRamp(f, pr.lat)) {
        const dr = spanAt(T, pr.s, f.ramp);
        if (dr >= 0) {
          c.z = Math.max(c.z || 0, RAMP_H * Math.pow(dr / RAMP_LEN, 1.6));
          const ad = c.vx * pr.ux + c.vy * pr.uy;       // (para adelante)
          if (dr > RAMP_LEN - 12 && ad > 140) lanzar(g, c, RAMP_H, ad * RAMP_KICK, f);
        }
      }
      if (!air && f.land) { const dl = spanAt(T, pr.s, f.land); if (dl >= 0) c.z = Math.max(c.z || 0, RAMP_H * Math.pow(1 - dl / f.land.len, 1.3)); }
      // (entre techos, el pasillo está ~76 más abajo: ahí se estrella)
      if (c.air <= 0 && spanAt(T, pr.s, f) >= 0) { sinPiso(g, W, c, f.fall); return null; }
      // salto en diagonal: del otro lado, fuera del aterrizaje firme, sigue el agua
      if (f.pad && c.air <= 0) {
        const dp = spanAt(T, pr.s, f.pad);
        if (dp >= 0) { const [lo, hi] = Tracks.padBorde(f.pad, dp); if (pr.lat < lo || pr.lat > hi) { sinPiso(g, W, c, f.fall); return null; } }
      }
      continue;
    }
    if (f.t === 'loma') {
      // a toda velocidad, la loma te hace pegar un saltito
      if (!air && spanAt(T, pr.s, f) >= 0) { const sp = Math.hypot(c.vx, c.vy); if (sp > 280) launch(g, c, sp, 20, LOMA_H, 0.4); }
      continue;
    }
    const d = spanAt(T, pr.s, f);
    if (d < 0) continue;
    if (f.t === 'surface') {
      if (!air && ad < ROAD + CURB + 20) { c.surf *= f.grip; c.surfMax *= f.max; }
    } else if (f.t === 'narrow') {
      const h = narrowHalf(f, d) - CAR_R * 0.8;
      limL = Math.min(limL, h); limR = Math.min(limR, h);
    } else if (f.t === 'zone') {
      // otro lugar: cambia el ancho de lo manejable, el borde y el piso. Una
      // plaza o un desvío pueden abrirse más allá de la pared común.
      const k = zoneK(f, d);
      c.roadL = zoneRoad(f, d, -1); c.roadR = zoneRoad(f, d, 1);
      limL = zoneWall(f, d, -1) - CAR_R * 0.8; limR = zoneWall(f, d, 1) - CAR_R * 0.8;
      if (!air && (pr.lat < 0 ? -pr.lat < c.roadL + CURB : pr.lat < c.roadR + CURB)) {
        c.surf *= 1 + (f.grip - 1) * k;
        c.surfMax *= 1 + (f.max - 1) * k;
      }
      // la costa no tiene pared del lado del mar
      if (f.open && !air && k > 0.5 && (f.both ? Math.abs(pr.lat) : pr.lat * f.side) > f.edge) { sinPiso(g, W, c, f.fall); return null; }
    } else if (f.t === 'bridge') {
      // en las puntas las barandas se cierran en embudo; en el medio no hay nada
      const borde = Math.min(d, f.len - d);
      if (borde < BRIDGE_FUNNEL) {
        const t = 1 - borde / BRIDGE_FUNNEL;
        limL = Math.min(limL, f.w + (limL - f.w) * t); limR = Math.min(limR, f.w + (limR - f.w) * t);
      } else if (!air && ad > f.w + CAR_R * 0.4) { sinPiso(g, W, c, f.fall); return null; }
    }
  }
  return [limL, limR];
}

export function trackConstrain(g, W, c) {
  const T = W.map;
  const pr = project(T, c.x, c.y, c.seg, 8);
  let ds = pr.s - c.s;
  if (ds > T.L / 2) ds -= T.L; else if (ds < -T.L / 2) ds += T.L;
  c.prog += ds; c.s = pr.s; c.seg = pr.seg;
  const lims = trackHazards(g, W, c, pr);
  if (!lims) return;
  const lim = pr.lat < 0 ? lims[0] : lims[1];
  const ad = Math.abs(pr.lat);
  c.offroad = c.air <= 0 && ad > (pr.lat < 0 ? c.roadL : c.roadR) + CURB * 0.6;
  if (ad > lim) {
    const sg = Math.sign(pr.lat), nx = pr.nx * sg, ny = pr.ny * sg;
    c.x -= nx * (ad - lim); c.y -= ny * (ad - lim);
    const vn = c.vx * nx + c.vy * ny;
    if (vn > 0) {
      c.vx -= nx * vn * 1.35; c.vy -= ny * vn * 1.35;
      c.vx *= 0.97; c.vy *= 0.97;
      wallFx(g, c, c.x + nx * CAR_R, c.y + ny * CAR_R, vn);
    }
  }
}

export function arenaConstrain(o, A, r, bounce) {
  let impact = 0;
  const wall = (nx, ny) => {
    const vn = o.vx * nx + o.vy * ny;
    if (vn < 0) { o.vx -= (1 + bounce) * vn * nx; o.vy -= (1 + bounce) * vn * ny; impact = Math.max(impact, -vn); }
  };
  if (o.x < r) { o.x = r; wall(1, 0); }
  if (o.x > A.w - r) { o.x = A.w - r; wall(-1, 0); }
  if (o.y < r) { o.y = r; wall(0, 1); }
  if (o.y > A.h - r) { o.y = A.h - r; wall(0, -1); }
  for (const k of A.circles) {
    const dx = o.x - k.x, dy = o.y - k.y, d = Math.hypot(dx, dy), m = k.r + r;
    if (d < m && d > 0) { const nx = dx / d, ny = dy / d; o.x = k.x + nx * m; o.y = k.y + ny * m; wall(nx, ny); }
  }
  for (const q of A.rects) {
    const cx = clamp(o.x, q.x, q.x + q.w), cy = clamp(o.y, q.y, q.y + q.h);
    const dx = o.x - cx, dy = o.y - cy, d2 = dx * dx + dy * dy;
    if (d2 < r * r) {
      let nx, ny;
      if (d2 > 1e-6) { const d = Math.sqrt(d2); nx = dx / d; ny = dy / d; o.x = cx + nx * r; o.y = cy + ny * r; }
      else {
        const opts = [[o.x - q.x, -1, 0], [q.x + q.w - o.x, 1, 0], [o.y - q.y, 0, -1], [q.y + q.h - o.y, 0, 1]].sort((a, b) => a[0] - b[0]);
        nx = opts[0][1]; ny = opts[0][2];
        o.x += nx * (opts[0][0] + r); o.y += ny * (opts[0][0] + r);
      }
      wall(nx, ny);
    }
  }
  return impact;
}
