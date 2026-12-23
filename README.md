# Asfalto Salvaje

Juego de carreras de eliminación online **en 3D** (cámara aérea en perspectiva, con Three.js),
para **1 a 8 jugadores**.
**Cada jugador ve la carrera en su propia pantalla** (celular o compu) y juega desde ahí,
así que se puede jugar cada uno desde su casa. No hay que instalar nada: es una página web.

## Cómo se juega

1. Uno entra a la página, pone su nombre y toca **CREAR SALA**.
2. Comparte el link (botón **Invitar**) o el código de 4 letras. Los demás entran y tocan **UNIRME**.
3. El que creó la sala es el anfitrión 👑: elige el modo, suma bots si quiere y toca **¡EMPEZAR!**

Opcional: en una tele o proyector se puede abrir la página y elegir
**"Usar esta pantalla como TV"** para que todos miren la carrera en grande.

**Controles**

Como cada uno juega desde su propia pantalla, **cada jugador usa su propio teclado**
(o la pantalla táctil de su celular).

- Celular: botones **◀ ▶** para doblar (los dos juntos frenan), botón redondo grande para el
  power-up y el violeta de arriba para el anti-poder. Conviene ponerlo **horizontal**.
- Compu: **← →** o **A D** para doblar, **↓ / S** frenar, **↑ / W / espacio** power-up,
  **E** anti-poder.
- **El volante es progresivo:** un toque corto apenas corrige y el auto va firme. Cuanto más
  mantenés el botón, más dobla; si lo seguís manteniendo (más de un tercio de segundo) la cola
  se suelta de a poco y el auto derrapa. Al soltar, el derrape se va despacio, así que da
  tiempo a contravolantear.
- Cada uno puede cambiar sus teclas en **⌨️ Mis teclas** (en el inicio o en el lobby). La elección
  queda guardada en esa compu, así que no afecta a los demás jugadores.
- Para irte en medio de la carrera está el botón **🚪** en la esquina: hay que tocarlo dos veces.

**Modos**

| Modo | Cómo funciona |
| --- | --- |
| 🏁 Eliminación | La cámara sigue al que va primero y hay un **círculo** alrededor: el que se queda afuera queda eliminado. Con power-ups. |
| 🏎️ Carrera Pura | Igual, pero sin power-ups. |
| 💣 Batalla | Arena cerrada, 3 vidas por auto. El último en pie gana. |

El círculo es más grande que lo que entra en la pantalla. Cuando los autos se separan, la cámara
se aleja hasta mostrarlo entero, y cuando van todos juntos se vuelve a acercar. Si igual no te ves,
aparece una **flecha de tu color** en el borde que dice para dónde quedaste y cuánto te falta para
quedar afuera.

## Minijuegos y torneo

Además de las carreras y la batalla hay ocho minijuegos. Se pueden elegir sueltos en el lobby o
jugar el **🏆 Torneo**, donde cada ronda es otra cosa (carreras, batalla y minijuegos mezclados, sin
repetir el mismo dos veces seguidas). Los puntos se suman igual que siempre y gana la copa el
primero que llega al objetivo.

