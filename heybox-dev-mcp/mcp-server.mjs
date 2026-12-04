#!/usr/bin/env node
/**
 * 通用 MCP Server（stdio / Streamable HTTP）：把工具调用转到黑盒渲染进程的 localhost HTTP 桥。
 * 兼容所有标准 MCP 客户端（Cursor、Claude Desktop/Code、Codex、VS Code、Windsurf、Cline、Antigravity、BaoCode、Cherry Studio 等）。
 * 握手文件：{dataRoot}/heybox-dev-mcp.json（插件启动时写入）。
 * 可选环境变量：HEYBOX_DEV_MCP_URL、HEYBOX_DEV_MCP_TOKEN、HEYBOX_DEV_MCP_HANDSHAKE、BETTERHEYBOXCHAT_PROFILE、HEYBOX_CDP_PORT。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const SERVER_NAME = 'heybox-dev-mcp';
const SERVER_VERSION = '1.1.0';
const DEFAULT_PORT = 19222;
const DEFAULT_HTTP_MCP_PORT = 19223;
const HANDSHAKE_NAME = 'heybox-dev-mcp.json';
const POINTER_NAME = 'data-root.txt';
const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const SERVER_INSTRUCTIONS =
  '黑盒本地调试桥。先调 heybox_status 看通不通；能用 heybox_vuex / heybox_webpack_search / heybox_dom / heybox_console / heybox_network 就别直接 eval。不要导出 pkey、Cookie 或登录态。';

function configHome() {
  if (process.platform === 'win32') {
    const appdata = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appdata, 'BetterHeyboxChat');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'BetterHeyboxChat');
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdg, 'BetterHeyboxChat');
}

function resolveDataRoot() {
  const env = process.env.BETTERHEYBOXCHAT_PROFILE;
  if (env && path.isAbsolute(env)) return env;
  try {
    const pointer = fs.readFileSync(path.join(configHome(), POINTER_NAME), 'utf8').trim();
    if (pointer && path.isAbsolute(pointer)) return pointer;
  } catch {
    /* default */
  }
  return configHome();
}

export function resolveHandshakePath(root) {
  const envFile = String(process.env.HEYBOX_DEV_MCP_HANDSHAKE || '').trim();
  if (!root && envFile) return envFile;
  return path.join(root || resolveDataRoot(), HANDSHAKE_NAME);
}

export function readHandshake(root) {
  const file = resolveHandshakePath(root);
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object') return null;
    return {
      file,
      url: String(raw.url || (raw.port ? 'http://127.0.0.1:' + raw.port : '')),
      token: String(raw.token || ''),
      port: Number(raw.port) || 0,
      startedAt: String(raw.startedAt || ''),
      clientVersion: String(raw.clientVersion || ''),
    };
  } catch {
    return null;
  }
}

function bridgeTarget() {
  const envUrl = String(process.env.HEYBOX_DEV_MCP_URL || '').trim();
  const envToken = String(process.env.HEYBOX_DEV_MCP_TOKEN || '').trim();
  if (envUrl) return { url: envUrl.replace(/\/+$/, ''), token: envToken, source: 'env' };
  const hs = readHandshake();
  if (hs && hs.url) return { url: hs.url.replace(/\/+$/, ''), token: envToken || hs.token, source: hs.file };
  return { url: 'http://127.0.0.1:' + DEFAULT_PORT, token: envToken, source: 'default' };
}

function httpJson(url, opts) {
  opts = opts || {};
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const body = opts.body == null ? '' : typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
    const headers = Object.assign(
      {
        Accept: 'application/json',
        Host: target.host,
      },
      opts.headers || {},
    );
    if (body) {
      headers['Content-Type'] = 'application/json; charset=utf-8';
      headers['Content-Length'] = Buffer.byteLength(body);
    }
    const req = http.request(
      {
        hostname: target.hostname,
        port: target.port || 80,
        path: target.pathname + target.search,
        method: opts.method || 'GET',
        headers,
        timeout: opts.timeout || 15000,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = text ? JSON.parse(text) : {};
          } catch {
            json = { raw: text };
          }
          resolve({ status: res.statusCode || 0, json, text });
        });
      },
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('HTTP 超时'));
    });
    if (body) req.write(body);
    req.end();
  });
}

