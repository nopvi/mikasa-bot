import { describe, expect, it } from "vitest";

import { isRandomText } from "../src/gibberish";

const RANDOM_EXAMPLE =
  "@()@)11/2)2)2($($($($(##-1:2;828!82;82;8#7#8#+2-27-27-82+32'91_01_/1'/7'/71'/72'/+:+/'+(@'9-@'08-208:28";

describe("isRandomText", () => {
  it.each([
    RANDOM_EXAMPLE,
    "@()@)11/2)2)2",
    "asdfghjkl",
    "qwertyuiop",
    "kjhgfdsa",
    "zxcvbnm",
    "asdf qwer zxcv",
    "qwe rty uio",
    "a8s7d6f5g4h3",
    "asdasdasdasd",
    "sdkfjhsdkfjh",
    "1234567890123456",
    "@@##$$%%^^&&**",
    "wkwk asdfgh",
  ])("detects random text: %s", (text) => {
    expect(isRandomText(text)).toBe(true);
  });

  it.each([
    "",
    null,
    undefined,
    "halo",
    "halo semua",
    "apa kabar?",
    "aku suka kopi",
    "nggak",
    "mantap jiwa",
    "wkwkwkwkwk",
    "hahahahaha",
    "hehehe",
    "sksksksksk",
    "awokawok",
    "12/02/2026",
    "081234567890",
    "Rp10.000",
    "2026-01-02 10:30",
    "+628123456789",
    "https://example.com/a?b=1&c=2",
    "@mikasa_bot halo",
    "=))))))",
    "!!!!!!!!!!",
    "😭😭😭😭😭😭",
    "user123",
    "a1b2",
    "1234567890",
    "nop jelek",
    "harga 5000",
    "pesan123456",
  ])("ignores normal text: %s", (text) => {
    expect(isRandomText(text)).toBe(false);
  });
});


describe("random numbers longer than 12 digits", () => {
  it.each([
    "1234567890123",
    "98765432109876543210",
    "1234 5678 9012 3456",
    "+1234567890123",
  ])("detects: %s", (text) => {
    expect(isRandomText(text)).toBe(true);
  });

  it.each(["123456789012", "081234567890", "+628123456789", "12/02/2026"])(
    "ignores 12 or fewer digits: %s",
    (text) => {
      expect(isRandomText(text)).toBe(false);
    },
  );
});
