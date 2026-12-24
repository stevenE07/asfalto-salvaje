// Efectos de sonido sintetizados (sin archivos de audio).
const SFX = (() => {
  let ac = null, master = null, noiseBuf = null, muted = false;
  const last = {};

  function ensure() {
    if (!ac) {
      try {
        ac = new (window.AudioContext || window.webkitAudioContext)();
        master = ac.createGain();
        master.gain.value = 0.45;
        master.connect(ac.destination);
        noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      } catch { ac = null; }
    }
    if (ac && ac.state === 'suspended') ac.resume();
  }

  function ok(key, gap) {
    if (!ac || muted) return false;
    const now = ac.currentTime;
    if (key && last[key] && now - last[key] < gap) return false;
    if (key) last[key] = now;
    return true;
  }

  function tone(freq, dur, type = 'square', vol = 0.2, slideTo = 0, delay = 0) {
    const t = ac.currentTime + delay;
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  function noise(dur, vol, freq = 1200, q = 0.7, slideTo = 0, delay = 0) {
    const t = ac.currentTime + delay;
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = noiseBuf;
    f.type = 'lowpass'; f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (slideTo) f.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f).connect(g).connect(master);
    s.start(t); s.stop(t + dur + 0.02);
  }

  // ------------------------------------------------------------------ música
  // Temas propios, generados en el momento: un secuenciador de 16 pasos por
  // compás con bajo, arpegio, melodía y batería. Cada tema tiene su ánimo:
  // tranquilo en el menú, juguetón en los minijuegos, y cada pista de carrera
  // con el suyo.
  const MUSIC_VOL = 1.5;           // volumen general de la música (los efectos van aparte)
  const mf = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const MAY = [0, 4, 7], MEN = [0, 3, 7], POW = [0, 7, 12];
  const _ = null;
  const SONGS = {
    menu: {
      bpm: 92, vol: 0.85,
      prog: [[57, MEN], [53, MAY], [48, MAY], [55, MAY]],
      bass: { steps: [0, 6, 8], type: 'triangle', oct: -12, len: 0.5, vol: 0.32 },
      arp: { every: 2, type: 'triangle', oct: 12, len: 0.35, vol: 0.07, order: [0, 1, 2, 1, 3, 2, 1, 2] },
      kick: [0, 8], kv: 0.35, snare: [], hat: [4, 12], hv: 0.04,
      lead: null,
    },
    race: {
      bpm: 148, vol: 0.8,
      prog: [[52, MEN], [48, MAY], [55, MAY], [50, MAY]],
      bass: { steps: [0, 2, 4, 6, 8, 10, 12, 14], type: 'sawtooth', oct: -12, len: 0.12, vol: 0.2, cutoff: 700, octUp: [2, 6, 10, 14] },
      arp: { every: 1, type: 'square', oct: 12, len: 0.07, vol: 0.035, order: [0, 1, 2, 3] },
      kick: [0, 4, 8, 12], kv: 0.55, snare: [4, 12], sv: 0.28, hat: [2, 6, 10, 14], hv: 0.07,
      lead: {
        type: 'square', oct: 12, vol: 0.06, len: 0.16,
        frases: [
          [0, _, 2, _, 4, _, 3, 2, _, 1, _, 2, 0, _, _, _],
          [4, _, 3, _, 2, _, 3, _, 5, _, 4, 3, 2, _, 1, _],
        ],
      },
    },
    mini: {
      bpm: 128, vol: 0.8,
      prog: [[48, MAY], [57, MEN], [53, MAY], [55, MAY]],
      bass: { steps: [0, 3, 6, 8, 11, 14], type: 'triangle', oct: -12, len: 0.18, vol: 0.32 },
      arp: { every: 2, type: 'triangle', oct: 24, len: 0.12, vol: 0.06, order: [0, 2, 1, 2] },
      kick: [0, 8], kv: 0.45, snare: [4, 12], sv: 0.2, hat: [2, 6, 10, 14], hv: 0.05,
      lead: {
        type: 'triangle', oct: 12, vol: 0.08, len: 0.2,
        frases: [
          [2, _, _, 1, 0, _, 1, _, 2, _, 4, _, 3, _, _, _],
          [0, _, 1, _, 2, _, _, 4, 3, _, 2, _, 1, _, _, _],
        ],
      },
    },
    // ---- un tema propio por cada pista de carrera (se elige por el lugar)
    // Valle Verde: rock de ruta, alegre y con sol
    valle: {
      bpm: 144, vol: 0.8,
      prog: [[48, MAY], [55, MAY], [57, MEN], [53, MAY]],
      bass: { steps: [0, 3, 6, 8, 10, 14], type: 'triangle', oct: -12, len: 0.16, vol: 0.34 },
      arp: { every: 2, type: 'square', oct: 12, len: 0.08, vol: 0.03, order: [0, 2, 1, 2] },
      kick: [0, 6, 8], kv: 0.55, snare: [4, 12], sv: 0.26, hat: [0, 2, 4, 6, 8, 10, 12, 14], hv: 0.05,
      lead: {
        type: 'square', oct: 12, vol: 0.05, len: 0.18, cutoff: 3000,
        frases: [
          [2, _, 1, _, 0, _, 1, 2, _, 2, _, 2, 1, _, _, _],
          [0, _, 2, _, 4, _, 4, _, 3, _, 2, _, 1, _, 2, _],
        ],
      },
    },
    // Duna Roja: misterioso, con escala del desierto y ritmo arrastrado
    duna: {
      bpm: 118, vol: 0.85, swing: 0.22,
      prog: [[52, MEN], [53, MAY], [52, MEN], [50, MAY]],
      bass: { steps: [0, 3, 6, 10, 12], type: 'sawtooth', oct: -12, len: 0.22, vol: 0.22, cutoff: 500 },
      arp: { every: 2, type: 'sawtooth', oct: 12, len: 0.12, vol: 0.03, order: [0, 1, 2, 1, 0, 2, 1, 2], cutoff: 1400 },
      kick: [0, 7, 10], kv: 0.55, snare: [8], sv: 0.3, hat: [3, 7, 11, 15], hv: 0.06,
      lead: {
        type: 'triangle', oct: 12, vol: 0.09, len: 0.3,
        frases: [
          [0, _, _, 1, 2, _, 1, _, 0, _, _, _, 2, 1, 0, _],
          [3, _, 2, _, 1, _, _, 2, 1, _, 0, _, _, _, _, _],
        ],
      },
    },
    // Puerto Helado: brillante, con campanitas y bajo redondo
    hielo: {
      bpm: 134, vol: 0.85,
      prog: [[57, MEN], [53, MAY], [60, MAY], [55, MAY]],
      pad: { type: 'sine', oct: 0, vol: 0.05 },
      bass: { steps: [0, 4, 8, 11, 14], type: 'triangle', oct: -12, len: 0.2, vol: 0.32 },
      arp: { every: 1, type: 'sine', oct: 24, len: 0.12, vol: 0.05, order: [0, 1, 2, 3, 2, 1] },
      kick: [0, 8, 10], kv: 0.45, snare: [4, 12], sv: 0.18, hat: [2, 6, 10, 14], hv: 0.06,
      lead: {
        type: 'sine', oct: 24, vol: 0.09, len: 0.25,
        frases: [
          [0, _, _, 2, _, _, 4, _, 3, _, _, 2, _, _, _, _],
          [4, _, 3, _, 2, _, _, 1, 2, _, _, _, 0, _, _, _],
        ],
      },
    },
    // Neón Nocturno: synthwave a toda velocidad, bajo que bombea
    neon: {
      bpm: 160, vol: 0.75,
      prog: [[50, MEN], [46, MAY], [53, MAY], [48, MAY]],
      pad: { type: 'sawtooth', oct: 0, vol: 0.025, cutoff: 1200 },
      bass: { steps: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], type: 'sawtooth', oct: -12, len: 0.09, vol: 0.16, cutoff: 900, octUp: [2, 6, 10, 14] },
      arp: { every: 1, type: 'square', oct: 12, len: 0.06, vol: 0.03, order: [0, 1, 2, 3, 4, 3, 2, 1] },
      kick: [0, 4, 8, 12], kv: 0.6, snare: [4, 12], sv: 0.3, hat: [2, 6, 10, 14], hv: 0.08,
      lead: {
        type: 'sawtooth', oct: 12, vol: 0.05, len: 0.22, cutoff: 2600,
        frases: [
          [3, _, _, 2, _, _, 1, _, 2, _, _, 0, _, _, _, _],
          [0, _, 1, _, 2, _, 3, _, 4, _, _, 3, _, 2, _, _],
        ],
      },
    },
    // Infierno Oxidado: metal pesado, acordes de quinta y doble bombo
    hardcore: {
      bpm: 172, vol: 0.75,
      prog: [[40, POW], [40, POW], [43, POW], [41, POW]],
      bass: { steps: [0, 1, 2, 4, 5, 6, 8, 9, 10, 12, 13, 14], type: 'sawtooth', oct: 0, len: 0.08, vol: 0.2, cutoff: 1100 },
      arp: { every: 4, type: 'sawtooth', oct: 12, len: 0.22, vol: 0.04, order: [0, 1, 0, 2], cutoff: 1800 },
      kick: [0, 2, 4, 6, 8, 10, 12, 14], kv: 0.5, snare: [4, 12], sv: 0.34, hat: [0, 4, 8, 12], hv: 0.08,
      lead: {
        type: 'square', oct: 24, vol: 0.045, len: 0.14, cutoff: 2400,
        frases: [
          [0, _, 1, _, 0, _, 2, _, 1, _, 0, _, 1, 2, 3, _],
          [3, _, _, 2, _, _, 1, _, 2, _, 1, _, 0, _, _, _],
        ],
      },
    },
    // Lago Congelado: tranquilo y soñado, para patinar
    lago: {
      bpm: 112, vol: 0.9,
      prog: [[53, MAY], [57, MEN], [50, MEN], [55, MAY]],
      pad: { type: 'triangle', oct: 0, vol: 0.06 },
      bass: { steps: [0, 10], type: 'sine', oct: -12, len: 0.6, vol: 0.38 },
      arp: { every: 2, type: 'triangle', oct: 12, len: 0.3, vol: 0.06, order: [0, 2, 4, 2, 3, 1, 2, 1] },
      kick: [0, 10], kv: 0.4, snare: [8], sv: 0.14, hat: [4, 12], hv: 0.04,
      lead: {
        type: 'sine', oct: 24, vol: 0.08, len: 0.45,
        frases: [
          [2, _, _, _, 1, _, _, _, 0, _, _, 1, 2, _, _, _],
          [4, _, _, _, 3, _, _, 2, 1, _, _, _, _, _, _, _],
        ],
      },
    },
    // ---- las pistas grandes
    // Cumbre Nevada: épico, de aventura en la montaña, con campanas arriba
    cumbre: {
      bpm: 138, vol: 0.8,
      prog: [[50, MAY], [48, MAY], [55, MAY], [50, MAY], [47, MEN], [48, MAY], [45, MEN], [45, MAY]],
      pad: { type: 'triangle', oct: 0, vol: 0.04 },
      bass: { steps: [0, 3, 6, 8, 11, 14], type: 'sawtooth', oct: -12, len: 0.16, vol: 0.2, cutoff: 650 },
      arp: { every: 2, type: 'sine', oct: 24, len: 0.2, vol: 0.05, order: [0, 1, 2, 3, 2, 1, 3, 4] },
      kick: [0, 3, 8, 11], kv: 0.55, snare: [4, 12], sv: 0.28, hat: [2, 6, 10, 14], hv: 0.06,
      lead: {
        type: 'square', oct: 12, vol: 0.05, len: 0.28, cutoff: 2800,
        frases: [
          [0, _, _, 1, 2, _, _, _, 3, _, 2, _, 1, _, _, _],
          [2, _, 3, _, 4, _, _, _, 5, _, 4, _, 3, _, 2, _],
          [4, _, _, 3, 2, _, _, 1, 2, _, _, _, 0, _, _, _],
        ],
      },
    },
    // Gran Ciudad: funk de noche, bajo saltarín y contratiempos
    ciudad: {
      bpm: 122, vol: 0.85,
      prog: [[45, MEN], [45, MEN], [50, MAY], [52, MEN]],
      bass: { steps: [0, 3, 6, 7, 10, 12, 14], type: 'square', oct: -12, len: 0.12, vol: 0.13, cutoff: 800, octUp: [7, 14] },
      arp: { every: 4, type: 'sawtooth', oct: 12, len: 0.09, vol: 0.05, order: [0, 1, 2, 1], cutoff: 2200, offbeat: true },
      kick: [0, 4, 8, 12], kv: 0.6, snare: [4, 12], sv: 0.26, hat: [2, 6, 10, 14, 15], hv: 0.08,
      lead: {
        type: 'square', oct: 24, vol: 0.04, len: 0.12, cutoff: 3200,
        frases: [
          [_, _, 2, _, _, 1, _, 0, _, _, 2, _, 3, _, 2, _],
          [4, _, _, 3, _, 2, _, _, 1, _, 2, _, _, _, 0, _],
        ],
      },
    },
    // Gran Cañón: western, galope arrastrado y una melodía de trompeta
    canon: {
      bpm: 104, vol: 0.85, swing: 0.3,
      prog: [[45, MEN], [43, MAY], [41, MAY], [40, MAY]],
      bass: { steps: [0, 4, 6, 8, 12, 14], type: 'triangle', oct: 0, len: 0.2, vol: 0.36 },
      arp: { every: 2, type: 'triangle', oct: 12, len: 0.12, vol: 0.05, order: [0, 2, 1, 2] },
      kick: [0, 6, 8, 14], kv: 0.5, snare: [4, 12], sv: 0.22, hat: [2, 6, 10, 14], hv: 0.05,
      lead: {
        type: 'sawtooth', oct: 24, vol: 0.05, len: 0.5, cutoff: 1800,
        frases: [
          [0, _, _, _, _, _, 2, _, 4, _, _, _, 3, _, _, _],
          [4, _, _, _, 3, _, 2, _, 1, _, _, _, _, _, _, _],
        ],
      },
    },
  };
  let mus = null, musicOn = true, mood = null, cur = null, step = 0, bar = 0, tNext = 0, timer = null;
  try { musicOn = localStorage.getItem('as_music') !== '0'; } catch {}

  function mNote(t, m, dur, type, vol, cutoff) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.setValueAtTime(mf(m), t);
    let n = o;
    if (cutoff) { const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cutoff; o.connect(f); n = f; }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    n.connect(g).connect(mus);
    o.start(t); o.stop(t + dur + 0.05);
  }
  function mNoise(t, dur, vol, type, freq) {
    const s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = noiseBuf; f.type = type; f.frequency.value = freq;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(mus);
    s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.02);
  }
  function mKick(t, v) {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    o.connect(g).connect(mus); o.start(t); o.stop(t + 0.22);
  }
  // las notas del acorde, subiendo de octava: 0,1,2 = el acorde; 3,4,5 = una octava más arriba
  const nota = (raiz, tipo, i) => raiz + tipo[i % 3] + 12 * Math.floor(i / 3);
  function playStep(S, st, br, t) {
    const [raiz, tipo] = S.prog[br % S.prog.length], spb = 60 / S.bpm / 4;
    if (S.swing && st % 2) t += spb * S.swing;           // (arrastrado: los contratiempos llegan tarde)
    // el colchón: el acorde entero sostenido todo el compás
    if (S.pad && st === 0) for (let i = 0; i < 3; i++) mNote(t, nota(raiz, tipo, i) + S.pad.oct, spb * 16, S.pad.type, S.pad.vol, S.pad.cutoff);
    const B = S.bass;
    if (B.steps.includes(st)) mNote(t, raiz + B.oct + (B.octUp && B.octUp.includes(st) ? 12 : 0), B.len / (S.bpm / 120), B.type, B.vol, B.cutoff);
    const A = S.arp;
    if ((A.offbeat ? st - A.every / 2 : st) % A.every === 0) {   // (offbeat: en el contratiempo)
      const k = A.order[Math.floor(st / A.every) % A.order.length];
      mNote(t, nota(raiz, tipo, k) + A.oct, A.len, A.type, A.vol, A.cutoff);
    }
    // la melodía entra a partir del segundo vuelta y alterna frases
    const L = S.lead;
    if (L && br >= 4) {
      const fr = L.frases[Math.floor(br / 4) % L.frases.length], k = fr[st];
      if (k != null) mNote(t, nota(raiz, tipo, k) + L.oct, L.len, L.type, L.vol, L.cutoff);
    }
    if (S.kick.includes(st)) mKick(t, S.kv);
    if (S.snare.includes(st)) { mNoise(t, 0.13, S.sv, 'bandpass', 1900); mNote(t, 50, 0.06, 'triangle', S.sv * 0.5); }
    if (S.hat.includes(st)) mNoise(t, 0.035, S.hv, 'highpass', 7500);
    // un redoble cada 8 compases, para que se note la vuelta
    if (S.snare.length && br % 8 === 7 && st >= 12) mNoise(t + spb / 2, 0.08, S.sv * 0.7, 'bandpass', 2200);
  }
  function sched() {
    if (!ac || !mus) return;
    const want = musicOn && !muted ? mood : null;
    mus.gain.setTargetAtTime(want ? (SONGS[want] || {}).vol * MUSIC_VOL || 0 : 0, ac.currentTime, 0.3);
    if (!cur) {
      if (!want) return;
      cur = want; step = 0; bar = 0; tNext = ac.currentTime + 0.1;
    }
    if (tNext < ac.currentTime - 0.25) tNext = ac.currentTime + 0.05;   // (volvió de una pestaña dormida)
    while (tNext < ac.currentTime + 0.15) {
      const S = SONGS[cur];
      playStep(S, step, bar, tNext);
      tNext += 60 / S.bpm / 4;
      if (++step === 16) {
        step = 0; bar++;
        // los cambios de tema esperan a que termine el compás
        if (want !== cur) { cur = want; bar = 0; if (!cur) return; }
      }
    }
  }
  function musicSetup() {
    if (mus || !ac) return;
    // la música va por su propio canal, con un compresor que la empareja y la
    // levanta sin que salte cuando coinciden el bombo y el bajo
    mus = ac.createGain(); mus.gain.value = 0;
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -20; comp.knee.value = 10; comp.ratio.value = 4;
    comp.attack.value = 0.005; comp.release.value = 0.2;
    const salida = ac.createGain(); salida.gain.value = 1.6;
    mus.connect(comp).connect(salida).connect(ac.destination);
    timer = setInterval(sched, 25);
  }

  return {
    ensure() { ensure(); musicSetup(); },
    toggle() { muted = !muted; return !muted; },
    get muted() { return muted; },
    // el tema que tiene que sonar: 'menu', 'race', 'mini' o null (silencio)
    // (una pista sin tema propio usa el de carrera genérico)
    music(m) { mood = SONGS[m] ? m : m ? 'race' : null; },
    toggleMusic() { musicOn = !musicOn; try { localStorage.setItem('as_music', musicOn ? '1' : '0'); } catch {} return musicOn; },
    get musicOn() { return musicOn; },
    count(n) { if (ok()) tone(n > 0 ? 520 : 1040, n > 0 ? 0.18 : 0.45, 'square', 0.18); },
    pickup() { if (ok('pick', 0.05)) { tone(700, 0.07, 'square', 0.1); tone(1050, 0.1, 'square', 0.1, 0, 0.06); } },
    boom() { if (ok('boom', 0.06)) { noise(0.7, 0.7, 900, 0.8, 60); tone(90, 0.5, 'sine', 0.5, 30); } },
    bigBoom() { if (ok('bboom', 0.1)) { noise(1.1, 0.9, 1400, 0.6, 50); tone(70, 0.9, 'sine', 0.6, 25); } },
    missile() { if (ok('mis', 0.08)) noise(0.5, 0.25, 3000, 2, 400); },
    turbo() { if (ok('tur', 0.1)) { tone(180, 0.6, 'sawtooth', 0.12, 700); noise(0.5, 0.15, 2000, 1, 600); } },
    drop() { if (ok('drop', 0.08)) tone(300, 0.12, 'triangle', 0.25, 120); },
    // cada power-up con su propio sonido
    mine() { if (ok('mine', 0.08)) { tone(300, 0.12, 'triangle', 0.22, 120); noise(0.09, 0.3, 420, 1); tone(880, 0.07, 'square', 0.08, 0, 0.14); } },
    oil() { if (ok('oil', 0.08)) { noise(0.35, 0.4, 700, 0.8, 140); tone(180, 0.22, 'sine', 0.14, 70); } },
    grapple() { if (ok('grap', 0.1)) { noise(0.22, 0.2, 900, 3, 4200); tone(420, 0.26, 'square', 0.1, 1500); } },
    grappleMiss() { if (ok('grapm', 0.1)) { noise(0.3, 0.18, 3000, 2.5, 500); tone(700, 0.3, 'square', 0.09, 180); } },
    hookHit() { if (ok('hook', 0.1)) { tone(1400, 0.1, 'square', 0.14, 700); noise(0.12, 0.35, 2600, 4); tone(140, 0.4, 'sawtooth', 0.14, 520); } },
    // anti-poderes
    antiInvert() { if (ok('ainv', 0.15)) { tone(260, 0.5, 'sawtooth', 0.12, 980); tone(980, 0.5, 'sawtooth', 0.12, 260); tone(520, 0.2, 'square', 0.07, 0, 0.45); } },
    antiMud() { if (ok('amud', 0.15)) { noise(0.4, 0.55, 520, 1.4, 90); tone(120, 0.3, 'sine', 0.2, 50); } },
    goal() { if (ok('goal', 0.5)) { [0, 0.12, 0.24].forEach((d, i) => tone(520 + i * 130, 0.3, 'square', 0.14, 0, d)); noise(1.2, 0.25, 2400, 0.6, 600, 0.1); } },
    kick() { if (ok('kick', 0.08)) { tone(160, 0.12, 'sine', 0.3, 60); noise(0.08, 0.3, 1800, 1); } },
    hop() { if (ok('hop', 0.12)) tone(220, 0.14, 'sine', 0.12, 420); },
    swap() { if (ok('swap', 0.2)) { tone(300, 0.25, 'sine', 0.18, 1200); tone(1200, 0.25, 'sine', 0.14, 300, 0.12); } },
    chain() { if (ok('chain', 0.2)) [0, 0.05, 0.1, 0.15].forEach((d) => noise(0.05, 0.3, 3500, 3, 0, d)); },
    magnet() { if (ok('mag', 0.2)) { tone(120, 0.9, 'sawtooth', 0.12, 240); tone(240, 0.9, 'sine', 0.08, 480); } },
    bumper() { if (ok('bump2', 0.2)) tone(200, 0.3, 'sine', 0.2, 800); },
    boing() { if (ok('boing', 0.1)) { tone(180, 0.25, 'sine', 0.25, 520); tone(520, 0.2, 'triangle', 0.1, 180, 0.08); } },
    trainHit() { if (ok('trh', 0.3)) { tone(90, 0.6, 'sawtooth', 0.25, 40); noise(0.6, 0.5, 700, 0.8, 100); } },
    crown() { if (ok('crown', 0.2)) [0, 0.08, 0.16].forEach((d, i) => tone(660 + i * 220, 0.12, 'triangle', 0.12, 0, d)); },
    tick() { if (ok('tick', 0.3)) tone(1000, 0.09, 'square', 0.14); },
    // el tic-tac de la bomba de la papa caliente: k va de 0 (recién) a 1 (por explotar)
    bombTick(k, alt) {
      if (!ok('btick', 0.05)) return;
      const f = (alt ? 760 : 1000) + 700 * k;
      tone(f, 0.05, 'square', 0.1 + 0.08 * k);
      noise(0.03, 0.12 + 0.1 * k, 4000, 3);
    },
    zone() { if (ok('zone', 0.5)) { tone(330, 0.3, 'sine', 0.15, 660); tone(495, 0.3, 'sine', 0.1, 990, 0.1); } },
    potato() { if (ok('pot', 0.15)) { tone(240, 0.1, 'square', 0.16); tone(180, 0.18, 'square', 0.16, 0, 0.1); } },
    // espejo: un brillo de vidrio que sube y tintinea
    antiEspejo() { if (ok('aesp', 0.15)) { [0, 0.07, 0.14, 0.24].forEach((d, i) => tone(1200 + i * 380, 0.25, 'triangle', 0.1, 1800 + i * 400, d)); noise(0.2, 0.12, 6000, 2, 9000); } },
    antiFog() { if (ok('afog', 0.15)) { noise(1.2, 0.3, 400, 0.6, 200); tone(180, 0.9, 'sine', 0.1, 140); } },
    barrier() { if (ok('barr', 0.1)) { tone(220, 0.08, 'square', 0.16, 180); tone(220, 0.08, 'square', 0.16, 180, 0.12); noise(0.15, 0.3, 900, 1.5, 300, 0.05); } },
    smoke() { if (ok('smk', 0.1)) noise(0.9, 0.35, 1500, 0.7, 400); },
    pad() { if (ok('pad', 0.2)) tone(500, 0.25, 'sawtooth', 0.08, 1400); },
    rain() { if (ok('rain', 1)) noise(1.6, 0.18, 5000, 0.5, 3000); },
    gust() { if (ok('gust', 1)) noise(1.8, 0.3, 600, 0.8, 1400); },
    erupt() { if (ok('erup', 0.4)) { tone(70, 0.6, 'sawtooth', 0.18, 40); noise(0.5, 0.3, 300, 1, 120); } },
    antiChoke() { if (ok('acho', 0.15)) { [0, 0.11, 0.22, 0.34].forEach((d, i) => tone(300 - i * 50, 0.1, 'sawtooth', 0.16, 90 - i * 15, d)); noise(0.45, 0.2, 500, 1, 120); } },
    apick() { if (ok('apick', 0.05)) { tone(520, 0.08, 'sawtooth', 0.11); tone(340, 0.16, 'sawtooth', 0.11, 150, 0.07); } },
    // obstáculos de pista
    jump() { if (ok('jump', 0.12)) { tone(260, 0.3, 'square', 0.12, 900); noise(0.28, 0.2, 700, 1.5, 3000); } },
    land() { if (ok('land', 0.12)) { tone(120, 0.18, 'sine', 0.3, 60); noise(0.16, 0.3, 1800, 2, 500); } },
    splash() { if (ok('splash', 0.1)) { noise(0.55, 0.6, 1600, 0.9, 180); tone(420, 0.3, 'sine', 0.16, 90); noise(0.3, 0.25, 500, 1.2, 1400, 0.12); } },
    fall() { if (ok('fall', 0.1)) { tone(700, 0.8, 'triangle', 0.22, 60); noise(0.5, 0.18, 900, 1, 120, 0.3); } },
    shield() { if (ok('shi', 0.1)) { tone(400, 0.3, 'sine', 0.2, 1200); } },
    wave() { if (ok('wav', 0.1)) { tone(500, 0.5, 'sine', 0.3, 60); noise(0.4, 0.3, 600, 1, 100); } },
    block() { if (ok('blk', 0.08)) tone(1500, 0.15, 'triangle', 0.2, 800); },
    slip() { if (ok('slp', 0.15)) tone(900, 0.35, 'sine', 0.12, 200); },
    thud(v) { if (ok('thud', 0.09)) noise(0.12, Math.min(0.35, v / 1500), 500, 1); },
    bump(v) { if (ok('bump', 0.08)) { tone(110, 0.12, 'square', Math.min(0.15, v / 3000)); } },
    elim() { if (ok('elim', 0.2)) { tone(600, 0.5, 'sawtooth', 0.12, 80); } },
    sudden() { if (ok('sud', 1)) { tone(220, 0.25, 'square', 0.18); tone(220, 0.25, 'square', 0.18, 0, 0.35); tone(220, 0.4, 'square', 0.18, 0, 0.7); } },
    win() { if (ok('win', 0.5)) [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.3, 'square', 0.14, 0, i * 0.12)); },
    fanfare() { if (ok('fan', 1)) [392, 523, 659, 784, 659, 784, 1047].forEach((f, i) => tone(f, i === 6 ? 0.7 : 0.22, 'square', 0.14, 0, i * 0.14)); },
    join() { if (ok('join', 0.05)) { tone(880, 0.08, 'sine', 0.2); tone(1320, 0.12, 'sine', 0.2, 0, 0.08); } },
    click() { if (ok('clk', 0.03)) tone(1200, 0.04, 'square', 0.08); },
  };
})();
export default SFX;
