# Starthread: art direction

How to make it look and feel like Outer Wilds without using anything that belongs to Outer Wilds.

Grounding: art director Wesley Martin's own account of the game's look ("Our New Style", Mobius blog, 2018), the 80.lv breakdown, and the Mobius Fan Content Policy. Hex values, type choices, shader recipes and copy are **proposals** derived from that reading; nothing here is copied from the game.

---

## 1. What the look actually is (and what it is not)

Most people describe Outer Wilds as "painterly". Its art director says the opposite: the painterly alpha was abandoned because it broke at two scales. The shipped look is **"the graphic simplicity of national park posters"**:

- **Sharp, stylized geometry.** Silhouettes do the work. Walkable surfaces, ridges and coastlines are crisp.
- **Simplified textures with large-scale gradients.** No high-frequency detail. A planet is four or five flat colours plus one big gradient, so it reads both on foot and from orbit.
- **Sparse detail on purpose.** Detail is placed only where there is something to find. Emptiness is a signal, not a gap.
- **"Camping in space."** Rustic backwoods warmth (wood, canvas, campfire, banjo) crossed with 1960s-70s NASA instrument panels. Warm objects against cold space.
- **Diegetic knowledge.** The ship log is a web of connections; the signalscope is an instrument you point. Information is a thing in the world, not a dashboard on top of it.
- **A scale-model solar system.** Planets are toys you can see from each other; orbits are visible, fast and real.

The transferable idea for us is Martin's production argument: _simplified geometry plus big gradients reads at every distance._ Our product covers exactly that range, from three Earth radii out to a doorstep, with one visual language.

### The tells we keep

| Tell                           | Our version                                                                                           |
| ------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Poster flatness, big gradients | Painted Earth from Natural Earth vectors; five land flats and one ocean gradient; no imagery          |
| Warm against cold              | Warm satellite points and threads against a navy-teal Earth and a near-black sky                      |
| Sparse detail                  | No labels until you ask; one line of copy per beat; the globe has no borders, no cities, no graticule |
| Instrument-panel UI            | Thin brass rules, rounded rectangles, monospace readouts, dials rather than cards                     |
| Diegetic knowledge             | A "shell log" web, entries unlocked by encounter; an audio "scope" tone per pass                      |
| Toy orbital mechanics          | Real SGP4 at true 1x; shells as visible rings; the handover you can watch                             |
| Warmth in sound                | Original banjo/guitar/harmonica-register bed, muted by default                                        |

### The tells we do not take

Name, logo, Nomai glyphs or spiral script, the ship-log frame art, the translator UI, the four-eyed traveller, the orange suit silhouette, the campfire-and-marshmallow scene, any music or SFX, any screenshot. Section 10 has the rule.

---

## 2. Palette

Tokens live in one CSS file and one GLSL include, and the MapLibre style references the same hex values, so the globe, the map and the UI are one world.

### Space and Earth

| Token           | Hex       | Use                                |
| --------------- | --------- | ---------------------------------- |
| `--space-deep`  | `#0A0E1F` | Sky at the top of the frame        |
| `--space`       | `#121A36` | Sky near the limb; UI backdrop     |
| `--night-earth` | `#1A2342` | Earth's night side base            |
| `--ocean-deep`  | `#1D5A73` | Ocean gradient, deep               |
| `--ocean`       | `#2E8C9E` | Ocean gradient, shelf (teal)       |
| `--ice`         | `#E9E5DA` | Ice caps, snow                     |
| `--land-sand`   | `#C9B46B` | Deserts, steppe                    |
| `--land-olive`  | `#8AA062` | Grassland, savanna                 |
| `--land-forest` | `#5B7D4A` | Forest                             |
| `--land-rust`   | `#B37A4C` | Highlands, bare rock               |
| `--land-tundra` | `#9DA98D` | Tundra, boreal edge                |
| `--limb-teal`   | `#5FD1C9` | Atmosphere at the limb             |
| `--terminator`  | `#F2A65A` | Atmosphere near the day/night line |
| `--city-glow`   | `#FFC878` | Night lights on the dark side      |

