# dsh-clip-temp 实现细节

本文记录包的契约、运行时行为、稳定标识和验证边界，面向维护者；用户安装与使用说明见仓库根目录的 [README](../README.md)。

## 1. 包契约（DSH manifestVersion 1）

当前版本为 `0.1.0`，是正式插件的首个发布版本。此前的 `1.2.x` 是 `@local/clip-temp` 本地原型的迭代号，不属于正式包的发布线。这是一个 **package-root bundle**，不需要把源码复制进 DSH profile，也不包含构建步骤。

| 声明 | 值 / 作用 |
|---|---|
| `name` | `dsh-clip-temp`，与 Host、浏览器模块名一致 |
| `type` | `module`（ESM） |
| `exports["."]` | `./index.js`，Host 插件入口 |
| `exports["./client"]` | `./client.js`，Web 客户端入口 |
| `exports["./locale/*.json"]` | 插件管理中英文显示文案 |
| `exports["./icon"]` | `./icon.svg`，透明背景剪贴板图标 |
| `dsh.manifestVersion` | `1` |
| `dsh.bundle.patch` | `./cordis.patch.yml` |
| `dsh.client.platform` | `web` |
| `dsh.client.immediately` | `true` |
| `dsh.client.inject` | `@deepseek-ai/dsh-client-ui-conversation` |
| `engines.dsh` | `>=0.3.0-rc.3 <1.0.0-0` |
| `engines.node` | `>=20` |
| `publishConfig.access` | `public`，方便以后由维护者显式发布 |
| `license` | `MIT` |

仓库里的 `cordis.patch.yml` 只插入本包自己的 `dsh-clip-temp` 行，使用便携默认配置，不含任何开发机目录。安装和用户级配置由 DSH Plugin Manager 管理；插件代码不会修改用户的 profile，也不要求用户手工合并补丁。

`files` 白名单发布运行所需文件；`tests/`、`AGENTS.md`、`.gitignore` 等开发文件不进入 npm tarball。README、LICENSE 由 npm 自动包含。包内没有第三方 runtime 依赖，React 与 DSH 会话 UI 包由宿主的模块加载器/客户端包提供。

安装入口支持 DSH CLI 的 `dsh plugin --profile <name> add <package-or-path>`：从本地 clone 安装时，profile 写入 `link:` 依赖并把 `dsh-clip-temp` 追加到 `dsh.profile.bundles`；从 npm 安装时使用包名 `dsh-clip-temp`。当前 npm 尚未发布，需维护者登录后显式发布，本文不把 npm 安装声称为当前可用。安装范围受 `engines.dsh` 门禁约束，低于 `0.3.0-rc.3` 的 DSH CLI 会拒绝该包。

## 2. 运行时结构

### Host 半（`index.js`）

- `export const name = 'dsh-clip-temp'` 和 `export function apply(ctx, config = {})`。
- 取得 DSH 的 `webServer` 服务，以 `exact` 路由方式注册 `/api-clip-temp/*`；支持 `ctx.inject(['webServer'], …)`，并用 `ctx.effect(..., 'clip-temp: lifecycle')` 释放路由。
- 用 `node:fs/promises`、`node:crypto`、`node:os`、`node:path` 实现本地文件操作，不发起网络请求。
- 通过 DSH 的 `subprocess` 服务调用 `explorer.exe <TXT 路径>` 打开文件；子进程生成失败或服务不可用时返回结构化错误。

### Web 半（`client.js`）

- 通过宿主模块加载器注册 id 为 `dsh-clip-temp` 的客户端模块，使用宿主提供的 `react`。
- `inject: ['slots', 'inputTriggers']`；在 `document` 的 capture 阶段监听 `paste`。只处理长 **纯文本**，粘贴的文件/图片直接放行给 DSH 原生附件流程。
- 用 `inputTriggers.registerSource(source)` 注册内部 `source = 'clip-temp'` 的引用源；草稿胶囊由 `conversation.input.overlay` 插槽渲染，注册 id 为 `dsh-clip-temp`、`order: 60`。
- 草稿里的胶囊是按引用出现的：点击胶囊可预览/编辑，`Ctrl+S` 保存；胶囊上的 `×` 调用草稿引用移除逻辑，只从当前草稿去掉引用节点和分隔空格，不发送 `/api-clip-temp/delete`，也不删除磁盘文件。
- 提交消息时，codec 的 `serialize` 先调用 `/api-clip-temp/pin`。成功后才把引用序列化为 Host 返回的原生 `@file` mention；固定失败会让发送失败，不会悄悄回退为内联全文或失效路径。
- 同一草稿只显示仍属于本输入框引用的胶囊；发送或退格移除后对应条目自动消失。阈值与已存标签从本地 `/list` 路由刷新。

## 3. 稳定标识与兼容边界

正式版 `0.1.0` 承接原型后期的改名，把 DSH 公共身份统一为 `dsh-clip-temp`：

