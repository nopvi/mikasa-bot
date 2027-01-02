// Deteksi teks acak/gibberish supaya bot bisa membalas singkat "o".

const MIN_ASCII_CHARS = 6;
const LETTER_KEYBOARD_ROWS = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
const KEYBOARD_SEQUENCES = new Set<string>();
for (const row of LETTER_KEYBOARD_ROWS) {
  for (let index = 0; index < row.length - 3; index += 1) {
    const seq = row.slice(index, index + 4);
    KEYBOARD_SEQUENCES.add(seq);
    KEYBOARD_SEQUENCES.add(Array.from(seq).reverse().join(""));
  }
}

const VOWELS = new Set(["a", "e", "i", "o", "u", "y"]);
const LAUGH_RE =
  /^(?:wk|kw|sk|wok|awok|ha|he|hi|ho|hu|ke|ka|ki|ko|ku|xe|xi|xo|xa|hah|heh|hih|lol|lmao|anjay)+$/i;
const URL_RE = /(?:https?:\/\/|www\.)/i;

function isLaughter(token: string): boolean {
  return Boolean(token) && LAUGH_RE.test(token);
}

function maxConsonantRun(token: string): number {
  let best = 0;
  let run = 0;
  for (const char of token) {
    if (VOWELS.has(char)) {
      run = 0;
    } else {
      run += 1;
      if (run > best) best = run;
    }
  }
  return best;
}

function hasKeyboardSequence(token: string): boolean {
  for (let index = 0; index <= token.length - 4; index += 1) {
    if (KEYBOARD_SEQUENCES.has(token.slice(index, index + 4))) return true;
  }
  return false;
}

function isGibberishToken(token: string): boolean {
  if (token.length < 4) return false;
  if (isLaughter(token)) return false;
  if (hasKeyboardSequence(token)) return true;
  if (token.length >= 6) {
    let vowels = 0;
    for (const char of token) {
      if (VOWELS.has(char)) vowels += 1;
    }
    if (vowels / token.length <= 0.2 && maxConsonantRun(token) >= 4) return true;
    if (token.length >= 8 && new Set(token).size <= 4) return true;
    if (token.length >= 12 && maxConsonantRun(token) >= 6) return true;
  }
  return false;
}

export function isRandomText(text: string | null | undefined): boolean {
  // Apakah teks ini terlihat seperti ketikan acak (bukan kalimat wajar)?
  if (!text) return false;
  const raw = text.trim();
  if (raw.length < 4 || URL_RE.test(raw)) return false;

  const asciiChars = Array.from(raw)
    .filter((char) => char.charCodeAt(0) < 128 && !/\s/.test(char))
    .join("");
  if (asciiChars.length < MIN_ASCII_CHARS) return false;

  const chars = Array.from(asciiChars);
  const letters = chars.filter((char) => /[A-Za-z]/.test(char));
  const digits = chars.filter((char) => /[0-9]/.test(char));
  const symbols = chars.filter((char) => !/[A-Za-z0-9]/.test(char));
  const total = chars.length;
  const letterRatio = letters.length / total;
  const digitRatio = digits.length / total;
  const symbolRatio = symbols.length / total;

  if (!letters.length) {
    // Emotikon/punctuation berulang seperti "=))))))" bukan teks acak.
    if (new Set(chars).size <= 2 && !digits.length) return false;
    if (total >= 8 && symbolRatio >= 0.25) return true;
    if (digits.length && (digits.length >= 16 || (new Set(digits).size === 1 && digits.length >= 8))) {
      return true;
    }
    return false;
  }

  if (total >= 12 && symbolRatio >= 0.4 && letterRatio <= 0.4) return true;
  if (total >= 10 && digitRatio >= 0.3 && symbolRatio >= 0.2) return true;

  // Campuran huruf-angka bergantian seperti "a8s7d6f5g4h3".
  if (total >= 10 && digitRatio >= 0.3 && letterRatio >= 0.3) {
    let transitions = 0;
    let previousKind: string | null = null;
    for (const char of chars) {
      let kind: string | null = null;
      if (/[A-Za-z]/.test(char)) kind = "letter";
      else if (/[0-9]/.test(char)) kind = "digit";
      if (kind === null) continue;
      if (previousKind !== null && kind !== previousKind) transitions += 1;
      previousKind = kind;
    }
    if (transitions >= 4) return true;
  }

  const tokens = (raw.match(/[A-Za-z]+/g) ?? []).map((token) => token.toLowerCase());
  const alphaText = tokens.join("");
  if (!alphaText || isLaughter(alphaText)) return false;
  if (hasKeyboardSequence(alphaText)) return true;
  const gibberish = tokens.filter((token) => isGibberishToken(token));
  if (!gibberish.length) return false;
  const gibberishChars = gibberish.reduce((sum, token) => sum + token.length, 0);
  return gibberishChars >= Math.max(4, Math.floor(alphaText.length * 0.6));
}
