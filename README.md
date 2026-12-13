# Ewog

**A fast, privacy-first, bilingual (English / Turkish) Discord desktop client mod for Windows 10/11 and Linux — powered by 87 original built-in plugins, Discord Data Lab analytics, a low-memory performance engine, WebGL GPU Aurora shaders, active anti-phishing/anti-RAT protection, local AI summarization, WebRTC diagnostics, real-time voice DSP, OS-keyring secret storage, and a single-binary cross-platform installer.**

> Built by **[Görkem Taha (OWog)](https://owog.dev)** · 🌐 **[owog.dev](https://owog.dev)** · 💻 **[GitHub (@Gorkem-Taha)](https://github.com/Gorkem-Taha)** · 📦 **[Latest Releases](https://github.com/Gorkem-Taha/Ewog/releases/latest)**

> [Highlights](#-key-highlights) · [Language Switcher](#-bilingual-english--turkish-live-language-switcher) · [Performance Engine](#-performance--resource-engine) · [Quick Install](#-quick-install--standalone-installer-windows--linux) · [Build from Source](#-building-from-source) · [All 87 Plugins](#-built-in-original-plugins-87) · [Platform Matrix](#-windows-vs-linux-feature-matrix) · [License & Attribution](#-license--upstream-attribution) · [Türkçe Kılavuz](#-türkçe-kılavuz)

---

## ✨ Key Highlights

- **87 Built-In Original Plugins:** Every user-facing plugin in `src/userplugins/` is written specifically for Ewog with clean, descriptive names, per-feature toggles, right-click hide/reorder top-bar buttons, and zero third-party telemetry.
- **Live Bilingual UI (English Default + Turkish):** Switch instantly between **English** and **Türkçe** in **Settings → Ewog → Language** — no restart required. Every Ewog setting tab, sidebar item, Ewog Desktop setting, plugin card, modal, and custom panel updates live.
- **Performance & Memory Engine (`ClientBoost` + `LiteMode`):** V8 heap cap (`--max-old-space-size=1024`), GPU rasterization, 100 MB disk cache ceiling, automatic background sleep on window blur/minimize (pausing videos, shaders, and CSS animations for ~0% idle GPU), 144 FPS isolated message scrolling (`content-visibility: auto`), and bounded history caches.
- **WebGL GPU Aurora Shader (`CustomBackground`):** Smooth 30 FPS multi-ribbon northern-lights GPU shader using ~5 MB VRAM with zero video decoding, 4 color palettes, Chameleon theme color sync, and automatic sleep when unfocused or streaming — alongside full `.mp4`/`.webm`/`.gif`/`.png` custom and desktop wallpaper sync.
- **Modern Redesigned Interface:** Bottom macOS-style `ServerDock` with drag-and-drop folders and live voice previews, redesigned `DirectMessageUI` with favorites and instant filters, frosted-glass `HeaderBarUI` / `ChatInputUI` / `ChannelListUI` / `MemberListUI`, and live `ThemePalette` switcher.
- **Local-First Privacy & Security:** Zero telemetry, PIN-protected `PrivacyLock` with hidden server/DM vault, one-click `StreamPrivacy`, pre-send `SensitiveDataGuard`, `MetadataGuard` EXIF stripping, `LinkShield`, optional `EndToEndEncryption`, and password-protected `.ewogbak` backups.
- **One-Click Cross-Platform Installer & SHA-256 Updater:** Single standalone binary for Windows (`EwogSetup.exe`) and Linux (`ewog-setup-linux`), plus in-app SHA-256 verified updates via `AutoUpdater`.

---

## 🌐 Bilingual (English & Turkish) Live Language Switcher

Ewog starts in **English** by default and supports full live switching to **Turkish**:

1. Open Discord **Settings (⚙️) → Ewog**.
2. Select **English (Default)** or **Türkçe** under **Language**.
3. Settings, plugin cards, plugin search (matches both languages), option descriptions, and custom panels update **immediately** without restarting Discord.

---

## ⚡ Performance & Resource Engine

Classic Electron clients tend to grow unbounded in RAM and waste GPU cycles while minimized or gaming. Ewog `v1.16.0` addresses every major source of overhead while preserving full UI customization:

| Optimization Layer | What It Does | Impact |
| --- | --- | --- |
| **Electron Main-Process Flags** (`patcher.ts`) | Applies `--max-old-space-size=1024`, `--enable-gpu-rasterization`, `--disk-cache-size=104857600` (100 MB cap), `--disable-metrics`, and `backgroundThrottling: true` on the main window. | Prevents V8 heap and disk cache bloat; throttles background renderer timers when minimized. |
| **Smart Window-Blur Sleep** (`ClientBoost` + `LiteMode`) | Detects window blur/minimize via a shared `runtimeHub` listener, pauses `.mp4` wallpapers & WebGL Aurora `requestAnimationFrame` loops, and freezes CSS animations & typing dots. | Drops idle background GPU usage close to **0%**. |
| **144 FPS Isolated Scrolling** (`ClientBoost` + `LiteMode`) | Applies `contain: layout style` and `content-visibility: auto; contain-intrinsic-size: auto 64px` strictly to message list items. | Eliminates off-screen message layout/paint work during fast scrolling. |
| **WebGL GPU Aurora Shader** (`CustomBackground`) | Replaces heavy H.264/VP9 `.mp4` video decoding with a DPR-capped (≤1.25×), 30 FPS WebGL1 fragment shader. | **~5 MB VRAM** and near-zero CPU compared to continuous video decode. |
| **Bounded Local Caches** (`ReportsHub`, `ProfileHistory`, `VoiceActivityLog`) | Enforces clean memory caps (1,000 reports preserving starred items; 500–1,000 tracked user/voice state entries with automatic stale-channel cleanup). | Prevents long-session RAM creep over days of uptime. |
| **Gaming / Low-Spec Mode** (`LiteMode`) | Optional one-click or auto-on-game mode disabling animations, `backdrop-filter` blur, shadows, animated cosmetics, role gradients, and background media. | Maximizes FPS and minimizes frame pacing jitter during games. |

---

## ⭐ Quick Install — Standalone Installer (Windows & Linux)

No Git, Node.js, or pnpm required. The standalone Go installer bundles Ewog, all 87 plugins, and the `OWog.css` theme into a single binary:

1. Download the latest release binary from **[Releases](https://github.com/Gorkem-Taha/Ewog/releases/latest)**:
   - **Windows 10/11:** Download `EwogSetup.exe` and double-click it. *(If SmartScreen prompts, click **More info → Run anyway**.)*
   - **Linux (x86_64 — Arch/pacman, `.deb`, `.tar.gz`, Flatpak):**
     ```bash
     chmod +x ewog-setup-linux
     # For system-wide Discord (/usr/share/discord, /opt/discord, /usr/lib/discord):
     sudo ./ewog-setup-linux
     # Or for user-level Flatpak / ~/Discord installs:
     ./ewog-setup-linux
     ```
     *(When run with `sudo`, the installer automatically targets your real user's `~/.config/Ewog` with proper ownership, grants Flatpak sandbox permissions automatically when patching Flatpak Discord, and launches Discord as your normal user — never as `root`. Note: Snap Discord is read-only SquashFS and cannot be patched directly.)*
2. Press **`1`** (Enter) in the interactive menu — or run non-interactively with `--install`.
3. The installer automatically:
   - Detects and cleanly closes Discord,
   - Installs Ewog, all 87 built-in plugins, and `OWog.css`,
   - Enables `OWog.css` in settings automatically,
   - Optionally relaunches Discord right away.
4. **In-app Updates:** `AutoUpdater` checks for new releases on startup and applies SHA-256 verified updates in one click. You can also update via CLI using `--update`.
5. **Clean Uninstall:** Run `--uninstall` (or menu option **`2`**) at any time to restore stock Discord cleanly.

---

## 🛠 Building from Source

### Prerequisites
- **Git** — [git-scm.com](https://git-scm.com/downloads)
- **Node.js 22+** — [nodejs.org](https://nodejs.org/)
- **pnpm** — `corepack enable` or `npm install -g pnpm`
- **Go 1.22+** — optional, only needed to compile standalone installer binaries (`pnpm build:installer`)
- **Discord Desktop** (or Ewog Desktop on Linux), launched at least once.

> Fully close Discord from the system tray before installing or updating.

### Linux
```bash
git clone https://github.com/Gorkem-Taha/Ewog.git ~/projects/Ewog
cd ~/projects/Ewog
pnpm install
pnpm buildStandalone
pnpm build
```
To also build `dist/installer/EwogSetup.exe`, `dist/installer/ewog-setup-linux`, and `ewog-update-manifest.json`:
```bash
pnpm build:installer
```
Or run the guided script: `bash scripts/install-ewog.sh`.

### Windows (PowerShell)
```powershell
git clone https://github.com/Gorkem-Taha/Ewog.git "$HOME\projects\Ewog"
cd "$HOME\projects\Ewog"
pnpm install
pnpm buildStandalone
pnpm build
```
Or run the guided script: `powershell -ExecutionPolicy Bypass -File .\scripts\install-ewog.ps1`.

---

## 🧩 Built-In Original Plugins (87)

All 80 original plugins live in `src/userplugins/` and can be enabled, disabled, or customized under **Settings → Ewog → Plugins**. Existing users upgrading from earlier versions keep all settings automatically via built-in migration.

### 1. Performance, Client Enhancements & Inspection
| Plugin | Default | Description |
| --- | :---: | --- |
| **ClientBoost** | On | Background blur sleep, 144 FPS isolated scrolling, zero-fade transitions, Electron low-memory/GPU flags, voice join guard (double-click or confirmation modal), DM 3-min call keep-alive, anti-AFK move, Spotify keep-playing in voice, independent Discord system sound volume (`0–100%`), quick reactions count (`3–12`), and automatic tracking parameter removal (`utm_*`, `fbclid`, `gclid`, `si`, etc.). |
| **LiteMode** | Off | Ultra-lightweight Low-Spec / Gaming mode with per-effect switches (animations, blur/shadows, animated assets, role gradients, GIFs, video wallpaper, layout simplification) plus automatic activation when a game is running. |
| **PerformanceMonitor** | On | Live FPS, JS heap RAM, and DOM node telemetry inside `ReportsHub` with per-plugin CPU/GPU/Memory/IPC impact ratings and quick toggles. |
| **AutoUpdater** | On | Automatic release checker with SHA-256 verified one-click in-app updates (supports optional token for private forks). |
| **HiddenChannels** | On | Reveals locked/hidden channels in the sidebar with an inspector showing topic, slowmode, live voice occupants, and allowed/admin/denied roles and users (respects `PrivacyLock`). |
| **ServerBots** | On | Lists every bot in the active server with verification badges, online status, roles, and Administrator / high-permission risk warnings. |
| **PermissionPreview** | Off | Previews which loaded members gain or lose channel access before saving role permission changes. |
| **MessageLogger** | On | Locally preserves deleted messages and edit histories inline and in a modal viewer, including deleted attachments and bot/self filters. |
| **MediaSaver** | On | Adds right-click Save Image / Save Video / Copy Image at full original uncropped resolution on expanded media modals, plus click-to-enlarge & right-click save (4096px) for profile avatars and banners. |
| **ImageZoom** | On | Real-time GPU-composited magnifying lens on chat images, avatars, and lightboxes (hold click or Shift + hover, mouse wheel adjusts 1.5×–6× magnification). |
| **BiggerStreamPreview** | On | Enlarges any live stream's preview image to full size via hover button or right-click menu without joining the stream. |

### 2. UI, Themes & Visual Customization
| Plugin | Default | Description |
| --- | :---: | --- |
| **ServerDock** | On | Moves the server list into a bottom dock with magnification, drag-and-drop folder merging, favorites, native Discord context menus, live voice-room hover previews, and a Mark All Read button. |
| **DirectMessageUI** | On | Modernized DM sidebar with instant search, `All / Favorites / Unread / Groups` tabs, native context menus, typing indicators, relationship colors, and platform/voice/activity indicators. |
| **CustomBackground** | On | Dynamic background manager featuring **WebGL GPU Aurora Shader** (4 presets, ~5 MB VRAM), Windows/Linux desktop wallpaper auto-sync, custom `.mp4`/`.webm`/`.gif`/`.png`/`.jpg` files or HTTPS URLs, visual filters, Chameleon color extraction, and smart auto-pause. |
| **ThemePalette** | On | Live top-bar palette switcher (Default, Neon Purple, Night Teal, Dark Obsidian, Dynamic Server Accent, and Chameleon Wallpaper Sync). |
| **HeaderBarUI** | On | Frosted-glass top header bar with clickable live voice status pill (channel, ping in ms, and active duration). |
| **ChatInputUI** | On | Floating frosted-glass message composer, accented reply previews, and styled glass code blocks. |
| **ChannelListUI** | On | Quick channel search bar with unread/voice filters and refreshed frosted-glass channel rows. |
| **MemberListUI** | On | Frosted-glass member cards and a compact live voice-room mini card above your profile area. |
| **EnhancedRoleStyles** | On | Renders gradient and holographic role styles across chat, member lists, voice participants, reactions, and polls. |
| **UsernameDisplay** | On | Displays `(@username)` next to display names in chat with customizable friend (purple), blocked (red), and other (teal) relationship colors. |
| **PlatformIndicators** | On | Displays Desktop, Mobile, Web, Console, and VR online platform icons in chat, member lists, DMs, and profiles. |
| **ActivityIcons** | On | Compact circular game/music/stream activity badges next to usernames with rich hover cards. |
| **CommandSpotlight** | On | Press **`Ctrl+Shift+P`** or **`Alt+Space`** for instant navigation across servers, channels, DMs, theme palettes, and quick actions. |
| **ServerChannelMap** | On | Displays a structured category map of all accessible channels in the current server with instant filtering. |
| **QuickStatusPresets** | On | One-click top header bar switcher for Discord online status and custom status presets — edit or delete any preset (including defaults), restore defaults, and Save Current Status. |
| **FriendsSince** | On | Displays friendship start date & duration, locally cached mutual server count, and account creation age on user profiles. |
| **UserIntel** | On | Right-click any user to open a deep inspection modal with live official badges, banner/avatar zoom, mutual servers & colored roles, live voice/activity status, and local history. |
| **FriendsManager** | On | Searchable, sortable Friends Manager dashboard inside `ReportsHub` showing friendship age, mutual servers, live voice status, pending/blocked tabs, and 1-click Inspect/Watchlist/VIP controls. |
| **CustomSounds** | On | Replaces Discord system sounds (message, mute, deafen, join, leave, call, stream) with your own `.mp3`/`.wav`/`.ogg` audio files and per-sound volume. |

### 3. Voice, Streaming, Music & Recording
| Plugin | Default | Description |
| --- | :---: | --- |
| **MusicControls** | On | Universal mini-player above your profile area supporting **Spotify Connect**, **Linux MPRIS2**, and **Windows GSMTC**, playlist picker, pinned playlists, and **LRCLIB live synced karaoke lyrics** with click-to-seek. |
| **VoiceActivityLog** | On | Records voice channel joins, leaves, moves, mute/deafen, camera, and stream events per channel with rapid join/leave troll detection and a live top-left button. |
| **ScreenRecorder** | On | Hotkey screenshots (**`Alt+Shift+S`** → `Pictures/Ewog` + clipboard) and `.webm` screen recordings (**`Alt+Shift+R`** → `Videos/Ewog`, 30/60 FPS) with independent microphone and system/voice audio toggles and an in-app gallery. |
| **VoiceIndicators** | On | Speaker badge next to users currently in voice across chat, member lists, DMs, profiles, and Friends; hover for participants or click to navigate without joining. |
| **VoiceFriendsTracker** | On | Quiet top-bar counter showing friends currently in voice grouped by server and channel with one-click navigation or join. |
| **VoiceVolumeMemory** | On | Remembers custom per-user voice volumes (`25%–200%` quick menu) and reapplies them automatically when joining voice. |
| **StreamViewers** | On | Shows live viewer avatars and count above your bottom-left user area while screen sharing. |
| **ActivityToggle** | On | One-click activity sharing toggle button next to mute and deafen controls. |
| **VoiceTimer** | Off | Displays live connected duration next to participants in voice channels. |
| **WatchlistAlerts** | Off | Tracks selected users and notifies when they join/leave voice, stream, start games, or come online. |
| **VoiceFollow** | On | Automatically follows a selected user across voice channels (via right-click, Friend Picker, or User ID) with customizable delay, random jitter, permission checks, and optional leave-follow. |
| **VoiceSlotWatcher** | On | Right-click any full voice channel to automatically join (or notify) the moment a slot opens, with configurable delay, auto-retry, and a live header pill. |
| **VoiceNetLab** | On | Real-time WebRTC voice & stream diagnostics lab with 30s RTT ping sparkline, packet loss %, jitter, active audio/video codecs, live bitrates, resolution & FPS, and quality verdict. |
| **VoiceAudioDSP** | On | Real-time Web Audio anti-scream limiter, loudness normalizer, and 3-band EQ (`Balanced`, `Anti-Scream`, `Voice Clarity`, `Warm / Podcast`, `Custom`) with live gain-reduction meter. |

### 4. Reports, Privacy, Security & Chat Utilities
| Plugin | Default | Description |
| --- | :---: | --- |
| **ReportsHub** | On | Unified local dashboard featuring **Account & Security** (full account dossier, badges, 2FA/security score, live `AccountGuard` threat feed), **Dedicated Watchlist Pages** (per-person live status/voice/timeline/notes dossier), merged **Search & User Lookup**, **Bookmarks**, Mentions, Role Changes, Moderation Radar, Profile History, Voice Activity Logs, Daily Summaries, Performance Monitor, Media Albums, and Screen Recordings. |
| **AccountGuard** | On | Active account protection shield blocking dangerous executable/script downloads, disguised double-extension traps (`.png.exe`, `.mp4.scr`, RLO spoofing), malicious `.svg` links, IP grabbers, Discord/Steam phishing domains, high-risk OAuth2 permission scopes, and accidental outgoing token leaks. |
| **QuickTranslate** | On | One-click inline translation for incoming messages (`auto → EN/TR/DE/FR/ES/RU/JA`) plus a chat bar button to translate outgoing drafts directly in place. |
| **MessageBookmarks** | On | Bookmark any message with custom tags, live search, and one-click jump inside `ReportsHub` and Watchlist person pages. |
| **MessageReminders** | On | Right-click any message to set quick presets (`15m`, `1h`, `3h`, `Tomorrow 10:00`) or custom reminders with click-to-jump desktop notifications and `ReportsHub` alerts. |
| **LocalAI** | On | Privacy-first chat summarizer ("Summarize Recent Messages") and message/code assistant powered by local Ollama, LM Studio, or optional custom OpenAI-compatible API key. |
| **EwogAutomations** | On | Visual local If-This-Then-That automation rule engine inside `ReportsHub` connecting games, voice, streams, watchlist, and schedules to `LiteMode`, status, theme, and notifications. |
| **ModCommandCenter** | On | Server moderation hub in `ReportsHub` featuring live Audit Log viewer & JSON export, heuristic Fake/Alt Account risk scanner + join-raid alerts, and full 52-permission Role & Permissions matrix. |
| **CacheInspector** | On | Visual IndexedDB per-plugin storage breakdown and cross-platform local disk folder inspector (`Pictures/Ewog`, `Videos/Ewog`, Ewog config, Chromium cache) with safe 1-click cleanup. |
| **ModerationRadar** | On | Tracks friend removals, declined requests, timeouts, server mute/deafen, and voice kicks/moves with audit-log actor lookup. |
| **RoleChanges** | On | Logs role additions (green) and removals (red) with offline catch-up and audit-log actor lookup. |
| **ProfileHistory** | Off | Records friends' username, display name, and avatar changes with large avatar preview, album saving, and download. |
| **MentionTracker** | Off | Captures role mentions, `@everyone`/`@here`, and custom keywords into `ReportsHub`. |
| **DailySummary / UnifiedSearch / UserSummary** | Off | Daily activity recaps, cross-report/file search, and per-user interaction summaries. |

### 5. Discord Data Lab (`ReportsHub → Discord Data Lab`)
| Plugin | Default | Description |
| --- | :---: | --- |
| **AffinityRadar** | On | Visualizes Discord's internal affinity scores (Overall / DM / Voice / Server) for your top 25 closest users, top servers/channels, non-friends with high affinity, and inactive friends. |
| **DataPackageWrapped** | On | 100% local Discord GDPR `package.zip` / folder analyzer (with ZIP-bomb memory caps) generating an interactive Wrapped dashboard with top contacts, 24h & weekday heatmaps, words, and emojis. |
| **ServerPulse** | On | Live server online/platform/boost pulse, top active games, busiest voice channels, and a global "Who is Playing What?" lobby finder across friends and mutual servers. |
| **ChatAnalytics** | On | Polite on-demand DM & channel analyzer computing message share split, median/average reply speed, 24h heatmap, top emojis/words, and longest daily streak. |
| **ServerChangelog** | On | Logs silent server changes across joined guilds: added/deleted/renamed channels, roles, custom emojis/stickers (with CDN preview & download), and server icon/banner updates. |
| **VoiceSessionStats** | On | Measures real speaking time per participant (`SPEAKING` events), turn counts, mute durations, and Silent/Ghost viewers in voice calls with a 50-session history browser. |
| **NitroBoostTracker** | On | Read-only dashboard for active Nitro renewal, server boosts, next boost badge milestone countdown, transfer cooldowns, gift inventory, and maskable spend summary. |
| **ActivityHistory** | On | Passively records your and your friends' game playtime (7d / 30d / all-time) and Spotify artists/tracks to build playtime charts and friend **Music Taste Match (%)** cards. |

### 6. Privacy, Encryption, Backups & Productivity
| Plugin | Default | Description |
| --- | :---: | --- |
| **PrivacyLock** | Off | PIN lock on startup/idle/minimize/OS lock (`Ctrl+L`, persistent brute-force backoff, 600k PBKDF2), automatic voice mute/deafen on lock, notification redaction, and a hidden server/DM vault honored across all Data Lab & ReportsHub views. |
| **StreamPrivacy** | On | One-click streaming privacy mode (`Alt+Shift+Y`) that cleanly blurs DMs, names, avatars, voice participants, chat messages, and servers in place with adjustable blur strength (4–20 px) and optional hover-unblur. |
| **LinkShield** | Off | Warns on disguised phishing links, shorteners, and risky file extensions; optional stranger DM link quarantine. |
| **SensitiveDataGuard** | Off | Pre-send scanner that warns before sending credit cards, IBANs, national IDs, passwords, or API tokens. |
| **MetadataGuard** | Off | Detects and strips hidden EXIF/GPS/device metadata from uploaded photos and videos. |
| **EndToEndEncryption** | Off | Optional local end-to-end encryption for selected DM conversations. |
| **MediaAlbum** | On | Hover any image/video and press **`Ctrl+X`** to save it into local (optionally encrypted) albums. |
| **SettingsBackup / AutoBackup / ChatArchive** | Off | Manual and scheduled password-protected `.ewogbak` backups plus offline HTML chat archiving with attachments. |
| **FocusMode / NotificationRules / UserNotes** | Off | Timed focus sessions with quiet hours, per-channel notification rules, and local private notes on user profiles. |
| **TimestampBuilder / MessageTemplates / ReplyThreads / SendConfirmation / UndoSend / TurkishTextFixer** | Mixed | Live Discord timestamp builder (`🕐` / `/zaman`), reusable templates, visual reply thread trees, send target confirmation, delayed undo-send buffer, and optional Turkish diacritic restoration. |

---

## 💻 Windows vs. Linux Feature Matrix

| Capability | Linux | Windows 10/11 |
| --- | --- | --- |
| All 87 UI, Data Lab, performance, voice, privacy, and chat plugins | Full support | Full support |
| **CustomBackground** WebGL GPU Aurora Shader | WebGL1 (~5 MB VRAM) | WebGL1 (~5 MB VRAM) |
| **CustomBackground** Desktop Wallpaper Sync | Caelestia, swww/awww, hyprpaper, mpvpaper, KDE, GNOME, XFCE, feh, nitrogen | Windows Wallpaper, Lively Wallpaper, Wallpaper Engine, CachedFiles |
| **MusicControls** (Player + Synced Lyrics) | MPRIS2 (`gdbus`) + Spotify Connect + LRCLIB | Windows GSMTC (WinRT) + Spotify Connect + LRCLIB |
| **ScreenRecorder** (`Alt+Shift+S` / `Alt+Shift+R`) | `~/Pictures/Ewog` & `~/Videos/Ewog` | `%USERPROFILE%\Pictures\Ewog` & `%USERPROFILE%\Videos\Ewog` |
| **PrivacyLock** System Lock Detection | `powerMonitor` + Linux lockscreens | Native Windows `Win+L` (`powerMonitor`) |
| **Encrypted Secrets** (`LocalAI`, `AutoUpdater`, `AutoBackup`, `MediaAlbum`) | System keyring (`safeStorage`) | Windows DPAPI (`safeStorage`) |

> **Platform notes:**
> - On Windows, the volume slider inside `MusicControls` is shown when **Spotify Connect** is active (Windows GSMTC does not expose per-app volume control; playback, seek, shuffle, repeat, player switching, and synced lyrics work across all Windows media players).
> - On Linux, `MusicControls` uses `gdbus` (pre-installed on virtually all desktop distributions).

---

## 🧪 Development & Verification

```bash
pnpm testTsc                                # TypeScript strict type check
pnpm lint && pnpm lint:intl && pnpm lint:patches  # Oxlint + Intl + Webpack patch checks
pnpm buildStandalone && pnpm build          # Build desktop & ewogdesktop bundles
pnpm build:installer                        # Compile EwogSetup.exe & ewog-setup-linux
```

See [CONTRIBUTING.md](./CONTRIBUTING.md), [SECURITY.md](./SECURITY.md), and [SETUP.md](./SETUP.md).

---

## ⚖️ License & Upstream Attribution

Ewog is licensed under the **GNU General Public License v3.0 or later (`GPL-3.0-or-later`)** — see [LICENSE](./LICENSE).

- **Upstream Projects:** Ewog's base client loader, webpack patcher, Electron bootstrap, and internal APIs (`src/api`, `src/webpack`, `src/main`, `src/components`, `src/plugins/_core`, `src/plugins/_api`, `src/ewogplugins/_api`) are derived from **[Equicord](https://github.com/Equicord/Equicord)** and **[Vencord](https://github.com/Vendicated/Vencord)** (both `GPL-3.0-or-later`). Full copyright and license notices are preserved in [NOTICE](./NOTICE).
- **Original Works:** All 87 plugins in `src/userplugins/`, custom Ewog themes, the bilingual localization engine (`EwogI18n`), and the standalone Go installer (`installer/`) are original Ewog works.
- **Additional Notices:** Embedded third-party libraries (`idb-keyval`, BetterDiscord theme parser, `turkish-deasciifier`) are documented in [NOTICE](./NOTICE).

---

## 🇹🇷 Türkçe Kılavuz

**Ewog**, **Windows 10/11** ve **Linux** için geliştirilmiş; hız, düşük kaynak kullanımı ve gizlilik odaklı, **çift dilli (İngilizce / Türkçe)** bir Discord masaüstü istemci modudur.

### Hızlı Başlangıç
1. **[Releases](https://github.com/Gorkem-Taha/Ewog/releases/latest)** sayfasından işletim sistemine göre `EwogSetup.exe` (Windows) veya `ewog-setup-linux` (Linux) dosyasını indir.
2. Çalıştırıp **`1`** ile kur (güncellemek için `--update`, tamamen kaldırıp orijinal Discord'a dönmek için `--uninstall`).
3. **Dil Değiştirme:** Ewog varsayılan olarak **İngilizce** açılır. **Ayarlar (⚙️) → Ewog → Language** alanından yeniden başlatmaya gerek kalmadan anında **Türkçe**'ye geçebilirsin.

### Öne Çıkan Yenilikler
- **87 Temiz İsimli Özgün Eklenti (Windows 10/11 & Linux Tam Uyumlu):** `AccountGuard`, `AffinityRadar`, `DataPackageWrapped`, `ServerPulse`, `ChatAnalytics`, `ServerChangelog`, `VoiceSessionStats`, `NitroBoostTracker`, `ActivityHistory`, `VoiceNetLab`, `VoiceAudioDSP`, `EwogAutomations`, `LocalAI`, `ModCommandCenter`, `CacheInspector`, `UserIntel`, `FriendsManager`, `VoiceFollow`, `VoiceSlotWatcher`, `MessageBookmarks`, `MessageReminders`, `QuickTranslate`, `ImageZoom`, `BiggerStreamPreview`, `CustomSounds`, `QuickStatusPresets`, `FriendsSince`, `ServerDock`, `DirectMessageUI`, `ReportsHub`, `CustomBackground`, `ClientBoost`, `LiteMode`, `HiddenChannels`, `MediaSaver`, `VoiceActivityLog`, `MusicControls`, `ScreenRecorder`, `PerformanceMonitor`, `PrivacyLock` ve daha fazlası.
- **Discord Veri Laboratuvarı (`Ewog Raporları`):** Yakınlık ve İlişki Skoru (`AffinityRadar`), %100 yerel `package.zip` Wrapped analizörü (`DataPackageWrapped`), canlı Sunucu Nabzı & Oyun Lobisi (`ServerPulse`), Sohbet & DM Analitiği (`ChatAnalytics`), Sessiz Sunucu Değişiklikleri (`ServerChangelog`), Ses Konuşma Analitiği (`VoiceSessionStats`), Nitro/Boost/Hediye Panosu (`NitroBoostTracker`) ve Oyun & Spotify Geçmişi (`ActivityHistory`).
- **Tam Canlı Çift Dil (İngilizce / Türkçe) & Özelleştirilebilir Arayüz:** Sol ayarlar menüsü, tüm Ewog sekmeleri, `Ewog-Desktop` ayarları ve tüm eklentiler tek tıkla canlı dil değiştirir; üst çubuk butonları sağ tıkla gizlenebilir ve Ayarlar'dan ↑/↓ sıralanabilir; `StreamPrivacy` tüm hassas alanları yerinde bulanıklaştırır.
- **Güvenlik & Gizlilik:** Sıfır telemetri, `AutoUpdater` sabit repo doğrulaması, `LocalAI` ve `AutoUpdater` sırları için işletim sistemi anahtarlığı (`safeStorage`), `AccountGuard` oltalama/RAT/token kalkanı, `PrivacyLock` 600k PBKDF2 + kalıcı kilit ve tüm Veri Laboratuvarı görünümlerinde gizli DM/sunucu gizleme.
- **Performans & Bellek Motoru:** Electron bellek/GPU bayrakları (`1024 MB` V8 tavanı, `100 MB` disk önbellek sınırı, arka planda otomatik uyku), 144 FPS izole mesaj kaydırma, sınırlı bellek geçmişleri ve video çözmeden ~5 MB VRAM ile çalışan **WebGL GPU Aurora Shader** arka plan modu.
- **Günlük Pratik Araçlar (`ClientBoost`):** Yanlışlıkla sese girme koruması (onay penceresi), DM 3 dk çağrı + AFK engeli, seslide Spotify durmama, konuşanların sesine dokunmadan Discord bildirim seslerini ayrı kısma, hızlı tepki artırıcı (`3 → 12`) ve takip parametresi temizleyici.
- **Lisans ve Atıf:** `GPL-3.0-or-later` ([LICENSE](./LICENSE)); çekirdek yükleyici için şeffaf Equicord/Vencord atfı [NOTICE](./NOTICE) dosyasında yer alır.
- **Geliştirici:** **[Görkem Taha (OWog)](https://owog.dev)** · Web Sitesi: **[owog.dev](https://owog.dev)** · GitHub: **[@Gorkem-Taha](https://github.com/Gorkem-Taha)**
