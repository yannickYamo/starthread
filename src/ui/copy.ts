/** Shared interface copy in the field-guide voice: no exclamation marks; "live", never "real-time". */
export const COPY = {
  aboveMask: (count: number) => (count ? `${count.toLocaleString()} above 25°` : 'None above 25°'),
  whySummary: (visible: number, eligible: number, feasible: number, allocated: number) => {
    if (!visible) return 'No satellites above the horizon';
    if (!eligible) return 'None pass the elevation and downlink rules';
    if (!feasible) return 'No modeled route to a gateway · service unknown';
    if (!allocated) return 'Routes exist, but no capacity was allocated';
    return `${feasible} of ${visible} overhead can serve this place`;
  },
  whyLoss: (visible: number, eligible: number, feasible: number, mask: number) => {
    if (!visible) return 'Check a different place or simulation time.';
    const low = visible - eligible,
      unrouted = eligible - feasible;
    if (low > 0 && low >= unrouted) return `${low} excluded by the ${mask}° limit or downlink rules.`;
    if (unrouted > 0) return `${unrouted} without a route to a listed ground gateway.`;
    return 'Every satellite overhead passes the rules and has a route.';
  },
  useMyLocation: 'Use my location',
  searching: 'looking…',
  noResults: 'Nothing found by that name. Try a city.',
  geocoderDown: 'The address lookup is not answering. Try "Use my location", or a city name later.',
  beat5: 'Finding a satellite…',
  beat5Small: 'Simulated · 15 s decisions',
  /** Amazon Leo: no slot schedule or switching rule is published, so no link is modeled. */
  beat5Leo: 'Amazon Leo · Orbits only',
  beat5LeoSmall: '',
  stale: (hours: number) =>
    `Elements are ${hours} h old. The sky has moved on a little; we're waiting for the next set.`,
  threadsSome: (n: number) => `show ${Math.min(n, 32)} threads`,
  threadsFew: 'show fewer threads',
  groundCaveat:
    'Mapped is not operational. Absence here is not evidence that no site exists. Dashed lines are geometric line of sight above 25°, never an observed link.',
  groundLoading: 'Loading the ground network…',
  legend: 'Each point is drawn about a thousand times larger than the satellite, so you can see it.',
  skip: 'Skip to the ground',
  another: 'Another place',
  modeled: 'modeled',
  live: 'live',
  footer:
    'Not affiliated with SpaceX or Starlink. Elements from CelesTrak, fitted from SpaceX ephemerides. Map © OpenStreetMap contributors, tiles by OpenFreeMap.',
} as const;
