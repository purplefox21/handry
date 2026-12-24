# Handry Rehberi

Handry, Mac'ini senin yerine kullanan bir asistan. Yazarsın ya da söylersin; uygulamaları açar, düğmelere basar, form doldurur, dosya düzenler, riskli bir şey yapacaksa önce sana sorar. Kod bilmen gerekmez.

## Kurulum

1. [handry.purpfox.studio](https://handry.purpfox.studio) adresinden Handry'yi indir ve çift tıkla.
2. Açılan pencerede **Handry'yi Applications'a sürükle**.
3. Uygulamalar klasöründen Handry'yi aç.
4. **Kurulum** sayfası açılır ve seni adım adım götürür:
   - **Yapay zekân.** Claude, ChatGPT ya da Gemini; hangisinin aboneliği sende varsa. **Kur ve bağla**'ya bas, açılan pencerede hesabına gir; satır kendiliğinden yeşile döner. Biri yeter. Hiçbiri yoksa **Yapay zekâsız devam et**: basit komutlar yine çalışır.
   - **İzinler.** Gereken tek izin **Erişilebilirlik**. Ekran Kaydı, Mikrofon ve Konuşma Tanıma ekrana bakmak ve sesle konuşmak içindir.
   - **Claude / ChatGPT'ye ekle.** İsteğe bağlı: **Bağla**'ya basarsan Claude, ChatGPT ya da Cursor da Handry'yi kullanabilir; orada sohbet ederken Mac'inde iş yapabilirler.
   - **Dene.** Hazır bir komuta bas, Handry'nin ne yaptığını izle.

Yarıda bırakabilirsin (**Sonra tamamla**). Geri dönmek için: Menü › Yardım › **Kurulum…** ya da **Ayarlar › Yapay zekâ**.

Bu kadar. Xcode, Homebrew ya da terminal gerekmez.

**Ya da tek satırla.** Terminali seviyorsan bu, sürüklemeden ve "Yine de Aç" adımı olmadan aynısını yapar:

```
curl -fsSL https://handry.purpfox.studio/install.sh | sh
```

En yeni Handry'yi HTTPS ile indirir, boyutunu ve sağlamasını denetler, görüntüyü salt okunur bağlayıp içindeki uygulamayı kontrol eder (Handry mi, imzası bozulmamış mı, Handry'nin yapımcısı tarafından mı imzalanmış), Uygulamalar klasörüne kopyalar (yazamıyorsan `~/Applications`; `sudo` yok) ve eski kopyayı ancak her şey geçtikten sonra değiştirir. O uygulamanın macOS karantina işaretini kaldırır (ve söyler), sonra açar. Açık bir Handry'yi asla kapatmaz: kapatıp satırı yeniden çalıştırmanı ister. İstersen önce [betiği oku](https://handry.purpfox.studio/install.sh). Bir şey ters giderse eski Handry olduğu gibi kalır. (Mac'in dili Türkçeyse betik önemli satırları Türkçe de yazar.)

**Güncellemeler.** Handry günde bir kez yeni sürüm çıkmış mı diye bakar; çıktıysa çubukta ve ana pencerede sessiz bir satır gösterir: yenilik tek cümleyle, **İndirme sayfası** düğmesi ve **Sonra** (bir hafta görünmez). Kendiliğinden hiçbir şey indirilmez ya da kurulmaz: yeni sürümü yukarıdaki tek satırla ya da eskisi gibi sürükleyerek kurarsın. Denetim handry.purpfox.studio'dan iki küçük dosya çeker (en yeni sürüm numarası ve imzası); sürüm, kimlik ya da çerez göndermez, cevap Handry'nin içine gömülü bir anahtarla doğrulanır, yani sahte cevap yok sayılır. Günlük bakışı **Ayarlar › Genel › Güncelleme**'den kapatabilirsin; **Menü › Yardım › Güncellemeleri Denetle…** hemen bakar. Kaynaktan çalışan kopya sadece sen isteyince bakar.

Claude uygulamasında ya da Claude Code'da da kullanmak istersen: [Claude ile kullanma](#claude-ile-kullanma-mcp).

> macOS "geliştirici doğrulanamadı" derse: Sistem Ayarları › Gizlilik ve Güvenlik › en altta **Yine de Aç**. Bu uyarı sadece Apple onayı olmayan deneme sürümlerinde çıkar.

### Neye ihtiyacım var?

| | |
|---|---|
| Mac | macOS 13.5 ya da üstü; Apple silicon ve Intel |
| Google Chrome | Web işleri için. Yoksa Handry söyler |
| Bir yapay zekâ aboneliği | Claude, ChatGPT ya da Gemini. Form doldurma gibi düşünmek gereken işler için. En çok Claude ile denendi: sesli sohbet, izleyici ve ekrana bakma sadece onunla çalışır. Basit komutlar hiçbiri olmadan da çalışır |
| Jev anahtarı | İsteğe bağlı. Düğme seçme ve hızlı komutları daha akıllı yapar. **Ayarlar › Gelişmiş › Jev**'e yapıştırırsın; terminal gerekmez |

## İlk beş dakika

| Kısayol | Ne yapar |
|---|---|
| `⌥ Space` | Çentikten çubuğu açar, yazarsın. Çentikteki adaya tıklamak da açar |
| `⌥ ⇧ Space` | Basılı tut, konuş, bırak |
| "Hey Handry" | Sesle uyandırır (Ayarlar › Ses) |
| Ses modu | Menü › **Ses Modu (Sürekli Dinle)**: sürekli dinler, "Hey Handry" demen gerekmez |
| `⌥ ⇧ P` | **Kalem:** ekrana sen çiz, sonra sor |
| `⌥ Esc` | **Acil durdurma.** Her şeyi durdurur. Yeni bir komut verene kadar, en fazla 10 dakika, Handry bir şey yapmaz |
| Dock simgesi | Büyük pencereyi açar: sohbetler, zamanlayıcılar, tarifler, ayarlar |

Denemek için çubuğa şunları yaz:

- `sesi yüzde 30 yap`
- `Spotify'da lo-fi çal`
- `hesap makinesinde 12 çarpı 7 yap`
- `Hacker News'i aç, ilk 5 başlığı özetle`

## Handry nasıl çalışır?

- **Basit işler anında:** Ses, parlaklık, müzik, uygulama/klasör/proje/ayar açma, masaüstü ve pencere işleri, verilen bir yazıyı yazma, adı söylenen düğmeye basma büyük bir yapay zekâya gitmeden yapılır: çoğu zaman 0,1 saniyenin altında karar verilir, iş uygulamanın kendisi kadar sürer.
- **Bilgisayarını tanır:** Handry uygulamalarını (Türkçe ve İngilizce adlarıyla), Ayarlar bölmelerini, klasörlerini ve projelerini bilir; "Marketing'i VS Code ile aç" doğrudan olur.
- **Ekrandaki tek adımlık işler hızlı beyinle:** "Kaydet'e bas", "şuraya merhaba yaz", "yorum kutusuna tıkla" gibi, ekranda adı görünen bir şeye bir-üç basit adım: konuşan model adımı kendisi söyler, Handry hemen yapar (çubukta "Hızlı beyin"). Göndermek, silmek, ödemek, paylaşmak, yayınlamak hızlı beyinle yapılmaz; yazdıktan sonra Enter'a basmaz. Ekran az önce okunmadıysa ya da hedef ekranda yoksa iş Claude'a gider. Kapatmak için ayar `talker.act: false`.
- **Zor işler Claude ile:** Claude adımları planlar, Handry tıklar ve yazar.
- **Ekrana bakmadan okur:** Düğmeleri çoğunlukla ekran görüntüsünden değil, uygulamanın ve sayfanın kendi düğme listesinden okur. Ekran görüntüsü yedektir.
- **Düğme listesi vermeyen pencerede yazıyı okur:** Steam gibi uygulamalarda pencerede görünen kelimeleri bu Mac'te (internete çıkmadan) tanır ve adıyla tıklar: `Mağazaya tıkla`, `Kütüphaneye tıkla`, `okay kütüphanelere bir tıkla bakalım`. Yan yana duran kelimelerde (sekme satırı gibi) söylediğin kelimenin kendisine tıklar. Tanınan yazı resimden okunduğu için bazen bir harf şaşabilir; `Mağaza menüsüne tıkla` dersen menüden gider.
- **Önemli işlerde sorar, istersen sormaz:** Kaydetme, gönderme, silme gibi işlerden önce sorar (varsayılan). Menü › Mod › **Sormadan Yap** ile bunu kapatabilirsin: Handry riskli mi diye bakmadan yapar, daha hızlıdır. Sadece menüden, her seferinde bir uyarıyla açılır; sesle ya da bir web sayfasının isteğiyle açılamaz. Ödeme, satın alma, sipariş ve doğrulama kodu okuma yine sorulur. Handry'yi kapatıp açınca kendiliğinden kapanır; açıkken menü çubuğunda ⚡ görünür ve sormadan yapılan her iş "Yapılanlar"da ⚡ ile işaretlenir.
- **Öğrenir:** Claude bir işi bir kez yapınca Handry aynı işi başka ayrıntılarla Claude'suz tekrarlayabilir (para, gönderme, silme, şifre ve onay istenen işler hariç).
- **Seni tanır:** Sana dair kalıcı şeyleri ve eski konuşmaları bu Mac'te hatırlar (bkz. Hafıza).
- **Kod işini Claude Code'a verir:** "Bu projede şöyle bir sorun var, düzelt" dersen işi o projenin VS Code penceresinde Claude'a yazar; bitince haber verir.
- **Önce konuşur:** Küçük ve hızlı bir yapay zekâ (konuşan) her söylediğine hemen cevap verir; iş uzunsa arkada Claude (çalışan) yapar, sen bu arada konuşmaya devam edersin.

Büyük penceredeki düğmeden modeli seçersin: **Hızlı** çoğu iş için yeterli, **Güçlü** daha zor işler için. Hızlı'da küçük işler (ekranda bir-üç adım) önce en hızlı modelle (Haiku) denenir; olmazsa kaldığı yerden Sonnet devam eder.

**Gereksiz konuşmaz:** Bir komut başarıyla yapıldıysa Handry bir şey söylemez ("tamam" demez, kutu göstermez); ekrandaki iş cevabın kendisidir. Soru sorduğunda, bir şey olmadığında ya da sana sorması gerektiğinde konuşur. İş 4 saniyeden uzun sürerse bir kez kısaca haber verir.

