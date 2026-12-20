#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IS_CI = process.env.GITHUB_ACTIONS === 'true';
const STRICT_WARNINGS = process.argv.includes('--strict-warnings');

const RESERVED_IDS = new Set(['marketplace']);
const NON_PLUGIN_DIRS = new Set(['.git', '.github', 'scripts', 'tests', 'node_modules']);
const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const CLIENT_VER_RE = /^\d+\.\d+\.\d+$/;
const MIN_FRAMEWORK_CLIENT_VER = '1.56.0';

const MAX_ID_LENGTH = 64;
const MAX_NAME_LENGTH = 80;
const MAX_AUTHOR_LENGTH = 80;
const MAX_DESC_LENGTH = 100;
const MAX_DIR_FILES = 256;
const MAX_DIR_FILE_BYTES = 20 * 1024 * 1024;
const MAX_DIR_TOTAL_BYTES = 40 * 1024 * 1024;
const LARGE_JS_WARN_BYTES = 300 * 1024;

const CONTROL_CHAR_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const HTML_OR_ANGLE_RE = /<[^>]*>|[<>]/;

const errors = [];
const warnings = [];

function toPosix(relPath) {
  return String(relPath || '').replace(/\\/g, '/');
}

function addError(file, msg) {
  const rel = file ? toPosix(file) : '';
  errors.push({ file: rel, msg });
  if (IS_CI && rel) {
    console.error(`::error file=${rel}::${msg}`);
  } else {
    console.error(`[ERROR] ${rel ? `${rel}: ` : ''}${msg}`);
  }
}

function addWarning(file, msg) {
  const rel = file ? toPosix(file) : '';
  warnings.push({ file: rel, msg });
  if (IS_CI && rel) {
    console.warn(`::warning file=${rel}::${msg}`);
  } else {
    console.warn(`[WARN]  ${rel ? `${rel}: ` : ''}${msg}`);
  }
}

function isSafeRelPath(rel) {
  if (typeof rel !== 'string') return false;
  const trimmed = rel.trim();
  if (!trimmed || trimmed !== rel) return false;
  if (/^[a-zA-Z]:/.test(rel) || rel.startsWith('/') || rel.startsWith('\\')) return false;
  const normalized = rel.replace(/\\/g, '/');
  const parts = normalized.split('/');
  return parts.every((part) => part !== '' && part !== '.' && part !== '..');
}

function compareVersions(a, b) {
  const pa = String(a).split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return da > db ? 1 : -1;
  }
  return 0;
}

function checkPlainText(file, field, value, maxLen, { required = true } = {}) {
  if (typeof value !== 'string') {
    if (required || value !== undefined) {
      addError(file, `${field} 必须是字符串`);
    }
    return false;
  }
  const trimmed = value.trim();
  if (required && !trimmed) {
    addError(file, `${field} 不能为空`);
    return false;
  }
  if (trimmed.length > maxLen) {
    addError(file, `${field} 长度 ${trimmed.length} 超过上限 ${maxLen}`);
    return false;
  }
  if (CONTROL_CHAR_RE.test(value)) {
    addError(file, `${field} 不能包含控制字符`);
    return false;
  }
  if (HTML_OR_ANGLE_RE.test(value)) {
    addError(file, `${field} 必须是纯文本，不能包含 HTML 标签或尖括号`);
    return false;
  }
  return true;
}

function readJsonFile(relPath) {
  const fullPath = path.join(ROOT, relPath);
  if (!fs.existsSync(fullPath)) {
    addError(relPath, '文件不存在');
    return null;
  }
  let raw;
  try {
    raw = fs.readFileSync(fullPath, 'utf8');
  } catch (err) {
    addError(relPath, `无法读取文件: ${err.message}`);
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      addError(relPath, '顶层必须是 JSON 对象');
      return null;
    }
    return parsed;
  } catch (err) {
    addError(relPath, `JSON 解析失败: ${err.message}`);
    return null;
  }
}

