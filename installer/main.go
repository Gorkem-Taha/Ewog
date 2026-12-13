package main

import (
	"archive/zip"
	"bufio"
	"bytes"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"time"
)

//go:embed all:payload
var payloadFS embed.FS

var Version = "dev"

type DiscordInstall struct {
	Branch          string
	BaseDir         string
	ResourcesDir    string
	ExePath         string
	ProcessName     string
	FlatpakAppID    string
	IsSystemFlatpak bool
	Patched         bool
}

const (
	colorReset  = "\033[0m"
	colorBold   = "\033[1m"
	colorPurple = "\033[35m"
	colorCyan   = "\033[36m"
	colorGreen  = "\033[32m"
	colorYellow = "\033[33m"
	colorRed    = "\033[31m"
	colorDim    = "\033[90m"
)

var reader = bufio.NewReader(os.Stdin)

func main() {
	flagVersion := flag.Bool("version", false, "Show installer version")
	flagInstall := flag.Bool("install", false, "Install/update non-interactively")
	flagUpdate := flag.Bool("update", false, "Download latest release from GitHub and update Ewog files")
	flagRepo := flag.String("repo", "Gorkem-Taha/Ewog", "GitHub repository for --update (owner/name)")
	flagUninstall := flag.Bool("uninstall", false, "Uninstall non-interactively")
	flagResources := flag.String("resources", "", "Explicit Discord resources directory path")
	flagDataDir := flag.String("data-dir", "", "Override Ewog data directory (for testing)")
	flagNoLaunch := flag.Bool("no-launch", false, "Do not launch Discord after install")
	flag.Parse()

	if *flagVersion {
		fmt.Printf("EwogSetup %s (%s/%s)\n", Version, runtime.GOOS, runtime.GOARCH)
		return
	}

	if *flagUpdate {
		dataDir := *flagDataDir
		if dataDir == "" {
			var err error
			dataDir, err = defaultEwogDataDir()
			if err != nil {
				fmt.Fprintf(os.Stderr, "HATA: %v\n", err)
				os.Exit(1)
			}
		}
		ver, count, err := downloadLatestReleaseUpdate(*flagRepo, dataDir)
		if err != nil {
			fmt.Fprintf(os.Stderr, "HATA: %v\n", err)
			os.Exit(1)
		}
		fmt.Printf("Ewog %s sürümüne güncellendi (%d dosya doğrulandı ve yazıldı).\n", ver, count)
		return
	}

	if *flagInstall || *flagUninstall {
		if err := runNonInteractive(*flagInstall, *flagUninstall, *flagResources, *flagDataDir, *flagNoLaunch); err != nil {
			fmt.Fprintf(os.Stderr, "HATA: %v\n", err)
			os.Exit(1)
		}
		return
	}

	runInteractive()
}

func runNonInteractive(doInstall, doUninstall bool, explicitResources, dataDirOverride string, noLaunch bool) error {
	var target *DiscordInstall
	if explicitResources != "" {
		abs, err := filepath.Abs(explicitResources)
		if err != nil {
			return err
		}
		target = &DiscordInstall{
			Branch:       "Özel",
			BaseDir:      filepath.Dir(abs),
			ResourcesDir: abs,
			Patched:      isAlreadyPatched(abs),
		}
	} else {
		installs := discoverDiscordInstalls()
		if len(installs) == 0 {
			return errors.New("kurulu Discord bulunamadı; --resources ile yol verebilirsiniz")
		}
		target = &installs[0]
	}

	if doUninstall {
		if err := unpatchResourcesDir(target.ResourcesDir); err != nil {
			return err
		}
		fmt.Printf("Ewog kaldırıldı: %s\n", target.ResourcesDir)
		return nil
	}

	if doInstall {
		dataDir := dataDirOverride
		if dataDir == "" {
			var err error
			dataDir, err = defaultEwogDataDir()
			if err != nil {
				return err
			}
		}
		patcherPath, err := extractPayload(dataDir)
		if err != nil {
			return err
		}
		if err := enableThemeInSettings(dataDir); err != nil {
			fmt.Fprintf(os.Stderr, "Uyarı: Tema ayarı otomatik yazılamadı: %v\n", err)
		}
		if err := patchResourcesDir(target.ResourcesDir, patcherPath); err != nil {
			return err
		}
		if target.FlatpakAppID != "" {
			if err := ensureFlatpakAccess(target.FlatpakAppID, dataDir); err != nil {
				fmt.Fprintf(os.Stderr, "Uyarı: Flatpak sandbox izni otomatik eklenemedi: %v\n", err)
			}
		}
		fmt.Printf("Ewog kuruldu: %s -> %s\n", target.ResourcesDir, patcherPath)
		if !noLaunch {
			launchDiscord(*target)
		}
	}
	return nil
}

