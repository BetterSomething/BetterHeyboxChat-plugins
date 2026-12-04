#!/usr/bin/env node
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const enginePath = path.join(root, 'perf-tune', 'engine.js');
const indexPath = path.join(root, 'perf-tune', 'index.js');
const manifestPath = path.join(root, 'perf-tune', 'manifest.json');
const registryPath = path.join(root, 'registry.json');

const Engine = require(enginePath);

function createMockElement(tagName, id = '') {
  const el = {
    tagName: String(tagName || 'DIV').toUpperCase(),
    nodeType: 1,
    id,
    attrs: {},
    style: {},
    className: '',
    textContent: '',
    title: '',
    children: [],
    parentNode: null,
    classList: {
      set: new Set(),
      add(c) { this.set.add(c); },
      remove(c) { this.set.delete(c); },
      contains(c) { return this.set.has(c); },
    },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) this.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    querySelectorAll() {
      const list = [];
      const walk = (node) => {
        for (const ch of node.children || []) {
          if (ch.tagName === 'IMG' && !ch.getAttribute('decoding')) list.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return list;
    },
  };
  return el;
}

function createFakeDom(readyState = 'complete') {
  const listeners = new Map();
  const docEl = createMockElement('html');
  const head = createMockElement('head');
  const body = createMockElement('body');
  docEl.appendChild(head);
  docEl.appendChild(body);

  const findById = (node, id) => {
    if (node.id === id) return node;
    for (const ch of node.children || []) {
      const found = findById(ch, id);
      if (found) return found;
    }
    return null;
  };

  const doc = {
    hidden: false,
    readyState,
    documentElement: docEl,
    head,
    body,
    createElement(tag) {
      return createMockElement(tag);
    },
    getElementById(id) {
      return findById(docEl, id);
    },
    querySelectorAll(sel) {
      if (sel === 'img:not([decoding])') return docEl.querySelectorAll();
      return [];
    },
    addEventListener(name, fn) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push(fn);
    },
    removeEventListener(name, fn) {
      const arr = listeners.get(name) || [];
      const idx = arr.indexOf(fn);
      if (idx !== -1) arr.splice(idx, 1);
    },
    emit(name, ev) {
      for (const fn of (listeners.get(name) || []).slice()) fn(ev);
    },
  };
  return doc;
}

function createFakeWin(doc) {
  const listeners = new Map();
  return {
    document: doc,
    addEventListener(name, fn) {
      if (!listeners.has(name)) listeners.set(name, []);
      listeners.get(name).push(fn);
    },
    removeEventListener(name, fn) {
      const arr = listeners.get(name) || [];
      const idx = arr.indexOf(fn);
      if (idx !== -1) arr.splice(idx, 1);
    },
    emit(name, ev) {
      for (const fn of (listeners.get(name) || []).slice()) fn(ev);
    },
    listenerCount(name) {
      return (listeners.get(name) || []).length;
    },
  };
}

function makeFakeTimers() {
  let nextId = 1;
  const tasks = new Map();
  let now = 1000;
  return {
    nowFn: () => now,
    advance(ms) { now += ms; },
    setTimeoutFn(fn, delay) {
      const id = nextId++;
      tasks.set(id, { id, fn, delay: Number(delay) || 0, type: 'timeout' });
      return id;
    },
    clearTimeoutFn(id) {
      tasks.delete(id);
    },
    setIntervalFn(fn, delay) {
      const id = nextId++;
      tasks.set(id, { id, fn, delay: Number(delay) || 0, type: 'interval' });
      return id;
    },
    clearIntervalFn(id) {
      tasks.delete(id);
    },
    async flushDelay(maxDelay = Infinity) {
      const due = Array.from(tasks.values()).filter((t) => t.type === 'timeout' && t.delay <= maxDelay);
      for (const t of due) {
        if (!tasks.has(t.id)) continue;
        tasks.delete(t.id);
        t.fn();
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      }
    },
    pendingCount() {
      return tasks.size;
    },
  };
}

async function testNormalizeSettingsAndMetadata() {
  const def = Engine.normalizeSettings();
  assert.equal(def.mode, 'A');
  assert.equal(def.showBadge, true);
  assert.equal(def.voiceBoost, true);
  assert.equal(def.replacePriorityWorkers, true);

  const custom = Engine.normalizeSettings({ mode: 'C', showBadge: false, bgTrim: false, replacePriorityWorkers: false });
  assert.equal(custom.mode, 'C');
  assert.equal(custom.showBadge, false);
  assert.equal(custom.bgTrim, false);
  assert.equal(custom.replacePriorityWorkers, false);
  assert.equal(custom.cacheGuard, true);

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
  const regEntry = registry.plugins.find((p) => p.id === 'perf-tune');
  assert.ok(regEntry, 'registry.json 应包含 perf-tune');
  assert.equal(manifest.version, '2.0.5');
  assert.equal(regEntry.version, manifest.version);
  assert.equal(regEntry.desc, manifest.desc);

  const indexSrc = fs.readFileSync(indexPath, 'utf8');
  for (const jargon of ['总工作集', 'WorkingSet Trim', 'getLimit()', 'mmsys.cpl', '异步解码', 'hcsd', 'Vue 更新']) {
    assert.ok(!indexSrc.includes(jargon), `index.js 用户文案不应包含术语: ${jargon}`);
    assert.ok(!manifest.desc.includes(jargon), `manifest.json desc 不应包含术语: ${jargon}`);
  }
}

