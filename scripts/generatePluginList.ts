import { existsSync, readdirSync, writeFileSync } from "fs";

import { getEntryPoint, isPluginFile, parseDevs, parseEwogDevs, parseFile, PluginData } from "./utils";

(async () => {
    parseDevs();
    parseEwogDevs();

    const args = process.argv.slice(2);

    const ewogFlag = args.includes("--ewog");
    const stockFlag = args.includes("--stock");

    let dirs: string[];

    if (ewogFlag) {
        dirs = ["src/ewogplugins/_core", "src/ewogplugins"];
    } else if (stockFlag) {
        dirs = ["src/plugins", "src/plugins/_core"];
    } else {
        dirs = ["src/plugins", "src/plugins/_core", "src/ewogplugins/_core", "src/ewogplugins"];
    }

    const outputPath = args.find(a => !a.startsWith("--")) ?? null;

    const plugins = [] as PluginData[];

    await Promise.all(
        dirs.filter(existsSync).flatMap(dir =>
            readdirSync(dir, { withFileTypes: true })
                .filter(isPluginFile)
                .map(async dirent => {
                    const [data] = await parseFile(await getEntryPoint(dir, dirent));
                    plugins.sort().push(data);
                })
        )
    );

    const data = JSON.stringify(plugins);

    if (outputPath) {
        writeFileSync(outputPath, data);
    } else {
        console.log(data);
    }
})();
