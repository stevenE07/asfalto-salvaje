// Los temas (biomas): colores, agarre y lo que tiene cada lugar.


export const THEMES = {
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
    // (de noche, pero que se vea: colores de ciudad con luz de luna, sin neón chillón)
    ground: '#3a3d52', dots: ['#43465e', '#33364a', '#4b4e66'], runoff: '#4a4c60',
    wallA: '#b8507e', wallB: '#4c9aa8', curbA: '#c75a5a', curbB: '#d8d8dc',
    road: '#3b3e4c', line: 'rgba(240,226,170,0.85)', edge: 'rgba(235,235,240,0.85)',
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
  castillo: {
    ground: '#8a8f7a', dots: ['#949984', '#80856f', '#9ca18b'], runoff: '#8a8f7a',
    wallA: '#c9a227', wallB: '#5a4a6a', road: '#8a8f7a', grip: 1,
  },
};