async function rpc(method, params) {
  const target = bridgeTarget();
  const headers = {};
  if (target.token) headers.Authorization = 'Bearer ' + target.token;
  try {
    const res = await httpJson(target.url + '/rpc', {
      method: 'POST',
      headers,
      body: { method, params: params || {} },
    });
    if (res.status === 401) {
      return { ok: false, error: '握手 token 不匹配。请确认黑盒已开、插件已加载，并重启过客户端。' };
    }
    if (res.status === 0 || !res.json) {
      return { ok: false, error: '桥无响应：' + target.url };
    }
    return res.json;
  } catch (err) {
    return {
      ok: false,
      error:
        '连不上黑盒开发桥（' +
        target.url +
        '）。请安装并启用 heybox-dev-mcp，打开黑盒语音。' +
        (err && err.message ? ' ' + err.message : ''),
    };
  }
}

async function health() {
  const target = bridgeTarget();
  try {
    const res = await httpJson(target.url + '/health', { timeout: 2000 });
    return { ok: res.status === 200, target, health: res.json };
  } catch (err) {
    return { ok: false, target, error: err && err.message };
  }
}

function cdpPorts() {
  const extra = Number(process.env.HEYBOX_CDP_PORT || 0);
  const ports = [];
  if (extra) ports.push(extra);
  ports.push(9222, 9229);
  return ports.filter((p, i, arr) => arr.indexOf(p) === i);
}

async function listCdpTargets() {
  const pages = [];
  for (const port of cdpPorts()) {
    try {
      const res = await httpJson('http://127.0.0.1:' + port + '/json/list', { timeout: 800 });
      const list = Array.isArray(res.json) ? res.json : [];
      list.forEach((item) => {
        pages.push({
          port,
          title: item.title || '',
          url: item.url || '',
          type: item.type || '',
          webSocketDebuggerUrl: item.webSocketDebuggerUrl || '',
        });
      });
    } catch {
      /* 该端口没有 CDP */
    }
  }
  return pages;
}

async function cdpEvaluate(expression) {
  const targets = await listCdpTargets();
  const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) || targets[0];
  if (!page || !page.webSocketDebuggerUrl) {
    return { ok: false, error: '没有可用的 CDP 目标。黑盒默认不开 remote-debugging-port，请用 heybox-dev-mcp 桥。' };
  }
  if (typeof WebSocket !== 'function') {
    return { ok: false, error: '当前 Node 没有 WebSocket，无法走 CDP' };
  }
  return new Promise((resolve) => {
    const ws = new WebSocket(page.webSocketDebuggerUrl);
    const timer = setTimeout(() => {
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      resolve({ ok: false, error: 'CDP 超时' });
    }, 8000);
    ws.addEventListener('open', () => {
      ws.send(
        JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: { expression: String(expression || ''), returnByValue: true, awaitPromise: true },
        }),
      );
    });
    ws.addEventListener('message', (ev) => {
      let msg = {};
      try {
        msg = JSON.parse(String(ev.data || ''));
      } catch {
        return;
      }
      if (msg.id !== 1) return;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        /* ignore */
      }
      const result = msg.result || {};
      if (result.exceptionDetails) {
        resolve({
          ok: false,
          error: (result.exceptionDetails.exception && result.exceptionDetails.exception.description) || 'CDP 异常',
        });
        return;
      }
      resolve({ ok: true, data: result.result && 'value' in result.result ? result.result.value : result.result });
    });
    ws.addEventListener('error', () => {
      clearTimeout(timer);
      resolve({ ok: false, error: 'CDP WebSocket 失败' });
    });
  });
}

function textResult(value, isError) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return {
    content: [{ type: 'text', text }],
    isError: !!isError,
  };
}

function schema(properties, required) {
  const out = {
    type: 'object',
    properties: properties || {},
    additionalProperties: false,
  };
  if (Array.isArray(required) && required.length > 0) {
    out.required = required;
  }
  return out;
}

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

const MUTATING_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
};

