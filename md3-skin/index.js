/**
 * MD3 皮肤 1.0.0 —— 一套把黑盒语音改成 Material You 观感的插件
 *
 * 它做四件事：
 *   ① 配色：由主题色生成 MD3 调色板，覆盖客户端设计变量（深浅两套、纯色无渐变）
 *   ② 画布：接管客户端背景（渐变/房间图），按 MD3 表面层级铺色
 *   ③ 控件与动效：按钮/输入/列表圆角、状态层、按下波纹、MD3 曲线
 *   ④ 图标：把系统图标换成 Material Symbols（实心/线框、可跟随主题色）
 *
 * 关键实现前提（踩过的坑，改代码前先看）：
 *   · 客户端把配色变量同时定义在 `body` 与 `body .theme-reset`（含 `[theme=…]` 属性写法），
 *     变量块必须把所有选择器都写上，否则左栏/语音卡/输入框会拿不到新色
 *   · 房间背景是 <img>（.layout-bg img / .background-img），不是 CSS 背景，必须 display:none
 *   · 语音栏降噪/麦克风的图标是「方块 + 挖空字形」的复合 SVG 路径，只能藏掉 svg 再自己画
 *   · `.theme-reset` 常带 theme 属性，客户端用更高特异性覆盖，所以每支都要显式列出
 *
 * 支持的客户端：1.56.0 ~ 1.60.0
 */
(function () {
  'use strict';

  var PLUGIN_ID = 'md3-skin';
  var CONF_KEY = 'settings';
  var STYLE_ID = 'bhchat-md3-skin';
  var PRESETS = [
    { id: 'md3', name: 'MD3 紫', seed: '#6750a4' },
    { id: 'blue', name: '湖蓝', seed: '#0b57d0' },
    { id: 'teal', name: '青碧', seed: '#006a6a' },
    { id: 'green', name: '苔绿', seed: '#386a20' },
    { id: 'amber', name: '琥珀', seed: '#8b5000' },
    { id: 'red', name: '朱红', seed: '#b3261e' },
    { id: 'slate', name: '石板灰', seed: '#49454f' },
    { id: 'rose', name: '玫瑰', seed: '#984061' },
  ];

  var VARIANTS = {
    tonal: { id: 'tonal', name: '柔和', chroma: 36 },
    vibrant: { id: 'vibrant', name: '鲜明', chroma: 60 },
    neutral: { id: 'neutral', name: '中性', chroma: 8 },
  };

  var DEFAULTS = {
    enabled: false,

    // ---- 配色
    seed: '#6750a4', // 手动主题色（MD3 基线紫）
    variant: 'tonal', // tonal | vibrant | neutral
    seedMode: 'md3', // md3=Material You 原样（固定 tone 80）| literal=贴近原图明度
    seedPick: 'dominant', // dominant=大面积主色 | vivid=最鲜艳的点缀色
    themeLock: 'off', // off=跟随客户端/房间 | dark=强制深色 | light=强制浅色

    // ---- 壁纸取色
    wallpaper: '', // 当前生效的图（仅内存，不落盘）
    wallpapers: [], // 壁纸库元信息 [{id,name,seed,size,at}]，图数据存在 wall_<id> 键
    activeWallId: '',
    wallMode: 'fixed', // fixed=固定在当前这张 | rotate=轮换
    rotateOrder: 'random', // random | sequence
    rotateWhen: 'launch', // launch=每次打开 | daily=每日
    rotateIndex: 0, // 顺序轮换游标
    rotateAt: '', // 上次轮换日期（YYYY-MM-DD）
    wallpaperMode: 'off', // off=不用 | color=仅取色 | cover=作背景
    wallpaperOpacity: 0.35, // 作背景时的遮罩强度
    wallpaperBlur: 0, // 壁纸高斯模糊（px，0 = 不模糊）
    dynWallpaper: false, // 开启动态壁纸（视频）：仅 Wallpaper Engine 的 video 类可用
    pauseOnBlur: true, // 窗口失焦时暂停动态视频壁纸（游戏/切窗省 GPU）
    weRoot: '', // WE 壁纸根目录：留空则自动探测，用户也可手填
    wallpaperPos: 'center', // center | top | bottom | left | right —— 铺图时的对齐方式
    wallpaperRecolor: true, // 切换壁纸时是否用新图的主色替换主题色
    panelBlur: 0, // 面板/顶栏的毛玻璃强度（px，作用在面板自身，不动壁纸）
    panelOpacity: 85, // 侧栏/输入区不透明度（%，100=不透明）
    textShadow: false, // 低透明度/亮壁纸下的轻文字保护阴影
    wallpaperQuality: 'standard', // standard | high | original —— 只影响之后选的图
    roomCard: 'full', // full=完整房间卡片（横幅+工具条）| compact=只留头像和名字
    headerOpacity: 100, // 房间名顶栏不透明度（0=全透，会看到下面滚过的内容）
    drawerOpacity: 92, // 侧边抽屉不透明度（搜索 / 私聊 / 详情等，默认高不透明保可读）
    shareOpacity: 0, // 屏幕共享底板不透明度（黑色，0=全透）
    shareBarOpacity: 78, // 共享操作条不透明度（% ，0=全透；留底色保证文字可读）
    accentBoost: 1, // 强调色饱和度倍率
    bgChroma: 1, // 背景饱和度倍率
    bgBright: 1, // 背景明亮倍率

    // ---- 外观与字体
    canvas: true, // 接管客户端背景（渐变/房间图）
    look: 'md3', // md3 | telegram（中性紧凑）
    railSelect: 'ring', // ring | square | tint
    railEntry: false, // 是否在左侧竖栏加入「打开设置」快捷入口
    fontPreset: 'google-sans', // google-sans | pingfang | noto-sans | harmony | misans | segoe | inter | wenkai | serif | rounded | mono | system | custom
    customFont: '',
    customFontUrl: '',
    customFontName: '',
    killSidebarDecor: true,
    killIconBox: true,
    shellTop: true,
    shellRail: true,

    // ---- 控件与动效
    ripple: true,
    comp: { button: true, icon: true, list: true, input: true, dialog: true, motion: true },

    // ---- 图标
    iconReplace: true, // 总开关：关掉后所有图标槽位一律不生效
    iconPreset: 'material', // 图标预设 ID 或 'custom'
    iconFamily: 'material', // material | phosphor | fluent | lucide | mingcute | pixel
    iconWeight: 400, // 兼容保留字段
    iconTreatment: 'plain', // plain | tonal | gradient
    style: 'filled', // filled | outlined
    scope: 'button', // button | all
    colorMode: 'brand', // brand | text | custom
    customColor: '#7dd95e',
    blockSize: 66,
    glyphPx: 20,
    slots: {
      railInbox: true,
      railTools: true,
      gear: true,
      search: false,
      notice: false,
      noticeOff: false,
      horn: false,
      more: false,
      friends: false,
      voiceDenoise: true,
      voiceMic: true,
      voiceSpeaker: true,
      voiceMicOff: true,
      voiceMicLocked: true,
      voiceSpkOff: true,
      voiceMicMute2: true,
      voiceSpkMute2: true,
    },
  };

  function cloneDefaults() {
    var d = {};
    Object.keys(DEFAULTS).forEach(function (k) {
      d[k] = DEFAULTS[k];
    });
    d.comp = Object.assign({}, DEFAULTS.comp);
    d.slots = Object.assign({}, DEFAULTS.slots);
    return d;
  }

  var settings = cloneDefaults();

  var kv = null;
  var rotateTimer = null;
  var styleEl = null;
  var panelRefresh = null;
  var current = { seed: '', source: '', roles: null };
  var diag = []; // 取色/定色过程记录，面板展示用
  var unwatchRoom = null;
  var extractSeq = 0;

  function clamp(n, min, max) {
    return Math.min(max, Math.max(min, n));
  }

  // ---------------------------------------------------------------- 颜色

  function parseHex(hex) {
    var s = String(hex || '').trim().replace(/^#/, '');
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    if (!/^[0-9a-f]{6}$/i.test(s)) return null;
    return {
      r: parseInt(s.slice(0, 2), 16),
      g: parseInt(s.slice(2, 4), 16),
      b: parseInt(s.slice(4, 6), 16),
    };
  }

  function toHex(c) {
    function p(n) {
      var v = clamp(Math.round(n), 0, 255).toString(16);
      return v.length === 1 ? '0' + v : v;
    }
    return '#' + p(c.r) + p(c.g) + p(c.b);
  }

  function withAlpha(c, a) {
    var hex = typeof c === 'string' ? c : toHex(c);
    var h = String(hex || '').replace('#', '');
    if (h.length !== 6) return hex;
    var v = clamp(Math.round(a * 255), 0, 255).toString(16);
    return '#' + h + (v.length < 2 ? '0' + v : v);
  }

  function srgbToLinear(v) {
    var x = v / 255;
    return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  }

  function linearToSrgb(x) {
    var v = x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
    return clamp(v * 255, 0, 255);
  }

  /** sRGB → XYZ(D65) → CIELAB */
  function rgbToLab(c) {
    var r = srgbToLinear(c.r);
    var g = srgbToLinear(c.g);
    var b = srgbToLinear(c.b);
    var x = (r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047;
    var y = r * 0.2126729 + g * 0.7151522 + b * 0.072175;
    var z = (r * 0.0193339 + g * 0.119192 + b * 0.9503041) / 1.08883;
    function f(t) {
      return t > 0.008856 ? Math.pow(t, 1 / 3) : 7.787 * t + 16 / 116;
    }
    var fx = f(x);
    var fy = f(y);
    var fz = f(z);
    return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
  }

  function labToRgb(lab) {
    var fy = (lab.L + 16) / 116;
    var fx = fy + lab.a / 500;
    var fz = fy - lab.b / 200;
    function inv(t) {
      return t > 0.206893 ? t * t * t : (t - 16 / 116) / 7.787;
    }
    var x = inv(fx) * 0.95047;
    var y = inv(fy);
    var z = inv(fz) * 1.08883;
    var r = x * 3.2404542 + y * -1.5371385 + z * -0.4985314;
    var g = x * -0.969266 + y * 1.8760108 + z * 0.041556;
    var b = x * 0.0556434 + y * -0.2040259 + z * 1.0572252;
    return { r: linearToSrgb(r), g: linearToSrgb(g), b: linearToSrgb(b) };
  }

  function labToLch(lab) {
    var h = Math.atan2(lab.b, lab.a) * (180 / Math.PI);
    return {
      L: lab.L,
      C: Math.sqrt(lab.a * lab.a + lab.b * lab.b),
      // 归一化到 0..360：atan2 出来是 -180..180，负角度会让后面所有色相判断都失效
      h: ((h % 360) + 360) % 360,
    };
  }

  function lchToLab(lch) {
    var rad = lch.h * (Math.PI / 180);
    return { L: lch.L, a: lch.C * Math.cos(rad), b: lch.C * Math.sin(rad) };
  }

  /** 在色域外就逐步降彩度，保证输出一定落在 sRGB 内 */
  function lchToHexSafe(lch) {
    var c = lch.C;
    for (var i = 0; i < 24; i++) {
      var rgb = labToRgb(lchToLab({ L: lch.L, C: c, h: lch.h }));
      var inGamut =
        rgb.r >= -0.5 && rgb.r <= 255.5 && rgb.g >= -0.5 && rgb.g <= 255.5 && rgb.b >= -0.5 && rgb.b <= 255.5;
      if (inGamut) return toHex(rgb);
      c *= 0.85;
    }
    return toHex(labToRgb(lchToLab({ L: lch.L, C: 0, h: lch.h })));
  }

  // ------------------------------------------------------ MD3 tone → roles

  /**
   * 由 seed 生成两套 MD3 色彩角色（dark / light）。
   * tone 就是 CIELAB 的 L*，这也是 MD3 tonal palette 的定义方式。
   */
  /** 种子彩度过低时，色相没有意义，硬套会随机跑出蓝/紫 */
  /** RGB(0-255) → {h,s,l}，只用来判断视觉上的色相区间 */
  function rgbToHsl(rgb) {
    var r = rgb.r / 255;
    var g = rgb.g / 255;
    var b = rgb.b / 255;
    var max = Math.max(r, g, b);
    var min = Math.min(r, g, b);
    var l = (max + min) / 2;
    var h = 0;
    var s = 0;
    if (max !== min) {
      var d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
      else if (max === g) h = ((b - r) / d + 2) / 6;
      else h = ((r - g) / d + 4) / 6;
    }
    return { h: h * 360, s: s * 100, l: l * 100 };
  }

  function seedIsNeutral(seedHex) {
    var lch = labToLch(rgbToLab(parseHex(seedHex)));
    return !lch || lch.C < 10;
  }

  function buildRoles(seedHex, variantId, opts) {
    var opt = opts || {};
    var accentBoost = typeof opt.accentBoost === 'number' ? opt.accentBoost : 1;
    var bgChroma = typeof opt.bgChroma === 'number' ? opt.bgChroma : 1;
    var bgBright = typeof opt.bgBright === 'number' ? opt.bgBright : 1;
    var seed = parseHex(seedHex);
    if (!seed) return null;
    var lch = labToLch(rgbToLab(seed));
    var chromaTarget = (VARIANTS[variantId] || VARIANTS.tonal).chroma;
    // seed 本身太灰（比如黑色压缩图）时给一个保底彩度，否则整界面会变水泥
    var neutralSeed = lch.C < 10;
    var hue = lch.h;
    if (!neutralSeed) {
      // HSL 色相在 195~260 之间 = 视觉上的「蓝」，而 LCh 会把它算到 270~310（紫蓝区），
      // 提亮后就成了薰衣草色。这里把色相拉回蓝色区。
      var hsl = rgbToHsl(seed);
      if (hsl.h >= 195 && hsl.h <= 260 && hue >= 265 && hue <= 320) {
        hue = 262 + (hsl.h - 228) * 0.15;
      }
    }
    var chroma = neutralSeed
      ? 8 * bgChroma
      : clamp(Math.max(chromaTarget, Math.min(lch.C, chromaTarget)) * accentBoost, 2, 90);

    // 主色基调：md3 = 固定 tone 80（Material You 原样，暗色种子会被提亮成浅色）；
    // literal = 贴近原图，沿种子自身明度（夹到可读区间），深蓝仍是蓝而不是淡紫
    var literal = opt.seedMode === 'literal';
    var primaryTone = literal ? clamp(lch.L, 58, 84) : 80;
    var primaryChroma = literal ? clamp(chroma, 12, 72) : chroma;

    function tone(L, c) {
      return lchToHexSafe({ L: Math.round(L), C: c == null ? chroma : c, h: hue });
    }
    /** 表面色（受背景饱和度/明亮度影响）；isLight 时亮度按加法偏移，深色按乘法 */
    function surf(L, isLight) {
      var nl = isLight ? clamp(L + (bgBright - 1) * 10, 0, 100) : clamp(L * bgBright, 0, 100);
      return lchToHexSafe({ L: Math.round(nl), C: Math.min(4, chroma * 0.1) * bgChroma, h: hue });
    }

    function neutral(L) {
      // neutral 系列只留一点点色相，MD3 里是靠很低的 chroma
      return lchToHexSafe({ L: Math.round(L), C: Math.min(4, chroma * 0.1), h: hue });
    }

    return {
      dark: {
        primary: tone(primaryTone, primaryChroma),
        onPrimary: tone(20, chroma * 0.6),
        primaryContainer: tone(30),
        onPrimaryContainer: tone(90, chroma * 0.4),
        secondary: tone(80, chroma * 0.45),
        secondaryContainer: tone(30, chroma * 0.45),
        onSecondaryContainer: tone(90, chroma * 0.3),
        surface: surf(6, false),
        surfaceContainerLow: surf(12, false),
        surfaceContainer: surf(17, false),
        surfaceContainerHigh: surf(22, false),
        surfaceContainerHighest: surf(30, false),
        drawerSurface: tone(clamp(18 * bgBright, 10, 32), neutralSeed ? 0 : clamp(chroma * 0.5 * bgChroma, 0, 34)),
        drawerInput: tone(clamp(25 * bgBright, 14, 40), neutralSeed ? 0 : clamp(chroma * 0.42 * bgChroma, 0, 28)),
        contentGray: tone(16, 3),
        // 主容器色的邻居档：让「紫色画布」也能拉层级
        containerLow: tone(24, 32),
        containerHigh: tone(38, 36),
        onSurface: surf(90, false),
        onSurfaceVariant: surf(80, false),
        outline: surf(60, false),
        outlineVariant: surf(30, false),
        error: lchToHexSafe({ L: 80, C: 45, h: 25 }),
      },
      light: {
        primary: tone(40),
        onPrimary: surf(100, true),
        primaryContainer: tone(90),
        onPrimaryContainer: tone(10),
        secondary: tone(40, chroma * 0.45),
        secondaryContainer: tone(90, chroma * 0.45),
        onSecondaryContainer: tone(10, chroma * 0.3),
        // 浅色按「底板略暗、卡片纯白」排（参考 iOS/Clash 那类观感，不是 MD3 规范的反向层级）
        surface: surf(96, true),
        surfaceContainerLow: surf(99, true),
        surfaceContainer: surf(99, true),
        surfaceContainerHigh: surf(100, true),
        surfaceContainerHighest: surf(100, true),
        drawerSurface: tone(clamp(93 + (bgBright - 1) * 10, 84, 98), neutralSeed ? 0 : clamp(chroma * 0.38 * bgChroma, 0, 24)),
        drawerInput: tone(clamp(97 + (bgBright - 1) * 6, 90, 100), neutralSeed ? 0 : clamp(chroma * 0.25 * bgChroma, 0, 16)),
        contentGray: tone(92, 3),
        containerLow: tone(94, 24),
        containerHigh: tone(80, 32),
        onSurface: surf(10, true),
        onSurfaceVariant: surf(30, true),
        outline: surf(50, true),
        outlineVariant: surf(80, true),
        error: lchToHexSafe({ L: 40, C: 45, h: 25 }),
      },
      meta: {
        hue: Math.round(((hue % 360) + 360) % 360), // 归一化到 0–360，方便面板显示
        chroma: Math.round(chroma),
        seed: toHex(seed),
      },
    };
  }

  // --------------------------------------------- MD3 roles → 客户端变量

  function tokensFromRoles(roles) {
    var panelA = clamp(settings.panelOpacity, 0, 100) / 100;
    var drawerA = clamp(settings.drawerOpacity, 0, 100) / 100;
    var shareA = clamp(settings.shareOpacity, 0, 100) / 100;
    var shareBarA = clamp(settings.shareBarOpacity, 0, 100) / 100;
    var veilA = clamp(settings.wallpaperOpacity, 0, 1);
    return {
      dark: {
        // 导出给其它插件稳定取用：即使别的插件改写 --brand-text，这个也不会被抢
        // 客户端用 --opacity-* 这类「白色/黑色 + 透明度」当文字与描边色，
        // 不接管的话锁定主题后文字会变成另一种底色上的颜色（深底黑字）
        '--opacity-0': 'rgba(255,255,255,.02)',
        '--opacity-1': 'rgba(255,255,255,.04)',
        '--opacity-2': 'rgba(255,255,255,.08)',
        '--opacity-3': 'rgba(255,255,255,.28)',
        '--opacity-4': 'rgba(255,255,255,.5)',
        '--opacity-5': 'rgba(255,255,255,.88)',
        '--opacity-6': 'rgba(255,255,255,.72)',
        '--opacity-10': 'rgba(255,255,255,.1)',
        '--opacity-20': 'rgba(255,255,255,.2)',
        '--opacity-3-6': 'rgba(255,255,255,.17)',
        '--opacity-s1': 'rgba(28,28,28,.5)',
        '--opacity-s2': 'rgba(0,0,0,.2)',
        '--opacity-s3': 'rgba(0,0,0,.3)',
        '--opacity-s4': 'rgba(0,0,0,.5)',
        '--opacity-s5': 'rgba(0,0,0,.7)',
        '--text-3-op-10': withAlpha(roles.dark.onSurfaceVariant, 0.1),
        '--text-3-op-20': withAlpha(roles.dark.onSurfaceVariant, 0.2),
        '--text-2-op-40': withAlpha(roles.dark.onSurfaceVariant, 0.4),
        '--md3-primary': roles.dark.primary,
        '--md3-primary-container': roles.dark.primaryContainer,
        '--md3-surface': roles.dark.surface,
        '--md3-surface-low': roles.dark.surfaceContainerLow,
        '--md3-surface-high': roles.dark.surfaceContainerHigh,
        '--md3-surface-highest': roles.dark.surfaceContainerHighest,
        '--md3-panel-bg': withAlpha(roles.dark.surfaceContainerLow, panelA),
        '--md3-drawer-bg': withAlpha(roles.dark.drawerSurface, drawerA),
        '--md3-drawer-input-bg': withAlpha(roles.dark.drawerInput, drawerA),
        '--md3-title-bg': withAlpha(roles.dark.surface, panelA),
        '--md3-input-bg': withAlpha(roles.dark.surfaceContainerHighest, panelA),
        '--md3-share-bg': withAlpha(roles.dark.surface, shareA),
        // 屏幕共享操作条：不跟「面板不透明度」归零，留 78% 保证文字可读
        '--md3-sharebar': withAlpha(roles.dark.surfaceContainerHigh, shareBarA),
        '--md3-veil': withAlpha(roles.dark.surface, veilA),
        '--md3-text-shadow': '0 1px 2px rgba(0,0,0,.55)',
        '--md3-container-low': roles.dark.containerLow,
        '--md3-content-gray': roles.dark.contentGray,
        '--md3-container-high': roles.dark.containerHigh,
        '--brand-fill': roles.dark.primary,
        '--brand-fill-op-40': withAlpha(roles.dark.primary, 0.4),
        '--brand-text': roles.dark.primary,
        '--brand-h': roles.dark.primary, // 不做渐变，纯色
        '--brand-h-last': roles.dark.secondary,
        '--f-success-fill': roles.dark.primary,
        '--f-success-text': roles.dark.primary,
        '--f-error-fill': roles.dark.error,
        '--f-error-text': roles.dark.error,
        '--fill-1': roles.dark.surfaceContainerHigh,
        '--fill-1-50': withAlpha(roles.dark.surfaceContainerHigh, 0.5),
        '--fill-2': roles.dark.surfaceContainer,
        '--fill-2-90': withAlpha(roles.dark.surfaceContainer, 0.9),
        '--fill-3': roles.dark.surfaceContainerLow,
        '--fill-button': roles.dark.surfaceContainerHigh,
        '--fill-input': roles.dark.surfaceContainerLow,
        '--fill-select': withAlpha(roles.dark.primaryContainer, 0.35),
        '--fill-navi': roles.dark.surface,
        '--fill-popover': roles.dark.surfaceContainerHigh,
        '--fill-chat-bubble': withAlpha(roles.dark.primaryContainer, 0.6),
        '--text-1': roles.dark.onSurface,
        '--text-2': roles.dark.onSurfaceVariant,
        '--text-3': withAlpha(roles.dark.onSurfaceVariant, 0.75),
        '--text-4': withAlpha(roles.dark.onSurfaceVariant, 0.55),
        '--line-1': roles.dark.outlineVariant,
        '--line-2': withAlpha(roles.dark.outline, 0.45),
      },
      light: {
        '--opacity-0': 'rgba(0,0,0,.02)',
        '--opacity-1': 'rgba(0,0,0,.05)',
        '--opacity-2': 'rgba(0,0,0,.08)',
        '--opacity-3': 'rgba(0,0,0,.28)',
        '--opacity-4': 'rgba(0,0,0,.5)',
        '--opacity-5': 'rgba(0,0,0,.88)',
        '--opacity-6': 'rgba(0,0,0,.65)',
        '--opacity-10': 'rgba(0,0,0,.1)',
        '--opacity-20': 'rgba(0,0,0,.2)',
        '--opacity-3-6': 'rgba(0,0,0,.17)',
        '--opacity-s1': 'rgba(231,231,231,.5)',
        '--opacity-s2': 'rgba(0,0,0,.07)',
        '--opacity-s3': 'rgba(255,255,255,.3)',
        '--opacity-s4': 'rgba(255,255,255,.5)',
        '--opacity-s5': 'rgba(255,255,255,.75)',
        '--text-3-op-10': withAlpha(roles.light.onSurfaceVariant, 0.1),
        '--text-3-op-20': withAlpha(roles.light.onSurfaceVariant, 0.2),
        '--text-2-op-40': withAlpha(roles.light.onSurfaceVariant, 0.4),
        '--md3-primary': roles.light.primary,
        '--md3-primary-container': roles.light.primaryContainer,
        '--md3-surface': roles.light.surface,
        '--md3-surface-low': roles.light.surfaceContainerLow,
        '--md3-surface-high': roles.light.surfaceContainerHigh,
        '--md3-surface-highest': roles.light.surfaceContainerHighest,
        '--md3-panel-bg': withAlpha(roles.light.surfaceContainerLow, panelA),
        '--md3-drawer-bg': withAlpha(roles.light.drawerSurface, drawerA),
        '--md3-drawer-input-bg': withAlpha(roles.light.drawerInput, drawerA),
        '--md3-title-bg': withAlpha(roles.light.surface, panelA),
        '--md3-input-bg': withAlpha(roles.light.surfaceContainerHighest, panelA),
        '--md3-share-bg': withAlpha(roles.light.surface, shareA),
        '--md3-sharebar': withAlpha(roles.light.surfaceContainerHigh, shareBarA),
        '--md3-veil': withAlpha(roles.light.surface, veilA),
        '--md3-text-shadow': '0 1px 2px rgba(255,255,255,.65)',
        '--md3-container-low': roles.light.containerLow,
        '--md3-content-gray': roles.light.contentGray,
        '--md3-container-high': roles.light.containerHigh,
        '--brand-fill': roles.light.primary,
        '--brand-fill-op-40': withAlpha(roles.light.primary, 0.4),
        '--brand-text': roles.light.primary,
        '--brand-h': roles.light.primary, // 不做渐变，纯色
        '--brand-h-last': roles.light.secondary,
        '--f-success-fill': roles.light.primary,
        '--f-success-text': roles.light.primary,
        '--f-error-fill': roles.light.error,
        '--f-error-text': roles.light.error,
        '--fill-1': roles.light.surfaceContainerHigh,
        '--fill-1-50': withAlpha(roles.light.surfaceContainerHigh, 0.5),
        '--fill-2': roles.light.surfaceContainer,
        '--fill-2-90': withAlpha(roles.light.surfaceContainer, 0.9),
        '--fill-3': roles.light.surfaceContainerLow,
        '--fill-button': roles.light.surfaceContainerHigh,
        '--fill-input': roles.light.surfaceContainerLow,
        '--fill-select': withAlpha(roles.light.primaryContainer, 0.45),
        '--fill-navi': roles.light.surface,
        '--fill-popover': roles.light.surfaceContainerHigh,
        '--fill-chat-bubble': withAlpha(roles.light.primaryContainer, 0.5),
        '--text-1': roles.light.onSurface,
        '--text-2': roles.light.onSurfaceVariant,
        '--text-3': withAlpha(roles.light.onSurfaceVariant, 0.8),
        '--text-4': withAlpha(roles.light.onSurfaceVariant, 0.6),
        '--line-1': roles.light.outlineVariant,
        '--line-2': withAlpha(roles.light.outline, 0.45),
      },
    };
  }

  // MD3 的动效曲线与时长（官方规范值）
  var MOTION = {
    standard: 'cubic-bezier(.2,0,0,1)',
    emphasized: 'cubic-bezier(.3,0,0,1)',
  };

  /** MD3 状态层：用 inset 阴影叠一层，不改背景、不影响布局 */
  function stateLayer(pct) {
    return 'box-shadow:inset 0 0 0 999px color-mix(in srgb,var(--text-1) ' + pct + '%,transparent)';
  }

  /**
   * P2：控件 MD3 化。
   * 原则：只改圆角 / 状态层 / 描边 / 过渡，**不改任何 width/height/margin/padding** ——
   * 前两次错位都是动布局度量造成的。
   */
  function componentCss(comp) {
    var out = [];
    var ease = MOTION.standard;

    if (comp.motion) {
      out.push(
        'html body .cpt-chat-form-button,html body .tools-item,html body .icon-btn,' +
          'html body .cpt-friend-item,html body .cpt-channel-item-wrapper{transition:' +
          'border-radius .15s ' + ease + ',box-shadow .15s ' + ease + ',background-color .15s ' + ease + '}',
      );
    }

    if (comp.button) {
      // Filled Button：全圆角 + 8%/12% 状态层
      out.push(
        'html body .submit-timing-button{border-radius:20px;overflow:hidden}' +
          'html body .submit-timing-button .cpt-chat-form-button{border-radius:20px!important}' +
          'html body .submit-timing-button:not(.disabled):hover{box-shadow:inset 0 0 0 999px rgba(255,255,255,.08)}' +
          'html body .submit-timing-button:not(.disabled):active{box-shadow:inset 0 0 0 999px rgba(255,255,255,.12)}' +
          // 空房间页那个邀请按钮也是 Button，但它是 .no-channel .btn，单独给
          'html body .no-channel .btn{border-radius:20px}' +
          'html body .no-channel .btn:hover{box-shadow:inset 0 0 0 999px rgba(255,255,255,.08)}',
      );
    }

    if (comp.icon) {
      // Icon Button：圆形 + 状态层
      out.push(
        'html body .tools-item{border-radius:50%}' +
          'html body .icon-btn{border-radius:50%}' +
          'html body .tools-item:hover,html body .icon-btn:hover{box-shadow:inset 0 0 0 999px rgba(255,255,255,.08)}' +
          'html body .tools-item:active,html body .icon-btn:active{box-shadow:inset 0 0 0 999px rgba(255,255,255,.12)}',
      );
    }

    if (comp.list) {
      // List Item：12px 圆角 + 状态层（行高不动）
      out.push(
        'html body .cpt-friend-item,html body .cpt-channel-item-wrapper{border-radius:12px}' +
          'html body .cpt-friend-item:hover,html body .cpt-channel-item-wrapper:hover{box-shadow:inset 0 0 0 999px rgba(255,255,255,.06)}' +
          'html body .cpt-friend-item:active,html body .cpt-channel-item-wrapper:active{box-shadow:inset 0 0 0 999px rgba(255,255,255,.1)}',
      );
    }

    if (comp.input) {
      // Outlined 输入区：28 圆角 + 1px 描边，聚焦 2px 品牌色
      out.push(
        'html body .im-rich-text-message-input{border-radius:28px;box-shadow:inset 0 0 0 1px var(--line-2);' +
          'transition:box-shadow .15s ' + ease + '}' +
          'html body .im-rich-text-message-input:focus-within{box-shadow:inset 0 0 0 2px var(--brand-text)}' +
          'html body .cpt-search-input{border-radius:28px}',
      );
    }

    if (comp.dialog) {
      out.push(
        'html body .el-dialog__body{border-radius:28px}' +
          'html body .bhchat-dialog{border-radius:28px}',
      );
    }

    // 键盘可达性：MD3 焦点环（不影响鼠标操作）
    out.push(
      'html body .cpt-chat-form-button:focus-visible,html body .tools-item:focus-visible,' +
        'html body .cpt-friend-item:focus-visible{outline:2px solid var(--brand-text);outline-offset:2px}',
    );

    return out.join('');
  }

  // ------------------------------------------------------------ P3 波纹

  var RIPPLE_CLASS = 'bhchat-md3-ripple';
  var RIPPLE_CLIP_CLASS = 'bhchat-md3-ripple-clip';
  var RIPPLE_TARGETS = [
    '.submit-timing-button',
    '.no-channel .btn',
    '.tools-item',
    '.icon-btn',
    '.bhchat-btn',
    '.cpt-friend-item',
    '.cpt-channel-item-wrapper',
  ].join(',');
  var rippleBound = false;
  var rippleSeq = 0;

  function rippleCss() {
    if (!settings.ripple) return '';
    return (
      // 裁切层：和宿主同框、继承圆角、overflow:hidden —— 波纹只在被点的控件里扩散
      'html body .' + RIPPLE_CLIP_CLASS + '{position:absolute;inset:0;overflow:hidden;' +
      'border-radius:inherit;pointer-events:none;z-index:0}' +
      'html body .' + RIPPLE_CLASS + '{position:absolute;border-radius:50%;pointer-events:none;' +
      'transform:scale(0);background-color:color-mix(in srgb,var(--text-1) 32%,transparent);' +
      'animation:bhchat-md3-ripple .5s ' + MOTION.standard + ' forwards}' +
      '@keyframes bhchat-md3-ripple{to{transform:scale(1);opacity:0}}' +
      // 波纹宿主需要定位上下文；只加 position，不改尺寸
      'html body ' + RIPPLE_TARGETS.split(',').join(',html body ') + '{position:relative}'
    );
  }

  /** 在宿主上画一个波纹：先套一层 overflow:hidden 的裁切层，圆只在宿主框内扩散 */
  function pulse(host, clientX, clientY) {
    if (!settings.enabled || !settings.ripple || !host || !host.getBoundingClientRect) return null;
    if (typeof host.appendChild !== 'function') return null;
    if (rippleSeq > 40) return null;
    try {
      var rect = host.getBoundingClientRect();
      // 只要盖满对角线即可；2 倍会溢到相邻控件外
      var size = Math.round(Math.sqrt(rect.width * rect.width + rect.height * rect.height) * 1.1);
      var x = (clientX == null ? rect.left + rect.width / 2 : clientX) - rect.left;
      var y = (clientY == null ? rect.top + rect.height / 2 : clientY) - rect.top;

      var clip = document.createElement('span');
      clip.className = RIPPLE_CLIP_CLASS;

      var el = document.createElement('span');
      el.className = RIPPLE_CLASS;
      el.style.width = size + 'px';
      el.style.height = size + 'px';
      el.style.left = x - size / 2 + 'px';
      el.style.top = y - size / 2 + 'px';

      clip.appendChild(el);
      host.appendChild(clip);
      rippleSeq++;

      setTimeout(function () {
        if (clip.parentNode) clip.parentNode.removeChild(clip);
        rippleSeq = Math.max(0, rippleSeq - 1);
      }, 560);
      return el;
    } catch (err) {
      return null;
    }
  }

  function findRippleHost(node) {
    var el = node;
    var guard = 0;
    while (el && el.nodeType === 1 && guard < 6) {
      try {
        if (el.matches && el.matches(RIPPLE_TARGETS)) return el;
      } catch (err) {
        return null;
      }
      el = el.parentElement;
      guard++;
    }
    return null;
  }

  function attachRipple() {
    if (rippleBound || !settings.ripple) return;
    if (typeof document.addEventListener !== 'function') return;
    document.addEventListener(
      'pointerdown',
      function (ev) {
        if (!settings.enabled || !settings.ripple) return;
        if (ev && ev.button != null && ev.button !== 0) return; // 只响应左键/触摸
        var host = findRippleHost(ev && ev.target);
        if (!host) return;
        pulse(host, ev.clientX, ev.clientY);
      },
      true,
    );
    rippleBound = true;
  }

  function detachRipple() {
    // 只清掉残留节点；监听器留着也无害（内部会先判 settings）
    try {
      var list = document.querySelectorAll('.' + RIPPLE_CLIP_CLASS) || [];
      for (var i = 0; i < list.length; i++) {
        if (list[i].parentNode) list[i].parentNode.removeChild(list[i]);
      }
    } catch (err) {
      /* ignore */
    }
  }

  /**
   * 外框（应用外壳）：顶部 30px 的窗口底色 + 左侧 66px 导航栏。
   * 这两块不跟内容区走同一个背景层，换肤后容易留着旧色，所以单独对齐到 MD3 表面色。
   * 只动 background-color，不碰任何尺寸。
   */
  /** 画布底色：固定用 MD3 surface（档位选项已移除） */
  function canvasColor() {
    return 'var(--md3-surface,var(--fill-1))';
  }

  /**
   * 接管画布：掐掉客户端的渐变/图片背景，整窗用 MD3 纯色填充。
   * 客户端背景是 Vue 绑在 .layout-bg 的 inline style 上，把 background-image / filter / opacity 一起压掉；
   * 那个 filter: blur(...) 就是换房间时整屏重绘卡顿的来源。
   */
  function canvasCss() {
    if (!settings.canvas) return '';
    var c = canvasColor();
    return (
      // 权威底色只有一层：html / body
      'html,body{background-color:' + c + ' !important;background-image:none !important}' +
      // 房间背景图是 <img class="img-dom img-fit-cover"> 装在 .background-img.cpt-chat-img 里，
      // 不是 CSS 背景，background-image:none 压不到，必须直接把 img 藏掉
      'html body .layout-bg img,html body .layout-bg .cpt-chat-img,' +
      'html body .background-img,html body .layout-bg-wrapper img' +
      '{display:none !important}' +
      // 客户端那些叠在上面的背景层全部透明，露出下面这一层
      'html body .layout-bg,html body .layout-bg-wrapper{background:transparent !important;' +
      'background-image:none !important;filter:none !important;opacity:1 !important}' +
      // 整条结构链全部透明，只留 html/body 一层出颜色
      'html body #app,html body .desktop,html body .l-home-layout-wrapper,' +
      'html body .layout-content-outer,html body .layout-content-wrapper,html body .layout-content,' +
      'html body .view-room-inner-page,html body .view-room-inner-page-content,' +
      'html body .cpt-im-wrapper,html body .cpt-message-list,html body .scroll-list-content,' +
      'html body .cpt-scroll-list{background-color:transparent !important;background-image:none !important}' +
      // 左下「+」与工具块：客户端用内联 style 写房间的 bar_color，
      // `background: ${getBarColor}` 这种内联样式只有 !important 能压
      'html body .guide-wrapper,html body .add-room-wrapper,' +
      'html body .cpt-shortcut-block-wrapper.guide-wrapper' +
      '{background:var(--md3-surface-high,var(--fill-3)) !important;background-image:none !important}' +
      // 语音栏图标底框：客户端给 .icon-container / .icon 挂了 background-image 渐变，
      // 表现为「降噪 / 麦克风」后面一块方框，只压 background-color 是压不掉的
      (settings.killIconBox
        ? 'html body .cpt-voice-panel .ai-icon .ln-bg,' +
          'html body .cpt-voice-panel .ai-icon .cl-bg,' +
          'html body .ln-bg,' +
          'html body .cl-bg' +
          '{background:none !important;animation:none !important}' +
          'html body .cpt-voice-panel .icon-container,' +
          'html body .cpt-voice-panel .icon-container *' +
          '{background-image:none !important}'
        : '') +
      // 侧栏底部那层「淡出渐变条」：内联 linear-gradient(房间色)
      'html body .left-sidebar-layout .sticky.pointer-events-none' +
      '{background:none !important;background-image:none !important}' +
      // 迷你语音条 / 收件箱块：内联 background: 房间色
      'html body .mini-voice-panel-container,html body .friends-msg-wrapper' +
      '{background:transparent !important;background-image:none !important}' +
      // 收件箱块在滚轮下滚时客户端会切 .sticky-friends-msg（position:sticky;top:0）并用 :after 画一条房间色渐变遮罩；
      // 透明壁纸模式下透明 sticky 会导致下方图标滚到它后面直接重叠，且 :after 会在 54px 处切出一道房间色色块。
      'html body .cpt-shortcut-block-wrapper.friends-msg-wrapper.sticky-friends-msg' +
      '{position:static !important;top:auto !important}' +
      'html body .cpt-shortcut-block-wrapper.friends-msg-wrapper::after,' +
      'html body .cpt-shortcut-block-wrapper.friends-msg-wrapper.sticky-friends-msg::after' +
      '{display:none !important;background:none !important;opacity:0 !important}' +
      // 顶栏 30px：.cpt-electron-title-bar 自己没有 background 规则
      'html body .cpt-electron-title-bar{background-color:' + c + ' !important;' +
      'background-image:none !important}' +
      // 侧栏里的装饰渐变/散光（品牌色叠层、遮罩淡出）一并清掉
      (settings.killSidebarDecor
        ? 'html body .left-sidebar-layout *:not([class*="mask"]):not([class*="fade"])' +
          ':not([class*="shadow"]):not([class*="gradient"]){background-image:none !important}' +
          'html body .left-sidebar-layout .sticky,' +
          'html body .left-sidebar-layout .icon{box-shadow:none !important}'
        : '') +
      'html body .layout-bg{background-image:none !important;filter:none !important;opacity:1 !important}' +
      // 注意：不要在这里再给 .layout-bg-wrapper 上色 —— 上面已经把整条结构链设为 transparent，
      // 后写的同优先级规则会反过来覆盖它（曾经就是这么把画布刷成主容器色的）
      'html body .left-sidebar-layout{background-color:var(--md3-surface-low,var(--fill-2)) !important}' +
      'html body .main-content-bg-gradient{background:transparent !important;background-image:none !important}' +
      'html body .room-card{--first-row-theme-bg:var(--opacity-s2) !important}' +
      'html body .desktop{background-color:transparent}'
    );
  }

  /** 侧栏面板用「比画布高一档」的表面色，形成 MD3 的层级 */
  function panelSurface() {
    return 'var(--md3-surface-low,var(--fill-2))';
  }

  /** 输入框用比画布更高的一档 */
  function inputSurface() {
    return 'var(--md3-surface-highest,var(--fill-3))';
  }

  /**
   * 层级：画布（自选档）→ 频道栏/成员栏（+1 档）→ 输入框（最高档）。
   * 再补一条极淡的分隔线（用 inset shadow，不占布局）。
   */
  function panelCss() {
    var panel = panelSurface();
    var line = 'rgba(255,255,255,0.06)';
    return (
      'html body .cpt-channel-sidebar,html body .friends-sidebar,html body .slider-friends > .sidebar,html body .cpt-voice-panel .sidebar' +
      '{background-color:' + panel + ' !important;background-image:none !important}' +
      // 房间名顶栏、首页滚动顶栏、小程序顶栏：统一按 headerOpacity 接管；半透明/全透时不再强行加模糊，由 panelBlurCss 统一控制
      'html body .cpt-home-header,html body .view-miniprogram-platform-page .miniprogram-bg-wrapper .miniprogram-header,' +
      'html body .top-bar{background-color:color-mix(in srgb, ' + panel + ' ' +
      clamp(settings.headerOpacity, 0, 100) + '%, transparent) !important;background-image:none !important;' +
      (settings.headerOpacity === 0 ? 'border-color:transparent !important;' : '') +
      '}' +
      // 右侧滑出抽屉（搜索 / 私聊 / 帖子详情 / 回复 / 反馈 / 语音聊天 / 群聊）：用当前取色的主题表面色 + 独立不透明度保可读（房间成员列表仍跟 panelOpacity）
      'html body .layout-private-im-wrapper,html body .split-drag-line,html body .private-im-drag-line' +
      '{background:transparent !important;background-image:none !important}' +
      'html body .cpt-channel-search-wrapper,html body .cpt-private-chat,html body .link-detail,' +
      'html body .cpt-channel-feedback,html body .cpt-mini-im-expand,html body .cpt-global-team-chat,' +
      'html body .cpt-group-chat-more' +
      '{background-color:var(--md3-drawer-bg,' + panel + ') !important;background-image:none !important}' +
      'html body .cpt-channel-search-wrapper .channel-panel,html body .cpt-channel-search-wrapper .user-panel,' +
      'html body .cpt-popover-wrapper' +
      '{background-color:var(--md3-drawer-bg,var(--fill-popover)) !important;border-radius:10px !important}' +
      'html body .cpt-private-chat .rich-text-message-input,html body .cpt-private-chat .high-rich-text-wrapper,' +
      'html body .cpt-global-team-chat .rich-text-message-input,html body .views-reply-list .high-rich-text-wrapper,' +
      'html body .link-detail .cpt-comment-rich-text-input' +
      '{background-color:var(--md3-drawer-input-bg,' + inputSurface() + ') !important;background-image:none !important}' +
      'html body .comment-rich-text-input-inner{background:transparent !important;background-image:none !important}' +
      // 左下角游戏状态卡（语音栏上方）与展开面板：清掉房间内联主题底色
      'html body .cpt-game-display-block,html body .cpt-game-display-block.can-expend,' +
      'html body .cpt-game-display-block .game-display-block-unexpanded' +
      '{background-color:' + panel + ' !important;background-image:none !important}' +
      'html body .cpt-game-display-block .game-display-block-expanded' +
      '{background-color:var(--md3-drawer-bg,' + panel + ') !important;background-image:none !important}' +
      'html body .cpt-screen-share-occupy,html body .cpt-screen-share-wrapper .screen-block' +
      '{background-color:var(--md3-share-bg,rgba(0,0,0,0)) !important}' +
      // 悬浮共享操作条：外层只清渐变与投影并置透明，底色与毛玻璃只落在内层胶囊 .black-wrapper，避免父子双层叠透明
      'html body .screen-share-operate,html body .cpt-screen-share-wrapper .screen-share-operate' +
      '{background:transparent !important;background-image:none !important;box-shadow:none !important}' +
      'html body .screen-share-operate .black-wrapper,html body .cpt-screen-share-wrapper .black-wrapper' +
      '{background-color:var(--md3-sharebar,' + withAlpha('#1c2025', 0.78) + ') !important;' +
      'background-image:none !important;' +
      'border-radius:12px !important;box-shadow:none !important;' +
      (settings.panelBlur > 0
        ? 'backdrop-filter:blur(' + settings.panelBlur + 'px) !important;' +
          '-webkit-backdrop-filter:blur(' + settings.panelBlur + 'px) !important;'
        : '') +
      '}' +
      // 悬停时客户端会加投影，这里统一去掉（包括预览卡和容器）
      'html body .cpt-screen-share-occupy,html body .cpt-screen-share-occupy:hover,' +
      'html body .cpt-screen-share-wrapper,html body .cpt-screen-share-wrapper:hover,' +
      'html body .cpt-screen-share-wrapper .screen-block,' +
      'html body .cpt-screen-share-wrapper .screen-block:hover,' +
      'html body .cpt-screen-share-preview-card,html body .cpt-screen-share-preview-card:hover,' +
      'html body .cpt-screen-share-preview-card-container,html body .cpt-screen-share-preview-card-container:hover' +
      '{box-shadow:none !important;filter:none !important}' +
      'html body .cpt-channel-sidebar' +
      '{box-shadow:inset -1px 0 0 0 ' + line + ' !important}' +
      'html body .friends-sidebar' +
      '{box-shadow:inset 1px 0 0 0 ' + line + ' !important}' +
      'html body .voice-panel-container{background-color:' + panel + ' !important}' +
      // 语音面板 / tooltip：收窄到具体容器类名，避免通配 * 覆盖子元素及其他插件 UI
      'html body .cpt-voice-panel,html body .cpt-voice-panel:hover,' +
      'html body .cpt-voice-panel.in-home-page,html body .cpt-voice-panel.in-home-page:hover,' +
      'html body .voice-panel-container,html body .voice-panel-container:hover,' +
      'html body .mini-voice-panel-container,html body .mini-voice-panel-container:hover,' +
      'html body .cpt-voice-panel .track-wrapper,html body .cpt-voice-panel .icon-container,' +
      'html body .tooltip,html body .room-shortcut-tooltip' +
      '{box-shadow:none !important}'
    );
  }

  /** 中间内容区：固定跟随画布（定色选项已移除） */
  function contentColor() {
    return '';
  }

  function contentCss() {
    var c = contentColor();
    if (!c) return '';
    return (
      'html body .layout-content,html body .layout-content-wrapper,' +
      'html body .cpt-im-wrapper,html body .view-room-inner-page,' +
      'html body .layout-content-outer' +
      '{background-color:' + c + ' !important}'
    );
  }

  /**
   * Telegram 观感：整窗近黑中性、强调色只出现在小面积（发送键、自己的气泡、名字），
   * 组件统一大圆角、输入框成药丸。只动颜色与圆角，不动尺寸。
   */
  /** 浅色专属样式的选择器作用域：锁定浅色→无条件；锁定深色→不输出；否则跟属性 */
  function lightScope() {
    if (settings.themeLock === 'light') return 'html body';
    if (settings.themeLock === 'dark') return null;
    return 'html body[theme=light]';
  }

  function lookCss() {
    if (settings.look !== 'telegram') return '';
    var ls = lightScope();
    var card = 'var(--md3-surface-high,var(--fill-3))';
    return (
      // 底板：整体压到中性近黑，两侧栏和内容区同色（靠分隔线区分）
      'html,body{background-color:var(--md3-surface,var(--fill-1)) !important}' +
      'html body .layout-content,html body .layout-content-wrapper,html body .cpt-im-wrapper,' +
      'html body .view-room-inner-page,html body .cpt-channel-sidebar,html body .friends-sidebar,' +
      'html body .voice-panel-container{background-color:var(--md3-surface,var(--fill-1)) !important}' +
      // 气泡：大圆角卡片
      'html body .cpt-msg-text-wrapper{border-radius:14px !important;background-color:' + card + ' !important}' +
      'html body .cpt-msg-rich-text,html body .msg-text{color:var(--text-1) !important}' +
      // 输入区：药丸（只给外层上色，内层透明避免双层叠色）
      'html body .im-rich-text-message-input' +
      '{border-radius:22px !important;background-color:' + card + ' !important}' +
      'html body .im-rich-text-message-input .input-div,html body .im-rich-text-message-input .textarea-wrapper' +
      '{border-radius:22px !important;background:transparent !important;background-image:none !important}' +
      'html body .im-rich-text-message-input .input-div{padding-left:16px !important;padding-right:16px !important}' +
      // 发送键：圆形强调色
      'html body .submit-timing-button .cpt-chat-form-button{border-radius:50% !important;' +
      'background-color:var(--md3-primary,var(--brand-fill)) !important;color:var(--fill-1) !important}' +
      // 列表行 / 头像：圆角化
      'html body .cpt-channel-item-wrapper,html body .cpt-friend-item{border-radius:10px !important}' +
      'html body .cpt-chat-room-avatar{border-radius:50% !important}' +
      'html body .cpt-msg-text-wrapper .cpt-chat-img{border-radius:10px !important}' +
      // 浅色下卡片与底板同为浅色，需要一圈极淡描边才分得开
      (ls
        ? ls + ' .cpt-msg-text-wrapper{box-shadow:0 0 0 1px rgba(0,0,0,.05) !important}' +
          ls + ' .im-rich-text-message-input{box-shadow:inset 0 0 0 1px rgba(0,0,0,.07) !important}' +
          ls + ' .cpt-channel-sidebar,' + ls + ' .friends-sidebar' +
          '{box-shadow:inset -1px 0 0 0 rgba(0,0,0,.06) !important}'
        : '') +
      // 分隔线几乎去掉（Telegram 不用重边界）
      'html body .cpt-channel-sidebar{box-shadow:none !important}' +
      'html body .friends-sidebar{box-shadow:none !important}'
    );
  }

  /**
   * 左栏选中框：客户端用 .shortcut-block.active::before 画一圈 1.6px 的方环（radius 12px）。
   * 头像被改成圆形后，方环和圆头像不匹配，所以给几种样式可选，顺便压掉 ui-kit 那条左侧竖条。
   */
  function railSelectCss() {
    var accent = 'var(--md3-primary,var(--brand-text))';
    var block = 'html body .shortcuts .shortcut-block.active';
    var before = block + '::before';
    var av = block + ' .cpt-chat-room-avatar';
    var out = [];
    // 「创建房间 +」的形状跟着左栏选中框走，避免圆头像配方块按钮
    var plus = 'html body .left-sidebar-layout .add-room-wrapper .icon-add-bold,' +
      'html body .left-sidebar-layout .add-room-wrapper .create-room';
    if (settings.railSelect === 'ring') {
      out.push(before + '{border-radius:50% !important;border-color:' + accent + ' !important}');
      out.push(plus + '{border-radius:50% !important}');
      // 环是圆的，头像也必须圆；整条左栏统一成圆，避免选中圆、未选中方的混搭
      out.push('html body .shortcuts .cpt-chat-room-avatar,html body .shortcuts .shortcut-block img' +
        '{border-radius:50% !important}');
      out.push(block + '{box-shadow:none !important}');
    } else if (settings.railSelect === 'square') {
      out.push(before + '{border-radius:12px !important;border-color:' + accent + ' !important}');
      out.push(plus + '{border-radius:12px !important}');
      out.push(av + '{border-radius:12px !important}');
      out.push(block + '{box-shadow:none !important}');
    } else {
      out.push(plus + '{border-radius:50% !important}');
      out.push(before + '{content:none !important;border:0 !important}');
      out.push(block + '{box-shadow:none !important;background-color:var(--md3-container-low,var(--fill-select)) !important}');
    }
    return out.join('');
  }

  var FONT_PRESETS = [
    {
      id: 'google-sans',
      name: 'Google Sans（默认）',
      desc: '几何人文无衬线，MD3 御用西文与数字',
      stack: "'Google Sans','Google Sans Flex','Google Sans Text','Product Sans','Noto Sans SC','PingFang SC','HarmonyOS Sans SC','MiSans','Microsoft YaHei UI',sans-serif",
    },
    {
      id: 'pingfang',
      name: '苹方 / 思源黑体',
      desc: 'Mac 级中文排版与均衡笔画',
      stack: "'PingFang SC','Noto Sans SC','Hiragino Sans GB','Microsoft YaHei UI',sans-serif",
    },
    {
      id: 'noto-sans',
      name: '思源黑体 Noto',
      desc: 'Google / Adobe 开源跨平台黑体',
      stack: "'Noto Sans SC','Source Han Sans SC','Noto Sans','Microsoft YaHei UI',sans-serif",
    },
    {
      id: 'harmony',
      name: '鸿蒙黑体',
      desc: 'HarmonyOS Sans 现代清爽黑体',
      stack: "'HarmonyOS Sans SC','HarmonyOS Sans','Noto Sans SC','Microsoft YaHei UI',sans-serif",
    },
    {
      id: 'misans',
      name: '小米 MiSans',
      desc: '纤细挺拔的现代几何无衬线',
      stack: "'MiSans','MiSans VF','Noto Sans SC','Microsoft YaHei UI',sans-serif",
    },
    {
      id: 'segoe',
      name: 'Win11 Segoe UI',
      desc: 'Windows 11 原生系统界面风格',
      stack: "'Segoe UI Variable','Segoe UI','Noto Sans SC','Microsoft YaHei UI',sans-serif",
    },
    {
      id: 'inter',
      name: 'Inter 极简西文',
      desc: '高 x 高度与清晰数值排版',
      stack: "'Inter','Inter Variable','Segoe UI','Noto Sans SC','Microsoft YaHei UI',sans-serif",
    },
    {
      id: 'wenkai',
      name: '霞鹜文楷',
      desc: '温润书卷手写楷体质感（本地已装生效）',
      stack: "'LXGW WenKai','LXGW WenKai Screen','Kaiti SC','STKaiti','KaiTi',serif",
    },
    {
      id: 'serif',
      name: '思源宋体（衬线）',
      desc: '文艺衬线质感，适合浅色/壁纸皮肤',
      stack: "'Noto Serif SC','Source Han Serif SC','Songti SC','SimSun',Georgia,serif",
    },
    {
      id: 'rounded',
      name: '圆体柔和',
      desc: '柔和圆角笔画，亲和轻盈观感',
      stack: "'Hiragino Maru Gothic ProN','YouYuan','PingFang SC','HarmonyOS Sans SC','Microsoft YaHei UI',sans-serif",
    },
    {
      id: 'mono',
      name: '等宽极客风',
      desc: 'JetBrains Mono / 更纱黑体代码质感',
      stack: "'JetBrains Mono','Cascadia Code','Sarasa Mono SC','Consolas','Noto Sans SC',monospace",
    },
    {
      id: 'system',
      name: '客户端默认',
      desc: '不覆盖黑盒语音原本字体设置',
      stack: '',
    },
  ];

  function findFontPreset(id) {
    for (var i = 0; i < FONT_PRESETS.length; i++) {
      if (FONT_PRESETS[i].id === id) return FONT_PRESETS[i];
    }
    return null;
  }

  function sanitizeFontName(raw) {
    return String(raw || '').replace(/["';{}\n\r\\<>]/g, '').trim().slice(0, 60);
  }

  function sanitizeFontUrl(raw) {
    var s = String(raw || '').trim();
    if (!s || s.length > 500) return '';
    if (!/^file:\/\//i.test(s)) return '';
    if (/["';{}\n\r\\<>]/.test(s)) return '';
    return s;
  }

  function fontFormatHint(url) {
    var m = String(url || '').match(/\.(woff2|woff|otf|ttf)(?:$|[?#])/i);
    if (!m) return '';
    var ext = m[1].toLowerCase();
    if (ext === 'ttf') return " format('truetype')";
    if (ext === 'otf') return " format('opentype')";
    return " format('" + ext + "')";
  }

  function fontStack() {
    if (settings.fontPreset === 'system') return '';
    if (settings.fontPreset === 'custom') {
      var cleanUrl = sanitizeFontUrl(settings.customFontUrl);
      var clean = sanitizeFontName(settings.customFont);
      if (cleanUrl) {
        return (
          "'MD3CustomLocalFont'" +
          (clean ? ',"' + clean + '"' : '') +
          ',"Noto Sans SC","PingFang SC","Microsoft YaHei UI",sans-serif'
        );
      }
      return clean ? '"' + clean + '","Noto Sans SC","PingFang SC","Microsoft YaHei UI",sans-serif' : '';
    }
    var p = findFontPreset(settings.fontPreset) || FONT_PRESETS[0];
    return p ? p.stack : '';
  }

  function fontCss() {
    var st = fontStack();
    if (!st) return '';
    var face = '';
    if (settings.fontPreset === 'custom') {
      var url = sanitizeFontUrl(settings.customFontUrl);
      if (url) {
        face =
          "@font-face{font-family:'MD3CustomLocalFont';src:url(\"" + url + '")' +
          fontFormatHint(url) +
          ';font-display:swap}';
      }
    }
    return (
      face +
      'html,html body,html body #app,html body button,html body input,html body textarea,html body select,' +
      'html body .el-dialog,html body .el-popover,html body .el-dropdown-menu,html body .betterheyboxchat-modal,' +
      'html body .cpt-message-list,html body .cpt-channel-sidebar,html body .friends-sidebar,' +
      'html body .sidebar,html body .cpt-private-chat,html body .cpt-channel-search-wrapper' +
      '{font-family:' + st + ' !important}'
    );
  }

  function shellCss() {
    var out = [];
    if (settings.shellTop) {
      // 底色由 canvasCss 的 html/body 统一负责，这里只处理「非画布层」的容器
      out.push('html body .desktop{background-color:transparent !important}');
    }
    if (settings.shellRail) {
      out.push('html body .left-sidebar-layout{background-color:var(--fill-navi) !important}');
    }
    return out.join('');
  }

  function decls(obj, important) {
    return Object.keys(obj)
      .map(function (k) {
        return k + ':' + obj[k] + (important ? ' !important' : '');
      })
      .join(';');
  }


  // -------------------------------------------------------------- 取色

  /** rgb()/rgba() → {r,g,b,a}；不认识的格式返回 null */
  function parseCssColor(v) {
    var m = String(v || '').match(/rgba?\(([^)]+)\)/i);
    if (!m) return null;
    var parts = m[1].split(',').map(function (x) {
      return parseFloat(x);
    });
    if (parts.length < 3) return null;
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
  }

  /**
   * 从 linear-gradient(...) 里抠颜色标。
   * 官方「自定义房间背景」给的是渐变色，不是图片 —— 这类房间没有可采样的像素，
   * 只能从色标里挑。
   */
  function parseGradientStops(v) {
    var s = String(v || '');
    if (!/gradient\(/i.test(s)) return [];
    var out = [];
    var re = /rgba?\(([^)]+)\)|#([0-9a-f]{3,8})/gi;
    var m;
    while ((m = re.exec(s))) {
      if (m[1]) {
        var p = m[1].split(',').map(function (x) {
          return parseFloat(x);
        });
        if (p.length >= 3) out.push({ r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 });
      } else if (m[2]) {
        var c = parseHex(m[2]);
        if (c) out.push({ r: c.r, g: c.g, b: c.b, a: 1 });
      }
    }
    return out;
  }

  /**
   * 从一组颜色里挑「最够彩、亮度适中」的那个当种子。
   * minChroma：低于这个彩度就认为整段渐变是灰的（遮罩层、暗角），不配当种子 ——
   * 否则 #20201b 这种近灰色会被选走，再被 MD3 强行拉成橄榄绿。
   */
  function pickFromStops(stops, minChroma) {
    var floor = minChroma == null ? 12 : minChroma;
    var best = null;
    var bestScore = -1;
    stops.forEach(function (c) {
      if (c.a != null && c.a < 0.3) return;
      var lch = labToLch(rgbToLab(c));
      if (lch.L < 8 || lch.L > 96) return;
      if (lch.C < floor) return;
      if (lch.C > bestScore) {
        bestScore = lch.C;
        best = { hex: toHex(c), lch: lch };
      }
    });
    return best;
  }

  function cssUrlToSrc(v) {
    var m = String(v || '').match(/url\(["']?([^"')]+)["']?\)/);
    return m ? m[1] : '';
  }

  function computed(el) {
    try {
      return window.getComputedStyle(el);
    } catch (err) {
      return null;
    }
  }

  // 语音栏两个图标的 MD3 替身（Material Symbols，Apache-2.0）
  var VOICE_ICONS = {
    denoise:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -960 960 960"><path d="M440-878q10-1 20-1.5t20-.5q11 0 20.5.5T520-878v80q-10-2-19.5-2h-41q-9.5 0-19.5 2v-80Zm-168 56q17-11 34.5-19t36.5-15l35 72q-20 6-37.5 14.5T306-750l-34-72Zm382 72q-17-11-34.5-19.5T582-784l35-72q19 7 36.5 15t34.5 19l-34 72Zm99 101q-11-17-24-32.5T702-711l63-50q14 14 27 29.5t24 32.5l-63 50Zm-610-48q11-17 23.5-32.5T193-759l63 50q-14 14-26.5 29.5T206-647l-63-50ZM83-532q2-20 7-39.5t11-38.5l79 18q-7 19-11.5 38.5T162-514l-79-18Zm716 21q-2-20-6.5-40T781-590l78-18q6 19 11 38.5t7 39.5l-78 19Zm-18 141q7-19 11-38t6-39l79 18q-2 20-7 39.5T859-351l-78-19Zm-619-76q2 20 6.5 39.5T180-368l-79 18q-6-19-11-38.5T83-428l79-18Zm543 194q14-14 26-29.5t23-32.5l64 50q-11 17-23.5 32.5T768-202l-63-50Zm-511 52q-14-14-26.5-30T144-263l62-50q11 17 23.5 33t26.5 30l-62 50Zm389 23q20-7 37-15t34-19l35 72q-17 11-34.5 19.5T618-104l-35-73Zm-239 74q-19-7-37-15.5T272-138l35-72q17 11 34.5 19.5T379-176l-35 73Zm136 23q-10 0-20-.5T440-82v-80q13 2 40 2h20.5q9.5 0 19.5-2v80q-10 1-19.5 1.5T480-80Zm40-160q-38 0-69.5-23T406-322q-3-9-6.5-17.5T389-355l-55-55q-26-26-40-59.5T280-540q0-75 52.5-127.5T460-720q69 0 120 45.5T639-560h-81q-7-35-34.5-57.5T460-640q-42 0-71 29t-29 71q0 20 8 39.5t23 34.5l54 54q14 14 22.5 30.5T482-348q5 13 15 20.5t23 7.5q17 0 28.5-11.5T560-360h80q0 50-34.5 85T520-240Zm20-160q-25 0-42.5-17.5T480-460q0-26 17.5-43t42.5-17q26 0 43 17t17 43q0 25-17 42.5T540-400Z"/></svg>',
    mic: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -960 960 960"><path d="M480-400q-50 0-85-35t-35-85v-240q0-50 35-85t85-35q50 0 85 35t35 85v240q0 50-35 85t-85 35Zm-40 280v-123q-104-14-172-93t-68-184h80q0 83 58.5 141.5T480-320q83 0 141.5-58.5T680-520h80q0 105-68 184t-172 93v123h-80Z"/></svg>',
  };

  /**
   * 语音栏那两个图标本身由 md3-icons 换图形（它管图标），这里只管「底」：
   *   · .ln-bg / .cl-bg —— AI 降噪图标后那条会滚动的彩虹色带
   *   · .mic-icon .gray —— 麦克风电平轨道（88% 白，方块去掉后会露出来）
   */
  function voiceIconCss() {
    // 这两块底都是客户端用「房间主题色」画的，属于换肤后必然要对齐的部分，
    // 所以不再做成开关（曾被误关过一次，导致房间色方块又冒回来）
    return (
      'html body .cpt-voice-panel .ai-icon .ln-bg,' +
      'html body .cpt-voice-panel .ai-icon .cl-bg,' +
      'html body .ln-bg,html body .cl-bg' +
      '{background:none !important;animation:none !important}' +
      // 降噪「关」时客户端用 .cl-bg 代替 .ln-bg，用 :has 区分两种状态
      'html body .cpt-voice-panel .ai-icon:has(.cl-bg)::after' +
      '{background-color:var(--text-3,var(--text-2)) !important}' +
      'html body .cpt-voice-panel .mic-icon .gray{background:transparent !important}' +
      // 电平条原来是在「房间色方块」里长高的；方块去掉后它会变成一整块大色块，
      // 改成贴在图标下缘的一条细线，说话时才轻轻起伏
      'html body .cpt-voice-panel .mic-icon .green{background:var(--md3-primary,var(--brand-text)) !important;' +
      'top:auto !important;left:4px !important;right:4px !important;bottom:-2px !important;' +
      'max-height:3px !important;border-radius:2px !important;opacity:.8 !important}' +
      // .mic-icon 原本 overflow:hidden，会把图标下方的电平条裁掉
      'html body .cpt-voice-panel .mic-icon{overflow:visible !important}'
    );
  }



  /**
   * MD3 表面层级：surface 给窗口/画布，surfaceLow 给导航栏与语音卡，surfaceHigh 给输入框。
   * 客户端这几个容器原本都用 --fill-input 一把梭，层级是平的，这里按角色分开。
   */
  function surfaceProportions() {
    return (
      'html body .voice-panel-container{background-color:var(--md3-surface-low,var(--fill-2)) !important}' +
      'html body .cpt-voice-panel .mask{background:linear-gradient(transparent 0,var(--md3-surface-low,var(--fill-2)) 100%) !important}' +
      'html body .im-rich-text-message-input,html body .rich-text-message-input,html body .high-rich-text-wrapper,' +
      'html body .cpt-channel-post-publish-input,html body .cpt-comment-rich-text-input' +
      '{background-color:' + inputSurface() + ' !important;background-image:none !important}' +
      'html body .im-rich-text-message-input .input-div,html body .im-rich-text-message-input .textarea-wrapper,' +
      'html body .comment-rich-text-input-inner' +
      '{background:transparent !important;background-image:none !important}' +
      'html body .cpt-message-list,html body .scroll-list-content{background-color:transparent !important}'
    );
  }

  /**
   * 弹层层级收口：绝不碰 #app / .desktop / dialog / mask。
   * 客户端频道栏拖拽条原生 z-index:2000，会竖直劈开语音包弹窗；
   * 拖拽条压到 150，body 级弹层抬到 900/910（低于游戏筛选下拉 1000 与 Element-UI 对话框 2000+）。
   */
  function popupLayerCss() {
    return (
      'html body .channel-sidebar-drag-line{z-index:150 !important}' +
      'html body > .cpt-laughter-selector{z-index:900 !important}' +
      'html body > .column-slider-popover{z-index:910 !important}'
    );
  }

  // ---------------------------------------------------- 应用与存储
















  // ---------------------------------------------------- 配色冲突与接管

  // 已知会改写同一批配色变量的插件
  var RIVALS = [{ id: 'theme-skin', label: '主题皮肤' }];

  function detectActiveRivals() {
    if (!window.BHChat || typeof window.BHChat.getPlugin !== 'function') return [];
    return RIVALS.filter(function (r) {
      try {
        var p = window.BHChat.getPlugin(r.id);
        return !!(p && p.enabled);
      } catch (err) {
        return false;
      }
    });
  }




  // -------------------------------------------------------------- 面板


  // ================================================== 图标部分（原 md3-icons）

  // ICON_SETS:BEGIN (generated: Material Apache-2.0, Phosphor MIT, Fluent MIT, Lucide ISC, MingCute Apache-2.0, Pixelarticons MIT — do not hand-edit)
  var ICON_SETS = {"material":{"settings":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"m370-80-16-128q-13-5-24.5-12T307-235l-119 50L78-375l103-78q-1-7-1-13.5v-27q0-6.5 1-13.5L78-585l110-190 119 50q11-8 23-15t24-12l16-128h220l16 128q13 5 24.5 12t22.5 15l119-50 110 190-103 78q1 7 1 13.5v27q0 6.5-2 13.5l103 78-110 190-118-50q-11 8-23 15t-24 12L590-80H370Zm70-80h79l14-106q31-8 57.5-23.5T639-327l99 41 39-68-86-65q5-14 7-29.5t2-31.5q0-16-2-31.5t-7-29.5l86-65-39-68-99 42q-22-23-48.5-38.5T533-694l-13-106h-79l-14 106q-31 8-57.5 23.5T321-633l-99-41-39 68 86 64q-5 15-7 30t-2 32q0 16 2 31t7 30l-86 65 39 68 99-42q22 23 48.5 38.5T427-266l13 106Zm42-180q58 0 99-41t41-99q0-58-41-99t-99-41q-59 0-99.5 41T342-480q0 58 40.5 99t99.5 41Zm-2-140Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"m370-80-16-128q-13-5-24.5-12T307-235l-119 50L78-375l103-78q-1-7-1-13.5v-27q0-6.5 1-13.5L78-585l110-190 119 50q11-8 23-15t24-12l16-128h220l16 128q13 5 24.5 12t22.5 15l119-50 110 190-103 78q1 7 1 13.5v27q0 6.5-2 13.5l103 78-110 190-118-50q-11 8-23 15t-24 12L590-80H370Zm112-260q58 0 99-41t41-99q0-58-41-99t-99-41q-59 0-99.5 41T342-480q0 58 40.5 99t99.5 41Z\"/></svg>"],"search":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M784-120 532-372q-30 24-69 38t-83 14q-109 0-184.5-75.5T120-580q0-109 75.5-184.5T380-840q109 0 184.5 75.5T640-580q0 44-14 83t-38 69l252 252-56 56ZM380-400q75 0 127.5-52.5T560-580q0-75-52.5-127.5T380-760q-75 0-127.5 52.5T200-580q0 75 52.5 127.5T380-400Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M784-120 532-372q-30 24-69 38t-83 14q-109 0-184.5-75.5T120-580q0-109 75.5-184.5T380-840q109 0 184.5 75.5T640-580q0 44-14 83t-38 69l252 252-56 56ZM380-400q75 0 127.5-52.5T560-580q0-75-52.5-127.5T380-760q-75 0-127.5 52.5T200-580q0 75 52.5 127.5T380-400Z\"/></svg>"],"notifications":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M160-200v-80h80v-280q0-83 50-147.5T420-792v-28q0-25 17.5-42.5T480-880q25 0 42.5 17.5T540-820v28q80 20 130 84.5T720-560v280h80v80H160Zm320-300Zm0 420q-33 0-56.5-23.5T400-160h160q0 33-23.5 56.5T480-80ZM320-280h320v-280q0-66-47-113t-113-47q-66 0-113 47t-47 113v280Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M160-200v-80h80v-280q0-83 50-147.5T420-792v-28q0-25 17.5-42.5T480-880q25 0 42.5 17.5T540-820v28q80 20 130 84.5T720-560v280h80v80H160ZM480-80q-33 0-56.5-23.5T400-160h160q0 33-23.5 56.5T480-80Z\"/></svg>"],"menu":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M120-240v-80h720v80H120Zm0-200v-80h720v80H120Zm0-200v-80h720v80H120Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M120-240v-80h720v80H120Zm0-200v-80h720v80H120Zm0-200v-80h720v80H120Z\"/></svg>"],"group":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M40-160v-112q0-34 17.5-62.5T104-378q62-31 126-46.5T360-440q66 0 130 15.5T616-378q29 15 46.5 43.5T680-272v112H40Zm720 0v-120q0-44-24.5-84.5T666-434q51 6 96 20.5t84 35.5q36 20 55 44.5t19 53.5v120H760ZM360-480q-66 0-113-47t-47-113q0-66 47-113t113-47q66 0 113 47t47 113q0 66-47 113t-113 47Zm400-160q0 66-47 113t-113 47q-11 0-28-2.5t-28-5.5q27-32 41.5-71t14.5-81q0-42-14.5-81T544-792q14-5 28-6.5t28-1.5q66 0 113 47t47 113ZM120-240h480v-32q0-11-5.5-20T580-306q-54-27-109-40.5T360-360q-56 0-111 13.5T140-306q-9 5-14.5 14t-5.5 20v32Zm240-320q33 0 56.5-23.5T440-640q0-33-23.5-56.5T360-720q-33 0-56.5 23.5T280-640q0 33 23.5 56.5T360-560Zm0 320Zm0-400Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M40-160v-112q0-34 17.5-62.5T104-378q62-31 126-46.5T360-440q66 0 130 15.5T616-378q29 15 46.5 43.5T680-272v112H40Zm720 0v-120q0-44-24.5-84.5T666-434q51 6 96 20.5t84 35.5q36 20 55 44.5t19 53.5v120H760ZM360-480q-66 0-113-47t-47-113q0-66 47-113t113-47q66 0 113 47t47 113q0 66-47 113t-113 47Zm400-160q0 66-47 113t-113 47q-11 0-28-2.5t-28-5.5q27-32 41.5-71t14.5-81q0-42-14.5-81T544-792q14-5 28-6.5t28-1.5q66 0 113 47t47 113Z\"/></svg>"],"mail":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h640q33 0 56.5 23.5T880-720v480q0 33-23.5 56.5T800-160H160Zm320-280L160-640v400h640v-400L480-440Zm0-80 320-200H160l320 200ZM160-640v-80 480-400Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h640q33 0 56.5 23.5T880-720v480q0 33-23.5 56.5T800-160H160Zm320-280 320-200v-80L480-520 160-720v80l320 200Z\"/></svg>"],"celebration":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"m80-80 200-560 360 360L80-80Zm132-132 282-100-182-182-100 282Zm370-246-42-42 224-224q32-32 77-32t77 32l24 24-42 42-24-24q-14-14-35-14t-35 14L582-458ZM422-618l-42-42 24-24q14-14 14-34t-14-34l-26-26 42-42 26 26q32 32 32 76t-32 76l-24 24Zm80 80-42-42 144-144q14-14 14-35t-14-35l-64-64 42-42 64 64q32 32 32 77t-32 77L502-538Zm160 160-42-42 64-64q32-32 77-32t77 32l64 64-42 42-64-64q-14-14-35-14t-35 14l-64 64ZM212-212Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"m80-80 200-560 360 360L80-80Zm502-378-42-42 224-224q32-32 77-32t77 32l24 24-42 42-24-24q-14-14-35-14t-35 14L582-458ZM422-618l-42-42 24-24q14-14 14-34t-14-34l-26-26 42-42 26 26q32 32 32 76t-32 76l-24 24Zm80 80-42-42 144-144q14-14 14-35t-14-35l-64-64 42-42 64 64q32 32 32 77t-32 77L502-538Zm160 160-42-42 64-64q32-32 77-32t77 32l64 64-42 42-64-64q-14-14-35-14t-35 14l-64 64Z\"/></svg>"],"chat_bubble":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M80-80v-720q0-33 23.5-56.5T160-880h640q33 0 56.5 23.5T880-800v480q0 33-23.5 56.5T800-240H240L80-80Zm126-240h594v-480H160v525l46-45Zm-46 0v-480 480Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M80-80v-720q0-33 23.5-56.5T160-880h640q33 0 56.5 23.5T880-800v480q0 33-23.5 56.5T800-240H240L80-80Z\"/></svg>"],"apps":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M240-160q-33 0-56.5-23.5T160-240q0-33 23.5-56.5T240-320q33 0 56.5 23.5T320-240q0 33-23.5 56.5T240-160Zm240 0q-33 0-56.5-23.5T400-240q0-33 23.5-56.5T480-320q33 0 56.5 23.5T560-240q0 33-23.5 56.5T480-160Zm240 0q-33 0-56.5-23.5T640-240q0-33 23.5-56.5T720-320q33 0 56.5 23.5T800-240q0 33-23.5 56.5T720-160ZM240-400q-33 0-56.5-23.5T160-480q0-33 23.5-56.5T240-560q33 0 56.5 23.5T320-480q0 33-23.5 56.5T240-400Zm240 0q-33 0-56.5-23.5T400-480q0-33 23.5-56.5T480-560q33 0 56.5 23.5T560-480q0 33-23.5 56.5T480-400Zm240 0q-33 0-56.5-23.5T640-480q0-33 23.5-56.5T720-560q33 0 56.5 23.5T800-480q0 33-23.5 56.5T720-400ZM240-640q-33 0-56.5-23.5T160-720q0-33 23.5-56.5T240-800q33 0 56.5 23.5T320-720q0 33-23.5 56.5T240-640Zm240 0q-33 0-56.5-23.5T400-720q0-33 23.5-56.5T480-800q33 0 56.5 23.5T560-720q0 33-23.5 56.5T480-640Zm240 0q-33 0-56.5-23.5T640-720q0-33 23.5-56.5T720-800q33 0 56.5 23.5T800-720q0 33-23.5 56.5T720-640Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M240-160q-33 0-56.5-23.5T160-240q0-33 23.5-56.5T240-320q33 0 56.5 23.5T320-240q0 33-23.5 56.5T240-160Zm240 0q-33 0-56.5-23.5T400-240q0-33 23.5-56.5T480-320q33 0 56.5 23.5T560-240q0 33-23.5 56.5T480-160Zm240 0q-33 0-56.5-23.5T640-240q0-33 23.5-56.5T720-320q33 0 56.5 23.5T800-240q0 33-23.5 56.5T720-160ZM240-400q-33 0-56.5-23.5T160-480q0-33 23.5-56.5T240-560q33 0 56.5 23.5T320-480q0 33-23.5 56.5T240-400Zm240 0q-33 0-56.5-23.5T400-480q0-33 23.5-56.5T480-560q33 0 56.5 23.5T560-480q0 33-23.5 56.5T480-400Zm240 0q-33 0-56.5-23.5T640-480q0-33 23.5-56.5T720-560q33 0 56.5 23.5T800-480q0 33-23.5 56.5T720-400ZM240-640q-33 0-56.5-23.5T160-720q0-33 23.5-56.5T240-800q33 0 56.5 23.5T320-720q0 33-23.5 56.5T240-640Zm240 0q-33 0-56.5-23.5T400-720q0-33 23.5-56.5T480-800q33 0 56.5 23.5T560-720q0 33-23.5 56.5T480-640Zm240 0q-33 0-56.5-23.5T640-720q0-33 23.5-56.5T720-800q33 0 56.5 23.5T800-720q0 33-23.5 56.5T720-640Z\"/></svg>"],"notifications_off":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M160-200v-80h80v-280q0-33 8.5-65t25.5-61l60 60q-7 16-10.5 32.5T320-560v280h248L56-792l56-56 736 736-56 56-146-144H160Zm560-154-80-80v-126q0-66-47-113t-113-47q-26 0-50 8t-44 24l-58-58q20-16 43-28t49-18v-28q0-25 17.5-42.5T480-880q25 0 42.5 17.5T540-820v28q80 20 130 84.5T720-560v206Zm-276-50Zm36 324q-33 0-56.5-23.5T400-160h160q0 33-23.5 56.5T480-80Zm33-481Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M160-200v-80h80v-280q0-33 8.5-65t25.5-61l126 126H288L56-792l56-56 736 736-56 56-146-144H160Zm560-154L328-746q20-16 43-28t49-18v-28q0-25 17.5-42.5T480-880q25 0 42.5 17.5T540-820v28q80 20 130 84.5T720-560v206ZM480-80q-33 0-56.5-23.5T400-160h160q0 33-23.5 56.5T480-80Z\"/></svg>"],"volume_up":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M560-131v-82q90-26 145-100t55-168q0-94-55-168T560-749v-82q124 28 202 125.5T840-481q0 127-78 224.5T560-131ZM120-360v-240h160l200-200v640L280-360H120Zm440 40v-322q47 22 73.5 66t26.5 96q0 51-26.5 94.5T560-320ZM400-606l-86 86H200v80h114l86 86v-252ZM300-480Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M560-131v-82q90-26 145-100t55-168q0-94-55-168T560-749v-82q124 28 202 125.5T840-481q0 127-78 224.5T560-131ZM120-360v-240h160l200-200v640L280-360H120Zm440 40v-322q47 22 73.5 66t26.5 96q0 51-26.5 94.5T560-320Z\"/></svg>"],"noise_aware":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M440-878q10-1 20-1.5t20-.5q11 0 20.5.5T520-878v80q-10-2-19.5-2h-41q-9.5 0-19.5 2v-80Zm-168 56q17-11 34.5-19t36.5-15l35 72q-20 6-37.5 14.5T306-750l-34-72Zm382 72q-17-11-34.5-19.5T582-784l35-72q19 7 36.5 15t34.5 19l-34 72Zm99 101q-11-17-24-32.5T702-711l63-50q14 14 27 29.5t24 32.5l-63 50Zm-610-48q11-17 23.5-32.5T193-759l63 50q-14 14-26.5 29.5T206-647l-63-50ZM83-532q2-20 7-39.5t11-38.5l79 18q-7 19-11.5 38.5T162-514l-79-18Zm716 21q-2-20-6.5-40T781-590l78-18q6 19 11 38.5t7 39.5l-78 19Zm-18 141q7-19 11-38t6-39l79 18q-2 20-7 39.5T859-351l-78-19Zm-619-76q2 20 6.5 39.5T180-368l-79 18q-6-19-11-38.5T83-428l79-18Zm543 194q14-14 26-29.5t23-32.5l64 50q-11 17-23.5 32.5T768-202l-63-50Zm-511 52q-14-14-26.5-30T144-263l62-50q11 17 23.5 33t26.5 30l-62 50Zm389 23q20-7 37-15t34-19l35 72q-17 11-34.5 19.5T618-104l-35-73Zm-239 74q-19-7-37-15.5T272-138l35-72q17 11 34.5 19.5T379-176l-35 73Zm136 23q-10 0-20-.5T440-82v-80q13 2 40 2h20.5q9.5 0 19.5-2v80q-10 1-19.5 1.5T480-80Zm40-160q-38 0-69.5-23T406-322q-3-9-6.5-17.5T389-355l-55-55q-26-26-40-59.5T280-540q0-75 52.5-127.5T460-720q69 0 120 45.5T639-560h-81q-7-35-34.5-57.5T460-640q-42 0-71 29t-29 71q0 20 8 39.5t23 34.5l54 54q14 14 22.5 30.5T482-348q5 13 15 20.5t23 7.5q17 0 28.5-11.5T560-360h80q0 50-34.5 85T520-240Zm20-160q-25 0-42.5-17.5T480-460q0-26 17.5-43t42.5-17q26 0 43 17t17 43q0 25-17 42.5T540-400Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M440-878q10-1 20-1.5t20-.5q11 0 20.5.5T520-878v80q-10-2-19.5-2h-41q-9.5 0-19.5 2v-80Zm-168 56q17-11 34.5-19t36.5-15l35 72q-20 6-37.5 14.5T306-750l-34-72Zm382 72q-17-11-34.5-19.5T582-784l35-72q19 7 36.5 15t34.5 19l-34 72Zm99 101q-11-17-24-32.5T702-711l63-50q14 14 27 29.5t24 32.5l-63 50Zm-610-48q11-17 23.5-32.5T193-759l63 50q-14 14-26.5 29.5T206-647l-63-50ZM83-532q2-20 7-39.5t11-38.5l79 18q-7 19-11.5 38.5T162-514l-79-18Zm716 21q-2-20-6.5-40T781-590l78-18q6 19 11 38.5t7 39.5l-78 19Zm-18 141q7-19 11-38t6-39l79 18q-2 20-7 39.5T859-351l-78-19Zm-619-76q2 20 6.5 39.5T180-368l-79 18q-6-19-11-38.5T83-428l79-18Zm543 194q14-14 26-29.5t23-32.5l64 50q-11 17-23.5 32.5T768-202l-63-50Zm-511 52q-14-14-26.5-30T144-263l62-50q11 17 23.5 33t26.5 30l-62 50Zm389 23q20-7 37-15t34-19l35 72q-17 11-34.5 19.5T618-104l-35-73Zm-239 74q-19-7-37-15.5T272-138l35-72q17 11 34.5 19.5T379-176l-35 73Zm136 23q-10 0-20-.5T440-82v-80q13 2 40 2h20.5q9.5 0 19.5-2v80q-10 1-19.5 1.5T480-80Zm40-160q-38 0-69.5-23T406-322q-3-9-6.5-17.5T389-355l-55-55q-26-26-40-59.5T280-540q0-75 52.5-127.5T460-720q69 0 120 45.5T639-560h-81q-7-35-34.5-57.5T460-640q-42 0-71 29t-29 71q0 20 8 39.5t23 34.5l54 54q14 14 22.5 30.5T482-348q5 13 15 20.5t23 7.5q17 0 28.5-11.5T560-360h80q0 50-34.5 85T520-240Zm20-160q-25 0-42.5-17.5T480-460q0-26 17.5-43t42.5-17q26 0 43 17t17 43q0 25-17 42.5T540-400Z\"/></svg>"],"mic":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M480-400q-50 0-85-35t-35-85v-240q0-50 35-85t85-35q50 0 85 35t35 85v240q0 50-35 85t-85 35Zm0-240Zm-40 520v-123q-104-14-172-93t-68-184h80q0 83 58.5 141.5T480-320q83 0 141.5-58.5T680-520h80q0 105-68 184t-172 93v123h-80Zm40-360q17 0 28.5-11.5T520-520v-240q0-17-11.5-28.5T480-800q-17 0-28.5 11.5T440-760v240q0 17 11.5 28.5T480-480Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M480-400q-50 0-85-35t-35-85v-240q0-50 35-85t85-35q50 0 85 35t35 85v240q0 50-35 85t-85 35Zm-40 280v-123q-104-14-172-93t-68-184h80q0 83 58.5 141.5T480-320q83 0 141.5-58.5T680-520h80q0 105-68 184t-172 93v123h-80Z\"/></svg>"],"mic_off":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"m710-362-58-58q14-23 21-48t7-52h80q0 44-13 83.5T710-362ZM480-594Zm112 112-72-72v-206q0-17-11.5-28.5T480-800q-17 0-28.5 11.5T440-760v126l-80-80v-46q0-50 35-85t85-35q50 0 85 35t35 85v240q0 11-2.5 20t-5.5 18ZM440-120v-123q-104-14-172-93t-68-184h80q0 83 57.5 141.5T480-320q34 0 64.5-10.5T600-360l57 57q-29 23-63.5 39T520-243v123h-80Zm352 64L56-792l56-56 736 736-56 56Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"m710-362-58-58q14-23 21-48t7-52h80q0 44-13 83.5T710-362ZM592-482 360-714v-46q0-50 35-85t85-35q50 0 85 35t35 85v240q0 11-2.5 20t-5.5 18ZM440-120v-124q-104-14-172-92.5T200-520h80q0 83 58.5 141.5T480-320q34 0 64.5-10.5T600-360l57 57q-29 23-63.5 38.5T520-244v124h-80Zm352 64L56-792l56-56 736 736-56 56Z\"/></svg>"],"volume_off":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M792-56 671-177q-25 16-53 27.5T560-131v-82q14-5 27.5-10t25.5-12L480-368v208L280-360H120v-240h128L56-792l56-56 736 736-56 56Zm-8-232-58-58q17-31 25.5-65t8.5-70q0-94-55-168T560-749v-82q124 28 202 125.5T840-481q0 53-14.5 102T784-288ZM650-422l-90-90v-130q47 22 73.5 66t26.5 96q0 15-2.5 29.5T650-422ZM480-592 376-696l104-104v208Zm-80 238v-94l-72-72H200v80h114l86 86Zm-36-130Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 -960 960 960\"><path d=\"M792-56 671-177q-25 16-53 27.5T560-131v-82q14-5 27.5-10t25.5-12L480-368v208L280-360H120v-240h128L56-792l56-56 736 736-56 56Zm-8-232-58-58q17-31 25.5-65t8.5-70q0-94-55-168T560-749v-82q124 28 202 125.5T840-481q0 53-14.5 102T784-288ZM650-422l-90-90v-130q47 22 73.5 66t26.5 96q0 15-2.5 29.5T650-422ZM480-592 376-696l104-104v208Z\"/></svg>"]},"lucide":{"settings":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><g fill=\"none\" stroke=\"#000\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\"><path d=\"M9.671 4.136a2.34 2.34 0 0 1 4.659 0a2.34 2.34 0 0 0 3.319 1.915a2.34 2.34 0 0 1 2.33 4.033a2.34 2.34 0 0 0 0 3.831a2.34 2.34 0 0 1-2.33 4.033a2.34 2.34 0 0 0-3.319 1.915a2.34 2.34 0 0 1-4.659 0a2.34 2.34 0 0 0-3.32-1.915a2.34 2.34 0 0 1-2.33-4.033a2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/></g></svg>"],"search":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><g fill=\"none\" stroke=\"#000\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\"><path d=\"m21 21l-4.34-4.34\"/><circle cx=\"11\" cy=\"11\" r=\"8\"/></g></svg>"],"notifications":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"none\" stroke=\"#000\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\" d=\"M10.268 21a2 2 0 0 0 3.464 0m-10.47-5.674A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326\"/></svg>"],"menu":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"none\" stroke=\"#000\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\" d=\"M4 5h16M4 12h16M4 19h16\"/></svg>"],"group":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><g fill=\"none\" stroke=\"#000\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\"><path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 3.128a4 4 0 0 1 0 7.744M22 21v-2a4 4 0 0 0-3-3.87\"/><circle cx=\"9\" cy=\"7\" r=\"4\"/></g></svg>"],"mail":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><g fill=\"none\" stroke=\"#000\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\"><path d=\"m22 7l-8.991 5.727a2 2 0 0 1-2.009 0L2 7\"/><rect width=\"20\" height=\"16\" x=\"2\" y=\"4\" rx=\"2\"/></g></svg>"],"celebration":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"none\" stroke=\"#000\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\" d=\"M10 2.015a3 3 0 0 1 .836 3.216m3.694 3.618c0-.798.37-1.596 1.755-1.596c1.126 0 1.855-.515 1.855-1.684C18.153 2.948 20.6 2 22 2m-7 0h.01M21 16h.01m.99-4.236a3 3 0 0 0-4.246.247M22 7h.01M3.828 15.828L8.13 20.13m-2.67-8.668l7.001 7M6 3h.01m.581 5.465a1 1 0 0 1 1.585-.249l7.595 7.454a1 1 0 0 1-.341 1.646l-12.134 4.68A1 1 0 0 1 2 20.713L6.54 8.579z\"/></svg>"],"chat_bubble":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"none\" stroke=\"#000\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\" d=\"M2.992 16.342a2 2 0 0 1 .094 1.167l-1.065 3.29a1 1 0 0 0 1.236 1.168l3.413-.998a2 2 0 0 1 1.099.092a10 10 0 1 0-4.777-4.719\"/></svg>"],"apps":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><g fill=\"none\" stroke=\"#000\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\"><rect width=\"7\" height=\"7\" x=\"3\" y=\"3\" rx=\"1\"/><rect width=\"7\" height=\"7\" x=\"14\" y=\"3\" rx=\"1\"/><rect width=\"7\" height=\"7\" x=\"14\" y=\"14\" rx=\"1\"/><rect width=\"7\" height=\"7\" x=\"3\" y=\"14\" rx=\"1\"/></g></svg>"],"notifications_off":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"none\" stroke=\"#000\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\" d=\"M10.268 21a2 2 0 0 0 3.464 0M17 17H4a1 1 0 0 1-.74-1.673C4.59 13.956 6 12.499 6 8a6 6 0 0 1 .258-1.742M2 2l20 20M8.668 3.01A6 6 0 0 1 18 8c0 2.687.77 4.653 1.707 6.05\"/></svg>"],"volume_up":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"none\" stroke=\"#000\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\" d=\"M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298zM16 9a5 5 0 0 1 0 6m3.364 3.364a9 9 0 0 0 0-12.728\"/></svg>"],"noise_aware":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"none\" stroke=\"#000\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\" d=\"M2 10v3m4-7v11m4-14v18m4-13v7m4-10v13m4-8v3\"/></svg>"],"mic":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><g fill=\"none\" stroke=\"#000\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\"><path d=\"M12 19v3m7-12v2a7 7 0 0 1-14 0v-2\"/><rect width=\"6\" height=\"13\" x=\"9\" y=\"2\" rx=\"3\"/></g></svg>"],"mic_off":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><g fill=\"none\" stroke=\"#000\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\"><path d=\"M12 19v3m3-12.66V5a3 3 0 0 0-5.68-1.33m7.63 13.28A7 7 0 0 1 5 12v-2m13.89 3.23A7 7 0 0 0 19 12v-2M2 2l20 20\"/><path d=\"M9 9v3a3 3 0 0 0 5.12 2.12\"/></g></svg>"],"volume_off":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"none\" stroke=\"#000\" stroke-linecap=\"round\" stroke-linejoin=\"round\" stroke-width=\"2\" d=\"M11 4.702a.7.7 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.7.7 0 0 0 11 19.298zm5.5 9.798l5-5m-5 0l5 5\"/></svg>"]},"fluent":{"settings":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M12.012 2.25c.734.008 1.465.093 2.182.253a.75.75 0 0 1 .582.649l.17 1.527a1.384 1.384 0 0 0 1.927 1.116l1.4-.615a.75.75 0 0 1 .85.174a9.8 9.8 0 0 1 2.205 3.792a.75.75 0 0 1-.272.825l-1.241.916a1.38 1.38 0 0 0 0 2.226l1.243.915a.75.75 0 0 1 .272.826a9.8 9.8 0 0 1-2.204 3.792a.75.75 0 0 1-.849.175l-1.406-.617a1.38 1.38 0 0 0-1.926 1.114l-.17 1.526a.75.75 0 0 1-.571.647a9.5 9.5 0 0 1-4.406 0a.75.75 0 0 1-.572-.647l-.169-1.524a1.382 1.382 0 0 0-1.925-1.11l-1.406.616a.75.75 0 0 1-.85-.175a9.8 9.8 0 0 1-2.203-3.796a.75.75 0 0 1 .272-.826l1.243-.916a1.38 1.38 0 0 0 0-2.226l-1.243-.914a.75.75 0 0 1-.272-.826a9.8 9.8 0 0 1 2.205-3.792a.75.75 0 0 1 .85-.174l1.4.615a1.387 1.387 0 0 0 1.93-1.118l.17-1.526a.75.75 0 0 1 .583-.65q1.074-.238 2.201-.252m0 1.5a9 9 0 0 0-1.354.117l-.11.977A2.886 2.886 0 0 1 6.526 7.17l-.899-.394A8.3 8.3 0 0 0 4.28 9.092l.797.587a2.88 2.88 0 0 1 .001 4.643l-.799.588c.32.842.776 1.626 1.348 2.322l.905-.397a2.882 2.882 0 0 1 4.017 2.318l.109.984c.89.15 1.799.15 2.688 0l.11-.984a2.88 2.88 0 0 1 4.018-2.322l.904.396a8.3 8.3 0 0 0 1.348-2.318l-.798-.588a2.88 2.88 0 0 1-.001-4.643l.797-.587a8.3 8.3 0 0 0-1.348-2.317l-.897.393a2.884 2.884 0 0 1-4.023-2.324l-.109-.976a9 9 0 0 0-1.334-.117M12 8.25a3.75 3.75 0 1 1 0 7.5a3.75 3.75 0 0 1 0-7.5m0 1.5a2.25 2.25 0 1 0 0 4.5a2.25 2.25 0 0 0 0-4.5\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M12.012 2.25c.734.008 1.465.093 2.182.253a.75.75 0 0 1 .582.649l.17 1.527a1.384 1.384 0 0 0 1.927 1.116l1.4-.615a.75.75 0 0 1 .85.174a9.8 9.8 0 0 1 2.205 3.792a.75.75 0 0 1-.272.825l-1.241.916a1.38 1.38 0 0 0 0 2.226l1.243.915a.75.75 0 0 1 .272.826a9.8 9.8 0 0 1-2.204 3.792a.75.75 0 0 1-.849.175l-1.406-.617a1.38 1.38 0 0 0-1.926 1.114l-.17 1.526a.75.75 0 0 1-.571.647a9.5 9.5 0 0 1-4.406 0a.75.75 0 0 1-.572-.647l-.169-1.524a1.382 1.382 0 0 0-1.925-1.11l-1.406.616a.75.75 0 0 1-.85-.175a9.8 9.8 0 0 1-2.203-3.796a.75.75 0 0 1 .272-.826l1.243-.916a1.38 1.38 0 0 0 0-2.226l-1.243-.914a.75.75 0 0 1-.272-.826a9.8 9.8 0 0 1 2.205-3.792a.75.75 0 0 1 .85-.174l1.4.615a1.387 1.387 0 0 0 1.93-1.118l.17-1.526a.75.75 0 0 1 .583-.65q1.074-.238 2.201-.252M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6\"/></svg>"],"search":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M16.102 17.162a8 8 0 1 1 1.06-1.06l4.618 4.618a.75.75 0 1 1-1.06 1.06zM17.5 11a6.5 6.5 0 1 0-13 0a6.5 6.5 0 0 0 13 0\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M15.843 17.368a8 8 0 1 1 1.428-1.4l4.427 4.316a1 1 0 1 1-1.396 1.432zM17 11a6 6 0 1 0-12 0a6 6 0 0 0 12 0\"/></svg>"],"notifications":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M12 1.996a7.49 7.49 0 0 1 7.496 7.25l.004.25v4.097l1.38 3.156a1.25 1.25 0 0 1-1.145 1.75L15 18.502a3 3 0 0 1-5.995.177L9 18.499H4.275a1.25 1.25 0 0 1-1.147-1.747L4.5 13.594V9.496c0-4.155 3.352-7.5 7.5-7.5M13.5 18.5l-3 .002a1.5 1.5 0 0 0 2.993.145zM12 3.496c-3.32 0-6 2.674-6 6v4.41L4.656 17h14.697L18 13.907V9.509l-.003-.225A5.99 5.99 0 0 0 12 3.496\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M9.042 19.003h5.916a3 3 0 0 1-5.916 0m2.958-17a7.5 7.5 0 0 1 7.5 7.5v4l1.418 3.16A.95.95 0 0 1 20.052 18h-16.1a.95.95 0 0 1-.867-1.338l1.415-3.16V9.49l.005-.25A7.5 7.5 0 0 1 12 2.004\"/></svg>"],"menu":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M2.753 18h18.5a.75.75 0 0 1 .101 1.493l-.101.007h-18.5a.75.75 0 0 1-.102-1.494zh18.5zm0-6.497h18.5a.75.75 0 0 1 .101 1.493l-.101.007h-18.5a.75.75 0 0 1-.102-1.494zh18.5zm-.001-6.5h18.5a.75.75 0 0 1 .102 1.493l-.102.007h-18.5A.75.75 0 0 1 2.65 5.01zh18.5z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M3 17h18a1 1 0 0 1 .117 1.993L21 19H3a1 1 0 0 1-.117-1.993zh18zm0-6l18-.002a1 1 0 0 1 .117 1.993l-.117.007L3 13a1 1 0 0 1-.117-1.993zl18-.002zm0-6h18a1 1 0 0 1 .117 1.993L21 7H3a1 1 0 0 1-.117-1.993zh18z\"/></svg>"],"group":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M5.5 8a2.5 2.5 0 1 1 5 0a2.5 2.5 0 0 1-5 0M8 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8m7.5 5a1.5 1.5 0 1 1 3 0a1.5 1.5 0 0 1-3 0M17 6a3 3 0 1 0 0 6a3 3 0 0 0 0-6m-2.752 13.038c.703.285 1.604.462 2.753.462c2.282 0 3.586-.697 4.297-1.558c.345-.418.52-.84.61-1.163a2.7 2.7 0 0 0 .093-.573v-.027A2.18 2.18 0 0 0 19.822 14H14.18q-.042 0-.082.002c.394.41.68.925.816 1.498h4.908c.372 0 .674.299.679.669l-.003.032q-.006.058-.037.18a1.6 1.6 0 0 1-.32.605c-.35.426-1.172 1.014-3.14 1.014c-.98 0-1.676-.146-2.17-.345c-.108.4-.286.883-.583 1.383M4.25 14A2.25 2.25 0 0 0 2 16.25v.278a2 2 0 0 0 .014.208a4.5 4.5 0 0 0 .778 2.07C3.61 19.974 5.172 21 8 21s4.39-1.025 5.208-2.195a4.5 4.5 0 0 0 .778-2.07a3 3 0 0 0 .014-.207v-.278A2.25 2.25 0 0 0 11.75 14zm-.75 2.507v-.257a.75.75 0 0 1 .75-.75h7.5a.75.75 0 0 1 .75.75v.257l-.007.08a3 3 0 0 1-.514 1.358C11.486 18.65 10.422 19.5 8 19.5s-3.486-.85-3.98-1.555a3 3 0 0 1-.513-1.358z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M8 12a4 4 0 1 0 0-8a4 4 0 0 0 0 8m9 0a3 3 0 1 0 0-6a3 3 0 0 0 0 6M4.25 14A2.25 2.25 0 0 0 2 16.25v.25S2 21 8 21s6-4.5 6-4.5v-.25A2.25 2.25 0 0 0 11.75 14zM17 19.5c-1.171 0-2.068-.181-2.755-.458a5.5 5.5 0 0 0 .736-2.207A4 4 0 0 0 15 16.55v-.3a3.24 3.24 0 0 0-.902-2.248L14.2 14h5.6a2.2 2.2 0 0 1 2.2 2.2s0 3.3-5 3.3\"/></svg>"],"mail":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M5.25 4h13.5a3.25 3.25 0 0 1 3.245 3.066L22 7.25v9.5a3.25 3.25 0 0 1-3.066 3.245L18.75 20H5.25a3.25 3.25 0 0 1-3.245-3.066L2 16.75v-9.5a3.25 3.25 0 0 1 3.066-3.245zh13.5zM20.5 9.373l-8.15 4.29a.75.75 0 0 1-.603.043l-.096-.042L3.5 9.374v7.376a1.75 1.75 0 0 0 1.606 1.744l.144.006h13.5a1.75 1.75 0 0 0 1.744-1.607l.006-.143zM18.75 5.5H5.25a1.75 1.75 0 0 0-1.744 1.606L3.5 7.25v.429l8.5 4.474l8.5-4.475V7.25a1.75 1.75 0 0 0-1.607-1.744z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M22 8.608v8.142a3.25 3.25 0 0 1-3.066 3.245L18.75 20H5.25a3.25 3.25 0 0 1-3.245-3.066L2 16.75V8.608l9.652 5.056a.75.75 0 0 0 .696 0zM5.25 4h13.5a3.25 3.25 0 0 1 3.234 2.924L12 12.154l-9.984-5.23a3.25 3.25 0 0 1 3.048-2.919zh13.5z\"/></svg>"],"celebration":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M8.665 15.735c.245.173.537.265.836.264v-.004a1.44 1.44 0 0 0 1.327-.872l.613-1.864a2.87 2.87 0 0 1 1.817-1.812l1.778-.578a1.442 1.442 0 0 0-.052-2.74l-1.755-.57a2.88 2.88 0 0 1-1.822-1.823l-.578-1.777a1.446 1.446 0 0 0-2.732.022l-.583 1.792a2.88 2.88 0 0 1-1.77 1.786l-1.777.57a1.444 1.444 0 0 0 .017 2.735l1.754.569a2.89 2.89 0 0 1 1.822 1.826l.578 1.775c.099.283.283.527.527.7m-.374-4.25a4 4 0 0 0-.363-.413h.003a4.4 4.4 0 0 0-1.72-1.063l-1.6-.508l1.611-.524a4.4 4.4 0 0 0 1.69-1.065a4.45 4.45 0 0 0 1.041-1.708l.515-1.582l.516 1.587a4.38 4.38 0 0 0 2.781 2.773l1.62.522l-1.59.515a4.38 4.38 0 0 0-2.774 2.775l-.515 1.582l-.515-1.585a4.4 4.4 0 0 0-.7-1.306m8.041 9.297a1.12 1.12 0 0 1-.41-.55l-.328-1.006a1.3 1.3 0 0 0-.821-.823l-.991-.323a1.15 1.15 0 0 1-.781-1.083a1.14 1.14 0 0 1 .771-1.08l1.006-.326a1.3 1.3 0 0 0 .8-.82l.324-.991a1.143 1.143 0 0 1 2.157-.021l.329 1.014a1.3 1.3 0 0 0 .82.816l.992.323a1.141 1.141 0 0 1 .039 2.165l-1.014.329a1.3 1.3 0 0 0-.818.822l-.322.989c-.078.23-.226.43-.425.57a1.14 1.14 0 0 1-1.328-.005m-1.03-3.783A2.8 2.8 0 0 1 17 18.708a2.8 2.8 0 0 1 1.7-1.7a2.81 2.81 0 0 1-1.718-1.708a2.8 2.8 0 0 1-1.682 1.699\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M8.665 15.735c.245.173.537.265.836.264v-.004a1.44 1.44 0 0 0 1.327-.872l.613-1.864a2.87 2.87 0 0 1 1.817-1.812l1.778-.578a1.442 1.442 0 0 0-.052-2.74l-1.755-.57a2.88 2.88 0 0 1-1.822-1.823l-.578-1.777a1.446 1.446 0 0 0-2.732.022l-.583 1.792a2.88 2.88 0 0 1-1.77 1.786l-1.777.57a1.444 1.444 0 0 0 .017 2.735l1.754.569a2.89 2.89 0 0 1 1.822 1.826l.578 1.775c.099.283.283.527.527.7m7.667 5.047a1.12 1.12 0 0 1-.41-.55l-.328-1.006a1.3 1.3 0 0 0-.821-.823l-.991-.323a1.15 1.15 0 0 1-.781-1.083a1.14 1.14 0 0 1 .771-1.08l1.006-.326a1.3 1.3 0 0 0 .8-.82l.324-.991a1.143 1.143 0 0 1 2.157-.021l.329 1.014a1.3 1.3 0 0 0 .82.816l.992.323a1.141 1.141 0 0 1 .039 2.165l-1.014.329a1.3 1.3 0 0 0-.818.822l-.322.989c-.078.23-.226.43-.425.57a1.14 1.14 0 0 1-1.328-.005\"/></svg>"],"chat_bubble":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M12 2c5.523 0 10 4.477 10 10s-4.477 10-10 10a9.96 9.96 0 0 1-4.587-1.112l-3.826 1.067a1.25 1.25 0 0 1-1.54-1.54l1.068-3.823A9.96 9.96 0 0 1 2 12C2 6.477 6.477 2 12 2m0 1.5A8.5 8.5 0 0 0 3.5 12c0 1.47.373 2.883 1.073 4.137l.15.27l-1.112 3.984l3.987-1.112l.27.15A8.5 8.5 0 1 0 12 3.5M8.75 13h4.498a.75.75 0 0 1 .102 1.493l-.102.007H8.75a.75.75 0 0 1-.102-1.493zh4.498zm0-3.5h6.505a.75.75 0 0 1 .101 1.493l-.101.007H8.75a.75.75 0 0 1-.102-1.493zh6.505z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M12 2c5.523 0 10 4.477 10 10s-4.477 10-10 10a9.96 9.96 0 0 1-4.644-1.142l-4.29 1.117a.85.85 0 0 1-1.037-1.036l1.116-4.289A9.96 9.96 0 0 1 2 12C2 6.477 6.477 2 12 2m1.252 11H8.75l-.102.007a.75.75 0 0 0 0 1.486l.102.007h4.502l.101-.007a.75.75 0 0 0 0-1.486zm1.998-3.5h-6.5l-.102.007a.75.75 0 0 0 0 1.486L8.75 11h6.5l.102-.007a.75.75 0 0 0 0-1.486z\"/></svg>"],"apps":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M8.75 13A2.25 2.25 0 0 1 11 15.25v3.5A2.25 2.25 0 0 1 8.75 21h-3.5A2.25 2.25 0 0 1 3 18.75v-3.5A2.25 2.25 0 0 1 5.25 13zm10 0A2.25 2.25 0 0 1 21 15.25v3.5A2.25 2.25 0 0 1 18.75 21h-3.5A2.25 2.25 0 0 1 13 18.75v-3.5A2.25 2.25 0 0 1 15.25 13zm-10 1.5h-3.5a.75.75 0 0 0-.75.75v3.5c0 .414.336.75.75.75h3.5a.75.75 0 0 0 .75-.75v-3.5a.75.75 0 0 0-.75-.75m10 0h-3.5a.75.75 0 0 0-.75.75v3.5c0 .414.336.75.75.75h3.5a.75.75 0 0 0 .75-.75v-3.5a.75.75 0 0 0-.75-.75M8.75 3A2.25 2.25 0 0 1 11 5.25v3.5A2.25 2.25 0 0 1 8.75 11h-3.5A2.25 2.25 0 0 1 3 8.75v-3.5A2.25 2.25 0 0 1 5.25 3zm10 0A2.25 2.25 0 0 1 21 5.25v3.5A2.25 2.25 0 0 1 18.75 11h-3.5A2.25 2.25 0 0 1 13 8.75v-3.5A2.25 2.25 0 0 1 15.25 3zm-10 1.5h-3.5a.75.75 0 0 0-.75.75v3.5c0 .414.336.75.75.75h3.5a.75.75 0 0 0 .75-.75v-3.5a.75.75 0 0 0-.75-.75m10 0h-3.5a.75.75 0 0 0-.75.75v3.5c0 .414.336.75.75.75h3.5a.75.75 0 0 0 .75-.75v-3.5a.75.75 0 0 0-.75-.75\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M8.75 13A2.25 2.25 0 0 1 11 15.25v3.5A2.25 2.25 0 0 1 8.75 21h-3.5A2.25 2.25 0 0 1 3 18.75v-3.5A2.25 2.25 0 0 1 5.25 13zm10 0A2.25 2.25 0 0 1 21 15.25v3.5A2.25 2.25 0 0 1 18.75 21h-3.5A2.25 2.25 0 0 1 13 18.75v-3.5A2.25 2.25 0 0 1 15.25 13zm-10-10A2.25 2.25 0 0 1 11 5.25v3.5A2.25 2.25 0 0 1 8.75 11h-3.5A2.25 2.25 0 0 1 3 8.75v-3.5A2.25 2.25 0 0 1 5.25 3zm10 0A2.25 2.25 0 0 1 21 5.25v3.5A2.25 2.25 0 0 1 18.75 11h-3.5A2.25 2.25 0 0 1 13 8.75v-3.5A2.25 2.25 0 0 1 15.25 3z\"/></svg>"],"notifications_off":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"m5.22 6.28l-3-3a.75.75 0 0 1 1.06-1.06l18.5 18.5a.75.75 0 1 1-1.06 1.06l-3.28-3.28l-2.44.001a3 3 0 0 1-5.995.177L9 18.499H4.275a1.25 1.25 0 0 1-1.147-1.747L4.5 13.594V9.496c0-1.152.258-2.242.72-3.216M15.94 17L6.364 7.425A6 6 0 0 0 6 9.496v4.41L4.656 17zm-2.44 1.5l-3 .001a1.5 1.5 0 0 0 2.993.145zm4.5-4.593l.708 1.62l2.188 2.187a1.25 1.25 0 0 0-.016-.965l-1.38-3.156V9.496l-.004-.25A7.49 7.49 0 0 0 12 1.995A7.48 7.48 0 0 0 7.043 3.86l1.064 1.064A5.98 5.98 0 0 1 12 3.496a5.99 5.99 0 0 1 5.997 5.788l.003.225z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M3.28 2.22a.75.75 0 1 0-1.06 1.06l3.004 3.005c-.429.9-.683 1.9-.72 2.956l-.004.25v4.012l-1.415 3.16a.95.95 0 0 0 .867 1.338h12.989l3.778 3.78a.75.75 0 0 0 1.061-1.061zm17.722 14.832a.95.95 0 0 1-.194.574L7.051 3.87A7.5 7.5 0 0 1 19.5 9.504v3.998l1.417 3.16a.95.95 0 0 1 .084.39m-6.044 1.951a3 3 0 0 1-5.916 0z\"/></svg>"],"volume_up":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M15 4.25c0-1.08-1.274-1.651-2.08-.935L8.427 7.31a.75.75 0 0 1-.498.19H4.25A2.25 2.25 0 0 0 2 9.748v4.497a2.25 2.25 0 0 0 2.25 2.25h3.68a.75.75 0 0 1 .498.19l4.491 3.993c.806.717 2.081.145 2.081-.934zM9.425 8.43L13.5 4.806v14.382l-4.075-3.623a2.25 2.25 0 0 0-1.495-.569H4.25a.75.75 0 0 1-.75-.75V9.748a.75.75 0 0 1 .75-.75h3.68a2.25 2.25 0 0 0 1.495-.568m9.567-2.533a.75.75 0 0 1 1.049.156A9.96 9.96 0 0 1 22 12a9.96 9.96 0 0 1-1.96 5.947a.75.75 0 1 1-1.205-.893A8.46 8.46 0 0 0 20.5 12a8.46 8.46 0 0 0-1.665-5.053a.75.75 0 0 1 .157-1.05m-1.849 2.472a.75.75 0 0 1 1.017.302c.536.991.84 2.125.84 3.329a7 7 0 0 1-.84 3.328a.75.75 0 0 1-1.32-.714c.42-.777.66-1.667.66-2.615a5.5 5.5 0 0 0-.66-2.614a.75.75 0 0 1 .303-1.016\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M15 4.25v15.496c0 1.079-1.274 1.651-2.08.934l-4.492-3.994a.75.75 0 0 0-.498-.189H4.25A2.25 2.25 0 0 1 2 14.247V9.749A2.25 2.25 0 0 1 4.25 7.5h3.68a.75.75 0 0 0 .498-.19l4.491-3.993C13.726 2.6 15 3.172 15 4.25m3.992 1.648a.75.75 0 0 1 1.049.156A9.96 9.96 0 0 1 22 12.001a9.96 9.96 0 0 1-1.96 5.946a.75.75 0 0 1-1.205-.893a8.46 8.46 0 0 0 1.665-5.053a8.46 8.46 0 0 0-1.665-5.054a.75.75 0 0 1 .157-1.05M17.143 8.37a.75.75 0 0 1 1.017.302c.536.99.84 2.125.84 3.329a7 7 0 0 1-.84 3.328a.75.75 0 0 1-1.32-.714a5.5 5.5 0 0 0 .66-2.614c0-.948-.24-1.838-.66-2.615a.75.75 0 0 1 .303-1.016\"/></svg>"],"noise_aware":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M11 8.75a.75.75 0 0 0-1.5 0v6.5a.75.75 0 0 0 1.5 0zm6 0a.75.75 0 0 0-1.5 0v6.5a.75.75 0 0 0 1.5 0zm-3 1.5a.75.75 0 0 0-1.5 0v3.5a.75.75 0 0 0 1.5 0zm-6 .5a.75.75 0 0 0-1.5 0v2.5a.75.75 0 0 0 1.5 0zM12 2C6.477 2 2 6.477 2 12s4.477 10 10 10s10-4.477 10-10S17.523 2 12 2M3.5 12a8.5 8.5 0 1 1 17 0a8.5 8.5 0 0 1-17 0\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M12 2C6.477 2 2 6.477 2 12s4.477 10 10 10s10-4.477 10-10S17.523 2 12 2m-1 6.75v6.5a.75.75 0 0 1-1.5 0v-6.5a.75.75 0 0 1 1.5 0m6 0v6.5a.75.75 0 0 1-1.5 0v-6.5a.75.75 0 0 1 1.5 0m-3 1.5v3.5a.75.75 0 0 1-1.5 0v-3.5a.75.75 0 0 1 1.5 0m-6 .5v2.5a.75.75 0 0 1-1.5 0v-2.5a.75.75 0 0 1 1.5 0\"/></svg>"],"mic":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M18.25 11a.75.75 0 0 1 .743.648l.007.102v.5a6.75 6.75 0 0 1-6.249 6.732l-.001 2.268a.75.75 0 0 1-1.493.102l-.007-.102v-2.268a6.75 6.75 0 0 1-6.246-6.496L5 12.25v-.5a.75.75 0 0 1 1.493-.102l.007.102v.5a5.25 5.25 0 0 0 5.034 5.246l.216.004h.5a5.25 5.25 0 0 0 5.246-5.034l.004-.216v-.5a.75.75 0 0 1 .75-.75M12 2a4 4 0 0 1 4 4v6a4 4 0 0 1-8 0V6a4 4 0 0 1 4-4m0 1.5A2.5 2.5 0 0 0 9.5 6v6a2.5 2.5 0 0 0 5 0V6A2.5 2.5 0 0 0 12 3.5\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M18.25 11a.75.75 0 0 1 .743.648l.007.102v.5a6.75 6.75 0 0 1-6.249 6.732l-.001 2.268a.75.75 0 0 1-1.493.102l-.007-.102v-2.268a6.75 6.75 0 0 1-6.246-6.496L5 12.25v-.5a.75.75 0 0 1 1.493-.102l.007.102v.5a5.25 5.25 0 0 0 5.034 5.246l.216.004h.5a5.25 5.25 0 0 0 5.246-5.034l.004-.216v-.5a.75.75 0 0 1 .75-.75M12 2a4 4 0 0 1 4 4v6a4 4 0 0 1-8 0V6a4 4 0 0 1 4-4\"/></svg>"],"mic_off":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M3.28 2.22a.75.75 0 1 0-1.06 1.06L8 9.06V12a4 4 0 0 0 6.248 3.309l1.146 1.146A5.23 5.23 0 0 1 12.25 17.5h-.5l-.216-.004A5.25 5.25 0 0 1 6.5 12.25v-.5l-.007-.102A.75.75 0 0 0 5 11.75v.5l.004.236a6.75 6.75 0 0 0 6.246 6.496v2.268l.007.102a.75.75 0 0 0 1.493-.102l.001-2.268a6.7 6.7 0 0 0 3.712-1.458l4.256 4.256a.75.75 0 0 0 1.061-1.06zm9.876 11.997A2.5 2.5 0 0 1 9.5 12v-1.44zM14.5 6v5.318l1.43 1.43Q16 12.384 16 12V6a4 4 0 0 0-7.862-1.044L9.5 6.318V6a2.5 2.5 0 0 1 5 0m2.696 8.014l1.146 1.146A6.7 6.7 0 0 0 19 12.25v-.5l-.007-.102a.75.75 0 0 0-1.493.102v.5l-.004.216a5.2 5.2 0 0 1-.3 1.548\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M3.28 2.22a.75.75 0 1 0-1.06 1.06L8 9.06V12a4 4 0 0 0 6.248 3.309l1.146 1.146A5.23 5.23 0 0 1 12.25 17.5h-.5l-.216-.004A5.25 5.25 0 0 1 6.5 12.25v-.5l-.007-.102A.75.75 0 0 0 5 11.75v.5l.004.236a6.75 6.75 0 0 0 6.246 6.496v2.268l.007.102a.75.75 0 0 0 1.493-.102l.001-2.268a6.7 6.7 0 0 0 3.712-1.458l4.256 4.256a.75.75 0 0 0 1.061-1.06zm13.916 11.794l1.146 1.146A6.7 6.7 0 0 0 19 12.25v-.5l-.007-.102a.75.75 0 0 0-1.493.102v.5l-.004.216a5.2 5.2 0 0 1-.3 1.548M8.138 4.956l7.792 7.792Q16 12.384 16 12V6a4 4 0 0 0-7.862-1.044\"/></svg>"],"volume_off":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M3.28 2.22a.75.75 0 1 0-1.06 1.06L6.438 7.5H4.25A2.25 2.25 0 0 0 2 9.749v4.497a2.25 2.25 0 0 0 2.25 2.25h3.68a.75.75 0 0 1 .498.19l4.491 3.994c.806.716 2.081.144 2.081-.934V16.06l5.72 5.72a.75.75 0 0 0 1.06-1.061zM13.5 14.56v4.629l-4.075-3.624a2.25 2.25 0 0 0-1.495-.569H4.25a.75.75 0 0 1-.75-.75V9.75A.75.75 0 0 1 4.25 9h3.688zm0-9.753v5.511l1.5 1.5V4.25c0-1.079-1.274-1.65-2.08-.934l-3.4 3.022l1.063 1.063zm3.641 9.152l1.138 1.138A7 7 0 0 0 19 12a7 7 0 0 0-.84-3.328a.75.75 0 0 0-1.32.714c.42.777.66 1.666.66 2.614c0 .691-.127 1.351-.359 1.96m2.247 2.247l1.093 1.094A9.96 9.96 0 0 0 22 12a9.96 9.96 0 0 0-1.96-5.946a.75.75 0 0 0-1.205.892A8.46 8.46 0 0 1 20.5 12a8.46 8.46 0 0 1-1.112 4.206\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M3.28 2.22a.75.75 0 1 0-1.06 1.06L6.438 7.5H4.25A2.25 2.25 0 0 0 2 9.749v4.497a2.25 2.25 0 0 0 2.25 2.25h3.68a.75.75 0 0 1 .498.19l4.491 3.994c.806.716 2.081.144 2.081-.934V16.06l5.72 5.72a.75.75 0 0 0 1.06-1.061zm13.861 11.74l1.138 1.137A7 7 0 0 0 19 12a7 7 0 0 0-.84-3.328a.75.75 0 0 0-1.32.714c.42.777.66 1.666.66 2.614c0 .691-.127 1.351-.359 1.96m2.247 2.246l1.093 1.094A9.96 9.96 0 0 0 22 12a9.96 9.96 0 0 0-1.96-5.946a.75.75 0 0 0-1.205.892A8.46 8.46 0 0 1 20.5 12a8.46 8.46 0 0 1-1.112 4.206M9.52 6.338l5.48 5.48V4.25c0-1.079-1.274-1.65-2.08-.934z\"/></svg>"]},"mingcute":{"settings":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M12.474 8.03a3.9 3.9 0 0 1 2.02.845c3.12 2.54 1.029 7.522-2.968 7.096a3.9 3.9 0 0 1-2.02-.845c-3.12-2.54-1.029-7.522 2.968-7.096m-.747 1.991c-.43.058-.833.26-1.14.567c-1.345 1.345-.195 3.646 1.686 3.392c.43-.058.833-.26 1.14-.567c1.345-1.345.195-3.646-1.686-3.392m3.375-7.488c.414.054.809.251 1.178.429c.526.254.938.493 1.42.823c.36.246.813.538 1.046.937c.245.421.18.833.177 1.296a3.4 3.4 0 0 0 .44 1.732c.241.418.576.773.97 1.051c.605.427 1.234.519 1.474 1.309c.258.851.281 3.12-.057 3.938c-.083.2-.217.387-.379.532c-.213.189-.484.286-.728.425a3.4 3.4 0 0 0-1.28 1.247a3.4 3.4 0 0 0-.44 1.732c.002.28.053.563-.005.842a1.5 1.5 0 0 1-.269.592c-.542.707-2.515 1.821-3.384 2.023c-.803.187-1.198-.313-1.87-.623A3.3 3.3 0 0 0 12 20.503c-.482 0-.958.113-1.395.315c-.792.366-1.134.895-2.082.561c-.789-.279-1.535-.69-2.223-1.161c-.484-.331-.987-.668-1.176-1.244c-.108-.331-.049-.648-.047-.99a3.4 3.4 0 0 0-.44-1.732a3.3 3.3 0 0 0-.97-1.05c-.605-.427-1.234-.52-1.474-1.309c-.263-.868-.263-2.916 0-3.784c.067-.219.176-.404.329-.574c.232-.261.537-.368.834-.537c.42-.239.795-.556 1.083-.945a3.3 3.3 0 0 0 .623-1.667c.058-.637-.132-1.252.289-1.802c.252-.328.614-.57.949-.799c.482-.33.894-.569 1.42-.823c.396-.191.88-.442 1.347-.444c.487-.002.812.261 1.212.495A3.4 3.4 0 0 0 12 3.5c.482 0 .958-.114 1.395-.316c.581-.268 1.019-.741 1.707-.651M7.064 5.715c.119 2.215-.998 4.151-2.977 5.155a8.7 8.7 0 0 0 0 2.263c1.979 1.003 3.096 2.939 2.977 5.154c.61.468 1.248.838 1.958 1.133c1.86-1.212 4.096-1.212 5.956 0a8.6 8.6 0 0 0 1.958-1.133c-.119-2.215.998-4.15 2.977-5.154a8.7 8.7 0 0 0 0-2.263c-1.979-1.004-3.096-2.94-2.977-5.155a8.6 8.6 0 0 0-1.959-1.133c-1.859 1.212-4.095 1.212-5.954 0a8.6 8.6 0 0 0-1.959 1.133\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M15.181 2.537c.473.083 1.105.412 1.526.637q.61.326 1.169.733c.441.32.874.631 1.021 1.179c.091.337.021.662.025 1.005c.008.579.149 1.154.439 1.658a3.4 3.4 0 0 0 1.217 1.21c.522.31.978.438 1.206 1.064c.11.301.162.918.179 1.106l.037.87c0 .507-.049 1.22-.148 1.72a1.53 1.53 0 0 1-.673 1.004c-.316.204-.662.33-.965.562a3.3 3.3 0 0 0-.853.964a3.4 3.4 0 0 0-.439 1.658c-.004.343.066.668-.025 1.005a1.5 1.5 0 0 1-.26.529c-.183.235-.561.504-.761.65c-.738.537-1.571 1.01-2.439 1.301c-.811.272-1.126-.076-1.78-.443a3.4 3.4 0 0 0-1.657-.45c-.582 0-1.151.166-1.657.45c-.654.367-.969.715-1.78.443c-.868-.291-1.701-.764-2.439-1.301c-.2-.145-.578-.415-.761-.65a1.5 1.5 0 0 1-.26-.529c-.091-.337-.021-.662-.025-1.005a3.4 3.4 0 0 0-.439-1.658a3.4 3.4 0 0 0-1.217-1.209c-.642-.381-1.109-.486-1.275-1.321C2.049 13.22 2 12.505 2 11.999s.049-1.221.147-1.72c.083-.415.317-.773.674-1.003c.317-.204.662-.33.965-.563c.343-.263.636-.589.853-.964c.29-.504.431-1.079.439-1.658c.005-.452-.082-.854.126-1.278c.259-.527 1.016-.994 1.491-1.292q.588-.369 1.221-.653c.356-.159.751-.353 1.156-.352c.518 0 .843.293 1.271.533a3.35 3.35 0 0 0 2.088.421a3.5 3.5 0 0 0 1.226-.421c.529-.296.867-.627 1.524-.512m-3.588 6.489a3 3 0 0 0-1.714.852c-2.018 2.017-.295 5.475 2.528 5.094a3 3 0 0 0 1.714-.852c2.018-2.017.295-5.475-2.528-5.094\"/></svg>"],"search":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"m15.605 14.191l5.102 5.102c.359.409.404 1.01 0 1.414s-1.005.359-1.414 0l-5.102-5.102c-.696.482-1.408.878-2.226 1.116a7.03 7.03 0 0 1-8.213-3.56a7.03 7.03 0 0 1-.721-3.834a7.02 7.02 0 0 1 1.8-4.049a7.03 7.03 0 0 1 3.84-2.153a7.05 7.05 0 0 1 4.49.627a7.03 7.03 0 0 1 3.56 8.213c-.238.818-.634 1.53-1.116 2.226M9.517 5.024a5 5 0 0 0-2.888 1.285c-3.532 3.228-.904 9.121 3.854 8.667a5 5 0 0 0 2.888-1.285c3.532-3.228.904-9.121-3.854-8.667\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M14.133 16.254c-1.197.828-2.683 1.248-4.133 1.248c-5.278 0-8.921-5.349-6.977-10.263A7.5 7.5 0 0 1 4.462 4.94c3.533-3.866 9.867-2.997 12.233 1.673A7.5 7.5 0 0 1 17.502 10c0 1.45-.42 2.936-1.248 4.133l4.807 4.806c.553.62.612 1.509 0 2.122c-.613.612-1.502.553-2.122 0ZM9.565 5.522a4.5 4.5 0 0 0-2.599 1.156c-3.179 2.906-.813 8.208 3.469 7.8a4.5 4.5 0 0 0 2.599-1.156c3.179-2.906.813-8.208-3.469-7.8\"/></svg>"],"notifications":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M8.128 18H4.162c-.73-.031-1.263-.714-1.047-1.433l.063-.159l1.699-3.398c.055-.121.088-.2.108-.328L5 12.489V9c.009-.449.04-.84.118-1.282c.583-3.276 3.605-5.764 6.929-5.717c3.319.047 6.248 2.416 6.835 5.717c.078.442.109.833.118 1.282v3.489l.015.193c.02.128.053.207.108.328l1.699 3.398l.063.159c.216.719-.316 1.402-1.047 1.433h-3.966c-1.148 3.988-6.596 3.988-7.744 0m2.142 0c.89 1.338 2.57 1.338 3.46 0Zm-4.652-2h12.764l-1.065-2.13a3.2 3.2 0 0 1-.29-.957L17 12.528V9.024a5.5 5.5 0 0 0-.201-1.428c-1.203-4.126-6.756-4.887-9.038-1.248c-.509.813-.738 1.723-.761 2.676v3.504l-.027.385a3.2 3.2 0 0 1-.29.957Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M9.175 19h5.651c-.195.46-.425.864-.796 1.207c-1.234 1.138-3.223 1.015-4.31-.261c-.245-.289-.398-.601-.545-.946m3.429-16.974c3.127.266 5.764 2.687 6.295 5.78c.077.451.091.737.101 1.194v3.528l.027.23l.079.217l1.717 3.433c.214.492.108 1.062-.343 1.386a1.15 1.15 0 0 1-.642.206H4.162a1.1 1.1 0 0 1-.451-.095c-.586-.262-.779-.934-.533-1.497l1.717-3.433l.078-.217l.027-.23V9c.01-.457.024-.743.102-1.194c.612-3.569 3.9-6.088 7.502-5.78\"/></svg>"],"menu":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M2.741 18.966C1.643 18.672 1.796 17.079 3 17h18c.543.036 1 .428 1 1s-.457.964-1 1H3Zm0-6C1.643 12.672 1.796 11.079 3 11h18c.543.036 1 .428 1 1s-.457.964-1 1H3Zm0-6C1.643 6.672 1.796 5.079 3 5h18c.543.036 1 .428 1 1s-.457.964-1 1H3Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M2.666 19.462A1.505 1.505 0 0 1 1.5 18c0-.866.67-1.453 1.5-1.5h18c.83.047 1.5.634 1.5 1.5s-.67 1.453-1.5 1.5H3Zm0-6A1.505 1.505 0 0 1 1.5 12c0-.866.67-1.453 1.5-1.5h18c.83.047 1.5.634 1.5 1.5s-.67 1.453-1.5 1.5H3Zm0-6A1.505 1.505 0 0 1 1.5 6c0-.866.67-1.453 1.5-1.5h18c.83.047 1.5.634 1.5 1.5s-.67 1.453-1.5 1.5H3Z\"/></svg>"],"group":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M8.817 20.994c-1.041-.019-2.088-.076-3.117-.249c-.985-.165-2.063-.426-2.841-1.092c-.391-.334-.687-.763-.806-1.268c-.32-1.361.649-2.63 1.64-3.436c2.942-2.393 7.486-2.551 10.703-.633c.883.527 1.731 1.235 2.226 2.152c.401.742.536 1.629.146 2.407c-1.103 2.207-5.871 2.158-7.951 2.119m.128-5.974a7.8 7.8 0 0 0-2.501.602c-.41.175-.805.387-1.172.642c-.436.304-.874.681-1.131 1.156c-.346.642.097.842.685 1.056a7 7 0 0 0 1.205.296C7.174 18.964 8.344 19 9.5 19c.992 0 1.988-.031 2.973-.156c.493-.062 2.254-.326 2.495-.869c.203-.459-.636-1.239-.924-1.473c-1.397-1.136-3.326-1.607-5.099-1.482m12.044 1.514c-.386-.934-1.683-1.429-2.615-1.515c-.323-.03-.652.019-.947-.148a1.01 1.01 0 0 1-.221-1.571c.36-.366.887-.318 1.353-.275l.54.075c1.446.267 3.14 1.171 3.724 2.602c.177.432.244.911.121 1.369c-.125.469-.431.847-.822 1.123c-.595.421-1.35.586-2.058.685c-.163.023-.514.077-.711.048a1 1 0 0 1-.657-.393a1.006 1.006 0 0 1 .02-1.218c.349-.439.917-.377 1.414-.475c.306-.06.596-.14.859-.307m-3.474-4.57a3 3 0 0 1-1.638-.841c-2.047-2.046-.245-5.55 2.608-5.087c.618.1 1.196.398 1.638.841c2.047 2.046.245 5.55-2.608 5.087m.321-3.948c-1.286.211-.967 2.18.328 1.968c1.286-.211.967-2.18-.328-1.968M12.865 4.51a4.52 4.52 0 0 1 1.137 2.99c0 4.12-5.129 6.071-7.867 2.99A4.52 4.52 0 0 1 4.998 7.5c0-4.12 5.129-6.071 7.867-2.99m-3.68.511a2.5 2.5 0 0 0-1.553.82c-1.524 1.714-.087 4.421 2.183 4.138a2.5 2.5 0 0 0 1.553-.82c1.524-1.714.087-4.421-2.183-4.138\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M10.238 13.028a9.7 9.7 0 0 1 3.315.848c1.518.694 3.441 2.12 3.447 3.981a2.27 2.27 0 0 1-.411 1.305c-.753 1.077-2.228 1.417-3.444 1.608c-1.456.227-2.948.254-4.417.222c-1.766-.037-4.816-.167-6.107-1.57c-1.112-1.209-.568-2.793.428-3.872c1.75-1.896 4.678-2.71 7.189-2.522m8.612 5.954c.415-1.832-.171-3.418-1.422-4.779c-.421-.458-.599-.578-1.076-.974c.47-.111.592-.157 1.078-.202c1.506-.141 3.097.29 4.275 1.254c1.78 1.457 1.83 3.658-.587 4.376c-.74.22-1.502.278-2.268.325m-.443-12.955a3 3 0 0 1 1.714.852c2.018 2.017.295 5.475-2.528 5.094a3 3 0 0 1-1.714-.852c-2.018-2.017-.295-5.475 2.528-5.094M9.99 3.026a4.5 4.5 0 0 1 2.525 1.133c3.227 2.914.814 8.281-3.505 7.815a4.5 4.5 0 0 1-2.525-1.133C3.258 7.927 5.671 2.56 9.99 3.026\"/></svg>"],"mail":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M22 17.04c-.067 1.67-1.29 2.893-2.96 2.96H4.96c-1.67-.067-2.893-1.29-2.96-2.96V6.96a3.1 3.1 0 0 1 .332-1.34C2.849 4.623 3.854 4.045 4.96 4h14.08c1.67.067 2.893 1.29 2.96 2.96ZM4 9.456v7.504c.025.622.418 1.015 1.04 1.04h13.92c.336-.014.641-.132.845-.412c.138-.188.186-.398.195-.628V9.456l-6.28 4.536c-1.102.721-2.338.721-3.44 0Zm.004-2.464l7.374 5.325c.41.269.834.269 1.244 0l7.374-5.325c-.051-.603-.428-.968-1.036-.992H5.04c-.608.024-.985.389-1.036.992\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"m2 8.011l8.243 5.954c1.132.751 2.382.751 3.514 0L22 8.011V17c-.022.67-.212 1.298-.625 1.833c-.579.749-1.442 1.136-2.375 1.167H5c-1.708-.057-2.943-1.292-3-3Zm19.722-2.267l-9.136 6.6a1.04 1.04 0 0 1-1.172 0l-9.137-6.6C2.874 4.64 3.723 4.042 5 4h14c1.276.042 2.125.64 2.722 1.744\"/></svg>"],"celebration":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M3.537 21.683c-1.076-.381-1.56-1.517-1.212-2.577L6.526 7.705c.21-.476.698-.767 1.219-.614c.185.054.284.127.427.252l8.485 8.485c.503.571.334 1.339-.361 1.646L4.894 21.675c-.446.146-.911.166-1.357.008m.673-1.893l9.928-3.652l-6.275-6.275Zm14.537-5.854a5.7 5.7 0 0 0-1.595-.326a8 8 0 0 0-1.032-.007c-.501.028-.953.127-1.318-.349l-.13-.226a1.004 1.004 0 0 1 .542-1.306c.312-.129.718-.117 1.046-.127c1.225-.038 2.487.125 3.607.644c.224.103.473.214.656.385c.551.517.329 1.468-.394 1.687c-.524.158-.92-.2-1.382-.375m-3.246-6.145c.255.069.476.238.608.466c.235.407.139.868-.159 1.207l-1.061 1.061c-.339.298-.8.394-1.207.159a1 1 0 0 1-.466-.607c-.096-.359.021-.695.259-.966l1.061-1.061c.271-.238.606-.355.965-.259m2.665 2.993c-.843-.226-.997-1.396-.241-1.832c.339-.196.855-.157 1.207-.134c.271.018.51.096.707.293c.25.25.35.624.259.966c-.122.453-.516.711-.966.741c-.093.006-.733.028-.966-.034m-5.496-8.65c.529.14.7.604.813 1.085c.351 1.501-.019 3.127-.562 4.537c-.243.631-.53 1.446-1.404 1.276a1 1 0 0 1-.639-.422a1 1 0 0 1-.153-.75c.041-.21.166-.419.247-.615l.346-.984a7 7 0 0 0 .289-1.632a3.7 3.7 0 0 0-.068-.935c-.064-.297-.173-.541-.092-.849a1.01 1.01 0 0 1 1.223-.711m5.66 2.829c.255.068.475.238.607.466c.235.407.139.868-.159 1.207l-.707.707c-.339.298-.8.394-1.207.159a1 1 0 0 1-.466-.607c-.096-.359.021-.695.259-.966l.707-.707c.271-.238.607-.355.966-.259\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M7.745 7.091a1 1 0 0 1 .427.252l8.485 8.486c.501.568.333 1.348-.362 1.645L4.893 21.675c-.381.125-.765.168-1.159.072c-1.198-.29-1.781-1.504-1.409-2.64L6.526 7.705c.204-.478.7-.766 1.219-.614m9.025 4.501c1.06.02 2.144.196 3.109.652c.442.209.879.446.951.975c.03.224-.017.455-.134.649a1.01 1.01 0 0 1-1.161.438c-.226-.072-.422-.218-.64-.312l-.461-.163c-.578-.171-1.187-.235-1.787-.241c-.482-.004-1.143.164-1.56-.083a1 1 0 0 1-.486-.948c.097-1.068 1.386-.983 2.169-.967M15.496 7.79c.26.068.483.241.617.473c.231.406.132.864-.163 1.201l-1.061 1.061c-.337.295-.795.395-1.201.163a1 1 0 0 1-.473-.616c-.095-.359.023-.691.26-.961l1.061-1.061c.27-.236.602-.354.96-.26m3.865 1.054c.895.209 1.034 1.469.21 1.872c-.327.16-.825.12-1.146.102a1.05 1.05 0 0 1-.626-.22a1 1 0 0 1-.374-.78c0-.458.324-.87.77-.974c.225-.052.884-.029.937-.026Zm-6.814-6.735c.629.084.837.637.953 1.185c.31 1.462-.033 3.017-.551 4.39c-.254.673-.565 1.552-1.474 1.338a1 1 0 0 1-.563-.364c-.391-.512-.133-.948.079-1.46l.245-.673c.19-.587.333-1.197.368-1.815a4 4 0 0 0-.039-.888c-.065-.374-.229-.69-.089-1.068a1.01 1.01 0 0 1 1.071-.645m5.778 2.853c.259.068.483.24.616.473c.232.406.132.864-.163 1.201l-.707.707c-.338.295-.795.395-1.201.163a1 1 0 0 1-.474-.616c-.094-.359.024-.691.261-.961l.707-.707c.27-.237.602-.355.961-.26\"/></svg>"],"chat_bubble":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M10.094 19.841c-.775.613-1.605 1.051-2.609 1.136c-.521.044-1.056.033-1.35-.476c-.262-.451-.052-1.468-.166-2.031l-.069-.228l-.022-.02l-.513-.359l-.583-.476c-1.124-.985-2.028-2.289-2.456-3.728a7.5 7.5 0 0 1-.036-4.2c1.008-3.589 4.55-5.841 8.082-6.347a11.54 11.54 0 0 1 5.496.546c3.872 1.397 6.776 4.926 6.004 9.203c-.249 1.376-.925 2.645-1.832 3.698c-2.417 2.806-6.376 3.842-9.946 3.282m-2.08-1.026c.579-.265 1.075-.873 1.693-.984c.354-.063.726.05 1.069.093l.605.056c1.483.093 2.992-.145 4.358-.736c3.032-1.309 5.196-4.426 3.872-7.744c-.395-.991-1.071-1.854-1.888-2.535c-3.527-2.94-9.753-2.604-12.572 1.182c-.834 1.12-1.265 2.505-1.121 3.902c.153 1.49.95 2.832 2.055 3.82c.343.307.728.53 1.081.822c.645.533.795 1.332.848 2.124\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M10.089 19.845c-.318.252-.64.495-1.003.68a4.4 4.4 0 0 1-1.576.451c-.552.053-1.133.028-1.408-.536c-.199-.405-.065-.899-.06-1.328a2.5 2.5 0 0 0-.136-.868c-.94-.662-1.787-1.392-2.46-2.334c-2.64-3.698-1.508-8.303 2.066-10.88c3.575-2.579 8.702-2.699 12.43-.367c4.572 2.859 5.564 8.648 1.545 12.48C17.496 19.041 14.727 19.995 12 20c-.645.001-1.274-.068-1.911-.155\"/></svg>"],"apps":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M9.114 15.007c1.088.099 1.846.901 1.886 1.993v2c-.018.494-.18.961-.513 1.333c-.384.428-.918.646-1.487.667H5c-.569-.021-1.103-.239-1.487-.667C3.18 19.961 3.018 19.494 3 19v-2c.042-1.135.865-1.958 2-2h4Zm-4.108 1.999v1.988h3.988v-1.988Zm14.108-5.999c1.088.099 1.846.901 1.886 1.993v6c-.042 1.135-.865 1.958-2 2h-4a2.1 2.1 0 0 1-.976-.258c-.639-.358-.997-1.021-1.024-1.742v-6c.042-1.135.865-1.958 2-2h4Zm-4.108 1.999v5.988h3.988v-5.988ZM9.114 3.007C10.202 3.106 10.96 3.908 11 5v6c-.042 1.135-.865 1.958-2 2H5a2.1 2.1 0 0 1-.976-.258C3.385 12.384 3.027 11.721 3 11V5c.042-1.135.865-1.958 2-2h4ZM5.006 5.006v5.988h3.988V5.006Zm14.108-1.999C20.202 3.106 20.96 3.908 21 5v2c-.018.494-.18.961-.513 1.333c-.384.428-.918.646-1.487.667h-4c-.569-.021-1.103-.239-1.487-.667C13.18 7.961 13.018 7.494 13 7V5c.042-1.135.865-1.958 2-2h4Zm-4.108 1.999v1.988h3.988V5.006Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M9.324 15.026c.984.16 1.637 1.005 1.676 1.974v2c-.022.535-.202 1.03-.586 1.414S9.535 20.978 9 21H5c-.535-.022-1.03-.202-1.414-.586S3.022 19.535 3 19v-2c.046-1.146.854-1.954 2-2h4Zm10-4c.984.16 1.637 1.005 1.676 1.974v6c-.046 1.146-.854 1.954-2 2h-4a2.1 2.1 0 0 1-.919-.223C13.403 20.426 13.03 19.748 13 19v-6c.046-1.146.854-1.954 2-2h4Zm-10-8C10.308 3.186 10.961 4.031 11 5v6c-.046 1.146-.854 1.954-2 2H5a2.1 2.1 0 0 1-.919-.223C3.403 12.426 3.03 11.748 3 11V5c.046-1.146.854-1.954 2-2h4Zm10 0C20.308 3.186 20.961 4.031 21 5v2c-.022.535-.202 1.03-.586 1.414S19.535 8.978 19 9h-4c-.535-.022-1.03-.202-1.414-.586S13.022 7.535 13 7V5c.046-1.146.854-1.954 2-2h4Z\"/></svg>"],"notifications_off":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M5.618 16H12.5l.259.034c.73.196.983 1.139.448 1.673c-.196.197-.436.275-.707.293h-2.23c.6.901 1.674 1.298 2.673.762c.316-.169.537-.46.91-.515c.748-.111 1.355.654 1.077 1.357c-.209.527-.986.935-1.477 1.126c-2.292.892-4.659-.422-5.325-2.73h-4.14l-.556-.199l-.403-.651l.071-.587l1.777-3.553l.073-.179c.039-.124.045-.209.05-.342V10.5c.036-.543.428-1 1-1s.964.457 1 1v2.067a3.3 3.3 0 0 1-.299 1.268Zm15.353 1.15l-.403.651c-.744.266-.359.199-1.154.199l1.071 1.072c.179.204.293.429.293.707c0 .927-1.052 1.281-1.707.707L3.515 4.93c-.499-.569-.33-1.465.448-1.673a1 1 0 0 1 .518 0c.194.052.299.128.448.259l1.392 1.392c.677-.863 1.439-1.589 2.418-2.105c3.667-1.932 8.25-.227 9.772 3.621c.77 1.944.41 4.023.489 6.065c.005.133.011.218.05.342l.073.179l1.776 3.553ZM7.765 6.352L17.414 16h.968l-1.083-2.165a2.9 2.9 0 0 1-.266-.845L17 12.567V9.024c-.015-.643-.113-1.263-.35-1.864c-1.517-3.834-6.673-4.244-8.885-.808\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M9.175 19h5.651c-.195.46-.425.864-.796 1.207c-1.234 1.138-3.223 1.015-4.31-.261c-.245-.289-.398-.601-.545-.946m10.239-1l1.071 1.071c.18.205.293.429.293.707c0 .929-1.052 1.28-1.707.707L3.515 4.929c-.179-.205-.293-.429-.293-.707c0-.645.63-1.131 1.253-.968c.198.052.302.128.454.261l1.392 1.392c.621-.787 1.305-1.464 2.179-1.97c3.385-1.958 7.759-.724 9.638 2.695c.573 1.042.837 2.184.862 3.368v3.528c.012.205.025.258.106.447l1.716 3.433c.279.64-.029 1.414-.748 1.567c-.185.04-.499.025-.66.025m-4.818 0H4.162c-.696-.037-1.251-.658-1.067-1.37l.083-.222l1.717-3.433l.078-.217l.027-.23V9l.025-.571Z\"/></svg>"],"volume_up":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M6.678 16.005L6.628 16H4c-.645-.024-1.244-.307-1.624-.838A2.1 2.1 0 0 1 2 14v-4c.021-.569.239-1.103.667-1.487C3.039 8.18 3.506 8.018 4 8h2.628c.135-.029-.033.025.094-.03l6.697-4.784c.322-.198.691-.254 1.039-.075c.347.179.516.512.542.889v16c-.019.284-.105.534-.319.732c-.362.337-.859.33-1.262.082L6.722 16.03Zm-2.672-5.999v3.988c.888.033 1.786-.025 2.674.006a2.2 2.2 0 0 1 1.162.373L13 18.057V5.943L7.842 9.627A2.2 2.2 0 0 1 6.68 10c-.888.031-1.786-.027-2.674.006m14.031-2.21c-.234-.84.695-1.568 1.454-1.139c.352.198.83.773 1.074 1.098a7.03 7.03 0 0 1 .366 7.962c-.281.456-.981 1.368-1.44 1.626a1 1 0 0 1-.501.129a1.01 1.01 0 0 1-.953-1.268c.123-.443.636-.781.919-1.147a5 5 0 0 0 .95-2.094a5.03 5.03 0 0 0-.686-3.645a5 5 0 0 0-.561-.724c-.239-.257-.524-.444-.622-.798m-2.006 2.214a1 1 0 0 1 .11-.757c.347-.584 1.099-.616 1.575-.187c1.422 1.279 1.694 3.556.621 5.137c-.257.378-.604.865-1.066.995c-.727.205-1.426-.476-1.24-1.208c.079-.312.294-.465.492-.698a2 2 0 0 0 .453-1.584a2 2 0 0 0-.453-1.001c-.198-.233-.413-.386-.492-.697\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M6.68 15.999H4c-.43-.017-.83-.129-1.181-.386c-.526-.385-.793-.973-.819-1.614v-4c.046-1.146.854-1.954 2-2h2.68l6.581-4.7c.258-.165.538-.246.844-.187c.534.103.868.554.895 1.081v15.612c-.016.305-.113.58-.339.795c-.395.375-.956.384-1.4.1Zm12.592-9.435c.565.16 1.333 1.204 1.636 1.679a7.06 7.06 0 0 1 .321 6.953a7 7 0 0 1-1.105 1.573c-.296.317-.606.676-1.07.701c-.718.039-1.252-.707-.981-1.375c.124-.304.413-.498.626-.731A5.03 5.03 0 0 0 20 11.999c0-1.063-.343-2.11-.974-2.966l-.327-.398c-.274-.301-.614-.517-.685-.944c-.119-.71.564-1.322 1.258-1.127m-2 2.237c.303.085.524.322.726.55c1.319 1.494 1.319 3.803 0 5.296c-.257.291-.536.565-.944.587a1.005 1.005 0 0 1-1.053-.944c-.032-.596.484-.849.744-1.313a2 2 0 0 0 0-1.956c-.152-.27-.391-.437-.565-.685a1.01 1.01 0 0 1 .247-1.393c.243-.17.559-.223.845-.142\"/></svg>"],"noise_aware":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M19.034 4.741C19.328 3.643 20.921 3.796 21 5v14c-.036.543-.428 1-1 1s-.964-.457-1-1V5Zm-10 3C9.328 6.643 10.921 6.796 11 8v11c-.036.543-.428 1-1 1s-.964-.457-1-1V8Zm5 3c.294-1.098 1.887-.945 1.966.259v8c-.036.543-.428 1-1 1s-.964-.457-1-1v-8Zm-10 3c.226-.842 1.396-.996 1.832-.241c.101.175.121.302.134.5v5c-.03.451-.288.844-.741.966c-.656.176-1.217-.327-1.259-.966v-5Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M18.538 4.666A1.505 1.505 0 0 1 20 3.5c.866 0 1.453.67 1.5 1.5v14c-.047.83-.634 1.5-1.5 1.5s-1.453-.67-1.5-1.5V5Zm-10 3c.351-1.538 2.573-1.538 2.924 0L11.5 8v11c-.039.695-.463 1.302-1.166 1.462c-.979.224-1.78-.506-1.834-1.462V8Zm5 3c.313-1.371 2.203-1.584 2.813-.317c.113.233.135.396.149.651v8c-.039.695-.463 1.302-1.166 1.462c-.979.224-1.78-.506-1.834-1.462v-8Zm-10 3c.277-1.216 1.857-1.577 2.635-.601c.22.276.308.588.327.935v5c-.039.695-.463 1.302-1.166 1.462c-.979.224-1.78-.506-1.834-1.462v-5Z\"/></svg>"],"mic":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M11 19.932c-2.814-.369-5.273-2.204-6.378-4.831a8 8 0 0 1-.416-1.285c-.126-.545-.272-1.159.214-1.575a1.01 1.01 0 0 1 1.553.327c.104.217.139.606.183.796c.114.491.291.966.524 1.413A6.05 6.05 0 0 0 12 17.999a6.05 6.05 0 0 0 5.319-3.222c.234-.447.411-.922.524-1.413c.083-.355.078-.725.327-1.015a1.01 1.01 0 0 1 1.584.086c.286.418.145.929.04 1.381q-.154.66-.416 1.285c-1.105 2.627-3.564 4.462-6.378 4.831V21l-.034.259c-.226.842-1.396.996-1.832.241c-.101-.175-.121-.302-.134-.5Zm6-7.903c-.093 3.218-2.956 5.588-6.146 4.841a5.03 5.03 0 0 1-2.391-1.333C7.521 14.594 7.038 13.35 7 12.029V6.971c.038-1.321.521-2.565 1.463-3.508C11.042.884 15.481 1.88 16.71 5.314c.193.539.274 1.087.29 1.657Zm-5.351-8.007C10.084 4.203 9.044 5.496 9 7.029v4.942c.048 1.668 1.285 3.027 3 3.027s2.952-1.359 3-3.027V7.029c-.052-1.814-1.498-3.222-3.351-3.007\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M13 19.936V21l-.026.229c-.186.797-1.244 1.033-1.754.396A1.05 1.05 0 0 1 11 21v-1.064c-.584-.098-.734-.105-1.302-.275a8.06 8.06 0 0 1-5.096-4.612a8 8 0 0 1-.399-1.251c-.133-.581-.268-1.235.306-1.625c.253-.172.579-.219.87-.125c.662.215.648.776.784 1.347l.148.519q.171.507.428.974A6.05 6.05 0 0 0 12 18c2.17 0 4.215-1.21 5.261-3.112c.258-.469.453-.972.577-1.493c.074-.313.075-.679.264-.958c.405-.596 1.322-.565 1.688.054c.241.407.105.879.007 1.307a8 8 0 0 1-.399 1.251a8.06 8.06 0 0 1-5.096 4.612c-.568.17-.717.177-1.302.275m-.489-17.91a5 5 0 0 1 2.67 1.116C16.346 4.104 16.962 5.504 17 7v5c-.075 2.977-2.496 5.28-5.511 4.974a5 5 0 0 1-2.669-1.116C7.654 14.896 7.038 13.496 7 12V7c.075-2.977 2.497-5.28 5.511-4.974\"/></svg>"],"mic_off":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M11 19.932c-2.814-.369-5.273-2.204-6.378-4.831a8 8 0 0 1-.416-1.285c-.126-.545-.272-1.159.214-1.575a1.01 1.01 0 0 1 1.553.327c.104.217.139.606.183.796l.136.489a6.04 6.04 0 0 0 1.951 2.825a6 6 0 0 0 4.919 1.209c.372-.073.733-.249 1.116-.137c.838.243.968 1.415.204 1.836l-.243.095c-.51.162-.737.177-1.239.251V21c-.013.198-.033.325-.134.5c-.436.755-1.606.601-1.832-.241L11 21Zm5.169-5.176l.719.718c.33-.476.6-.978.788-1.528l.156-.534c.112-.467.1-.944.536-1.24c.767-.52 1.651.152 1.543 1.016c-.169 1.359-.775 2.634-1.596 3.713l2.17 2.171c.131.149.207.254.259.448c.068.255.032.531-.1.759c-.339.588-1.091.629-1.573.207l-4.95-4.95l-6.828-6.828L3.515 4.93c-.499-.569-.33-1.465.448-1.673a1 1 0 0 1 .518 0c.194.052.299.128.448.259l2.233 2.232c.15-.508.329-.979.616-1.43a5.05 5.05 0 0 1 5.368-2.188a5.03 5.03 0 0 1 2.391 1.333c.942.943 1.425 2.187 1.463 3.508v5.058a5.2 5.2 0 0 1-.831 2.727M9 7.587l5.705 5.705c.185-.436.281-.846.295-1.321V7.029c-.014-.472-.097-.921-.306-1.347c-.84-1.714-3.078-2.218-4.569-1.022a3 3 0 0 0-1.103 1.989c-.033.282-.022.669-.022.938m2.418 9.381a5.04 5.04 0 0 1-4.128-3.282a4.8 4.8 0 0 1-.288-1.628c.002-.361.138-.69.449-.894a1.01 1.01 0 0 1 1.385.287c.187.285.148.576.186.9c.064.556.288 1.088.638 1.524a3 3 0 0 0 1.651 1.044c.501.117 1.055-.011 1.436.416a1.01 1.01 0 0 1-.298 1.558c-.309.156-.705.113-1.031.075\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"m14.185 17.589l1.506 1.506c-.976.455-1.629.659-2.691.841V21l-.026.229c-.186.797-1.244 1.033-1.754.396A1.05 1.05 0 0 1 11 21v-1.064c-.585-.098-.734-.105-1.302-.275a8.06 8.06 0 0 1-5.096-4.612a8 8 0 0 1-.399-1.251c-.117-.509-.258-1.059.139-1.482c.493-.526 1.398-.354 1.66.319c.057.147.157.745.161.76c.164.692.454 1.353.851 1.944a6.05 6.05 0 0 0 5.557 2.634c.565-.053 1.08-.203 1.614-.384m1.985-2.833l.72.72c.31-.482.586-.954.776-1.498l.163-.549c.101-.411.087-.85.416-1.159c.7-.656 1.773-.053 1.674.872l-.131.692c-.268 1.141-.796 2.123-1.471 3.069l2.168 2.168c.133.152.209.256.261.454a1.01 1.01 0 0 1-.968 1.253c-.278 0-.502-.113-.707-.293L3.515 4.929c-.179-.205-.293-.429-.293-.707c0-.645.63-1.131 1.253-.968c.198.052.302.128.454.261l2.229 2.229c.206-.654.459-1.251.882-1.798c1.954-2.529 5.786-2.59 7.818-.126c.749.907 1.113 2.013 1.142 3.18v5c-.026 1.047-.297 1.862-.83 2.756m-2.773 2.045c-.466.112-.915.2-1.397.199c-2.163-.003-4.132-1.444-4.775-3.513c-.311-1-.225-2.051-.225-3.083Z\"/></svg>"],"volume_off":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M6.678 16.005L6.628 16H4c-.645-.024-1.244-.307-1.624-.838A2.1 2.1 0 0 1 2 14v-4c.021-.569.239-1.103.667-1.487C3.039 8.18 3.506 8.018 4 8h2.628c.135-.029-.033.025.094-.03l6.697-4.784c.322-.198.691-.254 1.039-.075c.347.179.516.512.542.889v16c-.019.284-.105.534-.319.732c-.362.337-.859.33-1.262.082L6.722 16.03Zm-2.672-5.999v3.988c.888.033 1.786-.025 2.674.006a2.2 2.2 0 0 1 1.162.373L13 18.057V5.943L7.842 9.627A2.2 2.2 0 0 1 6.68 10c-.888.031-1.786-.027-2.674.006M17.586 12l-1.414-1.414l-.159-.207c-.436-.755.282-1.692 1.125-1.466c.194.052.299.128.448.259L19 10.586l1.414-1.414c.149-.131.254-.207.448-.259c.843-.226 1.561.711 1.125 1.466l-.159.207L20.414 12l1.414 1.414l.159.207c.436.756-.282 1.692-1.125 1.466c-.194-.052-.299-.128-.448-.258L19 13.414l-1.414 1.415c-.149.131-.254.206-.448.259c-.843.225-1.561-.711-1.125-1.466l.159-.208Z\"/></svg>","<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M6.68 15.999H4c-.43-.017-.83-.129-1.181-.386c-.526-.385-.793-.973-.819-1.614v-4c.046-1.146.854-1.954 2-2h2.68l6.581-4.7c.258-.165.538-.246.844-.187c.534.103.868.554.895 1.081v15.612c-.016.305-.113.58-.339.795c-.395.375-.956.384-1.4.1Zm13.734-4l1.415 1.414c.133.152.209.256.26.454c.22.837-.708 1.554-1.462 1.124l-.213-.163L19 13.413l-1.414 1.415l-.213.163c-.754.429-1.681-.288-1.461-1.124c.051-.198.127-.302.26-.454l1.413-1.414l-1.413-1.414l-.163-.213c-.43-.753.287-1.681 1.124-1.462c.197.052.301.128.453.261L19 10.584l1.414-1.413c.152-.133.256-.209.454-.26c.836-.22 1.553.707 1.124 1.461l-.163.213Z\"/></svg>"]},"phosphor":{"settings":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 256 256\"><g fill=\"#000\"><path d=\"m207.86 123.18l16.78-21a99 99 0 0 0-10.07-24.29l-26.7-3a81 81 0 0 0-6.81-6.81l-3-26.71a99.4 99.4 0 0 0-24.3-10l-21 16.77a82 82 0 0 0-9.64 0l-21-16.78a99 99 0 0 0-24.21 10.07l-3 26.7a81 81 0 0 0-6.81 6.81l-26.71 3a99.4 99.4 0 0 0-10 24.3l16.77 21a82 82 0 0 0 0 9.64l-16.78 21a99 99 0 0 0 10.07 24.29l26.7 3a81 81 0 0 0 6.81 6.81l3 26.71a99.4 99.4 0 0 0 24.3 10l21-16.77a82 82 0 0 0 9.64 0l21 16.78a99 99 0 0 0 24.29-10.07l3-26.7a81 81 0 0 0 6.81-6.81l26.71-3a99.4 99.4 0 0 0 10-24.3l-16.77-21a82 82 0 0 0-.08-9.64M128 168a40 40 0 1 1 40-40a40 40 0 0 1-40 40\" opacity=\".34\"/><path d=\"M128 80a48 48 0 1 0 48 48a48.05 48.05 0 0 0-48-48m0 80a32 32 0 1 1 32-32a32 32 0 0 1-32 32m88-29.84q.06-2.16 0-4.32l14.92-18.64a8 8 0 0 0 1.48-7.06a107.6 107.6 0 0 0-10.88-26.25a8 8 0 0 0-6-3.93l-23.72-2.64q-1.48-1.56-3-3L186 40.54a8 8 0 0 0-3.94-6a107.3 107.3 0 0 0-26.25-10.86a8 8 0 0 0-7.06 1.48L130.16 40h-4.32L107.2 25.11a8 8 0 0 0-7.06-1.48a107.6 107.6 0 0 0-26.25 10.88a8 8 0 0 0-3.93 6l-2.64 23.76q-1.56 1.49-3 3L40.54 70a8 8 0 0 0-6 3.94a107.7 107.7 0 0 0-10.87 26.25a8 8 0 0 0 1.49 7.06L40 125.84v4.32L25.11 148.8a8 8 0 0 0-1.48 7.06a107.6 107.6 0 0 0 10.88 26.25a8 8 0 0 0 6 3.93l23.72 2.64q1.49 1.56 3 3L70 215.46a8 8 0 0 0 3.94 6a107.7 107.7 0 0 0 26.25 10.87a8 8 0 0 0 7.06-1.49L125.84 216q2.16.06 4.32 0l18.64 14.92a8 8 0 0 0 7.06 1.48a107.2 107.2 0 0 0 26.25-10.88a8 8 0 0 0 3.93-6l2.64-23.72q1.56-1.48 3-3l23.78-2.8a8 8 0 0 0 6-3.94a107.7 107.7 0 0 0 10.87-26.25a8 8 0 0 0-1.49-7.06Zm-16.1-6.5a74 74 0 0 1 0 8.68a8 8 0 0 0 1.74 5.48l14.19 17.73a91.6 91.6 0 0 1-6.23 15l-22.6 2.56a8 8 0 0 0-5.1 2.64a74 74 0 0 1-6.14 6.14a8 8 0 0 0-2.64 5.1l-2.51 22.58a91.3 91.3 0 0 1-15 6.23l-17.74-14.19a8 8 0 0 0-5-1.75h-.48a74 74 0 0 1-8.68 0a8.06 8.06 0 0 0-5.48 1.74l-17.78 14.2a91.6 91.6 0 0 1-15-6.23L82.89 187a8 8 0 0 0-2.64-5.1a74 74 0 0 1-6.14-6.14a8 8 0 0 0-5.1-2.64l-22.58-2.52a91.3 91.3 0 0 1-6.23-15l14.19-17.74a8 8 0 0 0 1.74-5.48a74 74 0 0 1 0-8.68a8 8 0 0 0-1.74-5.48L40.2 100.45a91.6 91.6 0 0 1 6.23-15L69 82.89a8 8 0 0 0 5.1-2.64a74 74 0 0 1 6.14-6.14A8 8 0 0 0 82.89 69l2.51-22.57a91.3 91.3 0 0 1 15-6.23l17.74 14.19a8 8 0 0 0 5.48 1.74a74 74 0 0 1 8.68 0a8.06 8.06 0 0 0 5.48-1.74l17.77-14.19a91.6 91.6 0 0 1 15 6.23L173.11 69a8 8 0 0 0 2.64 5.1a74 74 0 0 1 6.14 6.14a8 8 0 0 0 5.1 2.64l22.58 2.51a91.3 91.3 0 0 1 6.23 15l-14.19 17.74a8 8 0 0 0-1.74 5.53Z\"/></g></svg>"],"search":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 256 256\"><g fill=\"#000\"><path d=\"M192 112a80 80 0 1 1-80-80a80 80 0 0 1 80 80\" opacity=\".34\"/><path d=\"m229.66 218.34l-50.06-50.06a88.21 88.21 0 1 0-11.32 11.31l50.06 50.07a8 8 0 0 0 11.32-11.32M40 112a72 72 0 1 1 72 72a72.08 72.08 0 0 1-72-72\"/></g></svg>"],"notifications":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 256 256\"><g fill=\"#000\"><path d=\"M208 192H48a8 8 0 0 1-6.88-12C47.71 168.6 56 139.81 56 104a72 72 0 0 1 144 0c0 35.82 8.3 64.6 14.9 76a8 8 0 0 1-6.9 12\" opacity=\".34\"/><path d=\"M221.8 175.94c-5.55-9.56-13.8-36.61-13.8-71.94a80 80 0 1 0-160 0c0 35.34-8.26 62.38-13.81 71.94A16 16 0 0 0 48 200h40.81a40 40 0 0 0 78.38 0H208a16 16 0 0 0 13.8-24.06M128 216a24 24 0 0 1-22.62-16h45.24A24 24 0 0 1 128 216m-80-32c7.7-13.24 16-43.92 16-80a64 64 0 1 1 128 0c0 36.05 8.28 66.73 16 80Z\"/></g></svg>"],"menu":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 256 256\"><g fill=\"#000\"><path d=\"M216 64v128H40V64Z\" opacity=\".34\"/><path d=\"M224 128a8 8 0 0 1-8 8H40a8 8 0 0 1 0-16h176a8 8 0 0 1 8 8M40 72h176a8 8 0 0 0 0-16H40a8 8 0 0 0 0 16m176 112H40a8 8 0 0 0 0 16h176a8 8 0 0 0 0-16\"/></g></svg>"],"group":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 256 256\"><g fill=\"#000\"><path d=\"M168 144a40 40 0 1 1-40-40a40 40 0 0 1 40 40M64 56a32 32 0 1 0 32 32a32 32 0 0 0-32-32m128 0a32 32 0 1 0 32 32a32 32 0 0 0-32-32\" opacity=\".34\"/><path d=\"M244.8 150.4a8 8 0 0 1-11.2-1.6A51.6 51.6 0 0 0 192 128a8 8 0 0 1 0-16a24 24 0 1 0-23.24-30a8 8 0 1 1-15.5-4A40 40 0 1 1 219 117.51a67.94 67.94 0 0 1 27.43 21.68a8 8 0 0 1-1.63 11.21M190.92 212a8 8 0 1 1-13.85 8a57 57 0 0 0-98.15 0a8 8 0 1 1-13.84-8a72.06 72.06 0 0 1 33.74-29.92a48 48 0 1 1 58.36 0A72.06 72.06 0 0 1 190.92 212M128 176a32 32 0 1 0-32-32a32 32 0 0 0 32 32m-56-56a8 8 0 0 0-8-8a24 24 0 1 1 23.24-30a8 8 0 1 0 15.5-4A40 40 0 1 0 37 117.51a67.94 67.94 0 0 0-27.4 21.68a8 8 0 1 0 12.8 9.61A51.6 51.6 0 0 1 64 128a8 8 0 0 0 8-8\"/></g></svg>"],"mail":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 256 256\"><g fill=\"#000\"><path d=\"m224 56l-96 88l-96-88Z\" opacity=\".34\"/><path d=\"M224 48H32a8 8 0 0 0-8 8v136a16 16 0 0 0 16 16h176a16 16 0 0 0 16-16V56a8 8 0 0 0-8-8m-20.57 16L128 133.15L52.57 64ZM216 192H40V74.19l82.59 75.71a8 8 0 0 0 10.82 0L216 74.19z\"/></g></svg>"],"celebration":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 256 256\"><g fill=\"#000\"><path d=\"m58.89 154.89l42.22 42.22l-50.63 18.4a7.79 7.79 0 0 1-10-10Zm138.82-4.72l-91.88-91.88A7.79 7.79 0 0 0 93 61.14l-14.9 41l75.82 75.82l41-14.9a7.79 7.79 0 0 0 2.79-12.89\" opacity=\".34\"/><path d=\"M111.49 52.63a15.8 15.8 0 0 0-26 5.77L33 202.78A15.83 15.83 0 0 0 47.76 224a16 16 0 0 0 5.46-1l144.37-52.5a15.8 15.8 0 0 0 5.78-26Zm-8.33 135.21l-35-35l13.16-36.21l58.05 58.05Zm-55 20l14-38.41l24.45 24.45ZM156 168.64L87.36 100l13-35.87l91.43 91.43ZM160 72a37.8 37.8 0 0 1 3.84-15.58C169.14 45.83 179.14 40 192 40c6.7 0 11-2.29 13.65-7.21a22 22 0 0 0 2.35-8.85a8 8 0 0 1 16 .06c0 12.86-8.52 32-32 32c-6.7 0-11 2.29-13.65 7.21a22 22 0 0 0-2.35 8.85a8 8 0 0 1-16-.06m-24-32V16a8 8 0 0 1 16 0v24a8 8 0 0 1-16 0m101.66 82.34a8 8 0 1 1-11.32 11.31l-16-16a8 8 0 0 1 11.32-11.32Zm4.87-42.75l-24 8a8 8 0 0 1-5.06-15.18l24-8a8 8 0 0 1 5.06 15.18\"/></g></svg>"],"chat_bubble":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 256 256\"><g fill=\"#000\"><path d=\"M224 128a96 96 0 0 1-144.07 83.11l-37.39 12.47a8 8 0 0 1-10.12-10.12l12.47-37.39A96 96 0 1 1 224 128\" opacity=\".34\"/><path d=\"M128 24a104 104 0 0 0-91.82 152.88l-11.35 34.05a16 16 0 0 0 20.24 20.24l34.05-11.35A104 104 0 1 0 128 24m0 192a87.87 87.87 0 0 1-44.06-11.81a8 8 0 0 0-4-1.08a7.9 7.9 0 0 0-2.53.42L40 216l12.47-37.4a8 8 0 0 0-.66-6.54A88 88 0 1 1 128 216m12-88a12 12 0 1 1-12-12a12 12 0 0 1 12 12m-44 0a12 12 0 1 1-12-12a12 12 0 0 1 12 12m88 0a12 12 0 1 1-12-12a12 12 0 0 1 12 12\"/></g></svg>"],"apps":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 256 256\"><g fill=\"#000\"><path d=\"M112 56v48a8 8 0 0 1-8 8H56a8 8 0 0 1-8-8V56a8 8 0 0 1 8-8h48a8 8 0 0 1 8 8m88-8h-48a8 8 0 0 0-8 8v48a8 8 0 0 0 8 8h48a8 8 0 0 0 8-8V56a8 8 0 0 0-8-8m-96 96H56a8 8 0 0 0-8 8v48a8 8 0 0 0 8 8h48a8 8 0 0 0 8-8v-48a8 8 0 0 0-8-8m96 0h-48a8 8 0 0 0-8 8v48a8 8 0 0 0 8 8h48a8 8 0 0 0 8-8v-48a8 8 0 0 0-8-8\" opacity=\".34\"/><path d=\"M200 136h-48a16 16 0 0 0-16 16v48a16 16 0 0 0 16 16h48a16 16 0 0 0 16-16v-48a16 16 0 0 0-16-16m0 64h-48v-48h48zM104 40H56a16 16 0 0 0-16 16v48a16 16 0 0 0 16 16h48a16 16 0 0 0 16-16V56a16 16 0 0 0-16-16m0 64H56V56h48zm96-64h-48a16 16 0 0 0-16 16v48a16 16 0 0 0 16 16h48a16 16 0 0 0 16-16V56a16 16 0 0 0-16-16m0 64h-48V56h48zm-96 32H56a16 16 0 0 0-16 16v48a16 16 0 0 0 16 16h48a16 16 0 0 0 16-16v-48a16 16 0 0 0-16-16m0 64H56v-48h48z\"/></g></svg>"],"notifications_off":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 256 256\"><g fill=\"#000\"><path d=\"M208 192H48a8 8 0 0 1-6.88-12C47.71 168.6 56 139.81 56 104a72 72 0 0 1 144 0c0 35.82 8.3 64.6 14.9 76a8 8 0 0 1-6.9 12\" opacity=\".34\"/><path d=\"M53.92 34.62a8 8 0 1 0-11.84 10.76L58.82 63.8A79.6 79.6 0 0 0 48 104c0 35.34-8.26 62.38-13.81 71.94A16 16 0 0 0 48 200h40.8a40 40 0 0 0 78.4 0h15.44l19.44 21.38a8 8 0 1 0 11.84-10.76ZM128 216a24 24 0 0 1-22.62-16h45.24A24 24 0 0 1 128 216m-80-32c7.7-13.24 16-43.92 16-80a63.65 63.65 0 0 1 6.26-27.62L168.09 184Zm166-4.73a8.1 8.1 0 0 1-2.93.55a8 8 0 0 1-7.44-5.08C196.35 156.19 192 129.75 192 104a64 64 0 0 0-95.57-55.69a8 8 0 0 1-7.9-13.91A80 80 0 0 1 208 104c0 35.35 8.05 58.59 10.52 64.88a8 8 0 0 1-4.52 10.37Z\"/></g></svg>"],"volume_up":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 256 256\"><g fill=\"#000\"><path d=\"M80 88v80H32a8 8 0 0 1-8-8V96a8 8 0 0 1 8-8Z\" opacity=\".34\"/><path d=\"M155.51 24.81a8 8 0 0 0-8.42.88L77.25 80H32a16 16 0 0 0-16 16v64a16 16 0 0 0 16 16h45.25l69.84 54.31A8 8 0 0 0 160 224V32a8 8 0 0 0-4.49-7.19M32 96h40v64H32Zm112 111.64l-56-43.55V91.91l56-43.55Zm54-106.08a40 40 0 0 1 0 52.88a8 8 0 0 1-12-10.58a24 24 0 0 0 0-31.72a8 8 0 0 1 12-10.58M248 128a79.9 79.9 0 0 1-20.37 53.34a8 8 0 0 1-11.92-10.67a64 64 0 0 0 0-85.33a8 8 0 1 1 11.92-10.67A79.83 79.83 0 0 1 248 128\"/></g></svg>"],"noise_aware":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 256 256\"><g fill=\"#000\"><path d=\"M208 96v64H48V96Z\" opacity=\".34\"/><path d=\"M56 96v64a8 8 0 0 1-16 0V96a8 8 0 0 1 16 0m32-72a8 8 0 0 0-8 8v192a8 8 0 0 0 16 0V32a8 8 0 0 0-8-8m40 32a8 8 0 0 0-8 8v128a8 8 0 0 0 16 0V64a8 8 0 0 0-8-8m40 32a8 8 0 0 0-8 8v64a8 8 0 0 0 16 0V96a8 8 0 0 0-8-8m40-16a8 8 0 0 0-8 8v96a8 8 0 0 0 16 0V80a8 8 0 0 0-8-8\"/></g></svg>"],"mic":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 256 256\"><g fill=\"#000\"><path d=\"M168 64v64a40 40 0 0 1-40 40a40 40 0 0 1-40-40V64a40 40 0 0 1 40-40a40 40 0 0 1 40 40\" opacity=\".34\"/><path d=\"M128 176a48.05 48.05 0 0 0 48-48V64a48 48 0 0 0-96 0v64a48.05 48.05 0 0 0 48 48M96 64a32 32 0 0 1 64 0v64a32 32 0 0 1-64 0Zm40 143.6V240a8 8 0 0 1-16 0v-32.4A80.11 80.11 0 0 1 48 128a8 8 0 0 1 16 0a64 64 0 0 0 128 0a8 8 0 0 1 16 0a80.11 80.11 0 0 1-72 79.6\"/></g></svg>"],"mic_off":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 256 256\"><g fill=\"#000\"><path d=\"M168 64v64a40 40 0 0 1-40 40a40 40 0 0 1-40-40V64a40 40 0 0 1 40-40a40 40 0 0 1 40 40\" opacity=\".34\"/><path d=\"m213.92 218.62l-160-176a8 8 0 0 0-11.84 10.76L80 95.09V128a48 48 0 0 0 69.11 43.12l11.1 12.2A63.4 63.4 0 0 1 128 192a64.07 64.07 0 0 1-64-64a8 8 0 0 0-16 0a80.11 80.11 0 0 0 72 79.6V240a8 8 0 0 0 16 0v-32.41a78.8 78.8 0 0 0 35.16-12.22l30.92 34a8 8 0 1 0 11.84-10.76ZM128 160a32 32 0 0 1-32-32v-15.31l41.66 45.82A32 32 0 0 1 128 160m57.52-3.91A63.3 63.3 0 0 0 192 128a8 8 0 0 1 16 0a79.16 79.16 0 0 1-8.11 35.12a8 8 0 0 1-7.19 4.49a7.9 7.9 0 0 1-3.51-.82a8 8 0 0 1-3.67-10.7M84 44.87A48 48 0 0 1 176 64v64a49 49 0 0 1-.26 5a8 8 0 0 1-8 7.17a8 8 0 0 1-.84 0a8 8 0 0 1-7.12-8.79c.11-1.1.17-2.24.17-3.36V64a32 32 0 0 0-61.31-12.75A8 8 0 1 1 84 44.87\"/></g></svg>"],"volume_off":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 256 256\"><g fill=\"#000\"><path d=\"M80 88v80H32a8 8 0 0 1-8-8V96a8 8 0 0 1 8-8Z\" opacity=\".34\"/><path d=\"M53.92 34.62a8 8 0 1 0-11.84 10.76L73.55 80H32a16 16 0 0 0-16 16v64a16 16 0 0 0 16 16h45.25l69.84 54.31A8 8 0 0 0 160 224v-48.91l42.08 46.29a8 8 0 1 0 11.84-10.76ZM32 96h40v64H32Zm112 111.64l-56-43.55v-68.2l56 61.6Zm42-63.77a24 24 0 0 0 0-31.72a8 8 0 1 1 12-10.57a40 40 0 0 1 0 52.88a8 8 0 0 1-12-10.59m-80.16-76a8 8 0 0 1 1.4-11.23l39.85-31A8 8 0 0 1 160 32v74.83a8 8 0 0 1-16 0V48.36l-26.94 21a8 8 0 0 1-11.22-1.45ZM248 128a79.9 79.9 0 0 1-20.37 53.34a8 8 0 0 1-11.92-10.67a64 64 0 0 0 0-85.33a8 8 0 1 1 11.92-10.67A79.83 79.83 0 0 1 248 128\"/></g></svg>"]},"pixel":{"settings":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M8 14H7v6H5v-6H2v-2h6zm5 6h-2V10h2zm9-2h-3v2h-2v-2h-1v-2h6zm-3-4h-2V4h2zM7 10H5V4h2zm6-4h2v2H9V6h2V4h2z\"/></svg>"],"search":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M22 22h-2v-2h2zm-2-2h-2v-2h2zm-6-2H6v-2h8zm4 0h-2v-2h2zM6 16H4v-2h2zm10 0h-2v-2h2zM4 14H2V6h2zm14 0h-2V6h2zM6 6H4V4h2zm10 0h-2V4h2zm-2-2H6V2h8z\"/></svg>"],"notifications":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M14 4V2h-4v2H5v2h14V4zm5 12H5v-4H3v6h5v4h2v-4h4v2h-4v2h6v-4h5v-6h-2V6h-2v8h2zM5 6v8h2V6z\"/></svg>"],"menu":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M20 18H4v-2h16zm0-5H4v-2h16zm0-5H4V6h16z\"/></svg>"],"group":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M5 2h6v2H5zm10 0h4v2h-4zM5 10h6v2H5zm10 0h4v2h-4zm4-6h2v6h-2zm-8 0h2v6h-2zM3 4h2v6H3zM0 18h2v4H0zm14 0h2v4h-2zm8 0h2v4h-2zM4 14h8v2H4zm12 0h4v2h-4zM2 16h2v2H2zm10 0h2v2h-2zm8 0h2v2h-2z\"/></svg>"],"mail":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M6 8h2v2H6zm2 2h2v2H8zm10-2h-2v2h2zm-2 2h-2v2h2zm-6 2h4v2h-4zM2 6h2v12H2zm18 0h2v12h-2zM4 4h16v2H4zm0 14h16v2H4z\"/></svg>"],"celebration":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M4 13h8v6h2v2h-2v2h-2v-8H2v-4h2zm12 6h-2v-2h2zm2-2h-2v-2h2zm2-2h-2v-2h2zm-6-6h8v4h-2v-2h-8V5h-2V3h2V1h2zm-8 2H4V9h2zm2-2H6V7h2zm2-2H8V5h2z\"/></svg>"],"chat_bubble":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M20 2H4v2h16zm0 14H6v2h14zm2-12h-2v12h2zM4 4H2v18h2zm2 14H4v2h2z\"/></svg>"],"apps":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M2 2h20v20H2zm2 2v4h4V4zm6 0v4h4V4zm6 0v4h4V4zm4 6h-4v4h4zm0 6h-4v4h4zm-6 4v-4h-4v4zm-6 0v-4H4v4zm-4-6h4v-4H4zm6-4v4h4v-4z\"/></svg>"],"notifications_off":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M14 2v2h5v2h-8V2zM5 16h9v2h2v4h-6v-2h4v-2h-4v4H8v-4H3v-6h2v-2h2v4H5zm16-2h-2v-2h-2V6h2v6h2zM5 2H3v2h2v2h2v2h2v2h2v2h2v2h2v2h2v2h2v2h2v-2h-2v-2h-2v-2h-2v-2h-2v-2h-2V8H9V6H7V4H5z\"/></svg>"],"volume_up":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M11 22H9v-2H7v-2h2V6H7V4h2V2h2zm8 0h-6v-2h6zm2-2h-2v-2h2zM7 18H5v-2h2zm10 0h-4v-2h4zm6 0h-2V6h2zM5 10H3v4h2v2H1V8h4zm14 6h-2V8h2zm-4-2h-2v-4h2zM7 8H5V6h2zm10 0h-4V6h4zm4-2h-2V4h2zm-2-2h-6V2h6z\"/></svg>"],"noise_aware":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M19 2h2v2h-2zm2 14V4h2v12zm0 0v2h-2v-2zM1 4h2v12H1zm2 12h2v2H3zM3 4h2V2H3zm2 2h2v8H5zm2 8h2v2H7zm0-8h2V4H7zm10 0h2v8h-2zm0 0h-2V4h2zm0 8v2h-2v-2zm-6-7h4v6h-2v9h-2v-9H9V7zm0 4h2V9h-2z\"/></svg>"],"mic":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M4 2H3v20h18V2zm15 2v16H5V4zm-6 2h-2v2h2zm-5 4h8v6h-2v-4h-4v4H8zm8 6H8v2h8z\"/></svg>"],"mic_off":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M14 2h-2v2h-2v2H8v2H4v8h4v2h2v2h2v2h2zm-4 16v-2H8v-2H6v-4h2V8h2V6h2v12zm8-15h-2v2h2v2h-2v2h2v2h-2v2h2v2h-2v2h2v2h-2v2h2v-2h2v-2h-2v-2h2v-2h-2v-2h2V9h-2V7h2V5h-2z\"/></svg>"],"volume_off":["<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><path fill=\"#000\" d=\"M13 22h-2v-2H9v-2h2V6H9V4h2V2h2zm-4-4H7v-2h2zm-2-8H5v4h2v2H3V8h4zm10.001 5.224h-2v-2H17v-2h-1.999v-2h2v2H19v2h-1.999zm3.999 0h-2v-2h2zm0-4h-2v-2h2zM9 8H7V6h2z\"/></svg>"]}};
  // ICON_SETS:END

  var ICON_PACKS = [
    { id: 'material', name: 'Material You', desc: 'Google MD3 标准几何图形（含实心/线框）' },
    { id: 'phosphor', name: 'Phosphor 双色', desc: '半透双色玻璃质感，细节与层次感最强' },
    { id: 'fluent', name: 'Fluent 2 微软风', desc: 'Win11 原生感圆润饱满比例（含实心/线框）' },
    { id: 'lucide', name: 'Lucide 极简细线', desc: 'Linear / Notion 同款均匀 2px 几何线条' },
    { id: 'mingcute', name: 'MingCute 萌趣', desc: '圆润可爱二次元视觉（含实心/线框）' },
    { id: 'pixel', name: 'Pixel 像素游戏', desc: '8-bit 硬核像素风，开黑氛围拉满' },
  ];

  var ICON_PRESETS = [
    { id: 'material', name: 'Material You', desc: 'Google MD3 几何实心，稳定百搭', iconFamily: 'material', style: 'filled', iconTreatment: 'plain', colorMode: 'brand' },
    { id: 'duotone', name: '双色通透 · Phosphor', desc: '半透双色玻璃层次，与壁纸透明度绝配', iconFamily: 'phosphor', style: 'filled', iconTreatment: 'plain', colorMode: 'brand' },
    { id: 'fluent', name: 'Win11 微软风 · Fluent', desc: 'Fluent 2 圆润饱满实心，现代桌面原生感', iconFamily: 'fluent', style: 'filled', iconTreatment: 'plain', colorMode: 'brand' },
    { id: 'lucide', name: '极简轻线 · Lucide', desc: 'Linear / Notion 同款清爽细线条', iconFamily: 'lucide', style: 'outlined', iconTreatment: 'plain', colorMode: 'brand' },
    { id: 'mingcute', name: '萌趣圆厚 · MingCute', desc: '圆滚Q弹字形，适合二次元或暖色壁纸', iconFamily: 'mingcute', style: 'filled', iconTreatment: 'plain', colorMode: 'brand' },
    { id: 'pixel', name: '像素游戏 · Pixel', desc: '8-bit 复古方格像素，独树一帜', iconFamily: 'pixel', style: 'filled', iconTreatment: 'plain', colorMode: 'brand' },
    { id: 'tonal', name: '色调圆底 · Fluent', desc: '微软实心字形搭配柔和主题色圆底', iconFamily: 'fluent', style: 'filled', iconTreatment: 'tonal', colorMode: 'brand' },
    { id: 'gradient', name: '渐变流光 · MingCute', desc: '萌趣实心字形搭配 160° 主题主色渐变', iconFamily: 'mingcute', style: 'filled', iconTreatment: 'gradient', colorMode: 'brand' },
  ];

  function findIconPreset(id) {
    for (var i = 0; i < ICON_PRESETS.length; i++) {
      if (ICON_PRESETS[i].id === id) return ICON_PRESETS[i];
    }
    return null;
  }

  var SLOTS = [
    // 块类：官方工具区图标是 <img class="tool-img">，别的插件用内联 svg，:has 天然排除
    { id: 'railInbox', label: '收件箱', icon: 'mail', kind: 'block', requireImg: true, sel: '.shortcuts .friends-msg-wrapper .tool-shortcuts' },
    { id: 'railTools', label: '工具区图标（仅官方）', icon: 'celebration', kind: 'block', requireImg: true, sel: '.shortcuts .tool-container .tool-shortcuts' },
    // 字体图标（类名来自 1.57.0 的 CSS/JS 实测）；除齿轮外都受「作用范围」控制
    { id: 'gear', label: '设置齿轮', icon: 'settings', kind: 'glyph', sel: 'i.icon-set' },
    { id: 'search', label: '搜索', icon: 'search', kind: 'glyph', scopable: true, sel: 'i.icon-search, i.icon-search-bold' },
    { id: 'notice', label: '通知铃铛', icon: 'notifications', kind: 'glyph', scopable: true, sel: 'i.icon-notice, i.icon-notice-bold' },
    { id: 'noticeOff', label: '通知（关闭态，带斜杠）', icon: 'notifications_off', kind: 'glyph', scopable: true, sel: 'i.icon-notice-off, i.icon-notice-off-bold' },
    { id: 'horn', label: '喇叭/公告', icon: 'celebration', kind: 'glyph', scopable: true, sel: 'i.icon-horn, i.icon-horn-bold' },
    { id: 'more', label: '更多（三条杠）', icon: 'menu', kind: 'glyph', scopable: true, sel: 'i.icon-more, i.icon-more-bold' },
    { id: 'friends', label: '成员/好友按钮', icon: 'group', kind: 'glyph', scopable: true, sel: 'i.icon-friends-new' },
    // 语音栏：降噪与麦克风原来的图标是「方块 + 字形」的复合 SVG 路径，
    // 只能用「藏掉 svg + 自己画」的方式换；扬声器是字体图标，走普通 glyph 槽位
    { id: 'voiceDenoise', label: '语音栏·降噪', icon: 'noise_aware', kind: 'svgchip', boxPx: 18, sel: '.cpt-voice-panel .ai-icon' },
    { id: 'voiceMic', label: '语音栏·麦克风', icon: 'mic', kind: 'svgchip', boxPx: 18, sel: '.cpt-voice-panel .mic-icon' },
    { id: 'voiceSpeaker', label: '语音栏·扬声器', icon: 'volume_up', kind: 'glyph', boxPx: 18, sel: 'i.icon-speak-on' },
    // 静音 / 闭麦 / 无声卡：客户端在这几个状态下换成字体图标
    { id: 'voiceMicOff', label: '语音栏·麦克风已静音', icon: 'mic_off', kind: 'glyph', boxPx: 18, color: 'var(--f-error-text,#f2b8b5)', sel: 'i.icon-mic-off' },
    { id: 'voiceMicLocked', label: '语音栏·麦克风被禁', icon: 'mic_off', kind: 'glyph', boxPx: 18, color: 'var(--f-error-text,#f2b8b5)', sel: 'i.icon-mic-locked' },
    { id: 'voiceSpkOff', label: '语音栏·扬声器已关', icon: 'volume_off', kind: 'glyph', boxPx: 18, color: 'var(--f-error-text,#f2b8b5)', sel: 'i.icon-speak-off, i.icon-speak-off-color' },
    // 静音态：客户端会亮出 200×200 的红色斜杠 SVG（.mute-svg），
    // 这里在它可见时整块接管，改用 MD3 的 mic_off / volume_off
    {
      id: 'voiceMicMute2',
      label: '语音栏·麦克风静音态',
      icon: 'mic_off',
      kind: 'svgchip',
      boxPx: 18,
      color: 'var(--f-error-text,#f2b8b5)',
      hideInside: 'svg.mute-svg',
      // 画在 .icon（26×26，始终有尺寸）上；画在 .icon-container 上会因内容塌陷而互相重叠
      sel: '.cpt-voice-panel .icon',
      when: ':has(.mic-icon):has(svg.mute-svg:not([style*="display: none"]))',
    },
    {
      id: 'voiceSpkMute2',
      label: '语音栏·扬声器静音态',
      icon: 'volume_off',
      kind: 'svgchip',
      boxPx: 18,
      color: 'var(--f-error-text,#f2b8b5)',
      hideInside: 'svg.mute-svg',
      sel: '.cpt-voice-panel .icon',
      when: ':has(i.icon-speak-on):has(svg.mute-svg:not([style*="display: none"]))',
    },
  ];


  function dataUrl(svg) {
    return 'url("data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) + '")';
  }

  /** 只给形状，尺寸交给外层盒子（100%），这样永远不会因为盒子尺寸未知而偏移 */
  function maskShape(svg) {
    var u = dataUrl(svg);
    return '-webkit-mask-image:' + u + ';mask-image:' + u +
      ';-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat' +
      ';-webkit-mask-position:center;mask-position:center' +
      ';-webkit-mask-size:100% 100%;mask-size:100% 100%';
  }

  /**
   * 图标颜色。优先用 MD3 自己导出的 --md3-primary：
   * 单纯用 --brand-text 的话，主题皮肤之类改写同一变量的插件会把它抢走
   * （实测过：房间已经是紫色，图标还是绿的）。
   */
  /** 按指定图形库与风格取 SVG（带回退） */
  function svgFor(icon, family, style) {
    var pack = ICON_SETS[family] || ICON_SETS.material;
    var pair = (pack && pack[icon]) || (ICON_SETS.material && ICON_SETS.material[icon]);
    if (!pair || !pair.length) return '';
    if (pair.length === 1) return pair[0];
    return style === 'outlined' ? (pair[0] || pair[1]) : (pair[1] || pair[0]);
  }

  /** 按当前设置取图标：6 套图标库 × filled/outlined */
  function svgOf(icon) {
    return svgFor(icon, settings.iconFamily, settings.style);
  }

  function iconColor(slot) {
    if (slot && slot.color) return slot.color;
    return iconColorBase();
  }

  function iconColorBase() {
    if (settings.colorMode === 'text') return 'var(--text-2,#d2d3d7)';
    if (settings.colorMode === 'custom' && /^#[0-9a-f]{6}$/i.test(settings.customColor)) return settings.customColor;
    return 'var(--md3-primary,var(--brand-text,#7dd95e))';
  }

  /** 字体图标的作用范围：button=限定在 .icon-btn 里，all=全站 */
  function finalSel(slot) {
    var base = slot.sel;
    if (slot.when) base = base + slot.when;
    if (slot.kind === 'svgchip') return base;
    if (slot.kind !== 'glyph' || !slot.scopable) return base;
    if (settings.scope === 'all') return base.replace(/\.icon-btn /g, '');
    return base
      .split(',')
      .map(function (one) {
        one = one.trim();
        return one.indexOf('.icon-btn ') === 0 ? one : '.icon-btn ' + one;
      })
      .join(',');
  }

  /**
   * 所有槽位统一用「居中伪元素」画图标。
   * 注意：选择器可能是逗号分隔的多支（一个槽位匹配 base / bold 两个类名），
   * 必须逐支展开 —— 写成 `A,B::after{}` 时伪元素只挂在最后一支 B 上，A 不会显示。
   */
  function eachSel(sel, fn) {
    String(sel || '')
      .split(',')
      .map(function (one) {
        return one.trim();
      })
      .filter(Boolean)
      .forEach(function (one) {
        fn(one.indexOf('html body ') === 0 ? one : 'html body ' + one);
      });
  }

  function iconRule(sel, svg, boxW, boxH, slot) {
    var out = [];
    var useGrad = settings.iconTreatment === 'gradient' && !(slot && slot.color);
    var fill = 'background-color:' + iconColor(slot) + ';' +
      (useGrad
        ? 'background-image:linear-gradient(160deg,var(--md3-primary,var(--brand-text,#7dd95e)) 20%,var(--md3-primary-container,var(--md3-primary)) 100%);'
        : '');
    eachSel(sel, function (one) {
      out.push(one + '{position:relative}');
      out.push(
        one + '::after{content:"";position:absolute;left:50%;top:50%;' +
          'transform:translate(-50%,-50%);width:' + boxW + ';height:' + boxH + ';' +
          fill + 'pointer-events:none;' + maskShape(svg) + '}',
      );
    });
    return out.join('');
  }

  function cssFor(slot) {
    var svg = svgOf(slot.icon);
    if (!svg) return '';
    var sel = slot.requireImg ? slot.sel + ':has(img.tool-img)' : finalSel(slot);
    var pct = Math.max(30, Math.min(100, Math.round(settings.blockSize)));
    var box = slot.boxPx || Math.max(12, Math.min(32, Math.round(settings.glyphPx)));
    var px = box + 'px';
    var tonalBg = settings.iconTreatment === 'tonal'
      ? 'color-mix(in srgb,var(--md3-primary,var(--brand-text,#7dd95e)) 18%,transparent)'
      : '';
    var out = [iconRule(sel, svg, slot.kind === 'block' ? pct + '%' : px, slot.kind === 'block' ? pct + '%' : px, slot)];
    eachSel(sel, function (one) {
      if (slot.kind === 'svgchip') {
        // 原图标是内联 fill 的复合路径，CSS 背景类手段无效，只能整块藏掉
        if (slot.hideInside) out.push(one + ' ' + slot.hideInside + '{display:none!important}');
        else out.push(one + ' > svg{display:none!important}');
      } else if (slot.kind === 'block') {
        out.push(one + ' > *{opacity:0!important}');
        out.push(one + '{background-image:none!important}');
        if (tonalBg) out.push(one + '{background-color:' + tonalBg + '!important}');
      } else {
        out.push(one + '{color:transparent!important}');
        out.push(one + '::before{color:transparent!important}');
        if (tonalBg && slot.scopable && settings.scope === 'button') {
          var m = one.match(/\.icon-btn\s+(.+)$/);
          if (m) out.push('html body .icon-btn:has(' + m[1] + '){background-color:' + tonalBg + '!important}');
        }
      }
    });
    return out.join('');
  }

  /** 语音栏三个图标槽位：容器尺寸兜底（状态切换时内容会塌，导致伪元素互相重叠） */
  function voiceBoxCss() {
    var any = false;
    for (var i = 0; i < SLOTS.length; i++) {
      if (/^voice/.test(SLOTS[i].id) && settings.slots[SLOTS[i].id] !== false) any = true;
    }
    if (!any) return '';
    return (
      'html body .cpt-voice-panel .track-wrapper .icon-container{min-width:26px}' +
      'html body .cpt-voice-panel .track-wrapper .icon-container > .icon{min-width:26px;min-height:26px}' +
      // 只用 min-* 兜底，不写死尺寸（写死等于改了官方元素度量）
      'html body .cpt-voice-panel .track-wrapper .icon-container i.iconfont,' +
      'html body .cpt-voice-panel .track-wrapper .icon-container .mic-icon,' +
      'html body .cpt-voice-panel .track-wrapper .icon-container .ai-icon' +
      '{min-width:18px;min-height:18px}'
    );
  }

  function activeSlots() {
    return SLOTS.filter(function (s) {
      return settings.slots[s.id] !== false;
    });
  }

  // ================================================== 壁纸取色

  // 画质档位：长边 / WebP 质量 / 体积上限
  var QUALITY = {
    standard: { side: 1600, q: 0.82, cap: 1400000 },
    high: { side: 2400, q: 0.85, cap: 3000000 },
    original: { side: 3840, q: 0.9, cap: 4500000 },
  };
  var SAMPLE_SIDE = 32; // 取色采样边长

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      if (typeof Image === 'undefined') {
        reject(new Error('当前环境不支持读取图片'));
        return;
      }
      var img = new Image();
      img.onload = function () {
        resolve(img);
      };
      img.onerror = function () {
        reject(new Error('图片读取失败'));
      };
      img.src = src;
    });
  }

  function drawToCanvas(img, side) {
    var canvas = document.createElement('canvas');
    var w = img.width || side;
    var h = img.height || side;
    var scale = Math.min(1, side / Math.max(w, h));
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    var ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  /** 生成缩略图（长边 128px，约 3–8KB），存进元信息，面板不用异步读大图 */
  function makeThumb(dataUrl) {
    return loadImage(dataUrl).then(function (img) {
      return drawToCanvas(img, 128).toDataURL('image/webp', 0.55);
    }).catch(function () {
      return '';
    });
  }

  /**
   * 压图再存：长边 1600、WebP 0.82（尽量保留清晰度）；
   * 若仍超过体积上限，再降到 0.6 压一次，避免把配置撑爆。
   */
  function compressWallpaper(src, presetId) {
    var preset = QUALITY[presetId] || QUALITY.standard;
    return loadImage(src).then(function (img) {
      var side = preset.side;
      // 「原图」档：小图不放大
      if (presetId === 'original') side = Math.min(preset.side, Math.max(img.width || 0, img.height || 0) || preset.side);
      var canvas = drawToCanvas(img, side);
      var out = canvas.toDataURL('image/webp', preset.q);
      if (out.length > preset.cap) {
        canvas = drawToCanvas(img, Math.round(side * 0.75));
        out = canvas.toDataURL('image/webp', Math.max(0.55, preset.q - 0.2));
      }
      return out;
    });
  }

  /**
   * 从图里取主色：缩到 32×32 采样，跳过过暗/过亮/发灰的像素，
   * 按「出现频次 × 彩度」加权挑一格，再取该格平均色。
   */
  function extractSeedFromImage(src) {
    return loadImage(src).then(function (img) {
      var canvas = drawToCanvas(img, SAMPLE_SIDE);
      var data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      var px = [];
      for (var i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 200) continue;
        var hex = '#' + [data[i], data[i + 1], data[i + 2]].map(function (v) {
          return ('0' + v.toString(16)).slice(-2);
        }).join('');
        var lchv = labToLch(rgbToLab(parseHex(hex)));
        px.push({ r: data[i], g: data[i + 1], b: data[i + 2], L: lchv.L, C: lchv.C, h: lchv.h });
      }
      if (!px.length) return null;

      // 三级放宽：白描/灰阶图在严格条件下一个桶都凑不出来
      var tiers = [
        { Lmin: 14, Lmax: 92, Cmin: 6 },
        { Lmin: 8, Lmax: 95, Cmin: 3 },
        { Lmin: 4, Lmax: 97, Cmin: 1 },
      ];
      for (var t = 0; t < tiers.length; t++) {
        var rule = tiers[t];
        var buckets = {};
        px.forEach(function (q) {
          if (q.L < rule.Lmin || q.L > rule.Lmax || q.C < rule.Cmin) return;
          var key = Math.round(q.h / 10) * 10 + '|' + Math.round(q.L / 12);
          if (!buckets[key]) buckets[key] = { n: 0, r: 0, g: 0, b: 0, C: 0 };
          var b = buckets[key];
          b.n++;
          b.r += q.r;
          b.g += q.g;
          b.b += q.b;
          b.C += q.C;
        });
        var best = null;
        var bestScore = -1;
        var vivid = settings.seedPick === 'vivid';
        Object.keys(buckets).forEach(function (k) {
          var b = buckets[k];
          var score = vivid
            ? (b.C / b.n) * Math.pow(b.n, 0.35)        // 点缀色：彩度优先
            : Math.pow(b.n, 0.9) * (0.5 + b.C / b.n / 40); // 主色调：面积优先
          if (score > bestScore) {
            bestScore = score;
            best = b;
          }
        });
        if (best) {
          return '#' + [best.r / best.n, best.g / best.n, best.b / best.n]
            .map(function (v) {
              return ('0' + Math.round(v).toString(16)).slice(-2);
            })
            .join('');
        }
      }

      // 全是近乎无彩的像素：取中间调的均值，交给中性色板处理
      var mid = px.filter(function (q) {
        return q.L >= 20 && q.L <= 88;
      });
      var pool = mid.length ? mid : px;
      var sum = pool.reduce(function (acc, q) {
        acc.r += q.r;
        acc.g += q.g;
        acc.b += q.b;
        return acc;
      }, { r: 0, g: 0, b: 0 });
      return '#' + [sum.r / pool.length, sum.g / pool.length, sum.b / pool.length]
        .map(function (v) {
          return ('0' + Math.round(v).toString(16)).slice(-2);
        })
        .join('');
    });
  }

  /**
   * 房间卡片：极简模式只留头像 + 名字。
   * 横幅是绝对定位的 .channel-top-img-wrapper，列表里还有一块等高的 120px 占位，
   * 两者要一起收掉，否则会留一片空白。
   */
  function roomCardCss() {
    if (settings.roomCard !== 'compact') return '';
    var scope = 'html body .cpt-channel-sidebar ';
    return (
      scope + '.channel-top-img-wrapper{display:none !important}' +
      scope + '.cpt-channel-scroller > div.h-\\[120px\\]{display:none !important}' +
      scope + '.cpt-channel-tool-bar{display:none !important}' +
      scope + '.channel-base .subtitle-row{display:none !important}' +
      // 卡片本来靠 -42px 上边距压在横幅上，横幅没了就会跑到视口外
      scope + '.channel-base{margin-top:0 !important;min-height:58px !important;align-items:center !important}' +
      // 顶栏和卡片重复（都显示房间名），极简模式下一起收掉
      scope + '.inner-relative{display:none !important}' +
      scope + '.channel-name{font-size:15px !important;font-weight:600 !important}' +
      scope + '.channel-base .cpt-chat-room-avatar{width:40px !important;height:40px !important}'
    );
  }

  /**
   * 面板毛玻璃：把 backdrop-filter 加在面板本身。
   * 壁纸保持清晰，只有「面板背后那一块」被虚化，视觉上像磨砂玻璃。
   */
  function panelBlurCss() {
    var b = clamp(Math.round(settings.panelBlur), 0, 30);
    if (b <= 0) return '';
    var px = 'blur(' + b + 'px) !important;-webkit-backdrop-filter:blur(' + b + 'px) !important}';
    return (
      'html body .cpt-channel-sidebar,html body .friends-sidebar,' +
      'html body .im-rich-text-message-input,html body .cpt-electron-title-bar' +
      '{backdrop-filter:' + px +
      'html body .cpt-channel-search-wrapper,html body .cpt-private-chat,html body .link-detail,' +
      'html body .cpt-channel-feedback,html body .cpt-mini-im-expand,html body .cpt-global-team-chat,' +
      'html body .cpt-group-chat-more,html body .cpt-home-header,' +
      'html body .view-miniprogram-platform-page .miniprogram-bg-wrapper .miniprogram-header,' +
      'html body .top-bar{backdrop-filter:' + px
    );
  }

  /**
   * 壁纸铺底（作背景模式）：图 + 一层主题表面色遮罩，保证文字可读。
   * 图放在 body::before 上，这样能加 filter（亮度）；正文容器抬到 z-index 1。
   */
  /** 壁纸模式下面板那一层（半透明侧栏 / 顶栏 / 共享区 / 语音栏），视频与静态图共用 */
  function wallpaperPanelCss() {
    return (
      'html body .cpt-channel-sidebar,html body .friends-sidebar,html body .sidebar,' +
      'html body .slider-friends > .sidebar,html body .cpt-voice-panel .sidebar,' +
      'html body .voice-panel-container,html body .left-sidebar-layout,' +
      'html body .cpt-game-display-block,html body .cpt-game-display-block.can-expend,' +
      'html body .cpt-game-display-block .game-display-block-unexpanded' +
      '{background-color:var(--md3-panel-bg) !important;background-image:none !important}' +
      (settings.panelOpacity === 0
        ? 'html body .cpt-channel-sidebar,html body .friends-sidebar,html body .slider-friends > .sidebar{box-shadow:none !important}' +
          'html body .cpt-voice-panel .mask{background:none !important}'
        : 'html body .cpt-voice-panel .mask{background:linear-gradient(transparent 0,var(--md3-panel-bg) 100%) !important}') +
      'html body .cpt-electron-title-bar{background-color:var(--md3-title-bg) !important}' +
      'html body .im-rich-text-message-input,html body .high-rich-text-wrapper,html body .rich-text-message-input,' +
      'html body .cpt-channel-post-publish-input,html body .cpt-comment-rich-text-input' +
      '{background-color:var(--md3-input-bg) !important;background-image:none !important}' +
      // 抽屉内部输入框仍跟随 drawerOpacity，避免面板 0% 时私聊/回复输入框跟着消失
      'html body .cpt-private-chat .rich-text-message-input,html body .cpt-private-chat .high-rich-text-wrapper,' +
      'html body .cpt-global-team-chat .rich-text-message-input,html body .views-reply-list .high-rich-text-wrapper,' +
      'html body .link-detail .cpt-comment-rich-text-input' +
      '{background-color:var(--md3-drawer-input-bg) !important;background-image:none !important}' +
      'html body .im-rich-text-message-input .input-div,html body .im-rich-text-message-input .textarea-wrapper,' +
      'html body .comment-rich-text-input-inner' +
      '{background:transparent !important;background-image:none !important}' +
      'html body .layout-content,html body .layout-content-wrapper,html body .layout-content-outer,' +
      'html body .cpt-im-wrapper,html body .view-room-inner-page' +
      '{background-color:transparent !important;background-image:none !important}' +
      'html body .guide-wrapper,html body .add-room-wrapper,' +
      'html body .cpt-shortcut-block-wrapper.guide-wrapper' +
      '{background:transparent !important;background-image:none !important}' +
      'html body .cpt-screen-share-wrapper,html body .cpt-screen-share-wrapper .Byte-video' +
      '{background-color:transparent !important;background-image:none !important}' +
      'html body .cpt-home-header,html body .view-miniprogram-platform-page .miniprogram-bg-wrapper .miniprogram-header,' +
      'html body .top-bar{background-color:color-mix(in srgb, ' + panelSurface() + ' ' +
      clamp(settings.headerOpacity, 0, 100) + '%, transparent) !important;background-image:none !important;' +
      (settings.headerOpacity === 0 ? 'border-color:transparent !important;' : '') +
      '}' +
      (settings.textShadow
        ? 'html body .cpt-channel-sidebar,html body .friends-sidebar,html body .slider-friends > .sidebar,' +
          'html body .cpt-message-list,html body .cpt-voice-panel,html body .top-bar' +
          '{text-shadow:var(--md3-text-shadow) !important}'
        : '')
    );
  }

  function wallpaperCss() {
    if (settings.wallpaperMode !== 'cover' || !current.roles) {
      removeVideoLayer();
      return '';
    }

    // 视频壁纸：不铺图，交给 <video> 图层；面板那层照旧输出
    if (activeWallIsVideo()) {
      paintVeil();
      return (
        'html,body{background-color:transparent !important;background-image:none !important}' +
        'html body::before{display:none !important}' +
        'html body > #app,html body > .desktop{position:relative;top:auto !important}' +
        wallpaperPanelCss()
      );
    }
    removeVideoLayer();
    if (!settings.wallpaper) return '';

    var blur = clamp(Math.round(settings.wallpaperBlur), 0, 40);
    var inset = blur > 0 ? -(blur * 2 + 8) : 0;
    var pos = {
      center: 'center center',
      top: 'center top',
      bottom: 'center bottom',
      left: 'left center',
      right: 'right center',
    }[settings.wallpaperPos] || 'center center';

    return (
      'html{background-color:var(--md3-surface,var(--fill-1)) !important;background-image:none !important}' +
      'html body{background-color:transparent !important;background-image:none !important}' +
      'html body::before{content:"";position:fixed;inset:' + inset + 'px;pointer-events:none;z-index:-1;' +
      'background-image:linear-gradient(var(--md3-veil),var(--md3-veil)),url("' + settings.wallpaper + '") !important;' +
      'background-size:cover,cover !important;background-position:' + pos + ',' + pos + ' !important;' +
      'background-repeat:no-repeat,no-repeat !important;' +
      (blur > 0 ? 'filter:blur(' + blur + 'px) !important;' : '') + '}' +
      'html body > #app,html body > .desktop{position:relative;top:auto !important}' +
      wallpaperPanelCss()
    );
  }

  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }

  function newWallId() {
    return 'w' + Date.now().toString(36).slice(-8);
  }

  function activeWallIsVideo() {
    var meta = settings.activeWallId && wallMeta(settings.activeWallId);
    return !!(settings.dynWallpaper && meta && meta.kind === 'video' && meta.src);
  }

  function wallMeta(id) {
    return (settings.wallpapers || []).filter(function (w) {
      return w.id === id;
    })[0] || null;
  }

  /** 读出某张壁纸的图数据（存 wall_<id> 键） */
  function readWallData(id) {
    var store = getKv();
    if (!store || !id) return Promise.resolve('');
    return store
      .get('wall_' + id)
      .then(function (v) {
        return typeof v === 'string' ? v : v && v.data ? v.data : '';
      })
      .catch(function () {
        return '';
      });
  }

  /**
   * 存图数据。
   * 注意：客户端这套存储只吃对象 —— 直接传字符串会被主进程的 JSON.parse 吃掉、静默丢弃
   * （实测 set('k','plain') 读回 null，set('k',{data:'…'}) 正常），所以统一包成 { data }。
   */
  function writeWallData(id, data) {
    var store = getKv();
    if (!store) return Promise.resolve();
    return store.set('wall_' + id, { data: data }).catch(function () {});
  }

  function dropWallData(id) {
    var store = getKv();
    if (!store || !store.del) return Promise.resolve();
    return store.del('wall_' + id).catch(function () {});
  }

  /** 选中某张壁纸：设成当前生效 + 用它取到的种子色 */
  /**
   * 让某张壁纸生效。
   * keepSeed=true 时只恢复图片、不动主题色 —— 启动还原用这个，
   * 否则用户手动调好的主题色会被壁纸自带的种子色顶掉。
   */
  function activateWallpaper(id, keepSeed) {
    if (!id) {
      settings.activeWallId = '';
      settings.wallpaper = '';
      removeVideoLayer();
      return Promise.resolve(false);
    }
    var meta0 = wallMeta(id);
    // 视频壁纸：不读图数据，直接把视频层挂起来
    if (settings.dynWallpaper && meta0 && meta0.kind === 'video' && meta0.src) {
      settings.activeWallId = id;
      settings.wallpaper = '';
      ensureVideoLayer(meta0.src);
      if (!keepSeed && settings.wallpaperRecolor !== false && meta0.seed) {
        setSeed(meta0.seed, '壁纸取色');
        return persist().then(function () {
          return true;
        });
      }
      apply();
      return Promise.resolve(true);
    }
    return readWallData(id).then(function (data) {
      if (!data) return false;
      settings.activeWallId = id;
      settings.wallpaper = data;
      var meta = wallMeta(id);
      // 用户关掉「切换时重新取色」后，换图不改配色
      var allowRecolor = keepSeed === undefined ? true : !keepSeed;
      if (allowRecolor && settings.wallpaperRecolor !== false && meta && meta.seed) {
        setSeed(meta.seed, '壁纸取色');
        return persist().then(function () {
          return true;
        });
      }
      apply();
      return true;
    });
  }

  /**
   * 启动时把当前壁纸读回内存。
   * 之前只在轮换流程里调 activateWallpaper，导致「固定」模式重启后图片丢失。
   */
  function restoreActiveWall() {
    var list = settings.wallpapers || [];
    if (!list.length) return Promise.resolve(false);
    var id = settings.activeWallId && wallMeta(settings.activeWallId) ? settings.activeWallId : list[0].id;
    return activateWallpaper(id, true).then(function (ok) {
      if (ok) return true;
      // 当前这张数据丢了：往后找第一张还能读出来的
      var rest = list.filter(function (w) {
        return w.id !== id;
      });
      return rest.reduce(function (chain, w) {
        return chain.then(function (done) {
          if (done) return true;
          return activateWallpaper(w.id, true);
        });
      }, Promise.resolve(false));
    });
  }

  /** 新图入库（data 已压缩），并立即启用 */
  function addWallpaper(data, seed) {
    var id = newWallId();
    return makeThumb(data).then(function (thumb) {
      var meta = {
        id: id,
        name: '壁纸 ' + ((settings.wallpapers || []).length + 1),
        seed: seed || '',
        size: data.length,
        at: Date.now(),
        thumb: thumb || '',
      };
      settings.wallpapers = (settings.wallpapers || []).concat([meta]);
      return writeWallData(id, data);
    }).then(function () {
      return persist();
    }).then(function () {
      return activateWallpaper(id);
    });
  }

  /** 老库没有缩略图的，补一次（只做一遍，结果写回元信息） */
  /** 0.2s 抓不到就再试 1.5s（有些视频开头是纯黑，压缩后也接近空） */
  function videoSeedFallbackThumb(w) {
    return videoFrameFromUrl(w.src, 1.5).then(function (frame2) {
      if (!frame2) return;
      return makeThumb(frame2).then(function (thumb2) {
        if (!thumb2) return;
        w.thumb = thumb2;
      });
    });
  }

  function backfillThumbs() {
    var list = settings.wallpapers || [];
    var todo = list.filter(function (w) {
      return !w.thumb;
    });
    if (!todo.length) return Promise.resolve(false);
    var changed = false;
    return todo.reduce(function (chain, w) {
      return chain.then(function () {
        // 视频条目没有图数据：从视频里抓一帧当缩略图
        if (w.kind === 'video' && w.src) {
          return videoFrameFromUrl(w.src, 0.2).then(function (frame) {
            if (!frame) {
              return videoSeedFallbackThumb(w).then(function () {
                if (w.thumb) changed = true;
              });
            }
            return makeThumb(frame).then(function (thumb) {
              if (!thumb) return;
              w.thumb = thumb;
              changed = true;
            });
          });
        }
        return readWallData(w.id).then(function (data) {
          if (!data) return;
          return makeThumb(data).then(function (thumb) {
            if (!thumb) return;
            w.thumb = thumb;
            changed = true;
          });
        });
      });
    }, Promise.resolve()).then(function () {
      return changed ? persist() : false;
    });
  }

  function removeWallpaper(id) {
    settings.wallpapers = (settings.wallpapers || []).filter(function (w) {
      return w.id !== id;
    });
    var nextId = '';
    if (settings.activeWallId === id) {
      var next = settings.wallpapers[0];
      settings.activeWallId = '';
      settings.wallpaper = '';
      if (next) nextId = next.id;
      else {
        removeVideoLayer();
        apply();
      }
    }
    return dropWallData(id)
      .then(function () {
        return nextId ? activateWallpaper(nextId) : null;
      })
      .then(function () {
        return persist();
      });
  }

  function removeWallpapers(ids) {
    var list = ids || [];
    var set = {};
    list.forEach(function (id) {
      set[id] = true;
    });
    settings.wallpapers = (settings.wallpapers || []).filter(function (w) {
      return !set[w.id];
    });
    var nextId = '';
    if (settings.activeWallId && set[settings.activeWallId]) {
      var next = settings.wallpapers[0];
      settings.activeWallId = '';
      settings.wallpaper = '';
      if (next) nextId = next.id;
      else {
        removeVideoLayer();
        apply();
      }
    }
    return Promise.all(list.map(dropWallData))
      .then(function () {
        return nextId ? activateWallpaper(nextId) : null;
      })
      .then(function () {
        return persist();
      });
  }

  function moveWallpaper(id, delta) {
    var list = (settings.wallpapers || []).slice();
    var idx = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) {
        idx = i;
        break;
      }
    }
    var to = idx + delta;
    if (idx < 0 || to < 0 || to >= list.length) return Promise.resolve(false);
    var tmp = list[idx];
    list[idx] = list[to];
    list[to] = tmp;
    settings.wallpapers = list;
    return persist().then(function () {
      return true;
    });
  }

  /** 轮换一到下一张：顺序按游标，随机避开当前 */
  function rotateWallpaper() {
    var list = settings.wallpapers || [];
    if (list.length < 2) return Promise.resolve(false);
    var cur = settings.activeWallId;
    var idx = 0;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === cur) {
        idx = i;
        break;
      }
    }
    var nextIdx;
    if (settings.rotateOrder === 'sequence') {
      nextIdx = (idx + 1) % list.length;
    } else {
      nextIdx = idx;
      var guard = 0;
      while (nextIdx === idx && guard++ < 20) nextIdx = Math.floor(Math.random() * list.length);
    }
    settings.rotateIndex = nextIdx;
    settings.rotateAt = todayStr();
    return activateWallpaper(list[nextIdx].id).then(function () {
      return persist();
    });
  }

  /** 启动 / 跨天时判断要不要换 */
  function maybeRotate(force) {
    if (settings.wallMode !== 'rotate') return Promise.resolve(false);
    var list = settings.wallpapers || [];
    if (list.length < 2) {
      if (list.length === 1 && !settings.activeWallId) return activateWallpaper(list[0].id);
      return Promise.resolve(false);
    }
    var need = false;
    if (force) need = true;
    else if (!settings.activeWallId) need = true;
    else if (settings.rotateWhen === 'launch') need = true;
    else if (settings.rotateWhen === 'daily' && settings.rotateAt !== todayStr()) need = true;
    if (!need) return Promise.resolve(false);
    return rotateWallpaper();
  }

  // ================================================== 左栏快捷入口

  var railEl = null;
  var railObserver = null;

  function railSvg() {
    return (
      '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
      '<path d="M12 3a9 9 0 1 0 0 18c1.1 0 2-.9 2-2 0-.5-.2-.95-.5-1.3-.3-.34-.5-.78-.5-1.2 0-1.1.9-2 2-2h1.2c2.1 0 3.8-1.7 3.8-3.8C20 6.3 16.4 3 12 3Zm-5.5 9a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm3-4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Zm3 4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3Z"/>' +
      '</svg>'
    );
  }

  function openPluginPanel() {
    try {
      if (window.BHChat && typeof window.BHChat.openPanel === 'function') {
        window.BHChat.openPanel(PLUGIN_ID);
        return;
      }
      if (window.BHChat && typeof window.BHChat.openSettings === 'function') {
        window.BHChat.openSettings('betterheyboxchat');
      }
    } catch (err) {
      console.warn('[BetterHeyboxChat] md3-skin 打开面板失败:', err);
    }
  }

  /**
   * 房间头像滚到「+」附近时渐隐：
   * 给 .cpt-room-container 加 mask 渐变（遮住像素而不是画颜色），fade 终点正好是「+」的上沿。
   * 客户端原生淡出层是「深色渐变」，在壁纸上会变成暗带，所以不用它。
   */
  function updateRailFade() {
    var rail = document.querySelector('.left-sidebar-layout');
    if (!rail) return;
    var room = rail.querySelector('.cpt-room-container');
    var plus = rail.querySelector('.add-room-wrapper');
    if (!room || !plus) return;
    var r = room.getBoundingClientRect();
    var p = plus.getBoundingClientRect();
    var cut = Math.round(p.top - r.top);
    if (cut <= 8 || cut > r.height) {
      if (room.style) {
        room.style.maskImage = '';
        room.style.webkitMaskImage = '';
      }
      return;
    }
    var start = Math.max(0, cut - 46);
    var g = 'linear-gradient(to bottom, #000 ' + start + 'px, transparent ' + cut + 'px, transparent 100%)';
    if (room.style) {
      room.style.maskImage = g;
      room.style.webkitMaskImage = g;
    }
  }

  function findRailHost() {
    var rail = document.querySelector('.left-sidebar-layout');
    if (!rail) return null;
    var gear = rail.querySelector('.icon-set');
    // 关键：插到「齿轮的父容器」里，和齿轮同一组 flex，
    // 否则全屏/窗口高度变化时会被挤出底部那一组，看起来飘在半空
    var container = (gear && gear.parentElement) || rail;
    // 齿轮可能和「+」挤在同一行（横向 flex），直接插进去会变成并排。
    // 往上爬到「纵向容器」的那一层，把按钮放在这一行的上方。
    var anchor = gear || null;
    var node = gear;
    while (node && node.parentElement && node.parentElement !== rail) {
      var cs = window.getComputedStyle ? window.getComputedStyle(node.parentElement) : null;
      if (cs && String(cs.display).indexOf('flex') >= 0 && String(cs.flexDirection).indexOf('column') >= 0) break;
      node = node.parentElement;
    }
    if (node && node !== gear) {
      container = node.parentElement || container;
      anchor = node;
    }
    return { rail: rail, container: container, before: anchor };
  }

  function mountRailEntry() {
    bindRailFade();
    if (!settings.enabled || !settings.railEntry) return;
    var host = findRailHost();
    if (!host) return;
    if (railEl && railEl.parentNode === host.container) return;
    if (!railEl) {
      railEl = document.createElement('div');
      railEl.className = 'bhchat-md3-rail';
      railEl.title = 'MD3 皮肤设置';
      railEl.innerHTML = railSvg();
      railEl.addEventListener('click', openPluginPanel);
    }
    updateRailFade();
    if (host.before && host.before.parentNode === host.container) {
      host.container.insertBefore(railEl, host.before);
    } else {
      host.container.appendChild(railEl);
    }
    watchRailHost();
  }

  function unmountRailEntry() {
    if (railEl && railEl.parentNode) railEl.parentNode.removeChild(railEl);
    if (railObserver) {
      railObserver.disconnect();
      railObserver = null;
    }
  }

  /** 客户端重渲染会把我们插的节点冲掉，发现丢了就补回去 */
  function watchRailHost() {
    if (railObserver || typeof MutationObserver === 'undefined') return;
    var host = findRailHost();
    if (!host) return;
    railObserver = new MutationObserver(function () {
      if (!settings.enabled || !settings.railEntry) return;
      var h = findRailHost();
      if (!h) return;
      updateRailFade();
      if (!railEl || railEl.parentNode !== h.container) {
        clearTimeout(watchRailHost._t);
        watchRailHost._t = setTimeout(mountRailEntry, 120);
      }
    });
    railObserver.observe(host.container, { childList: true });
  }

  function syncRailEntry() {
    if (settings.enabled && settings.railEntry) mountRailEntry();
    else unmountRailEntry();
  }

  // ================================================== Steam / Wallpaper Engine 路径探测

  /** 设置项索引：主页搜索用，关键字 → 所属二级页 */
  var SEARCH_INDEX = [
    { t: '主题色 配色 预设 自定义颜色 seed', page: 'color', name: '主题色' },
    { t: '色调 彩度 柔和 鲜明 中性 variant', page: 'color', name: '色调' },
    { t: '取色强度 强调色饱和度 背景饱和度 背景明亮', page: 'color', name: '取色强度' },
    { t: '取色偏好 主色调 点缀色', page: 'color', name: '取色偏好' },
    { t: '配色方式 贴近原图 material you', page: 'color', name: '配色方式' },
    { t: '主题锁定 强制深色 强制浅色 lock', page: 'color', name: '主题锁定' },
    { t: '壁纸库 缩略图 添加图片 选择文件 画质 批量 排序', page: 'wall', name: '壁纸库' },
    { t: 'wallpaper engine 导入 扫描 动态壁纸 视频 we 失焦 暂停 游戏', page: 'wall', name: 'Wallpaper Engine 导入' },
    { t: '用途 作背景 仅取色 cover color', page: 'wall', name: '用途' },
    { t: '轮换 随机 顺序 每日 每次打开 rotate', page: 'wall', name: '轮换' },
    { t: '遮罩强度 壁纸模糊 透明度', page: 'wall', name: '透明度与虚化' },
    { t: '接管画布 canvas 背景', page: 'look', name: '接管画布' },
    { t: '面板不透明度 侧栏 输入区 侧边抽屉 搜索 私聊 详情 房间名顶栏 屏幕共享底板 共享操作条 毛玻璃 阴影 预设 磨砂 文字阴影 可读性', page: 'look', name: '面板透明度' },
    { t: '房间卡片 极简 完整 卡片', page: 'look', name: '房间卡片' },
    { t: '观感 中性紧凑 telegram md3 标准', page: 'look', name: '观感' },
    { t: '左栏选中框 圆环 方形环 仅底色 rail', page: 'look', name: '左栏选中框' },
    { t: '字体 google sans 苹方 思源黑体 鸿蒙 misans inter 霞鹜文楷 宋体 圆体 等宽 自定义 导入 ttf otf woff2 font', page: 'look', name: '字体' },
    { t: '图标 替换 实心 线框 颜色 尺寸 字形 槽位 作用域 预设 双色 微软 萌趣 像素 phosphor fluent lucide mingcute pixel', page: 'icon', name: '图标' },
    { t: '控件 按钮 列表 输入 弹窗 过渡 波纹 ripple', page: 'widget', name: '控件与动效' },
    { t: '左栏快捷入口 调色盘 rail entry', page: 'widget', name: '左栏快捷入口' },
    { t: '恢复默认 重置 reset', page: 'widget', name: '恢复默认设置' },
  ];

  var STEAM_DRIVES = ['C', 'D', 'E', 'F', 'G', 'H'];

  function steamAppsCandidates() {
    var list = [];
    STEAM_DRIVES.forEach(function (d) {
      ['\\Steam\\steamapps', '\\SteamLibrary\\steamapps',
        '\\Program Files (x86)\\Steam\\steamapps', '\\Program Files\\Steam\\steamapps'].forEach(function (tail) {
        list.push(d + ':' + tail);
      });
    });
    return list;
  }

  /** 从 libraryfolders.vdf 里抠出所有库路径 */
  function parseLibraryFolders(text) {
    var out = [];
    var re = /"path"\s+"([^"]+)"/g;
    var m;
    while ((m = re.exec(String(text || '')))) {
      out.push(m[1].replace(/\\\\/g, '\\'));
    }
    return out;
  }

  function readTextViaApi(path) {
    return apiCall('readFile', path).then(function (bytes) {
      if (!bytes) return '';
      var arr = bytes.data ? bytes.data : Object.keys(bytes).map(function (k) {
        return bytes[k];
      });
      try {
        return new TextDecoder('utf-8').decode(new Uint8Array(arr));
      } catch (err) {
        return '';
      }
    });
  }

  /** 判断某个目录下是否有 431960（用 getFolderFiles 探活，返回 null 表示不存在） */
  function hasEngineDir(contentRoot) {
    return apiCall('getFolderFiles', contentRoot).then(function (list) {
      return Array.isArray(list);
    });
  }

  /**
   * 自动查找 Wallpaper Engine 的工坊目录。
   * 先看常见 Steam 安装路径，再按 libraryfolders.vdf 里的额外库路径逐个试。
   */
  function detectWeRoot() {
    var tried = {};
    var found = '';
    var candidates = steamAppsCandidates();

    var tryOne = function (contentRoot) {
      if (found || !contentRoot || tried[contentRoot]) return Promise.resolve(false);
      tried[contentRoot] = true;
      return hasEngineDir(contentRoot).then(function (ok) {
        if (ok && !found) found = contentRoot;
        return ok;
      });
    };

    var expanded = [];
    return candidates.reduce(function (chain, appsDir) {
      return chain.then(function () {
        return readTextViaApi(appsDir + '\\libraryfolders.vdf').then(function (text) {
          if (!text) return;
          parseLibraryFolders(text).forEach(function (lib) {
            var p = lib.replace(/[\\/]+$/, '') + '\\steamapps\\workshop\\content\\431960';
            if (expanded.indexOf(p) < 0) expanded.push(p);
          });
        });
      });
    }, Promise.resolve()).then(function () {
      var direct = candidates.map(function (d) {
        return d + '\\workshop\\content\\431960';
      });
      var all = direct.concat(expanded);
      return all.reduce(function (chain, p) {
        return chain.then(function () {
          return tryOne(p);
        });
      }, Promise.resolve());
    }).then(function () {
      return found;
    });
  }

  // ================================================== Wallpaper Engine 导入

  function readFileAsText(file) {
    return new Promise(function (resolve) {
      var reader = new FileReader();
      reader._file = file;
      reader.onload = function () {
        resolve(String(reader.result || ''));
      };
      reader.onerror = function () {
        resolve('');
      };
      reader.readAsText(file);
    });
  }

  function readFileAsDataUrl(file) {
    return new Promise(function (resolve) {
      var reader = new FileReader();
      reader._file = file;
      reader.onload = function () {
        resolve(String(reader.result || ''));
      };
      reader.onerror = function () {
        resolve('');
      };
      reader.readAsDataURL(file);
    });
  }

  /**
   * 视频取色：单帧不可靠（很多视频开头是黑场/淡入）。
   * 抓 10% / 40% / 75% 三帧各取一次色，优先挑「亮度适中且彩度最高」的。
   */
  function videoSeedFromUrl(url) {
    if (!url) return Promise.resolve('');
    return new Promise(function (resolve) {
      var video = document.createElement('video');
      var done = false;
      var points = [];
      var idx = 0;
      var results = [];
      var finish = function () {
        if (done) return;
        done = true;
        try {
          if (video.pause) video.pause();
          if (video.removeAttribute) video.removeAttribute('src');
          video.src = '';
          if (video.load) video.load();
        } catch (err) {
          /* 忽略 */
        }
        var best = '';
        var bestScore = -1;
        results.forEach(function (seed) {
          if (!seed) return;
          var lch = labToLch(rgbToLab(parseHex(seed)));
          if (!lch || lch.L < 12 || lch.L > 92) return;
          // 亮度适中优先，其次彩度
          var lScore = 1 - Math.abs(lch.L - 55) / 60;
          var score = lch.C * Math.max(0.2, lScore);
          if (score > bestScore) {
            bestScore = score;
            best = seed;
          }
        });
        resolve(best);
      };
      var shoot = function () {
        try {
          var canvas = document.createElement('canvas');
          canvas.width = video.videoWidth || 1280;
          canvas.height = video.videoHeight || 720;
          canvas.getContext('2d').drawImage(video, 0, 0);
          var frameUrl = canvas.toDataURL('image/jpeg', 0.85);
          Promise.resolve(extractSeedFromImage(frameUrl))
            .catch(function () {
              return '';
            })
            .then(function (seed) {
              results.push(seed);
              idx++;
              if (idx >= points.length) finish();
              else {
                try {
                  video.currentTime = points[idx];
                } catch (err) {
                  finish();
                }
              }
            });
        } catch (err) {
          finish();
        }
      };
      video.muted = true;
      video.preload = 'auto';
      video.src = url;
      video.onerror = finish;
      video.onloadeddata = function () {
        var dur = video.duration || 0;
        points = dur > 0.5 ? [dur * 0.1, dur * 0.4, dur * 0.75] : [0];
        try {
          video.currentTime = points[0];
        } catch (err) {
          finish();
        }
      };
      video.onseeked = shoot;
      setTimeout(function () {
        finish();
      }, 12000);
    });
  }

  /** 从视频 URL 抓一帧（file:// 也能用，画布未污染） */
  function videoFrameFromUrl(url, at) {
    return new Promise(function (resolve) {
      if (!url || typeof document === 'undefined') {
        resolve('');
        return;
      }
      var video = document.createElement('video');
      var done = false;
      var finish = function (out) {
        if (done) return;
        done = true;
        try {
          if (video.pause) video.pause();
          if (video.removeAttribute) video.removeAttribute('src');
          video.src = '';
          if (video.load) video.load();
        } catch (err) {
          /* 忽略 */
        }
        resolve(out || '');
      };
      video.muted = true;
      video.preload = 'auto';
      video.src = url;
      video.onerror = function () {
        finish('');
      };
      video.onloadeddata = function () {
        try {
          video.currentTime = Math.min(at || 0.2, Math.max(0.05, (video.duration || 1) / 3));
        } catch (err) {
          finish('');
        }
      };
      video.onseeked = function () {
        try {
          var canvas = document.createElement('canvas');
          canvas.width = video.videoWidth || 1280;
          canvas.height = video.videoHeight || 720;
          canvas.getContext('2d').drawImage(video, 0, 0);
          finish(canvas.toDataURL('image/jpeg', 0.9));
        } catch (err) {
          finish('');
        }
      };
      setTimeout(function () {
        finish('');
      }, 8000);
    });
  }

  /** 视频壁纸没有 preview 时，抓一帧当静态图 */
  function videoFrameDataUrl(file, at) {
    return new Promise(function (resolve) {
      if (typeof URL === 'undefined' || !URL.createObjectURL) {
        resolve('');
        return;
      }
      var url = URL.createObjectURL(file);
      var video = document.createElement('video');
      var done = false;
      var finish = function (out) {
        if (done) return;
        done = true;
        try {
          if (video.pause) video.pause();
          if (video.removeAttribute) video.removeAttribute('src');
          video.src = '';
          if (video.load) video.load();
        } catch (err) {
          /* 忽略 */
        }
        try {
          URL.revokeObjectURL(url);
        } catch (err) {
          /* 忽略 */
        }
        resolve(out || '');
      };
      video.muted = true;
      video.preload = 'auto';
      video.src = url;
      video.onerror = function () {
        finish('');
      };
      video.onloadeddata = function () {
        try {
          video.currentTime = Math.min(at || 0.3, (video.duration || 1) / 2);
        } catch (err) {
          finish('');
        }
      };
      video.onseeked = function () {
        try {
          var canvas = document.createElement('canvas');
          canvas.width = video.videoWidth || 1280;
          canvas.height = video.videoHeight || 720;
          canvas.getContext('2d').drawImage(video, 0, 0);
          finish(canvas.toDataURL('image/jpeg', 0.9));
        } catch (err) {
          finish('');
        }
      };
      setTimeout(function () {
        finish('');
      }, 8000);
    });
  }

  function apiCall(name) {
    var args = Array.prototype.slice.call(arguments, 1);
    try {
      var e = window.electronAPI;
      if (!e || typeof e[name] !== 'function') return Promise.resolve(null);
      return Promise.resolve(e[name].apply(e, args)).catch(function () {
        return null;
      });
    } catch (err) {
      return Promise.resolve(null);
    }
  }

  function bytesToDataUrl(bytes, mime) {
    if (!bytes) return '';
    var arr = bytes.data ? bytes.data : Object.keys(bytes).map(function (k) {
      return bytes[k];
    });
    if (!arr || !arr.length) return '';
    var u8 = new Uint8Array(arr);
    var bin = '';
    var chunk = 0x8000;
    for (var i = 0; i < u8.length; i += chunk) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    }
    try {
      return 'data:' + (mime || 'image/jpeg') + ';base64,' + btoa(bin);
    } catch (err) {
      return '';
    }
  }

  /**
   * 扫描 Wallpaper Engine 壁纸库（按路径，不需要用户选目录）。
   * 返回 [{id,name,type,dir,previewPath,videoPath}]，web 类直接跳过（跑不起来）。
   */
  /** 极简 VDF（Valve KeyValues）解析：够读 appworkshop_*.acf 就行 */
  function parseVdf(text) {
    var i = 0;
    var n = text.length;
    function skipWs() {
      while (i < n && /\s/.test(text.charAt(i))) i++;
    }
    function readStr() {
      i++; // 跳过开头的引号
      var s = '';
      while (i < n && text.charAt(i) !== '"') s += text.charAt(i++);
      i++; // 跳过结尾引号
      return s;
    }
    function parseObj() {
      var obj = {};
      while (i < n) {
        skipWs();
        var ch = text.charAt(i);
        if (ch === '}') {
          i++;
          return obj;
        }
        if (ch !== '"') {
          i++;
          continue;
        }
        var key = readStr();
        skipWs();
        if (text.charAt(i) === '{') {
          i++;
          obj[key] = parseObj();
        } else if (text.charAt(i) === '"') {
          obj[key] = readStr();
        }
      }
      return obj;
    }
    var root = parseObj();
    return root;
  }

  /** 读订阅清单：返回已安装的工坊 id 集合（读不到返回 null，表示不过滤） */
  function readInstalledIds(root) {
    if (!root) return Promise.resolve(null);
    var acf = String(root).replace(/[\\/]+$/, '').replace(/[\\/]content[\\/][^\\/]+$/i, '') +
      '\\appworkshop_431960.acf';
    return apiCall('readFile', acf).then(function (bytes) {
      if (!bytes) return null;
      var arr = bytes.data ? bytes.data : Object.keys(bytes).map(function (k) {
        return bytes[k];
      });
      var text = '';
      try {
        text = new TextDecoder('utf-8').decode(new Uint8Array(arr));
      } catch (err) {
        text = '';
      }
      if (!text) return null;
      var vdf = {};
      try {
        vdf = parseVdf(text) || {};
      } catch (err) {
        vdf = {};
      }
      var app = vdf.AppWorkshop || vdf['AppWorkshop'] || {};
      var inst = app.WorkshopItemsInstalled || {};
      var ids = Object.keys(inst).filter(function (k) {
        return /^\d+$/.test(k);
      });
      return ids.length ? ids : null;
    });
  }

  function scanEngineByPath(root) {
    if (!root) return Promise.resolve([]);
    var installed = null;
    return readInstalledIds(root).then(function (ids) {
      installed = ids;
      return apiCall('getFolderFiles', root);
    }).then(function (list) {
      if (!Array.isArray(list) || !list.length) return [];
      var groups = {};
      list.forEach(function (it) {
        var name = it && it.entry && it.entry.name;
        var parent = it && it.entry && it.entry.parentPath;
        if (!name || !parent) return;
        if (!groups[parent]) groups[parent] = [];
        groups[parent].push(name);
      });
      var dirs = Object.keys(groups).filter(function (dir) {
        return groups[dir].indexOf('project.json') >= 0;
      });
      var out = [];
      return dirs.reduce(function (chain, dir) {
        return chain.then(function () {
          var id = dir.split(/[\\/]/).pop();
          return apiCall('readFile', dir + '\\project.json').then(function (bytes) {
            var text = '';
            if (bytes) {
              var arr = bytes.data ? bytes.data : Object.keys(bytes).map(function (k) {
                return bytes[k];
              });
              try {
                text = new TextDecoder('utf-8').decode(new Uint8Array(arr));
              } catch (err) {
                text = '';
              }
            }
            var meta = {};
            try {
              meta = JSON.parse(String(text).replace(/^\uFEFF/, '')) || {};
            } catch (err) {
              meta = {};
            }
            var type = String(meta.type || 'unknown');
            // 网页（web）与场景（scene）都跑不起来，直接跳过
            if (type === 'web' || type === 'scene') return;
            var files = groups[dir];
            var preview = files.filter(function (n) {
              return /^preview\.(jpg|jpeg|png|gif|webp)$/i.test(n);
            })[0];
            var video = files.filter(function (n) {
              return /\.(mp4|webm|mov|mkv)$/i.test(n);
            })[0];
            if (!video) return; // 只收视频类
            if (!preview && !video) return;
            out.push({
              id: id,
              name: String(meta.title || id).slice(0, 40),
              type: type,
              dir: dir,
              previewPath: preview ? dir + '\\' + preview : '',
              videoPath: video ? dir + '\\' + video : '',
            });
          });
        });
      }, Promise.resolve()).then(function () {
        var filtered = installed
          ? out.filter(function (it) {
              return installed.indexOf(it.id) >= 0;
            })
          : out;
        filtered.sort(function (a, b) {
          return a.name.localeCompare(b.name, 'zh');
        });
        filtered.dropped = installed ? out.length - filtered.length : 0;
        filtered.filtered = !!installed;
        return filtered;
      });
    });
  }

  // ================================================== 动态壁纸（视频图层）

  var videoEl = null;
  var veilEl = null;

  /** 绝对路径 → file:// URL（也接受已经是 file:// 的输入） */
  function absToFileUrl(pathIn) {
    var p = String(pathIn || '').trim();
    if (!p) return '';
    if (/^file:\/\//i.test(p)) return p;
    var norm = p.replace(/\\/g, '/');
    if (!/^\//.test(norm)) norm = '/' + norm;
    return 'file://' + encodeURI(norm).replace(/#/g, '%23');
  }

  var pageHidden = false;
  var winBlurred = false;
  var brokenVideos = {};

  function fileUrlToParts(src) {
    var s = String(src || '');
    if (!/^file:\/\//i.test(s)) return null;
    var p = s.replace(/^file:\/+/i, '');
    try {
      p = decodeURIComponent(p);
    } catch (err) {
      /* 忽略 */
    }
    p = p.replace(/\//g, '\\');
    var idx = p.lastIndexOf('\\');
    if (idx <= 0) return null;
    return { dir: p.slice(0, idx), name: p.slice(idx + 1) };
  }

  function syncVideoPlayback() {
    if (!videoEl) return;
    try {
      if (pageHidden || (settings.pauseOnBlur && winBlurred)) videoEl.pause();
      else if (videoEl.src) {
        var p = videoEl.play && videoEl.play();
        if (p && p.catch) p.catch(function () {});
      }
    } catch (err) {
      /* 忽略 */
    }
  }

  /** 黑盒语音最小化/切走时停掉视频解码（WE 也是这么做的），回来再恢复 */
  function bindRailFade() {
    if (bindRailFade._bound || typeof window === 'undefined') return;
    bindRailFade._bound = true;
    var raf = false;
    var schedule = function () {
      if (raf || !settings.enabled || pageHidden) return;
      raf = true;
      var run = function () {
        raf = false;
        if (settings.enabled && !pageHidden) updateRailFade();
      };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
      else setTimeout(run, 16);
    };
    window.addEventListener('resize', schedule);
    // 列表是 .shortcuts 在滚，用 capture 捕到，只响应左栏内滚动并节流
    document.addEventListener('scroll', function (e) {
      if (!settings.enabled || pageHidden) return;
      var t = e && e.target;
      if (t && t !== document && t.closest && !t.closest('.left-sidebar-layout')) return;
      schedule();
    }, true);
    setInterval(function () {
      if (settings.enabled && !pageHidden) updateRailFade();
    }, 2000); // 兜底：布局变化（切换房间/折叠）时也能跟上
  }

  function bindVisibility() {
    if (bindVisibility._bound || typeof document === 'undefined') return;
    bindVisibility._bound = true;
    document.addEventListener('visibilitychange', function () {
      pageHidden = !!document.hidden;
      try {
        if (document.body && document.body.classList) {
          // 最小化时关掉毛玻璃，回来再恢复
          if (pageHidden) document.body.classList.add('bhchat-md3-hidden');
          else document.body.classList.remove('bhchat-md3-hidden');
        }
      } catch (err) {
        /* 忽略 */
      }
      syncVideoPlayback();
    });
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('blur', function () {
        winBlurred = true;
        syncVideoPlayback();
      });
      window.addEventListener('focus', function () {
        winBlurred = false;
        syncVideoPlayback();
      });
    }
  }

  function ensureVideoLayer(url) {
    bindVisibility();
    if (!url) return;
    if (!videoEl) {
      videoEl = document.createElement('video');
      videoEl.id = 'bhchat-md3-bgvideo';
      videoEl.className = 'bhchat-md3-bgvideo';
      videoEl.muted = true;
      videoEl.loop = true;
      videoEl.autoplay = true;
      videoEl.setAttribute('playsinline', '');
      videoEl.onerror = function () {
        if (settings.activeWallId) {
          brokenVideos[settings.activeWallId] = true;
          if (panelRefresh) panelRefresh();
        }
      };
      var anchor = document.body.firstChild || null;
      if (document.body.insertBefore) document.body.insertBefore(videoEl, anchor);
      else document.body.appendChild(videoEl);
    }
    if (settings.activeWallId) delete brokenVideos[settings.activeWallId];
    var curSrc = videoEl.getAttribute ? videoEl.getAttribute('src') : videoEl.src;
    if (curSrc !== url) {
      if (videoEl.setAttribute) videoEl.setAttribute('src', url);
      else videoEl.src = url;
      if (videoEl.load) videoEl.load();
    }
    if (typeof document !== 'undefined' && document.hidden) pageHidden = true;
    syncVideoPlayback();
    if (!veilEl) {
      veilEl = document.createElement('div');
      veilEl.id = 'bhchat-md3-bgveil';
      veilEl.className = 'bhchat-md3-bgveil';
      if (document.body.insertBefore) {
        document.body.insertBefore(veilEl, videoEl ? videoEl.nextSibling : document.body.firstChild);
      } else {
        document.body.appendChild(veilEl);
      }
    }
  }

  function removeVideoLayer() {
    if (videoEl) {
      try {
        videoEl.pause();
      } catch (err) {
        /* 忽略 */
      }
      if (videoEl.parentNode) videoEl.parentNode.removeChild(videoEl);
      videoEl = null;
    }
    if (veilEl && veilEl.parentNode) veilEl.parentNode.removeChild(veilEl);
    veilEl = null;
  }

  /** 视频模式下遮罩交给独立图层，body::before 不再画图 */
  function paintVeil() {
    if (!veilEl || !current.roles) return;
    var light = settings.themeLock === 'light';
    var r = light ? current.roles.light : current.roles.dark;
    veilEl.style.background = 'var(--md3-veil, ' + withAlpha(r.surface, clamp(settings.wallpaperOpacity, 0, 1)) + ')';
  }

  // ================================================== 存储

  function normConf(src) {
    var out = cloneDefaults();
    if (!src || typeof src !== 'object') return out;

    ['enabled', 'canvas', 'ripple', 'shellTop', 'shellRail', 'killSidebarDecor', 'killIconBox', 'pauseOnBlur', 'textShadow'].forEach(function (k) {
      if (typeof src[k] === 'boolean') out[k] = src[k];
    });
    if (parseHex(src.seed)) out.seed = String(src.seed).toLowerCase();
    if (VARIANTS[src.variant]) out.variant = src.variant;
    if (src.seedMode === 'md3' || src.seedMode === 'literal') out.seedMode = src.seedMode;
    if (src.seedPick === 'dominant' || src.seedPick === 'vivid') out.seedPick = src.seedPick;
    if (src.look === 'md3' || src.look === 'telegram') out.look = src.look;
    if (['ring', 'square', 'tint'].indexOf(src.railSelect) >= 0) out.railSelect = src.railSelect;
    if (typeof src.railEntry === 'boolean') out.railEntry = src.railEntry;
    if (src.fontPreset === 'custom' || findFontPreset(src.fontPreset)) out.fontPreset = src.fontPreset;
    if (typeof src.customFont === 'string') out.customFont = sanitizeFontName(src.customFont);
    if (typeof src.customFontUrl === 'string') out.customFontUrl = sanitizeFontUrl(src.customFontUrl);
    if (typeof src.customFontName === 'string') out.customFontName = String(src.customFontName).trim().slice(0, 80);
    if (['off', 'dark', 'light'].indexOf(src.themeLock) >= 0) out.themeLock = src.themeLock;
    if (typeof src.iconReplace === 'boolean') out.iconReplace = src.iconReplace;
    if (ICON_SETS[src.iconFamily]) out.iconFamily = src.iconFamily;
    else if (['outlined', 'rounded', 'sharp'].indexOf(src.iconFamily) >= 0) out.iconFamily = 'material';
    var iw = Number(src.iconWeight);
    if (iw === 300 || iw === 400 || iw === 600) out.iconWeight = iw;
    if (['plain', 'tonal', 'gradient'].indexOf(src.iconTreatment) >= 0) out.iconTreatment = src.iconTreatment;
    if (src.iconPreset === 'custom' || findIconPreset(src.iconPreset)) {
      out.iconPreset = src.iconPreset;
    } else if (['classic', 'soft', 'roundline', 'thin', 'sharp', 'sharpline', 'bold'].indexOf(src.iconPreset) >= 0) {
      out.iconPreset = src.style === 'outlined' ? 'custom' : 'material';
    }
    if (!src.iconPreset && src.style === 'outlined') out.iconPreset = 'custom';
    if (src.style === 'filled' || src.style === 'outlined') out.style = src.style;
    if (src.scope === 'button' || src.scope === 'all') out.scope = src.scope;
    if (['brand', 'text', 'custom'].indexOf(src.colorMode) >= 0) out.colorMode = src.colorMode;
    if (parseHex(src.customColor)) out.customColor = String(src.customColor).toLowerCase();
    if (typeof src.wallpaper === 'string' && /^data:image\//.test(src.wallpaper)) out.wallpaper = src.wallpaper;
    if (['off', 'color', 'cover'].indexOf(src.wallpaperMode) >= 0) out.wallpaperMode = src.wallpaperMode;
    // 壁纸库：只保留元信息，图数据在 wall_<id> 键
    if (Array.isArray(src.wallpapers)) {
      out.wallpapers = src.wallpapers
        .filter(function (w) {
          return w && typeof w.id === 'string' && /^[a-z0-9]{1,16}$/.test(w.id);
        })
        .slice(0, 12)
        .map(function (w) {
          return {
            id: w.id,
            name: String(w.name || '壁纸').slice(0, 40),
            seed: parseHex(w.seed) ? String(w.seed).toLowerCase() : '',
            size: Math.max(0, Math.round(Number(w.size) || 0)),
            at: Number(w.at) || 0,
            thumb: typeof w.thumb === 'string' && /^data:image\//.test(w.thumb) && w.thumb.length < 40000 ? w.thumb : '',
            kind: w.kind === 'video' ? 'video' : 'image',
            src: typeof w.src === 'string' ? w.src.slice(0, 400) : '',
          };
        });
    }
    if (typeof src.activeWallId === 'string') out.activeWallId = src.activeWallId;
    if (src.wallMode === 'fixed' || src.wallMode === 'rotate') out.wallMode = src.wallMode;
    if (src.rotateOrder === 'random' || src.rotateOrder === 'sequence') out.rotateOrder = src.rotateOrder;
    if (src.rotateWhen === 'launch' || src.rotateWhen === 'daily') out.rotateWhen = src.rotateWhen;
    if (typeof src.rotateIndex === 'number') out.rotateIndex = Math.max(0, Math.round(src.rotateIndex));
    if (typeof src.rotateAt === 'string') out.rotateAt = src.rotateAt.slice(0, 10);
    ['wallpaperOpacity', 'accentBoost', 'bgChroma', 'bgBright'].forEach(function (k) {
      if (typeof src[k] === 'number' && isFinite(src[k])) out[k] = src[k];
    });
    // 注意：这里不能按「等于上限」来纠正旧数据 —— 用户正常拉到上限也会被误判
    out.wallpaperOpacity = clamp(out.wallpaperOpacity, 0, 1);
    if (typeof src.wallpaperBlur === 'number' && isFinite(src.wallpaperBlur)) out.wallpaperBlur = src.wallpaperBlur;
    out.wallpaperBlur = clamp(Math.round(out.wallpaperBlur), 0, 40);
    if (typeof src.dynWallpaper === 'boolean') out.dynWallpaper = src.dynWallpaper;
    if (typeof src.weRoot === 'string' && src.weRoot.length < 260) out.weRoot = src.weRoot;
    if (['center', 'top', 'bottom', 'left', 'right'].indexOf(src.wallpaperPos) >= 0) {
      out.wallpaperPos = src.wallpaperPos;
    }
    if (typeof src.wallpaperRecolor === 'boolean') out.wallpaperRecolor = src.wallpaperRecolor;
    if (typeof src.panelBlur === 'number' && isFinite(src.panelBlur)) out.panelBlur = src.panelBlur;
    out.panelBlur = clamp(Math.round(out.panelBlur), 0, 30);
    out.accentBoost = clamp(out.accentBoost, 0.5, 2);
    out.bgChroma = clamp(out.bgChroma, 0, 2);
    out.bgBright = clamp(out.bgBright, 0.7, 1.3);
    if (typeof src.panelOpacity === 'number' && isFinite(src.panelOpacity)) out.panelOpacity = src.panelOpacity;
    out.panelOpacity = clamp(Math.round(out.panelOpacity), 0, 100);
    if (src.roomCard === 'full' || src.roomCard === 'compact') out.roomCard = src.roomCard;
    if (QUALITY[src.wallpaperQuality]) out.wallpaperQuality = src.wallpaperQuality;
    ['headerOpacity', 'drawerOpacity', 'shareOpacity', 'shareBarOpacity'].forEach(function (k) {
      if (typeof src[k] === 'number' && isFinite(src[k])) out[k] = clamp(Math.round(src[k]), 0, 100);
    });
    if (typeof src.blockSize === 'number') out.blockSize = clamp(Math.round(src.blockSize), 30, 100);
    if (typeof src.glyphPx === 'number') out.glyphPx = clamp(Math.round(src.glyphPx), 12, 32);

    if (src.comp && typeof src.comp === 'object') {
      Object.keys(out.comp).forEach(function (k) {
        if (typeof src.comp[k] === 'boolean') out.comp[k] = src.comp[k];
      });
    }
    if (src.slots && typeof src.slots === 'object') {
      if (src.slots.voiceMuteSvg === false) {
        if (typeof src.slots.voiceMicMute2 !== 'boolean') out.slots.voiceMicMute2 = false;
        if (typeof src.slots.voiceSpkMute2 !== 'boolean') out.slots.voiceSpkMute2 = false;
      }
      SLOTS.forEach(function (slot) {
        if (typeof src.slots[slot.id] === 'boolean') out.slots[slot.id] = src.slots[slot.id];
      });
    }
    return out;
  }

  function getKv() {
    if (kv) return kv;
    if (!window.BHChat || !window.BHChat.storage || !window.BHChat.storage.ns) return null;
    kv = window.BHChat.storage.ns(PLUGIN_ID);
    return kv;
  }

  function loadConf() {
    var store = getKv();
    if (!store) return Promise.resolve(settings);
    return store
      .get(CONF_KEY)
      .then(function (saved) {
        var raw = saved && typeof saved === 'object' ? saved : {};
        settings = normConf(raw);
        // 旧版只有一张图：搬进壁纸库
        var legacy = raw.wallpaper;
        if (typeof legacy === 'string' && /^data:image\//.test(legacy) && !(settings.wallpapers || []).length) {
          var id = newWallId();
          settings.wallpapers = [{ id: id, name: '壁纸 1', seed: settings.seed, size: legacy.length, at: Date.now() }];
          settings.activeWallId = id;
          settings.wallpaper = legacy;
          return writeWallData(id, legacy).then(function () {
            return persist();
          }).then(function () {
            return settings;
          });
        }
        // 轮换与恢复交由 activate() 在 refresh() 建立调色板之后执行一次，避免启动时重复轮换
        return settings;
      })
      .catch(function () {
        return settings;
      });
  }

  function persist() {
    var store = getKv();
    if (!store) return Promise.resolve();
    // 图数据单独存 wall_<id>，配置里只放元信息，避免每次写配置都拖着几 MB
    var slim = {};
    Object.keys(settings).forEach(function (k) {
      if (k !== 'wallpaper') slim[k] = settings[k];
    });
    return store.set(CONF_KEY, slim).catch(function () {});
  }

  // ================================================== 应用

  function ensureStyleEl() {
    if (styleEl && styleEl.parentNode) return styleEl;
    var existing = null;
    try {
      existing = document.getElementById(STYLE_ID);
    } catch (err) {
      existing = null;
    }
    if (existing) {
      styleEl = existing;
      return styleEl;
    }
    if (window.BHChat && typeof window.BHChat.injectCSS === 'function') styleEl = window.BHChat.injectCSS('');
    if (!styleEl) {
      styleEl = document.createElement('style');
      document.head.appendChild(styleEl);
    }
    styleEl.id = STYLE_ID;
    return styleEl;
  }

  /** 图标部分：把启用的槽位拼成 CSS */
  function iconCss() {
    if (!settings.enabled || !settings.iconReplace) return '';
    return voiceBoxCss() + activeSlots().map(cssFor).join('');
  }

  function paletteCss() {
    if (!current.roles) return '';
    var t = tokensFromRoles(current.roles);
    var ALL_SEL =
      'html,html body,html body[theme=light],' +
      'html body .theme-reset,html body .theme-reset[theme=dark],' +
      'html body .theme-reset[theme=light]';
    var darkSel, lightSel;
    if (settings.themeLock === 'dark') {
      darkSel = ALL_SEL;
      lightSel = '';
    } else if (settings.themeLock === 'light') {
      darkSel = ALL_SEL;
      lightSel = '';
      t = { dark: t.light, light: t.light };
    } else {
      darkSel = 'html,html body,html body .theme-reset,html body .theme-reset[theme=dark]';
      lightSel = 'html body[theme=light],html body .theme-reset[theme=light]';
    }
    return (
      darkSel + '{' + decls(t.dark, true) + '}' +
      (lightSel ? lightSel + '{' + decls(t.light, true) + '}' : '')
    );
  }

  function buildCSS() {
    if (!settings.enabled) return '';
    return (
      paletteCss() +
      'html body .cpt-msg-text-wrapper{background-color:var(--fill-chat-bubble)}' +
      'html body .layout-bg-wrapper{transition:background-color .5s ease}' +
      'html body #app{transition:color .5s ease}' +
      canvasCss() +
      voiceIconCss() +
      panelCss() +
      contentCss() +
      surfaceProportions() +
      lookCss() +
      railSelectCss() +
      roomCardCss() +
      componentCss(settings.comp || {}) +
      shellCss() +
      fontCss() +
      rippleCss() +
      iconCss() +
      popupLayerCss() +
      // 壁纸必须最后输出：panelCss 会给侧栏铺不透明表面色，晚于它才能透出壁纸
      wallpaperCss() +
      panelBlurCss()
    );
  }

  function apply() {
    try {
      ensureStyleEl().textContent = buildCSS();
      if (!settings.enabled) {
        removeVideoLayer();
        try {
          if (document.body && document.body.classList) document.body.classList.remove('bhchat-md3-hidden');
        } catch (err) {
          /* 忽略 */
        }
      }
      if (settings.enabled && settings.ripple) attachRipple();
      else detachRipple();
      syncVideoPlayback();
    } catch (err) {
      console.warn('[BetterHeyboxChat] md3-skin 应用失败:', err);
    }
    try {
      syncRailEntry();
    } catch (err) {
      console.warn('[BetterHeyBoxChat] md3-skin 左栏入口同步失败:', err);
    }
    if (panelRefresh) panelRefresh();
    return Promise.resolve(settings);
  }

  function setSeed(seedHex, source) {
    var roles = buildRoles(seedHex, settings.variant, {
      seedMode: settings.seedMode,
      accentBoost: settings.accentBoost,
      bgChroma: settings.bgChroma,
      bgBright: settings.bgBright,
    });
    if (!roles) return false;
    settings.seed = roles.meta.seed;
    current = { seed: roles.meta.seed, source: source || '手动主题色', roles: roles };
    apply();
    return true;
  }

  function refresh() {
    if (!settings.enabled) {
      apply();
      return Promise.resolve(current);
    }
    return resolveSeed().then(function (res) {
      setSeed(res.seed, res.source);
      return current;
    });
  }

  function expandIconPreset(patch) {
    if (!patch || typeof patch !== 'object') return patch;
    var out = Object.assign({}, patch);
    if (typeof out.iconPreset === 'string' && out.iconPreset !== 'custom') {
      var p = findIconPreset(out.iconPreset);
      if (p) {
        if (out.iconFamily === undefined) out.iconFamily = p.iconFamily;
        if (out.style === undefined) out.style = p.style;
        if (out.iconTreatment === undefined) out.iconTreatment = p.iconTreatment;
        if (out.colorMode === undefined && p.colorMode) out.colorMode = p.colorMode;
      }
      return out;
    }
    var manualKeys = ['iconFamily', 'style', 'iconTreatment'];
    var touchedManual = manualKeys.some(function (k) {
      return out[k] !== undefined;
    });
    if (touchedManual && out.iconPreset === undefined) out.iconPreset = 'custom';
    return out;
  }

  function saveConf(patch) {
    if (patch) {
      var expPatch = expandIconPreset(patch);
      var merged = {};
      Object.keys(settings).forEach(function (k) {
        merged[k] = settings[k];
      });
      merged.comp = Object.assign({}, settings.comp);
      merged.slots = Object.assign({}, settings.slots);
      Object.keys(expPatch).forEach(function (k) {
        if (k === 'comp') merged.comp = Object.assign({}, settings.comp, expPatch.comp);
        else if (k === 'slots') merged.slots = Object.assign({}, settings.slots, expPatch.slots);
        else merged[k] = expPatch[k];
      });
      settings = normConf(merged);
    }
    persist();
    return refresh();
  }

  /** 定色来源：只用手动主题色（不再跟随房间） */
  function resolveSeed() {
    diag = [{ label: '手动主题色', ok: true, detail: settings.seed }];
    return Promise.resolve({ seed: settings.seed, source: '手动主题色' });
  }

  // ================================================== 面板

  function buildPanel() {
    return {
      name: 'BhchatMd3SkinPanel',
      data: function () {
        return {
          page: 'root', // root | color | wall | look | icon | widget
          search: '',
          enabled: settings.enabled,
          seed: settings.seed,
          variant: settings.variant,
          seedMode: settings.seedMode,
          seedPick: settings.seedPick,
          themeLock: settings.themeLock,
          canvas: settings.canvas,
          look: settings.look,
          railSelect: settings.railSelect,
          fontPreset: settings.fontPreset,
          customFont: settings.customFont,
          customFontUrl: settings.customFontUrl,
          customFontName: settings.customFontName,
          customFontDraft: settings.customFont,
          iconPreset: settings.iconPreset,
          iconFamily: settings.iconFamily,
          iconTreatment: settings.iconTreatment,
          style: settings.style,
          scope: settings.scope,
          colorMode: settings.colorMode,
          customColor: settings.customColor,
          blockSize: settings.blockSize,
          glyphPx: settings.glyphPx,
          comp: Object.assign({}, settings.comp),
          slots: Object.assign({}, settings.slots),
          ripple: settings.ripple,
          wallpaper: settings.wallpaper,
          wallpapers: (settings.wallpapers || []).slice(),
          thumbs: {},
          broken: {},
          weAll: [],
          wePage: 0,
          wePageSize: 12,
          weBusy: false,
          activeWallId: settings.activeWallId,
          wallMode: settings.wallMode,
          rotateOrder: settings.rotateOrder,
          rotateWhen: settings.rotateWhen,
          wallpaperMode: settings.wallpaperMode,
          wallpaperOpacity: settings.wallpaperOpacity,
          panelOpacity: settings.panelOpacity,
          wallpaperQuality: settings.wallpaperQuality,
          roomCard: settings.roomCard,
          railEntry: settings.railEntry,
          wallpaperBlur: settings.wallpaperBlur,
          wallpaperPos: settings.wallpaperPos,
          dynWallpaper: settings.dynWallpaper,
          pauseOnBlur: settings.pauseOnBlur,
          weRoot: settings.weRoot,
          wallpaperRecolor: settings.wallpaperRecolor,
          panelBlur: settings.panelBlur,
          textShadow: settings.textShadow,
          iconReplace: settings.iconReplace,
          headerOpacity: settings.headerOpacity,
          wallBatch: false,
          wallSel: {},
          showSlots: false,
          showColorAdv: false,
          showMoreOpacity: false,
          drawerOpacity: settings.drawerOpacity,
          shareOpacity: settings.shareOpacity,
          shareBarOpacity: settings.shareBarOpacity,
          accentBoost: settings.accentBoost,
          bgChroma: settings.bgChroma,
          bgBright: settings.bgBright,
          presets: PRESETS,
          variants: Object.keys(VARIANTS).map(function (k) {
            return { id: k, name: VARIANTS[k].name, chroma: VARIANTS[k].chroma };
          }),
          slotList: SLOTS.map(function (s) {
            return { id: s.id, label: s.label, kind: s.kind };
          }),
          status: '',
        };
      },
      mounted: function () {
        var self = this;
        panelRefresh = function () {
          self.sync();
        };
        this.sync();
        self.checkWallData();
        backfillThumbs().then(function () {
          if (self.sync) self.sync();
        });
      },
      beforeDestroy: function () {
        panelRefresh = null;
        // 只在「设置窗口已经关掉」时才清，避免在面板之间切换时把别人顶掉
        setTimeout(function () {
          try {
            if (document.querySelector('.cpt-layout-config-content')) return;
            if (window.BHChat && window.BHChat.emit) window.BHChat.emit('open-panel', '');
          } catch (err) {
            /* 忽略 */
          }
        }, 250);
      },
      methods: {
        sync: function () {
          this.enabled = settings.enabled;
          this.seed = settings.seed;
          this.variant = settings.variant;
          this.seedMode = settings.seedMode;
          this.seedPick = settings.seedPick;
          this.themeLock = settings.themeLock;
          this.canvas = settings.canvas;
          this.look = settings.look;
          this.railSelect = settings.railSelect;
          this.fontPreset = settings.fontPreset;
          this.customFont = settings.customFont;
          this.customFontUrl = settings.customFontUrl;
          this.customFontName = settings.customFontName;
          this.customFontDraft = settings.customFont || '';
          this.iconPreset = settings.iconPreset;
          this.iconFamily = settings.iconFamily;
          this.iconTreatment = settings.iconTreatment;
          this.style = settings.style;
          this.scope = settings.scope;
          this.colorMode = settings.colorMode;
          this.customColor = settings.customColor;
          this.blockSize = settings.blockSize;
          this.glyphPx = settings.glyphPx;
          this.comp = Object.assign({}, settings.comp);
          this.slots = Object.assign({}, settings.slots);
          this.ripple = settings.ripple;
          this.wallpaper = settings.wallpaper;
          this.wallpapers = (settings.wallpapers || []).slice();
          this.activeWallId = settings.activeWallId;
          this.wallMode = settings.wallMode;
          this.rotateOrder = settings.rotateOrder;
          this.rotateWhen = settings.rotateWhen;
          this.wallpaperMode = settings.wallpaperMode;
          this.wallpaperOpacity = settings.wallpaperOpacity;
          this.panelOpacity = settings.panelOpacity;
          this.wallpaperQuality = settings.wallpaperQuality;
          this.roomCard = settings.roomCard;
          this.railEntry = settings.railEntry;
          this.wallpaperBlur = settings.wallpaperBlur;
          this.wallpaperPos = settings.wallpaperPos;
          this.dynWallpaper = settings.dynWallpaper;
          this.pauseOnBlur = settings.pauseOnBlur;
          this.weRoot = settings.weRoot;
          this.wallpaperRecolor = settings.wallpaperRecolor;
          this.panelBlur = settings.panelBlur;
          this.textShadow = settings.textShadow;
          this.iconReplace = settings.iconReplace;
          this.headerOpacity = settings.headerOpacity;
          this.drawerOpacity = settings.drawerOpacity;
          this.shareOpacity = settings.shareOpacity;
          this.shareBarOpacity = settings.shareBarOpacity;
          this.accentBoost = settings.accentBoost;
          this.bgChroma = settings.bgChroma;
          this.bgBright = settings.bgBright;
        },
        onSearchInput: function (e) {
          this.search = (e && e.target && e.target.value) || '';
        },
        searchHits: function () {
          var q = String(this.search || '').trim().toLowerCase();
          if (!q) return [];
          return SEARCH_INDEX.filter(function (it) {
            return (it.t + ' ' + it.name).toLowerCase().indexOf(q) >= 0;
          });
        },
        goHit: function (hit) {
          this.search = '';
          this.page = hit.page;
        },
        go: function (p) {
          this.page = p;
        },
        back: function () {
          this.page = 'root';
          this.sync();
        },
        presetName: function () {
          var hit = PRESETS.filter(function (p) {
            return p.seed.toLowerCase() === String(settings.seed).toLowerCase();
          })[0];
          return hit ? hit.name : settings.seed;
        },
        variantName: function () {
          return VARIANTS[settings.variant] ? VARIANTS[settings.variant].name : settings.variant;
        },
        wallSummary: function () {
          var n = (settings.wallpapers || []).length;
          if (!n) return '壁纸库为空';
          if (settings.wallMode === 'rotate') {
            var when = settings.rotateWhen === 'daily' ? '每日' : '每次打开';
            var order = settings.rotateOrder === 'random' ? '随机' : '顺序';
            return n + ' 张 · ' + order + '轮换 · ' + when;
          }
          var mode = { cover: '作背景', color: '仅取色', off: '不使用' }[settings.wallpaperMode] || '';
          return n + ' 张 · 固定 · ' + mode;
        },
        lookSummary: function () {
          var card = settings.roomCard === 'compact' ? '极简卡片' : '完整卡片';
          var look = settings.look === 'telegram' ? '中性紧凑' : 'MD3 标准';
          var fp = settings.fontPreset === 'custom'
            ? (settings.customFontName || settings.customFont || '自定义字体')
            : (findFontPreset(settings.fontPreset) ? findFontPreset(settings.fontPreset).name.replace('（默认）', '') : 'Google Sans');
          return card + ' · ' + look + ' · ' + fp;
        },
        iconSummary: function () {
          if (!settings.iconReplace) return '已关闭';
          var p = findIconPreset(settings.iconPreset);
          if (p) return p.name + ' · ' + settings.glyphPx + 'px';
          var famObj = ICON_PACKS.filter(function (x) { return x.id === settings.iconFamily; })[0];
          var fam = famObj ? famObj.name : settings.iconFamily;
          var st = settings.style === 'outlined' ? '线框' : '实心';
          return '自定义（' + fam + '·' + st + '） · ' + settings.glyphPx + 'px';
        },
        widgetSummary: function () {
          var n = Object.keys(settings.comp).filter(function (k) {
            return settings.comp[k];
          }).length;
          return n + ' 项已启用' + (settings.ripple ? ' · 波纹' : '');
        },
        flash: function (t) {
          var self = this;
          this.status = t;
          setTimeout(function () {
            if (self.status === t) self.status = '';
          }, 1500);
        },
        pick: function (patch, msg) {
          var self = this;
          saveConf(patch).then(function () {
            self.sync();
            if (msg) self.flash(msg);
          });
        },
        toggleEnabled: function () {
          this.pick({ enabled: !settings.enabled }, settings.enabled ? '已停用' : '已启用');
        },
        checkWallData: function () {
          var self = this;
          (settings.wallpapers || []).forEach(function (w) {
            if (self.broken[w.id] !== undefined) return;
            // 视频条目按文件存在性与播放器错误标记检查，避免误标或漏标
            if (w.kind === 'video' && w.src) {
              if (brokenVideos[w.id]) {
                self.$set ? self.$set(self.broken, w.id, true) : (self.broken[w.id] = true);
                return;
              }
              var parts = fileUrlToParts(w.src);
              if (parts && window.electronAPI && typeof window.electronAPI.getFolderFiles === 'function') {
                apiCall('getFolderFiles', parts.dir).then(function (list) {
                  var missing = Array.isArray(list)
                    ? !list.some(function (it) {
                        return it && it.entry && String(it.entry.name).toLowerCase() === parts.name.toLowerCase();
                      })
                    : false;
                  self.$set ? self.$set(self.broken, w.id, missing) : (self.broken[w.id] = missing);
                });
                return;
              }
              self.$set ? self.$set(self.broken, w.id, false) : (self.broken[w.id] = false);
              return;
            }
            readWallData(w.id).then(function (data) {
              self.$set ? self.$set(self.broken, w.id, !data) : (self.broken[w.id] = !data);
            });
          });
        },
        loadThumbs: function () {
          var self = this;
          (settings.wallpapers || []).forEach(function (w) {
            if (self.thumbs[w.id]) return;
            readWallData(w.id).then(function (data) {
              if (!data) return;
              self.$set ? self.$set(self.thumbs, w.id, data) : (self.thumbs[w.id] = data);
            });
          });
        },
        onUseWall: function (id) {
          var self = this;
          activateWallpaper(id).then(function (ok) {
            self.sync();
            self.flash(ok ? '已切换壁纸' : '这张壁纸的数据丢了，删掉重新添加一次');
            if (!ok) self.checkWallData();
          });
        },
        onRemoveWall: function (id) {
          var self = this;
          removeWallpaper(id).then(function () {
            self.sync();
            self.flash('已删除');
          });
        },
        onRotateNow: function () {
          var self = this;
          rotateWallpaper().then(function (ok) {
            self.sync();
            self.flash(ok ? '已换一张' : '至少要有两张壁纸才能轮换');
          });
        },
        onDetectRoot: function () {
          var self = this;
          this.flash('正在查找…');
          detectWeRoot().then(function (root) {
            if (!root) {
              self.flash('没找到 Wallpaper Engine，请手动填写路径');
              return;
            }
            self.pick({ weRoot: root }, '已找到：' + root);
          });
        },
        onScanEngine: function () {
          var self = this;
          if (!settings.weRoot) {
            var self0 = this;
            this.flash('正在自动查找 Wallpaper Engine 目录…');
            detectWeRoot().then(function (root) {
              if (!root) {
                self0.flash('没找到，请手动填写 WE 根目录（或点「自动检测」）');
                return;
              }
              settings.weRoot = root;
              self0.sync();
              persist();
              self0.flash('已找到：' + root);
              self0.onScanEngine();
            });
            return;
          }
          if (!window.electronAPI || typeof window.electronAPI.getFolderFiles !== 'function') {
            this.flash('当前环境不支持扫描目录');
            return;
          }
          this.weBusy = true;
          this.weAll = [];
          this.wePage = 0;
          this.flash('正在扫描…');
          scanEngineByPath(settings.weRoot)
            .then(function (list) {
              self.weBusy = false;
              self.weAll = list.map(function (it) {
                return {
                  id: it.id,
                  name: it.name,
                  type: it.type,
                  previewPath: it.previewPath,
                  videoPath: it.videoPath,
                  thumb: '',
                  on: false,
                };
              });
              if (!self.weAll.length) {
                self.flash('没扫到可用壁纸（网页类已跳过）');
                return;
              }
              var note = '扫到 ' + self.weAll.length + ' 个视频壁纸';
              if (list.dropped) note += '（跳过 ' + list.dropped + ' 个已退订残留）';
              if (!list.filtered) note += '（没读到订阅清单，可能含已退订残留）';
              self.flash(note);
              self.loadPageThumbs();
            })
            .catch(function () {
              self.weBusy = false;
              self.flash('扫描失败');
            });
        },
        loadPageThumbs: function () {
          var self = this;
          var start = this.wePage * this.wePageSize;
          var page = (this.weAll || []).slice(start, start + this.wePageSize);
          page.forEach(function (it, idx) {
            if (it.thumb || !it.previewPath) return;
            apiCall('readFile', it.previewPath).then(function (bytes) {
              if (!bytes) return;
              var mime = /\.png$/i.test(it.previewPath)
                ? 'image/png'
                : /\.gif$/i.test(it.previewPath)
                  ? 'image/gif'
                  : /\.webp$/i.test(it.previewPath)
                    ? 'image/webp'
                    : 'image/jpeg';
              var url = bytesToDataUrl(bytes, mime);
              if (!url) return;
              self.$set ? self.$set(page[idx], 'thumb', url) : (page[idx].thumb = url);
            });
          });
        },
        onRecolorCurrent: function () {
          var self = this;
          var id = settings.activeWallId;
          var meta = id && wallMeta(id);
          if (!meta) {
            this.flash('先选一张壁纸');
            return;
          }
          var done = function (seed) {
            if (!seed) {
              self.flash('这张壁纸没取到可用的颜色');
              return;
            }
            meta.seed = seed;
            setSeed(seed, '壁纸取色');
            persist();
            self.sync();
            self.flash('已重新取色：' + seed);
          };
          this.flash('正在取色…');
          if (meta.kind === 'video' && meta.src) {
            videoSeedFromUrl(meta.src).then(function (seed) {
              if (seed) return done(seed);
              return readWallData(id).then(function (data) {
                return data ? extractSeedFromImage(data).then(done) : done('');
              });
            });
            return;
          }
          readWallData(id).then(function (data) {
            if (!data) return done('');
            extractSeedFromImage(data).then(done);
          });
        },
        onWePage: function (delta) {
          var total = Math.max(1, Math.ceil((this.weAll || []).length / this.wePageSize));
          var next = Math.min(total - 1, Math.max(0, this.wePage + delta));
          if (next === this.wePage) return;
          this.wePage = next;
          this.loadPageThumbs();
        },
        toggleWeItem: function (item) {
          item.on = !item.on;
        },
        onWeSelectPage: function (on) {
          var start = this.wePage * this.wePageSize;
          (this.weAll || []).slice(start, start + this.wePageSize).forEach(function (it) {
            it.on = !!on;
          });
        },
        onWeClear: function () {
          (this.weAll || []).forEach(function (it) {
            it.on = false;
          });
          this.flash('已清空选择');
        },
        onCancelImport: function () {
          this.weAll = [];
          this.wePage = 0;
          this.flash('已取消');
        },
        onImportSelected: function () {
          var self = this;
          var chosen = (this.weAll || []).filter(function (it) {
            return it.on;
          });
          if (!chosen.length) {
            this.flash('先勾选要导入的壁纸');
            return;
          }
          var room = 12 - (settings.wallpapers || []).length;
          if (room <= 0) {
            this.flash('壁纸库已满（最多 12 张）');
            return;
          }
          var list = chosen.slice(0, room);
          var added = 0;
          var skipped = 0;
          var firstId = '';
          this.flash('正在导入 ' + list.length + ' 张…');

          var chain = list.reduce(function (prev, item) {
            return prev.then(function () {
              // 视频类 + 开启动态：只记路径，图用预览
              if (settings.dynWallpaper && item.videoPath && settings.weRoot) {
                // 缩略图与取色都优先用视频首帧；取不到再退回 preview.jpg
                return videoFrameFromUrl(absToFileUrl(item.videoPath), 0.2).then(function (frame) {
                  if (frame) return frame;
                  return apiCall('readFile', item.previewPath).then(function (bytes) {
                    return bytesToDataUrl(bytes, 'image/jpeg');
                  });
                }).then(function (thumbRaw) {
                  var mk = function (thumb) {
                    var meta = {
                      id: newWallId(),
                      name: String(item.name || '动态壁纸').slice(0, 40),
                      seed: '',
                      size: 0,
                      at: Date.now(),
                      thumb: thumb || '',
                      kind: 'video',
                      src: absToFileUrl(item.videoPath),
                    };
                    settings.wallpapers = (settings.wallpapers || []).concat([meta]);
                    if (!firstId) firstId = meta.id;
                    added++;
                    // 取色用多帧采样，失败再退回缩略图
                    return videoSeedFromUrl(meta.src).then(function (seed) {
                      if (seed) return seed;
                      return extractSeedFromImage(thumb || '').catch(function () {
                        return '';
                      });
                    }).then(function (seed) {
                      meta.seed = seed || '';
                    });
                  };
                  if (!thumbRaw) return mk('');
                  return makeThumb(thumbRaw).then(mk);
                });
              }
              // 静态：预览图（gif 取首帧交给压缩环节）
              var readP = item.previewPath
                ? apiCall('readFile', item.previewPath).then(function (bytes) {
                    return bytesToDataUrl(bytes, /\.png$/i.test(item.previewPath) ? 'image/png' : 'image/jpeg');
                  })
                : Promise.resolve('');
              return readP.then(function (dataUrl) {
                if (!dataUrl) {
                  skipped++;
                  return;
                }
                return compressWallpaper(dataUrl, settings.wallpaperQuality)
                  .then(function (small) {
                    return extractSeedFromImage(small).catch(function () {
                      return '';
                    }).then(function (seed) {
                      return { small: small, seed: seed };
                    });
                  })
                  .then(function (r) {
                    return addWallpaper(r.small, r.seed || '').then(function () {
                      var cur = (settings.wallpapers || [])[settings.wallpapers.length - 1];
                      if (cur && item.name) cur.name = String(item.name).slice(0, 40);
                      if (!firstId && cur) firstId = cur.id;
                      added++;
                    });
                  })
                  .catch(function () {
                    skipped++;
                  });
              });
            });
          }, Promise.resolve());

          chain
            .then(function () {
              if (firstId && firstId !== settings.activeWallId) return activateWallpaper(firstId);
            })
            .then(function () {
              return saveConf({ wallpaperMode: 'cover' });
            })
            .then(function () {
              self.weAll = [];
              self.wePage = 0;
              self.sync();
              self.checkWallData();
              var msg = '已导入 ' + added + ' 张壁纸';
              if (skipped) msg += '，' + skipped + ' 张没有可用的图';
              if (chosen.length > list.length) msg += '（超出上限 ' + (chosen.length - list.length) + ' 个未处理）';
              self.flash(msg);
            });
        },
        onWallMode: function (v) {
          this.pick({ wallMode: v }, v === 'rotate' ? '已开启轮换' : '已固定');
        },
        onRotateOrder: function (v) {
          this.pick({ rotateOrder: v }, '轮换方式：' + (v === 'random' ? '随机' : '顺序'));
        },
        onRotateWhen: function (v) {
          this.pick({ rotateWhen: v }, '轮换时机：' + (v === 'daily' ? '每日' : '每次打开'));
        },
        onWallpaperFile: function (e) {
          var self = this;
          var files = Array.prototype.slice.call((e && e.target && e.target.files) || []);
          if (!files.length) return;
          // 清空 input，同一批图能再选一次
          try {
            if (e.target.value !== undefined) e.target.value = '';
          } catch (err) {
            /* 忽略 */
          }

          var room = 12 - (settings.wallpapers || []).length;
          if (room <= 0) {
            this.flash('壁纸库已满（最多 12 张），先删掉几张');
            return;
          }
          var list = files.slice(0, room);
          var added = 0;
          var failed = 0;
          var firstId = ''; // 批量添加后默认用这一批里的第一张
          this.flash('正在处理 ' + list.length + ' 张图片…');

          // 逐张处理：压缩 → 取色 → 入库，避免一次性把多张大图塞进内存
          var chain = list.reduce(function (prev, file) {
            return prev.then(function () {
              return new Promise(function (resolve) {
                var reader = new FileReader();
                reader.onload = function () {
                  resolve(String(reader.result || ''));
                };
                reader.onerror = function () {
                  resolve('');
                };
                reader.readAsDataURL(file);
              }).then(function (raw) {
                if (!raw) {
                  failed++;
                  return;
                }
                return compressWallpaper(raw, settings.wallpaperQuality)
                  .then(function (small) {
                    return extractSeedFromImage(small).then(function (seed) {
                      return { small: small, seed: seed };
                    });
                  })
                  .then(function (r) {
                    return addWallpaper(r.small, r.seed || '');
                  })
                  .then(function () {
                    if (!firstId) firstId = settings.activeWallId;
                    added++;
                  })
                  .catch(function () {
                    failed++;
                  });
              });
            });
          }, Promise.resolve());

          chain
            .then(function () {
              // 回到这批的第一张，剩下的让用户自己挑
              if (firstId && firstId !== settings.activeWallId) return activateWallpaper(firstId);
            })
            .then(function () {
              return saveConf({ wallpaperMode: 'cover' });
            })
            .then(function () {
              self.sync();
              self.checkWallData();
              var msg = '已添加 ' + added + ' 张，当前用这组的第一张';
              if (failed) msg += '，' + failed + ' 张失败';
              if (files.length > list.length) msg += '（超出上限 ' + (files.length - list.length) + ' 张未处理）';
              self.flash(msg);
            });
        },

        onPickFromWallpaper: function () {
          var self = this;
          if (!settings.wallpaper) {
            this.flash('先选一张图片');
            return;
          }
          extractSeedFromImage(settings.wallpaper)
            .then(function (seed) {
              if (!seed) {
                self.flash('这张图没取到合适的颜色');
                return;
              }
              return saveConf({ seed: seed }).then(function () {
                self.sync();
                self.flash('已重新取色：' + seed);
              });
            })
            .catch(function (err) {
              self.flash('取色失败：' + ((err && err.message) || err));
            });
        },
        onRemoveWallpaper: function () {
          if (settings.activeWallId) this.onRemoveWall(settings.activeWallId);
          else this.pick({ wallpaperMode: 'off' }, '已关闭壁纸');
        },
        toggleRailEntry: function () {
          this.pick({ railEntry: !settings.railEntry }, settings.railEntry ? '已移除左栏入口' : '已加入左栏入口');
        },
        onRoomCard: function (v) {
          this.pick({ roomCard: v }, v === 'compact' ? '房间卡片：极简' : '房间卡片：完整');
        },
        onWallpaperQuality: function (v) {
          this.pick({ wallpaperQuality: v }, '画质：' + v + '（重新选图后生效）');
        },
        onWallpaperMode: function (v) {
          this.pick({ wallpaperMode: v }, '壁纸：' + v);
        },
        onWallpaperOpacity: function (e) {
          var v = Number(e && e.target && e.target.value);
          if (!isFinite(v)) return;
          this.pick({ wallpaperOpacity: clamp(v, 0, 1) });
        },
        onPanelOpacity: function (e) {
          var v = Number(e && e.target && e.target.value);
          if (!isFinite(v)) return;
          this.pick({ panelOpacity: clamp(Math.round(v), 0, 100) });
        },
        onWallpaperPos: function (v) {
          this.pick({ wallpaperPos: v }, '背景位置：' + { center: '居中', top: '靠上', bottom: '靠下', left: '靠左', right: '靠右' }[v]);
        },
        toggleDyn: function () {
          var self = this;
          var next = !settings.dynWallpaper;
          this.pick({ dynWallpaper: next },
            next ? '已开启动态壁纸（视频）' : '已切回静态壁纸');
          if (next && !settings.weRoot) {
            detectWeRoot().then(function (root) {
              if (!root || settings.weRoot) return null;
              settings.weRoot = root;
              if (typeof window !== 'undefined' && window.BHChat && window.BHChat.emit) {
                try {
                  window.BHChat.emit('md3-we-root', root);
                } catch (err) {
                  /* 忽略 */
                }
              }
              return persist().then(function () {
                self.sync();
              });
            });
          }
        },
        togglePauseOnBlur: function () {
          this.pick({ pauseOnBlur: !settings.pauseOnBlur },
            settings.pauseOnBlur ? '失焦继续播放视频' : '失焦自动暂停视频');
        },
        toggleTextShadow: function () {
          this.pick({ textShadow: !settings.textShadow },
            settings.textShadow ? '已关闭文字保护阴影' : '已开启文字保护阴影');
        },
        applyOpacityPreset: function (id) {
          var presets = {
            clear: {
              label: '通透壁纸',
              patch: { panelOpacity: 0, drawerOpacity: 92, headerOpacity: 0, shareOpacity: 0, shareBarOpacity: 65, panelBlur: 0, textShadow: true },
            },
            glass: {
              label: '磨砂玻璃',
              patch: { panelOpacity: 55, drawerOpacity: 90, headerOpacity: 50, shareOpacity: 20, shareBarOpacity: 75, panelBlur: 14, textShadow: false },
            },
            solid: {
              label: '质感实色',
              patch: { panelOpacity: 95, drawerOpacity: 98, headerOpacity: 100, shareOpacity: 40, shareBarOpacity: 85, panelBlur: 0, textShadow: false },
            },
          };
          var item = presets[id];
          if (!item) return;
          this.pick(item.patch, '已应用预设：' + item.label);
        },
        onDisableRivals: function () {
          var self = this;
          var list = detectActiveRivals();
          if (!list.length || !window.BHChat || typeof window.BHChat.setPluginEnabled !== 'function') {
            return Promise.resolve([]);
          }
          var failed = 0;
          var tasks = list.map(function (r) {
            return Promise.resolve()
              .then(function () {
                return window.BHChat.setPluginEnabled(r.id, false);
              })
              .catch(function (err) {
                failed++;
                console.warn('[BetterHeyboxChat] md3-skin 停用冲突插件失败:', r.id, err);
                return null;
              });
          });
          return Promise.all(tasks).then(function (results) {
            self.sync();
            if (failed === list.length) {
              self.flash('停用冲突插件失败，请在插件列表手动关闭');
            } else if (failed > 0) {
              self.flash('部分冲突插件已设为停用，重启客户端后生效');
            } else {
              self.flash('已设为停用，重启客户端后生效');
            }
            return results;
          });
        },
        toggleWallBatch: function () {
          this.wallBatch = !this.wallBatch;
          this.wallSel = {};
        },
        toggleWallSelect: function (id) {
          var v = !this.wallSel[id];
          this.$set ? this.$set(this.wallSel, id, v) : (this.wallSel[id] = v);
        },
        onRemoveSelectedWalls: function () {
          var self = this;
          var ids = Object.keys(this.wallSel || {}).filter(function (id) {
            return !!self.wallSel[id];
          });
          if (!ids.length) {
            this.flash('先点选要删除的壁纸');
            return;
          }
          removeWallpapers(ids).then(function () {
            self.wallSel = {};
            self.wallBatch = false;
            self.sync();
            self.flash('已删除 ' + ids.length + ' 张壁纸');
          });
        },
        onMoveWall: function (id, delta) {
          var self = this;
          moveWallpaper(id, delta).then(function (ok) {
            if (ok) self.sync();
          });
        },
        onScope: function (v) {
          this.pick({ scope: v }, '图标范围：' + (v === 'all' ? '全站' : '仅工具按钮'));
        },
        toggleShowSlots: function () {
          this.showSlots = !this.showSlots;
        },
        toggleColorAdv: function () {
          this.showColorAdv = !this.showColorAdv;
        },
        toggleMoreOpacity: function () {
          this.showMoreOpacity = !this.showMoreOpacity;
        },
        onWeRoot: function (e) {
          var v = (e && e.target && e.target.value) || '';
          this.pick({ weRoot: v.trim() }, 'WE 目录已记录');
        },
        toggleRecolor: function () {
          this.pick({ wallpaperRecolor: !settings.wallpaperRecolor }, settings.wallpaperRecolor ? '换图不改配色' : '换图时重新取色');
        },
        onWallpaperBlur: function (e) {
          var v = Number(e && e.target && e.target.value);
          if (!isFinite(v)) return;
          this.pick({ wallpaperBlur: clamp(Math.round(v), 0, 40) });
        },
        onPanelBlur: function (e) {
          var v = Number(e && e.target && e.target.value);
          if (!isFinite(v)) return;
          this.pick({ panelBlur: clamp(Math.round(v), 0, 30) });
        },
        toggleIconReplace: function () {
          this.pick({ iconReplace: !settings.iconReplace }, '图标替换：' + (settings.iconReplace ? '关' : '开'));
        },
        onOpacity: function (key, e) {
          var v = Number(e && e.target && e.target.value);
          if (!isFinite(v)) return;
          var patch = {};
          patch[key] = clamp(Math.round(v), 0, 100);
          this.pick(patch);
        },
        onBoost: function (key, e, min, max) {
          var v = Number(e && e.target && e.target.value);
          if (!isFinite(v)) return;
          var patch = {};
          patch[key] = Math.round(clamp(v, min, max) * 100) / 100;
          this.pick(patch);
        },
        onPreset: function (p) {
          this.pick({ seed: p.seed }, '主题色：' + p.name);
        },
        onSeedInput: function (e) {
          var v = (e && e.target && e.target.value) || '';
          if (parseHex(v)) this.pick({ seed: String(v).toLowerCase() });
        },
        onVariant: function (id) {
          this.pick({ variant: id }, '色调：' + VARIANTS[id].name);
        },
        onSeedPick: function (v) {
          this.pick({ seedPick: v }, v === 'vivid' ? '取色：点缀色（最鲜艳）' : '取色：主色调（大面积）');
        },
        onSeedMode: function (v) {
          this.pick({ seedMode: v }, v === 'literal' ? '配色：贴近原图' : '配色：Material You 标准');
        },
        onThemeLock: function (v) {
          this.pick({ themeLock: v }, v === 'off' ? '跟随客户端' : ('强制' + (v === 'dark' ? '深色' : '浅色')));
        },
        onCanvas: function () {
          this.pick({ canvas: !settings.canvas }, settings.canvas ? '已恢复客户端背景' : '已接管画布');
        },
        onCanvasTone: function (v) {
          this.pick({});
        },
        onContentTone: function (v) {
          this.pick({});
        },
        onLook: function (v) {
          this.pick({ look: v }, v === 'telegram' ? '中性紧凑' : 'MD3 标准');
        },
        onRailSelect: function (v) {
          this.pick({ railSelect: v }, '左栏选中框：' + v);
        },
        onFontPreset: function (v) {
          var fp = findFontPreset(v);
          this.pick({ fontPreset: v }, '字体：' + (v === 'custom' ? '自定义字体' : (fp ? fp.name : v)));
        },
        onCustomFontInput: function (e) {
          this.customFontDraft = (e && e.target ? e.target.value : '') || '';
        },
        onApplyCustomFont: function () {
          var v = sanitizeFontName(this.customFontDraft);
          this.customFontDraft = v;
          if (!v && sanitizeFontUrl(settings.customFontUrl)) {
            this.pick({ fontPreset: 'custom' }, '保持当前导入字体文件');
            return;
          }
          this.pick(
            { customFont: v, customFontUrl: '', customFontName: '', fontPreset: v ? 'custom' : 'google-sans' },
            v ? '已应用字体：' + v : '已恢复默认字体',
          );
        },
        onCustomFont: function (e) {
          var v = sanitizeFontName(e && e.target ? e.target.value : '');
          this.customFontDraft = v;
          this.pick({ customFont: v, customFontUrl: '', customFontName: '', fontPreset: v ? 'custom' : 'google-sans' }, v ? '已应用字体：' + v : '请填写已安装字体名');
        },
        onFontFile: function (e) {
          var files = e && e.target && e.target.files;
          var file = files && files[0];
          if (!file) return;
          if (!/\.(ttf|otf|woff2?)$/i.test(file.name || '')) {
            this.flash('请选择 .ttf / .otf / .woff / .woff2 字体文件');
            return;
          }
          var filePath = '';
          if (window.BHChat && window.BHChat.plugins && typeof window.BHChat.plugins.getPathForFile === 'function') {
            try {
              filePath = window.BHChat.plugins.getPathForFile(file) || '';
            } catch (err) {
              filePath = '';
            }
          }
          if (!filePath && file.path) filePath = file.path;
          var cleanUrl = sanitizeFontUrl(filePath ? absToFileUrl(filePath) : '');
          if (!cleanUrl) {
            this.flash('未读到本地文件路径，请直接填写系统已安装字体名');
            return;
          }
          var fname = String(file.name || '').trim().slice(0, 80);
          if (e && e.target) e.target.value = '';
          this.pick({ fontPreset: 'custom', customFontUrl: cleanUrl, customFontName: fname }, '已导入字体：' + fname);
        },
        onClearFontFile: function () {
          this.pick(
            { customFontUrl: '', customFontName: '', fontPreset: this.customFont ? 'custom' : 'google-sans' },
            '已清除导入字体文件',
          );
        },
        onIconPreset: function (id) {
          var p = findIconPreset(id);
          this.pick({ iconPreset: id }, '图标预设：' + (p ? p.name : id));
        },
        onFamily: function (v) {
          var obj = ICON_PACKS.filter(function (x) { return x.id === v; })[0];
          this.pick({ iconFamily: v }, '图标库：' + (obj ? obj.name : v));
        },
        onTreatment: function (v) {
          var name = { plain: '纯色', tonal: '色调圆底', gradient: '渐变' }[v] || v;
          this.pick({ iconTreatment: v }, '图标效果：' + name);
        },
        onStyle: function (v) {
          this.pick({ style: v }, '图标风格：' + (v === 'filled' ? '实心' : '线框'));
        },
        onColorMode: function (v) {
          this.pick({ colorMode: v }, '图标颜色：' + v);
        },
        onCustomColor: function (e) {
          var v = (e && e.target && e.target.value) || '';
          if (parseHex(v)) this.pick({ customColor: String(v).toLowerCase(), colorMode: 'custom' });
        },
        onSize: function (key, e, min, max) {
          var v = Number(e && e.target && e.target.value);
          if (!isFinite(v)) return;
          var patch = {};
          patch[key] = clamp(Math.round(v), min, max);
          this.pick(patch);
        },
        toggleSlot: function (id) {
          var next = Object.assign({}, settings.slots);
          next[id] = !next[id];
          this.pick({ slots: next });
        },
        toggleComp: function (key) {
          if (key === '__ripple') {
            this.pick({ ripple: !settings.ripple }, '波纹：' + (settings.ripple ? '关' : '开'));
            return;
          }
          var next = Object.assign({}, settings.comp);
          next[key] = !next[key];
          this.pick({ comp: next }, '控件：' + key);
        },
        onReset: function () {
          var base = normConf(null);
          base.enabled = settings.enabled;
          base.wallpapers = (settings.wallpapers || []).slice();
          base.activeWallId = settings.activeWallId;
          base.wallpaper = settings.wallpaper;
          base.weRoot = settings.weRoot;
          this.pick(base, '已恢复默认设置（壁纸库已保留）');
        },
        rangeStyle: function (val, min, max) {
          var pct = Math.round(((val - min) / (max - min)) * 100);
          return (
            'background:linear-gradient(to right, var(--brand-text,#7dd95e) ' + pct + '%, var(--opacity-2,#ffffff14) ' + pct + '%)'
          );
        },
      },
      render: function (h) {
        var self = this;

        function row(text, sub, on, onClick) {
          return h('div', { class: 'row bhchat-row-click', on: { click: onClick } }, [
            h('div', { class: 'bhchat-row-text' }, [
              h('div', text),
              sub ? h('div', { class: 'bhchat-row-sub' }, sub) : null,
            ]),
            h('div', { class: 'bhchat-row-actions' }, [
              h(
                'span',
                {
                  class: { 'bhchat-switch': true, on: !!on },
                  on: {
                    click: function (e) {
                      if (e && e.stopPropagation) e.stopPropagation();
                      onClick();
                    },
                  },
                },
                [h('span', { class: 'bhchat-switch-core' })],
              ),
            ]),
          ]);
        }

        function choice(rows, current, onPick) {
          return h(
            'div',
            { class: 'bhchat-list' },
            rows.map(function (r) {
              var on = current === r[0];
              return h('div', { class: 'row bhchat-row-click', on: { click: function () { onPick(r[0]); } } }, [
                h('div', { class: 'bhchat-row-text' }, [
                  h('div', r[1]),
                  h('div', { class: 'bhchat-row-sub' }, r[2]),
                ]),
                h('div', { class: 'bhchat-row-actions' }, [
                  h('span', { class: 'bhchat-md3-radio' + (on ? ' on' : '') }),
                ]),
              ]);
            }),
          );
        }

        function segmented(items, current, onPick) {
          return h(
            'div',
            { class: 'bhchat-md3-seg' },
            items.map(function (it) {
              var on = current === it[0];
              return h(
                'button',
                {
                  class: 'bhchat-md3-seg-btn' + (on ? ' on' : ''),
                  attrs: { type: 'button', title: it[2] || '' },
                  on: { click: function () { onPick(it[0]); } },
                },
                it[1],
              );
            }),
          );
        }

        /** 二级菜单：点进去的页面标题栏 */
        function backBar(text) {
          return h('div', { class: 'bhchat-md3-nav' }, [
            h(
              'button',
              { class: 'bhchat-md3-nav-back', attrs: { type: 'button' }, on: { click: this ? this.back : self.back } },
              '‹ 返回',
            ),
            h('span', { class: 'bhchat-md3-nav-title' }, text),
          ]);
        }

        /** 一级菜单：一个入口 */
        function entry(text, sub, page) {
          return h('div', { class: 'row bhchat-row-click', on: { click: function () { self.go(page); } } }, [
            h('div', { class: 'bhchat-row-text' }, [h('div', text), h('div', { class: 'bhchat-row-sub' }, sub)]),
            h('div', { class: 'bhchat-row-actions' }, [h('span', { class: 'bhchat-md3-chev' }, '›')]),
          ]);
        }

        function slider(label, value, min, max, step, onInput) {
          return h('div', { class: 'bhchat-field' }, [
            h('span', { class: 'bhchat-field-label' }, label),
            h('input', {
              class: 'bhchat-native-range',
              style: self.rangeStyle(value, min, max),
              attrs: { type: 'range', min: String(min), max: String(max), step: String(step) },
              domProps: { value: String(value) },
              on: { input: onInput },
            }),
          ]);
        }

        var c = [];

        // ================================================== 一级：总览
        if (this.page === 'root') {
          c.push(h('div', { class: 'cell-title' }, 'MD3 Wallpaper'));
          c.push(
            h('p', { class: 'bhchat-hint' }, '配色、壁纸、外观、图标、控件分组设置，点进去调整。'),
          );
          c.push(
            h('div', { class: 'bhchat-list' }, [
              row('启用', this.enabled ? '已生效' : '关闭', this.enabled, function () {
                self.toggleEnabled();
              }),
            ]),
          );
          var rivals = this.enabled ? detectActiveRivals() : [];
          if (rivals.length) {
            c.push(
              h('div', { class: 'bhchat-actions' }, [
                h('span', { class: 'bhchat-hint', style: { margin: '0 8px 0 0' } },
                  '检测到配色冲突插件：' + rivals.map(function (r) { return r.label; }).join('、')),
                h('button', { class: 'bhchat-btn bhchat-btn-secondary', attrs: { type: 'button' }, on: { click: this.onDisableRivals } }, '停用冲突插件'),
              ]),
            );
          }
          c.push(
            h('div', { class: 'bhchat-field' }, [
              h('input', {
                class: 'bhchat-native-input',
                attrs: { type: 'text', placeholder: '搜索设置，例如：轮换 / 毛玻璃 / 图标' },
                domProps: { value: this.search },
                on: { input: this.onSearchInput },
              }),
            ]),
          );
          if (this.search.trim()) {
            var hits = this.searchHits();
            var pageName = { color: '配色', wall: '壁纸', look: '外观', icon: '图标', widget: '控件与动效' };
            if (!hits.length) {
              c.push(h('p', { class: 'bhchat-hint' }, '没找到匹配的设置'));
            } else {
              c.push(
                h(
                  'div',
                  { class: 'bhchat-list' },
                  hits.map(function (hit) {
                    return h(
                      'div',
                      { class: 'row bhchat-row-click', on: { click: function () { self.goHit(hit); } } },
                      [
                        h('div', { class: 'bhchat-row-text' }, [
                          h('div', hit.name),
                          h('div', { class: 'bhchat-row-sub' }, '在「' + (pageName[hit.page] || hit.page) + '」页'),
                        ]),
                        h('div', { class: 'bhchat-row-actions' }, [h('span', { class: 'bhchat-md3-chev' }, '›')]),
                      ],
                    );
                  }),
                ),
              );
            }
            if (this.status) c.push(h('p', { class: 'bhchat-hint' }, this.status));
            return h('div', { class: 'betterheyboxchat-setting-block' }, c);
          }
          c.push(
            h('div', { class: 'bhchat-list' }, [
              entry('配色', this.presetName() + ' · ' + this.variantName(), 'color'),
              entry('壁纸', this.wallSummary(), 'wall'),
              entry('外观', this.lookSummary(), 'look'),
              entry('图标', this.iconSummary(), 'icon'),
              entry('控件与动效', this.widgetSummary(), 'widget'),
            ]),
          );
          if (this.status) c.push(h('p', { class: 'bhchat-hint' }, this.status));
          return h('div', { class: 'betterheyboxchat-setting-block' }, c);
        }

        // ================================================== 二级：配色
        if (this.page === 'color') {
          c.push(backBar('配色'));
          c.push(
            h(
              'div',
              { class: 'bhchat-md3-swatches' },
              this.presets.map(function (p) {
                var on = (self.seed || '').toLowerCase() === p.seed.toLowerCase();
                return h(
                  'div',
                  {
                    class: 'bhchat-md3-swatch' + (on ? ' on' : ''),
                    attrs: { title: p.name },
                    on: { click: function () { self.onPreset(p); } },
                  },
                  [
                    h('span', { class: 'bhchat-md3-swatch-dot', style: { background: p.seed } }),
                    h('span', { class: 'bhchat-md3-swatch-name' }, p.name),
                  ],
                );
              }),
            ),
          );
          c.push(
            h('div', { class: 'bhchat-field' }, [
              h('span', { class: 'bhchat-field-label' }, '自定义主题色'),
              h('input', {
                class: 'bhchat-native-input',
                attrs: { type: 'text', placeholder: '#6750a4', maxlength: '7' },
                domProps: { value: this.seed },
                on: { change: this.onSeedInput },
              }),
            ]),
          );
          if (current && current.roles) {
            var pr = this.themeLock === 'light' ? current.roles.light : current.roles.dark;
            c.push(
              h('div', { class: 'bhchat-md3-preview-strip' }, [
                ['主色', pr.primary],
                ['画布', pr.surface],
                ['抽屉', pr.drawerSurface],
                ['气泡', pr.primaryContainer],
              ].map(function (item) {
                return h('div', { class: 'bhchat-md3-preview-chip', attrs: { title: item[0] + ' ' + item[1] } }, [
                  h('span', { class: 'bhchat-md3-preview-dot', style: { background: item[1] } }),
                  h('span', { class: 'bhchat-md3-swatch-name' }, item[0]),
                ]);
              })),
            );
          }
          c.push(h('div', { class: 'cell-title' }, '色调'));
          c.push(
            segmented(
              this.variants.map(function (v) {
                return [v.id, v.name, '彩度目标 ' + v.chroma];
              }),
              this.variant,
              function (v) { self.onVariant(v); },
            ),
          );
          c.push(h('div', { class: 'cell-title' }, '取色偏好'));
          c.push(
            segmented(
              [
                ['dominant', '主色调', '取画面里面积最大的颜色（默认）'],
                ['vivid', '点缀色', '取最鲜艳的那一小块，适合大面积深色+小亮点的壁纸'],
              ],
              this.seedPick,
              function (v) { self.onSeedPick(v); },
            ),
          );
          c.push(h('div', { class: 'cell-title' }, '配色方式'));
          c.push(
            segmented(
              [
                ['md3', 'Material You 标准', '主色固定在 tone 80，深色种子会被提亮成浅色'],
                ['literal', '贴近原图', '沿种子自身明度，深蓝仍是蓝，不会被提成淡紫'],
              ],
              this.seedMode,
              function (v) { self.onSeedMode(v); },
            ),
          );
          c.push(h('div', { class: 'cell-title' }, '主题锁定'));
          c.push(
            segmented(
              [
                ['off', '跟随客户端', '房间切换主题时跟着变'],
                ['dark', '强制深色', '不管房间皮肤都用深色'],
                ['light', '强制浅色', '固定白底'],
              ],
              this.themeLock,
              function (v) { self.onThemeLock(v); },
            ),
          );
          c.push(
            h(
              'button',
              { class: 'bhchat-md3-fold', attrs: { type: 'button' }, on: { click: this.toggleColorAdv } },
              this.showColorAdv ? '▾ 收起取色强度微调' : '▸ 展开取色强度微调（饱和度 / 明亮度）',
            ),
          );
          if (this.showColorAdv) {
            c.push(
              slider('强调色饱和度 ' + this.accentBoost.toFixed(2) + '×', this.accentBoost, 0.5, 2, 0.05, function (e) { self.onBoost('accentBoost', e, 0.5, 2); }),
            );
            c.push(
              slider('背景饱和度 ' + this.bgChroma.toFixed(2) + '×', this.bgChroma, 0, 2, 0.05, function (e) { self.onBoost('bgChroma', e, 0, 2); }),
            );
            c.push(
              slider('背景明亮 ' + this.bgBright.toFixed(2) + '×', this.bgBright, 0.7, 1.3, 0.01, function (e) { self.onBoost('bgBright', e, 0.7, 1.3); }),
            );
          }
          return h('div', { class: 'betterheyboxchat-setting-block' }, c);
        }

        // ================================================== 二级：壁纸
        if (this.page === 'wall') {
          c.push(backBar('壁纸'));
          c.push(h('div', { class: 'cell-title' }, '壁纸库'));
          if (this.activeWallId || (this.wallpapers || []).length > 1) {
            var wallActs = [];
            if (this.activeWallId && !this.wallBatch) {
              wallActs.push(
                h('button', { class: 'bhchat-btn bhchat-btn-secondary', attrs: { type: 'button' }, on: { click: this.onRecolorCurrent } }, '重新取色（当前壁纸）'),
              );
            }
            if ((this.wallpapers || []).length > 1) {
              if (this.wallBatch) {
                var selCnt = Object.keys(this.wallSel || {}).filter(function (id) { return !!self.wallSel[id]; }).length;
                wallActs.push(
                  h('button', { class: 'bhchat-btn bhchat-btn-primary', attrs: { type: 'button' }, on: { click: this.onRemoveSelectedWalls } }, '删除所选 (' + selCnt + ')'),
                  h('button', { class: 'bhchat-btn bhchat-btn-secondary', attrs: { type: 'button' }, on: { click: this.toggleWallBatch } }, '完成'),
                );
              } else {
                wallActs.push(
                  h('button', { class: 'bhchat-btn bhchat-btn-secondary', attrs: { type: 'button' }, on: { click: this.toggleWallBatch } }, '批量管理'),
                );
              }
            }
            c.push(h('div', { class: 'bhchat-actions' }, wallActs));
          }
          if ((this.wallpapers || []).length) {
            var wTotal = this.wallpapers.length;
            c.push(
              h(
                'div',
                { class: 'bhchat-md3-wallgrid' },
                this.wallpapers.map(function (w, idx) {
                  var on = w.id === self.activeWallId;
                  var sel = !!(self.wallBatch && self.wallSel && self.wallSel[w.id]);
                  var brokenText = w.kind === 'video' ? '文件丢失' : '数据缺失';
                  return h(
                    'div',
                    {
                      class: 'bhchat-md3-wallitem' + (on ? ' on' : '') + (sel ? ' sel' : ''),
                      attrs: { title: self.wallBatch ? '点选以批量删除' : (on ? '当前使用' : '点一下设为当前') },
                      on: {
                        click: function () {
                          if (self.wallBatch) self.toggleWallSelect(w.id);
                          else if (!on) self.onUseWall(w.id);
                        },
                      },
                    },
                    [
                      w.thumb
                        ? h('img', { class: 'bhchat-md3-wallitem-thumb', attrs: { src: w.thumb, alt: w.name } })
                        : h('div', {
                            class: 'bhchat-md3-wallitem-thumb bhchat-md3-wallitem-ph',
                            style: { background: w.seed || 'var(--opacity-2, rgba(255,255,255,.08))' },
                          }),
                      h('span', { class: 'bhchat-md3-wallitem-name' }, w.name),
                      self.broken && self.broken[w.id]
                        ? h('span', { class: 'bhchat-md3-wallitem-broken' }, brokenText)
                        : null,
                      on ? h('span', { class: 'bhchat-md3-wallitem-badge' }, '使用中') : null,
                      self.wallBatch
                        ? h('span', { class: 'bhchat-md3-wecheck' }, sel ? '✓' : '')
                        : h('button', {
                            class: 'bhchat-md3-wallitem-del',
                            attrs: { type: 'button', title: '删除' },
                            on: {
                              click: function (e) {
                                if (e && e.stopPropagation) e.stopPropagation();
                                self.onRemoveWall(w.id);
                              },
                            },
                          }, '×'),
                      !self.wallBatch && wTotal > 1
                        ? h('div', { class: 'bhchat-md3-wallitem-moves' }, [
                            idx > 0
                              ? h('button', {
                                  class: 'bhchat-md3-wallitem-move',
                                  attrs: { type: 'button', title: '前移' },
                                  on: { click: function (e) { if (e && e.stopPropagation) e.stopPropagation(); self.onMoveWall(w.id, -1); } },
                                }, '‹')
                              : null,
                            idx < wTotal - 1
                              ? h('button', {
                                  class: 'bhchat-md3-wallitem-move',
                                  attrs: { type: 'button', title: '后移' },
                                  on: { click: function (e) { if (e && e.stopPropagation) e.stopPropagation(); self.onMoveWall(w.id, 1); } },
                                }, '›')
                              : null,
                          ])
                        : null,
                    ],
                  );
                }),
              ),
            );
          } else {
            c.push(h('p', { class: 'bhchat-hint' }, '还没有壁纸，选一张图片加入库。'));
          }
          c.push(
            h('div', { class: 'bhchat-field' }, [
              h('span', { class: 'bhchat-field-label' }, '添加图片（可多选）'),
              h('input', {
                class: 'bhchat-native-input',
                attrs: { type: 'file', accept: 'image/*', multiple: 'multiple' },
                on: { change: this.onWallpaperFile },
              }),
            ]),
          );
          c.push(h('div', { class: 'cell-title' }, '图片画质'));
          c.push(
            segmented(
              [
                ['standard', '标准 1600px', '体积小、读取快，适合大多数壁纸'],
                ['high', '高清 2400px', '细节更清晰，占用略高'],
                ['original', '原图 3840px', '尽量保留原画质，小图不放大'],
              ],
              this.wallpaperQuality,
              function (v) { self.onWallpaperQuality(v); },
            ),
          );
          c.push(h('p', { class: 'bhchat-hint' }, '画质只对之后添加的图片生效；每张单独存，配置里只记元信息。'));

          c.push(h('div', { class: 'cell-title' }, '从 Wallpaper Engine 导入'));
          c.push(
            h('div', { class: 'bhchat-list' }, [
              row(
                '动态壁纸（视频）',
                this.dynWallpaper ? '导入 video 类壁纸时会记下视频路径，背景直接播放' : '只取静态预览图',
                this.dynWallpaper,
                function () {
                  self.toggleDyn();
                },
              ),
              this.dynWallpaper
                ? row(
                    '窗口失焦时暂停视频',
                    this.pauseOnBlur ? '打游戏或切到别的窗口时自动停解码，省 GPU' : '仅最小化时暂停',
                    this.pauseOnBlur,
                    function () {
                      self.togglePauseOnBlur();
                    },
                  )
                : null,
            ]),
          );
          if (this.dynWallpaper) {
            c.push(
              h('div', { class: 'bhchat-field' }, [
                h('span', { class: 'bhchat-field-label' },
                'WE 壁纸根目录' + (this.weRoot ? '' : '（未设置，可点右侧自动检测）')),
                h('input', {
                  class: 'bhchat-native-input',
                  attrs: { type: 'text' },
                  domProps: { value: this.weRoot },
                  on: { change: this.onWeRoot },
                }),
              ]),
            );
          }
          c.push(
            h('p', { class: 'bhchat-hint' },
              '选 ...\\steamapps\\workshop\\content\\431960 目录可批量扫描；选单个壁纸文件夹则只导入那一个。' +
              '视频/网页/场景类壁纸只能取静态预览图或视频首帧。'),
          );
          c.push(
            h('div', { class: 'bhchat-actions' }, [
              h(
                'button',
                { class: 'bhchat-btn bhchat-btn-secondary', attrs: { type: 'button' }, on: { click: this.onScanEngine } },
                this.weBusy ? '扫描中…' : '扫描壁纸库',
              ),
              h(
                'button',
                { class: 'bhchat-btn bhchat-btn-secondary', attrs: { type: 'button' }, on: { click: this.onDetectRoot } },
                '自动检测目录',
              ),
            ]),
          );

          // 扫描结果：分页 + 勾选
          if ((this.weAll || []).length) {
            var pageCount = Math.max(1, Math.ceil(this.weAll.length / this.wePageSize));
            var startIdx = this.wePage * this.wePageSize;
            var pageItems = this.weAll.slice(startIdx, startIdx + this.wePageSize);
            var chosenCount = this.weAll.filter(function (it) {
              return it.on;
            }).length;
            c.push(
              h('div', { class: 'cell-title' }, '扫描结果（共 ' + this.weAll.length + ' 个，已选 ' + chosenCount + '）'),
            );
            c.push(
              h(
                'div',
                { class: 'bhchat-md3-wegrid' },
                pageItems.map(function (it) {
                  var badge = { video: '视频', scene: '场景' }[it.type] || it.type;
                  var playable = it.type === 'video' && self.dynWallpaper;
                  return h(
                    'div',
                    {
                      class: 'bhchat-md3-weitem' + (it.on ? ' on' : ''),
                      on: { click: function () { self.toggleWeItem(it); } },
                    },
                    [
                      h('div', { class: 'bhchat-md3-wethumb-wrap' }, [
                        it.thumb
                          ? h('img', { class: 'bhchat-md3-wethumb', attrs: { src: it.thumb, alt: it.name } })
                          : h('div', { class: 'bhchat-md3-wethumb bhchat-md3-wallitem-ph' }),
                        h('span', { class: 'bhchat-md3-webadge' + (playable ? ' live' : '') },
                          playable ? badge + '·动态' : badge),
                        h('span', { class: 'bhchat-md3-wecheck' }, it.on ? '✓' : ''),
                      ]),
                      h('span', { class: 'bhchat-md3-wename' }, it.name),
                    ],
                  );
                }),
              ),
            );
            if (pageCount > 1) {
              c.push(
                h('div', { class: 'bhchat-actions' }, [
                  h('button', { class: 'bhchat-btn bhchat-btn-secondary', attrs: { type: 'button' }, on: { click: function () { self.onWePage(-1); } } }, '上一页'),
                  h('span', { class: 'bhchat-hint', style: { margin: '0 8px' } }, '第 ' + (this.wePage + 1) + ' / ' + pageCount + ' 页'),
                  h('button', { class: 'bhchat-btn bhchat-btn-secondary', attrs: { type: 'button' }, on: { click: function () { self.onWePage(1); } } }, '下一页'),
                ]),
              );
            }
            c.push(
              h('div', { class: 'bhchat-actions' }, [
                h('button', { class: 'bhchat-btn bhchat-btn-secondary', attrs: { type: 'button' }, on: { click: function () { self.onWeSelectPage(true); } } }, '本页全选'),
                h('button', { class: 'bhchat-btn bhchat-btn-secondary', attrs: { type: 'button' }, on: { click: function () { self.onWeSelectPage(false); } } }, '本页全不选'),
                h('button', { class: 'bhchat-btn bhchat-btn-secondary', attrs: { type: 'button' }, on: { click: this.onWeClear } }, '清空选择'),
              ]),
            );
            c.push(
              h('div', { class: 'bhchat-actions' }, [
                h('button', { class: 'bhchat-btn bhchat-btn-primary', attrs: { type: 'button' }, on: { click: this.onImportSelected } }, '导入所选'),
                h('button', { class: 'bhchat-btn bhchat-btn-secondary', attrs: { type: 'button' }, on: { click: this.onCancelImport } }, '取消'),
              ]),
            );
            c.push(h('p', { class: 'bhchat-hint' }, '网页类壁纸已在扫描时跳过；视频类只有开启动态壁纸才会播放。'));
          }

          // 用途
          c.push(h('div', { class: 'cell-title' }, '用途'));
          c.push(
            segmented(
              [
                ['cover', '作背景（推荐）', '图铺满窗口，盖一层主题色遮罩'],
                ['color', '仅取色', '只拿图里的颜色，画布仍是纯色'],
              ],
              this.wallpaperMode,
              function (v) { self.onWallpaperMode(v); },
            ),
          );

          // 轮换（有壁纸就显示）
          if ((this.wallpapers || []).length) {
            c.push(h('div', { class: 'cell-title' }, '轮换'));
            c.push(
              segmented(
                [
                  ['fixed', '固定当前', '一直用当前这张'],
                  ['rotate', '自动轮换', '按下面的方式自动换'],
                ],
                this.wallMode,
                function (v) { self.onWallMode(v); },
              ),
            );
            if (this.wallMode === 'rotate') {
              c.push(h('div', { class: 'cell-title' }, '轮换方式'));
              c.push(
                segmented(
                  [
                    ['random', '随机轮换', '每次随机挑一张，避开当前'],
                    ['sequence', '顺序轮换', '按库里的顺序一张张来'],
                  ],
                  this.rotateOrder,
                  function (v) { self.onRotateOrder(v); },
                ),
              );
              c.push(h('div', { class: 'cell-title' }, '轮换时机'));
              c.push(
                segmented(
                  [
                    ['launch', '每次打开', '启动客户端就换一张'],
                    ['daily', '每日换新', '跨天后第一次启动或运行中跨天'],
                  ],
                  this.rotateWhen,
                  function (v) { self.onRotateWhen(v); },
                ),
              );
              c.push(
                h('div', { class: 'bhchat-actions' }, [
                  h('button', { class: 'bhchat-btn bhchat-btn-secondary', attrs: { type: 'button' }, on: { click: this.onRotateNow } }, '立即换一张'),
                ]),
              );
              if ((this.wallpapers || []).some(function (w) { return w.kind === 'video'; })) {
                c.push(h('p', { class: 'bhchat-hint' }, '视频壁纸同样参与轮换：轮到它时会切到动态播放。'));
              }
            }
          }

          // 视频条目下 settings.wallpaper 是空的，所以这里只判断用途
          if (this.wallpaperMode === 'cover') {
            c.push(h('div', { class: 'cell-title' }, '透明度与虚化'));
            c.push(
              slider('遮罩强度 ' + Math.round(this.wallpaperOpacity * 100) + '%', this.wallpaperOpacity, 0, 1, 0.01, this.onWallpaperOpacity),
            );
            c.push(
              slider('壁纸模糊 ' + this.wallpaperBlur + 'px', this.wallpaperBlur, 0, 40, 1, this.onWallpaperBlur),
            );
            c.push(
              h('div', { class: 'bhchat-list' }, [
                row(
                  '切换壁纸时重新取色',
                  this.wallpaperRecolor ? '换图会更新整套配色' : '只换图，配色保持你现在调的',
                  this.wallpaperRecolor,
                  function () {
                    self.toggleRecolor();
                  },
                ),
              ]),
            );
          }
          return h('div', { class: 'betterheyboxchat-setting-block' }, c);
        }

        // ================================================== 二级：外观
        if (this.page === 'look') {
          c.push(backBar('外观'));
          c.push(
            h('div', { class: 'bhchat-list' }, [
              row('接管画布', this.canvas ? '客户端渐变/房间背景图已隐藏' : '保留客户端背景', this.canvas, function () {
                self.onCanvas();
              }),
            ]),
          );
          c.push(h('div', { class: 'cell-title' }, '面板透明度'));
          c.push(
            h('div', { class: 'bhchat-actions' }, [
              h('button', { class: 'bhchat-btn bhchat-btn-secondary', attrs: { type: 'button' }, on: { click: function () { self.applyOpacityPreset('clear'); } } }, '通透壁纸'),
              h('button', { class: 'bhchat-btn bhchat-btn-secondary', attrs: { type: 'button' }, on: { click: function () { self.applyOpacityPreset('glass'); } } }, '磨砂玻璃'),
              h('button', { class: 'bhchat-btn bhchat-btn-secondary', attrs: { type: 'button' }, on: { click: function () { self.applyOpacityPreset('solid'); } } }, '质感实色'),
            ]),
          );
          c.push(
            slider('面板不透明度 ' + this.panelOpacity + '%（侧栏 / 输入区）', this.panelOpacity, 0, 100, 1,
              this.onOpacity.bind(this, 'panelOpacity')),
          );
          c.push(
            slider('面板毛玻璃 ' + this.panelBlur + 'px', this.panelBlur, 0, 30, 1, this.onPanelBlur),
          );
          c.push(
            h(
              'button',
              { class: 'bhchat-md3-fold', attrs: { type: 'button' }, on: { click: this.toggleMoreOpacity } },
              this.showMoreOpacity
                ? '▾ 收起区域细调'
                : '▸ 展开区域透明度与文字阴影（抽屉 ' + this.drawerOpacity + '% / 顶栏 ' + this.headerOpacity + '% / 共享）',
            ),
          );
          if (this.showMoreOpacity) {
            c.push(
              slider('侧边抽屉 ' + this.drawerOpacity + '%（搜索 / 私聊 / 详情）', this.drawerOpacity, 0, 100, 1,
                this.onOpacity.bind(this, 'drawerOpacity')),
            );
            c.push(
              slider('房间名顶栏 ' + this.headerOpacity + '%', this.headerOpacity, 0, 100, 1,
                this.onOpacity.bind(this, 'headerOpacity')),
            );
            c.push(
              slider('屏幕共享底板 ' + this.shareOpacity + '%', this.shareOpacity, 0, 100, 1,
                this.onOpacity.bind(this, 'shareOpacity')),
            );
            c.push(
              slider('共享操作条 ' + this.shareBarOpacity + '%', this.shareBarOpacity, 0, 100, 1,
                this.onOpacity.bind(this, 'shareBarOpacity')),
            );
            c.push(
              h('div', { class: 'bhchat-list' }, [
                row(
                  '文字保护阴影',
                  this.textShadow ? '壁纸模式为侧栏/聊天/顶栏加极淡阴影，防止高对比背景发虚' : '关闭（保持纯平字形）',
                  this.textShadow,
                  function () {
                    self.toggleTextShadow();
                  },
                ),
              ]),
            );
          }

          c.push(h('div', { class: 'cell-title' }, '房间卡片'));
          c.push(
            segmented(
              [
                ['full', '完整卡片', '横幅大图 + 头像 + 名字 + 工具条'],
                ['compact', '极简卡片', '只留头像和名字，去掉横幅与工具条'],
              ],
              this.roomCard,
              function (v) { self.onRoomCard(v); },
            ),
          );
          c.push(h('div', { class: 'cell-title' }, '观感'));
          c.push(
            segmented(
              [
                ['md3', 'MD3 标准', '分层表面色，强调色用得多'],
                ['telegram', '中性紧凑', '近黑底板 + 药丸输入 + 圆形发送键'],
              ],
              this.look,
              function (v) { self.onLook(v); },
            ),
          );
          c.push(h('div', { class: 'cell-title' }, '左栏选中框'));
          c.push(
            segmented(
              [
                ['ring', '圆形环', '环和圆形头像一致'],
                ['square', '方形环', '环和头像都用圆角方形'],
                ['tint', '仅底色', '不要边框，只提亮块底色'],
              ],
              this.railSelect,
              function (v) { self.onRailSelect(v); },
            ),
          );
          c.push(h('div', { class: 'cell-title' }, '字体'));
          var customFontLabel = this.customFontUrl
            ? '已导入：' + (this.customFontName || '本地字体文件')
            : (this.customFont ? '系统字体：' + this.customFont : '填字体名或导入 .ttf/.otf/.woff2');
          c.push(
            h('div', { class: 'bhchat-md3-custombox' + (this.fontPreset === 'custom' ? ' on' : '') }, [
              h('div', { class: 'bhchat-md3-card-top', on: { click: function () { self.onFontPreset('custom'); } } }, [
                h('span', { class: 'bhchat-md3-card-title' }, '自定义字体入口'),
                h('span', { class: 'bhchat-md3-card-sub' }, customFontLabel),
              ]),
              h('div', { class: 'bhchat-md3-custom-row' }, [
                h('input', {
                  class: 'bhchat-native-input',
                  attrs: { type: 'text', maxlength: '60', placeholder: '输入已安装字体名（如 LXGW WenKai / Maple Mono）' },
                  domProps: { value: this.customFontDraft },
                  on: {
                    input: this.onCustomFontInput,
                    keyup: function (e) {
                      if (e && e.key === 'Enter') self.onApplyCustomFont();
                    },
                  },
                }),
                h(
                  'button',
                  { class: 'bhchat-btn bhchat-btn-primary', attrs: { type: 'button' }, on: { click: this.onApplyCustomFont } },
                  '应用',
                ),
                h(
                  'label',
                  { class: 'bhchat-btn bhchat-btn-secondary', attrs: { title: '支持导入本地 .ttf / .otf / .woff / .woff2 字体文件' } },
                  [
                    '导入字体文件',
                    h('input', {
                      attrs: { type: 'file', accept: '.ttf,.otf,.woff,.woff2', style: 'display:none' },
                      on: { change: this.onFontFile },
                    }),
                  ],
                ),
                this.customFontUrl
                  ? h(
                      'button',
                      { class: 'bhchat-btn bhchat-btn-secondary', attrs: { type: 'button' }, on: { click: this.onClearFontFile } },
                      '清除文件',
                    )
                  : null,
              ]),
            ]),
          );
          c.push(
            h(
              'div',
              { class: 'bhchat-md3-cardgrid' },
              FONT_PRESETS.map(function (fp) {
                var on = self.fontPreset === fp.id;
                return h(
                  'div',
                  { class: 'bhchat-md3-card' + (on ? ' on' : ''), on: { click: function () { self.onFontPreset(fp.id); } } },
                  [
                    h('div', { class: 'bhchat-md3-card-top' }, [
                      h('span', { class: 'bhchat-md3-card-title' }, fp.name),
                      h('span', { class: 'bhchat-md3-radio' + (on ? ' on' : '') }),
                    ]),
                    h('div', { class: 'bhchat-md3-card-sub' }, fp.desc),
                    fp.stack
                      ? h(
                          'div',
                          {
                            class: 'bhchat-md3-card-preview',
                            attrs: { style: 'font-size:13px;color:var(--text-1);font-family:' + fp.stack },
                          },
                          'Aa 123 黑盒语音 MD3',
                        )
                      : null,
                  ],
                );
              }),
            ),
          );
          return h('div', { class: 'betterheyboxchat-setting-block' }, c);
        }

        // ================================================== 二级：图标
        if (this.page === 'icon') {
          c.push(backBar('图标'));
          c.push(
            h('div', { class: 'bhchat-list' }, [
              row(
                '启用图标替换',
                this.iconReplace ? '所有槽位已接管（' + this.slotList.length + ' 处）' : '全部还原成客户端原图标',
                this.iconReplace,
                function () {
                  self.toggleIconReplace();
                },
              ),
            ]),
          );
          c.push(h('div', { class: 'cell-title' }, '预设'));
          if (this.iconPreset === 'custom') {
            c.push(h('p', { class: 'bhchat-hint' }, '当前为自定义组合（可通过下方 图标库 / 风格 / 效果 细调）'));
          }
          var previewColor = iconColorBase();
          var previewIcons = ['settings', 'search', 'notifications', 'mic', 'group'];
          c.push(
            h(
              'div',
              { class: 'bhchat-md3-cardgrid' },
              ICON_PRESETS.map(function (p) {
                var on = self.iconPreset === p.id;
                var strip = previewIcons.map(function (ic) {
                  var svg = svgFor(ic, p.iconFamily, p.style);
                  var m = svg ? maskShape(svg) : '';
                  var glyphStyle =
                    'display:inline-block;width:16px;height:16px;flex:none;background-color:' + previewColor + ';' +
                    (p.iconTreatment === 'gradient'
                      ? 'background-image:linear-gradient(160deg,var(--md3-primary,var(--brand-text,#7dd95e)) 20%,var(--md3-primary-container,var(--md3-primary)) 100%);'
                      : '') +
                    (p.iconTreatment === 'tonal' ? '' : 'margin-right:5px;vertical-align:middle;') +
                    m;
                  var glyph = h('span', { attrs: { style: glyphStyle } });
                  if (p.iconTreatment === 'tonal') {
                    return h(
                      'span',
                      {
                        attrs: {
                          style:
                            'display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;' +
                            'border-radius:50%;background:color-mix(in srgb,var(--md3-primary,var(--brand-text,#7dd95e)) 18%,transparent);' +
                            'margin-right:5px;vertical-align:middle;',
                        },
                      },
                      [glyph],
                    );
                  }
                  return glyph;
                });
                return h(
                  'div',
                  { class: 'bhchat-md3-card' + (on ? ' on' : ''), on: { click: function () { self.onIconPreset(p.id); } } },
                  [
                    h('div', { class: 'bhchat-md3-card-top' }, [
                      h('span', { class: 'bhchat-md3-card-title' }, p.name),
                      h('span', { class: 'bhchat-md3-radio' + (on ? ' on' : '') }),
                    ]),
                    h('div', { class: 'bhchat-md3-card-sub' }, p.desc),
                    h('div', { class: 'bhchat-md3-card-preview' }, strip),
                  ],
                );
              }),
            ),
          );
          c.push(h('div', { class: 'cell-title' }, '图标库'));
          c.push(
            h(
              'div',
              { class: 'bhchat-md3-chipgrid' },
              ICON_PACKS.map(function (pk) {
                var on = self.iconFamily === pk.id;
                return h(
                  'div',
                  { class: 'bhchat-md3-chip' + (on ? ' on' : ''), on: { click: function () { self.onFamily(pk.id); } } },
                  [
                    h('span', { class: 'bhchat-md3-chip-name' }, pk.name),
                    h('span', { class: 'bhchat-md3-chip-sub' }, pk.desc),
                  ],
                );
              }),
            ),
          );
          c.push(h('div', { class: 'cell-title' }, '风格'));
          c.push(
            segmented(
              [
                ['filled', '实心填充', '饱和度高、视觉清晰（Material / Fluent / MingCute 有效）'],
                ['outlined', '轻盈线框', '轻盈轮廓线（Phosphor / Lucide / Pixel 保持自带特色）'],
              ],
              this.style,
              function (v) { self.onStyle(v); },
            ),
          );
          c.push(h('div', { class: 'cell-title' }, '效果'));
          c.push(
            segmented(
              [
                ['plain', '纯色字形', '干净纯色字形'],
                ['tonal', '色调圆底', '工具按钮带主题色圆底'],
                ['gradient', '渐变流光', '160° 主题主色渐变填充'],
              ],
              this.iconTreatment,
              function (v) { self.onTreatment(v); },
            ),
          );
          c.push(h('div', { class: 'cell-title' }, '颜色'));
          c.push(
            segmented(
              [
                ['brand', '跟随主题色', '用 MD3 primary'],
                ['text', '跟随文字色', '和正文一致'],
                ['custom', '自定义色', '用下面这个颜色'],
              ],
              this.colorMode,
              function (v) { self.onColorMode(v); },
            ),
          );
          if (this.colorMode === 'custom') {
            c.push(
              h('div', { class: 'bhchat-field' }, [
                h('span', { class: 'bhchat-field-label' }, '图标颜色'),
                h('input', {
                  class: 'bhchat-native-input',
                  attrs: { type: 'text', maxlength: '7' },
                  domProps: { value: this.customColor },
                  on: { change: this.onCustomColor },
                }),
              ]),
            );
          }
          c.push(slider('字形尺寸 ' + this.glyphPx + 'px', this.glyphPx, 12, 32, 1, function (e) { self.onSize('glyphPx', e, 12, 32); }));
          c.push(slider('块图标 ' + this.blockSize + '%', this.blockSize, 30, 100, 1, function (e) { self.onSize('blockSize', e, 30, 100); }));
          c.push(h('div', { class: 'cell-title' }, '作用范围'));
          c.push(
            segmented(
              [
                ['button', '仅工具按钮', '只换顶栏/工具区按钮里的图标（默认）'],
                ['all', '全站替换', '正文、菜单里的同类图标一起换'],
              ],
              this.scope,
              function (v) { self.onScope(v); },
            ),
          );
          c.push(
            h('div', { class: 'bhchat-actions' }, [
              h(
                'button',
                { class: 'bhchat-btn bhchat-btn-secondary', attrs: { type: 'button' }, on: { click: this.toggleShowSlots } },
                this.showSlots ? '收起槽位开关' : '展开各槽位开关（' + this.slotList.length + ' 处）',
              ),
            ]),
          );
          if (this.showSlots) {
            c.push(
              h(
                'div',
                { class: 'bhchat-list' },
                this.slotList.map(function (s) {
                  var on = self.slots[s.id] !== false;
                  return row(s.label, s.kind, on, function () {
                    self.toggleSlot(s.id);
                  });
                }),
              ),
            );
          }
          return h('div', { class: 'betterheyboxchat-setting-block' }, c);
        }

        // ================================================== 二级：控件
        if (this.page === 'widget') {
          c.push(backBar('控件与动效'));
          c.push(
            h(
              'div',
              { class: 'bhchat-list' },
              [
                ['button', '主按钮', '填充按钮 20px 圆角、状态层'],
                ['icon', '图标按钮', '圆形、悬停淡层'],
                ['list', '列表行', '圆角与悬停'],
                ['input', '输入区', '圆角与焦点环'],
                ['dialog', '弹窗', '圆角与阴影'],
                ['motion', '过渡曲线', '统一 cubic-bezier(.2,0,0,1)'],
                ['__ripple', '按下波纹', '从指尖扩散一圈'],
              ].map(function (r) {
                var key = r[0];
                var on = key === '__ripple' ? !!self.ripple : !!self.comp[key];
                return row(r[1], r[2], on, function () {
                  self.toggleComp(key);
                });
              }),
            ),
          );
          c.push(
            h('div', { class: 'bhchat-list' }, [
              row(
                '左栏快捷入口',
                this.railEntry ? '左侧竖栏有调色盘按钮，点开就是本面板' : '不加按钮，从 设置 → 插件 → 设置 进入',
                this.railEntry,
                function () {
                  self.toggleRailEntry();
                },
              ),
            ]),
          );
          c.push(
            h('div', { class: 'bhchat-actions' }, [
              h('button', { class: 'bhchat-btn bhchat-btn-secondary', attrs: { type: 'button' }, on: { click: this.onReset } }, '恢复默认设置'),
            ]),
          );
          if (this.status) c.push(h('p', { class: 'bhchat-hint' }, this.status));
          return h('div', { class: 'betterheyboxchat-setting-block' }, c);
        }

        return h('div', { class: 'betterheyboxchat-setting-block' }, c);
      },
    };
  }

  // -------------------------------------------------------------- 启动

  function activate() {
    window.BHChat.registerPanel({ id: PLUGIN_ID, title: 'MD3 Wallpaper', component: buildPanel() });
    loadConf().then(function () {
      return refresh();
    }).then(function () {
      // 每次打开都轮换 / 没有生效图时兜底（只轮换一次）
      return maybeRotate(false).then(function (rotated) {
        return rotated ? true : restoreActiveWall();
      });
    });
    // 每日轮换：每 10 分钟看一眼日期，跨天就换
    try {
      if (rotateTimer) clearInterval(rotateTimer);
      rotateTimer = setInterval(function () {
        if (settings.wallMode === 'rotate' && settings.rotateWhen === 'daily' && settings.rotateAt !== todayStr()) {
          maybeRotate(false);
        }
      }, 600000);
    } catch (err) {
      /* 忽略 */
    }
    window.BHChat.md3Skin = {
      get: function () {
        return {
          enabled: settings.enabled,
          seed: settings.seed,
          variant: settings.variant,
          seedMode: settings.seedMode,
          seedPick: settings.seedPick,
          themeLock: settings.themeLock,
          canvas: settings.canvas,
          look: settings.look,
          railSelect: settings.railSelect,
          fontPreset: settings.fontPreset,
          customFont: settings.customFont,
          customFontUrl: settings.customFontUrl,
          customFontName: settings.customFontName,
          iconPreset: settings.iconPreset,
          iconFamily: settings.iconFamily,
          iconTreatment: settings.iconTreatment,
          style: settings.style,
          scope: settings.scope,
          colorMode: settings.colorMode,
          glyphPx: settings.glyphPx,
          blockSize: settings.blockSize,
          comp: Object.assign({}, settings.comp),
          slots: Object.assign({}, settings.slots),
          wallpaper: settings.wallpaper,
          wallpapers: (settings.wallpapers || []).map(function (w) {
            return {
              id: w.id,
              name: w.name,
              seed: w.seed,
              size: w.size,
              thumb: w.thumb || '',
              kind: w.kind || 'image',
              src: w.src || '',
            };
          }),
          activeWallId: settings.activeWallId,
          wallMode: settings.wallMode,
          rotateOrder: settings.rotateOrder,
          rotateWhen: settings.rotateWhen,
          wallpaperMode: settings.wallpaperMode,
          wallpaperOpacity: settings.wallpaperOpacity,
          wallpaperBlur: settings.wallpaperBlur,
          wallpaperPos: settings.wallpaperPos,
          dynWallpaper: settings.dynWallpaper,
          pauseOnBlur: settings.pauseOnBlur,
          weRoot: settings.weRoot,
          wallpaperRecolor: settings.wallpaperRecolor,
          panelBlur: settings.panelBlur,
          textShadow: settings.textShadow,
          iconReplace: settings.iconReplace,
          panelOpacity: settings.panelOpacity,
          wallpaperQuality: settings.wallpaperQuality,
          roomCard: settings.roomCard,
          railEntry: settings.railEntry,
          headerOpacity: settings.headerOpacity,
          drawerOpacity: settings.drawerOpacity,
          shareOpacity: settings.shareOpacity,
          shareBarOpacity: settings.shareBarOpacity,
          accentBoost: settings.accentBoost,
          bgChroma: settings.bgChroma,
          bgBright: settings.bgBright,
        };
      },
      // apply(patch)：改配置并重算；css()：只取当前 CSS（调试/测试用）
      apply: function (patch) {
        return saveConf(patch);
      },
      render: apply,
      css: buildCSS,
      presets: function () {
        return PRESETS.slice();
      },
      variants: function () {
        return Object.keys(VARIANTS).map(function (k) {
          return { id: k, name: VARIANTS[k].name };
        });
      },
      fontPresets: function () {
        return FONT_PRESETS.map(function (p) {
          return { id: p.id, name: p.name };
        });
      },
      icons: function () {
        return Object.keys(ICON_SETS.material);
      },
      iconPacks: function () {
        return ICON_PACKS.map(function (p) {
          return { id: p.id, name: p.name };
        });
      },
      iconPresets: function () {
        return ICON_PRESETS.map(function (p) {
          return { id: p.id, name: p.name };
        });
      },
      iconSetCount: function () {
        var total = 0;
        Object.keys(ICON_SETS).forEach(function (fam) {
          Object.keys(ICON_SETS[fam]).forEach(function (ic) {
            total += (ICON_SETS[fam][ic] || []).length;
          });
        });
        return total;
      },
      current: function () {
        return current;
      },
      // 壁纸库
      rotate: rotateWallpaper,
      rotateIfDue: maybeRotate,
      addWallpaper: addWallpaper,
      removeWallpaper: removeWallpaper,
      removeWallpapers: removeWallpapers,
      moveWallpaper: moveWallpaper,
      detectRivals: detectActiveRivals,
      useWallpaper: activateWallpaper,
      restoreWallpaper: restoreActiveWall,
      readWallpaper: readWallData,
      scanEngine: scanEngineByPath,
      _seedInfo: function (hex) {
        var rgb = parseHex(hex);
        var lch = labToLch(rgbToLab(rgb));
        return { lch: lch, hsl: rgbToHsl(rgb) };
      },
      extractWallpaperSeed: extractSeedFromImage,
      compressWallpaper: compressWallpaper,
    };
    console.log('[BetterHeyboxChat] md3-skin v1.31.3 已启动，主题色: ' + (current.seed || '未定'));
  }

  if (window.BHChat) {
    window.BHChat.onReady(activate);
  } else {
    console.warn('[BetterHeyboxChat] md3-skin: 找不到 BHChat');
  }
})();
