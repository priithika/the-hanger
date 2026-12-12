"use client";

import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { CATEGORIES, OCCASIONS, SEASONS, STYLES } from "@/lib/catalog";
import { cn } from "@/lib/cn";

export type ItemValues = {
  name: string;
  category: string;
  subcategory: string;
  colour: string;
  brand: string;
  size: string;
  season: string;
  occasion: string;
  style: string;
  description: string;
};

export const emptyItem: ItemValues = {
  name: "", category: "TOPS", subcategory: "", colour: "", brand: "", size: "",
  season: "", occasion: "", style: "", description: "",
};

/** Controlled metadata fields. `suggested` marks fields filled by AI so the user can see what to review. */
export function ItemFields({
  values,
  onChange,
  suggested = [],
  errors = {},
}: {
  values: ItemValues;
  onChange: (v: ItemValues) => void;
  suggested?: (keyof ItemValues)[];
  errors?: Partial<Record<keyof ItemValues, string>>;
}) {
  const set = (k: keyof ItemValues) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    onChange({ ...values, [k]: e.target.value });
  const mark = (k: keyof ItemValues) => (suggested.includes(k) ? "ring-2 ring-blush bg-blush-soft/40" : "");
  const list = (id: string, opts: string[]) => (
    <datalist id={id}>{opts.map((o) => <option key={o} value={o} />)}</datalist>
  );

  return (
    <div className="space-y-4">
      <Field label="Name" error={errors.name}>
        <Input name="name" value={values.name} onChange={set("name")} placeholder="e.g. Cream linen shirt" maxLength={120} className={mark("name")} required />
      </Field>

      <div>
        <span className="mb-1.5 block text-[13px] font-semibold text-ink/80">Category</span>
        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((c) => (
            <button key={c.value} type="button" onClick={() => onChange({ ...values, category: c.value })}
              className={cn("rounded-full px-4 py-2 text-[13px] font-semibold transition-colors",
                values.category === c.value ? "bg-burgundy text-ivory" : "bg-white text-ink/75 ring-1 ring-line",
                values.category === c.value && suggested.includes("category") && "ring-2 ring-blush")}>
              {c.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Type"><Input value={values.subcategory} onChange={set("subcategory")} placeholder="e.g. Shirt" className={mark("subcategory")} /></Field>
        <Field label="Colour"><Input value={values.colour} onChange={set("colour")} placeholder="e.g. Cream" className={mark("colour")} /></Field>
        <Field label="Brand"><Input value={values.brand} onChange={set("brand")} placeholder="Optional" className={mark("brand")} /></Field>
        <Field label="Size"><Input value={values.size} onChange={set("size")} placeholder="Optional" /></Field>
        <Field label="Season">
          <Select value={values.season} onChange={set("season")} className={mark("season")}>
            <option value="">—</option>
            {SEASONS.map((s) => <option key={s}>{s}</option>)}
          </Select>
        </Field>
        <Field label="Occasion">
          <Input list="occasions" value={values.occasion} onChange={set("occasion")} placeholder="e.g. Work" className={mark("occasion")} />
          {list("occasions", OCCASIONS)}
        </Field>
      </div>
      <Field label="Style">
        <Input list="styles" value={values.style} onChange={set("style")} placeholder="e.g. Minimal" className={mark("style")} />
        {list("styles", STYLES)}
      </Field>
      <Field label="Notes">
        <Textarea value={values.description} onChange={set("description")} placeholder="Fit, fabric, where it's from…" maxLength={2000} className={mark("description")} />
      </Field>
    </div>
  );
}
