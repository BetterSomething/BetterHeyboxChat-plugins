/**
 * BetterHeyboxChat perf-tune 核心优化引擎 (UMD, 无构建依赖, 可完全卸载还原)
 * 兼容黑盒语音 >= 1.56.0：不硬编码 Webpack 数字模块 ID，不触碰音频 PCM / 降噪管线。
 */
(function (root, factory) {
  var mod = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = mod;
  }
  if (root && typeof root === 'object') {
    root.BhchatPerfTuneEngine = mod;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  var VERSION = '2.1.0';
  var DEVICE_CACHE_TTL_MS = 60 * 1000;
  var WRITE_COALESCE_MS = 150;
  var LIGHT_RECLAIM_COOLDOWN_MS = 60 * 1000;
  var ACTIVITY_THROTTLE_MS = 1000;
  var VOLUME_DEADBAND_DELTA = 2;
  var VOLUME_DEADBAND_MS = 1000;
  var BG_CHECK_INTERVAL_MS = 60 * 1000;
  var BLUR_CHECK_DELAY_MS = 350;
  var IMG_MUTATION_DEBOUNCE_MS = 500;
  var DOM_TRIM_INTERVAL_MS = 90 * 1000;
  var DOM_TRIM_SCROLL_BOTTOM_THRESHOLD = 180;
  var DOM_TRIM_STYLE_ID = 'perf-tune-dom-trim';

  var DOM_TRIM_LIMITS_BY_MODE = {
    A: 300,
    B: 200,
    C: 120,
  };

  var LIMITS_BY_MODE = {
    A: {
      room_data_cache: 120,
      user_card_cache: 400,
      private_message_cache: 120,
      im_message_cache: 120,
      room_cache: 120,
    },
    B: {
      room_data_cache: 80,
      user_card_cache: 240,
      private_message_cache: 80,
      im_message_cache: 80,
      room_cache: 80,
    },
    C: {
      room_data_cache: 40,
      user_card_cache: 120,
      private_message_cache: 40,
      im_message_cache: 40,
      room_cache: 40,
    },
  };

  var TRIM_POLICY_BY_MODE = {
    A: { trayOnly: true, idleMs: 0, cooldownMs: 30 * 60 * 1000 },
    B: { trayOnly: false, idleMs: 5 * 60 * 1000, cooldownMs: 15 * 60 * 1000 },
    C: { trayOnly: false, idleMs: 2 * 60 * 1000, cooldownMs: 10 * 60 * 1000 },
  };

  var DEFAULT_SETTINGS = {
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
  };

  function normalizeSettings(raw) {
    var src = raw && typeof raw === 'object' ? raw : {};
    var mode = src.mode === 'B' || src.mode === 'C' ? src.mode : 'A';
    return {
      mode: mode,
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

  function cloneLimits(mode) {
    var src = LIMITS_BY_MODE[mode] || LIMITS_BY_MODE.A;
    var out = {};
    var keys = Object.keys(src);
    for (var i = 0; i < keys.length; i += 1) {
      out[keys[i]] = src[keys[i]];
    }
    return out;
  }

  function cloneDeviceList(list) {
    if (!Array.isArray(list)) return [];
    var out = new Array(list.length);
    for (var i = 0; i < list.length; i += 1) {
      var item = list[i];
      out[i] = item && typeof item === 'object' ? Object.assign({}, item) : item;
    }
    return out;
  }

  function devicesSignature(micList, voiceList) {
    function encode(list) {
      if (!Array.isArray(list)) return '';
      var parts = new Array(list.length);
      for (var i = 0; i < list.length; i += 1) {
        var d = list[i] || {};
        parts[i] = String(d.deviceId || '') + '\x00' + String(d.label || '');
      }
      return parts.join('\x01');
    }
    return encode(micList) + '\x02' + encode(voiceList);
  }

  function defaultPerfNow() {
    if (typeof performance !== 'undefined' && performance && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  function unwrapCandidates(exp) {
    if (!exp || (typeof exp !== 'object' && typeof exp !== 'function')) return [];
    return [exp, exp.A, exp.default, exp.Z];
  }

  function acquireWebpackRequire(win, opts) {
    if (opts && typeof opts.requireFn === 'function') return opts.requireFn;
    if (win && typeof win.__bhchat_require__ === 'function') return win.__bhchat_require__;
    var chunkNames = ['webpackChunkheybox_chat', 'webpackChunkheybox_chat_electron'];
    for (var i = 0; i < chunkNames.length; i += 1) {
      var queue = win && win[chunkNames[i]];
      if (!queue || typeof queue.push !== 'function') continue;
      var captured = null;
      try {
        queue.push([
          ['__bhc_perf_probe__'],
          {},
          function (r) {
            captured = r;
          },
        ]);
      } catch (err) {}
      if (typeof captured === 'function') return captured;
    }
    return null;
  }

  function probeWebpackModule(win, validator, sourceMarkers, opts) {
    opts = opts || {};
    if (typeof opts.findModule === 'function') {
      try {
        var direct = opts.findModule(validator, sourceMarkers);
        if (direct) return direct;
      } catch (err) {}
    } else if (win && typeof win.__bhchat_find_module__ === 'function') {
      try {
        var shared = win.__bhchat_find_module__(opts.cacheKey || '', validator, sourceMarkers, opts);
        if (shared) return shared;
      } catch (err) {}
    }
    var req = acquireWebpackRequire(win, opts);
    if (!req) return null;

    var i, j, cands, cand;
    var cache = req.c;
    if (cache && typeof cache === 'object') {
      var cKeys = Object.keys(cache);
      for (i = 0; i < cKeys.length; i += 1) {
        var mod = cache[cKeys[i]];
        if (!mod || !mod.exports) continue;
        cands = unwrapCandidates(mod.exports);
        for (j = 0; j < cands.length; j += 1) {
          cand = cands[j];
          try {
            if (cand && validator(cand)) return cand;
          } catch (err) {}
        }
      }
    }

    var factories = req.m;
    var markers = Array.isArray(sourceMarkers) ? sourceMarkers : [];
    if (factories && typeof factories === 'object' && markers.length > 0) {
      var mKeys = Object.keys(factories);
      var srcCache = opts._moduleSources || null;
      for (i = 0; i < mKeys.length; i += 1) {
        var id = mKeys[i];
        var src = '';
        if (srcCache && Object.prototype.hasOwnProperty.call(srcCache, id)) {
          src = srcCache[id];
        } else {
          var fn = factories[id];
          if (typeof fn !== 'function') {
            if (srcCache) srcCache[id] = '';
            continue;
          }
          try {
            src = Function.prototype.toString.call(fn);
          } catch (err) {
            if (srcCache) srcCache[id] = '';
            continue;
          }
          if (srcCache) srcCache[id] = src;
        }
        if (!src) continue;
        var matchedAll = true;
        for (j = 0; j < markers.length; j += 1) {
          if (src.indexOf(markers[j]) === -1) {
            matchedAll = false;
            break;
          }
        }
        if (!matchedAll) continue;
        try {
          var loaded = req(id);
          cands = unwrapCandidates(loaded);
          for (j = 0; j < cands.length; j += 1) {
            cand = cands[j];
            if (cand && validator(cand)) return cand;
          }
        } catch (err) {}
      }
    }
    return null;
  }

  function findRtcManager(win, opts) {
    if (opts && opts.rtcManager) return opts.rtcManager;
    if (!win) return null;
    try {
      var rootEl = win.document && win.document.getElementById ? win.document.getElementById('app') : null;
      if (rootEl && rootEl.__vue__ && rootEl.__vue__.$rtc) {
        return rootEl.__vue__.$rtc;
      }
    } catch (err) {}
    try {
      var VueCtor = win.BHChat && typeof win.BHChat.getVue === 'function' ? win.BHChat.getVue() : null;
      if (VueCtor && VueCtor.prototype && VueCtor.prototype.$rtc) {
        return VueCtor.prototype.$rtc;
      }
    } catch (err) {}
    return null;
  }

  function findEventBus(win, opts) {
    if (opts && opts.eventBus) return opts.eventBus;
    if (!win) return null;
    try {
      var busId =
        typeof win.__bhchat_resolve_id__ === 'function' ? win.__bhchat_resolve_id__('EVENT_BUS') : '';
      if (busId && typeof win.__bhchat_require__ === 'function') {
        var mod = win.__bhchat_require__(busId);
        return (mod && (mod.A || mod.default || mod.Z || mod)) || null;
      }
    } catch (err) {}
    return null;
  }

  function patchEventBusListeners(eventBus, eventName, wrapperFactory, restoreFns) {
    if (!eventBus || !eventBus._events) return;
    var bucket = eventBus._events[eventName];
    if (!bucket) return;

    if (typeof bucket === 'function') {
      var singleOrig = bucket;
      var singleWrapped = wrapperFactory(singleOrig);
      eventBus._events[eventName] = singleWrapped;
      restoreFns.push(function () {
        if (eventBus._events && eventBus._events[eventName] === singleWrapped) {
          eventBus._events[eventName] = singleOrig;
        }
      });
      return;
    }

    if (Array.isArray(bucket)) {
      var origSlice = bucket.slice();
      for (var i = 0; i < bucket.length; i += 1) {
        if (typeof bucket[i] === 'function') {
          bucket[i] = wrapperFactory(bucket[i]);
        }
      }
      restoreFns.push(function () {
        if (!eventBus._events || !Array.isArray(eventBus._events[eventName])) return;
        eventBus._events[eventName] = origSlice;
      });
    }
  }

  function saveAndPatchMethod(target, methodName, wrapperBuilder, restoreFns) {
    if (!target || typeof target[methodName] !== 'function') return null;
    var hasOwn = Object.prototype.hasOwnProperty.call(target, methodName);
    var ownDesc = hasOwn ? Object.getOwnPropertyDescriptor(target, methodName) : null;
    var origFn = target[methodName];
    var wrapped = wrapperBuilder(origFn);
    target[methodName] = wrapped;
    restoreFns.push(function () {
      try {
        if (target[methodName] !== wrapped) return;
        if (hasOwn && ownDesc) {
          Object.defineProperty(target, methodName, ownDesc);
        } else {
          delete target[methodName];
        }
      } catch (err) {}
    });
    return origFn;
  }

  function createCachePatcher(opts) {
    opts = opts || {};
    var win = opts.win || (typeof window !== 'undefined' ? window : null);
    var settings = normalizeSettings(opts.settings);
    var activeLimits = cloneLimits(settings.mode);
    var cache = null;
    var restoreFns = [];
    var origLimitsSnapshot = null;
    var installed = false;
    var pruneInFlight = null;
    var stats = { cachePruned: 0, getLimitPatched: false };

    function resolveCache() {
      if (cache) return cache;
      if (opts.cache) {
        cache = opts.cache;
        return cache;
      }
      cache = probeWebpackModule(
        win,
        function (c) {
          return (
            c &&
            typeof c === 'object' &&
            c.cache_limit &&
            typeof c.setLimit === 'function' &&
            typeof c.getLimit === 'function'
          );
        },
        ['cache_limit', 'setLimit', 'getLimit'],
        opts.cacheKey ? opts : Object.assign({}, opts, { cacheKey: 'perf-tune:cache' }),
      );
      return cache;
    }

    function applyLimits(modeOrSettings) {
      var nextMode =
        typeof modeOrSettings === 'string'
          ? modeOrSettings
          : normalizeSettings(modeOrSettings).mode;
      activeLimits = cloneLimits(nextMode);
      var c = resolveCache();
      if (c && typeof c.setLimit === 'function') {
        try {
          c.setLimit(activeLimits);
        } catch (err) {}
      }
      return cloneLimits(nextMode);
    }

    function install() {
      if (installed) return true;
      var c = resolveCache();
      if (!c) return false;
      origLimitsSnapshot = Object.assign({}, c.cache_limit || {});
      saveAndPatchMethod(
        c,
        'getLimit',
        function (origGetLimit) {
          return function (key) {
            if (this.cache_limit && typeof this.cache_limit[key] === 'number' && this.cache_limit[key] > 0) {
              return this.cache_limit[key];
            }
            if (activeLimits && typeof activeLimits[key] === 'number' && activeLimits[key] > 0) {
              return activeLimits[key];
            }
            return typeof origGetLimit === 'function' ? origGetLimit.apply(this, arguments) : undefined;
          };
        },
        restoreFns,
      );
      stats.getLimitPatched = true;
      applyLimits(settings.mode);
      installed = true;
      return true;
    }

    function getActiveRoomId() {
      try {
        var store = opts.store || (win && win.BHChat && typeof win.BHChat.getStore === 'function' ? win.BHChat.getStore() : null);
        return store && store.getters && store.getters.cur_channel_data
          ? store.getters.cur_channel_data.room_id
          : undefined;
      } catch (err) {
        return undefined;
      }
    }

    function pruneNow(pruneOpts) {
      if (pruneInFlight) return pruneInFlight;
      var c = resolveCache();
      if (!c || typeof c.getCache !== 'function' || typeof c.delCache !== 'function') {
        return Promise.resolve({ ok: false, pruned: 0, reason: 'no-cache' });
      }
      var force = Boolean(pruneOpts && pruneOpts.force);
      var keys = Object.keys(Object.assign({}, activeLimits, c.cache_limit || {}));
      var activeRoomId = getActiveRoomId();

      pruneInFlight = (async function () {
        var pruned = 0;
        for (var i = 0; i < keys.length; i += 1) {
          var key = keys[i];
          var limit =
            c.cache_limit && typeof c.cache_limit[key] === 'number' && c.cache_limit[key] > 0
              ? c.cache_limit[key]
              : activeLimits[key];
          if (!(limit > 0)) continue;
          if (!force && c.cached_keys && Array.isArray(c.cached_keys[key]) && c.cached_keys[key].length <= limit) {
            continue;
          }
          var list;
          try {
            list = await Promise.resolve(c.getCache(key));
          } catch (err) {
            continue;
          }
          if (!Array.isArray(list) || list.length <= limit) continue;
          var excess = list.length - limit;
          for (var j = 0; j < list.length && excess > 0; j += 1) {
            var item = list[j];
            if (!item || item.id == null) continue;
            if (key === 'room_data_cache' && activeRoomId != null && item.id === activeRoomId) {
              continue;
            }
            try {
              await Promise.resolve(c.delCache(key, item.id));
              pruned += 1;
              excess -= 1;
            } catch (err) {}
          }
        }
        stats.cachePruned += pruned;
        return { ok: true, pruned: pruned };
      })().finally(function () {
        pruneInFlight = null;
      });

      return pruneInFlight;
    }

    function uninstall() {
      while (restoreFns.length) {
        var fn = restoreFns.pop();
        try {
          fn();
        } catch (err) {}
      }
      if (cache && origLimitsSnapshot) {
        try {
          cache.cache_limit = Object.assign({}, origLimitsSnapshot);
        } catch (err) {}
      }
      installed = false;
      stats.getLimitPatched = false;
    }

    return {
      install: install,
      uninstall: uninstall,
      applyLimits: applyLimits,
      pruneNow: pruneNow,
      getCacheInstance: function () {
        return resolveCache();
      },
      getStats: function () {
        return Object.assign({}, stats, { installed: installed, limits: Object.assign({}, activeLimits) });
      },
    };
  }

  function createWriteCoalescer(opts) {
    opts = opts || {};
    var win = opts.win || (typeof window !== 'undefined' ? window : null);
    var electronAPI = opts.electronAPI || (win && win.electronAPI) || null;
    var coalesceMs = typeof opts.coalesceMs === 'number' && opts.coalesceMs >= 0 ? opts.coalesceMs : WRITE_COALESCE_MS;
    var setTimeoutFn = opts.setTimeoutFn || setTimeout;
    var clearTimeoutFn = opts.clearTimeoutFn || clearTimeout;

    var restoreFns = [];
    var installed = false;
    var origSetData = null;
    var hasLastWritten = false;
    var lastWrittenValue = null;
    var lastWrittenResult = undefined;
    var hasPending = false;
    var pendingValue = null;
    var pendingTimer = null;
    var pendingWaiters = [];
    var stats = { writesDeduped: 0, writesCoalesced: 0, writesFlushed: 0 };

    function flush() {
      if (pendingTimer) {
        clearTimeoutFn(pendingTimer);
        pendingTimer = null;
      }
      if (!hasPending || !origSetData || !electronAPI) {
        var emptyWaiters = pendingWaiters.splice(0);
        for (var k = 0; k < emptyWaiters.length; k += 1) {
          emptyWaiters[k].resolve(lastWrittenResult);
        }
        return Promise.resolve(lastWrittenResult);
      }

      var valueToWrite = pendingValue;
      var waiters = pendingWaiters.splice(0);
      hasPending = false;
      pendingValue = null;

      lastWrittenValue = typeof valueToWrite === 'string' ? valueToWrite : null;
      hasLastWritten = typeof valueToWrite === 'string';
      stats.writesFlushed += 1;

      try {
        var res = origSetData.call(electronAPI, 'hcsd', valueToWrite);
        return Promise.resolve(res).then(
          function (resolved) {
            lastWrittenResult = resolved;
            for (var i = 0; i < waiters.length; i += 1) waiters[i].resolve(resolved);
            return resolved;
          },
          function (err) {
            hasLastWritten = false;
            lastWrittenValue = null;
            for (var i = 0; i < waiters.length; i += 1) waiters[i].reject(err);
            throw err;
          },
        );
      } catch (err) {
        hasLastWritten = false;
        lastWrittenValue = null;
        for (var j = 0; j < waiters.length; j += 1) waiters[j].reject(err);
        return Promise.reject(err);
      }
    }

    function install() {
      if (installed) return true;
      if (!electronAPI || typeof electronAPI.setData !== 'function') return false;

      origSetData = saveAndPatchMethod(
        electronAPI,
        'setData',
        function (origFn) {
          return function (key, value) {
            if (key !== 'hcsd') {
              return origFn.apply(this, arguments);
            }
            var isStr = typeof value === 'string';
            if (!hasPending && isStr && hasLastWritten && value === lastWrittenValue) {
              stats.writesDeduped += 1;
              return Promise.resolve(lastWrittenResult);
            }
            if (hasPending && isStr && typeof pendingValue === 'string' && value === pendingValue) {
              stats.writesDeduped += 1;
              return new Promise(function (resolve, reject) {
                pendingWaiters.push({ resolve: resolve, reject: reject });
              });
            }

            if (hasPending) {
              stats.writesCoalesced += 1;
            }
            hasPending = true;
            pendingValue = value;

            var p = new Promise(function (resolve, reject) {
              pendingWaiters.push({ resolve: resolve, reject: reject });
            });

            if (!pendingTimer) {
              pendingTimer = setTimeoutFn(function () {
                pendingTimer = null;
                flush().catch(function () {});
              }, coalesceMs);
            }
            return p;
          };
        },
        restoreFns,
      );

      if (win && typeof win.addEventListener === 'function') {
        var onUnload = function () {
          flush().catch(function () {});
        };
        win.addEventListener('pagehide', onUnload);
        win.addEventListener('beforeunload', onUnload);
        restoreFns.push(function () {
          try {
            win.removeEventListener('pagehide', onUnload);
            win.removeEventListener('beforeunload', onUnload);
          } catch (err) {}
        });
      }

      installed = true;
      return true;
    }

    function uninstall() {
      if (!installed) return;
      flush().catch(function () {});
      while (restoreFns.length) {
        var fn = restoreFns.pop();
        try {
          fn();
        } catch (err) {}
      }
      origSetData = null;
      hasLastWritten = false;
      lastWrittenValue = null;
      hasPending = false;
      pendingValue = null;
      installed = false;
    }

    return {
      install: install,
      uninstall: uninstall,
      flush: flush,
      getStats: function () {
        return Object.assign({}, stats, { installed: installed, hasPending: hasPending });
      },
    };
  }

  function createVoiceOptimizer(opts) {
    opts = opts || {};
    var win = opts.win || (typeof window !== 'undefined' ? window : null);
    var nowFn = opts.nowFn || Date.now;
    var perfNowFn = opts.perfNowFn || defaultPerfNow;
    var setTimeoutFn = opts.setTimeoutFn || setTimeout;
    var clearTimeoutFn = opts.clearTimeoutFn || clearTimeout;

    var rtcManager = null;
    var streamLimit = null;
    var rtcSdk = null;
    var eventBus = null;
    var installed = false;
    var restoreFns = [];

    var deviceCache = { at: 0, mic: null, voice: null, sig: '' };
    var sdkInflight = null;
    var mgrInflight = null;
    var forceNextSdkEnum = false;

    var joinDepth = 0;
    var lastEngineRef = null;
    var lastAppliedVoiceId = null;
    var lastAppliedMicId = null;
    var cachedLogPathPromise = null;
    var cachedLogPathObj = null;
    var origGetLogPath = null;
    var prepareTimer = null;
    var prewarmTimer = null;
    var prewarmRestoreCleanup = null;
    var prewarmState = 'idle';
    var prewarmMs = 0;
    var lastJoinMs = 0;
    var deviceCount = 0;
    var memoryMeta = null;

    var stats = {
      deviceEnumCached: 0,
      spuriousDeviceResetSkipped: 0,
      redundantDeviceSwitchSkipped: 0,
      streamLimitBypassed: 0,
      joinCount: 0,
    };

    function readSavedMeta() {
      if (typeof opts.loadMeta === 'function') {
        try {
          var m = opts.loadMeta();
          if (m && typeof m === 'object' && m.appId && m.apiType) {
            return { apiType: String(m.apiType), appId: String(m.appId) };
          }
        } catch (err) {}
      }
      return memoryMeta;
    }

    function writeSavedMeta(meta) {
      if (!meta || !meta.appId || !meta.apiType) return;
      var clean = { apiType: String(meta.apiType), appId: String(meta.appId) };
      memoryMeta = clean;
      if (typeof opts.saveMeta === 'function') {
        try {
          opts.saveMeta(clean);
        } catch (err) {}
      }
    }

    function invalidateDeviceCache() {
      deviceCache.at = 0;
      deviceCache.mic = null;
      deviceCache.voice = null;
      deviceCache.sig = '';
    }

    function syncEngineRef() {
      var curEngine = (rtcSdk && rtcSdk.RtcApi && rtcSdk.RtcApi.engine) || null;
      if (curEngine !== lastEngineRef) {
        lastEngineRef = curEngine;
        lastAppliedVoiceId = null;
        lastAppliedMicId = null;
      }
    }

    function resetAppliedDevices() {
      lastAppliedVoiceId = null;
      lastAppliedMicId = null;
      lastEngineRef = (rtcSdk && rtcSdk.RtcApi && rtcSdk.RtcApi.engine) || null;
    }

    function recordDeviceCount(mic, voice) {
      var total = (Array.isArray(mic) ? mic.length : 0) + (Array.isArray(voice) ? voice.length : 0);
      if (total > 0) deviceCount = total;
    }

    function updateDeviceCache(mic, voice) {
      if (!Array.isArray(mic) || !Array.isArray(voice) || (!mic.length && !voice.length)) return;
      deviceCache = {
        at: nowFn(),
        mic: cloneDeviceList(mic),
        voice: cloneDeviceList(voice),
        sig: devicesSignature(mic, voice),
      };
      recordDeviceCount(mic, voice);
    }

    function resolveTargets() {
      rtcManager = findRtcManager(win, opts);
      streamLimit =
        opts.streamLimit ||
        probeWebpackModule(
          win,
          function (c) {
            return (
              c &&
              typeof c === 'object' &&
              typeof c.prepareJoin === 'function' &&
              typeof c.beforePublishScreen === 'function'
            );
          },
          ['VOLC_STREAM_LIMIT_FULL', 'prepareJoin', 'beforePublishScreen'],
          opts.cacheKey ? opts : Object.assign({}, opts, { cacheKey: 'perf-tune:streamLimit' }),
        );
      rtcSdk = opts.rtcSdk || (streamLimit && streamLimit.rtcSdk) || null;
      eventBus = findEventBus(win, opts);
      if (rtcManager && rtcManager.setting_data) {
        recordDeviceCount(rtcManager.setting_data.micDevices, rtcManager.setting_data.voiceDevices);
        if (!deviceCache.mic && Array.isArray(rtcManager.setting_data.micDevices) && rtcManager.setting_data.micDevices.length && Array.isArray(rtcManager.setting_data.voiceDevices) && rtcManager.setting_data.voiceDevices.length) {
          updateDeviceCache(rtcManager.setting_data.micDevices, rtcManager.setting_data.voiceDevices);
        }
      }
      return Boolean(rtcManager || streamLimit || rtcSdk);
    }

    function ensureSafeLogPathWrapper() {
      if (!win || typeof win.getRtcSdkLogPath !== 'function' || origGetLogPath) return;
      origGetLogPath = win.getRtcSdkLogPath;
      win.getRtcSdkLogPath = function () {
        if (cachedLogPathObj) return Promise.resolve(cachedLogPathObj);
        if (!cachedLogPathPromise) {
          cachedLogPathPromise = Promise.resolve(origGetLogPath()).then(
            function (val) {
              if (val) cachedLogPathObj = val;
              return val;
            },
            function (err) {
              cachedLogPathPromise = null;
              throw err;
            },
          );
        }
        return cachedLogPathPromise;
      };
      restoreFns.push(function () {
        try {
          if (win && origGetLogPath) {
            win.getRtcSdkLogPath = origGetLogPath;
          }
        } catch (err) {}
        origGetLogPath = null;
      });
    }

    function install() {
      if (installed) return true;
      if (!resolveTargets()) return false;

      if (rtcSdk && typeof rtcSdk.getAllDevices === 'function') {
        saveAndPatchMethod(
          rtcSdk,
          'getAllDevices',
          function (origSdkGetAll) {
            return function () {
              var force = forceNextSdkEnum;
              forceNextSdkEnum = false;
              if (!force && deviceCache.mic && nowFn() - deviceCache.at < DEVICE_CACHE_TTL_MS) {
                stats.deviceEnumCached += 1;
                return Promise.resolve([cloneDeviceList(deviceCache.mic), cloneDeviceList(deviceCache.voice)]);
              }
              if (sdkInflight) {
                stats.deviceEnumCached += 1;
                return sdkInflight.then(function (pair) {
                  return pair ? [cloneDeviceList(pair[0]), cloneDeviceList(pair[1])] : pair;
                });
              }
              var p = Promise.resolve(origSdkGetAll.apply(this, arguments)).then(
                function (pair) {
                  if (Array.isArray(pair) && Array.isArray(pair[0]) && Array.isArray(pair[1])) {
                    deviceCache = {
                      at: nowFn(),
                      mic: cloneDeviceList(pair[0]),
                      voice: cloneDeviceList(pair[1]),
                      sig: devicesSignature(pair[0], pair[1]),
                    };
                    recordDeviceCount(pair[0], pair[1]);
                  }
                  return pair;
                },
              );
              sdkInflight = p.finally(function () {
                sdkInflight = null;
              });
              return p;
            };
          },
          restoreFns,
        );
      }

      if (rtcSdk && typeof rtcSdk.setRemoteVoiceDevice === 'function') {
        saveAndPatchMethod(
          rtcSdk,
          'setRemoteVoiceDevice',
          function (origSetVoice) {
            return function (id, extra) {
              syncEngineRef();
              if (joinDepth > 0 && id != null && id === lastAppliedVoiceId && !extra) {
                stats.redundantDeviceSwitchSkipped += 1;
                return Promise.resolve();
              }
              return Promise.resolve(origSetVoice.apply(this, arguments)).then(
                function (res) {
                  lastEngineRef = (rtcSdk.RtcApi && rtcSdk.RtcApi.engine) || null;
                  lastAppliedVoiceId = id;
                  return res;
                },
                function (err) {
                  lastAppliedVoiceId = null;
                  throw err;
                },
              );
            };
          },
          restoreFns,
        );
      }

      if (rtcSdk && typeof rtcSdk.setMicDevice === 'function') {
        saveAndPatchMethod(
          rtcSdk,
          'setMicDevice',
          function (origSetMic) {
            return function (id) {
              syncEngineRef();
              if (joinDepth > 0 && id != null && id === lastAppliedMicId) {
                stats.redundantDeviceSwitchSkipped += 1;
                return Promise.resolve();
              }
              return Promise.resolve(origSetMic.apply(this, arguments)).then(
                function (res) {
                  lastEngineRef = (rtcSdk.RtcApi && rtcSdk.RtcApi.engine) || null;
                  lastAppliedMicId = id;
                  return res;
                },
                function (err) {
                  lastAppliedMicId = null;
                  throw err;
                },
              );
            };
          },
          restoreFns,
        );
      }

      if (rtcSdk && typeof rtcSdk.setRtcApi === 'function') {
        saveAndPatchMethod(
          rtcSdk,
          'setRtcApi',
          function (origSetApi) {
            return function (nextType) {
              var prevApi = this.RtcApi;
              var prevType = this.RtcType;
              resetAppliedDevices();
              if (prevApi && (!nextType || nextType !== prevType)) {
                invalidateDeviceCache();
              }
              return origSetApi.apply(this, arguments);
            };
          },
          restoreFns,
        );
      }

      if (rtcManager && typeof rtcManager.getAllDevices === 'function') {
        saveAndPatchMethod(
          rtcManager,
          'getAllDevices',
          function (origMgrGetAll) {
            return function (cb, forceLog) {
              var sd = this.setting_data || {};
              if (
                !cb &&
                deviceCache.mic &&
                nowFn() - deviceCache.at < DEVICE_CACHE_TTL_MS &&
                Array.isArray(sd.micDevices) &&
                sd.micDevices.length > 0 &&
                Array.isArray(sd.voiceDevices) &&
                sd.voiceDevices.length > 0 &&
                devicesSignature(sd.micDevices, sd.voiceDevices) === deviceCache.sig
              ) {
                this._firstInitAllDevice = true;
                stats.deviceEnumCached += 1;
                return Promise.resolve([cloneDeviceList(deviceCache.mic), cloneDeviceList(deviceCache.voice)]);
              }
              if (!cb && mgrInflight) {
                stats.deviceEnumCached += 1;
                return mgrInflight;
              }
              var p = Promise.resolve(origMgrGetAll.apply(this, arguments)).then(
                function (res) {
                  var updated = rtcManager && rtcManager.setting_data;
                  if (
                    updated &&
                    Array.isArray(updated.micDevices) &&
                    Array.isArray(updated.voiceDevices) &&
                    (updated.micDevices.length || updated.voiceDevices.length)
                  ) {
                    updateDeviceCache(updated.micDevices, updated.voiceDevices);
                  } else if (Array.isArray(res) && Array.isArray(res[0]) && Array.isArray(res[1])) {
                    updateDeviceCache(res[0], res[1]);
                  } else if (updated) {
                    recordDeviceCount(updated.micDevices, updated.voiceDevices);
                  }
                  return res;
                },
              );
              if (!cb) {
                mgrInflight = p.finally(function () {
                  mgrInflight = null;
                });
              }
              return p;
            };
          },
          restoreFns,
        );
      }

      function buildDeviceChangeGuard(origDevChange) {
        return function (e) {
          invalidateDeviceCache();
          forceNextSdkEnum = true;
          if (e === false) {
            if (rtcManager) rtcManager._firstInitAllDevice = false;
            return rtcManager && typeof rtcManager.getAllDevices === 'function'
              ? rtcManager.getAllDevices(null, false)
              : undefined;
          }
          if (!rtcManager || typeof rtcManager.getAllDevices !== 'function') {
            return typeof origDevChange === 'function' ? origDevChange.apply(this, arguments) : undefined;
          }
          return Promise.resolve(rtcManager.getAllDevices(null, true)).then(function () {
            var sd = rtcManager.setting_data || {};
            var micList = Array.isArray(sd.micDevices) ? sd.micDevices : [];
            var voiceList = Array.isArray(sd.voiceDevices) ? sd.voiceDevices : [];
            recordDeviceCount(micList, voiceList);

            var voiceIntact =
              !sd.curVoiceId ||
              voiceList.some(function (d) {
                return d && d.deviceId === sd.curVoiceId;
              });
            var micIntact =
              !sd.curMicId ||
              micList.some(function (d) {
                return d && d.deviceId === sd.curMicId;
              });

            var tasks = [];
            if (voiceIntact) {
              if (sd.curVoiceId) stats.spuriousDeviceResetSkipped += 1;
            } else {
              lastAppliedVoiceId = null;
              if (typeof rtcManager.changeVoiceDevice === 'function') {
                tasks.push(
                  Promise.resolve(rtcManager.changeVoiceDevice(sd.curVoiceId)).catch(function () {}),
                );
              }
            }

            if (micIntact) {
              if (sd.curMicId) stats.spuriousDeviceResetSkipped += 1;
            } else {
              lastAppliedMicId = null;
              if (typeof rtcManager.changeMicDevice === 'function') {
                tasks.push(
                  Promise.resolve(rtcManager.changeMicDevice(sd.curMicId)).catch(function () {}),
                );
              }
            }

            return tasks.length ? Promise.all(tasks) : undefined;
          });
        };
      }

      var hasNativeDeviceSync = Boolean(rtcManager && typeof rtcManager._runDeviceChangeSync === 'function');

      function buildNativeDeviceChangeDelegator(origDevChange) {
        return function (e) {
          if (e === false) {
            invalidateDeviceCache();
            forceNextSdkEnum = true;
            if (typeof origDevChange === 'function') {
              return origDevChange.apply(this, arguments);
            }
            if (rtcManager) rtcManager._firstInitAllDevice = false;
            return rtcManager && typeof rtcManager.getAllDevices === 'function'
              ? rtcManager.getAllDevices(null, false)
              : undefined;
          }
          // 1.64.0+ 自带 350ms 防抖、偏好设备记忆与 isAutoSync，保留原生防抖并在 _runDeviceChangeSync 真正执行时再清缓存
          if (typeof origDevChange === 'function') {
            return origDevChange.apply(this, arguments);
          }
          return rtcManager && typeof rtcManager._runDeviceChangeSync === 'function'
            ? rtcManager._runDeviceChangeSync()
            : undefined;
        };
      }

      if (hasNativeDeviceSync) {
        saveAndPatchMethod(
          rtcManager,
          '_runDeviceChangeSync',
          function (origRunSync) {
            return function () {
              invalidateDeviceCache();
              forceNextSdkEnum = true;
              lastAppliedVoiceId = null;
              lastAppliedMicId = null;
              return origRunSync.apply(this, arguments);
            };
          },
          restoreFns,
        );
      }

      var deviceChangeWrapper = hasNativeDeviceSync ? buildNativeDeviceChangeDelegator : buildDeviceChangeGuard;
      if (rtcManager && typeof rtcManager.devideChangeCallback === 'function') {
        saveAndPatchMethod(rtcManager, 'devideChangeCallback', deviceChangeWrapper, restoreFns);
      }
      if (eventBus) {
        patchEventBusListeners(eventBus, 'rtc-cb:devideChangeCallback', deviceChangeWrapper, restoreFns);
      }

      if (streamLimit && typeof streamLimit.prepareJoin === 'function') {
        saveAndPatchMethod(
          streamLimit,
          'prepareJoin',
          function (origPrepareJoin) {
            return function (e) {
              if (e && e.volc_stream_limit_enabled === false && !e.volc_stream_limit) {
                if (typeof this._reset === 'function') {
                  try {
                    this._reset();
                  } catch (err) {}
                }
                stats.streamLimitBypassed += 1;
                return Promise.resolve();
              }
              return origPrepareJoin.apply(this, arguments);
            };
          },
          restoreFns,
        );
      }

      if (rtcManager && typeof rtcManager.join === 'function') {
        saveAndPatchMethod(
          rtcManager,
          'join',
          function (origJoin) {
            return function (e, onOk, onErr) {
              var self = this;
              cancelPrewarmTimers();
              var startedAt = perfNowFn();
              var appId = e && e.app_id ? String(e.app_id) : '';
              var apiType = (rtcSdk && rtcSdk.RtcType) || 'volc_electron';
              if (appId && apiType) {
                writeSavedMeta({ apiType: apiType, appId: appId });
              }

              joinDepth += 1;
              stats.joinCount += 1;

              var preCheck = Promise.resolve();
              var api = rtcSdk && rtcSdk.RtcApi;
              if (
                api &&
                api.engine &&
                appId &&
                api._app_id &&
                String(api._app_id) !== appId &&
                typeof api.destroyEngine === 'function'
              ) {
                resetAppliedDevices();
                prewarmState = 'idle';
                preCheck = Promise.resolve(api.destroyEngine()).catch(function () {});
              }

              return preCheck
                .then(function () {
                  return origJoin.call(self, e, onOk, onErr);
                })
                .finally(function () {
                  joinDepth = Math.max(0, joinDepth - 1);
                  lastJoinMs = Math.round((perfNowFn() - startedAt) * 10) / 10;
                  if (rtcSdk && rtcSdk.RtcApi && rtcSdk.RtcApi.engine) {
                    prewarmState = 'warmed';
                  }
                });
            };
          },
          restoreFns,
        );
      }

      installed = true;
      return true;
    }

    function cancelPrewarmTimers() {
      if (prepareTimer) {
        clearTimeoutFn(prepareTimer);
        prepareTimer = null;
      }
      if (prewarmTimer) {
        clearTimeoutFn(prewarmTimer);
        prewarmTimer = null;
      }
      if (prewarmRestoreCleanup) {
        try {
          prewarmRestoreCleanup();
        } catch (err) {}
        prewarmRestoreCleanup = null;
      }
    }

    function prepareVoiceEarly() {
      if (!installed) return Promise.resolve({ skipped: 'not-installed' });
      if (!rtcSdk) resolveTargets();
      ensureSafeLogPathWrapper();
      if (win && typeof win.getRtcSdkLogPath === 'function' && !cachedLogPathObj) {
        Promise.resolve(win.getRtcSdkLogPath()).catch(function () {});
      }
      var meta = readSavedMeta();
      if (!meta || !meta.apiType || !rtcSdk) {
        return Promise.resolve({ skipped: meta ? 'no-rtc-sdk' : 'no-meta' });
      }
      if (!rtcSdk.RtcApi && !rtcSdk.isRtcConnected && typeof rtcSdk.setRtcApi === 'function') {
        return Promise.resolve(rtcSdk.setRtcApi(meta.apiType)).then(
          function () { return { ok: true, stage: 'api-loaded' }; },
          function () { return { ok: false, stage: 'api-load-failed' }; },
        );
      }
      return Promise.resolve({ ok: true, stage: 'already-loaded' });
    }

    function maybePrewarm() {
      if (!installed) return Promise.resolve({ skipped: 'not-installed' });
      if (!rtcSdk) resolveTargets();
      if (!rtcSdk) return Promise.resolve({ skipped: 'no-rtc-sdk' });
      var meta = readSavedMeta();
      if (!meta || !meta.apiType || !meta.appId) {
        prewarmState = 'skipped';
        return Promise.resolve({ skipped: 'no-meta' });
      }
      if (rtcSdk.isRtcConnected || (rtcSdk.RtcApi && rtcSdk.RtcApi.engine)) {
        prewarmState = rtcSdk.RtcApi && rtcSdk.RtcApi.engine ? 'warmed' : 'skipped';
        return Promise.resolve({ skipped: 'already-active' });
      }

      prewarmState = 'warming';
      var t0 = perfNowFn();
      ensureSafeLogPathWrapper();

      return (async function () {
        if (!rtcSdk.RtcApi && typeof rtcSdk.setRtcApi === 'function') {
          await Promise.resolve(rtcSdk.setRtcApi(meta.apiType));
        }
        if (!installed || rtcSdk.isRtcConnected || !rtcSdk.RtcApi) {
          prewarmState = 'skipped';
          return { skipped: 'aborted' };
        }
        if (rtcSdk.RtcApi.engine) {
          prewarmState = 'warmed';
          return { skipped: 'already-active' };
        }
        var logPathObj = cachedLogPathObj;
        if (!logPathObj && win && typeof win.getRtcSdkLogPath === 'function') {
          try {
            logPathObj = await Promise.resolve(win.getRtcSdkLogPath());
            if (logPathObj) cachedLogPathObj = logPathObj;
          } catch (err) {}
        }
        if (typeof rtcSdk.RtcApi.createClient === 'function') {
          await Promise.resolve(
            rtcSdk.RtcApi.createClient({
              app_id: meta.appId,
              logPathObj: logPathObj,
              isHostModeBanned: false,
            }),
          );
        }
        if (rtcManager && typeof rtcManager.getAllDevices === 'function') {
          await Promise.resolve(rtcManager.getAllDevices(null, false)).catch(function () {});
        } else if (typeof rtcSdk.getAllDevices === 'function') {
          await Promise.resolve(rtcSdk.getAllDevices()).catch(function () {});
        }
        prewarmState = 'warmed';
        prewarmMs = Math.round((perfNowFn() - t0) * 10) / 10;
        return { ok: true, prewarmMs: prewarmMs };
      })().catch(function (err) {
        prewarmState = 'failed';
        return { ok: false, error: String(err && err.message ? err.message : err) };
      });
    }

    function schedulePrewarm(delayMs) {
      cancelPrewarmTimers();
      if (typeof delayMs === 'number') {
        prewarmTimer = setTimeoutFn(function () {
          prewarmTimer = null;
          maybePrewarm();
        }, delayMs);
        return;
      }

      // 两阶段预热：先无阻塞加载日志路径与协议模块；等页面加载完成且用户操作短暂空闲后再初始化原生音频引擎。
      prepareTimer = setTimeoutFn(function () {
        prepareTimer = null;
        prepareVoiceEarly();
      }, 200);

      var doc = (win && win.document) || null;
      var settled = false;
      var cleanups = [];
      var idleMaxTimer = null;
      var loadTimeout = null;

      function cleanupGate() {
        if (loadTimeout) {
          clearTimeoutFn(loadTimeout);
          loadTimeout = null;
        }
        if (idleMaxTimer) {
          clearTimeoutFn(idleMaxTimer);
          idleMaxTimer = null;
        }
        while (cleanups.length) {
          var fn = cleanups.pop();
          try {
            fn();
          } catch (err) {}
        }
      }
      prewarmRestoreCleanup = cleanupGate;

      function fireStage2() {
        if (settled) return;
        settled = true;
        cleanupGate();
        prewarmRestoreCleanup = null;
        var run = function () {
          if (installed) maybePrewarm();
        };
        if (win && typeof win.requestIdleCallback === 'function') {
          try {
            win.requestIdleCallback(function () { run(); }, { timeout: 600 });
            return;
          } catch (err) {}
        }
        run();
      }

      function beginIdleWait() {
        if (settled || !installed) return;
        var quietMs = 1200;
        var bumpIdle = function () {
          if (settled) return;
          if (prewarmTimer) clearTimeoutFn(prewarmTimer);
          prewarmTimer = setTimeoutFn(function () {
            prewarmTimer = null;
            fireStage2();
          }, quietMs);
        };
        if (win && typeof win.addEventListener === 'function') {
          ['pointerdown', 'keydown', 'wheel'].forEach(function (evName) {
            win.addEventListener(evName, bumpIdle, { passive: true, capture: true });
            cleanups.push(function () {
              win.removeEventListener(evName, bumpIdle, { passive: true, capture: true });
            });
          });
        }
        idleMaxTimer = setTimeoutFn(function () {
          idleMaxTimer = null;
          fireStage2();
        }, 10000);
        bumpIdle();
      }

      if (doc && doc.readyState && doc.readyState !== 'complete' && win && typeof win.addEventListener === 'function') {
        var onLoad = function () {
          if (loadTimeout) {
            clearTimeoutFn(loadTimeout);
            loadTimeout = null;
          }
          beginIdleWait();
        };
        win.addEventListener('load', onLoad, { once: true });
        cleanups.push(function () {
          win.removeEventListener('load', onLoad, { once: true });
        });
        loadTimeout = setTimeoutFn(beginIdleWait, 7000);
      } else {
        beginIdleWait();
      }
    }

    function uninstall() {
      cancelPrewarmTimers();
      while (restoreFns.length) {
        var fn = restoreFns.pop();
        try {
          fn();
        } catch (err) {}
      }
      invalidateDeviceCache();
      resetAppliedDevices();
      joinDepth = 0;
      installed = false;
    }

    return {
      install: install,
      uninstall: uninstall,
      prepareVoiceEarly: prepareVoiceEarly,
      maybePrewarm: maybePrewarm,
      schedulePrewarm: schedulePrewarm,
      invalidateDeviceCache: invalidateDeviceCache,
      findStreamLimit: function () {
        resolveTargets();
        return streamLimit;
      },
      findRtcManager: function () {
        resolveTargets();
        return rtcManager;
      },
      getStats: function () {
        return Object.assign({}, stats, {
          installed: installed,
          prewarmState: prewarmState,
          prewarmMs: prewarmMs,
          lastJoinMs: lastJoinMs,
          deviceCount: deviceCount,
        });
      },
    };
  }

  function createRenderOptimizer(opts) {
    opts = opts || {};
    var win = opts.win || (typeof window !== 'undefined' ? window : null);
    var doc = opts.document || (win && win.document) || null;
    var nowFn = opts.nowFn || Date.now;
    var setTimeoutFn = opts.setTimeoutFn || setTimeout;
    var clearTimeoutFn = opts.clearTimeoutFn || clearTimeout;

    var restoreFns = [];
    var installed = false;
    var backgroundFlag = false;
    var styleNode = null;
    var imgObserver = null;
    var sharedObserverDispose = null;
    var usingSharedObserver = false;
    var imgTimer = null;
    var initImgTimer = null;
    var pendingNodes = [];
    var lastLevels = Object.create(null);
    var stats = { volumeUpdatesSkipped: 0, imagesAsyncTagged: 0 };

    function isBackground() {
      if (typeof opts.isBackground === 'function') {
        try {
          if (opts.isBackground()) return true;
        } catch (err) {}
      }
      return Boolean(backgroundFlag || (doc && doc.hidden));
    }

    function syncCssPauseClass(isBg) {
      backgroundFlag = Boolean(isBg);
      if (!doc || !doc.documentElement || !doc.documentElement.classList) return;
      if (backgroundFlag || doc.hidden) {
        doc.documentElement.classList.add('bhchat-perf-bg');
      } else {
        doc.documentElement.classList.remove('bhchat-perf-bg');
      }
    }

    function shouldSkipForegroundUpdate(list, now) {
      if (!Array.isArray(list)) return false;
      var activeUids = Object.create(null);
      var needsEmit = false;
      var i;
      for (i = 0; i < list.length; i += 1) {
        var entry = list[i];
        if (!entry || !entry.uid) continue;
        var uid = String(entry.uid);
        var lvl = Number(entry.level) || 0;
        activeUids[uid] = lvl;
        var prev = lastLevels[uid];
        if (!prev) {
          needsEmit = true;
        } else if ((prev.level > 0) !== (lvl > 0)) {
          needsEmit = true;
        } else if (Math.abs(lvl - prev.level) > VOLUME_DEADBAND_DELTA) {
          needsEmit = true;
        } else if (lvl > 0 && now - prev.at >= VOLUME_DEADBAND_MS) {
          needsEmit = true;
        }
      }
      var prevKeys = Object.keys(lastLevels);
      for (i = 0; i < prevKeys.length; i += 1) {
        if (activeUids[prevKeys[i]] === undefined) {
          needsEmit = true;
          break;
        }
      }
      if (!needsEmit) {
        return true;
      }
      lastLevels = Object.create(null);
      var newKeys = Object.keys(activeUids);
      for (i = 0; i < newKeys.length; i += 1) {
        var k = newKeys[i];
        lastLevels[k] = { level: activeUids[k], at: now };
      }
      return false;
    }

    function tagAsyncImages(nodes) {
      if (!nodes || !nodes.length) return;
      var visited = 0;
      for (var i = 0; i < nodes.length && visited < 400; i += 1) {
        var node = nodes[i];
        if (!node || node.nodeType !== 1) continue;
        if (node.tagName === 'IMG') {
          visited += 1;
          if (!node.getAttribute('decoding')) {
            node.setAttribute('decoding', 'async');
            stats.imagesAsyncTagged += 1;
          }
        } else if (typeof node.querySelectorAll === 'function') {
          var imgs = node.querySelectorAll('img:not([decoding])');
          for (var j = 0; j < imgs.length && visited < 400; j += 1) {
            visited += 1;
            imgs[j].setAttribute('decoding', 'async');
            stats.imagesAsyncTagged += 1;
          }
        }
      }
    }

    function install() {
      if (installed) return true;
      var rtcManager = findRtcManager(win, opts);
      var eventBus = findEventBus(win, opts);

      function buildVolumeWrapper(origVolCb) {
        return function (list) {
          if (isBackground()) {
            if (rtcManager && typeof rtcManager.checkSystemAudioAttenuation === 'function') {
              try {
                rtcManager.checkSystemAudioAttenuation(list);
              } catch (err) {}
            }
            stats.volumeUpdatesSkipped += 1;
            return;
          }
          if (shouldSkipForegroundUpdate(list, nowFn())) {
            stats.volumeUpdatesSkipped += 1;
            return;
          }
          return typeof origVolCb === 'function' ? origVolCb.apply(this, arguments) : undefined;
        };
      }

      if (rtcManager && typeof rtcManager.volumeIndicatorCallback === 'function') {
        saveAndPatchMethod(rtcManager, 'volumeIndicatorCallback', buildVolumeWrapper, restoreFns);
      }
      if (eventBus) {
        patchEventBusListeners(eventBus, 'rtc-cb:volumeIndicatorCallback', buildVolumeWrapper, restoreFns);
      }

      var cssText =
        'html.bhchat-perf-bg *{animation-play-state:paused!important;transition-duration:0s!important}' +
        'html.bhchat-perf-bg video,html.bhchat-perf-bg canvas,' +
        'html.bhchat-perf-bg .cpt-screen-share-occupy,html.bhchat-perf-bg .cpt-screen-share-occupy *{animation-play-state:running!important;transition-duration:initial!important}';
      if (win && win.BHChat && typeof win.BHChat.injectCSS === 'function') {
        styleNode = win.BHChat.injectCSS(cssText, 'perf-tune-bg');
      } else if (doc && doc.head && typeof doc.createElement === 'function') {
        styleNode = doc.createElement('style');
        styleNode.setAttribute('data-bhchat-plugin', 'perf-tune-bg');
        styleNode.textContent = cssText;
        doc.head.appendChild(styleNode);
      }

      if (doc && typeof doc.querySelectorAll === 'function') {
        if (opts.deferImageTag === false) {
          tagAsyncImages([doc.documentElement || doc]);
        } else {
          initImgTimer = setTimeoutFn(function () {
            initImgTimer = null;
            if (installed && doc && typeof doc.querySelectorAll === 'function') {
              tagAsyncImages([doc.documentElement || doc]);
            }
          }, 250);
        }
      }

      usingSharedObserver = false;
      sharedObserverDispose = null;
      var sharedDom = win && win.BHChat && win.BHChat.dom;
      if (sharedDom && typeof sharedDom.observe === 'function') {
        try {
          var disposeShared = sharedDom.observe(
            function (addedElements) {
              if (!installed || !addedElements) return;
              var list =
                typeof addedElements.length === 'number'
                  ? addedElements
                  : typeof Array.from === 'function'
                    ? Array.from(addedElements)
                    : [];
              if (list.length > 0) {
                tagAsyncImages(list);
              }
            },
            { debounceMs: IMG_MUTATION_DEBOUNCE_MS },
          );
          if (typeof disposeShared === 'function') {
            sharedObserverDispose = disposeShared;
            usingSharedObserver = true;
          }
        } catch (err) {
          sharedObserverDispose = null;
          usingSharedObserver = false;
        }
      }

      if (!usingSharedObserver) {
        var MutationObs = (win && win.MutationObserver) || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
        if (MutationObs && doc && (doc.body || doc.documentElement)) {
          imgObserver = new MutationObs(function (mutations) {
            for (var i = 0; i < mutations.length; i += 1) {
              var added = mutations[i].addedNodes;
              if (!added) continue;
              for (var j = 0; j < added.length; j += 1) {
                if (added[j] && added[j].nodeType === 1) {
                  pendingNodes.push(added[j]);
                }
              }
            }
            if (!imgTimer && pendingNodes.length > 0) {
              imgTimer = setTimeoutFn(function () {
                imgTimer = null;
                var batch = pendingNodes.splice(0, pendingNodes.length);
                tagAsyncImages(batch);
              }, IMG_MUTATION_DEBOUNCE_MS);
            }
          });
          try {
            imgObserver.observe(doc.body || doc.documentElement, { childList: true, subtree: true });
          } catch (err) {}
        }
      }

      syncCssPauseClass(doc && doc.hidden);
      installed = true;
      return true;
    }

    function uninstall() {
      while (restoreFns.length) {
        var fn = restoreFns.pop();
        try {
          fn();
        } catch (err) {}
      }
      if (sharedObserverDispose) {
        try {
          sharedObserverDispose();
        } catch (err) {}
        sharedObserverDispose = null;
      }
      usingSharedObserver = false;
      if (imgObserver) {
        try {
          imgObserver.disconnect();
        } catch (err) {}
        imgObserver = null;
      }
      if (initImgTimer) {
        clearTimeoutFn(initImgTimer);
        initImgTimer = null;
      }
      if (imgTimer) {
        clearTimeoutFn(imgTimer);
        imgTimer = null;
      }
      pendingNodes.length = 0;
      if (doc && doc.documentElement && doc.documentElement.classList) {
        doc.documentElement.classList.remove('bhchat-perf-bg');
      }
      if (styleNode && styleNode.parentNode) {
        try {
          styleNode.parentNode.removeChild(styleNode);
        } catch (err) {}
      }
      styleNode = null;
      lastLevels = Object.create(null);
      installed = false;
    }

    return {
      install: install,
      uninstall: uninstall,
      setBackground: syncCssPauseClass,
      getStats: function () {
        return Object.assign({}, stats, {
          installed: installed,
          background: isBackground(),
          usingSharedObserver: usingSharedObserver,
        });
      },
    };
  }

  function createDomTrimmer(opts) {
    opts = opts || {};
    var win = opts.win || (typeof window !== 'undefined' ? window : null);
    var doc = opts.document || (win && win.document) || null;
    var setIntervalFn = opts.setIntervalFn || setInterval;
    var clearIntervalFn = opts.clearIntervalFn || clearInterval;
    var intervalMs =
      typeof opts.intervalMs === 'number' && opts.intervalMs > 0 ? opts.intervalMs : DOM_TRIM_INTERVAL_MS;

    var initialMode =
      typeof opts.mode === 'string'
        ? opts.mode === 'B' || opts.mode === 'C'
          ? opts.mode
          : 'A'
        : normalizeSettings(opts.settings).mode;
    var mode = initialMode;
    var limit = DOM_TRIM_LIMITS_BY_MODE[mode] || DOM_TRIM_LIMITS_BY_MODE.A;
    var installed = false;
    var styleNode = null;
    var cssInjected = false;
    var trimInterval = null;
    var stats = {
      messagesTrimmed: 0,
      skippedScrollingUp: 0,
    };

    var MESSAGE_LIST_KEYS = [
      'cur_channel_msg_list',
      'cur_msg_list',
      'msg_list',
      'message_list',
      'channel_msg_list',
      'chat_msg_list',
      'im_msg_list',
    ];

    function isMessageLike(item) {
      if (!item || typeof item !== 'object') return false;
      return (
        item.msg_id !== undefined ||
        item.id !== undefined ||
        item.timestamp !== undefined ||
        item.content !== undefined
      );
    }

    function looksLikeMessageArray(arr) {
      if (!Array.isArray(arr) || arr.length === 0) return false;
      return isMessageLike(arr[0]) || isMessageLike(arr[arr.length - 1]);
    }

    function findMessageArrayInObj(obj) {
      if (!obj || typeof obj !== 'object') return null;
      for (var i = 0; i < MESSAGE_LIST_KEYS.length; i += 1) {
        var key = MESSAGE_LIST_KEYS[i];
        var val = null;
        try {
          val = obj[key];
        } catch (err) {
          val = null;
        }
        if (looksLikeMessageArray(val)) return val;
      }
      return null;
    }

    function resolveMessageList() {
      if (typeof opts.getMessageList === 'function') {
        try {
          var custom = opts.getMessageList();
          if (Array.isArray(custom)) return custom;
        } catch (err) {}
        return null;
      }
      var store = null;
      try {
        store =
          opts.store ||
          (win && win.BHChat && typeof win.BHChat.getStore === 'function' ? win.BHChat.getStore() : null);
      } catch (err) {
        store = null;
      }
      if (!store) return null;

      var state = store.state;
      if (state && typeof state === 'object') {
        var direct = findMessageArrayInObj(state);
        if (direct) return direct;
        var modKeys = Object.keys(state);
        for (var i = 0; i < modKeys.length; i += 1) {
          var sub = null;
          try {
            sub = state[modKeys[i]];
          } catch (err) {
            sub = null;
          }
          if (sub && typeof sub === 'object' && !Array.isArray(sub)) {
            var nested = findMessageArrayInObj(sub);
            if (nested) return nested;
          }
        }
      }

      if (store.getters && typeof store.getters === 'object') {
        var fromGetter = findMessageArrayInObj(store.getters);
        if (fromGetter) return fromGetter;
      }
      return null;
    }

    function resolveScrollContainer() {
      if (typeof opts.getScrollContainer === 'function') {
        try {
          return opts.getScrollContainer() || null;
        } catch (err) {
          return null;
        }
      }
      if (!doc || typeof doc.querySelectorAll !== 'function') return null;
      var selectors = [
        '[class*="message-list"]',
        '[class*="chat-list"]',
        '[class*="msg-list"]',
        '.chat-scroll-container',
        '.message-scroll',
      ];
      for (var i = 0; i < selectors.length; i += 1) {
        var nodes = null;
        try {
          nodes = doc.querySelectorAll(selectors[i]);
        } catch (err) {
          nodes = null;
        }
        if (!nodes || !nodes.length) continue;
        for (var j = 0; j < nodes.length; j += 1) {
          var el = nodes[j];
          if (
            el &&
            typeof el.scrollHeight === 'number' &&
            typeof el.clientHeight === 'number' &&
            typeof el.scrollTop === 'number' &&
            el.clientHeight > 0 &&
            el.scrollHeight >= el.clientHeight
          ) {
            return el;
          }
        }
      }
      return null;
    }

    function injectTrimStyle() {
      if (styleNode) {
        cssInjected = true;
        return;
      }
      var cssText =
        '.chat-message-item,.message-item,.im-message-item,.msg-item,' +
        '[class*="message-list"]>[class*="item"],[class*="chat-list"]>[class*="item"]{' +
        'content-visibility:auto;contain-intrinsic-size:auto 56px}' +
        '[class*="modal"],[class*="modal"] *,[class*="dialog"],[class*="dialog"] *,' +
        '[class*="popup"],[class*="popup"] *,[class*="popover"],[class*="popover"] *,' +
        '[class*="tooltip"],[class*="tooltip"] *,[class*="dropdown"],[class*="dropdown"] *,' +
        '[class*="floating"],[class*="floating"] *,[class*="hover-card"],[class*="hover-card"] *,' +
        '[class*="user-card"],[class*="user-card"] *,.cpt-screen-share-occupy,.cpt-screen-share-occupy *,' +
        'video,canvas{content-visibility:visible!important;contain-intrinsic-size:auto!important}';
      if (win && win.BHChat && typeof win.BHChat.injectCSS === 'function') {
        styleNode = win.BHChat.injectCSS(cssText, DOM_TRIM_STYLE_ID);
      } else if (doc && doc.head && typeof doc.createElement === 'function') {
        styleNode = doc.createElement('style');
        styleNode.setAttribute('data-bhchat-plugin', DOM_TRIM_STYLE_ID);
        styleNode.textContent = cssText;
        doc.head.appendChild(styleNode);
      }
      cssInjected = Boolean(styleNode);
    }

    function removeTrimStyle() {
      if (styleNode && styleNode.parentNode) {
        try {
          styleNode.parentNode.removeChild(styleNode);
        } catch (err) {}
      }
      styleNode = null;
      cssInjected = false;
    }

    function setMode(nextModeOrSettings) {
      var nextMode =
        typeof nextModeOrSettings === 'string'
          ? nextModeOrSettings === 'B' || nextModeOrSettings === 'C'
            ? nextModeOrSettings
            : 'A'
          : normalizeSettings(nextModeOrSettings).mode;
      mode = nextMode;
      limit = DOM_TRIM_LIMITS_BY_MODE[mode] || DOM_TRIM_LIMITS_BY_MODE.A;
      return limit;
    }

    function trimNow(trimOpts) {
      var targetLimit =
        trimOpts && typeof trimOpts.limit === 'number' && trimOpts.limit > 0 ? trimOpts.limit : limit;
      var list = resolveMessageList();
      if (!Array.isArray(list)) {
        return { trimmed: 0, skipped: false, reason: 'no-list' };
      }
      if (list.length <= targetLimit) {
        return { trimmed: 0, skipped: false, reason: 'within-limit' };
      }
      var scroller = resolveScrollContainer();
      if (
        scroller &&
        typeof scroller.scrollHeight === 'number' &&
        typeof scroller.scrollTop === 'number' &&
        typeof scroller.clientHeight === 'number'
      ) {
        var distanceToBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
        if (distanceToBottom > DOM_TRIM_SCROLL_BOTTOM_THRESHOLD) {
          stats.skippedScrollingUp += 1;
          return { trimmed: 0, skipped: true, reason: 'scrolling-up' };
        }
      }
      var excess = list.length - targetLimit;
      if (excess <= 0) {
        return { trimmed: 0, skipped: false, reason: 'within-limit' };
      }
      list.splice(0, excess);
      stats.messagesTrimmed += excess;
      return { trimmed: excess, skipped: false, remaining: list.length };
    }

    function install() {
      if (installed) return true;
      injectTrimStyle();
      if (!trimInterval) {
        trimInterval = setIntervalFn(function () {
          if (!installed) return;
          try {
            trimNow();
          } catch (err) {}
        }, intervalMs);
      }
      installed = true;
      return true;
    }

    function uninstall() {
      if (trimInterval) {
        clearIntervalFn(trimInterval);
        trimInterval = null;
      }
      removeTrimStyle();
      installed = false;
    }

    return {
      install: install,
      uninstall: uninstall,
      setMode: setMode,
      trimNow: trimNow,
      getStats: function () {
        return {
          installed: installed,
          mode: mode,
          limit: limit,
          messagesTrimmed: stats.messagesTrimmed,
          skippedScrollingUp: stats.skippedScrollingUp,
          cssInjected: cssInjected,
        };
      },
    };
  }

  var winStateRegistry = [];

  function subscribeMainWindowState(electronApi, cb) {
    if (!electronApi || typeof electronApi.onMainWindowState !== 'function' || typeof cb !== 'function') {
      return function () {};
    }
    var entry = null;
    for (var i = 0; i < winStateRegistry.length; i += 1) {
      if (winStateRegistry[i].api === electronApi) {
        entry = winStateRegistry[i];
        break;
      }
    }
    if (!entry) {
      entry = { api: electronApi, subs: [] };
      winStateRegistry.push(entry);
      electronApi.onMainWindowState(function (_event, state) {
        var list = entry.subs.slice();
        for (var j = 0; j < list.length; j += 1) {
          try {
            list[j](state);
          } catch (err) {}
        }
      });
    }
    entry.subs.push(cb);
    return function () {
      var idx = entry.subs.indexOf(cb);
      if (idx !== -1) entry.subs.splice(idx, 1);
    };
  }

  function createScheduler(opts) {
    opts = opts || {};
    var win = opts.win || (typeof window !== 'undefined' ? window : null);
    var doc = opts.document || (win && win.document) || null;
    var electronApi = opts.electronAPI || (win && win.electronAPI) || null;
    var nowFn = opts.nowFn || Date.now;
    var setIntervalFn = opts.setIntervalFn || setInterval;
    var clearIntervalFn = opts.clearIntervalFn || clearInterval;
    var setTimeoutFn = opts.setTimeoutFn || setTimeout;
    var clearTimeoutFn = opts.clearTimeoutFn || clearTimeout;

    var settings = normalizeSettings(opts.settings);
    var installed = false;
    var installGen = 0;
    var lastActivityAt = nowFn();
    var lastActivityTouchAt = 0;
    var lastLightReclaimAt = 0;
    var lastTrimAt = 0;
    var lastIsBg = Boolean(doc && doc.hidden);
    var ecoQosActive = false;
    var bgInterval = null;
    var blurCheckTimer = null;
    var listenerCleanups = [];
    var registeredEvents = [];
    var stats = { bgTrims: 0, bgLightReclaims: 0, ecoQosToggles: 0 };

    function syncEcoQos(shouldEnable) {
      var next = Boolean(shouldEnable);
      if (next === ecoQosActive) return;
      ecoQosActive = next;
      stats.ecoQosToggles += 1;
      if (typeof opts.onEcoQosChange === 'function') {
        try {
          opts.onEcoQosChange(ecoQosActive);
        } catch (err) {}
      }
    }

    function setSettings(next) {
      settings = normalizeSettings(next);
      if (!settings.ecoQos) {
        syncEcoQos(false);
      } else if (installed && lastIsBg) {
        syncEcoQos(true);
      }
    }

    function recordActivity() {
      var now = nowFn();
      if (lastActivityTouchAt && now - lastActivityTouchAt < ACTIVITY_THROTTLE_MS) return;
      lastActivityTouchAt = now;
      lastActivityAt = now;
    }

    function isTrayHidden(winState) {
      return Boolean(winState && (winState.hidden === true || winState.visible === false));
    }

    function clearBlurCheck() {
      if (!blurCheckTimer) return;
      clearTimeoutFn(blurCheckTimer);
      blurCheckTimer = null;
    }

    function scheduleBlurCheck(delayMs) {
      clearBlurCheck();
      blurCheckTimer = setTimeoutFn(function () {
        blurCheckTimer = null;
        if (installed) {
          runBackgroundCycle().catch(function () {});
        }
      }, delayMs);
    }

    function evaluateBgTrim(winState) {
      if (!settings.bgTrim) {
        return Promise.resolve({ trimmed: false, reason: 'disabled' });
      }
      var trayHidden = isTrayHidden(winState);
      if (!winState || (!trayHidden && !winState.minimized)) {
        return Promise.resolve({ trimmed: false, reason: 'foreground-visible' });
      }
      var policy = TRIM_POLICY_BY_MODE[settings.mode] || TRIM_POLICY_BY_MODE.A;
      if (policy.trayOnly && !trayHidden) {
        return Promise.resolve({ trimmed: false, reason: 'tray-only-mode' });
      }
      var now = nowFn();
      if (policy.idleMs > 0 && now - lastActivityAt < policy.idleMs) {
        return Promise.resolve({ trimmed: false, reason: 'idle-threshold-not-met' });
      }
      if (lastTrimAt && now - lastTrimAt < policy.cooldownMs) {
        return Promise.resolve({ trimmed: false, reason: 'cooldown' });
      }

      lastTrimAt = now;
      stats.bgTrims += 1;
      if (typeof opts.onTrimWorkingSet !== 'function') {
        return Promise.resolve({ trimmed: true });
      }
      return Promise.resolve(opts.onTrimWorkingSet()).then(
        function (res) {
          return { trimmed: true, result: res };
        },
        function (err) {
          return { trimmed: false, error: String(err && err.message ? err.message : err) };
        },
      );
    }

    function runBackgroundCycle() {
      var gen = installGen;
      var getWinState = typeof opts.getWindowState === 'function' ? opts.getWindowState : function () { return null; };
      return Promise.resolve(getWinState()).then(function (winState) {
        if (gen !== installGen) {
          return { skipped: 'uninstalled' };
        }
        var docHidden = Boolean(doc && doc.hidden);
        var isBg = Boolean(docHidden || isTrayHidden(winState) || (winState && winState.minimized));
        lastIsBg = isBg;
        syncEcoQos(Boolean(settings.ecoQos && isBg));
        if (typeof opts.onBackgroundChange === 'function') {
          opts.onBackgroundChange(isBg);
        }
        if (!isBg) {
          stopBgLoop();
          return { skipped: 'foreground' };
        }
        if (installed) {
          startBgLoop();
        }
        var now = nowFn();
        var tasks = [];
        if (!lastLightReclaimAt || now - lastLightReclaimAt >= LIGHT_RECLAIM_COOLDOWN_MS) {
          lastLightReclaimAt = now;
          stats.bgLightReclaims += 1;
          if (typeof opts.onLightReclaim === 'function') {
            tasks.push(Promise.resolve(opts.onLightReclaim()).catch(function () {}));
          }
        }
        tasks.push(evaluateBgTrim(winState));
        return Promise.all(tasks);
      });
    }

    function startBgLoop() {
      if (bgInterval) return;
      bgInterval = setIntervalFn(function () {
        runBackgroundCycle().catch(function () {});
      }, BG_CHECK_INTERVAL_MS);
    }

    function stopBgLoop() {
      if (!bgInterval) return;
      clearIntervalFn(bgInterval);
      bgInterval = null;
    }

    function install() {
      if (installed) return true;
      var events = ['pointerdown', 'keydown', 'wheel'];
      registeredEvents = events.slice();
      if (win && typeof win.addEventListener === 'function') {
        for (var i = 0; i < events.length; i += 1) {
          (function (evName) {
            win.addEventListener(evName, recordActivity, { passive: true, capture: true });
            listenerCleanups.push(function () {
              win.removeEventListener(evName, recordActivity, { passive: true, capture: true });
            });
          })(events[i]);
        }

        var onFocus = function () {
          clearBlurCheck();
          recordActivity();
          runBackgroundCycle().catch(function () {});
        };
        var onBlur = function () {
          scheduleBlurCheck(BLUR_CHECK_DELAY_MS);
        };
        win.addEventListener('focus', onFocus);
        win.addEventListener('blur', onBlur);
        listenerCleanups.push(function () {
          win.removeEventListener('focus', onFocus);
          win.removeEventListener('blur', onBlur);
        });
      }

      if (doc && typeof doc.addEventListener === 'function') {
        var onVis = function () {
          if (doc.hidden) {
            startBgLoop();
            runBackgroundCycle().catch(function () {});
          } else {
            recordActivity();
            runBackgroundCycle().catch(function () {});
          }
        };
        doc.addEventListener('visibilitychange', onVis);
        listenerCleanups.push(function () {
          doc.removeEventListener('visibilitychange', onVis);
        });
      }

      if (electronApi && typeof electronApi.onMainWindowState === 'function') {
        var unsubWinState = subscribeMainWindowState(electronApi, function (state) {
          if (!installed) return;
          if (state === 'hide' || state === 'hidden' || state === 'minimize') {
            clearBlurCheck();
            startBgLoop();
            runBackgroundCycle().catch(function () {});
          } else if (state === 'show' || state === 'restore' || state === 'focus') {
            clearBlurCheck();
            recordActivity();
            runBackgroundCycle().catch(function () {});
          } else if (state === 'blur') {
            scheduleBlurCheck(BLUR_CHECK_DELAY_MS);
          }
        });
        listenerCleanups.push(unsubWinState);
      }

      installed = true;
      if (doc && doc.hidden) {
        startBgLoop();
      }
      runBackgroundCycle().catch(function () {});
      return true;
    }

    function uninstall() {
      installGen += 1;
      clearBlurCheck();
      stopBgLoop();
      syncEcoQos(false);
      while (listenerCleanups.length) {
        var fn = listenerCleanups.pop();
        try {
          fn();
        } catch (err) {}
      }
      lastIsBg = false;
      installed = false;
    }

    return {
      install: install,
      uninstall: uninstall,
      setSettings: setSettings,
      recordActivity: recordActivity,
      evaluateBgTrim: evaluateBgTrim,
      tickNow: runBackgroundCycle,
      getRegisteredEvents: function () {
        return registeredEvents.slice();
      },
      getStats: function () {
        return Object.assign({}, stats, {
          installed: installed,
          bgLoopRunning: Boolean(bgInterval),
          isBg: lastIsBg,
          ecoQosActive: ecoQosActive,
        });
      },
    };
  }

  function createScreenShareHook(opts) {
    opts = opts || {};
    var win = opts.win || (typeof window !== 'undefined' ? window : null);
    var installed = false;
    var restoreFns = [];
    var stats = {
      screenShareBoosts: 0,
    };

    function install() {
      if (installed) return true;
      var streamLimit =
        opts.streamLimit ||
        probeWebpackModule(
          win,
          function (c) {
            return (
              c &&
              typeof c === 'object' &&
              typeof c.prepareJoin === 'function' &&
              typeof c.beforePublishScreen === 'function'
            );
          },
          ['VOLC_STREAM_LIMIT_FULL', 'prepareJoin', 'beforePublishScreen'],
          opts.cacheKey ? opts : Object.assign({}, opts, { cacheKey: 'perf-tune:streamLimit' }),
        );
      if (!streamLimit || typeof streamLimit.beforePublishScreen !== 'function') {
        return false;
      }
      saveAndPatchMethod(
        streamLimit,
        'beforePublishScreen',
        function (origBeforePublish) {
          return function () {
            if (typeof opts.onScreenShareStart === 'function') {
              try {
                opts.onScreenShareStart();
                stats.screenShareBoosts += 1;
              } catch (err) {}
            }
            return origBeforePublish.apply(this, arguments);
          };
        },
        restoreFns,
      );
      installed = true;
      return true;
    }

    function uninstall() {
      while (restoreFns.length) {
        var fn = restoreFns.pop();
        try {
          fn();
        } catch (err) {}
      }
      installed = false;
    }

    return {
      install: install,
      uninstall: uninstall,
      getStats: function () {
        return Object.assign({}, stats, { installed: installed });
      },
    };
  }

  function createController(opts) {
    opts = opts || {};
    var settings = normalizeSettings(opts.settings);
    var moduleSources = opts._moduleSources || Object.create(null);
    var sharedOpts = Object.assign({}, opts, { _moduleSources: moduleSources });
    var cachePatcher = createCachePatcher(Object.assign({}, sharedOpts, { settings: settings }));
    var writeCoalescer = createWriteCoalescer(sharedOpts);
    var voiceOptimizer = createVoiceOptimizer(sharedOpts);
    var renderOptimizer = createRenderOptimizer(sharedOpts);
    var domTrimmer = createDomTrimmer(Object.assign({}, sharedOpts, { settings: settings }));
    var screenShareHook = createScreenShareHook(sharedOpts);
    var wasBackground = false;
    var scheduler = createScheduler(
      Object.assign({}, sharedOpts, {
        settings: settings,
        onBackgroundChange: function (isBg) {
          var nextBg = Boolean(isBg);
          renderOptimizer.setBackground(nextBg);
          if (wasBackground && !nextBg && settings.domTrim) {
            try {
              domTrimmer.trimNow();
            } catch (err) {}
          }
          wasBackground = nextBg;
          if (typeof opts.onBackgroundChange === 'function') {
            try {
              opts.onBackgroundChange(nextBg);
            } catch (err) {}
          }
        },
        onEcoQosChange: function (enabled) {
          if (typeof opts.onEcoQosChange === 'function') {
            try {
              opts.onEcoQosChange(Boolean(enabled));
            } catch (err) {}
          }
        },
        onLightReclaim: function () {
          var list = [cachePatcher.pruneNow()];
          if (settings.domTrim) {
            try {
              domTrimmer.trimNow();
            } catch (err) {}
          }
          if (typeof opts.onLightReclaim === 'function') {
            list.push(Promise.resolve(opts.onLightReclaim()).catch(function () {}));
          }
          return Promise.all(list);
        },
      }),
    );

    var started = false;

    function applyToggleStates() {
      if (!started) return;
      if (settings.cacheGuard) {
        cachePatcher.install();
        cachePatcher.applyLimits(settings.mode);
      } else {
        cachePatcher.uninstall();
      }
      if (settings.writeCoalesce) writeCoalescer.install();
      else writeCoalescer.uninstall();

      if (settings.voiceBoost) voiceOptimizer.install();
      else voiceOptimizer.uninstall();

      if (settings.renderOpt) renderOptimizer.install();
      else renderOptimizer.uninstall();

      if (settings.domTrim) {
        domTrimmer.setMode(settings.mode);
        domTrimmer.install();
      } else {
        domTrimmer.uninstall();
      }

      if (settings.replacePriorityWorkers) screenShareHook.install();
      else screenShareHook.uninstall();

      scheduler.setSettings(settings);
    }

    function start() {
      if (started) return;
      started = true;
      applyToggleStates();
      scheduler.install();
      if (settings.voiceBoost && opts.autoPrewarm !== false) {
        voiceOptimizer.schedulePrewarm(typeof opts.prewarmDelayMs === 'number' ? opts.prewarmDelayMs : undefined);
      }
    }

    function stop() {
      if (!started) return;
      started = false;
      wasBackground = false;
      scheduler.uninstall();
      screenShareHook.uninstall();
      domTrimmer.uninstall();
      renderOptimizer.uninstall();
      voiceOptimizer.uninstall();
      writeCoalescer.uninstall();
      cachePatcher.uninstall();
    }

    function updateSettings(partial) {
      settings = normalizeSettings(Object.assign({}, settings, partial || {}));
      applyToggleStates();
      return Object.assign({}, settings);
    }

    function optimizeNow() {
      var list = [writeCoalescer.flush()];
      if (settings.cacheGuard) {
        list.push(cachePatcher.pruneNow({ force: true }));
      }
      if (settings.domTrim) {
        list.push(Promise.resolve(domTrimmer.trimNow()));
      }
      if (typeof opts.onLightReclaim === 'function') {
        list.push(Promise.resolve(opts.onLightReclaim()).catch(function () {}));
      }
      return Promise.all(list).then(function (results) {
        return { ok: true, results: results };
      });
    }

    function getDiagnostics() {
      var cs = cachePatcher.getStats();
      var ws = writeCoalescer.getStats();
      var vs = voiceOptimizer.getStats();
      var rs = renderOptimizer.getStats();
      var dt = domTrimmer.getStats();
      var ss = scheduler.getStats();
      return {
        version: VERSION,
        started: started,
        settings: Object.assign({}, settings),
        voice: vs,
        cache: cs,
        writes: ws,
        render: rs,
        domTrim: dt,
        scheduler: ss,
        screenShare: screenShareHook.getStats(),
        totalSavedOps:
          (vs.deviceEnumCached || 0) +
          (vs.spuriousDeviceResetSkipped || 0) +
          (vs.redundantDeviceSwitchSkipped || 0) +
          (vs.streamLimitBypassed || 0) +
          (ws.writesDeduped || 0) +
          (ws.writesCoalesced || 0) +
          (rs.volumeUpdatesSkipped || 0) +
          (cs.cachePruned || 0) +
          (dt.messagesTrimmed || 0),
      };
    }

    return {
      start: start,
      stop: stop,
      updateSettings: updateSettings,
      optimizeNow: optimizeNow,
      getDiagnostics: getDiagnostics,
      cachePatcher: cachePatcher,
      writeCoalescer: writeCoalescer,
      voiceOptimizer: voiceOptimizer,
      renderOptimizer: renderOptimizer,
      domTrimmer: domTrimmer,
      scheduler: scheduler,
    };
  }

  return {
    VERSION: VERSION,
    DEVICE_CACHE_TTL_MS: DEVICE_CACHE_TTL_MS,
    WRITE_COALESCE_MS: WRITE_COALESCE_MS,
    LIMITS_BY_MODE: LIMITS_BY_MODE,
    DOM_TRIM_LIMITS_BY_MODE: DOM_TRIM_LIMITS_BY_MODE,
    TRIM_POLICY_BY_MODE: TRIM_POLICY_BY_MODE,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    normalizeSettings: normalizeSettings,
    findRtcManager: findRtcManager,
    findEventBus: findEventBus,
    probeWebpackModule: probeWebpackModule,
    createCachePatcher: createCachePatcher,
    createWriteCoalescer: createWriteCoalescer,
    createVoiceOptimizer: createVoiceOptimizer,
    createRenderOptimizer: createRenderOptimizer,
    createDomTrimmer: createDomTrimmer,
    createScreenShareHook: createScreenShareHook,
    createScheduler: createScheduler,
    createController: createController,
  };
});
