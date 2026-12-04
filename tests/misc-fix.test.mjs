import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const PLUGIN_FILE = path.resolve('misc-fix/index.js');
const RND16_KEY = Buffer.from('HFFSTsqmvG3uGxPNXDQW+1VARfqgG4nT6LS1PX7F8NQ=', 'base64');
const RND16_AAD = Buffer.from('heybox-rnd:v16', 'utf8');

function createHarness() {
  const readyCallbacks = [];
  const xhrCalls = [];
  const fetchCalls = [];

  function FakeXHR() {}
  FakeXHR.prototype.open = function (method, url) {
    xhrCalls.push({ method, url });
  };
  FakeXHR.prototype.send = function () {};
  FakeXHR.prototype.addEventListener = function () {};

  const fakeWindow = {
    XMLHttpRequest: FakeXHR,
    fetch: async function (input, init) {
      fetchCalls.push({ input, init });
      return { ok: true };
    },
    BHChat: {
      onReady(fn) {
        readyCallbacks.push(fn);
      },
      registerPlugin() {},
      registerPanel() {},
      storage: {
        ns() {
          return {
            get: async () => null,
            set: async () => {},
          };
        },
      },
    },
  };

  const sandbox = {
    window: fakeWindow,
    document: {
      documentElement: { classList: { add() {}, remove() {} } },
      getElementById: () => null,
    },
    XMLHttpRequest: FakeXHR,
    URL,
    Buffer,
    require: (id) => {
      if (id === 'crypto') return crypto;
      throw new Error('Unexpected require: ' + id);
    },
    console: { log() {}, warn() {}, error() {} },
    setInterval: () => 0,
    clearInterval: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
  };

  const code = fs.readFileSync(PLUGIN_FILE, 'utf8');
  vm.runInNewContext(code, sandbox, { filename: 'misc-fix/index.js' });
  return { fakeWindow, readyCallbacks, xhrCalls, fetchCalls };
}

function decodeRnd16(rndValue) {
  assert.match(rndValue, /^16:[A-Za-z0-9_-]+$/);
  const raw = Buffer.from(rndValue.slice(3), 'base64url');
  assert.ok(raw.length > 28);
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(raw.length - 16);
  const enc = raw.subarray(12, raw.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', RND16_KEY, iv);
  decipher.setAAD(RND16_AAD);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  return JSON.parse(plain);
}

test('misc-fix appends valid RND16 _rnd for all xiaoheihe.cn XHR & fetch requests', async () => {
  const { fakeWindow, readyCallbacks, xhrCalls, fetchCalls } = createHarness();
  assert.equal(readyCallbacks.length, 1);
  readyCallbacks[0]();
  await new Promise((r) => setTimeout(r, 10));

  const nonce = 'BD8BCBFDF5708A2C5D3587C1F5D2FF92';
  const time = '1796388629';

  const xhr = new fakeWindow.XMLHttpRequest();
  xhr.open('POST', `https://api.xiaoheihe.cn/bbs/app/comment/create?nonce=${nonce}&_time=${time}`);
  xhr.open('POST', `https://chat.xiaoheihe.cn/chatroom/v2/msg/user?nonce=${nonce}&_time=${time}`);
  xhr.open('GET', `https://api.xiaoheihe.cn/bbs/app/link/tree/?nonce=${nonce}&_time=${time}`);
  xhr.open('GET', `https://www.bungie.net/Platform/Test/?nonce=${nonce}&_time=${time}`);
  xhr.open('GET', 'https://api.xiaoheihe.cn/static/config.json');
  xhr.open('POST', `https://api.xiaoheihe.cn/bbs/app/comment/create?nonce=${nonce}&_time=${time}&_rnd=16:already`);

  assert.equal(xhrCalls.length, 6);

  const u0 = new URL(xhrCalls[0].url);
  assert.deepEqual(decodeRnd16(u0.searchParams.get('_rnd')), [time, nonce, '/bbs/app/comment/create/']);

  const u1 = new URL(xhrCalls[1].url);
  assert.deepEqual(decodeRnd16(u1.searchParams.get('_rnd')), [time, nonce, '/chatroom/v2/msg/user/']);

  const u2 = new URL(xhrCalls[2].url);
  assert.deepEqual(decodeRnd16(u2.searchParams.get('_rnd')), [time, nonce, '/bbs/app/link/tree/']);

  // Non-xiaoheihe domain untouched
  assert.equal(new URL(xhrCalls[3].url).searchParams.get('_rnd'), null);
  // Missing nonce/_time untouched
  assert.equal(new URL(xhrCalls[4].url).searchParams.get('_rnd'), null);
  // Existing _rnd untouched
  assert.equal(new URL(xhrCalls[5].url).searchParams.get('_rnd'), '16:already');

  // fetch path
  await fakeWindow.fetch(`https://api.xiaoheihe.cn/bbs/app/comment/support?nonce=${nonce}&_time=${time}`);
  assert.equal(fetchCalls.length, 1);
  const uf = new URL(fetchCalls[0].input);
  assert.deepEqual(decodeRnd16(uf.searchParams.get('_rnd')), [time, nonce, '/bbs/app/comment/support/']);

  assert.equal(fakeWindow.BHChat.miscFix.getCommentStatus(), '已补上 RND16 签名: /bbs/app/comment/support');
});
