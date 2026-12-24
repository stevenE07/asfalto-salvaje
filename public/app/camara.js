// La cámara y el decorado de cada pista.

import { VIEW_H, VIEW_R, VIEW_W } from '/shared/common.js';
import { WALL, pointAt } from '/shared/tracks.js';
import { S, TAU, TRACKS, clamp, seeded } from './base.js';

function fitZoom(A) { return Math.max((A.w + 200) / VIEW_W, (A.h + 300) / VIEW_H); }
export function updateCamera(dt) {
  const W = S.world;
  if (!W) {
    // lobby / inicio: recorre una pista de fondo
    if (!S.attract) {
      const idx = Math.floor(Math.random() * TRACKS.length);
      S.attract = { T: TRACKS[idx], idx, s: Math.random() * 5000, decor: genDecor(TRACKS[idx], idx) };
    }
    const A = S.attract;
    A.s += 260 * dt;
    const pt = pointAt(A.T, A.s);
    S.cam.x = pt.x; S.cam.y = pt.y; S.cam.zoom = 1;
    return;
  }
  if (!W.arena) {
    let tz = 1;
    if (W.camX != null) {
      if (!S.camInit) { S.cam.x = W.camX; S.cam.y = W.camY; S.camInit = true; }
      S.cam.x = W.camX; S.cam.y = W.camY;
      // si los autos se separan, la cámara se aleja hasta mostrar el círculo
      // entero; si van todos juntos, vuelve a acercarse
      let lejos = 0;
      for (const c of S.cars.values()) if (c.alive) lejos = Math.max(lejos, Math.hypot(c.x - W.camX, c.y - W.camY));
      const R = VIEW_R * (W.phase === 'race' ? W.shrink || 1 : 1);
      const ver = clamp(lejos + 260, 0, R * 1.05);
      const medio = Math.min(S.cssW, S.cssH) / S.baseScale / 2;   // lo que se ve con zoom 1
      tz = clamp(ver / medio, 1, (R * 1.05) / medio);
    }
    if (!S.camZoomInit) { S.cam.zoom = tz; S.camZoomInit = true; }
    // alejarse rápido (para no perder a nadie) y acercarse despacio
    S.cam.zoom += (tz - S.cam.zoom) * Math.min(1, dt * (tz > S.cam.zoom ? 3 : 0.8));
    return;
  }
  const A = W.map;
  const mine = S.cars.get(S.me.id);
  let tx, ty, tz;
  if (W.game === 'futbol') {
    // en el fútbol se ve la cancha entera: la pelota importa más que tu auto
    tz = fitZoom(A) * 0.98; tx = A.w / 2; ty = A.h / 2;
  } else if (W.game === 'refugio' || W.game === 'papa' || W.game === 'corona') {
    // canchas chicas: se ven casi enteras, corridas apenas hacia tu auto
    tz = fitZoom(A) * 0.94;
    tx = A.w / 2; ty = A.h / 2;
    if (mine && mine.alive) { tx += (mine.x - tx) * 0.2; ty += (mine.y - ty) * 0.2; }
  } else if (W.game === 'sumo') {
    // la plataforma entera: a medida que se desmorona, la cámara se acerca
    const r = (S.gs && S.gs.r) || A.round;
    tz = clamp((r * 2 + 380) / VIEW_H, 0.9, fitZoom(A));
    tx = A.w / 2; ty = A.h / 2;
    if (mine && mine.alive) { tx += (mine.x - tx) * 0.25; ty += (mine.y - ty) * 0.25; }
  } else if (mine && mine.alive && !S.me.tv) {
    tx = mine.x; ty = mine.y; tz = 1.05;
  } else {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, n = 0;
    for (const c of S.cars.values()) if (c.alive) { n++; x0 = Math.min(x0, c.x); y0 = Math.min(y0, c.y); x1 = Math.max(x1, c.x); y1 = Math.max(y1, c.y); }
    if (!n) { x0 = 0; y0 = 0; x1 = A.w; y1 = A.h; }
    const pad = 380;
    tz = clamp(Math.max((x1 - x0 + pad * 2) / VIEW_W, (y1 - y0 + pad * 2) / VIEW_H), 1, fitZoom(A));
    tx = (x0 + x1) / 2; ty = (y0 + y1) / 2;
  }
  const vw = (S.cssW / S.baseScale) * tz, vh = (S.cssH / S.baseScale) * tz;
  if (W.game !== 'sumo') {   // (la plataforma no tiene bordes que respetar)
    tx = vw >= A.w + 200 ? A.w / 2 : clamp(tx, vw / 2 - 100, A.w + 100 - vw / 2);
    ty = vh >= A.h + 200 ? A.h / 2 : clamp(ty, vh / 2 - 100, A.h + 100 - vh / 2);
  }
  if (!S.camInit) { S.cam.x = tx; S.cam.y = ty; S.cam.zoom = tz; S.camInit = true; }
  const k = Math.min(1, dt * 6);
  S.cam.x += (tx - S.cam.x) * k; S.cam.y += (ty - S.cam.y) * k;
  S.cam.zoom += (tz - S.cam.zoom) * Math.min(1, dt * 2.5);
}