| Juego | Cómo se juega | Puntos |
| --- | --- | --- |
| ⚽ Fútbol | Dos equipos (naranja y celeste) y una pelota gigante. 75 segundos. La cámara muestra la cancha entera. | El equipo ganador 2 cada uno, empate 1, y el goleador 1 más |
| 🥋 Sumo | Empujá a los demás afuera de una plataforma redonda que flota sobre un volcán. Se empieza a desmoronar a los 3 segundos, los choques empujan más fuerte, y por las grietas salen chorros de vapor que tiran para afuera a los que estén encima: avisan antes con un círculo rojo que se va llenando, y cada vez salen más seguido. La cámara muestra la plataforma entera y se acerca a medida que se achica. Salen turbo, onda y escudo (el escudo también aguanta un chorro). | El último en pie, como en la carrera |
| 🧨 Papa Caliente | Uno tiene la bomba y se la pasa chocando a otro. Cuando explota, el que la tiene queda afuera. Con la bomba se anda un poco más rápido. La bomba hace tic-tac, cada vez más rápido y más agudo, y late con cada tic hasta que explota. El patio es chico y se ve entero. | El último en pie |
| 🎨 Pintura | Cada auto pinta el piso con su color. 60 segundos. Una barra arriba muestra cuánto pintó cada uno. | Por cantidad de baldosas |
| 👑 La Corona | Sumás un punto por segundo mientras tenés la corona. Chocá al que la tiene para robársela; si le pega un misil, se le cae. Con la corona se anda un poco más lento. 60 segundos. El castillo es chico (cuesta escaparse) y se ve entero. | Por segundos con la corona |
| 🛟 Refugios | Pasa en La Caldera, el fondo de un volcán (un mapa chico que se ve casi entero). Cada tanda suben de 1 a 3 plataformas de piedra, lejos de donde están los autos, y arranca una cuenta; mientras corre, las grietas del piso brillan y humean cada vez más y en los últimos 3 segundos tiembla todo. Cuando llega a cero revienta el volcán: la lava tapa el piso, el que no está arriba de una plataforma se derrite, y los que llegaron tienen que aguantar arriba 5 segundos: el primer segundo una baranda los sostiene para acomodarse, y después la plataforma se va desarmando por los bordes (se achica hasta el 72%), los choques empujan más fuerte y el que se cae o lo tiran se derrite. Como los autos aceleran solos, con lava frenar te clava en el lugar; algunos bots van a tirar al que comparte la plataforma con ellos. Después la lava baja y empieza otra tanda. La cuenta arranca en 8 segundos y baja 0,7 por tanda hasta 2,4, y las plataformas también se achican. Se vale empujar para sacar a otro. Si no llega nadie, el volcán solo amaga. | El último en pie |

## Obstáculos de la calle

Las pistas no son sólo asfalto con curvas: cada obstáculo es parte del lugar y está ahí por algo.
Un río no corta la calle y listo: cruza todo el mapa, y la ruta lo pasa por puentes en otras partes
de la vuelta. La rampa es el pedazo que quedó del puente que se cayó.

| Obstáculo | Cómo funciona |
| --- | --- |
| ↗️ Salto en diagonal | En algunos saltos, del otro lado sólo queda piso firme en una parte (marcada con amarillo) y al costado sigue el agua: hay que salir de la rampa cruzado. Unas flechas pintadas antes avisan para dónde. |
| 〰️ Lomas | Huellas de tierra, lomos de burro en los pueblos y montículos de nieve: a toda velocidad te hacen pegar un saltito y en el aire no doblás. |
| 🌊 Cauce con rampa | Un río, un barranco, un río de lava, una grieta en el hielo o un canal. La rampa (lo que quedó del puente, un montículo de tierra, una chapa) te manda por el aire. **Las rampas no ocupan toda la calle**: a veces queda sólo la mitad del puente, a veces hay dos chapas a los costados o un montículo angosto en el medio; por donde no hay rampa (marcado con rayas amarillas y negras) la calle se corta y te caés. Hay que acomodarse antes. Hay que llegar **rápido**: si venís arrastrándote o cruzaste por el pasto, te quedás corto y te caés. En el aire no chocás con nadie ni te alcanzan minas ni aceite. |
| 🌉 Puente angosto | Sobre un cañón, un abismo o el mar helado. Las barandas se cierran en embudo al entrar, pero arriba del puente no hay nada: si te salís, te caés. |
| 🔀 Bifurcación | La calle se abre alrededor de algo: un granero, una meseta, una manzana de edificios, una fundición, un bosquecito. Los carriles se vuelven a juntar solos más adelante. |
| 🚧 Calle cortada | Media calle tapada de un lado y, más adelante, del otro: troncos de la tala, un derrumbe, contenedores, vallas de obra, chatarra o bloques de hielo. Hay que zigzaguear. Si le pegás de frente, la punta te desvía hacia el lado libre. |
| 🪨 Desfiladero | Las paredes (rocas o edificios) se cierran y la calle queda angosta: todos apretados. |
| 🟫 Otro piso | Barro y arena (agarran menos y frenan), hielo y aceite (patinan), nieve (en el lago congelado agarra **más** que el hielo). |
| 🕳️ Pozo | Si caés adentro, se terminó la ronda para vos. Depende del lugar: barro, arenas movedizas, agujeros en el hielo, una obra o lava. |

