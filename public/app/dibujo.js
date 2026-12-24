// El cuadro: el bucle de dibujo (3D, o 2D si no hay 3D), los nombres, el minimapa.

import SFX from '../sfx.js';
import { VIEW_R } from '/shared/common.js';
import { $, S, TAU, clamp, ctx, isTouch, roundRect } from './base.js';
import { updateCamera } from './camara.js';
import { bombaTicTac, elegirMusica, explosion, localEffects, refugioFx } from './eventos.js';
import { drawHUD, updateDomHud } from './hud.js';
import { sampleWorld } from './red.js';
import { ANTI_FX } from './superpuestos.js';

// ------------------------------------------------------------------ render principal
let lastFrame = performance.now();
export function frame(now) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;
  sampleWorld(now);
  updateCamera(dt);
  localEffects(dt);
  refugioFx(dt);
  bombaTicTac(dt);
  elegirMusica();
  render(now / 1000);
  updateDomHud();
  requestAnimationFrame(frame);
}

// El mundo se dibuja en 3D (render3d.js); acá queda sólo el HUD en 2D.
export let R = null, r3dFail = false, sceneKey = null;
function use3D() {
  if (R) return R;
  if (r3dFail || !window.R3D) return null;
  try {
    window.R3D.init($('scene'));
    R = window.R3D;
    R.resize(S.cssW, S.cssH, S.dpr3);
  } catch (err) {
    console.error('3D no disponible', err);
    r3dFail = true;
    return null;
  }
  return R;
}

function render(time) {
  const W = S.world;
  const R3 = use3D();
  if (R3) {
    const key = W ? 'w' + W.id : S.attract ? 'a' + S.attract.idx : null;
    if (key !== sceneKey) {
      sceneKey = key;
      if (!key) R3.setScene(null);
      else if (W) R3.setScene({ kind: W.kind, map: W.map, decor: W.decor });
      else R3.setScene({ kind: 'track', map: S.attract.T, decor: S.attract.decor });
    }
    R3.frame(S, time);
    // los que cayeron por un precipicio y tocaron el piso: explotan ahí
    if (S.choques && S.choques.length) {
      for (const ch of S.choques) {
        explosion(ch.x, ch.y, ch.c, true); SFX.bigBoom(); S.shake = Math.max(S.shake, 0.5);
        (S.estrellados || (S.estrellados = new Set())).add(ch.id);
      }
      S.choques.length = 0;
    }
  }
  // HUD 2D sobre la escena
  ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
  ctx.clearRect(0, 0, S.cssW, S.cssH);
  if (!W) return;
  if (R3) drawTags(W, time);
  if (W.arena && W.game !== 'futbol') drawMinimap(W);
  drawHUD(W, time);
}

function drawTags(W, time) {
  ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.lineJoin = 'round';
  for (const c of S.cars.values()) {
    if (!c.alive) continue;
    const p = R.project(c.x, c.y, 44 + (c.z || 0));
    if (!p[2]) continue;
    const k = R.scaleAt(c.x, c.y);
    const fs = clamp(Math.round(26 * k), 11, 19);
    const sx = p[0], sy = p[1];
    const me = c.id === S.me.id;
    const label = me ? `▼ ${c.name}` : c.name;
    ctx.font = `${me ? 800 : 700} ${fs}px "Rubik", system-ui, sans-serif`;
    const y = sy - 6 - (me ? Math.sin(time * 5) * 2 : 0);
    ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.strokeText(label, sx, y);
    ctx.fillStyle = me ? '#ffffff' : c.color.hex; ctx.fillText(label, sx, y);
    // los anti-poderes que tiene encima, arriba del nombre (para que todos vean quién los sufre)
    const efectos = ANTI_FX.filter((a) => c.f & a.bit);
    if (efectos.length) {
      const fs2 = clamp(Math.round(fs * 1.25), 15, 24), salto = Math.abs(Math.sin(time * 6)) * 4;
      ctx.font = `${fs2}px system-ui`;
      // si tiene poder o anti-poder, sus carteles flotan arriba del auto: los efectos van más arriba todavía
      let techo = y - fs - 6;
      if (c.item || c.anti) { const pb = R.project(c.x, c.y, 118 + 24 + (c.z || 0)); techo = Math.min(techo, pb[1] - 6); }
      efectos.forEach((a, k) => {
        const ex = sx + (k - (efectos.length - 1) / 2) * (fs2 + 6), ey = techo - salto;
        ctx.fillStyle = a.col; ctx.beginPath(); ctx.arc(ex, ey - fs2 * 0.35, fs2 * 0.68, 0, TAU); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.fillText(a.icon, ex, ey);
      });
    }
    if (W.arena) {
      const g = R.project(c.x, c.y, 0);
      const r = clamp(7 * k, 3, 6);
      for (let i = 0; i < 3; i++) {
        ctx.fillStyle = i < c.hp ? '#ff4d5e' : 'rgba(0,0,0,0.5)';
        ctx.beginPath(); ctx.arc(g[0] + (i - 1) * r * 2.6, g[1] + r * 2.4, r, 0, TAU); ctx.fill();
      }
    }
  }
  drawFueraDeCuadro(W);
}

