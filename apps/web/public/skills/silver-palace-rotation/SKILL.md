---
name: silver-palace-rotation
description: 为白银之城排轴实验室精排或复核队伍循环。支持标准轴和进攻辅助，用于对比空轴生成、手动精调、上拐覆盖、主副 C 的动作顺序、能量闭环以及生成可导入网站的分享码。
---

# 白银之城本地精排

使用同一版网站的 [本地排轴 CLI](http://43.156.233.10/skills/silver-palace-rotation/rotation-cli.cjs)。它需要 Node.js 20 或更新版本，无需安装项目依赖。下载后以 `node rotation-cli.cjs --help` 查看用法。也可在 [源码仓库](https://github.com/AmicBeam/silver_palace_lab) 检查 `scripts/rotation-cli.ts`，按项目锁文件安装依赖后运行 `npm run build:rotation-cli` 来自行构建。

## 起手

1. 用 `node rotation-cli.cjs decode "分享链接或 SP1 分享码" > base.json` 读取原轴。已有排轴 JSON 可直接用。需要从空轴生成时，保留队伍和敌人，清空 `steps`。
2. 用 `node rotation-cli.cjs replay base.json` 记录同口径基准，用 `node rotation-cli.cjs catalog base.json` 查角色可用的动作 ID、前置、时长、脱手点和资源条件。保留玩家的配装、练度和敌人配置，除非玩家要求调整。若有自定义公式，回放和搜索都传同一份 `--formula 文件`。
3. 用 `node rotation-cli.cjs search base.json quick > candidate.json` 取一个束搜索种子，需要完整探索时使用 `deep`。搜索只改动作；可用原轴和自动种子并行比较。

## 进攻辅助

- 先检查 `rotationSettings.offensiveAssist`。值为 `true` 时，快速和深度搜索都自动沿用进攻辅助。未指定时按标准轴排。用户要求从普通轴启用时，运行 `node rotation-cli.cjs search base.json quick --policy assist > candidate.json`。只有用户明确要求切回标准轴或做对照时才用 `--policy standard`。不要在搜索失败时自行切换策略。
- 按标准轴规则比较时序、合轴和循环。进攻辅助仅限制 A、E，切人、Q、处决及其他独立按键照常精调。全队伤害由引擎逐段按 96% 结算，不要再手动扣减。CLI 搜索按原配装比较。
- `catalog` 中的 `assistControlled` 表示该动作受辅助预设约束。每次手改后运行 `node rotation-cli.cjs replay candidate.json`，确认 `offensiveAssist` 为 `true` 且 `assistIssue` 为 `null`。若不符，先按 `stepId` 找到第一处错误，参考 `expectedActionId` 和提示修正再回放。此刻无可用辅助招式时调整等待或切人时机。即使有 DPS 数值也不要交付违规轴。
- `pack` 和 `encode` 会拒绝不符合进攻辅助预设的 A、E。对照回放可用 `node rotation-cli.cjs replay candidate.json --policy standard`，原文件保持不变。使用新版本前运行 `--help` 确认支持 `--policy`，旧 CLI 需要重新下载。

## 精调和交付

- 复刻录像时，从实际开战动作开始录入启动轴，再接循环段。从页面默认的资源状态开始，用已排入的动作获得奇袭、绝技和个人资源。目标使用页面的「可循环单轮」或「击杀」。旧轴可回放供参考。生成新轴时去掉 `startResources`，不要用自定义开局条件、固定轴长或 `durationTicksOverride` 补齐录像与模拟的差异。遇到页面无法表达的手法，说明具体动作和影响。
- 在候选 JSON 中改动作顺序或 `startTick`。时间以 0.1 秒为单位，优先使用 `timeBasis: "display"`。需要重新紧排时，`node rotation-cli.cjs pack candidate.json > packed.json` 按输入顺序保留显式等待并对齐合法的前台时序。重新排完的时长按最后动作计算。
- 双击动作可选择脱手或手动打断。打断用 `interruptAtTicks` 记录动作开始后经过的 0.1 秒格数，并在同一刻度接该角色的处决、Q 或闪避。已经发出的投射物继续结算。
- 长效增益可先铺，短效增益看命中时是否覆盖爆发。允许主副 C 穿插到多步上拐之间。破势爆发比较实际眩晕外命中。用回放数据定位切人、前置动作、绝技准备和资源短缺。瞄准射击、需要中途按键的动作和可后台结算的脱手动作按目录与回放分别判断。
- 对每个候选重新 `replay`。循环轴检查本轮和循环警告、主 C 的绝技，以及首尾弹药和耐力。遇到失败先修最早一个问题。耐力在网站当前的循环自检中从满值开始，收尾偏低时，用 `replay candidate.json --carry-stamina` 额外验证耐力承接。
- 保留达到玩家要求的最高 DPS 合法轴，记录 DPS、周期、与基准的差值及关键动作。用 `node rotation-cli.cjs encode candidate.json` 生成 SP1 分享码，可在网站「轴广场 → 导入分享」中载入。由用户决定是否上传到广场。
