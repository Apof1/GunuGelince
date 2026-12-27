# Günü Gelince: tasarım

## Fikir
Uygulama bir **kapı pervazı**: ailelerin çocuğun boyunu kurşun kalemle işaretlediği yer. Aşağısı bugün, yukarısı gelecek. Mektuplar açılacakları yılın çizgisinde pervazın arkasına sıkışmış bekler; aradaki boş yıllar beklemenin kendisidir.
Gönderilen mektubun 5 saati bir **mum saatidir** (üstünde saat çizgileri olan mum). Mum bitince balmumu mühür basılır. Mühürdeki işaret hem boy çizgili bir filiz hem anahtardır; `GG` harfleri denenmedi, bu işaret küçük boyda yetiyor.

## Renk ve yazı
| Değişken | Açık | Koyu | Yer |
|---|---|---|---|
| `--duvar` | #bfd1e0 | #15233d | çivit badana, sayfa zemini |
| `--pervaz` | #f0f4f4 | #2b3d5d | boyalı ahşap |
| `--kagit` | #fbfcfb | #1f2f4c | mektup, girdi, pusula |
| `--zarf` / `--gelen` | #f7f9f9 / #365e90 | #385078 / #c3d2e3 | yazdığım / bana gelen zarf |
| `--murekkep`, `--soluk` | #1b2a4a, #3d4d68 | #edf2f8, #bccadd | yazı |
| `--mum` | #e3a030 | aynı | **yalnızca** mühür, mum, "Gönder", "Mührü kır" |
| `--kirmizi` | #931d35 | #ffa3b0 | hata, vazgeç |

- `--el` (Playwrite IS): okul el yazısı. Başlık, tarih, kişi adı, mektup ve imza. Tek ağırlık (400).
- `--okul` (Andika, 400/700): okumayı yeni öğrenenler için çizilmiş harf. Düğme, etiket, açıklama. Türkçe parçası `okul-ext-*` alt kümedir, OFL gereği iç adı `ZamanOkul`.
- Toplam 87 KB. Mektup 19 px, satır 38 px (`--satir`); kâğıt çizgisi satıra bağlıdır, ikisini ayrı değiştirme.

## Yayına kopyalanacaklar
`tasarim.css`, `fonts/`, `muhur.svg`, `mum-yumusak.svg`, `ikon.svg`, `ikonlar/`. CSS bunları **göreli** yolla ister, aynı klasörde dursunlar.
Kopyalanmayacaklar: `*.html`, `onizleme.js`, `onizleme.css`.
Önizleme: `2-raf.html?cubuk#gelen`. `?cubuk` durum listesini açar, `#durum` ekranı seçer.

## Ekranlar ve durumları
| Dosya | `#durum` |
|---|---|
| 1-karsilama | karsilama, giris, kurtarma (hata hâli), eposta-kurtarma, kayit, kod, ad, gecis, kodlar |
| 2-raf | dolu, gelen, bos, yukleniyor, hata |
| 3-yazma | dolu, bos, sinir |
| 4-alici | secili, bos |
| 5-tarih | acik, kapali (doğum tarihi yok) |
| 6-gonder | onay, bekliyor, basildi |
| 7-acilis | kapali (kendine), esten, babadan, okuma, hata |
| 8-kisiler | liste, bos, cocuk, qr, okut, kamerasiz, iliski, esles, bagla |
| 9-ayarlar | ayarlar, eposta |

Alıcı, tarihten önce gelir: yaş çizgileri seçilen çocuğun doğum tarihine bağlıdır.

