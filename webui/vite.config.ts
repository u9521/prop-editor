import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';

const webuiDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(webuiDir, '..');
const moduleProp = fs.readFileSync(path.resolve(webuiDir, '../module/module.prop'), 'utf8');
const moduleId = /^id=(.+)$/m.exec(moduleProp)?.[1]?.trim();
if (!moduleId) {
  throw new Error('module/module.prop is missing a valid id field');
}

function readGitOutput(args: string[], label: string): string {
  let output: string;
  try {
    output = execFileSync('git', args, {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Failed to determine ${label} via \`git ${args.join(' ')}\` in ${repoRoot}: ${detail}`,
    );
  }
  if (!output) {
    throw new Error(
      `\`git ${args.join(' ')}\` returned empty output for ${label} in ${repoRoot}`,
    );
  }
  return output;
}

const appVersion =
  process.env.APP_VERSION?.trim() ||
  readGitOutput(['describe', '--tags', '--always'], 'APP_VERSION');
const appVersionCode =
  process.env.APP_VERSION_CODE?.trim() ||
  readGitOutput(['rev-list', '--count', 'HEAD'], 'APP_VERSION_CODE');
if (!/^[1-9]\d*$/.test(appVersionCode)) {
  throw new Error(
    `APP_VERSION_CODE must be a positive integer, got: ${JSON.stringify(appVersionCode)}`,
  );
}

export default defineConfig({
  base: './',
  define: {
    __MODULE_ID__: JSON.stringify(moduleId),
    __APP_VERSION__: JSON.stringify(appVersion),
    __APP_VERSION_CODE__: JSON.stringify(appVersionCode),
  },
  plugins: [vue(), tailwindcss()],
  build: {
    outDir: '../module/webroot',
    emptyOutDir: true,
  },
});
