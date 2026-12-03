/**
 * 官方热更新自检、状态修复与外层 app.asar 缺陷修补工具。
 *
 * 根因背景（黑盒语音 1.62.0 -> 1.63.0 实测）：
 * 1. app.asar/src/main.js 在 updateResult === 'end' 后先写 version.json 的 asarVersion，
 *    再 fs.renameSync(oldDir, newDir)；重命名遇 EPERM 后，version.json 已指向不存在目录。
 * 2. 下次启动 startInit 找不到新版本入口抛错，但外层 catch 仅打日志不退出，
 *    导致无窗口僵尸进程长期霸占单实例锁。
 *
 * 既可由 misc-fix 渲染进程 require 调用，也可由 ELECTRON_RUN_AS_NODE=1 在退出后脱离执行。
 */
'use strict';

var fs = (function () {
  try {
    return require('original-fs');
  } catch (err) {
    return require('fs');
  }
})();
var path = require('path');
var crypto = require('crypto');
var vm = require('vm');
var childProcess = require('child_process');

var PATCH_BEGIN = '// BetterHeyboxChat:hotfix-guard:begin';
var PATCH_END = '// BetterHeyboxChat:hotfix-guard:end';
var BACKUP_SUFFIX = '.bhchat-hotfix.bak';
var TMP_SUFFIX = '.bhchat-hotfix.tmp';
var STATUS_FILENAME = 'bhchat-hotfix-status.json';
var SEMVER_RE = /^\d+\.\d+\.\d+$/;
var ASAR_BLOCK_SIZE = 4194304;
var MAX_HEADER_BYTES = 64 * 1024 * 1024;
var COPY_CHUNK_BYTES = 1024 * 1024;

