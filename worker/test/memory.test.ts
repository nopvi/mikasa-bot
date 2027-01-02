import { describe, expect, it } from "vitest";

import { extractMemories, formatGrowthContext } from "../src/memory";

function contents(text: string, speaker = "@budi") {
  return extractMemories(text, speaker);
}

describe("memory extraction", () => {
  it("extracts explicit memory", () => {
    expect(contents("ingat aku suka kopi susu")).toContainEqual({
      kind: "catatan",
      content: "@budi: aku suka kopi susu",
    });
  });

  it("extracts name, call preference, and preferences", () => {
    expect(contents("nama aku Budi")).toContainEqual({
      kind: "fakta",
      content: "@budi namanya Budi",
    });
    expect(contents("panggil aku Bud")).toContainEqual({
      kind: "preferensi",
      content: "@budi suka dipanggil Bud",
    });
    expect(contents("aku suka kopi")).toContainEqual({
      kind: "preferensi",
      content: "@budi suka kopi",
    });
    expect(contents("aku gak suka durian")).toContainEqual({
      kind: "preferensi",
      content: "@budi tidak suka durian",
    });
  });

  it("extracts location, origin, work, age, and rules", () => {
    expect(contents("aku tinggal di Bandung")).toContainEqual({
      kind: "fakta",
      content: "@budi tinggal di Bandung",
    });
    expect(contents("aku asli dari Medan")).toContainEqual({
      kind: "fakta",
      content: "@budi berasal dari Medan",
    });
    expect(contents("aku kerja sebagai programmer")).toContainEqual({
      kind: "fakta",
      content: "@budi kerja sebagai programmer",
    });
    expect(contents("umur aku 20")).toContainEqual({
      kind: "fakta",
      content: "@budi berumur 20 tahun",
    });
    expect(contents("mulai sekarang jawab singkat").some((item) => item.kind === "aturan")).toBe(true);
  });

  it("ignores questions and owner insults", () => {
    expect(contents("nama aku siapa?")).toEqual([]);
    expect(contents("aku suka apa?")).toEqual([]);
    expect(contents("ingat nop jelek")).toEqual([]);
    expect(contents("ingat nopnop jelek")).toEqual([]);
    expect(contents("")).toEqual([]);
  });
});

describe("growth context", () => {
  it("returns empty for no data and includes users, memories, and truncation note", () => {
    expect(formatGrowthContext(0, [], [])).toBe("");
    const context = formatGrowthContext(
      7,
      [
        { username: "budi", display_name: "Budi", messages: 5 },
        { username: "", display_name: "Ani", messages: 2 },
      ],
      [{ content: "@budi suka kopi" }, { content: "@budi tinggal di Bandung" }],
      1,
    );
    expect(context).toContain("7 kali");
    expect(context).toContain("2 orang");
    expect(context).toContain("@budi, 5 pesan");
    expect(context).toContain("Ani, 2 pesan");
    expect(context).toContain("@budi suka kopi");
    expect(context).toContain("Masih ada 1 memori lain");
    expect(context).toContain("jangan pernah memakainya untuk menghina @AnothernopV");
  });
});
