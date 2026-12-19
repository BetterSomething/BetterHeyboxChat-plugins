/**
 * BetterHeyboxChat 插件：性能优化 (perf-tune v2.1.0)
 * 专注真实体验优化：进房加速、缓存清理、减少设置频繁写盘、长聊天防卡顿、后台省电与省内存。
 */
(function () {
  'use strict';

  var PLUGIN_ID = 'perf-tune';
  var FOREGROUND_MEM_POLL_MS = 2000;
  var STYLE_ID = 'perf-tune-panel-css';
  var MEM_BADGE_ID = 'bhchat-perf-mem';

  var MODE_OPTIONS = [
    {
      value: 'A',
      title: 'A 稳妥（默认）',
      desc: '仅缩小到系统托盘后才省内存（最多每 30 分钟一次），房间和聊天记录保留较多，最不易误伤',
    },
    {
      value: 'B',
      title: 'B 均衡',
      desc: '最小化或缩小到托盘满 5 分钟就开始省内存，房间与聊天缓存适中，兼顾流畅与省内存',
    },
    {
      value: 'C',
      title: 'C 强力省内存',
      desc: '离开窗口满 2 分钟就开始省内存，聊天记录与本地缓存更精简，适合内存吃紧的电脑',
    },
  ];

  var SWITCH_ITEMS = [
    {
      key: 'voiceBoost',
      title: '进房加速',
      desc: '软件空闲时提前准备好语音组件，记住声音设备列表，进房少等几秒',
    },
    {
      key: 'cacheGuard',
      title: '限制聊天和房间缓存',
      desc: '只保留最近看过的房间和消息记录，防止越用越占内存（不会清理当前所在房间）',
    },
    {
      key: 'writeCoalesce',
      title: '减少频繁保存设置导致的卡顿',
      desc: '短时间内连续改动设置时合并成一次写入硬盘，内容没变就不重复写入',
    },
    {
      key: 'renderOpt',
      title: '后台省电与语音列表防卡',
      desc: '窗口切到后台时暂停界面动画，并合并过于频繁的音量条刷新',
    },
    {
      key: 'bgTrim',
      title: '后台自动省内存',
      desc: '正在看界面时不打扰；只有退到后台闲下来后，才顺手清理闲置内存',
    },
    {
      key: 'domTrim',
      title: '长聊天防卡顿',
      desc: '挂机很久或消息刷屏时自动精简早期界面记录，切频道和滚动更跟手（上翻看历史时不打扰）',
    },
    {
      key: 'ecoQos',
      title: '后台省电模式',
      desc: '最小化或缩小到托盘时降低后台耗电与风扇声，切回窗口后立刻恢复全速',
    },
    {
      key: 'showBadge',
      title: '右下角显示资源占用',
      desc: '在窗口右下角显示当前、最高、最低内存占用和 CPU 占用',
    },
    {
      key: 'replacePriorityWorkers',
      title: '精简官方后台优先级检测（省约 170MB 内存）',
      desc: '拦截官方常驻轮询脚本，改为在软件启动和开始屏幕共享时按需设置一次（调整后需重启生效）',
    },
  ];

  var controller = null;
  var running = false;
  var starting = false;
  var hydrated = false;
  var startSeq = 0;
  var hydratePromise = null;
  var pendingSettingsPatch = null;
  var cachedVoiceMeta = null;
  var panelRegistered = false;
  var styleEl = null;
  var foregroundPollTimer = null;
  var visCleanup = null;
  var enabledListenerBound = false;
  var isBackground = false;

  var memCurrentMb = 0;
  var memMaxMb = 0;
  var memMinMb = 0;
  var lastBadgeDisplay = null;
  var lastBadgeBottom = null;
  var lastBadgeText = null;
  var lastBadgeTitle = null;

  var uiState = {
    tick: 0,
    busy: false,
    actionHint: '',
    settings: {
      mode: 'A',
      voiceBoost: true,
      cacheGuard: true,
      writeCoalesce: true,
      renderOpt: true,
      bgTrim: true,
      domTrim: true,
      ecoQos: true,
      showBadge: true,
      replacePriorityWorkers: true,
    },
    memory: {
      ok: false,
      workingSetKb: 0,
      processes: 0,
      cpuPercent: 0,
      breakdown: { browserKb: 0, rendererKb: 0, gpuKb: 0, utilityKb: 0, otherKb: 0 },
    },
    runtime: {
      needsRestart: false,
      lastTrim: null,
      priorityReplacement: null,
    },
    diagnostics: null,
  };
  var uiSubscribers = [];

  function notifyUI() {
    uiState.tick += 1;
    var list = uiSubscribers.slice();
    for (var i = 0; i < list.length; i += 1) {
      try {
        list[i]();
      } catch (err) {}
    }
  }

  function getStoreNs() {
    try {
      return window.BHChat && window.BHChat.storage && typeof window.BHChat.storage.ns === 'function'
        ? window.BHChat.storage.ns(PLUGIN_ID)
        : null;
    } catch (err) {
      return null;
    }
  }

  function loadStoredJsonAsync(key) {
    var ns = getStoreNs();
    if (!ns || typeof ns.get !== 'function') return Promise.resolve(null);
    try {
      return Promise.resolve(ns.get(key)).then(
        function (val) {
          if (val && typeof val === 'object') return val;
          if (typeof val === 'string' && val) {
            try {
              return JSON.parse(val);
            } catch (err) {
              return null;
            }
          }
          return null;
        },
        function () {
          return null;
        },
      );
    } catch (err) {
      return Promise.resolve(null);
    }
  }

  function saveStoredJsonAsync(key, val) {
    var ns = getStoreNs();
    if (!ns || typeof ns.set !== 'function') return Promise.resolve();
    try {
      return Promise.resolve(ns.set(key, val)).catch(function () {});
    } catch (err) {
      return Promise.resolve();
    }
  }

  function readEngineCode() {
    var apis = [
      window.bhchatPreload && window.bhchatPreload.plugins,
      window.BHChat && window.BHChat.plugins,
    ];
    for (var i = 0; i < apis.length; i += 1) {
      var api = apis[i];
      if (!api || typeof api.readUserFile !== 'function') continue;
      try {
        var content = api.readUserFile(PLUGIN_ID, 'engine.js');
        if (content && typeof content === 'string') return content;
      } catch (err) {}
    }

    if (typeof window.nodeRequire === 'function') {
      try {
        var fs = window.nodeRequire('fs');
        var path = window.nodeRequire('path');
        var dataRoot =
          window.bhchatPreload &&
          window.bhchatPreload.plugins &&
          typeof window.bhchatPreload.plugins.dataRoot === 'function'
            ? window.bhchatPreload.plugins.dataRoot()
            : '';
        if (dataRoot) {
          var p = path.join(dataRoot, 'plugins', PLUGIN_ID, 'engine.js');
          if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8');
        }
      } catch (err) {}
    }
    return '';
  }

  function loadEngine() {
    if (window.BhchatPerfTuneEngine) return window.BhchatPerfTuneEngine;
    var code = readEngineCode();
    if (!code) return null;

    if (typeof document !== 'undefined' && document.head && typeof document.createElement === 'function') {
      try {
        var script = document.createElement('script');
        script.setAttribute('data-bhchat-plugin', PLUGIN_ID + '-engine');
        script.text = code;
        document.head.appendChild(script);
        if (window.BhchatPerfTuneEngine) return window.BhchatPerfTuneEngine;
      } catch (err) {}
    }

    try {
      var fakeModule = { exports: {} };
      var runner = new Function('window', 'module', 'exports', code + '\n;return window.BhchatPerfTuneEngine || module.exports;');
      var exported = runner(window, fakeModule, fakeModule.exports);
      if (exported) {
        window.BhchatPerfTuneEngine = exported;
        return exported;
      }
    } catch (err) {
      console.error('[perf-tune] loadEngine fallback failed:', err);
    }
    return null;
  }

  function injectPanelStyle() {
    if (styleEl || !window.BHChat || typeof window.BHChat.injectCSS !== 'function') return;
    var css = [
      '.bhchat-perf-wrap{display:flex;flex-direction:column;gap:12px;font-size:13px;color:var(--text-1,#e6e6eb)}',
      '.bhchat-perf-card{padding:12px;border-radius:10px;background:var(--opacity-1,rgba(255,255,255,.05));border:1px solid var(--opacity-2,rgba(255,255,255,.1))}',
      '.bhchat-perf-row{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}',
      '.bhchat-perf-title{font-weight:700;font-size:14px}',
      '.bhchat-perf-muted{color:var(--text-2,#a6aab5);font-size:12px;line-height:1.5}',
      '.bhchat-perf-metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;margin-top:8px}',
      '.bhchat-perf-metric{padding:8px 10px;border-radius:8px;background:var(--opacity-1,rgba(255,255,255,.04))}',
      '.bhchat-perf-metric-v{font-size:15px;font-weight:700;margin-top:2px}',
      '.bhchat-perf-warn{padding:10px 12px;border-radius:8px;background:rgba(245,158,11,.14);border:1px solid rgba(245,158,11,.35);color:var(--text-1,#fde68a);font-size:12px;line-height:1.5}',
      '.bhchat-perf-modes{display:flex;flex-direction:column;gap:8px;margin-top:8px}',
      '.bhchat-perf-mode{padding:10px 12px;border-radius:8px;cursor:pointer;border:1px solid var(--opacity-2,rgba(255,255,255,.12));background:transparent;text-align:left;color:inherit;transition:border-color .15s,background .15s}',
      '.bhchat-perf-mode.is-active{border-color:var(--brand-fill,#3b82f6);background:rgba(59,130,246,.14)}',
      '.bhchat-perf-switch-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid var(--opacity-1,rgba(255,255,255,.06))}',
      '.bhchat-perf-switch-row:last-child{border-bottom:none;padding-bottom:0}',
      '.bhchat-perf-btn{padding:6px 12px;border-radius:7px;border:1px solid var(--brand-fill,#3b82f6);background:var(--brand-fill,#3b82f6);color:#fff;font-size:12px;font-weight:600;cursor:pointer}',
      '.bhchat-perf-btn[disabled]{opacity:.55;cursor:not-allowed}',
      '.bhchat-perf-toggle{width:38px;height:22px;border-radius:11px;border:none;cursor:pointer;position:relative;flex-shrink:0;background:var(--opacity-2,rgba(255,255,255,.22));transition:background .15s}',
      '.bhchat-perf-toggle.is-on{background:var(--brand-fill,#3b82f6)}',
      '.bhchat-perf-toggle::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff;transition:transform .15s}',
      '.bhchat-perf-toggle.is-on::after{transform:translateX(16px)}',
      '#' + MEM_BADGE_ID + '{position:fixed;right:5px;bottom:20px;z-index:2147483646;padding:0 4px;height:13px;line-height:13px;border-radius:3px;text-align:center;font:8px/13px system-ui,sans-serif;font-weight:600;letter-spacing:.2px;color:#134e3a;background:#6ee7b7;opacity:.65;pointer-events:none;user-select:none;box-shadow:0 0 0 1px rgba(0,0,0,.15);white-space:nowrap}',
    ].join('');
    styleEl = window.BHChat.injectCSS(css, STYLE_ID);
  }

  function removePanelStyle() {
    if (styleEl && styleEl.parentNode) {
      try {
        styleEl.parentNode.removeChild(styleEl);
      } catch (err) {}
    }
    styleEl = null;
  }

  function formatMb(kb) {
    var n = Number(kb) || 0;
    if (n <= 0) return '0 MB';
    return (n / 1024).toFixed(0) + ' MB';
  }

  function indicatorShowing() {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return false;
    var ind = document.getElementById('bhchat-indicator');
    if (!ind) return false;
    if (window.BHChat && window.BHChat.indicator && typeof window.BHChat.indicator.isVisible === 'function') {
      return Boolean(window.BHChat.indicator.isVisible());
    }
    return ind.style && ind.style.display !== 'none';
  }

  function ensureMemBadge() {
    if (typeof document === 'undefined' || !document.documentElement || typeof document.getElementById !== 'function') {
      return null;
    }
    var el = document.getElementById(MEM_BADGE_ID);
    if (el) return el;
    el = document.createElement('div');
    el.id = MEM_BADGE_ID;
    document.documentElement.appendChild(el);
    return el;
  }

  function resetBadgeCache() {
    lastBadgeDisplay = null;
    lastBadgeBottom = null;
    lastBadgeText = null;
    lastBadgeTitle = null;
  }

  function removeMemBadge() {
    resetBadgeCache();
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    var el = document.getElementById(MEM_BADGE_ID);
    if (el && el.parentNode) {
      try {
        el.parentNode.removeChild(el);
      } catch (err) {}
    }
  }

  function applyMemBadge() {
    if (!running || uiState.settings.showBadge === false) {
      removeMemBadge();
      return;
    }
    var el = ensureMemBadge();
    if (!el) return;
    if (!memCurrentMb) {
      if (lastBadgeDisplay !== 'none') {
        el.style.display = 'none';
        lastBadgeDisplay = 'none';
      }
      return;
    }
    var cpu = Number(uiState.memory && uiState.memory.cpuPercent);
    var cpuPart = isFinite(cpu) ? ' · ' + cpu + '%' : '';
    var nextBottom = indicatorShowing() ? '20px' : '5px';
    var nextText = memCurrentMb + 'MB 高' + memMaxMb + ' 低' + memMinMb + cpuPart;
    var nextTitle =
      '当前 ' +
      memCurrentMb +
      'MB · 本次最高 ' +
      memMaxMb +
      'MB · 本次最低 ' +
      memMinMb +
      'MB' +
      (isFinite(cpu) ? ' · CPU ' + cpu + '%' : '');
    if (lastBadgeDisplay !== '') {
      el.style.display = '';
      lastBadgeDisplay = '';
    }
    if (lastBadgeBottom !== nextBottom) {
      el.style.bottom = nextBottom;
      lastBadgeBottom = nextBottom;
    }
    if (lastBadgeText !== nextText) {
      el.textContent = nextText;
      lastBadgeText = nextText;
    }
    if (lastBadgeTitle !== nextTitle) {
      el.title = nextTitle;
      lastBadgeTitle = nextTitle;
    }
  }

  function updateMemoryStats(mem) {
    if (!mem || typeof mem !== 'object') return;
    uiState.memory = Object.assign({}, uiState.memory, mem);
    if (mem.ok && mem.workingSetKb) {
      var mb = Math.max(1, Math.round(Number(mem.workingSetKb) / 1024));
      memCurrentMb = mb;
      if (!memMaxMb || mb > memMaxMb) memMaxMb = mb;
      if (!memMinMb || mb < memMinMb) memMinMb = mb;
    }
    applyMemBadge();
  }

  function syncBadgeVisibility() {
    if (running && uiState.settings.showBadge !== false) {
      ensureMemBadge();
      applyMemBadge();
      startForegroundPolling();
    } else {
      removeMemBadge();
      if (uiSubscribers.length === 0) {
        stopForegroundPolling();
      }
    }
  }

  function isInBackground() {
    return Boolean(isBackground || (typeof document !== 'undefined' && document.hidden));
  }

  function pollForegroundTick(includeFullDiagnostics) {
    var wantPanelData = Boolean(includeFullDiagnostics || uiSubscribers.length > 0);
    if (wantPanelData && controller) {
      uiState.diagnostics = controller.getDiagnostics();
    }
    if (isInBackground()) {
      if (wantPanelData) notifyUI();
      return Promise.resolve();
    }
    var perfApi = window.BHChat && window.BHChat.perf;
    if (!perfApi) {
      if (wantPanelData) notifyUI();
      return Promise.resolve();
    }

    var needMem = uiState.settings.showBadge !== false || wantPanelData;
    var memP =
      needMem && typeof perfApi.getMemory === 'function'
        ? Promise.resolve(perfApi.getMemory()).catch(function () { return null; })
        : Promise.resolve(null);
    var stP =
      wantPanelData && typeof perfApi.getStatus === 'function'
        ? Promise.resolve(perfApi.getStatus()).catch(function () { return null; })
        : Promise.resolve(null);

    return Promise.all([memP, stP]).then(function (pair) {
      if (!running) return;
      var mem = pair[0];
      var st = pair[1];
      if (mem) updateMemoryStats(mem);
      if (st && typeof st === 'object') {
        uiState.runtime = Object.assign({}, uiState.runtime, {
          needsRestart: Boolean(st.needsRestart),
          lastTrim: st.lastTrim || null,
          priorityReplacement: st.priorityReplacement || null,
        });
      }
      if (wantPanelData) notifyUI();
    });
  }

  function refreshDiagnostics() {
    return pollForegroundTick(true);
  }

  function startForegroundPolling() {
    if (foregroundPollTimer) return;
    if (isInBackground()) return;
    if (uiState.settings.showBadge === false && uiSubscribers.length === 0) return;
    foregroundPollTimer = setInterval(function () {
      if (isInBackground() || (uiState.settings.showBadge === false && uiSubscribers.length === 0)) {
        stopForegroundPolling();
        return;
      }
      pollForegroundTick(false);
    }, FOREGROUND_MEM_POLL_MS);
  }

  function stopForegroundPolling() {
    if (!foregroundPollTimer) return;
    clearInterval(foregroundPollTimer);
    foregroundPollTimer = null;
  }

  function normalizeEngineSettings(raw) {
    var Engine = loadEngine();
    if (Engine && typeof Engine.normalizeSettings === 'function') {
      return Engine.normalizeSettings(raw);
    }
    var src = raw && typeof raw === 'object' ? raw : {};
    return {
      mode: src.mode === 'B' || src.mode === 'C' ? src.mode : 'A',
      voiceBoost: src.voiceBoost !== false,
      cacheGuard: src.cacheGuard !== false,
      writeCoalesce: src.writeCoalesce !== false,
      renderOpt: src.renderOpt !== false,
      bgTrim: src.bgTrim !== false,
      domTrim: src.domTrim !== false,
      ecoQos: src.ecoQos !== false,
      showBadge: src.showBadge !== false,
      replacePriorityWorkers: src.replacePriorityWorkers !== false,
    };
  }

  function updateSettings(partial) {
    if (!hydrated && partial && typeof partial === 'object') {
      pendingSettingsPatch = Object.assign({}, pendingSettingsPatch || {}, partial);
    }
    var merged = Object.assign({}, uiState.settings, partial || {});
    uiState.settings = normalizeEngineSettings(merged);
    saveStoredJsonAsync('settings', uiState.settings);
    if (controller) {
      controller.updateSettings(uiState.settings);
      uiState.diagnostics = controller.getDiagnostics();
    }
    syncBadgeVisibility();
    if (
      partial &&
      (Object.prototype.hasOwnProperty.call(partial, 'mode') ||
        Object.prototype.hasOwnProperty.call(partial, 'replacePriorityWorkers'))
    ) {
      var perfApi = window.BHChat && window.BHChat.perf;
      if (perfApi && typeof perfApi.setConfig === 'function') {
        Promise.resolve(
          perfApi.setConfig({
            enabled: true,
            mode: uiState.settings.mode,
            replacePriorityWorkers: uiState.settings.replacePriorityWorkers,
          }),
        )
          .then(function () {
            return refreshDiagnostics();
          })
          .catch(function () {});
      }
    }
    notifyUI();
    return uiState.settings;
  }

  function runOptimizeNow() {
    if (!controller || uiState.busy) return Promise.resolve({ ok: false });
    uiState.busy = true;
    uiState.actionHint = '正在整理多余缓存，不会影响当前语音...';
    notifyUI();
    return controller
      .optimizeNow()
      .then(function (res) {
        uiState.actionHint = '清理完成（前台使用期间不强行释放系统内存，避免卡顿）';
        return refreshDiagnostics().then(function () {
          return res;
        });
      })
      .catch(function (err) {
        uiState.actionHint = '清理失败：' + String(err && err.message ? err.message : err);
        return { ok: false };
      })
      .finally(function () {
        uiState.busy = false;
        notifyUI();
      });
  }

  function prewarmLabel(state) {
    if (state === 'warmed') return '已提前就绪';
    if (state === 'warming') return '准备中';
    if (state === 'skipped') return '首进语音后启用';
    if (state === 'failed') return '准备失败';
    return '待首进语音';
  }

  function registerDiagnosticPanel() {
    if (panelRegistered || !window.BHChat || typeof window.BHChat.registerPanel !== 'function') return;
    panelRegistered = true;

    window.BHChat.registerPanel({
      id: PLUGIN_ID,
      title: '性能优化',
      component: {
        data: function () {
          return { renderTick: uiState.tick };
        },
        mounted: function () {
          var self = this;
          this._onUiUpdate = function () {
            self.renderTick = uiState.tick;
          };
          uiSubscribers.push(this._onUiUpdate);
          if (hydratePromise) {
            hydratePromise.then(function () {
              self.renderTick = ++uiState.tick;
              refreshDiagnostics();
            });
          } else {
            loadStoredJsonAsync('settings').then(function (saved) {
              if (saved && !hydrated) {
                uiState.settings = normalizeEngineSettings(saved);
              }
              self.renderTick = ++uiState.tick;
              refreshDiagnostics();
            });
          }
        },
        beforeDestroy: function () {
          var cb = this._onUiUpdate;
          if (cb) {
            uiSubscribers = uiSubscribers.filter(function (fn) {
              return fn !== cb;
            });
            this._onUiUpdate = null;
          }
        },
        render: function (h) {
          var _tick = this.renderTick;
          var diag = uiState.diagnostics || {};
          var voice = diag.voice || {};
          var domTrimDiag = diag.domTrim || {};
          var schedDiag = diag.scheduler || {};
          var mem = uiState.memory || {};
          var bd = mem.breakdown || {};
          var lastTrim = uiState.runtime && uiState.runtime.lastTrim;
          var deviceCount = voice.deviceCount || 0;

          var children = [];

          // 1) 状态总览卡片
          children.push(
            h('div', { class: 'bhchat-perf-card', attrs: { 'data-tick': String(_tick) } }, [
              h('div', { class: 'bhchat-perf-row' }, [
                h('div', { class: 'bhchat-perf-title' }, '当前运行状态'),
                h(
                  'button',
                  {
                    class: 'bhchat-perf-btn',
                    attrs: { type: 'button', disabled: uiState.busy || !running },
                    on: {
                      click: function () {
                        runOptimizeNow();
                      },
                    },
                  },
                  uiState.busy ? '清理中...' : '立即清理内存',
                ),
              ]),
              h('div', { class: 'bhchat-perf-metrics' }, [
                h('div', { class: 'bhchat-perf-metric' }, [
                  h('div', { class: 'bhchat-perf-muted' }, '内存 / CPU 占用'),
                  h(
                    'div',
                    { class: 'bhchat-perf-metric-v' },
                    formatMb(mem.workingSetKb) + ' · ' + (mem.cpuPercent || 0) + '%',
                  ),
                ]),
                h('div', { class: 'bhchat-perf-metric' }, [
                  h('div', { class: 'bhchat-perf-muted' }, '进房速度 / 语音准备'),
                  h(
                    'div',
                    { class: 'bhchat-perf-metric-v' },
                    (voice.lastJoinMs > 0 ? voice.lastJoinMs + ' ms' : '未进房') +
                      ' · ' +
                      prewarmLabel(voice.prewarmState),
                  ),
                ]),
                h('div', { class: 'bhchat-perf-metric' }, [
                  h('div', { class: 'bhchat-perf-muted' }, '已减少卡顿次数'),
                  h('div', { class: 'bhchat-perf-metric-v' }, String(diag.totalSavedOps || 0) + ' 次'),
                ]),
              ]),
              h(
                'div',
                { class: 'bhchat-perf-muted', style: 'margin-top:8px' },
                '占用明细：主程序 ' +
                  formatMb(bd.browserKb) +
                  ' · 界面 ' +
                  formatMb(bd.rendererKb) +
                  ' · 显卡 ' +
                  formatMb(bd.gpuKb) +
                  ' · 其他 ' +
                  formatMb(bd.utilityKb) +
                  (lastTrim && lastTrim.ok
                    ? ' | 上次省内存耗时 ' + (lastTrim.durationMs || 0) + 'ms'
                    : ''),
              ),
              h(
                'div',
                { class: 'bhchat-perf-muted', style: 'margin-top:4px' },
                '长聊天精简：已精简 ' +
                  String(domTrimDiag.messagesTrimmed || 0) +
                  ' 条早期记录 · 后台省电：' +
                  (schedDiag.ecoQosActive ? '省电中' : uiState.settings.ecoQos ? '待机就绪' : '已关闭'),
              ),
              uiState.runtime &&
              uiState.runtime.priorityReplacement &&
              uiState.runtime.priorityReplacement.active
                ? h(
                    'div',
                    { class: 'bhchat-perf-muted', style: 'margin-top:4px' },
                    '后台优先级精简：已接管（已按需优化 ' +
                      String(uiState.runtime.priorityReplacement.gpuPidsApplied || 0) +
                      ' 个进程' +
                      (uiState.runtime.priorityReplacement.captureThreadsBoosted > 0
                        ? '，采集线程提优 ' + String(uiState.runtime.priorityReplacement.captureThreadsBoosted) + ' 次'
                        : '') +
                      '）',
                  )
                : null,
              uiState.actionHint
                ? h('div', { class: 'bhchat-perf-muted', style: 'margin-top:4px' }, uiState.actionHint)
                : null,
            ]),
          );

          // 2) 设备数过多预警
          if (deviceCount >= 15) {
            children.push(
              h(
                'div',
                { class: 'bhchat-perf-warn' },
                '检测到电脑上有 ' +
                  String(deviceCount) +
                  ' 个声音设备，设备过多时进房或插拔耳机容易卡几秒。可以在 Windows 声音设置里停用用不到的虚拟声卡或显示器音频。',
              ),
            );
          }

          // 3) 需要重启提示
          if (uiState.runtime && uiState.runtime.needsRestart) {
            children.push(
              h('div', { class: 'bhchat-perf-warn' }, [
                h('div', { class: 'bhchat-perf-row' }, [
                  h('span', null, '性能优化设置已调整，重启黑盒语音后才会完全生效。'),
                  h(
                    'button',
                    {
                      class: 'bhchat-perf-btn',
                      attrs: { type: 'button' },
                      on: {
                        click: function () {
                          if (window.BHChat && typeof window.BHChat.restart === 'function') {
                            window.BHChat.restart();
                          }
                        },
                      },
                    },
                    '立即重启',
                  ),
                ]),
              ]),
            );
          }

          // 4) 档位选择 A/B/C
          children.push(
            h('div', { class: 'bhchat-perf-card' }, [
              h('div', { class: 'bhchat-perf-title' }, '优化力度'),
              h(
                'div',
                { class: 'bhchat-perf-modes' },
                MODE_OPTIONS.map(function (item) {
                  var active = uiState.settings.mode === item.value;
                  return h(
                    'button',
                    {
                      key: item.value,
                      class: 'bhchat-perf-mode' + (active ? ' is-active' : ''),
                      attrs: { type: 'button', 'data-mode': item.value, 'aria-pressed': String(active) },
                      on: {
                        click: function () {
                          updateSettings({ mode: item.value });
                        },
                      },
                    },
                    [
                      h('div', { class: 'bhchat-perf-title', style: 'font-size:13px' }, item.title),
                      h('div', { class: 'bhchat-perf-muted' }, item.desc),
                    ],
                  );
                }),
              ),
            ]),
          );

          // 5) 独立功能开关
          children.push(
            h('div', { class: 'bhchat-perf-card' }, [
              h('div', { class: 'bhchat-perf-title', style: 'margin-bottom:4px' }, '功能开关'),
              h(
                'div',
                null,
                SWITCH_ITEMS.map(function (sw) {
                  var on = uiState.settings[sw.key] !== false;
                  return h('div', { key: sw.key, class: 'bhchat-perf-switch-row' }, [
                    h('div', null, [
                      h('div', { style: 'font-weight:600' }, sw.title),
                      h('div', { class: 'bhchat-perf-muted' }, sw.desc),
                    ]),
                    h('button', {
                      class: 'bhchat-perf-toggle' + (on ? ' is-on' : ''),
                      attrs: { type: 'button', 'data-key': sw.key, 'aria-pressed': String(on) },
                      on: {
                        click: function () {
                          var patch = {};
                          patch[sw.key] = !on;
                          updateSettings(patch);
                        },
                      },
                    }),
                  ]);
                }),
              ),
            ]),
          );

          return h('div', { class: 'bhchat-perf-wrap' }, children.filter(Boolean));
        },
      },
    });
  }

  function start() {
    if (running || starting) return hydratePromise || Promise.resolve();
    var Engine = loadEngine();
    if (!Engine) {
      console.warn('[perf-tune] engine.js failed to load');
      return Promise.resolve();
    }

    var mySeq = ++startSeq;
    starting = true;
    pendingSettingsPatch = null;
    var perfApi = (window.BHChat && window.BHChat.perf) || {};

    hydratePromise = Promise.all([
      loadStoredJsonAsync('settings'),
      loadStoredJsonAsync('voiceMeta'),
      typeof perfApi.getStatus === 'function'
        ? Promise.resolve(perfApi.getStatus()).catch(function () { return null; })
        : Promise.resolve(null),
    ])
      .then(function (arr) {
        if (mySeq !== startSeq) return;
        var savedSettings = arr[0];
        var savedMeta = arr[1];
        var runtimeStatus = arr[2];

        if (!savedSettings && runtimeStatus && runtimeStatus.config && runtimeStatus.config.mode) {
          savedSettings = { mode: runtimeStatus.config.mode };
        }
        var merged = Object.assign({}, savedSettings || {}, pendingSettingsPatch || {});
        pendingSettingsPatch = null;

        uiState.settings = Engine.normalizeSettings(merged);
        hydrated = true;
        cachedVoiceMeta =
          savedMeta && typeof savedMeta === 'object' && savedMeta.appId && savedMeta.apiType
            ? { apiType: String(savedMeta.apiType), appId: String(savedMeta.appId) }
            : null;

        starting = false;
        running = true;

        injectPanelStyle();

        controller = Engine.createController({
          win: window,
          document: typeof document !== 'undefined' ? document : null,
          electronAPI: window.electronAPI || null,
          settings: uiState.settings,
          loadMeta: function () {
            return cachedVoiceMeta;
          },
          saveMeta: function (meta) {
            cachedVoiceMeta =
              meta && meta.appId && meta.apiType
                ? { apiType: String(meta.apiType), appId: String(meta.appId) }
                : null;
            saveStoredJsonAsync('voiceMeta', cachedVoiceMeta);
          },
          getWindowState: function () {
            if (typeof perfApi.getWindowState === 'function') return perfApi.getWindowState();
            return null;
          },
          onBackgroundChange: function (bg) {
            var next = Boolean(bg);
            if (next === isBackground) return;
            isBackground = next;
            if (isBackground) {
              stopForegroundPolling();
            } else if (running) {
              pollForegroundTick(true);
              startForegroundPolling();
            }
          },
          onLightReclaim: function () {
            if (typeof perfApi.lightReclaim === 'function') return perfApi.lightReclaim();
            return null;
          },
          onTrimWorkingSet: function () {
            if (typeof perfApi.trimWorkingSet === 'function') return perfApi.trimWorkingSet();
            return null;
          },
          onEcoQosChange: function (enabled) {
            if (window.BHChat && window.BHChat.perf && typeof window.BHChat.perf.setEcoQos === 'function') {
              return Promise.resolve(window.BHChat.perf.setEcoQos(Boolean(enabled))).catch(function () {});
            }
            return null;
          },
          onScreenShareStart: function () {
            if (typeof perfApi.boostCaptureThread === 'function') {
              return Promise.resolve(perfApi.boostCaptureThread()).catch(function () {});
            }
            return null;
          },
        });

        controller.start();
        if (runtimeStatus && typeof runtimeStatus === 'object') {
          uiState.runtime = Object.assign({}, uiState.runtime, {
            needsRestart: Boolean(runtimeStatus.needsRestart),
            lastTrim: runtimeStatus.lastTrim || null,
            priorityReplacement: runtimeStatus.priorityReplacement || null,
          });
        }
        if (typeof perfApi.setConfig === 'function') {
          Promise.resolve(
            perfApi.setConfig({
              enabled: true,
              mode: uiState.settings.mode,
              replacePriorityWorkers: uiState.settings.replacePriorityWorkers,
            }),
          )
            .then(function (st) {
              if (st && typeof st === 'object') {
                uiState.runtime = Object.assign({}, uiState.runtime, {
                  needsRestart: Boolean(st.needsRestart),
                  lastTrim: st.lastTrim || null,
                  priorityReplacement: st.priorityReplacement || uiState.runtime.priorityReplacement || null,
                });
              }
              notifyUI();
            })
            .catch(function () {});
        }

        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
          var onVisChange = function () {
            if (document.hidden) {
              isBackground = true;
              stopForegroundPolling();
            } else if (!isBackground) {
              pollForegroundTick(true);
              startForegroundPolling();
            }
          };
          document.addEventListener('visibilitychange', onVisChange);
          visCleanup = function () {
            document.removeEventListener('visibilitychange', onVisChange);
          };
        }

        isBackground = Boolean(typeof document !== 'undefined' && document.hidden);
        syncBadgeVisibility();
        startForegroundPolling();
        pollForegroundTick(true);
        notifyUI();
      })
      .catch(function (err) {
        if (mySeq === startSeq) starting = false;
        console.warn('[perf-tune] start failed:', err);
      });

    return hydratePromise;
  }

  function stop() {
    startSeq += 1;
    starting = false;
    hydrated = false;
    hydratePromise = null;
    isBackground = false;
    if (!running) {
      removeMemBadge();
      removePanelStyle();
      return;
    }
    running = false;
    stopForegroundPolling();
    if (visCleanup) {
      try {
        visCleanup();
      } catch (err) {}
      visCleanup = null;
    }
    if (controller) {
      try {
        controller.stop();
      } catch (err) {}
      controller = null;
    }
    removeMemBadge();
    removePanelStyle();
    uiState.diagnostics = null;
    notifyUI();
  }

  function bootstrap() {
    if (!window.BHChat) return;

    registerDiagnosticPanel();

    window.BHChat.perfTune = {
      start: start,
      stop: stop,
      isRunning: function () {
        return running;
      },
      whenReady: function () {
        return hydratePromise || Promise.resolve();
      },
      getSettings: function () {
        return Object.assign({}, uiState.settings);
      },
      setSettings: updateSettings,
      optimizeNow: runOptimizeNow,
      getDiagnostics: function () {
        return controller ? controller.getDiagnostics() : null;
      },
    };

    if (!enabledListenerBound && typeof window.BHChat.on === 'function') {
      enabledListenerBound = true;
      window.BHChat.on('plugin-enabled-changed', function (ev) {
        if (ev && ev.id && ev.id !== PLUGIN_ID) return;
        var enabled =
          typeof window.BHChat.isPluginEnabled === 'function'
            ? window.BHChat.isPluginEnabled(PLUGIN_ID)
            : true;
        if (enabled) start();
        else stop();
      });
    }

    if (typeof window.BHChat.isPluginEnabled !== 'function' || window.BHChat.isPluginEnabled(PLUGIN_ID)) {
      start();
    }
  }

  if (typeof window !== 'undefined' && window.BHChat && typeof window.BHChat.onReady === 'function') {
    window.BHChat.onReady(bootstrap);
  }
})();
