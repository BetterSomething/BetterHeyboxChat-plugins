# BetterHeyboxChat-plugins

黑盒语音增强框架 [BetterHeyboxChat](https://github.com/BetterSomething/BetterHeyboxChat) 的插件仓库  
BHC 从本仓拉取 `registry.json`，用户点安装后再下载对应插件文件夹。

以下列出部分库内已有的插件

| id | 名称 |
| --- | --- |
| `custom-room-bg` | 自定义房间背景 |
| `channel-tts` | 频道文字消息 TTS |
| `misc-fix` | 杂项修复（语音包收藏刷新、设备列表溢出修复、官方接口签名补全、热更新与窗口假死修复） |
| `screen-share-danmaku` | 屏幕共享增强 |
| `block-update` | 屏蔽客户端更新 |
| `official-room-deco` | 强制上传房间自定义背景 |
| `export-credentials` | 用户凭据导出 |
| `heybox-dev-mcp` | 开发调试 MCP |
| `heybox-bbs` | 社区功能补全 |
| `perf-tune` | 性能优化（进房加速、长聊天防卡顿、后台省内存与 EcoQoS 省电） |
| `md3-skin` | MD3 Wallpaper（社区投稿 Material You 皮肤） |

## 投稿

1. 新建目录 `your-plugin/`（目录名必须等于插件 `id`，小写字母、数字和连字符）。
2. 放入 `manifest.json` 和入口 `index.js`（可选 `style.css`，额外文件写在 manifest 的 `files` 数组里；纯前端插件推荐接入 `BHChat.definePlugin({ mount(ctx), unmount() })` 支持免重启热插拔，如需重启生效可标注 `"requiresRestart": true`，或显式标注 `"hotReload": true`）。
3. 在根目录 `registry.json` 的 `plugins` 数组增加一项（id / name / version / author / desc / minClientVersion）。
4. 发 Pull Request。

`desc` 最多 100 字纯文本，不要写 HTML。  
不要覆盖框架内置插件 id（仅 `marketplace`）。

同一份插件必须兼容黑盒语音 **1.56.0 及以上**（与框架 `MIN_SUPPORTED_CLIENT_VERSION` 对齐；框架不设版本上限，官方发新版后可自动探测安装）。`minClientVersion` 是下限，不是只支持这一版。新 API 先探测是否存在再调用；官方导出可能被删掉（1.59.0 删了 `decorate` 模块的 `lI`），这种情况要给出降级结果，不要直接 reject。不要写死 webpack 数字 ID，也不要在说明里写仅某某版本。细则见框架仓 [docs/09-plugin-dev.md](https://github.com/BetterSomething/BetterHeyboxChat/blob/main/docs/09-plugin-dev.md) 的版本兼容部分。

如果用 AI 编程工具辅助写插件或排查客户端问题，可以直接挂入主仓的 [bhc-plugin-dev Skill](https://github.com/BetterSomething/BetterHeyboxChat/blob/main/bhc-plugin-dev-skill/SKILL.md) 和本仓的 [heybox-dev-mcp Skill](./heybox-dev-mcp/SKILL.md)。

## 客户端拉取地址

```
https://raw.githubusercontent.com/BetterSomething/BetterHeyboxChat-plugins/main/registry.json
```

## 开源协议

本仓库基于 [MIT License](LICENSE) 开源；除非插件目录内另有独立声明，否则投稿至本仓库的插件均按 MIT 协议分发。
