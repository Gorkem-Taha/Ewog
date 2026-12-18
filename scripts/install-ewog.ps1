$ErrorActionPreference = "Stop"

function Invoke-Checked {
    param(
        [Parameter(Mandatory = $true)]
        [string]$FilePath,
        [Parameter(ValueFromRemainingArguments = $true)]
        [string[]]$Arguments
    )
    & $FilePath @Arguments
    if ($LASTEXITCODE -ne 0) {
        $cmdLine = "$FilePath $($Arguments -join ' ')".Trim()
        throw "HATA: Komut başarısız oldu (çıkış kodu $LASTEXITCODE): $cmdLine"
    }
}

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
    Invoke-Checked git -C $EwogDir pull --ff-only
} else {
    Write-Host "==> Ewog klonlanıyor ($EwogDir)..." -ForegroundColor Cyan
    Invoke-Checked git clone $EwogRepo $EwogDir
}

if (Test-Path (Join-Path $TemaDir ".git")) {
    Write-Host "==> DC-TEMA güncelleniyor ($TemaDir)..." -ForegroundColor Cyan
    git -C $TemaDir pull --ff-only
    if ($LASTEXITCODE -ne 0) { Write-Warning "DC-TEMA güncellenemedi (çıkış kodu $LASTEXITCODE); mevcut tema dosyalarıyla devam ediliyor." }
} else {
    Write-Host "==> DC-TEMA klonlanıyor ($TemaDir)..." -ForegroundColor Cyan
    git clone $TemaRepo $TemaDir
    if ($LASTEXITCODE -ne 0) { Write-Warning "DC-TEMA alınamadı (çıkış kodu $LASTEXITCODE); kurulum OWog teması olmadan devam ediyor." }
}
$ThemeCssPath = Join-Path $TemaDir "OWog.css"
$ThemeHomeImgPath = Join-Path $TemaDir "ewog-home.png"
$HasTheme = Test-Path $ThemeCssPath
$HasThemeHomeImg = Test-Path $ThemeHomeImgPath

Write-Host "==> Bağımlılıklar kuruluyor ve Ewog derleniyor..." -ForegroundColor Cyan
Push-Location $EwogDir
try {
    pnpm install --frozen-lockfile
    if ($LASTEXITCODE -ne 0) {
        Write-Warning "Frozen lockfile ile kurulum başarısız oldu; 'pnpm install' deneniyor..."
        Invoke-Checked pnpm install
    }
    Invoke-Checked pnpm buildStandalone
    Invoke-Checked pnpm build
} finally {
    Pop-Location
}

$AppData = $env:APPDATA
if ($HasTheme -and $AppData) {
    Write-Host "==> OWog teması Windows tema klasörlerine kopyalanıyor..." -ForegroundColor Cyan
    $ThemeTargets = @(
        (Join-Path $AppData "Ewog\themes"),
        (Join-Path $AppData "EwogDesktop\themes")
    )
    foreach ($target in $ThemeTargets) {
        New-Item -ItemType Directory -Force -Path $target | Out-Null
        Copy-Item -Force $ThemeCssPath $target
        if ($HasThemeHomeImg) {
            Copy-Item -Force $ThemeHomeImgPath $target
        }
    }
}

Write-Host ""
Write-Host "Kurulum tamamlandı!" -ForegroundColor Green
Write-Host "  - Ewog derlemesi : $EwogDir\dist"
if ($HasTheme -and $AppData) {
    $ThemeFilesLabel = if ($HasThemeHomeImg) { "OWog.css + ewog-home.png" } else { "OWog.css" }
    Write-Host "  - Tema dosyaları : $AppData\Ewog\themes ($ThemeFilesLabel)"
}
Write-Host "  - Discord masaüstü uygulamasına kurmak için (Go 1.22+ gerekir):"
Write-Host "      cd `"$EwogDir`"; pnpm build:installer; .\dist\installer\EwogSetup.exe" -ForegroundColor Yellow
Write-Host "  - Ardından Discord / Ewog Desktop'ı tamamen kapatıp yeniden aç ve Ayarlar -> Temalar kısmından OWog.css'i aktif et."
