// PLACEHOLDER (to be replaced by the forest map author): abandoned base in nature.
import { MapBuilder, MapDef } from './types';
const B = new MapBuilder();
B.perimeter(30, 4, 'rock');
B.both(-12, -10, 8, 5, 3, 'bunker'); B.box(0, 0, 3, 3, 2, 'rock'); B.both(14, -6, 0.6, 0.6, 6, 'trunk'); B.both(-4, -16, 3.2, 0.6, 1.1, 'sandbag');
export const forest: MapDef = {
  id: 'forest', name: 'Pinewood Outpost', nameAr: 'القاعدة المهجورة', descAr: 'غابة وصخور ومبانٍ قديمة وطرق ترابية',
  half: 30, boxes: B.boxes, ground: 'grass',
  spawns: [[-10, -6, -2, 2, 6, 10].map((x) => [x, -27] as [number, number]), [-10, -6, -2, 2, 6, 10].map((x) => [x, 27] as [number, number])],
  theme: { skyTop: 0x5b86b5, skyHorizon: 0xcfd9d6, skyGround: 0x5f6b55, fog: 0xb9c7c0, fogNear: 30, fogFar: 120, sunDir: [-0.3, 0.75, 0.55], sunColor: 0xfff1d6, sunIntensity: 2.3, hemiSky: 0xd8e6ee, hemiGround: 0x4b5a3a, hemiIntensity: 1.2, exposure: 1.0 },
  minimap: { bg: 'rgba(30,45,30,.85)', solid: '#a9b39a', low: '#6a7a5a' },
};
