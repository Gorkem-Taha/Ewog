# Ewog — Kişisel Discord İstemcisi (Windows & Linux)

**Ewog**, hız, gizlilik ve modern arayüz odaklı kişisel Discord istemci modudur. İçinde **59 özel Türkçe eklenti**, macOS tarzı alt sunucu dock'u, yenilenmiş DM arayüzü, evrensel müzik + canlı senkron şarkı sözleri, canlı video/masaüstü duvar kağıdı, Bukalemun renk uyumu, sesli ekran kaydı/ekran görüntüsü, yerel silinen/düzenlenen mesaj kaydı, gizli kanal tarayıcısı, büyütülmüş resim/video sağ tık kaydetme, canlı ses günlüğü, ultra hafif Lite/Oyun Modu, eklenti performans merkezi ve tek tıkla uygulama içi güncelleme bulunur.

Hem **Windows 10/11** hem **Linux** üzerinde sorunsuz çalışır.

---

## En Kolay Kurulum — Tek Dosya Kurucu (`.exe` / Linux) ⭐

**Git, Node.js, pnpm veya komut yazmaya gerek yok!** Ewog + 59 eklenti + `OWog.css` teması tek dosyanın içine gömülüdür:

1. Bu reponun **[Releases](https://github.com/Gorkem-Taha/Ewog/releases/latest)** sayfasına git:
   - **Windows:** `EwogSetup.exe` dosyasını indir ve çift tıkla. *(Windows SmartScreen çıkarsa "Ek bilgi → Yine de çalıştır" de.)*
   - **Linux:** `ewog-setup-linux` dosyasını indir, çalıştırılabilir yap ve çalıştır:
     ```bash
     chmod +x ewog-setup-linux && ./ewog-setup-linux
     ```
2. Açılan menüde **`1`** (Enter) tuşuna bas.
3. Kurucu otomatik olarak:
   - Kurulu Discord sürümünü bulur ve kapatır,
   - Ewog'u, tüm 59 eklentiyi ve **`OWog.css`** temasını kurar,
   - `OWog.css` temasını ayarlarda **otomatik etkinleştirir**,
   - İstersen Discord'u hemen başlatır.
4. **Sonraki güncellemeler tek tıkla:** Yeni sürüm çıktığında üst çubukta **`⬇ Güncelleme`** simgesi belirir (`EGuncelleme`). Tek tıkla tüm dosyalar SHA-256 doğrulamalı olarak iner ve Discord yeniden başlar. Alternatif olarak aynı kurucuda **`5`** (veya `--update`) ile GitHub'dan en son sürümü çekebilirsin.
5. İstediğin zaman aynı `.exe` içinden **`2`** ile Ewog'u kaldırıp orijinal Discord'a dönebilir, ya da Discord güncellenirse **`1`** ile saniyeler içinde onarabilirsin.

---

## 1. Kaynak Koddan Kurulum Gereksinimleri (İsteğe Bağlı)

Kuruluma başlamadan önce bilgisayarında şu 3 aracın kurulu olması gerekir:

1. **Git** — [git-scm.com](https://git-scm.com/downloads)
2. **Node.js (v20 veya üzeri)** — [nodejs.org](https://nodejs.org/)
3. **pnpm** — Node.js kurulduktan sonra terminale şu komutu yaz:
   ```bash
   npm install -g pnpm
   ```
4. **Discord Masaüstü Uygulaması** (veya Linux'ta Ewog Desktop) kurulu ve en az bir kez açılmış olmalıdır.

---

## 2. Windows Kurulumu (Adım Adım)

> **Önemli:** Kuruluma başlamadan önce Discord'u **sağ alttaki sistem tepsisinden tamamen kapat** (Sağ tık → Quit Discord).

### Yöntem A — Tek Komutla Otomatik Kurulum (Önerilen)

**PowerShell** aç ve aşağıdaki komutları sırayla çalıştır:

```powershell
git clone https://github.com/Gorkem-Taha/Ewog.git "$HOME\projects\Ewog"
powershell -ExecutionPolicy Bypass -File "$HOME\projects\Ewog\scripts\install-ewog.ps1"
```

Bu betik otomatik olarak:
- `Ewog` ve `DC-TEMA` (`OWog.css` + `ewog-home.png`) repolarını indirir/günceller,
- Bağımlılıkları kurar ve Ewog'u derler,
- Tema dosyalarını `%APPDATA%\Ewog\themes` ve `%APPDATA%\EwogDesktop\themes` klasörlerine kopyalar.

Ardından Ewog'u Discord'a enjekte et:

```powershell
cd "$HOME\projects\Ewog"
pnpm inject
```

Açılan ekranda Discord sürümünü (genellikle `Stable`) seçip onayla, sonra Discord'u aç.

### Yöntem B — Manuel Kurulum

```powershell
git clone https://github.com/Gorkem-Taha/Ewog.git "$HOME\projects\Ewog"
git clone https://github.com/Gorkem-Taha/DC-TEMA.git "$HOME\projects\DC-TEMA"

cd "$HOME\projects\Ewog"
pnpm install
pnpm buildStandalone
pnpm build
pnpm inject
```

Tema dosyalarını elle kopyalamak için:
- `DC-TEMA\OWog.css` ve `DC-TEMA\ewog-home.png` dosyalarını `%APPDATA%\Ewog\themes\` klasörüne at (klasör yoksa oluştur).

---

## 3. Linux Kurulumu (Adım Adım)

> Kuruluma başlamadan önce Discord / Ewog Desktop'ı tamamen kapat.

### Yöntem A — Tek Komutla Otomatik Kurulum (Önerilen)

Terminali aç ve çalıştır:

```bash
git clone https://github.com/Gorkem-Taha/Ewog.git ~/projects/Ewog
bash ~/projects/Ewog/scripts/install-ewog.sh
```

Bu betik `Ewog` + `DC-TEMA` repolarını indirir, Ewog'u derler ve `OWog.css` + `ewog-home.png` dosyalarını `~/.config/Ewog/themes` ve `~/.config/ewog/themes` içine yerleştirir.

### Discord'a Bağlama
- **Resmi Discord istemcisi kullanıyorsan:**
  ```bash
  cd ~/projects/Ewog
  pnpm inject
  ```
- **Ewog Desktop kullanıyorsan:**
  `~/.config/ewog/state.json` dosyasında `"ewogDir": "/home/<kullanici>/projects/Ewog/dist"` satırının tanımlı olduğundan emin ol ve Ewog Desktop'ı yeniden başlat.

---

## 4. Temayı (`OWog.css`) ve Eklentileri Etkinleştirme

Discord / Ewog açıldıktan sonra:

1. **Ayarlar (⚙️) → Ewog → Temalar** sekmesine gir.
2. **Yerel Temalar** listesinde **`OWog.css`** temasını aç (görünmüyorsa **"Tema Klasörünü Aç"** butonuna tıkla ve `OWog.css` + `ewog-home.png` dosyalarının orada olduğunu kontrol et, sonra **"Yenile"** de).
3. **Ayarlar → Ewog → Eklentiler** sekmesinden eklentileri istediğin gibi açıp kapatabilirsin.
   - Tüm temel arayüz, müzik, ses, duvar kağıdı, kayıt ve rapor eklentileri **varsayılan olarak açık** gelir; ekstra ayar yapmana gerek yoktur.
4. Başka bir cihazdan `.ewogbak` yedeğin varsa **EBackup** üzerinden tüm ayar ve verilerini tek tıkla geri yükleyebilirsin.

---

## 5. Öne Çıkan Eklentiler & Kısayollar

### Arayüz & Görünüm
| Eklenti | Ne İşe Yarar? |
| --- | --- |
| **EDock** | Sunucuları ekranın altına macOS Dock biçiminde taşır. Büyütme animasyonu, sürükle-bırak klasör birleştirme, favori sunucular, **tam yerel Discord sağ tık menüsü + Ewog seçenekleri**, hem ana sunucu hem **klasör içi sunucu hover'ında canlı sesli odalar/kişiler** ve **Tüm Sunucuları Okundu Yap (`✓✓`)** butonu içerir. |
| **EDmUi** | Modern DM kenar çubuğu: anlık arama, `Tümü / Favoriler / Yeni / Grup` sekmeleri, **tam yerel Discord kullanıcı/grup sağ tık menüsü + Ewog eklentileri**, yazıyor göstergesi, ilişki renkleri, platform, ses ve etkinlik rozetleri. |
| **ETemaPaleti** | Üst çubuktan tek tıkla geçiş yapılabilen 6 tema paleti: `Varsayılan`, `Mor Neon`, `Gece Turkuazı`, `Koyu Obsidyen`, `Dinamik Sunucu Rengi` ve **`Bukalemun (Duvar Kağıdı Rengi)`**. |
| **EArkaPlan** | Üst çubuktan **Masaüstü Duvar Kağıdı** (Windows + Linux otomatik senkron) veya özel **`.mp4`, `.webm`, `.gif`, `.png`, `.jpg`, `.webp`** dosyası/URL seçmeni sağlar. Video hız/duraklat/döngü, karartma, bulanıklık, **Bukalemun tema uyumu** ve arka planda/yayında/Lite Mod'da akıllı otomatik duraklatma içerir. |
| **EUstBar / ESohbetUi / EKanalUi / EUyeUi** | Modern cam üst çubuk (canlı ping/süre ses kapsülü), yüzen sohbet yazma kutusu, kanal içi hızlı arama/filtre (`Okunmamış` / `Sesli`), üye listesi görünümü ve sol alt canlı ses odası mini kartı — her biri ayarlardan tek tek özelleştirilebilir. |
| **EGelistirilmisRol** | Herkesi Discord'un **Gelişmiş Rol Stilleri** (gradyan ve holografik rol renkleri) ile gösterir; rol renklerini etiketlere, ses listesine, tepkilere ve anketlere uygular. |
| **EPlatformIkon** | Sohbet, üye listesi, DM listesi ve kullanıcı profillerinde adların yanında **Bilgisayar / Mobil / Tarayıcı / Konsol / VR** durum simgelerini gösterir. |
| **EKullaniciAdi** | Sohbette görünen adın yanında `(@kullanici)` gösterir; arkadaşları **mor**, engellenenleri **koyu kırmızı**, diğer kişileri **turkuaz** renklendirir (rol rengi önceliği ayarlardan seçilebilir). |
| **EEtkinlikIkonu** | İsimlerin sonunda aktif oyun/Spotify/yayın etkinliğini yuvarlak küçük simge olarak gösterir; fareyle üzerine gelince etkinlik kartı açılır. |
| **ESpotlight** | **`Ctrl+Shift+P`** veya **`Alt+Space`** ile tüm sunucu, kanal, DM ve hızlı eylemlerde anında arama yapan komut paleti. |

### Ses, Yayın & Kayıt
| Eklenti | Ne İşe Yarar? |
| --- | --- |
| **ESesGunlugu** | Sesteyken sol üstte canlı **📋 Ses Günlüğü** butonu ve **Ewog Raporları → Ses günlüğü** altında **her ses kanalı için ayrı sohbet** sunar. Giriş, çıkış, oda taşıma, kamera, yayın, mikrofon susturma/sağırlaştırma hareketlerini tarih/saat, kullanıcı adı ve kopyalanabilir ID ile kaydeder; hızlı girip çıkan troll kullanıcıları otomatik işaretler. |
| **ESesKayit** | Sesteyken (ayarlardan her zaman açılabilir) kısayolla **`Alt+Shift+S`** ekran görüntüsü (`Pictures/Ewog` + panoya kopyala) ve **`Alt+Shift+R`** **sesli ekran kaydı** (`Videos/Ewog`, `.webm` 30/60 FPS). **Kullanıcı sesi (mikrofon)** ve **Diğerlerinin sesi (sistem/ses kanalı)** ayrı ayrı açılıp kapatılabilir. Kayıtlar **Ewog Raporları → Ekran görüntüsü ve kayıt** galerisinden izlenebilir. |
| **ESesGosterge** | Seste olan kişilerin adının yanında (sohbet, üye listesi, DM listesi, **kullanıcı profili** ve **Arkadaşlar listesi**) 🔊 simgesi gösterir. Hover'da kanaldaki herkesi listeler; tıklayınca **sese girmeden** o kanala gider. |
| **ESesTakip** | Üst çubukta seste olan arkadaş sayısını gösteren sessiz canlı panel (bildirim üretmez); sunucu/kanal gruplu görünümde tek tıkla **Kanala Git** veya **Katıl**. |
| **ESesKisiHafizasi** | Kullanıcılara sağ tık → **Ses Seviyesi (Ewog)** ile `%25–%200` tek tık ön ayar ve kalıcı ses hafızası; ayrıca **EKisiNotlari** notlarını sohbet/üye listesi/profilde `📝` rozetiyle gösterir. |
| **EYayinIzleyiciler** | Ekran paylaşırken sol alt profilinin üstünde kaç kişinin izlediğini ve izleyicilerin küçük profil fotoğraflarını gösterir. |
| **EEtkinlikPaylas** | Sustur/sağırlaştır butonlarının yanında tek tıkla etkinlik paylaşımını açıp kapatan buton (kapalıyken kırmızı üstü çizili). |
| **EVoiceTime** | Sesli kanaldaki herkesin yanında ne kadar süredir seste olduğunu gösterir. |

### Performans, Güncelleme & Yönetim
| Eklenti | Ne İşe Yarar? |
| --- | --- |
| **ELiteMod** *(varsayılan kapalı)* | Düşük donanımlı bilgisayarlar ve oyun sırası için **Ultra Hafif / Oyun Modu**. Animasyonlar, bulanıklık/gölgeler, hareketli avatar/efektler, gelişmiş rol stilleri, GIF/emoji efektleri, video duvar kağıdı ve arayüz süslemeleri tek tek kapatılabilir; **oyun açılınca otomatik devreye girme** ve üst çubuktan tek tıkla aç-kapa desteği vardır. |
| **EPerformans** | **Ewog Raporları → Performans ve eklentiler** sayfasında canlı **FPS, RAM ve DOM** ölçümüyle birlikte her eklentinin kaynak tüketimini (`Çok Düşük`–`Yüksek` + CPU/GPU/RAM/Ağ etiketleri) gösterir; her satırdan tek tıkla eklentiyi açıp kapatabilir veya ayar penceresini açabilirsin. |
| **EGuncelleme** | GitHub Releases üzerinden yeni sürümleri otomatik kontrol eder. Yeni sürüm varsa üst çubukta rozet gösterir ve **SHA-256 doğrulamalı** tek tıkla güncelleme + yeniden başlatma sunar (özel repolar için isteğe bağlı GitHub token destekli). |
| **ESunucuBotlari** | Aktif sunucudaki tüm botları doğrulanmış rozeti, çevrimiçi durumu, rolleri ve **Yönetici / yüksek yetki uyarılarıyla** listeler (üst çubuk 🤖 butonu veya sunucuya sağ tık). |
| **EGizliKanallar** | Erişimin olmayan gizli ve kilitli kanalları kanal listesinde gösterir; tıklayınca son aktivite, konu, yavaş mod, canlı sesteki kullanıcılar, erişebilen/yönetici/engellenen (`DENY`) roller ve kullanıcıları inceleme ekranında sunar; üst çubuk veya sunucu sağ tık menüsünden tüm gizli kanalları kategorilere göre filtreleyebilirsin. |
| **EMedyaKaydet** | Büyütülmüş resim ve videolara sağ tıkla **Resmi Kaydet / Videoyu Kaydet**, **Resmi Kopyala** ve orijinal çözünürlükte kaydetme desteği ekler (hem Discord Masaüstü hem Ewog-Desktop). |
| **EMesajKayit** | Silinen mesajları yerelde sohbette görünür tutar ve düzenlenen mesajların eski sürümlerini satır içi + geçmiş penceresiyle gösterir (temizleme ve stil ayarlarıyla). |

### Müzik & Medya
| Eklenti | Ne İşe Yarar? |
| --- | --- |
| **EMuzikKontrol** | Sol alt profilinin hemen üstünde evrensel müzik kontrolcüsü: **Spotify Connect** + **Linux MPRIS2** + **Windows GSMTC** (Spotify, YouTube Music, Firefox, Chrome/Edge, VLC, Apple Music, Tidal vb.). Oynat/duraklat, ileri/geri, zaman çubuğu, ses, karıştır/tekrar, oynatıcı değiştirici, çalma listesi seçici (sabitli Spotify listeleri destekli) ve **♪ LRCLIB canlı senkron karaoke şarkı sözleri** (sen kapatana kadar açık kalır, satıra tıklayınca o saniyeye sarar). |
| **EMedyaAlbumu** | Fotoğraf veya videonun üzerindeyken **`Ctrl+X`** ile yerel (isteğe bağlı şifreli) albümlere kaydetme. |

### Ewog Raporları, Gizlilik & Sohbet Araçları
| Eklenti | Ne İşe Yarar? |
| --- | --- |
| **EInbox (Ewog Raporları)** | Tüm raporların toplandığı özel merkez: **Ses günlüğü** (her ses kanalı için ayrı sohbet), **Performans ve eklentiler**, **Etiketler**, **Arkadaşlık**, **İzleme listesi**, **Profil değişiklikleri** (168×168 büyük yeni avatar önizleme, 1024px büyütme, Albüme Kaydet & İndir), **Rol değişimleri**, **Susturma ve zaman aşımı**, **Günlük**, **Medya albümleri** ve **Ekran görüntüsü ve kayıt**. |
| **ERolDegisimleri** | Sunucularda sana rol eklendiğinde **yeşil**, rol alındığında **kırmızı** rapor düşer (Denetim Kaydı yetkin varsa işlemi kimin yaptığını da gösterir). |
| **ERadar** | Arkadaşlıktan çıkarılma, sunucuda susturulma/sağırlaştırılma, zaman aşımı, sesten atılma/taşınma olaylarını yakalar (yetkin varsa yetkiliyi gösterir). |
| **ELock** | PIN korumalı ekran kilidi ve gizli sunucu/DM/kişi kasası. |
| **EYayinGorunumu** | Ekran paylaşırken hassas DM ve bildirimleri tek tıkla gizler. |
| **EKonuZamanDamgasi** | Sohbet çubuğundaki `🕐` butonu veya **`/zaman`** komutuyla dinamik Discord tarih/geri sayım damgaları (`<t:...:R>`) oluşturur. |
| **EShield / EEncrypt / EBackup / EOtomatikYedek** | Riskli link koruması, mesaj şifreleme ve parolalı `.ewogbak` yerel/otomatik yedekleme. |

---

## 6. Windows vs Linux Özellik Karşılaştırması

| Özellik | Linux | Windows 10/11 |
| --- | --- | --- |
| Tüm arayüz, rapor, ses, sohbet eklentileri | Tam destek | Tam destek |
| `EMuzikKontrol` (Müzik + Şarkı Sözleri) | MPRIS2 (D-Bus) + Spotify Connect + LRCLIB | Windows GSMTC (WinRT) + Spotify Connect + LRCLIB |
| `EArkaPlan` (Masaüstü Duvar Kağıdı + `.mp4`/`.gif`/`.png`) | Caelestia, swww/awww, hyprpaper, mpvpaper, KDE, GNOME, XFCE, feh, nitrogen + Özel Dosya | Windows Masaüstü Duvar Kağıdı, Lively Wallpaper (canlı `.mp4`), Wallpaper Engine, CachedFiles + Özel Dosya |
| `ESesKayit` (`Alt+Shift+S` / `Alt+Shift+R`) | `~/Pictures/Ewog` & `~/Videos/Ewog` | `%USERPROFILE%\Pictures\Ewog` & `%USERPROFILE%\Videos\Ewog` |
| `EMedyaAlbumu` & `EOtomatikYedek` | Tam destek (sistem parola kasası) | Tam destek (Windows DPAPI) |

> **Küçük notlar:**
> - **Windows'ta `EMuzikKontrol` ses kaydırıcısı:** Windows GSMTC API'si uygulama bazlı ses seviyesi değiştirme sunmadığı için ses kaydırıcısı yalnızca **Spotify Connect** aktifken görünür (oynat/duraklat, ileri/geri, zaman çubuğu, karıştır, tekrar, oynatıcı geçişi ve şarkı sözleri tüm Windows oynatıcılarında çalışır).
> - **Linux'ta `EMuzikKontrol`:** Sistemde `gdbus` (çoğu dağıtımda hazır gelir) kullanır.

---

## 7. Güncelleme & Sorun Giderme

### Yeni güncellemeleri almak için (Arkadaşlar & Tek Dosya Kurulumu)
1. **Uygulama içi tek tık (Önerilen):** Yeni sürüm yayınlandığında üst çubukta **`⬇ Güncelleme`** simgesi görünür (`EGuncelleme`). Tıklayıp **"Şimdi Güncelle"** dediğinde yeni dosyalar SHA-256 doğrulamalı olarak indirilir ve Discord tek tıkla yeniden başlar. *(İstediğin zaman **Ayarlar → Ewog → Eklentiler → EGuncelleme** içinden de kontrol edebilirsin.)*
2. **Kurucu üzerinden:** `EwogSetup.exe` veya `ewog-setup-linux` dosyasını açıp **`5`** (GitHub'dan En Son Sürümü İndir ve Güncelle) seçeneğini seç veya `--update` parametresiyle çalıştır.

### Kaynak koddan güncellemek için
- **Linux:**
  ```bash
  bash ~/projects/Ewog/scripts/install-ewog.sh
  ```
- **Windows (PowerShell):**
  ```powershell
  powershell -ExecutionPolicy Bypass -File "$HOME\projects\Ewog\scripts\install-ewog.ps1"
  ```
Ardından Discord / Ewog Desktop'ı **tamamen kapatıp yeniden aç** (`Ctrl+R` yeni ana süreç değişikliklerini yüklemez).

### Discord kendi kendine güncellendi ve Ewog kaybolduysa
Discord büyük bir güncelleme yaptığında enjeksiyon sıfırlanabilir. Tek yapman gereken:
```bash
cd ~/projects/Ewog   # Windows'ta: cd "$HOME\projects\Ewog"
pnpm inject
```

### Eklentiyi kapatmak / ayarını değiştirmek
**Ayarlar → Ewog → Eklentiler** bölümünde herhangi bir eklentiyi ismine göre (`EDock`, `EArkaPlan`, `EMuzikKontrol`, `ESesKayit` vb.) arayıp dişli simgesinden ayarlarını değiştirebilir veya kapatabilirsin.

---

## Geliştirme Komutları

- Tip kontrolü: `pnpm testTsc`
- Stil / lint kontrolü: `pnpm lint && pnpm lint:intl && pnpm lint:patches`
- Derleme: `pnpm buildStandalone && pnpm build`
- Ayrıntılı kurulum özeti: [SETUP.md](./SETUP.md)
