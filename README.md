# Silver Palace Lab · 白银之城排轴实验室

> A team DPS calculator, timeline rotation simulator, strategy-driven auto-scheduler, and local roster optimizer for Silver Palace.

基于《白银之城数据机制导论》（2026/12/06）、`mc-ctrl/SilverPalaceAssets`（`v0.10.82.1`）与 `sp-cbt2.csxylic.com` 构建的纯前端 JS/TS 排轴与智能寻优网站（聚焦常规 4 人战斗与假想实验，暂不含肉鸽模式与循环轴）。

## 核心特性

- **零误差底层定点计算引擎 (`packages/engine`)**：完整实现 10⁻⁴ 万分比定点截断、七大互斥结算管线、四层嵌套增伤与辅助攻击过滤红线、全球固定有理防御曲线（`攻方等级×10+200`）、双轨暴击（常规暴击 vs 谐振振幅离散阶梯期望）、八大谐振效应与三色「相变 +42.7% 终伤」。已通过导论三套实机黄金算例（3670 / 3586 / 3677 / 232,187 & 1,064）回归验证。
- **0.1s 无遮罩手动排轴与实时战斗 HUD**：默认以「假想实验」满层（Lv.75 / 950 防 / 常驻全队攻 +20%）为敌对目标；编排区中央上方随游标节点刻实时显示**敌人破韧/晕眩条、元素谐振槽、全队反应釜 3 格状态栏与体力条**；动作插入库默认**仅显示当前时刻允许插入的前台动作**。
- **策略驱动智能排轴（纯前端 JS / Web Worker）**：提供可查看、可编辑的**队伍调度策略表 + 角色连招库**，一键多策略模拟对比，每步记录命中规则溯源，支持一键导入手动时间轴微调。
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
