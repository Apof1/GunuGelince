-- Profil fotoğrafı: 256x256 JPEG, base64. Hesap sorguları her istekte taşımasın diye ayrı tabloda.
CREATE TABLE foto (
  uye_id TEXT PRIMARY KEY REFERENCES uye (id),
  jpeg TEXT NOT NULL
) STRICT;
