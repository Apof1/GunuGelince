// Yalnızca yerel deneme ve testler kullanır.
export const DENEME_TABLOLARI = [
  // akar_ms doluysa saat o andan beri ilerler (npm start), boşsa donuktur (testler)
  "CREATE TABLE IF NOT EXISTS deneme_saat (ms INTEGER NOT NULL, akar_ms INTEGER)",
  "CREATE TABLE IF NOT EXISTS deneme_posta (sira INTEGER PRIMARY KEY, kime TEXT, konu TEXT, metin TEXT)",
];
