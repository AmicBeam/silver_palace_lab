# Silver Palace Lab · 白银之城排轴实验室

> A team DPS calculator, timeline rotation simulator, strategy-driven auto-scheduler, and local roster optimizer for Silver Palace.

白银之城四人队排轴与寻优工具。常规战斗计算以《白银之城数据机制导论》v3.0 和公测 1.0.0.17 数据为基准。

## 核心特性

- **伤害计算引擎**。通用、适用元素、招式增伤和目标易伤按第二层加减，伤害加深按第三层独立相乘。谐振按实际填槽贡献冻结攻方属性，各段命中读取目标抗性。直伤和破势回归采用新版导论第 16 页的算例。[伤害与谐振规则](docs/DESIGN.md#22-七大互斥结算管线与三阶段公式)
- **0.1 秒精度手动排轴与实时战斗 HUD**。编排区实时显示敌人破韧与晕眩、元素谐振、反应釜和体力。动作库默认列出当前时刻可插入的前台动作，绝技按记录的时停区间绘制遮罩，待确认机制列出沿用的时序估算。默认目标为满层「假想实验」（Lv.75 / 950 防 / 常驻全队攻 +20%）。[计时与遮罩规则](docs/DESIGN.md#1-术语正名与核心口径锁定)
- **智能排轴与角色连招库**：模拟当前阵容的连段、增益和资源，比较合法动作并生成候选轴。默认从开战算到首轮晕眩回韧结束，可改为固定时长。可在轴广场查看本地保存的排轴和预览其他玩家分享的排轴。
- **纯本地玩家仓库缓存 & 最优 DPS 寻优**：使用浏览器 IndexedDB 本地缓存角色/动机/演绎套装/启示研读（支持 JSON 导入导出，无外部同步依赖），Web Worker 三阶段剪枝求解 Top-K 最优 4 人配队、独占配装与打法策略。
- **默认浅色主题 + 夜间模式**：首次进入默认浅色背景，支持在设置/顶栏一键切换深色夜间模式（零闪烁持久化）。
- **静态轴广场**：精选列表由 `apps/plaza-seeds/curated.json` 随站点发布。自己的排轴保存在当前浏览器。保存后到轴广场复制分享码，接收者粘贴分享码，预览后载入配装或时间轴，再手动保存。分享码含标题、备注、署名、配装和动作，分享前请检查内容。旧的在线短链接不再可用。

## 可选的在线投稿

更新已有作品时使用 [Bilibili Toy 部署 skill](.agents/skills/bilibili-toy-deploy/SKILL.md)。可用 `$bilibili-toy-deploy` 调用，也可以只执行本地打包检查。

默认构建保留离线广场。Toy 开通「外部服务访问」和「用户内容输入」并确认接口可用后，联网版使用以下 PowerShell 命令构建。

```powershell
$env:VITE_ONLINE_PLAZA='1'
npm run build:toy
Copy-Item dist/silver-palace-lab-toy.zip dist/silver-palace-lab-toy-online.zip
Remove-Item Env:VITE_ONLINE_PLAZA
```

联网版通过 `https://amicbeam.fun/silver-palace/plaza.json` 分页读取已审核的排轴。DPS 在本地重新计算，断网时仍可使用内置轴和本地轴。上传前可编辑公开标题，投稿不包括备注和署名。「我的投稿」使用当前浏览器保存的随机凭据管理撤回与下架，清除站点数据后需联系站点管理者处理。

服务随 NTE 的 Flask 应用运行，数据保存在其项目根目录的 `silver_palace.db`。备份时使用 SQLite 的备份功能。审核人员可在服务器的 NTE 根目录执行以下命令。检查标题及数据后再批准，公开列表只包含已批准的条目。

```powershell
python app/modules/silver_palace.py pending
python app/modules/silver_palace.py show 投稿ID
python app/modules/silver_palace.py approve 投稿ID
python app/modules/silver_palace.py remove 投稿ID
```

### 自建站点的公开列表

跨站投稿由 AmicBeam 按来源授权。自建站点可以启用只读在线广场，并通过同源的公开列表路由转发 AmicBeam 的匿名读取请求。转发范围为 `GET /silver-palace/plaza.json`，保留分页查询参数。

```bash
VITE_ONLINE_PLAZA=read-only VITE_ONLINE_PLAZA_FEED=/silver-palace/plaza.json npm run build
```

## 本地开发与验证

```bash
npm install
npm test              # 运行机制回归与寻优单元测试
npm run build         # 构建纯 TS 引擎与 Vue 3 静态站点
npm run build:toy     # 需 Python 3，打包为 dist/silver-palace-lab-toy.zip
npm run test:plaza    # 验证本地分享与异常输入
npm run dev           # 启动本地开发服务 (http://127.0.0.1:5173)
```

数据同步默认读取同级的 `SilverPalaceAssets` 公测数据仓库。可以追加路径指定本地解包目录。

```bash
npm run sync:data
```

项目内的游戏图标来自 `mc-ctrl/SilverPalaceAssets`，以 WebP 存放在 `apps/web/public/game-icons`。用包含 `libwebp` 的 FFmpeg 从同级解包仓库重新生成图标。

```bash
python3 scripts/sync_game_icons.py ../SilverPalaceAssets
```
