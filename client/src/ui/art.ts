// 2D vector art: the two-line wordmark (same glyphs as the 3D intro), the map card illustration,
// weapon silhouettes and a small stroke icon set for the menus.
import { GLYPHS, layout, fitSpacing } from './glyphs';
import type { MapDef } from '../../../shared/maps';

const hex = (n: number) => '#' + (n >>> 0).toString(16).padStart(6, '0').slice(-6);
function mix(a: number, b: number, t: number) {
  const r = ((a >> 16) & 255) * (1 - t) + ((b >> 16) & 255) * t, g = ((a >> 8) & 255) * (1 - t) + ((b >> 8) & 255) * t, bl = (a & 255) * (1 - t) + (b & 255) * t;
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
}

let uid = 0;
/** SVG path data for one glyph: left edge at ox, cap top at oy, cap height s (SVG y grows downward). */
function glyphPath(ch: string, ox: number, oy: number, s: number) {
  const g = GLYPHS[ch]; if (!g) return '';
  const poly = (pts: [number, number][]) => 'M' + pts.map(([x, y]) => `${(ox + x * s).toFixed(2)} ${(oy + (1 - y) * s).toFixed(2)}`).join('L') + 'Z';
  return poly(g.outer) + (g.holes ?? []).map(poly).join('');
}

export const LOGO_LINE1 = 'ARENA';
export const LOGO_LINE2 = 'LAST SURVIVOR';
/** second line cap height relative to "ARENA" (also used by the 3D intro) */
export const LOGO_SCALE2 = 0.36;
/** vertical gap between the two lines, in "ARENA" cap heights */
export const LOGO_GAP = 0.2;

/** Inline SVG wordmark: "ARENA" in brushed steel, "LAST SURVIVOR" in amber underneath, justified to the same width. */
export function logoSvg(cls = 'logo') {
  const s = 40, k = LOGO_SCALE2;
  const c1 = [...LOGO_LINE1], c2 = [...LOGO_LINE2];
  const a = layout(c1, 0.1);
  const b = layout(c2, fitSpacing(c2, a.width / k));
  let p1 = '', p2 = '';
  c1.forEach((c, i) => { p1 += glyphPath(c, (a.xs[i] - GLYPHS[c].w / 2) * s, 0, s); });
  const y2 = s * (1 + LOGO_GAP), s2 = s * k;
  c2.forEach((c, i) => { if (GLYPHS[c]) p2 += glyphPath(c, (b.xs[i] - GLYPHS[c].w / 2) * s2, y2, s2); });
  const w = a.width * s, h = y2 + s2, u = 'lg' + (++uid);
  return `<svg class="${cls}" viewBox="-2 -2 ${(w + 4).toFixed(1)} ${(h + 4).toFixed(1)}" role="img" aria-label="ARENA — LAST SURVIVOR" dir="ltr">
  <defs><linearGradient id="${u}S" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f7fb"/><stop offset=".55" stop-color="#aab4c0"/><stop offset="1" stop-color="#6c7682"/></linearGradient>
  <linearGradient id="${u}A" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffd38a"/><stop offset=".6" stop-color="#ffb347"/><stop offset="1" stop-color="#e07a12"/></linearGradient></defs>
  <path d="${p1}" fill="url(#${u}S)" fill-rule="evenodd"/><path d="${p2}" fill="url(#${u}A)" fill-rule="evenodd"/></svg>`;
}

/** Emblem mark (hexagon + chevrons) for small places. */
export function emblemSvg(cls = 'emblem', mark = true) {
  const pts = (r: number) => Array.from({ length: 6 }, (_, i) => { const a = Math.PI / 6 + i * Math.PI / 3; return `${(50 + Math.cos(a) * r).toFixed(1)},${(50 + Math.sin(a) * r).toFixed(1)}`; }).join(' ');
  return `<svg class="${cls}" viewBox="0 0 100 100" aria-hidden="true"><polygon points="${pts(46)}" fill="none" stroke="currentColor" stroke-width="3"/>
  <polygon points="${pts(38)}" fill="none" stroke="currentColor" stroke-width="1" opacity=".4"/>
  ${mark ? '<path d="M30 40 L50 28 L70 40 L70 48 L50 36 L30 48Z M30 56 L50 44 L70 56 L70 64 L50 52 L30 64Z" fill="currentColor"/>' : '<polygon points="' + pts(38) + '" fill="currentColor" opacity=".08"/>'}</svg>`;
}

/**
 * Illustration of a map from its theme colours: the Sarab desert town at dusk (mesas, a water tower,
 * warehouses, the radio tower on its hill, a gas station canopy and low flat-roofed houses).
 * Every map id uses this town (battle royale ships a single map).
 */
