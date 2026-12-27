-- WITHOUT ROWID: rowid verilerek yapılan INSERT OR REPLACE başka bir mektubu sessizce ezemesin.
-- sifre en sonda: liste sorguları uzun metni diskten okumadan önceki sütunlara ulaşır.

-- Gönderildi, 5 saatlik değiştirme süresi işliyor ya da mühür (R2 + mektup tablosu) bekleniyor.
CREATE TABLE bekleyen (
  yazan_id TEXT NOT NULL,
  id TEXT NOT NULL,
  v INTEGER NOT NULL,
  yazan_ad TEXT NOT NULL,
  acilis TEXT NOT NULL,
  yazilis TEXT NOT NULL,
  okurlar TEXT NOT NULL, -- zarftaki listenin JSON'u
  anahtar_no TEXT NOT NULL,
  gonderim_ms INTEGER NOT NULL,
  muhur_ms INTEGER NOT NULL,
  muhurleniyor INTEGER NOT NULL DEFAULT 0,
  damga TEXT NOT NULL DEFAULT '', -- kasanın imzası; boş ya da yanlışsa satır yok sayılır
  kasa_acik TEXT NOT NULL,
  epk TEXT NOT NULL,
  iv TEXT NOT NULL,
  sifre TEXT NOT NULL,
  PRIMARY KEY (yazan_id, id)
) STRICT, WITHOUT ROWID;
CREATE UNIQUE INDEX bekleyen_id ON bekleyen (id); -- mektupId bütün yazanlar arasında tektir
CREATE INDEX bekleyen_muhur ON bekleyen (muhur_ms);
CREATE INDEX bekleyen_anahtar ON bekleyen (anahtar_no);

CREATE TRIGGER bekleyen_sabit BEFORE UPDATE OF yazan_id, id, gonderim_ms, muhur_ms, yazilis ON bekleyen
BEGIN SELECT RAISE(ABORT, 'bekleyen: kimlik ve sure degismez'); END;
-- Mühür işareti konduktan sonra R2'ye yazılanla satır farklılaşamaz, satır mektup olmadan kaybolamaz.
CREATE TRIGGER bekleyen_muhurleniyor BEFORE UPDATE OF v, yazan_ad, acilis, okurlar, anahtar_no, damga, kasa_acik, epk, iv, sifre ON bekleyen
WHEN OLD.muhurleniyor = 1
BEGIN SELECT RAISE(ABORT, 'bekleyen: muhurleniyor'); END;
CREATE TRIGGER bekleyen_silinemez BEFORE DELETE ON bekleyen
WHEN OLD.muhurleniyor = 1 AND NOT EXISTS (SELECT 1 FROM mektup WHERE yazan_id = OLD.yazan_id AND id = OLD.id)
BEGIN SELECT RAISE(ABORT, 'bekleyen: muhurlenmeden silinemez'); END;

-- Yedekten geri konacaklar. Doğrudan mektup'a yazılmaz: cron önce kaydın damgasını doğrular, sonra yerine koyar ve kaydı siler.
CREATE TABLE onarim (
  yazan_id TEXT NOT NULL,
  id TEXT NOT NULL,
  json TEXT NOT NULL, -- yedek dosyasının içeriği
  hazir INTEGER NOT NULL DEFAULT 1, -- parça parça yazılıyorsa bitene kadar 0: yarım kayıt "damgası tutmuyor" diye silinmesin
  PRIMARY KEY (yazan_id, id)
) STRICT, WITHOUT ROWID;
CREATE INDEX onarim_id ON onarim (id);

-- Mühürlü mektuplar. Satır bir kez yazılır; yalnızca onarim kaydı olan satır yenisiyle değiştirilebilir.
CREATE TABLE mektup (
  yazan_id TEXT NOT NULL,
  id TEXT NOT NULL,
  v INTEGER NOT NULL,
  yazan_ad TEXT NOT NULL,
  acilis TEXT NOT NULL,
  yazilis TEXT NOT NULL,
  anahtar_no TEXT NOT NULL,
  muhurlendi_ms INTEGER NOT NULL, -- 5 saatin dolduğu an (bekleyen.muhur_ms), taşındığı an değil
  damga TEXT NOT NULL DEFAULT '',
  kasa_acik TEXT NOT NULL,
  epk TEXT NOT NULL,
  iv TEXT NOT NULL,
  sifre TEXT NOT NULL,
  PRIMARY KEY (yazan_id, id)
) STRICT, WITHOUT ROWID;
CREATE UNIQUE INDEX mektup_id ON mektup (id);
CREATE INDEX mektup_acilis ON mektup (acilis); -- bildirim: günü gelenler
CREATE INDEX mektup_anahtar ON mektup (anahtar_no); -- anahtar değişti mi denetimi

