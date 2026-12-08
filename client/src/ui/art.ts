// 2D vector art: the logo wordmark (same glyphs as the 3D intro), map card illustrations, weapon icons.
import { GLYPHS } from './glyphs';
import type { MapDef } from '../../../shared/maps';

const hex = (n: number) => '#' + (n >>> 0).toString(16).padStart(6, '0').slice(-6);
function mix(a: number, b: number, t: number) {
  const r = ((a >> 16) & 255) * (1 - t) + ((b >> 16) & 255) * t, g = ((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t, bl = (a & 255) * (1 - t) + (b & 255) * t;
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
}

let uid = 0;
function glyphPath(ch: string, ox: number, s: number) {
  const g = GLYPHS[ch];
  const poly = (pts: [number, number][]) => 'M' + pts.map(([x, y]) => `${(ox + x * s).toFixed(2)} ${((1 - y) * s).toFixed(2)}`).join('L') + 'Z';
  return poly(g.outer) + (g.holes ?? []).map(poly).join('');
}

/** Inline SVG wordmark "ARENA 6v6". */
export function logoSvg(cls = 'logo') {
  const s = 40; let x = 0; let a = '', b = '';
  for (const c of 'ARENA') { a += glyphPath(c, x, s); x += (GLYPHS[c].w + 0.1) * s; }
  x += 0.32 * s;
  for (const c of '6v6') { b += glyphPath(c, x, s); x += (GLYPHS[c].w + 0.08) * s; }
  const w = x - 0.08 * s, u = 'lg' + (++uid);
  return `<svg class="${cls}" viewBox="-2 -2 ${w + 4} ${s + 10}" role="img" aria-label="ARENA 6v6" dir="ltr">
  <defs><linearGradient id="${u}S" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f7fb"/><stop offset=".55" stop-color="#aab4c0"/><stop offset="1" stop-color="#6c7682"/></linearGradient>
  <linearGradient id="${u}A" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd38a"/><stop offset=".6" stop-color="#ffb347"/><stop offset="1" stop-color="#e07a12"/></linearGradient></defs>
  <path d="${a}" fill="url(#${u}S)" fill-rule="evenodd"/><path d="${b}" fill="url(#${u}A)" fill-rule="evenodd"/>
  <rect x="0" y="${s + 5}" width="${w}" height="2" fill="url(#${u}A)" opacity=".7"/></svg>`;
}

/** Emblem mark (hexagon + chevrons) for small places. */
export function emblemSvg(cls = 'emblem', mark = true) {
  const pts = (r: number) => Array.from({ length: 6 }, (_, i) => { const a = Math.PI / 6 + i * Math.PI / 3; return `${(50 + Math.cos(a) * r).toFixed(1)},${(50 + Math.sin(a) * r).toFixed(1)}`; }).join(' ');
  return `<svg class="${cls}" viewBox="0 0 100 100" aria-hidden="true"><polygon points="${pts(46)}" fill="none" stroke="currentColor" stroke-width="3"/>
  <polygon points="${pts(38)}" fill="none" stroke="currentColor" stroke-width="1" opacity=".4"/>
  ${mark ? '<path d="M30 40 L50 28 L70 40 L70 48 L50 36 L30 48Z M30 56 L50 44 L70 56 L70 64 L50 52 L30 64Z" fill="currentColor"/>' : '<polygon points="' + pts(38) + '" fill="currentColor" opacity=".08"/>'}</svg>`;
}

function rand(seed: number) { return () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }; }

/** Procedural illustration of a map from its theme colors. */
export function mapArt(m: MapDef, cls = 'mapart') {
  const t = m.theme, R = rand(m.id.length * 977 + m.id.charCodeAt(0));
  const top = hex(t.skyTop), hor = hex(t.skyHorizon), sun = hex(t.sunColor), fog = hex(t.fog);
  const far = hex(mix(t.fog, t.hemiGround, 0.45)), mid = hex(mix(t.skyGround, 0x000000, 0.45)), near = hex(mix(t.skyGround, 0x000000, 0.72));
  const sx = 70 + R() * 180, sy = 46 + R() * 20;
  let farL = '', midL = '', nearL = '';
  if (m.id === 'desert') {
    farL = `<path d="M0 120 Q40 104 80 114 T170 108 T260 112 T320 104 V180 H0Z" fill="${far}"/>`;
    midL = `<path d="M0 132 Q60 118 120 130 T240 124 T320 130 V180 H0Z" fill="${mid}"/>`
      + `<rect x="196" y="98" width="38" height="30" fill="${mid}"/><rect x="230" y="108" width="26" height="20" fill="${mid}"/><path d="M204 98 a11 11 0 0 1 22 0Z" fill="${mid}"/><rect x="246" y="84" width="6" height="26" fill="${mid}"/><path d="M243 84 h12 l-6 -8z" fill="${mid}"/>`
      + `<rect x="58" y="110" width="30" height="20" fill="${mid}"/><rect x="62" y="104" width="10" height="6" fill="${mid}"/>`;
    nearL = `<path d="M0 152 Q80 136 160 150 T320 146 V180 H0Z" fill="${near}"/><path d="M28 150 l10 -16 l3 8 l6 -4 l-2 12z" fill="${near}"/>`;
  } else if (m.id === 'industrial') {
    farL = `<path d="M0 118 H30 V96 H52 V108 H80 V90 L96 82 V118 H140 V100 H180 V118 H320 V180 H0Z" fill="${far}"/><rect x="150" y="54" width="6" height="64" fill="${far}"/><rect x="163" y="64" width="5" height="54" fill="${far}"/>`;
    midL = `<path d="M196 130 V72 h4 v-6 h52 v6 h4 V78 h-56" fill="none" stroke="${mid}" stroke-width="4"/><rect x="236" y="70" width="4" height="62" fill="${mid}"/>`
      + `<rect x="20" y="112" width="58" height="20" fill="${mid}"/><rect x="26" y="96" width="46" height="16" fill="${mid}"/><rect x="92" y="104" width="70" height="28" fill="${mid}"/><path d="M92 104 L127 90 L162 104Z" fill="${mid}"/>`
      + `<rect x="250" y="114" width="70" height="18" fill="${mid}"/>`;
    nearL = `<rect x="0" y="140" width="320" height="40" fill="${near}"/><rect x="186" y="124" width="54" height="18" fill="${near}"/><rect x="196" y="110" width="40" height="14" fill="${near}"/>`
      + Array.from({ length: 5 }, (_, i) => `<rect x="${189 + i * 10}" y="126" width="2" height="14" fill="${mid}" opacity=".5"/>`).join('');
  } else {
    farL = `<path d="M0 116 L40 92 L80 108 L130 84 L180 104 L240 88 L320 110 V180 H0Z" fill="${far}"/>`;
    const tree = (x: number, y: number, h: number, c: string) => `<path d="M${x} ${y - h} L${x + h * 0.28} ${y - h * 0.45} H${x + h * 0.16} L${x + h * 0.34} ${y} H${x - h * 0.34} L${x - h * 0.16} ${y - h * 0.45} H${x - h * 0.28}Z" fill="${c}"/>`;
    for (let i = 0; i < 16; i++) midL += tree(i * 21 + R() * 10, 132, 28 + R() * 22, mid);
    midL += `<rect x="226" y="86" width="5" height="46" fill="${mid}"/><rect x="244" y="86" width="5" height="46" fill="${mid}"/><rect x="221" y="76" width="34" height="12" fill="${mid}"/><path d="M219 76 L238 64 L257 76Z" fill="${mid}"/>`;
    nearL = `<path d="M0 150 Q70 140 140 150 T320 146 V180 H0Z" fill="${near}"/>` + tree(20, 160, 70, near) + tree(300, 162, 64, near) + `<path d="M120 152 q14 -16 32 -4 q8 -2 12 6z" fill="${near}"/>`;
  }
  const id = 'm' + m.id + (++uid);
  return `<svg class="${cls}" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs><linearGradient id="${id}s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset=".75" stop-color="${hor}"/></linearGradient>
  <radialGradient id="${id}g" cx="${sx / 320}" cy="${sy / 180}" r=".45"><stop offset="0" stop-color="${sun}" stop-opacity=".95"/><stop offset=".12" stop-color="${sun}" stop-opacity=".5"/><stop offset="1" stop-color="${sun}" stop-opacity="0"/></radialGradient>
  <linearGradient id="${id}f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${fog}" stop-opacity="0"/><stop offset="1" stop-color="${fog}" stop-opacity=".55"/></linearGradient>
  <linearGradient id="${id}v" x1="0" y1="0" x2="0" y2="1"><stop offset=".5" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#05070b" stop-opacity=".85"/></linearGradient></defs>
  <rect width="320" height="180" fill="url(#${id}s)"/><rect width="320" height="180" fill="url(#${id}g)"/>
  <circle cx="${sx}" cy="${sy}" r="7" fill="${sun}"/>
  ${farL}<rect y="80" width="320" height="60" fill="url(#${id}f)"/>${midL}${nearL}
  <rect width="320" height="180" fill="url(#${id}v)"/></svg>`;
}

const WICONS: Record<string, string> = {
  ar: 'M6 15h16l5-3h38l3-3h10l2 3h18v3h16v4H98v3H76l-3 2h-6l2 11h-8l-3-11h-8l-1 7h-7l1-7H30l-8 6H10l3-8H6z',
  smg: 'M18 14h44l3-3h8l2 3h16v5H72l-3 3h-3l2 13h-7l-3-13h-8l-2 9h-7l2-9H26l-6 5h-6l3-7h-3z',
  sniper: 'M2 17h12l5-2h26v-4h4V8h22v3h4v4h6l2 2h35v3H83v3H58l-3 2h-4l-1 7h-7l1-7H32l-11 8H10l6-9H2z',
  shotgun: 'M4 16h16l6-3h36l2 2h52v4H64v2h30v4H62l-2-1H40l-2 8h-8l1-8H26l-10 7H7l5-9H4z',
  pistol: 'M34 12h50l3 3v5H58l-2 2h-6l-6 15h-9l5-16h-6z',
};
/** Original side-view weapon silhouette, viewBox 0 0 120 40. */
export const weaponIcon = (id: string, cls = 'wic') => `<svg class="${cls}" viewBox="0 0 120 40" aria-hidden="true"><path d="${WICONS[id] ?? WICONS.ar}"/></svg>`;
