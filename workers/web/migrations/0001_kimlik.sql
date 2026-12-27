-- "ozet": SHA-256, base64url. Jetonların ve kodların kendisi hiçbir tabloda yoktur.
CREATE TABLE uye (
  id TEXT PRIMARY KEY,
  ad TEXT NOT NULL,
  eposta TEXT NOT NULL UNIQUE -- küçük harf, doğrulanmış
) STRICT;

CREATE TABLE gecis (
  id TEXT PRIMARY KEY, -- passkey kimliği, base64url
  uye_id TEXT NOT NULL REFERENCES uye (id),
  ad TEXT NOT NULL,
  acik_anahtar TEXT NOT NULL, -- COSE, base64url
  sayac INTEGER NOT NULL,
  olusturma_ms INTEGER NOT NULL
) STRICT;
CREATE INDEX gecis_uye ON gecis (uye_id);

CREATE TABLE oturum (
  ozet TEXT PRIMARY KEY,
  uye_id TEXT NOT NULL REFERENCES uye (id),
  dogrulama_ms INTEGER NOT NULL,
  bitis_ms INTEGER NOT NULL,
  kurtarma INTEGER NOT NULL DEFAULT 0 -- 1: kurtarmayla açıldı, henüz yeni passkey eklenmedi
) STRICT;
CREATE INDEX oturum_uye ON oturum (uye_id);
CREATE INDEX oturum_bitis ON oturum (bitis_ms);

CREATE TABLE kurtarma_kodu (
  ozet TEXT PRIMARY KEY,
  uye_id TEXT NOT NULL REFERENCES uye (id)
) STRICT;
CREATE INDEX kurtarma_kodu_uye ON kurtarma_kodu (uye_id);

-- E-postayla kurtarma. Her istek ayrı satır: başkasının açtığı istek sahibin elindeki kodu bozamaz.
CREATE TABLE kurtarma_istegi (
  kod_ozet TEXT PRIMARY KEY, -- üye kimliğiyle birlikte özetlenir
  uye_id TEXT NOT NULL REFERENCES uye (id),
  gecerli_ms INTEGER NOT NULL, -- bundan önce kod doğru olsa da girmez
  bitis_ms INTEGER NOT NULL
) STRICT;
CREATE INDEX kurtarma_istegi_uye ON kurtarma_istegi (uye_id);
CREATE INDEX kurtarma_istegi_bitis ON kurtarma_istegi (bitis_ms);

CREATE TABLE meydan (
  ozet TEXT PRIMARY KEY, -- __Host-meydan çerezinin özeti; tarayıcıya giden challenge da budur
  amac TEXT NOT NULL CHECK (amac IN ('giris', 'gecis', 'kayit')),
  uye_id TEXT, -- kayıtta: oluşacak hesabın kimliği
  ad TEXT, -- yalnızca kayıtta
  bitis_ms INTEGER NOT NULL
) STRICT;
CREATE INDEX meydan_bitis ON meydan (bitis_ms);

-- 6 haneli e-posta kodu: kayıt ve adres değişikliği.
CREATE TABLE eposta_kodu (
  ozet TEXT PRIMARY KEY, -- __Host-kod çerezinin özeti
  amac TEXT NOT NULL CHECK (amac IN ('kayit', 'eposta')),
  uye_id TEXT, -- yalnızca adres değişikliğinde
  eposta TEXT NOT NULL,
  kod_ozet TEXT NOT NULL, -- çerezdeki jetonla tuzlu: döküm eline geçen 6 haneyi deneyerek bulamaz
  deneme INTEGER NOT NULL DEFAULT 0,
  dogrulandi INTEGER NOT NULL DEFAULT 0,
  bitis_ms INTEGER NOT NULL
) STRICT;
CREATE INDEX eposta_kodu_bitis ON eposta_kodu (bitis_ms);

CREATE TABLE posta_sayaci (
  gun INTEGER NOT NULL,
  adres TEXT NOT NULL, -- adresin ya da IP'nin özeti; '' günün toplamı
  adet INTEGER NOT NULL,
  PRIMARY KEY (gun, adres)
) STRICT;

CREATE TABLE kisi (
  id TEXT PRIMARY KEY,
  sahip TEXT NOT NULL REFERENCES uye (id),
  hedef_id TEXT NOT NULL, -- mektuptaki okur kimliği: hesap ya da "ileride katılacak kişi" (yer)
  hesap_id TEXT REFERENCES uye (id), -- yer bağlanana kadar boş
  ad TEXT NOT NULL,
  iliski TEXT NOT NULL,
  ben TEXT NOT NULL,
  dogum_tarihi TEXT,
  kayit_sahibi TEXT REFERENCES uye (id), -- yeri ilk açan; doğrudan eşleşmede boş
  bagli_ms INTEGER, -- yerin hesaba bağlandığı an
  geri_alinan TEXT, -- bağ geri alınıyor ama kasa henüz onaylamadı: eski hesap_id
  karsi_kaldirdi INTEGER NOT NULL DEFAULT 0, -- 1: kayıt yalnızca 24 saatlik geri alma için duruyor, yazılamaz
  bag_yeri TEXT, -- bu satır bir yer bağlanırken karşı tarafta açıldıysa o yer: bağ geri alınınca kalkar
  durum TEXT NOT NULL DEFAULT 'etkin' CHECK (durum IN ('etkin', 'kaldirildi'))
) STRICT;
CREATE UNIQUE INDEX kisi_tek ON kisi (sahip, hedef_id) WHERE durum = 'etkin';
CREATE UNIQUE INDEX kisi_tek_es ON kisi (sahip) WHERE durum = 'etkin' AND iliski = 'es';
CREATE INDEX kisi_hedef ON kisi (hedef_id);
CREATE INDEX kisi_hesap ON kisi (hesap_id);
CREATE INDEX kisi_bag ON kisi (bag_yeri);

CREATE TABLE esles (
  id TEXT PRIMARY KEY,
  jeton_ozet TEXT NOT NULL UNIQUE,
  kisa_ozet TEXT NOT NULL UNIQUE,
  sahip TEXT NOT NULL REFERENCES uye (id),
  iliski TEXT NOT NULL,
  ben TEXT NOT NULL,
  kisi_id TEXT REFERENCES kisi (id), -- doluysa bu yer kaydına hesap bağlanıyor
  karsi TEXT REFERENCES uye (id),
  dogrulama_ozet TEXT, -- okutanın ekranındaki 6 hane
  deneme INTEGER NOT NULL DEFAULT 0,
  durum TEXT NOT NULL DEFAULT 'bekliyor' CHECK (durum IN ('bekliyor', 'okutuldu', 'onaylandi', 'tamam')),
  bitis_ms INTEGER NOT NULL
) STRICT;
CREATE INDEX esles_sahip ON esles (sahip);
CREATE INDEX esles_bitis ON esles (bitis_ms);