**Claude'un yoksa:** Beyin seçiminde **Gemini (Antigravity)** de var: Google'ın Antigravity aracı (`brew install --cask antigravity-cli`, sonra Terminal'de `agy login`) kendi Google hesabınla çalışır, API anahtarı gerekmez. Gemini iş yapar ama Claude'dan yavaştır ve ses modundaki hızlı cevaplar (konuşan) şimdilik yalnız Claude ile çalışır. ChatGPT aboneliği (Codex) sırada.

## Konuşarak kullanma ve ses modu

### Tek akıl

Claude aboneliğin varsa Handry'ye söylediğin ve yazdığın her şeyi tek bir yapay zekâ karşılar: **tek akıl** (Claude Sonnet). Hem konuşur hem işi kendisi yapar; konuşmayı ve ekranda olanı aklında tutar.

- **Önce yine kurallar:** "sesi kıs", "Safari'yi aç", "aşağı kaydır" gibi bildiği komutlar modelsiz, hemen yapılır; tek akıl bunları sonradan duyar.
- **Gerisi tek akılda:** "ilk videoyu aç", "ikincisine tıkla", "onu kapat", "geri al", "az önce ne kaydettik?" gibi, ekrana ve konuşmaya bakmayı gerektiren şeyleri kendisi yapar ya da cevaplar. İşi yapınca "tamam" demez; sorusu, bir sorun ya da istediğin bir bilgi varsa konuşur. "Görüyor musun?", "bu ne?" gibi sorulara ekrana çizerek cevap verir.
- **Uzun işler arkada:** form doldurma, birkaç sayfalık web işi, araştırma, oyun gibi uzun işleri çalışana (aşağıda) devreder; iş sürerken seninle konuşur ama ekrana dokunmaz. "bir de …", "vazgeç, onun yerine …" ve "işi durdur" eskisi gibi çalışır. İş sürerken söylediğin ("a3'ü sür", "daha hızlı ol") işe hemen katılır, işin bitmesini beklemez; ses modunda iş sürerken adını söylemen de gerekmez.
- **O bir şey yaparken konuşursan** sözün aynı işe katılır ("bir de sesi yarıya indir"). "dur" ya da ⌥Esc yaptığını keser; konuşma kaldığı yerden sürer.
- **Hatırlar:** Handry kapanıp açılınca konuşma kaldığı yerden devam eder; çok uzayınca özetiyle yeni bir oturum başlar.
- **Ses modunda adını söylemeden ve sohbet dışında duyulan söz** önce küçük modelden (Haiku) geçer; sana söylenmediyse tek akla hiç gitmez.
- **Resmi de görür:** Kamera, video, fotoğraf ya da oyun gibi resimden ibaret bir pencere öndeyse (Photo Booth, QuickTime, YouTube…) ya da "görüyor musun", "bu ne" dersen o pencerenin görüntüsü sözünle birlikte gider; ayrıca ekran görüntüsü almasını beklemezsin. İmlecin nerede olduğunu ve altında ne olduğunu da bilir: fareyle bir şeyin üstüne gelip "bu ne", "şuna tıkla" diyebilirsin. Yeni bir pencereye geçtiğinde ilk sözünde, "şu / bu / soldaki / hangisi / nerede" dediğinde ve az önce bir şeyi adından bulamadıysa da resim gider; düğme ve yazı adları her zaman gider (hızlı ve kesin olan o). Üç kademe var, sesle değiştirilir: `gerekince bak` (varsayılan), `her zaman ekrana bak` (her sözde resim de gider; daha çok token), `resimsiz çalış`. Ayar: `pilot.sight` `auto` / `always` / `off`.
- **Göstererek cevap verir:** "Kaydet düğmesini görüyor musun", "ayarlar nerede" dersen cümle kurmak yerine o şeyi ekranda işaretler; bir resmi anlatırken şeylerin yanına kısa notlar koyar. Hangisini kastettiğinden emin olamazsa adayları ekranda 1, 2, 3 diye numaralar ve "Hangisi?" diye sorar; `iki` ya da `ikincisi` demen yeter, modele gitmeden tıklanır.
- **Sözünü üstüne almazsa:** Sohbet sürerken söylediğin bir şeyi sana ait saymazsa (odada başka biriyle konuşuyorsun sanırsa) çubukta "Duydum; bana söylenmedi sandım." yazar ve ada bir kez yanar; söylemez. O zaman adıyla söyle: "Handry, …".
- Çubukta `Tek akıl (Sonnet 5.5) · 1,8 sn` diye görünür. Ayarlar › Yapay zekâ › Kullanım'da ayrı satırdır: tur başına eski konuşandan birkaç kat fazla, bir çalışan işinden çok daha az harcar.
- Kapatmak için `~/.jevis/config.json`'a `"pilot": { "enabled": false }` yaz: aşağıdaki konuşan + çalışan düzeni geri gelir. Claude'a ulaşılamazsa Handry kendiliğinden o düzene düşer; beyin olarak Gemini seçiliyse tek akıl kullanılmaz.

### Konuşan ve çalışan (tek akıl kapalıyken)

Handry'nin önünde küçük ve hızlı bir yapay zekâ durur: **konuşan**. Çubuğa yazdığın ya da söylediğin her şey önce ona gider; yaklaşık yarım saniyede cevap verir. Asıl işi arkada **çalışan** (Claude) yapar. Böylece iş uzun sürse de Handry hemen konuşur ve iş sürerken onunla konuşmaya devam edebilirsin.

- **Sohbet ve kısa sorular:** "nasılsın?", "Avustralya'nın başkenti ne?" gibi şeyleri konuşan kendisi cevaplar, Claude'a gitmez.
- **Basit komutlar:** "sesi kıs", "Spotify'ı aç", "indirilenler klasörünü aç" konuşanı beklemeden hızlı yoldan yapılır (karar milisaniyede). Konuşan da önceki sözleri hatırlar: "onu kapat" dersen neyi kastettiğini sohbetten çıkarır ("Spotify'ı kapat"). Ses tanıma bir komutu yanlış yazarsa ("Sissifulle!") Handry onu sesinden tanır ("sesi fulle") ve tekrar sormadan yapar.
- **İş:** "masaüstündeki PDF'leri bir klasörde topla" dersen önce tek bir cümle söyler ("Tamam, topluyorum."), iş arkada başlar, bitince sonucu kısaca söyler. Çalışan sana bir şey sorarsa ("Hangi klasöre koyayım?") soruyu sesli sorar; cevabın doğrudan ona gider. İş uzarsa bir kez "Hâlâ üzerindeyim." der.
- **İş sürerken:** "ne durumda?" dersen son adımlardan cevap verir, iş durmaz. "bir de adını Raporlar koy" işe hemen katılır: Claude bir sonraki adımında görür (başka bir yapay zekâ çalışıyorsa ya da iş o sırada bittiyse, iş bitince ayrıca yapılır; önce ekrana bakar, artık anlamı yoksa yapmaz). "vazgeç, onun yerine sunumu aç" eski işi bırakıp yenisine geçer. Basit bir komut ("sesi kıs") işi beklemeden yapılır.
- **Araya girmek:** Handry konuşurken "dur" ya da "sus" dersen hemen susar, iş devam eder. "işi durdur", "vazgeç" ya da "iptal" işi durdurur. Konuşurken araya başka bir şey söylersen de susar ve seni dinler. Çubuğa yazılan "dur" eskisi gibi işi durdurur.
- **Onay kartı açıkken "evet" demek işe yaramaz:** onayı sadece ekrandaki karttan (ya da telefondan) verirsin; Handry bunu söyler.
- **Yazınca** cevap çubukta görünür, sesli söylenmez. **Sesle** sorunca sesli söyler.
- Konuşan modele ulaşılamazsa Handry bunu bir kez söyler ve eskisi gibi doğrudan yapar (önce hızlı yol, sonra Claude).

### Ses modu (sürekli dinleme)

Menü › **Ses Modu (Sürekli Dinle)** ile açılır ya da kapanır. Açıkken "Hey Handry" demene gerek yok: Handry sürekli dinler ve her cümlenin sana mı başka birine mi söylendiğine konuşan karar verir. Sana söylenmeyenlerde (telefonda konuşmak, yanındakiyle sohbet, televizyon) hiçbir şey yapmaz, çubuk da açılmaz. Sana söylenenlerde çubuk klavyeyi almadan açılır ve Handry sesli cevap verir.

- İlk açılışta Handry neyin nereye gittiğini anlatıp onayını ister. Mikrofon ve Konuşma Tanıma izinleri gerekir (macOS sorarsa karar senin).
- Açıkken menü çubuğunda 🎙 görünür, çubukta **Dinliyorum** yazar ve macOS'un mikrofon ışığı yanar.
- Kapatmak için: menü › Ses Modu, çubuktaki **Dinliyorum**'a tıklamak ya da `⌥ Esc`. Handry'yi kapatıp açınca, kapattığında açıksa yine açık gelir.
- En sağlamı adıyla başlamak: "Handry, …". Adı geçmeyen sözlerde konuşan daha temkinlidir, emin değilse hiçbir şey yapmaz; uzun süre sustuktan sonra söylenen adsız sözde hızlı yol da konuşanın kararını bekler (odadaki biri "kapat şunu" deyince bir şey kapanmasın diye). Handry az önce konuştuysa ya da bir komutunu yaptıysa (yaklaşık 25 saniye) adını söylemeden devam edebilirsin; bu sürede bildiği komutları (aç, kapat, ses, yön, kaydır, adıyla tıkla) konuşanı beklemeden hemen yapar ve ekranda adı görünen şeye kendisi tıklar. Yazı yazdıran, Claude'a gönderen ve kendiliğinden tekrar eden komutlar (`şunu yaz: …`, `dur diyene kadar …`, `her … dediğimde …`) adsız söylenince yine konuşanın kararını bekler.
- Cümlen bitince (yaklaşık 0,7 saniye susunca) Handry duyduğunu konuşana verir.
- **Sen konuşurken hazırlanır:** Handry sen daha konuşurken ya da yazarken ekrandaki adları, gerekiyorsa pencerenin resmini hazır eder; cümlen bitince bunları beklemez. Hazırlık bu Mac'te olur, yapay zekâ aboneliğinden bir şey harcamaz, hiçbir yere kaydedilmez. Adı geçmeyen, sohbet dışı oda konuşmasında ekran resmi hazırlanmaz.
- Handry kendi sesini de duyar ama onu senin sözün sanmaz: ne söylediğini bilir. Hoparlör yerine kulaklıkla daha az karışır.
- Arkada kesintisiz ses varken de (reklam, müzik, oyun sesi) konuşmanı yakalamaya çalışır; ses senin sesinden çok kısık değilse kaçırabilir, o zaman kulaklık en sağlamı. Mikrofon akışı takılırsa kendini yeniden başlatır.

**Gizlilik:**
- Ses bu Mac'te kalır: konuşma Mac'in kendi konuşma tanımasıyla yazıya çevrilir, ses kaydedilmez ve gönderilmez. (Mac bu dili cihazda tanıyamıyorsa ses, Dikte'de olduğu gibi Apple'ın sunucularına gider; Handry bunu ilk açılışta söyler.)
- Her cümlenin **yazısı**, sana mı söylendiğine karar vermek için konuşan modele gider: Claude Haiku, senin Claude aboneliğinle. Çubuğa yazdıkların da önce ona gider. Konuşan model son sözleri kısa bir oturumda hatırlar (en çok 40 söz, sonra yenisi başlar); oturum diske kaydedilmez. Tek akıl açıkken Haiku'ya yalnız adı geçmeyen, sohbet dışı sözler gider; sana söylenenler ve yazdıkların tek akla (Claude Sonnet) gider. Tek aklın oturumu (sana söylediklerin, ekranda okunan adlar, yaptıkları) kaldığı yerden devam edebilsin diye bu Mac'te, Claude Code'un kendi oturum dosyasında tutulur (`~/.claude/projects/` altında).
- Sana söylenmeyen sözler Handry'de hiçbir yere yazılmaz: sohbete, kayda ya da dosyaya. Sana söylenenler, yazdıkların gibi sohbete girer.
- Tek kelimeler ve tanımanın emin olmadığı sözler modele hiç gitmez. Adı geçmeyen sözlerden dakikada en çok 12 tanesi gider (`voice.mode.maxPerMinute`). Televizyon açıkken bu, dakikada 12 kısa model çağrısı demektir ve Claude aboneliğinin kullanım sınırından yer.
- Konuşan modeli hiç kullanmak istemezsen `~/.jevis/config.json`'a `"talker": { "enabled": false }` yaz: çubuk eskisi gibi doğrudan çalışır, ses modunda sadece adla başlayan cümleler yapılır.

## Hızlı komutlar

Bunlar Claude olmadan, anında çalışır (Jev olmasa da).

| Alan | Örnek |
|---|---|
| Ses | `sesi kıs`, `sesi biraz aç`, `sesi yüzde 40 yap`, `sesi fulle` (100), `sesi sonuna kadar kıs` (0), `sesi yarıya indir`, `sessize al` |
| Parlaklık | `parlaklığı artır`, `ekranı biraz karart`, `parlaklığı yüzde 50 yap` (Mac'in kendi ekranı) |
| Müzik | `Spotify'da Tarkan çal`, `müziği durdur`, `sonraki şarkı`, `hangi şarkı çalıyor` |
| Uygulama | `Notlar'ı aç`, `Safari'yi kapat`, `hesap makinesini aç`, `ayarları aç` |
| Klasör, dosya, proje | `indirilenler klasörünü aç`, `jev projesini aç`, `Marketing klasörünü VS Code ile aç` |
| Ayarlar | `Bluetooth ayarlarını aç`, `Wi-Fi ayarlarına git`, `ses ayarlarını aç` |
| Claude Code | `Claude oturumu aç` (VS Code'da yeni, boş bir Claude sekmesi; projeyi de söyleyebilirsin), `Claude ne durumda`, `jev'deki Claude'a şunu yaz: testleri çalıştır`, `Claude'a de ki devam et`, `perfume projesinde Claude'a şunu yaptır: giriş ekranı açılmıyor, düzelt` |
| Klavye yerine | `kopyala`, `yapıştır`, `kes`, `geri al`, `iki kere geri al`, `yinele`, `hepsini seç`, `kaydet`, `spotlight'ı aç`, `enter'a bas`, `boşluk bas`, `escape`, `tab'a bas`, `3 kere aşağı ok`, `sil`, `son kelimeyi sil` (öndeki uygulamada) |
| Kaydırma | `aşağı kaydır`, `biraz yukarı kaydır`, `çok aşağı kaydır`, `en alta in`, `en üste çık`, `sol taraftaki listeyi aşağı kaydır`, `sağdaki paneli yukarı kaydır`, `bir sayfa aşağı`, `sayfa yukarı`, `yarım sayfa aşağı`. Bir sayfa, öndeki pencerenin yüksekliğinin yaklaşık %85'idir (pencere bilinmiyorsa 800 piksel). Kaydırma hiçbir şeyi oynatmadıysa çubuk "Kaydırıldı ama bir şey oynamadı (sonuna gelmiş olabilir)" der (sesli söylemez). |
| Yakınlaştırma | `yakınlaştır`, `uzaklaştır`, `biraz yakınlaş`, `çok uzaklaştır`, `iki kere yakınlaştır`, `normal boyut`, `yazıyı büyüt` (⌘= ⌘- ⌘0; `bir daha`, `biraz daha` ve `dur diyene kadar yakınlaştır` çalışır; DaVinci Resolve gibi kendi yakınlaştırma komutu olan bir uygulama öndeyse onun komutu çalışır). `imleci büyüt` imleçtir, `pencereyi büyüt` pencereyi büyütür; `ekranı büyüt` gibi belirsiz cümleler Claude'a gider |
| Hazır mod | `eller serbest moda geç`, `günlük moda geç`, `sessiz çalışma moduna geç`, `oyun moduna geç` |
| Yönler ve oyun | `sağ`, `sola kaydır`, `sağ sağ aşağı`, `iki kere sağa sonra yukarı`, `sağ ok`. Öndeki uygulama oyun, slayt, fotoğraf ya da video programıysa (ya da sayfanın başlığında 2048, oyun, slayt gibi bir kelime varsa) ok tuşuna basılır, değilse sayfa kaydırılır. `oyun modu aç` her yönü her uygulamada ok tuşu yapar (`oyun modunu kapat`). Ses modunda bir yön dedikten sonra 30 saniye boyunca "Handry" demeden `sağ`, `aşağı`, `bir daha` yeter; cevap sesli söylenmez. |
| Tekrar | `bir daha`, `tekrar`, `iki kere daha`: az önceki basit komut (ses, parlaklık, kaydırma, yön, tuş, masaüstü, şarkı) yeniden. Göndermek, yazmak, düğmeye basmak tekrarlanmaz. |
| Dur diyene kadar | `ben dur diyene kadar aşağı kaydır`, `sürekli sağa bas`, `dur diyene kadar devam et` (az önceki komut), `yavaşça …`, `hızlı …`, `iki saniyede bir …`. `dur` deyince (adını söylemeden de) durur; yeni bir komut, öndeki uygulamanın değişmesi, ⌥Esc, 5 dakika ya da 500 tekrar da durdurur. Sadece basit, zararsız komutlar tekrarlanır (kaydırma, yön ve ok tuşları, ses, parlaklık); kapatma, silme, yapıştırma, kaydetme tekrarlanmaz. |
| Tetikleyici | `her 'sonraki' dediğimde sağ ok'a bas`, `'kes' deyince cmd+k'ye bas`, `ne zaman 'geç' desem sağa kaydır`: sonra sadece o kelimeyi söylemen yeter (ses modunda adını söylemeden de). `tetikleyiciler neler`, `'sonraki' tetikleyicisini sil`, `tetikleyicileri sil`. En çok 8 tane; sadece basit komutlar; Handry yeniden açılınca silinir. Gönder gibi riskli bir düğme her seferinde yine sorulur. |
| Tuş kısayolu | `cmd+k'ye bas`, `command shift p bas`, `3 kere cmd+z bas` |
| Biraz daha | `biraz daha`, `daha`, `10 daha artır`, `daha da kıs`, `çok daha`: az önceki ses ya da parlaklık değişikliğinin devamı; kaydırmadan sonra `daha` ya da `3 daha` yeniden kaydırır. `sesi fulle` gibi belli bir seviyeden sonra yön belli olmadığı için bir şey yapmaz, sorar. |
| Ekranı izleme | `ekranı izle`, `izlemeyi kapat`, `dakikada 60 bak`, `saniyede bir bak`, `izleme hızı oto` |
| Sessiz mod | `sessiz mod aç`, `yazarak cevap ver`, `sessiz modu kapat`, `sesli cevap ver` |
| Sadece göster | `sadece göster`, `bana göster, sen yapma`, `sadece göster modunu kapat`, `tamam artık sen yap` |
| Handry imleci | `imleci büyüt`, `imleci daha da büyüt`, `imleci küçült`, `imleci normal yap` |
| Hafıza | `bunu unutma: toplantılar salı günü`, `ne hatırlıyorsun`, `şunu unut: toplantı` (bkz. Hafıza) |
| Açık olanlar | `hangi uygulamalar açık` |
| Masaüstleri | `sağdaki masaüstüne geç`, `başka bir ekrana geç`, `masaüstü 2'ye geç` |
| Pencere ve sekme | `yeni sekme aç`, `sekmeyi kapat`, `sayfayı yenile`, `geri git`, `ileri git`, `kapattığım sekmeyi geri aç`, `tam ekran yap`, `pencereyi sola yasla`, `pencereyi kapat` (öndeki pencere), `pencereleri kapat` (öndeki uygulamanın bütün pencereleri). `yenile`, `geri git`, `ileri git`, `yeni sekme` ve sekme geçişi sadece tuşun bunu yaptığı uygulamada (tarayıcılar; Finder'da geri, ileri ve yeni sekme; Terminal'de yeni sekme) hemen yapılır; Mail gibi ⌘R'nin "Yanıtla" olduğu bir uygulamada ya da öndeki uygulama bilinmiyorsa cümle Claude'a gider. `Chrome'da yeni sekme aç` gibi uygulama adı söylenince o uygulamaya bakılır |
| Kendi tarayıcında | `Chrome'dan 2048 oyununu aç`, `Safari'den Trendyol'u aç` (adı geçen tarayıcıda, Google'da arar ya da siteyi açar; YouTube'da arama sadece izlemek ya da dinlemek istediğinde) |
| Yazma | `şunu yaz: toplantı notları` (öndeki uygulamada imlecin olduğu yere; Enter'a basmaz). İki noktalı ya da tırnaklı metin olduğu gibi yazılır; iki noktasız `şunu yaz Anna'ya cevap yaz ve gönder` gibi bir iş cümlesi yazılmaz, Claude'a gider |
| Basma | `Kaydet'e bas`, `New Session'a tıkla` (öndeki uygulamada; riskli düğmeler yine sorulur) |
| Site ve arama | `YouTube'u aç`, `github.com'a git`, `Google'da Mac kısayolları ara`. Noktalı bir ad ancak gerçek bir alan adıysa siteydi (`github.com`, `claude.ai`, `example.com.tr`); `rapor.pdf'yi aç` ve `main.py aç` dosya arar (`.py`, `.sh`, `.md`, `.zip`, `.app` gibi hem alan adı hem dosya sonu olanlar dosyadır; site demek için `main.py sitesini aç` de). Dosya bulunamazsa site açılmaz, cümle Claude'a gider |
| Not | `not al: süt al` |
| Takvim | `bugün takvimimde ne var` |
| Sistem | `karanlık modu aç`, `ekranı kilitle` |

**Birkaç adım bir cümlede:** `Safari'yi aç, sonra şunu yaz: hava durumu`, `Chrome'u aç YouTube'a gir` (araya "sonra" koymasan da), `Hesap Makinesi'ni aç ve 7'ye bas`, `Spotify'ı aç ve sesi fulle`. Adımlar sırayla yapılır, her adımın olduğuna bakılır; bir adım olmazsa yapılanlar tekrar yapılmaz, kalanını Claude devralır. Düşünme isteyen bir adım varsa ("…ve ilk 5 başlığı özetle") hepsini Claude yapar.

**Çubuktaki satır:** Her işin altında hangi yoldan yapıldığı ve sözün bitmesinden itibaren ne kadar sürdüğü yazar: `Hızlı yol · 0,2 sn`, `Hızlı yol (Jev) · 0,6 sn`, `Hızlı yol · 2 adım · 1,1 sn`, `Claude (Sonnet 5.5) · 6,2 sn`, `Konuşan model (Haiku 4.5) · 0,7 sn`, `Tek akıl (Sonnet 5.5) · 1,8 sn`. Bir şey yavaşsa bunu söyleyebilirsin.

`yarın 10'da anımsat: toplantı` ya da `cuma 3'e görüşme ekle` gibi tarih ve saat gereken işlerde Claude devreye girer.

### Video kurgu ve uygulama profilleri

Bazı uygulamalar öndeyken kısa komutlar o uygulamanın kısayoluna dönüşür ve modelsiz, hemen yapılır. DaVinci Resolve için (taslak: Handry'nin yazıldığı Mac'te Resolve kurulu değildi, gerçek programda doğrulanmadı):

| Söyle | Ne olur |
|---|---|
| `başlat`, `oynat` / `dur`, `durdur` | oynatır / durdurur |
| `kes`, `buradan kes` | oynatma çizgisinin olduğu yerden keser |
| `bir kare ileri`, `3 kare geri`, `bir saniye geri` | kare kare ya da saniye saniye gider |
| `sil`, `boşluk bırakmadan sil`, `geri al` | seçili klibi siler, geri alır |
| `12. saniyeye git`, `12. saniyeden kes`, `1 dakika 5 saniyeye git` | o zamana atlar (ve keser) |
| `giriş işaretle`, `çıkış işaretle`, `işaret koy` | işaretler |
| `renk sayfasına geç`, `kurgu sayfası`, `kaydet` | sayfa değiştirir, kaydeder |

- **Anında kelimeler:** ses modunda `dur`, `durdur`, `başlat`, `oynat`, `kes`, `buradan kes` ve `geri al` cümlenin bitmesi beklenmeden, duyulduğu an çalışır; adını söylemen gerekmez. `buradan kes` dediğinde video, sen konuşmaya başladığın ana geri alınıp oradan kesilir (en çok 3 saniye; saniyedeki kare sayısı varsayılan 25, `saniyede 30 kare` diyerek değiştirilir).
- **Kurgu penceresi:** bir kurgu komutundan sonraki 60 saniye içinde diğer komutlar da (`sil`, `bir kare ileri`…) adsız çalışır; uzun süre bir şey demediysen `Handry, sil` de. Böylece odadaki biri "sil" dedi diye klip silinmez.
- **"dur" kime?** Handry konuşuyorsa onu susturur; Handry bir iş yaparken yazarak ya da adıyla söylersen işi durdurur; onun dışında kurgu programı öndeyken videoyu durdurur.
- Zaman koduyla atlama, zaman çizgisinin 01:00:00:00'da başladığını varsayar (Resolve'un varsayılanı).
- Görerek yapılacak işler ("şu klibi sil", "bu geçişi kaldır") tek akla, pencerenin resmiyle gider; onlar birkaç saniye sürer.
- Kendi profilini `~/.jevis/profiles/` altına JSON olarak koyabilirsin. `node cli.js profile list`, `profile show davinci-resolve`, ve program açıkken `profile check davinci-resolve`: menüleri okuyup her komutun gerçekten var olup olmadığını ve kısayolunu gösterir. QuickTime Player ve IINA için küçük profiller de var.

### Handry bilgisayarını nasıl tanıyor?

Handry açılınca ve birkaç saatte bir arkada şunlara bakar: yüklü uygulamalar (Mac'in gösterdiği adlarla), Ayarlar bölmeleri, ev klasörün ile Masaüstü, Belgeler ve İndirilenler'in ilk iki katındaki klasörler, VS Code ve Claude Code'da açtığın projeler, son kullandığın dosyalar, Chrome yer imlerin ve Handry'nin Chrome'unda en çok açılan siteler. Bunları `~/.jevis/computer.json` dosyasına yazar; hiçbir yere göndermez ve hiçbir izin istemez (korunan klasörlere Spotlight üzerinden bakar). Uygulama ve proje adları ses tanımaya da verilir, böylece "Claude oturumu" "iCloud sizin" diye yazılmaz.

- Ne bildiğini görmek: `node cli.js computer`, bir adı denemek: `node cli.js computer find "indirilenler"`.
- Unutturmak: `node cli.js computer forget` (açılışta yeniden öğrenir). Hiç bakmasın: `~/.jevis/config.json` › `"computer": { "enabled": false }`; Chrome'a bakmasın: `"browser": false`.
- Claude'un bir kez yaptığı işlerden öğrendikleri büyük penceredeki tarif panelinde durur, oradan silinir. Para, gönderme, silme, şifre ya da senin onayladığın bir adım içeren işler kendiliğinden öğrenilmez.

## Web'de iş yaptırma

Handry kendi Chrome penceresini kullanır. Sitelere bir kez elle girersin, oturum kalır.

- **Form doldurma:** `bu formu şu bilgilerle doldur: …`
- **Okuma:** `bu sayfayı özetle`, `bu tablodaki fiyatları listele`
- **İndirme ve yükleme:** `faturayı indir ve Projeler klasörüne koy`, `bu dosyayı forma yükle`
- **Bekleme:** `şu yazı çıkınca devam et`
- **Önce giriş kontrolü:** `App Store Connect ve Firebase'e girişim var mı bak`: işe başlamadan hangi sitelere girmen gerektiğini söyler.
- **Sekme ve pencere:** `bunu ayrı pencerede aç`, `açık sekmeleri listele`
- **Değer kaydetme:** `bu API anahtarını Anahtar Zinciri'ne kaydet`: sayfada görünen anahtarı ya da kimliği doğrudan kaydeder.
- **İnsan gibi kullanma:** Site otomasyonu fark ederse fare yavaş ve eğrisel gider, yazı harf harf yazılır. Daha yavaş olduğu için normalde kapalıdır. `bu sitede insan gibi kullan` diyerek de açarsın.
- **Site notları:** Bir sitede gizli bir ayar bulunursa not bırakılır, o siteye dönünce not da geri gelir.

Kaydet, gönder, yayınla, sil, öde gibi riskli gördüğü düğmelerde önce sana sorar.

### App Store Connect

Handry'nin başlama sebebi bu iş: fiyat, yaş sınırı anketi, gizlilik anketi, açıklamalar ve ekran görüntüleri. `uygulamamın App Store bilgilerini doldur` de; eksik bilgileri sorar, bölüm bölüm doldurur. **İncelemeye gönder** düğmesine sadece sen açıkça istersen basar.

## Mac uygulamalarını kullanma

Spotify, Slack, VS Code, Notlar, Finder ve çoğu uygulamada düğmeleri ve menüleri adıyla kullanır. Sürükleyip bırakabilir de: bir dosyayı klasöre taşır, kaydırma çubuğunu çeker, birkaç simgeyi çerçeveyle seçer; Çöp Sepeti'ne ya da başka bir uygulamaya bırakmadan önce sorar.

Handry kullanılırken (ses modu açık, çubuk son iki dakikada kullanıldı ya da bir iş sürüyor) öndeki pencerenin düğme ve alan adlarını arkada okuyup hazır tutar; böylece Claude işe ekrana bakmakla vakit kaybetmeden başlar. Okunanlar diske yazılmaz, şifre alanlarının içeriği hiç okunmaz, Handry kullanılmıyorken hiçbir şey okunmaz. Kapatmak için ayar `screen.enabled: false`.

### Ekranı İzle modu

Menü › **Ekranı İzle** ile Handry ekrana sürekli bakar, sen onu kullanmıyorken de; böylece bir şey söylediğinde ekranı zaten biliyordur. Ne sıklıkta bakacağını sen seçersin: dakikada 180, 120, 60, 30, 15, 10, 5, 2 ya da 1 kez. **Oto**'da hızı Handry ayarlar: iş sürerken ve sen ona bir şey söylerken dakikada 120, pencere değişince 60, sakin ekranda 10, ekran uzun süre değişmezse 5 ve 2. Claude da zor bir iş için hızı geçici olarak kendisi yükseltebilir. Sesle: `ekranı izle`, `izlemeyi kapat`, `dakikada 60 bak`, `saniyede bir bak`, `izleme hızı oto`.

Açıkken düğme listesi olmayan uygulamalar (oyunlar, çizim alanları) için son ekran görüntüsü de hazır tutulur (dakikada en çok 30; `~/.jevis/screen/latest.jpg`, hep aynı dosyanın üstüne yazılır, mod kapanınca silinir). Menü çubuğunda 👁 görünür, ⌥Esc kapatır. Yüksek hızlar (120, 180) pili ve işlemciyi daha çok kullanır.

- `TextEdit'te yeni belge aç, şunu yaz: …`
- `Notlar'da "alışveriş" notunu bul`
- `Spotify'da beğendiklerimi aç`
- `Müzik'te caz listemi çal`
- `anımsatıcılarımı listele`

Oyun gibi her şeyini kendi çizen uygulamalarda ekran görüntüsüne bakar.

## Pencereler ve masaüstleri

- `Safari'yi sola, Notlar'ı sağa al`
- `bu pencereyi tam ekran yap`, `ortala`, `küçült`, `geri getir`
- `Safari, Notlar ve Slack'i yan yana diz`: üç ve daha fazla pencere ızgara gibi dizilir
- `sağdaki masaüstüne geç`, `3. masaüstüne git`
- `şu projenin penceresine git`: başka masaüstünde ya da ekranda olsa da bulur

## Dosyalar

- `İndirilenler'de son PDF'i bul`, `bu klasörde neler var`
- `bu dosyaları Faturalar diye bir klasöre taşı`
- `masaüstündeki bütün dosyaları seç`, `bu klasördeki klasörleri seç` (Finder'da seçer)
- `son değiştirdiğim dosyalar neler`, `bu dosyayı aç`
- `bu dosyayı Yedekler'e kopyala`, `adını Fatura 2026 yap`
- `bu dosyayı çöpe at`, `son yaptığını geri al`

Kurallar seni korur: hiçbir şey kalıcı silinmez, Çöp Sepeti'ne gider; üstüne yazılmaz; sadece ev klasöründe çalışır; sistem ve gizli klasörlere dokunmaz; büyük değişikliklerde önce sorar. Büyük penceredeki **Yapılanlar**'da **Son dosya işini geri al** düğmesi de vardır.

## "Nerede?" diye sor, göstersin

`karanlık mod ayarı nerede`, `bu sitede çıkış nasıl yapılır` gibi sorularda hiçbir şeye tıklamadan ekrana çizer: ok, daire, alt çizgi, kutu ve kısa bir etiket. Birkaç adım varsa sırayla gösterir. Sen tıklayınca ya da yazınca çizim kaybolur. Riskli bir adım onayını beklerken de ilgili düğmenin çevresine daire çizer.

**"Görüyor musun?" deyince çizer:** `solda kategorize edilmemişler var, görüyor musun`, `Kütüphane nerede`, `hangisi Kaydet` gibi sorularda, o şey ekranda adıyla görünüyorsa "evet" demek yerine çevresine daire çizer.

**Cevap ekranda, sorduğun şeyin yanında:** `bu ne`, `şu düğme ne işe yarıyor`, `burada ne yazıyor` gibi sorularda cevabı o şeyin yanında koyu bir kutuda yazar (kutudan o şeye ince bir çizgi gider). Tıklayınca ya da yazınca kaybolur; uzun cevap daha uzun kalır.

**Sessiz mod:** Ayarlar › Ses › **Sessiz Mod** ya da `sessiz mod aç` / `yazarak cevap ver` dersen Handry konuşmaz, söyleyeceği her şeyi ekranın üstünde, çentiğin altında bir kutuda yazar. `sessiz modu kapat` / `sesli cevap ver` ile yeniden konuşur. (`sessize al` başka şey: Mac'in sesini kapatır.)

### Ben dokununca dur: fareyi ya da klavyeyi sen alırsan Handry bırakır

Handry fareyi ya da klavyeyi gerçekten kullanırken (yazarken, sürüklerken, tıklarken, bir "dur diyene kadar" döngüsünde) sen fareye ya da klavyeye dokunursan hemen durur ve söyler: yazdığı metin yarıda kalır, basılı tuşlar ve fare düğmesi bırakılır, "Sen fareyi kullandın, o yüzden durdum" der. Ayarlar › Genel › **Ben dokununca dur** ile kapatılabilir (varsayılan açık). Küçük bir dokunuş sayılmaz: fareyi 12 pikselden az oynatmak durdurmaz; tıklama, kaydırma, daha çok hareket ya da bir tuş durdurur. ⌥Esc acil durdurmadır, buna ayrıca bakılmaz; Handry'nin kendi pencerelerine ve onay kartına yazıp basmak dokunuş sayılmaz (komutu Handry'nin çubuğuna yazman bir şeyi durdurmaz).

Durduktan sonra bir şey kilitlenmez: Handry'nin yapay zekâsı bir sonraki fare ya da klavye işine geçmeden önce senin 1,5 saniye durulmanı bekler (en çok 10 saniye), sonra "kullanıcı fareyi kullandı, ekrana yeniden bak" notuyla devam eder; sen kullanmaya devam edersen hiçbir şey yapmadan kısaca "sen kullanırken durdum" der. Senin kendi komutların ("sesi kıs", "kopyala") hiç bekletilmez; okumak, bakmak ve ekran görüntüsü de beklemez. Dinleme sadece Handry girdi kullanırken açıktır; yazdığın metin, bastığın tuş ya da tıkladığın yer hiçbir yerde tutulmaz, yalnızca "dokundun" bilgisi ve zamanı vardır. Ek izin gerekmez; uygulamada Erişilebilirlik izni yoksa özellik sessizce kapalıdır (`node cli.js doctor` söyler).

### Ben çalışırken arkada çalış (ikinci fare)

Açıkken Handry, senin pencerenin arkasındaki bir uygulamada iş yapabilir: fareni, klavyeni ve pencereni almaz, nerede çalıştığını ikinci, mor bir imleç gösterir (yazarken ve kısayolla çalışırken de). O yerin üstünde başka bir pencere varsa mor imleç görünmez, iş yine yapılır. En rahatı pencereleri yan yana koymak. Bazı adımlar (menü açmak gibi) arkadan yapılamaz; o zaman uygulamayı öne getirmek için sana sorar. O uygulamaya kendin geçersen Handry durur ve söyler.

Açıkken **senin farene hiç dokunmaz**, uygulama önde olsa bile: tıklar ve kaydırırken ikinci fareyi kullanır. Sadece gerçek fareyle olan bir iş çıkarsa (sürüklemek, ikinci fareyi kabul etmeyen bir oyun) önce kartla sorar: "Fareni kullansın mı?" Evet dersen işi yapar, fareni eski yerine koyar ve o uygulamada 10 dakika bir daha sormaz; Hayır dersen o adımı yapmaz. Bu soru Sormadan Yap açıkken de gelir. İki ekranda da böyledir.

**Ayarlar › Genel › Ben çalışırken arkada çalış** ile açılır, başta kapalıdır. Yeni bir özellik: bazı uygulamalar ve oyunlar arkadayken tıklamayı kabul etmeyebilir.

### Sadece göster modu: Handry gösterir, sen yaparsın

Bir şeyi kendin yapmayı öğrenmek ya da Handry'nin bilgisayarına dokunmamasını istiyorsan: `sadece göster`, `bana göster, sen yapma` de (ya da Menü › Mod › **Sadece Göster**). Açıkken menü çubuğunda 👆 görünür. Handry bakar, okur, ekrana çizer, bekler ve sorar; ama hiçbir şeye basmaz, yazmaz, kaydırmaz, açmaz, kapatmaz, göndermez, taşımaz, silmez, çalmaz, zamanlamaz ve ayar değiştirmez. Bu istemde değil, kodda: Handry'nin her aracı ve hızlı yolu önce bu kurala bakar; listede olmayan (yeni) araçlar da reddedilir.

`Safari'yi aç` gibi bir şey istersen nasıl yapılacağını **küçük adımlarla** gösterir: her seferinde tek adım, o adımı numarasıyla ekranda işaretler (ör. "1. Dock'taki Safari simgesine bas"), sen yapana kadar ekrana bakıp bekler, sonra sıradakini gösterir; bitince tek kısa cümleyle söyler. Adımın yeri henüz yoksa (açılacak bir pencere, bir menü) sadece önündeki adımı çizer. Her şey ekranda hazırsa birkaç adımı birden numaralı gösterebilir.

Açıkken yine çalışanlar: okumalar ("açık uygulamalar neler", "ne çalıyor", takvim ve anımsatıcı listesi, hafızada arama), Handry'nin kendi modları (sessiz mod, ekranı izle, imleç, oyun modu), durdurma ve susturma, iptal etmek. Çalışmayanlar: sesi ya da parlaklığı değiştirmek, bir uygulamayı açmak, tuş basmak, tarif oynatmak, uygulama profilleri ("kes", "dur"), anında kelimeler, tetikleyiciler, "dur diyene kadar" döngüsü, zamanlanmış güç işlemleri ve komutlar, izleyicinin tıklaması, tuşu ve fotoğrafı. Zaten çalışan bir iş, mod açıldığı anda bir sonraki adımında durur.

Çıkmak için: `tamam artık sen yap`, `sadece göster modunu kapat`. Mod yeniden başlatmada da korunur (Sessiz Mod gibi).

### Kalıcı ve takip eden etiket

Bir adın ya da skorun, hareket eden bir şeyin üstünde kalmasını isteyebilirsin: `soldaki kişinin üstüne Berat yaz`, `skoru kafamızın üstünde tut`, `bu pencerenin üstüne "bekliyor" yaz`. Etiket silinene kadar durur (tıklayınca ya da yazınca kaybolmaz), yüzü, gösterdiğin şeyi ya da düğmeyi takip eder ve sonradan güncellenir ("Berat 2"). `etiketleri kaldır` ya da `⌥ Esc` siler; penceresi kapanınca, 20 saniye bulunamayınca ya da 30 dakika sonra kendiliğinden gider; aynı anda en çok 12 etiket olur.

Takip için Handry kamerayı değil o pencerenin ekrandaki görüntüsünü izler (Ekran Kaydı izniyle, sadece takip eden etiket varken); bu sırada menü çubuğunda ekran kaydı işareti görünebilir. Yüz tanıma yoktur: sadece yüzün yeri bulunur, adı sen söylersin; görüntü saklanmaz.

### İzleyici: "izle, olunca yap"

Handry bir pencereyi senin yerine izleyip bir şey olunca harekete geçebilir: `biz taş kağıt makas oynayacağız, sürekli izle, skoru kafamızın üstünde tut, kazanan olunca fotoğraf çek`, `indirme bitince haber ver`, `video bitince söyle`, `render bitince bana söyle`. Pencere değişince (ve en geç 20 saniyede bir) o pencerenin küçük bir görüntüsüne küçük ve hızlı bir model (Haiku) bakar; bir şey olduysa söyler, etiketi günceller ya da o anın karesini fotoğraf olarak kaydeder (`~/Resimler/Handry`). Skoru Handry tutar. Bir bakış yaklaşık 1–2 saniye sürer.

- Durdurmak: `izlemeyi bırak`, `vazgeç`, DURDUR ya da `⌥ Esc`. Kendiliğinden de biter: 10 dakika sonra (istersen en çok 60), penceresi kapanınca, beklenen şey olunca.
- Ne kadar dikkatli bakacağını **Ayarlar › Ekran › "Şunu izle" işleri** belirler. **Tasarruflu** (varsayılan): görüntü durulunca tek kareye bakar; indirme, skor, mesaj gibi işlere yeter. **Hızlı:** durulmasını beklemez, son saniyelerden en çok dört kareye birlikte bakar; bir iki saniyelik anlar (el hareketi, gol, görünüp kaybolan mesaj) için. Hep hareketli görüntüde Tasarruflu'nun yaklaşık 1,5–3,5 katı harcar (tahmin). **Kapalı:** izleme işi yapılmaz, süren de biter.
- Bir oyunu izletiyorsan kuralını da söyle ("taş makası yener…"): bakan model küçük, kuralı bilince kazananı daha doğru söylüyor. Yine de yanılabilir.
- Aynı anda en çok 3 izleyici. Tıklama ve tuş ancak sen açıkça istediysen yapılır; gönderme, silme, ödeme gibi şeylere izleyici hiç basmaz.
- Görüntüler, ekran görüntüleri gibi Claude'a gider; fotoğraf dışında hiçbir şey diske yazılmaz. Şifre yöneticileri ve Anahtar Zinciri izlenmez.
- Ayarlar › Yapay zekâ › Kullanım'da "göz" satırında görünür.

### Göze sor: oyunlarda ve tekrarlı işlerde

Bir oyunu ya da aynı şeye tekrar tekrar bakmayı gerektiren bir işi (2048, bir skor, bir ilerleme çubuğu) yaptırırken Handry her adımda ekran görüntüsünü büyük modele vermek yerine küçük bir modele (Haiku) "tahtada ne var", "skor kaç" diye sorabilir; cevap kısa yazı olarak döner. İş biraz yavaşlar (adım başına yaklaşık 1 saniye) ama uzun işlerde çok daha az token harcar ve uzun oyun yarıda kalmaz. Ne zaman soracağına Claude karar verir; tıklayacağı yeri bulmak için yine kendi ekran görüntüsünü alır. Satranç tahtasında taş renklerini yanlış okuyabildiği için orada tek başına kullanılmaz. Kapatmak için ayar `eye.enabled: false`.

## Kalem: sen çiz, Claude baksın

Bir yeri daire içine alıp ya da altını çizip "bu ne?", "buraya mı basayım?" diye sorabilirsin. Claude çizdiğin yere ve altında ne olduğuna bakarak cevap verir.

1. Kalemi aç: `⌥ ⇧ P`, çentikteki adanın solundaki kalem, menü › **Kalem** ya da çubuktaki ✏️.
2. Fareyle ya da trackpad'le çiz. Çizgilerin fosforlu yeşil olur; Handry'nin kendi çizimleri hiç bu renkte olmaz. `⌘ Z` son çizgiyi geri alır, üstteki **Temizle** hepsini siler.
3. `Esc` ya da **Bitti** ile çık. Çubuk "✏️ Çizim ekli" etiketiyle açılır: sorunu yaz ya da `⌥ ⇧ Space` ile söyle. Soru çizimle birlikte gider.
4. Soruyu Handry yerine VS Code'daki açık bir Claude oturumuna sormak istersen, çubukta "ya da gönder: → oturum adı" düğmesine bas.

- Çizgiler sen silene ya da yeni bir çizime başlayana kadar ekranda kalır. Etiketteki ✕ çizimi siler.
- Kalem kapalıyken çizgiler tıklamaları engellemez, fare normal çalışır.
- İki ekranda da çalışır.
- Bir onay kartı açıkken kalem açılmaz.
- Ekran görüntüsü sadece Claude çizime bakarken alınır, `~/.jevis/marks` klasöründe kalır.

> Claude Code'da Handry'yi bu güncellemeden önce açtıysan çizime bakan araç o oturumda yoktur. Oturumda `/mcp` yazıp handry'yi yeniden bağla ya da yeni bir oturum aç. Çubuktan gönderilen soru yine de çalışır, çünkü mesajda çizimin özeti ve resimlerin yolu var.

## Zamanlayıcı ve nöbet

Sohbet kapansa da çalışır, Handry kendisi kontrol eder.

- `10 dakika sonra hatırlat: fırını kapat`
- `saat 15'te ekranı kilitle`
- `şu pencerede "bitti" yazınca bana haber ver`
- `Claude işleri bitince bilgisayarı kapat`: kapatmadan önce geri sayım gösterir, iptal edebilirsin

Hepsi büyük penceredeki ⏰ listesinde ve menü çubuğundadır, oradan iptal edilir.

## Tarifler ve öğrenme

- **Kendiliğinden öğrenme:** Claude bir işi yapınca Handry aynı işi sonraki sefer onsuz, başka ayrıntılarla yapmayı dener.
- **Tarif:** Bir işi kaydeder, tek tıkla tekrarlarsın. İçine değişken konabilir: `App Store fiyatını {fiyat} yap`.
- **Kaydetme:** Claude bir işi bitirince sohbette **Tarif olarak kaydet** düğmesi çıkar.
- Tarifler büyük penceredeki panelde durur. Claude kullanmazlar; bir adımda takılırsa Claude kaldığı yerden devam eder.

## Hafıza: Handry seni tanır

Handry sana dair kalıcı şeyleri bu Mac'te, `~/.jevis/memory` klasöründe tutar; başka hiçbir yere gitmez. Her konuşma bunları bilerek başlar.

- **Sen söylersin:** `bunu unutma: perfume-mobil müşteri işi, Flutter ile yazılıyor`, `benim adım Berat, bunu unutma`.
- **Kendisi fark eder:** Konuşurken kendinden bahsedersen ("ben genelde gece çalışırım", "kısa cevap severim") bunu not eder. Yapılanlar'da "konuşan model not etti" diye görünür.
- **Sorarsın:** `ne hatırlıyorsun`, `en önemli projem hangisiydi`, `dün ne konuşmuştuk`, `geçen hafta hangi projeyi açtırdım`. Eski konuşmalar son 100 sohbetten aranır; bulamazsa "hatırlamıyorum" der, uydurmaz.
- **Unutturursun:** `şunu unut: perfume`, `her şeyi unut`. Unutulanlar `removed.json`'da durur; yanlışlıkla sildirdiysen oradan geri alınır.
- **Şifre ve kod tutmaz:** Onlar Anahtar Zinciri'nde durur.
- Handry'ye söylenmeyen sözler (ses modunda odadaki konuşma) hafızaya da hiçbir yere de yazılmaz.

Claude Code'dan Handry'yi kullanırken de aynı hafıza açık: `memory_save`, `memory_search`, `memory_list`, `memory_forget`.

## Sohbetler

Her sohbetin kendi Claude oturumu vardır, bu yüzden `bunu`, `tekrar dene` gibi sözleri anlar. Çubuk, ses ve büyük pencere aynı sohbete yazar.

- Konu değişince `yeni sohbet` de ya da büyük penceredeki **Yeni sohbet**'e bas. 2 saat sessizlikten sonra yenisi kendiliğinden başlar.
- Eski sohbetler büyük penceredeki **Sohbetler** listesindedir.

## Ekrandaki el ve ada

- **El:** Parmaklarının üstünde yürüyen küçük bir el, Dock'ta ve pencerelerin üst kenarında gezer, Handry'nin ne yaptığını gösterir. Ayarlar › Ekran'dan gizleyebilir, boyutunu değiştirebilir ya da yerine tilkiyi seçebilirsin; uyutmak için ona sağ tıkla.
- **Ada:** Ekranın üstünde, çentiğin yanında durur. Çalışırken iki yana açılır, tıklayınca çubuk açılır. Ayarlar › Ekran'dan hep görünsün, sadece çalışırken görünsün ya da hiç görünmesin diye seçersin.
- **Handry imleci:** Handry fareyi kendisi kullanırken (tıklarken, sürüklerken) imleç Handry'nin kendi mor imlecine dönüşür ve her tıklamada mor bir halka yayılır; iş bitince senin imlecin geri gelir. Handry klavyeyle ya da faresiz çalışırken imleç hep senin imlecindir. Ayarlar › Ekran › Handry imleci: Kapalı, Handry fareyi kullanırken (varsayılan) ya da Hep; boyut Orta, Büyük, Çok büyük. Sesle: `imleci büyüt`, `imleci normal yap`. ⌥Esc ve Handry'den çıkmak imleci hemen geri getirir.

## Girişler ve şifreler

- **Şifreler Anahtar Zinciri'nde:** Kayıtlı şifreyi Handry'nin kodu kutuya yazar, yapay zekâya gönderilmez. Her şifre sadece izin verdiğin sitelerde çalışır.
- **Yeni hesap:** Kayıt olurken Handry güçlü bir şifre üretir, yazar ve Anahtar Zinciri'ne kaydeder.
- **İki adımlı kod:** Uygulama kodları (TOTP) Anahtar Zinciri'nden gelir. SMS ve Gmail'e gelen kodları her seferinde sorarak okur.
- **Otomasyona izin vermeyen siteler (Google gibi):** Handry, Chrome'u bağlantısız açar, girişi elle yaparsın, oturum kalır. Giriş ya da doğrulama gerektiğinde seni ses, bildirim ve çubukla çağırır, bir dakika sonra iMessage da atar ve bekler.
- **Şifre kaydetme:** Şimdilik terminal gerekir. Aşağıdaki komut şifreyi iki kez sorar ve ekranda göstermez. Sonra `GitHub'a github şifresiyle gir` dersin. Authenticator anahtarı da aynı komutla kaydedilir (`github-2fa` gibi bir adla). Şifre kaydetmek şart değil: sitelere elle de girebilirsin, oturum kalır.

```bash
/Applications/Handry.app/Contents/Helpers/node /Applications/Handry.app/Contents/Resources/handry/cli.js secret add github --site=github.com
```

> SMS ve Gmail kodu okuma henüz yalnızca test ortamında denendi. Kullanırken ilk seferde sonucu kontrol et.

## Telefondan kullanım (deneysel)

Tam Disk Erişimi izni ve iMessage gerekir. Bu özellik henüz gerçek telefonlarla az denendi.

- **Komut:** Kendine `Handry, sesi kıs` diye iMessage yaz, yapıp cevabı yazar. `Handry, ekranı göster` ekran görüntüsü gönderir.
- **Onay:** Mac'teki soruya 20 saniye cevap gelmezse telefona kodlu mesaj gelir; kodu yazarsan onaylanır, "hayır" dersen iptal olur.
- **Telefona gönderme:** Mac'teyken `ekranı telefonuma at` dersen ekran görüntüsü kendi adresine gelir. Başka kimseye gönderilmez.
- Sadece kendi konuşman sayılır, sadece adla başlayan yeni mesajlar çalışır.

## Claude ile kullanma (MCP)

Handry'nin kendi yapay zekâsını Kurulum sayfasında bağlarsın; bu bölüm onun için değil. Bu bölüm tersi için: Claude uygulamasında ya da Claude Code'da sohbet ederken Claude'un Handry'nin ellerini kullanması. MCP, Claude'a araç bağlama yolunun adıdır.

Bağlayınca Claude'a `Handry ile sesi yüzde 30 yap` ya da `Handry ile bu formu doldur` diyebilirsin. Onay kartları, `⌥ Esc` ve Yapılanlar kaydı aynen çalışır. Ekrana çizim, ada ve el için Handry açık olmalı.

**Kolay yol: Ayarlar › İzinler ve bağlantılar.** Büyük pencerede Ayarlar'ı aç; "Bağlantılar" bölümünde Claude Code, Claude uygulaması, ChatGPT / Codex, Gemini CLI, Antigravity ve Cursor için durum (Bağlı / Bağlı değil / Kurulu değil) ve **Bağla** / **Kaldır** düğmeleri var. Bağla'ya basınca Handry o uygulamanın ayar dosyasına sadece kendi satırını ekler (dosyanın ilk halini `.handry-backup` adıyla saklar), Kaldır sadece o satırı siler. Başka bir uygulama için "ayarı kopyala" düğmesi hazır metni verir. Bağladıktan sonra o uygulamayı yeniden başlat ve macOS Erişilebilirlik iznini ona ver. Terminalde: `node cli.js connect list`. Aşağıdaki elle yollar da çalışır.

### Claude uygulaması

1. Ekranın en üstündeki menü çubuğundan **Claude › Settings… › Developer › Edit Config**'e bas (Claude penceresinin içindeki ayarlar değil).
2. `claude_desktop_config.json` dosyasını TextEdit ile aç.
3. Dosya boşsa ya da içinde sadece `{}` varsa aşağıdaki metni yapıştır. Başka ayarlar varsa onları silme: `"handry"` bölümünü `mcpServers`'ın içine ekle, `mcpServers` yoksa onu da ekle.
4. Kaydet, Claude'dan **⌘ Q** ile çık ve yeniden aç.
5. **Sistem Ayarları › Gizlilik ve Güvenlik › Erişilebilirlik**'te **Claude**'u aç. Ekran görüntüsü de kullanacaksa **Ekran Kaydı**'nda da aç.

```json
{
  "mcpServers": {
    "handry": {
      "command": "/Applications/Handry.app/Contents/Helpers/node",
      "args": ["/Applications/Handry.app/Contents/Resources/handry/mcp/server.js"]
    }
  }
}
```

Bağlandığını görmek için mesaj kutusundaki **+** › **Connectors › Manage connectors** listesine bak; `handry` orada olmalı.

> Claude'a neden ayrıca izin? macOS izni, Handry'nin araçlarını başlatan uygulamaya sorar. Bunları Claude başlattığı için Handry'ye verdiğin izin burada sayılmaz.

### Claude Code

Terminalde şunları çalıştır. İkinci komut `✔ Connected` yazmalı. Handry bundan sonra bütün projelerinde açık olur.

```bash
claude mcp add --scope user handry -- /Applications/Handry.app/Contents/Helpers/node /Applications/Handry.app/Contents/Resources/handry/mcp/server.js
claude mcp get handry
```

Erişilebilirlik iznini Claude Code'u çalıştırdığın uygulamaya ver: Terminal ya da Visual Studio Code.

Handry `/Applications`'ta değilse (örneğin ev klasöründeki Uygulamalar'daysa) iki yöntemde de yolları ona göre değiştir.

## Güvenlik: Handry ne yapmaz?

- **Riskli gördüğü adımda sorar.** Gönderme, yayınlama, silme, ödeme, fiyat değiştirme gibi adımlarda ekranın üstünde bir kart açılır. "Hayır" dersen durur ve başka yol aramaz. Kartı sadece senin tıklaman cevaplar; kart açıkken Handry'nin elleri ekrana dokunmaz.
- **"Bu sitede hep":** Sürekli sorulan bir düğme için seçebilirsin. Para, sipariş, silme ve dışarıya giden şeyler (gönder, yayınla, paylaş, davet) hiç hatırlanmaz.
- **Riski yapay zekâ ya da kurallar seçer,** bu yüzden kaçırabilir. Önemli işlerde ekrana bak; `⌥ Esc` her zaman durdurur.
- **Sayfadaki yazılar komut sayılmaz.** Bir sitenin asistanı yönlendirmeye çalışan yazıları gizlenir.
- **Onay kartına başka program basamaz.** "Evet" ve "Bu sitede hep" sadece gerçek bir fare tıklaması ya da klavye tuşuyla çalışır; başka bir programın ya da yapay zekâ ajanının gönderdiği tıklama ya da erişilebilirlik basışı kartı onaylamaz (kart açık kalır ve "fareyle ya da klavyeyle bas" der). "Hayır"a her şey basabilir. VoiceOver ya da Anahtar Denetimi kullanıyorsan açıkken onların basışı kabul edilir. Ses Denetimi ve uzaktan ekran paylaşımı tanınmaz: orada fareyle ya da klavyeyle bas, ya da telefondan onayla. Kart açıldıktan sonraki ilk saniyenin dörtte biri tıklamalar sayılmaz. Onayladıktan sonra ekran değiştiyse (başka pencere, başka düğme) Handry basmaz, modele yeniden okumasını söyler.
- **Ekrandaki ve dosyalardaki yazılar komut sayılmaz.** Pencerelerden, görülen yazıdan, dosyalardan, site notlarından ve hafızadan gelen yazı modele "veri" diye işaretli bir blokta gider; içinde yapay zekâya emir veren bir satır varsa önüne bir uyarı konur (silinmez). Bir model hafızaya ya da site notuna emir gibi okunan bir şey yazamaz (sen kendin söylersen yazılır) ve ekrana senden şifre, kod, kart numarası isteyen ya da terminal komutu çalıştırmanı söyleyen yazı çizemez.
- **Takılan işe fren.** Model bir tıklamayı, tuşu ya da beklemeyi tekrar tekrar yapıyor ve ekranda hiçbir şey değişmiyorsa Handry üçüncüde ona durup yeniden bakmasını söyler, dördüncüde aynı hareketi reddeder, altıncıda işi durdurur ve sana neye takıldığını tek kısa satırla söyler. Kaydırma, ok tuşları, oyunlar, ses, müzik, dosyalar ve senin kendi söylediğin komutlar asla frenlenmez. `⌥ Esc` yine her şeyi hemen durdurur. Ayar: yapılandırmada `brake`; tek çalıştırmada `JEVIS_BRAKE=off`.
- **Her şey kaydedilir:** Kim, ne yaptı, sonuç ne oldu, sana soruldu mu. Büyük pencerede **Yapılanlar** bölümünde görürsün. Şifreler kayda yazılmaz.

## Ayarlar

| Nerede | Ne |
|---|---|
| Menü › Mod | Hazır ayarlar, tek seçimle: **Günlük** (sadece çağırınca dinler), **Eller Serbest** (sürekli dinler, ekranı izler, sesli cevap), **Sessiz Çalışma** (aynısı, cevap ekrana yazılır), **Oyun** (sürekli dinler, cevap yazılı, yönler ok tuşu). Elle bir ayarı değiştirirsen "Özel" görünür. Sormadan Yap hiçbir modla açılmaz. Sadece Göster ve Sormadan Yap da bu menüde. |
| Menü › Ses Modu (Sürekli Dinle) | Sürekli dinler; açıkken menü çubuğunda 🎙 |
| Menü › Ekranı İzle | Aç / kapat; ne sıklıkta bakacağı Ayarlar › Ekran'da |
| Menü › Ben Çalışırken Arkada Çalış | İşini arkadaki uygulamada yapar; fareni, klavyeni ve pencereni almaz |
| Menü › Ben Dokununca Dur | Handry fareyi ya da klavyeyi kullanırken dokunursan bırakır |
| Menü › Sessiz Mod | Konuşmaz, cevabı ekrana yazar |
| Menü › "Şunu İzle" İşleri | Kapalı / Tasarruflu / Hızlı |
| Menü › Kalem | Ekrana çizip sormak (`⌥ ⇧ P`) |
| Menü › Ayarlar… | Bütün anahtarlar, altı sekmede (aşağıda). Çoğunun yanında küçük bir çizim var: fareyi satırın üstüne getirince oynar ve ne yaptığını gösterir (siyah imleç sensin, mor imleç Handry) |
| Menü › Yardım | Rehber, Kurulum, İzinler, güncelleme denetimi, sunucuyu yeniden başlatma |
| Ayarlar › Genel | Mod kartları, Ben dokununca dur, Ben çalışırken arkada çalış, Sadece Göster, dil, Mac açılınca başlat, güncelleme |
| Ayarlar › Ses | Sürekli dinle, "Hey Handry", dinlerken çubuğu göster, Sessiz Mod, Handry'nin sesi |
| Ayarlar › Ekran | Ekranı izle ve sıklığı, "Şunu izle" işleri (Kapalı / Tasarruflu / Hızlı), Handry imleci, çentikteki ada, ekranda gezen el ya da tilki |
| Ayarlar › Yapay zekâ | İşleri hangi yapay zekânın yapacağı, Kurulum sayfası, model, kullanım |
| Ayarlar › İzinler ve bağlantılar | macOS izinleri; Claude ve ChatGPT'nin Handry'yi kullanması (MCP); durum |
| Ayarlar › Gelişmiş | Hızlı yol, düşünme seviyesi, Jev anahtarı, sunucuyu yeniden başlatma, tarayıcıda açma |
| "ücretsiz" / "aboneliğinden yer" | Ayarlar'da bir anahtarın yanında: açık kalması yapay zekâ aboneliğinden harcar mı |

### Gemini sesi (isteğe bağlı)

Handry Mac'in sesiyle konuşur. İstersen onun yerine Google'ın Gemini seslerinden biriyle konuşabilir:

1. **Google AI Studio**'dan (aistudio.google.com › Get API key) ücretsiz bir API anahtarı al. `AIza…` ile başlar.
2. Handry'de **Ayarlar › Ses**: anahtarı yapıştır, **Anahtarı kaydet**'e bas. Anahtar Mac'inin Anahtar Zinciri'ne gider; Handry ondan sadece `Kayıtlı ••••1234` gösterir. **Anahtarı kaldır** siler (Handry Mac'in sesine döner).
3. **Gemini**'yi seç, bir ses (varsayılan Kore; Puck, Charon, Zephyr, Aoede…) ve model seç, **Dene**'ye bas.

Gizlilik: Gemini seçiliyken Handry'nin söylediği yazı sese çevrilmek için Google'a gider. Senin söylediğin oraya gitmez; anahtar hiçbir dosyaya ve kayda yazılmaz.

Sınırlar: Google'ın ücretsiz katmanı kısa sürede ancak birkaç isteğe izin verir. Google "kota doldu" derse, geç kalırsa (4 saniyede ses gelmezse) ya da başka bir şey olmazsa o cümle ve kalanı Mac'in sesiyle söylenir, Handry bir dakika sonra Gemini'yi yeniden dener. Bir cümle çalarken sıradaki zaten istenir; kısa cümleler ("Tamam.") bellekte tutulur.

Terminalde: `node cli.js voice` (göster), `node cli.js voice engine gemini|mac`, `node cli.js voice voice Puck`, `node cli.js voice model gemini-3.8-flash-lite-tts`, `node cli.js voice key` (yapıştır; asla komut satırına yazma), `node cli.js voice key remove`.

## Sorun giderme

### Ayarlar'da izin açık ama Handry "verilmedi" diyor

- **Satırda "Yeniden Başlat" varsa** bas. macOS bazı izinleri (özellikle Ekran Kaydı) ancak uygulama yeniden açılınca uygular.
- **Satırda "Kaydı Sıfırla" varsa** bas. Ayarlar'daki kayıt Handry'nin eski bir kopyasına ait kalmıştır. Sıfırla, sonra yeniden izin ver.
- İkisi de yoksa Handry'den çık, yeniden aç ve **İzin Ver**'e bas.

### Uygulama dondu ya da "Cevap bekleniyor" yazıyor

Bir izin satırında "Cevap bekleniyor…" yazıyorsa o uygulama (örneğin Spotify) şu an cevap vermiyor. Handry beklemeye devam eder, sen de kullanmaya devam edebilirsin. O uygulamayı kapatıp açmak genelde çözer.

Gerçekten donarsa: `⌘ ⌥ Esc` ile Handry'yi kapat, yeniden aç. Yeniden açınca Menü › Yardım › **Sorun Raporunu Kopyala**'yı seç ve LinkedIn'den bana gönder: nerede donduğu içinde yazar.

### "Sunucu başlamadı"

Handry açılamazsa pencerede nedeni yazar. **Yeniden Dene**'ye bas ya da Menü › Yardım › **Sunucuyu Yeniden Başlat**'ı seç.

Olmazsa **Raporu Kopyala**'ya bas (ya da Menü › Yardım › **Sorun Raporunu Kopyala**) ve bana gönder. Raporda sürümler, açılış adımları ve hata kayıtları var; konuşmaların ve anahtarların yok.

### "Hey Handry"yi duymuyor

Mikrofon ve Konuşma Tanıma izinlerine bak; bütün sesli komutlar bu ikisini ister. İzinler tamamsa "Hey Fox" daha sağlam çalışır, `⌥ ⇧ Space` ile bas-konuş ise uyandırma kelimesi gerektirmez.

### Ses modunda cevap vermiyor ya da boşuna konuşuyor

- Cümleye "Handry" diye başla; adı geçmeyen sözlerde temkinlidir.
- "Beni duymadı" diyorsan `~/.jevis/listener.json` dosyasına bak (ses modu açıkken 5 saniyede bir yazılır; sadece sayılar, söz yok): `phrasesBegun` artmıyorsa mikrofon konuşmayı ayıramıyor (arkadaki ses, uzak mikrofon), `buffersInLast5s` 0 ise mikrofondan ses gelmiyor, `phrasesDelivered` artıyor ama cevap yoksa söz ulaşmış ve Handry sana söylenmediğine karar vermiş demektir. Ses modu kapanınca son sayılar `~/.jevis/listener-last.json`'da kalır. Her sözün hangi yoldan gittiği de `~/.jevis/talk/<gün>.jsonl`'a yazılır (yine sadece sayılar: yok sayıldı mı, hangi yol, kaç ms, iş sürerken mi; söz yok, 14 gün tutulur).
- Hoparlörden kendi sesine karışıyorsa kulaklık kullan ya da sesi biraz kıs.
- İstemediğin bir şey yaptıysa `⌥ Esc`: her şeyi durdurur ve ses modunu da kapatır.
- Çubukta "Konuşan modele ulaşılamadı" yazıyorsa Claude girişine bak (Ayarlar › İzinler ve bağlantılar › Durum); o sırada Handry eskisi gibi doğrudan yapar.

### Durum'da "Ses tanıma (whisper): kurulu değil" yazıyor

Sorun değil. Sesli komut Apple'ın tanıyıcısıyla çalışır. whisper isteğe bağlıdır, Handry gibi adları daha iyi duyar. Büyük penceredeki mikrofon düğmesi sadece whisper kuruluysa görünür; `⌥ ⇧ Space` her durumda kullanılır.

### Yapay zekâ bağlanmıyor

Menü › Yardım › **Kurulum…** sayfasında durumuna bak. Kurulum olmadıysa satır nedenini yazar, **Yeniden dene** de. Giriş penceresini kapattıysan **Pencereyi yeniden aç**'a bas. Seçtiğin yapay zekâya giriş yapılmamışsa Handry işi bağlı olan başka birine verir ve bunu söyler; hiçbiri bağlı değilse basit komutlar çalışır.

### Claude uygulamasında ya da Claude Code'da Handry görünmüyor

- Claude'dan **⌘ Q** ile tamamen çık, yeniden aç.
- Ayar dosyasında eksik virgül ya da tırnak olabilir. Yolların Handry'nin bulunduğu yerle aynı olduğuna bak.
- Ne olduğunu şu kayıt söyler: `~/Library/Logs/Claude/mcp-server-handry.log`. Claude Code'da `claude mcp get handry` çalıştır.
- "Erişilebilirlik izni yok" derse izni Handry'ye değil Claude'a, Terminal'e ya da Visual Studio Code'a ver.

### Handry bir şeyi yanlış yaptı

`⌥ Esc` ile durdur. Dosya işlerini `son yaptığını geri al` ile geri alabilirsin. Yapılanlar listesinden ne olduğuna bak.

## Sık sorulanlar

**Ücretli mi?** Handry ücretsiz. Zor işler için Claude aboneliği gerekir.

**Verilerim nereye gidiyor?** Kayıtlar, ayarlar ve öğrenilenler Mac'inde `~/.jevis` klasöründe durur. Zor işlerde yapılacak iş ve okunan sayfa bilgileri Claude'a gider. Jev anahtarı kullanırsan düğme seçimleri için sayfa bilgisi Jev'e de gider.

**Handry kendi kendine bir şey indirir mi?** Hayır. Günde bir kez iki küçük dosyaya bakar (en yeni sürüm numarası ve imzası), yenisi varsa sadece haber verir; indirmek ve kurmak senin kararın. Kapatmak için Ayarlar › Genel › Güncelleme.

**Jev nedir?** Hızlı karar veren küçük bir model: 300 düğmeden hangisi "Kaydet", bu tıklama riskli mi? Anahtar yoksa Handry aynı kararları kelimeler ve kurallarla verir; biraz daha sık sorar.

**Jev anahtarını nereye yazarım?** [TypeSafe](https://typesafe.ai)'ten bir anahtar al, **Ayarlar › Gelişmiş › Jev**'i aç, anahtarı yapıştırıp **Anahtarı kaydet**'e, sonra **Dene**'ye bas (çalışıyor / anahtar kabul edilmedi / Jev cevap vermedi der). Hemen çalışır, yeniden başlatma gerekmez. Handry anahtarın sadece `••••1234` kısmını gösterir; anahtar Mac'inde `~/.jevis/.env` dosyasında durur. **Anahtarı kaldır** Jev'siz çalışmaya döner. Terminalden istersen: `node cli.js jev key` (yapıştır; komut satırına yazma), `node cli.js jev test`.

**Satabilir miyim?** Kullanabilir ve kurcalayabilirsin; satamazsın. Lisans: PolyForm Shield 1.0.0.

**Windows'ta çalışır mı?** Hayır, sadece Mac.

## Kod yazanlar için

### Kaynaktan kurma

Kaynak kod deposu şimdilik gizli; aşağıdakiler depoya erişimi olanlar için.

Node.js 20+, Google Chrome ve Xcode Command Line Tools gerekir.

```bash
git clone https://github.com/purplefox21/handry.git
cd handry
npm install
node cli.js doctor
node cli.js app install
node cli.js app open
```

Kaynaktan derlenen kopyayı Apple sertifikan yoksa macOS her yeni derlemede yeni uygulama sayar ve izinleri yeniden ister. Gereksiz yeniden derleme.

Kaynaktan çalışan kopyayı Claude Code'a bağlamak için (indirilen uygulama için [Claude ile kullanma](#claude-ile-kullanma-mcp)):

```bash
claude mcp add --scope user handry -- node "$(pwd)/mcp/server.js"
```

Sesli komutlarda adları daha iyi duymak için isteğe bağlı whisper: `brew install whisper-cpp` ve bir model. `node cli.js doctor` eksiğini söyler.

### Claude Code'a iş yaptırma

- `Claude'a jev projesinde testleri çalıştırt`: Handry, projenin VS Code penceresinde görünür bir Claude sekmesi açar ve işi başlatır. Arka planda gizli çalışma yoktur.
- `jev projesindeki Claude'a "devam et" yaz`: Açık bir oturuma yazar.
- `jev projesinde ne yaptık`: Son işleri ve Claude oturumlarını özetler.
- Oturum bitince ya da cevap bekleyince çubukta ve iMessage ile haber verir.
- VS Code ilk seferde Claude eklentisinin bağlantı açmasına izin ister. Bu senin kararın: Handry **Open** düğmesini daireye alır ve bekler, 2 dakika cevap yoksa isteğini geri çeker.

### Telefondan Claude Code

Bu klasörde `claude remote-control` çalıştır, o oturumla Claude uygulamasından konuş. Oturum Handry'nin araçlarını kullanır.

### Terminal

```bash
node cli.js do "Spotify'da lo-fi çal"
node cli.js read
node cli.js desk read --app=Notes
node cli.js stop
node cli.js secret add github --site=github.com
node cli.js doctor
node cli.js app package
node appstore/privacy-scan.js <kod-klasörü>   # App Store gizlilik anketi için taslak
```

Beyin değiştirilebilir: Claude Code, Codex, Claude API, OpenAI uyumlu API'ler, Ollama.

---

Handry · Berat Olekli ([purplefox](https://github.com/purplefox21)) · [handry.purpfox.studio](https://handry.purpfox.studio) · [LinkedIn](https://www.linkedin.com/in/berat-olekli/)
