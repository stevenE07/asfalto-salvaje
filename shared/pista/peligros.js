// Lo que se pisa, lo que se choca y lo que destruye: el piso compartido
// (sueloAt), LA lista de sólidos (solidos), los puntos peligrosos y la lista
// de superficies letales (letalAt).

import { altAt, elevAt, holeGap, narrowHalf, onRamp, pointAt, project, spanAt, zoneWall } from './geometria.js';
import { ATAJO_RAMPA, CURB, RAMP_H, RAMP_LEN, ROAD, WALL } from './medidas.js';
import { LEV_ANG, LEV_RAMPA, barreraAt, bolaAt, bolaPos, gruaAt, levadizoAt, pistonAt, rocasVista, traficoAt, trenAt } from './movimiento.js';
import { CAUCE_PROF, distPoliZ } from './terreno.js';

// ------------------------------------------------------------- lo que se choca
// LA lista: qué es sólido de cada cosa de la pista en el tiempo t, y con qué
// forma. La simulación choca contra esto, el dibujo usa estas medidas y el
// chequeo automático (R3D.auditarChoques) compara las dos cosas en cada mapa.
//   tramo: un bloque en coordenadas de pista (s0..s0+len, de costado la..lb)
//   caja:  un rectángulo girado (centro x,y; ángulo a; medio largo hx, medio ancho hz)
//   cil:   un círculo (x, y, r)
// Cada forma lleva qué hace al chocarla (ef) y, si se mueve, su velocidad.
// ---- el piso que se maneja: cuánto sube sobre el terreno en (s, lat) en el
// momento t (puentes, rampas de los saltos, la bajada del otro lado, la hoja
// del levadizo mientras es rampa, el peralte de la boca de un atajo). La sim
// apoya el auto acá y el cliente apoya lo que va pegado al piso (el haz de
// los faros, por ejemplo): una sola cuenta para los dos.
export function sueloAt(T, s, lat, t) {
  let z = elevAt(T, s);
  for (const f of T.feats || []) {
    if (f.t === 'water') {
      if (f.solo && (lat < f.solo[0] || lat > f.solo[1])) continue;
      if (f.ramp && f.ramps && onRamp(f, lat)) { const dr = spanAt(T, s, f.ramp); if (dr >= 0) z = Math.max(z, RAMP_H * Math.pow(dr / RAMP_LEN, 1.6)); }
      if (f.land) { const dl = spanAt(T, s, f.land); if (dl >= 0) z = Math.max(z, RAMP_H * Math.pow(1 - dl / f.land.len, 1.3)); }
    } else if (f.t === 'levadizo') {
      const d = spanAt(T, s, f);
      if (d < 0) continue;
      const lv = levadizoAt(f, t), th = lv.a * LEV_ANG;
      if (lv.a < 0.08 || th > LEV_RAMPA) continue;
      const dd = d < lv.tip ? d : f.len - d < lv.tip ? f.len - d : -1;
      if (dd >= 0) z = Math.max(z, dd * Math.tan(th));
    } else if (f.t === 'atajo' && f.modo !== 'camino') {
      for (const [s0, sg] of [[f.s0, f.sg], [f.s0B, f.sgB]]) {
        if (s0 == null) continue;
        const d = spanAt(T, s, { s0, len: f.len });
        if (d < 0 || Math.min(d, f.len - d) < 24) continue;
        const l = lat * sg;
        if (l > ROAD + CURB) z = Math.max(z, ATAJO_RAMPA * Math.min(1, Math.max(0, (l - ROAD - CURB) / (WALL - ROAD - CURB))));
      }
    }
  }
  return z;
}

