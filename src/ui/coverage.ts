export function share(value: number | null) {
  if (value === null) return '—';
  if (value > 0 && value < 0.0005) return '<0.1%';
  if (value < 1 && value > 0.9995) return '>99.9%';
  return (100 * value).toFixed(1) + '%';
}

export function localOutcome(met: number | null) {
  if (met === null) return 'No modeled traffic in this area';
  if (met <= 0) return 'No capacity allocated to this area';
  if (met >= 1 - 1e-9) return 'All local demand met this slot';
  return share(1 - met) + ' of local traffic unmet this slot';
}
