// Pistas y arenas originales de Asfalto Salvaje.
(function (root) {
  'use strict';

  const ROAD = 160;   // medio ancho del asfalto
  const CURB = 14;    // ancho del cordón
  const WALL = 255;   // distancia del centro al muro
  const STEP = 20;    // separación entre muestras de la línea central

  // Obstáculos de pista
  const RAMP_LEN = 120;       // la rampa que precede al agua
  const RAMP_H = 30;          // altura de la punta de la rampa
  const LAND_LEN = 90;        // la bajada del otro lado
  const PAD_LEN = 230;        // en los saltos en diagonal, lo que sigue siendo agua al costado del aterrizaje
  const JUMP_H = 92;          // altura del salto
  const FORK_TAPER = 130;     // cuánto tardan en abrirse las puntas de la isla
  const BRIDGE_FUNNEL = 150;  // embudo de barandas al entrar y salir del puente
  const NARROW_FUNNEL = 220;  // lo que tardan en cerrarse las paredes del desfiladero
  const SLALOM_GAP = 560;     // entre un corte y el siguiente: lo justo para cruzarse a fondo
  const TAU = Math.PI * 2;

  // Cada obstáculo es parte del lugar: qué hay abajo y cómo te caés.
  // splash: 0 caída al vacío, 1 agua, 2 lava, 3 barro o arena
  const JUMPS = {   // se cruzan saltando desde una rampa
    rio: { fall: 'agua', splash: 1 },           // el puente de madera se cayó al río
    barranco: { fall: 'barranco', splash: 0 },  // un barranco seco: la rampa es de tierra
    lava: { fall: 'lava', splash: 2 },          // un río de lava con rampa de chapa
    grieta: { fall: 'hielo', splash: 1 },       // el hielo se partió: hay que saltar el agua
    canal: { fall: 'agua', splash: 1 },         // el puente del canal está cortado
  };
  const GAPS = {    // se cruzan por un puente angosto
    canon: { fall: 'vacio', splash: 0 },
    fiordo: { fall: 'hielo', splash: 1 },       // un muelle angosto sobre el mar helado
    abismo: { fall: 'vacio', splash: 0 },
  };
  const HOLES = {   // el pozo depende del tema de la pista
    barro: { fall: 'barro', splash: 3 },
    arena: { fall: 'arena', splash: 3 },
    hielo: { fall: 'hielo', splash: 1 },
    obra: { fall: 'obra', splash: 0 },
    lava: { fall: 'lava', splash: 2 },
  };
  // Tramos con otro piso: grip multiplica el agarre y max la velocidad tope
  const SURFACES = {
    barro: { grip: 0.72, max: 0.84 },
    arena: { grip: 0.8, max: 0.86 },
    hielo: { grip: 0.62, max: 1 },
    nieve: { grip: 1.45, max: 0.92 },   // en el lago, la nieve agarra más que el hielo
    aceite: { grip: 0.6, max: 1 },
  };
  // Lugares: la ruta deja de ser ruta y pasa por otra cosa. road es el medio
  // ancho de lo que se puede manejar a fondo, wall dónde está el borde duro.
  // open: un costado no tiene pared, tiene el mar (si pasás de edge te caés).
  const ZONE_TAPER = 170;
  // road y wall pueden ser un número o [izquierda, derecha]: así la calle se
  // ensancha para un solo lado (un desvío) o se abre en una plaza.
  const ZONES = {
    tierra: { road: 135, wall: 215, grip: 0.86, max: 0.92 },    // camino de tierra entre alambrados
    pueblo: { road: 128, wall: 172, grip: 1, max: 1 },          // calle de pueblo: veredas y casas
    fabrica: { road: 230, wall: 240, grip: 0.95, max: 1 },      // patio de hormigón entre contenedores
    tunel: { road: 140, wall: 158, grip: 1, max: 1 },           // túnel: paredes pegadas
    costa: { road: 145, wall: 230, grip: 0.84, max: 0.92, open: true, edge: 200 },  // la orilla
    plaza: { road: 370, wall: 390, grip: 1, max: 1, taper: 320 },        // una plaza: la calle se abre
    explanada: { road: 440, wall: 460, grip: 1, max: 1, taper: 380 },    // un patio enorme, sin carriles
  };
  const ELEV_RAMP = 460;      // lo que tarda en subir (o bajar) un puente sobre la ruta
  const ELEV_GAP = 45;        // diferencia de altura que alcanza para que dos tramos no se toquen
  // Postes sueltos en los lugares abiertos: r es el radio de choque
  const POSTS = {
    bolardo: { r: 16 }, roca: { r: 46 }, hielo: { r: 40 }, arbol: { r: 26 },
    fuente: { r: 90 }, pila: { r: 52 }, palmera: { r: 22 }, farol: { r: 12 },
  };
  // Lo que corta media calle en un tramo de obstáculos: largo a lo largo de la pista
  const BLOCKS = {
    troncos: { len: 34 }, rocas: { len: 84 }, contenedores: { len: 70 },
    obra: { len: 30 }, chatarra: { len: 76 }, hielo: { len: 64 },
  };

  const THEMES = {
    valle: {
      ground: '#4f9b40', dots: ['#5aa84b', '#468f38', '#63b153'], runoff: '#86b85a',
      wallA: '#f2f2f2', wallB: '#d93a3a', curbA: '#d8333a', curbB: '#f5f5f5',
      road: '#4b4e57', line: 'rgba(255,255,255,0.45)', edge: 'rgba(255,255,255,0.8)',
      decor: ['tree', 'tree', 'tree', 'bush', 'flowers'], grip: 1.0,   // agarre del asfalto (1 = seco)
      hole: 'barro',
    },
    duna: {
      ground: '#d9a35b', dots: ['#e5b16c', '#cc9450', '#efc184'], runoff: '#ecc88f',
      wallA: '#8a5a3a', wallB: '#f1dcb5', curbA: '#b8432c', curbB: '#f7e8ca',
      road: '#5d524a', line: 'rgba(255,240,210,0.45)', edge: 'rgba(255,240,210,0.75)',
      decor: ['cactus', 'rock', 'rock', 'cactus', 'skull'], grip: 0.93,  // arena suelta
      hole: 'arena',
    },
    hielo: {
      ground: '#e6eff6', dots: ['#ffffff', '#d4e2ee', '#f1f7fb'], runoff: '#cddfeb',
      wallA: '#2f6fb3', wallB: '#ffffff', curbA: '#2f6fb3', curbB: '#ffffff',
      road: '#5a6571', line: 'rgba(255,255,255,0.5)', edge: 'rgba(255,255,255,0.85)',
      decor: ['pine', 'pine', 'pine', 'ice', 'snowman'], grip: 0.76,  // hielo
      hole: 'hielo',
    },
    neon: {
      ground: '#1b1730', dots: ['#241e40', '#16122a', '#2c2550'], runoff: '#2a2347',
      wallA: '#ff3fd2', wallB: '#3ff0ff', curbA: '#ff3fd2', curbB: '#221c3c',
      road: '#2c2e3c', line: 'rgba(63,240,255,0.55)', edge: 'rgba(255,63,210,0.8)',
      decor: ['building', 'building', 'lamp', 'building'], grip: 0.97, night: true,
      hole: 'obra',
    },
    hardcore: {
      ground: '#2e2024', dots: ['#3a282c', '#26191d', '#44312f'], runoff: '#4a3430',
      wallA: '#f2c230', wallB: '#1d1517', curbA: '#e05a1f', curbB: '#241a1c',
      road: '#35303a', line: 'rgba(255,190,80,0.5)', edge: 'rgba(255,190,80,0.75)',
      decor: ['rock', 'rock', 'skull', 'cactus', 'rock'], grip: 0.9,
      hole: 'lava',
    },
    lago: {
      ground: '#bcd9e8', dots: ['#d6e9f3', '#a9cadd', '#e8f4fa'], runoff: '#9fc3d8',
      wallA: '#1f4f7a', wallB: '#dff1fb', curbA: '#1f4f7a', curbB: '#dff1fb',
      road: '#8fb6cc', line: 'rgba(255,255,255,0.6)', edge: 'rgba(255,255,255,0.9)',
      decor: ['pine', 'ice', 'ice', 'snowman', 'ice'], grip: 0.55,  // hielo pulido: casi no agarra
      hole: 'hielo',
    },
    fabrica: {
      ground: '#5b6068', dots: ['#646a73', '#525760', '#6c727b'], runoff: '#5b6068',
      wallA: '#f2c230', wallB: '#26282c', road: '#5b6068', grip: 0.95,
    },
    cancha: {
      ground: '#3f9a45', dots: ['#46a34c', '#3a9140', '#4caa52'], runoff: '#3f9a45',
      wallA: '#f5f5f5', wallB: '#2f6db5', road: '#3f9a45', grip: 1,
    },
    sumo: {
      ground: '#b9a27a', dots: ['#c4ad84', '#ad9670', '#cdb88f'], runoff: '#b9a27a',
      wallA: '#e05a1f', wallB: '#2a1a16', road: '#b9a27a', grip: 1,
    },
    lienzo: {
      ground: '#e9e4d8', dots: ['#f1ece0', '#e1dccf', '#ece7db'], runoff: '#e9e4d8',
      wallA: '#2a2a30', wallB: '#f5f5f5', road: '#e9e4d8', grip: 1,
    },
    bolera: {
      ground: '#c9a26a', dots: ['#d1ab74', '#c09862', '#d6b47e'], runoff: '#c9a26a',
      wallA: '#e03a3a', wallB: '#f5f5f5', road: '#c9a26a', grip: 1,
    },
    castillo: {
      ground: '#8a8f7a', dots: ['#949984', '#80856f', '#9ca18b'], runoff: '#8a8f7a',
      wallA: '#c9a227', wallB: '#5a4a6a', road: '#8a8f7a', grip: 1,
    },
    boveda: {
      ground: '#3a3348', dots: ['#433b52', '#332d40', '#4a4159'], runoff: '#3a3348',
      wallA: '#e8b830', wallB: '#2a2436', road: '#3a3348', grip: 1,
    },
  };

  // Cada pista cuenta algo y tiene su forma: un 8 que pasa por arriba de sí
  // mismo, un rulo de autopista, una serpentina de horquillas, plazas que se
  // abren, explanadas sin carriles, desvíos con un camino corto y otro largo.
  //   water   un cauce que cruza el mapa; se salta desde una rampa (k: JUMPS)
  //   bridge  un puente angosto sobre un cañón o el mar (k: GAPS)
  //   fork    la calle se abre alrededor de algo (k: granero, meseta, manzana,
  //           fundicion, pinos, fuente); off la corre para un costado
  //   slalom  media calle cortada, un lado y después el otro (k: BLOCKS)
  //   narrow  las paredes se cierran (k: roca, muro)
  //   surface un tramo con otro piso (k: SURFACES)
  //   zone    otro lugar: cambia el piso, el ancho y los bordes (k: ZONES)
  //   post    algo suelto en el medio, para esquivar (k: POSTS)
  //   hole    un pozo; cómo es depende del tema
  // elev: tramos que suben en un puente para pasar por arriba de otra parte de la vuelta.
  const TRACK_DEFS = [
    {
      // Un 8: la ruta del valle cruza dos veces el mismo lugar, una por abajo y
      // otra por el puente. Río con el puente caído, camino de tierra por el
      // bosque con troncos y barro, el pueblo, la rotonda de la plaza con la
      // fuente y el granero.
      name: 'Valle Verde', theme: 'valle', trait: 'lluvia',
      points: [[0, 0], [720, -720], [1600, -1040], [2400, -880], [2800, -240], [2640, 480], [2160, 1000], [1040, 840], [0, 0], [-720, -720], [-1680, -1000], [-2640, -720], [-2880, 0], [-2640, 720], [-1920, 1040], [-1040, 840]],
      start: [-1500, 950],
      elev: [{ at: 0.556, len: 1920, h: 72 }],     // el puente sobre la ruta
      features: [
        { t: 'water', k: 'rio', at: 0.05, len: 240, ramps: [[70, 95]], pad: [-80, 85] },   // del puente quedó la mitad derecha de este lado y la izquierda del otro: hay que saltar cruzado
        { t: 'zone', k: 'tierra', at: 0.16, len: 3800 },
        { t: 'tren', at: 0.168 },                            // paso a nivel en el camino de tierra     // del asfalto al camino del bosque
        { t: 'slalom', k: 'troncos', at: 0.19, n: 4 },
        { t: 'surface', k: 'barro', at: 0.33, len: 1000 },
        { t: 'hole', at: 0.35, lat: -78, r: 60 },
        { t: 'hole', at: 0.375, lat: 80, r: 60 },
        { t: 'zone', k: 'pueblo', at: 0.43, len: 1700 },     // el pueblo, antes de subir al puente
        { t: 'loma', k: 'burro', at: 0.46, n: 3, gap: 320 },    // lomos de burro en el pueblo
        { t: 'zone', k: 'plaza', at: 0.70, len: 1500 },      // la plaza se abre en una rotonda
        { t: 'fork', k: 'fuente', at: 0.722, len: 840, w: 150, taper: 280 },
        { t: 'fork', k: 'granero', at: 0.84, len: 720, w: 62 },
      ],
    },
    {
      // Desierto: un barranco seco a la salida, médanos con arenas movedizas,
      // una huella de tierra, un desfiladero, el pueblo y la plaza del oasis
      // (la calle se abre alrededor del ojo de agua), un derrumbe y otro barranco.
      name: 'Duna Roja', theme: 'duna', trait: 'viento',
      points: [[0, 0], [2400, -100], [3000, 400], [2700, 1000], [1800, 900], [1400, 1400], [2000, 2000], [3200, 2100], [3500, 2700], [2800, 3100], [800, 3000], [-200, 2400], [-400, 1200]],
      features: [
        { t: 'water', k: 'barranco', at: 0.05, len: 260, ramps: [[-95, 70], [95, 70]] },   // dos montículos, el medio se desmoronó
        { t: 'surface', k: 'arena', at: 0.105, len: 1050 },
        { t: 'hole', at: 0.125, lat: -72, r: 62 },
        { t: 'hole', at: 0.15, lat: 74, r: 56 },
        { t: 'zone', k: 'tierra', at: 0.205, len: 2000 },    // una huella de tierra en el desierto
        { t: 'loma', k: 'tierra', at: 0.23, n: 5, gap: 230 },   // la huella está llena de lomas
        { t: 'narrow', k: 'roca', at: 0.365, len: 800, w: 112 },
        { t: 'rodantes', at: 0.38, n: 3, gap: 190, w: 112 },  // se desprenden rocas del desfiladero
        { t: 'zone', k: 'pueblo', at: 0.44, len: 1400 },     // el pueblo del oasis
        { t: 'zone', k: 'plaza', at: 0.585, len: 1900 },     // y su plaza, abierta alrededor del agua
        { t: 'fork', k: 'oasis', at: 0.61, len: 1150, w: 160, taper: 320 },
        { t: 'slalom', k: 'rocas', at: 0.72, n: 4, first: 1 },
        { t: 'water', k: 'barranco', at: 0.875, len: 240, ramps: [[0, 80]], pad: [105, 60] },   // del otro lado sólo hay piso a la derecha   // un solo montículo en el medio
      ],
    },
    {
      // Puerto: a la salida el hielo de la dársena se partió, un muelle angosto
      // cruza el fiordo, la explanada de carga es enorme y sin carriles (hay que
      // abrirse paso entre las pilas de contenedores), la costa abierta al mar,
      // el dique congelado y agujereado y el pueblo de pescadores.
      name: 'Puerto Helado', theme: 'hielo', trait: 'escarcha',
      points: [[0, 0], [1500, -300], [2800, 0], [3400, 800], [2900, 1500], [3300, 2200], [2700, 2900], [1600, 2850], [1150, 2200], [600, 2000], [100, 2500], [-600, 2200], [-500, 1000]],
      features: [
        { t: 'water', k: 'grieta', at: 0.035, len: 210, ramps: [[-40, 125]] },   // el hielo se levantó de un lado
        { t: 'bridge', k: 'fiordo', at: 0.185, len: 520, w: 76 },
        { t: 'zone', k: 'explanada', at: 0.235, len: 2050, grip: 1.2 },   // hormigón seco: agarra
        { t: 'post', k: 'pila', at: 0.27, lat: -200 },
        { t: 'post', k: 'pila', at: 0.295, lat: 170 },
        { t: 'post', k: 'pila', at: 0.32, lat: -60 },
        { t: 'post', k: 'pila', at: 0.345, lat: 250 },
        { t: 'post', k: 'pila', at: 0.37, lat: -240 },
        { t: 'grua', at: 0.2825, lat: 0, amp: 300, period: 5.5 },   // autoelevadores llevando carga
        { t: 'grua', at: 0.3575, lat: 0, amp: 300, period: 4.6, ph: 0.5 },
        { t: 'zone', k: 'costa', at: 0.44, len: 1500, side: -1 },   // la costa: de un lado, el mar
        // (el dique ya no tiene un tramo de hielo aparte: con la escarcha se congela toda la pista)
        { t: 'hole', at: 0.63, lat: 84, r: 58 },   // el dique está roto del lado de adentro de la curva
        { t: 'hole', at: 0.655, lat: 70, r: 50 },
        { t: 'zone', k: 'pueblo', at: 0.75, len: 1900 },     // el pueblo de pescadores
        { t: 'loma', k: 'burro', at: 0.79, n: 2, gap: 380 },
      ],
    },
    {
      // Ciudad de noche: la avenida pasa por abajo de un rulo de autopista que
      // da la vuelta y la cruza por arriba. Un túnel, el callejón, obras, la
      // plaza con la manzana en el medio, aceite, una obra en la entrada del
      // puente y el canal con el puente cortado.
      name: 'Neón Nocturno', theme: 'neon', trait: 'turbo',
      points: [[0, 0], [2000, 0], [2900, 400], [2700, 1100], [2000, 1000], [1800, 300], [1700, -900], [1600, -1700], [400, -1700], [-600, -1500], [-1200, -700], [-700, 0]],
      start: [800, 0],
      elev: [{ at: 0.32, len: 1920, h: 72 }],      // el rulo de la autopista
      features: [
        // franjas turbo: en la avenida, arriba de la autopista y antes del aceite
        { t: 'pad', at: 0.025 }, { t: 'pad', at: 0.10 }, { t: 'pad', at: 0.36 }, { t: 'pad', at: 0.42 }, { t: 'pad', at: 0.775 },
        { t: 'peaje', at: 0.875 },                           // el peaje de la autopista: elegí un carril con la barrera arriba
        { t: 'zone', k: 'tunel', at: 0.15, len: 1000 },      // el túnel que baja al rulo
        { t: 'narrow', k: 'muro', at: 0.49, len: 600, w: 118 },
        { t: 'slalom', k: 'obra', at: 0.575, n: 3 },
        { t: 'zone', k: 'plaza', at: 0.68, len: 1400 },
        { t: 'fork', k: 'manzana', at: 0.70, len: 800, w: 140, taper: 260 },
        { t: 'surface', k: 'aceite', at: 0.80, len: 700 },
        // la obra está en la entrada del puente: hay que pasar por el medio y ya
        // quedás derecho para la rampa
        { t: 'hole', at: 0.92, lat: 82, r: 54 },
        { t: 'water', k: 'canal', at: 0.945, len: 240, ramps: [[-70, 90]] },   // quedó la mano izquierda del puente
      ],
    },
    {
      // La pista brava: la serpentina que baja por el volcán, cuatro tramos
      // paralelos unidos por horquillas. Lava, chatarra, el abismo, la mina, y
      // en la fundición un desvío: un pasillo angosto por afuera o el patio.
      name: 'Infierno Oxidado', theme: 'hardcore', trait: 'volcan',
      points: [[2200, 0], [2410, -56], [2564, -210], [2620, -420], [2564, -630], [2410, -784], [2200, -840], [400, -840], [190, -896], [36, -1050], [-20, -1260], [36, -1470], [190, -1624], [400, -1680], [2200, -1680], [3300, -1500], [3900, -600], [3700, 400], [2400, 850], [600, 850], [388, 793], [232, 638], [175, 425], [232, 213], [388, 57], [600, 0]],
      start: [1300, 0],
      features: [
        { t: 'water', k: 'lava', at: 0.165, len: 250, ramps: [[-100, 65], [100, 65]] },   // dos chapas, una por mano
        // un pozo de lava justo en el medio: por eso las chapas están a los costados
        { t: 'hole', at: 0.225, lat: 0, r: 70 },
        { t: 'pistones', at: 0.355, n: 3, gap: 520 },        // la prensa de la fundición: pistones que suben y bajan
        { t: 'bridge', k: 'abismo', at: 0.445, len: 480, w: 72 },
        { t: 'zone', k: 'tunel', at: 0.50, len: 900 },       // un túnel de la mina
        // el desvío: la calle se abre para afuera y la fundición queda en el medio
        { t: 'zone', k: 'fabrica', at: 0.575, len: 1700, wall: [520, 240], road: [500, 230], taper: 300 },
        { t: 'fork', k: 'fundicion', at: 0.597, len: 1000, w: 100, off: -230, taper: 260 },
        { t: 'water', k: 'lava', at: 0.725, len: 230, ramps: [[0, 75]], pad: [-100, 65] },   // la chapa del medio, el aterrizaje a la izquierda   // una chapa angosta en el medio
        { t: 'narrow', k: 'roca', at: 0.77, len: 620, w: 110 },
        { t: 'hole', at: 0.835, lat: 0, r: 70 },
        { t: 'surface', k: 'aceite', at: 0.87, len: 700 },
      ],
    },
    {
      // Hielo pulido: el tema 'lago' agarra la mitad que el asfalto seco. Una
      // grieta abierta, una isla de pinos, el lago abierto (sin carriles, con
      // bloques de hielo sueltos), agujeros de pesca, la orilla y las cabañas.
      name: 'Lago Congelado', theme: 'lago', trait: 'patin',
      points: [[0, 0], [1400, -200], [2600, 100], [3200, 800], [2900, 1600], [2000, 1900], [1000, 1700], [200, 2000], [-600, 1500], [-700, 600]],
      features: [
        { t: 'water', k: 'grieta', at: 0.08, len: 230, ramps: [[30, 140]] },   // ancha: se llega todos juntos desde la largada
        { t: 'fork', k: 'pinos', at: 0.2, len: 680, w: 60 },
        { t: 'zone', k: 'explanada', at: 0.30, len: 1500, grip: 1.45 },   // el lago abierto, con nieve encima: agarra más
        // bloques de hielo sueltos y el campamento de pesca, en el medio del lago
        { t: 'post', k: 'hielo', at: 0.335, lat: 150 },
        { t: 'hole', at: 0.355, lat: -250, r: 58 },
        { t: 'post', k: 'hielo', at: 0.375, lat: -20 },
        { t: 'hole', at: 0.395, lat: 240, r: 56 },
        { t: 'post', k: 'hielo', at: 0.415, lat: -200 },
        // en el hielo hace falta más lugar: más separados y sin llegar al medio
        { t: 'hielofino', at: 0.47, lat: -60, period: 6 },     // hielo fino que se raja y se abre
        { t: 'hielofino', at: 0.49, lat: 70, period: 6, ph: 0.33 },
        { t: 'hielofino', at: 0.51, lat: -10, period: 6, ph: 0.66 },
        { t: 'slalom', k: 'hielo', at: 0.545, n: 3, gap: 760, reach: -30 },
        { t: 'zone', k: 'costa', at: 0.73, len: 1300, side: -1 },  // la orilla del hielo, sobre el agua abierta
        { t: 'loma', k: 'nieve', at: 0.895, n: 2, gap: 260 },   // montículos de nieve entre las cabañas
        { t: 'zone', k: 'pueblo', at: 0.88, len: 700 },      // las cabañas del lago
      ],
    },
  ];

  const ARENA_DEFS = [
    {
      name: 'Fosa de Chatarra', theme: 'fabrica', w: 2800, h: 1800,
      circles: [[700, 500, 90], [2100, 500, 90], [700, 1300, 90], [2100, 1300, 90], [1400, 900, 150]],
      rects: [],
    },
    {
      name: 'Plaza de Hierro', theme: 'fabrica', w: 2800, h: 1800,
      circles: [[1400, 900, 110]],
      rects: [[560, 380, 320, 70], [1920, 380, 320, 70], [560, 1350, 320, 70], [1920, 1350, 320, 70], [1365, 180, 70, 260], [1365, 1360, 70, 260]],
    },
    // ---- canchas de los minijuegos (game dice para cuál es cada una)
    {
      // fútbol de autos: un arco en cada punta (goal = alto del arco)
      name: 'Estadio Chapa', theme: 'cancha', game: 'futbol', w: 2600, h: 1500, goal: 580,
      circles: [], rects: [],
    },
    {
      // sumo: una plataforma redonda sin paredes que se va achicando
      name: 'Plataforma del Volcán', theme: 'sumo', game: 'sumo', w: 2400, h: 2400, round: 950,
      circles: [], rects: [],
    },
    {
      name: 'Patio de la Bomba', theme: 'fabrica', game: 'papa', w: 2400, h: 1600,
      circles: [[700, 520, 80], [1700, 520, 80], [700, 1080, 80], [1700, 1080, 80]],
      rects: [[1150, 740, 100, 120]],
    },
    {
      name: 'El Lienzo', theme: 'lienzo', game: 'pintura', w: 2400, h: 1500,
      circles: [[600, 750, 70], [1800, 750, 70], [1200, 380, 60], [1200, 1120, 60]],
      rects: [],
    },
    {
      name: 'La Colina', theme: 'valle', game: 'zona', w: 2600, h: 1700,
      circles: [[650, 450, 70], [1950, 450, 70], [650, 1250, 70], [1950, 1250, 70]],
      rects: [[1240, 160, 120, 60], [1240, 1480, 120, 60]],
    },
    {
      name: 'La Bolera', theme: 'bolera', game: 'bolos', w: 2600, h: 1600,
      circles: [], rects: [],
    },
    {
      name: 'El Castillo', theme: 'castillo', game: 'corona', w: 2600, h: 1700,
      circles: [[1300, 850, 110]],
      rects: [[500, 380, 70, 300], [2030, 380, 70, 300], [500, 1020, 70, 300], [2030, 1020, 70, 300]],
    },
    {
      name: 'La Bóveda', theme: 'boveda', game: 'monedas', w: 2600, h: 1700,
      circles: [[1300, 850, 120]],
      rects: [[500, 400, 260, 60], [1840, 400, 260, 60], [500, 1240, 260, 60], [1840, 1240, 260, 60]],
    },
  ];

  // Catmull-Rom centrípeta
  function crPoint(p0, p1, p2, p3, t) {
    const d = (a, b) => Math.max(1e-6, Math.pow(Math.hypot(b[0] - a[0], b[1] - a[1]), 0.5));
    const t0 = 0, t1 = t0 + d(p0, p1), t2 = t1 + d(p1, p2), t3 = t2 + d(p2, p3);
    const tt = t1 + (t2 - t1) * t;
    const lerp = (a, b, ta, tb) => [
      ((tb - tt) / (tb - ta)) * a[0] + ((tt - ta) / (tb - ta)) * b[0],
      ((tb - tt) / (tb - ta)) * a[1] + ((tt - ta) / (tb - ta)) * b[1],
    ];
    const A1 = lerp(p0, p1, t0, t1), A2 = lerp(p1, p2, t1, t2), A3 = lerp(p2, p3, t2, t3);
    const B1 = lerp(A1, A2, t0, t2), B2 = lerp(A2, A3, t1, t3);
    return lerp(B1, B2, t1, t2);
  }

  function resample(pts, spacing) {
    const n = pts.length;
    const cum = [0];
    for (let i = 1; i <= n; i++) {
      const a = pts[i - 1], b = pts[i % n];
      cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    const L = cum[n];
    const N = Math.max(8, Math.round(L / spacing));
    const out = [];
    let j = 0;
    for (let k = 0; k < N; k++) {
      const s = (k / N) * L;
      while (cum[j + 1] < s) j++;
      const a = pts[j], b = pts[(j + 1) % n];
      const t = (s - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j]);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
    return out;
  }

  function buildTrack(def) {
    const P = def.points, n = P.length;
    let dense = [];
    for (let i = 0; i < n; i++) {
      const p0 = P[(i - 1 + n) % n], p1 = P[i], p2 = P[(i + 1) % n], p3 = P[(i + 2) % n];
      for (let k = 0; k < 40; k++) dense.push(crPoint(p0, p1, p2, p3, k / 40));
    }
    let pts = resample(dense, STEP);
    // Suavizado para curvas más amplias
    for (let it = 0; it < 80; it++) {
      const m = pts.length;
      pts = pts.map((p, i) => {
        const a = pts[(i - 1 + m) % m], b = pts[(i + 1) % m];
        return [(a[0] + 2 * p[0] + b[0]) / 4, (a[1] + 2 * p[1] + b[1]) / 4];
      });
    }
    pts = resample(pts, STEP);
    const N = pts.length;
    const xs = new Float32Array(N), ys = new Float32Array(N), tx = new Float32Array(N), ty = new Float32Array(N);
    const cum = new Float32Array(N + 1);
    for (let i = 0; i < N; i++) { xs[i] = pts[i][0]; ys[i] = pts[i][1]; }
    for (let i = 0; i < N; i++) {
      const a = (i - 1 + N) % N, b = (i + 1) % N;
      const dx = xs[b] - xs[a], dy = ys[b] - ys[a], l = Math.hypot(dx, dy) || 1;
      tx[i] = dx / l; ty[i] = dy / l;
      const nx = xs[b] - xs[i], ny = ys[b] - ys[i];
      cum[i + 1] = cum[i] + Math.hypot(nx, ny);
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < N; i++) {
      minX = Math.min(minX, xs[i]); maxX = Math.max(maxX, xs[i]);
      minY = Math.min(minY, ys[i]); maxY = Math.max(maxY, ys[i]);
    }
    // Línea de largada: la que pide la pista, o el tramo más recto
    let startIdx = 0, best = -1;
    if (def.start) {
      let bd = Infinity;
      for (let i = 0; i < N; i++) {
        const d = (xs[i] - def.start[0]) ** 2 + (ys[i] - def.start[1]) ** 2;
        if (d < bd) { bd = d; startIdx = i; }
      }
    } else {
      for (let i = 0; i < N; i++) {
        let straight = 0;
        for (let k = -14; k <= 24; k++) {
          const j = (i + k + N) % N;
          straight += tx[i] * tx[j] + ty[i] * ty[j];
        }
        if (straight > best + 0.5) { best = straight; startIdx = i; }
      }
    }
    const T = {
      kind: 'track', name: def.name, theme: THEMES[def.theme], themeKey: def.theme, trait: def.trait || null,
      N, L: cum[N], cum, xs, ys, tx, ty, startIdx, feats: [],
      bounds: { minX: minX - 700, minY: minY - 700, maxX: maxX + 700, maxY: maxY + 700 },
    };
    buildElev(T, def.elev || []);
    T.feats = buildFeats(T, def.features || []);
    // hasta dónde llega el borde en cada muestra (las plazas son más anchas)
    T.wmax = new Float32Array(N).fill(WALL);
    for (const f of T.feats) {
      if (f.t !== 'zone') continue;
      for (let i = 0; i < N; i++) {
        const d = spanAt(T, T.cum[i], f);
        if (d >= 0) T.wmax[i] = Math.max(T.wmax[i], zoneWall(f, d, -1), zoneWall(f, d, 1));
      }
    }
    return T;
  }

  // Bordes [izquierdo, derecho] en ese punto de la vuelta (lugares y desfiladeros)
  function trackWalls(T, s) {
    let L = WALL, R = WALL;
    for (const f of T.feats || []) {
      if (f.t !== 'zone' && f.t !== 'narrow') continue;
      const d = spanAt(T, s, f);
      if (d < 0) continue;
      if (f.t === 'narrow') { const h = narrowHalf(f, d); L = Math.min(L, h); R = Math.min(R, h); } else { L = zoneWall(f, d, -1); R = zoneWall(f, d, 1); }
    }
    return [L, R];
  }

  // ------------------------------------------------------------- alturas
  // Donde la pista se cruza con sí misma, uno de los dos tramos pasa por
  // arriba en un puente: sube, cruza y vuelve a bajar.
  function buildElev(T, list) {
    const N = T.N, base = T.cum[T.startIdx];
    T.elev = new Float32Array(N);
    T.under = new Uint8Array(N);     // tramo de abajo, con un puente encima
    T.ups = list.map((e) => ({ s0: ((base + e.at * T.L) % T.L + T.L) % T.L, len: e.len, h: e.h || 72 }));
    if (!T.ups.length) return;
    for (let i = 0; i < N; i++) {
      for (const u of T.ups) {
        const d = spanAt(T, T.cum[i], u);
        if (d >= 0) T.elev[i] = Math.max(T.elev[i], u.h * smooth01(Math.min(d, u.len - d) / ELEV_RAMP));
      }
    }
    for (let i = 0; i < N; i++) {
      if (T.elev[i] > 5) continue;
      for (let j = 0; j < N; j++) {
        if (T.elev[j] < ELEV_GAP) continue;
        if ((T.xs[i] - T.xs[j]) ** 2 + (T.ys[i] - T.ys[j]) ** 2 < (WALL * 2) ** 2) { T.under[i] = 1; break; }
      }
    }
  }
  // Altura de la pista en ese punto de la vuelta
  function elevAt(T, s) {
    if (!T.ups || !T.ups.length) return 0;
    let e = 0;
    for (const u of T.ups) {
      const d = spanAt(T, s, u);
      if (d >= 0) e = Math.max(e, u.h * smooth01(Math.min(d, u.len - d) / ELEV_RAMP));
    }
    return e;
  }

  // ------------------------------------------------------------- obstáculos
  // `at` es la fracción de vuelta contada DESDE LA LARGADA, así que una pista
  // siempre tiene sus obstáculos donde el que la diseñó los puso.
  function buildFeats(T, list) {
    const base = T.cum[T.startIdx];
    const wrap = (s) => ((s % T.L) + T.L) % T.L;
    const out = [];
    for (const f of list) {
      const s0 = wrap(base + f.at * T.L);
      if (f.t === 'hole') {
        const p = pointAt(T, s0), lat = f.lat || 0;
        const k = T.theme.hole || 'barro', H = HOLES[k];
        out.push({ t: 'hole', k, s: s0, lat, r: f.r || 64, x: p.x + p.nx * lat, y: p.y + p.ny * lat, fall: H.fall, splash: H.splash });
      } else if (f.t === 'water') {
        const len = f.len || 240, k = JUMPS[f.k] ? f.k : 'rio', J = JUMPS[k];
        out.push({
          t: 'water', k, s0, len, fall: J.fall, splash: J.splash,
          // las rampas no ocupan toda la calle: [centro, medio ancho]. Por donde
          // no hay rampa, la calle termina en el cauce.
          ramps: (f.ramps || [[0, ROAD + 8]]).map(([lat, hw]) => ({ lat, hw })),
          // salto en diagonal: del otro lado sólo queda firme una parte (pad); el
          // resto sigue siendo agua un rato, así que hay que saltar cruzado
          pad: f.pad ? { lat: f.pad[0], hw: f.pad[1], s0: wrap(s0 + len), len: PAD_LEN } : null,
          ramp: { t: 'ramp', s0: wrap(s0 - RAMP_LEN), len: RAMP_LEN },
          land: { t: 'land', s0: wrap(s0 + len), len: LAND_LEN },
          band: makeBand(T, s0 + len / 2, len / 2, k),
        });
      } else if (f.t === 'bridge') {
        const len = f.len || 420, k = GAPS[f.k] ? f.k : 'canon', G = GAPS[k];
        out.push({
          t: 'bridge', k, s0, len, w: f.w || 72, fall: G.fall, splash: G.splash,
          band: makeBand(T, s0 + len / 2, len / 2 - BRIDGE_FUNNEL, k),
        });
      } else if (f.t === 'slalom') {
        // se corta media calle de un lado y, más adelante, del otro: hay que zigzaguear
        const k = BLOCKS[f.k] ? f.k : 'obra', B = BLOCKS[k];
        const n = Math.max(2, f.n || 3), reach = f.reach || 0;
        const sp = f.gap || SLALOM_GAP;
        let side = f.first || -1;
        for (let i = 0; i < n; i++) {
          out.push({
            t: 'block', k, s0: wrap(s0 + i * sp), len: B.len, side, i,
            la: side < 0 ? -1e4 : -reach, lb: side < 0 ? reach : 1e4,
          });
          side = -side;
        }
      } else if (f.t === 'narrow') {
        out.push({ t: 'narrow', k: f.k || 'roca', s0, len: f.len || 600, w: f.w || 115 });
      } else if (f.t === 'surface') {
        const k = SURFACES[f.k] ? f.k : 'barro';
        out.push({ t: 'surface', k, s0, len: f.len || 800, grip: SURFACES[k].grip, max: SURFACES[k].max });
      } else if (f.t === 'fork') {
        // off corre la isla para un costado: un camino corto y apretado y otro largo
        out.push({ t: 'fork', k: f.k || 'granero', s0, len: f.len || 400, w: f.w || 72, off: f.off || 0, taper: f.taper || FORK_TAPER });
      } else if (f.t === 'zone') {
        const k = ZONES[f.k] ? f.k : 'tierra', Z = ZONES[k];
        const helado = T.themeKey === 'hielo' || T.themeKey === 'lago';
        const par = (v) => (Array.isArray(v) ? v : [v, v]);
        const road = par(f.road != null ? f.road : Z.road), wall = par(f.wall != null ? f.wall : Z.wall);
        out.push(Object.assign({}, Z, {
          grip: f.grip != null ? f.grip : Z.grip,
          t: 'zone', k, s0, len: f.len || 1200, side: f.side || 1, fall: helado ? 'hielo' : 'agua', splash: 1,
          roadL: road[0], roadR: road[1], wallL: wall[0], wallR: wall[1], taper: f.taper || Z.taper || ZONE_TAPER,
        }));
      } else if (f.t === 'loma') {
        // lomas: a toda velocidad te hacen pegar un saltito (y en el aire no doblás)
        for (let i = 0; i < (f.n || 3); i++) out.push({ t: 'loma', k: f.k || 'tierra', s0: wrap(s0 + i * (f.gap || 250)), len: 70 });
      } else if (f.t === 'tren') {
        // paso a nivel: el tren cruza de costado a costado cada "every" segundos
        out.push({ t: 'tren', s0, len: 64, every: f.every || 15, off: f.off || 8, dir: f.dir || 1, cruce: 4.2, largo: 1000, ancho: 1450 });
      } else if (f.t === 'pistones') {
        // pistones que suben y bajan del piso, de un lado y del otro, desfasados
        const n = f.n || 3, sp = f.gap || 520;
        let side = f.first || -1;
        for (let i = 0; i < n; i++) {
          out.push({ t: 'piston', s0: wrap(s0 + i * sp), len: 64, side, i, la: side < 0 ? -1e4 : 0, lb: side < 0 ? 0 : 1e4, period: f.period || 3.4, ph: i * 0.5 });
          side = -side;
        }
      } else if (f.t === 'peaje') {
        // cabinas fijas que parten la calle en 4 carriles, y una barrera en cada uno
        for (const [a, b] of [[-1e4, -162], [-88, -72], [-8, 8], [72, 88], [162, 1e4]]) {
          out.push({ t: 'block', k: 'cabina', s0, len: 110, side: 0, la: a, lb: b });
        }
        [[-162, -88], [-72, -8], [8, 72], [88, 162]].forEach(([a, b], i) => {
          out.push({ t: 'barrera', s0: wrap(s0 + 96), len: 10, la: a, lb: b, i, period: f.period || 4.2, ph: [0, 0.52, 0.26, 0.78][i] });
        });
      } else if (f.t === 'rodantes') {
        // rocas que caen del barranco y cruzan rodando
        const n = f.n || 3;
        for (let k = 0; k < n; k++) out.push({ t: 'roca', s: wrap(s0 + k * (f.gap || 190)), every: f.every || 4, ph: k * 0.37, r: 44, w: f.w || 140, dir: k % 2 ? -1 : 1 });
      } else if (f.t === 'grua') {
        // autoelevador que va y viene de costado
        out.push({ t: 'grua', s: s0, amp: f.amp || 240, lat0: f.lat || 0, period: f.period || 5, ph: f.ph || 0, r: 40 });
      } else if (f.t === 'hielofino') {
        // hielo que se raja (aviso) y después se abre
        const p = pointAt(T, s0), lat = f.lat || 0;
        out.push({ t: 'hielofino', s: s0, lat, r: f.r || 58, x: p.x + p.nx * lat, y: p.y + p.ny * lat, period: f.period || 6, ph: f.ph || 0 });
      } else if (f.t === 'pad') {
        out.push({ t: 'pad', s0, len: f.len || 70 });   // franja turbo
      } else if (f.t === 'post') {
        const k = POSTS[f.k] ? f.k : 'bolardo', p = pointAt(T, s0), lat = f.lat || 0;
        out.push({ t: 'post', k, s: s0, lat, r: f.r || POSTS[k].r, x: p.x + p.nx * lat, y: p.y + p.ny * lat });
      }
    }
    return out;
  }

  // Cuánto se entró en el lugar: 0 en la puerta, 1 adentro (las puntas se mezclan)
  function zoneK(f, d) { return smooth01(Math.min(d, f.len - d) / (f.taper || ZONE_TAPER)); }
  // sg: -1 el costado izquierdo (lat < 0), 1 el derecho
  function zoneRoad(f, d, sg) { return ROAD + ((sg < 0 ? f.roadL : f.roadR) - ROAD) * zoneK(f, d); }
  function zoneWall(f, d, sg) { return WALL + ((sg < 0 ? f.wallL : f.wallR) - WALL) * zoneK(f, d); }
  // ¿Ese punto está en el mar de una costa? (para no plantar árboles en el agua)
  function seaAt(T, x, y) {
    for (const f of T.feats || []) {
      if (f.t !== 'zone' || !f.open) continue;
      const i0 = pointAt(T, f.s0).seg, n = Math.ceil(f.len / STEP);
      let best = Infinity, bi = -1;
      for (let k = 0; k <= n; k += 2) {
        const i = (i0 + k) % T.N, d = (x - T.xs[i]) ** 2 + (y - T.ys[i]) ** 2;
        if (d < best) { best = d; bi = i; }
      }
      if (bi < 0 || best > (WALL + 520) ** 2) continue;
      const lat = (x - T.xs[bi]) * -T.ty[bi] + (y - T.ys[bi]) * T.tx[bi];
      if (lat * f.side > f.edge - 30) return true;
    }
    return false;
  }

  // El cauce de un río (o un cañón) sigue de largo por el paisaje a los dos
  // lados de la pista, hasta perderse en el horizonte.
  function makeBand(T, sMid, hw, k) {
    const p = pointAt(T, sMid), B = T.bounds;
    const b = { k, x: p.x, y: p.y, ux: p.ux, uy: p.uy, nx: p.nx, ny: p.ny, hw: Math.max(40, hw), ext: [0, 0], ph: (sMid * 0.0137) % TAU };
    for (let side = 0; side < 2; side++) {
      const sg = side ? 1 : -1;
      let a = WALL;
      while (a < 7000) {
        const x = p.x + p.nx * a * sg, y = p.y + p.ny * a * sg;
        if (x < B.minX - 1500 || x > B.maxX + 1500 || y < B.minY - 1500 || y > B.maxY + 1500) break;
        a += 100;
      }
      b.ext[side] = a;
    }
    return b;
  }
  // Lejos de la pista el cauce serpentea y cambia de ancho; pegado a la pista
  // es recto, así coincide con el tramo de la simulación.
  function bandFar(a) { return smooth01((Math.abs(a) - WALL - 60) / 700); }
  function bandShift(b, a) { return bandFar(a) * (80 * Math.sin(a / 650 + b.ph) + 35 * Math.sin(a / 260 + b.ph * 2)); }
  function bandHalf(b, a) { return b.hw * (1 + 0.3 * bandFar(a) * Math.sin(a / 420 + b.ph * 3)); }
  function bandHit(b, x, y, m) {
    const dx = x - b.x, dy = y - b.y;
    const a = dx * b.nx + dy * b.ny;
    if (a < -b.ext[0] - m || a > b.ext[1] + m) return false;
    return Math.abs(dx * b.ux + dy * b.uy - bandShift(b, a)) < bandHalf(b, a) + m;
  }
  // ¿Hay un río o un cañón en ese punto del paisaje? (para no plantar árboles adentro)
  function sceneryAt(T, x, y, m) {
    for (const f of T.feats || []) if (f.band && bandHit(f.band, x, y, m || 0)) return true;
    return seaAt(T, x, y);
  }

  // Ancho del desfiladero: se cierra de a poco al entrar y se abre al salir.
  function narrowHalf(f, d) {
    const t = smooth01(Math.min(d, f.len - d) / NARROW_FUNNEL);
    return WALL + (f.w - WALL) * t;
  }

  // Cuánto llevás recorrido dentro del tramo, o -1 si el punto quedó afuera.
  function spanAt(T, s, f) {
    let d = s - f.s0;
    if (d < 0) d += T.L;
    if (d >= T.L) d -= T.L;
    return d < f.len ? d : -1;
  }
  const smooth01 = (t) => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };
  // La isla de la bifurcación nace y muere en punta para que no te clave de golpe.
  const forkHalf = (f, d) => f.w * smooth01(Math.min(d, f.len - d) / (f.taper || FORK_TAPER));
  // Distancia al centro de un pozo a lo largo de la pista (con la vuelta cerrada)
  function holeGap(T, s, f) {
    let d = s - f.s;
    if (d > T.L / 2) d -= T.L;
    if (d < -T.L / 2) d += T.L;
    return d;
  }

  // ¿Ese punto de la pista es peligroso? Sirve para no tirar cajas al agua.
  // ------------------------------------------------------------- lo que se mueve
  // Todo depende sólo del tiempo de carrera t, así el servidor y los clientes
  // lo calculan igual sin mandarse nada.
  const ciclo = (t, period, ph) => ((((t / period) + ph) % 1) + 1) % 1;
  // el tren: x es dónde está su centro (de costado), active si está cruzando
  function trenAt(f, t) {
    const ph = ((((t - f.off) % f.every) + f.every) % f.every);
    const k = ph / f.cruce, active = t > 0 && k < 1;
    const warn = t > 0 && (active || ph > f.every - 2.6);
    return { active, warn, x: f.dir * (-f.ancho + 2 * f.ancho * Math.min(1, k)), vx: f.dir * (2 * f.ancho) / f.cruce };
  }
  // pistón: 0 abajo, 1 arriba (sube rápido, se queda, baja)
  function pistonAt(f, t) {
    const u = ciclo(t, f.period, f.ph);
    return u < 0.5 ? smooth01(Math.min(u, 0.5 - u) / 0.07) : 0;
  }
  // barrera del peaje: 1 cerrada, 0 abierta
  function barreraAt(f, t) {
    const u = ciclo(t, f.period, f.ph);
    return u < 0.32 ? smooth01(Math.min(u, 0.32 - u) / 0.05) : 0;
  }
  // roca rodante: lat dónde está, active si está cruzando la calle
  function rocaAt(f, t) {
    const u = ciclo(t, f.every, f.ph), dur = 0.5;
    if (u >= dur) return { active: false, lat: f.dir * -(f.w + 120) };
    const tot = 2 * (f.w + 120);
    return { active: true, lat: f.dir * (-(f.w + 120) + tot * (u / dur)), v: f.dir * tot / (dur * f.every) };
  }
  // autoelevador: lat dónde está
  function gruaAt(f, t) {
    const a = TAU * (t / f.period + f.ph);
    return { lat: f.lat0 + f.amp * Math.sin(a), v: f.amp * Math.cos(a) * TAU / f.period };
  }
  // hielo fino: 0 firme, 0.5 rajándose (aviso), 1 abierto
  function hieloAt(f, t) {
    if (t <= 0) return 0;
    const u = ciclo(t, f.period, f.ph);
    return u < 0.45 ? 0 : u < 0.78 ? 0.5 : 1;    // 2 segundos rajándose antes de abrirse
  }

  // ¿Ese costado de la calle tiene rampa en ese salto?
  function onRamp(f, lat, m) {
    for (const r of f.ramps) if (Math.abs(lat - r.lat) < r.hw - (m || 0)) return r;
    return null;
  }
  function hazardAt(T, s, lat) {
    // arriba de un puente o abajo de uno: ni cajas ni rescates (no se sabe en qué piso)
    if (T.ups && T.ups.length) {
      if (elevAt(T, s) > 3) return true;
      const i = pointAt(T, s).seg;
      if (T.under[i] || T.under[(i + 1) % T.N]) return true;
    }
    for (const f of T.feats || []) {
      // lo que se mueve: nada de cajas ni rescates en su camino
      if (f.t === 'tren' || f.t === 'piston' || f.t === 'barrera') {
        if (spanAt(T, s, { s0: f.s0 - 90, len: f.len + 180 }) >= 0 && (f.t === 'tren' || (lat > f.la - 50 && lat < f.lb + 50))) return true;
        continue;
      }
      if (f.t === 'roca' || f.t === 'grua') {
        if (Math.abs(holeGap(T, s, f)) < f.r + 90) return true;
        continue;
      }
      if (f.t === 'hole' || f.t === 'post' || f.t === 'hielofino') {
        if (Math.abs(holeGap(T, s, f)) < f.r + 70 && Math.abs(lat - f.lat) < f.r + 70) return true;
        continue;
      }
      if (f.t === 'water') {
        if (spanAt(T, s, f) >= 0 || spanAt(T, s, f.ramp) >= 0 || spanAt(T, s, f.land) >= 0) return true;
        if (f.pad && spanAt(T, s, f.pad) >= 0) return true;
        continue;
      }
      if (f.t === 'loma') {
        if (spanAt(T, s, { s0: f.s0 - 60, len: f.len + 120 }) >= 0) return true;
        continue;
      }
      if (f.t === 'block') {
        if (lat > f.la - 50 && lat < f.lb + 50 && spanAt(T, s, { s0: f.s0 - 70, len: f.len + 140 }) >= 0) return true;
        continue;
      }
      const d = spanAt(T, s, f);
      if (d < 0) continue;
      if (f.t === 'bridge' && Math.abs(lat) > f.w - 34) return true;
      if (f.t === 'fork' && Math.abs(lat - f.off) < f.w + 76) return true;
      if (f.t === 'narrow' && Math.abs(lat) > narrowHalf(f, d) - 40) return true;
      if (f.t === 'zone') {
        if (Math.abs(lat) > zoneWall(f, d, lat < 0 ? -1 : 1) - 40) return true;
        if (f.open && lat * f.side > f.edge - 50) return true;
      }
    }
    return false;
  }

  // Proyecta un punto sobre la pista buscando cerca del segmento "hint".
  function project(T, x, y, hint, range) {
    const N = T.N, R = range || 10;
    let best = Infinity, bi = hint, bt = 0, bpx = 0, bpy = 0;
    for (let k = -R; k <= R; k++) {
      const i = (((hint + k) % N) + N) % N, j = (i + 1) % N;
      const ax = T.xs[i], ay = T.ys[i], dx = T.xs[j] - ax, dy = T.ys[j] - ay;
      const l2 = dx * dx + dy * dy || 1;
      let t = ((x - ax) * dx + (y - ay) * dy) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = ax + dx * t, py = ay + dy * t;
      const d2 = (x - px) * (x - px) + (y - py) * (y - py);
      if (d2 < best) { best = d2; bi = i; bt = t; bpx = px; bpy = py; }
    }
    const j = (bi + 1) % N;
    const dx = T.xs[j] - T.xs[bi], dy = T.ys[j] - T.ys[bi], l = Math.hypot(dx, dy) || 1;
    const ux = dx / l, uy = dy / l;
    // normal derecha (en pantalla, y hacia abajo)
    const nx = -uy, ny = ux;
    const lat = (x - bpx) * nx + (y - bpy) * ny;
    return { seg: bi, t: bt, px: bpx, py: bpy, lat, nx, ny, ux, uy, s: T.cum[bi] + bt * l };
  }

  // Búsqueda global (más lenta) para inicializar
  function projectGlobal(T, x, y) {
    let best = Infinity, bi = 0;
    for (let i = 0; i < T.N; i++) {
      const d = (x - T.xs[i]) ** 2 + (y - T.ys[i]) ** 2;
      if (d < best) { best = d; bi = i; }
    }
    return project(T, x, y, bi, 3);
  }

  function pointAt(T, s) {
    s = ((s % T.L) + T.L) % T.L;
    let lo = 0, hi = T.N - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (T.cum[mid] <= s) lo = mid; else hi = mid - 1;
    }
    const i = lo, j = (i + 1) % T.N;
    const segL = T.cum[i + 1] - T.cum[i] || 1;
    const t = (s - T.cum[i]) / segL;
    const x = T.xs[i] + (T.xs[j] - T.xs[i]) * t, y = T.ys[i] + (T.ys[j] - T.ys[i]) * t;
    const dx = T.xs[j] - T.xs[i], dy = T.ys[j] - T.ys[i], l = Math.hypot(dx, dy) || 1;
    return { x, y, ux: dx / l, uy: dy / l, nx: -dy / l, ny: dx / l, seg: i };
  }

  function buildArena(def) {
    return {
      kind: 'arena', name: def.name, theme: THEMES[def.theme], themeKey: def.theme,
      w: def.w, h: def.h, game: def.game || 'battle', goal: def.goal || 0, round: def.round || 0,
      circles: def.circles.map(([x, y, r]) => ({ x, y, r })),
      rects: def.rects.map(([x, y, w, h]) => ({ x, y, w, h })),
      bounds: { minX: -300, minY: -300, maxX: def.w + 300, maxY: def.h + 300 },
    };
  }

  const api = {
    ROAD, CURB, WALL, STEP, RAMP_LEN, RAMP_H, LAND_LEN, PAD_LEN, JUMP_H, FORK_TAPER, BRIDGE_FUNNEL, NARROW_FUNNEL,
    JUMPS, GAPS, HOLES, SURFACES, BLOCKS, ZONES, ZONE_TAPER, POSTS, ELEV_RAMP, ELEV_GAP,
    zoneK, zoneRoad, zoneWall, seaAt, elevAt, trackWalls, onRamp,
    trenAt, pistonAt, barreraAt, rocaAt, gruaAt, hieloAt,
    THEMES, TRACK_DEFS, ARENA_DEFS, buildTrack, buildArena,
    project, projectGlobal, pointAt, spanAt, forkHalf, holeGap, hazardAt, smooth01,
    narrowHalf, bandShift, bandHalf, bandHit, sceneryAt,
  };
  root.Tracks = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
