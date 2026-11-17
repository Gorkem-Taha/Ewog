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

## Güncelleme

İstemcideki güncelleyici bu repodan çeker. Upstream değişikliklerini almak için:

```shell
git fetch upstream
git merge upstream/main
pnpm install && pnpm build
```