export const GRUA_CAJA = { c: 23, hx: 53, hz: 25 }; // el autoelevador: de la cola (-30) a la carga (+76)
//   isla:  la isla de una bifurcación (de costado, off ± forkHalf a lo largo)
export const CHOCAN = new Set(['block', 'piston', 'barrera', 'tren', 'post', 'grua', 'trafico', 'bola', 'roca', 'fork']);
// desde qué altura del pistón se choca (y se dibuja a la altura del auto)
const ROCA_CERCA = 520;            // hasta dónde (de costado) se choca una piedra que rueda
export const PISTON_SOLIDO = 0.09;        // (la tapa, de 6, asoma 44·k: a 0.09 llega a 10)
export function solidos(T, f, t) {
  if (!CHOCAN.has(f.t)) return [];
  const tramo = (la, lb, side, extra) => Object.assign({ k: 'tramo', s0: f.s0, len: f.len, la, lb, side: side || 0 }, extra);
  switch (f.t) {
    case 'fork': return [{ k: 'isla', s0: f.s0, len: f.len, off: f.off || 0, fk: f, ef: 'pared' }];
    case 'block': return [tramo(f.la, f.lb, f.side, { ef: 'pared' })];
    case 'piston': return pistonAt(f, t) > PISTON_SOLIDO ? [tramo(f.la, f.lb, f.side, { ef: 'pared' })] : [];
    case 'barrera': return barreraAt(f, t) > 0.6 ? [tramo(f.la, f.lb, 0, { ef: 'pared' })] : [];
    case 'tren': {
      const tr = trenAt(f, t);
      // (una caja recta sobre la vía, como se dibuja: en una curva un tramo de la
      // calle se doblaría y no coincidiría con el tren)
      if (!tr.active) return [];
      const p = pointAt(T, f.s0 + f.len / 2);
      return [{ k: 'caja', x: p.x + p.nx * tr.x, y: p.y + p.ny * tr.x, a: Math.atan2(p.ny, p.nx), hx: f.largo / 2, hz: f.len / 2, ef: 'tren', vl: tr.vx, nx: p.nx, ny: p.ny }];
    }
    case 'post': {
      const F = f.forma;
      return [F && F.k === 'caja' ? { k: 'caja', x: f.x, y: f.y, a: F.a, hx: F.hx, hz: F.hz, ef: 'pared' }
        : { k: 'cil', x: f.x, y: f.y, r: F ? F.r : f.r, ef: 'pared' }];
    }
    case 'grua': {
      const gr = gruaAt(f, t), p = pointAt(T, f.s), sg = Math.sign(gr.v || 1), l = gr.lat + sg * GRUA_CAJA.c;
      return [{ k: 'caja', x: p.x + p.nx * l, y: p.y + p.ny * l, a: Math.atan2(p.ny * sg, p.nx * sg), hx: GRUA_CAJA.hx, hz: GRUA_CAJA.hz, ef: 'pared' }];
    }
    case 'trafico': {
      const out = [];
      for (let k = 0; k < f.n; k++) {
        const v = traficoAt(f, t, k);
        if (!v.enCalle) continue;
        const p = pointAt(T, f.s0 + v.d), hx = p.ux * v.hd + p.nx * v.hl, hy = p.uy * v.hd + p.ny * v.hl;
        out.push({ k: 'caja', x: p.x + p.nx * v.lat, y: p.y + p.ny * v.lat, a: Math.atan2(hy, hx), hx: f.largo / 2, hz: f.ancho / 2, ef: 'vehiculo', vx: hx * f.v, vy: hy * f.v, i: k });
      }
      return out;
    }
    case 'bola': {
      // (en todo su recorrido: por la ladera puede cruzar otro tramo de la
      // calle, como en una bajada en zigzag; si el auto la toca, se choca)
      const b = bolaAt(f, t);
      if (!b) return [];
      const [x, y] = bolaPos(T, f, b.d);
      const p = pointAt(T, f.s0 + Math.max(0, Math.min(f.len, b.d)));
      return [{ k: 'cil', x, y, r: f.r, ef: 'aplasta', ux: p.ux, uy: p.uy, v: f.v }];
    }
    case 'roca': {
      // (las que están cerca de su calle, también en un lugar ancho; más lejos
      // van por la ladera, y se hacen pedazos antes de llegar a otro tramo)
      const p = pointAt(T, f.s);
      return rocasVista(f, t).filter((rc) => Math.abs(rc.lat) < ROCA_CERCA)
        .map((rc) => ({ k: 'cil', x: p.x + p.nx * rc.lat, y: p.y + p.ny * rc.lat, r: f.r, ef: 'golpe' }));
    }
  }
  return [];
}
// hasta dónde puede llegar (a lo largo de la pista) lo sólido de f: para
// descartar rápido las que están lejos del auto
// (null: puede estar en cualquier lado, se mira siempre)
export function alcanceSolido(f) {
  if (f.t === 'bola') return null;
  if (f.t === 'trafico') return { s0: f.s0 - f.largo, len: f.len + 2 * f.largo };
  if (f.t === 'tren') return { s0: f.s0 - 250, len: f.len + 500 };   // (la caja recta, en una curva, se corre de la franja)
  if (f.s0 != null && f.len != null) return { s0: f.s0, len: f.len };
  const r = f.t === 'grua' ? GRUA_CAJA.c + GRUA_CAJA.hx : f.t === 'roca' ? f.r + 40 : Math.max(f.r || 0, f.forma ? f.forma.rb : 0);
  return { s0: f.s - r - 40, len: 2 * r + 80 };
}
export function hazardAt(T, s, lat) {
  // arriba de un puente o abajo de uno: ni cajas ni rescates (no se sabe en qué piso)
  if (T.ups && T.ups.length) {
    if (elevAt(T, s) > 3) return true;
    const i = pointAt(T, s).seg;
    if (T.under[i] || T.under[(i + 1) % T.N]) return true;
  }
  for (const f of T.feats || []) {
    // lo que se mueve: nada de cajas ni rescates en su camino
    if (f.t === 'tren' || f.t === 'piston' || f.t === 'barrera') {
      if (spanAt(T, s, { s0: f.s0 - 90, len: f.len + 180 }) >= 0 && (f.t === 'tren' || (lat > f.la - 50 && lat < f.lb + 50))) return true;
      continue;
    }
    if (f.t === 'roca' || f.t === 'grua') {
      if (Math.abs(holeGap(T, s, f)) < f.r + 90) return true;
      continue;
    }
    if (f.t === 'hole' || f.t === 'post' || f.t === 'hielofino') {
      if (Math.abs(holeGap(T, s, f)) < f.r + 70 && Math.abs(lat - f.lat) < f.r + 70) return true;
      continue;
    }
    if (f.t === 'levadizo') {
      if (spanAt(T, s, { s0: f.s0 - 150, len: f.len + 300 }) >= 0) return true;
      continue;
    }
    if (f.t === 'water') {
      if (spanAt(T, s, f) >= 0 || spanAt(T, s, f.ramp) >= 0 || spanAt(T, s, f.land) >= 0) return true;
      if (f.pad && spanAt(T, s, f.pad) >= 0) return true;
      continue;
    }
    if (f.t === 'loma') {
      if (spanAt(T, s, { s0: f.s0 - 60, len: f.len + 120 }) >= 0) return true;
      continue;
    }
    if (f.t === 'atajo') {
      if (lat * f.sg > ROAD - 70 && spanAt(T, s, { s0: f.s0 - 80, len: f.len + 160 }) >= 0) return true;
      continue;
    }
    if (f.t === 'block') {
      if (lat > f.la - 50 && lat < f.lb + 50 && spanAt(T, s, { s0: f.s0 - 70, len: f.len + 140 }) >= 0) return true;
      continue;
    }
    const d = spanAt(T, s, f);
    if (d < 0) continue;
    if (f.t === 'bridge' && Math.abs(lat) > f.w - 34) return true;
    if (f.t === 'fork' && Math.abs(lat - f.off) < f.w + 76) return true;
    if (f.t === 'narrow' && Math.abs(lat) > narrowHalf(f, d) - 40) return true;
    if (f.t === 'zone') {
      if (Math.abs(lat) > zoneWall(f, d, lat < 0 ? -1 : 1) - 40) return true;
      if (f.open && lat * f.side > f.edge - 50) return true;
    }
  }
  return false;
}

