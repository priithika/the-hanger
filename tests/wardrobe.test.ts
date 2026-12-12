import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { authenticate, registerAccount, requestPasswordReset, resetPassword } from "@/server/accounts";
import { ValidationError } from "@/server/errors";
import { createItem, deleteItem, getItem, listItems, removeImage, setArchived, setPrimaryImage, PAGE_SIZE } from "@/server/items";
import { deleteOutfit, duplicateOutfit, getOutfit, listOutfits, listWears, markWorn, saveOutfit, studioItems } from "@/server/outfits";
import { hashToken } from "@/lib/auth/tokens";
import { newAccount, photo, placement, resetDb } from "./helpers";

const base = { category: "TOPS" as const, subcategory: null, colour: null, brand: null, size: null, season: null, occasion: null, style: null, description: null };

beforeEach(resetDb);
afterAll(() => db.$disconnect());

describe("auth", () => {
  it("hashes passwords and authenticates case-insensitively", async () => {
    await registerAccount("Ana@Example.com", "correct horse battery");
    const user = await db.user.findUniqueOrThrow({ where: { email: "ana@example.com" } });
    expect(user.passwordHash).not.toContain("correct");
    expect(await authenticate("ANA@example.com", "correct horse battery")).not.toBeNull();
    expect(await authenticate("ana@example.com", "wrong")).toBeNull();
    expect(await authenticate("nobody@example.com", "whatever")).toBeNull();
  });

  it("refuses a duplicate email", async () => {
    await registerAccount("dup@example.com", "correct horse battery");
    await expect(registerAccount("DUP@example.com", "another password")).rejects.toBeInstanceOf(ValidationError);
  });

  it("reset tokens work once, change the password and end old sessions", async () => {
    const user = await registerAccount("reset@example.com", "old password 1");
    await db.session.create({ data: { userId: user.id, tokenHash: "x", expiresAt: new Date(Date.now() + 1e6) } });
    await requestPasswordReset("reset@example.com");
    const record = await db.passwordResetToken.findFirstOrThrow({ where: { userId: user.id } });
    // We can't read the emailed token, so plant a known one.
    await db.passwordResetToken.update({ where: { id: record.id }, data: { tokenHash: hashToken("known-token-123") } });
    await resetPassword("known-token-123", "new password 2");
    expect(await authenticate("reset@example.com", "new password 2")).not.toBeNull();
    expect(await authenticate("reset@example.com", "old password 1")).toBeNull();
    expect(await db.session.count({ where: { userId: user.id } })).toBe(0);
    await expect(resetPassword("known-token-123", "again password")).rejects.toBeInstanceOf(ValidationError);
  });
});

describe("clothing", () => {
  it("stores multiple photos with one primary, and keeps at least one", async () => {
    const auth = await newAccount();
    const item = await createItem(auth, "his", { ...base, name: "Shirt" }, [await photo("#f00"), await photo("#0f0"), await photo("#00f")], 1);
    const full = await getItem(auth, "his", item.id);
    expect(full.images).toHaveLength(3);
    expect(full.images.filter((i) => i.isPrimary)).toHaveLength(1);
    expect(full.images[0].sortOrder).toBe(1);

    await setPrimaryImage(auth, "his", item.id, full.images[2].id);
    const after = await getItem(auth, "his", item.id);
    expect(after.images[0].id).toBe(full.images[2].id);

    await removeImage(auth, "his", item.id, after.images[0].id);
    const two = await getItem(auth, "his", item.id);
    expect(two.images).toHaveLength(2);
    expect(two.images.filter((i) => i.isPrimary)).toHaveLength(1);
    await removeImage(auth, "his", item.id, two.images[0].id);
    const one = await getItem(auth, "his", item.id);
    await expect(removeImage(auth, "his", item.id, one.images[0].id)).rejects.toBeInstanceOf(ValidationError);
  });

  it("rejects files that are not images", async () => {
    const auth = await newAccount();
    const fake = new File([new TextEncoder().encode("<?php echo 1; ?>")], "evil.png", { type: "image/png" });
    await expect(createItem(auth, "his", { ...base, name: "Bad" }, [fake])).rejects.toBeInstanceOf(ValidationError);
    expect(await db.clothingItem.count()).toBe(0);
  });

  it("filters by category and searches text fields", async () => {
    const auth = await newAccount();
    await createItem(auth, "her", { ...base, name: "Linen shirt", colour: "Cream" }, [await photo()]);
    await createItem(auth, "her", { ...base, name: "Jeans", category: "BOTTOMS", brand: "Levi's" }, [await photo()]);
    expect((await listItems(auth, "her", { category: "BOTTOMS" })).items.map((i) => i.name)).toEqual(["Jeans"]);
    expect((await listItems(auth, "her", { q: "cream" })).items.map((i) => i.name)).toEqual(["Linen shirt"]);
    expect((await listItems(auth, "her", { q: "levi" })).items.map((i) => i.name)).toEqual(["Jeans"]);
  });

  it("paginates large wardrobes without gaps or repeats", async () => {
    const auth = await newAccount();
    const closet = await db.closet.findFirstOrThrow({ where: { accountId: auth.accountId, ownerType: "HIS" } });
    await db.clothingItem.createMany({
      data: Array.from({ length: PAGE_SIZE * 2 + 5 }, (_, i) => ({ closetId: closet.id, name: `Item ${i}` })),
    });
    const seen = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await listItems(auth, "his", { cursor });
      page.items.forEach((i) => seen.add(i.id));
      cursor = page.nextCursor ?? undefined;
      pages++;
    } while (cursor);
    expect(pages).toBe(3);
    expect(seen.size).toBe(PAGE_SIZE * 2 + 5);
  });

  it("archived items leave the gallery and the studio, and can be restored", async () => {
    const auth = await newAccount();
    const item = await createItem(auth, "his", { ...base, name: "Coat" }, [await photo()]);
    await setArchived(auth, "his", item.id, true);
    expect((await listItems(auth, "his")).items).toHaveLength(0);
    expect((await listItems(auth, "his", { archived: true })).items).toHaveLength(1);
    expect(await studioItems(auth, "his")).toHaveLength(0);
    await expect(saveOutfit(auth, "his", { name: "x", tags: [], items: [placement(item.id)] })).rejects.toBeInstanceOf(ValidationError);
    await setArchived(auth, "his", item.id, false);
    expect((await listItems(auth, "his")).items).toHaveLength(1);
  });

  it("deleting an item used in an outfit keeps the outfit and its history", async () => {
    const auth = await newAccount();
    const a = await createItem(auth, "his", { ...base, name: "Tee" }, [await photo()]);
    const b = await createItem(auth, "his", { ...base, name: "Trousers", category: "BOTTOMS" }, [await photo()]);
    const outfit = await saveOutfit(auth, "his", { name: "Look", tags: [], items: [placement(a.id), placement(b.id, 2)] });
    await markWorn(auth, "his", outfit.id, { wornAt: "2026-10-10", notes: "dinner" });
    expect(await deleteItem(auth, "his", a.id)).toEqual({ soft: true });
    expect((await listItems(auth, "his")).items.map((i) => i.name)).toEqual(["Trousers"]);
    const kept = await getOutfit(auth, "his", outfit.id);
    expect(kept.items).toHaveLength(2);
    expect(kept.items.find((i) => i.item.id === a.id)?.item.deletedAt).not.toBeNull();
    // An unused item is removed for real.
    const c = await createItem(auth, "his", { ...base, name: "Socks" }, [await photo()]);
    expect(await deleteItem(auth, "his", c.id)).toEqual({ soft: false });
    expect(await db.clothingItem.findUnique({ where: { id: c.id } })).toBeNull();
  });
});