export function mapArt(m: MapDef, cls = 'mapart') {
  const t = m.theme;
  const top = hex(mix(t.skyTop, 0x0b1424, 0.35)), hor = hex(t.skyHorizon), sun = hex(t.sunColor), fog = hex(t.fog);
  const haze = hex(mix(t.fog, t.skyHorizon, 0.35)), far = hex(mix(t.fog, t.hemiGround, 0.55));
  const mid = hex(mix(t.skyGround, 0x000000, 0.5)), near = hex(mix(t.skyGround, 0x000000, 0.74)), deep = hex(mix(t.skyGround, 0x000000, 0.86));
  const lit = '#ffcf7a';
  const id = 'm' + m.id + (++uid);
  // radio tower lattice (legs converge from x 255/269 at y 104 to 260.5/263.5 at y 40)
  const lx = (y: number) => 255 + ((104 - y) / 64) * 5.5, rx = (y: number) => 269 - ((104 - y) / 64) * 5.5;
  let brace = '';
  for (let y = 102, i = 0; y > 46; y -= 8, i++) { const y2 = y - 8; brace += i % 2 ? `M${rx(y).toFixed(1)} ${y}L${lx(y2).toFixed(1)} ${y2}` : `M${lx(y).toFixed(1)} ${y}L${rx(y2).toFixed(1)} ${y2}`; }
  const win = (x: number, y: number, w = 3, h = 2.4, o = 0.85) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${lit}" opacity="${o}"/>`;
  return `<svg class="${cls}" viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs><linearGradient id="${id}s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset=".72" stop-color="${hor}"/></linearGradient>
  <radialGradient id="${id}g" cx="${236 / 320}" cy="${70 / 180}" r=".5"><stop offset="0" stop-color="${sun}" stop-opacity=".95"/><stop offset=".14" stop-color="${sun}" stop-opacity=".45"/><stop offset="1" stop-color="${sun}" stop-opacity="0"/></radialGradient>
  <linearGradient id="${id}f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${fog}" stop-opacity="0"/><stop offset="1" stop-color="${fog}" stop-opacity=".6"/></linearGradient>
  <linearGradient id="${id}v" x1="0" y1="0" x2="0" y2="1"><stop offset=".45" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#05070b" stop-opacity=".88"/></linearGradient></defs>
  <rect width="320" height="180" fill="url(#${id}s)"/><rect width="320" height="180" fill="url(#${id}g)"/>
  <circle cx="236" cy="70" r="8" fill="${sun}"/>
  <path d="M0 117 L16 112 L34 113 L44 105 L70 105 L80 112 L118 114 Q150 109 182 113 L204 111 L214 104 L236 104 L244 110 L320 114 V180 H0Z" fill="${haze}"/>
  <rect y="86" width="320" height="50" fill="url(#${id}f)"/>
  <path d="M0 128 Q60 121 120 126 T236 122 T320 126 V180 H0Z" fill="${far}"/>
  <g fill="${mid}">
    <path d="M190 134 Q228 104 262 102 Q294 101 320 112 V180 H190Z"/>
    <path d="M92 134 V110 Q124 95 156 110 V134Z"/><path d="M150 134 V114 L174 103.5 L198 114 V134Z"/>
    <path d="M52 95 h24 v-14 h-24z"/><path d="M49.5 81.5 L64 71 L78.5 81.5Z"/><rect x="49" y="94" width="30" height="2"/>
    <path d="M0 134 Q80 128 160 133 T320 131 V180 H0Z"/>
  </g>
  <g stroke="${mid}" fill="none" stroke-width="1.7"><path d="M55 132 L58.5 96 M73 132 L69.5 96 M56.5 120 L71.5 106 M71.5 120 L56.5 106"/>
    <path d="M255 104 L260.5 40 M269 104 L263.5 40" stroke-width="1.6"/><path d="${brace}" stroke-width=".9"/><path d="M262 40 V29" stroke-width="1.1"/>
    <path d="M266 62 l5 -2 M266 62 l1 5" stroke-width="1.2"/></g>
  <circle cx="262" cy="29" r="5" fill="#ff5a4a" opacity=".3"/><circle cx="262" cy="29" r="1.6" fill="#ff7a5c"/>
  <rect x="120" y="120" width="10" height="14" fill="${lit}" opacity=".5"/>
  <g fill="${near}">
    <path d="M0 152 V141 H5 V138.5 H33 V141 H38 V152Z"/><path d="M36 152 V134 H40 V131.5 H66 V134 H70 V152Z"/>
    <path d="M96 152 V143 H100 V140.5 H130 V143 H134 V152Z"/>
    <path d="M198 136 H252 V139.5 H198Z"/><rect x="204" y="139" width="2.6" height="12"/><rect x="243" y="139" width="2.6" height="12"/>
    <path d="M258 152 V137 H262 V134.5 H292 V137 H296 V152Z"/><path d="M292 152 V142 H296 V140 H320 V152Z"/>
    <path d="M0 150 Q80 145 160 149.5 T320 147.5 V180 H0Z"/>
  </g>
  <g stroke="${near}" fill="none" stroke-linecap="round"><path d="M154 150 Q151.5 138 156 125" stroke-width="2.4"/>
    <path d="M156 125 q-8 -2 -13 4 M156 125 q8 -3 13 3 M156 125 q-4 -6 -11 -6 M156 125 q4 -6 11 -5 M156 125 q1 -6 -2 -10" stroke-width="1.6"/></g>
  ${win(12, 144)}${win(24, 144)}${win(46, 139)}${win(58, 139, 3, 2.4, 0.55)}${win(110, 146)}${win(268, 141)}${win(281, 141, 3, 2.4, 0.6)}${win(302, 145)}
  <rect x="214" y="143" width="20" height="7" fill="${deep}"/><rect x="216" y="144.5" width="16" height="1.6" fill="${lit}" opacity=".6"/>
  <path d="M0 166 Q90 160 170 165 T320 163 V180 H0Z" fill="${deep}"/>
  <rect width="320" height="180" fill="url(#${id}v)"/></svg>`;
}

