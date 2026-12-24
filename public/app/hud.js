// El HUD: el poder que tenés, el anti-poder, la posición y el tamaño de la pantalla.

import { ANTIS, COLORS, F, INTRO_TIME, ITEMS, MODES, TRAITS, VIEW_H, VIEW_W } from '/shared/common.js';
import { $, S, canvas, clamp, ctx, isTouch, pick, roundRect } from './base.js';
import { marcarBotones } from './controles.js';
import { R, drawToasts } from './dibujo.js';
import { drawFog, drawGameInfo, drawMud, drawMyAntis, drawSmoke, drawWeather } from './superpuestos.js';

export function drawHUD(W, time) {
  const w = S.cssW, h = S.cssH, m = S.meta;
  if (!m) return;
  const mineCar = S.cars.get(S.me.id);
  drawWeather(W, w, h, time);
  if (mineCar && mineCar.alive && (mineCar.f & F.FOG)) drawFog(w, h, mineCar, time);
  if (mineCar && mineCar.alive && (mineCar.f & F.SMOKE)) drawSmoke(w, h, time);
  if (mineCar && mineCar.alive && (mineCar.f & F.MUD)) drawMud(w, h);
  if (mineCar && mineCar.alive) drawMyAntis(mineCar, w, h, time);
  ctx.textBaseline = 'middle';
  const ps = m.players;
  const gap = 6;
  const pw = Math.min(200, (w - 16) / Math.max(1, ps.length) - gap), ph = pw < 92 ? 34 : 44;
  const compact = pw < 92;
  let x = (w - (pw + gap) * ps.length + gap) / 2;
  for (const p of ps) {
    const car = S.cars.get(p.id);
    const dead = !car || !car.alive;
    const col = COLORS[p.color].hex;
    ctx.globalAlpha = dead ? 0.45 : 1;
    ctx.fillStyle = p.id === S.me.id ? 'rgba(40,34,70,0.92)' : 'rgba(10,8,20,0.78)'; roundRect(x, 8, pw, ph, 10); ctx.fill();
    if (p.id === S.me.id) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke(); }
    ctx.fillStyle = col; roundRect(x, 8, 6, ph, 3); ctx.fill();
    ctx.fillStyle = '#fff';
    if (compact) {
      ctx.textAlign = 'center'; ctx.font = 'bold 15px "Rubik", system-ui';
      ctx.fillText(String(p.score), x + pw / 2 + 3, 8 + ph / 2 - 3);
      ctx.fillStyle = 'rgba(255,255,255,0.15)'; ctx.fillRect(x + 10, 8 + ph - 7, pw - 16, 4);
      ctx.fillStyle = col; ctx.fillRect(x + 10, 8 + ph - 7, (pw - 16) * Math.min(1, p.score / m.target), 4);
    } else {
      ctx.font = '600 14px "Rubik", system-ui'; ctx.textAlign = 'left';
      let name = p.name;
      while (ctx.measureText(name).width > pw - 66 && name.length > 2) name = name.slice(0, -1);
      ctx.fillText(name, x + 14, 23);
      ctx.textAlign = 'right'; ctx.font = 'bold 17px "Rubik", system-ui';
      ctx.fillText(String(p.score), x + pw - 9, 23);
      ctx.fillStyle = 'rgba(255,255,255,0.15)'; ctx.fillRect(x + 14, 38, pw - 24, 5);
      ctx.fillStyle = col; ctx.fillRect(x + 14, 38, (pw - 24) * Math.min(1, p.score / m.target), 5);
      if (car && car.alive && car.item) {
        ctx.font = '16px system-ui'; ctx.textAlign = 'center';
        ctx.fillText(car.item === 'roll' ? pick(Object.values(ITEMS)).icon : ITEMS[car.item].icon, x + pw - 38, 23);
      }
      if (car && car.alive && car.anti) {
        ctx.font = '14px system-ui'; ctx.textAlign = 'center';
        ctx.fillText(ANTIS[car.anti].icon, x + pw - 58, 23);
      }
    }
    if (dead && car) { ctx.globalAlpha = 1; ctx.fillStyle = '#ff4d4d'; ctx.font = 'bold 18px system-ui'; ctx.textAlign = 'center'; ctx.fillText('✖', x + pw / 2, 8 + ph / 2); }
    ctx.globalAlpha = 1;
    x += pw + gap;
  }
  const big = Math.min(w, h * 1.6);
  if (W.phase === 'intro') {
    const t = W.pt;
    ctx.textAlign = 'center';
    if (t < INTRO_TIME) {
      const fs = clamp(big / 34, 18, 34);
      ctx.font = `bold ${fs}px "Rubik", system-ui`;
      const GM = window.Common.GAMES[W.game];
      const label = W.game === 'race' || W.game === 'battle' ? `Ronda ${m.round} · ${W.map.name}` : `Ronda ${m.round} · ${GM.icon} ${GM.name}`;
      const tw = ctx.measureText(label).width + 40;
      ctx.fillStyle = 'rgba(10,8,20,0.65)'; roundRect(w / 2 - tw / 2, h * 0.24 - fs, tw, fs * 2, 16); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillText(label, w / 2, h * 0.24);
      // lo propio de esta pista
      // lo propio de esta pista, o cómo se juega el minijuego
      const tr = W.game !== 'race' && W.game !== 'battle' ? { icon: '👉', desc: GM.desc } : W.map && W.map.trait && TRAITS[W.map.trait];
      if (tr) {
        const fs2 = clamp(big / 52, 13, 20);
        ctx.font = `600 ${fs2}px "Rubik", system-ui`;
        const txt = `${tr.icon} ${tr.desc}`, tw2 = ctx.measureText(txt).width + 30;
        ctx.fillStyle = 'rgba(10,8,20,0.65)'; roundRect(w / 2 - tw2 / 2, h * 0.24 + fs * 1.2, tw2, fs2 * 2, 12); ctx.fill();
        ctx.fillStyle = '#ffd23f'; ctx.fillText(txt, w / 2, h * 0.24 + fs * 1.2 + fs2);
      }
    }
    if (t > 0.6) {
      const n = 3 - Math.floor((t - 0.6) / 0.8), f = ((t - 0.6) % 0.8) / 0.8;
      ctx.save(); ctx.translate(w / 2, h / 2); ctx.scale(1.6 - f * 0.5, 1.6 - f * 0.5);
      ctx.font = `${clamp(big / 9, 60, 140)}px "Bungee", "Rubik", system-ui`; ctx.lineWidth = 10; ctx.strokeStyle = '#1a1030'; ctx.fillStyle = '#ffd23f';
      ctx.strokeText(String(clamp(n, 1, 3)), 0, 0); ctx.fillText(String(clamp(n, 1, 3)), 0, 0);
      ctx.restore();
    }
  } else if (W.phase === 'race' && W.rt < 0.8) {
    const f = W.rt / 0.8;
    ctx.save(); ctx.globalAlpha = 1 - f; ctx.translate(w / 2, h / 2); ctx.scale(1 + f, 1 + f);
    ctx.textAlign = 'center'; ctx.font = `${clamp(big / 10, 56, 130)}px "Bungee", "Rubik", system-ui`; ctx.lineWidth = 10; ctx.strokeStyle = '#1a1030'; ctx.fillStyle = '#3ff07a';
    ctx.strokeText('¡YA!', 0, 0); ctx.fillText('¡YA!', 0, 0);
    ctx.restore();
  }
  if (S.gs && (W.phase === 'race' || W.phase === 'intro')) drawGameInfo(W, w, ph, time);
  if (W.sdOn && W.phase === 'race' && !W.over && W.game !== 'sumo') {
    ctx.textAlign = 'center'; ctx.font = `${w < 600 ? 15 : 20}px "Bungee", "Rubik", system-ui`;
    ctx.fillStyle = `rgba(255,70,70,${0.6 + 0.4 * Math.sin(time * 8)})`;
    ctx.fillText('MUERTE SÚBITA', w / 2, h - (isTouch ? 24 : 40));
  }
  if (W.phase === 'race' || W.phase === 'intro') drawToasts(ph + 40);
  if (!isTouch || S.me.tv) {
    ctx.textAlign = 'left'; ctx.font = '600 13px "Rubik", system-ui'; ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillText(`Ronda ${m.round} · ${MODES[m.mode].name} · a ${m.target} · ${S.ping} ms`, 14, h - 16);
    ctx.textAlign = 'right';
    ctx.fillText(`Sala ${S.me.code} · ${location.host}`, w - 14, h - 16);
  }
}

