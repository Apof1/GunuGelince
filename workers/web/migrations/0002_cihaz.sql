-- Hesaba girmiş tarayıcılar. Passkey bulutla başka cihaza geçebilir; yeni cihazı eskilerinden biri onaylar.
CREATE TABLE cihaz (
  id TEXT PRIMARY KEY,
  uye_id TEXT NOT NULL REFERENCES uye (id),
  ozet TEXT NOT NULL, -- __Host-cihaz çerezinin özeti
  ad TEXT NOT NULL,
  onayli INTEGER NOT NULL,
  sayi_ozet TEXT NOT NULL, -- onay bekleyenin ekranındaki 6 hane
  deneme INTEGER NOT NULL DEFAULT 0,
  son_ms INTEGER NOT NULL, -- son giriş
  UNIQUE (uye_id, ozet)
) STRICT;

DELETE FROM oturum; -- eski oturumların cihazı bilinmiyor: herkes bir kez yeniden girer, ilk cihaz onaysız kabul edilir
ALTER TABLE oturum ADD COLUMN cihaz_id TEXT;
CREATE INDEX oturum_cihaz ON oturum (cihaz_id);
