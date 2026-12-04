import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { execFileSync } from 'node:child_process';

const DEFAULT_BASE_URL = 'https://op.qmqaq.top';
const MAX_ATTEMPTS = 4;
const REMOTE_ROOT = '/plugins';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function withRetry(label, fn) {
  let lastErr;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      lastErr = err;
      console.warn(`[openlist] ${label} attempt ${attempt}/${MAX_ATTEMPTS} failed: ${err.message}`);
      if (attempt < MAX_ATTEMPTS) {
        const waitMs = /storage target already exists/i.test(err.message) ? 22000 : 1500 * attempt;
        await sleep(waitMs);
      }
    }
  }
  throw lastErr;
}

function requestRaw(urlStr, { method = 'GET', headers = {}, body = null, timeoutMs = 60000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(
      u,
      { method, headers, timeout: timeoutMs },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error(`Request timeout (${timeoutMs}ms)`));
    });
    if (body && typeof body.pipe === 'function') {
      body.on('error', (err) => req.destroy(err));
      body.pipe(req);
    } else if (body != null) {
      req.end(body);
    } else {
      req.end();
    }
  });
}

async function apiPost(baseUrl, apiPath, payload, token) {
  const jsonStr = JSON.stringify(payload || {});
  const headers = {
    'Content-Type': 'application/json',
    'Content-Length': String(Buffer.byteLength(jsonStr)),
    Accept: 'application/json',
  };
  if (token) headers.Authorization = token;
  const res = await requestRaw(`${baseUrl}${apiPath}`, {
    method: 'POST',
    headers,
    body: jsonStr,
    timeoutMs: 30000,
  });
  let parsed;
  try {
    parsed = JSON.parse(res.body);
  } catch {
    throw new Error(`${apiPath} returned non-JSON (HTTP ${res.status}): ${res.body.slice(0, 200)}`);
  }
  if (res.status >= 400 || (parsed && typeof parsed.code === 'number' && parsed.code !== 200)) {
    const msg = (parsed && parsed.message) || `HTTP ${res.status}`;
    throw new Error(`${apiPath} error (${parsed?.code ?? res.status}): ${msg}`);
  }
  return parsed?.data ?? null;
}

async function ensureDir(baseUrl, dirPath, token, ensuredSet) {
  if (ensuredSet.has(dirPath)) return;
  const parts = dirPath.split('/').filter(Boolean);
  let cur = '';
  for (const part of parts) {
    cur += `/${part}`;
    if (ensuredSet.has(cur)) continue;
    let exists = false;
    try {
      await apiPost(baseUrl, '/api/fs/list', { path: cur, refresh: false }, token);
      exists = true;
    } catch {
      exists = false;
    }
    if (!exists) {
      try {
        await apiPost(baseUrl, '/api/fs/mkdir', { path: cur }, token);
      } catch (err) {
        if (!/exist/i.test(err.message)) throw err;
      }
    }
    ensuredSet.add(cur);
  }
}

async function removeIfExists(baseUrl, dirPath, name, token) {
  let existed = false;
  try {
    const listed = await apiPost(baseUrl, '/api/fs/list', { path: dirPath, refresh: true }, token);
    const items = Array.isArray(listed?.content) ? listed.content : [];
    existed = items.some((item) => item.name === name);
  } catch {
    existed = true;
  }
  if (!existed) return false;
  try {
    await apiPost(baseUrl, '/api/fs/remove', { dir: dirPath, names: [name] }, token);
    await sleep(800);
    return true;
  } catch (err) {
    if (!/not found|no such|exist/i.test(err.message)) {
      console.warn(`[openlist] remove ${dirPath}/${name} warning: ${err.message}`);
    }
    return false;
  }
}

async function uploadFile(baseUrl, remoteDir, localPath, token, username, password, skipExisting) {
  const filename = path.basename(localPath);
  const stat = fs.statSync(localPath);
  if (!stat.isFile()) return;
  if (skipExisting && filename !== 'registry.json') {
    try {
      const listed = await apiPost(baseUrl, '/api/fs/list', { path: remoteDir, refresh: true }, token);
      const hit = (Array.isArray(listed?.content) ? listed.content : []).find((x) => x.name === filename);
      if (hit && Number(hit.size) === stat.size) {
        console.log(`[openlist] skipped existing ${remoteDir}/${filename} (${stat.size} bytes)`);
        return;
      }
    } catch {}
  }
  const remotePath = `${remoteDir}/${filename}`;
  await withRetry(`upload ${remotePath}`, async (attempt) => {
    await removeIfExists(baseUrl, remoteDir, filename, token);
    if (attempt >= 2 && username && password) {
      const auth = 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64');
      const stream = fs.createReadStream(localPath);
      const davRes = await requestRaw(`${baseUrl}/dav${remotePath}`, {
        method: 'PUT',
        headers: {
          Authorization: auth,
          'Content-Type': 'application/octet-stream',
          'Content-Length': String(stat.size),
        },
        body: stream,
        timeoutMs: 120000,
      });
      if (davRes.status >= 200 && davRes.status < 300) {
        return;
      }
      throw new Error(`/dav${remotePath} failed (HTTP ${davRes.status}): ${davRes.body.slice(0, 200)}`);
    }
    const stream = fs.createReadStream(localPath);
    const res = await requestRaw(`${baseUrl}/api/fs/put`, {
      method: 'PUT',
      headers: {
        Authorization: token,
        'File-Path': remotePath,
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(stat.size),
      },
      body: stream,
      timeoutMs: 120000,
    });
    let parsed;
    try {
      parsed = JSON.parse(res.body);
    } catch {
      throw new Error(`/api/fs/put returned non-JSON (HTTP ${res.status}): ${res.body.slice(0, 200)}`);
    }
    if (res.status >= 400 || (parsed && parsed.code !== 200)) {
      throw new Error(`/api/fs/put failed (${parsed?.code ?? res.status}): ${parsed?.message || res.body}`);
    }
  });
  console.log(`[openlist] uploaded ${remotePath} (${stat.size} bytes)`);
}

