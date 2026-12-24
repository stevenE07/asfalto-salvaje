// Asfalto Salvaje — cliente: cada jugador ve la carrera en su pantalla. El
// servidor simula; acá se interpolan las instantáneas, se dibuja y se mandan los
// controles. Este es el punto de entrada: conecta la interfaz (botones, teclas,
// pantalla) y arranca. El resto vive en public/app/, un módulo por tema.
import SFX from '../sfx.js';
import { $, S, isTouch } from './app/base.js';
import { genDecor } from './app/camara.js';
import { ACTS, bindWait, binds, closeKeys, ctl, defBinds, isBound, keyInput, keys, openKeys, release, renderKeys, saveBinds, set_bindWait, set_binds, updateTouch, zoneAt, zones } from './app/controles.js';
import { frame } from './app/dibujo.js';
import { resize } from './app/hud.js';
import { desarmarEnd, desarmarQuit, endArmado, enter, marcarMusica, quitArmado, requestWakeLock, salirDeLaSala, set_endArmado, set_quitArmado, shareLink, toast } from './app/pantallas.js';
import { fire, fireAnti, net, sendInput, sess, set_sess, urlCode } from './app/red.js';

if (isTouch) document.body.classList.add('touch');
try { set_sess(JSON.parse(localStorage.getItem('as_sess') || '{}') || {}); } catch {}
setInterval(() => net.send({ t: 'ping', c: performance.now() }), 2000);

// ------------------------------------------------------------------ UI
$('nameIn').value = sess.name || '';
$('codeIn').value = urlCode;
$('codeIn').addEventListener('input', (e) => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4); });
if (urlCode) setTimeout(() => $('nameIn').focus(), 50);
$('btnCreate').addEventListener('click', () => enter({ t: 'create' }));
$('btnJoin').addEventListener('click', () => {
  const code = $('codeIn').value.trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(code)) { $('homeErr').textContent = 'El código tiene 4 letras'; return; }
  enter({ t: 'join', code });
});
$('codeIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('btnJoin').click(); });
$('nameIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') (urlCode || $('codeIn').value.length === 4 ? $('btnJoin') : $('btnCreate')).click(); });
$('btnTv').addEventListener('click', () => {
  const code = $('codeIn').value.trim().toUpperCase();
  SFX.ensure();
  net.send(/^[A-Z]{4}$/.test(code) ? { t: 'join', code, tv: true } : { t: 'create', tv: true });
});
$('btnLeave').addEventListener('click', salirDeLaSala);
$('btnQuit').addEventListener('click', () => {
  SFX.click();
  if (quitArmado) { desarmarQuit(); salirDeLaSala(); return; }
  $('btnQuit').classList.add('armado');
  $('btnQuit').textContent = '🚪 ¿Seguro?';
  set_quitArmado(setTimeout(desarmarQuit, 3000));
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-cmd]');
  if (!b || b.disabled) return;
  SFX.click();
  net.send({ t: 'cmd', a: b.dataset.cmd, v: b.dataset.v });
});
$('btnColor').addEventListener('click', () => net.send({ t: 'cmd', a: 'color' }));
$('btnBot').addEventListener('click', () => net.send({ t: 'cmd', a: 'addbot' }));
$('btnRmBot').addEventListener('click', () => net.send({ t: 'cmd', a: 'rmbot' }));
$('btnStart').addEventListener('click', () => { SFX.ensure(); net.send({ t: 'cmd', a: 'start' }); });
$('btnNext').addEventListener('click', () => net.send({ t: 'cmd', a: 'next' }));
$('btnEnd').addEventListener('click', () => {
  SFX.click();
  if (endArmado) { desarmarEnd(); net.send({ t: 'cmd', a: 'end' }); return; }
  $('btnEnd').classList.add('armado');
  $('btnEnd').textContent = '🏁 ¿Terminar la copa?';
  set_endArmado(setTimeout(desarmarEnd, 3000));
});
$('btnEndRo').addEventListener('click', () => { SFX.click(); net.send({ t: 'cmd', a: 'end' }); });
$('btnAgain').addEventListener('click', () => net.send({ t: 'cmd', a: 'again' }));
$('btnLobby').addEventListener('click', () => net.send({ t: 'cmd', a: 'lobby' }));
$('btnCopy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(shareLink()); toast('Link copiado'); } catch { toast(shareLink()); }
});
$('btnShare').addEventListener('click', async () => {
  const data = { title: 'Asfalto Salvaje', text: `¡Vení a correr! Sala ${S.me.code}`, url: shareLink() };
  if (navigator.share) { try { await navigator.share(data); } catch {} }
  else { try { await navigator.clipboard.writeText(shareLink()); toast('Link copiado'); } catch { toast(shareLink()); } }
});
$('btnFull').addEventListener('click', () => {
  if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => toast('Tu navegador no permite pantalla completa'));
});
try { if (localStorage.getItem('as_mute') === '1') { SFX.toggle(); $('btnMute').textContent = '🔇'; } } catch {}
$('btnMute').addEventListener('click', () => {
  SFX.ensure();
  const on = SFX.toggle();
  $('btnMute').textContent = on ? '🔊' : '🔇';
  try { localStorage.setItem('as_mute', on ? '0' : '1'); } catch {}
});
marcarMusica();
$('btnMusic').addEventListener('click', () => { SFX.ensure(); SFX.toggleMusic(); marcarMusica(); });
addEventListener('pointerdown', () => SFX.ensure());
addEventListener('keydown', () => SFX.ensure());
ctl.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  const z = zoneAt(e.clientX, e.clientY);
  zones.set(e.pointerId, z);
  if (z === 'f') fire();
  else if (z === 'g') fireAnti();
  updateTouch();
});
ctl.addEventListener('pointermove', (e) => {
  if (!zones.has(e.pointerId)) return;
  const prev = zones.get(e.pointerId), z = zoneAt(e.clientX, e.clientY);
  const nz = (z === 'f' || z === 'g') && prev !== z ? null : z;   // no se dispara arrastrando el dedo
  if (nz !== prev) { zones.set(e.pointerId, nz); updateTouch(); }
});
['pointerup', 'pointercancel', 'lostpointercapture'].forEach((t) => ctl.addEventListener(t, release));
ctl.addEventListener('contextmenu', (e) => e.preventDefault());
try {
  const raw = JSON.parse(localStorage.getItem('as_keys') || 'null');
  if (raw) for (const a of ACTS) if (Array.isArray(raw[a])) binds[a] = raw[a].slice(0, 3).map(String);
} catch {}
$('btnKeys').addEventListener('click', openKeys);
$('btnKeys2').addEventListener('click', openKeys);
$('btnKeysClose').addEventListener('click', closeKeys);
$('btnKeysReset').addEventListener('click', () => { set_binds(defBinds()); saveBinds(); set_bindWait(null); renderKeys(); toast('Teclas de fábrica'); });
$('keyRows').addEventListener('click', (e) => {
  const b = e.target.closest('[data-bind]');
  if (!b) return;
  set_bindWait(b.dataset.bind);
  renderKeys();
});