**Lugares:** la ruta no es siempre ruta. En cada pista pasa por otros lugares, y cambian el
piso, el ancho, los bordes y lo que hay alrededor:

| Lugar | Cómo es |
| --- | --- |
| 🌲 Camino de tierra | Más angosto, entre alambrados de madera y el monte pegado. La tierra agarra y anda un poco menos. |
| 🏘️ Pueblo | Calle de adoquines con veredas, faroles y casas a los dos lados. Las veredas son lentas. |
| 🏭 Patio de fábrica o puerto | Hormigón de lado a lado, todo manejable, entre pilas de contenedores. |
| 🚇 Túnel | Paredes pegadas, vigas en el techo y luces. No hay dónde abrirse. |
| 🌊 Costa | De un lado no hay pared: está el mar. Si te pasás de la arena, te caés al agua. |
| ⛲ Plaza | La calle se abre de golpe y queda una rotonda: una isla grande en el medio (una fuente, un ojo de agua, una manzana) y se puede pasar por cualquiera de los dos lados. |
| ⬜ Explanada | Un patio enorme sin carriles: el patio de carga del puerto o el lago abierto. Cada uno elige su línea entre lo que hay suelto (pilas de contenedores, bloques de hielo, agujeros). |

**Formas:** las pistas no son sólo una cinta con curvas.

- **Cruces a distinto nivel:** Valle Verde es un 8 y Neón Nocturno tiene un rulo de autopista: la
  pista pasa dos veces por el mismo lugar, una por abajo y otra por un puente. Los de arriba y los
  de abajo no se chocan, ni les llegan las minas, el aceite o la onda del otro piso.
- **Horquillas:** Infierno Oxidado baja el volcán en serpentina, con cuatro tramos paralelos unidos
  por curvas de 180°.
- **Desvíos:** en la fundición de Infierno la calle se abre para un solo lado y queda un camino
  angosto por afuera, entre contenedores, y otro ancho por adentro.
- **Ensanches y angostamientos:** plazas y explanadas anchísimas, desfiladeros y túneles apretados.

**Lo que se mueve:** cada pista tiene algo vivo, que se mueve siempre igual (depende del reloj de la carrera), así que se puede aprender el ritmo:

| Pista | Qué se mueve |
| --- | --- |
| Valle Verde | 🚂 Un **tren** cruza el paso a nivel del camino de tierra cada 15 segundos. Las barreras bajan y las luces titilan antes. Si te agarra, te revolea. |
| Duna Roja | 🪨 **Rocas** que se desprenden y cruzan rodando el desfiladero. Si te pegan, trompo. |
| Puerto Helado | 🚜 **Autoelevadores** que van y vienen por la explanada de carga. |
| Neón Nocturno | 🚧 Un **peaje**: cuatro carriles entre cabinas, cada uno con una barrera que sube y baja a su ritmo. Hay que meterse por el que esté abierto. |
| Infierno Oxidado | ⚙️ **Pistones** de la prensa que suben y bajan del piso, de un lado y del otro. |
| Lago Congelado | 🧊 **Hielo fino** que se raja (titila) y después se abre: si estás arriba, te hundís. |
| Cumbre Nevada | 🚂 El **tren de montaña** en la aldea de abajo y 🪨 un **alud de piedras** en la serpentina. |
| Gran Ciudad | 🚧 El **peaje** antes de la avenida larga. |
| Gran Cañón | 🪨 **Rocas** que ruedan por el cañón. |

**Las pistas**

**Lo propio de cada pista:** además de su forma, cada una tiene algo que cambia cómo se maneja.
Se anuncia al empezar la ronda.

