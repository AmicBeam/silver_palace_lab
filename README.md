# Silver Palace Lab · 白银之城排轴实验室

> A team DPS calculator, timeline rotation simulator, strategy-driven auto-scheduler, and local roster optimizer for Silver Palace.

基于《白银之城数据机制导论》（2026/12/06）、`mc-ctrl/SilverPalaceAssets`（`v0.10.82.1`）与 `sp-cbt2.csxylic.com` 构建的纯前端 JS/TS 排轴与智能寻优网站（聚焦常规 4 人战斗与假想实验，暂不含肉鸽模式与循环轴）。

## 核心特性

- **零误差底层定点计算引擎 (`packages/engine`)**：完整实现 10⁻⁴ 万分比定点截断、七大互斥结算管线、四层嵌套增伤与辅助攻击过滤红线、全球固定有理防御曲线（`攻方等级×10+200`）、双轨暴击（常规暴击 vs 谐振振幅离散阶梯期望）、八大谐振效应与三色「相变 +42.7% 终伤」。已通过导论三套实机黄金算例（3670 / 3586 / 3677 / 232,187 & 1,064）回归验证。
- **0.1 秒精度手动排轴与实时战斗 HUD**。编排区实时显示敌人破韧与晕眩、元素谐振、反应釜和体力。动作库默认列出当前时刻可插入的前台动作，绝技的时停遮罩按实际覆盖区间绘制。默认目标为满层「假想实验」（Lv.75 / 950 防 / 常驻全队攻 +20%）。[计时与遮罩规则](docs/DESIGN.md#1-术语正名与核心口径锁定)
- **智能排轴与角色连招库**：模拟当前阵容的连段、增益和资源，比较合法动作并生成候选轴。默认从开战算到首轮晕眩回韧结束，可改为固定时长。广场可导入二测燃烧队的手法模拟轴，详情列出录像战斗计时与模拟结果。
- **纯本地玩家仓库缓存 & 最优 DPS 寻优**：使用浏览器 IndexedDB 本地缓存角色/动机/演绎套装/启示研读（支持 JSON 导入导出，无外部同步依赖），Web Worker 三阶段剪枝求解 Top-K 最优 4 人配队、独占配装与打法策略。
- **默认浅色主题 + 夜间模式**：首次进入默认浅色背景，支持在设置/顶栏一键切换深色夜间模式（零闪烁持久化）。
- **后端扩展预留**：前端存储层通过 `StorageAdapter` 解耦，可随时外挂 Flask / FastAPI + SQLite 实现登录、私有云存档、分享链接与公开方案广场，重计算始终留在浏览器端。

## 本地开发与验证

```bash
npm install
npm test              # 运行引擎黄金算例与寻优单元测试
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
