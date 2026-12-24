// La geometría de la pista: la línea central, proyectar un punto, recorrer
// tramos, los anchos (zonas, desfiladeros, islas) y las alturas de la calle.

import { ELEV_RAMP, FORK_TAPER, NARROW_FUNNEL, ROAD, WALL, ZONE_TAPER } from './medidas.js';

// Catmull-Rom centrípeta
export function crPoint(p0, p1, p2, p3, t) {
  const d = (a, b) => Math.max(1e-6, Math.pow(Math.hypot(b[0] - a[0], b[1] - a[1]), 0.5));
  const t0 = 0, t1 = t0 + d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
  const tt = t1 + (t2 - t1) * t;
  const lerp = (a, b, ta, tb) => [
    ((tb - tt) / (tb - ta)) * a[0] + ((tt - ta) / (tb - ta)) * b[0],
    ((tb - tt) / (tb - ta)) * a[1] + ((tt - ta) / (tb - ta)) * b[1],
  ];
  const A1 = lerp(p0, p1, t0, t1), A2 = lerp(p1, p2, t1, t2), A3 = lerp(p2, p3, t2, t3);
  const B1 = lerp(A1, A2, t0, t2), B2 = lerp(A2, A3, t1, t3);
  return lerp(B1, B2, t1, t2);
}

export function resample(pts, spacing) {
  const n = pts.length;
  const cum = [0];
  for (let i = 1; i <= n; i++) {
    const a = pts[i - 1], b = pts[i % n];
    cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const L = cum[n];
  const N = Math.max(8, Math.round(L / spacing));
  const out = [];
  let j = 0;
  for (let k = 0; k < N; k++) {
    const s = (k / N) * L;
    while (cum[j + 1] < s) j++;
    const a = pts[j], b = pts[(j + 1) % n];
    const t = (s - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]);
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
  }
  return out;
}

// Bordes [izquierdo, derecho] en ese punto de la vuelta (lugares y desfiladeros)
export function trackWalls(T, s) {
  let L = WALL, R = WALL;
  for (const f of T.feats || []) {
    if (f.t !== 'zone' && f.t !== 'narrow' && f.t !== 'desvio') continue;
    const d = spanAt(T, s, f);
    if (d < 0) continue;
    if (f.t === 'narrow') { const h = narrowHalf(f, d); L = Math.min(L, h); R = Math.min(R, h); }
    else if (f.t === 'desvio') { const o = desvioAt(f, d).out; if (f.sg > 0) R = Math.max(R, o); else L = Math.max(L, o); }
    else { L = zoneWall(f, d, -1); R = zoneWall(f, d, 1); }
  }
  return [L, R];
}

// La altura del terreno y el bioma en ese punto de la vuelta
export function altAt(T, s) {
  if (!T.alt) return 0;
  const i = pointAt(T, s).seg, j = (i + 1) % T.N;
  const ss = ((s % T.L) + T.L) % T.L, t = Math.min(1, Math.max(0, (ss - T.cum[i]) / (T.cum[i + 1] - T.cum[i] || 1)));
  return T.alt[i] + (T.alt[j] - T.alt[i]) * t;
}
export function biomeAt(T, s) {
  if (!T.biome) return T.themeKey;
  return T.biomeKeys[T.biome[pointAt(T, s).seg]];
}

// Altura de la pista en ese punto de la vuelta
export function elevAt(T, s) {
  if (!T.ups || !T.ups.length) return 0;
  let e = 0;
  for (const u of T.ups) {
    const d = spanAt(T, s, u);
    if (d >= 0) e = Math.max(e, u.h * smooth01(Math.min(d, u.len - d) / ELEV_RAMP));
  }
  return e;
}

// Cuánto se entró en el lugar: 0 en la puerta, 1 adentro (las puntas se mezclan)
export function zoneK(f, d) { return smooth01(Math.min(d, f.len - d) / (f.taper || ZONE_TAPER)); }
// sg: -1 el costado izquierdo (lat < 0), 1 el derecho
export function zoneRoad(f, d, sg) { return ROAD + ((sg < 0 ? f.roadL : f.roadR) - ROAD) * zoneK(f, d); }
export function zoneWall(f, d, sg) { return WALL + ((sg < 0 ? f.wallL : f.wallR) - WALL) * zoneK(f, d); }

