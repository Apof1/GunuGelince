-- Doğrulanmış hesap adresleri.
CREATE TABLE iletisim (
  uye_id TEXT PRIMARY KEY,
  eposta TEXT NOT NULL,
  yillik TEXT NOT NULL -- sıradaki yıllık postanın günü
) STRICT, WITHOUT ROWID;
CREATE INDEX iletisim_yillik ON iletisim (yillik);

-- Web push cihazları. sira büyük olan yenidir.
CREATE TABLE cihaz (
  sira INTEGER PRIMARY KEY,
  uye_id TEXT NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL
) STRICT;
CREATE INDEX cihaz_uye ON cihaz (uye_id);

-- Günü gelmiş her mektubun kaç aşaması (gün 0, 7, 30) sıraya kondu, sıradaki hangi gün.
CREATE TABLE takip (
  yazan_id TEXT NOT NULL,
  mektup_id TEXT NOT NULL,
  asama INTEGER NOT NULL,
  sonraki TEXT NOT NULL,
  PRIMARY KEY (yazan_id, mektup_id)
) STRICT, WITHOUT ROWID;

-- Gidecekler. Satır gönderilince silinir; bir daha planlanmamasını takip ve iletisim.yillik sağlar.
CREATE TABLE gonderim (
  sira INTEGER PRIMARY KEY,
  uye_id TEXT NOT NULL,
  hedef TEXT NOT NULL, -- '' hesabın güncel e-postası, eposta-degisti için eski adres, değilse push endpoint'i
  tur TEXT NOT NULL, -- acilis, hatirlatma, yillik, eposta-degisti
  yazan_id TEXT NOT NULL DEFAULT '',
  mektup_id TEXT NOT NULL DEFAULT '', -- mektupların ilki
  mektuplar TEXT NOT NULL DEFAULT '[]', -- tek bildirimde toplanan mektup kimlikleri, JSON
  rol TEXT NOT NULL DEFAULT '', -- yazan, okurun nesi
  yazan_ad TEXT NOT NULL DEFAULT '',
  yazilis TEXT NOT NULL DEFAULT '',
  deneme INTEGER NOT NULL DEFAULT 0,
  sonraki_ms INTEGER NOT NULL, -- hem kira hem yeniden deneme anı
  UNIQUE (uye_id, hedef, yazan_id, mektup_id) -- açılış haberi hâlâ gidememişse hatırlatması üstüne binmez
) STRICT;
CREATE INDEX gonderim_sonraki ON gonderim (sonraki_ms);
