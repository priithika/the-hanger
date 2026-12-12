import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { getCloset, listClosets } from "@/server/closets";
import { NotFoundError, ValidationError } from "@/server/errors";
import {
  addImages, createItem, deleteItem, getItem, listItems, setArchived, setPrimaryImage, updateItem,
} from "@/server/items";
import { deleteOutfit, getOutfit, listWears, markWorn, saveOutfit } from "@/server/outfits";
import { newAccount, photo, placement, resetDb } from "./helpers";

const base = { category: "TOPS" as const, subcategory: null, colour: null, brand: null, size: null, season: null, occasion: null, style: null, description: null };

beforeEach(resetDb);
afterAll(() => db.$disconnect());

describe("account structure", () => {
  it("creates exactly one HIS and one HER closet per account", async () => {
    const auth = await newAccount();
    const closets = await listClosets(auth);
    expect(closets.map((c) => c.ownerType).sort()).toEqual(["HER", "HIS"]);
  });

  it("rejects unknown closet slugs", async () => {
    const auth = await newAccount();
    await expect(getCloset(auth, "theirs")).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("his and her closets never mix", () => {
  it("items added to HIS do not appear in HER, and vice versa", async () => {
    const auth = await newAccount();
    await createItem(auth, "his", { ...base, name: "His shirt" }, [await photo()]);
    await createItem(auth, "her", { ...base, name: "Her blouse" }, [await photo()]);
    const his = await listItems(auth, "his");
    const her = await listItems(auth, "her");
    expect(his.items.map((i) => i.name)).toEqual(["His shirt"]);
    expect(her.items.map((i) => i.name)).toEqual(["Her blouse"]);
  });

  it("an item id from HIS is not found through HER for read, edit, archive, photos or delete", async () => {
    const auth = await newAccount();
    const item = await createItem(auth, "his", { ...base, name: "His shirt" }, [await photo()]);
    const img = await db.clothingImage.findFirstOrThrow({ where: { clothingItemId: item.id } });
    await expect(getItem(auth, "her", item.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(updateItem(auth, "her", item.id, { ...base, name: "hijack" })).rejects.toBeInstanceOf(NotFoundError);
    await expect(setArchived(auth, "her", item.id, true)).rejects.toBeInstanceOf(NotFoundError);
    await expect(setPrimaryImage(auth, "her", item.id, img.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(addImages(auth, "her", item.id, [await photo()])).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteItem(auth, "her", item.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await getItem(auth, "his", item.id)).name).toBe("His shirt");
  });

  it("an outfit in HER cannot use a HIS item (service layer)", async () => {
    const auth = await newAccount();
    const hisItem = await createItem(auth, "his", { ...base, name: "His shirt" }, [await photo()]);
    await expect(
      saveOutfit(auth, "her", { name: "Sneaky", tags: [], items: [placement(hisItem.id)] }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("an outfit cannot mix closets even when the service layer is bypassed (database layer)", async () => {
    const auth = await newAccount();
    const hisItem = await createItem(auth, "his", { ...base, name: "His shirt" }, [await photo()]);
    const herItem = await createItem(auth, "her", { ...base, name: "Her skirt" }, [await photo()]);
    const her = await getCloset(auth, "her");
    const outfit = await saveOutfit(auth, "her", { name: "Hers", tags: [], items: [placement(herItem.id)] });
    // Raw insert pointing a HER outfit at a HIS item: the composite foreign key must refuse it.
    await expect(
      db.outfitItem.create({
        data: { outfitId: outfit.id, closetId: her.id, clothingItemId: hisItem.id, positionX: 0, positionY: 0, width: 1, height: 1 },
      }),
    ).rejects.toThrow();
  });

  it("a wear entry cannot point at the other closet's outfit (database layer)", async () => {
    const auth = await newAccount();
    const herItem = await createItem(auth, "her", { ...base, name: "Her skirt" }, [await photo()]);
    const outfit = await saveOutfit(auth, "her", { name: "Hers", tags: [], items: [placement(herItem.id)] });
    const his = await getCloset(auth, "his");
    await expect(
      db.wearEntry.create({ data: { closetId: his.id, outfitId: outfit.id, wornAt: new Date() } }),
    ).rejects.toThrow();
  });

  it("outfits and history from HER are invisible to HIS", async () => {
    const auth = await newAccount();
    const herItem = await createItem(auth, "her", { ...base, name: "Her skirt" }, [await photo()]);
    const outfit = await saveOutfit(auth, "her", { name: "Hers", tags: [], items: [placement(herItem.id)] });
    await markWorn(auth, "her", outfit.id, { wornAt: "2026-11-01" });
    await expect(getOutfit(auth, "his", outfit.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(markWorn(auth, "his", outfit.id, { wornAt: "2026-11-01" })).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteOutfit(auth, "his", outfit.id)).rejects.toBeInstanceOf(NotFoundError);
    expect((await listWears(auth, "his")).wears).toHaveLength(0);
    expect((await listWears(auth, "her")).wears).toHaveLength(1);
  });
});

describe("accounts never see each other", () => {
  it("another account cannot read or change my items or outfits", async () => {
    const me = await newAccount();
    const stranger = await newAccount();
    const item = await createItem(me, "his", { ...base, name: "Mine" }, [await photo()]);
    const outfit = await saveOutfit(me, "his", { name: "Mine", tags: [], items: [placement(item.id)] });
    await expect(getItem(stranger, "his", item.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(deleteItem(stranger, "his", item.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(getOutfit(stranger, "his", outfit.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      saveOutfit(stranger, "his", { name: "Steal", tags: [], items: [placement(item.id)] }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect((await listItems(stranger, "his")).items).toHaveLength(0);
  });
});
