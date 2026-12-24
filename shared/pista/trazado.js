// Armar una pista a partir de su definición: la línea, los obstáculos, el
// terreno, las reglas de sentido, los atajos; y las arenas.

import { buildAtajos } from './atajos.js';
import { crPoint, desvioAt, pointAt, resample, smooth01, spanAt, zoneK, zoneRoad, zoneWall } from './geometria.js';
import { BLOCKS, BRIDGE_FUNNEL, CURB, ELEV_GAP, ELEV_RAMP, FORK_TAPER, GAPS, HOLES, JUMPS, LAND_LEN, PAD_LEN, POSTS, RAMP_LEN, ROAD, SALTO_LARGO, SLALOM_GAP, STEP, SURFACES, WALL, ZONES, ZONE_TAPER, formaPost } from './medidas.js';
import { aplanarGrandes, despejarGrandes, desviosConSentido, ladosBola, ladosCornisa, noTaparDesvios, separarGrandes } from './sentido.js';
import { THEMES } from './temas.js';
import { buildTerreno, cauces, makeBand, vias } from './terreno.js';

export function buildTrack(def) {
  // (los mapas grandes se agrandan enteros con scale)
  const E = def.scale || 1;
  const P = E === 1 ? def.points : def.points.map(([x, y]) => [x * E, y * E]), n = P.length;
  let dense = [];
  for (let i = 0; i < n; i++) {
    const p0 = P[(i - 1 + n) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
    for (let k = 0; k < 40; k++) dense.push(crPoint(p0, p1, p2, p3, k / 40));
  }
  let pts = resample(dense, STEP);
  // Suavizado para curvas más amplias
  for (let it = 0; it < 80; it++) {
    const m = pts.length;
    pts = pts.map((p, i) => {
      const a = pts[(i - 1 + m) % m], b = pts[(i + 1) % m];
      return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4];
    });
  }
  pts = resample(pts, STEP);
  const N = pts.length;
  const xs = new Float32Array(N), ys = new Float32Array(N), tx = new Float32Array(N), ty = new Float32Array(N);
  const cum = new Float32Array(N + 1);
  for (let i = 0; i < N; i++) { xs[i] = pts[i][0]; ys[i] = pts[i][1]; }
  for (let i = 0; i < N; i++) {
    const a = (i - 1 + N) % N, b = (i + 1) % N;
    const dx = xs[b] - xs[a], dy = ys[b] - ys[a], l = Math.hypot(dx, dy) || 1;
    tx[i] = dx / l; ty[i] = dy / l;
    const nx = xs[b] - xs[i], ny = ys[b] - ys[i];
    cum[i + 1] = cum[i] + Math.hypot(nx, ny);
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < N; i++) {
    minX = Math.min(minX, xs[i]); maxX = Math.max(maxX, xs[i]);
    minY = Math.min(minY, ys[i]); maxY = Math.max(maxY, ys[i]);
  }
  // Línea de largada: la que pide la pista, o el tramo más recto
  let startIdx = 0, best = -1;
  if (def.start) {
    let bd = Infinity;
    for (let i = 0; i < N; i++) {
      const d = (xs[i] - def.start[0] * E) ** 2 + (ys[i] - def.start[1] * E) ** 2;
      if (d < bd) { bd = d; startIdx = i; }
    }
  } else {
    for (let i = 0; i < N; i++) {
      let straight = 0;
      for (let k = -14; k <= 24; k++) {
        const j = (i + k + N) % N;
        straight += tx[i] * tx[j] + ty[i] * ty[j];
      }
      if (straight > best + 0.5) { best = straight; startIdx = i; }
    }
  }
  const T = {
    kind: 'track', name: def.name, theme: THEMES[def.theme], themeKey: def.theme, trait: def.trait || null,
    music: def.music || def.theme,     // el tema musical (las pistas grandes tienen el suyo)
    size: def.size || 'chico',         // para elegir en el lobby: pistas chicas o grandes
    N, L: cum[N], cum, xs, ys, tx, ty, startIdx, feats: [],
    bounds: { minX: minX - 700, minY: minY - 700, maxX: maxX + 700, maxY: maxY + 700 },
  };
  buildElev(T, def.elev || []);
  buildTerreno(T, def);
  // otras largadas (fracciones desde la largada): las usa una ronda cada una
  if (def.largadas) {
    T.largadas = def.largadas.map((u) => {
      const s = (cum[startIdx] + u * cum[N]) % cum[N];
      let i = 0;
      while (i < N - 1 && cum[i + 1] <= s) i++;
      return i;
    });
  }
  T.feats = buildFeats(T, separarGrandes(T, def.features || []));
  // la largada queda libre: ni tránsito ni postes de una zona en la grilla y
  // los primeros metros (no se arranca con un vehículo adelante)
  {
    const L = T.L, sL = T.cum[T.startIdx || 0], ANTES = 250, DESPUES = 1000;
    const rel = (s) => ((s - sL) % L + L) % L;          // cuánto después de la largada
    T.feats = T.feats.filter((f) => {
      if (f.t === 'post' && f.deZona) { const r = rel(f.s); return !(r < DESPUES || r > L - ANTES); }
      if (f.t !== 'trafico') return true;
      const a = rel(f.s0), b = a + f.len;
      if (b < L - ANTES && a > DESPUES) return true;     // no toca la largada
      // se queda con el pedazo más largo de los que no la tocan
      const tras = Math.max(0, b - Math.max(a, DESPUES) - (b > L - ANTES ? b - (L - ANTES) : 0));
      const antes = a > DESPUES ? Math.max(0, (L - ANTES) - a) : 0;
      if (Math.max(tras, antes) < 500) return false;
      if (tras >= antes) { f.s0 = (sL + Math.max(a, DESPUES)) % L; f.len = tras; }
      else f.len = antes;
      return true;
    });
  }
  despejarGrandes(T);
  aplanarGrandes(T);
  cauces(T);
  vias(T);
  ladosCornisa(T);
  ladosBola(T);
  desviosConSentido(T);
  noTaparDesvios(T);
  for (const f of buildAtajos(T)) T.feats.push(f);
  for (const f of T.feats) if (f.t === 'post') formaPost(T, f);
  // hasta dónde llega el borde en cada muestra (las plazas son más anchas)
  T.wmax = new Float32Array(N).fill(WALL);
  for (const f of T.feats) {
    if (f.t !== 'zone' && f.t !== 'desvio') continue;
    for (let i = 0; i < N; i++) {
      const d = spanAt(T, T.cum[i], f);
      if (d < 0) continue;
      T.wmax[i] = Math.max(T.wmax[i], f.t === 'desvio' ? desvioAt(f, d).out : Math.max(zoneWall(f, d, -1), zoneWall(f, d, 1)));
    }
  }
  buildProps(T);
  return T;
}

