import { describe, expect, it } from "vitest";

import { containsForbiddenOwnerText } from "../src/owner";
import { TAG_ONLY_SCOLD_POOL, tagOnlyScold } from "../src/scold";

describe("tag-only scold", () => {
  it("provides a varied and safe scold pool", () => {
    expect(TAG_ONLY_SCOLD_POOL.length).toBeGreaterThan(1);
    expect(new Set(TAG_ONLY_SCOLD_POOL).size).toBe(TAG_ONLY_SCOLD_POOL.length);
    for (const line of TAG_ONLY_SCOLD_POOL) {
      expect(line.trim()).not.toBe("");
      expect(containsForbiddenOwnerText(line)).toBe(false);
    }
  });

  it("is deterministic by seed", () => {
    expect(tagOnlyScold(0)).toBe(TAG_ONLY_SCOLD_POOL[0]);
    expect(tagOnlyScold(-1)).toBe(TAG_ONLY_SCOLD_POOL[1]);
    expect(tagOnlyScold(TAG_ONLY_SCOLD_POOL.length)).toBe(TAG_ONLY_SCOLD_POOL[0]);
  });
});
