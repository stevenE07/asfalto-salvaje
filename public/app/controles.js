// Los controles: el táctil (zonas de la pantalla) y el teclado configurable.

import { $, S, esc } from './base.js';
import { sendInput } from './red.js';

export const zones = new Map();
export const zoneAt = (x, y) => { const el = document.elementFromPoint(x, y); const z = el && el.closest && el.closest('[data-zone]'); return z ? z.dataset.zone : null; };
export const time0 = () => performance.now() / 1000;
// con los controles al revés, los botones del celular se dan vuelta y se ponen violetas
let botonesInv = false;
export function marcarBotones(inv) {
  if (inv === botonesInv) return;
  botonesInv = inv;
  $('zL').textContent = inv ? '▶' : '◀'; $('zR').textContent = inv ? '◀' : '▶';
  $('zL').classList.toggle('inv', inv); $('zR').classList.toggle('inv', inv);
}
export function updateTouch() {
  let l = false, r = false, f = false, gg = false;
  for (const z of zones.values()) { if (z === 'l') l = true; else if (z === 'r') r = true; else if (z === 'f') f = true; else if (z === 'g') gg = true; }
  $('zL').classList.toggle('on', l); $('zR').classList.toggle('on', r);
  $('zF').classList.toggle('on', f); $('zG').classList.toggle('on', gg);
  if (l !== S.input.l || r !== S.input.r) {
    S.input.l = l; S.input.r = r; sendInput();
    if ((l || r) && navigator.vibrate) try { navigator.vibrate(6); } catch {}
  }
}
export const ctl = $('controls');
export const release = (e) => { zones.delete(e.pointerId); updateTouch(); };

// --- teclado: cada jugador elige sus propias teclas, en su propia compu
const DEF_KEYS = {
  l: ['ArrowLeft', 'KeyA'], r: ['ArrowRight', 'KeyD'], b: ['ArrowDown', 'KeyS'],
  f: ['ArrowUp', 'KeyW', 'Space'], g: ['KeyE', 'ShiftRight'],
};
export const ACTS = ['l', 'r', 'b', 'f', 'g'];
const KEY_ACTS = [
  { id: 'l', ico: '◀', name: 'Doblar a la izquierda' },
  { id: 'r', ico: '▶', name: 'Doblar a la derecha' },
  { id: 'b', ico: '🛑', name: 'Frenar' },
  { id: 'f', ico: '💥', name: 'Usar el power-up' },
  { id: 'g', ico: '🔄', name: 'Tirar el anti-poder' },
];
export const defBinds = () => ({ l: [...DEF_KEYS.l], r: [...DEF_KEYS.r], b: [...DEF_KEYS.b], f: [...DEF_KEYS.f], g: [...DEF_KEYS.g] });
export let binds = defBinds();
export const saveBinds = () => { try { localStorage.setItem('as_keys', JSON.stringify(binds)); } catch {} };
export const isBound = (code) => ACTS.some((a) => binds[a].includes(code));
const KEY_NAMES = {
  ArrowLeft: '◀', ArrowRight: '▶', ArrowUp: '▲', ArrowDown: '▼', Space: 'Espacio', Enter: 'Enter', Tab: 'Tab',
  ShiftLeft: 'Shift izq', ShiftRight: 'Shift der', ControlLeft: 'Ctrl izq', ControlRight: 'Ctrl der',
  AltLeft: 'Alt', AltRight: 'Alt Gr', Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'",
  BracketLeft: '[', BracketRight: ']', Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`',
};
const keyLabel = (c) => KEY_NAMES[c] || String(c).replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, 'Num ');

export const keys = new Set();
export function keyInput() {
  const has = (a) => binds[a].some((k) => keys.has(k));
  const l = has('l'), r = has('r'), b = has('b');
  if (l !== S.input.l || r !== S.input.r || b !== S.input.b) { S.input.l = l; S.input.r = r; S.input.b = b; sendInput(); }
}

export let bindWait = null;
export function renderKeys() {
  $('keyRows').innerHTML = KEY_ACTS.map((a) => {
    const caps = bindWait === a.id
      ? '<span class="kbd">apretá una tecla…</span>'
      : binds[a.id].length
        ? binds[a.id].map((c) => `<span class="kbd">${esc(keyLabel(c))}</span>`).join('')
        : '<span class="kbd">sin tecla</span>';
    return `<div class="key-row${bindWait === a.id ? ' wait' : ''}"><div class="kr-ico">${a.ico}</div>`
      + `<div><div class="kr-name">${a.name}</div><div class="kr-caps">${caps}</div></div>`
      + `<button class="ghost" data-bind="${a.id}">Cambiar</button></div>`;
  }).join('');
}
export function openKeys() { bindWait = null; renderKeys(); $('keys').classList.remove('hidden'); }
export function closeKeys() { bindWait = null; $('keys').classList.add('hidden'); }

// (las variables de este módulo que otros módulos cambian)
export function set_binds(v) { return (binds = v); }
export function set_bindWait(v) { return (bindWait = v); }