export const TOOLS = [
  {
    name: 'heybox_status',
    description: '探测黑盒语音是否在跑、开发桥是否就绪、当前房间和 BHChat 版本。调试前先调这个。',
    inputSchema: schema({}),
    annotations: READ_ONLY_ANNOTATIONS,
    run: async () => {
      const live = await health();
      const viaRpc = live.ok ? await rpc('status', {}) : null;
      const cdp = await listCdpTargets();
      return {
        bridge: live,
        page: viaRpc,
        cdpTargets: cdp,
        hint: live.ok
          ? '桥通了，可以直接调试。'
          : '连不上桥：确认黑盒开着、装了 heybox-dev-mcp 并重启过。CDP 只有带 remote-debugging-port 启动时才有。',
      };
    },
  },
  {
    name: 'heybox_eval',
    description:
      '在黑盒渲染进程执行 JavaScript，返回 JSON 序列化结果（密钥字段自动打码）。可用 window / BHChat / document / console。不要用来导出 pkey 或登录态。',
    inputSchema: schema(
      {
        code: { type: 'string', description: '要执行的 JS。表达式或语句都可以。' },
        maxDepth: { type: 'number', description: '序列化深度，默认 5' },
      },
      ['code'],
    ),
    annotations: MUTATING_ANNOTATIONS,
    run: async (args) => rpc('eval', { code: args.code, maxDepth: args.maxDepth }),
  },
  {
    name: 'heybox_eval_file',
    description: '读取本机 JS 文件，在黑盒渲染进程执行。适合运行一段探测脚本。路径必须是绝对路径。',
    inputSchema: schema(
      {
        path: { type: 'string', description: '本机绝对路径，例如 G:\\\\DevProject\\\\probe.js' },
      },
      ['path'],
    ),
    annotations: MUTATING_ANNOTATIONS,
    run: async (args) => {
      const file = String(args.path || '');
      if (!path.isAbsolute(file)) return { ok: false, error: 'path 必须是绝对路径' };
      let source = '';
      try {
        source = fs.readFileSync(file, 'utf8');
      } catch (err) {
        return { ok: false, error: '读文件失败：' + (err && err.message) };
      }
      return rpc('eval', { code: source, filename: path.basename(file) });
    },
  },
  {
    name: 'heybox_env',
    description:
      '读渲染进程环境：location、asar 版本、BHChat 版本、ELECTRON_ENV、process.env（pkey/token 已打码）。',
    inputSchema: schema({}),
    annotations: READ_ONLY_ANNOTATIONS,
    run: async () => rpc('env', {}),
  },
  {
    name: 'heybox_vuex',
    description:
      '读官方 Vuex。不传参列出已知快照；keys 走 BHChat.mapState；path 按点号深入 store.state。密钥字段会打码。',
    inputSchema: schema({
      keys: { type: 'array', items: { type: 'string' }, description: '例如 ["cur_room_data","room_list"]' },
      path: { type: 'string', description: '例如 cur_room_data.room_id' },
      full: { type: 'boolean', description: 'true 时尝试序列化整个 state（可能很大）' },
      maxDepth: { type: 'number' },
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    run: async (args) => rpc('vuex', args),
  },
  {
    name: 'heybox_webpack_require',
    description:
      '调用 window.__bhchat_require__(id)，列出导出键和函数名。模块 ID 随客户端版本可能变化，请先用 heybox_webpack_search 探测或用 BHChat / __bhchat_resolve_id__。',
    inputSchema: schema({ id: { type: 'string', description: 'webpack 模块 ID' } }, ['id']),
    annotations: MUTATING_ANNOTATIONS,
    run: async (args) => rpc('webpack_require', { id: String(args.id) }),
  },
  {
    name: 'heybox_webpack_search',
    description: '在 webpack 工厂源码和导出名里搜索字符串，返回模块 ID 和片段。',
    inputSchema: schema(
      {
        query: { type: 'string', description: '子串，例如 screen_share 或 SOCKET_SEND_MESSAGE' },
        limit: { type: 'number', description: '最多命中数，默认 20' },
      },
      ['query'],
    ),
    annotations: READ_ONLY_ANNOTATIONS,
    run: async (args) => rpc('webpack_search', { query: args.query, limit: args.limit }),
  },
  {
    name: 'heybox_webpack_ids',
    description: '列出 webpack 工厂 / 缓存里的模块 ID。',
    inputSchema: schema({ limit: { type: 'number', description: '默认 200' } }),
    annotations: READ_ONLY_ANNOTATIONS,
    run: async (args) => rpc('webpack_ids', { limit: args.limit }),
  },
  {
    name: 'heybox_dom',
    description: 'querySelectorAll。mode=summary|html|attrs。',
    inputSchema: schema({
      selector: { type: 'string', description: 'CSS 选择器，默认 body' },
      mode: { type: 'string', enum: ['summary', 'html', 'attrs'], description: 'summary | html | attrs' },
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    run: async (args) => rpc('dom', { selector: args.selector, mode: args.mode }),
  },
  {
    name: 'heybox_console',
    description: '插件挂钩后的最近 console 输出（敏感词已打码）。',
    inputSchema: schema({ limit: { type: 'number', description: '默认 80' } }),
    annotations: READ_ONLY_ANNOTATIONS,
    run: async (args) => rpc('console', { limit: args.limit }),
  },
  {
    name: 'heybox_network',
    description: '插件挂钩后的最近 fetch / XHR（URL 查询串里的 token/pkey 已打码）。',
    inputSchema: schema({ limit: { type: 'number', description: '默认 50' } }),
    annotations: READ_ONLY_ANNOTATIONS,
    run: async (args) => rpc('network', { limit: args.limit }),
  },
  {
    name: 'heybox_plugins',
    description: 'BHChat.listPlugins()，看哪些插件已启用/已加载。',
    inputSchema: schema({}),
    annotations: READ_ONLY_ANNOTATIONS,
    run: async () => rpc('plugins', {}),
  },
  {
    name: 'heybox_storage',
    description: '读 localStorage 键或指定 key。pkey 等密钥只返回 [redacted]。namespace=bhchat 时走 BHChat.storage.get。',
    inputSchema: schema({
      namespace: { type: 'string', enum: ['local', 'bhchat'], description: 'local 或 bhchat' },
      key: { type: 'string' },
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    run: async (args) => rpc('storage', args),
  },
  {
    name: 'heybox_open_devtools',
    description: '请求主进程打开原生 DevTools（F12 同一条 IPC）。',
    inputSchema: schema({}),
    annotations: MUTATING_ANNOTATIONS,
    run: async () => rpc('open_devtools', {}),
  },
  {
    name: 'heybox_paths',
    description: '数据根、exe、cwd、当前 href。用来定位安装目录和握手文件。',
    inputSchema: schema({}),
    annotations: READ_ONLY_ANNOTATIONS,
    run: async () => rpc('paths', {}),
  },
  {
    name: 'heybox_cdp_targets',
    description: '扫描本机常见 remote-debugging-port，列出 CDP 页面。黑盒默认可能没有。',
    inputSchema: schema({}),
    annotations: READ_ONLY_ANNOTATIONS,
    run: async () => ({ targets: await listCdpTargets() }),
  },
  {
    name: 'heybox_cdp_eval',
    description: '若黑盒开了 remote-debugging-port，走 CDP Runtime.evaluate。平时请用 heybox_eval。',
    inputSchema: schema({ expression: { type: 'string' } }, ['expression']),
    annotations: MUTATING_ANNOTATIONS,
    run: async (args) => cdpEvaluate(args.expression),
  },
];

function findTool(name) {
  return TOOLS.find((t) => t.name === name);
}

async function callTool(name, args) {
  const tool = findTool(name);
  if (!tool) return textResult({ ok: false, error: '未知工具：' + name }, true);
  try {
    const result = await tool.run(args || {});
    const failed = result && result.ok === false;
    return textResult(result, failed);
  } catch (err) {
    return textResult({ ok: false, error: err && err.message ? err.message : String(err) }, true);
  }
}

function idIsEmpty(id) {
  return id === undefined || id === null;
}

function negotiateProtocolVersion(requested) {
  const ver = typeof requested === 'string' ? requested.trim() : '';
  if (SUPPORTED_PROTOCOL_VERSIONS.includes(ver)) return ver;
  if (/^\d{4}-\d{2}-\d{2}$/.test(ver) && ver < SUPPORTED_PROTOCOL_VERSIONS[SUPPORTED_PROTOCOL_VERSIONS.length - 1]) {
    return SUPPORTED_PROTOCOL_VERSIONS[SUPPORTED_PROTOCOL_VERSIONS.length - 1];
  }
  return ver ? SUPPORTED_PROTOCOL_VERSIONS[0] : '2024-11-05';
}

export async function handleJsonRpcMessage(msg) {
  if (!msg || typeof msg !== 'object') {
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
  }
  if (msg.method === 'notifications/initialized' || msg.method === 'initialized') return null;
  if (msg.method === 'notifications/cancelled' || msg.method === '$/cancelRequest') return null;
  if (typeof msg.method === 'string' && msg.method.startsWith('notifications/')) return null;

  if (idIsEmpty(msg.id) && !msg.method) return null;

  if (msg.method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: negotiateProtocolVersion(msg.params && msg.params.protocolVersion),
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        instructions: SERVER_INSTRUCTIONS,
      },
    };
  }
  if (msg.method === 'ping') {
    return idIsEmpty(msg.id) ? null : { jsonrpc: '2.0', id: msg.id, result: {} };
  }
  if (msg.method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        tools: TOOLS.map((t) => ({
          name: t.name,
          description: t.description,
          inputSchema: t.inputSchema,
          annotations: t.annotations,
        })),
      },
    };
  }
  if (msg.method === 'tools/call') {
    const name = msg.params && msg.params.name;
    if (!name || typeof name !== 'string') {
      return idIsEmpty(msg.id)
        ? null
        : { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: 'Missing tool name' } };
    }
    const args = (msg.params && msg.params.arguments) || {};
    const result = await callTool(name, args);
    return idIsEmpty(msg.id) ? null : { jsonrpc: '2.0', id: msg.id, result };
  }

  if (idIsEmpty(msg.id)) return null;
  if (msg.method) {
    return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found: ' + msg.method } };
  }
  return { jsonrpc: '2.0', id: msg.id, error: { code: -32600, message: 'Invalid Request' } };
}

export async function dispatchPayload(payload) {
  if (Array.isArray(payload)) {
    if (payload.length === 0) {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
    }
    const responses = [];
    for (const item of payload) {
      const res = await handleJsonRpcMessage(item);
      if (res !== null) responses.push(res);
    }
    return responses.length > 0 ? responses : null;
  }
  return handleJsonRpcMessage(payload);
}

export function encodeFrame(msg, framing) {
  const json = JSON.stringify(msg);
  if (framing === 'content-length') {
    const bytes = Buffer.byteLength(json, 'utf8');
    return 'Content-Length: ' + bytes + '\r\n\r\n' + json;
  }
  return json + '\n';
}

function writeMessage(msg, framing) {
  fs.writeSync(1, encodeFrame(msg, framing));
}

function trimLeadingAsciiSpace(buf) {
  let i = 0;
  while (i < buf.length) {
    const b = buf[i];
    if (b === 0x20 || b === 0x09 || b === 0x0d || b === 0x0a) i += 1;
    else break;
  }
  return i > 0 ? buf.subarray(i) : buf;
}

function startStdio(forcedFraming) {
  let buffer = Buffer.alloc(0);
  let detectedFraming = forcedFraming || 'newline';
  let inFlight = 0;
  let stdinEnded = false;
  process.stderr.write('[heybox-dev-mcp] stdio ready\n');

  function maybeExit() {
    if (stdinEnded && inFlight === 0) process.exit(0);
  }

  function dispatchRaw(bodyText, framingUsed) {
    let parsed;
    try {
      parsed = JSON.parse(bodyText);
    } catch (err) {
      process.stderr.write('[heybox-dev-mcp] bad rpc json: ' + err + '\n');
      writeMessage(
        { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
        forcedFraming || framingUsed || detectedFraming,
      );
      return;
    }
    inFlight += 1;
    dispatchPayload(parsed)
      .then((res) => {
        if (res !== null) writeMessage(res, forcedFraming || framingUsed || detectedFraming);
      })
      .catch((err) => {
        process.stderr.write('[heybox-dev-mcp] dispatch error: ' + err + '\n');
      })
      .finally(() => {
        inFlight -= 1;
        maybeExit();
      });
  }

  process.stdin.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length > 0) {
      buffer = trimLeadingAsciiSpace(buffer);
      if (buffer.length === 0) break;

      const firstByte = buffer[0];
      if (firstByte !== 0x7b && firstByte !== 0x5b) {
        const headerEnd = buffer.indexOf('\r\n\r\n');
        const lfHeaderEnd = headerEnd === -1 ? buffer.indexOf('\n\n') : -1;
        const sepIdx = headerEnd !== -1 ? headerEnd : lfHeaderEnd;
        const sepLen = headerEnd !== -1 ? 4 : 2;
        if (sepIdx !== -1) {
          const header = buffer.subarray(0, sepIdx).toString('utf8');
          const match = /^Content-Length:\s*(\d+)/im.exec(header);
          if (match) {
            const len = Number(match[1]);
            const start = sepIdx + sepLen;
            if (buffer.length < start + len) break;
            const body = buffer.subarray(start, start + len).toString('utf8');
            buffer = buffer.subarray(start + len);
            if (!forcedFraming) detectedFraming = 'content-length';
            dispatchRaw(body, 'content-length');
            continue;
          }
        }
        const nlWait = buffer.indexOf('\n');
        if (nlWait === -1) break;
        buffer = buffer.subarray(nlWait + 1);
        continue;
      }

      const nl = buffer.indexOf('\n');
      if (nl === -1) break;
      const line = buffer.subarray(0, nl).toString('utf8').replace(/\r$/, '').trim();
      buffer = buffer.subarray(nl + 1);
      if (!line) continue;
      if (!forcedFraming) detectedFraming = 'newline';
      dispatchRaw(line, 'newline');
    }
  });
  process.stdin.on('end', () => {
    stdinEnded = true;
    maybeExit();
  });
  process.stdin.resume();
}