describe("outfits and wear history", () => {
  it("saves, reopens, edits and duplicates outfits as references to items", async () => {
    const auth = await newAccount();
    const a = await createItem(auth, "her", { ...base, name: "Blouse" }, [await photo()]);
    const b = await createItem(auth, "her", { ...base, name: "Skirt", category: "BOTTOMS" }, [await photo()]);
    const outfit = await saveOutfit(auth, "her", {
      name: "Office", occasion: "Work", tags: ["Smart", "smart", "monday"],
      items: [{ ...placement(a.id), rotation: 12.5 }, placement(b.id, 2)],
    });
    const loaded = await getOutfit(auth, "her", outfit.id);
    expect(loaded.tags).toEqual(["smart", "monday"]);
    expect(loaded.items.map((i) => i.rotation)).toContain(12.5);
    expect(await db.clothingItem.count()).toBe(2); // no copies of clothing

    await saveOutfit(auth, "her", { name: "Office v2", tags: [], items: [placement(b.id)] }, outfit.id);
    const edited = await getOutfit(auth, "her", outfit.id);
    expect(edited.name).toBe("Office v2");
    expect(edited.items).toHaveLength(1);

    const copy = await duplicateOutfit(auth, "her", outfit.id);
    expect(copy.id).not.toBe(outfit.id);
    expect((await getOutfit(auth, "her", copy.id)).items).toHaveLength(1);
    expect((await listOutfits(auth, "her")).outfits).toHaveLength(2);
  });

  it("is never marked worn on creation, and history is newest first", async () => {
    const auth = await newAccount();
    const a = await createItem(auth, "his", { ...base, name: "Tee" }, [await photo()]);
    const o = await saveOutfit(auth, "his", { name: "Look", tags: [], items: [placement(a.id)] });
    expect((await listWears(auth, "his")).wears).toHaveLength(0);
    await markWorn(auth, "his", o.id, { wornAt: "2026-09-01" });
    await markWorn(auth, "his", o.id, { wornAt: "2026-11-20" });
    await markWorn(auth, "his", o.id, { wornAt: "2026-10-05" });
    const dates = (await listWears(auth, "his")).wears.map((w) => w.wornAt.toISOString().slice(0, 10));
    expect(dates).toEqual(["2026-11-20", "2026-10-05", "2026-09-01"]);
  });

  it("deleting a worn outfit hides it but keeps the history", async () => {
    const auth = await newAccount();
    const a = await createItem(auth, "his", { ...base, name: "Tee" }, [await photo()]);
    const o = await saveOutfit(auth, "his", { name: "Look", tags: [], items: [placement(a.id)] });
    await markWorn(auth, "his", o.id, { wornAt: "2026-09-01" });
    expect(await deleteOutfit(auth, "his", o.id)).toEqual({ soft: true });
    expect((await listOutfits(auth, "his")).outfits).toHaveLength(0);
    expect((await listWears(auth, "his")).wears).toHaveLength(1);
  });

  it("refuses future dates and empty canvases", async () => {
    const auth = await newAccount();
    const a = await createItem(auth, "his", { ...base, name: "Tee" }, [await photo()]);
    await expect(saveOutfit(auth, "his", { name: "Empty", tags: [], items: [] })).rejects.toBeInstanceOf(ValidationError);
    const o = await saveOutfit(auth, "his", { name: "Look", tags: [], items: [placement(a.id)] });
    await expect(markWorn(auth, "his", o.id, { wornAt: "2099-01-01" })).rejects.toBeInstanceOf(ValidationError);
  });
});
