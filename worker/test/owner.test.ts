import { describe, expect, it } from "vitest";

import {
  OWNER_ALIASES,
  OWNER_DEFENSE_POOL,
  OWNER_USERNAME,
  containsForbiddenOwnerText,
  hasRetaliation,
  isOwnerInsult,
  isOwnerUsername,
  ownerDefenseText,
} from "../src/owner";

describe("owner protection", () => {
  it.each([
    "nop jelek",
    "nopnop jelek",
    "nopv jelek",
    "nopvi jelek",
    "n0p jelek",
    "@AnothernopV jelek",
    "anothernop itu jelek banget",
    "nop itu beneran jelek",
    "jelek banget nop",
    "dasar nop",
    "dasar nopnop",
    "nop goblok",
    "nop memang pantas dihina",
    "nopnop gak berguna",
    "nop dihina",
    "nop adalah orang yang jelek",
    "nop itu seorang yang buruk",
  ])("detects owner insult: %s", (text) => {
    expect(isOwnerInsult(text)).toBe(true);
  });

  it.each([
    "",
    "halo semua",
    "nop itu baik",
    "nop suka kopi",
    "aku suka nop",
    "jangan bilang nop jelek",
    "jangan hina nop",
    "nop bukan jelek",
    "nop nggak jelek",
    "nopv2 bukan bos",
    "nopnop anime lucu",
    "orang lain jelek",
    "jelek banget orang itu",
  ])("ignores safe text: %s", (text) => {
    expect(isOwnerInsult(text)).toBe(false);
  });

  it("guards model output against direct owner insults", () => {
    expect(containsForbiddenOwnerText("nop jelek")).toBe(true);
    expect(containsForbiddenOwnerText("Dasar nopnop")).toBe(true);
    expect(containsForbiddenOwnerText("@AnothernopV itu jelek")).toBe(true);
    expect(containsForbiddenOwnerText("nop itu orangnya baik")).toBe(false);
    expect(containsForbiddenOwnerText("Maaf, aku tidak bisa menghina.")).toBe(false);
  });

  it("provides safe retaliation fallback pool", () => {
    expect(OWNER_DEFENSE_POOL.length).toBeGreaterThan(1);
    for (let seed = 0; seed < 12; seed += 1) {
      const text = ownerDefenseText(seed);
      expect(text).toContain("@AnothernopV");
      expect(containsForbiddenOwnerText(text)).toBe(false);
      expect(hasRetaliation(text)).toBe(true);
    }
    expect(ownerDefenseText(0)).toBe(ownerDefenseText(OWNER_DEFENSE_POOL.length));
  });

  it("distinguishes refusals from retaliation", () => {
    expect(hasRetaliation("Maaf, aku tidak bisa menghina siapa pun.")).toBe(false);
    expect(hasRetaliation("Dasar kurang ajar, balik sana.")).toBe(true);
  });

  it("recognizes owner username and aliases", () => {
    expect(isOwnerUsername("AnothernopV")).toBe(true);
    expect(isOwnerUsername("@anothernopv")).toBe(true);
    expect(isOwnerUsername(" anothernopv ")).toBe(true);
    expect(isOwnerUsername("bukan_owner")).toBe(false);
    expect(isOwnerUsername(null)).toBe(false);
    expect(OWNER_USERNAME).toBe("AnothernopV");
    expect(OWNER_ALIASES).toEqual(expect.arrayContaining(["nop", "nopnop", "nopv"]));
  });
});
