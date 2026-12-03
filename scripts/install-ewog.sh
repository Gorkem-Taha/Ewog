#!/usr/bin/env bash
set -euo pipefail

EWOG_REPO="${EWOG_REPO:-https://github.com/Gorkem-Taha/Ewog.git}"
TEMA_REPO="${TEMA_REPO:-https://github.com/Gorkem-Taha/DC-TEMA.git}"
INSTALL_ROOT="${EWOG_INSTALL_DIR:-$HOME/projects}"
EWOG_DIR="$INSTALL_ROOT/Ewog"
TEMA_DIR="$INSTALL_ROOT/DC-TEMA"
CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"

echo "==> Ewog + DC-TEMA Linux kurulumu başlatılıyor..."
mkdir -p "$INSTALL_ROOT"

for cmd in git node pnpm; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
        echo "HATA: '$cmd' bulunamadı. Lütfen önce $cmd kurun." >&2
        exit 1
    fi
done

if [ -d "$EWOG_DIR/.git" ]; then
    echo "==> Ewog güncelleniyor ($EWOG_DIR)..."
    git -C "$EWOG_DIR" pull --ff-only
else
    echo "==> Ewog klonlanıyor ($EWOG_DIR)..."
    git clone "$EWOG_REPO" "$EWOG_DIR"
fi

if [ -d "$TEMA_DIR/.git" ]; then
    echo "==> DC-TEMA güncelleniyor ($TEMA_DIR)..."
    git -C "$TEMA_DIR" pull --ff-only
else
    echo "==> DC-TEMA klonlanıyor ($TEMA_DIR)..."
    git clone "$TEMA_REPO" "$TEMA_DIR"
fi

echo "==> Bağımlılıklar kuruluyor ve Ewog derleniyor..."
cd "$EWOG_DIR"
pnpm install --frozen-lockfile || pnpm install
pnpm buildStandalone
pnpm build

echo "==> OWog teması tema klasörlerine kopyalanıyor..."
for target in "$CONFIG_HOME/Ewog/themes" "$CONFIG_HOME/ewog/themes" "$CONFIG_HOME/EwogDesktop/themes"; do
    mkdir -p "$target"
    cp -f "$TEMA_DIR/OWog.css" "$TEMA_DIR/ewog-home.png" "$target/"
done

echo ""
echo "Kurulum tamamlandı!"
echo "  - Ewog derlemesi: $EWOG_DIR/dist"
echo "  - Tema dosyaları: $CONFIG_HOME/Ewog/themes (OWog.css + ewog-home.png)"
echo "  - Resmi Discord istemcisine enjekte etmek için: cd \"$EWOG_DIR\" && pnpm inject"
echo "  - Ewog Desktop kullanıyorsan Ewog Desktop'ı yeniden başlat."
