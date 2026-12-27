-- Kurulum sürerken sayfa yenilenirse uygulamaya az önce eklenen sır geçerli kalsın; yalnızca aynı cihaza, çıkarılan cihazın bildiği sır yenisine verilmez.
ALTER TABLE authenticator ADD COLUMN bekleyen_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE authenticator ADD COLUMN bekleyen_cihaz TEXT;
