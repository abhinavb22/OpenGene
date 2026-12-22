// Writes latest.json, the file installed copies read to learn of an update:
// node latest-json.mjs <folder of installers and .sig files> <tag>
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const [dir, tag] = process.argv.slice(2);
const files = readdirSync(dir);
const entry = (ending) => {
  const found = files.filter((f) => f.endsWith(ending));
  if (found.length !== 1) throw new Error(`Expected one *${ending}, found ${found.length}`);
  return {
    url: `https://github.com/${process.env.GITHUB_REPOSITORY}/releases/download/${tag}/${found[0]}`,
    signature: readFileSync(`${dir}/${found[0]}.sig`, "utf8").trim(),
  };
};
const mac = entry(".app.tar.gz");
const appimage = entry(".AppImage");
const nsis = entry("-setup.exe");
const latest = {
  version: tag.replace(/^v/, ""),
  pub_date: new Date().toISOString(),
  platforms: {
    "darwin-aarch64": mac,
    "darwin-x86_64": mac,
    "linux-x86_64": appimage,
    "linux-x86_64-appimage": appimage,
    "linux-x86_64-deb": entry(".deb"),
    "linux-x86_64-rpm": entry(".rpm"),
    "windows-x86_64": nsis,
    "windows-x86_64-nsis": nsis,
    "windows-x86_64-msi": entry(".msi"),
  },
};
writeFileSync(`${dir}/latest.json`, JSON.stringify(latest, null, 2));
