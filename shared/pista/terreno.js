// El terreno y el mundo alrededor de la calle: el relieve de la vuelta, las
// montañas, los cauces de los ríos, el mar, los terraplenes de las vías.

import { altAt, pointAt, smooth01 } from './geometria.js';
import { STEP, TAU, WALL } from './medidas.js';

// ------------------------------------------------------------- el terreno
// Las pistas grandes son un mapa: el terreno sube y baja (alt, sólo se ve y
// cambia un poco la velocidad: en subida cuesta, en bajada se vuela) y el
// paisaje cambia de bioma a lo largo de la vuelta (piso, colores, agarre).
// alt: [[at, altura], ...]   biomes: [[at, tema], ...]   (at desde la largada)
export function buildTerreno(T, def) {
  const N = T.N, base = T.cum[T.startIdx];
  const fr = (i) => (((T.cum[i] - base) / T.L) % 1 + 1) % 1;     // fracción desde la largada
  if (def.alt && def.alt.length) {
    const K = def.alt.slice().sort((a, b) => a[0] - b[0]);
    T.alt = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const u = fr(i);
      // el tramo de claves donde cae (cíclico: después de la última vuelve a la primera)
      let k = K.length - 1;
      for (let j = 0; j < K.length; j++) if (K[j][0] <= u) k = j;
      const a = K[k], b = K[(k + 1) % K.length];
      let span = b[0] - a[0]; if (span <= 0) span += 1;
      let d = u - a[0]; if (d < 0) d += 1;
      T.alt[i] = a[1] + (b[1] - a[1]) * smooth01(d / span);
    }
    suavizarAlt(T);
    crestas(T);
  }
  if (def.biomes && def.biomes.length) {
    const K = def.biomes.slice().sort((a, b) => a[0] - b[0]);
    T.biomeKeys = [...new Set(K.map((x) => x[1]))];
    T.biome = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const u = fr(i);
      let k = K.length - 1;
      for (let j = 0; j < K.length; j++) if (K[j][0] <= u) k = j;
      T.biome[i] = T.biomeKeys.indexOf(K[k][1]);
    }
  }
  T.mundo = def.mundo || null;
  T.relieve = def.relieve || null;      // la calle cortada en la ladera: el terreno manda en todas partes
  T.terreno = !!(T.alt || T.biome);
}
// lo filosa que es cada cresta (curvatura hacia abajo): pasada rápido, despega
export function crestas(T) {
  const N = T.N;
  T.cresta = new Float32Array(N);
  const KC = 6, dsc = (T.L / N) * KC;
  for (let i = 0; i < N; i++) {
    const k = -(T.alt[(i - KC + N) % N] + T.alt[(i + KC) % N] - 2 * T.alt[i]) / (dsc * dsc);
    T.cresta[i] = k > 0 ? k : 0;
  }
}
// ------------------------------------------------------------- el mundo
// Lo que hay alrededor existe por su cuenta, no por la calle: montañas
// (cerro), mesetas de paredes cortadas (meseta), una altiplanicie (llano), un
// cañón que un río fue cavando (canon), un lago (lago), el mar (mar). La calle
// pasa por ahí: por eso trepa, va por la ladera o baja al fondo del cañón.
// (Se usa para dibujar el terreno y para saber de qué lado de una cornisa
// está el precipicio y de cuál la pared de roca.)
function hash2(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }
export function vn(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
// el borde de cada forma no es un círculo: se corre con el ángulo
function radioRuido(f, x, y) {
  const a = Math.atan2(y - f.y, x - f.x), s = (f.x * 0.0013 + f.y * 0.0007) % 50;
  return f.r * (0.8 + 0.4 * vn(Math.cos(a) * 1.6 + s, Math.sin(a) * 1.6 + s));
}
export function distPoli(pts, x, y) { return distPoliZ(pts, x, y).d; }
// la distancia a la línea y, si los puntos traen altura ([x, y, z]), la del
// punto más cercano (el fondo de un río que baja de la montaña)
export function distPoliZ(pts, x, y) {
  let best = Infinity, z = null;
  for (let k = 0; k < pts.length - 1; k++) {
    const [ax, ay, az] = pts[k], [bx, by, bz] = pts[k + 1], dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    const d = Math.hypot(x - ax - dx * t, y - ay - dy * t);
    if (d < best) { best = d; z = az == null ? null : az + (bz - az) * t; }
  }
  return { d: best, z };
}
// cuánto le suma el mundo al terreno en (x, y), y qué le cava
export function mundoSuma(T, x, y) {
  let h = 0;
  for (const f of T.mundo || []) {
    if (f.t === 'cerro') {
      const d = Math.hypot(x - f.x, y - f.y);
      if (d > f.r * 1.2) continue;
      const q = d / radioRuido(f, x, y);
      if (q >= 1) continue;
      // ladera cóncava, cumbre en punta, y crestas que bajan (ruido "filoso")
      const cresta = 1 - Math.abs(2 * vn(x / 520 + f.x, y / 520) - 1);
      h += f.h * (1 - q * q) ** 2 * (0.78 + 0.34 * cresta);
    } else if (f.t === 'meseta') {
      const d = Math.hypot(x - f.x, y - f.y);
      if (d > f.r * 1.2) continue;
      const q = d / radioRuido(f, x, y);
      if (q >= 1) continue;
      // arriba plana, los costados cortados a pique con dos escalones
      const k = Math.max(0, (q - 0.78) / 0.22) * 3, piso = Math.floor(k), fr = k - piso;
      h += f.h * (1 - (piso + smooth01(Math.min(1, fr * 2.2))) / 3);
    } else if (f.t === 'llano') {
      const d = Math.hypot(x - f.x, y - f.y);
      h += f.h * (1 - smooth01((d - (f.r - f.borde)) / f.borde));
    }
  }
  return h;
}
export function mundoCava(T, x, y, h) {
  for (const f of T.mundo || []) {
    if (f.t === 'canon') {
      const P = distPoliZ(f.pts, x, y), dc = P.d, fondo = P.z == null ? f.d : P.z;
      if (dc > f.w) continue;
      const jag = vn(x / 260, y / 260) * 60 - 30;
      const k = smooth01((dc - f.w * 0.42 + jag) / (f.w * 0.26));
      if (h > fondo) h = fondo + (h - fondo) * k;
    } else if (f.t === 'lago') {
      const d = Math.hypot(x - f.x, y - f.y);
      if (d > f.r * 1.5) continue;
      const fondo = (f.nivel || 0) - f.prof, k = smooth01((d - radioRuido(f, x, y) * 0.85) / (f.r * 0.35));
      if (h > fondo) h = fondo + (h - fondo) * k;
    } else if (f.t === 'mina') {
      // la mina a cielo abierto: un embudo en terrazas (bancos planos y taludes)
      const d = Math.hypot(x - f.x, y - f.y);
      if (d > f.r) continue;
      const q = 1 - d / f.r, n = f.esc || 6, k = q * n, piso = Math.floor(k), fr = k - piso;
      const fondo = (f.top || 0) - f.prof * Math.min(1, (piso + smooth01(Math.min(1, fr * 3))) / n);
      if (h > fondo) h = fondo;
    } else if (f.t === 'terraplen') {
      // la vía: plano a su altura en el medio, y se funde con el terreno a los costados
      const dx = f.bx - f.ax, dy = f.by - f.ay;
      const u = Math.max(0, Math.min(1, ((x - f.ax) * dx + (y - f.ay) * dy) / (dx * dx + dy * dy)));
      const d = Math.hypot(x - f.ax - dx * u, y - f.ay - dy * u);
      if (d > f.w + f.borde) continue;
      h = f.h + (h - f.h) * smooth01((d - f.w) / f.borde);
    } else if (f.t === 'mar') {
      const s = x * f.nx + y * f.ny - f.c;
      if (s > -f.ancho) { const fondo = -150, k = smooth01(s / f.ancho + 1); h = h + (fondo - h) * k; }
    }
  }
  return h;
}
// la altura del mundo lejos de la calle (sin la calle): la calle de alrededor
// promediada, más lo que suma y cava el mundo
export function mundoAlto(T, x, y) {
  return mundoCava(T, x, y, baseAlto(T, x, y) + mundoSuma(T, x, y));
}
// la altura de la calle de alrededor, promediada (más cerca pesa más). Con
// relieve el promedio es más local: entre dos tramos de una serpentina queda
// la ladera que los une, no un llano
export function baseAlto(T, x, y) {
  let sw = 0, sh = 0;
  const paso = T.relieve ? 3 : 6, R2 = T.relieve ? 90000 : 250000, pw = T.relieve ? 2 : 1.5;
  for (let k = 0; k < T.N; k += paso) {
    const d2 = (T.xs[k] - x) ** 2 + (T.ys[k] - y) ** 2, w = 1 / Math.pow(d2 + R2, pw);
    sw += w; sh += w * (T.alt ? T.alt[k] : 0);
  }
  return sh / sw;
}
// Una cornisa va por la ladera: de un lado se cae al vacío y del otro sube la
// pared de roca. El lado lo da el mundo (salvo que la pista lo diga con lado).
// Los cauces del mundo, para todos los mapas con relieve:
//  1. todo lo que la carrera cruza (un salto, un puente, el levadizo) tiene su
//     río (o su barranco, o su lava) que sigue por el paisaje: si el mapa no
//     trae uno que pase por ahí, se agrega, con curvas;
//  2. bajo la calle el agua corre bien abajo (CAUCE_PROF): nunca pegada al
//     tablero del puente ni a la altura de la calle;
//  3. el trazado se redondea (spline): sin quiebres ni tramos rectos.
// Lo usan igual el terreno (que cava), el agua que se dibuja y la simulación.
export const CAUCE_PROF = 130, CAUCE_PASO = 140;
export function cauces(T) {
  if (!T.relieve) return;
  const M = (T.mundo = (T.mundo || []).map((m) => (m.t === 'canon' ? Object.assign({}, m, { pts: m.pts.map((p) => p.slice()) }) : m)));
  const cerca = (x, y) => {
    let bd = Infinity, bi = 0;
    for (let i = 0; i < T.N; i += 2) { const d = (T.xs[i] - x) ** 2 + (T.ys[i] - y) ** 2; if (d < bd) { bd = d; bi = i; } }
    return { i: bi, d: Math.sqrt(bd) };
  };
  for (const f of T.feats) {
    if (!f.band || !(f.t === 'water' || f.t === 'bridge' || f.t === 'levadizo')) continue;
    const b = f.band;
    if (M.some((m) => m.t === 'canon' && distPoli(m.pts, b.x, b.y) < 380)) continue;
    const a0 = altAt(T, f.s0 + f.len / 2), pts = [];
    for (let u = -4200; u <= 4200; u += 350) {
      const k = Math.min(1, Math.abs(u) / 1400), serp = Math.sin(u * 0.0011 + b.ph * 3) * 420 * k;
      pts.push([b.x + b.nx * u + b.ux * serp, b.y + b.ny * u + b.uy * serp, a0 - CAUCE_PROF - u * 0.02]);
    }
    const seco = f.k === 'barranco' || f.k === 'canon' || f.k === 'abismo';
    M.push({ t: 'canon', auto: true, w: Math.max(460, b.hw * 2.8), rio: Math.max(90, b.hw * 1.05), lava: f.k === 'lava', seco, pts });
  }
  for (const m of M) {
    if (m.t !== 'canon') continue;
    // (sin altura: la del cauce entero)
    for (const p of m.pts) if (p[2] == null) p[2] = m.d || 0;
    // (más anchos que antes: el agua y su cauce)
    if (!m.auto) m.w *= 1.2;
    m.rio = (m.rio || m.w * 0.17) * 1.25;
    // 2. abajo de la calle, hondo: cuanto más cerca de la calle, más abajo de ella
    for (const p of m.pts) {
      const c = cerca(p[0], p[1]);
      if (c.d < 1400) p[2] = Math.min(p[2], T.alt[c.i] - CAUCE_PROF * (1 - smooth01((c.d - 500) / 900)));
    }
    // 3. spline (Catmull-Rom) cada CAUCE_PASO
    const P = m.pts, out = [];
    for (let k = 0; k < P.length - 1; k++) {
      const p0 = P[Math.max(0, k - 1)], p1 = P[k], p2 = P[k + 1], p3 = P[Math.min(P.length - 1, k + 2)];
      const n = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / CAUCE_PASO));
      for (let j = 0; j < n; j++) {
        const t = j / n, t2 = t * t, t3 = t2 * t;
        const cr = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        out.push([cr(p0[0], p1[0], p2[0], p3[0]), cr(p0[1], p1[1], p2[1], p3[1]), p1[2] + (p2[2] - p1[2]) * t]);
      }
    }
    out.push(P[P.length - 1].slice());
    // 4. meandros: un río de verdad no va derecho. Cada punto se corre de costado
    // con una onda que cambia de largo; pegado a la calle (donde la cruza un
    // puente o un salto) no se mueve, así el cruce queda donde estaba.
    // (también los secos: un barranco no es una zanja recta)
    if (!m.recto && out.length > 4) {
      const amp = Math.min(260, m.w * 0.32), ph = (out[0][0] * 0.013 + out[0][1] * 0.007) % TAU;
      let u = 0;
      const desp = out.map((p, k) => {
        if (k > 0) u += Math.hypot(p[0] - out[k - 1][0], p[1] - out[k - 1][1]);
        const a = out[Math.max(0, k - 1)], b = out[Math.min(out.length - 1, k + 1)];
        const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
        const lejos = smooth01((cerca(p[0], p[1]).d - WALL - 100) / 500);
        const borde = smooth01(Math.min(k, out.length - 1 - k) / 3);
        const o = (Math.sin(u / 620 + ph) * 0.7 + Math.sin(u / 270 + ph * 2.3) * 0.3) * amp * lejos * borde;
        return [-dy / l * o, dx / l * o];
      });
      out.forEach((p, k) => { p[0] += desp[k][0]; p[1] += desp[k][1]; });
    }
    // (después del spline, otra pasada de hondura: la curva pudo acercarse a la calle)
    for (const p of out) {
      const c = cerca(p[0], p[1]);
      if (c.d < 1400) p[2] = Math.min(p[2], T.alt[c.i] - CAUCE_PROF * (1 - smooth01((c.d - 500) / 900)));
    }
    m.pts = out;
  }
}
// 2. La calle no sube ni baja de golpe: el perfil se suaviza (promedio móvil de
//    ~SUAVE, tres pasadas: casi una campana) y ninguna pendiente pasa de
//    PEND_MAX. Dónde sube y a qué altura llega lo sigue diciendo el mapa; un
//    escalón o un pico, no.
export const PEND_MAX = 0.12, SUAVE = 600;
function suavizarAlt(T) {
  const N = T.N, a = T.alt, ds = T.L / N;
  let cur = Float64Array.from(a);
  const promedio = (w) => {
    const sal = new Float64Array(N); let s = 0;
    for (let k = -w; k <= w; k++) s += cur[(k + N) % N];
    for (let i = 0; i < N; i++) { sal[i] = s / (2 * w + 1); s += cur[(i + w + 1) % N] - cur[(i - w + N) % N]; }
    cur = sal;
  };
  const w = Math.max(1, Math.round(SUAVE / 2 / ds));
  for (let p = 0; p < 3; p++) promedio(w);
  const lim = PEND_MAX * ds;
  for (let it = 0; it < 6; it++) {
    for (let i = 1; i <= N; i++) { const p = cur[i - 1], j = i % N; cur[j] = Math.min(Math.max(cur[j], p - lim), p + lim); }
    for (let i = N - 1; i >= 0; i--) { const n = cur[(i + 1) % N]; cur[i] = Math.min(Math.max(cur[i], n - lim), n + lim); }
  }
  promedio(Math.max(1, Math.round(w / 2)));      // (sin quiebres donde se recortó)
  promedio(Math.max(1, Math.round(w / 2)));
  for (let i = 0; i < N; i++) a[i] = cur[i];
}
// 3. Las vías del tren van sobre un terraplén plano a la altura de la calle: el
//    terreno se rellena o se corta a lo largo de la vía (como la calle misma),
//    nunca sube y baja con la ladera.
export function vias(T) {
  if (!T.alt) return;
  T.mundo = T.mundo || [];
  for (const f of T.feats) {
    if (f.t !== 'tren') continue;
    const s = f.s0 + f.len / 2, p = pointAt(T, s), A = (f.ancho || 2000) + 200;
    T.mundo.push({ t: 'terraplen', ax: p.x - p.nx * A, ay: p.y - p.ny * A, bx: p.x + p.nx * A, by: p.y + p.ny * A, h: altAt(T, s), w: 70, borde: 340 });
  }
}
// ¿Ese punto está en el mar de una costa? (para no plantar árboles en el agua)
export function seaAt(T, x, y) {
  for (const f of T.feats || []) {
    if (f.t !== 'zone' || !f.open) continue;
    const i0 = pointAt(T, f.s0).seg, n = Math.ceil(f.len / STEP);
    let best = Infinity, bi = -1;
    for (let k = 0; k <= n; k += 2) {
      const i = (i0 + k) % T.N, d = (x - T.xs[i]) ** 2 + (y - T.ys[i]) ** 2;
      if (d < best) { best = d; bi = i; }
    }
    if (bi < 0 || best > (WALL + 520) ** 2) continue;
    const lat = (x - T.xs[bi]) * -T.ty[bi] + (y - T.ys[bi]) * T.tx[bi];
    if (lat * f.side > f.edge - 30) return true;
  }
  return false;
}