// Ancho del desfiladero: se cierra de a poco al entrar y se abre al salir.
export function narrowHalf(f, d) {
  const t = smooth01(Math.min(d, f.len - d) / NARROW_FUNNEL);
  return WALL + (f.w - WALL) * t;
}

// Cuánto llevás recorrido dentro del tramo, o -1 si el punto quedó afuera.
export function spanAt(T, s, f) {
  let d = s - f.s0;
  if (d < 0) d += T.L;
  if (d >= T.L) d -= T.L;
  return d < f.len ? d : -1;
}
export const smooth01 = (t) => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
// La isla de la bifurcación nace y muere en punta para que no te clave de golpe.
export const forkHalf = (f, d) => f.w * smooth01(Math.min(d, f.len - d) / (f.taper || FORK_TAPER));
// Distancia al centro de un pozo a lo largo de la pista (con la vuelta cerrada)
export function holeGap(T, s, f) {
  let d = s - f.s;
  if (d > T.L / 2) d -= T.L;
  if (d < -T.L / 2) d += T.L;
  return d;
}
// desvío: dónde va el carril de afuera (c, desde el centro), su pared (out) y
// la isla del medio (de a hasta b, si ya hay lugar para una)
export function desvioAt(f, d) {
  const h = smooth01(Math.min(d, f.len - d) / f.taper), c = f.sep * h;
  const out = Math.max(WALL, c + f.lane), a = ROAD + 34, b = c - f.lane;
  return { h, c, out, a, b, isla: b - a > 30 };
}

// ¿Ese costado de la calle tiene rampa en ese salto?
export function onRamp(f, lat, m) {
  for (const r of f.ramps) if (Math.abs(lat - r.lat) < r.hw - (m || 0)) return r;
  return null;
}

// Proyecta un punto sobre la pista buscando cerca del segmento "hint".
export function project(T, x, y, hint, range) {
  const N = T.N, R = range || 10;
  let best = Infinity, bi = hint, bt = 0, bpx = 0, bpy = 0;
  for (let k = -R; k <= R; k++) {
    const i = (((hint + k) % N) + N) % N, j = (i + 1) % N;
    const ax = T.xs[i], ay = T.ys[i], dx = T.xs[j] - ax, dy = T.ys[j] - ay;
    const l2 = dx * dx + dy * dy || 1;
    let t = ((x - ax) * dx + (y - ay) * dy) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = ax + dx * t, py = ay + dy * t;
    const d2 = (x - px) * (x - px) + (y - py) * (y - py);
    if (d2 < best) { best = d2; bi = i; bt = t; bpx = px; bpy = py; }
  }
  const j = (bi + 1) % N;
  const dx = T.xs[j] - T.xs[bi], dy = T.ys[j] - T.ys[bi], l = Math.hypot(dx, dy) || 1;
  const ux = dx / l, uy = dy / l;
  // normal derecha (en pantalla, y hacia abajo)
  const nx = -uy, ny = ux;
  const lat = (x - bpx) * nx + (y - bpy) * ny;
  return { seg: bi, t: bt, px: bpx, py: bpy, lat, nx, ny, ux, uy, s: T.cum[bi] + bt * l };
}

// Búsqueda global (más lenta) para inicializar
export function projectGlobal(T, x, y) {
  let best = Infinity, bi = 0;
  for (let i = 0; i < T.N; i++) {
    const d = (x - T.xs[i]) ** 2 + (y - T.ys[i]) ** 2;
    if (d < best) { best = d; bi = i; }
  }
  return project(T, x, y, bi, 3);
}

export function pointAt(T, s) {
  s = ((s % T.L) + T.L) % T.L;
  let lo = 0, hi = T.N - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (T.cum[mid] <= s) lo = mid; else hi = mid - 1;
  }
  const i = lo, j = (i + 1) % T.N;
  const segL = T.cum[i + 1] - T.cum[i] || 1;
  const t = (s - T.cum[i]) / segL;
  const x = T.xs[i] + (T.xs[j] - T.xs[i]) * t, y = T.ys[i] + (T.ys[j] - T.ys[i]) * t;
  const dx = T.xs[j] - T.xs[i], dy = T.ys[j] - T.ys[i], l = Math.hypot(dx, dy) || 1;
  return { x, y, ux: dx / l, uy: dy / l, nx: -dy / l, ny: dx / l, seg: i };
}
