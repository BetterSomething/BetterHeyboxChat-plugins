/**
 * 杂项修复：
 * 1. 语音包收藏显示修复（原 laughter-fav-fix）
 * 2. 输入/输出设备过多时，左下角设备菜单限制高度并可滚动
 * 3. 官方接口补上服务端新要求的 query `_rnd`（web 同款 RND16 AES-256-GCM，不改 body）
 * 4. 官方热更新缺陷修复：状态自检修复 + 备份修补/还原外层 app.asar
 * 5. 后台隐藏后“获焦不显示”（窗口隐身）自检与自动拉起
 *
 * 官方语音包平台收藏会 $emit('Refresh_User_Laughter')，由主界面 handleRefreshUserLaughter
 * 重新拉取 voice_packs。频道 IM 右键收藏只 commit SET_FAVORITE_VOICE_PACK_IDS，
 * 本插件在收藏与取消收藏后补发同一事件，不伪造协议。
 */
(function () {
  'use strict';

  var PLUGIN_ID = 'misc-fix';
  var STORAGE_KEY = 'settings';
  var AUDIO_CLASS = 'bhchat-misc-audio-list';
  var OFFICIAL_REFRESH_EVENT = 'Refresh_User_Laughter';
  var FAVORITE_IDS_MUTATION = 'SET_FAVORITE_VOICE_PACK_IDS';

  var DEFAULTS = {
    laughterFav: true,
    audioDeviceList: true,
    commentRnd: true,
    hotfixGuard: true,
    hiddenWindowFix: true,
  };

  var REFRESH_FALLBACK_MS = 3000;
  var WINDOW_REVEAL_DELAY_MS = 180;
  var WINDOW_REVEAL_COOLDOWN_MS = 1500;
  var WINDOW_REVEAL_BURST_RESET_MS = 10000;
  var WINDOW_REVEAL_MAX_CONSECUTIVE = 3;

  var settings = {
    laughterFav: DEFAULTS.laughterFav,
    audioDeviceList: DEFAULTS.audioDeviceList,
    commentRnd: DEFAULTS.commentRnd,
    hotfixGuard: DEFAULTS.hotfixGuard,
    hiddenWindowFix: DEFAULTS.hiddenWindowFix,
  };

  var RND16_KEY_B64 = 'HFFSTsqmvG3uGxPNXDQW+1VARfqgG4nT6LS1PX7F8NQ=';
  var RND16_AAD_TEXT = 'heybox-rnd:v16';
  var XIAOHEIHE_HOST_RE = /(?:^|\.)xiaoheihe\.cn$/i;
  var NONCE_RE = /^[0-9A-F]{32}$/;
  var TIME_RE = /^(0|[1-9]\d*)$/;
  var PATH_BAD_RE = /[\s?#\\]|[^\x21-\x7e]/;
  var lastCommentStatus = '等待官方接口请求…';
  var nodeCrypto = null;
  var rnd16KeyBuf = null;
  var rnd16AadBuf = null;

  var hotfixHelper = null;
  var hotfixHelperPath = '';
  var hotfixDiag = null;
  var hotfixStatusText = '尚未检测官方热更新状态';
  var hotfixAsarText = '尚未检测';
  var hotfixBusy = false;

  var windowFixBound = false;
  var windowFixStatus = '等待检测窗口激活状态…';
  var lastWinHideAt = 0;
  var lastWinShowAt = 0;
  var lastWinFocusAt = 0;
  var focusEventSeq = 0;
  var lastWinHealAt = 0;
  var consecutiveWinHeals = 0;
  var winHealCount = 0;
  var winRevealTimer = null;
  var winRevealInFlight = false;

  var storeNs = null;
  var hooked = false;
  var refreshTimer = null;
  var refreshInFlight = false;
  var pendingRefresh = null;
  var refreshSeq = 0;
  var hydrating = false;
  var hydrationClearScheduled = false;
  var lastStatus = '等待挂接客户端…';
  var lastRefreshAt = 0;
  var hookRetry = null;
  var storeUnsub = null;
  var origDispatch = null;
  var origCommit = null;
  var origEmit = null;
  var origFetch = null;
  var origXhrOpen = null;
  var origXhrSend = null;
  var hookedBus = null;
  var hookedStore = null;

  function getNs() {
    if (storeNs) return storeNs;
    if (window.BHChat && window.BHChat.storage && window.BHChat.storage.ns) {
      storeNs = window.BHChat.storage.ns(PLUGIN_ID);
    }
    return storeNs;
  }

  function applySettings(saved) {
    saved = saved && typeof saved === 'object' ? saved : {};
    var laughter =
      saved.laughterFav !== undefined ? saved.laughterFav : saved.enabled;
    settings = {
      laughterFav: laughter !== false,
      audioDeviceList: saved.audioDeviceList !== false,
      commentRnd: saved.commentRnd !== false,
      hotfixGuard: saved.hotfixGuard !== false,
      hiddenWindowFix: saved.hiddenWindowFix !== false,
    };
    return settings;
  }

  function loadSettings() {
    var ns = getNs();
    if (!ns) {
      settings = {
        laughterFav: DEFAULTS.laughterFav,
        audioDeviceList: DEFAULTS.audioDeviceList,
        commentRnd: DEFAULTS.commentRnd,
        hotfixGuard: DEFAULTS.hotfixGuard,
        hiddenWindowFix: DEFAULTS.hiddenWindowFix,
      };
      return Promise.resolve(settings);
    }
    return ns.get(STORAGE_KEY).then(function (saved) {
      if (saved && typeof saved === 'object') {
        applySettings(saved);
        return settings;
      }
      var oldNs =
        window.BHChat && window.BHChat.storage && window.BHChat.storage.ns
          ? window.BHChat.storage.ns('laughter-fav-fix')
          : null;
      if (!oldNs || typeof oldNs.get !== 'function') {
        applySettings({});
        return settings;
      }
      return oldNs.get(STORAGE_KEY).then(function (oldSaved) {
        applySettings(oldSaved && typeof oldSaved === 'object' ? oldSaved : {});
        return settings;
      });
    });
  }

  function saveSettings() {
    var ns = getNs();
    if (!ns) return Promise.resolve();
    return ns.set(STORAGE_KEY, {
      laughterFav: !!settings.laughterFav,
      audioDeviceList: !!settings.audioDeviceList,
      commentRnd: !!settings.commentRnd,
      hotfixGuard: !!settings.hotfixGuard,
      hiddenWindowFix: !!settings.hiddenWindowFix,
    });
  }

  function applyAudioListFix() {
    var root = document.documentElement;
    if (!root || !root.classList) return;
    if (settings.audioDeviceList) root.classList.add(AUDIO_CLASS);
    else root.classList.remove(AUDIO_CLASS);
  }

  function getStore() {
    if (window.BHChat && window.BHChat.getStore) {
      return window.BHChat.getStore();
    }
    var app = document.getElementById('app');
    if (app && app.__vue__ && app.__vue__.$store) {
      return app.__vue__.$store;
    }
    return null;
  }

  function resolveClientModuleId(kind) {
    var map = window.__bhchat_module_map__ || {};
    var id = map[kind];
    if (!id && typeof window.__bhchat_resolve_id__ === 'function') {
      try {
        id = window.__bhchat_resolve_id__(kind);
      } catch (err) {
        id = '';
      }
    }
    return id ? String(id) : '';
  }

  function getClientBus() {
    var id = resolveClientModuleId('EVENT_BUS');
    var req = window.__bhchat_require__;
    if (!req || !id) return null;
    try {
      if (!req.m || typeof req.m[id] !== 'function') return null;
      var mod = req(id);
      var bus = (mod && (mod.A || mod.default || mod)) || null;
      if (bus && typeof bus.$on === 'function') return bus;
    } catch (err) {
      return null;
    }
    return null;
  }

  function nameOf(value) {
    if (value == null) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'object') {
      if (typeof value.type === 'string') return value.type;
      if (typeof value.name === 'string') return value.name;
    }
    return String(value);
  }

  function isFavoriteIdsMutation(name) {
    return String(name || '') === FAVORITE_IDS_MUTATION;
  }

  function isOfficialRefreshEvent(name) {
    return String(name || '') === OFFICIAL_REFRESH_EVENT;
  }

  function isRefreshName(name) {
    name = String(name || '');
    if (isOfficialRefreshEvent(name)) return true;
    return (
      /(fetch|load|get|list|query|refresh|reload|update).*(laugh|voice.?pack|favorit|collect|收藏|语音包)/i.test(
        name,
      ) ||
      /(laugh|voice.?pack|favorit|collect|收藏|语音包).*(fetch|load|get|list|query|refresh|reload|update)/i.test(
        name,
      )
    );
  }

  function isCollectOrUncollectName(name) {
    name = String(name || '');
    if (isRefreshName(name) || isOfficialRefreshEvent(name)) return false;
    if (isFavoriteIdsMutation(name)) return true;
    return /(collect|uncollect|favorite|unfavorite|favour|star|收藏|取消收藏|add.*(laugh|voice)|remove.*(laugh|voice)|delete.*(laugh|voice)|laugh.*(add|collect|remove|delete)|voice.?pack.*(add|collect|remove|delete))/i.test(
      name,
    );
  }

  function isHydrationMutation(name) {
    name = String(name || '');
    return (
      name === 'SET_VOICE_PACKS_MAP' ||
      name === 'SET_LAUGHTER_FLATTEN_LIST' ||
      name === 'SET_VOICE_ROOM_LIST'
    );
  }

  function markHydration(name) {
    if (!isHydrationMutation(name)) return;
    hydrating = true;
    if (hydrationClearScheduled) return;
    hydrationClearScheduled = true;
    Promise.resolve().then(function () {
      hydrating = false;
      hydrationClearScheduled = false;
    });
  }

  function shouldScheduleMutation(name) {
    if (!settings.laughterFav) return false;
    if (isHydrationMutation(name)) return false;
    if (isFavoriteIdsMutation(name) && hydrating) return false;
    return isCollectOrUncollectName(name);
  }

  function isCollectUrl(url) {
    url = String(url || '');
    if (!url) return false;
    if (/(list|query|get_|\/get\b|\/list\b)/i.test(url) && !/collect|favorite|收藏|取消收藏/i.test(url)) {
      return false;
    }
    return /(laugh|voice.?pack|voice_pack|laughter|collect|uncollect|favorite|favour|收藏|取消收藏|语音包)/i.test(
      url,
    );
  }

  function isCollectPostUrl(url, method) {
    method = String(method || 'GET').toUpperCase();
    if (method === 'GET' || method === 'HEAD') return false;
    return isCollectUrl(url);
  }

  function notifyToast(ok, text) {
    var api = window.toastAPI;
    if (!api) return;
    try {
      if (ok && typeof api.success === 'function') api.success(text);
      else if (!ok && typeof api.error === 'function') api.error(text);
      else if (typeof api.info === 'function') api.info(text);
    } catch (err) {}
  }

  function emitOfficialRefresh(done) {
    var bus = hookedBus || getClientBus();
    if (!bus || typeof bus.$emit !== 'function') return false;
    try {
      bus.$emit(OFFICIAL_REFRESH_EVENT, done);
      return true;
    } catch (err) {
      return false;
    }
  }

  function startRefresh(reason, force) {
    refreshInFlight = true;
    lastRefreshAt = Date.now();
    var seq = ++refreshSeq;
    var released = false;
    var fallback = null;

    function release() {
      if (released) return;
      if (seq !== refreshSeq) return;
      released = true;
      if (fallback !== null) {
        clearTimeout(fallback);
        fallback = null;
      }
      var pending = pendingRefresh;
      pendingRefresh = null;
      if (pending) {
        refreshInFlight = true;
        setTimeout(function () {
          var next = pendingRefresh || pending;
          pendingRefresh = null;
          startRefresh(next.reason, next.force);
        }, 0);
        return;
      }
      refreshInFlight = false;
    }

    var ok = emitOfficialRefresh(release);
    lastStatus = ok
      ? '已触发官方刷新（' + (reason || 'manual') + '）'
      : '未找到 EventBus，无法刷新收藏列表';
    if (!ok) {
      release();
      if (force) notifyToast(false, lastStatus);
      return;
    }
    if (!released) {
      fallback = setTimeout(function () {
        fallback = null;
        release();
      }, REFRESH_FALLBACK_MS);
    }
    if (force) notifyToast(true, '已请求刷新收藏列表');
  }

  function refreshLists(reason, opts) {
    opts = opts || {};
    var force = !!opts.force;
    if (!force && !settings.laughterFav) return;
    if (refreshInFlight) {
      pendingRefresh = { reason: reason, force: force };
      lastStatus = '刷新中，已排队下一次刷新';
      return;
    }
    startRefresh(reason, force);
  }

  function scheduleRefresh(reason) {
    if (!settings.laughterFav) return;
    var shortName = String(reason || '').split(':').pop();
    if (isFavoriteIdsMutation(shortName) && hydrating) {
      return;
    }
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(function () {
      refreshTimer = null;
      refreshLists(reason);
    }, 280);
  }

  function wrapStore(store) {
    if (!store || hookedStore === store) return;
    hookedStore = store;
    if (typeof store.dispatch === 'function' && !store.dispatch.__bhchat_laughter) {
      origDispatch = store.dispatch.bind(store);
      store.dispatch = function (type) {
        var name = nameOf(type);
        markHydration(name);
        var ret = origDispatch.apply(store, arguments);
        if (shouldScheduleMutation(name)) {
          Promise.resolve(ret)
            .then(function () {
              scheduleRefresh('vuex-dispatch:' + name);
            })
            .catch(function () {});
        }
        return ret;
      };
      store.dispatch.__bhchat_laughter = true;
    }
    if (typeof store.commit === 'function' && !store.commit.__bhchat_laughter) {
      origCommit = store.commit.bind(store);
      store.commit = function (type) {
        var name = nameOf(type);
        markHydration(name);
        var ret = origCommit.apply(store, arguments);
        if (shouldScheduleMutation(name)) {
          scheduleRefresh('vuex-commit:' + name);
        }
        return ret;
      };
      store.commit.__bhchat_laughter = true;
    }
    if (typeof store.subscribe === 'function' && !storeUnsub) {
      storeUnsub = store.subscribe(function (mutation) {
        var name = mutation && mutation.type ? mutation.type : '';
        markHydration(name);
        if (shouldScheduleMutation(name)) {
          scheduleRefresh('vuex-sub:' + name);
        }
      });
    }
  }

  function wrapBus(bus) {
    if (!bus || hookedBus === bus) return;
    hookedBus = bus;
    if (typeof bus.$emit === 'function' && !bus.$emit.__bhchat_laughter) {
      origEmit = bus.$emit.bind(bus);
      bus.$emit = function (event) {
        var name = nameOf(event);
        var ret = origEmit.apply(bus, arguments);
        if (shouldScheduleMutation(name) && !isOfficialRefreshEvent(name)) {
          scheduleRefresh('bus:' + name);
        }
        return ret;
      };
      bus.$emit.__bhchat_laughter = true;
    }
  }

  function getNodeCrypto() {
    if (nodeCrypto) return nodeCrypto;
    try {
      if (typeof require === 'function') {
        var crypto = require('crypto');
        if (crypto && typeof crypto.createHmac === 'function') {
          nodeCrypto = crypto;
          return nodeCrypto;
        }
      }
    } catch (err) {}
    return null;
  }

  function getRnd16KeyBuf() {
    if (rnd16KeyBuf) return rnd16KeyBuf;
    if (typeof Buffer === 'undefined') return null;
    try {
      var buf = Buffer.from(RND16_KEY_B64, 'base64');
      if (buf.length === 32) rnd16KeyBuf = buf;
    } catch (err) {}
    return rnd16KeyBuf;
  }

  function getRnd16AadBuf() {
    if (rnd16AadBuf) return rnd16AadBuf;
    if (typeof Buffer === 'undefined') return null;
    try {
      rnd16AadBuf = Buffer.from(RND16_AAD_TEXT, 'utf8');
    } catch (err) {}
    return rnd16AadBuf;
  }

  function signRnd16(nonce, time, pathname) {
    var crypto = getNodeCrypto();
    var key = getRnd16KeyBuf();
    var aad = getRnd16AadBuf();
    if (!crypto || !key || !aad) return '';
    if (typeof crypto.createCipheriv !== 'function' || typeof crypto.randomBytes !== 'function') {
      return '';
    }
    var timeStr = String(time);
    var nonceStr = String(nonce);
    var pathStr = String(pathname || '/');
    if (
      !TIME_RE.test(timeStr) ||
      !Number.isSafeInteger(Number(timeStr)) ||
      !NONCE_RE.test(nonceStr) ||
      pathStr.charAt(0) !== '/' ||
      PATH_BAD_RE.test(pathStr)
    ) {
      return '';
    }
    if (pathStr.charAt(pathStr.length - 1) !== '/') pathStr += '/';
    try {
      var iv = crypto.randomBytes(12);
      var cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(aad);
      var enc = Buffer.concat([
        cipher.update(JSON.stringify([timeStr, nonceStr, pathStr]), 'utf8'),
        cipher.final(),
      ]);
      var tag = cipher.getAuthTag();
      var token = Buffer.concat([iv, enc, tag])
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
      return '16:' + token;
    } catch (err) {
      return '';
    }
  }

  function withCommentRnd(url) {
    var raw = String(url || '');
    if (!raw || !settings.commentRnd) return raw;
    if (/(?:^|[?&])_rnd=/.test(raw)) return raw;
    var parsed;
    try {
      parsed = new URL(raw, 'https://api.xiaoheihe.cn');
    } catch (err) {
      return raw;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return raw;
    if (!XIAOHEIHE_HOST_RE.test(parsed.hostname || '')) return raw;
    var nonce = parsed.searchParams.get('nonce') || '';
    var time = parsed.searchParams.get('_time') || '';
    if (!nonce || !time) return raw;
    if (!getNodeCrypto()) {
      lastCommentStatus = '当前环境没有 crypto，无法补 RND16 签名';
      return raw;
    }
    var rnd = signRnd16(nonce, time, parsed.pathname);
    if (!rnd) return raw;
    lastCommentStatus = '已补上 RND16 签名: ' + parsed.pathname;
    var sep = raw.indexOf('?') >= 0 ? '&' : '?';
    return raw + sep + '_rnd=' + encodeURIComponent(rnd);
  }

  function wrapNetwork() {
    if (typeof window.fetch === 'function' && !window.fetch.__bhchat_laughter) {
      origFetch = window.fetch.bind(window);
      window.fetch = function (input, init) {
        var url = '';
        var method = 'GET';
        if (typeof input === 'string') {
          url = withCommentRnd(input);
          if (url !== input) input = url;
        } else if (input && input.url) {
          url = withCommentRnd(input.url);
          if (url !== input.url) {
            input =
              typeof Request === 'function' && input instanceof Request
                ? new Request(url, input)
                : url;
          }
        }
        if (init && init.method) method = init.method;
        else if (input && input.method) method = input.method;
        return origFetch.call(window, input, init).then(function (res) {
          if (settings.laughterFav && res && res.ok && isCollectPostUrl(url, method)) {
            scheduleRefresh('fetch');
          }
          return res;
        });
      };
      window.fetch.__bhchat_laughter = true;
    }
    if (window.XMLHttpRequest && !XMLHttpRequest.prototype.__bhchat_laughter) {
      origXhrOpen = XMLHttpRequest.prototype.open;
      origXhrSend = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function (method, url) {
        var nextUrl = settings.commentRnd ? withCommentRnd(url) : url;
        this.__bhchat_laughter_method = method;
        this.__bhchat_laughter_url = nextUrl;
        if (arguments.length >= 2 && nextUrl !== url) arguments[1] = nextUrl;
        return origXhrOpen.apply(this, arguments);
      };
      XMLHttpRequest.prototype.send = function () {
        var xhr = this;
        xhr.addEventListener('load', function () {
          if (
            settings.laughterFav &&
            xhr.status >= 200 &&
            xhr.status < 300 &&
            isCollectPostUrl(xhr.__bhchat_laughter_url, xhr.__bhchat_laughter_method)
          ) {
            scheduleRefresh('xhr');
          }
        });
        return origXhrSend.apply(this, arguments);
      };
      XMLHttpRequest.prototype.__bhchat_laughter = true;
    }
  }

  function tryHook() {
    wrapNetwork();
    var store = getStore();
    if (store) wrapStore(store);
    var bus = getClientBus();
    if (bus) wrapBus(bus);
    if (store || bus) {
      hooked = true;
      lastStatus =
        '已挂接' +
        (store ? ' Vuex' : '') +
        (bus ? ' EventBus' : '') +
        '，等待收藏或取消收藏';
      return true;
    }
    return false;
  }

  function startHook() {
    if (tryHook()) return;
    var tries = 0;
    hookRetry = setInterval(function () {
      tries += 1;
      if (tryHook() || tries > 120) {
        clearInterval(hookRetry);
        hookRetry = null;
        if (!hooked) lastStatus = '未接到 Vuex / EventBus，收藏刷新暂不可用';
      }
    }, 500);
  }

  function laughterApi() {
    return {
      refresh: function () {
        refreshLists('manual', { force: true });
      },
      getStatus: function () {
        return lastStatus;
      },
      getSettings: function () {
        return { enabled: !!settings.laughterFav };
      },
    };
  }

  function resolveHelperPath() {
    if (hotfixHelperPath) return hotfixHelperPath;
    try {
      if (typeof require !== 'function') return '';
      var pathMod = require('path');
      var fsMod = require('fs');
      var preload = window.bhchatPreload && window.bhchatPreload.plugins;
      if (preload && typeof preload.listUserPlugins === 'function') {
        var list = preload.listUserPlugins() || [];
        for (var i = 0; i < list.length; i++) {
          if (list[i] && list[i].id === PLUGIN_ID && list[i].dir) {
            var candidate = pathMod.join(list[i].dir, 'hotfix-helper.js');
            if (fsMod.existsSync(candidate)) {
              hotfixHelperPath = candidate;
              return candidate;
            }
          }
        }
      }
      if (preload && typeof preload.dataRoot === 'function') {
        var fallback = pathMod.join(preload.dataRoot(), 'plugins', PLUGIN_ID, 'hotfix-helper.js');
        if (fsMod.existsSync(fallback)) {
          hotfixHelperPath = fallback;
          return fallback;
        }
      }
    } catch (err) {}
    return '';
  }

  function loadHotfixHelper() {
    if (hotfixHelper) return hotfixHelper;
    var helperPath = resolveHelperPath();
    if (!helperPath) return null;
    try {
      hotfixHelper = require(helperPath);
      return hotfixHelper;
    } catch (err) {
      hotfixStatusText = '加载热更修复模块失败：' + ((err && err.message) || err);
      return null;
    }
  }

  function formatHotfixDiag(diag) {
    if (!diag) {
      hotfixAsarText = '热更修复模块不可用';
      return;
    }
    var asar = diag.asar || {};
    if (!asar.exists) {
      hotfixAsarText = '未检测到外层 app.asar（当前环境不适用）';
    } else if (asar.patched) {
      hotfixAsarText =
        'app.asar 已修补' + (asar.hasBackup ? '（含干净备份）' : '（无本地备份）');
    } else if (asar.canPatch) {
      hotfixAsarText = 'app.asar 未修补（存在官方重命名 EPERM 与僵尸进程风险）';
    } else {
      hotfixAsarText = 'app.asar 未修补（暂不支持：' + (asar.reason || 'unknown') + '）';
    }

    var notes = [];
    if (diag.lastPatchStatus && diag.lastPatchStatus.action) {
      var st = diag.lastPatchStatus;
      notes.push(
        '最近操作：' +
          (st.action === 'patch' ? '修补' : '还原') +
          (st.ok ? '成功' : '失败(' + (st.error || '未知') + ')'),
      );
    }
    var stateIssues = (diag.issues || []).filter(function (item) {
      return item && item.code !== 'asar-unpatched';
    });
    if (stateIssues.length) {
      notes.push(
        '发现 ' +
          stateIssues.length +
          ' 项状态异常：' +
          stateIssues.map(function (it) { return it.message; }).join('；'),
      );
    } else {
      notes.push('version.json / hotfix / pendingExeUpdate 状态正常');
    }
    hotfixStatusText = notes.join('。');
  }

  function runHotfixDiagnosis() {
    var helper = loadHotfixHelper();
    if (!helper) {
      hotfixAsarText = '缺少 hotfix-helper.js 或当前环境不支持 Node 文件读写';
      hotfixStatusText = '热更自检不可用';
      return null;
    }
    try {
      hotfixDiag = helper.diagnoseHotfixState();
      formatHotfixDiag(hotfixDiag);
      return hotfixDiag;
    } catch (err) {
      hotfixStatusText = '热更状态自检异常：' + ((err && err.message) || err);
      return null;
    }
  }

  function runHotfixRepair() {
    var helper = loadHotfixHelper();
    if (!helper) {
      notifyToast(false, '未找到热更修复模块');
      return { ok: false, actions: [], warnings: ['missing-helper'] };
    }
    try {
      var res = helper.repairHotfixState();
      hotfixDiag = res.diagnosis || helper.diagnoseHotfixState();
      formatHotfixDiag(hotfixDiag);
      if (res.actions && res.actions.length) {
        hotfixStatusText = '已修复：' + res.actions.join('；') + '。' + hotfixStatusText;
        notifyToast(res.ok, res.ok ? '已修复热更新状态异常' : '部分修复未完成，请看提示');
      } else {
        notifyToast(true, '热更新状态正常，无需修复');
      }
      if (res.warnings && res.warnings.length) {
        hotfixStatusText += '；注意：' + res.warnings.join('；');
      }
      return res;
    } catch (err) {
      var msg = (err && err.message) || String(err);
      hotfixStatusText = '修复失败：' + msg;
      notifyToast(false, hotfixStatusText);
      return { ok: false, actions: [], warnings: [msg] };
    }
  }

  function triggerAsarAction(action) {
    if (hotfixBusy) return Promise.resolve({ ok: false, error: 'busy' });
    var helper = loadHotfixHelper();
    var helperPath = resolveHelperPath();
    if (!helper || !helperPath) {
      notifyToast(false, '未找到 hotfix-helper.js');
      return Promise.resolve({ ok: false, error: 'missing-helper' });
    }
    var diag = runHotfixDiagnosis();
    var ctx = (diag && diag.ctx) || helper.resolveRuntimePaths();
    var asarInfo = helper.inspectAsar(ctx.asarPath);
    if (action === 'patch' && (asarInfo.patched || !asarInfo.canPatch)) {
      notifyToast(false, asarInfo.patched ? 'app.asar 已经修补过了' : '当前 app.asar 不支持修补');
      return Promise.resolve({ ok: false, error: asarInfo.reason || 'cannot-patch' });
    }
    if (action === 'restore' && !asarInfo.hasBackup) {
      notifyToast(false, '未找到 app.asar 干净备份');
      return Promise.resolve({ ok: false, error: 'missing-backup' });
    }

    hotfixBusy = true;
    var appBridge = window.bhchatPreload && window.bhchatPreload.app;
    var pidPromise =
      appBridge && typeof appBridge.getMainPid === 'function'
        ? Promise.resolve(appBridge.getMainPid()).catch(function () { return 0; })
        : Promise.resolve(0);

    return pidPromise.then(function (mainPid) {
      var pid = Number(mainPid) || 0;
      try {
        var cp = require('child_process');
        var pathMod = require('path');
        var childEnv = {};
        Object.keys(process.env || {}).forEach(function (k) {
          childEnv[k] = process.env[k];
        });
        childEnv.ELECTRON_RUN_AS_NODE = '1';
        var args = [helperPath, action, '--asar', ctx.asarPath, '--pid', String(pid)];
        if (ctx.relaunchPath) args.push('--relaunch', ctx.relaunchPath);
        if (ctx.statusPath) args.push('--log', ctx.statusPath);
        var child = cp.spawn(process.execPath, args, {
          cwd: pathMod.dirname(helperPath),
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
          env: childEnv,
        });
        child.unref();
      } catch (spawnErr) {
        hotfixBusy = false;
        var errMsg = (spawnErr && spawnErr.message) || String(spawnErr);
        hotfixStatusText = '拉起脱离修补进程失败：' + errMsg;
        notifyToast(false, hotfixStatusText);
        return { ok: false, error: errMsg };
      }

      if (appBridge && typeof appBridge.quit === 'function') {
        hotfixStatusText = '正在退出客户端以完成 app.asar ' + (action === 'patch' ? '修补' : '还原') + '并重启…';
        return Promise.resolve(appBridge.quit()).catch(function () {
          hotfixBusy = false;
          notifyToast(true, '请手动从托盘完全退出黑盒语音，后台将自动完成操作并重启');
          return { ok: true, manualQuit: true };
        });
      }
      hotfixBusy = false;
      hotfixStatusText = '后台已就绪：请右键托盘退出黑盒语音以完成' + (action === 'patch' ? '修补' : '还原') + '并重启';
      notifyToast(true, '请右键托盘彻底退出黑盒语音，后台将自动完成并重启');
      return { ok: true, manualQuit: true };
    });
  }

  function formatClock(ts) {
    try {
      var d = new Date(ts);
      var hh = String(d.getHours()).padStart(2, '0');
      var mm = String(d.getMinutes()).padStart(2, '0');
      var ss = String(d.getSeconds()).padStart(2, '0');
      return hh + ':' + mm + ':' + ss;
    } catch (err) {
      return '';
    }
  }

  function readNativeWindowState() {
    try {
      var perf = window.BHChat && window.BHChat.perf;
      if (perf && typeof perf.getWindowState === 'function') {
        return Promise.resolve(perf.getWindowState()).catch(function () { return null; });
      }
      var pPerf = window.bhchatPreload && window.bhchatPreload.perf;
      if (pPerf && typeof pPerf.windowState === 'function') {
        return Promise.resolve(pPerf.windowState()).catch(function () { return null; });
      }
    } catch (err) {}
    return Promise.resolve(null);
  }

  function hasWindowRevealSupport() {
    var hasState =
      !!(window.BHChat && window.BHChat.perf && typeof window.BHChat.perf.getWindowState === 'function') ||
      !!(window.bhchatPreload && window.bhchatPreload.perf && typeof window.bhchatPreload.perf.windowState === 'function');
    var hasFocus = !!(window.electronAPI && typeof window.electronAPI.focusWindow === 'function');
    return hasState && hasFocus;
  }

  function cancelPendingRevealCheck() {
    if (winRevealTimer) {
      clearTimeout(winRevealTimer);
      winRevealTimer = null;
    }
  }

  function verifyAndRevealHiddenWindow(seq, opts) {
    opts = opts || {};
    var forceCheck = !!opts.force;
    if (!forceCheck && !settings.hiddenWindowFix) return Promise.resolve({ healed: false, reason: 'disabled' });
    if (!forceCheck && (seq !== focusEventSeq || lastWinHideAt >= lastWinFocusAt || lastWinShowAt >= lastWinFocusAt)) {
      return Promise.resolve({ healed: false, reason: 'superseded' });
    }
    var now = Date.now();
    if (!forceCheck && lastWinHealAt && now - lastWinHealAt < WINDOW_REVEAL_COOLDOWN_MS) {
      return Promise.resolve({ healed: false, reason: 'cooldown' });
    }
    if (lastWinHealAt && now - lastWinHealAt >= WINDOW_REVEAL_BURST_RESET_MS) {
      consecutiveWinHeals = 0;
    }
    if (!forceCheck && consecutiveWinHeals >= WINDOW_REVEAL_MAX_CONSECUTIVE) {
      return Promise.resolve({ healed: false, reason: 'burst-limit' });
    }
    if (!hasWindowRevealSupport()) {
      windowFixStatus = '当前环境缺少窗口状态或聚焦接口，隐身修复不可用';
      return Promise.resolve({ healed: false, reason: 'unsupported' });
    }
    if (winRevealInFlight) return Promise.resolve({ healed: false, reason: 'in-flight' });

    winRevealInFlight = true;
    return readNativeWindowState()
      .then(function (st) {
        if (!forceCheck && (!settings.hiddenWindowFix || seq !== focusEventSeq || lastWinHideAt >= lastWinFocusAt || lastWinShowAt >= lastWinFocusAt)) {
          return { healed: false, reason: 'superseded' };
        }
        if (!st || !st.ok) {
          if (forceCheck) windowFixStatus = '读取主窗口原生状态失败';
          return { healed: false, reason: 'no-state' };
        }
        if (st.visible) {
          consecutiveWinHeals = 0;
          if (forceCheck) {
            windowFixStatus =
              '主窗口当前显示正常' +
              (winHealCount > 0 ? '（累计已自动拉起 ' + winHealCount + ' 次）' : '');
          }
          return { healed: false, reason: 'already-visible' };
        }
        if (st.minimized) {
          if (forceCheck) windowFixStatus = '主窗口当前处于任务栏最小化状态';
          return { healed: false, reason: 'minimized' };
        }
        var ts = Date.now();
        if (!forceCheck && lastWinHealAt && ts - lastWinHealAt < WINDOW_REVEAL_COOLDOWN_MS) {
          return { healed: false, reason: 'cooldown' };
        }
        if (!forceCheck && consecutiveWinHeals >= WINDOW_REVEAL_MAX_CONSECUTIVE) {
          return { healed: false, reason: 'burst-limit' };
        }

        lastWinHealAt = ts;
        consecutiveWinHeals += 1;
        winHealCount += 1;
        try {
          window.electronAPI.focusWindow();
        } catch (err) {
          windowFixStatus = '拉起隐身窗口失败：' + ((err && err.message) || err);
          return { healed: false, reason: 'focus-error' };
        }
        windowFixStatus = '已自动拉起 ' + winHealCount + ' 次隐身窗口（最近：' + formatClock(ts) + '）';
        console.warn('[BetterHeyboxChat][misc-fix] detected focused-but-hidden mainWindow, triggered focusWindow()');
        return { healed: true, count: winHealCount };
      })
      .finally(function () {
        winRevealInFlight = false;
      });
  }

  function scheduleRevealCheck(seq) {
    if (!settings.hiddenWindowFix || winRevealInFlight) return;
    if (lastWinHealAt && Date.now() - lastWinHealAt < WINDOW_REVEAL_COOLDOWN_MS) return;
    cancelPendingRevealCheck();
    winRevealTimer = setTimeout(function () {
      winRevealTimer = null;
      verifyAndRevealHiddenWindow(seq);
    }, WINDOW_REVEAL_DELAY_MS);
  }

  function onFocusSignal() {
    if (!settings.hiddenWindowFix) return;
    lastWinFocusAt = Date.now();
    focusEventSeq += 1;
    scheduleRevealCheck(focusEventSeq);
  }

  function installHiddenWindowFix() {
    if (!hasWindowRevealSupport()) {
      windowFixStatus = '当前环境缺少窗口状态或聚焦接口，隐身修复暂不可用';
      return false;
    }
    if (windowFixBound) return true;
    windowFixBound = true;

    if (window.electronAPI && typeof window.electronAPI.onMainWindowState === 'function') {
      window.electronAPI.onMainWindowState(function (_event, state) {
        if (state === 'hide' || state === 'hidden' || state === 'minimize') {
          lastWinHideAt = Date.now();
          cancelPendingRevealCheck();
        } else if (state === 'show' || state === 'restore') {
          lastWinShowAt = Date.now();
          consecutiveWinHeals = 0;
          cancelPendingRevealCheck();
        } else if (state === 'focus') {
          onFocusSignal();
        }
      });
    }

    if (typeof window.addEventListener === 'function') {
      window.addEventListener('focus', onFocusSignal);
    }
    windowFixStatus = '已开启监听：后台唤醒只获焦未显示时将自动拉起';
    return true;
  }

  function registerApi() {
    if (!window.BHChat) return;
    window.BHChat.laughterFav = laughterApi();
    window.BHChat.miscFix = {
      getSettings: function () {
        return {
          laughterFav: !!settings.laughterFav,
          audioDeviceList: !!settings.audioDeviceList,
          commentRnd: !!settings.commentRnd,
          hotfixGuard: !!settings.hotfixGuard,
          hiddenWindowFix: !!settings.hiddenWindowFix,
        };
      },
      getStatus: function () {
        return lastStatus;
      },
      getCommentStatus: function () {
        return lastCommentStatus;
      },
      getHotfixStatus: function () {
        return {
          asarText: hotfixAsarText,
          statusText: hotfixStatusText,
          diagnosis: hotfixDiag,
        };
      },
      getWindowFixStatus: function () {
        return {
          enabled: !!settings.hiddenWindowFix,
          healCount: winHealCount,
          statusText: windowFixStatus,
        };
      },
      checkHiddenWindow: function () {
        return verifyAndRevealHiddenWindow(focusEventSeq, { force: true });
      },
      diagnoseHotfix: function () {
        return runHotfixDiagnosis();
      },
      repairHotfixState: function () {
        return runHotfixRepair();
      },
      refreshLaughter: function () {
        refreshLists('manual', { force: true });
      },
    };
  }

  function toggleRow(h, label, on, onClick) {
    return h(
      'div',
      {
        class: 'row bhchat-row-click',
        on: { click: onClick },
      },
      [
        h('span', label),
        h('span', { class: { 'bhchat-switch': true, on: !!on } }, [
          h('span', { class: 'bhchat-switch-core' }),
        ]),
      ],
    );
  }

  function actionBtn(h, text, kind, onClick) {
    return h(
      'button',
      {
        class: {
          'bhchat-btn': true,
          'bhchat-btn-primary': kind === 'primary',
          'bhchat-btn-secondary': kind === 'secondary',
        },
        attrs: { type: 'button' },
        on: { click: onClick },
      },
      text,
    );
  }

  function buildPanelComponent() {
    return {
      name: 'BhchatMiscFixPanel',
      data: function () {
        return {
          laughterFav: settings.laughterFav,
          audioDeviceList: settings.audioDeviceList,
          commentRnd: settings.commentRnd,
          hotfixGuard: settings.hotfixGuard,
          hiddenWindowFix: settings.hiddenWindowFix,
          status: lastStatus,
          commentStatus: lastCommentStatus,
          hotfixAsar: hotfixAsarText,
          hotfixStatus: hotfixStatusText,
          windowFixStatus: windowFixStatus,
          canPatchAsar: !!(hotfixDiag && hotfixDiag.asar && !hotfixDiag.asar.patched && hotfixDiag.asar.canPatch),
          hasAsarBackup: !!(hotfixDiag && hotfixDiag.asar && hotfixDiag.asar.hasBackup),
          confirmAction: '',
        };
      },
      mounted: function () {
        var self = this;
        this.syncFromPlugin();
        this._timer = setInterval(function () {
          self.status = lastStatus;
          self.commentStatus = lastCommentStatus;
          self.hotfixAsar = hotfixAsarText;
          self.hotfixStatus = hotfixStatusText;
          self.windowFixStatus = windowFixStatus;
        }, 800);
      },
      beforeDestroy: function () {
        if (this._timer) clearInterval(this._timer);
        if (this._confirmTimer) clearTimeout(this._confirmTimer);
      },
      methods: {
        syncFromPlugin: function () {
          this.laughterFav = settings.laughterFav;
          this.audioDeviceList = settings.audioDeviceList;
          this.commentRnd = settings.commentRnd;
          this.hotfixGuard = settings.hotfixGuard;
          this.hiddenWindowFix = settings.hiddenWindowFix;
          this.status = lastStatus;
          this.commentStatus = lastCommentStatus;
          this.windowFixStatus = windowFixStatus;
          this.refreshHotfixFlags();
        },
        refreshHotfixFlags: function () {
          this.hotfixAsar = hotfixAsarText;
          this.hotfixStatus = hotfixStatusText;
          var asar = hotfixDiag && hotfixDiag.asar ? hotfixDiag.asar : null;
          this.canPatchAsar = !!(asar && !asar.patched && asar.canPatch);
          this.hasAsarBackup = !!(asar && asar.hasBackup);
        },
        armConfirm: function (action) {
          var self = this;
          this.confirmAction = action;
          if (this._confirmTimer) clearTimeout(this._confirmTimer);
          this._confirmTimer = setTimeout(function () {
            self.confirmAction = '';
            self._confirmTimer = null;
          }, 6000);
        },
        persist: function () {
          settings.laughterFav = !!this.laughterFav;
          settings.audioDeviceList = !!this.audioDeviceList;
          settings.commentRnd = !!this.commentRnd;
          settings.hotfixGuard = !!this.hotfixGuard;
          settings.hiddenWindowFix = !!this.hiddenWindowFix;
          if (!settings.hiddenWindowFix) cancelPendingRevealCheck();
          applyAudioListFix();
          saveSettings();
        },
        onToggleLaughter: function () {
          this.laughterFav = !this.laughterFav;
          this.persist();
        },
        onToggleAudio: function () {
          this.audioDeviceList = !this.audioDeviceList;
          this.persist();
        },
        onToggleCommentRnd: function () {
          this.commentRnd = !this.commentRnd;
          this.persist();
        },
        onToggleHotfixGuard: function () {
          this.hotfixGuard = !this.hotfixGuard;
          this.persist();
          if (this.hotfixGuard) {
            runHotfixDiagnosis();
            this.refreshHotfixFlags();
          }
        },
        onToggleHiddenWindowFix: function () {
          this.hiddenWindowFix = !this.hiddenWindowFix;
          this.persist();
          if (this.hiddenWindowFix) {
            installHiddenWindowFix();
          } else {
            windowFixStatus = '已关闭后台隐身窗口自愈';
          }
          this.windowFixStatus = windowFixStatus;
        },
        onCheckHiddenWindow: function () {
          var self = this;
          verifyAndRevealHiddenWindow(focusEventSeq, { force: true }).then(function () {
            self.windowFixStatus = windowFixStatus;
          });
        },
        onRefresh: function () {
          refreshLists('manual', { force: true });
          this.status = lastStatus;
        },
        onRepairHotfix: function () {
          runHotfixRepair();
          this.refreshHotfixFlags();
        },
        onPatchAsar: function () {
          if (this.confirmAction !== 'patch') {
            this.armConfirm('patch');
            return;
          }
          this.confirmAction = '';
          triggerAsarAction('patch');
          this.refreshHotfixFlags();
        },
        onRestoreAsar: function () {
          if (this.confirmAction !== 'restore') {
            this.armConfirm('restore');
            return;
          }
          this.confirmAction = '';
          triggerAsarAction('restore');
          this.refreshHotfixFlags();
        },
      },
      render: function (h) {
        var hotfixButtons = [actionBtn(h, '检测并修复状态', 'secondary', this.onRepairHotfix)];
        if (this.canPatchAsar) {
          hotfixButtons.push(
            actionBtn(
              h,
              this.confirmAction === 'patch' ? '再次点击确认修补并重启' : '修补 app.asar 并重启',
              'primary',
              this.onPatchAsar,
            ),
          );
        }
        if (this.hasAsarBackup) {
          hotfixButtons.push(
            actionBtn(
              h,
              this.confirmAction === 'restore' ? '再次点击确认还原并重启' : '还原 app.asar 备份并重启',
              'secondary',
              this.onRestoreAsar,
            ),
          );
        }
        return h('div', [
          h('div', { class: 'cell-title' }, '语音包收藏显示修复'),
          h('div', { class: 'bhchat-list' }, [
            toggleRow(h, '收藏或取消收藏后立即刷新列表', this.laughterFav, this.onToggleLaughter),
          ]),
          h('p', { class: 'bhchat-hint' }, this.status),
          h('div', { class: 'bhchat-actions' }, [
            actionBtn(h, '立即刷新收藏列表', 'primary', this.onRefresh),
          ]),
          h('div', { class: 'cell-title' }, '音频设备列表'),
          h('div', { class: 'bhchat-list' }, [
            toggleRow(h, '设备过多时限制菜单高度并可滚动', this.audioDeviceList, this.onToggleAudio),
          ]),
          h(
            'p',
            { class: 'bhchat-hint' },
            '左下角输入/输出设备菜单不再撑出窗口，按键说话和音量会留在下面。',
          ),
          h('div', { class: 'cell-title' }, '接口签名（RND16）'),
          h('div', { class: 'bhchat-list' }, [
            toggleRow(h, '为官方接口自动补上 RND16 签名', this.commentRnd, this.onToggleCommentRnd),
          ]),
          h(
            'p',
            { class: 'bhchat-hint' },
            '桌面端发评等接口缺 _rnd=16:... 会提示「评论功能暂不可用」或「缺失参数」。只补 query 签名，不改请求正文。',
          ),
          h('p', { class: 'bhchat-hint' }, this.commentStatus),
          h('div', { class: 'cell-title' }, '官方热更新修复'),
          h('div', { class: 'bhchat-list' }, [
            toggleRow(h, '启动时自动检测热更新状态异常', this.hotfixGuard, this.onToggleHotfixGuard),
          ]),
          h('p', { class: 'bhchat-hint' }, this.hotfixAsar),
          h('p', { class: 'bhchat-hint' }, this.hotfixStatus),
          h('div', { class: 'bhchat-actions' }, hotfixButtons),
          h('div', { class: 'cell-title' }, '后台唤醒显示修复'),
          h('div', { class: 'bhchat-list' }, [
            toggleRow(h, '窗口获焦但仍处于隐身时自动拉起显示', this.hiddenWindowFix, this.onToggleHiddenWindowFix),
          ]),
          h(
            'p',
            { class: 'bhchat-hint' },
            '防止长时间挂在后台后，点击拉起时窗口只获焦却未触发显示。',
          ),
          h('p', { class: 'bhchat-hint' }, this.windowFixStatus),
          h('div', { class: 'bhchat-actions' }, [
            actionBtn(h, '检测窗口状态', 'secondary', this.onCheckHiddenWindow),
          ]),
        ]);
      },
    };
  }

  function registerPanel() {
    if (!window.BHChat || !window.BHChat.registerPanel) return;
    window.BHChat.registerPanel({
      id: PLUGIN_ID,
      title: '杂项修复',
      component: buildPanelComponent(),
    });
  }

  function activate() {
    loadSettings().then(function () {
      applyAudioListFix();
      if (settings.hotfixGuard) runHotfixDiagnosis();
      installHiddenWindowFix();
      registerApi();
      registerPanel();
      startHook();
      console.log('[BetterHeyboxChat] misc-fix plugin activated');
    });
  }

  if (window.BHChat && window.BHChat.onReady) {
    window.BHChat.onReady(activate);
  }
})();