| 位置 | 0.1.0 值 |
|---|---|
| npm 包名 | `dsh-clip-temp` |
| Host `name` | `dsh-clip-temp` |
| Web 模块 id / plugin `name` | `dsh-clip-temp` |
| overlay slot 注册 id | `dsh-clip-temp` |
| bundle 行 id | `dsh-clip-temp` |

以下标识属于**数据格式或运行时协议**，迁移时故意保持不变，避免旧快照、旧草稿引用和样式失效：

| 标识 | 值 / 说明 |
|---|---|
| HTTP 路由前缀 | `/api-clip-temp/*` |
| 文件命名 | `clip-YYYYMMDD-HHmmss-<hash4>[-n].txt` |
| 同目录元数据 | `.clip-temp-meta.json`，schema `version: 2` |
| 引用 source | `clip-temp`（草稿里 `reference.source` 的值） |
| CSS 类/effect 标签前缀 | `ct-` / `clip-temp:` 系列 |

从旧的 `@local/clip-temp` 迁移时，两者会解析旧草稿引用并读取相同的数据格式；但两个插件同时启用会重复处理一次粘贴。因此应先禁用或卸载旧本地插件，再启用本包。旧快照和旧标签不会被安装动作移动或删除。

## 4. 配置

`cordis.patch.yml` 中的默认值：

| 键 | 默认 | 语义 |
|---|---|---|
| `threshold` | `500` | 触发快照的最小 trimmed 字符数；按 Unicode code point（`Array.from`）计数 |
| `maxKeep` | `200` | 最多保留的**未固定**快照数；至少为 1 |
| `enabled` | `true` | 为 `false` 时不创建新快照；读取、固定、发送引用等已有数据路径不受影响 |
| `rootDir` | 空 | 空值使用 `os.tmpdir()`；非空时才按绝对/相对路径解析为用户指定根目录 |
| `dir` | 空 | `rootDir` 下的可选相对子目录，空值直接写入根目录 |

实际保存目录按运行时用户解析：

- Windows 默认通常是 `%LOCALAPPDATA%\Temp`；
- 其他平台为该系统的 `os.tmpdir()`；
- 自定义 `rootDir` 和 `dir` 只由使用者在 DSH 的插件配置中提供，仓库默认配置不绑定任何机器路径。

## 5. 本地 HTTP 接口

均为 `POST`、JSON 请求与 JSON 响应，响应带 `cache-control: no-store`。成功形状是 `{ "ok": true, ... }`；业务失败通常仍返回 HTTP 200 和 `{ "ok": false, "error": "..." }`。名称必须匹配快照文件名正则，拒绝路径穿越、任意文件读取/删除和非法标签。

| 路由 | 请求体 | 成功响应要点 |
|---|---|---|
| `/api-clip-temp/list` | `{}` | `files`、`labels`、`pinned`、`dir`、`threshold`、`enabled`；文件按 mtime 降序最多 60 条 |
| `/api-clip-temp/create` | `{ "text": string }` | `name`、`label`、`chars`、`threshold`；文本长度必须在阈值与上限之间 |
| `/api-clip-temp/read` | `{ "name": snapshot }` | `name`、`text` |
| `/api-clip-temp/update` | `{ "name": snapshot, "text": string }` | 覆盖 TXT，保留原标签（标签是草稿胶囊的稳定身份）；返回 `label`、`size`、`chars` |
| `/api-clip-temp/pin` | `{ "name": snapshot }` | 幂等加入 pinned 集合并返回 `mention`: `@C:/.../file.txt` 或带空格的 `@"C:/.../file.txt"` |
| `/api-clip-temp/open` | `{ "name": snapshot }` | 通过 Host subprocess 用系统 `explorer.exe` 打开文件 |
| `/api-clip-temp/delete` | `{ "name": snapshot }` | 显式删除 TXT 并从标签/pinned 清理；仅供明确的文件管理动作使用，不等同于胶囊 `×` |

实现上限：快照文本最多 2,000,000 个 Unicode code point；Host 请求体读入上限 16 MiB；编辑写入另有 UTF-16 长度保护。`/pin` 要求 TXT 实际存在，且生成的有效 mention 才成功。

## 6. 快照、标签和清理