// ------------------------------------------------------ lo que destruye al tocarlo
// LA regla de las caídas: un borde, un hueco o un corte nunca destruyen; sólo
// dicen que ahí no hay piso y el auto cae. Lo que destruye es la superficie que
// hay abajo (el agua, la lava, el barro, el fondo), y recién cuando la toca.
// letalAt(T, x, y): qué superficie letal hay abajo de (x, y) y a qué altura
// (absoluta). { h, k, why } (k: 0 golpe/vacío, 1 agua, 2 lava, 3 barro);
// h null: no tiene fondo (un vacío hondo). null: abajo no hay nada letal.
// Fuentes, en orden: los cauces del mundo (el agua que se dibuja) y lo que la
// pista declara con fall/splash (huecos, saltos, puentes, costas, levadizos).
export function letalAt(T, x, y, hint) {
  if (!T.cum) return null;
  let best = null;
  for (const m of T.mundo || []) {
    if (m.t !== 'canon') continue;
    const r = distPoliZ(m.pts, x, y);
    if (r.z == null || r.d > (m.seco ? m.w * 0.45 : (m.rio || m.w * 0.17) * 1.3)) continue;
    const L = m.seco ? { h: r.z, k: 0, why: 'vacio' } : { h: r.z + 14, k: m.lava ? 2 : 1, why: m.lava ? 'lava' : 'agua' };
    if (!best || L.h > best.h) best = L;
  }
  if (best) return best;
  const pr = project(T, x, y, hint == null ? 0 : hint, hint == null ? T.N : 8);
  const base = T.alt ? altAt(T, pr.s) : 0;
  for (const f of T.feats || []) {
    const k = f.t === 'hielofino' ? 1 : f.splash;
    if (k == null) continue;
    let dentro = false;
    if (f.t === 'hole' || f.t === 'hielofino') dentro = (x - f.x) ** 2 + (y - f.y) ** 2 < (f.r + 30) ** 2;
    else {
      const d = spanAt(T, pr.s, f);
      if (d < 0) continue;
      if (f.t === 'bridge') dentro = Math.abs(pr.lat) > f.w;
      else if (f.t === 'zone') dentro = !!f.open && (f.both ? Math.abs(pr.lat) : pr.lat * f.side) > f.edge;
      else dentro = f.t === 'water' || f.t === 'levadizo';
    }
    if (!dentro) continue;
    const why = f.fall || (k === 1 ? 'agua' : 'vacio');
    // el techo: abajo está el pasillo; un líquido: al ras (con relieve, en el
    // fondo del cauce); un vacío: sin fondo
    if (f.k === 'techo') return { h: base - 80, k: 0, why };
    // (un pozo de la calle es poco hondo; un corte con agua, el cauce de abajo)
    const pozo = f.t === 'hole' || f.t === 'hielofino';
    if (k) return { h: base - (pozo ? 24 : T.relieve ? CAUCE_PROF - 14 : 6), k, why };
    return { h: null, k: 0, why };
  }
  return null;
}