### Satellites and threads

| Token             | Hex              | Use                                                 |
| ----------------- | ---------------- | --------------------------------------------------- |
| `--sat`           | `#FFD28A`        | Satellite point, sunlit                             |
| `--sat-shadow`    | `#8C7A5A`        | Satellite point, in eclipse                         |
| `--sat-far`       | `#3E4664`        | Satellites below the user's horizon (beat 2 onward) |
| `--thread-active` | `#FFB347`        | The active thread                                   |
| `--thread-backup` | `#6FD6C8`        | Backup candidates                                   |
| `--shell-ring`    | `#5FD1C9` at 10% | Orbital shell rings                                 |

### UI (the instrument panel)

| Token        | Hex       | Use                                |
| ------------ | --------- | ---------------------------------- |
| `--paper`    | `#F3E9D2` | Panel fill, poster card background |
| `--ink`      | `#1E1B16` | Text on paper                      |
| `--brass`    | `#C9A35B` | Rules, dial ticks, borders         |
| `--campfire` | `#E8743B` | Primary action, the one accent     |
| `--moss`     | `#6E8B5E` | Success, "live" badge              |
| `--signal`   | `#6FD6C8` | Secondary accent, links            |

Rules:

- Only `--campfire` may be a button. One per screen.
- Warm hues are reserved for things that matter to you (your satellites, your thread, your action). Cold hues are everything else. The eye finds the warm thing in under a second.
- Night side of Earth is never pure black; it is `--night-earth` with city glow, so the terminator reads as a gradient, not a cut.
- All copy on `--space` passes AA at 14 px using `--paper`; on `--paper` using `--ink`.

---

## 3. Typography

Open-licence fonts only (OFL), subsetted to Latin and shipped as woff2.

| Role                                                                   | Font                              | Why                                                                     |
| ---------------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------- |
| Poster display (counts, beat copy, share card title)                   | **League Gothic** (or Oswald 600) | Condensed WPA/national-park-poster weight; reads at a glance on a phone |
| Instrument readouts (coordinates, elevation, epoch age, NORAD IDs)     | **IBM Plex Mono**                 | Tabular numbers, 1970s mission-control register                         |
| Annotations (one-line hand notes on the poster, "look west-northwest") | **Caveat** at ≥ 18 px, sparingly  | Handwritten field-guide feel; never for body text                       |
| Body (shell log entries, legend)                                       | **IBM Plex Sans**                 | Neutral, pairs with the mono                                            |

Scale: 12 / 14 / 18 / 24 / 40 / 72 px. Beat copy is 24 px on phone, 40 px on desktop. Counts in beat 1 are 72 px League Gothic, tracked +2%.

Copy is set in sentence case. No all-caps except single-word instrument labels (ALT, EL, AZ, EPOCH).

---

## 4. The painted Earth

### 4.1 Texture production (one-off script, output committed)

`pipeline/starthread_pipeline/paint_globe.py` rasterises Natural Earth 1:50m (public domain, no credit required) into an equirectangular 4,096×2,048 image, then ships a 2,048×1,024 WebP (or KTX2 with Basis for GPU memory):

1. Fill with the ocean gradient: `--ocean-deep` at the equator's deep basins to `--ocean` along continental shelves. Use the Natural Earth bathymetry polygons (0 m and 200 m) to place the shelf band. One gradient, no noise.
2. Land: paint each polygon with one of the five flats by a simple rule from Natural Earth's land cover or by latitude bands (ice above 70°, tundra 60-70°, forest 45-60°, olive 25-45°, sand in the desert belts, rust above 2,500 m from a coarse DEM). The point is big fields of one colour.
3. Coastlines: 1.5 px hard edge, a half-stop darker than the land. Sharp silhouette.
4. Lakes: `--ocean` flat.
5. No borders, no cities, no rivers smaller than the Nile.
6. A faint paper grain (2% luminance noise, tileable) over everything so flats do not band on cheap displays.

A second texture, 1,024×512, holds the **night lights**: NASA Black Marble yearly composite (public domain, acknowledge NASA), thresholded and tinted to `--city-glow`, blurred 2 px so cities read as warm smudges, not pixels.