function isLoopbackHost(hostHeader) {
  if (!hostHeader) return true;
  const host = String(hostHeader).trim().toLowerCase().replace(/:\d+$/, '');
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
}

function isAllowedOrigin(originHeader) {
  if (!originHeader) return true;
  try {
    const parsed = new URL(originHeader);
    return isLoopbackHost(parsed.hostname);
  } catch {
    return false;
  }
}

function readHttpBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function startStreamableHttp(port) {
  const listenPort = Number(port) > 0 ? Number(port) : DEFAULT_HTTP_MCP_PORT;
  const server = http.createServer(async (req, res) => {
    if (!isLoopbackHost(req.headers.host) || !isAllowedOrigin(req.headers.origin)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Forbidden host or origin' }));
      return;
    }
    const reqPath = String(req.url || '/').split('?')[0];
    if (req.method === 'GET' && (reqPath === '/' || reqPath === '/health')) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, server: SERVER_NAME, version: SERVER_VERSION, transport: 'streamable-http' }));
      return;
    }
    if (reqPath !== '/mcp') {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Use POST /mcp' }));
      return;
    }
    if (req.method === 'DELETE') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8', Allow: 'POST, DELETE' });
      res.end(JSON.stringify({ error: 'Method Not Allowed' }));
      return;
    }
    try {
      const raw = await readHttpBody(req);
      let parsed;
      try {
        parsed = raw ? JSON.parse(raw) : null;
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
        return;
      }
      const reply = await dispatchPayload(parsed);
      if (reply === null) {
        res.writeHead(202);
        res.end();
        return;
      }
      const text = JSON.stringify(reply);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(text),
      });
      res.end(text);
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32603, message: (err && err.message) || 'Internal error' },
        }),
      );
    }
  });
  server.listen(listenPort, '127.0.0.1', () => {
    process.stderr.write('[heybox-dev-mcp] Streamable HTTP listening on http://127.0.0.1:' + listenPort + '/mcp\n');
  });
}