| Pista | Particularidad |
| --- | --- |
| Valle Verde | 🌧️ **Lluvia:** llovizna toda la carrera, y cada 18 s un aguacero de 7 s en el que la calle agarra un 30 % menos y el pasto es barro. |
| Duna Roja | 🌬️ **Viento:** sopla toda la carrera, girando despacio, y cada 9 s una ráfaga fuerte de 3 s. Una flecha muestra para dónde y cuánto empuja. |
| Puerto Helado | ❄️ **Escarcha:** la calle arranca un poco congelada y en 35 s es todo hielo. |
| Neón Nocturno | ⚡ **Franjas turbo:** flechas de neón pintadas en la calle que te dan un turbo al pasar por arriba. |
| Infierno Oxidado | 🌋 **Erupción:** caen bombas de lava cerca de los autos. Un anillo rojo en el piso avisa dónde y cuándo. |
| Lago Congelado | ⛸️ **Patinaje:** el freno casi no agarra y los choques entre autos empujan el doble. |
| Cumbre Nevada | ❄️ **Escarcha**, como en el puerto. |
| Gran Ciudad | ⚡ **Franjas turbo** en las avenidas y la autopista. |
| Gran Cañón | 🌬️ **Viento** del desierto. |

| Pista | Forma | Qué tiene |
| --- | --- | --- |
| Valle Verde | Un 8 con un puente | El puente viejo se cayó al río; el camino de tierra por el bosque, con troncos de la tala y barro con pozos; el pueblo; el puente sobre la ruta; la plaza con la rotonda de la fuente; el granero. |
| Duna Roja | Curvas y contracurvas | Un barranco seco a la salida, médanos con arenas movedizas, una huella de tierra, un desfiladero, el pueblo y la plaza del oasis con el ojo de agua en el medio, un derrumbe y otro barranco. |
| Puerto Helado | Con una explanada | El hielo de la dársena partido a la salida, un muelle angosto sobre el fiordo, la explanada de carga entre pilas de contenedores, la costa abierta al mar, el dique congelado y agujereado y el pueblo de pescadores. |
| Neón Nocturno | Avenida y rulo de autopista | La avenida pasa por abajo del rulo; el túnel, la autopista elevada, el callejón, obras, la plaza con una manzana en el medio, aceite y el canal con el puente cortado. |
| Infierno Oxidado | Serpentina de horquillas | Lava, pozos de lava, chatarra, un abismo, un túnel de la mina, el desvío de la fundición, otro río de lava, un desfiladero y aceite en la última horquilla. La más brava. |
| Lago Congelado | Con el lago abierto | Una grieta abierta, una isla de pinos, el lago abierto (nevado, con bloques de hielo y agujeros de pesca), bloques de hielo sueltos, la orilla sobre el agua abierta y las cabañas. |

**Los mapas grandes:** más de tres veces más largos que las pistas chicas (unas 45.000 a 49.000 unidades contra 10.000 a 15.000), y son un mapa entero, no sólo una calle:

- **Terreno con relieve:** el piso sube y baja. Hay cerros, mesetas, cañones con paredes y precipicios de verdad al costado de las cornisas. En subida el auto anda un poco más lento y en bajada un poco más rápido.
- **Biomas:** el paisaje cambia a lo largo de la vuelta. Cambian el color del piso, la calle, las paredes, los árboles, el cielo y la luz, y también el agarre: en la nieve se patina más que en el pasto.
- Cada uno tiene su música.

En el lobby, en **Pistas**, el anfitrión elige si se corre en las chicas, en las grandes, en las mega o en todas mezcladas.

**Los mapas mega:** un lugar entero armado primero, con la calle pasando por adentro. La calle va cortada en la ladera (pared de roca de un lado, barranco del otro) y las horquillas quedan escalonadas en la montaña. Como una ronda no alcanza para recorrer toda la vuelta, **cada ronda larga en otro lugar del mapa**.