### 4.2 Globe shader (Three.js `ShaderMaterial`)

```glsl
// globe.vert
varying vec3 vN;      // world normal
varying vec3 vWp;     // world position
varying vec2 vUv;
void main() {
  vN  = normalize(mat3(modelMatrix) * normal);
  vWp = (modelMatrix * vec4(position, 1.0)).xyz;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWp, 1.0);
}
```

```glsl
// globe.frag
uniform sampler2D uAlbedo;     // painted Earth
uniform sampler2D uNight;      // tinted city lights
uniform vec3  uSunDir;         // world space, from real UTC
uniform vec3  uNightColor;     // --night-earth
uniform vec3  uTerminator;     // --terminator
uniform float uTime;
varying vec3 vN; varying vec3 vWp; varying vec2 vUv;

float toon(float x) {            // three bands: 1.0, 0.72, 0.45
  return x > 0.55 ? 1.0 : (x > 0.15 ? 0.72 : 0.45);
}

void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vWp);
  float ndl = dot(N, uSunDir);

  // day: poster-flat shading in three steps
  vec3 albedo = texture2D(uAlbedo, vUv).rgb;
  vec3 day = albedo * toon(clamp(ndl, 0.0, 1.0));

  // night: navy base + warm city glow
  vec3 night = uNightColor * 0.9 + texture2D(uNight, vUv).rgb;

  // terminator: a soft band, warmed
  float t = smoothstep(-0.12, 0.12, ndl);
  vec3 col = mix(night, day, t);
  float band = 1.0 - smoothstep(0.0, 0.18, abs(ndl));
  col += uTerminator * band * 0.18;

  // rim: thin cool edge so the silhouette reads against space
  float rim = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 3.0);
  col += vec3(0.37, 0.82, 0.79) * rim * 0.25;

  gl_FragColor = vec4(col, 1.0);
}
```

Sun direction: a 20-line solar position routine (mean longitude, obliquity, right ascension and declination, then GMST to rotate into the Earth-fixed frame). Accuracy of 1° is plenty; what matters is that the night side is truthful because people will check their own city.

### 4.3 Atmosphere shell

A second sphere at radius 1.025, `side: BackSide`, `blending: AdditiveBlending`, `depthWrite: false`.

```glsl
// atmo.frag
uniform vec3 uSunDir; uniform vec3 uLimb; uniform vec3 uWarm;
varying vec3 vN; varying vec3 vWp;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(cameraPosition - vWp);
  float fres = pow(1.0 - abs(dot(N, V)), 2.2);         // only the limb glows
  float sun  = clamp(dot(N, uSunDir) * 0.5 + 0.5, 0.0, 1.0);
  vec3 col   = mix(uWarm, uLimb, smoothstep(0.35, 0.7, sun));  // orange at the terminator, teal in full day
  float a    = fres * (0.35 + 0.65 * sun);
  gl_FragColor = vec4(col * a, a);
}
```

From three radii out this is a thin teal line with an orange crescent at the terminator. Up close it is a soft horizon. Both are "poster", neither is "photo".

---

## 5. Satellites, shells and threads

### 5.1 Satellites

One primitive on every tier: **instanced quads** (`InstancedBufferGeometry`, a 2-triangle billboard per satellite). Per-instance attributes: position (km, ECEF), velocity (km/s, Earth-fixed, with the ω×r term already removed by the worker), flags (sunlit, generation, above-horizon, candidate). Points were dropped so the shader is written and tested once.

```glsl
// sat.vert (instanced billboard)
attribute vec2 corner;                      // quad corner in [-0.5, 0.5]
attribute vec3 iPos; attribute vec3 iVel; attribute float iFlags;
uniform float uDt;          // seconds since the worker's tick
uniform float uPxSize;      // 2..5 px by tier
uniform vec2  uViewport;    // pixels
uniform float uKmToUnit;
varying vec2 vUv; varying float vFlags;
void main() {
  vec3 p = iPos + iVel * uDt;               // extrapolate between 1 Hz ticks (Earth-fixed)
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(p * uKmToUnit, 1.0);
  vec2 px = corner * uPxSize * 2.0 / uViewport;   // constant screen size, never attenuated
  clip.xy += px * clip.w;
  gl_Position = clip; vUv = corner + 0.5; vFlags = iFlags;
}
```

