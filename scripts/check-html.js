import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync("public/index.html", "utf8");
const scripts = [...html.matchAll(/<script\\b[^>]*>([\\s\\S]*?)<\\/script>/gi)];
if (!scripts.length) throw new Error("No inline script found in public/index.html");
for (let i = 0; i < scripts.length; i++) {
  new vm.Script(scripts[i][1], { filename: `public/index.html inline script ${i + 1}` });
}
console.log(`Validated ${scripts.length} inline script(s) in public/index.html`);