// El cauce de un río (o un cañón) sigue de largo por el paisaje a los dos
// lados de la pista, hasta perderse en el horizonte.
export function makeBand(T, sMid, hw, k) {
  const p = pointAt(T, sMid), B = T.bounds;
  const b = { k, x: p.x, y: p.y, ux: p.ux, uy: p.uy, nx: p.nx, ny: p.ny, hw: Math.max(40, hw), ext: [0, 0], ph: (sMid * 0.0137) % TAU };
  // (con relieve, el cauce es sólo el cruce: lo que sigue es el río del mundo)
  const tope = T.relieve ? 700 : 7000;
  for (let side = 0; side < 2; side++) {
    const sg = side ? 1 : -1;
    let a = WALL;
    while (a < tope) {
      const x = p.x + p.nx * a * sg, y = p.y + p.ny * a * sg;
      if (x < B.minX - 1500 || x > B.maxX + 1500 || y < B.minY - 1500 || y > B.maxY + 1500) break;
      a += 100;
    }
    b.ext[side] = a;
  }
  return b;
}
// Lejos de la pista el cauce serpentea y cambia de ancho; pegado a la pista
// es recto, así coincide con el tramo de la simulación.
function bandFar(a) { return smooth01((Math.abs(a) - WALL - 60) / 700); }
export function bandShift(b, a) { return bandFar(a) * (80 * Math.sin(a / 650 + b.ph) + 35 * Math.sin(a / 260 + b.ph * 2)); }
export function bandHalf(b, a) { return b.hw * (1 + 0.3 * bandFar(a) * Math.sin(a / 420 + b.ph * 3)); }
export function bandHit(b, x, y, m) {
  const dx = x - b.x, dy = y - b.y;
  const a = dx * b.nx + dy * b.ny;
  if (a < -b.ext[0] - m || a > b.ext[1] + m) return false;
  return Math.abs(dx * b.ux + dy * b.uy - bandShift(b, a)) < bandHalf(b, a) + m;
}
// ¿Hay un río o un cañón en ese punto del paisaje? (para no plantar árboles adentro)
// (y sobre las vías del tren: ahí no va nada, ni un árbol ni una casa)
export function sceneryAt(T, x, y, m) {
  for (const f of T.feats || []) if (f.band && bandHit(f.band, x, y, m || 0)) return true;
  if (enVia(T, x, y, m || 0)) return true;
  return seaAt(T, x, y);
}
export function enVia(T, x, y, m) {
  for (const f of T.mundo || []) {
    if (f.t !== 'terraplen') continue;
    const dx = f.bx - f.ax, dy = f.by - f.ay;
    const u = Math.max(0, Math.min(1, ((x - f.ax) * dx + (y - f.ay) * dy) / (dx * dx + dy * dy)));
    if (Math.hypot(x - f.ax - dx * u, y - f.ay - dy * u) < f.w + 30 + m) return true;
  }
  return false;
}