export function formatConfigSnippet(serverPath, format) {
  const target = String(serverPath || fileURLToPath(import.meta.url));
  const kind = String(format || 'standard').toLowerCase();
  if (kind === 'entry') {
    return '"heybox-dev": {\n  "command": "node",\n  "args": [' + JSON.stringify(target) + ']\n}';
  }
  if (kind === 'vscode') {
    return JSON.stringify(
      {
        servers: {
          'heybox-dev': {
            type: 'stdio',
            command: 'node',
            args: [target],
          },
        },
      },
      null,
      2,
    );
  }
  if (kind === 'codex') {
    return '[mcp_servers.heybox-dev]\ncommand = "node"\nargs = [' + JSON.stringify(target) + ']';
  }
  if (kind === 'cli') {
    const quoted = JSON.stringify(target);
    return (
      '# Claude Code\n' +
      'claude mcp add heybox-dev -- node ' +
      quoted +
      '\n\n# Codex\n' +
      'codex mcp add heybox-dev -- node ' +
      quoted
    );
  }
  if (kind === 'http') {
    const quoted = JSON.stringify(target);
    return (
      '# 先启动本地 Streamable HTTP 服务：\n' +
      'node ' +
      quoted +
      ' --http ' +
      DEFAULT_HTTP_MCP_PORT +
      '\n\n# 再在客户端配置 URL：\n' +
      'http://127.0.0.1:' +
      DEFAULT_HTTP_MCP_PORT +
      '/mcp'
    );
  }
  return JSON.stringify(
    {
      mcpServers: {
        'heybox-dev': {
          command: 'node',
          args: [target],
        },
      },
    },
    null,
    2,
  );
}

