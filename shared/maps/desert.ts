// PLACEHOLDER (to be replaced by the desert map author): desert village.
import { MapBuilder, MapDef } from './types';
const B = new MapBuilder();
B.perimeter(30, 4, 'adobe_wall');
B.both(-10, -10, 8, 6, 4, 'adobe'); B.both(10, -12, 6, 6, 3.2, 'adobe'); B.box(0, 0, 6, 6, 5, 'adobe');
B.both(-20, 0, 2, 10, 2, 'adobe_wall'); B.both(4, -20, 1.2, 1.2, 1.2, 'crate');
export const desert: MapDef = {
  id: 'desert', name: 'Dune Village', nameAr: 'القرية الصحراوية', descAr: 'مبانٍ طينية وأزقة وساحات رملية',
  half: 30, boxes: B.boxes, ground: 'sand',
  spawns: [[-10, -6, -2, 2, 6, 10].map((x) => [x, -27] as [number, number]), [-10, -6, -2, 2, 6, 10].map((x) => [x, 27] as [number, number])],
  theme: { skyTop: 0x4f86c6, skyHorizon: 0xf1d9b0, skyGround: 0xc9a77a, fog: 0xe8cfa6, fogNear: 40, fogFar: 150, sunDir: [0.4, 0.7, -0.5], sunColor: 0xffe0b0, sunIntensity: 3.0, hemiSky: 0xffe9c8, hemiGround: 0x9a7650, hemiIntensity: 1.1, exposure: 1.0 },
  minimap: { bg: 'rgba(70,55,35,.85)', solid: '#e6cfa3', low: '#a88b62' },
};