- **创建**：`writeSnapshot(text)` 在保存目录按 `clip-<本地时间戳>-<内容 sha1 前4位>` 命名，用 `wx` 独占创建；重名时追加 `-1`、`-2` 等重试。
- **标签**：`labelOf` 压缩空白并截取前 80 个 Unicode code point；同名标签追加 ` (2)` 等。写入 `.clip-temp-meta.json`；编辑内容不改变已有标签。元数据读写用内存 promise 链串行化。
- **清理**：`pruneLocked` 在同一个元数据临界区内枚举快照并按 mtime 取最新。所有 pinned 文件先保留；`maxKeep` 只限制 pinned 之外的最新快照数。超出者删除文件并清理其标签/pinned 记录。刚创建的文本、标签写入与清理在同一临界区，避免清理看见未登记的新文件。
- **固定**：发送提交时先 `/pin`，所以并发清理不会在消息引用文件时把它移除。这里的 pinned 表示“本插件不自动删”；系统临时目录清理器仍可能删除 `%TEMP%` 文件，重要文本应另行保存。
- **删除**：胶囊 `×` 只移除草稿引用；只有显式调用 `/delete` 才移除 TXT。固定文件也不会被自动 `maxKeep` 或系统外的未授权动作删除。
- **隐私**：不轮询剪贴板，只处理输入框发生的长文本 paste；纯本地运行，没有遥测或外部请求。

## 7. 验证

### 自动可重复检查

在仓库根目录执行：

```powershell
node --check index.js
node --check client.js
node tests/smoke.mjs
npm pack --dry-run
```

`tests/smoke.mjs` 使用临时目录、模拟的 Host `webServer`/`subprocess` 上下文，覆盖：manifest/文件齐全、7 条精确路由注册、短文本拒绝、创建/读取/编辑、带空格路径的固定 mention、`maxKeep` 只淘汰未固定快照、显式删除、文件打开调用与生命周期清理。它不会真的打开资源管理器，也不会碰用户的真实临时目录，结束后删除自己的测试根目录。

### 兼容性

当前实测宿主为 DSH `0.3.0-rc.3`；客户端运行时兼容性测试曾基于该版本宿主及其自带的 Lexical `0.49.0`、React `19.3.1` 验证了引用添加、`×`/退格移除、序列化等客户端逻辑。声明范围 `>=0.3.0-rc.3 <1.0.0-0` 表示兼容意图；升级到新的 DSH 版本后应重新运行官方插件兼容评估和客户端回归，而不是假定范围内每个 0.x 版本都已实测。

### 安装方式实测（2026-12-18）

- 在隔离的临时 `DSH_HOME` 初始化 `web` profile 后执行 `dsh plugin --profile web add H:\Programming\Projects\2026\dsh-clip-temp`，DSH `0.3.0-rc.3` CLI 返回成功；profile 的依赖记录为 `dsh-clip-temp: link:H:/Programming/Projects/2026/dsh-clip-temp`，bundle 列表包含 `dsh-clip-temp`。
- 另一个隔离 profile 执行 `dsh --profile installtest --dump-config`，配置树中出现 `id: dsh-clip-temp`、`name: dsh-clip-temp` 及 `threshold: 500` / `maxKeep: 200` / `enabled: true`。
- 升级前全局 `dsh` 为 `0.2.1-rc.3`，DSH 兼容门禁按 `engines.dsh` 拒绝该包且没有写入依赖。将全局 CLI 更新到 `0.3.0-rc.3` 后通过；这属于 CLI 版本前提，不降低插件声明。自动测试不替代真实 profile 的 DSH 启动与 UI 人工检查。
- 另将一个真实的 `npm pack` tarball 安装到全新的隔离 `web` profile：安装成功，profile 依赖为 `file:...tgz`，`--dump-config` 解析出同一插件配置。`tests/` 按 `files` 白名单不进入 tarball；用仓库中的宿主测试指向安装副本执行，manifest、Host 生命周期、快照、提及、清理与错误路径全部通过。该测试模拟 npm 分发内容，不等同于 npm 发布或真实 DSH 页面回归。

### 必须保留的人工检查

Host smoke 测试不加载真实 DSH 客户端、不验证实际槽位渲染或真正的文件提及发送。正式安装本包后，按需在 DSH 中刷新插件并检查：Plugin Manager 显示 `dsh-clip-temp`/图标、长文本粘贴产生胶囊、单击编辑并 `Ctrl+S`、`×` 后草稿其余文本保留且文件仍在、发送后的消息出现原生文件 chip。若仅运行自动测试，不能把这些 UI 项声称为实机通过。

## 8. 本次 0.1.0 首发记录

- 将 `.dsh` profile 私有的本地 `@local/clip-temp` 迁到独立仓库并改名 `dsh-clip-temp`，成为可交给 DSH Plugin Manager 的 package-root bundle。
- 正式发布线从 `0.1.0` 开始；原型末版内部曾编号 `1.2.5`，仅作为迁移来源记录，不再作为正式包版本。
- 首次拥有正式 manifest、README、AGENTS、CHANGELOG、MIT LICENSE、透明 SVG 图标和独立 Host smoke test。
- 保留原型行为：默认 `os.tmpdir()`；`×` 不删文件；发送时先固定再序列化；未固定快照按 `maxKeep` 清理。
- 本仓库的公开远程为 [alba-felix/dsh-clip-temp](https://github.com/alba-felix/dsh-clip-temp)，由维护者手动推送；不自动发布 npm，旧 profile 插件不被本仓库删除。