async function runCheckCli() {
  const hs = readHandshake();
  const live = await health();
  const status = live.ok ? await rpc('status', {}) : null;
  const cdp = await listCdpTargets();
  const out = {
    ok: !!(live.ok && status && status.ok !== false),
    handshake: hs ? { file: hs.file, url: hs.url, port: hs.port, clientVersion: hs.clientVersion } : null,
    bridge: live,
    page: status,
    cdpTargets: cdp,
  };
  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  process.exit(out.ok ? 0 : 1);
}

function printHelp() {
  process.stdout.write(
    [
      'heybox-dev-mcp v' + SERVER_VERSION + ' — BetterHeyboxChat 通用 MCP Server',
      '',
      '用法:',
      '  node mcp-server.mjs                       启动标准 MCP stdio 服务（默认，自动适配换行 JSON 与 Content-Length）',
      '  node mcp-server.mjs --http [port]         启动本地 Streamable HTTP 服务（默认 127.0.0.1:19223/mcp）',
      '  node mcp-server.mjs --check               检测握手文件与黑盒桥接状态',
      '  node mcp-server.mjs --config [format]     输出通用配置：standard | entry | vscode | codex | cli | http',
      '  node mcp-server.mjs --framing <mode>      强制 stdio 帧格式：newline | content-length',
      '',
    ].join('\n'),
  );
}

