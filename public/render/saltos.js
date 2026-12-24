// Cómo se ven los saltos (rampas sobre el agua, la lava, el barranco) y los puentes.

import { BRIDGE_FUNNEL, RAMP_H, ROAD, WALL, bandHalf, bandShift, pointAt, smooth01, spanAt } from '/shared/tracks.js';
import * as THREE from '/vendor/three/three.module.js';
import Tracks from '/shared/tracks.js';
import { Solid, TAU, at, bas, capaK, clamp, flatGeometry, inst, lam, pushQuad, rail, ribbon, ribbonFn, rng, tp } from './base.js';
import { Y_BANK, Y_DEEP, Y_FILL, pieRampa, repiso, set_pieRampa } from './piso.js';

// ---- cauces: ríos, barrancos, lava, cañones. Siguen por el paisaje.
const JUMP_STYLE = {
  rio: { agua: true, top: ['#9a6a36', '#86592b'], side: '#5b3b1c', bank: '#7a6440', fill: '#3d8fd6', deep: '#2468a8', rails: '#6b4a2a', pillars: '#6b4a2a' },
  barranco: { top: ['#b07a46', '#a06c3c'], side: '#7a4d28', bank: '#c08a56', fill: '#7a5230', deep: '#5a3a20', rocks: '#8a5a34' },
  lava: { top: ['#f2c230', '#2a2a2e'], side: '#4a4a52', bank: '#241816', fill: '#ff6a1a', deep: '#ffc04a', glow: true },
  grieta: { agua: true, top: ['#f6fafd', '#e4eef5'], side: '#c2d7e6', bank: '#f7fbfe', fill: '#2a6d9e', deep: '#123a5c', floes: true },
  canal: { agua: true, top: ['#3a3d48', '#353843'], side: '#7d808c', bank: '#8b8e9a', fill: '#2f7a9a', deep: '#174a60', rails: '#8b8e9a', pillars: '#6d707c', boxPillars: true },
  // de techo a techo (o el tramo que le falta al viaducto): sin fondo pintado,
  // abajo se ve el pasillo de verdad; la rampa es de chapa
  techo: { top: ['#8a8d96', '#7c7f88'], side: '#5a5d66', bank: '#3a3c42', fill: '#1a1b20', deep: '#101114', sinFondo: true },
};
const GAP_STYLE = {
  canon: { bank: '#b07040', fill: '#6a4428', deep: '#8a6040', deck: '#8a5a30', deck2: '#7a4e28', post: '#5b3b1c', towers: true },
  fiordo: { agua: true, bank: '#eef6fb', fill: '#2b6390', deep: '#163f63', deck: '#7a5533', deck2: '#6a4a2b', post: '#4a3220', pilings: true },
  abismo: { bank: '#4a3028', fill: '#3a3440', deep: '#5c5868', deck: '#5b5f66', deck2: '#4b4f56', post: '#f2c230', towers: true },
  colgante: { agua: true, bank: '#a0683c', fill: '#3d8fd6', deep: '#2468a8', deck: '#8a5a30', deck2: '#7a4e28', post: '#5b3b1c', towers: true },
};
// Puentes comunes por donde la ruta cruza el cauce en otra parte de la vuelta
export const DECK = { valle: '#a19a8c', duna: '#b39d80', hielo: '#a9b4bf', neon: '#5a5a6c', hardcore: '#4a4448', lago: '#a9b4bf' };