function walkFiles(dirFull, prefix = '') {
  const out = [];
  const entries = fs.readdirSync(dirFull, { withFileTypes: true });
  for (const ent of entries) {
    if (ent.name === '.DS_Store' || ent.name === 'Thumbs.db') continue;
    const rel = prefix ? `${prefix}/${ent.name}` : ent.name;
    const full = path.join(dirFull, ent.name);
    if (ent.isDirectory()) {
      out.push(...walkFiles(full, rel));
    } else if (ent.isFile()) {
      out.push({ rel, full, size: fs.statSync(full).size });
    }
  }
  return out;
}

function checkJsSyntax(relPath) {
  const fullPath = path.join(ROOT, relPath);
  try {
    execFileSync(process.execPath, ['--check', fullPath], {
      stdio: 'pipe',
      encoding: 'utf8',
    });
  } catch (err) {
    const detail = (err.stderr || err.stdout || err.message || '').trim();
    addError(relPath, `JS 语法检查失败: ${detail}`);
  }
}

function scanJsRiskHints(relPath, size) {
  const fullPath = path.join(ROOT, relPath);
  const content = fs.readFileSync(fullPath, 'utf8');

  if (size > LARGE_JS_WARN_BYTES) {
    addWarning(
      relPath,
      `单文件体积 ${(size / 1024).toFixed(1)} KB（超过 ${(LARGE_JS_WARN_BYTES / 1024).toFixed(0)} KB），建议评估拆分数据文件或保留生成脚本`,
    );
  }

  const patterns = [
    { re: /\beval\s*\(/, desc: '检测到 eval(...) 调用，请确认安全性' },
    { re: /\bnew\s+Function\s*\(/, desc: '检测到 new Function(...) 调用，请确认安全性' },
    { re: /\bchild_process\b/, desc: '检测到 child_process 引用，请人工复核必要性与参数安全' },
    {
      re: /__bhchat_require__\s*\(\s*\d+\s*\)/,
      desc: '疑似写死了 webpack 数字模块 ID，跨客户端版本可能失效',
    },
  ];

  for (const { re, desc } of patterns) {
    if (re.test(content)) {
      addWarning(relPath, desc);
    }
  }
}

function checkPlugin(regItem) {
  const regFile = 'registry.json';
  if (!regItem || typeof regItem !== 'object' || Array.isArray(regItem)) {
    addError(regFile, 'registry.plugins 中存在非对象条目');
    return;
  }

  const id = regItem.id;
  if (typeof id !== 'string' || !ID_RE.test(id) || id.length > MAX_ID_LENGTH) {
    addError(regFile, `插件 id 无效: ${JSON.stringify(id)}（仅允许小写字母、数字和连字符，长度 <= ${MAX_ID_LENGTH}）`);
    return;
  }
  if (RESERVED_IDS.has(id)) {
    addError(regFile, `插件 id "${id}" 为框架保留 id，禁止覆盖`);
    return;
  }

  checkPlainText(regFile, `${id}.name`, regItem.name, MAX_NAME_LENGTH);
  checkPlainText(regFile, `${id}.author`, regItem.author, MAX_AUTHOR_LENGTH);
  checkPlainText(regFile, `${id}.desc`, regItem.desc, MAX_DESC_LENGTH);

  if (typeof regItem.version !== 'string' || !SEMVER_RE.test(regItem.version)) {
    addError(regFile, `${id}.version 无效: ${JSON.stringify(regItem.version)}（需为语义版本号，如 1.0.0）`);
  }
  if (typeof regItem.minClientVersion !== 'string' || !CLIENT_VER_RE.test(regItem.minClientVersion)) {
    addError(
      regFile,
      `${id}.minClientVersion 无效: ${JSON.stringify(regItem.minClientVersion)}（需为三段版本号，如 1.56.0）`,
    );
  } else if (compareVersions(regItem.minClientVersion, MIN_FRAMEWORK_CLIENT_VER) < 0) {
    addError(
      regFile,
      `${id}.minClientVersion (${regItem.minClientVersion}) 不能低于框架最低支持版本 ${MIN_FRAMEWORK_CLIENT_VER}`,
    );
  } else if (compareVersions(regItem.minClientVersion, MIN_FRAMEWORK_CLIENT_VER) > 0) {
    addWarning(
      regFile,
      `${id}.minClientVersion 为 ${regItem.minClientVersion}（高于 ${MIN_FRAMEWORK_CLIENT_VER}），请确认确实无法兼容旧版客户端`,
    );
  }

  const pluginDirFull = path.join(ROOT, id);
  if (!fs.existsSync(pluginDirFull) || !fs.statSync(pluginDirFull).isDirectory()) {
    addError(regFile, `找不到插件目录 "${id}/"`);
    return;
  }

  const manifestRel = `${id}/manifest.json`;
  const manifest = readJsonFile(manifestRel);
  if (!manifest) return;

  if (manifest.id !== id) {
    addError(manifestRel, `manifest.id (${JSON.stringify(manifest.id)}) 与目录/registry id ("${id}") 不一致`);
  }

  checkPlainText(manifestRel, 'name', manifest.name, MAX_NAME_LENGTH);
  checkPlainText(manifestRel, 'author', manifest.author, MAX_AUTHOR_LENGTH);
  checkPlainText(manifestRel, 'desc', manifest.desc, MAX_DESC_LENGTH);

  if (typeof manifest.version !== 'string' || !SEMVER_RE.test(manifest.version)) {
    addError(manifestRel, `version 无效: ${JSON.stringify(manifest.version)}`);
  }
  if (typeof manifest.minClientVersion !== 'string' || !CLIENT_VER_RE.test(manifest.minClientVersion)) {
    addError(manifestRel, `minClientVersion 无效: ${JSON.stringify(manifest.minClientVersion)}`);
  }

  for (const key of ['name', 'version', 'author', 'desc', 'minClientVersion']) {
    if (manifest[key] !== regItem[key]) {
      addError(
        manifestRel,
        `${key} 与 registry.json 不一致（manifest=${JSON.stringify(manifest[key])}, registry=${JSON.stringify(regItem[key])}）`,
      );
    }
  }

  if (manifest.enabled !== undefined && typeof manifest.enabled !== 'boolean') {
    addError(manifestRel, 'enabled 若填写必须是 boolean');
  }

  if (manifest.repository !== undefined && manifest.repository !== '') {
    if (typeof manifest.repository !== 'string') {
      addError(manifestRel, 'repository 必须是字符串');
    } else {
      try {
        const u = new URL(manifest.repository);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          addError(manifestRel, `repository 协议必须为 http 或 https: ${manifest.repository}`);
        }
      } catch {
        addError(manifestRel, `repository 不是合法 URL: ${manifest.repository}`);
      }
    }
  }

  const declaredFiles = new Set(['manifest.json']);

  const entry = manifest.entry === undefined ? 'index.js' : manifest.entry;
  if (!isSafeRelPath(entry)) {
    addError(manifestRel, `entry 路径不合法: ${JSON.stringify(entry)}`);
  } else {
    const entryNorm = toPosix(entry);
    declaredFiles.add(entryNorm);
    const entryFull = path.join(pluginDirFull, entryNorm);
    if (!fs.existsSync(entryFull) || !fs.statSync(entryFull).isFile()) {
      addError(manifestRel, `入口文件不存在: ${id}/${entryNorm}`);
    }
  }

  if (manifest.style !== undefined && manifest.style !== '') {
    if (!isSafeRelPath(manifest.style)) {
      addError(manifestRel, `style 路径不合法: ${JSON.stringify(manifest.style)}`);
    } else {
      const styleNorm = toPosix(manifest.style);
      declaredFiles.add(styleNorm);
      const styleFull = path.join(pluginDirFull, styleNorm);
      if (!fs.existsSync(styleFull) || !fs.statSync(styleFull).isFile()) {
        addError(manifestRel, `样式文件不存在: ${id}/${styleNorm}`);
      }
    }
  }

  if (manifest.files !== undefined) {
    if (!Array.isArray(manifest.files)) {
      addError(manifestRel, 'files 必须是字符串数组');
    } else {
      const seenExtra = new Set();
      for (const rel of manifest.files) {
        if (!isSafeRelPath(rel)) {
          addError(manifestRel, `files 中存在不合法路径: ${JSON.stringify(rel)}`);
          continue;
        }
        const norm = toPosix(rel);
        if (seenExtra.has(norm)) {
          addWarning(manifestRel, `files 中存在重复条目: ${norm}`);
        }
        seenExtra.add(norm);
        declaredFiles.add(norm);
        const full = path.join(pluginDirFull, norm);
        if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
          addError(manifestRel, `files 声明的文件不存在: ${id}/${norm}`);
        }
      }
    }
  }

  const actualFiles = walkFiles(pluginDirFull);
  if (actualFiles.length > MAX_DIR_FILES) {
    addError(manifestRel, `目录文件数 ${actualFiles.length} 超过上限 ${MAX_DIR_FILES}`);
  }
  let totalBytes = 0;
  for (const f of actualFiles) {
    totalBytes += f.size;
    const repoRel = `${id}/${f.rel}`;
    if (f.size > MAX_DIR_FILE_BYTES) {
      addError(repoRel, `单文件体积 ${f.size} bytes 超过上限 ${MAX_DIR_FILE_BYTES}`);
    }
    if (/\.(?:c|m)?js$/i.test(f.rel)) {
      checkJsSyntax(repoRel);
      scanJsRiskHints(repoRel, f.size);
    }
    if (/\.(?:(?:c|m)?js|css)$/i.test(f.rel) && !declaredFiles.has(f.rel)) {
      addWarning(
        manifestRel,
        `目录下存在未在 entry/style/files 中声明的脚本或样式文件 "${f.rel}"，客户端远程安装不会下载该文件`,
      );
    }
  }
  if (totalBytes > MAX_DIR_TOTAL_BYTES) {
    addError(manifestRel, `插件目录总大小 ${totalBytes} bytes 超过上限 ${MAX_DIR_TOTAL_BYTES}`);
  }
}

