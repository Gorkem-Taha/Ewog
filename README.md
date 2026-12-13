# Ewog — Customizable Bilingual Discord Desktop Client Mod

> [Features](#-featured-plugins--capabilities) · [Installation](#-quick-install--standalone-installer-windows--linux) · [Build from Source](#-building-from-source) · [Language Switcher](#-bilingual-english--turkish-live-language-switcher) · [License & Attribution](#-license--upstream-attribution) · [Türkçe Özet](#-türkçe-özet)

**Ewog** is a fast, privacy-focused, bilingual (**English / Turkish**) Discord desktop client mod for **Windows 10/11** and **Linux**. It ships with **60 built-in original plugins**, custom theme support (`OWog.css`), a macOS-style bottom server dock, a redesigned DM sidebar, universal music controls with live synced lyrics, animated desktop/video wallpapers, local message logging, voice activity logs, screen/audio recording, an ultra-lightweight Lite/Gaming mode, a performance monitor, and SHA-256 verified one-click in-app updates.

---

## 🌐 Bilingual (English & Turkish) Live Language Switcher

Ewog defaults to **English** and includes a built-in live language switcher:

1. Open **Settings (⚙️) → Ewog → Language**.
2. Switch between **English** (default) and **Türkçe**.
3. Changes apply **immediately** across Ewog settings, plugin descriptions, and custom panels — no restart required.

---

## ⭐ Quick Install — Standalone Installer (Windows & Linux)

No Git, Node.js, or pnpm required. The standalone installer bundles Ewog, all 60 plugins, and the `OWog.css` theme in a single binary:

1. Download the latest binary from **[Releases](https://github.com/Gorkem-Taha/Ewog/releases/latest)**:
   - **Windows:** Download `EwogSetup.exe` and double-click it. *(If Windows SmartScreen appears, click "More info → Run anyway".)*
   - **Linux:** Download `ewog-setup-linux`, make it executable, and run it:
     ```bash
     chmod +x ewog-setup-linux && ./ewog-setup-linux
     ```
2. Press **`1`** (Enter) in the interactive menu (or run non-interactively with `--install`).
3. The installer automatically:
   - Detects and closes your Discord installation,
   - Installs Ewog, all 60 built-in plugins, and `OWog.css`,
   - Enables `OWog.css` automatically,
   - Optionally relaunches Discord right away.
4. **One-click updates:** When a new release is published, **`AutoUpdater`** displays a badge in the top bar and downloads SHA-256 verified files in one click. You can also run the installer with **`5`** (or `--update`).
5. Use **`2`** (or `--uninstall`) at any time to restore stock Discord cleanly, or re-run **`1`** after a major Discord update.

---

## 🛠 Building from Source

### Prerequisites

- **Git** — [git-scm.com](https://git-scm.com/downloads)
- **Node.js (v22 or later)** — [nodejs.org](https://nodejs.org/)
- **pnpm** — `corepack enable` or `npm install -g pnpm`
- **Go (v1.22+)** — optional, only needed to compile `EwogSetup.exe` / `ewog-setup-linux`
- **Discord Desktop** (or Ewog Desktop on Linux), launched at least once.

> Completely quit Discord from the system tray before installing or updating.

### Windows (PowerShell)

**Automated script:**

```powershell
git clone https://github.com/Gorkem-Taha/Ewog.git "$HOME\projects\Ewog"
powershell -ExecutionPolicy Bypass -File "$HOME\projects\Ewog\scripts\install-ewog.ps1"
```

**Manual build:**

```powershell
git clone https://github.com/Gorkem-Taha/Ewog.git "$HOME\projects\Ewog"
cd "$HOME\projects\Ewog"
pnpm install
pnpm buildStandalone
pnpm build
```

To also build the standalone installer (`dist/installer/EwogSetup.exe` and `ewog-setup-linux`):

```powershell
pnpm build:installer
```

### Linux

**Automated script:**

```bash
git clone https://github.com/Gorkem-Taha/Ewog.git ~/projects/Ewog
bash ~/projects/Ewog/scripts/install-ewog.sh
```

**Manual build:**

```bash
git clone https://github.com/Gorkem-Taha/Ewog.git ~/projects/Ewog
cd ~/projects/Ewog
pnpm install
pnpm buildStandalone
pnpm build
```

To build the standalone installer binaries:

```bash
pnpm build:installer
```

After building, apply via `dist/installer/ewog-setup-linux --install` (for official Discord Desktop) or point `~/.config/ewog/state.json` `"ewogDir"` to `<path>/Ewog/dist` (for Ewog Desktop), then fully restart Discord.

---

## 🧩 Featured Plugins & Capabilities

Ewog includes **60 original plugins** in `src/userplugins/`. Core UI, music, voice, wallpaper, recording, and reporting plugins are enabled out of the box and can be toggled or configured under **Settings → Ewog → Plugins**.

### UI & Appearance
| Plugin | Description |
| --- | --- |
| **ServerDock** | Moves the server list into a macOS-style bottom dock with magnification, drag-and-drop folder merging, favorite servers, native Discord context menus, live voice-room hover previews, and a Mark All Read button. |
| **DirectMessageUI** | Modernized DM sidebar with instant search, `All / Favorites / Unread / Groups` tabs, native context menus, typing indicators, relationship colors, and platform/voice/activity badges. |
| **ThemePalette** | Top-bar palette switcher with presets (Default, Neon Purple, Night Teal, Dark Obsidian, Dynamic Server Accent, and Chameleon Wallpaper Sync). |
| **CustomBackground** | Syncs with your Windows/Linux desktop wallpaper or custom `.mp4`, `.webm`, `.gif`, `.png`, `.jpg`, `.webp` files/URLs with blur, dim, playback controls, Chameleon color extraction, and automatic pause when unfocused, streaming, or in Lite Mode. |
| **HeaderBarUI / ChatInputUI / ChannelListUI / MemberListUI** | Individually customizable frosted-glass header bar (with live ping/voice capsule), floating chat composer, channel quick-search & unread/voice filters, and refreshed member list cards. |
| **EnhancedRoleStyles** | Renders gradient and holographic role styles across chat mentions, voice lists, reactions, and polls. |
| **PlatformIndicators** | Displays Desktop, Mobile, Web, Console, and VR status icons next to usernames in chat, member lists, DMs, and profiles. |
| **UsernameDisplay** | Shows `(@username)` next to display names in chat with configurable friend/blocked/other color coding. |
| **ActivityIcons** | Displays compact game, Spotify, and stream activity icons next to names with hover detail cards. |
| **CommandSpotlight** | Press **`Ctrl+Shift+P`** or **`Alt+Space`** to search servers, channels, DMs, and quick actions from a command palette. |
| **ServerChannelMap** | Lists all accessible channels in the current server grouped by Discord category with type and name filters. |

### Voice, Streaming & Recording
| Plugin | Description |
| --- | --- |
| **VoiceActivityLog** | Live voice log button and per-channel history inside `ReportsHub` recording joins, leaves, moves, camera, screen share, mute/deafen events with timestamps and copyable user IDs. |
| **ScreenRecorder** | Capture screenshots (**`Alt+Shift+S`** → `Pictures/Ewog` + clipboard) and audio-enabled `.webm` screen recordings (**`Alt+Shift+R`** → `Videos/Ewog`, 30/60 FPS) with independent microphone and system/voice audio toggles and an in-app gallery. |
| **VoiceIndicators** | Shows a live speaker icon next to users currently in voice across chat, member lists, DMs, profiles, and Friends; hover to see participants or click to jump to the channel without joining. |
| **VoiceFriendsTracker** | Quiet top-bar counter showing friends currently in voice grouped by server and channel with one-click Go To / Join actions. |
| **VoiceVolumeMemory** | Adds quick `25%–200%` volume presets to user context menus and automatically remembers per-user voice levels. |
| **StreamViewers** | Displays live viewer count and viewer avatars above your bottom-left user area while screen sharing. |
| **ActivityToggle** | One-click activity sharing toggle button next to mute/deafen controls. |
| **VoiceTimer** | Shows how long each participant has been connected to the voice channel. |

### Performance, Updates & Server Inspection
| Plugin | Description |
| --- | --- |
| **LiteMode** *(off by default)* | Ultra-lightweight Gaming/Low-Spec mode that toggles animations, blur/shadows, animated avatars, role effects, GIFs, and video wallpapers individually, with optional auto-enable when games launch. |
| **ClientBoost** | Pauses background animations and media automatically when the Discord window loses focus or is hidden. |
| **PerformanceMonitor** | Live FPS, RAM, and DOM metrics inside `ReportsHub` with per-plugin resource impact tags and quick toggles. |
| **AutoUpdater** | Checks GitHub Releases automatically and performs SHA-256 verified one-click updates with optional token support for private forks. |
| **ServerBots** | Inspects all bots in the current server with verified badges, online status, roles, and Administrator/high-permission warnings. |
| **HiddenChannels** | Reveals locked/hidden channels in the sidebar and opens an inspector showing topic, slowmode, live voice occupants, and allowed/admin/denied roles and users. |
| **PermissionPreview** | Inspects effective channel and server permissions for roles and members. |
| **MediaSaver** | Adds right-click Save Image / Save Video / Copy Image at full original resolution on expanded media modals. |
| **MessageLogger** | Locally preserves deleted messages and edit history inline and in a history modal, with cleanup and styling options. |

### Music & Media
| Plugin | Description |
| --- | --- |
| **MusicControls** | Universal mini-player above your profile area supporting **Spotify Connect**, **Linux MPRIS2**, and **Windows GSMTC** (Spotify, YouTube Music, browsers, VLC, Apple Music, Tidal, etc.), playlist picker, and **LRCLIB live synced karaoke lyrics** with click-to-seek. |
| **MediaAlbum** | Press **`Ctrl+X`** while hovering over images or videos to save them into local (optionally encrypted) albums. |
| **MetadataGuard** | Inspects and strips EXIF/XMP metadata from uploaded images and tracks sent attachments locally. |

### Reports, Privacy & Chat Utilities
| Plugin | Description |
| --- | --- |
| **ReportsHub** | Unified local dashboard combining Voice Activity Logs, Performance Monitor, Mentions, Friendships, Watchlist, Profile History, Role Changes, Moderation Radar, Daily Summaries, Media Albums, and Screen Recordings. |
| **UnifiedSearch / DailySummary / UserSummary** | Cross-report and attachment search, daily activity recaps, and per-user DM/report summaries. |
| **MentionTracker / WatchlistAlerts / ProfileHistory / RoleChanges / ModerationRadar** | Local tracking for role/user mentions, watchlist voice alerts, avatar/profile changes, role additions/removals, and unfriend/mute/timeout/voice-kick events. |
| **PrivacyLock / StreamPrivacy** | PIN-protected screen lock with hidden server/DM vault (`PrivacyLock`) and one-click hiding of sensitive DMs, names, avatars, and notifications during screen sharing (`StreamPrivacy`). |
| **LinkShield / SensitiveDataGuard / EndToEndEncryption** | Risky link/file warnings, pre-send detection for sensitive data (API keys, cards, IDs, IBANs, tokens), and optional end-to-end DM encryption. |
| **SettingsBackup / AutoBackup / ChatArchive** | Password-protected `.ewogbak` manual & scheduled backups and local HTML chat archiving with attachments. |
| **FocusMode / NotificationRules / UserNotes** | Timed focus sessions, custom notification filters, and locally stored private user notes. |
| **TimestampBuilder / MessageTemplates / ReplyThreads / SendConfirmation / UndoSend / TurkishTextFixer** | Dynamic Discord timestamp builder (`🕐` / `/zaman`), reusable message templates, visual reply thread trees, send confirmation prompts, delayed undo-send buffer, and Turkish diacritic restoration. |

---

## 💻 Windows vs. Linux Feature Matrix

| Feature | Linux | Windows 10/11 |
| --- | --- | --- |
| All UI, reports, voice, privacy, and chat plugins | Full support | Full support |
| **MusicControls** (Player + Synced Lyrics) | MPRIS2 (D-Bus) + Spotify Connect + LRCLIB | Windows GSMTC (WinRT) + Spotify Connect + LRCLIB |
| **CustomBackground** (Desktop Wallpaper + `.mp4`/`.gif`/`.png`) | Caelestia, swww/awww, hyprpaper, mpvpaper, KDE, GNOME, XFCE, feh, nitrogen + custom files | Windows Desktop Wallpaper, Lively Wallpaper, Wallpaper Engine, CachedFiles + custom files |
| **ScreenRecorder** (`Alt+Shift+S` / `Alt+Shift+R`) | `~/Pictures/Ewog` & `~/Videos/Ewog` | `%USERPROFILE%\Pictures\Ewog` & `%USERPROFILE%\Videos\Ewog` |
| **MediaAlbum** & **AutoBackup** encryption | System keyring | Windows DPAPI |

> **Platform notes:**
> - On Windows, the volume slider in `MusicControls` is only available when **Spotify Connect** is active because Windows GSMTC does not expose per-app volume control (playback, seek, shuffle, repeat, player switching, and synced lyrics work across all Windows media players).
> - On Linux, `MusicControls` uses `gdbus` (pre-installed on most distributions).

---

## 🧪 Development Commands

- Type check: `pnpm testTsc`
- Lint & checks: `pnpm lint && pnpm lint:intl && pnpm lint:patches`
- Standalone build: `pnpm buildStandalone`
- Build installers: `pnpm build:installer`
- Contributing guide: [CONTRIBUTING.md](./CONTRIBUTING.md)
- Security policy: [SECURITY.md](./SECURITY.md)
- Privacy policy: [PRIVACY_POLICY.md](./PRIVACY_POLICY.md)

---

## ⚖️ License & Upstream Attribution

Ewog is licensed under the **GNU General Public License v3.0 or later (`GPL-3.0-or-later`)** — see [LICENSE](./LICENSE).

- **Upstream Projects:** Ewog's base client loader, webpack patcher, Electron bootstrap, and internal APIs (`src/api`, `src/webpack`, `src/main`, `src/components`, `src/plugins/_core`, `src/plugins/_api`, `src/ewogplugins/_api`) are derived from **[Equicord](https://github.com/Equicord/Equicord)** and **[Vencord](https://github.com/Vendicated/Vencord)** (both licensed under `GPL-3.0-or-later`). Full copyright and license notices are preserved in [NOTICE](./NOTICE).
- **Original Works:** All 60 plugins in `src/userplugins/`, custom Ewog themes, the bilingual localization layer, and the Go standalone installer (`installer/`) are original Ewog works.
- **Additional Notices:** Embedded third-party components (`idb-keyval`, BetterDiscord theme parser, `turkish-deasciifier`) are attributed in [NOTICE](./NOTICE).

---

## 🇹🇷 Türkçe Özet

**Ewog**, **Windows 10/11** ve **Linux** için geliştirilmiş, hız ve gizlilik odaklı, **çift dilli (İngilizce / Türkçe)** açık kaynaklı bir Discord masaüstü istemci modudur.

- **Canlı Dil Değiştirme:** Varsayılan olarak İngilizce açılır; **Ayarlar (⚙️) → Ewog → Language** bölümünden yeniden başlatmaya gerek kalmadan anında **Türkçe** diline geçilebilir.
- **Tek Dosya Kurucu:** [Releases](https://github.com/Gorkem-Taha/Ewog/releases/latest) sayfasından `EwogSetup.exe` (Windows) veya `ewog-setup-linux` (Linux) indirip **`1`** ile kurabilir, **`2`** ile kaldırabilir veya **`AutoUpdater`** ile tek tıkla SHA-256 doğrulamalı güncelleme alabilirsiniz.
- **60 Özgün Eklenti:** `ServerDock`, `DirectMessageUI`, `ThemePalette`, `CustomBackground`, `MusicControls` (MPRIS2/GSMTC/Spotify + LRCLIB canlı şarkı sözleri), `VoiceActivityLog`, `ScreenRecorder`, `LiteMode`, `ClientBoost`, `PerformanceMonitor`, `HiddenChannels`, `MessageLogger`, `ReportsHub`, `PrivacyLock`, `StreamPrivacy`, `SettingsBackup`, `TurkishTextFixer` ve daha fazlası dahili olarak gelir.
- **Lisans & Atıf:** `GPL-3.0-or-later` ([LICENSE](./LICENSE)) ile lisanslanmıştır. Çekirdek yükleyici ve dahili API'ler [Equicord](https://github.com/Equicord/Equicord) ve [Vencord](https://github.com/Vendicated/Vencord) tabanlıdır; tüm atıflar [NOTICE](./NOTICE) dosyasında yer alır.