var RENAME_ORDER_RE =
  /(if\s*\(\s*updateResult\s*===\s*['"]end['"]\s*\)\s*\{\r?\n)([ \t]*)await\s+regedit\.setAsarVersion\(\s*nextLaunchVersion\s*\)\s*;\r?\n[ \t]*fs\.renameSync\(\s*path\.join\(\s*versionsPath\s*,\s*regeditAsarVersion\s*\)\s*,\s*path\.join\(\s*versionsPath\s*,\s*nextLaunchVersion\s*\)\s*,?\s*\)\s*;/g;

var CATCH_HANG_RE =
  /(\}\s*catch\s*\(\s*error\s*\)\s*\{\r?\n)([ \t]*)log\.error\(\s*`\[launcher\]:\s*\$\{error\.message\}\s*\\n\s*\$\{error\.stack\}`\s*\)\s*;(?=\r?\n[ \t]*\})/g;

function defaultVersionJsonPath() {
  var drive = process.env.SystemDrive || 'C:';
  return path.join(drive, 'ProgramData', 'Qingfeng', 'HeyboxChat', 'version.json');
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return fallback;
    var parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch (err) {
    return fallback;
  }
}

function writeJsonSafe(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function backupOnce(filePath, suffix) {
  if (!filePath || !fs.existsSync(filePath)) return '';
  var backupPath = filePath + (suffix || '.bhchat.bak');
  if (!fs.existsSync(backupPath)) {
    fs.copyFileSync(filePath, backupPath);
  }
  return backupPath;
}

function compareSemver(a, b) {
  var sa = String(a || '').split('.').map(function (n) { return parseInt(n, 10) || 0; });
  var sb = String(b || '').split('.').map(function (n) { return parseInt(n, 10) || 0; });
  var len = Math.max(sa.length, sb.length);
  for (var i = 0; i < len; i++) {
    var va = sa[i] || 0;
    var vb = sb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function findExistingCaseInsensitive(dir, candidates) {
  if (!dir || !fs.existsSync(dir)) return '';
  for (var i = 0; i < candidates.length; i++) {
    var candidate = path.join(dir, candidates[i]);
    if (fs.existsSync(candidate)) return candidate;
  }
  return '';
}

function listValidDiskVersions(versionsDir) {
  if (!versionsDir || !fs.existsSync(versionsDir)) return [];
  var out = [];
  try {
    var entries = fs.readdirSync(versionsDir, { withFileTypes: true });
    for (var i = 0; i < entries.length; i++) {
      var entry = entries[i];
      if (!entry.isDirectory() || !SEMVER_RE.test(entry.name)) continue;
      var appEntry = path.join(versionsDir, entry.name, 'app', 'index.js');
      if (fs.existsSync(appEntry)) out.push(entry.name);
    }
  } catch (err) {
    return [];
  }
  out.sort(function (a, b) {
    return compareSemver(b, a);
  });
  return out;
}

function parseAsarHeader(fd) {
  var hdr = Buffer.alloc(16);
  var n = fs.readSync(fd, hdr, 0, 16, 0);
  if (n !== 16) throw new Error('ASAR 头长度不足');
  var headerSize = hdr.readUInt32LE(0);
  var payloadSize = hdr.readUInt32LE(4);
  var jsonSize = hdr.readUInt32LE(12);
  if (headerSize !== 4 || jsonSize <= 0 || jsonSize > MAX_HEADER_BYTES || payloadSize < jsonSize + 8) {
    throw new Error('ASAR Pickle 头无效');
  }
  var jsonBuf = Buffer.alloc(jsonSize);
  var read = fs.readSync(fd, jsonBuf, 0, jsonSize, 16);
  if (read !== jsonSize) throw new Error('ASAR JSON 头读取不完整');
  var header = JSON.parse(jsonBuf.toString('utf8'));
  if (!header || typeof header !== 'object' || !header.files) {
    throw new Error('ASAR 文件树无效');
  }
  return {
    header: header,
    jsonSize: jsonSize,
    dataOffset: 8 + payloadSize,
  };
}

function findAsarEntry(header, relPath) {
  var parts = String(relPath || '').split('/').filter(Boolean);
  var node = header;
  for (var i = 0; i < parts.length; i++) {
    if (!node || !node.files || !Object.prototype.hasOwnProperty.call(node.files, parts[i])) {
      return null;
    }
    node = node.files[parts[i]];
  }
  return node || null;
}

function readAsarFile(asarPath, relPath) {
  var fd = fs.openSync(asarPath, 'r');
  try {
    var parsed = parseAsarHeader(fd);
    var entry = findAsarEntry(parsed.header, relPath);
    if (!entry || entry.files) {
      throw new Error('ASAR 内缺少目标文件: ' + relPath);
    }
    if (entry.unpacked || entry.offset === undefined) {
      throw new Error('不支持读取 unpacked 文件: ' + relPath);
    }
    var size = Number(entry.size) || 0;
    var offset = Number(entry.offset) || 0;
    var buffer = Buffer.alloc(size);
    var totalRead = 0;
    while (totalRead < size) {
      var chunk = fs.readSync(fd, buffer, totalRead, size - totalRead, parsed.dataOffset + offset + totalRead);
      if (chunk <= 0) break;
      totalRead += chunk;
    }
    if (totalRead !== size) {
      throw new Error('ASAR 文件读取不完整: ' + relPath);
    }
    return {
      buffer: buffer,
      entry: entry,
      header: parsed.header,
      dataOffset: parsed.dataOffset,
    };
  } finally {
    fs.closeSync(fd);
  }
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function computeAsarIntegrity(buf) {
  var blocks = [];
  if (buf.length === 0) {
    blocks.push(sha256Hex(buf));
  } else {
    for (var pos = 0; pos < buf.length; pos += ASAR_BLOCK_SIZE) {
      blocks.push(sha256Hex(buf.subarray(pos, Math.min(pos + ASAR_BLOCK_SIZE, buf.length))));
    }
  }
  return {
    algorithm: 'SHA256',
    hash: sha256Hex(buf),
    blockSize: ASAR_BLOCK_SIZE,
    blocks: blocks,
  };
}

function encodeAsarHeader(header) {
  var jsonBuf = Buffer.from(JSON.stringify(header), 'utf8');
  var alignedSize = (jsonBuf.length + 3) & ~3;
  var headerBuf = Buffer.alloc(16 + alignedSize, 0);
  headerBuf.writeUInt32LE(4, 0);
  headerBuf.writeUInt32LE(alignedSize + 8, 4);
  headerBuf.writeUInt32LE(alignedSize + 4, 8);
  headerBuf.writeUInt32LE(jsonBuf.length, 12);
  jsonBuf.copy(headerBuf, 16);
  return headerBuf;
}

function buildRenamePatchLines(indent, eol) {
  return [
    indent + PATCH_BEGIN,
    indent + 'const bhcOldVersionDir = path.join(versionsPath, regeditAsarVersion);',
    indent + 'const bhcNewVersionDir = path.join(versionsPath, nextLaunchVersion);',
    indent + "const bhcNewEntry = path.join(bhcNewVersionDir, 'app', 'index.js');",
    indent + 'if (!fs.existsSync(bhcNewEntry)) {',
    indent + '  const bhcBackoffs = [200, 300, 400, 500, 500, 600, 700, 800, 800, 1000, 1000, 1000, 1000, 1000];',
    indent + '  let bhcLastErr = null;',
    indent + '  for (let bhcAttempt = 0; bhcAttempt <= bhcBackoffs.length; bhcAttempt++) {',
    indent + '    try {',
    indent + '      fs.renameSync(bhcOldVersionDir, bhcNewVersionDir);',
    indent + '      bhcLastErr = null;',
    indent + '      break;',
    indent + '    } catch (bhcRenameErr) {',
    indent + '      bhcLastErr = bhcRenameErr;',
    indent + '      if (fs.existsSync(bhcNewEntry)) {',
    indent + '        bhcLastErr = null;',
    indent + '        break;',
    indent + '      }',
    indent + '      const bhcCode = bhcRenameErr && bhcRenameErr.code;',
    indent + "      const bhcRetryable = bhcCode === 'EPERM' || bhcCode === 'EBUSY' || bhcCode === 'EACCES';",
    indent + '      if (!bhcRetryable || bhcAttempt >= bhcBackoffs.length) break;',
    indent + '      try { log.warn(`[hotfix-guard] renameSync retry ${bhcAttempt + 1}: ${bhcRenameErr.message}`); } catch (e) {}',
    indent + '      await new Promise((resolve) => setTimeout(resolve, bhcBackoffs[bhcAttempt]));',
    indent + '    }',
    indent + '  }',
    indent + '  if (bhcLastErr) throw bhcLastErr;',
    indent + "  if (!fs.existsSync(bhcNewEntry)) throw new Error('hotfix rename completed without target entry');",
    indent + '}',
    indent + 'await regedit.setAsarVersion(nextLaunchVersion);',
    indent + PATCH_END,
  ].join(eol);
}

function buildCatchPatchLines(indent, eol) {
  return [
    indent + 'log.error(`[launcher]: ${error.message} \\n ${error.stack}`);',
    indent + PATCH_BEGIN,
    indent + 'try {',
    indent + "  const bhcElectron = require('electron');",
    indent + "  const bhcWins = bhcElectron && bhcElectron.BrowserWindow && typeof bhcElectron.BrowserWindow.getAllWindows === 'function'",
    indent + '    ? bhcElectron.BrowserWindow.getAllWindows()',
    indent + '    : [];',
    indent + '  if (!bhcWins.length) {',
    indent + "    if (app && typeof app.releaseSingleInstanceLock === 'function') app.releaseSingleInstanceLock();",
    indent + "    if (app && typeof app.exit === 'function') app.exit(1);",
    indent + '  }',
    indent + '} catch (bhcExitErr) {}',
    indent + PATCH_END,
  ].join(eol);
}

function validateWrappedSyntax(code) {
  try {
    new vm.Script('(function(exports,require,module,__filename,__dirname){\n' + code + '\n})');
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
}

function patchMainJsSource(sourceText) {
  var text = String(sourceText || '');
  if (!text) return { ok: false, reason: 'empty-source' };
  if (text.indexOf(PATCH_BEGIN) !== -1) {
    return { ok: true, alreadyPatched: true, code: text };
  }

  RENAME_ORDER_RE.lastIndex = 0;
  var renameMatches = text.match(RENAME_ORDER_RE);
  CATCH_HANG_RE.lastIndex = 0;
  var catchMatches = text.match(CATCH_HANG_RE);
  if (!renameMatches || renameMatches.length !== 1 || !catchMatches || catchMatches.length !== 1) {
    return {
      ok: false,
      reason: 'anchor-mismatch',
      renameMatches: renameMatches ? renameMatches.length : 0,
      catchMatches: catchMatches ? catchMatches.length : 0,
    };
  }

  var eol = text.indexOf('\r\n') !== -1 ? '\r\n' : '\n';
  RENAME_ORDER_RE.lastIndex = 0;
  var patched = text.replace(RENAME_ORDER_RE, function (_all, head, indent) {
    return head + buildRenamePatchLines(indent, eol);
  });
  CATCH_HANG_RE.lastIndex = 0;
  patched = patched.replace(CATCH_HANG_RE, function (_all, head, indent) {
    return head + buildCatchPatchLines(indent, eol);
  });

  if (patched.indexOf(PATCH_BEGIN) === -1 || patched.indexOf(PATCH_END) === -1) {
    return { ok: false, reason: 'patch-not-applied' };
  }
  var syntax = validateWrappedSyntax(patched);
  if (!syntax.ok) {
    return { ok: false, reason: 'syntax-error', error: syntax.error };
  }
  return { ok: true, alreadyPatched: false, code: patched };
}

function inspectAsar(asarPath) {
  var backupPath = asarPath ? asarPath + BACKUP_SUFFIX : '';
  var hasBackup = !!(backupPath && fs.existsSync(backupPath));
  if (!asarPath || !fs.existsSync(asarPath)) {
    return {
      exists: false,
      patched: false,
      canPatch: false,
      hasBackup: hasBackup,
      backupPath: backupPath,
      reason: 'asar-missing',
      mainHash: '',
    };
  }
  try {
    var main = readAsarFile(asarPath, 'src/main.js');
    var mainText = main.buffer.toString('utf8');
    var mainHash = sha256Hex(main.buffer);
    if (mainText.indexOf(PATCH_BEGIN) !== -1) {
      return {
        exists: true,
        patched: true,
        canPatch: false,
        hasBackup: hasBackup,
        backupPath: backupPath,
        reason: 'already-patched',
        mainHash: mainHash,
      };
    }
    var probe = patchMainJsSource(mainText);
    return {
      exists: true,
      patched: false,
      canPatch: !!probe.ok,
      hasBackup: hasBackup,
      backupPath: backupPath,
      reason: probe.ok ? 'ready' : probe.reason || 'unsupported',
      mainHash: mainHash,
    };
  } catch (err) {
    return {
      exists: true,
      patched: false,
      canPatch: false,
      hasBackup: hasBackup,
      backupPath: backupPath,
      reason: (err && err.message) || 'read-failed',
      mainHash: '',
    };
  }
}

function writePatchedAsar(srcAsarPath, destTmpPath, patchedMainBuf) {
  var srcStat = fs.statSync(srcAsarPath);
  var inFd = fs.openSync(srcAsarPath, 'r');
  var outFd = -1;
  try {
    var parsed = parseAsarHeader(inFd);
    var oldDataLen = srcStat.size - parsed.dataOffset;
    if (oldDataLen < 0) throw new Error('ASAR 数据区长度异常');

    var nextHeader = JSON.parse(JSON.stringify(parsed.header));
    var mainEntry = findAsarEntry(nextHeader, 'src/main.js');
    if (!mainEntry || mainEntry.files) throw new Error('ASAR 缺少 src/main.js 节点');
    mainEntry.offset = String(oldDataLen);
    mainEntry.size = patchedMainBuf.length;
    mainEntry.integrity = computeAsarIntegrity(patchedMainBuf);

    var headerBuf = encodeAsarHeader(nextHeader);
    outFd = fs.openSync(destTmpPath, 'w');
    fs.writeSync(outFd, headerBuf, 0, headerBuf.length);

    var copyBuf = Buffer.allocUnsafe(COPY_CHUNK_BYTES);
    var pos = parsed.dataOffset;
    while (pos < srcStat.size) {
      var toRead = Math.min(copyBuf.length, srcStat.size - pos);
      var n = fs.readSync(inFd, copyBuf, 0, toRead, pos);
      if (n <= 0) break;
      fs.writeSync(outFd, copyBuf, 0, n);
      pos += n;
    }
    fs.writeSync(outFd, patchedMainBuf, 0, patchedMainBuf.length);
  } finally {
    fs.closeSync(inFd);
    if (outFd !== -1) fs.closeSync(outFd);
  }

  // 写后自验：新 src/main.js 摘要匹配，且原有关键条目可正常读取
  var verifiedMain = readAsarFile(destTmpPath, 'src/main.js');
  if (!verifiedMain.buffer.equals(patchedMainBuf)) {
    throw new Error('写入后 src/main.js 字节校验失败');
  }
  if (!verifiedMain.entry.integrity || verifiedMain.entry.integrity.hash !== sha256Hex(patchedMainBuf)) {
    throw new Error('写入后 src/main.js 完整性摘要不匹配');
  }
  readAsarFile(destTmpPath, 'package.json');
  readAsarFile(destTmpPath, 'src/regedit.js');
}

function sleepSync(ms) {
  var end = Date.now() + Math.max(0, ms | 0);
  while (Date.now() < end) {
    /* wait */
  }
}

function replaceFileWithRetry(srcTmpPath, destPath, maxAttempts) {
  var tries = maxAttempts || 25;
  var lastErr = null;
  for (var i = 0; i < tries; i++) {
    try {
      fs.renameSync(srcTmpPath, destPath);
      return;
    } catch (err) {
      lastErr = err;
      var code = err && err.code;
      if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES' && code !== 'EEXIST') {
        break;
      }
      // 部分 Windows 场景 rename 覆盖失败时尝试 copyFileSync
      if (i > 0) {
        try {
          fs.copyFileSync(srcTmpPath, destPath);
          try {
            fs.unlinkSync(srcTmpPath);
          } catch (unlinkErr) {}
          return;
        } catch (copyErr) {
          lastErr = copyErr;
        }
      }
      sleepSync(300);
    }
  }
  throw lastErr || new Error('替换目标文件失败: ' + destPath);
}

function applyAsarPatch(asarPath, opts) {
  opts = opts || {};
  if (!asarPath || !fs.existsSync(asarPath)) {
    return { ok: false, error: '找不到 app.asar: ' + (asarPath || '') };
  }
  var backupPath = asarPath + BACKUP_SUFFIX;
  var tmpPath = asarPath + TMP_SUFFIX;
  try {
    var currentMain = readAsarFile(asarPath, 'src/main.js').buffer.toString('utf8');
    if (currentMain.indexOf(PATCH_BEGIN) !== -1) {
      if (!fs.existsSync(backupPath)) {
        return { ok: true, alreadyPatched: true, backupPath: backupPath, hasBackup: false };
      }
      return { ok: true, alreadyPatched: true, backupPath: backupPath, hasBackup: true };
    }
    if (!fs.existsSync(backupPath)) {
      fs.copyFileSync(asarPath, backupPath);
    }
    var basePath = fs.existsSync(backupPath) ? backupPath : asarPath;
    var baseMain = readAsarFile(basePath, 'src/main.js').buffer.toString('utf8');
    var patchResult = patchMainJsSource(baseMain);
    if (!patchResult.ok) {
      return { ok: false, error: '无法匹配修补锚点: ' + (patchResult.reason || 'unknown') };
    }
    writePatchedAsar(basePath, tmpPath, Buffer.from(patchResult.code, 'utf8'));
    replaceFileWithRetry(tmpPath, asarPath, opts.maxRetries || 30);
    return { ok: true, alreadyPatched: false, backupPath: backupPath, hasBackup: true };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (cleanErr) {}
  }
}

function restoreAsarBackup(asarPath, opts) {
  opts = opts || {};
  var backupPath = asarPath + BACKUP_SUFFIX;
  var tmpPath = asarPath + TMP_SUFFIX;
  if (!fs.existsSync(backupPath)) {
    return { ok: false, error: '未找到 app.asar 干净备份' };
  }
  try {
    readAsarFile(backupPath, 'src/main.js');
    readAsarFile(backupPath, 'package.json');
    fs.copyFileSync(backupPath, tmpPath);
    replaceFileWithRetry(tmpPath, asarPath, opts.maxRetries || 30);
    try {
      fs.unlinkSync(backupPath);
    } catch (unlinkErr) {}
    return { ok: true, restored: true };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (cleanErr) {}
  }
}

function resolveRuntimePaths(opts) {
  opts = opts || {};
  var execPath = opts.execPath || process.execPath || '';
  var exeBase = path.basename(execPath).toLowerCase();
  var looksLikeHeyboxExe = exeBase === 'heyboxchat.exe';

  var versionDir = opts.versionDir || (looksLikeHeyboxExe ? path.dirname(execPath) : '');
  var resourcesDir = opts.resourcesDir || (versionDir ? path.join(versionDir, 'resources') : '');
  var installRoot = opts.installRoot || (versionDir ? path.dirname(versionDir) : '');
  var asarPath = opts.asarPath || (resourcesDir ? path.join(resourcesDir, 'app.asar') : '');
  var versionsDir = opts.versionsDir || (resourcesDir ? path.join(resourcesDir, 'versions') : '');
  var rootExe = installRoot ? path.join(installRoot, 'HeyboxChat.exe') : '';
  var relaunchPath =
    opts.relaunchPath || (rootExe && fs.existsSync(rootExe) ? rootExe : looksLikeHeyboxExe ? execPath : '');
  var versionJsonPath = opts.versionJsonPath || defaultVersionJsonPath();
  var statusPath = opts.statusPath || (resourcesDir ? path.join(resourcesDir, STATUS_FILENAME) : '');

  return {
    execPath: execPath,
    looksLikeHeyboxExe: looksLikeHeyboxExe,
    versionDir: versionDir,
    installRoot: installRoot,
    resourcesDir: resourcesDir,
    asarPath: asarPath,
    versionsDir: versionsDir,
    relaunchPath: relaunchPath,
    versionJsonPath: versionJsonPath,
    statusPath: statusPath,
  };
}

function checkPendingExeIssue(pending, currentVersion) {
  if (!pending || typeof pending !== 'object') return null;
  var ver = pending.version;
  var filePath = pending.path;
  var size = Number(pending.size) || 0;
  var attempts = Number(pending.attempts) || 0;

  if (typeof ver !== 'string' || !SEMVER_RE.test(ver) || typeof filePath !== 'string' || !filePath) {
    return { code: 'pending-exe-stale', reason: 'invalid-record', message: '待安装 exe 记录格式损坏' };
  }
  if (currentVersion && SEMVER_RE.test(currentVersion) && compareSemver(currentVersion, ver) >= 0) {
    return {
      code: 'pending-exe-stale',
      reason: 'already-installed',
      message: '待安装 exe 记录版本 (' + ver + ') 已不高于当前版本 (' + currentVersion + ')',
    };
  }
  var fileOk = false;
  try {
    if (fs.existsSync(filePath)) {
      var st = fs.statSync(filePath);
      fileOk = st.isFile() && (size <= 0 || st.size === size);
    }
  } catch (err) {
    fileOk = false;
  }
  if (!fileOk) {
    return { code: 'pending-exe-stale', reason: 'file-invalid', message: '待安装 exe 文件缺失或大小校验不一致' };
  }
  if (attempts >= 2) {
    return { code: 'pending-exe-stale', reason: 'max-attempts', message: '待安装 exe 自动尝试次数已达上限且卡滞' };
  }
  return null;
}

function diagnoseHotfixState(ctxInput) {
  var ctx = ctxInput && ctxInput.asarPath !== undefined ? ctxInput : resolveRuntimePaths(ctxInput);
  var asar = inspectAsar(ctx.asarPath);
  var lastPatchStatus = readJsonSafe(ctx.statusPath, null);
  var diskVersions = listValidDiskVersions(ctx.versionsDir);
  var versionInfo = readJsonSafe(ctx.versionJsonPath, null);
  var hotfixDir = ctx.versionsDir ? path.join(ctx.versionsDir, 'hotfix') : '';
  var updateLogPath = hotfixDir ? path.join(hotfixDir, 'updateLog.json') : '';
  var updateLog = readJsonSafe(updateLogPath, null);
  var diffManifestPath = findExistingCaseInsensitive(hotfixDir, ['diffManifest.json', 'diffmanifest.json']);
  var patchFilesDir = hotfixDir ? path.join(hotfixDir, 'patchfiles') : '';
  var hasPendingPatchFiles = false;
  try {
    if (patchFilesDir && fs.existsSync(patchFilesDir)) {
      hasPendingPatchFiles = fs.readdirSync(patchFilesDir).length > 0;
    }
  } catch (err) {}

  var issues = [];
  if (versionInfo) {
    var asarVer = versionInfo.asarVersion;
    var nextVer = versionInfo.nextLaunchVersion;
    if (asarVer && diskVersions.length && diskVersions.indexOf(asarVer) === -1) {
      issues.push({
        code: 'asar-version-desync',
        severity: 'error',
        message: 'version.json 的 asarVersion (' + asarVer + ') 指向不存在的目录，磁盘实际为 ' + diskVersions[0],
      });
    }
    if (nextVer && nextVer !== asarVer && diskVersions.indexOf(nextVer) === -1 && (!diffManifestPath || !hasPendingPatchFiles)) {
      issues.push({
        code: 'next-launch-desync',
        severity: 'warn',
        message: 'nextLaunchVersion (' + nextVer + ') 无对应待应用热更文件，可能引发启动异常',
      });
    }
    var dirVer = ctx.versionDir ? path.basename(ctx.versionDir) : '';
    var pendingIssue = checkPendingExeIssue(versionInfo.pendingExeUpdate, versionInfo.current || dirVer);
    if (pendingIssue) {
      issues.push({
        code: pendingIssue.code,
        severity: 'warn',
        reason: pendingIssue.reason,
        message: pendingIssue.message,
      });
    }
  }

  if (updateLog && typeof updateLog === 'object') {
    var keys = Object.keys(updateLog);
    for (var i = 0; i < keys.length; i++) {
      var entry = updateLog[keys[i]];
      if (entry && entry.states && Number(entry.states.rollbackCount) >= 2) {
        issues.push({
          code: 'hotfix-rollback-stuck',
          severity: 'warn',
          version: keys[i],
          message: '热更新日志 ' + keys[i] + ' 的 rollbackCount=' + entry.states.rollbackCount + ' 已锁死热更',
        });
      }
    }
  }

  if (asar.exists && !asar.patched) {
    issues.push({
      code: 'asar-unpatched',
      severity: 'info',
      canPatch: !!asar.canPatch,
      message: '官方启动器 app.asar 尚未修补，热更重命名遇 EPERM 时仍可能引发僵尸进程锁死',
    });
  }

  return {
    ctx: ctx,
    asar: asar,
    lastPatchStatus: lastPatchStatus,
    versionInfo: versionInfo,
    diskVersions: diskVersions,
    updateLogPath: updateLogPath,
    hasPendingPatchFiles: hasPendingPatchFiles,
    issues: issues,
  };
}

function syncRegistryVersions(asarVer, nextVer, regRunner) {
  var execReg =
    typeof regRunner === 'function'
      ? regRunner
      : function (args) {
          childProcess.execFileSync('reg.exe', args, { timeout: 2000, windowsHide: true, stdio: 'ignore' });
        };
  var regKey = 'HKCU\\Software\\Qingfeng\\HeyboxChat\\version';
  execReg(['add', regKey, '/v', 'asarVersion', '/t', 'REG_SZ', '/d', String(asarVer), '/f']);
  execReg(['add', regKey, '/v', 'nextLaunchVersion', '/t', 'REG_SZ', '/d', String(nextVer), '/f']);
}

function repairHotfixState(ctxInput, opts) {
  opts = opts || {};
  var diag = diagnoseHotfixState(ctxInput);
  var ctx = diag.ctx;
  var actions = [];
  var warnings = [];

  var versionInfo = diag.versionInfo ? JSON.parse(JSON.stringify(diag.versionInfo)) : null;
  var diskVersions = diag.diskVersions;
  var versionChanged = false;

  if (versionInfo && diskVersions.length > 0) {
    var preferred =
      versionInfo.current && diskVersions.indexOf(versionInfo.current) !== -1
        ? versionInfo.current
        : diskVersions[0];

    if (versionInfo.asarVersion && diskVersions.indexOf(versionInfo.asarVersion) === -1) {
      actions.push('对齐 asarVersion: ' + versionInfo.asarVersion + ' -> ' + preferred);
      versionInfo.asarVersion = preferred;
      versionChanged = true;
    }

    var hasNextDesync = diag.issues.some(function (it) { return it.code === 'next-launch-desync'; });
    if (hasNextDesync || (versionInfo.nextLaunchVersion && diskVersions.indexOf(versionInfo.nextLaunchVersion) === -1 && !diag.hasPendingPatchFiles)) {
      var targetVer = versionInfo.asarVersion && diskVersions.indexOf(versionInfo.asarVersion) !== -1
        ? versionInfo.asarVersion
        : preferred;
      if (versionInfo.nextLaunchVersion !== targetVer) {
        actions.push('对齐 nextLaunchVersion: ' + versionInfo.nextLaunchVersion + ' -> ' + targetVer);
        versionInfo.nextLaunchVersion = targetVer;
        versionChanged = true;
      }
    }

    var hasPendingStale = diag.issues.some(function (it) { return it.code === 'pending-exe-stale'; });
    if (hasPendingStale && versionInfo.pendingExeUpdate) {
      actions.push('清理失效的 pendingExeUpdate 记录');
      delete versionInfo.pendingExeUpdate;
      versionChanged = true;
    }

    if (versionChanged) {
      try {
        backupOnce(ctx.versionJsonPath, '.bhchat.bak');
        writeJsonSafe(ctx.versionJsonPath, versionInfo);
        if (!opts.skipRegistrySync) {
          try {
            syncRegistryVersions(versionInfo.asarVersion, versionInfo.nextLaunchVersion, opts.regRunner);
          } catch (regErr) {
            warnings.push('已更新 version.json，但同步 HKCU 注册表未成功（不影响启动）');
          }
        }
      } catch (writeErr) {
        warnings.push('写入 version.json 失败（可能需要管理员权限）: ' + ((writeErr && writeErr.message) || writeErr));
      }
    }
  }

  var hasRollbackStuck = diag.issues.some(function (it) { return it.code === 'hotfix-rollback-stuck'; });
  if (hasRollbackStuck && diag.updateLogPath && fs.existsSync(diag.updateLogPath)) {
    var updateLog = readJsonSafe(diag.updateLogPath, null);
    if (updateLog) {
      var logChanged = false;
      Object.keys(updateLog).forEach(function (ver) {
        var entry = updateLog[ver];
        if (entry && entry.states && Number(entry.states.rollbackCount) >= 2) {
          if (!diag.hasPendingPatchFiles) {
            delete updateLog[ver];
            actions.push('清理已卡死的无效热更日志条目 ' + ver);
          } else {
            entry.states.rollbackCount = 0;
            actions.push('重置 ' + ver + ' 的 rollbackCount');
          }
          logChanged = true;
        }
      });
      if (logChanged) {
        try {
          backupOnce(diag.updateLogPath, '.bhchat.bak');
          writeJsonSafe(diag.updateLogPath, updateLog);
        } catch (logErr) {
          warnings.push('更新 updateLog.json 失败: ' + ((logErr && logErr.message) || logErr));
        }
      }
    }
  }

  var nextDiag = diagnoseHotfixState(ctx);
  return {
    ok: warnings.length === 0,
    actions: actions,
    warnings: warnings,
    diagnosis: nextDiag,
  };
}

function isPidAlive(pid) {
  if (!pid || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM 说明进程仍存在但权限更高
    return !!(err && err.code === 'EPERM');
  }
}

function waitForPidExit(pid, timeoutMs) {
  if (!pid || pid <= 0) return true;
  var deadline = Date.now() + (timeoutMs || 25000);
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) {
      sleepSync(400);
      return true;
    }
    sleepSync(200);
  }
  return !isPidAlive(pid);
}

function parseCliArgs(argv) {
  var action = argv[0] || '';
  var out = { action: action, asar: '', pid: 0, relaunch: '', log: '' };
  for (var i = 1; i < argv.length; i++) {
    var arg = argv[i];
    if (arg === '--asar' && argv[i + 1]) out.asar = argv[++i];
    else if (arg === '--pid' && argv[i + 1]) out.pid = parseInt(argv[++i], 10) || 0;
    else if (arg === '--relaunch' && argv[i + 1]) out.relaunch = argv[++i];
    else if (arg === '--log' && argv[i + 1]) out.log = argv[++i];
  }
  return out;
}

function runCli(argv) {
  var opts = parseCliArgs(argv);
  if ((opts.action !== 'patch' && opts.action !== 'restore') || !opts.asar) {
    return 2;
  }
  var waited = waitForPidExit(opts.pid, 25000);
  var retries = opts.pid > 0 ? 35 : 200;
  var result =
    opts.action === 'patch'
      ? applyAsarPatch(opts.asar, { maxRetries: retries })
      : restoreAsarBackup(opts.asar, { maxRetries: retries });
  result.action = opts.action;
  result.at = new Date().toISOString();
  result.pidWaited = waited;

  if (opts.log) {
    try {
      writeJsonSafe(opts.log, result);
    } catch (logErr) {}
  }

  if (opts.relaunch && fs.existsSync(opts.relaunch)) {
    try {
      var childEnv = {};
      Object.keys(process.env).forEach(function (k) {
        if (k.toUpperCase() !== 'ELECTRON_RUN_AS_NODE') {
          childEnv[k] = process.env[k];
        }
      });
      var child = childProcess.spawn(opts.relaunch, [], {
        cwd: path.dirname(opts.relaunch),
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
        env: childEnv,
      });
      child.unref();
    } catch (relaunchErr) {}
  }
  return result.ok ? 0 : 1;
}

if (require.main === module) {
  process.exitCode = runCli(process.argv.slice(2));
}

module.exports = {
  PATCH_BEGIN: PATCH_BEGIN,
  PATCH_END: PATCH_END,
  BACKUP_SUFFIX: BACKUP_SUFFIX,
  STATUS_FILENAME: STATUS_FILENAME,
  parseAsarHeader: parseAsarHeader,
  readAsarFile: readAsarFile,
  computeAsarIntegrity: computeAsarIntegrity,
  patchMainJsSource: patchMainJsSource,
  inspectAsar: inspectAsar,
  writePatchedAsar: writePatchedAsar,
  applyAsarPatch: applyAsarPatch,
  restoreAsarBackup: restoreAsarBackup,
  resolveRuntimePaths: resolveRuntimePaths,
  listValidDiskVersions: listValidDiskVersions,
  diagnoseHotfixState: diagnoseHotfixState,
  repairHotfixState: repairHotfixState,
  runCli: runCli,
};
