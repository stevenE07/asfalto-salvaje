// Simulación autoritativa de una sala (corre en el servidor): el punto de
// entrada. El código vive en game/sim/, un módulo por tema (ver la cabecera de
// cada uno). Acá sólo se junta lo que usa el servidor.
export { DT, TRACKS, ARENAS } from './sim/base.js';
export { createGame, addHuman, addBot, removePlayer, humans, vip, participants } from './sim/jugadores.js';
export { update, startMatch, goLobby } from './sim/partida.js';
export { input, fire, fireAnti, command, setConnected, meta, snapshot } from './sim/red.js';