func runInteractive() {
	printBanner()

	for {
		installs := discoverDiscordInstalls()
		dataDir, err := defaultEwogDataDir()
		if err != nil {
			printErr(fmt.Sprintf("Ewog veri klasörü belirlenemedi: %v", err))
			pauseBeforeExit()
			return
		}

		fmt.Printf("%sEwog klasörü:%s %s\n\n", colorDim, colorReset, dataDir)
		if len(installs) == 0 {
			printWarn("Sistemde otomatik Discord kurulumu bulunamadı.")
			if hasSnapDiscord() {
				printWarn("Snap Discord (/snap/discord) salt-okunur SquashFS kullandığı için doğrudan yamalanamaz.")
				fmt.Println("  Resmi .deb / .tar.gz / pacman veya Flatpak Discord kurup tekrar deneyebilirsin.")
			} else {
				fmt.Println("  Discord kuruluysa [4] ile klasör yolunu elle girebilirsin.")
			}
		} else {
			fmt.Printf("%sBulunan Discord kurulumları:%s\n", colorBold, colorReset)
			for i, inst := range installs {
				status := colorDim + "(Orijinal)" + colorReset
				if inst.Patched {
					status = colorGreen + "(Ewog Kurulu)" + colorReset
				}
				fmt.Printf("  %s%d.%s %-14s %s\n     %s%s%s\n",
					colorCyan, i+1, colorReset, inst.Branch, status, colorDim, inst.ResourcesDir, colorReset)
			}
			if hasSnapDiscord() {
				fmt.Printf("  %sNot: Snap Discord (/snap/discord) salt-okunur olduğu için listelenmez.%s\n", colorDim, colorReset)
			}
		}

		fmt.Println()
		fmt.Printf("%sNe yapmak istersin?%s\n", colorBold, colorReset)
		fmt.Printf("  %s[1]%s Ewog + Tüm Eklentiler + OWog Temasını Kur / Güncelle\n", colorGreen, colorReset)
		fmt.Printf("  %s[2]%s Ewog'u Kaldır (Orijinal Discord'a Dön)\n", colorYellow, colorReset)
		fmt.Printf("  %s[3]%s Yalnızca Ewog & Tema Dosyalarını Çıkar (Enjekte Etmeden)\n", colorCyan, colorReset)
		fmt.Printf("  %s[4]%s Özel Discord Klasörüne Kur\n", colorPurple, colorReset)
		fmt.Printf("  %s[5]%s GitHub'dan En Son Sürümü İndir ve Güncelle\n", colorCyan, colorReset)
		fmt.Printf("  %s[0]%s Çıkış\n", colorDim, colorReset)

		choice := prompt("\nSeçimin (varsayılan 1): ")
		if choice == "" {
			choice = "1"
		}

		switch choice {
		case "0", "q", "Q":
			return

		case "1":
			target, ok := pickInstall(installs)
			if !ok {
				continue
			}
			doFullInstall(target, dataDir)

		case "2":
			target, ok := pickInstall(installs)
			if !ok {
				continue
			}
			doUninstall(target)

		case "3":
			fmt.Println()
			patcherPath, err := extractPayload(dataDir)
			if err != nil {
				printErr(fmt.Sprintf("Dosyalar çıkarılamadı: %v", err))
			} else {
				_ = enableThemeInSettings(dataDir)
				printOk("Ewog ve OWog teması başarıyla çıkarıldı!")
				fmt.Printf("  • Derleme : %s\n", filepath.Dir(patcherPath))
				fmt.Printf("  • Tema    : %s\n", filepath.Join(dataDir, "themes"))
			}

		case "4":
			raw := prompt("Discord kurulum veya 'resources' klasör yolunu yapıştır: ")
			raw = strings.Trim(strings.TrimSpace(raw), `"'`)
			if raw == "" {
				continue
			}
			resDir := resolveResourcesInput(raw)
			if resDir == "" {
				printErr("Verilen klasörde 'app.asar' veya '_app.asar' bulunamadı.")
				continue
			}
			custom := DiscordInstall{
				Branch:       "Özel",
				BaseDir:      filepath.Dir(resDir),
				ResourcesDir: resDir,
				Patched:      isAlreadyPatched(resDir),
			}
			doFullInstall(custom, dataDir)

		case "5":
			fmt.Println()
			fmt.Printf("%s==>%s GitHub'dan en son Ewog sürümü kontrol ediliyor...\n", colorCyan, colorReset)
			ver, count, err := downloadLatestReleaseUpdate("Gorkem-Taha/Ewog", dataDir)
			if err != nil {
				printErr(fmt.Sprintf("Çevrimiçi güncelleme başarısız: %v", err))
			} else {
				_ = enableThemeInSettings(dataDir)
				printOk(fmt.Sprintf("Ewog %s sürümüne güncellendi (%d dosya SHA-256 doğrulandı)!", ver, count))
				fmt.Println("  Discord'u kapatıp yeniden açarak yeni sürümü kullanabilirsin.")
			}

		default:
			printWarn("Geçersiz seçim.")
		}

		fmt.Println()
		again := strings.ToLower(prompt("Başka bir işlem yapmak ister misin? (e/H): "))
		if again != "e" && again != "evet" && again != "y" {
			return
		}
		fmt.Println()
	}
}

