# Production notes (working log — keep updated)

Project: FORS — «وش يصير لو بكيت بالفضاء؟» · 1080×1920 · 60 fps · 23.249 s (1395 frames) · H.264 + AAC 48 kHz.
Everything lives in `fors-space-tears/` on branch `claude/exciting-mendel-22ytgh` of arena6v6.

## Environment facts
- No GPU. Chromium + **Mesa llvmpipe** via Xvfb (`xvfb-run`, headed Chromium, `--use-gl=angle --use-angle=gl`) is ~2× faster than SwiftShader.
  1080×1920: ~0.3 s simple PBR pass, ~0.38 s for a 64-tap fullscreen pass.
- Blender = `bpy` 5.3.1 from PyPI inside `.venv` (Python 3.13). Cycles CPU works.
- Network: GitHub raw/releases/git-clone, PyPI, npm, googleapis (fonts) OK. Poly Haven, Wikimedia, NASA, HF blocked.
- Playwright: `/opt/node-tools/node_modules/playwright`.

## Audio timing (audio/timing.json) — verified with Whisper turbo + omnilingual CTC + envelope
| t (s) | phrase |
|---|---|
| 0.05–0.52 | تدري |
| 0.74–1.84 | لو بكيت بالفضاء |
| 2.12–3.66 | دموعك ما راح تنزل على الأرض |
| 4.10–6.14 | الجاذبية تسحب دموعك لتحت |
| 6.49–8.04 | لكن داخل محطة الفضاء |
| 8.27–11.33 | الدموع تتجمع حول عينك بسبب التوتر السطحي (التوتر 10.36, السطحي 10.88) |
| 11.67–12.86 | وكل ما بكيت أكثر |
| 13.10–14.96 | تكبر كرة الموية اللي على عينك |
| 15.20–16.10 | وممكن توصل |
| 16.26–17.39 | حتى لعينك الثانية |
| 17.74–19.25 | يعني تخيل تكون زعلان |
| 19.28–20.48 | وتبي تبكي براحتك |
| 20.79–21.66 | وفوق همك |
| 21.87–23.09 | تحتاج مسّاحات (مسّاحات starts 22.34) |

## Shot plan (seconds)
- S1 hook 0.00–4.08: ECU eye + tear swelling (0–1.9) → fast pull-back reveal (1.95–2.7) → wide w/ Earth window as «على الأرض» lands → crash-zoom back to eye (3.6–4.05) → match cut 4.08.
- S2 Earth gravity 4.08–6.45: same eye on Earth, tear rolls down cheek, macro tracking, 3D gravity arrow; push into tear reflection 6.1–6.5.
- S3 station 6.45–11.6: establishing through the tear (6.5–8.2); push to eye, tears gather (8.3–9.95); molecular surface-tension shot (9.98–11.5).
- S4 hero water ball 11.6–15.15: slow orbit, ball grows.
- S5 bridge to other eye 15.15–17.65: creep over nose bridge, eyes track, brows up, crash zoom.
- S6a sad pull-back 17.65–20.75: looks at Earth, over-the-top sad cue, blue rim light.
- S6b punchline 20.75–23.249: music hard-stops at 20.78; wiper glasses on ~21.7; wipers «ويك ويك» from 21.9; deadpan look to camera ~22.5; hard cut at end of audio.

## Brand (brand/FORS_brand_guide.pdf)
- Logos extracted from the PDF: brand/fors-logo.png (1277×420 RGBA), brand/saudi-brand.png (598×866).
- Reels layout: FORS logo top-centre small (~83 px high); Saudi brand top-right inside white rounded card, 78–92 px high, 56 px from edges.
- Colours: blue #0866C2, light blue #3FA2F6, navy #13294B, red #D7192A, light red #FF5A5F, purple #7A3FC0, white.
  Title gradient: #0866C2 → #3F4FBF → #9B2C78 → #D7192A.
- Guide says SF Arabic; the brief explicitly asks for **Cairo ExtraBold** → brief wins (note it in delivery).
- No black start/end frames (hard cut both ends).

## Character
- Head: ICT-FaceKit (MIT, USC ICT). Identity = seed 18 (rng.normal(0,1,100)*linspace(1,.5,100)) — see blender/identity.json.
- Body/suit: procedural IVA suit; MakeHuman (CC0) base for body proportions.