// Lo que está parado adentro de lo manejable (faroles, árboles de la plaza):
// el servidor lo choca y el cliente lo dibuja en el mismo lugar, así todo lo
// que se ve en el camino tiene cuerpo. { k: tipo, x, y, s, r: radio, sc: escala }
function buildProps(T) {
  const out = [];
  const keyAt = (s) => (T.biome ? T.biomeKeys[T.biome[pointAt(T, s).seg]] : T.themeKey);
  const put = (s, lat, k, r, sc) => {
    const p = pointAt(T, s);
    out.push({ k, x: p.x + p.nx * lat, y: p.y + p.ny * lat, s: ((s % T.L) + T.L) % T.L, r, sc });
  };
  for (const f of T.feats) {
    if (f.t !== 'zone' || (f.k !== 'pueblo' && f.k !== 'plaza')) continue;
    // faroles en las veredas
    const paso = f.k === 'plaza' ? 110 : 150;
    for (let d = paso / 2; d < f.len; d += paso) {
      if (zoneK(f, d) < 0.7) continue;
      for (const sg of [-1, 1]) put(f.s0 + d + sg * 40, sg * (zoneRoad(f, d, sg) + 16), 'lamp', 6, 0.8);
    }
    // los canteros de la plaza
    if (f.k === 'plaza') {
      for (let d = 45; d < f.len; d += 90) {
        if (zoneK(f, d) < 0.85) continue;
        const tk = keyAt(f.s0 + d);
        const tipo = tk === 'duna' ? 'palm' : tk === 'neon' ? 'lamp' : tk === 'hielo' || tk === 'lago' ? 'pine' : 'tree';
        for (const sg of [-1, 1]) put(f.s0 + d + 45, sg * ((zoneRoad(f, d, sg) + zoneWall(f, d, sg)) / 2 + 2), tipo, tipo === 'lamp' ? 6 : 11, 0.6);
      }
    }
  }
  // en los mapas grandes, las veredas de la ciudad tienen faroles
  if (T.terreno && T.biome) {
    const lejos = { zone: 150, narrow: 150, fork: 150, bridge: 250, water: 450 };
    const malo = (s) => {
      const i = pointAt(T, s).seg;
      if ((T.elev && T.elev[i] > 1) || (T.under && T.under[i])) return true;
      for (const f of T.feats) {
        const m = lejos[f.t];
        if (m && spanAt(T, s, { s0: f.s0 - m, len: f.len + 2 * m }) >= 0) return true;
      }
      return false;
    };
    for (let s = 40; s < T.L; s += 160) {
      if (keyAt(s) !== 'neon' || malo(s)) continue;
      for (const sg of [-1, 1]) put(s, sg * (ROAD + CURB + 22), 'lamp', 6, 0.8);
    }
  }
  out.sort((a, b) => a.s - b.s);
  T.props = out;
}

