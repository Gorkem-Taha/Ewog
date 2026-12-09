import { execFileSync } from "child_process";
import { createHash } from "crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "fs";
import { dirname, join, resolve } from "path";
import { fileURLToPath } from "url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const installerDir = join(root, "installer");
const payloadDesktopDir = join(installerDir, "payload", "desktop");
const payloadThemesDir = join(installerDir, "payload", "themes");
const distDesktopDir = join(root, "dist", "desktop");
const outDir = join(root, "dist", "installer");
const updateAssetsDir = join(outDir, "update-assets");

const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const version = process.env.EWOG_RELEASE_VERSION || `v${pkg.version}`;

const requiredDesktopFiles = ["patcher.js", "renderer.js", "renderer.css", "preload.js"];
for (const file of requiredDesktopFiles) {
    const src = join(distDesktopDir, file);
    if (!existsSync(src)) {
        console.error(`Missing ${src}. Run "pnpm buildStandalone" first.`);
        process.exit(1);
    }
}

rmSync(join(installerDir, "payload"), { recursive: true, force: true });
rmSync(updateAssetsDir, { recursive: true, force: true });
mkdirSync(payloadDesktopDir, { recursive: true });
mkdirSync(payloadThemesDir, { recursive: true });
mkdirSync(outDir, { recursive: true });
mkdirSync(updateAssetsDir, { recursive: true });

function sha256File(filePath) {
    return createHash("sha256").update(readFileSync(filePath)).digest("hex").toLowerCase();
}

const manifest = {
    version,
    generatedAt: new Date().toISOString(),
    files: {
        desktop: {},
        themes: {}
    }
};

for (const file of requiredDesktopFiles) {
    const src = join(distDesktopDir, file);
    copyFileSync(src, join(payloadDesktopDir, file));
    copyFileSync(src, join(updateAssetsDir, file));
    manifest.files.desktop[file] = {
        asset: file,
        sha256: sha256File(src)
    };
}

const themeDirs = [
    process.env.DC_TEMA_DIR,
    join(root, "..", "DC-TEMA"),
    join(root, "DC-TEMA")
].filter(Boolean);

const themeDir = themeDirs.find(d => existsSync(join(d, "OWog.css")));
if (themeDir) {
    for (const file of ["OWog.css", "ewog-home.png"]) {
        const src = join(themeDir, file);
        if (existsSync(src)) {
            copyFileSync(src, join(payloadThemesDir, file));
            copyFileSync(src, join(updateAssetsDir, file));
            manifest.files.themes[file] = {
                asset: file,
                sha256: sha256File(src)
            };
        }
    }
    console.log(`Bundled theme files from ${themeDir}`);
} else {
    console.warn("Warning: DC-TEMA not found; building installer without bundled OWog.css.");
}

const manifestPath = join(outDir, "ewog-update-manifest.json");
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
console.log(`Generated update manifest -> ${manifestPath} (${Object.keys(manifest.files.desktop).length} desktop, ${Object.keys(manifest.files.themes).length} theme files)`);

const targets = [
    { goos: "windows", goarch: "amd64", out: join(outDir, "EwogSetup.exe") },
    { goos: "linux", goarch: "amd64", out: join(outDir, "ewog-setup-linux") }
];

for (const target of targets) {
    console.log(`Building ${target.out} (${target.goos}/${target.goarch})...`);
    execFileSync(
        "go",
        [
            "build",
            "-trimpath",
            "-ldflags",
            `-s -w -X main.Version=${version}`,
            "-o",
            target.out,
            "."
        ],
        {
            cwd: installerDir,
            stdio: "inherit",
            env: {
                ...process.env,
                GOOS: target.goos,
                GOARCH: target.goarch,
                CGO_ENABLED: "0"
            }
        }
    );

    const bytes = readFileSync(target.out);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const sizeMb = (statSync(target.out).size / (1024 * 1024)).toFixed(2);
    console.log(`  -> ${target.out} (${sizeMb} MB, sha256: ${sha256.slice(0, 16)}...)`);
}
