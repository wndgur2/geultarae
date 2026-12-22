// The apps must offer everything the web does. This lists what a reader can
// press or fill in on the web, and checks that apps/features.json says where
// the screens for Apple and Android have the same. It also checks that both
// use everything the shared engine offers.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = (path) => readFileSync(path, "utf8"),
  files = (folder, end) =>
    readdirSync(folder, { recursive: true })
      .filter((name) => name.endsWith(end))
      .map((name) => read(`${folder}/${name}`))
      .join("\n"),
  // Comments may mention what isn't there.
  code = (text) => text.replace(/<!--[^]*?-->|^\s*\/\/.*$/gm, ""),
  apps = {
    apple: code(files("apps/apple/Sources", ".swift")),
    android: code(files("apps/android/app/src/main/kotlin", ".kt")),
  },
  ledger = JSON.parse(read("apps/features.json"));

const web = new Set();
for (const page of readdirSync("public")) {
  if (!/\.(html|js)$/.test(page)) continue;
  const text = code(read("public/" + page)),
    add = (kind, pattern) => {
      for (const [, name] of text.matchAll(pattern))
        web.add(`${page} ${kind} ${name}`);
    };
  add("api", /\bapi\(\s*["'`]([a-z-]+)/g);
  add("button", /\b(?:button|decide|submitForm)\(\s*["'`]([^"'`]+)/g);
  add("button", /\bel\(\s*"button",\s*["'`]([^"'`]+)/g);
  add("input", /\binput\(\s*["'`]([^"'`]+)/g);
  if (!page.endsWith(".html")) continue;
  for (const [, tag, attributes] of text.matchAll(
    /<(button|input|select|textarea)\b([^>]*)>/g,
  )) {
    if (attributes.includes("data-close")) continue;
    const name = ["id", "name", "data-\\w+", "aria-label", "type", "class"]
      .map((key) => attributes.match(`\\b${key}="[^"]*"`)?.[0])
      .find(Boolean);
    web.add(`${page} ${tag} ${name?.replaceAll('"', "") ?? ""}`);
  }
  if (page === "index.html") add("link", /<a\b[^>]*?href="([^"]+)"/g);
}

const wrong = [];
for (const feature of web) {
  const [page] = feature.split(" "),
    entry = ledger[feature] ?? ledger[page];
  if (!entry) {
    wrong.push(`${feature}: missing in apps/features.json`);
    continue;
  }
  // Only for what makes no sense in an app, with the reason.
  if (entry.webOnly) continue;
  for (const [app, source] of Object.entries(apps))
    if (!entry[app] || !source.includes(entry[app]))
      wrong.push(`${feature}: "${entry[app] ?? ""}" is not in the ${app} app`);
}
const pages = new Set([...web].map((feature) => feature.split(" ")[0]));
for (const feature of Object.keys(ledger))
  if (!web.has(feature) && !pages.has(feature))
    wrong.push(`${feature}: no longer on the web`);

let offers = 0;
for (const block of files("apps/engine/src", ".rs")
  .split("#[uniffi::export]\nimpl ")
  .slice(1))
  // The block ends at the first brace in the first column.
  for (const [, name] of block
    .slice(0, block.indexOf("\n}"))
    .matchAll(/^    pub fn (\w+)/gm)) {
    if (name === "new") continue;
    offers++;
    const call = name.replace(/_(\w)/g, (_, letter) => letter.toUpperCase());
    for (const [app, source] of Object.entries(apps))
      if (!source.includes(`.${call}(`))
        wrong.push(`engine ${name}: not used in the ${app} app`);
  }
assert(web.size > 60 && offers > 30, `Found only ${web.size} and ${offers}`);
if (wrong.length) {
  console.error("The apps and the web differ:\n" + wrong.join("\n"));
  process.exit(1);
}
console.log(`Parity OK: ${web.size} web features, ${offers} engine functions`);