## Bileşenler
- İskelet: `.ekran` + `.ust` + `.dar`; iki sütun `.iki-sutun`; dikey boşluk `.akis`; düğme grubu `.eylemler`; yan yana `.yan-yana`.
- Düğme: `.dugme`, `-ikinci`, `-mum`, `-tehlike`, `-genis`; `.baglanti`; `.ikon-dugme` (`aria-label` şart).
- Girdi: `.alan` (label + input/select + `.alan-hata`), `input.kod`, `input.kod-uzun`, `.secenek` (`.secenekler` içinde), `.salter`.
- Pervaz: `.pervaz`, `.cizgi-ad`, `.yillar > .yil`, `.bugun`, `.acilmislar`, `.yaslar > .yas`, `.kisiler > .kisi`.
- Raf zarfı: `.zarf` (yazdığım, kilitli), `.zarf-bekliyor` + `.yumusak`, `.zarf-gelen` (bana gelen), `.zarf-acilabilir`, `.zarf-yeri` (boş raf). Yazdığım kilitli zarfa dokunulmaz; gelen kilitli zarf `<button>`dur ve `#erken` pusulasını açar.
- Kâğıt: `.kagit`, `.mektup` (textarea ya da div), `.imza`, `.imza-okuma`, `.yazma-alt`. `.adres`: zarfın önü.
- Sahne: `.sahne`, `.buyuk-zarf`, `.mum > .alev`, `.geri-sayim`.
- Eşleşme: `.qr`, `.kisa-kod`, `.kamera` (içine `<video playsinline muted>`), `.eslesme`.
- Durum: `.yukleniyor`, `.not`, `.not-hata`, `.not-iyi`, `dialog.pusula` (yeniden doğrula = 9-ayarlar `#dogrula`).
- `.gizli`: yalnızca ekran okuyucuya.

## Durum sınıfları ve süreler
| Yer | Sınıf | Süre |
|---|---|---|
| `.buyuk-zarf` (gönder) | `bekliyor` → `basiliyor` → `basildi` | basma 1500 ms |
| `.can` (raf başlığı, `ek.css`) | kapalı `details`; güvenlik uyarısı varsa açık gelir, sayacı kırmızı | |
| `.buyuk-zarf` (yeni gönderildi) | `bekliyor kapaniyor`: kâğıt girer, kapak kapanır, mum damlar, alev yanar | 2700 ms, `ek.css` |
| `.buyuk-zarf` (açılış) | (yok) → `aciliyor` → okuma ekranına geç; durup kalacaksa `acik` | 2200 ms, geçiş 2400 ms |
| `.mum` | `style.setProperty("--kalan", 0..1)`, kalan / 5 saat | sürekli |
| `.sayac` | `yakin` (son 1000 karakter), `doldu` | |
| `.alan` | `hatali` + girdide `aria-invalid` | |
| `.dugme` | `yukleniyor-dugme` + `aria-busy` | |
| `.adimlar li` | `gecti` | |
| `div.mektup` | `mektup-duz` (düz harflerle oku) | |

`prefers-reduced-motion`: CSS süreleri sıfırlar, betik de beklemeden sonraki duruma geçmeli.

## Arayüz ajanı için kurallar
1. HTML'de `style=""` yok (CSP). `el.style.setProperty` serbesttir.
2. Raf `column-reverse`dir: DOM sırası bugün, sonra yıllar küçükten büyüğe. Kaydırma betiksiz bugünde başlar. Mektupsuz yıl `aria-hidden="true"` alır. Yılları en az 18 yıl ya da son mektuba kadar üret; bu yılın mektubu varsa bu yıl da bir `.yil` olur.
3. `.mum` ve `.buyuk-zarf` süstür (`aria-hidden`). Bilgi her zaman yanındaki metindedir. Geri sayım `aria-live` olmasın, her dakika okunur.
4. Mührü kırma: `Mührü kır` düğmesi klavye ve ekran okuyucu yoludur, mühre dokunmak aynı işi yapar. Animasyon `/mektup/ac` yanıtı **gelince** başlasın, beklerken düğme `yukleniyor-dugme` olsun.
5. Ekran değişince odağı `h1[tabindex="-1"]`e al.
6. `field-sizing: content` olmayan tarayıcıda textarea yüksekliğini `scrollHeight`ten ver, yoksa kâğıt içinde ikinci kaydırma çıkar.
7. Uygulama adı ekranda yalnızca karşılamadaki `.marka`da ve o sayfanın `<title>`ında geçer. Kodda tek sabitten al.
8. QR kutusu koyu temada da beyaz kalır. Buradaki QR örnektir, okunmaz.
9. Metinlerde çocuk için cinsiyet varsayma. Hazır ad: "İleride doğacak çocuğum".