const WICONS: Record<string, string> = {
  ar: 'M6 15h16l5-3h38l3-3h10l2 3h18v3h16v4H98v3H76l-3 2h-6l2 11h-8l-3-11h-8l-1 7h-7l1-7H30l-8 6H10l3-8H6z',
  smg: 'M18 14h44l3-3h8l2 3h16v5H72l-3 3h-3l2 13h-7l-3-13h-8l-2 9h-7l2-9H26l-6 5h-6l3-7h-3z',
  sniper: 'M2 17h12l5-2h26v-4h4V8h22v3h4v4h6l2 2h35v3H83v3H58l-3 2h-4l-1 7h-7l1-7H32l-11 8H10l6-9H2z',
  shotgun: 'M4 16h16l6-3h36l2 2h52v4H64v2h30v4H62l-2-1H40l-2 8h-8l1-8H26l-10 7H7l5-9H4z',
  pistol: 'M34 12h50l3 3v5H58l-2 2h-6l-6 15h-9l5-16h-6z',
};
/** Original side-view weapon silhouette (muzzle to the right), viewBox 0 0 120 40. */
export const weaponIcon = (id: string, cls = 'wic') => `<svg class="${cls}" viewBox="0 0 120 40" aria-hidden="true" dir="ltr"><path d="${WICONS[id] ?? WICONS.ar}"/></svg>`;