```glsl
// sat.frag: soft disc, warm if sunlit, dim if in eclipse, grey if below your horizon
float d = length(vUv - 0.5) * 2.0;
float a = 1.0 - smoothstep(0.55, 1.0, d);     // edges ascending: edge0 < edge1 is required by GLSL
vec3 col = belowHorizon ? uSatFar : (sunlit ? uSat : uSatShadow);
gl_FragColor = vec4(col, a);
```

Rules:

- Size is clamped to 2-5 px at every zoom. The legend says why. This is the honesty rule, rendered.
- No icons, no trails, no labels by default. Hovering (or tapping) one shows a brass tag: name, shell, altitude, generation, "elements 43 min old".
- Fresh-launch "trains" are the exception: satellites in the same launch group below 400 km may draw a 1 px dashed line between neighbours for 60 seconds on first view, because that is the thing people have actually seen in the sky.

### 5.2 Shell rings

For each (inclination bin, altitude bin) with more than 100 satellites, one thin ring at that altitude inclined at that angle, `--shell-ring` at 10%, 1 px. They are derived from the live element set each tick, so when SpaceX lowers the 550 km shell the ring moves. Hover a ring: "53.2° shell, 484 km, 1,848 travellers".

### 5.3 Threads

A thread is a ribbon from the satellite to the roof point. `CatmullRomCurve3` through three points: the satellite, a control point 15% of the way down the line and pulled 2% toward the zenith (so the thread arcs slightly, like a cable, instead of being a straight line), and the roof. 32 samples, `TubeGeometry` radius in screen space (1.5 px backup, 3 px active), additive.

```glsl
// thread.frag
uniform vec3 uCol; uniform float uTime; uniform float uActive;
varying float vT;  // 0 at satellite, 1 at roof
void main() {
  float pulse = 0.65 + 0.35 * sin(vT * 40.0 - uTime * 6.0);  // slow travelling light, downward
  float ends  = smoothstep(0.0, 0.08, vT) * (1.0 - smoothstep(0.92, 1.0, vT));
  float a = mix(0.35, 0.9, uActive) * pulse * (0.6 + 0.4 * ends);
  gl_FragColor = vec4(uCol * a, a);
}
```

The **blink**: at the UTC boundary the active thread fades to backup over 250 ms, the new one rises over 250 ms, a 40 ms warm flash at the roof, and a soft click. Nothing else in the frame moves. The eye goes to it. A 10 px `--brass` tag reads _modeled_ beside the active thread; in the Instrument the same blink is driven by the scheduler's actual reassignment for your cell, which is the moment the illustration becomes the model.

---

## 6. The ground scene (MapLibre style)

The ground must look like the same painting, so the style uses the palette tokens and refuses the defaults.

Layer rules (OpenMapTiles schema via OpenFreeMap):

| Layer                              | Paint                                                                                                                                                                                                             |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| background                         | `--land-olive` darkened 10% in night mode                                                                                                                                                                         |
| water                              | `--ocean` flat, no outline                                                                                                                                                                                        |
| landcover wood / grass / farmland  | `--land-forest` / `--land-olive` / `--land-sand` flats, `fill-antialias: false`                                                                                                                                   |
| park                               | `--land-forest` at 70% over the base                                                                                                                                                                              |
| hillshade (Terrarium `raster-dem`) | `hillshade-shadow-color: --ocean-deep` at 35%, `hillshade-highlight-color: --paper` at 20%, exaggeration 0.6                                                                                                      |
| landuse residential                | `--paper` at 12%                                                                                                                                                                                                  |
| transportation (roads)             | `--paper` lines, width by class (motorway 4 px, street 1.5 px at z16); no casing; no road names                                                                                                                   |
| building (`fill-extrusion`)        | `--land-rust` desaturated 30%; `fill-extrusion-height` from OSM `render_height` else 8 m; `fill-extrusion-vertical-gradient: true` for a cheap two-tone; **light anchor `map`, intensity 0.3** so faces stay flat |
| water_name, place labels           | hidden, except the address's own street name set in IBM Plex Mono 12 px `--paper` with a 2 px `--space` halo at z ≥ 15                                                                                            |
| boundary                           | hidden                                                                                                                                                                                                            |

