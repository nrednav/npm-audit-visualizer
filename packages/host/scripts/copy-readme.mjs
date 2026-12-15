import { copyFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const hostRoot = path.resolve(fileURLToPath(new URL("..", import.meta.url)));
const source = path.resolve(hostRoot, "../../README.md");
const destination = path.resolve(hostRoot, "README.md");

if (!existsSync(source)) {
  console.error(`The repository README is missing at ${source}.`);
  process.exit(1);
}

copyFileSync(source, destination);
