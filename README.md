# Ewog

Kişisel Discord istemcisi. Ewog Desktop (`~/projects/Ewog-Desktop`) üzerinde çalışır.

## Kurulum

Gereken: Git, Node.js, pnpm.

```shell
git clone https://github.com/Gorkem-Taha/Ewog
cd Ewog
pnpm install --frozen-lockfile
pnpm build
```

Ewog'u kapatıp `~/.config/ewog/state.json` dosyasına şunu ekle:

```json
"ewogDir": "/home/owog/projects/Ewog/dist"
```

## Geliştirme

- Kendi eklentilerin `src/userplugins/<isim>/index.tsx` içinde.
- `pnpm watch` her kayıtta yeniden derler. Ewog'da `Ctrl+R` ile yenile.
- Derledikten sonra `ewog-audit-guard --pin-ewog` çalıştır, yoksa Ewog açılmaz.
- `pnpm testTsc` tip kontrolü, `pnpm lint` stil kontrolü yapar.

## Eklentilerdeki yeni araçlar

| Eklenti | Nereden kullanılır? |
| --- | --- |
| ETakvim | **Ewog Raporları → Takvim**. Görevleri, hatırlatıcıları, takipleri ve günün raporlarını gösterir. |
| EBirlesikArama | **Ewog Raporları → Birleşik arama**. Rapor, karar, görev ve dosyaları metin, kimlik veya mesaj bağlantısıyla arar. |
| EKisiNotlari | Kullanıcının profili veya sağ tık menüsündeki **Kişisel not**. Notlara görev ve karar bağlanabilir. |
| EBildirimKurallari | Sohbet veya sunucu sağ tık menüsündeki **Bildirim kuralı**. Kanal kuralı sunucu kuralından önceliklidir. Özet saati eklenti ayarındadır. |
| EIzinOnizleme | Yetki yönetebildiğin kanallarda **İzin değişikliğini önizle**. Değişiklikleri istemcide yüklü üyeler için simüle eder. |
| EOtomatikYedek | Masaüstünde eklenti ayarlarından klasör, parola ve aralık seçilir. Şifreli `.ewogbak` kopyaları aynı panelden geri yüklenebilir. |

Otomatik yedek, Ewog açıkken çalışır. İşletim sisteminin güvenli parola deposu kullanılabiliyorsa parolayı hatırlama seçeneği vardır.

## Güncelleme

İstemcideki güncelleyici bu repodan çeker. Upstream değişikliklerini almak için:

```shell
git fetch upstream
git merge upstream/main
pnpm install && pnpm build
```
