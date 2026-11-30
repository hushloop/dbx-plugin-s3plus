#!/usr/bin/env node
// 版本号单一来源同步：manifest.json -> backend/main.go 的 pluginVersion 常量。
// 发布工作流在打包前自动执行（plugin-release.yml 的 package-command）；
// CI 在 push/PR 时用 --check 校验一致性（ci.yml 的 versions job）。
// 用法: node scripts/sync-version.mjs [--check]
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.includes('--check');

const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
const mainGoPath = join(root, 'backend', 'main.go');
const mainGo = readFileSync(mainGoPath, 'utf8');
// 保留 gofmt 对齐空格：只替换引号内的版本值
const re = /([ \t]*pluginVersion[ \t]*=[ \t]*")([^"]+)(")/;
const m = mainGo.match(re);
if (!m) {
  console.error('sync-version: backend/main.go 中未找到 pluginVersion 常量');
  process.exit(1);
}
if (m[2] === manifest.version) {
  console.log(`sync-version: 版本一致 (${manifest.version})`);
  process.exit(0);
}
if (checkOnly) {
  console.error(`sync-version: 版本不一致 manifest.json=${manifest.version} backend/main.go=${m[2]}; 运行 node scripts/sync-version.mjs 修复`);
  process.exit(1);
}
writeFileSync(mainGoPath, mainGo.replace(re, `$1${manifest.version}$3`));
console.log(`sync-version: backend/main.go ${m[2]} -> ${manifest.version}`);