| Pista | Qué tiene |
| --- | --- |
| Paso del Cóndor | Larga en la calle principal del pueblo del valle (manzanas, calles laterales, la plaza con la iglesia), con autos para los dos lados. Sale por el paso a nivel del tren; en el aserradero, el camión de la tala volcó los troncos: se pasa entre ellos o se rodea por el patio. Cruza el arroyo donde se cayó el puente y sube en horquillas por la cara sur de la montaña, entre camiones que suben despacio y colectivos que bajan de frente, piedras que caen de la ladera, la nieve y un paso entre rocas. Arriba, el campo de nieve abierto del centro de esquí con el telesilla y un alud; el túnel que atraviesa el hombro de la montaña, el puente sobre la quebrada del río, la bajada rápida en escalones (con crestas donde se vuela) con una bola de nieve gigante que baja detrás tuyo, la represa sin baranda con el lago de un lado y el paredón del otro, las curvas del oeste (otra roca rodando), el lecho del arroyo, el campo abierto y el atajo que salta el zanjón antes del pueblo (o la vuelta larga por el galpón). |
| Bahía Alta | De noche. No hay ruta: la vuelta es una sucesión de lugares, y lo que se maneja es el lugar mismo. Se larga en la **playa** (arena, sombrillas, el mar al costado, sin baranda). Sigue por la **feria** (calle angosta entre puestos), la **galería** comercial por adentro (columnas, vidrieras y la fuente en el medio) y el **pasaje de escaleras** del cerro entre las casas (en cada tramo se vuela). Arriba, el parque, el túnel y el mirador. Baja por la **autopista en obra**: el viaducto sin terminar, con dos tramos que faltan y se saltan, y una bobina de cable rodando detrás. Entra a la **playa de contenedores** (pilas, grúas pórtico, el tren) y a la **fábrica pesquera** por adentro (máquinas, prensas, el autoelevador). Cruza el **puente levadizo** y el **muelle** de madera, con agua de los dos lados, y sigue por el cabo del faro y el **barrio de pescadores** (los autos salen de las calles laterales). Sube por la rampa de carga a los **techos** y va de techo en techo saltando los pasillos hasta bajar de nuevo a la playa. |
| Barranca Roja | En el desierto. Larga en el pueblo minero de adobe de la meseta del oeste; cruza la vía del mineral y la llanura abierta con lomas, llega al borde del cañón y baja en zigzag por la pared con rocas enormes rodando detrás. Abajo, la vega verde junto al río: el lecho del río con piedras que ruedan, el arroyo que baja de la pared (se salta, o se rodea por detrás de las rocas) y un derrumbe. Cruza el río por el **puente colgante**, sube colgada de la pared del este y atraviesa un espolón por el túnel. En la meseta del este, la mina a cielo abierto: vagonetas por la ruta, la planta por adentro, los camiones bajando por las terrazas y el que cruza la calle; el campo y la ruta rota entre rocas (o la vuelta). Vuelve al oeste por el **viaducto** que pasa a 300 de altura sobre el cañón, el salar sin carriles, el atajo que salta un barranco (o la vuelta por los cardones) y los camiones de la ruta de frente. |

**Caminos que se dividen:** en los mapas mega la calle se abre alrededor de una isla (un galpón, una manzana, rocas, cardones): el camino del medio es más corto pero tiene algo (un salto, aceite, pozos, troncos); el de afuera es más largo y limpio. **Tránsito:** autos, camiones, colectivos, tranvías y vagonetas que andan por la calle; los que vienen de frente, si los chocás rápido, te revolean. **Bolas:** una roca o una bola de nieve enorme baja rodando detrás tuyo, más rápido que el que va lento. **Otros pisos:** campo abierto, el lecho de un río y por adentro de un galpón.

**Puente levadizo:** cada tanto se levanta (antes titilan las luces rojas de las torres). Levantado, las dos hojas son rampas: el que llega rápido salta el canal; el que llega lento cae al agua.

**Cornisas:** en las pistas grandes hay tramos que van por el borde de un precipicio, sin pared de ningún lado. Si te pasás de largo en una curva o te empujan, te caés al vacío y quedás afuera de la ronda.

