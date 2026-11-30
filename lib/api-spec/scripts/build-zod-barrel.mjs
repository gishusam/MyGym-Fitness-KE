import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoot = path.resolve(packageRoot, "../api-zod/src");
const generatedRoot = path.join(sourceRoot, "generated");
const apiSource = await readFile(path.join(generatedRoot, "api.ts"), "utf8");

function exportedNames(source) {
  return new Set(
    [...source.matchAll(/^\s*export\s+(?:declare\s+)?(?:const|let|var|type|interface|enum|class|function)\s+([A-Za-z_$][\w$]*)/gm)]
      .map((match) => match[1]),
  );
}

const apiNames = exportedNames(apiSource);
const typeRoot = path.join(generatedRoot, "types");
const files = (await readdir(typeRoot))
  .filter((file) => file.endsWith(".ts") && file !== "index.ts")
  .sort();
const lines = ['export * from "./generated/api";'];

for (const file of files) {
  const names = exportedNames(await readFile(path.join(typeRoot, file), "utf8"));
  if ([...names].some((name) => apiNames.has(name))) continue;
  lines.push(`export * from "./generated/types/${file.slice(0, -3)}";`);
}

await writeFile(path.join(sourceRoot, "index.ts"), `${lines.join("\n")}\n`);
