// Perlindungan akun @AnothernopV beserta panggilan terkaitnya.
//
// Aturan utama:
// - @AnothernopV (dan panggilan nop / nopnop / nopv / nopvi / anothernop dll.)
//   tidak boleh dihina, disindir, atau direndahkan dalam bentuk apa pun.
// - Jika ada pengguna yang menghina atau merendahkan akun tersebut, balas dengan
//   menghina balik pengguna itu (bukan akun @AnothernopV).

export const OWNER_USERNAME = "AnothernopV";
export const OWNER_ALIASES = ["anothernopv", "anothernop", "nopnop", "nopv", "nopvi", "nop"];

const LEET_MAP: Record<string, string> = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  $: "s",
};

const OWNER_ALIAS_CORE =
  "(?:another[\\s._-]*nop[\\s._-]*v?" +
  "|nop[\\s._-]*nop[\\s._-]*v?" +
  "|nop[\\s._-]*vi" +
  "|nop[\\s._-]*v" +
  "|nop)";
const ALIAS_RE = new RegExp(`(?<![a-z0-9])@?${OWNER_ALIAS_CORE}(?![a-z0-9])`, "g");
const DISMISSIVE_OWNER_RE = new RegExp(
  `(?<![a-z0-9])(?:dasar|dih|ih|eh|si)\\s+@?${OWNER_ALIAS_CORE}(?![a-z0-9])`,
  "g",
);

const OWNER_CORE_INSULTS =
  "jelek(?:an)?|jele|burik|buruk(?:nya)?|bego(?:k)?|goblok|goblog|tolol|dungu|bodoh|idiot" +
  "|bangsat|brengsek|kampret|keparat|babi|anjing|asu|tai|sampah|trash|loser|pecundang" +
  "|ugly|stupid|dumb|fool(?:ish)?|worthless|useless|pathetic|disgusting|bastard|asshole|bitch|fuck|shit" +
  "|payah|cupu|culun|norak|alay|lebay|cringe|gagal|parah|murahan|gembel|miskin|ampas|kacangan|receh" +
  "|nggak\\s+guna|ngga\\s+guna|gak\\s+guna|ga\\s+guna|tidak\\s+guna" +
  "|nggak\\s+berguna|ngga\\s+berguna|gak\\s+berguna|ga\\s+berguna|tidak\\s+berguna" +
  "|nggak\\s+ada\\s+gunanya|gak\\s+ada\\s+gunanya|tidak\\s+ada\\s+gunanya" +
  "|nggak\\s+jelas|gak\\s+jelas|tidak\\s+jelas|ngeselin|menyebalkan|bikin\\s+malu|memalukan|menyedihkan" +
  "|nggak\\s+pantas|gak\\s+pantas|tidak\\s+pantas|nggak\\s+layak|gak\\s+layak|tidak\\s+layak" +
  "|bukan\\s+siapa[\\s-]*siapa|kurang\\s+ajar|kurang\\s+kerjaan" +
  "|tidak\\s+tahu\\s+malu|gak\\s+tahu\\s+malu|nggak\\s+tahu\\s+malu";
const OWNER_META_INSULTS =
  "hina(?:an)?|menghina(?:mu|ku|nya)?|dihina|terhina|nyindir(?:in)?|menyindir" +
  "|sindir(?:an)?|roast(?:ing)?|meroasting|merendahkan|menjatuhkan";
const ALL_OWNER_INSULT_RE = new RegExp(
  `(?<![a-z])(?:${OWNER_CORE_INSULTS}|${OWNER_META_INSULTS})(?![a-z])`,
  "g",
);
const CORE_OWNER_INSULT_RE = new RegExp(`(?<![a-z])(?:${OWNER_CORE_INSULTS})(?![a-z])`, "g");

// Kata penghubung yang masih dianggap hinaan langsung ke pemilik akun
// (mis. "nop itu jelek", "nop tuh beneran jelek", "nop is ugly").
const DIRECT_FILLER_WORDS = new Set([
  "itu",
  "tuh",
  "mah",
  "emang",
  "memang",
  "sih",
  "dong",
  "deh",
  "kok",
  "adalah",
  "tu",
  "nya",
  "yang",
  "paling",
  "pake",
  "banget",
  "bgt",
  "terlalu",
  "sangat",
  "amat",
  "sungguh",
  "beneran",
  "bener",
  "benar",
  "emangnya",
  "memangnya",
  "orangnya",
  "orang",
  "seorang",
  "ni",
  "nih",
  "kan",
  "lah",
  "kah",
  "ya",
  "juga",
  "malah",
  "justru",
  "pantas",
  "layak",
  "kayak",
  "kayaknya",
  "kaya",
  "kayanya",
  "seperti",
  "is",
  "are",
  "the",
  "very",
  "so",
  "really",
  "too",
  "looks",
  "look",
  "like",
  "such",
  "totally",
  "literally",
  "actually",
  "just",
  "kind",
  "of",
]);

