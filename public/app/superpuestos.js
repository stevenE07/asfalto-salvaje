// Lo que se dibuja encima de la pantalla: barro, humo, niebla, anti-poderes,
// clima, refugios e información del juego.

import { ANTIS, COLORS, F } from '/shared/common.js';
import { S, TAU, clamp, ctx, isTouch, roundRect, seeded } from './base.js';
import { R } from './dibujo.js';
import { player } from './red.js';

// Manchas fijas: el barro no parpadea, se queda pegado hasta que se va el
// efecto. Se dibuja aparte y se pega semitransparente: molesta, pero se
// alcanza a ver la pista detrás.
const MUD = (() => {
  const r = seeded(20260127), a = [];
  for (let i = 0; i < 22; i++) a.push([r(), r(), 0.05 + r() * 0.07, r() * TAU, 0.55 + r() * 0.8, r()]);
  return a;
})();
const MUD_ALPHA = 0.72;         // cuánto tapa el barro (1 = no se ve nada)
let mudCv = null;
export function drawMud(w, h) {
  if (!mudCv || mudCv.width !== Math.round(w) || mudCv.height !== Math.round(h)) {
    mudCv = document.createElement('canvas'); mudCv.width = Math.round(w); mudCv.height = Math.round(h);
    pintarBarro(mudCv.getContext('2d'), w, h);
  }
  ctx.save(); ctx.globalAlpha *= MUD_ALPHA; ctx.drawImage(mudCv, 0, 0, w, h); ctx.restore();
}
function pintarBarro(ctx, w, h) {
  ctx.save();
  for (const [bx, by, br, rot, sq, tn] of MUD) {
    ctx.fillStyle = `rgb(${52 + Math.round(tn * 30)},${34 + Math.round(tn * 20)},${16 + Math.round(tn * 8)})`;
    const x = bx * w, y = by * h, R = br * Math.max(w, h);
    ctx.beginPath(); ctx.ellipse(x, y, R, R * sq, rot, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.ellipse(x + R * 0.9, y + R * 0.55, R * 0.45, R * 0.34, rot, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.ellipse(x - R * 0.7, y - R * 0.5, R * 0.32, R * 0.26, rot, 0, TAU); ctx.fill();
    // chorreado
    ctx.fillRect(x - R * 0.12, y, R * 0.24, R * (0.9 + tn * 1.2));
    ctx.beginPath(); ctx.arc(x, y + R * (0.9 + tn * 1.2), R * 0.16, 0, TAU); ctx.fill();
  }
  ctx.fillStyle = 'rgba(40,26,14,0.3)';
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

// ---- anti-poderes que te están afectando: que se note qué pasa y cuánto falta
export const ANTI_FX = [
  { k: 'invert', bit: F.INV, icon: '🔄', col: '#9a5cf6', titulo: '¡CONTROLES AL REVÉS!', sub: '◀ dobla a la derecha · ▶ dobla a la izquierda' },
  { k: 'mud', bit: F.MUD, icon: '🪣', col: '#7a5532', titulo: '¡TE EMBARRARON!', sub: 'El parabrisas está tapado de barro' },
  { k: 'choke', bit: F.CHOKE, icon: '🐌', col: '#5a6a3a', titulo: '¡MOTOR AHOGADO!', sub: 'Andás al 60 %' },
  { k: 'fog', bit: F.FOG, icon: '🌫️', col: '#6a7488', titulo: '¡NIEBLA!', sub: 'Sólo ves alrededor de tu auto' },
  { k: 'espejo', bit: F.ESPEJO, icon: '🪞', col: '#3aa6b8', titulo: '¡ESPEJO!', sub: 'No tires anti-poderes: te rebotan a vos' },
];
const antiDesde = {};    // cuándo empezó cada uno (para el cartel y la cuenta regresiva)
export function drawMyAntis(car, w, h, time) {
  const activos = [];
  for (const a of ANTI_FX) {
    if (car.f & a.bit) { if (antiDesde[a.k] == null) antiDesde[a.k] = time; activos.push(a); }
    else antiDesde[a.k] = null;
  }
  if (!activos.length) return;
  ctx.save();
  const inv = car.f & F.INV, chk = car.f & F.CHOKE;
  // controles al revés: la pantalla late en violeta por los bordes
  if (inv) {
    const k = 0.35 + 0.25 * Math.sin(time * 7);
    const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.hypot(w, h) / 2);
    g.addColorStop(0, 'rgba(154,92,246,0)'); g.addColorStop(1, `rgba(154,92,246,${k})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    // flechas cruzadas al lado de tu auto: te dicen para dónde va cada botón
    if (R) {
      const p = R.project(car.x, car.y, 10);
      ctx.font = '800 26px "Rubik", system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(0,0,0,0.8)';
      for (const [dx, txt] of [[-58, '▶'], [58, '◀']]) { ctx.strokeText(txt, p[0] + dx, p[1]); ctx.fillStyle = '#d8b8ff'; ctx.fillText(txt, p[0] + dx, p[1]); }
    }
  }
  // motor ahogado: bordes oscuros que tosen
  if (chk) {
    const tos = Math.max(0, Math.sin(time * 5)) ** 4;
    const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.4, w / 2, h / 2, Math.hypot(w, h) / 2);
    g.addColorStop(0, 'rgba(30,30,20,0)'); g.addColorStop(1, `rgba(30,30,20,${0.35 + 0.3 * tos})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  }
  // cartel grande al recibirlo (1,6 s) y después una barrita con lo que falta
  const fs = clamp(Math.min(w, h) / 14, 26, 54);
  let y = h * 0.24;
  for (const a of activos) {
    const t = time - antiDesde[a.k], dur = (ANTIS[a.k] && ANTIS[a.k].time) || 5;
    if (t < 1.6) {
      const sc = t < 0.15 ? 0.6 + t / 0.15 * 0.6 : t < 0.3 ? 1.2 - (t - 0.15) / 0.15 * 0.2 : 1;
      const al = t > 1.2 ? 1 - (t - 1.2) / 0.4 : 1;
      ctx.save(); ctx.globalAlpha = al; ctx.translate(w / 2, y); ctx.scale(sc, sc);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `${fs}px "Bungee", "Rubik", system-ui`;
      const tw = ctx.measureText(`${a.icon} ${a.titulo}`).width + 50;
      ctx.fillStyle = a.col; roundRect(-tw / 2, -fs * 0.85, tw, fs * 2.3, 18); ctx.fill();
      ctx.lineWidth = 4; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.fillText(`${a.icon} ${a.titulo}`, 0, 0);
      ctx.font = `600 ${Math.round(fs * 0.36)}px "Rubik", system-ui`; ctx.fillText(a.sub, 0, fs * 0.95);
      ctx.restore();
      y += fs * 2.6;
    }
  }
  // barritas con la cuenta regresiva, abajo al medio
  const bw = Math.min(320, w * 0.7), bh = 26;
  let by = h - (isTouch ? 150 : 120) - (activos.length - 1) * (bh + 6);
  for (const a of activos) {
    const dur = (ANTIS[a.k] && ANTIS[a.k].time) || 5, resta = clamp(1 - (time - antiDesde[a.k]) / dur, 0, 1);
    const x0 = w / 2 - bw / 2;
    ctx.fillStyle = 'rgba(10,8,20,0.8)'; roundRect(x0 - 4, by - 4, bw + 8, bh + 8, 10); ctx.fill();
    ctx.fillStyle = a.col; roundRect(x0, by, bw * resta, bh, 7); ctx.fill();
    ctx.font = '700 15px "Rubik", system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
    ctx.fillText(`${a.icon} ${a.titulo.replace(/[¡!]/g, '')} · ${Math.ceil(resta * dur)} s`, w / 2, by + bh / 2 + 1);
    by += bh + 6;
  }
  ctx.restore();
}

// Humo: una nube gris espesa que se arremolina; se ve muy poco.
export function drawSmoke(w, h, time) {
  ctx.save();
  ctx.fillStyle = 'rgba(120,122,130,0.72)';
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 14; i++) {
    const a = time * (0.3 + (i % 4) * 0.12) + i * 1.7;
    const x = w * (0.5 + 0.42 * Math.cos(a)), y = h * (0.5 + 0.42 * Math.sin(a * 1.3 + i));
    const R = Math.max(w, h) * (0.18 + (i % 3) * 0.06);
    const g = ctx.createRadialGradient(x, y, 0, x, y, R);
    g.addColorStop(0, 'rgba(200,202,208,0.75)'); g.addColorStop(1, 'rgba(200,202,208,0)');
    ctx.fillStyle = g; ctx.fillRect(x - R, y - R, R * 2, R * 2);
  }
  ctx.restore();
}

// Niebla: sólo se ve un círculo chico alrededor de tu auto.
export function drawFog(w, h, car, time) {
  if (!R) return;
  const p = R.project(car.x, car.y, 10);
  const r0 = Math.min(w, h) * (0.13 + 0.01 * Math.sin(time * 2));
  const g = ctx.createRadialGradient(p[0], p[1], r0, p[0], p[1], r0 * 2.4);
  g.addColorStop(0, 'rgba(190,196,206,0)'); g.addColorStop(1, 'rgba(190,196,206,0.97)');
  ctx.save(); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); ctx.restore();
}

// Marcador del minijuego, debajo de los puntajes
export function drawGameInfo(W, w, top, time) {
  const gs = S.gs, y = top + 36;
  const fs = w < 600 ? 15 : 19;
  let txt = '', col = '#fff';
  const reloj = gs.tl != null ? `  ⏱ ${gs.tl}` : '';
  if (W.game === 'futbol') {
    const T = window.Common.TEAMS;
    // marcador con los colores de cada equipo
    ctx.font = `800 ${fs + 6}px "Rubik", system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const mid = `${gs.gl[0]}  –  ${gs.gl[1]}`, tw = ctx.measureText(mid + reloj).width + 110;
    ctx.fillStyle = 'rgba(10,8,20,0.75)'; roundRect(w / 2 - tw / 2, y - fs, tw, fs * 2 + 4, 14); ctx.fill();
    ctx.fillStyle = T[0].hex; ctx.beginPath(); ctx.arc(w / 2 - tw / 2 + 24, y + 2, 9, 0, TAU); ctx.fill();
    ctx.fillStyle = T[1].hex; ctx.beginPath(); ctx.arc(w / 2 + tw / 2 - 24, y + 2, 9, 0, TAU); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(mid + reloj, w / 2, y + 2);
    const me = S.cars.get(S.me.id);
    if (me && me.team != null) { ctx.font = `600 ${fs - 3}px "Rubik", system-ui`; ctx.fillStyle = T[me.team].hex; ctx.fillText(`Jugás para el equipo ${T[me.team].name}: pateá al arco de la ${me.team === 0 ? 'derecha ▶' : '◀ izquierda'}`, w / 2, y + fs + 16); }
    return;
  }
  if (W.game === 'pintura' && gs.pg) {
    // barra con lo que pintó cada uno
    const cnt = new Array(10).fill(0);
    for (let i = 0; i < gs.pg.length; i++) cnt[gs.pg.charCodeAt(i) - 48]++;
    const total = gs.pg.length, bw = Math.min(520, w - 40), x0 = w / 2 - bw / 2;
    ctx.fillStyle = 'rgba(10,8,20,0.75)'; roundRect(x0 - 8, y - 16, bw + 16, 34, 10); ctx.fill();
    let x = x0;
    W.carOrder.forEach((id, k) => {
      const p = player(id), part = (cnt[k + 1] / total) * bw;
      if (!p || part <= 0) return;
      ctx.fillStyle = COLORS[p.color].hex; ctx.fillRect(x, y - 8, part, 18); x += part;
    });
    ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(x, y - 8, x0 + bw - x, 18);
    ctx.font = `800 ${fs - 2}px "Rubik", system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
    ctx.fillText(`🎨 ⏱ ${gs.tl}`, w / 2, y + 32);
    return;
  }
  // lo tuyo y quién va ganando, para los juegos con puntaje
  const marcador = (icono, que) => {
    const sc = new Map(gs.sc || []), mine = sc.get(S.me.id);
    let best = null; for (const [id, v] of sc) if (!best || v > best[1]) best = [id, v];
    const lp = best && best[1] > 0 && player(best[0]);
    return `${icono} ${mine != null ? `${que} ${mine}` : ''}${lp ? ` · va ganando ${lp.id === S.me.id ? 'vos' : lp.name} (${best[1]})` : ''}${reloj}`;
  };
  if (W.game === 'corona') {
    const h = player(gs.ch);
    txt = h ? (h.id === S.me.id ? `👑 ¡TENÉS LA CORONA! Escapate${reloj}` : `👑 ${h.name} tiene la corona: ¡chocalo!${reloj}`) : marcador('👑', 'Segundos con corona:');
    if (h && h.id === S.me.id) col = '#ffd23f';
  } else if (W.game === 'papa') {
    const h = player(gs.h);
    txt = h ? `🧨 ${h.id === S.me.id ? '¡TENÉS LA BOMBA! Chocá a alguien' : `${h.name} tiene la bomba`}` : '🧨 Por repartir la bomba…';
    col = h && h.id === S.me.id ? `rgba(255,${120 + 100 * Math.sin(time * 12)},90,1)` : '#fff';
  } else if (W.game === 'sumo') {
    const vivos = [...S.cars.values()].filter((c) => c.alive).length;
    txt = `🥋 Quedan ${vivos} en la plataforma`;
    // si estás arriba de un chorro de vapor que avisa: ¡salí de ahí!
    const me = S.cars.get(S.me.id);
    if (me && me.alive && (gs.gy || []).some(([x, y, r]) => Math.hypot(me.x - x, me.y - y) < r + 20)) {
      txt = '💨 ¡Sale vapor debajo tuyo! Movete'; col = `rgba(255,${150 + 80 * Math.sin(time * 14)},120,1)`;
    }
  } else if (W.game === 'refugio' && gs.rf) {
    drawRefugio(W, gs.rf, w, top, time);
    return;
  }
  if (!txt) return;
  ctx.font = `800 ${fs}px "Rubik", system-ui`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const tw = ctx.measureText(txt).width + 30;
  ctx.fillStyle = 'rgba(10,8,20,0.75)'; roundRect(w / 2 - tw / 2, y - fs, tw, fs * 2, 12); ctx.fill();
  ctx.fillStyle = col; ctx.fillText(txt, w / 2, y);
}

// Refugios: la cuenta grande arriba y si vos estás arriba de una plataforma o no
function drawRefugio(W, rf, w, top, time) {
  const [est, dec, T, tanda, zonas, lava] = rf;
  const vivos = [...S.cars.values()].filter((c) => c.alive).length;
  const me = S.cars.get(S.me.id);
  const adentro = me && me.alive && zonas.some(([x, y, r]) => Math.hypot(me.x - x, me.y - y) < r);
  const fs = w < 600 ? 15 : 19, y = top + 36;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  // renglón chico: cuántos quedan y de cuánto es la cuenta
  const coma = (v) => String(Math.round(v * 10) / 10).replace('.', ',');
  const info = `🌋 Quedan ${vivos} · tanda ${tanda + (est === 1 ? 1 : 0)}${T ? ` · cuenta de ${coma(T)} s` : ''}`;
  ctx.font = `800 ${fs}px "Rubik", system-ui`;
  const tw = ctx.measureText(info).width + 30;
  ctx.fillStyle = 'rgba(10,8,20,0.75)'; roundRect(w / 2 - tw / 2, y - fs, tw, fs * 2, 12); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.fillText(info, w / 2, y);
  if (est === 0 || (est === 2 && !lava)) {
    ctx.font = `800 ${fs + 2}px "Rubik", system-ui`; ctx.fillStyle = '#ffd23f';
    ctx.fillText(est === 0 ? 'La lava baja… atentos, que ya suben otras plataformas' : 'El volcán amagó… por esta vez', w / 2, y + fs * 2.4);
    return;
  }
  const seg = dec / 10, big = clamp(w / 9, 56, 110);
  const encerrado = est === 2;
  const urge = !encerrado && seg <= 3;
  // el número grande: en la cuenta, verde si estás arriba; con lava, los segundos que faltan para bajar
  const pulso = urge ? 1 + 0.12 * Math.max(0, Math.sin(time * 12)) : 1;
  ctx.save();
  ctx.translate(w / 2, y + fs * 1.4 + big * 0.6);
  ctx.scale(pulso, pulso);
  ctx.font = `900 ${big}px "Rubik", system-ui`;
  ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(10,8,20,0.85)';
  const num = (seg < 10 ? seg.toFixed(1).replace('.', ',') : String(Math.ceil(seg)));
  ctx.strokeText(num, 0, 0);
  ctx.fillStyle = encerrado ? '#ffb347' : adentro ? '#5dff9a' : urge ? '#ff4d4d' : '#ffffff';
  ctx.fillText(num, 0, 0);
  ctx.restore();
  // si la plataforma más cercana queda fuera de la pantalla, una flecha en el borde
  if (!encerrado && me && me.alive && !adentro && R && zonas.length) {
    let z = zonas[0], bd = Infinity;
    for (const q of zonas) { const d = Math.hypot(q[0] - me.x, q[1] - me.y); if (d < bd) { bd = d; z = q; } }
    const h = S.cssH, p = R.project(z[0], z[1], 0), m = 46;
    if (p[0] < m || p[0] > w - m || p[1] < top + 60 || p[1] > h - m) {
      const c = R.project(me.x, me.y, 0), a = Math.atan2(p[1] - c[1], p[0] - c[0]);
      const ax = clamp(p[0], m, w - m), ay = clamp(p[1], top + 60, h - m);
      ctx.save(); ctx.translate(ax, ay); ctx.rotate(a);
      ctx.fillStyle = urge ? '#ff4d4d' : '#5dff9a'; ctx.strokeStyle = 'rgba(10,8,20,0.85)'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(22, 0); ctx.lineTo(-14, -16); ctx.lineTo(-6, 0); ctx.lineTo(-14, 16); ctx.closePath();
      ctx.stroke(); ctx.fill(); ctx.restore();
    }
  }
  let msg = null, fondo;
  if (encerrado) { msg = me && me.alive ? '🔥 ¡Frená para clavarte! La plataforma se achica y te pueden tirar' : '🌋 ¡Lava! A ver quién aguanta arriba'; fondo = 'rgba(140,50,10,0.88)'; }
  else if (me && me.alive) {
    msg = adentro ? '✅ ¡Estás arriba! Que no te bajen' : '⚠️ ¡Subite a una plataforma antes de que reviente!';
    fondo = adentro ? 'rgba(20,90,50,0.85)' : `rgba(150,20,20,${urge ? 0.7 + 0.25 * Math.sin(time * 12) : 0.8})`;
  }
  if (msg) {
    ctx.font = `800 ${fs + 3}px "Rubik", system-ui`;
    const mw = ctx.measureText(msg).width + 30, my = y + fs * 1.4 + big * 1.3;
    ctx.fillStyle = fondo;
    roundRect(w / 2 - mw / 2, my - fs, mw, fs * 2.1, 12); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(msg, w / 2, my + 1);
  }
}

// El clima de la pista, dibujado arriba de la escena
const DROPS = (() => { const r = seeded(777), a = []; for (let i = 0; i < 300; i++) a.push([r(), r(), 0.6 + r() * 0.8]); return a; })();
export function drawWeather(W, w, h, time) {
  const tr = W.tr;
  if (!tr || W.phase !== 'race') return;
  ctx.save();
  if (tr[0] > 0.02) {
    // lluvia: más gotas, más largas y más oscuro cuanto más fuerte llueve
    const k = tr[0], n = Math.floor(DROPS.length * k);
    ctx.fillStyle = `rgba(20,30,50,${0.1 + 0.25 * k})`; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = `rgba(190,215,255,${0.35 + 0.4 * k})`; ctx.lineWidth = 1 + k;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const [dx, dy, sp] = DROPS[i];
      const y = ((dy + time * (1.4 + k) * sp) % 1) * (h + 40) - 20, x = ((dx + time * 0.3 * sp) % 1) * (w + 40) - 20;
      ctx.moveTo(x, y); ctx.lineTo(x - 6 - 6 * k, y + (16 + 22 * k) * sp);
    }
    ctx.stroke();
  }
  if (tr[1] != null) {
    // viento: rayas (arena) volando para su lado, más y más rápidas en la ráfaga
    const k = tr[3] || 0.4, ux = Math.cos(tr[1]), uy = Math.sin(tr[1]);
    ctx.fillStyle = `rgba(230,190,120,${0.05 + 0.18 * k})`; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = `rgba(240,205,140,${0.3 + 0.5 * k})`; ctx.lineWidth = 1.5 + 2 * k;
    ctx.beginPath();
    const n = Math.floor(DROPS.length * (0.25 + 0.75 * k));
    for (let i = 0; i < n; i++) {
      const [dx, dy, sp] = DROPS[i];
      const t = (time * (0.5 + 1.3 * k) * sp + dx) % 1;
      const x = (dx * w + ux * t * w * 1.2 + w * 2) % w, y = (dy * h + uy * t * h * 1.2 + h * 2) % h;
      const L = (20 + 50 * k) * sp;
      ctx.moveTo(x, y); ctx.lineTo(x - ux * L, y - uy * L);
    }
    ctx.stroke();
    // flecha que dice para dónde empuja (más grande en la ráfaga)
    const s = 0.7 + 0.8 * k;
    ctx.translate(w / 2, h - (isTouch ? 70 : 90)); ctx.rotate(tr[1]); ctx.scale(s, s);
    ctx.fillStyle = k > 0.7 ? 'rgba(255,140,80,0.95)' : 'rgba(255,230,170,0.9)'; ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(48, 0); ctx.lineTo(-20, -30); ctx.lineTo(-6, 0); ctx.lineTo(-20, 30); ctx.closePath(); ctx.stroke(); ctx.fill();
    ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
  }
  if (tr[2] > 0) {
    // escarcha: el borde de la pantalla se va congelando
    const k = tr[2], m = Math.min(w, h);
    const g = ctx.createRadialGradient(w / 2, h / 2, m * (0.62 - 0.25 * k), w / 2, h / 2, Math.hypot(w, h) / 2);
    g.addColorStop(0, 'rgba(220,240,255,0)'); g.addColorStop(1, `rgba(220,240,255,${0.25 + 0.5 * k})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  }
  ctx.restore();
}
