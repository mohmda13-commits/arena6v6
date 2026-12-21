// Edit decision list for «دموع الفضاء». Times are seconds on the untouched VO (23.25 s).
// Word timings come from forced alignment (src/words.json); captions reference word indices.
//
// Shot fields
//   img     : file in assets/images (9:16 stills)
//   t0, t1  : shot span (transition straddles t1)
//   cam     : {s:[from,to], x:[..], y:[..], r:[..], ease}  scale / offset (image-height units) / roll (rad)
//   float   : zero-g drift amplitude (image-height units)
//   punch   : [[time, amount]]  beat punch-ins (scale kick + zoom blur)
//   drops   : refractive water drops placed in image uv (y up). see main.js dropState()
//   jiggle  : local wobble warp for a water ball baked into the still {x,y,r,amp}
//   grade   : {temp, exp, sat, con}
//   out     : transition into the next shot {type: cut|whip|zoom|ripple|flash, dur, dir}

export const END = 24.40;          // VO ends 23.25; short CTA tail then loop back to shot 1
export const LOOP_FADE = 0.0;

export const SHOTS = [
  { id: 's01', img: 's01.jpg', t0: 0.00, t1: 1.95,
    cam: { s: [1.30, 1.12], x: [0, 0], y: [0.0, 0.0], r: [0.012, -0.004], ease: 'out' }, float: 0.004,
    punch: [[1.32, 0.05]], hl: [-0.35, 0.42],
    jiggle: null, drops: [], grade: { temp: -0.15, exp: 0.05, sat: 1.05, con: 1.06 },
    out: { type: 'zoom', dur: 0.20 } },
  { id: 's02', img: 's02.jpg', t0: 1.95, t1: 3.27,
    cam: { s: [1.06, 1.16], x: [0.0, 0.0], y: [0, 0.01], r: [0, 0.01], ease: 'inout' }, float: 0.006,
    punch: [[2.66, 0.04]], drops: [], grade: { temp: -0.12, exp: 0.02, sat: 1.0, con: 1.05 },
    out: { type: 'whip', dur: 0.22, dir: [0, 1] } },
  { id: 's03', img: 's03.jpg', t0: 3.27, t1: 4.10,
    cam: { s: [1.10, 1.18], x: [0, 0], y: [0, 0], r: [0, 0], ease: 'inout' }, float: 0.0,
    drops: [], grade: { temp: 0.18, exp: 0.04, sat: 1.04, con: 1.04 },
    out: { type: 'zoom', dur: 0.18 } },
  { id: 's04', img: 's04.jpg', t0: 4.10, t1: 6.32,
    cam: { s: [1.08, 1.22], x: [0, 0], y: [0.02, -0.02], r: [0, 0], ease: 'inout' }, float: 0.0,
    drops: [], grade: { temp: 0.15, exp: 0.03, sat: 1.02, con: 1.05 },
    out: { type: 'whip', dur: 0.26, dir: [0, -1] } },
  { id: 's05', img: 's05.jpg', t0: 6.32, t1: 7.22,
    cam: { s: [1.02, 1.14], x: [0.02, -0.02], y: [0, 0], r: [0.01, -0.01], ease: 'lin' }, float: 0.0,
    drops: [], grade: { temp: -0.05, exp: 0.02, sat: 1.05, con: 1.05 },
    out: { type: 'zoom', dur: 0.22 } },
  { id: 's06', img: 's06.jpg', t0: 7.22, t1: 8.27,
    cam: { s: [1.18, 1.06], x: [0, 0], y: [0, 0], r: [-0.01, 0.01], ease: 'out' }, float: 0.008,
    drops: [], grade: { temp: -0.12, exp: 0.04, sat: 1.04, con: 1.05 },
    out: { type: 'ripple', dur: 0.30 } },
  { id: 's07', img: 's07.jpg', t0: 8.27, t1: 9.97,
    cam: { s: [1.06, 1.24], x: [0, 0], y: [0, 0], r: [0, 0], ease: 'inout' }, float: 0.004,
    drops: [], grade: { temp: -0.12, exp: 0.03, sat: 1.03, con: 1.05 },
    out: { type: 'whip', dur: 0.22, dir: [1, 0] } },
  { id: 's08', img: 's08.jpg', t0: 9.97, t1: 11.60,
    cam: { s: [1.04, 1.16], x: [0, 0], y: [0, 0], r: [0, 0.015], ease: 'inout' }, float: 0.006,
    drops: [], grade: { temp: -0.18, exp: 0.03, sat: 1.06, con: 1.06 },
    out: { type: 'zoom', dur: 0.20 } },
  { id: 's09', img: 's09.jpg', t0: 11.60, t1: 13.07,
    cam: { s: [1.12, 1.22], x: [0, 0], y: [0, 0], r: [0.01, -0.01], ease: 'inout' }, float: 0.006,
    punch: [[12.52, 0.05]], drops: [], grade: { temp: -0.12, exp: 0.03, sat: 1.04, con: 1.06 },
    out: { type: 'cut', dur: 0.0 } },
  { id: 's10', img: 's10.jpg', t0: 13.07, t1: 15.15,
    cam: { s: [1.10, 1.34], x: [0, 0], y: [0, 0], r: [0, 0], ease: 'in' }, float: 0.004,
    drops: [], grade: { temp: -0.12, exp: 0.03, sat: 1.04, con: 1.06 },
    out: { type: 'whip', dur: 0.24, dir: [-1, 0] } },
  { id: 's11', img: 's11.jpg', t0: 15.15, t1: 17.60,
    cam: { s: [1.06, 1.14], x: [0, 0], y: [0, 0], r: [0, 0], ease: 'inout' }, float: 0.006,
    punch: [[16.89, 0.09]], drops: [], grade: { temp: -0.10, exp: 0.04, sat: 1.06, con: 1.06 },
    out: { type: 'flash', dur: 0.30 } },
  { id: 's12', img: 's12.jpg', t0: 17.60, t1: 19.28,
    cam: { s: [1.18, 1.06], x: [0, 0], y: [0.0, 0.0], r: [0.0, 0.0], ease: 'out' }, float: 0.006,
    drops: [], grade: { temp: -0.05, exp: 0.02, sat: 0.92, con: 1.03 },
    out: { type: 'cut', dur: 0.0 } },
  { id: 's13', img: 's13.jpg', t0: 19.28, t1: 20.70,
    cam: { s: [1.08, 1.16], x: [0, 0], y: [0, 0], r: [0, 0], ease: 'inout' }, float: 0.005,
    drops: [], grade: { temp: -0.05, exp: 0.02, sat: 0.94, con: 1.03 },
    out: { type: 'zoom', dur: 0.18 } },
  { id: 's14', img: 's14.jpg', t0: 20.70, t1: 21.84,
    cam: { s: [1.06, 1.14], x: [0, 0], y: [0, 0], r: [0, 0], ease: 'inout' }, float: 0.006,
    drops: [], grade: { temp: -0.08, exp: 0.03, sat: 1.04, con: 1.05 },
    out: { type: 'whip', dur: 0.2, dir: [0, 1] } },
  { id: 's15', img: 's15.jpg', t0: 21.84, t1: END,
    cam: { s: [1.10, 1.02], x: [0, 0], y: [0, 0], r: [0, 0], ease: 'out' }, float: 0.0,
    punch: [[22.37, 0.07]], drops: [], grade: { temp: 0.0, exp: 0.04, sat: 1.06, con: 1.06 },
    out: { type: 'cut', dur: 0.0 } },
];