async function testWebpackChunk163AndSharedSources() {
  const fakeCache = {
    cache_limit: { room_data_cache: 999 },
    setLimit(next) { this.cache_limit = Object.assign({}, next); },
    getLimit() { return undefined; },
  };
  const fakeStreamLimit = {
    rtcSdk: { RtcType: 'volc_electron' },
    prepareJoin() { return Promise.resolve(); },
    beforePublishScreen() {},
  };

  function modCache(m) {
    // marker: cache_limit setLimit getLimit
    m.exports = { A: fakeCache };
  }
  function modLimit(m) {
    // marker: VOLC_STREAM_LIMIT_FULL prepareJoin beforePublishScreen
    m.exports = { A: fakeStreamLimit };
  }

  const fakeReq = (id) => {
    const out = { exports: {} };
    fakeReq.m[id](out);
    return out.exports;
  };
  fakeReq.c = {};
  fakeReq.m = { m1: modCache, m2: modLimit };

  const sharedSources = Object.create(null);
  const doc = createFakeDom('complete');
  const win = createFakeWin(doc);
  win.webpackChunkheybox_chat = {
    push(chunk) { chunk[2](fakeReq); },
  };

  const ctrl = Engine.createController({
    win,
    document: doc,
    autoPrewarm: false,
    _moduleSources: sharedSources,
    settings: { mode: 'C' },
  });
  ctrl.start();

  assert.equal(fakeCache.cache_limit.room_data_cache, 40, '应通过 webpackChunkheybox_chat 找到 cache 并应用 C 档上限');
  assert.ok(typeof sharedSources.m1 === 'string' && sharedSources.m1.includes('cache_limit'), '共享 _moduleSources 应缓存模块源码');
  assert.ok(typeof sharedSources.m2 === 'string' && sharedSources.m2.includes('VOLC_STREAM_LIMIT_FULL'), '所有子模块应复用同一份 _moduleSources');
  ctrl.stop();
}

async function testVoiceDeviceCacheAndTwoStagePrewarm() {
  const timers = makeFakeTimers();
  const doc = createFakeDom('loading');
  const win = createFakeWin(doc);
  let logPathCalls = 0;
  let createClientCalls = 0;
  let sdkEnumCalls = 0;

  win.getRtcSdkLogPath = () => {
    logPathCalls += 1;
    return Promise.resolve({ volc: 'D:\\logs\\volc' });
  };

  const fakeRtcApi = {
    engine: null,
    createClient(cfg) {
      createClientCalls += 1;
      if (!this.engine) {
        this.engine = { id: 'native-engine', appId: cfg.app_id };
        rtcManager.devideChangeCallback(false);
      }
      return Promise.resolve();
    },
  };

  const rtcSdk = {
    RtcApi: null,
    RtcType: null,
    isRtcConnected: false,
    setRtcApi(type) {
      this.RtcType = type;
      this.RtcApi = fakeRtcApi;
      return Promise.resolve({ rtcApiChanged: true });
    },
    getAllDevices() {
      sdkEnumCalls += 1;
      return Promise.resolve([[{ deviceId: 'm1', label: 'Mic1' }], [{ deviceId: 's1', label: 'Spk1' }]]);
    },
    setRemoteVoiceDevice() { return Promise.resolve(); },
    setMicDevice() { return Promise.resolve(); },
  };

  let mgrGetCalls = 0;
  const rtcManager = {
    setting_data: {
      micDevices: [{ deviceId: 'm0', label: 'Mic0' }],
      voiceDevices: [{ deviceId: 's0', label: 'Spk0' }],
      curMicId: 'm1',
      curVoiceId: 's1',
    },
    getAllDevices() {
      mgrGetCalls += 1;
      this.setting_data.micDevices = [{ deviceId: 'm1', label: 'Mic1' }];
      this.setting_data.voiceDevices = [{ deviceId: 's1', label: 'Spk1' }];
      return Promise.resolve([this.setting_data.micDevices, this.setting_data.voiceDevices]);
    },
    join() {
      return rtcSdk.setRtcApi('volc_electron')
        .then(() => fakeRtcApi.createClient({ app_id: 'app1' }))
        .then(() => this.getAllDevices())
        .then(() => this.getAllDevices());
    },
    devideChangeCallback() {},
  };

  const voice = Engine.createVoiceOptimizer({
    win,
    rtcSdk,
    rtcManager,
    streamLimit: { rtcSdk, prepareJoin: () => Promise.resolve(), beforePublishScreen: () => {} },
    loadMeta: () => ({ apiType: 'volc_electron', appId: 'app1' }),
    nowFn: timers.nowFn,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  });

  assert.equal(voice.install(), true);
  voice.schedulePrewarm();

  // Stage 1 应在 200ms 运行，且不触发 createClient
  await timers.flushDelay(250);
  assert.equal(logPathCalls, 1, 'Stage 1 应提前获取日志路径');
  assert.equal(rtcSdk.RtcType, 'volc_electron', 'Stage 1 应提前加载 rtcApi');
  assert.equal(createClientCalls, 0, '页面尚未 load 完成前不应调用阻塞性的 createClient');

  // 页面完成 load 且无输入空闲后，Stage 2 才执行 createClient
  doc.readyState = 'complete';
  win.emit('load', {});
  await timers.flushDelay(1500);
  assert.equal(createClientCalls, 1, 'load + 空闲后应预热 createClient');
  assert.equal(mgrGetCalls, 1, '预热时应刷新并写入设备缓存');

  // _join 中再次连续调用 getAllDevices() 应直接命中缓存
  await rtcManager.join({ app_id: 'app1' });
  await rtcManager.getAllDevices();
  assert.equal(mgrGetCalls, 1, 'join 后再调 getAllDevices 应全部命中缓存');
  assert.ok(voice.getStats().deviceEnumCached >= 2);
  assert.equal(sdkEnumCalls, 0);

  voice.uninstall();
  assert.equal(win.listenerCount('pointerdown'), 0, 'uninstall 应清理监听');
}