// ------------------------------------------------------------------ icons (24 x 24, stroke = currentColor)
const gearPath = (() => {
  const n = 8, pts: string[] = [];
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2, st = (Math.PI * 2) / n;
    for (const [da, r] of [[0.06, 7.4], [0.16, 9.6], [0.34, 9.6], [0.44, 7.4]] as const) {
      const a = a0 + da * st * 2 - st * 0.25; pts.push(`${(12 + Math.cos(a) * r).toFixed(2)} ${(12 + Math.sin(a) * r).toFixed(2)}`);
    }
  }
  return 'M' + pts.join('L') + 'Z';
})();
const ICONS: Record<string, string> = {
  target: '<circle cx="12" cy="12" r="7"/><path d="M12 2.5v5M12 16.5v5M2.5 12h5M16.5 12h5"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/>',
  users: '<circle cx="9" cy="8" r="3.3"/><path d="M2.8 20c0-3.6 2.7-6.2 6.2-6.2s6.2 2.6 6.2 6.2"/><path d="M15.4 4.9a3.3 3.3 0 0 1 0 6.3M17.2 14.2c2.4.7 4 2.9 4 5.8"/>',
  enter: '<path d="M13.5 4h6v16h-6"/><path d="M3.5 12h11M11 8l4 4-4 4"/>',
  link: '<path d="M10 14l4-4"/><path d="M8.6 11.4l-2.1 2.1a3.6 3.6 0 0 0 5.1 5.1l2.1-2.1"/><path d="M15.4 12.6l2.1-2.1a3.6 3.6 0 0 0-5.1-5.1l-2.1 2.1"/>',
  rifle: '<path d="M2 9.5h3.5l1-1.2h9.2V7.4h1.6v.9H22v2.3h-4.7v1.6h-4.4l-1.2 5.3H9.2l.9-5.3H6.9L3.6 14.5H2z" fill="currentColor" stroke="none"/>',
  book: '<path d="M3.5 5h6a2.5 2.5 0 0 1 2.5 2.5V20a2 2 0 0 0-2-2H3.5z"/><path d="M20.5 5h-6A2.5 2.5 0 0 0 12 7.5V20a2 2 0 0 1 2-2h6.5z"/>',
  gear: `<path d="${gearPath}"/><circle cx="12" cy="12" r="3.2"/>`,
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7.2 8-7.2s8 2.8 8 7.2"/>',
  copy: '<rect x="8.5" y="8.5" width="12" height="12"/><path d="M15.5 8.5V3.5h-12v12h5"/>',
  share: '<circle cx="18" cy="5.5" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="18.5" r="2.6"/><path d="M8.3 10.7l7.4-4M8.3 13.3l7.4 4"/>',
  heart: '<path d="M12 20s-7.8-4.7-7.8-10.2A4.4 4.4 0 0 1 12 7.2a4.4 4.4 0 0 1 7.8 2.6C19.8 15.3 12 20 12 20z"/>',
  crown: '<path d="M4 19.5h16M5 16l-1.3-9.5 5.1 4.2L12 4.5l3.2 6.2 5.1-4.2L19 16z"/>',
  zone: '<circle cx="12" cy="12" r="9.2" stroke-dasharray="2.6 2.2"/><circle cx="12" cy="12" r="4"/><path d="M12 2.8v4M21.2 12h-4M12 21.2v-4M2.8 12h4"/>',
  gem: '<path d="M6.5 4h11l4 5.2L12 20.5 2.5 9.2z"/><path d="M2.5 9.2h19M9 4l3 16.5L15 4"/>',
  shield: '<path d="M12 2.8l8 3v6.1c0 4.6-3.4 8.3-8 9.3-4.6-1-8-4.7-8-9.3V5.8z"/><path d="M12 6.5v10.5"/>',
  medkit: '<rect x="3" y="7" width="18" height="13"/><path d="M9 7V4h6v3M12 10.2v6.6M8.7 13.5h6.6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5.3l3.3 2"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10"/><path d="M8 10.5V7a4 4 0 0 1 8 0v3.5M12 14.3v2.6"/>',
  wifi: '<path d="M2.2 8.8a15 15 0 0 1 19.6 0M5.6 12.4a10 10 0 0 1 12.8 0M9 16a5 5 0 0 1 6 0"/><circle cx="12" cy="19.6" r="1.2" fill="currentColor" stroke="none"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  chev: '<path d="M9 5l7 7-7 7"/>',
  back: '<path d="M20 12H5M11 5l-7 7 7 7"/>',
  mouse: '<rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 3v6.5"/>',
  volume: '<path d="M4 9.5h3.5L12.5 5v14L7.5 14.5H4z"/><path d="M15.8 9a4.2 4.2 0 0 1 0 6M18.6 6.4a8 8 0 0 1 0 11.2"/>',
  keyboard: '<rect x="2" y="6" width="20" height="12"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  touch: '<path d="M9.5 12V4.8a1.6 1.6 0 0 1 3.2 0V11l4.6 1a2 2 0 0 1 1.6 2.3l-.9 5.7h-7.6L6 15.2l1.2-1.3 2.3 1.4"/>',
  map: '<path d="M3 6.2l6-2.2 6 2.2 6-2.2v13.8l-6 2.2-6-2.2-6 2.2z"/><path d="M9 4v13.8M15 6.2V20"/>',
  pin: '<path d="M12 21s-6.3-5.6-6.3-11.2a6.3 6.3 0 0 1 12.6 0C18.3 15.4 12 21 12 21z"/><circle cx="12" cy="9.8" r="2.3"/>',
  ammo: '<path d="M6 21V10l2-5 2 5v11zM14 21V10l2-5 2 5v11zM6 13.5h4M14 13.5h4"/>',
  bag: '<path d="M5 8h14l-1 12.5H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  hand: '<path d="M7 12V6.5a1.5 1.5 0 0 1 3 0V11M10 10.5V5a1.5 1.5 0 0 1 3 0v5.5M13 10.5V6a1.5 1.5 0 0 1 3 0v6.5M16 9.5a1.5 1.5 0 0 1 3 0v4.5a7 7 0 0 1-7 7h-.5a6 6 0 0 1-5-2.7L4 14.6a1.4 1.4 0 0 1 2.2-1.7L7 14"/>',
  jump: '<path d="M12 20V6M6.5 11.5L12 6l5.5 5.5"/><path d="M5 3.5h14"/>',
  crouch: '<path d="M12 4v14M6.5 12.5L12 18l5.5-5.5"/><path d="M5 20.5h14"/>',
  reload: '<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 3.5v5h-5"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.4 15.4L21 21"/>',
};
/** Stroke icon. Add class "dirn" to an icon that should mirror in right-to-left layouts. */
export const icon = (name: string, cls = 'ic') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square" stroke-linejoin="miter">${ICONS[name] ?? ''}</svg>`;