Night mode (local solar elevation below -6° at the address): background and flats multiplied by `--night-earth` at 55%, roads to `--city-glow` at 45%, building windows as a `fill-extrusion-pattern` of warm dots on tier ≥ 2.

The **roof point** is a 10 px `--campfire` disc with a 2 px `--paper` ring, pulsing once per second at 4% scale. It is the only saturated warm object on the ground, so it is the thing you look at.

No MapLibre default sprites. One hand-drawn sprite sheet (compass rose, north arrow, roof marker, three icons) in two-colour `--paper`/`--brass`.

---

## 7. The HUD and the instrument panel

Layout principle: the frame is the painting; the UI is a thin instrument strip that never covers the centre.

```
┌────────────────────────────────────────────────────────────────┐
│  ● live · elements 43 min old                     [sound] [?]  │  top strip, 32 px, --space 70%
│                                                                │
│                                                                │
│                      (the painting)                            │
│                                                                │
│                                                                │
│  "Four of them can see your roof."                             │  beat copy, lower-left, League Gothic
│  EL 62°  AZ 214°  ALT 484 km  SHELL 53.2°   ▷ 1x               │  readouts, IBM Plex Mono, --brass labels
└────────────────────────────────────────────────────────────────┘
```

- Panels are `--space` at 70% with a 1 px `--brass` rule, 8 px radius, 16 px padding. No drop shadows. No glassmorphism.
- Readouts are label-in-brass then value-in-paper: `EL` `62°`. Values are tabular mono so they do not jitter.
- The time control is a single ▷ with the multiplier beside it. At 1x it reads `▷ 1x live`. Speeding up changes it to `▷▷ 30x` in `--campfire` so a sped-up view can never be mistaken for live.
- The legend is one sentence under the ? and in the first-visit tooltip: "Each point is drawn about a thousand times larger than the satellite, so you can see it."
- The shell log opens as a side sheet on desktop and a bottom sheet on mobile: nodes are shells, launches and milestones joined by brass lines; unlocked entries are `--paper`, locked ones are outlines. Entry text is three sentences, max.

Motion in the UI: 180 ms ease-out for panels, 120 ms for readout changes, nothing bounces. The only animation that is allowed to draw attention is the blink.

---

## 8. Copy: the field-guide voice

Every string lives in `src/ui/copy.ts`. The voice is a quiet field guide written by someone who has been outside at night: concrete, warm, never hype, numbers first.

| Moment                | Copy                                                                                                                                                                                                                 |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Landing               | "Where are you tonight?" / placeholder "Your address, or a city" / button "Use my location"                                                                                                                          |
| Beat 1                | "11,156 travellers overhead tonight."                                                                                                                                                                                |
| Beat 2                | "Over you right now: 143."                                                                                                                                                                                           |
| Beat 3                | "Four of them can see your roof."                                                                                                                                                                                    |
| Beat 4                | the street name only                                                                                                                                                                                                 |
| Beat 5                | "Every fifteen seconds there is a slot where your terminal may change satellite. Here is what that looks like." (small print: modeled; the slot schedule is published, whether and where a terminal switches is not) |
| Stale                 | "Elements are 5 h old. The sky has moved on a little; we're waiting for the next set."                                                                                                                               |
| Postcode-only geocode | "We could only find the centre of your postcode. Close enough to see the sky; not your roof."                                                                                                                        |
| Yard view             | "Go outside at 21:14. Look west-northwest, a hand above the horizon."                                                                                                                                                |
| Too faint             | "Up there, but too faint to see tonight."                                                                                                                                                                            |
| Projection            | "This is a projection. Elements are good for about three days."                                                                                                                                                      |
| Share card title      | "Your sky right now"                                                                                                                                                                                                 |
| Footer                | "Not affiliated with SpaceX or Starlink. Elements from CelesTrak, fitted from SpaceX ephemerides. Map © OpenStreetMap contributors."                                                                                 |