CREATE TRIGGER mektup_silinemez BEFORE DELETE ON mektup
WHEN NOT EXISTS (SELECT 1 FROM onarim WHERE id = OLD.id AND hazir = 1)
BEGIN SELECT RAISE(ABORT, 'mektup silinemez'); END;
CREATE TRIGGER mektup_degismez BEFORE UPDATE ON mektup
BEGIN SELECT RAISE(ABORT, 'mektup degismez'); END;
-- INSERT OR REPLACE eski satırı silme tetikleyicisini çalıştırmadan siler, bu yüzden ekleme de denetlenir.
CREATE TRIGGER mektup_ustune_yazilamaz BEFORE INSERT ON mektup
WHEN EXISTS (SELECT 1 FROM mektup WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'mektup zaten var'); END;

CREATE TABLE okur (
  yazan_id TEXT NOT NULL,
  mektup_id TEXT NOT NULL,
  kimlik TEXT NOT NULL,
  yazan TEXT NOT NULL,
  bildir INTEGER NOT NULL,
  PRIMARY KEY (yazan_id, mektup_id, kimlik)
) STRICT, WITHOUT ROWID;
CREATE INDEX okur_kimlik ON okur (kimlik, mektup_id);

CREATE TRIGGER okur_silinemez BEFORE DELETE ON okur
WHEN NOT EXISTS (SELECT 1 FROM onarim WHERE id = OLD.mektup_id AND hazir = 1)
BEGIN SELECT RAISE(ABORT, 'okur silinemez'); END;
CREATE TRIGGER okur_degismez BEFORE UPDATE ON okur
BEGIN SELECT RAISE(ABORT, 'okur degismez'); END;
-- Okurlar AAD'de: sonradan eklenen ya da üstüne yazılan satır mektubu herkese açılmaz yapardı. INSERT OR REPLACE da burada durur.
CREATE TRIGGER okur_sonradan_eklenemez BEFORE INSERT ON okur
WHEN NOT EXISTS (SELECT 1 FROM bekleyen WHERE yazan_id = NEW.yazan_id AND id = NEW.mektup_id AND muhurleniyor = 1)
  AND NOT EXISTS (SELECT 1 FROM onarim WHERE yazan_id = NEW.yazan_id AND id = NEW.mektup_id AND hazir = 1)
BEGIN SELECT RAISE(ABORT, 'okur yalnizca muhurlenirken eklenir'); END;

-- Mektubu ilk kez açan hesaplar. Okur satırında değil: yanlış bağlanan hesabın açması doğru çocuğun zarfını etkilemesin.
CREATE TABLE acildi (
  yazan_id TEXT NOT NULL,
  mektup_id TEXT NOT NULL,
  uye_id TEXT NOT NULL,
  ms INTEGER NOT NULL,
  PRIMARY KEY (yazan_id, mektup_id, uye_id)
) STRICT, WITHOUT ROWID;
CREATE TRIGGER acildi_silinemez BEFORE DELETE ON acildi
BEGIN SELECT RAISE(ABORT, 'acildi silinemez'); END;
CREATE TRIGGER acildi_degismez BEFORE UPDATE ON acildi
BEGIN SELECT RAISE(ABORT, 'acildi degismez'); END;
CREATE TRIGGER acildi_ustune_yazilamaz BEFORE INSERT ON acildi
WHEN EXISTS (SELECT 1 FROM acildi WHERE yazan_id = NEW.yazan_id AND mektup_id = NEW.mektup_id AND uye_id = NEW.uye_id)
BEGIN SELECT RAISE(ABORT, 'acildi zaten var'); END;

-- "İleride katılacak kişi" kaydının bağlandığı hesap.
CREATE TABLE yer_bagi (
  yer_id TEXT PRIMARY KEY,
  uye_id TEXT NOT NULL,
  bagli_ms INTEGER NOT NULL,
  damga TEXT NOT NULL DEFAULT '' -- tutmuyorsa bağ yok sayılır; SQL bunu göremez, okuyan damga.ts bagTutar ile süzer
) STRICT, WITHOUT ROWID;
CREATE INDEX yer_bagi_uye ON yer_bagi (uye_id);
CREATE TRIGGER yer_bagi_degismez BEFORE UPDATE ON yer_bagi
BEGIN SELECT RAISE(ABORT, 'yer_bagi degismez'); END;

-- İşletene giden uyarılar: her türden günde en çok bir.
CREATE TABLE muhur_uyarisi (
  tur TEXT NOT NULL,
  gun TEXT NOT NULL,
  PRIMARY KEY (tur, gun)
) STRICT, WITHOUT ROWID;

-- Kasanın kendi notları: 'cron' son biten mühür turu (ms), 'tarama' en son denetlenen mektup, 'kurulum' ilk çalışma postası (denendiği gün ya da 'gitti').
CREATE TABLE kasa_durumu (
  ad TEXT PRIMARY KEY,
  deger TEXT NOT NULL
) STRICT, WITHOUT ROWID;