func doFullInstall(target DiscordInstall, dataDir string) {
	fmt.Println()
	fmt.Printf("%s==>%s %s (%s) hazırlanıyor...\n", colorCyan, colorReset, target.Branch, target.ResourcesDir)

	if target.ProcessName != "" {
		fmt.Printf("%s==>%s Çalışan %s kapatılıyor...\n", colorCyan, colorReset, target.ProcessName)
		stopDiscordProcess(target.ProcessName)
	}

	fmt.Printf("%s==>%s Ewog, tüm eklentiler ve OWog teması çıkarılıyor...\n", colorCyan, colorReset)
	patcherPath, err := extractPayload(dataDir)
	if err != nil {
		printErr(fmt.Sprintf("Dosyalar çıkarılamadı: %v", err))
		return
	}

	if err := enableThemeInSettings(dataDir); err != nil {
		printWarn(fmt.Sprintf("OWog.css ayarlara otomatik eklenemedi (Ayarlar -> Temalar'dan açabilirsin): %v", err))
	} else {
		printOk("OWog.css teması otomatik olarak etkinleştirildi.")
	}

	fmt.Printf("%s==>%s Discord'a enjekte ediliyor...\n", colorCyan, colorReset)
	if err := patchResourcesDir(target.ResourcesDir, patcherPath); err != nil {
		printErr(fmt.Sprintf("Enjeksiyon başarısız: %v", err))
		if runtime.GOOS == "linux" && errors.Is(err, os.ErrPermission) {
			fmt.Println("  İpucu: Sistem klasöründeki Discord için 'sudo ./ewog-setup-linux' ile çalıştırabilirsin.")
		} else if runtime.GOOS == "windows" {
			fmt.Println("  İpucu: Discord'un sistem tepsisinden tamamen kapalı olduğundan emin ol ve tekrar dene.")
		}
		return
	}

	if target.FlatpakAppID != "" {
		if err := ensureFlatpakAccess(target.FlatpakAppID, dataDir); err != nil {
			printWarn(fmt.Sprintf("Flatpak sandbox izni otomatik verilemedi: %v", err))
			fmt.Printf("  Elle eklemek için: flatpak override --user --filesystem=%s %s\n", dataDir, target.FlatpakAppID)
		} else {
			printOk(fmt.Sprintf("Flatpak sandbox izni verildi (%s -> %s).", target.FlatpakAppID, dataDir))
		}
	}

	fmt.Println()
	printOk("KURULUM TAMAMLANDI!")
	fmt.Printf("  • Hedef   : %s (%s)\n", target.Branch, target.ResourcesDir)
	fmt.Printf("  • Ewog    : %s\n", filepath.Dir(patcherPath))
	fmt.Printf("  • Tema    : %s (OWog.css + ewog-home.png)\n", filepath.Join(dataDir, "themes"))
	fmt.Println("  • Tüm Ewog arayüz, Veri Laboratuvarı, müzik, duvar kağıdı, ses, kayıt ve rapor eklentileri hazır!")

	if target.ExePath != "" || target.FlatpakAppID != "" {
		ans := strings.ToLower(prompt("\nDiscord şimdi başlatılsın mı? (E/h): "))
		if ans == "" || ans == "e" || ans == "evet" || ans == "y" {
			launchDiscord(target)
			printOk("Discord başlatıldı!")
		}
	}
}

func doUninstall(target DiscordInstall) {
	fmt.Println()
	if !isAlreadyPatched(target.ResourcesDir) {
		printWarn("Bu Discord kurulumunda zaten Ewog kurulu görünmüyor.")
		return
	}
	if target.ProcessName != "" {
		fmt.Printf("%s==>%s Çalışan %s kapatılıyor...\n", colorCyan, colorReset, target.ProcessName)
		stopDiscordProcess(target.ProcessName)
	}
	if err := unpatchResourcesDir(target.ResourcesDir); err != nil {
		printErr(fmt.Sprintf("Kaldırma başarısız: %v", err))
		return
	}
	printOk("Ewog başarıyla kaldırıldı; orijinal Discord geri yüklendi.")
}

func pickInstall(installs []DiscordInstall) (DiscordInstall, bool) {
	if len(installs) == 0 {
		printErr("Otomatik Discord kurulumu bulunamadı. [4] ile klasör yolunu elle girebilirsin.")
		return DiscordInstall{}, false
	}
	if len(installs) == 1 {
		return installs[0], true
	}
	raw := prompt(fmt.Sprintf("Hangi Discord sürümü seçilsin? (1-%d, varsayılan 1): ", len(installs)))
	if raw == "" {
		return installs[0], true
	}
	idx, err := strconv.Atoi(raw)
	if err != nil || idx < 1 || idx > len(installs) {
		printWarn("Geçersiz numara.")
		return DiscordInstall{}, false
	}
	return installs[idx-1], true
}

func printBanner() {
	fmt.Println()
	fmt.Printf("%s%s=====================================================%s\n", colorBold, colorPurple, colorReset)
	fmt.Printf("%s%s   EWOG KURULUM ARACI  %s(%s · %s/%s)%s\n", colorBold, colorPurple, colorDim, Version, runtime.GOOS, runtime.GOARCH, colorReset)
	fmt.Printf("%s%s=====================================================%s\n", colorBold, colorPurple, colorReset)
	fmt.Println("  Ewog + 86 Eklenti + OWog Teması · Tek Dosya Kurucu")
	fmt.Println()
}

func printOk(msg string)   { fmt.Printf("%s[✓]%s %s\n", colorGreen, colorReset, msg) }
func printWarn(msg string) { fmt.Printf("%s[!]%s %s\n", colorYellow, colorReset, msg) }
func printErr(msg string)  { fmt.Printf("%s[✗]%s %s\n", colorRed, colorReset, msg) }

func prompt(label string) string {
	fmt.Print(label)
	line, _ := reader.ReadString('\n')
	return strings.TrimSpace(line)
}

func pauseBeforeExit() {
	prompt("\nKapatmak için Enter tuşuna bas...")
}

type linuxUserContext struct {
	HomeDir  string
	Username string
	UID      int
	GID      int
	IsSudo   bool
}

func resolveLinuxUserContext() (linuxUserContext, error) {
	ctx := linuxUserContext{UID: -1, GID: -1}
	if runtime.GOOS == "linux" && os.Geteuid() == 0 {
		sudoUser := strings.TrimSpace(os.Getenv("SUDO_USER"))
		if sudoUser == "" {
			sudoUser = strings.TrimSpace(os.Getenv("DOAS_USER"))
		}
		if sudoUser != "" && sudoUser != "root" {
			if u, err := user.Lookup(sudoUser); err == nil && u.HomeDir != "" {
				ctx.HomeDir = u.HomeDir
				ctx.Username = u.Username
				if uid, err := strconv.Atoi(u.Uid); err == nil {
					ctx.UID = uid
				}
				if gid, err := strconv.Atoi(u.Gid); err == nil {
					ctx.GID = gid
				}
				ctx.IsSudo = true
				return ctx, nil
			}
		}
		if pkUid := strings.TrimSpace(os.Getenv("PKEXEC_UID")); pkUid != "" && pkUid != "0" {
			if u, err := user.LookupId(pkUid); err == nil && u.HomeDir != "" {
				ctx.HomeDir = u.HomeDir
				ctx.Username = u.Username
				if uid, err := strconv.Atoi(u.Uid); err == nil {
					ctx.UID = uid
				}
				if gid, err := strconv.Atoi(u.Gid); err == nil {
					ctx.GID = gid
				}
				ctx.IsSudo = true
				return ctx, nil
			}
		}
	}

	home, err := os.UserHomeDir()
	if err != nil {
		return ctx, err
	}
	ctx.HomeDir = home
	return ctx, nil
}