// La zona de eliminación es un círculo más grande que la pantalla, así que
// podés estar vivo y no verte: una flecha en el borde dice para dónde quedaste.
function drawFueraDeCuadro(W) {
  if (W.arena || W.camX == null) return;
  const me = S.cars.get(S.me.id);
  if (!me || !me.alive) return;
  const p = R.project(me.x, me.y, 30);
  const w = S.cssW, h = S.cssH, m = 54;
  if (p[2] && p[0] > m && p[0] < w - m && p[1] > m && p[1] < h - m) return;
  let dx = p[0] - w / 2, dy = p[1] - h / 2;
  if (!p[2]) { dx = -dx; dy = -dy; }
  const l = Math.hypot(dx, dy) || 1;
  dx /= l; dy /= l;
  const k = Math.min((w / 2 - m) / Math.max(1e-3, Math.abs(dx)), (h / 2 - m) / Math.max(1e-3, Math.abs(dy)));
  const sx = w / 2 + dx * k, sy = h / 2 + dy * k;
  const falta = Math.round(VIEW_R * (W.shrink || 1) - Math.hypot(me.x - W.camX, me.y - W.camY));
  const urgente = falta < 220;
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(Math.atan2(dy, dx));
  ctx.fillStyle = urgente ? '#ff4d4d' : me.color.hex;
  ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(20, 0); ctx.lineTo(-13, -14); ctx.lineTo(-6, 0); ctx.lineTo(-13, 14);
  ctx.closePath(); ctx.stroke(); ctx.fill();
  ctx.restore();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = '800 13px "Rubik", system-ui';
  const txt = urgente ? '¡VOLVÉ!' : `VOS · ${Math.max(0, falta)}`;
  const tx = sx - dx * 26, ty = sy - dy * 26;
  ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.strokeText(txt, tx, ty);
  ctx.fillStyle = urgente ? '#ff8f8f' : '#ffffff'; ctx.fillText(txt, tx, ty);
}

function drawMinimap(W) {
  const A = W.map;
  const mw = Math.min(isTouch ? 140 : 170, S.cssW * 0.2), mh = (mw * A.h) / A.w;
  const x0 = S.cssW - mw - 12, y0 = isTouch ? 110 : 72;
  ctx.fillStyle = 'rgba(10,8,20,0.6)'; roundRect(x0 - 4, y0 - 4, mw + 8, mh + 8, 8); ctx.fill();
  const sx = mw / A.w, sy = mh / A.h;
  ctx.fillStyle = 'rgba(255,255,255,0.18)';
  for (const k of A.circles) { ctx.beginPath(); ctx.arc(x0 + k.x * sx, y0 + k.y * sy, k.r * sx, 0, TAU); ctx.fill(); }
  for (const q of A.rects) ctx.fillRect(x0 + q.x * sx, y0 + q.y * sy, q.w * sx, q.h * sy);
  if (W.sdOn && W.safeR > 0) { ctx.strokeStyle = '#ff4040'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(x0 + (A.w / 2) * sx, y0 + (A.h / 2) * sy, W.safeR * sx, 0, TAU); ctx.stroke(); }
  // los refugios, en verde (rojo en los últimos segundos)
  const rf = S.gs && S.gs.rf;
  if (rf) for (const [x, y, r] of rf[4]) {
    const urge = rf[0] === 1 && rf[1] <= 30;
    ctx.fillStyle = urge ? 'rgba(255,70,70,0.55)' : 'rgba(93,255,154,0.5)';
    ctx.beginPath(); ctx.arc(x0 + x * sx, y0 + y * sy, Math.max(4, r * sx), 0, TAU); ctx.fill();
  }
  for (const c of S.cars.values()) {
    if (!c.alive) continue;
    ctx.fillStyle = c.color.hex;
    ctx.beginPath(); ctx.arc(x0 + c.x * sx, y0 + c.y * sy, c.id === S.me.id ? 5 : 3.5, 0, TAU); ctx.fill();
    if (c.id === S.me.id) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke(); }
  }
}

export function drawToasts(y0) {
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `bold ${S.cssW < 600 ? 15 : 19}px "Rubik", system-ui`;
  S.toasts.forEach((t, i) => {
    ctx.globalAlpha = Math.min(1, t.t * 2);
    const tw = ctx.measureText(t.text).width + 36, y = y0 + i * 38;
    ctx.fillStyle = 'rgba(10,8,20,0.82)'; roundRect(S.cssW / 2 - tw / 2, y - 16, tw, 32, 16); ctx.fill();
    ctx.fillStyle = t.color || '#fff'; ctx.fillText(t.text, S.cssW / 2, y);
    ctx.globalAlpha = 1;
  });
}
