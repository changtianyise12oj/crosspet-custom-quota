# CrossPet Custom Quota: 通用自定义 API 额度查询插件

为开源桌宠 [CrossPet](https://github.com/lokicorvus/crosspet) 添加**自定义 API 额度 / 余额查询与显示**能力，适用于 CrossPet 本体暂未内置的各类 AI 服务提供商（包括独立/小厂官方直连 API、模型聚合平台、自建网关以及第三方兼容中转站），**无需修改或重新编译 `CrossPet.exe`**，升级 CrossPet 本体后一键恢复即可继续使用。

- **任意自定义 Base URL**：内置常见余额协议适配器，并支持 `custom` 模式通过自定义接口路径、自定义请求头与 JSON 点路径解析任意厂商的余额接口；
- **多服务商同时挂载**：支持一次配置多个 API 账号，在 CrossPet 桌宠底栏实时展示余额，并在「设置 → 额度」提供各站总开关与「仅在使用时显示」二级开关（切去其他 AI 或渠道时自动隐藏）；
- **零额外本地端口、零前端密钥暴露**：仅后台守护进程读取凭据，前端只读取脱敏后的余额数字，不消耗模型额度。

---

## 目录结构

```text
crosspet-custom-quota/
├── daemon/
│   ├── adapters.mjs                      # 多协议额度接口适配器（auto/openrouter/sub2api/newapi/openai-billing/custom）
│   └── custom-quota-daemon.mjs           # 零依赖 Node.js 轮询守护（支持 --once / --watch / --follow <进程名>）
├── crosspet-web/
│   ├── custom-quota.js                   # CrossPet 桌宠底栏额度渲染外挂（安装到 Programs\CrossPet\web\custom-quota\）
│   └── custom-quota-settings.js          # CrossPet「设置 → 额度」独立显隐开关外挂
├── config/
│   └── custom-quota.config.example.json  # 多服务商配置模板
├── scripts/
│   ├── install.ps1                       # Windows 一键安装 / CrossPet 升级后一键恢复补丁（PowerShell 5.1 兼容）
│   └── uninstall.ps1                     # Windows 一键卸载并还原 HTML
└── test/
    └── adapters.test.mjs                 # 适配器单元测试
```

---

## 支持的接口协议（`type`）

| `type` | 适用服务类型 | 查询端点 | 说明 |
| --- | --- | --- | --- |
| `auto`（默认） | 常见兼容接口 | 按顺序自动探测下述 4 种标准协议 | 填 `baseUrl` 和 Key 即可自动匹配 |
| `custom` | 任意独立厂商 / 小厂官方 API / 自建接口 | 自定义 `endpoint` + `valuePath` | 支持 JSON 点路径取值、倍率换算（`divisor`）、自定义 `headers` 与币种 |
| `openrouter` | OpenRouter | `GET <baseUrl>/api/v1/credits` | 计算 `total_credits - total_usage` |
| `sub2api` | Sub2API 等兼容服务 | `GET <baseUrl>/v1/usage` | 直接读取 `remaining` 与 `unit` |
| `newapi` / `oneapi` | New-API / One-API 及其二开网关 | `GET <baseUrl>/api/usage/token/` | 按 `quotaPerUnit`（默认 `500000`）折算 |
| `openai-billing` | OpenAI Billing 兼容接口 | `GET <baseUrl>/v1/dashboard/billing/subscription` + `usage` | 计算 `hard_limit_usd - total_usage/100` |

---

## 快速开始（Windows）

### 1. 运行安装脚本

在仓库根目录打开 PowerShell：

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install.ps1
```

可选参数：
- `-CrossPetInstallDir "<路径>"`：手动指定 CrossPet 安装目录（默认自动读取 `windows-install-path.txt`）
- `-SkipRestart`：安装完暂不自动重启 `CrossPet.exe`

安装脚本会自动完成：
1. 将守护进程 `daemon/` 复制到 `%LOCALAPPDATA%\CrossPet\custom-quota\daemon\`（持久化目录，CrossPet 升级不会删除）；
2. 将前端外挂 `custom-quota.js` 与 `custom-quota-settings.js` 复制到 `<CrossPet安装目录>\web\custom-quota\`（同源 `https://crosspet.app/`）；
3. 若尚无配置文件，自动生成 `%LOCALAPPDATA%\CrossPet\custom-quota.config.json` 模板；
4. 在 CrossPet 的 `web\index.html` 与 `web\settings.html` 的 `</body>` 前各注入 1 行 `<script>` 标签（无 BOM UTF-8），不修改 `CrossPet.exe` 二进制。

### 2. 配置自定义 API

编辑 `%LOCALAPPDATA%\CrossPet\custom-quota.config.json`（参考 [`config/custom-quota.config.example.json`](./config/custom-quota.config.example.json)）：

```json
{
  "pollIntervalSec": 60,
  "providers": [
    {
      "id": "my-provider",
      "name": "MyProvider",
      "baseUrl": "https://api.provider.example.com",
      "type": "custom",
      "endpoint": "/v1/user/balance",
      "valuePath": "data.balance",
      "divisor": 1,
      "apiKeyEnv": "MY_PROVIDER_API_KEY",
      "matchProviders": ["my-provider", "my-provider-openai"],
      "onlyWhenActive": true,
      "currency": "CNY",
      "lowThreshold": 5,
      "proxy": "direct"
    }
  ]
}
```

**凭据安全读取方式（四选一，前端页面永不接触任何 API Key）**：
- `apiKeyEnv`：从环境变量读取（推荐）
- `authJsonPath` + `authJsonProvider`：直接复用 Pi 等工具的 `auth.json` 条目（无需重复填 Key）
- `credentialsYamlPath` + `credentialsYamlKey`：直接复用 DSH 的 `.credentials.yaml` `refs` 条目
- `apiKey`：直接写入本地配置文件（仅存本机，勿提交到任何仓库）

若目标厂商不使用 `Authorization: Bearer <key>`，可在对应项中配置 `"headers": { "X-API-Key": "..." }` 覆盖认证头。

### 3. 启动额度查询

```powershell
# 单次测试查询（立刻输出各项余额并写入 state\custom-quota.json）
node "%LOCALAPPDATA%\CrossPet\custom-quota\daemon\custom-quota-daemon.mjs" --once

# 后台常驻轮询（每 60 秒更新一次）
node "%LOCALAPPDATA%\CrossPet\custom-quota\daemon\custom-quota-daemon.mjs" --watch

# 跟随宿主进程（例如 CrossPet）同生共死
node "%LOCALAPPDATA%\CrossPet\custom-quota\daemon\custom-quota-daemon.mjs" --watch --follow "CrossPet.exe"
```

---

## 工作原理与安全性

- **零额外本地端口**：CrossPet 本体对 `https://crosspet.data/*` 仅放行角色图片（PNG/WebP），而 `https://crosspet.app/` 直接映射 `<CrossPet安装目录>\web\` 且无额外拦截。守护进程将脱敏后的纯余额数字写入 `%LOCALAPPDATA%\CrossPet\state\custom-quota.json` 并同步镜像到 `web\custom-quota\state.json`，前端通过同源相对路径直接读取，零端口占用、零 CORS、零密钥暴露。
- **跨窗口开关实时同步**：`settings.html` 与 `index.html` 同属 `https://crosspet.app`，设置页拨动各 API 开关后通过 `localStorage` 秒级联动桌宠显隐。
- **CrossPet 升级后恢复**：CrossPet 官方升级只会覆盖 `Programs\CrossPet\web\`，不会删除 `%LOCALAPPDATA%\CrossPet\` 中的配置与守护脚本；升级完成后重跑一次 `.\scripts\install.ps1` 即可自动恢复前端外挂与挂载行。

---

## 卸载

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\uninstall.ps1
```

默认仅移除 `index.html` / `settings.html` 的挂载行并清理插件文件，保留你的 `custom-quota.config.json`（如需彻底删除配置请加 `-RemoveConfig`）。

---

## 相关项目

- [crosspet-pi-bridge](https://github.com/changtianyise12oj/crosspet-pi-bridge)：Pi Coding Agent × CrossPet 多模型自动换宠与设置页接入状态联动插件（可与本项目独立安装或无缝共存）。

---

## 许可协议

[MIT License](./LICENSE)
