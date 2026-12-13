# Ewog Setup Guide

For the full feature overview and plugin list, see [README.md](./README.md).

## Option 1 — Standalone Installer (Recommended)

Download the latest binary from [GitHub Releases](https://github.com/Gorkem-Taha/Ewog/releases/latest):

- **Windows:** Run `EwogSetup.exe` (or `EwogSetup.exe --update` to update an existing install).
- **Linux:**
  ```bash
  chmod +x ewog-setup-linux
  sudo ./ewog-setup-linux   # Discord installed system-wide
  ./ewog-setup-linux        # Flatpak or ~/Discord
  ```
  To update an existing installation:
  ```bash
  ./ewog-setup-linux --update
  ```

## Option 2 — Build & Install from Source

Prerequisites: **Git**, **Node.js 22+**, **pnpm**, and **Go 1.22+**.

```bash
git clone https://github.com/Gorkem-Taha/Ewog.git
cd Ewog
pnpm install
pnpm build:installer
```

Close Discord, then run `dist/installer/ewog-setup-linux` (Linux) or `dist\installer\EwogSetup.exe` (Windows).

`scripts/install-ewog.sh` and `scripts/install-ewog.ps1` clone and build Ewog for you, but they do not install it into Discord; run `pnpm build:installer` and the installer afterwards.

## Language Selection (English / Turkish)

Ewog defaults to **English**. To switch to **Türkçe** at any time without restarting:

1. Open Discord **Settings → Ewog**.
2. Choose **English (Default)** or **Türkçe** in the **Language** selector at the top.

---

## Türkçe Kurulum Özeti

- **Windows:** Son sürümden `EwogSetup.exe` dosyasını indirip çalıştır (`--update` ile güncelleme).
- **Linux:** `chmod +x ewog-setup-linux`, ardından sistem geneline kurulu Discord için `sudo ./ewog-setup-linux`, Flatpak veya `~/Discord` için `./ewog-setup-linux` (güncellemek için `--update`).
- **Dil Seçimi:** Discord **Ayarlar → Ewog → Language / Dil** alanından anında **İngilizce** veya **Türkçe** seçebilirsin.
