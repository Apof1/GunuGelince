-- Authenticator uygulaması (RFC 6238). Sır doğrulamak için gerektiğinden özet olamaz; tek başına da girdirmez, e-posta kodu da ister.
CREATE TABLE authenticator (
  uye_id TEXT PRIMARY KEY REFERENCES uye (id),
  sir TEXT, -- base32; kurulum bitene kadar boş
  bekleyen_sir TEXT, -- kurulum sürerken; eski uygulama o ana kadar çalışır
  son_adim INTEGER NOT NULL DEFAULT 0 -- kullanılan son 30 saniyelik dilim: aynı kod iki kez geçmez
) STRICT;

-- CHECK yerinde değişmiyor; satırlar en çok 40 dakika yaşadığı için tablo yeniden kuruluyor.
DROP TABLE eposta_kodu;
CREATE TABLE eposta_kodu (
  ozet TEXT PRIMARY KEY, -- __Host-kod çerezinin özeti
  amac TEXT NOT NULL CHECK (amac IN ('kayit', 'eposta', 'authenticator')),
  uye_id TEXT, -- yalnızca adres değişikliğinde
  eposta TEXT NOT NULL,
  kod_ozet TEXT NOT NULL, -- çerezdeki jetonla tuzlu: döküm eline geçen 6 haneyi deneyerek bulamaz
  deneme INTEGER NOT NULL DEFAULT 0,
  dogrulandi INTEGER NOT NULL DEFAULT 0,
  bitis_ms INTEGER NOT NULL
) STRICT;
CREATE INDEX eposta_kodu_bitis ON eposta_kodu (bitis_ms);
