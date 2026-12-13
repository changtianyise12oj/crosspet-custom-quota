# CrossPet Relay Bridge: 通用中转站余额查询 & Pi Coding Agent 多模型联动

为开源桌宠 [CrossPet](https://github.com/lokicorvus/crosspet) 补齐两项实用能力，**无需修改或重新编译 `CrossPet.exe`**，升级 CrossPet 本体后一键恢复即可继续使用：

1. **自定义任意中转站余额显示**：支持填写任意自定义 Base URL，兼容 **Sub2API / PixelAPI**、**New-API / One-API**、**OpenAI Billing 兼容站**、**OpenRouter** 以及**自定义 JSON 路径**，支持同时挂载多个中转站，并在 CrossPet「设置 → 额度」提供独立开关。
2. **Pi Coding Agent 多模型自动换宠**：按 Pi 当前调用的模型自动切换 CrossPet 对应角色（GPT / Claude / Gemini / DeepSeek / GLM / Kimi / Grok / MiniMax / Qwen / Doubao），支持工具动作、多会话与多桌宠模式，并在「设置 → 接入 AI」展示实时接入状态。

---

## 目录结构

```text
crosspet-relay-bridge/
├── daemon/
│   ├── adapters.mjs                # 多中转站余额接口适配器（auto/sub2api/newapi/openai-billing/openrouter/custom）
│   └── relay-quota-daemon.mjs      # 零依赖 Node.js 轮询守护（支持 --once / --watch / --follow <进程名>）
├── crosspet-web/
│   ├── relay-quota.js              # CrossPet 桌宠底栏余额渲染外挂（存放于 %LOCALAPPDATA%\CrossPet\）
│   └── relay-settings.js           # CrossPet 设置页外挂（「接入 AI」Pi 状态 + 「额度」各站开关）
├── pi-extension/
│   └── crosspet-bridge.ts          # Pi Coding Agent 扩展（多模型换宠 + 自动触发余额刷新）
├── config/
│   └── relay-quota.config.example.json  # 多中转站配置模板
├── scripts/
│   ├── install.ps1                 # Windows 一键安装 / CrossPet 升级后一键恢复补丁（PowerShell 5.1 兼容）
│   └── uninstall.ps1               # Windows 一键卸载并还原 HTML
└── test/
    └── adapters.test.mjs           # 适配器与配置解析单元测试
```

---

## 支持的中转站类型（`type`）

| `type` | 适用中转站 | 查询端点 | 说明 |
| --- | --- | --- | --- |
| `auto`（默认） | 绝大多数中转站 | 按顺序自动探测下面 4 种接口 | 推荐，填 `baseUrl` 和 Key 即可 |
| `sub2api` | Sub2API / PixelAPI 等 | `GET <baseUrl>/v1/usage` | 直接读取 `remaining` 与 `unit` |
| `newapi` / `oneapi` | New-API / One-API 及其二开 | `GET <baseUrl>/api/usage/token/` | 按 `quotaPerUnit`（默认 `500000`）折算 |
| `openai-billing` | OpenAI Billing 兼容中转 | `GET <baseUrl>/v1/dashboard/billing/subscription` + `usage` | 计算 `hard_limit_usd - total_usage/100` |
| `openrouter` | OpenRouter | `GET <baseUrl>/api/v1/credits` | 计算 `total_credits - total_usage` |
| `custom` | 任意自定义 JSON 接口 | 自定义 `endpoint` + `valuePath` | 支持点路径取值、倍率换算与自定义币种 |

---

## 快速开始（Windows）

### 1. 运行安装脚本

在仓库根目录打开 PowerShell：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

可选参数：
- `-InstallPiExtension`：同时安装 Pi Coding Agent 扩展到 `$env:PI_CODING_AGENT_DIR\extensions\`（默认 `~/.pi/agent/extensions/`）
- `-PiAgentDir "D:\PiAgent\agent"`：自定义 Pi 配置目录（隔离部署时使用）
- `-SkipRestart`：安装完暂不自动重启 `CrossPet.exe`

安装脚本会自动完成：
1. 将 `relay-quota.js`、`relay-settings.js` 与 `daemon/` 复制到 `%LOCALAPPDATA%\CrossPet\relay-bridge\`（持久化目录，CrossPet 升级不会删除）；
2. 若尚无配置文件，自动生成 `%LOCALAPPDATA%\CrossPet\relay-quota.config.json` 模板；
3. 在 CrossPet 的 `web\index.html` 与 `web\settings.html` 的 `</body>` 前各注入 1 行 `<script>` 标签（无 BOM UTF-8），不修改 `CrossPet.exe` 二进制。

### 2. 配置你的中转站

编辑 `%LOCALAPPDATA%\CrossPet\relay-quota.config.json`（参考 [`config/relay-quota.config.example.json`](./config/relay-quota.config.example.json)）：

```json
{
  "pollIntervalSec": 60,
  "relays": [
    {
      "id": "my-relay",
      "name": "MyRelay",
      "baseUrl": "https://api.example.com",
      "type": "auto",
      "apiKeyEnv": "MY_RELAY_API_KEY",
      "currency": "CNY",
      "lowThreshold": 1,
      "proxy": "direct"
    }
  ]
}
```

**凭据安全读取方式（四选一，前端页面永不接触任何 API Key）**：
- `apiKeyEnv`：从环境变量读取（推荐）
- `authJsonPath` + `authJsonProvider`：直接复用 Pi 的 `auth.json` 条目（无需重复填 Key）
- `credentialsYamlPath` + `credentialsYamlKey`：直接复用 DSH 的 `.credentials.yaml` `refs` 条目
- `apiKey`：直接写入本地配置文件（仅存本机，勿提交到任何仓库）

### 3. 启动余额查询

```powershell
# 单次测试查询（立刻输出各站余额并写入 state\relay-quota.json）
node "%LOCALAPPDATA%\CrossPet\relay-bridge\daemon\relay-quota-daemon.mjs" --once

# 后台常驻轮询（每 60 秒更新一次）
node "%LOCALAPPDATA%\CrossPet\relay-bridge\daemon\relay-quota-daemon.mjs" --watch

# 跟随宿主进程（例如 T3 Code / CrossPet）同生共死
node "%LOCALAPPDATA%\CrossPet\relay-bridge\daemon\relay-quota-daemon.mjs" --watch --follow "CrossPet.exe"
```

---

## 工作原理与安全性

- **零额外本地端口**：CrossPet 原生将 `%LOCALAPPDATA%\CrossPet\` 映射为 `https://crosspet.data/` 并带 `Access-Control-Allow-Origin: https://crosspet.app`。守护进程将脱敏后的纯余额数字写入 `%LOCALAPPDATA%\CrossPet\state\relay-quota.json`，前端通过同源虚拟域名直接读取，零端口占用、零密钥暴露。
- **跨窗口开关实时同步**：`settings.html` 与 `index.html` 同属 `https://crosspet.app`，设置页拨动各中转站开关后通过 `localStorage` 秒级联动桌宠显隐。
- **CrossPet 升级后恢复**：CrossPet 官方升级只会覆盖 `Programs\CrossPet\web\`，不会删除 `%LOCALAPPDATA%\CrossPet\` 中的配置与脚本；升级完成后重跑一次 `.\scripts\install.ps1` 即可恢复那 2 行 `<script>` 挂载。

---

## 卸载

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\uninstall.ps1
```

默认仅移除 `index.html` / `settings.html` 的挂载行并清理脚本，保留你的 `relay-quota.config.json`（如需彻底删除配置请加 `-RemoveConfig`）。

---

## 许可协议

[MIT License](./LICENSE)