async function testSchedulerSupportsVisibleFalse() {
  let trims = 0;
  const sched = Engine.createScheduler({
    settings: { mode: 'A', bgTrim: true },
    getWindowState: () => ({ visible: false, minimized: false, ok: true }),
    onTrimWorkingSet: () => { trims += 1; return { ok: true }; },
  });
  const res = await sched.evaluateBgTrim({ visible: false, minimized: false, ok: true });
  assert.equal(res.trimmed, true, 'perf-policy 的 visible:false 应识别为托盘隐藏并允许 trim');
  assert.equal(trims, 1);

  const fg = await sched.evaluateBgTrim({ visible: true, minimized: false, ok: true });
  assert.equal(fg.trimmed, false);
  assert.equal(fg.reason, 'foreground-visible');
}

async function testSchedulerHiddenFalseTrayAndBlurDetection() {
  const doc = createFakeDom('complete');
  doc.hidden = false;
  const win = createFakeWin(doc);
  const timers = makeFakeTimers();
  let winState = { visible: true, minimized: false, focused: true, ok: true };
  let winStateCb = null;
  const electronAPI = {
    onMainWindowState(cb) {
      winStateCb = cb;
    },
  };
  let trims = 0;
  let lightReclaims = 0;
  const bgEvents = [];

  const ctrl = Engine.createController({
    win,
    document: doc,
    electronAPI,
    settings: { mode: 'C', bgTrim: true, renderOpt: true, voiceBoost: false, cacheGuard: false, writeCoalesce: false },
    nowFn: timers.nowFn,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
    setIntervalFn: timers.setIntervalFn,
    clearIntervalFn: timers.clearIntervalFn,
    getWindowState: () => Object.assign({}, winState),
    onBackgroundChange: (bg) => bgEvents.push(bg),
    onLightReclaim: () => { lightReclaims += 1; return { ok: true }; },
    onTrimWorkingSet: () => { trims += 1; return { ok: true }; },
  });

  ctrl.start();
  await Promise.resolve();
  assert.equal(ctrl.scheduler.getStats().bgLoopRunning, false, '前台时不应开启后台循环');

  // 1) 模拟 hide 到托盘，但 Electron/Chromium 保持 document.hidden === false
  winState = { visible: false, minimized: false, focused: false, ok: true };
  winStateCb({}, 'hide');
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(ctrl.scheduler.getStats().bgLoopRunning, true, '收到 hide 且 visible:false 时即使 document.hidden=false 也应开启后台循环');
  assert.equal(doc.documentElement.classList.contains('bhchat-perf-bg'), true, '应给 html 加上 bhchat-perf-bg');
  assert.equal(bgEvents[bgEvents.length - 1], true);
  assert.equal(lightReclaims, 1);
  assert.equal(trims, 0, 'C 档刚隐藏未满 2 分钟不应立即 trim');

  // 2) 模拟隐身获焦（focus 事件到达但 visible 仍为 false）：不应误退出后台模式
  winState = { visible: false, minimized: false, focused: true, ok: true };
  winStateCb({}, 'focus');
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(ctrl.scheduler.getStats().bgLoopRunning, true, 'visible 仍为 false 时 focus 不应停掉后台循环');

  // 3) 推进 2 分钟后模拟周期 tick：应触发 trimWorkingSet
  timers.advance(2 * 60 * 1000 + 1000);
  await ctrl.scheduler.tickNow();
  assert.equal(trims, 1, 'C 档后台满 2 分钟后即使 document.hidden=false 也应执行 trimWorkingSet');

  // 4) 模拟恢复显示（show）
  winState = { visible: true, minimized: false, focused: true, ok: true };
  winStateCb({}, 'show');
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(ctrl.scheduler.getStats().bgLoopRunning, false, 'show 后应停止后台循环');
  assert.equal(doc.documentElement.classList.contains('bhchat-perf-bg'), false, 'show 后应移除 bhchat-perf-bg');
  assert.equal(bgEvents[bgEvents.length - 1], false);

  // 5) 模拟无 onMainWindowState 时通过 blur 延迟探测最小化
  const win2 = createFakeWin(doc);
  const timers2 = makeFakeTimers();
  let state2 = { visible: true, minimized: false, focused: true, ok: true };
  const sched2 = Engine.createScheduler({
    win: win2,
    document: doc,
    settings: { mode: 'B', bgTrim: true },
    nowFn: timers2.nowFn,
    setTimeoutFn: timers2.setTimeoutFn,
    clearTimeoutFn: timers2.clearTimeoutFn,
    setIntervalFn: timers2.setIntervalFn,
    clearIntervalFn: timers2.clearIntervalFn,
    getWindowState: () => Object.assign({}, state2),
  });
  sched2.install();
  await Promise.resolve();
  state2 = { visible: true, minimized: true, focused: false, ok: true };
  win2.emit('blur');
  await timers2.flushDelay(400);
  assert.equal(sched2.getStats().bgLoopRunning, true, 'blur 后延迟探测到 minimized:true 也应进入后台循环');
  sched2.uninstall();
  ctrl.stop();
}

