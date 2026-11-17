# Ewog

Kişisel Discord istemcisi. EwogDesktop üzerinde çalışır.

## Kurulum

Gereken: Git, Node.js, pnpm.

```shell
git clone https://github.com/Gorkem-Taha/Ewog
cd Ewog
pnpm install --frozen-lockfile
pnpm build
```

EwogDesktop'u kapatıp `~/.config/ewogdesktop/state.json` dosyasına şunu ekle:

```json
"equicordDir": "/home/owog/projects/Ewog/dist"
```

## Geliştirme

- Kendi eklentilerin `src/userplugins/<isim>/index.tsx` içinde.
- `pnpm watch` her kayıtta yeniden derler. EwogDesktop'ta `Ctrl+R` ile yenile.
- `pnpm testTsc` tip kontrolü, `pnpm lint` stil kontrolü yapar.

## Güncelleme

İstemcideki güncelleyici bu repodan çeker. Upstream değişikliklerini almak için:

```shell
git fetch upstream
git merge upstream/main
pnpm install && pnpm build
```