func fixLinuxOwnership(root string) {
	if runtime.GOOS != "linux" {
		return
	}
	ctx, err := resolveLinuxUserContext()
	if err != nil || !ctx.IsSudo || ctx.UID < 0 || ctx.GID < 0 {
		return
	}
	_ = filepath.WalkDir(root, func(p string, _ fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return nil
		}
		_ = os.Chown(p, ctx.UID, ctx.GID)
		return nil
	})
}

func defaultEwogDataDir() (string, error) {
	if env := os.Getenv("EWOG_USER_DATA_DIR"); env != "" {
		return env, nil
	}
	if runtime.GOOS == "windows" {
		if appData := os.Getenv("APPDATA"); appData != "" {
			return filepath.Join(appData, "Ewog"), nil
		}
		cfg, err := os.UserConfigDir()
		if err != nil {
			return "", err
		}
		return filepath.Join(cfg, "Ewog"), nil
	}
	ctx, err := resolveLinuxUserContext()
	if err != nil {
		return "", err
	}
	if xdg := os.Getenv("XDG_CONFIG_HOME"); xdg != "" {
		if !ctx.IsSudo || !strings.HasPrefix(filepath.Clean(xdg), "/root") {
			return filepath.Join(xdg, "Ewog"), nil
		}
	}
	return filepath.Join(ctx.HomeDir, ".config", "Ewog"), nil
}

func extractPayload(dataDir string) (string, error) {
	distDir := filepath.Join(dataDir, "dist")
	themesDir := filepath.Join(dataDir, "themes")

	if err := os.MkdirAll(distDir, 0o755); err != nil {
		return "", err
	}
	if err := os.MkdirAll(themesDir, 0o755); err != nil {
		return "", err
	}

	desktopFiles := []string{"patcher.js", "renderer.js", "renderer.css", "preload.js"}
	for _, name := range desktopFiles {
		data, err := payloadFS.ReadFile("payload/desktop/" + name)
		if err != nil {
			return "", fmt.Errorf("gömülü dosya okunamadı (%s): %w", name, err)
		}
		if err := os.WriteFile(filepath.Join(distDir, name), data, 0o644); err != nil {
			return "", err
		}
	}

	themeEntries, err := fs.ReadDir(payloadFS, "payload/themes")
	if err == nil {
		extraThemeDirs := []string{themesDir}
		if runtime.GOOS == "linux" {
			if ctx, hErr := resolveLinuxUserContext(); hErr == nil && ctx.HomeDir != "" {
				extraThemeDirs = append(extraThemeDirs, filepath.Join(ctx.HomeDir, ".config", "ewog", "themes"))
			}
		} else if runtime.GOOS == "windows" {
			if appData := os.Getenv("APPDATA"); appData != "" {
				edThemes := filepath.Join(appData, "EwogDesktop", "themes")
				if _, statErr := os.Stat(filepath.Join(appData, "EwogDesktop")); statErr == nil {
					extraThemeDirs = append(extraThemeDirs, edThemes)
				}
			}
		}

		for _, dir := range extraThemeDirs {
			_ = os.MkdirAll(dir, 0o755)
			for _, entry := range themeEntries {
				if entry.IsDir() {
					continue
				}
				data, rErr := payloadFS.ReadFile("payload/themes/" + entry.Name())
				if rErr != nil {
					continue
				}
				_ = os.WriteFile(filepath.Join(dir, entry.Name()), data, 0o644)
			}
			fixLinuxOwnership(dir)
		}
	}

	fixLinuxOwnership(dataDir)
	return filepath.Join(distDir, "patcher.js"), nil
}

func enableThemeInSettings(dataDir string) error {
	settingsDir := filepath.Join(dataDir, "settings")
	if err := os.MkdirAll(settingsDir, 0o755); err != nil {
		return err
	}
	settingsPath := filepath.Join(settingsDir, "settings.json")

	doc := map[string]any{}
	if existing, err := os.ReadFile(settingsPath); err == nil && len(strings.TrimSpace(string(existing))) > 0 {
		if jErr := json.Unmarshal(existing, &doc); jErr != nil {
			return fmt.Errorf("mevcut settings.json ayrıştırılamadı: %w", jErr)
		}
	}

	var enabledThemes []string
	if raw, ok := doc["enabledThemes"].([]any); ok {
		for _, v := range raw {
			if s, ok := v.(string); ok {
				enabledThemes = append(enabledThemes, s)
			}
		}
	}
	hasOWog := false
	for _, t := range enabledThemes {
		if strings.EqualFold(t, "OWog.css") {
			hasOWog = true
			break
		}
	}
	if !hasOWog {
		enabledThemes = append(enabledThemes, "OWog.css")
	}
	doc["enabledThemes"] = enabledThemes
	if _, exists := doc["useQuickCss"]; !exists {
		doc["useQuickCss"] = true
	}
	if _, exists := doc["enableOnlineThemes"]; !exists {
		doc["enableOnlineThemes"] = true
	}

	encoded, err := json.MarshalIndent(doc, "", "    ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(settingsPath, encoded, 0o644); err != nil {
		return err
	}
	fixLinuxOwnership(settingsDir)
	return nil
}

