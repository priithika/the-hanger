import { describe, expect, it } from "vitest";
import {
  colourName, fillSmallHoles, findGarments, garmentColour, garmentForItem, joinGarments, labelsFromLogits, pieceDetails,
  rgbToLab, toInputTensor, trimSlivers, type Garment,
} from "@/lib/garments";
import { fakeLabels } from "@/lib/outfit-finder/fake";

// Model labels used below.
const BG = 0, TOP = 4, SKIRT = 5, PANTS = 6, DRESS = 7, BELT = 8, LSHOE = 9, RSHOE = 10, FACE = 11, BAG = 16;

function labelMap(w: number, h: number) {
  const map = new Uint8Array(w * h);
  const paint = (x0: number, y0: number, x1: number, y1: number, label: number) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) map[y * w + x] = label;
  };
  return { map, paint };
}

const maskAt = (g: Garment, x: number, y: number) => g.mask[(y - g.box.y) * g.box.w + (x - g.box.x)];
const byKind = (gs: Garment[], kind: Garment["kind"]) => gs.find((g) => g.kind === kind);
type Rgb = [number, number, number];

/** A person: face, top, skirt, two shoes. 100 x 160. */
function person() {
  const { map, paint } = labelMap(100, 160);
  paint(40, 5, 60, 25, FACE);
  paint(25, 25, 75, 70, TOP);
  paint(30, 70, 70, 115, SKIRT);
  paint(35, 140, 45, 150, LSHOE);
  paint(55, 140, 65, 150, RSHOE);
  return { map, paint, w: 100, h: 160 };
}

describe("finding pieces in the model's labels", () => {
  it("finds each piece with a tight box, most prominent first; both shoes are one piece", () => {
    const { map, w, h } = person();
    const found = findGarments(map, w, h);
    expect(found.map((g) => g.kind)).toEqual(["top", "skirt", "shoes"]);
    expect(byKind(found, "top")!.box).toEqual({ x: 25, y: 25, w: 50, h: 45 });
    expect(byKind(found, "top")!.area).toBe(50 * 45);
    const shoes = byKind(found, "shoes")!;
    expect(shoes.box).toEqual({ x: 35, y: 140, w: 30, h: 10 });
    expect(shoes.area).toBe(200);
    expect(maskAt(shoes, 50, 145)).toBe(0); // the gap between the shoes isn't shoe
  });

  it("keeps another piece's pixels out of a piece's mask, even inside its box", () => {
    const { map, paint, w, h } = person();
    paint(60, 40, 75, 60, BAG); // a bag held against the top
    const found = findGarments(map, w, h);
    const top = byKind(found, "top")!;
    const bag = byKind(found, "bag")!;
    expect(top.box).toEqual({ x: 25, y: 25, w: 50, h: 45 });
    expect(maskAt(top, 65, 50)).toBe(0);
    expect(maskAt(top, 40, 50)).toBe(1);
    expect(bag.box).toEqual({ x: 60, y: 40, w: 15, h: 20 });
    expect(bag.area).toBe(15 * 20);
  });

  it("folds a small look-alike blob into the piece around it instead of leaving a hole", () => {
    const { map, paint, w, h } = person();
    paint(45, 85, 55, 95, DRESS); // the model calls part of the skirt "dress"
    const found = findGarments(map, w, h);
    expect(found.map((g) => g.kind)).toEqual(["top", "skirt", "shoes"]);
    const skirt = byKind(found, "skirt")!;
    expect(maskAt(skirt, 50, 90)).toBe(1);
    expect(skirt.area).toBe(40 * 45);
  });

  it("fills small gaps inside a piece but not gaps open to the outside", () => {
    const { map, paint, w, h } = person();
    paint(50, 40, 52, 42, BG); // 4 stray pixels inside the top
    const found = findGarments(map, w, h);
    const top = byKind(found, "top")!;
    expect(maskAt(top, 50, 40)).toBe(1);
    expect(top.area).toBe(50 * 45);

    const mask = new Uint8Array([
      1, 1, 1, 1,
      1, 0, 1, 0,
      1, 1, 1, 0,
    ]);
    expect(fillSmallHoles(mask, 4, 3, 10)).toBe(1);
    expect(Array.from(mask)).toEqual([1, 1, 1, 1, 1, 1, 1, 0, 1, 1, 1, 0]);
  });

  it("drops specks and someone else far away in the background", () => {
    const { map, paint, w, h } = person();
    paint(5, 5, 7, 7, BAG); // 4 pixels: noise
    paint(88, 140, 98, 158, TOP); // a far-off top, smaller than ours
    const found = findGarments(map, w, h);
    expect(found.map((g) => g.kind)).toEqual(["top", "skirt", "shoes"]);
    expect(byKind(found, "top")!.box).toEqual({ x: 25, y: 25, w: 50, h: 45 });
  });

  it("trims thin slivers along other pieces' edges instead of stretching the box", () => {
    const { map, paint, w, h } = person();
    paint(30, 115, 31, 150, SKIRT); // a 1-pixel "skirt" line down the side of a leg
    paint(68, 115, 69, 150, SKIRT);
    const skirt = byKind(findGarments(map, w, h), "skirt")!;
    expect(skirt.box).toEqual({ x: 30, y: 70, w: 40, h: 45 });
    expect(skirt.area).toBe(40 * 45);
  });

  it("finds nothing in a photo without a person", () => {
    expect(findGarments(new Uint8Array(100 * 100), 100, 100)).toEqual([]);
  });
});

