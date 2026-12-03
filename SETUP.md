# Ewog Sıfırdan Kurulum Rehberi (Linux & Windows)

Bu repo tüm kişisel Ewog eklentilerini (`src/userplugins/`) ve derleme yapılandırmasını içerir. Aşağıdaki tek komutlarla hem **Linux** hem **Windows** üzerinde Ewog + `DC-TEMA` (`OWog.css`) kurulumunu sıfırdan yapabilirsin.

## Gereksinimler
- [Git](https://git-scm.com/)
- [Node.js](https://nodejs.org/) (v20+)
- [pnpm](https://pnpm.io/) (`npm install -g pnpm` veya `corepack enable`)

---

## Linux Kurulumu

```bash
git clone https://github.com/Gorkem-Taha/Ewog.git ~/projects/Ewog
bash ~/projects/Ewog/scripts/install-ewog.sh
```

Resmi Discord masaüstü uygulamasına enjekte etmek için:
```bash
cd ~/projects/Ewog && pnpm inject
```
Ewog Desktop kullanıyorsan derleme bittikten sonra Ewog Desktop'ı tamamen kapatıp yeniden açman yeterlidir.

---

## Windows Kurulumu (PowerShell)

```powershell
git clone https://github.com/Gorkem-Taha/Ewog.git "$HOME\projects\Ewog"
powershell -ExecutionPolicy Bypass -File "$HOME\projects\Ewog\scripts\install-ewog.ps1"
```

Discord masaüstü uygulamasına enjekte etmek için:
```powershell
cd "$HOME\projects\Ewog"
pnpm inject
```

Kurulum sonrasında Discord / Ewog Desktop'ı tamamen kapatıp yeniden aç:
1. **Ayarlar → Temalar** sekmesinden `OWog.css` temasını etkinleştir.
2. Tüm varsayılan Ewog arayüz eklentileri (`EDock`, `EDmUi`, `ETemaPaleti`, `EArkaPlan`, `EMuzikKontrol`, `ESesGosterge`, `ESesTakip`, `ESesKisiHafizasi`, `ESesKayit`, `EKonuZamanDamgasi`, `ESpotlight` vb.) otomatik olarak aktif gelir.
3. Önceki cihazından şifreli yedeğin (`.ewogbak`) varsa **EBackup** üzerinden tek tıkla geri yükleyebilirsin.

---

## Çapraz Platform Özellik Notları

| Eklenti | Linux | Windows |
|---|---|---|
| `EMuzikKontrol` | MPRIS2 (D-Bus) + Spotify Connect + LRCLIB Şarkı Sözleri | Windows GSMTC (WinRT) + Spotify Connect + LRCLIB Şarkı Sözleri |
| `EArkaPlan` | Caelestia, swww/awww, hyprpaper, mpvpaper, KDE, GNOME, XFCE, feh + Özel `.mp4`/`.gif`/`.png`/`.jpeg` | Windows Masaüstü Duvar Kağıdı (Kayıt Defteri / TranscodedWallpaper), Lively Wallpaper, Wallpaper Engine + Özel `.mp4`/`.gif`/`.png`/`.jpeg` |
| `ESesKayit` | Electron `desktopCapturer` (`~/Pictures/Ewog` & `~/Videos/Ewog`) | Electron `desktopCapturer` (`%USERPROFILE%\Pictures\Ewog` & `%USERPROFILE%\Videos\Ewog`) |
| Diğer tüm eklentiler | Tam destek | Tam destek |