func isAlreadyPatched(resources string) bool {
	_, err := os.Stat(filepath.Join(resources, "_app.asar"))
	return err == nil
}

func patchResourcesDir(resources, patcherJsPath string) error {
	appPath := filepath.Join(resources, "app.asar")
	backupPath := filepath.Join(resources, "_app.asar")

	patchedAlready := isAlreadyPatched(resources)
	renamed := false

	if !patchedAlready {
		info, err := os.Lstat(appPath)
		if err != nil {
			return fmt.Errorf("app.asar bulunamadı (%s): %w", appPath, err)
		}
		if info.IsDir() {
			return fmt.Errorf("%s zaten bir klasör ancak _app.asar bulunamadı", appPath)
		}
		if err := os.Rename(appPath, backupPath); err != nil {
			return fmt.Errorf("app.asar yeniden adlandırılamadı (Discord açık olabilir): %w", err)
		}
		renamed = true
	}

	rollback := func() {
		if renamed {
			_ = os.RemoveAll(appPath)
			_ = os.Rename(backupPath, appPath)
		}
	}

	if err := os.MkdirAll(appPath, 0o755); err != nil {
		rollback()
		return err
	}

	pkgJSON := `{"name":"discord","main":"index.js"}`
	if err := os.WriteFile(filepath.Join(appPath, "package.json"), []byte(pkgJSON), 0o644); err != nil {
		rollback()
		return err
	}

	quotedPath, err := json.Marshal(patcherJsPath)
	if err != nil {
		rollback()
		return err
	}
	indexJS := fmt.Sprintf("require(%s);\n", string(quotedPath))
	if err := os.WriteFile(filepath.Join(appPath, "index.js"), []byte(indexJS), 0o644); err != nil {
		rollback()
		return err
	}

	return nil
}

func unpatchResourcesDir(resources string) error {
	appPath := filepath.Join(resources, "app.asar")
	backupPath := filepath.Join(resources, "_app.asar")

	if _, err := os.Stat(backupPath); err != nil {
		return errors.New("_app.asar yedeği bulunamadı")
	}

	if info, err := os.Lstat(appPath); err == nil {
		if info.IsDir() {
			if err := os.RemoveAll(appPath); err != nil {
				return fmt.Errorf("ewog şablon klasörü silinemedi (Discord açık olabilir): %w", err)
			}
		} else {
			return errors.New("app.asar bir dosya; zaten orijinal olabilir")
		}
	}

	if err := os.Rename(backupPath, appPath); err != nil {
		return fmt.Errorf("_app.asar geri yüklenemedi: %w", err)
	}
	return nil
}

func resolveResourcesInput(input string) string {
	candidates := []string{
		input,
		filepath.Join(input, "resources"),
	}
	if latest := findLatestAppDir(input); latest != "" {
		candidates = append(candidates, filepath.Join(latest, "resources"))
	}
	for _, c := range candidates {
		if hasAsar(c) {
			return c
		}
	}
	return ""
}

func hasAsar(resources string) bool {
	if _, err := os.Stat(filepath.Join(resources, "app.asar")); err == nil {
		return true
	}
	if _, err := os.Stat(filepath.Join(resources, "_app.asar")); err == nil {
		return true
	}
	return false
}