describe("slivers", () => {
  it("leaves a piece that is mostly thin as it is", () => {
    const strap: Garment = { kind: "bag", box: { x: 0, y: 0, w: 20, h: 3 }, mask: new Uint8Array(60).fill(1), area: 60 };
    expect(trimSlivers(strap, 2)).toBe(strap);
  });
});

describe("the model's input and output", () => {
  it("normalises pixels into planes, the way the model was trained", () => {
    const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 124, 116, 104, 255]);
    const t = toInputTensor(rgba, 2);
    expect(t).toHaveLength(12);
    expect(t[0]).toBeCloseTo((1 - 0.485) / 0.229, 4); // R of pixel 0
    expect(t[4 + 1]).toBeCloseTo((1 - 0.456) / 0.224, 4); // G of pixel 1
    expect(t[8 + 2]).toBeCloseTo((1 - 0.406) / 0.225, 4); // B of pixel 2
    expect(Math.abs(t[3])).toBeLessThan(0.01); // ImageNet mean grey is ~0
  });

  it("scales class scores up and takes each pixel's best label", () => {
    // 2 classes on a 2x2 grid: class 1 wins on the left column.
    const logits = new Float32Array([
      0, 5, 0, 5, // class 0
      5, 0, 5, 0, // class 1
    ]);
    const labels = labelsFromLogits(logits, 2, 2, 2, 4, 4);
    expect(Array.from(labels)).toEqual([1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0]);
  });
});

describe("colours and names", () => {
  it("names plain colours", () => {
    expect(colourName(rgbToLab(255, 255, 255))).toBe("White");
    expect(colourName(rgbToLab(12, 12, 12))).toBe("Black");
    expect(colourName(rgbToLab(128, 128, 128))).toBe("Grey");
    expect(colourName(rgbToLab(0x1f, 0x2a, 0x44))).toBe("Navy");
    expect(colourName(rgbToLab(0xb2, 0x22, 0x22))).toBe("Red");
  });

  function swatch(w: number, h: number, colourAt: (x: number, y: number) => [number, number, number]) {
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) rgba.set([...colourAt(x, y), 255], (y * w + x) * 4);
    const g: Garment = { kind: "top", box: { x: 0, y: 0, w, h }, mask: new Uint8Array(w * h).fill(1), area: w * h };
    return { rgba, g };
  }

  it("gives a piece's main colour, or two when it's clearly two-tone", () => {
    const plain = swatch(60, 60, () => [0x1f, 0x2a, 0x44]);
    expect(garmentColour(plain.rgba, 60, plain.g)).toEqual({ name: "Navy", hex: "#1f2a44" });

    // 60% navy, 40% white stripes
    const striped = swatch(60, 60, (_, y) => (y % 10 < 6 ? [0x1f, 0x2a, 0x44] : [250, 250, 250]));
    expect(garmentColour(striped.rgba, 60, striped.g).name).toBe("Navy & white");
  });

  it("suggests a name, category and type", () => {
    expect(pieceDetails("top", "Navy")).toEqual({ name: "Navy top", category: "TOPS", subcategory: "" });
    expect(pieceDetails("trousers", "Denim")).toEqual({ name: "Denim jeans", category: "BOTTOMS", subcategory: "Jeans" });
    expect(pieceDetails("trousers", "Black")).toEqual({ name: "Black trousers", category: "BOTTOMS", subcategory: "Trousers" });
    expect(pieceDetails("shoes", "")).toEqual({ name: "Shoes", category: "FOOTWEAR", subcategory: "" });
  });
});

describe("which piece a saved item is", () => {
  const g = (kind: Garment["kind"], x: number, y: number, w: number, h: number): Garment => ({
    kind, box: { x, y, w, h }, mask: new Uint8Array(w * h).fill(1), area: w * h,
  });
  const found = [g("top", 20, 20, 60, 40), g("dress", 30, 60, 10, 10), g("trousers", 25, 70, 50, 60), g("shoes", 30, 140, 40, 10), g("bag", 80, 60, 15, 20)];

  it("matches by category and type", () => {
    expect(garmentForItem(found, "TOPS")?.kind).toBe("top");
    expect(garmentForItem(found, "OUTERWEAR")?.kind).toBe("top");
    const withCoat = [g("coat", 20, 20, 60, 80), ...found.slice(2)];
    expect(garmentForItem(withCoat, "OUTERWEAR")?.kind).toBe("coat");
    expect(garmentForItem(withCoat, "TOPS")?.kind).toBe("coat");
    expect(garmentForItem(found, "BOTTOMS", "Jeans")?.kind).toBe("trousers");
    expect(garmentForItem(found, "FOOTWEAR")?.kind).toBe("shoes");
    expect(garmentForItem(found, "ACCESSORIES", "Tote bag")?.kind).toBe("bag");
    expect(garmentForItem([], "TOPS")).toBeNull();
  });

  it("puts a dress back together when the model split it into top and dress", () => {
    const dress = garmentForItem(found, "DRESSES")!;
    expect(dress.kind).toBe("dress");
    expect(dress.box).toEqual({ x: 20, y: 20, w: 60, h: 50 });
    expect(dress.area).toBe(60 * 40 + 10 * 10);
  });
});

