# library-manager — Teknik devir ve iş planı

27 Aralık 2026 · İncelemeye hazır · [İncelenen main sürümü](https://github.com/suleyman2180/library-manager/commit/61c1b1a1fa7ccac89f35eec64d8cfd90c88f8f2a) · Çalışma dalı `handoff/repo-review-20261227-7750`

## Mevcut durum ve kanıtlar

Fihrist kitap ve üye düzenlemelerini `js/app.js` içinde yönetiyor. `js/record-manager.js` ödünç ve çöp kutusu işlemlerini içeriyor. `api.php` içindeki `book_update` ödünç sayısını ACTIVE ve OVERDUE kayıtlarından hesaplıyor. Son düzenleme değişikliğine eşlik eden `.github/workflows/lint.yml` PHP ve JavaScript sözdizimini denetliyor. Bu kontrol veri tutarlılığını ölçmüyor.

## İlk adım

İzole test veritabanına üç adetlik bir kitap ve iki üye koy. Bir aktif ve bir gecikmiş ödünç oluştur. Kitap adı değiştiğinde toplam üç, mevcut bir ve iki ödünç ilişkisi korunmalı.

## Öncelikli işler ve kabul ölçütleri

- [ ] **P1 — Stok sınırını sabitle** `book_update` için toplamı önce ikiye sonra bire indirmeyi dene. İlkinde mevcut stok sıfır olmalı. İkincisinde tutarsız değer kaydedilmemeli. API yanıtı ile yenilenen liste eşleşmeli.

- [ ] **P2 — Üye ve ödünç ilişkileri** `member_update` ile adı değişen kişinin geçmişini ve `loan_return` sonucunu incele. Aynı iade ikinci kez işlendiğinde stok artmamalı. Düzenlemeyi iptal etmek kalıcı değişiklik bırakmamalı.

- [ ] **P3 — Geri yükleme ve CI** `deleteLoan` ve `restoreTrash` için silme, geri alma ve sayfa yenileme testi ekle. Bir işlem tek satır oluşturmalı. Sözdizimi adımlarından sonra örnek verili entegrasyon testini PR kontrolüne bağla.

## Doğrulama ve teslim

`php -l api.php`, `node --check js/app.js` ve `node --check js/record-manager.js` ile başla. Tarayıcıda kayıtları tekrar yükleyip veritabanı sonuçlarıyla karşılaştır. ISBN aramalarını sahte yanıtlarla yalıt, gerçek üye verisi kullanma.

Bu devirde yalnızca belge değişti. Bulgular seçili dosyaların statik incelemesine dayanıyor. Çalışma zamanı testleri yapılmadı. İşleri kapatırken denenen sürümü, ortamı ve beklenen sonuçla gerçekleşen sonucu kaydet.