async function testIndexAsyncStorageHydrationAndBadge() {
  const doc = createFakeDom('complete');
  const indicator = createMockElement('div', 'bhchat-indicator');
  indicator.style.display = '';
  doc.body.appendChild(indicator);

  const win = createFakeWin(doc);
  let readyCb = null;
  let registeredPanel = null;
  const setConfigCalls = [];
  const stored = {
    settings: { mode: 'C', voiceBoost: true, cacheGuard: true, writeCoalesce: true, renderOpt: true, bgTrim: true, showBadge: true },
    voiceMeta: { apiType: 'volc_electron', appId: '6566ac08b5d7e6016db47681' },
  };

  win.window = win;
  win.document = doc;
  win.setInterval = () => 999;
  win.clearInterval = () => {};
  win.setTimeout = setTimeout;
  win.clearTimeout = clearTimeout;
  win.BhchatPerfTuneEngine = Engine;
  win.BHChat = {
    onReady(cb) { readyCb = cb; },
    on() {},
    isPluginEnabled: () => true,
    injectCSS(css, id) {
      const s = createMockElement('style');
      s.setAttribute('data-bhchat-plugin', id || '');
      s.textContent = css;
      doc.head.appendChild(s);
      return s;
    },
    registerPanel(panel) { registeredPanel = panel; },
    indicator: { isVisible: () => indicator.style.display !== 'none' },
    storage: {
      ns() {
        return {
          get(k) {
            return Promise.resolve().then(() => (stored[k] ? Object.assign({}, stored[k]) : null));
          },
          set(k, v) {
            stored[k] = Object.assign({}, v);
            return Promise.resolve();
          },
        };
      },
    },
    perf: {
      setConfig(cfg) { setConfigCalls.push(cfg); return Promise.resolve({ needsRestart: false }); },
      getStatus() { return Promise.resolve({ config: { mode: 'C' }, needsRestart: false, lastTrim: null }); },
      getMemory() {
        return Promise.resolve({
          ok: true,
          workingSetKb: 163840,
          processes: 4,
          cpuPercent: 1.5,
          breakdown: { browserKb: 40960, rendererKb: 81920, gpuKb: 30720, utilityKb: 10240, otherKb: 0 },
        });
      },
      getWindowState() { return Promise.resolve({ visible: true, minimized: false, ok: true }); },
      lightReclaim() { return Promise.resolve({ ok: true }); },
      trimWorkingSet() { return Promise.resolve({ ok: true }); },
    },
  };

  const sandbox = vm.createContext({
    window: win,
    document: doc,
    console,
    setTimeout,
    clearTimeout,
    setInterval: win.setInterval,
    clearInterval: win.clearInterval,
    Promise,
    Object,
    Array,
    String,
    Number,
    Boolean,
    Math,
    Date,
    JSON,
  });
  vm.runInContext(fs.readFileSync(indexPath, 'utf8'), sandbox);

  assert.ok(typeof readyCb === 'function', 'index.js 应通过 BHChat.onReady 注册启动回调');
  readyCb();
  await win.BHChat.perfTune.whenReady();
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(win.BHChat.perfTune.getSettings().mode, 'C', '异步存储的 C 档设置应正确回填，不能重置为 A');
  assert.ok(
    setConfigCalls.some((c) => c.mode === 'C') && !setConfigCalls.some((c) => c.mode === 'A'),
    '不应把默认 A 档写覆盖掉已保存的 C 档',
  );

  // 验证面板 render(h) 确实选中 C 档且普通人话文案清晰
  assert.ok(registeredPanel, '应注册设置面板');
  const fakeVm = { renderTick: 0 };
  registeredPanel.component.mounted.call(fakeVm);
  await new Promise((r) => setTimeout(r, 10));

  const h = (tag, data, children) => ({ tag, data: data || {}, children });
  const vnode = registeredPanel.component.render.call(fakeVm, h);
  const findVNodes = (node, pred, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (pred(node)) out.push(node);
    if (Array.isArray(node.children)) {
      for (const ch of node.children) findVNodes(ch, pred, out);
    }
    return out;
  };
  const modeButtons = findVNodes(vnode, (n) => n.tag === 'button' && n.data.attrs && n.data.attrs['data-mode']);
  const activeModes = modeButtons.filter((b) => String(b.data.class || '').includes('is-active')).map((b) => b.data.attrs['data-mode']);
  assert.deepEqual(activeModes, ['C'], '打开设置页面时应显示已保存的 C 档为激活状态');

  // 验证右下角内存小标
  const badge = doc.getElementById('bhchat-perf-mem');
  assert.ok(badge, '应挂载右下角 #bhchat-perf-mem 资源占用标签');
  assert.equal(badge.style.bottom, '20px', '#bhchat-indicator 显示时小标应在 20px 处避让');
  assert.ok(badge.textContent.includes('160MB') && badge.textContent.includes('1.5%'), `小标内容异常: ${badge.textContent}`);

  // 隐藏 #bhchat-indicator 并刷新设置开关
  indicator.style.display = 'none';
  win.BHChat.perfTune.setSettings({ mode: 'C' });
  assert.equal(badge.style.bottom, '5px', '#bhchat-indicator 隐藏时小标应回落到 5px');

  // 关闭右下角显示开关应移除小标，再开启恢复
  win.BHChat.perfTune.setSettings({ showBadge: false });
  assert.equal(doc.getElementById('bhchat-perf-mem'), null, '关闭 showBadge 时应移除小标');
  win.BHChat.perfTune.setSettings({ showBadge: true });
  assert.ok(doc.getElementById('bhchat-perf-mem'), '重新开启 showBadge 时应恢复小标');

  registeredPanel.component.beforeDestroy.call(fakeVm);
  win.BHChat.perfTune.stop();
  assert.equal(doc.getElementById('bhchat-perf-mem'), null, 'stop() 后应清理小标');
}

