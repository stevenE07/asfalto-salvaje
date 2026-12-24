// Las pantallas: inicio, sala, fin de ronda y de partida; avisos y pantalla completa.

import SFX from '../sfx.js';
import { COLORS, GRIPS, MAX_PLAYERS, MODES, SIZES, SPEEDS, TARGETS } from '/shared/common.js';
import { $, S, esc, isTouch } from './base.js';
import { canCmd, leaveToHome, net, player, saveSess, sess } from './red.js';

export function updateScreens(prev) {
  const m = S.meta;
  const inGame = m.phase !== 'lobby';
  document.body.classList.toggle('ingame', inGame);
  $('btnQuit').classList.toggle('hidden', !inGame);
  $('lobby').classList.toggle('hidden', inGame);
  if (!inGame) renderLobby();
  // resultados
  $('roundOver').classList.toggle('hidden', m.phase !== 'roundover');
  $('matchOver').classList.toggle('hidden', m.phase !== 'matchover');
  if (m.phase === 'roundover' && (!prev || prev.phase !== 'roundover' || prev.round !== m.round)) renderRoundOver();
  if (m.phase === 'roundover') $('roNext').textContent = m.champion ? '¡Tenemos campeón!' : m.nextMap ? `Siguiente: ${m.nextMap}` : '';
  $('btnNext').classList.toggle('hidden', !(m.phase === 'roundover' && canCmd()));
  $('btnEndRo').classList.toggle('hidden', !(m.phase === 'roundover' && canCmd() && !m.champion));
  const puedeTerminar = canCmd() && (m.phase === 'intro' || m.phase === 'race');
  $('btnEnd').classList.toggle('hidden', !puedeTerminar);
  if (!puedeTerminar) desarmarEnd();
  if (m.phase === 'matchover' && (!prev || prev.phase !== 'matchover')) renderMatchOver();
  if (m.phase === 'matchover') { $('moBtns').classList.toggle('hidden', !canCmd()); $('moWait').classList.toggle('hidden', canCmd()); }
  const myCarIn = S.world && S.me.id && S.meta.world && S.meta.world.cars.includes(S.me.id);
  $('controls').classList.toggle('hidden', !(isTouch && inGame && myCarIn && m.phase !== 'roundover' && m.phase !== 'matchover'));
}