function main() {
  const registry = readJsonFile('registry.json');
  const registeredIds = new Set();

  if (registry) {
    if (Number(registry.version) !== 1) {
      addError('registry.json', `不支持的 registry.version: ${JSON.stringify(registry.version)}（必须为 1）`);
    }
    if (!Array.isArray(registry.plugins)) {
      addError('registry.json', 'registry.plugins 必须是数组');
    } else {
      for (const item of registry.plugins) {
        if (item && typeof item.id === 'string') {
          if (registeredIds.has(item.id)) {
            addError('registry.json', `重复的插件 id: "${item.id}"`);
            continue;
          }
          registeredIds.add(item.id);
        }
        checkPlugin(item);
      }
    }
  }

  // 检查根目录中是否存在包含 manifest.json 但漏登记到 registry.json 的插件目录
  for (const ent of fs.readdirSync(ROOT, { withFileTypes: true })) {
    if (!ent.isDirectory() || NON_PLUGIN_DIRS.has(ent.name)) continue;
    const manifestPath = path.join(ROOT, ent.name, 'manifest.json');
    if (fs.existsSync(manifestPath) && !registeredIds.has(ent.name)) {
      addError(`${ent.name}/manifest.json`, `插件目录 "${ent.name}" 未在 registry.json 中注册`);
    }
  }

  // 顺带校验仓库自身 scripts/*.mjs 的语法
  const scriptsDir = path.join(ROOT, 'scripts');
  if (fs.existsSync(scriptsDir)) {
    for (const ent of fs.readdirSync(scriptsDir, { withFileTypes: true })) {
      if (ent.isFile() && /\.(?:c|m)?js$/i.test(ent.name)) {
        checkJsSyntax(`scripts/${ent.name}`);
      }
    }
  }

  console.log(
    `[check-plugins] checked ${registeredIds.size} plugins: ${errors.length} error(s), ${warnings.length} warning(s)`,
  );

  if (errors.length > 0 || (STRICT_WARNINGS && warnings.length > 0)) {
    process.exit(1);
  }
}

main();
