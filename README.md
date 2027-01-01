# Silver Palace Lab · 白银之城排轴实验室

> A team DPS calculator, timeline rotation simulator, strategy-driven auto-scheduler, and local roster optimizer for Silver Palace.

白银之城四人队排轴与寻优工具。常规战斗计算以《白银之城数据机制导论》v3.1 和公测 1.0.0.25 数据为基准。

## 核心特性

- **伤害计算引擎**。通用、适用元素、招式增伤和目标易伤按第二层加减，伤害加深按第三层独立相乘。谐振按实际填槽贡献冻结攻方属性，各段命中读取目标抗性。直伤和破势回归采用新版导论第 16 页的算例。[伤害与谐振规则](docs/DESIGN.md#22-七大互斥结算管线与三阶段公式)
- **0.1 秒精度手动排轴与实时战斗 HUD**。编排区实时显示敌人破韧与晕眩、元素谐振、反应釜和体力。动作库默认列出当前时刻可插入的前台动作，绝技按记录的时停区间绘制遮罩，待确认机制列出沿用的时序估算。默认目标为满层「假想实验」，基础面板采用小型金库（Lv.110 / 1,300 防御 / 2,929,877 生命），无关卡攻击力加成，开局全队绝技满能。[计时与遮罩规则](docs/DESIGN.md#1-术语正名与核心口径锁定)
- **智能排轴与角色连招库**：模拟当前阵容的连段、增益和资源，比较合法动作并生成候选轴。回放和 DPS 按最后一个动作结束时的战斗计时结算。可在轴广场查看本地保存的排轴和预览其他玩家分享的排轴。
- **进攻辅助**。在智能排轴的「策略倾向」中选用。按 1.0.0.41 解包的 21 组进攻辅助连招限制 A、E。切人、Q、处决、配装调整和循环检查沿用 50 秒标准轴的规则。多条连招同时可用时优先续段，再按预设顺序选招，游戏内的优先级可能有差异。全队逐段按 96% 伤害结算，分享和回放保留该设置。点击时间轴上的「进攻辅助 −4% ×」可保留动作并关闭减伤。
- **纯本地玩家仓库缓存 & 最优 DPS 寻优**：使用浏览器 IndexedDB 本地缓存角色/动机/演绎套装/启示研读（支持 JSON 导入导出，无外部同步依赖），Web Worker 三阶段剪枝求解 Top-K 最优 4 人配队、独占配装与打法策略。
- **默认浅色主题 + 夜间模式**：首次进入默认浅色背景，支持在设置/顶栏一键切换深色夜间模式（零闪烁持久化）。
- **静态轴广场**：精选列表由 `apps/plaza-seeds/curated.json` 随站点发布。自己的排轴保存在当前浏览器。保存后可在轴广场复制排轴分享。接收者可打开分享链接，预览后载入配装或时间轴。分享含标题、备注、署名、配装和动作。

## 排轴短链接

独立站可使用 `VITE_SHORT_SHARES=1` 构建，生成站内 `#share=<短码>` 链接。使用 Node.js 22.13+ 启动短链接服务，设置 `SHARE_DB_PATH` 为可持久化的 SQLite 文件。服务默认监听 `127.0.0.1:8788`，线上将同源 `/api/rotation-shares` 和该路径下的短码请求转发到此端口。只有点击生成链接才会保存分享快照。短链接可以转发给其他人，快照不会列入广场。独立站只接受短链接。

Bilibili Toy 链接通过 `?share=<分享码>` 携带排轴，可直接打开预览。链接超过 4000 字符时复制分享码。接收者可在 Toy 的「轴广场 → 导入分享」粘贴分享码或 Toy 链接。其他静态部署可导入和复制分享码。

## 轴广场发布

默认构建保留本地排轴和分享码。已获 AmicBeam 跨域授权的独立站可在仓库根目录构建可上传的版本，发布目录是 `apps/web/dist`。

```bash
npm run build:online
```

在配装工作台、排轴时间轴点击「上传到广场」，或在「轴广场 → 本地」点「上传」。弹窗预填本地标题、署名和简介，可选最多五个标签。确认后保存本地方案，并立即公开弹窗中展示的内容及配装、目标和动作轴。上传前请检查由备注带入的简介。再次上传同一条本地轴会更新原快照。删除本地轴不会下架，删除公开快照也不影响本地轴。

手动排轴可选「首轮＋循环轮」。在时间轴上右键插入循环起始标记，标记之前计算首轮 DPS，标记到最后一个动作结束计算循环轮 DPS。循环自检只额外回放一次循环段，检查衔接和资源变化。额外回放不计入 DPS。广场按循环轮 DPS 排序，卡片另显示首轮 DPS。智能排轴仍可选择「可循环单轮」和「击杀」。

「我的发布」使用当前浏览器保存的随机凭据管理已上传排轴。清除站点数据后，需联系站点管理员处理下架。服务随 NTE 的 Flask 应用运行，数据库为其项目根目录的 `silver_palace.db`。新上传直接公开，过去未公开的记录保持私有。管理员仍可在服务器的 NTE 根目录执行 `python app/modules/silver_palace.py remove 排轴ID`。

广场从 `https://amicbeam.fun/silver-palace/plaza.json` 分页读取公开排轴，DPS 由浏览器重新计算。自建站若只提供公开列表，可使用以下配置并通过同源路由转发匿名 GET 请求，保留分页参数。

```bash
VITE_ONLINE_PLAZA=read-only VITE_ONLINE_PLAZA_FEED=/silver-palace/plaza.json npm run build
```

更新 B 站作品时使用 [Bilibili Toy 部署 skill](.agents/skills/bilibili-toy-deploy/SKILL.md)。原权限申请描述为匿名投稿、人工审核后展示。发布联网版 Toy 前需核对实际授权是否覆盖立即公开、署名和简介。

## 反馈收件箱

独立站右上角「反馈」提供 GitHub Issues、QQ群 1139139831 和站内提交入口。自建站可通过构建变量 `VITE_FEEDBACK_QQ_GROUP` 配置群号。站内反馈只提交填写的正文，收件箱记录编号和接收时间。公开入口为同源 `POST /api/feedback`，由短链接服务接收，与短链接一同持久化在 `SHARE_DB_PATH` 指定的 SQLite 文件中。

维护者在站点服务器读取最近 20 条，或指定反馈编号查询。部署时将 `/api/feedback` 的 POST 请求转发至短链接服务。

```bash
node apps/server/feedback.mjs /var/lib/silver-palace-lab/rotation-shares.db 20
node apps/server/feedback.mjs /var/lib/silver-palace-lab/rotation-shares.db FB-1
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