// ------------------------------------------------------------- alturas
// Donde la pista se cruza con sí misma, uno de los dos tramos pasa por
// arriba en un puente: sube, cruza y vuelve a bajar.
function buildElev(T, list) {
  const N = T.N, base = T.cum[T.startIdx];
  T.elev = new Float32Array(N);
  T.under = new Uint8Array(N);     // tramo de abajo, con un puente encima
  T.ups = list.map((e) => ({ s0: ((base + e.at * T.L) % T.L + T.L) % T.L, len: e.len, h: e.h || 72 }));
  if (!T.ups.length) return;
  for (let i = 0; i < N; i++) {
    for (const u of T.ups) {
      const d = spanAt(T, T.cum[i], u);
      if (d >= 0) T.elev[i] = Math.max(T.elev[i], u.h * smooth01(Math.min(d, u.len - d) / ELEV_RAMP));
    }
  }
  for (let i = 0; i < N; i++) {
    if (T.elev[i] > 5) continue;
    for (let j = 0; j < N; j++) {
      if (T.elev[j] < ELEV_GAP) continue;
      if ((T.xs[i] - T.xs[j]) ** 2 + (T.ys[i] - T.ys[j]) ** 2 < (WALL * 2) ** 2) { T.under[i] = 1; break; }
    }
  }
}

