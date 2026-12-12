import type { ColourGuess, Kind, Rect } from "../garments";

/** A piece the worker found: where it is (in the work-size picture), its pixels and its colour. */
export type FoundGarment = {
  kind: Kind;
  box: Rect;
  mask: Uint8Array;
  area: number;
  colour: ColourGuess;
};

export type ToWorker =
  | { type: "load"; fake: boolean }
  | {
      type: "run";
      id: number;
      /** The photo squeezed to the model's square input, RGBA. */
      input: ArrayBuffer;
      /** The photo at the work size, RGBA: labels, masks and colours are in its pixels. */
      work: ArrayBuffer;
      width: number;
      height: number;
    };

export type FromWorker =
  | { type: "progress"; loaded: number; total: number }
  | { type: "ready" }
  | { type: "result"; id: number; garments: FoundGarment[] }
  | { type: "error"; id?: number; message: string; code: "load" | "run" };