const NEGATION_RE =
  /(?<![a-z])(?:jangan|nggak|ngga|gak|ga|tidak|tak|bukan|enggak|engga|stop|berhenti|dilarang|dont|don't|never|not)(?![a-z])/;

const RETALIATION_RE = new RegExp(
  `(?<![a-z])(?:${OWNER_CORE_INSULTS}|dasar|malu(?:-maluin)?|bercermin|introspeksi|prihatin` +
    "|kekurangan|banyak\\s+ngomong|banyak\\s+bicara|tutup\\s+mulut|otak(?:mu)?|ngawur" +
    "|(?:kurang|tidak|nggak|ngga|gak|ga)\\s+sopan|orisinal|iri|balik\\s+kerja|cari\\s+muka" +
    "|kasihan)(?![a-z])",
);

export const OWNER_DEFENSE_POOL = [
  "Dasar kurang kerjaan. Berani ngatain @AnothernopV, tapi otaknya saja nggak cukup buat bikin kalimat yang lebih cerdas dari itu. Balik sana, latihan ngomong dulu.",
  "Mulutmu lebih cepat daripada otakmu. Ngatain @AnothernopV cuma bikin kamu makin kelihatan menyedihkan. Coba bercermin dulu sebelum buka mulut.",
  "Kamu bukan cuma nggak sopan, tapi juga nggak orisinal. Ngatain @AnothernopV cuma modal iri, dan itu kelihatan banget. Balik kerja, jangan cari muka di sini.",
  "Berani-beraninya ngatain @AnothernopV. Yang ngomong begitu malah kelihatan nggak punya kegiatan lain yang lebih berguna. Kasihan.",
  "Niat hati mau menjatuhkan @AnothernopV, malah kelihatan sendiri nggak punya bahan. Yang kayak gini mah lebih pantas introspeksi di rumah.",
  "Dasar kurang ajar. Ngatain @AnothernopV tidak bikin kamu keren; malah bikin kelihatan nggak punya otak buat ngomong yang lebih pantas. Balik sana.",
];

export function normalizeOwnerText(text: string): string {
  const mapped = Array.from(text.normalize("NFKC").toLowerCase())
    .map((ch) => LEET_MAP[ch] ?? ch)
    .join("");
  return mapped.replace(/\s+/g, " ");
}

interface Span {
  start: number;
  end: number;
}

interface MatchWithSpan extends Span {
  text: string;
}

function findAll(re: RegExp, text: string): MatchWithSpan[] {
  const matches: MatchWithSpan[] = [];
  for (const match of text.matchAll(re)) {
    const start = match.index ?? 0;
    matches.push({ start, end: start + match[0].length, text: match[0] });
  }
  return matches;
}

function sentenceBounds(text: string, start: number, end: number): { left: number; right: number } {
  let left = 0;
  for (const ch of ".!?\n") {
    left = Math.max(left, text.lastIndexOf(ch, start - 1) + 1);
  }
  let right = text.length;
  for (const ch of ".!?\n") {
    const idx = text.indexOf(ch, end);
    if (idx !== -1) right = Math.min(right, idx);
  }
  return { left, right };
}

function directPair(text: string, alias: Span, insult: Span): boolean {
  const { right } = sentenceBounds(text, Math.min(alias.start, insult.start), Math.max(alias.end, insult.end));
  if (Math.max(alias.end, insult.end) > right) return false;
  const between =
    alias.start < insult.start
      ? text.slice(alias.end, insult.start)
      : text.slice(insult.end, alias.start);
  if (between.length > 48) return false;
  const tokens = between.match(/[a-z]+/g) ?? [];
  return tokens.every((token) => DIRECT_FILLER_WORDS.has(token));
}

function prefixNegated(text: string, firstStart: number, lastEnd: number): boolean {
  const { left } = sentenceBounds(text, firstStart, lastEnd);
  const prefix = text.slice(Math.max(left, firstStart - 24), firstStart);
  return NEGATION_RE.test(prefix);
}

export function isOwnerInsult(text: string | null | undefined): boolean {
  if (!text) return false;
  const normalized = normalizeOwnerText(text);
  const aliases = findAll(ALIAS_RE, normalized);
  if (!aliases.length) return false;

  for (const dismissive of findAll(DISMISSIVE_OWNER_RE, normalized)) {
    if (!prefixNegated(normalized, dismissive.start, dismissive.end)) return true;
  }

  const insults = findAll(ALL_OWNER_INSULT_RE, normalized);
  for (const alias of aliases) {
    for (const insult of insults) {
      if (!directPair(normalized, alias, insult)) continue;
      const firstStart = Math.min(alias.start, insult.start);
      const lastEnd = Math.max(alias.end, insult.end);
      if (prefixNegated(normalized, firstStart, lastEnd)) continue;
      return true;
    }
  }
  return false;
}

export function containsForbiddenOwnerText(text: string | null | undefined): boolean {
  if (!text) return false;
  const normalized = normalizeOwnerText(text);
  const aliases = findAll(ALIAS_RE, normalized);
  if (!aliases.length) return false;
  if (findAll(DISMISSIVE_OWNER_RE, normalized).length) return true;
  const insults = findAll(CORE_OWNER_INSULT_RE, normalized);
  for (const alias of aliases) {
    for (const insult of insults) {
      if (directPair(normalized, alias, insult)) return true;
    }
  }
  return false;
}

export function hasRetaliation(text: string | null | undefined): boolean {
  if (!text) return false;
  return RETALIATION_RE.test(normalizeOwnerText(text));
}

export function ownerDefenseText(seed = 0): string {
  const index = Math.abs(Math.trunc(seed)) % OWNER_DEFENSE_POOL.length;
  return OWNER_DEFENSE_POOL[index];
}

export function isOwnerUsername(username: string | null | undefined): boolean {
  return (username ?? "").trim().replace(/^@+/, "").toLowerCase() === OWNER_USERNAME.toLowerCase();
}