func discoverDiscordInstalls() []DiscordInstall {
	var found []DiscordInstall
	seen := map[string]bool{}

	add := func(inst DiscordInstall) {
		key := inst.ResourcesDir
		if runtime.GOOS == "windows" {
			key = strings.ToLower(key)
		}
		if seen[key] || !hasAsar(inst.ResourcesDir) {
			return
		}
		seen[key] = true
		inst.Patched = isAlreadyPatched(inst.ResourcesDir)
		found = append(found, inst)
	}

	if runtime.GOOS == "windows" {
		localAppData := os.Getenv("LOCALAPPDATA")
		if localAppData == "" {
			if home, err := os.UserHomeDir(); err == nil {
				localAppData = filepath.Join(home, "AppData", "Local")
			}
		}
		branches := []struct {
			name string
			dir  string
			exe  string
		}{
			{"Stable", "Discord", "Discord.exe"},
			{"PTB", "DiscordPTB", "DiscordPTB.exe"},
			{"Canary", "DiscordCanary", "DiscordCanary.exe"},
			{"Development", "DiscordDevelopment", "DiscordDevelopment.exe"},
		}
		for _, b := range branches {
			base := filepath.Join(localAppData, b.dir)
			appDir := findLatestAppDir(base)
			if appDir == "" {
				continue
			}
			exe := filepath.Join(base, "Update.exe")
			if _, err := os.Stat(exe); err != nil {
				exe = filepath.Join(appDir, b.exe)
			}
			add(DiscordInstall{
				Branch:       b.name,
				BaseDir:      base,
				ResourcesDir: filepath.Join(appDir, "resources"),
				ExePath:      exe,
				ProcessName:  b.exe,
			})
		}
		return found
	}

	if runtime.GOOS == "linux" {
		home := ""
		if ctx, err := resolveLinuxUserContext(); err == nil {
			home = ctx.HomeDir
		}
		candidates := []struct {
			branch          string
			base            string
			exe             string
			proc            string
			flatpakAppID    string
			isSystemFlatpak bool
		}{
			{"Stable", "/usr/share/discord", "discord", "Discord", "", false},
			{"Stable", "/opt/discord", "discord", "Discord", "", false},
			{"Stable", "/opt/Discord", "/opt/Discord/Discord", "Discord", "", false},
			{"Stable", "/usr/lib/discord", "discord", "Discord", "", false},
			{"Stable", "/usr/lib64/discord", "discord", "Discord", "", false},
			{"PTB", "/usr/share/discord-ptb", "discord-ptb", "DiscordPTB", "", false},
			{"PTB", "/opt/discord-ptb", "discord-ptb", "DiscordPTB", "", false},
			{"PTB", "/opt/DiscordPTB", "/opt/DiscordPTB/DiscordPTB", "DiscordPTB", "", false},
			{"PTB", "/usr/lib/discord-ptb", "discord-ptb", "DiscordPTB", "", false},
			{"PTB", "/usr/lib64/discord-ptb", "discord-ptb", "DiscordPTB", "", false},
			{"Canary", "/usr/share/discord-canary", "discord-canary", "DiscordCanary", "", false},
			{"Canary", "/opt/discord-canary", "discord-canary", "DiscordCanary", "", false},
			{"Canary", "/opt/DiscordCanary", "/opt/DiscordCanary/DiscordCanary", "DiscordCanary", "", false},
			{"Canary", "/usr/lib/discord-canary", "discord-canary", "DiscordCanary", "", false},
			{"Canary", "/usr/lib64/discord-canary", "discord-canary", "DiscordCanary", "", false},
			{"Flatpak", "/var/lib/flatpak/app/com.discordapp.Discord/current/active/files/discord", "", "Discord", "com.discordapp.Discord", true},
			{"Flatpak PTB", "/var/lib/flatpak/app/com.discordapp.DiscordPTB/current/active/files/discord-ptb", "", "DiscordPTB", "com.discordapp.DiscordPTB", true},
			{"Flatpak Canary", "/var/lib/flatpak/app/com.discordapp.DiscordCanary/current/active/files/discord-canary", "", "DiscordCanary", "com.discordapp.DiscordCanary", true},
		}
		if home != "" {
			candidates = append(candidates,
				struct {
					branch          string
					base            string
					exe             string
					proc            string
					flatpakAppID    string
					isSystemFlatpak bool
				}{"Stable (Tar)", filepath.Join(home, "Discord"), filepath.Join(home, "Discord", "Discord"), "Discord", "", false},
				struct {
					branch          string
					base            string
					exe             string
					proc            string
					flatpakAppID    string
					isSystemFlatpak bool
				}{"Stable (Local)", filepath.Join(home, ".local/share/Discord"), filepath.Join(home, ".local/share/Discord/Discord"), "Discord", "", false},
				struct {
					branch          string
					base            string
					exe             string
					proc            string
					flatpakAppID    string
					isSystemFlatpak bool
				}{"Flatpak", filepath.Join(home, ".local/share/flatpak/app/com.discordapp.Discord/current/active/files/discord"), "", "Discord", "com.discordapp.Discord", false},
				struct {
					branch          string
					base            string
					exe             string
					proc            string
					flatpakAppID    string
					isSystemFlatpak bool
				}{"Flatpak PTB", filepath.Join(home, ".local/share/flatpak/app/com.discordapp.DiscordPTB/current/active/files/discord-ptb"), "", "DiscordPTB", "com.discordapp.DiscordPTB", false},
				struct {
					branch          string
					base            string
					exe             string
					proc            string
					flatpakAppID    string
					isSystemFlatpak bool
				}{"Flatpak Canary", filepath.Join(home, ".local/share/flatpak/app/com.discordapp.DiscordCanary/current/active/files/discord-canary"), "", "DiscordCanary", "com.discordapp.DiscordCanary", false},
			)
		}
		for _, c := range candidates {
			add(DiscordInstall{
				Branch:          c.branch,
				BaseDir:         c.base,
				ResourcesDir:    filepath.Join(c.base, "resources"),
				ExePath:         c.exe,
				ProcessName:     c.proc,
				FlatpakAppID:    c.flatpakAppID,
				IsSystemFlatpak: c.isSystemFlatpak,
			})
		}
	}

	return found
}

func findLatestAppDir(base string) string {
	entries, err := os.ReadDir(base)
	if err != nil {
		return ""
	}
	var appDirs []string
	for _, e := range entries {
		if e.IsDir() && strings.HasPrefix(e.Name(), "app-") {
			appDirs = append(appDirs, e.Name())
		}
	}
	if len(appDirs) == 0 {
		return ""
	}
	sort.Slice(appDirs, func(i, j int) bool {
		return compareVersion(appDirs[i], appDirs[j]) > 0
	})
	return filepath.Join(base, appDirs[0])
}

func compareVersion(a, b string) int {
	pa := strings.Split(strings.TrimPrefix(a, "app-"), ".")
	pb := strings.Split(strings.TrimPrefix(b, "app-"), ".")
	n := len(pa)
	if len(pb) > n {
		n = len(pb)
	}
	for i := 0; i < n; i++ {
		var va, vb int
		if i < len(pa) {
			va, _ = strconv.Atoi(pa[i])
		}
		if i < len(pb) {
			vb, _ = strconv.Atoi(pb[i])
		}
		if va != vb {
			if va > vb {
				return 1
			}
			return -1
		}
	}
	return 0
}

func stopDiscordProcess(procName string) {
	if runtime.GOOS == "windows" {
		_ = exec.Command("taskkill", "/F", "/IM", procName).Run()
		time.Sleep(1200 * time.Millisecond)
		return
	}
	if runtime.GOOS == "linux" {
		_ = exec.Command("pkill", "-x", procName).Run()
		time.Sleep(900 * time.Millisecond)
	}
}

func hasSnapDiscord() bool {
	if runtime.GOOS != "linux" {
		return false
	}
	_, err := os.Stat("/snap/discord/current")
	return err == nil
}

