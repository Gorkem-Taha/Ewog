$ErrorActionPreference = "Stop"

$EwogRepo = if ($env:EWOG_REPO) { $env:EWOG_REPO } else { "https://github.com/Gorkem-Taha/Ewog.git" }
$TemaRepo = if ($env:TEMA_REPO) { $env:TEMA_REPO } else { "https://github.com/Gorkem-Taha/DC-TEMA.git" }
$InstallRoot = if ($env:EWOG_INSTALL_DIR) { $env:EWOG_INSTALL_DIR } else { Join-Path $HOME "projects" }
$EwogDir = Join-Path $InstallRoot "Ewog"
$TemaDir = Join-Path $InstallRoot "DC-TEMA"

Write-Host "==> Ewog + DC-TEMA Windows kurulumu başlatılıyor..." -ForegroundColor Magenta

foreach ($cmd in @("git", "node", "pnpm")) {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
        throw "HATA: '$cmd' bulunamadı. Lütfen önce Node.js, Git ve pnpm (npm i -g pnpm) kurun."
    }
}

New-Item -ItemType Directory -Force -Path $InstallRoot | Out-Null

if (Test-Path (Join-Path $EwogDir ".git")) {
    Write-Host "==> Ewog güncelleniyor ($EwogDir)..." -ForegroundColor Cyan
    git -C $EwogDir pull --ff-only
} else {
    Write-Host "==> Ewog klonlanıyor ($EwogDir)..." -ForegroundColor Cyan
    git clone $EwogRepo $EwogDir
}

if (Test-Path (Join-Path $TemaDir ".git")) {
    Write-Host "==> DC-TEMA güncelleniyor ($TemaDir)..." -ForegroundColor Cyan
    git -C $TemaDir pull --ff-only
} else {
    Write-Host "==> DC-TEMA klonlanıyor ($TemaDir)..." -ForegroundColor Cyan
    git clone $TemaRepo $TemaDir
    if ($LASTEXITCODE -ne 0) { Write-Warning "DC-TEMA alınamadı; kurulum OWog teması olmadan devam ediyor." }
}
$HasTheme = Test-Path (Join-Path $TemaDir "OWog.css")

Write-Host "==> Bağımlılıklar kuruluyor ve Ewog derleniyor..." -ForegroundColor Cyan
Push-Location $EwogDir
try {
    pnpm install --frozen-lockfile
    if ($LASTEXITCODE -ne 0) { pnpm install }
    pnpm buildStandalone
    pnpm build
} finally {
    Pop-Location
}

$AppData = $env:APPDATA
if ($HasTheme) {
    Write-Host "==> OWog teması Windows tema klasörlerine kopyalanıyor..." -ForegroundColor Cyan
    $ThemeTargets = @(
        (Join-Path $AppData "Ewog\themes"),
        (Join-Path $AppData "EwogDesktop\themes")
    )
    foreach ($target in $ThemeTargets) {
        New-Item -ItemType Directory -Force -Path $target | Out-Null
        Copy-Item -Force (Join-Path $TemaDir "OWog.css") $target
        Copy-Item -Force (Join-Path $TemaDir "ewog-home.png") $target
    }
}

Write-Host ""
Write-Host "Kurulum tamamlandı!" -ForegroundColor Green
Write-Host "  - Ewog derlemesi : $EwogDir\dist"
if ($HasTheme) { Write-Host "  - Tema dosyaları : $AppData\Ewog\themes (OWog.css + ewog-home.png)" }
Write-Host "  - Discord masaüstü uygulamasına kurmak için (Go 1.22+ gerekir):"
Write-Host "      cd `"$EwogDir`"; pnpm build:installer; .\dist\installer\EwogSetup.exe" -ForegroundColor Yellow
Write-Host "  - Ardından Discord / Ewog Desktop'ı tamamen kapatıp yeniden aç ve Ayarlar -> Temalar kısmından OWog.css'i aktif et."