// HUD en DOM: botón de power-up y avisos
let lastItem = null, rollTimer = null;
const ITEM_KEYS = Object.keys(ITEMS);
function setItemButton(item) {
  if (item === lastItem) return;
  clearInterval(rollTimer); rollTimer = null;
  const b = $('zF');
  if (!item) { b.classList.remove('has'); $('zFi').textContent = '·'; $('zFl').textContent = ''; }
  else if (item === 'roll') {
    b.classList.add('has'); $('zFl').textContent = '';
    let i = 0;
    rollTimer = setInterval(() => { $('zFi').textContent = ITEMS[ITEM_KEYS[i++ % ITEM_KEYS.length]].icon; }, 80);
  } else { b.classList.add('has'); $('zFi').textContent = ITEMS[item].icon; $('zFl').textContent = ITEMS[item].name; }
  lastItem = item;
}
let lastAnti = null;
function setAntiButton(anti, esp) {
  const k = anti ? anti + (esp ? '!' : '') : null;
  if (k === lastAnti) return;
  const b = $('zG');
  if (!anti) { b.classList.remove('has'); $('zGi').textContent = '·'; $('zGl').textContent = ''; }
  else { b.classList.add('has'); $('zGi').textContent = ANTIS[anti].icon; $('zGl').textContent = esp ? '🪞 ¡te rebota!' : ANTIS[anti].name; }
  lastAnti = k;
}
let pillText = '';
export function updateDomHud() {
  const m = S.meta, W = S.world;
  let pill = '';
  let rotate = false;
  if (m && W && m.phase !== 'lobby') {
    const mine = S.cars.get(S.me.id);
    if (mine) {
      document.documentElement.style.setProperty('--c', mine.color.hex);
      setItemButton(mine.alive ? mine.item : null);
      setAntiButton(mine.alive ? mine.anti : null, !!(mine.f & F.ESPEJO));
      marcarBotones(!!(mine.alive && (mine.f & F.INV)));
      if (!mine.alive && (W.phase === 'race')) pill = '💥 Quedaste eliminado · mirá cómo termina';
      else if (mine.alive && (mine.f & F.INV)) pill = '🔄 ¡Controles al revés!';
      else if (mine.alive && (mine.f & F.MUD)) pill = '🪣 Te embarraron el parabrisas';
      else if (mine.alive && (mine.f & F.CHOKE)) pill = '🐌 Motor ahogado';
      else if (mine.alive && (mine.f & F.FOG)) pill = '🌫️ Niebla: no ves más allá de tu auto';
      else if (mine.alive && (mine.f & F.ESPEJO)) pill = '🪞 Espejo: si tirás un anti-poder, te rebota';
      else if (mine.alive && (mine.f & F.SMOKE)) pill = '💨 Estás adentro del humo';
      else if (W.tr && W.phase === 'race' && W.tr[0] > 0.8) pill = '⛈️ Aguacero: la calle es jabón';
      else if (W.tr && W.phase === 'race' && W.tr[3] > 0.7) pill = '🌬️ ¡Ráfaga! Contravolanteá';
      else if (W.tr && W.phase === 'race' && W.tr[2] > 0.15) pill = `❄️ Escarcha ${Math.round(W.tr[2] * 100)}%`;
    } else if (S.me.id && (m.phase === 'intro' || m.phase === 'race')) pill = 'Entrás en la próxima ronda · mirá la carrera 👀';
    rotate = isTouch && S.cssH > S.cssW && (m.phase === 'intro' || m.phase === 'race');
  }
  if (pill !== pillText) { pillText = pill; $('statusPill').textContent = pill; $('statusPill').classList.toggle('hidden', !pill); }
  $('rotateHint').classList.toggle('hidden', !rotate);
  $('statusPill').style.top = (S.cssW < 600 ? 50 : 62) + 'px';
}

// ------------------------------------------------------------------ arranque
export function resize() {
  S.dpr = Math.min(window.devicePixelRatio || 1, 2);
  S.dpr3 = Math.min(window.devicePixelRatio || 1, isTouch ? 1.5 : 1.75);
  S.cssW = innerWidth; S.cssH = innerHeight;
  canvas.width = Math.round(S.cssW * S.dpr); canvas.height = Math.round(S.cssH * S.dpr);
  canvas.style.width = S.cssW + 'px'; canvas.style.height = S.cssH + 'px';
  S.baseScale = Math.min(S.cssW / VIEW_W, S.cssH / VIEW_H);
  if (R) R.resize(S.cssW, S.cssH, S.dpr3);
}
