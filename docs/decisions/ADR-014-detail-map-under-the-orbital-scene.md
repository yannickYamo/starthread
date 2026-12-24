# ADR-014: Zoom detail comes from the vector map drawn under the orbital scene

## Status

Accepted (2026-10-15). Extends ADR-002 (the hybrid Three.js and MapLibre renderer).

## Context

Zooming into the globe only magnified one painted texture: no detail, visible pixels, nothing like the imagery-backed zoom of starlink.sx. A higher-resolution painted texture would still run out of pixels and cost megabytes; a tiled raster in Three.js would duplicate what MapLibre already does. The descent already proves that MapLibre's globe, posed with the closed-form `zoomForPose`, matches the Three.js camera to the pixel.

## Decision

- Below 6,000 km the free views (the landing globe, Follow, Mission Control's region view) mount a second, non-interactive MapLibre map under the Three.js canvas, with the same palette ground style as the street scene (Outer Wilds direction kept at every zoom).
- Between 4,000 and 2,000 km the painted sphere blends into a night-shade-and-terminator overlay; below 2,000 km the map carries the whole surface. The sphere keeps writing depth, so satellites behind the Earth stay hidden. The free view zooms by how much ground it shows: the camera comes down to 1,000 km, above the satellite shell so satellites always lie between it and the ground, and closer views narrow the field of view instead (a telephoto from orbit) down to about 60 km of ground, a metropolitan area. The zoom eases to the wheel's target every frame. The map receives the altitude a camera with its own field of view would need to frame the same ground, so the two agree.
- Satellites, threads, the selected orbit, ground sites, cells and all picking stay in Three.js; the map supplies only the surface. Surface markers are placed on the drawn sphere (`sphericalEcefAt`), as the map places them, not on the ellipsoid (they differ by up to 21 km).
- The descent keeps its own handoff and street map unchanged.

## Consequences

- One extra map instance once a visitor zooms in; tiles come from the same OpenFreeMap source and attribution as the street scene.
- The map's day style sits under a night overlay drawn by Three.js, so the terminator stays true at every zoom; the map itself does not switch to its night style here.
- Satellites are drawn at least 40 km across (up to 22 px), so they stay clickable when the camera is close; picking extrapolates positions to the frame exactly as the shader draws them.

## Amendment (2026-10-15)

The first version let the camera drop to 3 km. Below the shell (about 480 km) a downward camera has every satellite behind it, so satellites vanished; zoom jumped per wheel notch; choosing a city while close made the descent climb back to orbit; the detail map was switched off during the descent and the painting popped back. Now: the 1,000 km floor with the telephoto lens, eased zoom, a close start that hands straight to the street map at the current view, the detail map kept under the descent, the map created while the page is idle, and place labels on both maps. From straight above, a 60 km view rarely holds a satellite (dozens fly over that ground's sky with sub-points a thousand kilometres apart), so a close view states how many are above 25° over its centre and offers the view from the ground.

## Amendment 2 (2026-10-15): one engine for arrival, free zoom, the ladder in a worker

Choosing a place used to descend, stop at 2,500 km while the street map loaded, then fly a second time to a fixed street view in a non-interactive map, from which the visitor could not zoom out. Driven in Chrome on this laptop's GPU, the flight also froze for about three seconds: the connectivity ladder for the place ran on the main thread. Now a place is one flight in the free view (along the great circle, the zoom eased, cancellable by any touch) to an 800 km regional view, then the same free zoom in and out as the globe; the street map, its overlays and the engine-handoff diagnostics are removed, and the ladder runs in a worker. Measured on the Intel Iris Xe: frames during the flight went from 4-11 per second (with the freeze) to 38-51, and a place's view holds about 52.