function bandStrip(b, uA, uB, y, color, basic) {
  const pos = [], idx = [];
  const P = (a, u) => [b.x + b.nx * a + b.ux * u, b.y + b.ny * a + b.uy * u];
  // (con relieve, también en tiras a lo ancho: el cauce está hundido en el
  // terreno y la franja tiene que bajar con él, no quedar tendida de borde a borde)
  const nU = capaK > 1 ? 6 : 1;
  for (let a = -b.ext[0]; a < b.ext[1]; a += 50) {
    const e = Math.min(b.ext[1], a + 50);
    const a0 = uA(a), a1 = uB(a), e0 = uA(e), e1 = uB(e);
    for (let k = 0; k < nU; k++) {
      const u0 = k / nU, u1 = (k + 1) / nU;
      pushQuad(pos, idx, y, P(a, a0 + (a1 - a0) * u0), P(a, a0 + (a1 - a0) * u1), P(e, e0 + (e1 - e0) * u1), P(e, e0 + (e1 - e0) * u0));
    }
  }
  // (cada capa gana la pelea de profundidad sobre la de abajo y sobre el terreno)
  const capa = y === Y_BANK ? 1 : y === Y_FILL ? 2 : 3;
  const m = new THREE.Mesh(flatGeometry(pos, idx), (basic ? bas : lam)({ color: new THREE.Color(color), polygonOffset: true, polygonOffsetFactor: -capa, polygonOffsetUnits: -4 * capa }));
  m.matrixAutoUpdate = false;
  return m;
}
function bandGroup(b, st, root) {
  const c = (a) => bandShift(b, a), h = (a) => bandHalf(b, a);
  root.add(bandStrip(b, (a) => c(a) - h(a) - 34, (a) => c(a) + h(a) + 34, Y_BANK, st.bank));
  const fill = bandStrip(b, (a) => c(a) - h(a), (a) => c(a) + h(a), Y_FILL, st.fill, st.glow);
  const deep = bandStrip(b, (a) => c(a) - h(a) * 0.45, (a) => c(a) + h(a) * 0.45, Y_DEEP, st.deep, st.glow);
  if (st.agua || st.glow) { liquido(fill.material, st.glow ? 'lava' : 'agua'); liquido(deep.material, st.glow ? 'lava' : 'agua'); }
  root.add(fill, deep);
}

// Agua y lava que se mueven: ondas que corren, brillitos del sol en el agua, y
// en la lava, vetas que laten y se desplazan. (Se hace en el sombreador: sin costo de CPU.)
export const LIQ_T = { value: 0 }, LIQ_NOCHE = { value: 0 };
export function liquido(mat, tipo) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uT = LIQ_T;
    sh.uniforms.uNoche = LIQ_NOCHE;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWp;\nvarying vec3 vWp3;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWp3 = (modelMatrix * vec4(transformed, 1.0)).xyz; vWp = vWp3.xz;');
    const ondas = tipo === 'lava'
      ? [
        'float n1 = sin(vWp.x * 0.021 + uT * 0.9) * sin(vWp.y * 0.018 - uT * 0.7);',
        'float n2 = sin((vWp.x - vWp.y) * 0.047 + uT * 1.6) * 0.5 + sin(vWp.x * 0.09 - uT * 2.1) * 0.25;',
        'float v = n1 + n2;',
        'diffuseColor.rgb *= 0.75 + 0.35 * v;',
        'diffuseColor.rgb += vec3(1.0, 0.75, 0.3) * smoothstep(0.8, 1.4, v) * 0.6;',
      ]
      : [
        // oleaje: varias ondas que cruzan en direcciones distintas, con su pendiente
        // (de ahí sale la normal de la superficie, para el reflejo)
        'float h = 0.0; vec2 gr = vec2(0.0);',
        'ola(vec2(0.8, 0.6), 0.035, 1.3, 1.0, h, gr);',
        'ola(vec2(-0.5, 0.86), 0.052, 1.7, 0.7, h, gr);',
        'ola(vec2(0.2, -0.98), 0.09, 2.4, 0.45, h, gr);',
        'ola(vec2(-0.93, -0.3), 0.14, 3.1, 0.3, h, gr);',
        'ola(vec2(0.6, -0.8), 0.17, 3.7, 0.12, h, gr);',
        'vec3 nAg = normalize(vec3(-gr.x * 3.2, 1.0, -gr.y * 3.2));',
        'vec3 vAg = normalize(cameraPosition - vWp3);',
        'float fres = pow(1.0 - max(dot(nAg, vAg), 0.0), 3.0);',
        // valles más hondos y crestas más claras; de lejos (rasante) refleja el cielo
        'diffuseColor.rgb *= 0.86 + 0.09 * h;',
        'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.78, 0.92) * (1.0 - 0.7 * uNoche), clamp(fres * 0.55, 0.0, 0.4));',
        'float n2 = sin((vWp.x + vWp.y) * 0.013 + uT * 0.7);',
        'diffuseColor.rgb *= 0.95 + 0.07 * n2;',
        // el sol en el agua: la reflexión de la luz en cada ola (lo que se ve como destellos)
        'vec3 rAg = reflect(-normalize(vec3(-0.72, 0.85, -0.48)), nAg);',
        'float aguaSol = pow(max(dot(rAg, vAg), 0.0), 140.0) * 1.1 + pow(max(dot(rAg, vAg), 0.0), 10.0) * 0.07;',
        'aguaSol *= 1.0 - uNoche;',
      ];
    const olaFn = tipo === 'lava' ? '' : [
      'void ola(vec2 d, float k, float w, float a, inout float h, inout vec2 g) {',
      '  float ph = dot(d, vWp) * k + uT * w;',
      '  h += a * sin(ph); g += a * k * cos(ph) * d;',
      '}',
    ].join('\n');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWp;\nvarying vec3 vWp3;\nuniform float uT;\nuniform float uNoche;\n' + olaFn)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + ondas.join('\n'));
    if (tipo !== 'lava') sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight += vec3(1.0, 0.97, 0.88) * aguaSol;\n#include <opaque_fragment>');
  };
  mat.customProgramCacheKey = () => 'liq2-' + tipo;
  repiso(mat);
}

