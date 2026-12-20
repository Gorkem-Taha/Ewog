# Ewog

Ewog is a Discord desktop client mod for Windows 10/11 and Linux, built on the Equicord/Vencord loader. It adds 89 plugins of its own, a redesigned interface, local activity reports, and an English/Turkish UI you can switch without restarting.

[Download](https://github.com/Gorkem-Taha/Ewog/releases/latest) · [Install](#install) · [Plugins](#plugins) · [Privacy](#privacy-and-network-access) · [Build from source](#build-from-source) · [Türkçe](#türkçe)

> [!WARNING]
> Ewog is an unofficial project and is not affiliated with or endorsed by Discord. Modifying the Discord client is against [Discord's Terms of Service](https://discord.com/terms), and plugins such as `HiddenChannels`, `MessageLogger`, and `VoiceFollow` may carry additional risk. Use Ewog at your own risk.

## What it does

- **Interface:** moves the server list into a bottom dock, redesigns the DM list, header, composer, and member list, and adds theme palettes, custom backgrounds, and a live `CustomRPC` Rich Presence studio.
- **Reports:** `ReportsHub` can collect mentions, role changes, moderation events, voice logs, bookmarks, and statistics on one page, stored on your computer. Some of these reports are off by default.
- **Voice and media:** real-time `AudioVisualizer` (5 styles, 8 palettes incl. wallpaper match & custom colors, Smart Audio Focus, AGC, compact size/spread & FPS controls), custom global/in-app keybinds (`QuickKeybinds`), synced lyrics with optional speech Auto-Ducking, screen recording, per-user volume memory, connection diagnostics, and a voice limiter with EQ.
- **Privacy:** PIN lock, stream blur, metadata stripping, outgoing message checks, encrypted backups, and optional encrypted DMs.
- **Performance:** pauses background work when Discord is not focused, limits caches, and offers a reduced-effects mode for games and slower computers.

Ewog starts in English. To change the language, open **Settings → Ewog → Language**.

## Install

Download the installer from the [latest release](https://github.com/Gorkem-Taha/Ewog/releases/latest). It contains Ewog, all 89 plugins, and the OWog theme, so you do not need Git or Node.js. The installer's own menu is currently in Turkish; the option numbers are explained below.

**Windows 10/11:** run `EwogSetup.exe`. If SmartScreen appears, choose **More info → Run anyway**.

**Linux (x86_64):**

```bash
chmod +x ewog-setup-linux

# Discord installed system-wide (pacman, .deb, /opt, /usr/share)
sudo ./ewog-setup-linux

# Discord installed for your user (Flatpak, ~/Discord)
./ewog-setup-linux
```

With `sudo`, files still go to your own `~/.config/Ewog` and Discord is started as your normal user. Flatpak permissions are set automatically. Snap is not supported because its files are read-only.

| Action | Menu option | Command-line flag |
| --- | :---: | --- |
| Install | `1` | `--install` |
| Uninstall and restore stock Discord | `2` | `--uninstall` |
| Update from GitHub | `5` | `--update` |

The installer closes Discord, installs Ewog, and enables the theme. After that, `AutoUpdater` checks for new versions at startup and lets you install them from inside Discord.

## Plugins

All 89 plugins live in `src/userplugins/` and can be turned on, off, or configured in **Settings → Ewog → Plugins**. The **Default** column shows the state on a fresh install. `ReportsHub` is enabled automatically by the plugins that depend on it.

<details>
<summary><b>Performance, client, and inspection</b> (11)</summary>

| Plugin | Default | Description |
| --- | :---: | --- |
| **ClientBoost** | On | Pauses background effects when Discord is unfocused, isolates message rendering for smoother scrolling, and applies Electron memory/GPU flags. Also confirms before joining voice, keeps DM calls open when you are alone, prevents AFK channel moves, keeps Spotify playing while you talk, adjusts system sound volume, shows 3–12 quick reactions, and removes tracking parameters from links you send. |
| **LiteMode** | Off | Turns off animations, blur, shadows, animated assets, role gradients, and video wallpapers, individually or automatically when a game starts. |
| **PerformanceMonitor** | On | Shows FPS, JavaScript memory, and DOM size in `ReportsHub`, with estimated per-plugin impact and quick toggles. |
| **AutoUpdater** | On | Checks the official Ewog repository for releases and installs SHA-256 verified updates. |
| **HiddenChannels** | On | Lists channels you cannot access, with their topic, slowmode, voice occupants, and allowed or denied roles. It does not reveal messages in them. |
| **ServerBots** | On | Lists the bots in a server with their status and roles, and flags high-permission bots. |
| **PermissionPreview** | Off | Shows which loaded members would gain or lose channel access before you save a role change. |
| **MessageLogger** | On | Keeps deleted messages, attachments, and edit history visible locally. |
| **MediaSaver** | On | Adds save and copy actions for full-resolution images and videos, and enlarges profile avatars and banners. |
| **ImageZoom** | On | Adds a magnifying lens (1.5×–6×) to images and avatars. |
| **BiggerStreamPreview** | On | Opens a stream's preview image at full size without joining. |

</details>

<details>
<summary><b>Interface and themes</b> (20)</summary>

| Plugin | Default | Description |
| --- | :---: | --- |
| **ServerDock** | On | Moves the server list to a bottom dock with magnification, drag-and-drop folders, favorites, and voice previews. |
| **DirectMessageUI** | On | Adds search, All/Favorites/Unread/Groups tabs, and typing, platform, and voice indicators to the DM list. |
| **CustomBackground** | On | Uses the Aurora shader, your desktop wallpaper, a local image or video, or an HTTPS URL as the background. Keeps the default theme until you choose one. |
| **ThemePalette** | On | Switches between Default, Purple Neon, Night Teal, Obsidian Rose, Dynamic Server Color, and Chameleon, which follows your background. |
| **HeaderBarUI** | On | Restyles the header and adds a voice status pill with channel, ping, and call duration. |
| **ChatInputUI** | On | Restyles the message composer, reply previews, and code blocks. |
| **ChannelListUI** | On | Adds channel search and unread/voice filters. |
| **MemberListUI** | On | Restyles the member list and adds a small voice room card above your profile area. |
| **EnhancedRoleStyles** | On | Shows gradient and holographic role colors in chat, member lists, voice, reactions, and polls. |
| **UsernameDisplay** | On | Shows `(@username)` next to display names, colored by relationship. |
| **PlatformIndicators** | On | Shows whether users are on desktop, mobile, web, console, or VR. |
| **ActivityIcons** | On | Shows game, music, and stream badges next to usernames. |
| **CommandSpotlight** | On | Opens a search palette for servers, channels, DMs, and actions with `Ctrl+Shift+P` or `Alt+Space`. |
| **ServerChannelMap** | On | Shows a filterable map of the channels you can access in a server. |
| **QuickStatusPresets** | On | Switches your status from editable presets in the header. |
| **FriendsSince** | On | Shows friendship date, mutual server count, and account age on profiles. |
| **UserIntel** | On | Adds a detailed user view with badges, mutual servers, roles, current activity, and local history. |
| **FriendsManager** | On | Lists friends in `ReportsHub` with sorting, friendship age, mutual servers, and pending/blocked tabs. |
| **CustomSounds** | On | Replaces Discord sounds with your own `.mp3`, `.wav`, or `.ogg` files. |
| **CustomRPC** | Off | Live Rich Presence studio for Watching, Playing, Listening, Streaming, and Competing activities with live card preview, custom/retro timestamps, external image URLs, clickable buttons, and saved presets. |

</details>

<details>
<summary><b>Voice, streaming, music, and recording</b> (16)</summary>

| Plugin | Default | Description |
| --- | :---: | --- |
| **MusicControls** | On | Adds a music player for Spotify and system media sessions, with playlists, synced lyrics from LRCLIB, and optional speech Auto-Ducking. |
| **AudioVisualizer** | On | Real-time FFT audio visualizer along the app borders, bottom Server Dock, MusicControls card, and WebGL Aurora shader, with 5 styles (Wave, Pixel LED, Bars, Pulse, Ambient), 8 palettes (incl. live wallpaper color match & custom dual color picker), Smart Audio Focus, Automatic Gain Control, auto-pause during streams/games, compact size/spread sliders, 20/24/30 FPS selector, and live quick-customize popover. |
| **QuickKeybinds** | On | Assigns custom global (in-game) or in-app keyboard shortcuts for self-mute, deafen, camera toggle, voice disconnect, Push-to-Talk, Krisp, Stream Privacy, and Ewog panels. |
| **VoiceActivityLog** | On | Logs joins, leaves, moves, mutes, cameras, and streams per channel with automatic old-log pruning, a session-scoped live drawer, and rapid join/leave flags. |
| **ScreenRecorder** | On | Takes screenshots with `Alt+Shift+S` and records `.webm` video with `Alt+Shift+R`, with separate microphone and system audio options. |
| **VoiceIndicators** | On | Shows who is in voice across chat, member lists, DMs, and profiles. Clicking opens the channel without joining. |
| **VoiceFriendsTracker** | On | Shows friends currently in voice, grouped by server and channel. |
| **VoiceVolumeMemory** | On | Remembers the volume you set for each user and reapplies it in voice. |
| **StreamViewers** | On | Shows who is watching below the Go Live panel while you share your screen. |
| **ActivityToggle** | On | Adds an activity sharing toggle next to mute/deafen and lets you hide specific games or all real games (while keeping `CustomRPC` and Spotify visible) across Linux arRPC and Windows. |
| **VoiceTimer** | Off | Shows how long each participant has been connected. |
| **WatchlistAlerts** | Off | Notifies you when selected users join voice, stream, start a game, or come online. |
| **VoiceFollow** | On | Follows a user you select between voice channels, with adjustable delay and permission checks. |
| **VoiceSlotWatcher** | On | Joins a full voice channel, or notifies you, when a place opens. |
| **VoiceNetLab** | On | Shows ping, packet loss, jitter, codecs, bitrate, resolution, and FPS for calls and streams. |
| **VoiceAudioDSP** | On | Limits sudden loud voices, normalizes volume, and adds a three-band EQ. |

</details>

<details>
<summary><b>Reports, moderation, and chat tools</b> (15)</summary>

| Plugin | Default | Description |
| --- | :---: | --- |
| **ReportsHub** | On | Central page for reports, account security, watchlists, search, bookmarks, Ewog Doctor diagnostics, and the other local tools. |
| **AccountGuard** | On | Blocks risky downloads, disguised files, known phishing and IP-logging links, and high-risk OAuth2 requests. Also stops you from sending a token by mistake. |
| **QuickTranslate** | On | Translates messages and your own drafts with Google Translate when you click the button. |
| **MessageBookmarks** | On | Saves messages with titles, tags, and notes. |
| **MessageReminders** | On | Sets reminders for messages, using presets or a custom time. |
| **EwogAutomations** | On | Runs rules based on games, voice, streams, watchlists, or schedules. |
| **ModCommandCenter** | On | Adds an audit log viewer, alt-account and raid warnings, and a role permission matrix. |
| **CacheInspector** | On | Shows local storage used by plugins and media folders, with cleanup actions. |
| **ModerationRadar** | On | Reports removed friends, declined requests, timeouts, and voice moderation. |
| **RoleChanges** | On | Reports added and removed roles, including changes made while you were offline. |
| **ProfileHistory** | Off | Records friends' username, display name, and avatar changes. |
| **MentionTracker** | Off | Collects mentions and custom keywords in `ReportsHub`. |
| **DailySummary** | Off | Summarizes your daily, weekly, and monthly activity. |
| **UnifiedSearch** | Off | Searches reports and sent files together. |
| **UserSummary** | Off | Summarizes DM statistics, reports, and files for one user. |

</details>

<details>
<summary><b>Discord Data Lab</b> (8)</summary>

These plugins open from **ReportsHub → Discord Data Lab**.

| Plugin | Default | Description |
| --- | :---: | --- |
| **AffinityRadar** | On | Shows Discord's affinity scores for users, servers, and channels. |
| **DataPackageWrapped** | On | Analyzes your Discord `package.zip` or extracted folder locally and shows contacts, activity heatmaps, words, and emojis. |
| **ServerPulse** | On | Shows online members, platforms, boosts, popular games, and busy voice channels. |
| **ChatAnalytics** | On | Calculates message share, reply times, active hours, common words, and streaks for a chat you select. |
| **ServerChangelog** | On | Records changes to channels, roles, emojis, stickers, icons, and banners. |
| **VoiceSessionStats** | On | Measures speaking time, turns, and mute duration in voice calls. |
| **NitroBoostTracker** | On | Shows Nitro renewal, boosts, badge progress, cooldowns, gifts, and spending. |
| **ActivityHistory** | On | Records game and Spotify activity for you and your friends, and compares music taste. |

</details>

<details>
<summary><b>Privacy, backups, and productivity</b> (19)</summary>

| Plugin | Default | Description |
| --- | :---: | --- |
| **PrivacyLock** | Off | Locks Ewog with a PIN at startup, when idle, or with the operating system. Can hide selected servers and DMs. |
| **StreamPrivacy** | On | Blurs names, avatars, messages, DMs, and servers with `Alt+Shift+Y`. |
| **LinkShield** | Off | Asks before opening disguised, shortened, or suspicious links, and links from strangers. |
| **SensitiveDataGuard** | Off | Warns before you send card numbers, IBANs, ID numbers, passwords, or tokens. |
| **MetadataGuard** | Off | Removes location, device, and other metadata from photos and videos before upload. |
| **EndToEndEncryption** | Off | Encrypts DM text and attachments with AES-256-GCM, using ECDH P-256 key exchange. Both people need Ewog with this plugin enabled. |
| **MediaAlbum** | On | Saves the image or video under the cursor to a local album with `Ctrl+X`. Albums can be password-encrypted. |
| **SettingsBackup** | Off | Exports and restores Ewog settings and local data. |
| **AutoBackup** | Off | Writes password-encrypted `.ewogbak` backups on a schedule. |
| **ChatArchive** | Off | Exports a chat and its attachments as an offline HTML archive. |
| **FocusMode** | Off | Runs timed focus sessions with Do Not Disturb and optional quiet hours. |
| **NotificationRules** | Off | Shows, mutes, or collects notifications for each chat or server. |
| **UserNotes** | Off | Adds private local notes to user profiles. |
| **TimestampBuilder** | On | Creates Discord timestamps from the chat bar or with `/timestamp`. The Turkish `/zaman` command does the same. |
| **MessageTemplates** | Off | Stores reusable messages with placeholders. |
| **ReplyThreads** | On | Shows replies as a conversation tree. |
| **SendConfirmation** | Off | Confirms the destination before sending to selected chats or using mass mentions. |
| **UndoSend** | Off | Delays messages for a few seconds so you can cancel them. |
| **TurkishTextFixer** | Off | Restores missing Turkish characters in outgoing messages. |

</details>

### About encrypted DMs

Compare the safety code shown in the chat with the other person through another channel before relying on it. Messages stop being readable if either key is reset. The feature has not been independently audited.

## Performance

- **When Discord is unfocused:** video backgrounds, the Aurora shader, and animations pause.
- **Scrolling:** off-screen messages skip layout and paint through `content-visibility: auto`. This helps on high-refresh-rate displays (144 Hz and above), but the actual frame rate depends on your hardware.
- **Aurora background:** runs at up to 30 FPS without decoding video.
- **Caches:** the disk cache is limited to 100 MB and local histories have fixed size limits.
- **Memory limit:** `ClientBoost` starts Discord with a 1 GB JavaScript heap limit (`--max-old-space-size=1024`).

If Discord crashes because you are in many servers or are analyzing a large `package.zip`, turn off **Electron Memory Boost** in the `ClientBoost` settings and restart Discord. This also turns off the plugin's GPU and disk cache flags.

## Privacy and network access

Ewog does not collect telemetry and has no server of its own. Reports, logs, and statistics stay on your computer. Some features do contact other services:

| Service | When | What is sent |
| --- | --- | --- |
| GitHub | At startup and when you check for updates | A request for release information through `AutoUpdater` (can be disabled in plugin settings; standalone installer builds disable the legacy upstream updater). |
| ClearVision (GitHub Pages) and Imgur | When the bundled OWog theme is enabled, which the installer does by default | Requests for stylesheets and the background image |
| LRCLIB | When the lyrics panel is open | Track title, artist, album, and duration |
| Google Translate | When you translate a message or draft | The text being translated |
| Spotify | When you use `MusicControls` with a linked account | Playback and playlist requests |
| Addresses you add | When you use an online theme or background URL | A request for that file |

Plugins also request data from Discord itself using your account, for example to load message history or mutual servers.

`AutoUpdater` only accepts updates from `Gorkem-Taha/Ewog`. Its optional GitHub token does not change the source; it only raises GitHub's API rate limit. If you maintain a fork, use the installer's `--update --repo owner/name` option instead.

The `AutoUpdater` GitHub token and the remembered `AutoBackup` password are encrypted with Windows DPAPI or your Linux keyring.

## Platform differences

All 89 plugins work on Windows and Linux. These features use different system integrations:

| Feature | Linux | Windows 10/11 |
| --- | --- | --- |
| Desktop wallpaper sync | Caelestia, swww/awww, hyprpaper, mpvpaper, KDE, GNOME, XFCE, feh, nitrogen | Windows wallpaper (including the cached copy), Lively Wallpaper, Wallpaper Engine |
| Music player | MPRIS2 through `gdbus`, Spotify Connect | Persistent Windows GSMTC session worker, Spotify Connect |
| Audio Visualizer (`AudioVisualizer`) | PipeWire / PulseAudio FFT (`parec`) with event-driven Smart Focus stream isolation (`pactl subscribe`), AGC, and Rhythmic fallback | Electron desktop audio loopback `AnalyserNode` with AGC, music-only gate, and Rhythmic fallback |
| Player volume & Auto-Duck | Available (MPRIS2 + Spotify Connect) | Spotify Connect |
| Global keybinds (`QuickKeybinds`) | X11 / XWayland (In-App on native Wayland) | Native Windows global shortcuts (works in games) |
| Screenshots and recordings | `~/Pictures/Ewog`, `~/Videos/Ewog` | `%USERPROFILE%\Pictures\Ewog`, `%USERPROFILE%\Videos\Ewog` |
| Secret storage | System keyring | Windows DPAPI |

## Build from source

You need Git, Node.js 22+, pnpm, Go 1.22+, and an installed copy of Discord.

```bash
git clone https://github.com/Gorkem-Taha/Ewog.git
cd Ewog
pnpm install
pnpm build:installer
```

Then close Discord and run `dist/installer/ewog-setup-linux` or `dist\installer\EwogSetup.exe`. The OWog theme is kept in a separate repository, so an installer you build yourself does not include it unless `DC_TEMA_DIR` points to a local copy.

Ewog Desktop, the separate Linux app that runs Ewog without the official client, is not publicly available yet. To build Ewog for it, run `pnpm build`.

Checks to run before sending a change:

```bash
pnpm testTsc
pnpm lint && pnpm lint:intl && pnpm lint:patches
```

See [CONTRIBUTING.md](./CONTRIBUTING.md), [SECURITY.md](./SECURITY.md), and [SETUP.md](./SETUP.md).

## License

Ewog is licensed under [GPL-3.0-or-later](./LICENSE).

The loader, patcher, and internal APIs come from [Equicord](https://github.com/Equicord/Equicord) and [Vencord](https://github.com/Vendicated/Vencord), which use the same license. The plugins in `src/userplugins/`, the localization layer, and the installer were written for Ewog. Upstream and third-party credits are listed in [NOTICE](./NOTICE).

Developed by [Görkem Taha (OWog)](https://owog.dev).

---

## Türkçe

Ewog, Windows 10/11 ve Linux için geliştirilmiş bir Discord masaüstü istemci modudur. Equicord/Vencord altyapısını kullanır; üzerine 89 özgün eklenti, yenilenmiş bir arayüz, bilgisayarında tutulan raporlar ve yeniden başlatmadan değiştirilebilen İngilizce/Türkçe dil desteği ekler.

> [!WARNING]
> Ewog resmî bir Discord ürünü değildir; Discord ile bağlantısı yoktur ve Discord tarafından onaylanmamıştır. Discord istemcisini değiştirmek [Discord Hizmet Koşulları'na](https://discord.com/terms) aykırıdır. `HiddenChannels`, `MessageLogger` ve `VoiceFollow` gibi eklentiler ek risk taşıyabilir. Kullanım sorumluluğu sana aittir.

### Kurulum

1. [Son sürümden](https://github.com/Gorkem-Taha/Ewog/releases/latest) `EwogSetup.exe` (Windows) veya `ewog-setup-linux` (Linux) dosyasını indir.
2. Dosyayı çalıştırıp `1` ile kur. Linux'ta Discord sistem geneline kuruluysa `sudo ./ewog-setup-linux`, Flatpak veya `~/Discord` kullanıyorsan `./ewog-setup-linux` komutunu kullan. Snap desteklenmez.
3. Ewog İngilizce açılır. **Settings → Ewog → Language** bölümünden Türkçeye geçebilirsin.

Güncellemek için `--update`, kaldırıp orijinal Discord'a dönmek için `--uninstall` parametresini kullanabilirsin. `AutoUpdater` yeni sürümleri açılışta da denetler.

### Öne çıkanlar

- **Arayüz:** `ServerDock` sunucu listesini alta taşır, `DirectMessageUI` özel mesaj listesini yeniler, `CustomBackground` ise Aurora efektini, masaüstü duvar kâğıdını veya kendi dosyanı arka plan yapar; `AudioVisualizer` 5 stil, arka plan renk uyumu, Akıllı Ses Odağı ve AGC ile uygulama kenarlarında, alt dock'ta, müzik kartında ve Aurora arka planında canlı animasyonlar oluşturur; `CustomRPC` canlı önizlemeli özel zengin durum stüdyosu sunar.
- **Ses, medya ve kısayollar:** `QuickKeybinds` ile susturma, sağırlaştırma, kamera, sesten çıkma ve Ewog araçları için global (oyun içi) veya uygulama içi kısayollar atanır; `MusicControls` Spotify/sistem oynatıcılarına canlı şarkı sözü ve konuşurken müziği otomatik kısma (Auto-Duck) ekler.
- **Raporlar ve tanı:** `ReportsHub`; bahsetmeleri, rol değişikliklerini, moderasyon olaylarını, ses kanalı günlüklerini, yer imlerini ve **Ewog Doktoru** canlı tanı merkezini tek sayfada toplar; açılışta biriken raporlar tek özet bildirimde birleştirilir. Discord Veri Laboratuvarı da buradan açılır.
- **Günlük kullanım (`ClientBoost`):**
  - Ses kanalına yanlışlıkla girmemen için onay ister.
  - Özel mesaj aramasında tek başına kaldığında Discord'un aramayı birkaç dakika sonra kapatmasını önler.
  - Hareketsiz kaldığında sunucunun seni AFK kanalına taşımasını önler.
  - Sesli sohbette konuşurken Spotify'ın otomatik olarak duraklatılmasını önler.
  - Bildirim seslerini, konuşanların sesini değiştirmeden ayarlar ve gönderdiğin bağlantılardan takip parametrelerini siler.
- **Şifreli özel mesajlar (`EndToEndEncryption`):** Metinleri ve ekleri AES-256-GCM ile şifreler, anahtar değişimi için ECDH P-256 kullanır. İki tarafta da Ewog'un kurulu ve eklentinin açık olması gerekir. Güvenmeden önce güvenlik kodunu karşı tarafla başka bir kanaldan karşılaştır. Özellik bağımsız bir denetimden geçmemiştir.

Eklentilerin tam listesi ve varsayılan durumları [Plugins](#plugins) bölümündedir. Dili Türkçeye çevirdiğinde uygulama içindeki açıklamalar da Türkçe görünür.

### Performans

Discord odakta değilken arka plan videoları, Aurora efekti ve animasyonlar duraklatılır. Ekran dışındaki mesajlar çizilmediği için kaydırma, 144 Hz ve üzeri ekranlarda daha akıcı olabilir; gerçek kare hızı donanımına bağlıdır.

`ClientBoost`, Discord'u 1 GB JavaScript bellek sınırıyla başlatır. Çok sayıda sunucudaysan veya büyük bir `package.zip` dosyasını incelerken Discord çökerse `ClientBoost` ayarlarından **Electron Memory Boost** seçeneğini kapatıp Discord'u yeniden başlat.

### Gizlilik

Ewog telemetri toplamaz ve kendine ait bir sunucusu yoktur. Raporlar ve istatistikler bilgisayarında kalır. Bazı özellikler ilgili servislere istek gönderir:

- Güncelleme denetimi `AutoUpdater` üzerinden açılışta GitHub'a bağlanır (eklenti ayarlarından kapatılabilir; kurucu sürümlerinde eski çekirdek güncelleyici devre dışıdır).
- Kurulumla etkinleşen OWog teması, stil dosyalarını ClearVision'dan (GitHub Pages), arka plan görselini Imgur'dan yükler.
- Şarkı sözü paneli açıkken parça bilgileri LRCLIB'e gönderilir.
- Çeviri düğmesine bastığında ilgili metin Google Translate'e gönderilir.
- Spotify denetimleri Spotify'a bağlanır.
- Eklediğin çevrim içi temalar ve arka planlar kendi adreslerinden yüklenir.

Eklentiler ayrıca mesaj geçmişi veya ortak sunucular gibi verileri senin hesabınla Discord'dan ister.

`AutoUpdater` yalnızca resmî `Gorkem-Taha/Ewog` deposundan güncelleme kabul eder. İsteğe bağlı GitHub anahtarı bu kaynağı değiştirmez, yalnızca GitHub API istek limitini yükseltir. Kendi fork'unu kullanıyorsan kurulum aracını `--update --repo sahip/depo` ile çalıştırabilirsin.

`AutoUpdater` için girilen GitHub anahtarı ve `AutoBackup`'ın hatırladığı parola, Windows DPAPI veya Linux anahtarlığıyla şifrelenir.

### Lisans

Ewog [GPL-3.0-or-later](./LICENSE) ile lisanslanmıştır. Equicord, Vencord ve diğer üçüncü taraf atıfları [NOTICE](./NOTICE) dosyasındadır.
