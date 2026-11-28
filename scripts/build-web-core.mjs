#!/usr/bin/env node
// Compiles packages/core (TypeScript) to plain ES modules in apps/web/lab/core so the
// no-build Vercel site can import the same tested game logic as the booth app.
// Run after changing packages/core:  node scripts/build-web-core.mjs
// CI re-runs it and fails if the committed output is stale.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "apps/web/lab/core");
const tsconfig = join(root, "packages/core/tsconfig.web.json");

writeFileSync(
  tsconfig,
  JSON.stringify(
    {
      extends: "../../tsconfig.base.json",
      compilerOptions: {
        noEmit: false,
        outDir: "../../apps/web/lab/core",
        rootDir: "src",
        rewriteRelativeImportExtensions: true,
        declaration: false,
        sourceMap: false,
        removeComments: false,
        types: [],
      },
      include: ["src"],
    },
    null,
    2,
  ) + "\n",
);

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
const tsc = process.env.TSC ?? "tsc";
try {
  execFileSync(tsc, ["-p", tsconfig], { stdio: "inherit" });
} finally {
  rmSync(tsconfig, { force: true });
}
writeFileSync(
  join(outDir, "README.md"),
  "Generated from packages/core by scripts/build-web-core.mjs. Do not edit by hand.\n",
);
console.log(`core compiled to ${outDir}`);