// Rampa sólida entre s0 y s0+len: sube hacia el cauce (o baja del otro lado)
// (a y b: de qué costado a qué costado de la calle va la rampa)
function rampSolid(T, s0, len, up, st, S, a, b) {
  const n = 10;
  if (a == null) { a = -(ROAD + 8); b = ROAD + 8; }
  const hAt = (t) => RAMP_H * (up ? Math.pow(t, 1.6) : Math.pow(1 - t, 1.3));
  for (let k = 0; k < n; k++) {
    const ta = k / n, tb = (k + 1) / n;
    const sa = s0 + len * ta, sb = s0 + len * tb, ha = hAt(ta), hb = hAt(tb);
    S.quad(tp(T, sa, a, ha), tp(T, sa, b, ha), tp(T, sb, b, hb), tp(T, sb, a, hb), st.top[k % st.top.length]);
    S.quad(tp(T, sa, a, pieRampa), tp(T, sa, a, ha), tp(T, sb, a, hb), tp(T, sb, a, pieRampa), st.side);
    S.quad(tp(T, sa, b, pieRampa), tp(T, sa, b, ha), tp(T, sb, b, hb), tp(T, sb, b, pieRampa), st.side);
  }
  // la cara cortada que da al cauce
  const sEnd = up ? s0 + len : s0;
  S.quad(tp(T, sEnd, a, pieRampa), tp(T, sEnd, b, pieRampa), tp(T, sEnd, b, RAMP_H), tp(T, sEnd, a, RAMP_H), st.side);
}   // (hasta dónde bajan los costados de una rampa: con relieve, hasta el cauce)