| Pista | Biomas y alturas |
| --- | --- |
| Cumbre Nevada | Valle verde al pie, montaña nevada que sube hasta la cumbre (la parte más alta del juego), el lago congelado de la aldea y de vuelta al valle. |
| Gran Ciudad | Centro de neón, zona industrial en una loma (con el viaducto y la terraza en altura), el parque del canal, el puerto con los muelles altos y la autopista. |
| Gran Cañón | Desierto con una meseta alta, tierras quemadas que bajan al fondo del cañón, la subida colgada de la pared, el oasis verde y otra vez el desierto. |

| Pista | Forma | Qué tiene |
| --- | --- | --- |
| Cumbre Nevada | Serpentina de montaña con un rulo | Sale del pueblo, sube en serpentina (tres horquillas) por un camino de tierra con troncos, nieve con pozos y un paso entre piedras con alud; en la cresta, montículos de nieve; la cumbre es una ese entre rocas y la quebrada se cruza por un puente colgante; baja por un túnel y eses congeladas, salta el arroyo helado, pasa la aldea con el tren y vuelve dando un rulo que pasa por arriba de la largada. |
| Gran Ciudad | Esquinas a 90° y autopista | La avenida, el túnel del bajo, una calle en obra, la plaza del centro con una manzana en el medio, aceite, la chicana entre paredones, el peaje, lomos de burro, el canal con el puente cortado, la autopista (con un bache) que cruza la avenida por arriba y el barrio. |
| Gran Cañón | Un 8 enorme | El pueblito de la estación, la huella por las mesetas con lomas, un barranco con dos montículos, médanos con pozos, el puente del cruce, el lago seco sin carriles con rocas sueltas, el cañón que serpentea (con rocas que ruedan y un derrumbe), el oasis y otro barranco antes de volver a cruzar el medio. |

**Saltos:** son físicos. En una rampa el auto sube por ella y sale volando del labio con la velocidad que traía y el ángulo de la rampa. La gravedad es baja, y aterriza cuando toca el piso, no después de un tiempo fijo. Si llegás lento a la rampa, no cruzás. En el aire, con el volante girás el auto y torcés un poco la trayectoria, y con el freno le cortás algo de envión.

**Caídas:** si te tirás por un precipicio y abajo hay otra calle, caés en ella y seguís corriendo. Si abajo no hay calle, el auto cae hasta el suelo y ahí explota.

**Empujones:** sin animaciones: es todo física. Un contacto lento no rebota: se queda apoyado y empuja. Si empujás de costado una punta de otro auto (la cola o la trompa), esas gomas van perdiendo agarre mientras sigas haciendo fuerza, y el auto gira de a poco hasta quedar mirando para atrás. Un toque corto lo cruza un poco y se endereza.

**Rebufo:** si vas pegado atrás de otro auto (hasta ~300 de distancia, mirando para el mismo lado) andás hasta un 12 % más rápido. Se ven rayitas de aire a los costados. La barrera y el humo le salen más
al que va adelante, para defenderse.

El **🪝 gancho** es para remontar: sale casi siempre a los que van últimos y se cuelga del auto
más adelantado que alcance la soga (hasta 1500 px), que te lleva de un tirón hasta donde está.
Si no hay nadie lo bastante adelante, se convierte en un turbo.

**Cajas:** hay pocas a propósito, para que un poder sea un premio: en la pista, una fila de cajas amarillas cada ~2600 y una caja negra cada ~3900. Una caja tarda 7 segundos en volver (la negra, 11).

**Anti-poderes** (cajas negras, repartidas por el mapa): se guardan en una ranura aparte y, al
tirarlos, le pegan a **todos** los demás autos a la vez.

| Anti-poder | Qué les hace |
| --- | --- |
| 🔄 Al revés | Les da vuelta los controles 5 segundos: izquierda dobla a la derecha |
| 🪣 Barrazo | Les tapa el parabrisas de barro 4 segundos (barro opaco: no se ve a través) |
| 🐌 Ahogo | Les ahoga el motor 4 segundos (anda al 60%) |
| 🌫️ Niebla | Durante 5 segundos cada uno ve sólo un círculo chico alrededor de su auto |
| 🪞 Espejo | Durante 6 segundos, si alguno tira un anti-poder, le rebota y le pega a él mismo (el espejo se rompe) |