function walkPluginFiles(rootDir, pluginId) {
  const base = path.join(rootDir, pluginId);
  if (!fs.existsSync(base) || !fs.statSync(base).isDirectory()) return [];
  const out = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) out.push(path.relative(rootDir, full).replace(/\\/g, '/'));
    }
  }
  walk(base);
  return out;
}

function collectFilesToSync(rootDir, publicIds, forceFull) {
  const registry = JSON.parse(fs.readFileSync(path.join(rootDir, 'registry.json'), 'utf8'));
  const allowedIds = new Set(
    Array.isArray(registry.plugins) ? registry.plugins.map((p) => String(p.id || '')).filter(Boolean) : [],
  );
  if (publicIds) {
    for (const id of allowedIds) publicIds.add(id);
  }

  const before = (process.env.BEFORE || '').trim();
  if (!forceFull && before && !/^0+$/.test(before)) {
    try {
      const diffOut = execFileSync('git', ['diff', '--name-only', '--diff-filter=ACMR', before, 'HEAD'], {
        cwd: rootDir,
        encoding: 'utf8',
      });
      const files = new Set(['registry.json']);
      for (const line of diffOut.split(/\r?\n/)) {
        const rel = line.trim().replace(/\\/g, '/');
        if (!rel) continue;
        const top = rel.split('/')[0];
        if (allowedIds.has(top)) files.add(rel);
      }
      return Array.from(files);
    } catch {
      // Fall back to full sync if git diff fails.
    }
  }

  const all = ['registry.json'];
  for (const id of allowedIds) {
    all.push(...walkPluginFiles(rootDir, id));
  }
  return all;
}

async function main() {
  const username = (process.env.OPENLIST_USERNAME || '').trim();
  const password = (process.env.OPENLIST_PASSWORD || '').trim();
  if (!username || !password) {
    console.warn('[openlist] OPENLIST_USERNAME or OPENLIST_PASSWORD not set, skipping sync.');
    return;
  }
  const baseUrl = (process.env.OPENLIST_URL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  const rootDir = process.cwd();

  const loginData = await withRetry('login', () =>
    apiPost(baseUrl, '/api/auth/login', { username, password }, ''),
  );
  const token = loginData?.token;
  if (!token) throw new Error('OpenList login succeeded without token');

  const ensuredSet = new Set();
  let forceFull = process.argv.includes('--full');
  const skipExisting = process.argv.includes('--skip-existing');
  try {
    await apiPost(baseUrl, '/api/fs/get', { path: `${REMOTE_ROOT}/registry.json`, password: '' }, token);
  } catch {
    forceFull = true;
  }

  const files = collectFilesToSync(rootDir, null, forceFull);
  // Upload plugin files before registry.json so the registry never points to missing files.
  const ordered = files.filter((f) => f !== 'registry.json').concat(files.includes('registry.json') ? ['registry.json'] : []);
  for (const rel of ordered) {
    const localPath = path.join(rootDir, rel);
    if (!fs.existsSync(localPath)) continue;
    const relDir = path.posix.dirname(rel);
    const remoteDir = relDir === '.' ? REMOTE_ROOT : `${REMOTE_ROOT}/${relDir}`;
    await withRetry(`ensure ${remoteDir}`, () => ensureDir(baseUrl, remoteDir, token, ensuredSet));
    await uploadFile(baseUrl, remoteDir, localPath, token, username, password, skipExisting);
  }

  await withRetry(`refresh ${REMOTE_ROOT}`, () =>
    apiPost(baseUrl, '/api/fs/list', { path: REMOTE_ROOT, refresh: true }, token),
  );
}

main().catch((err) => {
  console.error(`[openlist] fatal: ${err.stack || err.message}`);
  process.exit(1);
});