function isDirectRun() {
  try {
    const self = path.normalize(fileURLToPath(import.meta.url)).toLowerCase();
    const arg = path.normalize(path.resolve(process.argv[1] || '')).toLowerCase();
    return self === arg;
  } catch {
    return true;
  }
}

if (isDirectRun()) {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    printHelp();
    process.exit(0);
  }
  if (argv.includes('--check')) {
    runCheckCli();
  } else if (argv.includes('--config')) {
    const idx = argv.indexOf('--config');
    const fmt = argv[idx + 1] && !argv[idx + 1].startsWith('-') ? argv[idx + 1] : 'standard';
    process.stdout.write(formatConfigSnippet(fileURLToPath(import.meta.url), fmt) + '\n');
    process.exit(0);
  } else if (argv.includes('--http')) {
    const idx = argv.indexOf('--http');
    const portArg = argv[idx + 1] && !argv[idx + 1].startsWith('-') ? Number(argv[idx + 1]) : DEFAULT_HTTP_MCP_PORT;
    startStreamableHttp(portArg);
  } else {
    let forcedFraming = '';
    const framingEq = argv.find((a) => a.startsWith('--framing='));
    if (framingEq) forcedFraming = framingEq.slice('--framing='.length).trim();
    else if (argv.includes('--framing')) {
      const idx = argv.indexOf('--framing');
      forcedFraming = String(argv[idx + 1] || '').trim();
    }
    if (forcedFraming && forcedFraming !== 'newline' && forcedFraming !== 'content-length') {
      process.stderr.write('[heybox-dev-mcp] invalid --framing: ' + forcedFraming + '\n');
      process.exit(2);
    }
    startStdio(forcedFraming);
  }
}