El 🛡️ escudo los para igual que a un misil. Cada auto muestra **en 3D, arriba del techo**, el
power-up y el anti-poder que tiene guardados, así se ve de quién conviene cuidarse.

**Velocidad y agarre:** el anfitrión elige en el lobby qué tan rápido andan los autos
(🚐 Tranqui · 🚗 Normal · 🏎️ Rápida · 🔥 Demencial) y cuánto agarran las gomas
(🧲 Pegado · 🚗 Normal · 🌀 Derrapón · 🧈 Jabón). El agarre multiplica el del asfalto de cada
pista, así que en **Lago Congelado** con 🧈 Jabón el auto prácticamente patina solo.

**Puntos por ronda:** 1.º 3, 2.º 2, 3.º 1 (con 2 o 3 jugadores se reparten menos puntos).
Gana la copa el primero que llega al objetivo (5, 10 o 15). Si una ronda se alarga,
llega la **muerte súbita**: el círculo (o la arena) se achica.

Se pueden sumar **bots** para completar lugares. En Batalla cada uno ve su propio auto
con un minimapa; en los modos de pista todos ven la misma cámara (la del que va primero).

## Correrlo localmente

```bash
npm install
npm start
# Abrí http://localhost:3000 (o http://IP-DE-TU-COMPU:3000 desde otros dispositivos de tu red)
```

## Publicarlo en Render

El repo incluye `render.yaml`. En Render: **New → Blueprint**, elegí este repositorio
y confirmá. Render instala las dependencias, arranca `node server.js` y expone la URL.

> En el plan gratuito, el servicio se duerme tras 15 minutos sin uso: la primera visita
> puede tardar ~1 minuto en despertar.

## Estructura

- `server.js` — servidor Express + WebSocket: salas, bucle de simulación a 60 Hz e instantáneas a ~30 Hz.
- `game/sim.js` — simulación autoritativa: física, power-ups, bots, reglas y rondas.
  La física es un modelo de bicicleta con fuerzas de neumático: ángulos de deriva por eje,
  transferencia de peso, círculo de fricción e inercia de giro propia, así que el auto
  sobrevira, subvira, se cruza si entrás pasado y se endereza con contravolante. El volante
  crece con el tiempo que mantenés apretado (`STEER_*`) y el derrape le saca agarre a la cola
  de a poco (`DRIFT_*`, `REAR_*`); los bots en cambio doblan en proporción a lo que necesitan.
- `shared/` — pistas y constantes usadas por servidor y clientes (power-ups, anti-poderes,
  velocidades, agarres, radio de la zona y alcance de la onda).
  Los obstáculos de cada pista se declaran en `shared/tracks.js` como `features`, con la fracción
  de vuelta donde empiezan contada desde la largada y un `k` que dice qué son (río, barranco,
  troncos, granero...); `buildTrack` los resuelve a posiciones concretas y tanto la simulación
  como el render usan los mismos números. Los cauces (`band`) siguen de largo por el paisaje
  y el render pone un puente común donde la ruta los cruza en otra parte de la vuelta.
- `public/index.html`, `public/app.js` — cliente: inicio, lobby, interpolación, HUD 2D y controles.
- `public/render3d.js` — render 3D con Three.js: pistas, arenas, autos, power-ups y efectos.
  El servidor sirve Three.js desde `node_modules` en `/vendor/three`, así que hace falta `npm install`.
- `public/sfx.js` — efectos de sonido sintetizados, uno propio por cada power-up y anti-poder, y la música: tres temas propios generados en el momento (tranquilo en el menú, a fondo en carreras y batallas, juguetón en los minijuegos) con bajo, arpegio, melodía y batería. Se apaga aparte de los efectos con el botón 🎵.