export function buildJump(T, f, root, th) {
  const st = JUMP_STYLE[f.k] || JUMP_STYLE.rio;
  const rnd = rng(Math.round(f.s0));
  // (con relieve no hay franja pintada: abajo está el cauce de verdad, hondo,
  // que sigue por el paisaje; las rampas bajan hasta él)
  set_pieRampa(T.relieve ? -150 : Y_FILL);
  if (f.band && !T.relieve) bandGroup(f.band, st, root);
  // el tramo exacto que falta de pista, del mismo color que el cauce
  if (!st.sinFondo && !T.relieve) { const corte = ribbon(T, -(WALL + 10), WALL + 10, Y_FILL, st.fill, (i) => spanAt(T, T.cum[i], f) >= 0); if (st.agua || st.glow) liquido(corte.material, st.glow ? 'lava' : 'agua'); root.add(corte); }
  const S = Solid();
  const tramos = f.ramps.map((r) => [Math.max(-(ROAD + 8), r.lat - r.hw), Math.min(ROAD + 8, r.lat + r.hw)]);
  for (const [a, b] of tramos) rampSolid(T, f.ramp.s0, f.ramp.len, true, st, S, a, b);
  if (f.pad) {
    // salto en diagonal: del otro lado sólo hay piso donde está el aterrizaje;
    // al costado sigue el agua. Una flecha pintada antes de la rampa lo avisa.
    const pa = Math.max(-(ROAD + 8), f.pad.lat - f.pad.hw), pb = Math.min(ROAD + 8, f.pad.lat + f.pad.hw);   // (la bajada: el ancho del aterrizaje)
    rampSolid(T, f.land.s0, f.land.len, false, st, S, pa, pb);
    // al costado, el agua entra como una ensenada: la orilla se abre en curva
    // (Tracks.padBorde: la misma forma con la que la simulación te tira al agua)
    const enPad = (i) => spanAt(T, T.cum[i], f.pad) >= 0;
    const borde = (i) => Tracks.padBorde(f.pad, Math.max(0, spanAt(T, T.cum[i], f.pad)));
    const lo = (i) => Math.max(-(ROAD + 8), borde(i)[0]), hi = (i) => Math.min(ROAD + 8, borde(i)[1]);
    const W2 = WALL + 10, hay = (fn) => (i) => enPad(i) && fn(i);
    // (del lado de afuera la ensenada también se cierra en curva, no contra una recta)
    const fuera = (i) => { const t = clamp(spanAt(T, T.cum[i], f.pad) / f.pad.len, 0, 1); return W2 + 70 * (1 - smooth01(t)); };
    const conAgua = [];
    // la orilla (tierra mojada) y el agua, de cada lado mientras quede agua
    // (con relieve, el agua es la del cauce, abajo: acá sólo el borde del aterrizaje, con su pared)
    if (T.relieve) {
      const Sp = Solid(), n = 16;
      for (let k = 0; k < n; k++) {
        const da = (f.pad.len * k) / n, db = (f.pad.len * (k + 1)) / n, sa = f.pad.s0 + da, sb = f.pad.s0 + db;
        const ba = Tracks.padBorde(f.pad, da), bb = Tracks.padBorde(f.pad, db);
        if (ba[0] > -W2 + 2) Sp.quad(tp(T, sa, ba[0], pieRampa), tp(T, sa, ba[0], 1), tp(T, sb, bb[0], 1), tp(T, sb, bb[0], pieRampa), st.side);
        if (ba[1] < W2 - 2) Sp.quad(tp(T, sb, bb[1], pieRampa), tp(T, sb, bb[1], 1), tp(T, sa, ba[1], 1), tp(T, sa, ba[1], pieRampa), st.side);
      }
      root.add(Sp.build());
    } else {
    root.add(ribbonFn(T, (i) => -fuera(i) - 30, (i) => borde(i)[0] + 16, Y_BANK, st.bank, hay((i) => borde(i)[0] > -W2 + 2)));
    root.add(ribbonFn(T, (i) => borde(i)[1] - 16, (i) => fuera(i) + 30, Y_BANK, st.bank, hay((i) => borde(i)[1] < W2 - 2)));
    conAgua.push(ribbonFn(T, (i) => -fuera(i), (i) => borde(i)[0], Y_FILL, st.fill, hay((i) => borde(i)[0] > -W2 + 2)));
    conAgua.push(ribbonFn(T, (i) => borde(i)[1], fuera, Y_FILL, st.fill, hay((i) => borde(i)[1] < W2 - 2)));
    for (const m of conAgua) { if (st.agua || st.glow) liquido(m.material, st.glow ? 'lava' : 'agua'); root.add(m); }
    }
    root.add(ribbonFn(T, lo, hi, 1.0, th.road, enPad));
    // (cuando la tierra firme ya pasa el asfalto: la banquina hasta la orilla)
    root.add(ribbonFn(T, (i) => borde(i)[0], () => -(ROAD + 8), 0.8, st.bank, hay((i) => borde(i)[0] < -(ROAD + 10))));
    root.add(ribbonFn(T, () => ROAD + 8, (i) => borde(i)[1], 0.8, st.bank, hay((i) => borde(i)[1] > ROAD + 10)));
    root.add(ribbonFn(T, (i) => lo(i) - 4, (i) => lo(i) + 4, 1.6, '#f2c230', hay((i) => lo(i) > -(ROAD + 6))));
    root.add(ribbonFn(T, (i) => hi(i) - 4, (i) => hi(i) + 4, 1.6, '#f2c230', hay((i) => hi(i) < ROAD + 6)));
    // las flechas: del centro de la rampa hacia el aterrizaje
    const r0 = f.ramps[0], D = f.ramp.len + f.len + 110;
    const ang = Math.atan2(f.pad.lat - r0.lat, D);
    // flechas ">" pintadas: la punta apunta hacia el aterrizaje
    const fl = [], L = 44;
    for (let k = 0; k < 3; k++) {
      const s = f.ramp.s0 - 210 + k * 55, p = pointAt(T, s);
      const tx = p.x + p.nx * r0.lat, ty = p.y + p.ny * r0.lat;                    // la punta
      const dx = p.ux * Math.cos(ang) + p.nx * Math.sin(ang), dy = p.uy * Math.cos(ang) + p.ny * Math.sin(ang);
      for (const sg of [-1, 1]) {
        const b = Math.atan2(-dy, -dx) + sg * 0.6;                               // cada brazo, hacia atrás
        const bx = Math.cos(b), by = Math.sin(b);
        fl.push({ x: tx + bx * L / 2, y: 1.8, z: ty + by * L / 2, ry: -b, sx: L, sy: 0.6, sz: 10, c: 0xf2c230 });
      }
    }
    root.add(inst(['box', 1, 1, 1], fl, true));
  } else rampSolid(T, f.land.s0, f.land.len, false, st, S);
  root.add(S.build());
  const d = ROAD + 8;
  const hUp = (s) => RAMP_H * Math.pow(clamp((s - f.ramp.s0) / f.ramp.len, 0, 1), 1.6);
  const hDn = (s) => RAMP_H * Math.pow(1 - clamp((s - f.land.s0) / f.land.len, 0, 1), 1.3);
  // donde no hay rampa la calle se corta: borde rayado amarillo y negro
  const corte = [];
  for (let lat = -(ROAD + 6); lat < ROAD + 6; lat += 20) {
    const m = lat + 10;
    if (tramos.some(([a, b]) => m > a - 4 && m < b + 4)) continue;
    corte.push(at(T, f.s0 - 5, m, 3, { sx: 10, sy: 6, sz: 19, c: Math.floor(lat / 20) % 2 ? 0xf2c230 : 0x1a1a1a }));
  }
  root.add(inst(['box', 1, 1, 1], corte, true));
  if (st.rails) {
    // las barandas del puente que quedaron en pie (a los costados de cada rampa)
    const posts = [];
    const tramo = (sA, len, hf, bordes) => {
      for (let k = 0; k <= 4; k++) {
        const s = sA + (len * k) / 4, h = hf(s) + 16;
        for (const lat of bordes) posts.push(at(T, s, lat, h / 2, { sx: 5, sy: h, sz: 5, c: st.rails }));
      }
      for (let k = 0; k < 4; k++) {
        const sa = sA + (len * k) / 4, sb = sA + (len * (k + 1)) / 4;
        const ha = hf(sa) + 14, hb = hf(sb) + 14;
        const L = Math.hypot(len / 4, hb - ha);
        for (const lat of bordes) posts.push(at(T, (sa + sb) / 2, lat, (ha + hb) / 2, { sx: L, sy: 3, sz: 4, rz: Math.atan2(hb - ha, len / 4), c: st.rails }));
      }
    };
    for (const [a, b] of tramos) tramo(f.ramp.s0, f.ramp.len, hUp, [a - 3, b + 3]);
    tramo(f.land.s0, f.land.len, hDn, [-(d + 3), d + 3]);
    root.add(inst(['box', 1, 1, 1], posts));
  }
  if (st.pillars) {
    // los pilares del puente caído, cortados a ras del agua
    const list = [];
    for (const t of [0.34, 0.68]) {
      for (const sg of [-1, 1]) {
        const h = 10 + rnd() * 14;
        list.push(at(T, f.s0 + f.len * t, sg * (ROAD - 40), Y_FILL + h / 2, st.boxPillars
          ? { sx: 22, sy: h, sz: 30, c: st.pillars }
          : { sx: 13, sy: h, sz: 13, c: st.pillars }));
      }
    }
    root.add(inst(st.boxPillars ? ['box', 1, 1, 1] : ['cyl', 1, 1.15, 1, 8], list));
  }
  if (st.floes && f.band) {
    // témpanos flotando en la grieta
    const b = f.band, list = [];
    for (let k = 0; k < 26; k++) {
      const a = (rnd() * 2 - 1) * (WALL + 600), u = bandShift(b, a) + (rnd() * 2 - 1) * bandHalf(b, a) * 0.7;
      const r = 10 + rnd() * 22;
      list.push({ x: b.x + b.nx * a + b.ux * u, y: Y_FILL + 1.4, z: b.y + b.ny * a + b.uy * u, ry: rnd() * TAU, sx: r, sy: 1, sz: r * (0.6 + rnd() * 0.5), c: rnd() < 0.5 ? 0xf4fbff : 0xdcecf6 });
    }
    root.add(inst(['cyl', 1, 1, 3, 7], list));
  }
  if (st.rocks) {
    // piedras sueltas al borde del barranco
    const list = [];
    for (let k = 0; k < 10; k++) {
      const s = f.s0 + (rnd() < 0.5 ? -rnd() * 30 : f.len + rnd() * 30);
      const lat = (rnd() < 0.5 ? -1 : 1) * (d + 20 + rnd() * 60);
      list.push(at(T, s, lat, 6, { sx: 10 + rnd() * 10, sy: 7 + rnd() * 6, sz: 10 + rnd() * 10, ry: rnd() * TAU, c: st.rocks }));
    }
    root.add(inst(['dod', 1], list));
  }
}

