/**
 * Stand-in for the clothes model in local tests (NEXT_PUBLIC_SEG_FAKE=1): labels
 * pixels by colour, matching the flat-colour test outfit in tests/e2e. Never
 * used in a real build.
 */
const SWATCHES: [r: number, g: number, b: number, label: number][] = [
  [0x1f, 0x2a, 0x44, 4], // navy top -> Upper-clothes
  [0xd9, 0xc4, 0xa3, 5], // beige skirt -> Skirt
  [0x15, 0x15, 0x15, 9], // black shoes -> Left-shoe
  [0x6e, 0x4a, 0x2e, 16], // brown bag -> Bag
  [0xe0, 0xb4, 0x9a, 11], // skin -> Face
];

export function fakeLabels(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let i = 0; i < out.length; i++) {
    const p = i * 4;
    let best = 0;
    let bestD = 40 * 40;
    for (const [r, g, b, label] of SWATCHES) {
      const d = (rgba[p] - r) ** 2 + (rgba[p + 1] - g) ** 2 + (rgba[p + 2] - b) ** 2;
      if (d < bestD) {
        bestD = d;
        best = label;
      }
    }
    out[i] = best;
  }
  return out;
}