async function testCacheWriteCoalesceAndRenderOpt() {
  const deleted = [];
  const cache = {
    cache_limit: { room_data_cache: 120 },
    cached_keys: { room_data_cache: [1, 2, 3, 4] },
    setLimit(next) { this.cache_limit = Object.assign({}, next); },
    getLimit() { return undefined; },
    getCache() {
      return [
        { id: 'room1' },
        { id: 'roomActive' },
        { id: 'room2' },
        { id: 'room3' },
      ];
    },
    delCache(key, id) { deleted.push([key, id]); },
  };
  const doc = createFakeDom('complete');
  const img = doc.createElement('img');
  doc.body.appendChild(img);
  const win = createFakeWin(doc);
  const timers = makeFakeTimers();

  const patcher = Engine.createCachePatcher({
    win,
    cache,
    store: { getters: { cur_channel_data: { room_id: 'roomActive' } } },
    settings: { mode: 'C' },
  });
  patcher.applyLimits({ mode: 'C' });
  cache.cache_limit.room_data_cache = 2;
  assert.equal(patcher.install(), true);
  assert.equal(cache.getLimit('room_data_cache'), 40);
  cache.cache_limit.room_data_cache = 2;
  const pruneRes = await patcher.pruneNow({ force: true });
  assert.equal(pruneRes.pruned, 2);
  assert.ok(!deleted.some((d) => d[1] === 'roomActive'), '清理缓存时不应删除当前所在房间');
  patcher.uninstall();

  const writes = [];
  const electronAPI = {
    setData(k, v) {
      writes.push([k, v]);
      return Promise.resolve('ok');
    },
  };
  const coalescer = Engine.createWriteCoalescer({
    win,
    electronAPI,
    coalesceMs: 150,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  });
  coalescer.install();
  const p1 = electronAPI.setData('hcsd', '{"a":1}');
  const p2 = electronAPI.setData('hcsd', '{"a":2}');
  await timers.flushDelay(200);
  await Promise.all([p1, p2]);
  assert.equal(writes.length, 1, '连续改动 hcsd 应合并为一次写盘');
  assert.equal(writes[0][1], '{"a":2}');
  await electronAPI.setData('hcsd', '{"a":2}');
  assert.equal(writes.length, 1, '相同内容重复写盘应被去重');
  coalescer.uninstall();

  let duckCalls = 0;
  let volRenderCalls = 0;
  const mgr = {
    checkSystemAudioAttenuation() { duckCalls += 1; },
    volumeIndicatorCallback() { volRenderCalls += 1; },
  };
  const renderOpt = Engine.createRenderOptimizer({
    win,
    document: doc,
    rtcManager: mgr,
    nowFn: timers.nowFn,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  });
  renderOpt.install();
  assert.equal(img.getAttribute('decoding'), null, '初始化时应延迟扫描图片，不阻塞启动');
  await timers.flushDelay(300);
  assert.equal(img.getAttribute('decoding'), 'async', '延迟任务执行后应标记图片异步解码');

  doc.hidden = true;
  mgr.volumeIndicatorCallback([{ uid: 'u1', level: 80 }]);
  assert.equal(volRenderCalls, 0, '后台隐藏时应跳过音量条渲染更新');
  assert.equal(duckCalls, 1, '后台时仍应保留系统闪避判定');

  // 前台音量死区：静默 0 -> 0 及小幅波动在 1000ms 内应跳过多余 Vue 更新
  doc.hidden = false;
  renderOpt.setBackground(false);
  mgr.volumeIndicatorCallback([{ uid: 'u1', level: 0 }]);
  const afterZero = volRenderCalls;
  timers.advance(300);
  mgr.volumeIndicatorCallback([{ uid: 'u1', level: 0 }]);
  timers.advance(1500);
  mgr.volumeIndicatorCallback([{ uid: 'u1', level: 0 }]);
  assert.equal(volRenderCalls, afterZero, '前台持续静音 0 -> 0 不应重复触发音量条更新');

  mgr.volumeIndicatorCallback([{ uid: 'u1', level: 20 }]);
  const afterSpeak = volRenderCalls;
  assert.equal(afterSpeak, afterZero + 1, '开始说话应立即更新');
  timers.advance(300);
  mgr.volumeIndicatorCallback([{ uid: 'u1', level: 21 }]);
  assert.equal(volRenderCalls, afterSpeak, '300ms 周期内小幅波动 (<=2) 应被前台死区跳过');
  timers.advance(1050);
  mgr.volumeIndicatorCallback([{ uid: 'u1', level: 21 }]);
  assert.equal(volRenderCalls, afterSpeak + 1, '超过 1000ms 活跃说话窗口应刷新一次');

  renderOpt.uninstall();
}