export function buildBridge(T, f, root, th) {
  const st = GAP_STYLE[f.k] || GAP_STYLE.canon;
  const inner = { s0: f.s0 + BRIDGE_FUNNEL, len: f.len - 2 * BRIDGE_FUNNEL };
  const dentro = (i) => spanAt(T, T.cum[i], inner) >= 0;
  // (con relieve, alrededor está el terreno de verdad: abajo del tramo angosto,
  // hundido, el agua o el vacío; el terreno ahí se hunde todavía más)
  const yFondo = T.relieve ? -30 : Y_FILL;
  if (!T.relieve) {
    bandGroup(f.band, st, root);
    root.add(ribbon(T, -(WALL + 10), WALL + 10, Y_FILL, st.fill, dentro));
  }
  // el tablero: tablones de dos tonos y vigas en los bordes
  root.add(ribbon(T, -f.w, f.w, 1.0, st.deck, (i) => dentro(i) && i % 2 === 0));
  root.add(ribbon(T, -f.w, f.w, 1.0, st.deck2, (i) => dentro(i) && i % 2 === 1));
  root.add(ribbon(T, -f.w, -f.w + 6, 2.2, st.post, dentro));
  root.add(ribbon(T, f.w - 6, f.w, 2.2, st.post, dentro));
  // el costado del tablero, que cae hacia el vacío
  const S = Solid();
  for (let s = inner.s0; s < inner.s0 + inner.len - 0.1; s += 20) {
    const e = Math.min(inner.s0 + inner.len, s + 20);
    for (const sg of [-1, 1]) S.quad(tp(T, s, sg * f.w, 2.2), tp(T, e, sg * f.w, 2.2), tp(T, e, sg * f.w, yFondo), tp(T, s, sg * f.w, yFondo), st.post);
  }
  root.add(S.build());
  const list = [];
  if (st.towers) {
    // torres en las cabeceras: el puente cuelga entre ellas, sin barandas
    for (const s of [inner.s0, inner.s0 + inner.len]) {
      for (const sg of [-1, 1]) list.push(at(T, s, sg * (f.w + 10), 28, { sx: 12, sy: 56, sz: 12, c: st.post }));
    }
  }
  if (st.pilings) {
    // pilotes del muelle asomando del agua
    for (let s = inner.s0 + 30; s < inner.s0 + inner.len - 10; s += 70) {
      for (const sg of [-1, 1]) list.push(at(T, s, sg * (f.w + 12), Y_FILL + 6, { sx: 9, sy: 14, sz: 9, c: st.post }));
    }
  }
  root.add(inst(['box', 1, 1, 1], list));
  // el embudo de barandas que te mete en el puente
  const rails = [], lim0 = WALL - 15;
  const latF = (s) => {
    let d = s - f.s0; if (d < 0) d += T.L;
    const borde = Math.min(d, f.len - d);
    return f.w + 8 + (lim0 - f.w) * (1 - clamp(borde / BRIDGE_FUNNEL, 0, 1));
  };
  for (const [a, b] of [[f.s0, f.s0 + BRIDGE_FUNNEL], [f.s0 + f.len - BRIDGE_FUNNEL, f.s0 + f.len]]) {
    for (const sg of [-1, 1]) rail(T, a, b, (s) => sg * latF(s), 22, 8, [th.wallA, th.wallB], rails, 20);
  }
  root.add(inst(['box', 1, 1, 1], rails));
}
