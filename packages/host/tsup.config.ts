import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/main.ts"],
  bundle: true,
  minify: true,
  target: "node26",
  format: ["esm"],
  outDir: "./dist",
  clean: true,
  banner: {
    js: `#!/usr/bin/env node
const require = process.getBuiltinModule("node:module").createRequire(import.meta.url);`,
  },
});