describe("joining parts of one garment", () => {
  const NAVY: Rgb = [0x1f, 0x2a, 0x44];
  const NAVY_SHADE: Rgb = [0x18, 0x21, 0x37]; // the same navy in shadow
  const BEIGE: Rgb = [0xd9, 0xc4, 0xa3];
  const BURGUNDY: Rgb = [0x6d, 0x1f, 0x33];
  const TAN: Rgb = [0x8a, 0x5a, 0x30];

  /** A label map and a photo painted to match it, 100 x 160 on white. */
  function scene() {
    const w = 100, h = 160;
    const { map, paint } = labelMap(w, h);
    const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
    const both = (x0: number, y0: number, x1: number, y1: number, label: number, colour: Rgb) => {
      paint(x0, y0, x1, y1, label);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) rgba.set(colour, (y * w + x) * 4);
    };
    both(40, 5, 60, 25, FACE, [224, 180, 154]);
    both(35, 145, 45, 155, LSHOE, [20, 20, 20]);
    both(55, 145, 65, 155, RSHOE, [20, 20, 20]);
    return { map, rgba, both, w, h };
  }
  const run = ({ map, rgba, w, h }: ReturnType<typeof scene>) => joinGarments(findGarments(map, w, h), rgba, w);

  it("makes one coat of a top over a dress and a skirt in one colour, when trousers are worn too", () => {
    const s = scene();
    s.both(25, 25, 75, 70, TOP, NAVY);
    s.both(28, 70, 62, 100, DRESS, NAVY_SHADE);
    s.both(62, 70, 72, 100, SKIRT, NAVY_SHADE);
    s.both(35, 100, 65, 145, PANTS, BURGUNDY);
    const found = run(s);
    expect(found.map((g) => g.kind)).toEqual(["coat", "trousers", "shoes"]);
    const coat = found[0];
    expect(coat.box).toEqual({ x: 25, y: 25, w: 50, h: 75 });
    expect(coat.area).toBe(50 * 45 + 34 * 30 + 10 * 30);
    expect(pieceDetails("coat", "Navy")).toEqual({ name: "Navy coat", category: "OUTERWEAR", subcategory: "Coat" });
  });

  it("makes one dress of a top over a dress in one colour when no trousers are worn", () => {
    const s = scene();
    s.both(25, 25, 75, 70, TOP, NAVY);
    s.both(28, 70, 72, 120, DRESS, NAVY_SHADE);
    expect(run(s).map((g) => g.kind)).toEqual(["dress", "shoes"]);
  });

  it("sees through a belt between the parts", () => {
    const s = scene();
    s.both(25, 25, 75, 66, TOP, NAVY);
    s.both(28, 66, 72, 72, BELT, TAN);
    s.both(28, 72, 72, 120, DRESS, NAVY_SHADE);
    expect(run(s).map((g) => g.kind)).toEqual(["dress", "shoes", "belt"]);
  });

  it("keeps different colours apart, and a top and skirt in one colour (maybe a set)", () => {
    const twoColours = scene();
    twoColours.both(25, 25, 75, 70, TOP, NAVY);
    twoColours.both(28, 70, 72, 120, DRESS, BEIGE);
    expect(run(twoColours).map((g) => g.kind)).toEqual(["top", "dress", "shoes"]);

    const set = scene();
    set.both(25, 25, 75, 70, TOP, NAVY);
    set.both(28, 70, 72, 120, SKIRT, NAVY_SHADE);
    expect(run(set).map((g) => g.kind)).toEqual(["top", "skirt", "shoes"]);
  });

  it("keeps parts apart that don't meet", () => {
    const s = scene();
    s.both(25, 25, 75, 60, TOP, NAVY);
    s.both(28, 80, 72, 120, DRESS, NAVY_SHADE); // 20 px of background between them
    expect(run(s).map((g) => g.kind)).toEqual(["top", "dress", "shoes"]);
  });
});

describe("fake finder (local tests only)", () => {
  it("labels the test outfit's flat colours", () => {
    const px = (r: number, g: number, b: number) => [r, g, b, 255];
    const rgba = new Uint8ClampedArray([...px(0x1f, 0x2a, 0x44), ...px(0xd9, 0xc4, 0xa3), ...px(255, 255, 255), ...px(0x20, 0x2c, 0x46)]);
    expect(Array.from(fakeLabels(rgba, 4, 1))).toEqual([TOP, SKIRT, BG, TOP]);
  });
});