Rules: no exclamation marks; no "amazing"; no "real-time" (say "live", and only when it is); numbers as numerals; "satellite" the first time, "traveller" after, because that is what they are doing.

---

## 9. Post-processing, grain and the painterly question

Order of passes (pmndrs `postprocessing`):

1. Scene render at the tier's DPR.
2. **Bloom** (tier ≥ 2): threshold 0.8, intensity 0.35, radius 0.6. Only satellites, threads and the limb cross the threshold.
3. **Poster pass** (all tiers ≥ 1, one custom `Effect`): 24-level colour quantization per channel with a 2% blue-noise dither so the big gradients band the way a screen-printed poster does, not the way a cheap display does; film grain 3% luminance, animated at 12 Hz (not 60, so it reads as paper, not static); vignette 0.25 at the corners.
4. **Kuwahara** (tier 3 only, Phase 2, kernel 5): a generalized Kuwahara pass gives real brush-like regions. It is expensive at 4k and it is the most likely pass to make the look "painterly" in the way the game chose not to be. Treat it as optional seasoning; the poster pass is the look.

```glsl
// poster pass (excerpt, pmndrs Effect fragment)
uniform float uGrain; uniform float uLevels; uniform float uTime;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  float n = hash(uv * resolution + floor(uTime * 12.0));
  vec3 c = floor(inputColor.rgb * uLevels + (n - 0.5) * 0.5) / uLevels;
  c += (n - 0.5) * uGrain;
  float v = 1.0 - smoothstep(0.45, 1.2, distance(uv, vec2(0.5)) * 1.3);
  outputColor = vec4(c * mix(0.75, 1.0, v), inputColor.a);
}
```

Colour management: render in linear, output sRGB, no ACES tone mapping (it desaturates the teal). `renderer.toneMapping = NoToneMapping`.

---

## 10. Sound

Muted by default, one toggle in the top strip, state remembered. Original composition only.

- **Bed**: 90-second loop, banjo-register plucked instrument (a nylon-string sample or a Karplus-Strong synth in Tone.js), harmonica-register pad (a filtered saw with slow vibrato), a touch of room tone. Key of D, 72 bpm, mostly silence. It should sound like someone tuning on a porch, not a score.
- **Beats**: one plucked note at beat 1, a second string at beat 2, a soft harmonic per thread at beat 3, a swell at beat 4, then quiet.
- **The click**: 40 ms, filtered noise + a 1,200 Hz sine, -18 dB, on every blink.
- **Pass tones** (yard view): a sine per visible pass, pitch from elevation (220 Hz at the horizon to 880 Hz at zenith), pan from azimuth, 1.5 s attack, so a pass is a slow glissando you can hear with your eyes closed.

Nothing from the game. Not the melody, not the instrument samples, not the title cue.

---

## 11. Motion rules

- The descent is one continuous camera; no cuts; altitude eased on a log scale; the camera never rises first.
- Cubic in-out per beat, C1-continuous across beats. 22 s total. Skip from beat 2 with Space/Esc/long-press, resolving over 1.5 s.
- Nothing else moves during the blink.
- Hover and tap feedback: 120 ms.
- Globe idle: 0.2°/s drift, stops when the user touches it, resumes after 8 s.
- `prefers-reduced-motion`: five stills, 400 ms cross-fades, same copy, no drift, no pulse, grain static.
- Frame-time guard: if three consecutive frames exceed 33 ms during the descent, drop one tier for the rest of the session (bloom first, then DPR).

---

## 12. The share card

1080×1350 (portrait, every social crop). Rendered offscreen from the live scene at the moment of the blink, composed with an SVG layer:

```
┌──────────────────────────────┐
│ YOUR SKY RIGHT NOW           │  League Gothic 96, --paper on --space
│                              │
│   (painted globe, your       │  the live Three.js frame, poster pass on
│    hemisphere, your threads) │
│                              │
│ 4 can see your roof          │  League Gothic 64
│ Rue des Lilas · 21:14 UTC    │  Plex Mono 28 (street redactable to city)
│ 38128 · 32411 · 31960 · 33087│  the candidate NORAD IDs, --brass
│ ─────────────────── brass ── │
│ starthread.app   © OSM, NASA │  Plex Mono 20
└──────────────────────────────┘
```

Three poster variants by local time at the address (day: teal-forward; dusk: terminator orange; night: navy with city glow). The card is the national-park-poster homage made explicit, and it is the thing people will post.

---

## 6b. The four modes share one language

The product has four views (Explore, Instrument, Mission Control, Fleet Office). They are one painting seen through different instruments, so the palette, type and panel rules never change; what changes is density and emphasis.

| Mode                    | Treatment                                                                                                                                                                                                | What is allowed to be warm                   |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Explore                 | Cinematic, sparse labels, natural curves, the descent                                                                                                                                                    | Your satellites, your thread, the roof       |
| Instrument (the ladder) | A single side sheet; five rows; mono readouts; one dial per what-if                                                                                                                                      | The rung that changed when you turned a dial |
| Mission Control         | H3 cells on the globe tinted by served fraction on a teal-to-paper ramp; gateways as brass marks; lasers as 1 px teal lines; failed assets struck through in `--campfire`; compare as a split-globe wipe | The binding constraint, and nothing else     |
| Fleet Office            | Shell rings become selectable; plane occupancy as a strip of P cells; replenishment curves as hand-drawn SVG                                                                                             | Gaps in a plane; the launch you are planning |

Charts follow the `dataviz` conventions: one series warm, the rest `--signal` or `--brass`; axes in Plex Mono; no gridlines heavier than 1 px at 20%; every chart titled with the claim it supports and footnoted with the assumption set.

The most delightful moment in Mission Control is not a flash. It is the wipe: baseline on the left, your decision on the right, the same instant, and the cells that changed colour are the whole story.

---

## 13. The legal line, in one table

| Safe (ideas, style)                                                                               | Not safe (property)                                                 |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Poster flatness, big gradients, sharp silhouettes                                                 | The name "Outer Wilds", "Hearthian", "Nomai" in any product surface |
| Warm-vs-cool palette of your own hex values                                                       | The logo, the title treatment                                       |
| Camping / field-guide voice                                                                       | Nomai spiral glyphs, the translator UI                              |
| Instrument-panel UI                                                                               | The ship-log frame art and its icons                                |
| A web-of-connections log                                                                          | The four-eyed traveller, the orange suit silhouette                 |
| An audio "scope" metaphor                                                                         | Any music, cue or sound effect from the game                        |
| Banjo-register original music                                                                     | Screenshots of the game anywhere near the product                   |
| "Inspired by exploration games like Outer Wilds" once, in the making-of post, with "unaffiliated" | The game's name in the tagline, SEO title, store listing or domain  |

Mobius Digital's Fan Content Policy tolerates free fan works with a mandatory disclaimer but grants no licence and forbids implied endorsement. The cleanest posture is to not be fan content at all: take the principles, none of the property.

---

## 14. Reference checklist before each milestone

Put the current build next to these and ask the question in the right column.

| Reference                                                                       | Question                                                                      |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| A WPA national-park poster (any)                                                | Could this frame be screen-printed in six inks?                               |
| A 1969 Apollo mission-control console photo                                     | Do the readouts look like instruments or like a SaaS dashboard?               |
| Darpinian's "see where it will appear in your sky"                              | Is it obvious, in one glance, where _my_ satellite is relative to _my_ place? |
| satellitemap.space at 25x                                                       | Is anything on our screen pretending to be live when it is not?               |
| starlink.sx on a phone                                                          | Would a stranger reach the blink without reading anything?                    |
| The game's Timber Hearth from orbit (from memory, not a screenshot in the repo) | Is there detail here that nobody will ever look for? Remove it.               |

The build passes when the warm thing is the thing that matters, the big gradients are the only gradients, and nothing on screen is lying.
