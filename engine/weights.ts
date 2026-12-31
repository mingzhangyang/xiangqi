// Static evaluation only. Exchange ordering and pruning margins use fixed prices.
export type Weights = {
  advisor: number
  elephant: number
  horse: number
  rook: number
  cannon: number
  pawn: number
  horseCenter: number
  horseAdvance: number
  legCost: number
  cannonCenter: number
  rookCenter: number
  rookAdvance: number
  crossing: number
  pawnCenter: number
  pawnPair: number
  rookMobility: number
  cannonMobility: number
  support: number
  attackRook: number
  attackMinor: number
}
export const phase5Weights: Readonly<Weights> = Object.freeze({
  advisor: 115,
  elephant: 120,
  horse: 310,
  rook: 645,
  cannon: 330,
  pawn: 70,
  horseCenter: 6,
  horseAdvance: 6,
  legCost: 5,
  cannonCenter: 4,
  rookCenter: 3,
  rookAdvance: 6,
  crossing: 68,
  pawnCenter: 10,
  pawnPair: 14,
  rookMobility: 2,
  cannonMobility: 0,
  support: 6,
  attackRook: 10,
  attackMinor: 6,
})

// Reproduce with node tools/tune.ts (offline labels only).
export const phase6Weights: Readonly<Weights> = Object.freeze({
  advisor: 121,
  elephant: 106,
  horse: 270,
  rook: 580,
  cannon: 316,
  pawn: 46,
  horseCenter: 1,
  horseAdvance: 1,
  legCost: 7,
  cannonCenter: 4,
  rookCenter: 3,
  rookAdvance: 4,
  crossing: 41,
  pawnCenter: 6,
  pawnPair: 18,
  rookMobility: 1,
  cannonMobility: 0,
  support: 4,
  attackRook: 11,
  attackMinor: 10,
})
