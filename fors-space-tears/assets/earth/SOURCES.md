# Earth texture sources

All files in this folder were downloaded unchanged from the three.js repository
(`https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/textures/planets/`).

| file | size | content | used by |
|---|---|---|---|
| `earth_day_4096.jpg` | 4096×2048 sRGB | cloud-free day albedo | `src/env/earth.js` (land colour, shallow-water tint) |
| `earth_night_4096.jpg` | 4096×2048 sRGB | city lights | `src/env/earth.js` (night side only) |
| `earth_bump_roughness_clouds_4096.jpg` | 4096×2048 | R = elevation, G = land/ocean mask (land white), B = cloud cover | `src/env/earth.js` (relief, coastline, cloud layer) |
| `earth_atmos_2048.jpg`, `earth_specular_2048.jpg`, `earth_normal_2048.jpg`, `earth_clouds_1024.png`, `earth_lights_2048.png` | legacy three.js planet set | not referenced by the film (kept as fallbacks / reference) |

## Licences

* `earth_day_4096.jpg`, `earth_night_4096.jpg`, `earth_bump_roughness_clouds_4096.jpg` — credited in three.js
  (`examples/webgpu_tsl_earth.html`) as *"Earth textures from Solar System Scope (resized and merged)"*,
  <https://www.solarsystemscope.com/textures/>, distributed by Solar System Scope under **CC BY 4.0**
  (attribution: "Solar System Scope / INOVE"). The underlying imagery is NASA Blue Marble / Earth Observatory data (public domain).
* The legacy `*_2048` / `*_1024` planet maps ship with the three.js examples (three.js is **MIT**, © 2010-2026 three.js authors);
  they derive from NASA Blue Marble imagery (public domain). They are not used in the delivered frames.
* three.js itself: MIT licence.

No agency logos, mission patches or other marks are present in any of these maps.

Everything else the Earth shader needs (atmosphere look-up tables, 3-D cloud/terrain noise, stars) is generated
procedurally at load time by `src/env/atmosphere.js` and `src/env/noise3d.js` from a fixed seed.
