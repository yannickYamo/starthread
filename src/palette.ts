/** Palette tokens (ART_DIRECTION §2). Both engines and the ground style read from here so they stay one painting. */
export const PALETTE = {
  spaceDeep: '#0A0E1F',
  space: '#121A36',
  nightEarth: '#1A2342',
  oceanDeep: '#1D5A73',
  ocean: '#2E8C9E',
  ice: '#E9E5DA',
  landSand: '#C9B46B',
  landOlive: '#8AA062',
  landForest: '#5B7D4A',
  landRust: '#B37A4C',
  /** `--land-rust` desaturated 30 % (ART_DIRECTION §6, buildings). */
  landRustFlat: '#A47C5B',
  landTundra: '#9DA98D',
  limbTeal: '#5FD1C9',
  terminator: '#F2A65A',
  cityGlow: '#FFC878',
  sat: '#FFD28A',
  satShadow: '#8C7A5A',
  satFar: '#3E4664',
  threadActive: '#FFB347',
  threadBackup: '#6FD6C8',
  paper: '#F3E9D2',
  ink: '#1E1B16',
  brass: '#C9A35B',
  campfire: '#E8743B',
  moss: '#6E8B5E',
  signal: '#6FD6C8',
} as const;

export type PaletteToken = keyof typeof PALETTE;
