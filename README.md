# Silver Palace Lab · 白银之城排轴实验室

> A team DPS calculator, timeline rotation simulator, strategy-driven auto-scheduler, and local roster optimizer for Silver Palace.

白银之城四人队排轴与寻优工具。常规战斗计算以《白银之城数据机制导论》v3.0 和公测 1.0.0.17 数据为基准。

## 核心特性

- **伤害计算引擎**。通用、适用元素、招式增伤和目标易伤按第二层加减，伤害加深按第三层独立相乘。谐振按实际填槽贡献冻结攻方属性，各段命中读取目标抗性。直伤和破势回归采用新版导论第 16 页的算例。[伤害与谐振规则](docs/DESIGN.md#22-七大互斥结算管线与三阶段公式)
- **0.1 秒精度手动排轴与实时战斗 HUD**。编排区实时显示敌人破韧与晕眩、元素谐振、反应釜和体力。动作库默认列出当前时刻可插入的前台动作，绝技的时停遮罩按实际覆盖区间绘制。默认目标为满层「假想实验」（Lv.75 / 950 防 / 常驻全队攻 +20%）。[计时与遮罩规则](docs/DESIGN.md#1-术语正名与核心口径锁定)
- **智能排轴与角色连招库**：模拟当前阵容的连段、增益和资源，比较合法动作并生成候选轴。默认从开战算到首轮晕眩回韧结束，可改为固定时长。广场可导入二测燃烧队的手法模拟轴，详情列出录像战斗计时与模拟结果。
- **纯本地玩家仓库缓存 & 最优 DPS 寻优**：使用浏览器 IndexedDB 本地缓存角色/动机/演绎套装/启示研读（支持 JSON 导入导出，无外部同步依赖），Web Worker 三阶段剪枝求解 Top-K 最优 4 人配队、独占配装与打法策略。
- **默认浅色主题 + 夜间模式**：首次进入默认浅色背景，支持在设置/顶栏一键切换深色夜间模式（零闪烁持久化）。
- **后端扩展预留**：前端存储层通过 `StorageAdapter` 解耦，可随时外挂 Flask / FastAPI + SQLite 实现登录、私有云存档、分享链接与公开方案广场，重计算始终留在浏览器端。

## 本地开发与验证

```bash
npm install
npm test              # 运行机制回归与寻优单元测试
npm run build         # 构建纯 TS 引擎与 Vue 3 静态站点
npm run dev           # 启动本地开发服务 (http://127.0.0.1:5173)
```

数据离线更新（需本机配置 `gh` 访问 `mc-ctrl/SilverPalaceAssets`）：

```bash
npm run sync:data
```

项目内的游戏图标来自 `mc-ctrl/SilverPalaceAssets`，以 WebP 存放在 `apps/web/public/game-icons`。用包含 `libwebp` 的 FFmpeg 从同级解包仓库重新生成图标。

```bash
python3 scripts/sync_game_icons.py ../SilverPalaceAssets
```
