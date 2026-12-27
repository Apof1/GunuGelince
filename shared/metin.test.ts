import assert from "node:assert/strict";
import { test } from "node:test";
import { gunYaz, haberYaz, hatirlatmaYaz, yildaYaz } from "./metin.ts";

test("yıl eki okunuşa uyar", () => {
  const beklenen = [
    "2000'de 2001'de 2002'de 2003'te 2004'te 2005'te 2006'da 2007'de 2008'de 2009'da",
    "2010'da 2020'de 2030'da 2040'ta 2050'de 2060'ta 2070'te 2080'de 2090'da 2100'de",
    "2026'da 2033'te 2044'te 2126'da 2110'da",
  ];
  for (const y of beklenen.join(" ").split(" ")) assert.equal(yildaYaz(Number(y.slice(0, 4))), y);
});

test("gün yazısı", () => {
  assert.equal(gunYaz("2026-12-25"), "25 Aralık 2026");
  assert.equal(gunYaz("2044-02-01"), "1 Şubat 2044");
});

test("bildirim cümleleri", () => {
  const y = "2026-12-25";
  assert.equal(haberYaz("kendim", "Ümit", y), "2026 yılından bir mesajınız var.");
  assert.equal(haberYaz("kendim", "Ümit", y, 3), "2026 yılından 3 mesajınız var.");
  assert.equal(haberYaz("baba", "Ümit", y), "Babanız size 25 Aralık 2026'da bir mesaj gönderdi.");
  assert.equal(haberYaz("anne", "Ayşe", "2033-01-05", 2), "Anneniz size 5 Ocak 2033'te 2 mesaj gönderdi.");
  assert.equal(haberYaz("es", "Ayşe", y), "Eşiniz bugüne 25 Aralık 2026'da bir not bırakmış.");
  assert.equal(haberYaz("cocuk", "Can", y), "Çocuğunuz bugüne 25 Aralık 2026'da bir not bırakmış.");
  assert.equal(haberYaz("diger", "Ayşe", y), "Yakınınız “Ayşe” bugüne 25 Aralık 2026'da bir not bırakmış.");
  assert.equal(hatirlatmaYaz(y), "25 Aralık 2026'da size bırakılan mesaj hâlâ okunmayı bekliyor.");
});
