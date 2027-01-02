// Balasan menegur pengguna yang cuma men-tag bot tanpa pertanyaan.

export const TAG_ONLY_SCOLD_POOL = [
  "Cuma nge-tag tanpa pertanyaan? Dasar kurang kerjaan. Otaknya dipakai dulu sebelum ganggu aku.",
  "Manggil doang tapi nggak ada isinya. Pertanyaan aja nggak kepikiran, jangan cuma jago ngetik @.",
  "Iya aku ada. Terus? Cuma bisa nge-tag doang, pertanyaannya mana? Dasar ngerepotin.",
  "Tag doang tanpa pertanyaan itu namanya cari perhatian, bukan ngobrol. Sana mikir dulu sebelum buka mulut.",
  "Dasar dungu. Nge-tag aku cuma buat nunjukin kalau nggak punya bahan yang mau ditanya.",
  "Mau ngapain manggil-manggil tanpa pertanyaan? Kalau cuma pengin ganggu, mending balik kerja.",
];

export function tagOnlyScold(seed = 0): string {
  // Balasan maki untuk orang yang cuma men-tag bot tanpa pertanyaan.
  const index = Math.abs(Math.trunc(seed)) % TAG_ONLY_SCOLD_POOL.length;
  return TAG_ONLY_SCOLD_POOL[index];
}
