---
name: bilibili-toy-deploy
description: 更新白银之城排轴实验室现有的 Bilibili Toy，或单独检查打包、联网权限、提审进度和上线版本。适用于“更新到 B 站 Toy”“部署 bilibili toy”“检查 Toy 审核”等请求。只推 Git 或编写 skill 时不触发提审。
---

# 白银之城排轴实验室 · Bilibili Toy

目标是[已有作品](https://www.bilibili.com/toy/silver-palace-lab/index.html)，路径为 `silver-palace-lab`。在本仓库根目录执行。按请求区分检查、打包、提交审核、核对上线，只有用户授权更新 Toy 才执行写操作。不要用 `create` 另建作品。

## 确定发布范围

- 先读 `AGENTS.md`，检查 `git status -sb`、目标提交和变更范围。拉取或合并后重新验证。工作区有无关改动时，避免将它们混入构建。Git 推送与 Toy 提审是两件事。
- 沿用线上可见性和主题。本项目初始选择为链接访问、浅色外框，不发公开动态。保留现有标题、封面、分类、活动、访问范围和水印。除非用户明确要求，不切换公开状态。
- 选择 `offline` 保留静态精选轴、本机存储和分享码。`toy-short` 增加结构化排轴的短链接，标题由游戏角色名生成。`online` 接入直接发布。依据用户要求和已上线功能选择，别因本地环境变量意外切换。无法确认时先查发布记录和线上功能。

## 检查联网条件

联网版提审前，在[创作者能力权限](https://www.bilibili.com/toy/publish/settings/capabilities)核对「外部服务访问」已开通且域名允许 `amicbeam.fun`。`toy-short` 使用 `/silver-palace/rotation-shares`；检查 CORS、复制短链接、打开链接和断线时导入分享码。若使用 `online` 直接公开广场，还需核对「用户内容输入」是否已开通，授权是否覆盖标题、署名、简介、标签和直接公开。若缺权限，可完成本地验证，说明阻塞点并保留构建产物。申请权限会影响账号全部 Toy，须有相应授权。按平台对用户输入的要求核对访问者水印。

- 读取 `https://amicbeam.fun/silver-palace/plaza.json`，确认返回 JSON 且 `items` 为数组，空数组有效。以线上 Toy 的实际来源（通常为 `https://www.bilibilitoy.com`）对同一前缀下的 `/submissions` 做 OPTIONS 预检，检查允许该来源、POST、Content-Type 和 Authorization。无需携带真实凭据。
- 发布、更新、本人查询和下架由 NTE 私有仓库的 `app/modules/silver_palace.py` 提供。新上传确认后直接公开，同一条本地轴更新原快照，历史未公开记录不自动发布，主动下架不删本地轴。需要验证写入时使用隔离数据库和该仓库的 `tests/test_silver_palace.py`。仅更新网页无需登录服务器、重启 NTE 或提交线上测试轴。

## 打包与验收

使用项目所需的 Node.js、npm、Python 3。缺少依赖时按锁文件执行 `npm ci`。在仓库根目录运行以下命令，联网版将 `offline` 换为 `online`。

```powershell
python .agents/skills/bilibili-toy-deploy/scripts/prepare.py offline
```

脚本在子进程设置广场开关，执行类型检查、广场测试、构建、ZIP 与目录逐文件比对和常见凭据检查，输出 ZIP 的 SHA-256，不登录或上传。涉及引擎和战斗数据时还要执行 `npm test`，核实精选轴回放结果。脚本失败时先排查，不使用上次遗留的产物。

- CLI 只传 `apps/web/dist`，网页手动更新用 `dist/silver-palace-lab-toy.zip`。两种模式会覆盖同一路径。切换模式前按需单独留档，提审前对选定模式加 `--check-only` 复核并比对刚验收的摘要。
- 用本地静态服务器在子路径下检查入口、图标、工作线程、日期、明暗主题、移动宽度、广场和分享码回放。联网版再验证弹窗确认、即时公开、原轴更新、本人下架和断网回退。
- 不上传项目根目录、环境文件、CLI、缓存、部署配置、日志、数据库或用户资料。不要把密钥放在 Vite 变量、skill、Git 或命令参数中。凭据扫描只能作为辅助，推送前另查待推送各提交的新增内容。

## 更新现有作品

用[官方发布平台](https://www.bilibili.com/toy/publish/sdk)的 Toy CLI。优先用已安装的 `toy`，本机也可能有已验证的 `.cache/toy-check/toy.exe`。以当前 CLI 的 `update --help` 为准。用 `whoami` 核对创作者，未登录时让用户在官方 OAuth 页面完成 `toy login`。不要读取、复制或提交登录态。遇到准入拒绝，说明账号权限问题。

以下 PowerShell 示例只筛选本作品。列表有多页时按 `--page` 继续查找。确认作品唯一，检查审核状态，并记下更新前版本。如果已有相同版本在审核，直接跟踪该次提交。

```powershell
$cli = if (Get-Command toy -ErrorAction SilentlyContinue) { 'toy' } else { '.\.cache\toy-check\toy.exe' }
& $cli whoami
if ($LASTEXITCODE -ne 0) { throw '请先登录 Toy CLI' }
$page = & $cli mylist --page 1 --json | ConvertFrom-Json
$target = @($page.list | Where-Object { $_.url -match '/toy/silver-palace-lab(/|$)' })
if ($target.Count -ne 1) { throw '请核对账号、页码和作品路径' }
$target | Select-Object id,title,status,version_id,visibility,theme,watermark_enabled
$toyId = [string]$target[0].id
```

在上述检查通过且已获更新授权后，执行一次以下命令。用交互模式时去掉 `--json --yes` 并检查预览。不要在日志或聊天中公开临时预览链接、完整账号列表或原始认证响应。

```powershell
$result = & $cli update $toyId apps/web/dist --json --yes
if ($LASTEXITCODE -ne 0) { throw '检查发布记录，确认是否已收到提交' }
```

## 核对结果

再次读取 `mylist` 或[发布记录](https://www.bilibili.com/toy/publish/)，核对作品 ID、版本、可见性、主题及状态。审核中或被拒时可用 `& $cli review-info $toyId` 查看回执。网络中断先查记录，避免重复提审。若用户要求等到完成，间隔查询直到通过、被拒或需要用户操作。

只有版本已通过且正式链接加载了新内容，才报告上线。用无旧缓存的页面检查本次变更和广场入口。交付时说明构建模式、版本、实际状态、作品链接和未解决的问题。遇到回归，先确认可回退的已验收产物与授权，再走同一更新流程。