func runLinuxCommandAsUser(name string, args ...string) *exec.Cmd {
	if runtime.GOOS == "linux" {
		if ctx, err := resolveLinuxUserContext(); err == nil && ctx.IsSudo && ctx.Username != "" {
			if sudoPath, lookErr := exec.LookPath("sudo"); lookErr == nil {
				sudoArgs := []string{"-H", "-u", ctx.Username, "--"}
				envVars := []string{}
				if ctx.HomeDir != "" {
					envVars = append(envVars, "HOME="+ctx.HomeDir)
				}
				if ctx.UID >= 0 {
					runtimeDir := fmt.Sprintf("/run/user/%d", ctx.UID)
					if _, statErr := os.Stat(runtimeDir); statErr == nil {
						envVars = append(envVars, "XDG_RUNTIME_DIR="+runtimeDir)
					}
				}
				for _, k := range []string{"DISPLAY", "WAYLAND_DISPLAY", "DBUS_SESSION_BUS_ADDRESS"} {
					if v := os.Getenv(k); v != "" {
						envVars = append(envVars, k+"="+v)
					}
				}
				if len(envVars) > 0 {
					sudoArgs = append(sudoArgs, "env")
					sudoArgs = append(sudoArgs, envVars...)
				}
				sudoArgs = append(sudoArgs, name)
				sudoArgs = append(sudoArgs, args...)
				return exec.Command(sudoPath, sudoArgs...)
			}
		}
	}
	return exec.Command(name, args...)
}

func ensureFlatpakAccess(appID, dataDir string) error {
	if runtime.GOOS != "linux" || appID == "" || dataDir == "" {
		return nil
	}
	fsArg := "--filesystem=" + dataDir
	cmd := runLinuxCommandAsUser("flatpak", "override", "--user", fsArg, appID)
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("%w (%s)", err, strings.TrimSpace(string(out)))
	}
	return nil
}

func launchDiscord(inst DiscordInstall) {
	if runtime.GOOS == "windows" {
		if inst.ExePath == "" {
			return
		}
		if strings.EqualFold(filepath.Base(inst.ExePath), "Update.exe") && inst.ProcessName != "" {
			_ = exec.Command(inst.ExePath, "--processStart", inst.ProcessName).Start()
			return
		}
		_ = exec.Command(inst.ExePath).Start()
		return
	}
	if runtime.GOOS == "linux" {
		if inst.FlatpakAppID != "" {
			_ = runLinuxCommandAsUser("flatpak", "run", inst.FlatpakAppID).Start()
			return
		}
		if inst.ExePath == "" {
			return
		}
		_ = runLinuxCommandAsUser(inst.ExePath).Start()
	}
}

type ghReleaseAsset struct {
	Name               string `json:"name"`
	BrowserDownloadURL string `json:"browser_download_url"`
	Size               int64  `json:"size"`
}

type ghRelease struct {
	TagName string           `json:"tag_name"`
	Assets  []ghReleaseAsset `json:"assets"`
}

type manifestFileEntry struct {
	Asset  string `json:"asset"`
	SHA256 string `json:"sha256"`
}

type updateManifest struct {
	Version string             `json:"version"`
	Bundle  *manifestFileEntry `json:"bundle,omitempty"`
	Files   struct {
		Desktop map[string]manifestFileEntry `json:"desktop"`
		Themes  map[string]manifestFileEntry `json:"themes"`
	} `json:"files"`
}

const (
	maxBundleEntries        = 32
	maxBundleExtractedBytes = 35 * 1024 * 1024
)

