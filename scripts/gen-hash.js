#!/usr/bin/env node
/*
 * 自动生成框架构建指纹（SHA-256 前 8 位）。
 *
 * 用途：
 *   - 本地：node scripts/gen-hash.js
 *   - CI：GitHub Actions 在 push 到 main 时自动执行，把哈希写入
 *     index.html 的 APP_HASH 与 version.json 的 hash 字段并提交。
 *
 * 自引用处理：哈希输入先把 APP_HASH 的实际值替换为固定占位 __APP_HASH__，
 * 因此“回填哈希”不会改变参与计算的内容，脚本可重复运行、结果幂等。
 * 哈希范围：index.html（应用框架主文件）。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const INDEX = path.join(ROOT, 'index.html');
const VERSION = path.join(ROOT, 'version.json');
const PLACEHOLDER = '__APP_HASH__';
const HASH_RE = /(var APP_HASH\s*=\s*')[^']*(')/;

function main() {
  if (!fs.existsSync(INDEX)) throw new Error('找不到 index.html');
  let html = fs.readFileSync(INDEX, 'utf8');
  if (!HASH_RE.test(html)) throw new Error('index.html 中未找到 APP_HASH 常量');

  const normalized = html.replace(HASH_RE, '$1' + PLACEHOLDER + '$2');
  const hash = crypto.createHash('sha256').update(normalized, 'utf8').digest('hex').slice(0, 8);

  const nextHtml = html.replace(HASH_RE, '$1' + hash + '$2');
  if (nextHtml !== html) fs.writeFileSync(INDEX, nextHtml);

  let version = {};
  if (fs.existsSync(VERSION)) {
    version = JSON.parse(fs.readFileSync(VERSION, 'utf8'));
  }
  if (version.hash !== hash) {
    version.hash = hash;
    fs.writeFileSync(VERSION, JSON.stringify(version, null, 2) + '\n');
  }

  console.log('framework hash =', hash);
}

main();
