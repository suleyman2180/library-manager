# library-manager — Teknik devir ve iş planı

27 Aralık 2026 · İncelemeye hazır · [İncelenen main sürümü](https://github.com/suleyman2180/library-manager/commit/61c1b1a1fa7ccac89f35eec64d8cfd90c88f8f2a) · Çalışma dalı `handoff/repo-review-20261227-7750`

## Mevcut durum ve kanıtlar

Fihrist kitap ve üye düzenlemelerini `js/app.js` içinde yönetiyor. `js/record-manager.js` ödünç ve çöp kutusu işlemlerini içeriyor. `api.php` içindeki `book_update` ödünç sayısını ACTIVE ve OVERDUE kayıtlarından hesaplıyor. Son düzenleme değişikliğine eşlik eden `.github/workflows/lint.yml` PHP ve JavaScript sözdizimini denetliyor. Bu kontrol veri tutarlılığını ölçmüyor.

## İlk adım

İzole test veritabanına üç adetlik bir kitap ve iki üye koy. Bir aktif ve bir gecikmiş ödünç oluştur. Kitap adı değiştiğinde toplam üç, mevcut bir ve iki ödünç ilişkisi korunmalı.

## Öncelikli işler ve kabul ölçütleri

- [x] **P1 — Stok sınırını sabitle** `book_update` için toplamı önce ikiye sonra bire indirmeyi dene. İlkinde mevcut stok sıfır olmalı. İkincisinde tutarsız değer kaydedilmemeli. API yanıtı ile yenilenen liste eşleşmeli.

- [x] **P2 — Üye ve ödünç ilişkileri** `member_update` ile adı değişen kişinin geçmişini ve `loan_return` sonucunu incele. Aynı iade ikinci kez işlendiğinde stok artmamalı. Düzenlemeyi iptal etmek kalıcı değişiklik bırakmamalı.

- [x] **P3 — Geri yükleme ve CI** `deleteLoan` ve `restoreTrash` için silme, geri alma ve sayfa yenileme testi ekle. Bir işlem tek satır oluşturmalı. Sözdizimi adımlarından sonra örnek verili entegrasyon testini PR kontrolüne bağla.

## Doğrulama ve teslim

`php -l api.php`, `node --check js/app.js` ve `node --check js/record-manager.js` ile başla. Tarayıcıda kayıtları tekrar yükleyip veritabanı sonuçlarıyla karşılaştır. ISBN aramalarını sahte yanıtlarla yalıt, gerçek üye verisi kullanma.

Bu devirde yalnızca belge değişti. Bulgular seçili dosyaların statik incelemesine dayanıyor. Çalışma zamanı testleri yapılmadı. İşleri kapatırken denenen sürümü, ortamı ve beklenen sonuçla gerçekleşen sonucu kaydet.


## 1 Ocak 2027 — Ek geliştirme ve doğrulama

Onaylı devir dalında mevcut uygulamanın kitap, üye, ödünç ve çöp kutusu akışları incelendi. Ana dal ve canlı sunucu değiştirilmedi.

- P1: İzole MariaDB'de 3 kopya, 1 aktif + 1 gecikmiş ödünç; isim değişikliğinde mevcut 1 kaldı. Toplam 2 yapılınca mevcut 0, toplam 1 isteği reddedildi. Eksik kayıt ve geçersiz stok istekleri reddedildi.
- P2: Üye adı değişikliği sonrasında kişisel ödünç geçmişi ve parolası korundu. İade iki kez gönderildiğinde stok ikinci kez artmadı. İstemci artık sunucu sonucu sonrası güncel kayıtları alıyor. Ödünç uzatma, beklenen eski tarihle sunucuda tekil işlem yapıyor.
- P3: Silme/geri yükleme işlemleri veritabanı işlemi içinde; ID çakışmasında çöp kutusu verisi korunuyor. Chromium'da kitap/üye düzenleme iptali, kayıt, geri yükleme ve sayfa yenileme doğrulandı.
- Ek: Eski sekmelerin tüm kayıtları geri yazması engellendi. Kitap toplu ekleme miktarları işlemsel ve aynı işlem kimliğiyle yinelenebilir; deneme 2 + 2 stok = 4, aynı isteği tekrar gönderme ve atlama modu ek stok oluşturmadı.

Kanıt: [53120615813 numaralı başarılı CI](https://github.com/suleyman2180/library-manager/actions/runs/53120615813), `cdf94d5a5f516909e8afbd4b7d6ed6cf748216db`. PHP/MariaDB 11.8.10 API entegrasyon grubu, 7 Node testi ve 8 açık Chromium kontrolü başarılıdır. Önceki tarayıcı çalışmasındaki geçici profil dizini temizleme hatası giderildi. Dış ISBN/Gemini, CDN stil ve grafik çizimi, fiziksel cihaz, canlı cPanel ve gerçek kullanıcı verileri sınanmadı. Toplu ekleme tekrar kimliği açık sayfada korunur; sayfa kapanırsa otomatik tekrar yapılmaz. Canlı geçişte yedek alınmalı ve eski sekmeler yenilenmeli. Gelecek oturumda tamamlanmış senaryoları sırf yeni commit için tekrarlamayın; açık kalan gerçek entegrasyon veya hata varsa ele alın.


### Doğrulanmış çalışma ortamı

README rozetleri ve kurulum notu gerçek kanıta göre düzeltildi. PHP 8.2 sözdizimi ve PHP 8.3/MariaDB 11.8.10 işlem entegrasyonu [CI 53120726604](https://github.com/suleyman2180/library-manager/actions/runs/53120726604) tarafından doğrulandı. PHP 7.4, MySQL 5.7/8.0 veya canlı cPanel uyumluluğu kanıtlanmış sayılmamalı; bu ortamlarda sentetik veritabanıyla ayrı test gerekir. `config.php` Git dışında yerel olarak oluşturulur. Bu belge güncellemesi canlı veriye veya çalışma koduna dokunmadı.