async function testDeviceChange164NativeSyncAndLegacyFallback() {
  // 1) 1.64.0+：保留原生 350ms 防抖与 _runDeviceChangeSync（含 _preferredVoice 自动回切），并能在防抖触发时清缓存重扫
  const timers = makeFakeTimers();
  const doc = createFakeDom('complete');
  const win = createFakeWin(doc);
  let sdkEnumCalls = 0;
  let currentVoiceList = [{ deviceId: 'spk', label: 'Speaker' }];
  let currentMicList = [{ deviceId: 'mic1', label: 'Mic1' }];
  const voiceSwitchCalls = [];
  const micSwitchCalls = [];

  const rtcSdk = {
    RtcType: 'volc_electron',
    isRtcConnected: false,
    isTestTrackInited: false,
    getAllDevices() {
      sdkEnumCalls += 1;
      return Promise.resolve([currentMicList.map((d) => ({ ...d })), currentVoiceList.map((d) => ({ ...d }))]);
    },
    setRemoteVoiceDevice() { return Promise.resolve(); },
    setMicDevice() { return Promise.resolve(); },
  };

  let mgrGetCalls = 0;
  let runSyncCalls = 0;
  const eventBus = { _events: {} };

  const rtcManager = {
    _preferredMic: { id: 'mic1', name: 'Mic1' },
    _preferredVoice: { id: 'headset', name: 'Headset' },
    _deviceChangeTimer: null,
    _firstInitAllDevice: true,
    setting_data: {
      micDevices: [],
      voiceDevices: [],
      curMicId: 'mic1',
      curVoiceId: 'spk',
    },
    async getAllDevices(cb) {
      mgrGetCalls += 1;
      const [mics, voices] = await rtcSdk.getAllDevices();
      const prevMicId = this.setting_data.curMicId;
      const prevVoiceId = this.setting_data.curVoiceId;
      const nextVoice = voices.find((d) => d.deviceId === this._preferredVoice.id) || voices[0];
      const nextMic = mics.find((d) => d.deviceId === this._preferredMic.id) || mics[0];
      this.setting_data.micDevices = mics;
      this.setting_data.voiceDevices = voices;
      this.setting_data.curMicId = nextMic ? nextMic.deviceId : '';
      this.setting_data.curVoiceId = nextVoice ? nextVoice.deviceId : '';
      if (cb) {
        await cb({
          prevMicId,
          prevVoiceId,
          nextMicId: this.setting_data.curMicId,
          nextVoiceId: this.setting_data.curVoiceId,
          micDevices: mics,
          voiceDevices: voices,
        });
      }
      return [mics, voices];
    },
    changeVoiceDevice(id, opts) {
      voiceSwitchCalls.push({ id, opts });
      return Promise.resolve(true);
    },
    changeMicDevice(id, opts) {
      micSwitchCalls.push({ id, opts });
      return Promise.resolve(true);
    },
    devideChangeCallback(e) {
      if (e === false) {
        this._firstInitAllDevice = false;
        this.getAllDevices(null, false);
        return;
      }
      if (this._deviceChangeTimer) timers.clearTimeoutFn(this._deviceChangeTimer);
      this._deviceChangeTimer = timers.setTimeoutFn(() => {
        this._deviceChangeTimer = null;
        this._runDeviceChangeSync();
      }, 350);
    },
    _runDeviceChangeSync() {
      runSyncCalls += 1;
      return this.getAllDevices(async ({ prevMicId, prevVoiceId, nextMicId, nextVoiceId, micDevices, voiceDevices }) => {
        const connected = Boolean(rtcSdk.isRtcConnected || rtcSdk.isTestTrackInited);
        if (voiceDevices.length > 0 && nextVoiceId && (connected || nextVoiceId !== prevVoiceId)) {
          await this.changeVoiceDevice(nextVoiceId, { isAutoSync: true });
        }
        if (micDevices.length > 0 && nextMicId && (connected || nextMicId !== prevMicId)) {
          await this.changeMicDevice(nextMicId, { isAutoSync: true });
        }
      }, true);
    },
  };
  eventBus._events['rtc-cb:devideChangeCallback'] = rtcManager.devideChangeCallback.bind(rtcManager);
  const origDevChange = rtcManager.devideChangeCallback;
  const origRunSync = rtcManager._runDeviceChangeSync;

  const voice = Engine.createVoiceOptimizer({
    win,
    rtcSdk,
    rtcManager,
    eventBus,
    streamLimit: { rtcSdk, prepareJoin: () => Promise.resolve(), beforePublishScreen: () => {} },
    nowFn: timers.nowFn,
    setTimeoutFn: timers.setTimeoutFn,
    clearTimeoutFn: timers.clearTimeoutFn,
  });
  assert.equal(voice.install(), true);

  // 先预热缓存一次
  await rtcManager.getAllDevices(null, false);
  assert.equal(mgrGetCalls, 1);
  assert.equal(sdkEnumCalls, 1);

  // 突发 3 次热插拔（模拟插入偏好耳机）：防抖期内不应立刻清缓存或重复扫设备
  currentVoiceList = [
    { deviceId: 'spk', label: 'Speaker' },
    { deviceId: 'headset', label: 'Headset' },
  ];
  rtcManager.devideChangeCallback();
  eventBus._events['rtc-cb:devideChangeCallback']();
  rtcManager.devideChangeCallback();
  assert.equal(runSyncCalls, 0, '防抖期满前不应触发 _runDeviceChangeSync');
  assert.equal(sdkEnumCalls, 1, '突发热插拔在防抖期内不应反复枚举 SDK');

  // 350ms 后只执行 1 次真实枚举，并按 1.64.0 偏好记忆带 { isAutoSync: true } 切回 headset
  await timers.flushDelay(400);
  assert.equal(runSyncCalls, 1, '350ms 后应合并执行 1 次 _runDeviceChangeSync');
  assert.equal(sdkEnumCalls, 2, '防抖后应穿透缓存重新枚举一次最新设备');
  assert.deepEqual(voiceSwitchCalls, [{ id: 'headset', opts: { isAutoSync: true } }]);
  assert.deepEqual(micSwitchCalls, [], '未变化的麦克风在空闲期不应被多余重设');

  // 验证 e === false 仍会立即清缓存重拉
  rtcManager.devideChangeCallback(false);
  await Promise.resolve();
  assert.equal(sdkEnumCalls, 3, 'e === false 时应立即绕过缓存刷新设备');

  voice.uninstall();
  assert.equal(rtcManager.devideChangeCallback, origDevChange, 'uninstall 应还原 devideChangeCallback');
  assert.equal(rtcManager._runDeviceChangeSync, origRunSync, 'uninstall 应还原 _runDeviceChangeSync');

  // 2) < 1.64.0 旧版兼容路径：无 _runDeviceChangeSync 时继续拦截无意义重置
  let legacySwitchVoice = 0;
  let legacySwitchMic = 0;
  const legacyMgr = {
    setting_data: {
      micDevices: [{ deviceId: 'm1', label: 'Mic1' }],
      voiceDevices: [{ deviceId: 'v1', label: 'Spk1' }],
      curMicId: 'm1',
      curVoiceId: 'v1',
    },
    getAllDevices() {
      return Promise.resolve([this.setting_data.micDevices, this.setting_data.voiceDevices]);
    },
    changeVoiceDevice() { legacySwitchVoice += 1; return Promise.resolve(); },
    changeMicDevice() { legacySwitchMic += 1; return Promise.resolve(); },
    devideChangeCallback() {},
  };
  const legacyVoice = Engine.createVoiceOptimizer({
    win,
    rtcSdk: { RtcType: 'volc_electron', getAllDevices: () => Promise.resolve([legacyMgr.setting_data.micDevices, legacyMgr.setting_data.voiceDevices]) },
    rtcManager: legacyMgr,
    streamLimit: { rtcSdk: {}, prepareJoin: () => Promise.resolve(), beforePublishScreen: () => {} },
  });
  assert.equal(legacyVoice.install(), true);
  await legacyMgr.devideChangeCallback();
  assert.equal(legacySwitchVoice, 0, '旧版当前设备仍在列表中时应跳过重设');
  assert.equal(legacySwitchMic, 0, '旧版当前麦克风仍在列表中时应跳过重设');
  assert.equal(legacyVoice.getStats().spuriousDeviceResetSkipped, 2);
  legacyVoice.uninstall();
}