addEventListener('keydown', (e) => {
  if (bindWait) {
    e.preventDefault();
    if (e.repeat || !e.code) return;
    if (e.code === 'Escape') { set_bindWait(null); renderKeys(); return; }
    for (const a of ACTS) binds[a] = binds[a].filter((c) => c !== e.code);
    binds[bindWait] = [e.code];
    saveBinds();
    set_bindWait(null); renderKeys();
    keys.clear(); keyInput();
    return;
  }
  if (e.target.tagName === 'INPUT') return;
  if (!$('keys').classList.contains('hidden')) { if (e.code === 'Escape') closeKeys(); return; }
  if (!S.meta || S.meta.phase === 'lobby') return;
  if (isBound(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys.add(e.code);
  if (binds.f.includes(e.code)) fire();
  if (binds.g.includes(e.code)) fireAnti();
  keyInput();
});
addEventListener('keyup', (e) => { keys.delete(e.code); keyInput(); });
addEventListener('blur', () => { keys.clear(); zones.clear(); keyInput(); updateTouch(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') { if (S.me.code) requestWakeLock(); }
  else { keys.clear(); zones.clear(); keyInput(); updateTouch(); }
});
setInterval(() => { if (S.me.id && S.meta && S.meta.phase !== 'lobby') sendInput(); }, 1000);
addEventListener('resize', resize);
resize();
addEventListener('orientationchange', () => setTimeout(resize, 150));

// ¿Volvemos a una sala de la que estábamos participando?
if (sess.code && sess.token && (!urlCode || urlCode === sess.code)) {
  S.me.code = sess.code;
  $('home').classList.add('hidden');
  $('netStatus').textContent = 'Volviendo a la sala…'; $('netStatus').classList.remove('hidden');
} else if (sess.code && sess.tv && urlCode === sess.code) {
  S.me.code = sess.code;
}
net.connect();
requestAnimationFrame(frame);

window.__AS = { S, genDecor };