// ------------------------------------------------------------- obstáculos
// `at` es la fracción de vuelta contada DESDE LA LARGADA, así que una pista
// siempre tiene sus obstáculos donde el que la diseñó los puso.
function buildFeats(T, list) {
  const base = T.cum[T.startIdx];
  const wrap = (s) => ((s % T.L) + T.L) % T.L;
  const out = [];
  for (const f of list) {
    const s0 = wrap(base + f.at * T.L);
    if (f.t === 'hole') {
      const p = pointAt(T, s0), lat = f.lat || 0;
      const k = T.theme.hole || 'barro', H = HOLES[k];
      out.push({ t: 'hole', k, s: s0, lat, r: f.r || 64, x: p.x + p.nx * lat, y: p.y + p.ny * lat, fall: H.fall, splash: H.splash });
    } else if (f.t === 'water') {
      // (el largo del corte sale de la física del vuelo, no del mapa: ver medidas)
        const len = SALTO_LARGO, k = JUMPS[f.k] ? f.k : 'rio', J = JUMPS[k];
      out.push({
        t: 'water', k, s0, len, fall: J.fall, splash: J.splash,
        // las rampas no ocupan toda la calle: [centro, medio ancho]. Por donde
        // no hay rampa, la calle termina en el cauce.
        ramps: (f.ramps || [[0, ROAD + 8]]).map(([lat, hw]) => ({ lat, hw })),
        // salto en diagonal: del otro lado sólo queda firme una parte (pad); el
        // resto sigue siendo agua un rato, así que hay que saltar cruzado
        pad: f.pad ? { lat: f.pad[0], hw: f.pad[1], s0: wrap(s0 + len), len: PAD_LEN } : null,
        ramp: { t: 'ramp', s0: wrap(s0 - RAMP_LEN), len: RAMP_LEN },
        land: { t: 'land', s0: wrap(s0 + len), len: LAND_LEN },
        // solo: [de, hasta] de costado, si el corte es sólo del camino del medio
        // (al lado pasa un desvío que lo rodea): entonces no hay cauce que siga
        solo: f.solo || null,
        band: f.solo || k === 'techo' ? null : makeBand(T, s0 + len / 2, len / 2, k),
      });
    } else if (f.t === 'bridge') {
      const len = f.len || 420, k = GAPS[f.k] ? f.k : 'canon', G = GAPS[k];
      out.push({
        t: 'bridge', k, s0, len, w: f.w || 72, fall: G.fall, splash: G.splash,
        band: makeBand(T, s0 + len / 2, len / 2 - BRIDGE_FUNNEL, k),
      });
    } else if (f.t === 'slalom') {
      // se corta media calle de un lado y, más adelante, del otro: hay que zigzaguear
      const k = BLOCKS[f.k] ? f.k : 'obra', B = BLOCKS[k];
      const n = Math.max(2, f.n || 3), reach = f.reach || 0;
      const sp = f.gap || SLALOM_GAP;
      let side = f.first || -1;
      for (let i = 0; i < n; i++) {
        out.push({
          t: 'block', k, s0: wrap(s0 + i * sp), len: B.len, side, i,
          la: side < 0 ? -1e4 : -reach, lb: side < 0 ? reach : 1e4,
        });
        side = -side;
      }
    } else if (f.t === 'narrow') {
      out.push({ t: 'narrow', k: f.k || 'roca', s0, len: f.len || 600, w: f.w || 115 });
    } else if (f.t === 'surface') {
      const k = SURFACES[f.k] ? f.k : 'barro';
      out.push({ t: 'surface', k, s0, len: f.len || 800, grip: SURFACES[k].grip, max: SURFACES[k].max });
    } else if (f.t === 'fork') {
      // off corre la isla para un costado: un camino corto y apretado y otro largo
      out.push({ t: 'fork', k: f.k || 'granero', s0, len: f.len || 400, w: f.w || 72, off: f.off || 0, taper: f.taper || FORK_TAPER });
    } else if (f.t === 'zone') {
      const k = ZONES[f.k] ? f.k : 'tierra', Z = ZONES[k];
      const helado = T.themeKey === 'hielo' || T.themeKey === 'lago';
      const par = (v) => (Array.isArray(v) ? v : [v, v]);
      const road = par(f.road != null ? f.road : Z.road), wall = par(f.wall != null ? f.wall : Z.wall);
      out.push(Object.assign({}, Z, {
        grip: f.grip != null ? f.grip : Z.grip,
        t: 'zone', k, s0, len: f.len || 1200, side: f.side || 1, lado: f.lado || 0, ambos: !!f.ambos,
        // al costado de una cornisa hay vacío (o lava, en el volcán); en la costa, el mar
        fall: k === 'cornisa' ? (T.themeKey === 'hardcore' ? 'lava' : 'vacio') : helado ? 'hielo' : 'agua',
        splash: k === 'cornisa' ? (T.themeKey === 'hardcore' ? 2 : 0) : 1,
        roadL: road[0], roadR: road[1], wallL: wall[0], wallR: wall[1], taper: f.taper || Z.taper || ZONE_TAPER,
      }));
      // lo que hay adentro de cada lugar y se choca (lo dibuja el render con la
      // misma lista): columnas de la galería, máquinas de la planta, sombrillas
      const zl = out[out.length - 1], len = zl.len, h01 = (n) => { const v = Math.sin(n * 127.1 + s0 * 0.013) * 43758.5453; return v - Math.floor(v); };
      const poste = (d, lat, pk) => { const s = wrap(s0 + d), p = pointAt(T, s); out.push({ t: 'post', k: pk, s, lat, r: POSTS[pk].r, x: p.x + p.nx * lat, y: p.y + p.ny * lat, deZona: k }); };
      if (k === 'galeria') {
        // dos filas de columnas (por el medio se pasa; entre columna y vidriera, también)
        for (let d = zl.taper + 120; d < len - zl.taper - 60; d += 260) for (const lat of [-140, 140]) poste(d, lat, 'columna');
      } else if (k === 'planta') {
        // las máquinas, en isla, alternando de lado: hay que serpentear entre ellas
        let i = 0;
        for (let d = zl.taper + 150; d < len - zl.taper - 100; d += 330, i++) poste(d, (i % 2 ? 1 : -1) * (60 + h01(i) * 70), 'maquina');
      } else if (k === 'playa') {
        // sombrillas clavadas en la arena (más cerca del agua, más)
        let i = 0;
        for (let d = zl.taper + 80; d < len - zl.taper; d += 150 + h01(i) * 120, i++) poste(d, (f.side || 1) * (-200 + h01(i + 50) * 480), 'sombrilla');
      } else if (k === 'feria') {
        // algún puesto que se salió de la fila
        let i = 0;
        for (let d = zl.taper + 200; d < len - zl.taper - 100; d += 420 + h01(i) * 200, i++) poste(d, (i % 2 ? 1 : -1) * 105, 'puesto');
      }
    } else if (f.t === 'loma') {
      // lomas: a toda velocidad te hacen pegar un saltito (y en el aire no doblás)
      for (let i = 0; i < (f.n || 3); i++) out.push({ t: 'loma', k: f.k || 'tierra', s0: wrap(s0 + i * (f.gap || 250)), len: 70 });
    } else if (f.t === 'tren') {
      // paso a nivel: el tren cruza de costado a costado cada "every" segundos
      out.push({ t: 'tren', s0, len: 64, every: f.every || 15, off: f.off || 8, dir: f.dir || 1, cruce: 3.1, largo: 2000, ancho: 2000 });   // (≈1300/s, un carguero largo: tapa la calle ≈1,9 s)
    } else if (f.t === 'pistones') {
      // pistones que suben y bajan del piso, de un lado y del otro, desfasados
      const n = f.n || 3, sp = f.gap || 520;
      let side = f.first || -1;
      for (let i = 0; i < n; i++) {
        out.push({ t: 'piston', s0: wrap(s0 + i * sp), len: 64, side, i, la: side < 0 ? -1e4 : 0, lb: side < 0 ? 0 : 1e4, period: f.period || 3.4, ph: i * 0.5 });
        side = -side;
      }
    } else if (f.t === 'peaje') {
      // cabinas fijas que parten la calle en 4 carriles, y una barrera en cada uno
      for (const [a, b] of [[-1e4, -162], [-88, -72], [-8, 8], [72, 88], [162, 1e4]]) {
        out.push({ t: 'block', k: 'cabina', s0, len: 110, side: 0, la: a, lb: b });
      }
      [[-162, -88], [-72, -8], [8, 72], [88, 162]].forEach(([a, b], i) => {
        out.push({ t: 'barrera', s0: wrap(s0 + 96), len: 10, la: a, lb: b, i, period: f.period || 4.2, ph: [0, 0.52, 0.26, 0.78][i] });
      });
    } else if (f.t === 'rodantes') {
      // rocas que caen del barranco y cruzan rodando
      const n = f.n || 3;
      for (let k = 0; k < n; k++) out.push({ t: 'roca', s: wrap(s0 + k * (f.gap || 190)), every: f.every || 4, ph: k * 0.37, r: 44, w: f.w || 140, dir: k % 2 ? -1 : 1 });
    } else if (f.t === 'grua') {
      // autoelevador que va y viene de costado
      out.push({ t: 'grua', s: s0, amp: f.amp || 240, lat0: f.lat || 0, period: f.period || 5, ph: f.ph || 0, r: 40 });
    } else if (f.t === 'hielofino') {
      // hielo que se raja (aviso) y después se abre
      const p = pointAt(T, s0), lat = f.lat || 0;
      out.push({ t: 'hielofino', s: s0, lat, r: f.r || 58, x: p.x + p.nx * lat, y: p.y + p.ny * lat, period: f.period || 6, ph: f.ph || 0 });
    } else if (f.t === 'viaducto') {
      // la calle en el aire, con parapetos: abajo, lo que haya (sólo se ve distinto)
      out.push({ t: 'viaducto', s0, len: f.len || 1000 });
    } else if (f.t === 'levadizo') {
      // puente levadizo sobre el canal: cada tanto se levanta. Levantado, las
      // dos hojas son rampas; el que llega rápido salta el canal, el lento cae
      const len = f.len || 520;
      out.push({ t: 'levadizo', s0, len, period: f.period || 16, ph: f.ph || 0, fall: 'agua', splash: 1, band: makeBand(T, s0 + len / 2, len / 2 - 30, 'canal') });
    } else if (f.t === 'desvio') {
      // el camino se divide: el de siempre sigue derecho (con lo que tenga) y
      // otro se abre para un costado, rodea una isla (una manzana, un galpón,
      // un bosque) y vuelve. Es más largo, pero se esquiva lo del medio
      out.push({ t: 'desvio', s0, len: f.len || 1500, sg: f.lado || 1, sep: f.sep || 540, taper: f.taper || 460, lane: f.carril || 125, k: f.k || 'manzana' });
    } else if (f.t === 'trafico') {
      // autos (o camiones, vagonetas, un tranvía) que andan por la calle: para el
      // mismo lado (se pasan) o de frente por el otro carril (se esquivan)
      const k = f.k || 'auto';
      const largo = { auto: 64, camion: 120, tranvia: 170, vagoneta: 54, colectivo: 140 }[k] || 64;
      const ancho = { auto: 36, camion: 46, tranvia: 46, vagoneta: 40, colectivo: 46 }[k] || 40;
      out.push({ t: 'trafico', s0, len: f.len || 2000, n: f.n || 4, v: f.v || 200, dir: f.dir || 1, lat: f.lat || 0, k, largo, ancho, ph: f.ph || 0 });
    } else if (f.t === 'bola') {
      // algo enorme que viene rodando por la calle (una roca, una bola de nieve):
      // sale cada tanto desde atrás y se lleva puesto al que alcanza
      out.push({ t: 'bola', s0, len: f.len || 2000, v: f.v || 360, period: f.period || 14, r: f.r || 70, k: f.k || 'roca', ph: f.ph || 0 });
    } else if (f.t === 'pad') {
      out.push({ t: 'pad', s0, len: f.len || 70 });   // franja turbo
    } else if (f.t === 'post') {
      const k = POSTS[f.k] ? f.k : 'bolardo', p = pointAt(T, s0), lat = f.lat || 0;
      out.push({ t: 'post', k, s: s0, lat, r: f.r || POSTS[k].r, x: p.x + p.nx * lat, y: p.y + p.ny * lat });
    }
  }
  return out;
}

export function buildArena(def) {
  return {
    kind: 'arena', name: def.name, theme: THEMES[def.theme], themeKey: def.theme,
    w: def.w, h: def.h, game: def.game || 'battle', goal: def.goal || 0, round: def.round || 0,
    circles: def.circles.map(([x, y, r]) => ({ x, y, r })),
    rects: def.rects.map(([x, y, w, h]) => ({ x, y, w, h })),
    bounds: { minX: -300, minY: -300, maxX: def.w + 300, maxY: def.h + 300 },
  };
}
