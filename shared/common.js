// Constantes compartidas entre el servidor y los clientes.
(function (root) {
  'use strict';

  const COLORS = [
    { name: 'Rojo', hex: '#ec3b40', dark: '#9b1d22' },
    { name: 'Azul', hex: '#2f7cf6', dark: '#18469c' },
    { name: 'Amarillo', hex: '#f6c512', dark: '#a07f05' },
    { name: 'Verde', hex: '#27bf57', dark: '#157434' },
    { name: 'Naranja', hex: '#ff8a1f', dark: '#ad560a' },
    { name: 'Violeta', hex: '#9a5cf6', dark: '#5b31a6' },
    { name: 'Celeste', hex: '#22d0de', dark: '#0f838c' },
    { name: 'Rosa', hex: '#ff5ca7', dark: '#b02f6d' },
  ];

  const ITEMS = {
    turbo: { icon: '⚡', name: 'Turbo' },
    missile: { icon: '🚀', name: 'Misil' },
    mine: { icon: '💣', name: 'Mina' },
    oil: { icon: '🛢️', name: 'Aceite' },
    shield: { icon: '🛡️', name: 'Escudo' },
    wave: { icon: '💥', name: 'Onda' },
    grapple: { icon: '🪝', name: 'Gancho' },
    barrier: { icon: '🚧', name: 'Barrera' },   // una valla atrás que corta media calle
    smoke: { icon: '💨', name: 'Humo' },        // una nube atrás: el que la cruza no ve nada
    swap: { icon: '🔀', name: 'Intercambio' },  // cambiás de lugar con el de adelante
    chain: { icon: '⛓️', name: 'Cadena' },      // te encadenás al auto más cercano: tira de los dos
    magnet: { icon: '🧲', name: 'Imán' },       // los que están cerca vienen hacia vos
    bumper: { icon: '🥊', name: 'Rebote' },     // durante un rato, el que te choca sale volando
  };
  // Índices usados en las instantáneas de red (los nuevos van al final)
  const ITEM_LIST = ['', 'roll', 'turbo', 'missile', 'mine', 'oil', 'shield', 'wave', 'grapple', 'barrier', 'smoke', 'swap', 'chain', 'magnet', 'bumper'];

  // Anti-poderes: se agarran en las cajas negras y le pegan a todos los demás (por eso duran poco).
  const ANTIS = {
    invert: { icon: '🔄', name: 'Al revés', desc: 'les da vuelta los controles', sfx: 'antiInvert', time: 5 },
    mud: { icon: '🪣', name: 'Barrazo', desc: 'les ensucia el parabrisas', sfx: 'antiMud', time: 4 },
    choke: { icon: '🐌', name: 'Ahogo', desc: 'les ahoga el motor', sfx: 'antiChoke', time: 4 },
    fog: { icon: '🌫️', name: 'Niebla', desc: 'les tapa todo con niebla', sfx: 'antiFog', time: 5 },
  };
  const ANTI_LIST = ['', 'invert', 'mud', 'choke', 'fog'];

  // Lo que hace distinta a cada pista, más allá de su forma
  const TRAITS = {
    lluvia: { icon: '🌧️', name: 'Lluvia', desc: 'Llueve de a ratos: la calle agarra menos y el pasto es barro' },
    viento: { icon: '🌬️', name: 'Viento', desc: 'Vienen ráfagas de viento que te empujan de costado' },
    escarcha: { icon: '❄️', name: 'Escarcha', desc: 'La calle se va congelando: cada vez patina más' },
    turbo: { icon: '⚡', name: 'Franjas turbo', desc: 'Las franjas de neón en la calle te dan un turbo' },
    volcan: { icon: '🌋', name: 'Erupción', desc: 'El volcán tira bombas de lava: mirá dónde caen' },
    patin: { icon: '⛸️', name: 'Patinaje', desc: 'Todo resbala: los choques empujan el doble y el freno casi no agarra' },
  };

  // Velocidad de los autos, elegida por el anfitrión en el lobby
  const SPEEDS = [
    { v: 0.8, name: 'Tranqui', icon: '🚐' },
    { v: 1, name: 'Normal', icon: '🚗' },
    { v: 1.2, name: 'Rápida', icon: '🏎️' },
    { v: 1.45, name: 'Demencial', icon: '🔥' },
  ];

  // Cuánto agarran las gomas: multiplica el agarre del asfalto de cada pista
  const GRIPS = [
    { v: 1.25, name: 'Pegado', icon: '🧲' },
    { v: 1, name: 'Normal', icon: '🚗' },
    { v: 0.82, name: 'Derrapón', icon: '🌀' },
    { v: 0.65, name: 'Jabón', icon: '🧈' },
  ];

  // Los juegos: cada ronda es uno. dur = segundos que dura (los de "último en
  // pie" no tienen tiempo); items = qué power-ups salen (null = ninguno).
  const GAMES = {
    race: { name: 'Carrera', icon: '🏁', desc: 'Carrera de eliminación: el que queda fuera del círculo, afuera.' },
    battle: { name: 'Batalla', icon: '💣', desc: '3 vidas por auto. El último en pie gana.' },
    futbol: { name: 'Fútbol', icon: '⚽', desc: 'Dos equipos y una pelota gigante. Más goles en 75 segundos.', dur: 75, items: null },
    sumo: { name: 'Sumo', icon: '🥋', desc: 'Empujá a los demás afuera de la plataforma. Se va achicando.', items: ['turbo', 'wave', 'shield'] },
    papa: { name: 'Papa Caliente', icon: '🧨', desc: 'El que tiene la bomba se la pasa chocando a otro. Cuando explota, queda afuera.', items: null },
    pintura: { name: 'Pintura', icon: '🎨', desc: 'Pintá el piso con tu color. Gana el que pintó más en 60 segundos.', dur: 60, items: ['turbo', 'oil', 'wave', 'smoke'] },
    monedas: { name: 'Monedas', icon: '🪙', desc: 'Juntá monedas. Si te pegan, se te caen. Gana el que tiene más en 60 segundos.', dur: 60, items: ['missile', 'mine', 'wave', 'turbo', 'shield'] },
    zona: { name: 'Rey de la Colina', icon: '⛰️', desc: 'Quedate adentro de la zona, que se va mudando. Solo suma el doble. 60 segundos.', dur: 60, items: ['turbo', 'wave', 'oil', 'shield'] },
    bolos: { name: 'Bolos', icon: '🎳', desc: 'Voltear pinos: cada uno es un punto. Cuando cae un juego entero, aparece otro. 60 segundos.', dur: 60, items: ['turbo', 'missile'] },
    corona: { name: 'La Corona', icon: '👑', desc: 'Sumás mientras tenés la corona. Chocá al que la tiene para robársela. 60 segundos.', dur: 60, items: ['turbo', 'oil', 'missile', 'shield'] },
  };

  const MODES = {
    knockout: { name: 'Eliminación', icon: '🏁', desc: 'La cámara sigue al que va primero. Si te quedás fuera de la pantalla, quedás eliminado.', items: true, arena: false, game: 'race' },
    pure: { name: 'Carrera Pura', icon: '🏎️', desc: 'Igual que Eliminación pero sin power-ups: solo manejo.', items: false, arena: false, game: 'race' },
    arena: { name: 'Batalla', icon: '💣', desc: 'Arena cerrada con 3 vidas por auto. El último que queda en pie gana.', items: true, arena: true, game: 'battle' },
    torneo: { name: 'Torneo', icon: '🏆', desc: 'Cada ronda es otra cosa: carreras, batalla y todos los minijuegos, mezclados.', items: true, torneo: true },
    futbol: { name: 'Fútbol', icon: '⚽', desc: GAMES.futbol.desc, items: false, arena: true, game: 'futbol', mini: true },
    sumo: { name: 'Sumo', icon: '🥋', desc: GAMES.sumo.desc, items: true, arena: true, game: 'sumo', mini: true },
    papa: { name: 'Papa Caliente', icon: '🧨', desc: GAMES.papa.desc, items: false, arena: true, game: 'papa', mini: true },
    pintura: { name: 'Pintura', icon: '🎨', desc: GAMES.pintura.desc, items: true, arena: true, game: 'pintura', mini: true },
    monedas: { name: 'Monedas', icon: '🪙', desc: GAMES.monedas.desc, items: true, arena: true, game: 'monedas', mini: true },
    zona: { name: 'Rey de la Colina', icon: '⛰️', desc: GAMES.zona.desc, items: true, arena: true, game: 'zona', mini: true },
    bolos: { name: 'Bolos', icon: '🎳', desc: GAMES.bolos.desc, items: true, arena: true, game: 'bolos', mini: true },
    corona: { name: 'La Corona', icon: '👑', desc: GAMES.corona.desc, items: true, arena: true, game: 'corona', mini: true },
  };
  const GAME_LIST = Object.keys(GAMES);
  const TEAMS = [{ name: 'Naranja', hex: '#ff8a1f' }, { name: 'Celeste', hex: '#22b8f0' }];
  const PAINT_CELL = 75;     // lado de cada baldosa del piso pintable

  const PHASES = ['lobby', 'intro', 'race', 'roundover', 'matchover'];

  // Bits de estado de cada auto
  const F = {
    ALIVE: 1, SPIN: 2, SHIELD: 4, TURBO: 8, OFFROAD: 16, SKID: 32, WARN: 64, FLASH: 128, SHIELD_LOW: 256, BRAKE: 512,
    INV: 1024, MUD: 2048, CHOKE: 4096, HOOK: 8192, AIR: 16384, SMOKE: 32768, FOG: 65536,
    MAGNET: 131072, BUMPER: 262144, DRAFT: 524288,
  };

  const api = {
    COLORS, ITEMS, ITEM_LIST, ANTIS, ANTI_LIST, TRAITS, SPEEDS, GRIPS, MODES, PHASES, F,
    GAMES, GAME_LIST, TEAMS, PAINT_CELL,
    TARGETS: [5, 10, 15],
    WAVE_R: 215, WAVE_HIT: 130,   // alcance de la onda expansiva
    MAX_PLAYERS: 8,
    VIEW_W: 1400, VIEW_H: 790, // zona visible de la cámara compartida
    // La zona de eliminación: un círculo un cuarto más grande que el que
    // contiene a ese rectángulo. Cuando los autos se separan, la cámara se
    // aleja para mostrarlo entero.
    VIEW_R: Math.round(Math.hypot(1400 / 2, 790 / 2) * 1.25),
    CAR_R: 19,
    INTRO_TIME: 0.6 + 0.8 * 3,
  };
  root.Common = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
