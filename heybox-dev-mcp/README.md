# 开发调试 MCP (`heybox-dev-mcp`)

给各类 Agent 用的黑盒语音 MCP 插件：黑盒渲染进程开 `127.0.0.1` HTTP，`mcp-server.mjs` 走标准 **MCP stdio**（兼容换行 JSON 和 `Content-Length`）或可选 `--http` 转过去。


## 安装

1. 在市场（或本地调试仓）装好 `heybox-dev-mcp`，重启黑盒。
2. 右下角出现 BHC 角标后，桥会把端口和动态 token 写进 `{dataRoot}/heybox-dev-mcp.json`（默认 `%APPDATA%\BetterHeyboxChat\`）。
3. 到 **设置 → BetterHeyboxChat → 已安装插件 → 开发调试 MCP → 设置** 选对应客户端格式复制配置，或者直接按下面模板填：

### 通用 JSON (`mcpServers`)

Cursor、Claude Desktop、Claude Code (`.mcp.json`)、Windsurf、Cline、Roo Code、Antigravity、BaoCode、Cherry Studio 都用这个：

```json
{
  "mcpServers": {
    "heybox-dev": {
      "command": "node",
      "args": ["%APPDATA%\\BetterHeyboxChat\\plugins\\heybox-dev-mcp\\mcp-server.mjs"]
    }
  }
}
```

> `args` 里填实际绝对路径（插件设置页点「复制配置」会自动带出）。

### VS Code (`.vscode/mcp.json`)

```json
{
  "servers": {
    "heybox-dev": {
      "type": "stdio",
      "command": "node",
      "args": ["C:\\Users\\<用户名>\\AppData\\Roaming\\BetterHeyboxChat\\plugins\\heybox-dev-mcp\\mcp-server.mjs"]
    }
  }
}
```

### OpenAI Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.heybox-dev]
command = "node"
args = ["C:\\Users\\<用户名>\\AppData\\Roaming\\BetterHeyboxChat\\plugins\\heybox-dev-mcp\\mcp-server.mjs"]
```

### CLI 添加与自检

```bash
# Claude Code
claude mcp add heybox-dev -- node "C:\Users\<用户名>\AppData\Roaming\BetterHeyboxChat\plugins\heybox-dev-mcp\mcp-server.mjs"

# Codex
codex mcp add heybox-dev -- node "C:\Users\<用户名>\AppData\Roaming\BetterHeyboxChat\plugins\heybox-dev-mcp\mcp-server.mjs"

# 测握手和桥通不通
node "...\heybox-dev-mcp\mcp-server.mjs" --check

# 打印指定格式配置（standard | entry | vscode | codex | cli | http）
node "...\heybox-dev-mcp\mcp-server.mjs" --config standard

# 可选：开本地 Streamable HTTP（只听 127.0.0.1）
node "...\heybox-dev-mcp\mcp-server.mjs" --http 19223
```

可选环境变量：`BETTERHEYBOXCHAT_PROFILE`、`HEYBOX_DEV_MCP_HANDSHAKE`、`HEYBOX_DEV_MCP_URL`、`HEYBOX_DEV_MCP_TOKEN`、`HEYBOX_CDP_PORT`。

> 想让 Agent 按固定顺序先探状态再查 DOM/Vuex/webpack，可以把同目录下的 [SKILL.md](./SKILL.md) 放进你的 Agent Skills。

## 工具清单

| 工具 | 只读 | 用途 |
| --- | --- | --- |
| `heybox_status` | 是 | 看桥通不通、当前房间、Vue/Vuex 和 BHChat 版本 |
| `heybox_eval` / `heybox_eval_file` | 否 | 在渲染进程跑 JS（表达式、语句或本机 JS 文件） |
| `heybox_env` | 是 | 看 location、版本、`ELECTRON_ENV`、`process.env`（已打码） |
| `heybox_vuex` | 是 | 读 `BHChat.mapState` 或按路径查 `store.state`（已打码） |
| `heybox_webpack_search` / `_ids` / `_require` | 搜索只读 | 搜 webpack 源码/导出、列模块 ID 或看导出键 |
| `heybox_dom` | 是 | `querySelectorAll` 查 DOM（`summary` / `attrs` / `html`） |
| `heybox_console` / `heybox_network` | 是 | 看挂钩后的近期控制台输出和 fetch/XHR（已打码） |
| `heybox_plugins` / `heybox_storage` / `heybox_paths` | 是 | 看插件列表、存储键（已打码）和数据目录 |
| `heybox_open_devtools` | 否 | 打开原生 DevTools（F12） |
| `heybox_cdp_targets` / `heybox_cdp_eval` | 探测只读 | 仅当客户端带 `--remote-debugging-port` 启动时走 CDP |