async function testScreenShareHookTriggersPriorityBoost() {
  const doc = createFakeDom('complete');
  const win = createFakeWin(doc);
  let origCalled = 0;
  let boostCalls = 0;

  const streamLimit = {
    prepareJoin: () => Promise.resolve(),
    beforePublishScreen(arg) {
      origCalled += 1;
      return 'orig-' + String(arg);
    },
  };

  const ctrl = Engine.createController({
    win,
    document: doc,
    streamLimit,
    autoPrewarm: false,
    settings: { mode: 'A', voiceBoost: false, cacheGuard: false, writeCoalesce: false, renderOpt: false, bgTrim: false, replacePriorityWorkers: true },
    onScreenShareStart: () => { boostCalls += 1; },
  });

  ctrl.start();
  const ret = streamLimit.beforePublishScreen('screen1');
  assert.equal(ret, 'orig-screen1', 'beforePublishScreen 原返回值应保持不变');
  assert.equal(origCalled, 1);
  assert.equal(boostCalls, 1, '开启屏幕共享时应触发采集线程提优回调');
  assert.equal(ctrl.getDiagnostics().screenShare.screenShareBoosts, 1);

  ctrl.updateSettings({ replacePriorityWorkers: false });
  streamLimit.beforePublishScreen('screen2');
  assert.equal(origCalled, 2);
  assert.equal(boostCalls, 1, '关闭 replacePriorityWorkers 后应卸载屏幕共享 Hook');
  ctrl.stop();
}

const tests = [
  ['normalize-and-copy', testNormalizeSettingsAndMetadata],
  ['webpack-163-and-module-sources', testWebpackChunk163AndSharedSources],
  ['voice-cache-and-two-stage-prewarm', testVoiceDeviceCacheAndTwoStagePrewarm],
  ['device-change-164-native-and-legacy', testDeviceChange164NativeSyncAndLegacyFallback],
  ['scheduler-visible-false', testSchedulerSupportsVisibleFalse],
  ['scheduler-hidden-false-tray-and-blur', testSchedulerHiddenFalseTrayAndBlurDetection],
  ['index-async-storage-and-badge', testIndexAsyncStorageHydrationAndBadge],
  ['cache-write-and-render-opt', testCacheWriteCoalesceAndRenderOpt],
  ['screen-share-hook-priority-boost', testScreenShareHookTriggersPriorityBoost],
];

let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`ok  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`fail ${name}:`, err);
  }
}

if (failed > 0) process.exitCode = 1;
else console.log('perf-tune tests passed');
