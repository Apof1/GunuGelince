# Mektup biçimi, sürüm 1 ("Günü Gelince")

Bu belge, uygulama yok olsa bile birinin mektupları açan bir araç yazabilmesi için var.
Gerekenler: yedek dosyası (`.json`) ve kâğıttaki anahtar. Kullanılan her şey yayımlanmış standarttır:
P-256 ECDH (NIST SP 800-56A), HKDF-SHA-256 (RFC 5869), AES-256-GCM (NIST SP 800-38D), base64url (RFC 4648, dolgusuz).

## Yedek dosyası
Yol: `mektuplar/<yazanId>/<mektupId>.json`. İçerik, tek bir JSON nesnesi:

| Alan | Anlamı |
|---|---|
| `v` | 1 |
| `mektupId`, `yazanId` | küçük harfli UUID |
| `yazanAd` | yazanın o günkü adı |
| `acilis`, `yazilis` | `YYYY-MM-DD`, Europe/Istanbul takvim günü |
| `okurlar` | okuyabilecekler: `{kimlik, yazan, bildir}` listesi, `kimlik`e göre artan sıralı. `yazan`: yazan bu okurun nesi (`kendim`, `es`, `anne`, `baba`, `cocuk`, `kiz`, `ogul`, `diger`) |
| `anahtarNo` | SHA-256(`kasaAcik` baytları) ilk 8 baytı, küçük harf hex |
| `kasaAcik` | kasanın açık anahtarı: 65 bayt, sıkıştırılmamış nokta (`04 ‖ X ‖ Y`), base64url |
| `epk` | bu mektuba özel tek kullanımlık açık anahtar, aynı biçim |
| `iv` | 12 bayt, base64url |
| `sifre` | şifreli metin ‖ 16 baytlık GCM etiketi, base64url |

Dosyada ayrıca `muhurMs` ve `damga` bulunur. Bunlar kasanın iç denetimi içindir, mektubu açmak için gerekmez, yok sayılır.

## Kâğıt anahtar
36 bayt, büyük harf hex, 4'lü gruplar: ilk 32 bayt özel anahtar `d`, son 4 bayt SHA-256(`d`) ilk 4 baytı (yazım hatası denetimi).

## Açma
1. `Z` = ECDH(`d`, `epk`), yani ortak noktanın 32 baytlık X koordinatı.
2. `info` = UTF-8 `"gunu-gelince/v1"` ‖ `epk` (65 bayt) ‖ `kasaAcik` (65 bayt).
3. `K` = HKDF-SHA-256(girdi = `Z`, tuz = boş, `info`, uzunluk = 32 bayt).
4. `AAD` = UTF-8 `gunu-gelince|v1|<mektupId>|<yazanId>|<yazanAd>|<acilis>|<yazilis>|<anahtarNo>|<okurlar>`.
   `<yazanAd>` = adın UTF-8 baytlarının base64url'i. `<okurlar>` = dosyadaki sırayla `kimlik:yazan:b`, virgülle ayrılmış; `b`, `bildir` doğruysa `1` değilse `0`.
5. Düz metin = AES-256-GCM-Aç(`K`, `iv`, `sifre`, `AAD`). Etiket 128 bit. Tutmazsa dosya bozuk ya da değiştirilmiş demektir.
6. Düz metin UTF-8 JSON'dur: `{"metin": "...", "imza": "..."}`.

Bir mektup, Europe/Istanbul'da takvim `acilis` gününe geldiğinde açılabilir.