func extractVerifiedBundleFiles(bundleBytes []byte, expectedBundleSHA string) (map[string][]byte, error) {
	sum := sha256.Sum256(bundleBytes)
	actualBundleSHA := strings.ToLower(hex.EncodeToString(sum[:]))
	if actualBundleSHA != strings.ToLower(strings.TrimSpace(expectedBundleSHA)) {
		return nil, errors.New("güncelleme paketi için SHA-256 doğrulaması başarısız")
	}

	zr, err := zip.NewReader(bytes.NewReader(bundleBytes), int64(len(bundleBytes)))
	if err != nil {
		return nil, fmt.Errorf("güncelleme paketi açılamadı: %w", err)
	}
	if len(zr.File) > maxBundleEntries {
		return nil, errors.New("güncelleme paketi izin verilen dosya sayısını aşıyor")
	}

	extracted := make(map[string][]byte, len(zr.File))
	var totalBytes int64
	for _, f := range zr.File {
		name := f.Name
		if name == "" || strings.Contains(name, "..") || strings.HasPrefix(name, "/") || strings.Contains(name, `\`) {
			return nil, fmt.Errorf("arşivde güvensiz dosya yolu: %s", name)
		}
		if f.FileInfo().IsDir() {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			return nil, fmt.Errorf("%s arşivden okunamadı: %w", name, err)
		}
		data, readErr := io.ReadAll(io.LimitReader(rc, 25*1024*1024+1))
		_ = rc.Close()
		if readErr != nil {
			return nil, fmt.Errorf("%s arşivden okunamadı: %w", name, readErr)
		}
		if int64(len(data)) > 25*1024*1024 {
			return nil, fmt.Errorf("%s dosya boyut sınırını aşıyor", name)
		}
		totalBytes += int64(len(data))
		if totalBytes > maxBundleExtractedBytes {
			return nil, errors.New("güncelleme paketi toplam boyut sınırını aşıyor")
		}
		extracted[name] = data
	}
	return extracted, nil
}

func isAllowedDownloadURL(u string) bool {
	return strings.HasPrefix(u, "https://github.com/") ||
		strings.HasPrefix(u, "https://api.github.com/") ||
		strings.HasPrefix(u, "https://objects.githubusercontent.com/") ||
		strings.HasPrefix(u, "https://release-assets.githubusercontent.com/")
}

func isSafeAssetFilename(name string) bool {
	if name == "" || name == "." || name == ".." {
		return false
	}
	if strings.ContainsAny(name, `/\`) || strings.HasPrefix(name, ".") {
		return false
	}
	return filepath.Base(name) == name
}

func httpGetLimited(client *http.Client, url string, maxBytes int64) ([]byte, error) {
	if !isAllowedDownloadURL(url) {
		return nil, fmt.Errorf("izin verilmeyen indirme adresi: %s", url)
	}
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "EwogSetup/"+Version)
	req.Header.Set("Accept", "application/vnd.github+json")

	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("HTTP %d yanıtı alındı (%s)", resp.StatusCode, url)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxBytes+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > maxBytes {
		return nil, errors.New("indirilen dosya boyut sınırını aşıyor")
	}
	return data, nil
}

func downloadLatestReleaseUpdate(repo, dataDir string) (string, int, error) {
	client := &http.Client{
		Timeout: 30 * time.Second,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 6 {
				return errors.New("çok fazla yönlendirme")
			}
			if !isAllowedDownloadURL(req.URL.String()) {
				return fmt.Errorf("izin verilmeyen yönlendirme adresi: %s", req.URL.String())
			}
			return nil
		},
	}
	apiURL := fmt.Sprintf("https://api.github.com/repos/%s/releases/latest", repo)
	relBytes, err := httpGetLimited(client, apiURL, 2*1024*1024)
	if err != nil {
		return "", 0, fmt.Errorf("sürüm bilgisi alınamadı: %w", err)
	}

	var rel ghRelease
	if err := json.Unmarshal(relBytes, &rel); err != nil {
		return "", 0, fmt.Errorf("sürüm yanıtı çözümlenemedi: %w", err)
	}

	assetMap := make(map[string]ghReleaseAsset, len(rel.Assets))
	for _, a := range rel.Assets {
		assetMap[a.Name] = a
	}

	manifestAsset, ok := assetMap["ewog-update-manifest.json"]
	if !ok {
		return "", 0, errors.New("son sürümde ewog-update-manifest.json bulunamadı")
	}

	manifestBytes, err := httpGetLimited(client, manifestAsset.BrowserDownloadURL, 1024*1024)
	if err != nil {
		return "", 0, fmt.Errorf("güncelleme manifesti indirilemedi: %w", err)
	}

	var manifest updateManifest
	if err := json.Unmarshal(manifestBytes, &manifest); err != nil {
		return "", 0, fmt.Errorf("manifest JSON geçersiz: %w", err)
	}

	type pendingFile struct {
		destDir string
		name    string
		data    []byte
	}
	var verified []pendingFile

	desktopDir := filepath.Join(dataDir, "dist")
	themesDir := filepath.Join(dataDir, "themes")

	var bundleFiles map[string][]byte
	if manifest.Bundle != nil && manifest.Bundle.Asset != "" {
		bundleAsset, exists := assetMap[manifest.Bundle.Asset]
		if !exists {
			return "", 0, fmt.Errorf("eksik güncelleme paketi: %s", manifest.Bundle.Asset)
		}
		bundleBuf, err := httpGetLimited(client, bundleAsset.BrowserDownloadURL, 25*1024*1024)
		if err != nil {
			return "", 0, fmt.Errorf("güncelleme paketi indirilemedi: %w", err)
		}
		bundleFiles, err = extractVerifiedBundleFiles(bundleBuf, manifest.Bundle.SHA256)
		if err != nil {
			return "", 0, err
		}
	}

	downloadGroup := func(kind, destDir string, entries map[string]manifestFileEntry) error {
		for fileName, entry := range entries {
			if !isSafeAssetFilename(fileName) {
				return fmt.Errorf("güvensiz dosya adı: %s", fileName)
			}
			var buf []byte
			if bundleFiles != nil {
				var ok bool
				if buf, ok = bundleFiles[entry.Asset]; !ok {
					if buf, ok = bundleFiles[kind+"/"+fileName]; !ok {
						buf, ok = bundleFiles[fileName]
					}
				}
				if !ok {
					return fmt.Errorf("güncelleme paketinde eksik dosya: %s", fileName)
				}
			} else {
				asset, exists := assetMap[entry.Asset]
				if !exists {
					return fmt.Errorf("eksik sürüm dosyası: %s", entry.Asset)
				}
				var err error
				buf, err = httpGetLimited(client, asset.BrowserDownloadURL, 25*1024*1024)
				if err != nil {
					return fmt.Errorf("%s indirilemedi: %w", fileName, err)
				}
			}
			sum := sha256.Sum256(buf)
			actual := strings.ToLower(hex.EncodeToString(sum[:]))
			if actual != strings.ToLower(entry.SHA256) {
				return fmt.Errorf("%s için SHA-256 doğrulaması başarısız", fileName)
			}
			verified = append(verified, pendingFile{destDir: destDir, name: fileName, data: buf})
		}
		return nil
	}

	if err := downloadGroup("desktop", desktopDir, manifest.Files.Desktop); err != nil {
		return "", 0, err
	}
	if err := downloadGroup("themes", themesDir, manifest.Files.Themes); err != nil {
		return "", 0, err
	}
	if len(verified) == 0 {
		return "", 0, errors.New("manifest içinde güncellenecek dosya bulunamadı")
	}

	for _, f := range verified {
		if err := os.MkdirAll(f.destDir, 0o755); err != nil {
			return "", 0, err
		}
		targetPath := filepath.Join(f.destDir, f.name)
		tmpPath := targetPath + ".tmp"
		if err := os.WriteFile(tmpPath, f.data, 0o644); err != nil {
			_ = os.Remove(tmpPath)
			return "", 0, err
		}
		if err := os.Rename(tmpPath, targetPath); err != nil {
			_ = os.Remove(tmpPath)
			return "", 0, err
		}
	}

	fixLinuxOwnership(dataDir)

	ver := manifest.Version
	if ver == "" {
		ver = rel.TagName
	}
	return ver, len(verified), nil
}