// ------------------------------------------------------------------ render: mapa
const decorCache = new Map();
export function genDecor(T, idx) {
  if (decorCache.has(T)) return decorCache.get(T);
  const rnd = seeded(1234 + idx * 977);
  const list = [];
  const b = T.bounds, types = T.theme.decor, cell = 140;
  for (let x = b.minX; x < b.maxX; x += cell) {
    for (let y = b.minY; y < b.maxY; y += cell) {
      if (rnd() < 0.4) continue;
      const px = x + rnd() * cell, py = y + rnd() * cell;
      // en los mapas grandes, lo que crece depende del bioma de la parte más cercana
      let tipos = types;
      if (T.biome) {
        let bi = 0, bd = Infinity;
        for (let i = 0; i < T.N; i += 3) { const d = (px - T.xs[i]) ** 2 + (py - T.ys[i]) ** 2; if (d < bd) { bd = d; bi = i; } }
        tipos = window.Tracks.THEMES[T.biomeKeys[T.biome[bi]]].decor;
      }
      const r0 = rnd();
      const type = tipos[Math.floor(r0 * tipos.length)];
      const s = 0.7 + rnd() * 0.6;
      const extra = (type === 'building' ? 110 * s : 45 * s) + 20;
      // (en las plazas y explanadas el borde está más lejos que la pared común)
      let cerca = false;
      for (let i = 0; i < T.N; i += 2) {
        const w = (T.wmax ? T.wmax[i] : WALL) + extra;
        if ((px - T.xs[i]) ** 2 + (py - T.ys[i]) ** 2 < w * w) { cerca = true; break; }
      }
      if (cerca) continue;
      // en los mapas grandes, lo de cerca lo arma cada lugar; acá sólo lo de lejos, en manchas
      if (T.terreno) {
        let lejos = true;
        for (let i = 0; i < T.N; i += 4) if ((px - T.xs[i]) ** 2 + (py - T.ys[i]) ** 2 < 1000 * 1000) { lejos = false; break; }
        if (!lejos) continue;
        const mx = Math.floor(px / 1100), my = Math.floor(py / 1100);
        const mancha = Math.abs(Math.sin(mx * 12.9898 + my * 78.233) * 43758.5453) % 1;
        if (mancha < 0.5) continue;
      }
      if (window.Tracks.sceneryAt(T, px, py, 60)) continue;   // nada de árboles adentro del río
      list.push({ x: px, y: py, type, s, r: rnd() * TAU, c: Math.floor(rnd() * 3) });
    }
  }
  decorCache.set(T, list);
  return list;
}
