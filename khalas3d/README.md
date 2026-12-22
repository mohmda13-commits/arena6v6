# خلص ثلاثي الأبعاد

A browser world of Khalas valley, south-west of Madinah: drive a pickup through it or fly over it as a sparrow. Plain ES modules and three.js r170, no build step. Serve this folder over HTTP and open `index.html`.

## What is real and what is not

| Part | Source |
| --- | --- |
| Elevation | Copernicus GLO-30 (30 m), with slope detail recovered from the shading of 60 Sentinel-2 scenes |
| Ground colour, green plots | 48 fused Sentinel-2 L2A scenes, about 4 m per pixel |
| Roads | Overture Maps / OpenStreetMap |
| Tree and building positions | Detected in the satellite imagery, so some are missed or wrong |
| Place names and boundary | The map screenshot that started this project, plus Overture Maps |
| Individual rocks, small shrubs, the look of houses, the mosque and the palms, the signs | Made up to fit the area |

The core is 16.4 km square; the mountains around it reach 33 km from the centre. World axes: x east, z south, y elevation minus 600 m, origin UTM 37N (538992, 2633992).

## Files

- `src/core.js` loads the data; terrain height, sun, haze and cloud shading shared by every material
- `src/terrain.js`, `sky.js`, `flora.js`, `village.js`, `geo.js`: the world
- `src/car.js`, `src/bird.js`: physics and models
- `src/main.js`, `ui.js`, `audio.js`, `ui.css`: cameras, controls, map, sound
- `tools/bake.py`, `tools/textures.py`: turn the downloaded source rasters into `data/`
- `tools/shot.mjs PREFIX '[["js expression","name"]]' [width height]`: opens the page headless and takes screenshots; `window.khalas` exposes the running world

## Credits

Contains modified Copernicus Sentinel data and Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA. Roads © OpenStreetMap contributors, Overture Maps Foundation (ODbL). three.js (MIT).