// Caption chunks: word index ranges [a, b] inclusive, display text per word, colour per word (y/b/r).
export const CAPTIONS = [
  { a: 0, b: 3, words: ['تدري', 'لو', 'بكيت', 'بالفضاء؟'], hl: { 3: 'y' }, size: 1.18 },
  { a: 4, b: 7, words: ['دموعك', 'ما', 'راح', 'تنزل!'], hl: { 5: 'y', 6: 'y', 7: 'y' } },
  { a: 8, b: 9, words: ['على', 'الأرض'], hl: { 9: 'b' } },
  { a: 10, b: 13, words: ['الجاذبية', 'تسحب', 'دموعك', 'لتحت'], hl: { 10: 'y', 13: 'y' } },
  { a: 14, b: 17, words: ['لكن', 'داخل', 'محطة', 'الفضاء'], hl: { 16: 'b', 17: 'b' } },
  { a: 18, b: 21, words: ['الدموع', 'تتجمع', 'حول', 'عينك'], hl: { 19: 'y' } },
  { a: 22, b: 24, words: ['بسبب', 'التوتر', 'السطحي'], hl: { 23: 'b', 24: 'b' } },
  { a: 25, b: 28, words: ['وكل', 'ما', 'بكيت', 'أكثر'], hl: { 28: 'y' } },
  { a: 29, b: 31, words: ['تكبر', 'كرة', 'الموية'], hl: { 29: 'y', 30: 'b', 31: 'b' } },
  { a: 32, b: 34, words: ['اللي', 'على', 'عينك'], hl: {} },
  { a: 35, b: 37, words: ['وممكن', 'توصل', 'حتى'], hl: {} },
  { a: 38, b: 39, words: ['لعينك', 'الثانية!'], hl: { 38: 'y', 39: 'y' }, size: 1.12 },
  { a: 40, b: 43, words: ['يعني', 'تخيّل', 'تكون', 'زعلان'], hl: { 43: 'b' } },
  { a: 44, b: 46, words: ['وتبي', 'تبكي', 'براحتك…'], hl: { 46: 'b' } },
  { a: 47, b: 48, words: ['وفوق', 'همّك'], hl: {} },
  { a: 49, b: 50, words: ['تحتاج', 'مسّاحات!'], hl: { 50: 'y' }, size: 1.3 },
];

// Graphic call-outs (SVG / chips) — positions in frame px.
export const CALLOUTS = [
  { type: 'gravity', t0: 4.15, t1: 6.25, x: 830, y: 560 },
  { type: 'tension', t0: 10.05, t1: 11.62, x: 540, y: 840, r: 300 },
  { type: 'cta', t0: 23.05, t1: END },
];