// ------------------------------------------------------------------ lobby
function carSVG(hex, dark) {
  return `<svg viewBox="0 0 60 34" class="mini-car"><rect x="4" y="2" width="12" height="6" rx="1.5" fill="#111"/><rect x="4" y="26" width="12" height="6" rx="1.5" fill="#111"/><rect x="40" y="2" width="12" height="6" rx="1.5" fill="#111"/><rect x="40" y="26" width="12" height="6" rx="1.5" fill="#111"/><rect x="3" y="5" width="54" height="24" rx="8" fill="${hex}" stroke="${dark}" stroke-width="2"/><rect x="8" y="14.5" width="40" height="5" fill="#fff" opacity=".85"/><rect x="21" y="8" width="18" height="18" rx="4" fill="#1c2633"/><rect x="52" y="8" width="3" height="5" fill="#fff6c4"/><rect x="52" y="21" width="3" height="5" fill="#fff6c4"/></svg>`;
}
let qrFor = '';
function renderLobby() {
  const m = S.meta;
  const link = `${location.origin}/?r=${S.me.code}`;
  $('roomCode').textContent = S.me.code || '····';
  $('joinUrl').textContent = link.replace(/^https?:\/\//, '');
  if (qrFor !== link) { qrFor = link; $('qr').src = `/qr.svg?u=${encodeURIComponent(link)}`; }
  const cmd = canCmd();
  let html = '';
  for (let i = 0; i < MAX_PLAYERS; i++) {
    const p = m.players[i];
    if (!p) { html += '<div class="slot empty">libre</div>'; continue; }
    const c = COLORS[p.color];
    const badge = p.kind === 'bot' ? '🤖' : m.vip === p.id ? '👑' : '';
    const sub = p.kind === 'bot' ? 'bot' : p.on ? c.name : 'desconectado…';
    html += `<div class="slot ${p.id === S.me.id ? 'me' : ''} ${p.kind === 'human' && !p.on ? 'off' : ''}" style="--c:${c.hex}">${p.id === S.me.id ? '<span class="you">VOS</span>' : ''}${carSVG(c.hex, c.dark)}<div class="slot-name">${badge} ${esc(p.name)}</div><div class="slot-sub">${sub}</div></div>`;
  }
  $('slots').innerHTML = html;
  $('modes').innerHTML = Object.entries(MODES).map(([k, v]) => `<button class="ghost ${m.mode === k ? 'sel' : ''}" data-cmd="mode" data-v="${k}" ${cmd ? '' : 'disabled'}>${v.icon} ${v.name}</button>`).join('');
  $('targets').innerHTML = TARGETS.map((t) => `<button class="ghost ${m.target === t ? 'sel' : ''}" data-cmd="target" data-v="${t}" ${cmd ? '' : 'disabled'} style="min-width:58px">${t}</button>`).join('');
  $('speeds').innerHTML = SPEEDS.map((sp) => `<button class="ghost ${m.speed === sp.v ? 'sel' : ''}" data-cmd="speed" data-v="${sp.v}" ${cmd ? '' : 'disabled'}>${sp.icon} ${sp.name}</button>`).join('');
  // (con un solo tamaño de pista, no hay nada que elegir)
  $('sizes').parentElement.style.display = SIZES.length > 1 ? '' : 'none';
  $('sizes').innerHTML = SIZES.map((z) => `<button class="ghost ${(m.size || 'todos') === z.v ? 'sel' : ''}" data-cmd="size" data-v="${z.v}" ${cmd ? '' : 'disabled'}>${z.icon} ${z.name}</button>`).join('');
  $('grips').innerHTML = GRIPS.map((gp) => `<button class="ghost ${m.grip === gp.v ? 'sel' : ''}" data-cmd="grip" data-v="${gp.v}" ${cmd ? '' : 'disabled'}>${gp.icon} ${gp.name}</button>`).join('');
  $('modeDesc').textContent = MODES[m.mode].desc;
  const n = m.players.filter((p) => p.kind === 'bot' || p.on).length;
  const bots = m.players.filter((p) => p.kind === 'bot').length;
  $('btnColor').classList.toggle('hidden', !S.me.id);
  $('btnBot').classList.toggle('hidden', !cmd); $('btnRmBot').classList.toggle('hidden', !cmd);
  $('btnBot').disabled = m.players.length >= MAX_PLAYERS; $('btnRmBot').disabled = !bots;
  $('btnStart').classList.toggle('hidden', !cmd);
  $('btnStart').disabled = n < 2;
  const vipP = player(m.vip);
  $('startHint').textContent = n < 2
    ? (cmd ? 'Se necesitan al menos 2 pilotos: invitá a alguien o sumá un bot' : 'Esperando más pilotos…')
    : cmd ? `${n} pilotos listos` : `Esperando que ${vipP ? vipP.name : 'el anfitrión'} 👑 empiece la carrera…`;
}

function renderRoundOver() {
  const m = S.meta, wn = player(m.roundWinner);
  $('roTitle').innerHTML = wn ? (wn.id === S.me.id ? '¡Ganaste la ronda! 🏆' : `<span style="color:${COLORS[wn.color].hex}">${esc(wn.name)}</span> gana la ronda`) : 'Ronda terminada';
  const list = [...m.players].sort((a, b) => b.score - a.score);
  $('roList').innerHTML = list.map((p, i) => `
    <div class="ro-row ${p.id === S.me.id ? 'me' : ''}">
      <span class="ro-pos">${i + 1}</span>
      <span class="ro-dot" style="background:${COLORS[p.color].hex}"></span>
      <span class="ro-name">${esc(p.name)}${p.id === S.me.id ? ' (vos)' : ''}</span>
      <span class="ro-gain">${p.gain ? '+' + p.gain : ''}</span>
      <span class="ro-bar"><i style="width:${Math.min(100, ((p.score - p.gain) / m.target) * 100)}%;background:${COLORS[p.color].hex}" data-to="${Math.min(100, (p.score / m.target) * 100)}"></i></span>
      <span class="ro-score">${p.score}<small>/${m.target}</small></span>
    </div>`).join('');
  setTimeout(() => document.querySelectorAll('#roList .ro-bar i').forEach((el) => { el.style.width = el.dataset.to + '%'; }), 350);
}
function renderMatchOver() {
  const m = S.meta, ch = player(m.champion);
  $('moTitle').innerHTML = ch ? (ch.id === S.me.id ? '🏆 ¡Sos el campeón!' : `🏆 <span style="color:${COLORS[ch.color].hex}">${esc(ch.name)}</span> gana la copa`) : 'Fin de la copa';
  const list = [...m.players].sort((a, b) => b.score - a.score);
  $('moList').innerHTML = list.map((p, i) => `
    <div class="ro-row ${p.id === S.me.id ? 'me' : ''}" style="grid-template-columns:36px 16px 1fr 58px">
      <span class="ro-pos">${['🥇', '🥈', '🥉'][i] || i + 1}</span>
      <span class="ro-dot" style="background:${COLORS[p.color].hex}"></span>
      <span class="ro-name">${esc(p.name)}${p.id === S.me.id ? ' (vos)' : ''}</span>
      <span class="ro-score">${p.score}</span>
    </div>`).join('');
}

function goFull() { if (isTouch) try { document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {}); } catch {} }
export function enter(msg) {
  SFX.ensure();
  sess.name = $('nameIn').value.trim() || 'Piloto'; saveSess();
  msg.name = sess.name;
  $('homeErr').textContent = 'Conectando…';
  goFull();
  net.send(msg);
}
export function salirDeLaSala() {
  net.send({ t: 'leave' });
  sess.code = null; sess.token = null; saveSess();
  leaveToHome('');
}
// En carrera hay que tocarlo dos veces: que no te eche un dedazo sin querer.
export let quitArmado = null;
export function desarmarQuit() {
  clearTimeout(quitArmado); quitArmado = null;
  $('btnQuit').classList.remove('armado');
  $('btnQuit').textContent = '🚪';
}
// Terminar la copa para todos (sólo el anfitrión). En carrera, dos toques.
export let endArmado = null;
export function desarmarEnd() {
  clearTimeout(endArmado); endArmado = null;
  $('btnEnd').classList.remove('armado');
  $('btnEnd').textContent = '🏁';
}
export const shareLink = () => `${location.origin}/?r=${S.me.code}`;
// la música se prende y apaga aparte de los efectos (queda tachada si está apagada)
export const marcarMusica = () => { $('btnMusic').style.opacity = SFX.musicOn ? '1' : '0.4'; $('btnMusic').title = SFX.musicOn ? 'Apagar la música' : 'Prender la música'; };

let toastTimer = null;
export function toast(msg) {
  $('toast').textContent = msg; $('toast').classList.remove('hidden');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.add('hidden'), 2200);
}

let wakeLock = null;
export async function requestWakeLock() {
  try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch {}
}

// (las variables de este módulo que otros módulos cambian)
export function set_quitArmado(v) { return (quitArmado = v); }
export function set_endArmado(v) { return (endArmado = v); }
