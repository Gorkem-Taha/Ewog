# Ewog Setup Guide

For full feature overview and plugin list, see [README.md](./README.md).

## Option 1 — Standalone Installer (Recommended)

Download the latest binary from [GitHub Releases](https://github.com/Gorkem-Taha/Ewog/releases/latest):

- **Windows:** Run `EwogSetup.exe` (or `EwogSetup.exe --update` to update an existing install).
- **Linux:**
  ```bash
  chmod +x ewog-setup-linux
  ./ewog-setup-linux
  ```
  To update an existing installation:
  ```bash
  ./ewog-setup-linux --update
  ```

## Option 2 — Build & Install from Source

Prerequisites: **Node.js 22+**, **pnpm**, and **Git**.

### Linux
```bash
git clone https://github.com/Gorkem-Taha/Ewog.git
cd Ewog
./scripts/install-ewog.sh
```

### Windows (PowerShell)
```powershell
git clone https://github.com/Gorkem-Taha/Ewog.git
cd Ewog
powershell -ExecutionPolicy Bypass -File .\scripts\install-ewog.ps1
```

## Language Selection (English / Turkish)

Ewog defaults to **English**. To switch to **Türkçe** at any time without restarting:

1. Open Discord **Settings → Ewog**.
2. Choose **English (Default)** or **Türkçe** in the **Language** selector at the top.

---

## Türkçe Kurulum Özeti

- **Windows:** Son sürümden `EwogSetup.exe` dosyasını indirip çalıştır (`--update` ile güncelleme).
- **Linux:** `chmod +x ewog-setup-linux && ./ewog-setup-linux` (güncellemek için `--update`).
- **Dil Seçimi:** Discord **Ayarlar → Ewog → Language / Dil** alanından anında **İngilizce** veya **Türkçe** seçebilirsin.
