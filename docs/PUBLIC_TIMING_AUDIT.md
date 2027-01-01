# 公测 1.0.0.25 动作耗时、切人和条件复核

## 1.0.0.36 动作时长口径

公测来源固定为 [1.0.0.36 解包](https://github.com/mc-ctrl/SilverPalaceAssets/tree/2653aa097490d588a144b96a54c42b7ff18f8a37)。[动作时长配置](../packages/engine/src/data/release-action-timing.json) 逐动作记录运行文件、状态、基础帧、技能组输入锁和使用的自身顿帧。

- 默认动作按单目标成功命中。使用已对应的自身顿帧配置，同帧取最长一次。先按原始帧加总，再将可输入时点向上对齐到 0.1 秒；同格的时间按一致处理。新版试算暂按配置时长估算顿帧延时。实际时缓曲线和多个命中判定的合并规则仍需对照实战。
- 常规动作条采用固定时长。对有明确常规续招的动作，基础时长使用该续招的解锁帧；已有明确收尾节点的动作采用对应的动作状态帧。下一招的技能组解锁更晚时，动作条之后另画一段斜纹等待。手动插入、归位、自检、连招预览和搜索按对应技能组确认输入时点。已有明确取消窗口的派生仍按专用窗口处理。
- 斜纹只表示上一动作尚未放行这条衔接的剩余时间。后续动作的弹药、体力和个人资源门槛单独判断。带玩法或派生启用条件的锁只在对应分支生效，例如厄什栗肉鸽装填的战技锁。
- 脱手时间由普通合轴窗口和禁切规则确定。脱手窗口开启后沿用 0.2 秒切人容错；切给队友仍结算动作。技能组等待用于同角色的后续输入。绝技、处决、闪避和通用化解继续使用各自的时钟或处理规则。
- 支持打断的动作可在详情里逐块设置打断时长。引擎按该动作块的设置裁掉尚未发出的命中，并校验同一角色在对应刻度接处决、绝技或闪避。队友在中间插入合轴动作时，仍按原角色的后续输入校验。
- 蓄力和松手选固定预设。每个明确分支默认用解包松手窗口内最早可用的 0.1 秒格；只有松手改变出招、资源或后续连段时，采用另一个预设。格林普通拍摄采用起手早松手分支，完美瞬间采用精准窗口；汀思黎一至三段各自使用最早合法松手点。全程结算、提前切人和后续接键仍各按对应配置。
- 全角色 Q 沿用全程停表，战斗计时耗时为 0 秒。[绝技时停配置](../packages/engine/src/data/release-ultimate-pauses.json) 的 `overlapFrames` 记录队友可推进的时段。起点按 `AllExceptSpecifiedTargets` 结束帧，连续且范围不明的时缓段保守顺延到该段结束；终点按施法状态的 `bInoperable` 结束帧，剔除可操作后的动画尾部。`AllExceptPlayer` 段计入队友可推进的时间。厄什栗二段 Q 按连续状态累计，汀思黎近身和远程状态使用相同的放行段。各角色按同一解包口径推算，实测可继续校准。摩戈 Q 第 254–310 帧放行队友，按 0.1 秒刻向下取整为 0.9 秒遮罩上限。单放 Q 时隐藏遮罩。

上一轮接入了 21 名角色的 204 条动作，其中 85 条更新默认耗时，另外 119 条补充输入锁。最初一批是 36 条，随后扩展了 168 条，其中 72 条改了默认耗时。完整清单以数据文件内的动作 ID 为准。

扩展批次对单状态动作读取明确的起手技能组锁。默认时长更新还要求公测动作内的普通命中能逐段对应，并选用可覆盖这些命中与资源节点的最早普攻组或蓄力组解锁帧。晚于默认结束的解锁点仍作为衔接等待。状态有分支的动作优先采用已有的窗口状态映射，并核对普通命中数据是否对应。部分蓄力沿用已校准的状态起点，只换算该状态内的输入锁。

上轮统计的 78 条单状态多锁动作已覆盖 77 条。尔阁「满沫香槟」保留已有的普攻中穿插规则。76 条多状态多锁动作已覆盖 21 条，其余 55 条需核对实际走到的分支、状态起点或松手方向。这里只统计该组动作的数据覆盖，绝技和处决另用各自的时钟规则。

下表列出首批变更作为对照。扩展批次例如咯噔队长 A4 的常规动作块由 3.1 秒缩到 2.0 秒，接蓄力从动作块尾开始，接普攻则等到 3.2 秒，额外等待用独立斜纹表示。

| 角色 | 更新计算时长的动作 | 默认耗时变化 |
| --- | --- | --- |
| 格林 | 蓄力拍摄、完美瞬间 | 2.3 → 1.0 秒，2.3 → 2.1 秒 |
| 厄什栗 | 普攻 A4、淬火战技 | 0.5 → 0.9 秒，2.1 → 2.3 秒 |
| 考狄莱 | 普攻 A4 | 1.0 → 1.8 秒；接普攻另等 0.5 秒，切人仍是 0.2 秒 |
| 菲斯 | 推开烦扰、免耗推开烦扰、释放压力 | 1.7 → 2.1 秒、1.7 → 2.1 秒、1.8 → 2.0 秒 |
| 摩戈 | 普攻 A4 | 1.9 → 2.0 秒 |
| 汀思黎 | 蓄力一至三段、化解反击 | 1.8 → 2.4 秒、2.0 → 2.8 秒、2.0 → 2.7 秒、1.4 → 1.5 秒 |

首批仅新增衔接输入锁的 23 条动作如下。梭闪和汀思黎的奇袭后来改为 2.4 秒。蓝舌、考狄莱、菲斯和摩戈的奇袭改用 1.0.0.36 最早可用续招的时间（计入自身顿帧），并按命中扫描帧逐段结算。后续动作仍检查各自的输入锁。

| 角色 | 动作 |
| --- | --- |
| 雾宁 | 极限闪反追击 |
| 格林 | 冲刺、持续追踪 |
| 劳伦 | 摇闪接 A3、摇闪接 A5 |
| 尔阁 | 奇袭 |
| 蓝舌 | A4、奇袭 |
| 考狄莱 | 化解接三段、极限闪反、奇袭 |
| 梭闪、菲斯 | 各自的奇袭 |
| 厄什栗 | A5 |
| 红蔷薇 | 战技 E、奇袭、强化射击 |
| 摩戈 | 极限闪反、化解反击、奇袭 |
| 汀思黎 | 冲刺、极限闪反、奇袭 |

其他多状态动作需要先确认当前排轴动作的状态路径，再按同一口径换算。下面保留历次复核的记录。

## 全图鉴时长复核

本轮补齐了 148 条公测时长来源，其中 98 条改变默认动作条长度。常规动作读取最早可用的续招组解锁帧。多状态动作记录使用的状态顺序。已明确成功分支的 27 条处决按该状态的不可操作结束帧计算显示时长，处决原有的停表规则照常生效。

单目标命中扫描顺序和伤害编号逐段吻合时，才把该动作的命中估算替换为解包帧。菲斯 A4 的帧序是 26、30.2、34.4、72、97，常规续招在第 117 帧放行，计入顿帧后的动作条为 2.4 秒。摩戈 A5 在第 83 帧结算末段，接蓄力在第 110 帧放行，接战技另按第 143 帧处理。梭闪等投射物动作可以用续招锁确定动作时长，弹体发出帧与命中时间仍需分别结算。

下列动作仍缺少完整的分支映射，保留在图鉴与手动轴预览，并从智能排轴的自动候选中排除：

| 动作 | 待核依据 |
| --- | --- |
| 考狄莱蓄力二级 | 满转速进入的扫掠、目标在范围内触发的收尾，以及各状态伤害与可输入点的对应 |
| 菲斯蓄力持续射击 | 进入循环的输入时点，以及松手、资源耗尽、压力满触发退出时所选用的末段 |

通用闪避和化解成功使用编辑器中的固定操作事件。另有 78 条动作仍带旧版时长标记，其中包括厄什栗的部分扫射档、咯噔队长的蓄力分支和边沁的分档连踢。待复核的时长和命中分开标记。后续补录应保存对应状态、合法续招或收招的帧号。命中段数和伤害表的 `ValidHitTime` 只作为核对线索，不能代替动作时长。

以下表格记录早期核查时的时长和窗口。

核对 21 名角色的 360 条可用动作，另列 21 条模拟专用或停用条目。357 条可定位公测技能或同角色伤害状态，337 条可直接查到相同技能 ID 的公测输入指令。已可靠对应逐段命中帧的记录有 58 条，已有逐动作窗口来源的动作有 37 条。定位到运行配置后，多状态、动态引导、顿帧和时停仍可能需要游戏实测。

本轮同步了 32 条有序伤害行可以逐项核对的运行状态。格林「爆炸新闻」、摩戈 A4、汀思黎化解反击此前的默认动作时间早于运行时的后续判定，本轮同时更新了记录时长。菲斯「推开烦扰」接入射击状态消耗 60 点慵懒感和 A3 后免耗两种分支，受击返还小憩时间保留为敌方交互待模拟。

表中耗时、切人均以动作起手为零点，单位为秒。时长的「估」表示仍采用估算。切人的「估」表示尚无逐动作确认的合轴窗口，当前按保守规则使用记录时长或既有窗口。确认的脱手窗口在排轴中保留 0.2 秒操作容错。已能定位的配置名列于最后一列，标签列是公测指令中的条件线索。

下表保留首次核查的时序记录。按公测 1.0.0.26 复核了 21 名角色的 386 条动作，已有 236 项公测窗口记录，见 [公测合轴窗口数据](../packages/engine/src/data/release-coaxial-windows.json)。每项标明游戏文件和状态。普通动作的切人窗口开放后留 0.2 秒操作容错，切后台仍结算整招的命中、资源和增益。切人时点按普通窗口和明确禁切区间核定，任务的继续标记不作为额外门槛。瞄准连射、需按键续接的跃击等动作按各自的前台输入规则处理。缺少普通窗口的动作沿用已有的收招或派生规则。

专用时停或标记窗口不作为切人证据。切人点在起手后 0.2 秒以内时隐藏标线。蓄力依原窗口判断。切人后 0.5 秒内所有跨角色动作都需等待。切到后台角色放绝技时，遇到 0.5 秒压线按排轴的下一格处理。前台角色的绝技在动作结束时清除切人冷却，时停内等到该绝技的显示末端。

动作条底部的横向虚线标记禁切时段，完全停表的绝技和处决省略底线。动作条内的竖向虚线固定标记该动作最早可脱手的时点，实际切人时刻和蓄力时长见动作悬浮提示。法索点按 E 的 `State3` 标记前 30 帧（0.5 秒）禁切。该状态未定义合轴窗口，站内仍按约 0.8 秒收招处理。 [法索点按 E 的公测配置](https://github.com/mc-ctrl/SilverPalaceAssets/blob/fd299c5944a52d3df91e98c2eec291ad60c697be/SPSkill/Firtho/Self/Firtho_SelfSkill_Runtime.json#L37-L49)

手动排轴在保存动作位置前处理前台冲突，智能排轴在试算前排除冲突位置。后续角色的动作从实际切人时刻开始，原动作条仍显示脱手后继续结算的时段。已切到后台的动作继续结算全部命中、资源和增益。处决占用前台，起手也遵守同一套交接规则。

在动作计算详情中手动勾选「脱手」，动作块会结束在原有脱手点。自检要求下一动作在该点紧接同一角色的处决、绝技或闪避。已脱手的后续命中仍按原时点结算。

图鉴蓝字汇总技能声明的额外效果和本条连招实际模拟的增益。资源同时列绝技回能、消耗和净变化，合轴和不合轴分别按各自的前台时长显示每秒回能。

| 角色 | 可用动作 | 已定位公测状态 | 有窗口来源 | 逐段命中已核 |
| --- | ---: | ---: | ---: | ---: |
| 雾宁 | 19 | 18 | 5 | 6 |
| 海基 | 19 | 18 | 6 | 6 |
| 法索 | 14 | 14 | 0 | 1 |
| 阿芙 | 16 | 16 | 0 | 1 |
| 格林 | 15 | 15 | 1 | 1 |
| 劳伦 | 15 | 15 | 0 | 0 |
| 尔阁 | 13 | 13 | 2 | 2 |
| 边沁 | 18 | 18 | 2 | 4 |
| 咯噔队长 | 16 | 16 | 5 | 5 |
| 古科 | 12 | 11 | 0 | 0 |
| 厄什栗 | 38 | 38 | 1 | 3 |
| 库拉蒂 | 15 | 15 | 0 | 3 |
| 雷可司 | 13 | 13 | 3 | 3 |
| 红蔷薇 | 16 | 16 | 1 | 2 |
| 馨西亚二世 | 16 | 16 | 0 | 4 |
| 蓝舌 | 15 | 15 | 3 | 5 |
| 考狄莱 | 14 | 14 | 0 | 0 |
| 梭闪 | 15 | 15 | 1 | 1 |
| 菲斯 | 17 | 17 | 6 | 6 |
| 摩戈 | 24 | 24 | 0 | 4 |
| 汀思黎 | 20 | 20 | 1 | 1 |


## 公测 1.0.0.46 回釜、增益与破韧窗口

- 尔阁的波澜香槟在第 15 帧进入 State3 后回釜 5 点，满沫香槟在 State1 起手回 5 点。静置香槟仅结算命中回釜。蓝舌三段短镖各在第 10、15、23 帧回釜 3 点，独立于各段命中。轴上按 0.1 秒向上对齐。
- 古科战技首次符合条件的伤害事件回釜 26.56，每次施放战技重置该限制，并保留词缀的 0.2 秒冷却。摩戈「触碰真实」各档的命中回釜分别使用伤害行 1513 的 1.75 点和 1514 的 2.2885 点，起手固定回釜已移除。
- 红蔷薇本性 V 按战技类型触发全队暴击率 +18%，持续 50 秒。 [1.0.0.46 技能与词缀差异](https://github.com/mc-ctrl/SilverPalaceAssets/compare/339edc51d...076ef76c2)
- 小型金库、管家·无编号及默认目标等预设沿用单条 16 秒处决条。排轴站把公测配置的 5 秒晕眩和 11 秒静态虚弱合并显示和计算，整段结算破韧收益并允许发起处决。每次破韧限一次，处决动画暂停倒计时。 [固有属性表](https://github.com/mc-ctrl/SilverPalaceAssets/blob/076ef76c2/TableData/Binary/Client/c/monsterinherentattributetable.json#L2474-L2496) · [金库状态转换](https://github.com/mc-ctrl/SilverPalaceAssets/blob/076ef76c2/LogicRes/Configs/SPCharacterDataDriven/InstanceCharacterData/ClamTreasury/CDA_SpecialState_ClamTreasury.json#L365-L378)

## 雾宁

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 冲刺攻击 `1001_10011001_BasicAttack` | 0.9 估 | 0.6 | 解包标签 `4` | `Munin_RushAttack` State1 |
| 普攻 A1 `1001_10011011_BasicAttack` | 0.5 估 | 收招 估 | 按键见图鉴 | `Munin_Attack1` |
| 普攻 A2 `1001_10011021_BasicAttack` | 0.7 估 | 收招 估 | 前置 `10011001`/`10011011`/`10011003` | `Munin_Attack2` |
| 普攻 A3 `1001_10011031_BasicAttack` | 0.7 估 | 0.6 | 前置 `10011021` | `Munin_Attack3` State1 |
| 普攻 A4 `1001_10011041_BasicAttack` | 1.2 估 | 收招 估 | 前置 `10011031` | `Munin_Attack4` |
| 左轮射击 1 `1001_10011051_BasicAttack` | 0.8 估 | 收招 估 | `secondary` ≥ 1 | `Munin_Attack5` |
| 左轮射击 2 `1001_10011061_SelfSkill` | 0.8 估 | 收招 估 | 前置 `10011051` · `secondary` ≥ 1 | `Munin_Attack6` |
| 左轮射击 3 `1001_10011071_SelfSkill` | 1.1 估 | 收招 估 | 前置 `10011061`/`10011081`/`10011091` · `secondary` ≥ 1 | `Munin_Attack7` |
| 普攻 A5 `1001_10011081_SelfSkill` | 1.9 估 | 0.9 | 前置 `10011041`/`10011061` | `Munin_Attack8` State3 |
| 极限闪反追击 `1001_10011091_BasicAttack` | 1.3 估 | 收招 | 敌方动作 · 触发完美闪避后短按普攻 · 解包标签 `100107` | `Munin_PerfectDodgeAttack` |
| 蓄力攻击 · 1级 `1001_10012101_ChargeAttack` | 1.2 估 | 0.5 | 第 16 帧可松手，切人窗在出招状态首帧开放 | `Munin_Focus_FromReadyN` State2 → State6 |
| 蓄力攻击 · 2级 `1001_10012102_ChargeAttack` | 3.2 估 | 1.2 | 取准备状态第 60 帧收束，切人窗在出招状态首帧开放 | `Munin_Focus_FromReadyN` State2 → State6 |
| 绝技 Q `1001_10013001_Ultimate` | 0.3 估 | 收招 估 | 绝技能量 ≥ 120 | `Munin_Ultimate` |
| 蓄力强化 E `1001_10014001_SelfSkill` | 2.0 | 0.3 | 起手过渡 2 帧，射击状态第 58 帧发射，普通续招锁第 90 帧结束。命中按 0.4 秒钝帧计，关闭钝帧时耗时 1.6 秒。 | [`Munin_ChargeShoot`](https://github.com/mc-ctrl/SilverPalaceAssets/blob/339edc51dde88aadc7e5eaa275e8ca14bd761184/SPSkill/Munin/Self/Munin_ChargeShoot_Runtime.json) State2 → State1 |
| 处决技 `1001_10015001_Execution` | 2.5 估 | 收招 估 | 可处决 · 解包标签 `401` | `Munin_Execution1_Stand` |
| 处决技2 `1001_10015101_Execution` | 2.2 估 | 收招 估 | 可处决 · 地面特殊处决，需要目标匹配专用处决规则 · 解包标签 `403` | `Munin_Execution2_Stand` |
| 奇袭技 `1001_10017001_ChainSkill` | 1.9 估 | 收招 估 | 换人时前台反应釜满 | `Munin_ChainSkill_Rogue`等 3 项 |
| 蓄力攻击 · 快速二级 `1001_10012002_ChargeAttack` | 2.5 估 | 0.2 | 前置 `10011071` · 左轮射击 3 后短按，直接出招 | `Munin_FocusAttack1` State2 · 窗口第 0–131 帧 |
| 化解反击 `1001_10011003_BasicAttack` | 0.8 估 | 收招 | 敌方动作 · 成功化解后短按普攻 | `Munin_StepCounterAttack` |
| 化解成功 `1001_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 海基

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 冲刺攻击 `1002_10021001_BasicAttack` | 1.1 估 | 收招 | 解包标签 `4` | `Hugin_RushAttack` |
| 普攻 A1 `1002_10021011_BasicAttack` | 0.6 估 | 收招 | 按键见图鉴 | `Hugin_Attack1` |
| 普攻 A2 `1002_10021021_BasicAttack` | 0.8 估 | 0.7 | 前置 `10021001`/`10021011`/`10021061`/`10021003` | `Hugin_Attack2` State1 |
| 普攻 A3 `1002_10021031_BasicAttack` | 0.7 估 | 收招 估 | 前置 `10021021` | `Hugin_Attack3` |
| 普攻 A4 `1002_10021041_BasicAttack` | 0.5 估 | 收招 估 | 前置 `10021031` | `Hugin_Attack4` |
| 普攻 A5 `1002_10021051_BasicAttack` | 1.9 估 | 1.8 | 前置 `10021041`/`10021071` | `Hugin_Attack5` State1 |
| 左轮射击 1 `1002_10021061_SelfSkill` | 0.9 估 | 收招 估 | `secondary` ≥ 1 | `Hugin_Attack6` |
| 左轮射击 2 `1002_10021071_SelfSkill` | 0.9 估 | 收招 估 | 前置 `10021061` · `secondary` ≥ 1 | `Hugin_Attack7` |
| 左轮射击 3 `1002_10021081_SelfSkill` | 1.1 估 | 收招 估 | 前置 `10021071`/`10021051`/`10021091` · `secondary` ≥ 1 | `Hugin_Attack8` |
| 蓄力攻击 · 1级 `1002_10022101_ChargeAttack` | 1.3 估 | 0.5 | 第 16 帧可松手，切人窗在出招状态首帧开放 | `Hugin_Focus_FromReadyN` State2 → State6 |
| 蓄力攻击 · 2级 `1002_10022102_ChargeAttack` | 3.2 估 | 1.2 | 取准备状态第 60 帧收束，切人窗在出招状态首帧开放 | `Hugin_Focus_FromReadyN` State2 → State6 |
| 绝技 Q `1002_10023001_Ultimate` | 0.9 估 | 收招 估 | 绝技能量 ≥ 120 | `Hugin_Ultimate` |
| 蓄力强化 E `1002_10024001_SelfSkill` | 2.4 估 | 0.3 | 重力势能满，长按 E 进入特殊射击，起手经过 2 帧过渡 | `Hugin_ChargeShoot` State1 → State3（指令 `10024002`） |
| 处决技 `1002_10025001_Execution` | 2.5 估 | 收招 估 | 可处决 · 解包标签 `401` | `Hugin_Execution1_Stand` |
| 处决技2 `1002_10025002_Execution` | 2.2 估 | 收招 估 | 可处决 · 空中处决，需要目标处于被击飞或浮空状态 · 解包标签 `402` | `Hugin_Execution1_Air` |
| 奇袭技 `1002_10027001_ChainSkill` | 1.5 估 | 收招 估 | 换人时前台反应釜满 | `Hugin_ChainSkill_Rogue`等 3 项 |
| 蓄力攻击 · 快速二级 `1002_10022103_ChargeAttack` | 2.0 估 | 0.2 | 前置 `10021081` · 左轮射击 3 后短按，直接出招 | `Hugin_FocusAttack1` State1 · 窗口第 0–136 帧 |
| 极限闪反追击 `1002_10021091_BasicAttack` | 1.7 估 | 1.4 | 敌方动作 · 触发完美闪避后短按普攻 · 解包标签 `100207` | `Hugin_PerfectDodgeAttack` |
| 化解反击 `1002_10021003_BasicAttack` | 0.8 估 | 0.5 | 敌方动作 · 成功化解后短按普攻 | `Hugin_StepCounterAttack` |
| 化解成功 `1002_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 法索

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 奇袭技 `1003_10031101_ChainSkill` | 1.2 估 | 收招 估 | 换人时前台反应釜满 · 解包标签 `1000` | `Firtho_ChainSkill` |
| 处决技 `1003_exec_default` | 2.0 估 | 收招 估 | 可处决 | `Firtho_Execution1_Air`等 2 项 |
| 极限闪反 `1003_perfect_dodge` | 0.9 估 | 收招 估 | 敌方动作 · 触发完美闪避后短按普攻 · 解包标签 `100301` | `Firtho_PerfectDodgeAttack` |
| 普攻 A1 `1003_10031011_BasicAttack` | 0.5 估 | 收招 估 | 按键见图鉴 | `Firtho_Attack1` |
| 普攻 A2 `1003_10031021_BasicAttack` | 0.8 估 | 收招 估 | 前置 `10031011`/`10031001` | `Firtho_Attack2` |
| 普攻 A3 `1003_10031031_BasicAttack` | 0.5 估 | 收招 估 | 前置 `10031021` | `Firtho_Attack3` |
| 普攻 A4 `1003_10031041_BasicAttack` | 1.7 估 | 收招 估 | 前置 `10031031`/`10032021` | `Firtho_Attack4` |
| 绝技 Q `1003_10033001_Ultimate` | 0.2 | 收招 估 | 绝技能量 ≥ 100 | `Firtho_Ultimate` |
| 第二心脏 · 点按E `1003_10032010_SelfSkill` | 0.8 估 | 收招 估 | `primary` ≥ 6 | `Firtho_SelfSkill` |
| 蓄力技能 · 第二心脏 `1003_10032011_SelfSkill` | 3.2 估 | 2.2 | 按八层针剂的 1.6 秒计时，放出阶段有 24 帧切人锁 | `Firtho_EnhancedSelfSkill` State1 → State4 |
| 第二心脏 · 短蓄 `1003_10032011_short_SelfSkill` | 2.6 | 0.9 | `State1` 第 30 帧松手，`State4` 第 10 帧命中，第 24 帧为脱手点；接自己 Q 时可裁掉后摇 | `Firtho_EnhancedSelfSkill` State1 → State4 |
| 普攻 A5 `1003_10031053_BasicAttack` | 0.9 估 | 收招 估 | 前置 `10031041`/`10032022`/`10031063` | `Firtho_Attack5_2` |
| 普攻 A6 `1003_10031063_BasicAttack` | 0.9 估 | 收招 估 | 前置 `10031053` | `Firtho_Attack6_2` |
| 冲刺攻击 `1003_10031001_BasicAttack` | 0.9 估 | 收招 估 | 解包标签 `4` | `Firtho_RushAttack` |
| 化解反击 `1003_10032021_BasicAttack` | 0.8 估 | 收招 估 | 敌方动作 | `Firtho_CounterAttack` |
| 化解成功 `1003_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 阿芙

零号霰弹的单次输入只结算一发霰弹的七颗弹丸。连续射击状态第 3 帧开火，第 23 帧回到可射击状态，站内按 0.1 秒步长向上对齐为 0.4 秒一发。每发使用通用切人锁，切出会退出零号霰弹形态，备用弹药保留。 [连续射击运行配置](https://github.com/mc-ctrl/SilverPalaceAssets/blob/fd299c5944a52d3df91e98c2eec291ad60c697be/SPSkill/Alf/SelfSkill/Alf_SelfSkillNew_Runtime.json)

1.0.0.41 的霰弹 State14 判定窗口为第 9–12 帧。伤害按首次命中帧记账，该段仍从第 9 帧开始。 [霰弹运行配置](https://github.com/mc-ctrl/SilverPalaceAssets/blob/339edc51dde88aadc7e5eaa275e8ca14bd761184/SPSkill/Alf/SelfSkill/Alf_SelfSkillNew_Runtime.json)

滑铲在公测第 18 帧命中。站内以 0.3 秒为最早切人点，起手后 0.3–0.4 秒衔接队友时使用「滑铲切人」动作，只结算滑铲命中。开镜前窗口的上界沿用站内 0.5 秒首枪时点。A3 衔接首枪可后台结算。长按进入霰弹的接键状态尚无普通切人窗，按收招处理。拙稚的一击的攻击状态前 67 帧明确禁切，普通窗到第 142 帧，换算后在按键起手约 1.4 秒结束禁切，再留 0.2 秒切人容错。空仓蓄力从长按阈值到出枪状态约 0.7 秒。 [滑铲](https://github.com/mc-ctrl/SilverPalaceAssets/blob/c602060820b02cfe83250c50dab3cf902d23d2a9/SPSkill/Alf/SelfSkill/Alf_SelfSlideAttack_Runtime.json) · [拙稚的一击](https://github.com/mc-ctrl/SilverPalaceAssets/blob/0e0d950ed79d59fd54fa25f34b15a67e5c52f420/SPSkill/Alf/SelfSkill/Alf_BlastAttack_Runtime.json) · [空仓蓄力射击](https://github.com/mc-ctrl/SilverPalaceAssets/blob/0e0d950ed79d59fd54fa25f34b15a67e5c52f420/SPSkill/Alf/SelfSkill/Alf_BlastAttackLow_Runtime.json)

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 冲刺攻击 `1004_10041001_BasicAttack` | 1.5 估 | 收招 估 | 解包标签 `4` | `Alf_RushAttack` |
| 普攻 A1 `1004_10041011_BasicAttack` | 0.5 估 | 收招 估 | `auxiliary` ≤ 0 | `Alf_Attack1` |
| 普攻 A2 `1004_10041021_BasicAttack` | 0.8 估 | 0.2 | 前置 `10041011`/`10041001` · `auxiliary` ≤ 0 · 两段命中及补弹可在后台结算 | `Alf_Attack2` |
| 普攻 A3 `1004_10041031_BasicAttack` | 1.6 估 | 收招 估 | 前置 `10041021` · `auxiliary` ≤ 0 | `Alf_Attack3` |
| 防尘机匣 `1004_10042011_ChainSkill` | 1.8 估 | 收招 估 | 换人时前台反应釜满 · 解包标签 `1000` | `Alf_ChainSkill` |
| 防尘机匣 · 摩戈自动切入 `1004_10042011_morgane_ChainSkill` | 1.8 估 | 0.2 | 摩戈 Q 结束自动切入阿芙，消耗摩戈已满的反应釜。奇袭可在后台结算，此次自动切入不启动切人冷却 | 录像复核 |
| 零号霰弹 · 滑铲射击 `1004_10044001_SelfSkill` | 0.8 估 | 收招 | `auxiliary` ≤ 0 · `primary` ≥ 1 · 点 E 自动出首枪，保持零号霰弹 | `Alf_SelfSlideAttack` State1 |
| 零号霰弹 · 滑铲前闪 `1004_10044001_flash_SelfSkill` | 1.0 估 | 收招 | E 出首枪，0.6 秒按 Shift 退出零号霰弹，消耗 20 点战术耐力 | 站内组合动作 |
| 启蒙焰火弹 `1004_10044002_Ultimate` | 1.7 | 收招 估 | 绝技能量 ≥ 120 | `Alf_UltimateNewNew` |
| 处决技 `1004_10045001_Execution` | 2.0 估 | 收招 估 | 可处决 · 解包标签 `401` | `Alf_Execution1_Stand` |
| 极限闪反 `1004_perfect_dodge` | 1.5 估 | 收招 估 | 敌方动作 · 触发完美闪避后短按普攻 · 解包标签 `100401` | `Alf_DodgeAttack` |
| 零号霰弹 · A3 衔接霰弹 `1004_10041041_SelfSkill` | 0.6 估 | 0.2 | 前置 `10041031`/`10041002` · `auxiliary` ≤ 0 · `primary` ≥ 1 · 首枪自动结算 | `Alf_Attack4` State2 |
| 零号霰弹 · 长按进入霰弹 `1004_10042003_SelfSkill` | 0.8 估 | 收招 估 | `auxiliary` ≤ 0 · `primary` ≥ 1 | `Alf_SelfSkillPre` |
| 零号霰弹 · 连续射击 `1004_10042001_SelfSkill` | 0.4 | 单发结束 | 前置 `10044001`/`10041041`/`10042003`/`10042001` · `auxiliary` ≥ 1 · `primary` ≥ 1 · 解包标签 `10044001` | `Alf_SelfSkillNew` State3 |
| 空仓头槌 `1004_10042005_BasicAttack` | 1.2 估 | 收招 估 | `primary` ≤ 0 | `Alf_SelfSkillPreFD` |
| 拙稚的一击 `1004_10042002_ChargeAttack` | 2.3 估 | 1.6 | 长按普攻或 E · `secondary` ≥ 6 · 攻击状态前 67 帧明确禁切 · State1 普通续招封锁最长到第 105 帧，在动作本体内结束 | `Alf_BlastAttack` State1 |
| 空仓蓄力射击 `1004_10042004_ChargeAttack` | 1.9 估 | 0.9 | 长按普攻 · `primary` ≤ 0 · `secondary` ＜ 6 · 出枪之后可脱手 | `Alf_BlastAttackLow` State6 → State2 |
| 化解反击 `1004_10041002_BasicAttack` | 1.4 估 | 收招 估 | 敌方动作 | `Alf_CounterAttackNew` |
| 化解成功 `1004_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 格林

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 冲刺攻击 `1005_10051001_BasicAttack` | 0.5 估 | 收招 估 | 解包标签 `4` | `Grimm_RushAttack` |
| 普攻 A1 `1005_10051011_BasicAttack` | 0.6 估 | 收招 估 | 按键见图鉴 | `Grimm_Attack1` |
| 普攻 A2 `1005_10051021_BasicAttack` | 0.8 估 | 收招 估 | 前置 `10051011`/`10051001` | `Grimm_Attack2` |
| 普攻 A3 `1005_10051031_BasicAttack` | 1.1 估 | 收招 估 | 前置 `10051021` | `Grimm_Attack3` |
| 普攻 A4 `1005_10051041_BasicAttack` | 1.1 估 | 收招 估 | 前置 `10051031`/`10053002`/`10052012`/`10051004`/`10052003` | `Grimm_Attack4` |
| 普攻 A5 `1005_10051051_BasicAttack` | 1.8 估 | 收招 估 | 前置 `10051041` | `Grimm_Attack5` |
| 奇袭技 `1005_10052012_ChainSkill` | 2.1 估 | 收招 估 | 换人时前台反应釜满 · 解包标签 `1000` | `Grimm_ChainSkill` |
| 绝技 Q `1005_10053001_Ultimate` | 1.2 | 收招 估 | 绝技能量 ≥ 100 | `Grimm_Ultimate` |
| 处决技 `1005_10055003_Execution` | 2.1 估 | 收招 估 | 可处决 | `Grimm_Execution1_Air`等 2 项 |
| 极限闪反 `1005_perfect_dodge` | 0.9 估 | 收招 估 | 敌方动作 · 触发完美闪避后短按普攻 · 解包标签 `10052003` | `Grimm_PerfectDodgeAttack` |
| 爆炸新闻 `1005_10053002_SelfSkill` | 1.2 | 1.1 | 无爆炸新闻派生窗口 · `primary` ≥ 30 | `Grimm_Skill_1` State1 |
| 化解反击 `1005_10051004_BasicAttack` | 1.0 估 | 收招 估 | 敌方动作 | `Grimm_StepCounter_Attack` |
| 爆炸新闻 · 持续追踪 `1005_10053003_SelfSkill` | 1.1 估 | 收招 估 | 需爆炸新闻派生窗口 · `primary` ≥ 30 | `Grimm_Skill_2` |
| 蓄力拍摄 `1005_10054001_standard_ChargeAttack` | 2.3 估 | 1.5 估 | 长按普攻，普通松手或对焦超时 · 排轴暂用 1.3 秒蓄力 · `secondary` ≥ 3 | `Grimm_Strafe_P08_Normal` State9 |
| 完美瞬间 `1005_10054001_perfect_ChargeAttack` | 2.3 估 | 1.5 估 | 长按普攻，在对焦区间松手 · 排轴暂用 1.3 秒蓄力 · `secondary` ≥ 3 | `Grimm_Strafe_P08_Normal` State5 |
| 化解成功 `1005_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 劳伦

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| A1 `1006_10061011_BasicAttack` | 0.6 估 | 收招 估 | 按键见图鉴 | `Lorin_Attack1` |
| A2 `1006_10061021_BasicAttack` | 0.7 估 | 收招 估 | 前置 `10061011`/`10061001` | `Lorin_Attack2` |
| A3 `1006_10061031_BasicAttack` | 1.0 估 | 收招 估 | 前置 `10061021`/`10062002`/`10066003` | `Lorin_Attack3` |
| A4 `1006_10061041_BasicAttack` | 0.5 估 | 收招 估 | 前置 `10061031` | `Lorin_Attack4` |
| A5 `1006_10061051_BasicAttack` | 1.0 估 | 收招 估 | 前置 `10061041`/`10066004` | `Lorin_Attack5` |
| 以退为进 `1006_10063011_SelfSkill` | 2.8 估 | 1.9 估 | `secondary` ≥ 60 | `Lorin_SelfSkill` |
| 处决技 `1006_10066011_Execution` | 2.1 估 | 收招 估 | 敌方动作 · 可处决 · 解包标签 `502` | `Lorin_Step_B` |
| 绝技 Q `1006_10068011_Ultimate` | 0.5 | 收招 估 | 绝技能量 ≥ 120 | `Lorin_Ultimate` |
| 奇袭技 `1006_10069011_ChainSkill` | 1.7 估 | 1.6 估 | 换人时前台反应釜满 · 解包标签 `1000` | `Lorin_ChainSkill` |
| 极限闪反 `1006_perfect_dodge` | 0.9 估 | 收招 估 | 敌方动作 · 触发完美闪避后短按普攻 · 解包标签 `100601` | `Lorin_FocusReady_PerfectDodgeAttack` |
| 摇闪 · 接 A3 `1006_10066003_BasicAttack` | 0.3 估 | 收招 估 | 前置 `10061011`/`10061021`/`10061051` | `Lorin_StrafeDodge` |
| 摇闪 · 接 A5 `1006_10066004_BasicAttack` | 0.3 估 | 收招 估 | 前置 `10061031`/`10061041`/`10062002`/`10063011`/`10062004`/`10063001`/`10068011` | `Lorin_StrafeDodge` |
| 银拳的重击 `1006_10062004_SelfSkill` | 2.5 估 | 收招 估 | `primary` ≥ 2 | `Lorin_SuperSelfSkill` |
| 冲刺攻击 `1006_10061001_BasicAttack` | 0.9 估 | 收招 估 | 解包标签 `4` | `Lorin_RushAttack` |
| 化解反击 `1006_10061003_BasicAttack` | 0.9 估 | 收招 估 | 敌方动作 · 成功化解后短按普攻 | `Lorin_StepCounterAttack` |
| 化解成功 `1006_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 尔阁

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 冲刺攻击 `1007_10071001_BasicAttack` | 0.7 估 | 收招 估 | 解包标签 `4` | `Argos_RushAttack` |
| 普攻 A1 `1007_10071011_BasicAttack` | 0.7 估 | 收招 估 | 按键见图鉴 | `Argos_Attack1` |
| 普攻 A2 `1007_10071021_BasicAttack` | 1.0 估 | 收招 估 | 前置 `10071011`/`10071001`/`10076301` | `Argos_Attack2` |
| 普攻 A3 `1007_10071031_BasicAttack` | 1.3 估 | 1.1 | 前置 `10071021`/`10072101` · 解包标签 `10072101` | `Argos_Attack3` State1 |
| 醉意普攻派生 `1007_10071141_BasicAttack` | 1.0 估 | 0.9 | 需醉意 · 前置 `10071031`/`10072003` | `Argos_Attack4-2` State2 |
| 奇袭技 `1007_10072101_ChainSkill` | 2.0 估 | 收招 估 | 换人时前台反应釜满 · 解包标签 `1000` | `Argos_ChainSkill` |
| 阿耳戈斯之眼 `1007_10073001_Ultimate` | 0.4 | 收招 估 | 绝技能量 ≥ 100 | `Argos_Ultimate` |
| 波澜香槟 `1007_10074001_SelfSkill` | 1.3 估 | 收招 估 | 无醉意 · `primary` ≥ 6 | `Argos_E_Enhanced` |
| 处决技 `1007_10075001_Execution` | 2.3 估 | 收招 估 | 可处决 · 解包标签 `401` | `Argos_Execution1_Stand` |
| 极限闪反 `1007_perfect_dodge` | 0.9 估 | 收招 估 | 敌方动作 · 触发完美闪避后短按普攻 · 解包标签 `6021` | `Argos_PerfectDodgeAttack` |
| 静置香槟 `1007_10074002_SelfSkill` | 0.8 估 | 收招 估 | `primary` ≥ 1 · `primary` ≤ 5 | `Argos_E_Empty` |
| 满沫香槟 `1007_10074003_SelfSkill` | 1.4 估 | 收招 估 | 需醉意 · `primary` ≥ 6 | `Argos_E_UltimateEnhanced` |
| 化解反击 `1007_10076301_BasicAttack` | 0.8 估 | 收招 估 | 敌方动作 · 成功化解后短按普攻 | `Argos_CounterAttack` |
| 化解成功 `1007_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 边沁

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 冲刺攻击 `1008_10081001_BasicAttack` | 0.8 估 | 收招 估 | 解包标签 `4` | `Bentham_RushAttack` |
| 普攻 A1 `1008_10081011_BasicAttack` | 0.5 估 | 收招 | 按键见图鉴 | `Bentham_Attack1` State1 |
| 普攻 A2 `1008_10081021_BasicAttack` | 0.9 估 | 收招 估 | 前置 `10081001`/`10081011`/`1008_dodge` | `Bentham_Attack2` |
| 普攻 A3 `1008_10081031_BasicAttack` | 1.0 估 | 0.6 估 | 前置 `10081021`/`10084001`/`10084002`/`1008_dodge`/`10086021` | `Bentham_Attack3` |
| 普攻 A4 `1008_10081041_BasicAttack` | 1.8 估 | 1.4 | 前置 `10081031` | `Bentham_Attack4` State1 |
| 蓄力连踢 `1008_10082004_0_ChargeAttack` | 1.7 估 | 0.9 | 0 资产 · 起手 11 帧，每轮连续踢 30 帧，进入松手状态后可脱手 | `Bentham_FocusSkill_ComboHold` State9 |
| 蓄力连踢 · 1资产 `1008_10082004_1_ChargeAttack` | 1.7 估 | 0.9 | 1 资产 · 起手 11 帧，每轮连续踢 30 帧，进入松手状态后可脱手 | `Bentham_FocusSkill_ComboHold` State9 |
| 蓄力连踢 · 2资产 `1008_10082004_2_ChargeAttack` | 2.2 估 | 1.4 | 2 资产 · 起手 11 帧，每轮连续踢 30 帧，进入松手状态后可脱手 | `Bentham_FocusSkill_ComboHold` State9 |
| 蓄力连踢 · 3资产 `1008_10082004_3_ChargeAttack` | 2.7 估 | 1.9 | 3 资产 · 起手 11 帧，每轮连续踢 30 帧，进入松手状态后可脱手 | `Bentham_FocusSkill_ComboHold` State9 |
| 蓄力连踢 · 4资产 `1008_10082004_4_ChargeAttack` | 3.2 估 | 2.4 | 4 资产 · 起手 11 帧，每轮连续踢 30 帧，进入松手状态后可脱手 | `Bentham_FocusSkill_ComboHold` State9 |
| 蓄力连踢 · 5资产 `1008_10082004_5_ChargeAttack` | 3.7 估 | 2.9 | 5 资产 · 起手 11 帧，每轮连续踢 30 帧，进入松手状态后可脱手 | `Bentham_FocusSkill_ComboHold` State9 |
| 蓄力连踢 · 6资产 `1008_10082004_6_ChargeAttack` | 5.4 估 | 3.4 | 6 资产 · 起手 11 帧，每轮连续踢 30 帧，进入终结段后可脱手 | `Bentham_FocusSkill_ComboHold` State2 |
| 奇袭技 `1008_10082101_ChainSkill` | 2.2 估 | 收招 估 | 换人时前台反应釜满 · 解包标签 `1000` | `Bentham_ChainSkill` |
| 绝技 Q `1008_10083001_Ultimate` | 0.7 | 收招 估 | 绝技能量 ≥ 120 | `Bentham_Ultimate` |
| 技能 E `1008_10084001_SelfSkill` | 1.1 估 | 收招 估 | `secondary` ≥ 40 | `Bentham_Strafe` |
| 技能 E2 `1008_10084002_SelfSkill` | 1.6 估 | 收招 估 | 前置 `10081041`/`10084001` · `secondary` ≥ 40 · 解包标签 `1041` | `Bentham_Strafe_2` |
| 处决技 `1008_10085001_Execution` | 2.6 估 | 收招 估 | 可处决 · 解包标签 `401` | `Bentham_Execution1_Stand` |
| 极限闪反 `1008_perfect_dodge` | 0.9 估 | 收招 估 | 敌方动作 · 触发完美闪避后短按普攻 · 解包标签 `6021` | `Bentham_PerfectDodgeCounter` |
| 化解成功 `1008_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 咯噔队长

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 冲刺攻击 `1009_10091001_BasicAttack` | 1.0 估 | 0.6 | 解包标签 `4`/`10091001` | `Lisa_RushAttack` State1 |
| 普攻 A1 `1009_10091011_BasicAttack` | 0.9 估 | 0.8 估 | 按键见图鉴 | `Lisa_Attack1` |
| 普攻 A2 `1009_10091021_BasicAttack` | 1.4 估 | 1.1 | 前置 `10091001`/`10091011`/`1009_dodge`/`10092004` · 解包标签 `10091021` | `Lisa_Attack2` State1 |
| 普攻 A3 `1009_10091031_BasicAttack` | 1.2 估 | 收招 | 前置 `10091021`/`1009_dodge` | `Lisa_Attack3` State1 |
| 普攻 A4 `1009_10091041_BasicAttack` | 3.1 估 | 1.6 | 前置 `10091031` | `Lisa_Attack4` State1 |
| 低压重击 `1009_10092001_ChargeAttack` | 1.2 估 | 0.2 | 压力低于 30，出招状态的切人窗从首帧开放 | `Lisa_FocusSkill_L0` State2 |
| 奇袭技 `1009_10092011_ChainSkill` | 1.7 估 | 收招 估 | 换人时前台反应釜满 · 解包标签 `1000` | `Lisa_ChainSkill` |
| 技能 E `1009_10093011_SelfSkill` | 2.9 估 | 0.2 | `secondary` ≥ 60 | `Lisa_SelfSkill_Press` State4 |
| 绝技 Q `1009_10094001_Ultimate` | 1.5 | 收招 估 | 绝技能量 ≥ 120 | `Lisa_Ultimate` |
| 处决技 `1009_10095001_Execution` | 2.3 估 | 收招 估 | 可处决 · 解包标签 `401` | `Lisa_Execution1_Stand` |
| 极限闪反 `1009_perfect_dodge` | 1.1 估 | 收招 估 | 敌方动作 · 触发完美闪避后短按普攻 · 解包标签 `10092004` | `Lisa_PerfectDodgeAttack` |
| 蓄力攻击 · 一级释放 `1009_10092002_level1_ChargeAttack` | 2.0 估 | 0.2 | 起手即松手，后续可在后台结算 | `Lisa_FocusSkill_L3` State1 首帧开放合轴并缓存松手，第 56–61 帧检查并转 State3 |
| 蓄力攻击 · 连续至2级 `1009_10092002_level2_ChargeAttack` | 4.2 估 | 3.5 估 | 蓄力 2.6 秒 · `primary` ≥ 30 | `Lisa_FocusSkill_L3` |
| 蓄力攻击 · 连续至3级 `1009_10092002_level3_ChargeAttack` | 7.1 估 | 4.9 估 | 蓄力 3.4 秒 · `primary` ≥ 90 | `Lisa_FocusSkill_L3` |
| 蓄力攻击 · 快速至2级 `1009_10092003_level2_ChargeAttack` | 2.7 估 | 0.2 | 起手为二级，排轴按先松手再切人 · 前置 `10091021`/`10091031`/`10091041`/`10093011`/`10094001` · `primary` ≥ 30 | `Lisa_FocusSkill_L3_Quick` State1 首帧开放合轴并缓存松手，第 58–62 帧检查并转 State2 |
| 蓄力攻击 · 快速至3级 `1009_10092003_level3_ChargeAttack` | 5.5 估 | 3.9 估 | 蓄力 2.5 秒 · 前置 `10091021`/`10091031`/`10091041` · `primary` ≥ 60 | `Lisa_FocusSkill_L3_Quick` |
| 化解成功 `1009_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 古科

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 冲刺攻击 `1016_10161001_BasicAttack` | 0.6 估 | 收招 估 | 解包标签 `4` | `Guna_RushAttack` |
| 普攻 A1 `1016_10161011_BasicAttack` | 0.5 估 | 收招 估 | 按键见图鉴 | `Guna_Attack1` |
| 普攻 A2 `1016_10161021_BasicAttack` | 1.0 估 | 收招 估 | 前置 `10161001`/`10161011` | `Guna_Attack2` |
| 普攻 A3 `1016_10161031_BasicAttack` | 1.0 估 | 收招 估 | 前置 `10161021` | `Guna_Attack3` |
| 普攻 A4 `1016_10161041_BasicAttack` | 1.6 估 | 收招 估 | 前置 `10161031` | `Guna_Attack4` |
| 蓄力攻击 · 二级 `1016_10162102_ChargeAttack` | 3.2 估 | 0.2 | 研究结论满后长按触发，出招状态的切人窗从首帧开放 | `Guna_Focus_FromReadyN` State6 |
| 绝技 Q `1016_10163001_Ultimate` | 0.2 | 收招 估 | 绝技能量 ≥ 100 | `Guna_Ultimate` |
| 蓄力技能 E `1016_10164101_SelfSkill` | 3.0 估 | 0.5 | 学术热忱满，第 16 帧起检测长按 E，进入释放状态后可在余下动作中切人 | `Guna_Skill` State2 → State1 |
| 处决技 `1016_10165001_Execution` | 2.5 估 | 收招 估 | 可处决 · 解包标签 `401` | `Guna_Execution1_Stand` |
| 奇袭技 `1016_10167001_ChainSkill` | 1.9 估 | 收招 估 | 换人时前台反应釜满。本性 II 的全队伤害 +10% 最多 1 层，持续 50 秒，再次触发刷新时长 | `Guna_ChainSkill_Rogue`等 3 项 |
| 极限闪反 `1016_perfect_dodge` | 2.3 估 | 收招 估 | 敌方动作 · 触发完美闪避后短按普攻 · 解包标签 `101601` | `Guna_PerfectDodgeAttack` |
| 实践 `1016_practice` | 0.1 | 收招 估 | 按键见图鉴 | 对应状态待定位 |
| 化解成功 `1016_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 厄什栗

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 冲刺攻击 `1501_15011001_BasicAttack` | 0.6 估 | 收招 估 | 常态 · 解包标签 `4` | `Ashley_RushAttack` |
| 普攻 A1 `1501_15011011_BasicAttack` | 0.5 估 | 收招 估 | 常态 | `Ashley_Attack1` |
| 普攻 A2 `1501_15011021_BasicAttack` | 0.8 估 | 收招 估 | 常态 · 前置 `15011001`/`15011011`/`1501_dodge` | `Ashley_Attack2` |
| 普攻 A3 `1501_15011031_BasicAttack` | 0.8 估 | 收招 估 | 常态 · 前置 `15011021`/`15012001`/`1501_dodge`/`15016021` | `Ashley_Attack3` |
| 普攻 A4 `1501_15011041_BasicAttack` | 0.5 估 | 收招 | 常态 · 前置 `15011031` | `Ashley_Attack4` State1 |
| 普攻 A5 `1501_15011051_BasicAttack` | 1.1 估 | 收招 估 | 常态 · 前置 `15011041` | `Ashley_Attack5` |
| 爆发普攻1 `1501_15011111_BasicAttack` | 0.8 估 | 收招 估 | 淬火 | `Ashley_FlareAttack1` |
| 蓄力·普攻 `1501_15012001_ChargeAttack` | 1.1 估 | 0.2 | 常态长按触发，出招状态的切人窗从首帧开放 | `Ashley_Attack_Hold` State1 |
| 绝技 Q · 淬火 `1501_15013001_Ultimate` | 0.3 | 收招 估 | 绝技能量 ≥ 120 · 常态 | `Ashley_Ultimate` |
| 机枪点射·首发 `1501_15014001_SelfSkill` | 0.8 估 | 收招 估 | 常态 · `auxiliary` ≥ 25 | `Ashley_Strafe_MachineGun_Normal` |
| 再熔炼 · 完整连射 `1501_15014002_SelfSkill` | 3.0 估 | 收招 估 | 常态 · `auxiliary` ≥ 80 | `Ashley_SelfSkill` |
| 奇袭技 `1501_15014003_ChainSkill` | 2.0 估 | 收招 估 | 换人时前台反应釜满 · 施放回复 30 点热能 | `Ashley_ChainSkill` State5 |
| 淬火战技 `1501_15014201_SelfSkill` | 2.1 | 0.2 | 无烈焰灰烟充能中 · 淬火 · 短按一次，四段扫射后自动接九段追击 | `Ashley_FlareSelfSkill` State2/3 → State4 |
| 处决技 `1501_15015001_Execution` | 2.6 估 | 收招 估 | 可处决 · 解包标签 `401` | `Ashley_Execution1_Stand` |
| 处决技2 `1501_15015101_Execution` | 2.2 估 | 收招 估 | 可处决 · 地面特殊处决，需要目标匹配专用处决规则 · 解包标签 `403` | `Ashley_Execution2_Stand` |
| 极限闪反 `1501_perfect_dodge` | 1.1 估 | 收招 估 | 敌方动作 · 触发完美闪避后短按普攻 · 解包标签 `6021` | `Ashley_CounterAttack` |
| 爆发普攻2 `1501_15011121_BasicAttack` | 0.8 估 | 收招 估 | 淬火 · 前置 `15011111` | `Ashley_FlareAttack2` |
| 爆发普攻3 `1501_15011131_BasicAttack` | 1.2 估 | 收招 估 | 淬火 · 前置 `15011121` | `Ashley_FlareAttack3` |
| 爆发普攻4 `1501_15011141_BasicAttack` | 1.6 估 | 收招 估 | 淬火 · 前置 `15011131` | `Ashley_FlareAttack4` |
| 爆发普攻4 · 速接 `1501_15011141_quick_BasicAttack` | 1.6 估 | 收招 估 | 本性 ≥ 1 · 淬火 · 前置 `15014201` | `Ashley_FlareAttack4` |
| 蓄力·强化重击 `1501_15014102_ChargeAttack` | 1.8 估 | 0.2 | 热能满，出招状态的切人窗从首帧开放 | `Ashley_EnhancedSelfSkill` State1 |
| 机枪扫射 · 6发 `1501_15014101_SelfSkill` | 1.6 估 | 收招 估 | 常态 · `auxiliary` ≥ 25 · `auxiliary` ＜ 28 | `Ashley_SelfSkill` |
| 机枪扫射 · 7发 `1501_15014101_7shots_SelfSkill` | 1.7 估 | 收招 估 | 常态 · `auxiliary` ≥ 28 · `auxiliary` ＜ 32 | `Ashley_SelfSkill` |
| 机枪扫射 · 8发 `1501_15014101_8shots_SelfSkill` | 1.7 估 | 收招 估 | 常态 · `auxiliary` ≥ 32 · `auxiliary` ＜ 36 | `Ashley_SelfSkill` |
| 机枪扫射 · 9发 `1501_15014101_9shots_SelfSkill` | 1.8 估 | 收招 估 | 常态 · `auxiliary` ≥ 36 · `auxiliary` ＜ 40 | `Ashley_SelfSkill` |
| 机枪扫射 · 10发 `1501_15014101_10shots_SelfSkill` | 1.9 估 | 收招 估 | 常态 · `auxiliary` ≥ 40 · `auxiliary` ＜ 44 | `Ashley_SelfSkill` |
| 机枪扫射 · 11发 `1501_15014101_11shots_SelfSkill` | 1.9 估 | 收招 估 | 常态 · `auxiliary` ≥ 44 · `auxiliary` ＜ 48 | `Ashley_SelfSkill` |
| 机枪扫射 · 12发 `1501_15014101_12shots_SelfSkill` | 2.0 估 | 收招 估 | 常态 · `auxiliary` ≥ 48 · `auxiliary` ＜ 52 | `Ashley_SelfSkill` |
| 机枪扫射 · 13发 `1501_15014101_13shots_SelfSkill` | 2.1 估 | 收招 估 | 常态 · `auxiliary` ≥ 52 · `auxiliary` ＜ 56 | `Ashley_SelfSkill` |
| 机枪扫射 · 14发 `1501_15014101_14shots_SelfSkill` | 2.1 估 | 收招 估 | 常态 · `auxiliary` ≥ 56 · `auxiliary` ＜ 60 | `Ashley_SelfSkill` |
| 机枪扫射 · 15发 `1501_15014101_15shots_SelfSkill` | 2.2 估 | 收招 估 | 常态 · `auxiliary` ≥ 60 · `auxiliary` ＜ 64 | `Ashley_SelfSkill` |
| 机枪扫射 · 16发 `1501_15014101_16shots_SelfSkill` | 2.3 估 | 收招 估 | 常态 · `auxiliary` ≥ 64 · `auxiliary` ＜ 68 | `Ashley_SelfSkill` |
| 机枪扫射 · 17发 `1501_15014101_17shots_SelfSkill` | 2.3 估 | 收招 估 | 常态 · `auxiliary` ≥ 68 · `auxiliary` ＜ 72 | `Ashley_SelfSkill` |
| 机枪扫射 · 18发 `1501_15014101_18shots_SelfSkill` | 2.4 估 | 收招 估 | 常态 · `auxiliary` ≥ 72 · `auxiliary` ＜ 76 | `Ashley_SelfSkill` |
| 机枪扫射 · 19发 `1501_15014101_19shots_SelfSkill` | 2.5 估 | 收招 估 | 常态 · `auxiliary` ≥ 76 · `auxiliary` ＜ 80 | `Ashley_SelfSkill` |
| 战技装填 `1501_15014103_SelfSkill` | 1.1 估 | 0.3 估 | 常态 · 前置 `15011041` | `Ashley_SelfSkill_Reload` |
| 共燃于烬 `1501_15013002_Ultimate` | 2.4 | 收招 估 | 淬火 · `primary` ≥ 0.1 | `Ashley_Ultimate2` |
| 化解成功 `1501_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 库拉蒂

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 冲刺攻击 `1502_15021001_BasicAttack` | 1.0 估 | 收招 估 | 解包标签 `4` | `Gratia_RushAttack` |
| 普攻 A1 `1502_15021011_BasicAttack` | 0.8 估 | 收招 估 | 按键见图鉴 | `Gratia_Attack1` |
| 普攻 A2 `1502_15021021_BasicAttack` | 1.5 估 | 收招 估 | 前置 `15021001`/`15021011`/`1502_15022001_ChargeAttack` | `Gratia_Attack2` |
| 普攻 A3 `1502_15021031_BasicAttack` | 0.9 估 | 收招 估 | 前置 `15021021`/`1502_dodge` | `Gratia_Attack3` |
| 普攻 A4 `1502_15021041_BasicAttack` | 1.0 估 | 收招 估 | 前置普攻 A3、二级蓄力或衔接重击，按通用续招校验 | `Gratia_Attack4` |
| 普攻 A5 `1502_15021051_BasicAttack` | 1.9 估 | 收招 估 | 前置 `15021041`/`15021042` | `Gratia_Attack5` |
| 蓄力攻击 · 1级 `1502_15022001_ChargeAttack` | 1.8 估 | 0.5 | 起手缓存松手，第 16 帧起可进释放状态 | `Gratia_FocusSkill` State1 → State3 |
| 蓄力攻击 · 2级 `1502_15022002_ChargeAttack` | 3.6 估 | 1.9 估 | 蓄力 1.5 秒 | `Gratia_FocusSkill` |
| 蓄力攻击 · 2级短蓄 `1502_15022002_short_ChargeAttack` | 3.0 | 1.0 | 通用蓄力指令 | `Gratia_FocusSkill` State1 第 16 帧进入 State2，30 帧后进入 State4，接普通续招于 State4 第 119 帧解锁 |
| 衔接重击 `1502_15022002_after_q_ChargeAttack` | 3.2 | 0.2 | Q、E（含速接 E）或 A5 收招时预输入长按普攻，直接从重击出招起算，保留两段命中。A5 后回切入口依据实战录像录轴，E 后复用同一重击配置 | `Gratia_FocusSkill` State4，动作状态至第 175 帧（计两次钝帧共 3.2 秒），A/L 解锁第 119 帧、命中第 29/100 帧 |
| 技能 E `1502_15022011_SelfSkill` | 2.6 | 0.2 | `primary` ≥ 100 | `Gratia_SelfSkill` |
| 奇袭技 `1502_15022021_ChainSkill` | 2.2 估 | 收招 估 | 换人时前台反应釜满 · 解包标签 `1000` | `Gratia_ChainSkill` |
| 绝技 Q `1502_15023001_Ultimate` | 0.0 | 收招 估 | 绝技能量 ≥ 100 | `Gratia_Ultimate` |
| 处决技 `1502_15025001_Execution` | 2.0 估 | 收招 估 | 可处决 · 解包标签 `401` | `Gratia_Execution1_Stand` |
| 处决技2 `1502_15025101_Execution` | 2.0 估 | 收招 估 | 可处决 · 解包标签 `403` | `Gratia_Execution2_Stand` |
| 极限闪反 · A4 `1502_perfect_dodge` | 1.0 | 收招 估 | 敌方动作 · 触发完美闪避后短按普攻 · 解包标签 `150201` | `Gratia_PerfectDodge_Attack` |
| 流动之盾 · A5 快速衔接 `1502_15022012_SelfSkill` | 1.9 | 收招 估 | 前置 `15021051` · `primary` ≥ 100 · 在普攻 A5 起手后 0.50–1.05 秒短按 E，需要满 100 肌肉记忆 · 解包标签 `15021051` | `Gratia_SelfSkill_Attack5` |
| 化解成功 `1502_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 雷可司

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 冲刺攻击 `1503_15031001_BasicAttack` | 0.4 估 | 收招 估 | 解包标签 `4` | `Rex_RushAttack` |
| 普攻 A1 `1503_15031011_BasicAttack` | 0.6 估 | 收招 | 按键见图鉴 | `Rex_Attack1` State1 |
| 普攻 A2 `1503_15031021_BasicAttack` | 1.3 估 | 收招 估 | 前置 `15031011`/`15031001` | `Rex_Attack2` |
| 普攻 A3 `1503_15031031_BasicAttack` | 1.6 估 | 1.4 | 前置 `15031021` | `Rex_Attack3` State1 |
| 普攻 A4 `1503_15031041_BasicAttack` | 1.5 估 | 1.0 | 前置 `15031031`/`15034021` | `Rex_Attack4` State1 |
| 奇袭技 `1503_15032101_ChainSkill` | 2.4 估 | 收招 估 | 换人时前台反应釜满 · 解包标签 `1000` | `Rex_ChainSkill` |
| 绝技 Q `1503_15033001_Ultimate` | 2.0 | 收招 估 | 绝技能量 ≥ 120 | `Rex_Ultimate` |
| 多形态铁律 · 双棍 `1503_15034011_SelfSkill` | 0.8 估 | 收招 估 | `primary` ≥ 60 · `secondary` ≤ 59 | `Rex_TransAttack1` |
| 处决技 `1503_15035001_Execution` | 2.5 估 | 收招 估 | 可处决 · 解包标签 `401` | `Rex_Execution1_Stand` |
| 处决技2 `1503_15035101_Execution` | 2.2 估 | 收招 估 | 可处决 · 解包标签 `403` | `Rex_Execution2_Stand_Predator` |
| 极限闪反 `1503_perfect_dodge` | 1.3 估 | 收招 估 | 敌方动作 · 触发完美闪避后短按普攻 · 解包标签 `2001` | `Rex_FocusSkill` |
| 多形态铁律 · 长棍 `1503_15034021_SelfSkill` | 1.2 估 | 收招 估 | 前置 `15034011`/`15034012`/`15034013` · `primary` ≥ 60 · `secondary` ≤ 59 | `Rex_TransAttack2` |
| 多形态铁律 · 双截棍 `1503_15034031_SelfSkill` | 2.0 估 | 收招 估 | `secondary` ≥ 60 | `Rex_TransAttack3` |
| 化解成功 `1503_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 红蔷薇

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 冲刺攻击 `1504_15041001_BasicAttack` | 0.6 估 | 收招 | 解包标签 `4` | `Rosy_RushAttack` State1 |
| 绝技 Q `1504_15041005_Ultimate` | 0.0 | 收招 估 | 绝技能量 ≥ 100 | `Rosy_Ultimate` |
| A1 `1504_15041011_BasicAttack` | 0.4 估 | 收招 估 | 按键见图鉴 | `Rosy_Attack1` |
| A2 `1504_15041021_BasicAttack` | 0.6 估 | 收招 估 | 前置 `15041001`/`15041011`/`1504_dodge` | `Rosy_Attack2` |
| A3 `1504_15041031_BasicAttack` | 0.9 估 | 收招 估 | 前置 `15041021` | `Rosy_Attack3` |
| A4 `1504_15041041_BasicAttack` | 1.1 估 | 收招 估 | 前置 `15041031` | `Rosy_Attack4` |
| A5 `1504_15041051_BasicAttack` | 1.3 估 | 1.0 估 | 前置 `15041041` | `Rosy_Attack5` |
| 蓄力攻击 · 1级 `1504_15042001_ChargeAttack` | 0.9 估 | 0.5 | 燃烧能量耗尽，第 16 帧起可进释放状态 | `Rosy_FocusReady` State2 → State6 |
| 战技 E `1504_15042002_ChargeAttack` | 2.3 估 | 收招 估 | `primary` ≥ 6 | `Rosy_SuperFocusReady` |
| 极限闪反 · 重击 `1504_15042003_SelfSkill` | 1.2 估 | 收招 估 | 敌方动作 · 触发完美闪避后短按普攻 · 解包标签 `15042004` | `Rosy_FocusReady_Dodge` |
| 奇袭技 `1504_15042101_ChainSkill` | 1.7 估 | 收招 估 | 换人时前台反应釜满 · 解包标签 `1000` | `Rosy_ChainSkill` |
| 瞄准射击 `1504_15044001_SelfSkill` | 0.7 估 | 收招 估 | 按键见图鉴 | `Rosy_Self_Strafe` |
| 强化射击 `1504_15044002_SelfSkill` | 3.1 估 | 2.4 估 | 前置 `15042002` · `secondary` ≥ 0.001 | `Rosy_SuperSelf` |
| 处决技 `1504_15045001_Execution` | 2.1 估 | 收招 估 | 可处决 · 解包标签 `401` | `Rosy_Execution_Stand` |
| 处决技2 `1504_15045002_Execution` | 2.0 估 | 收招 估 | 可处决 · 空中处决，需要目标处于被击飞或浮空状态 · 解包标签 `402` | `Rosy_Execution_Air` |
| 蓄力攻击 · 2级 `1504_15042001_level2_ChargeAttack` | 4.3 估 | 1.9 估 | 蓄力 1.5 秒 · `secondary` ≤ 0 · 燃烧能量尚未耗尽，长按普攻会触发强化射击 | `Rosy_FocusReady` |
| 化解成功 `1504_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 馨西亚二世

1.0.0.41 将 A5 的 State3、State4 和 E 的 State3、State6 分成第 110 帧前后的两段动作状态。两段均限制操作，按站内 0.1 秒精度使用原衔接时刻。 [A5 运行配置](https://github.com/mc-ctrl/SilverPalaceAssets/blob/339edc51dde88aadc7e5eaa275e8ca14bd761184/SPSkill/Cynthia/Attack/Cynthia_Attack5_Runtime.json) · [E 运行配置](https://github.com/mc-ctrl/SilverPalaceAssets/blob/339edc51dde88aadc7e5eaa275e8ca14bd761184/SPSkill/Cynthia/Skill/Cynthia_Skill_Runtime.json)

A4 滚动冲刺的伤害任务在起手 37 帧后开始，按 0.1 秒间隔判定，单次最多 18 段。同一状态开始持续回糖。糖分槽上限为 200 原始能量，滚动每秒额外回复 45 原始能量，折算为界面 22.5 点。算上每秒 2.5 点自然回复，滚动段每秒共回 25 点。排轴中一次完整的 2.5 秒 A4 额外给 42.375 点糖分，额外回复按动作时长计算，队友绝技遮罩只压缩这部分回复对应的挑战计时。提前松手接 A5 时停止滚动伤害和额外回糖。牵引任务没有独立伤害倍率。 [A4 公测运行配置](https://github.com/mc-ctrl/SilverPalaceAssets/blob/fd299c5944a52d3df91e98c2eec291ad60c697be/SPSkill/Cynthia/Attack/Cynthia_Attack4_Runtime.json#L323-L360)

普通跃击从起跳到落地有效动作共 199 帧，站内按 3.4 秒记录。选择自然落地时，切出后跃击继续结算，回场须等落地才可重新起跳。普通续接和高亮续接都需留在前台再点 E，后者还需要命中转盘亮区。空中强化跃击也由二世留在前台衔接。跃击操作独立的资源槽，糖分槽 #101 在前后台按相同速率自然回复，所有跃击分支照常每秒回 2.5 点。 [跃击公测运行配置](https://github.com/mc-ctrl/SilverPalaceAssets/blob/c602060820b02cfe83250c50dab3cf902d23d2a9/SPSkill/Cynthia/Skill/Cynthia_Skill_Runtime.json) · [糖分槽配置](https://github.com/mc-ctrl/SilverPalaceAssets/blob/c602060820b02cfe83250c50dab3cf902d23d2a9/LogicRes/Configs/SPCharacterDataDriven/InstanceCharacterData/Cynthia/WeaponData/BattleEmptyHand/Logic/BattleEmptyHand_Logic_AmmoDepot_Cynthia.json#L12-L30)

糖果炸弹的蓄力状态可在第 30 帧松手，最迟第 149 帧进入投掷。排轴按 0.1 秒精度提供 0.5–2.4 秒蓄力，默认 0.9 秒。蓄力期间挑战计时按 0.2 倍推进，队友已开始的动作照常结算。比如 0.9 秒蓄力在挑战计时上记为 0.2 秒。投掷段仍按 0.9 秒记录，糖分在松手时扣除。旧分享轴沿用原来的压缩动作，双击糖果炸弹选择蓄力时间可切到带时缓遮罩的版本。 [糖果炸弹运行配置](https://github.com/mc-ctrl/SilverPalaceAssets/blob/fd299c5944a52d3df91e98c2eec291ad60c697be/SPSkill/Cynthia/Focus/Cynthia_Focus_Runtime.json#L123-L131) · [慢速曲线](https://github.com/mc-ctrl/SilverPalaceAssets/blob/c602060820b02cfe83250c50dab3cf902d23d2a9/LogicRes/Configs/Curve/TimeDilation/SpecialStateWindow/TimeDilation_Common_FocusSkill_forCynthiaFocus.json)

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 冲刺攻击 `1505_15051001_BasicAttack` | 0.7 估 | 收招 估 | 解包标签 `4` | `Cynthia_RushAttack` |
| 普攻 A1 `1505_15051011_BasicAttack` | 0.4 估 | 收招 估 | 按键见图鉴 | `Cynthia_Attack1` |
| 普攻 A2 `1505_15051021_BasicAttack` | 0.5 估 | 收招 估 | 前置 `15051001`/`15051011` | `Cynthia_Attack2` |
| 普攻 A3 `1505_15051031_BasicAttack` | 0.6 估 | 收招 估 | 前置 `15051021` | `Cynthia_Attack3` |
| 绝技 Q `1505_15053001_Ultimate` | 0.1 | 收招 估 | 绝技能量 ≥ 100 | `Cynthia_Ultimate` |
| 闪避后 `1505_15056001_Execution` | 2.0 估 | 收招 估 | 敌方动作 · 可处决 · 解包标签 `502` | `Cynthia_Step_B` |
| 奇袭技 `1505_15057001_ChainSkill` | 2.1 估 | 收招 估 | 换人时前台反应釜满 · 解包标签 `1000` | `Cynthia_ChainSkill` |
| 极限闪反 `1505_perfect_dodge` | 0.9 估 | 收招 估 | 敌方动作 · 触发完美闪避后短按普攻 · 解包标签 `15056001` | `Cynthia_DodgeAttack` |
| 普攻 A4 · 滚动冲刺 `1505_15051041_BasicAttack` | 2.5 估 | 收招 估 | 前置 `15051031` | `Cynthia_Attack4` |
| 普攻 A5 `1505_15051051_BasicAttack` | 1.1 估 | 收招 估 | 前置 `15051041` | `Cynthia_Attack5` |
| 糖果炸弹 `1505_15051101_ChargeAttack` | 默认走表 1.1 估 | 默认走表 0.4 | 双击可调蓄力 · `primary` ≥ 100 · `State3` 的合轴窗口至第 40 帧，叠加蓄力时间和 0.2 秒容错 | [`Cynthia_Focus`](https://github.com/mc-ctrl/SilverPalaceAssets/blob/fd299c5944a52d3df91e98c2eec291ad60c697be/SPSkill/Cynthia/Focus/Cynthia_Focus_Runtime.json#L264-L276) |
| 跃击 · 自然落地 `1505_15052010_SelfSkill` | 3.4 | 0.2 | `secondary` ＜ 100 | `Cynthia_Skill` |
| 跃击 · 续接 `1505_15052010_continue_SelfSkill` | 1.6 | 续接前保持前台 | `secondary` ＜ 100 · 1.6 秒续接 | `Cynthia_Skill` |
| 高亮跃击 · 自然落地 `1505_15052010_highlight_SelfSkill` | 5.0 | 0.2 | 在前一跃击的固定续接点短按 E · `secondary` ＜ 100 | `Cynthia_Skill` |
| 高亮跃击 · 续接 `1505_15052010_highlight_continue_SelfSkill` | 1.3 | 续接前保持前台 | 在前一跃击的固定续接点短按 E · `secondary` ＜ 100 · 1.3 秒续接 | `Cynthia_Skill` |
| 强化跃击 · 地面起手 `1505_15052011_SelfSkill` | 2.2 | 0.2 | `secondary` ≥ 100 | `Cynthia_Skill_Enhanced` |
| 强化跃击 · 跃击中衔接 `1505_15052010_enhanced_SelfSkill` | 1.4 | 0.2 | 在前一跃击的固定续接点短按 E · `secondary` ≥ 100 | `Cynthia_Skill` |
| 化解反击 `1505_15051003_BasicAttack` | 0.8 估 | 收招 估 | 敌方动作 · 成功化解后短按普攻 · 解包标签 `15056201` | `Cynthia_CounterAttack` |
| 化解成功 `1505_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 蓝舌

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 普攻 A1 `1010_10101011_BasicAttack` | 0.7 估 | 收招 估 | 按键见图鉴 | `Skink_Attack1` |
| 普攻 A2 `1010_10101021_BasicAttack` | 0.8 估 | 0.4 | 前置 `10101001`/`10101011` | `Skink_Attack2` State1 |
| 普攻 A3 `1010_10101031_BasicAttack` | 0.9 估 | 收招 | 前置 `10101021` | `Skink_Attack3` State1 |
| 普攻 A4 `1010_10101041_BasicAttack` | 0.8 估 | 收招 估 | 前置 `10101031`/`10102001`/`10102014` | `Skink_Attack4` |
| 蓄力匿形 `1010_10102001_ChargeAttack` | 1.6 估 | 0.9 估 | 长按普攻 · 暂按 0.7 秒起手 · 前置 `10101031`/`10101041`/`10102011`/`10102012`/`10102013` | `Skink_Attack3-2` State1 |
| 短镖 E1 `1010_10102011_SelfSkill` | 1.0 估 | 收招 估 | `primary` ≥ 1 | `Skink_SelfAttack1` |
| 短镖 E2 `1010_10102012_SelfSkill` | 1.0 估 | 收招 估 | 前置 `10102011` · `primary` ≥ 1 | `Skink_SelfAttack2` |
| 短镖 E3 `1010_10102013_SelfSkill` | 1.0 估 | 收招 估 | 前置 `10102012` · `primary` ≥ 1 | `Skink_SelfAttack3` |
| 蓄力六镖 `1010_10102014_SelfSkill` | 2.1 估 | 0.7 估 | 长按 E · 暂按 0.5 秒起手 · `primary` ≥ 6 · 四镖发射后自动转入后两镖 | `Skink_SelfAttack_Hold` State4 → State5 |
| 冲刺攻击 `1010_10101001_BasicAttack` | 0.8 估 | 0.7 | 解包标签 `4` | `Skink_Dodge_Attack` State1 |
| 化解反击 `1010_10102021_BasicAttack` | 0.8 估 | 收招 估 | 敌方动作 · 前置 `10106101`/`10106102`/`10106103`/`10106104`/`10106105`/`10106106`/`10106201`/`10106202` | `Skink_CounterAttack` |
| 极限闪反 `1010_10102022_BasicAttack` | 1.0 估 | 收招 估 | 敌方动作 · 前置 `10106001`/`10106002` · 解包标签 `101002` | `Skink_PerfectDodgeAttack` |
| 深渊涌现而出 `1010_10103001_Ultimate` | 1.8 估 | 收招 估 | 绝技能量 ≥ 100 | `Skink_Ultimate` |
| 奇袭 `1010_10102033_ChainSkill` | 2.2 | 收招 | 换人时前台反应釜满 · 解包标签 `1000` | `Skink_ChainSkill` |
| 处决技 `1010_10105001_Execution` | 2.4 估 | 收招 估 | 可处决 · 解包标签 `401` | `Skink_Execution1_Stand` |
| 化解成功 `1010_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 考狄莱

公测指令的「大招后-普攻4短按」和「大招后-普攻4长按」均以前置 `10113001` 接 `10111041`。智能排轴在合法的绝技结束点优先衔接 A4。选中自己的绝技后用同一角色的插入按钮，可以在绝技收招处接续动作。 [考狄莱指令表](https://github.com/mc-ctrl/SilverPalaceAssets/blob/fd299c5944a52d3df91e98c2eec291ad60c697be/LogicRes/Configs/SPCharacterDataDriven/InstanceCharacterData/Cordelia/CommandData/DT_Command_Cordelia.json#L74-L115)

E 骑乘收尾后可直接接 A3。普通 A3 和化解接三段都发放 `101101`，可主动按右键接特殊化解，再接 A4。A3 的基础伤害分别从第 22、40、59、61 帧开始，转速在第 22、40、59 帧恢复 3、3、4 点。派生前已经结算的命中和转速保留，后续段数取消。特殊化解在自身第 22 帧结算一次伤害，并恢复 40 点链锯转速和 90 点体力。 [A3 运行配置](https://github.com/mc-ctrl/SilverPalaceAssets/blob/0e0d950ed79d59fd54fa25f34b15a67e5c52f420/SPSkill/Cordelia/Attack/Cordelia_Attack3_Runtime.json) · [公测指令表](https://github.com/mc-ctrl/SilverPalaceAssets/blob/0e0d950ed79d59fd54fa25f34b15a67e5c52f420/LogicRes/Configs/SPCharacterDataDriven/InstanceCharacterData/Cordelia/CommandData/DT_Command_Cordelia.json#L272-L299) · [特殊化解运行配置](https://github.com/mc-ctrl/SilverPalaceAssets/blob/0e0d950ed79d59fd54fa25f34b15a67e5c52f420/SPSkill/Cordelia/SelfSkill/Cordelia_SpecialCharge_Runtime.json)

图鉴、手动排轴和自动搜索使用单个「A3 化解」动作。2026-12-19 的快速收尾实录中，E 在录像约 0.9 秒起手，约 1.53～1.75 秒出现五段骑乘伤害，约 1.9 秒出现收尾伤害。约 2.4 秒衔接 A3，右下角化解按钮约 2.46 秒亮起，约 3.1 秒化解命中，约 3.76 秒起手 A4。按录像取整到 0.1 秒。这个衔接保留骑乘和收尾命中，提前化解使 A3 本身未出伤。快速收尾的体力和转速按解包的起手、收尾任务折算。
E 骑乘起手配置了可继续结算的合轴窗口。站内沿用 0.2 秒切人容错。骑乘前台期间每 0.1 秒消耗 4 点体力，切后台时停止该次骑乘的后续体力消耗。切回等待原骑乘收尾后，可续接 A3 或 A3 化解，再衔接 A4。智能排轴在开启「允许切回续段」时探索这条路线。 [骑乘窗口与体力任务](https://github.com/mc-ctrl/SilverPalaceAssets/blob/fd299c5944a52d3df91e98c2eec291ad60c697be/SPSkill/Cordelia/SelfSkill/Cordelia_SelfSkill_Runtime.json)


| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 普攻 A1 `1011_10111011_BasicAttack` | 0.8 估 | 收招 估 | 按键见图鉴 | `Cordelia_Attack1` |
| 普攻 A2 `1011_10111021_BasicAttack` | 1.0 估 | 收招 估 | 前置 `10111001`/`10111011` | `Cordelia_Attack2` |
| 普攻 A3 `1011_10111031_BasicAttack` | 1.1 估 | 0.2 | 前置 `10111021`/`10114001`/`10114002` · 4 段伤害 | `Cordelia_Attack3` |
| 普攻 A4 `1011_10111041_BasicAttack` | 1.0 估 | 收招 估 | 前置 `10111031`/`10111032`/`10113001`/`10114011` | `Cordelia_Attack4` |
| 蓄力一级 `1011_10112012_ChargeAttack` | 1.8 估 | 0.9 | 蓄力 0.7 秒（估） · 前置 `10111041` · `primary` ≥ 40 · `primary` ＜ 80 · 攻击阶段合轴窗口至第 120 帧，叠加蓄力用时和 0.2 秒容错 | `Cordelia_FocusSkill_Lite` |
| 蓄力二级 `1011_10112011_ChargeAttack` | 3.4 估 | 0.4 | A4 后转速 ≥ 80，左键长按 0.2 秒触发。入口 `State2` 的普通切人窗从第 0 帧到第 110 帧，另计 0.2 秒操作容错 | [左键长按阈值](https://github.com/mc-ctrl/SilverPalaceAssets/blob/0e0d950ed79d59fd54fa25f34b15a67e5c52f420/LogicRes/Input/Actions/IA_Mouse0.json#L42-L53)、[二级蓄力运行配置](https://github.com/mc-ctrl/SilverPalaceAssets/blob/0e0d950ed79d59fd54fa25f34b15a67e5c52f420/SPSkill/Cordelia/Focus/Cordelia_FocusSkill_Full_Runtime.json) |
| 骑乘接收尾 `1011_10114001_SelfSkill` | 1.7 估 | 0.2 | 按键见图鉴 | `Cordelia_SelfSkill` |
| 骑乘 · 快速收尾 `1011_10114001_cancel_SelfSkill` | 1.5 实录 | 收招 | E 后尽早接 A3 或 A3 化解，保留五段骑乘伤害和一段收尾伤害 | 实录跳字与 `Cordelia_SelfSkill` 伤害段 |
| 冲刺攻击 `1011_10111001_BasicAttack` | 0.7 估 | 收招 估 | 解包标签 `4` | `Cordelia_RushAttack` |
| A3 化解 `1011_10114011_a3_BasicAttack` | 1.4 实录 | 收招 估 | A2 或骑乘收尾后接 A3，化解按钮亮起时右键，从 A3 起手约 0.7 秒命中并回资源 · 解包标签 `101101` | `Cordelia_Attack3` → `Cordelia_SpecialCharge` |
| 化解接三段 `1011_10111032_BasicAttack` | 1.0 估 | 收招 估 | 敌方动作 · 前置 `10116101`/`10116102`/`10116103`/`10116104`/`10116105`/`10116106`/`10116201`/`10116202` | `Cordelia_StepCounter_Attack` |
| 极限闪反 `1011_10111042_BasicAttack` | 1.0 估 | 收招 估 | 敌方动作 · 解包标签 `101102` | `Cordelia_PerfectDodge_Attack` |
| 恶作剧大作战 `1011_10113001_Ultimate` | 2.0 估 | 收招 估 | 绝技能量 ≥ 120 | `Cordelia_Ultimate` |
| 奇袭 `1011_10112001_ChainSkill` | 2.8 | 0.2 | 换人时前台反应釜满 · 解包标签 `1000` | `Cordelia_ChainSkill` |
| 处决技 `1011_10115001_Execution` | 2.2 估 | 收招 估 | 可处决 · 解包标签 `401` | `Cordelia_Execution1_Stand` |
| 化解成功 `1011_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 梭闪

公测输入配置将 E 和左键的长按触发阈值都设为 0.2 秒。暗纹信件的 `State1` 从第 0 帧开窗，第 58 帧自动生成信件。镀银信函的 `State2` 也从第 0 帧开窗，松手缓存可从第 90 帧触发出箭，第 92 帧的超时任务会自动出箭。两招的站内脱手点均为 0.4 秒，含长按阈值和通用 0.2 秒合轴余量。 [E 键输入](https://github.com/mc-ctrl/SilverPalaceAssets/blob/c602060820b02cfe83250c50dab3cf902d23d2a9/LogicRes/Input/Actions/IA_E.json) · [左键输入](https://github.com/mc-ctrl/SilverPalaceAssets/blob/c602060820b02cfe83250c50dab3cf902d23d2a9/LogicRes/Input/Actions/IA_Mouse0.json) · [暗纹信件](https://github.com/mc-ctrl/SilverPalaceAssets/blob/c602060820b02cfe83250c50dab3cf902d23d2a9/SPSkill/Susan/Self/Susan_Self_Runtime.json) · [镀银信函](https://github.com/mc-ctrl/SilverPalaceAssets/blob/c602060820b02cfe83250c50dab3cf902d23d2a9/SPSkill/Susan/Focus/Susan_FocusReady_Runtime.json)

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 普攻 A1 `1013_10131011_BasicAttack` | 0.6 估 | 收招 估 | 按键见图鉴 | `Susan_Attack1` |
| 普攻 A2 `1013_10131021_BasicAttack` | 0.7 估 | 收招 估 | 前置 `10131001`/`10131011` | `Susan_Attack2` |
| 普攻 A3 `1013_10131031_BasicAttack` | 0.8 估 | 收招 估 | 前置 `10131021` | `Susan_Attack3` |
| 普攻 A4 `1013_10131041_BasicAttack` | 0.7 估 | 收招 估 | 前置 `10131031`/`10132003`/`10132004` | `Susan_Attack4` |
| 普攻 A5 `1013_10131051_BasicAttack` | 0.6 估 | 收招 估 | 前置 `10131041`/`10133002`/`10133003` | `Susan_Attack5` |
| 素白信笺 `1013_10133002_SelfSkill` | 1.1 估 | 收招 估 | `primary` ≥ 6 | `Susan_ATKSelf` |
| 特约专送 `1013_10133003_SelfSkill` | 1.1 估 | 收招 估 | 前置 `10131041` · 解包标签 `1013004` | `Susan_ATK4Self` |
| 蓄力暗纹信件 `1013_10133001_SelfSkill` | 1.4 估 | 0.4 | 长按 E · 0.2 秒触发 · 状态首帧开合轴窗 · `secondary` ≥ 2 · 六段自动生成 | `Susan_Self` State1 |
| 蓄力镀银信函 `1013_10132001_ChargeAttack` | 2.4 估 | 0.4 | 长按普攻 · 0.2 秒触发 · 蓄力状态首帧开合轴窗，第 92 帧自动出箭 · `auxiliary` ≥ 1 | `Susan_FocusReady` State2 → State3 |
| 冲刺攻击 `1013_10131001_BasicAttack` | 0.7 估 | 收招 估 | 解包标签 `4` | `Susan_RushAttack` |
| 化解反击 `1013_10132003_BasicAttack` | 0.7 估 | 收招 | 敌方动作 · 前置 `10136101`/`10136102`/`10136103`/`10136104`/`10136105`/`10136106`/`10136201`/`10136202` | `Susan_PerfectAttack` State1 |
| 极限闪反 `1013_10132004_BasicAttack` | 0.7 估 | 收招 估 | 敌方动作 · 前置 `10136001`/`10136004` · 解包标签 `101301` | `Susan_PerfectDodgeAttack` |
| 死亡信件已送达 `1013_10134001_Ultimate` | 1.6 估 | 收招 估 | 绝技能量 ≥ 100 | `Susan_Ultimate` |
| 奇袭 `1013_10132101_ChainSkill` | 2.4 预设 | 0.2 | 换人时前台反应釜满 · 解包标签 `1000` | `Susan_ChainSkill` |
| 处决技 `1013_10135001_Execution` | 2.4 估 | 收招 估 | 可处决 · 解包标签 `401` | `Susan_Execution_Stand` |
| 化解成功 `1013_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 菲斯

持续射击在长按普攻时循环；松手会退出连射。循环状态未见普通切人窗，释放压力的窗口按独立动作处理。 [射击运行配置](https://github.com/mc-ctrl/SilverPalaceAssets/blob/0e0d950ed79d59fd54fa25f34b15a67e5c52f420/SPSkill/Faessy/Self/Faessy_SelfAttack_Runtime.json)

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 普攻 A1 `1014_1014101101_BasicAttack` | 0.7 估 | 0.5 | `auxiliary` ≤ 0 | `Faessy_Attack1` State1 |
| 普攻 A2 `1014_1014101102_BasicAttack` | 1.0 估 | 收招 估 | 前置 `1014100101`/`1014101101` · `auxiliary` ≤ 0 | `Faessy_Attack2` |
| 普攻 A3 `1014_1014101103_BasicAttack` | 0.9 估 | 收招 | 前置 `1014101102` · `auxiliary` ≤ 0 | `Faessy_Attack3` State1 |
| 普攻 A4 `1014_1014101104_BasicAttack` | 1.1 估 | 收招 估 | 前置 `1014101103`/`1014200201` · `auxiliary` ≤ 0 | `Faessy_Attack4` |
| 手雷 `1014_1014400101_SelfSkill` | 1.0 估 | 收招 估 | `auxiliary` ≤ 0 | `Faessy_SelfAttack` |
| 点按射击 `1014_1014400101_shot_SelfSkill` | 1.3 估 | 收招 估 | `auxiliary` ≥ 1 · `primary` ≥ 10 | `Faessy_SelfAttack` |
| 蓄力持续射击 `1014_1014400101_burst_SelfSkill` | 1.2 估 | 收招 估 | 蓄力 0.2 秒 · `auxiliary` ≥ 1 · `primary` ≥ 6 | `Faessy_SelfAttack` |
| 射击派生 `1014_1014400101_exit_SelfSkill` | 1.1 估 | 收招 估 | `auxiliary` ≥ 1 | `Faessy_SelfAttack` |
| 释放压力 `1014_1014400201_release_SelfSkill` | 1.8 | 1.1 | `secondary` ≥ 120 · 解包标签 `1014200101` | `Faessy_SelfAttakGp` State3 |
| 推开烦扰 `1014_1014400201_SelfSkill` | 1.7 | 0.9 | `auxiliary` ≥ 1 · `primary` ≥ 60 · 解包标签 `1014200101` | `Faessy_SelfAttakGp` State2 |
| 免耗推开烦扰 `1014_1014400202_SelfSkill` | 1.7 | 0.9 | 前置 `1014101103` · `auxiliary` ≤ 0 · A3 起手后 0.883–1.417 秒内短按化解，不消耗慵懒感 · 解包标签 `1014200102` | `Faessy_SelfAttakGpFree` State2 |
| 冲刺攻击 `1014_1014100101_BasicAttack` | 0.7 估 | 0.6 | `auxiliary` ≤ 0 · 解包标签 `4` | `Faessy_DashAttack` State1 |
| 化解反击 `1014_1014200201_BasicAttack` | 0.9 估 | 收招 估 | 敌方动作 · 前置 `1014600102`/`1014600103`/`1014600104`/`1014600105`/`1014600106`/`1014600109`/`1014600110`/`1014600111` · `auxiliary` ≤ 0 | `Faessy_CounterAttack` |
| 极限闪反 `1014_1014200101_BasicAttack` | 1.3 估 | 收招 估 | 敌方动作 · 前置 `1014600107`/`1014600108` · `auxiliary` ≤ 0 · 解包标签 `101401` | `Faessy_DodgeAttack` |
| 我要认真了 `1014_1014800101_Ultimate` | 1.8 估 | 收招 估 | 绝技能量 ≥ 100 | `Faessy_Ultimate` |
| 奇袭 `1014_1014700103_ChainSkill` | 2.6 | 0.2 | 换人时前台反应釜满 · 解包标签 `1000` | `Faessy_ChainSkill` |
| 处决技 `1014_1014500101_Execution` | 2.9 估 | 收招 估 | 可处决 · 解包标签 `401` | `Fassy_Execution1_Stand` |
| 化解成功 `1014_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 摩戈

「触碰真实」各思绪档由同一技能处理。常规起手在第 14 帧转入带继续结算窗口的引导状态，站内按 0.1 秒步长向后对齐，再加 0.2 秒容错，因此 0.5 秒可切。满思绪引导的动作条为 3.3 秒。队友 Q 的遮罩期间，逐段命中和思绪、苦痛变化都跟随动作时点，再折算到战斗计时。普通蓄力和引爆苦痛共用 `State3`，释放后的普通切人窗口从第 0 帧到第 79 帧。站内从重击释放计算动作时长，释放后 0.2 秒可切。切到后台后，攻击和苦痛引爆继续结算。 [触碰真实](https://github.com/mc-ctrl/SilverPalaceAssets/blob/0e0d950ed79d59fd54fa25f34b15a67e5c52f420/SPSkill/Morgane/Skill/Morgane_Skill_Runtime.json) · [蓄力切人窗口](https://github.com/mc-ctrl/SilverPalaceAssets/blob/0e0d950ed79d59fd54fa25f34b15a67e5c52f420/SPSkill/Morgane/Attack/Morgane_HeavyAttack1_Runtime.json#L263-L274)

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 普攻 A1 `1507_15071011_BasicAttack` | 0.8 估 | 收招 估 | 按键见图鉴 | `Morgane_NormalAttack1` |
| 普攻 A2 `1507_15071021_BasicAttack` | 0.8 估 | 收招 估 | 前置 `15071001`/`15071011`/`15071012` | `Morgane_NormalAttack2` |
| 普攻 A3 `1507_15071031_BasicAttack` | 1.0 估 | 收招 估 | 前置 `15071021` | `Morgane_NormalAttack3` |
| 普攻 A4 `1507_15071041_BasicAttack` | 1.9 | 收招 估 | 前置 `15071031`/`15071072`/`15071081` | `Morgane_NormalAttack4` State2 |
| 普攻 A5 `1507_15071051_BasicAttack` | 1.1 估 | 收招 估 | 前置 `15071041`/`15071073` | `Morgane_NormalAttack5` |
| 蓄力攻击 `1507_15071071_ChargeAttack` | 1.4 | 0.2 | 从重击释放起算，`secondary` ＜ 10 | `Morgane_HeavyAttack1` State3 |
| 蓄力引爆苦痛 `1507_15071071_pain_ChargeAttack` | 1.4 | 0.2 | 从重击释放起算，`secondary` ≥ 10 | `Morgane_HeavyAttack1` State3 |
| 触碰真实·50思绪 `1507_15074001_short_SelfSkill` | 1.3 估 | 0.5 | `primary` ≥ 50 · `primary` ＜ 60 · 解包标签 `502` | `Morgane_Skill` |
| 触碰真实·60思绪 `1507_15074001_thought60_SelfSkill` | 1.5 估 | 0.5 | `primary` ≥ 60 · `primary` ＜ 70 · 解包标签 `502` | `Morgane_Skill` |
| 触碰真实·70思绪 `1507_15074001_thought70_SelfSkill` | 1.7 估 | 0.5 | `primary` ≥ 70 · `primary` ＜ 80 · 解包标签 `502` | `Morgane_Skill` |
| 触碰真实·80思绪 `1507_15074001_thought80_SelfSkill` | 1.9 估 | 0.5 | `primary` ≥ 80 · `primary` ＜ 90 · 解包标签 `502` | `Morgane_Skill` |
| 触碰真实·90思绪 `1507_15074001_thought90_SelfSkill` | 2.1 估 | 0.5 | `primary` ≥ 90 · `primary` ＜ 100 · 解包标签 `502` | `Morgane_Skill` |
| 触碰真实·100思绪 `1507_15074001_thought100_SelfSkill` | 2.3 估 | 0.5 | `primary` ≥ 100 · `primary` ＜ 110 · 解包标签 `502` | `Morgane_Skill` |
| 触碰真实·110思绪 `1507_15074001_thought110_SelfSkill` | 2.5 估 | 0.5 | `primary` ≥ 110 · `primary` ＜ 120 · 解包标签 `502` | `Morgane_Skill` |
| 触碰真实·120思绪 `1507_15074001_thought120_SelfSkill` | 2.7 估 | 0.5 | `primary` ≥ 120 · `primary` ＜ 130 · 解包标签 `502` | `Morgane_Skill` |
| 触碰真实·130思绪 `1507_15074001_thought130_SelfSkill` | 2.9 估 | 0.5 | `primary` ≥ 130 · `primary` ＜ 140 · 解包标签 `502` | `Morgane_Skill` |
| 触碰真实·140思绪 `1507_15074001_thought140_SelfSkill` | 3.1 估 | 0.5 | `primary` ≥ 140 · `primary` ＜ 150 · 解包标签 `502` | `Morgane_Skill` |
| 触碰真实·满思绪 `1507_15074001_SelfSkill` | 3.6 估 | 0.5 | `primary` ≥ 150 · 解包标签 `502` | `Morgane_Skill` |
| 冲刺攻击 `1507_15071001_BasicAttack` | 0.8 估 | 收招 估 | 解包标签 `4`/`150702` | `Morgane_RushAttack` |
| 极限闪反 `1507_15071061_BasicAttack` | 0.7 估 | 收招 估 | 敌方动作 · 前置 `15074001`/`15074002`/`15076001`/`15076004` · 解包标签 `150701` | `Morgane_PerfectDodgeAttack` |
| 化解反击 `1507_15071081_BasicAttack` | 1.0 估 | 收招 估 | 敌方动作 · 前置 `15076101`/`15076102`/`15076103`/`15076104`/`15076105`/`15076106`/`15076201` | `Morgane_CounterAttack` |
| 终末降临于此 `1507_15073001_Ultimate` | 1.5 估 | 收招 估 | 绝技能量 ≥ 100 | `Morgane_Ultimate` |
| 切回引爆 `1507_15073001_return_AssistantAttack` | 2.1 | 0.2 | 巨花存续期间从后台切回，进入 `State3`。第 123 帧解除不可操作，切人窗从首帧开放。巨花引爆伤害归原 Q | `Morgane_Ultimate` |
| 奇袭 `1507_15072012_ChainSkill` | 3.0 | 0.2 | 换人时前台反应釜满 · 解包标签 `1000` | `Morgane_ChainSkill` |
| 处决技 `1507_15075001_Execution` | 2.3 估 | 收招 估 | 可处决 · 解包标签 `401` | `Morgane_Execution1_Normal` |
| 化解成功 `1507_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

## 汀思黎

枪炮起手第 43 帧可接开火。点一次普攻自动发射一组三发钢弹，三段判定从第 0、16、43 帧开始，第 72 帧可为下一组再次按普攻。切换形态和三发钢弹状态未见普通切人窗，排轴按各自收招处理。重弹第 92 帧出伤，出枪状态有第 0–155 帧普通切人窗，按起手后 0.2 秒可切人，重弹继续结算。蓄力一、二、三段各装一份钢弹。装满后进枪炮，三组三连发完成后发射重弹，累计 12 层弱点击破供绝技引爆。切出结束瞄准并保留剩余弹药。 [枪炮运行配置](https://github.com/mc-ctrl/SilverPalaceAssets/blob/0e0d950ed79d59fd54fa25f34b15a67e5c52f420/SPSkill/Tinsley/Skill/Tinsley_Eskill_idle_Runtime.json)

三段蓄力进入按住状态后，分别从第 32、49、45 帧松手即可转入有伤害的出招状态。再继续按住时，第 38、56、51 帧自动出招。沿用 0.2 秒长按触发估值，向上取到 0.1 秒网格，再加通用 0.2 秒合轴余量，三个脱手点为 1.0、1.3、1.2 秒。出招后伤害可在后台结算。 [一段](https://github.com/mc-ctrl/SilverPalaceAssets/blob/c602060820b02cfe83250c50dab3cf902d23d2a9/SPSkill/Tinsley/Attack/Tinsley_Attack01_Runtime.json) · [二段](https://github.com/mc-ctrl/SilverPalaceAssets/blob/c602060820b02cfe83250c50dab3cf902d23d2a9/SPSkill/Tinsley/Attack/Tinsley_Attack02_Runtime.json) · [三段](https://github.com/mc-ctrl/SilverPalaceAssets/blob/c602060820b02cfe83250c50dab3cf902d23d2a9/SPSkill/Tinsley/Attack/Tinsley_Attack03_Runtime.json)

| 动作 | 耗时 | 切人 | 站内条件及公测指令标签 | 公测运行配置 |
| --- | ---: | ---: | --- | --- |
| 普攻 A1 `1509_15091013_BasicAttack` | 0.8 估 | 0.2 | `auxiliary` ≤ 0 | `Tinsley_Attack01_First` |
| 普攻 A2 `1509_15091022_BasicAttack` | 1.1 估 | 0.2 | 前置 `15091011`/`15091012`/`15091013`/`15091201` · `auxiliary` ≤ 0 | `Tinsley_Attack02_Light` |
| 普攻 A3 `1509_15091032_BasicAttack` | 1.0 估 | 0.2 | 前置 `15091021`/`15091022`/`15096301`/`15097001` · `auxiliary` ≤ 0 | `Tinsley_Attack03_Light` |
| 蓄力一段 `1509_15091011_ChargeAttack` | 1.8 估 | 1.0 | 进入蓄力后第 32 帧起可松手 · `auxiliary` ≤ 0 | `Tinsley_Attack01` State3 → State6 |
| 蓄力二段 `1509_15091021_ChargeAttack` | 2.0 估 | 1.3 | 进入蓄力后第 49 帧起可松手 · 前置 `15091011`/`15091012`/`15091013`/`15091201` · `auxiliary` ≤ 0 | `Tinsley_Attack02` State2 → State6 |
| 蓄力三段 `1509_15091031_ChargeAttack` | 2.0 估 | 1.2 | 进入蓄力后第 45 帧起可松手 · 前置 `15091021`/`15091022`/`15096301`/`15097001` · `auxiliary` ≤ 0 | `Tinsley_Attack03` State2 → State3 |
| 切换枪炮 `1509_15094001_SelfSkill` | 0.8 | 收招 | 斧形态，至少有一份钢弹或重弹 | `Tinsley_Eskill_idle` State1 |
| 派生斩击 `1509_15094011_SelfSkill` | 1.3 | 0.2 | 前置 `15091011`/`15091012`/`15091013`/`15091101` · `auxiliary` ≤ 0 | `Tinsley_Eskill_Attack01` State7 |
| A2 派生斩击 `1509_15094021_SelfSkill` | 1.4 | 0.2 | 前置 `15091021`/`15091022`/`15096301`/`15091201` · `auxiliary` ≤ 0 | `Tinsley_Eskill_Attack02` State1 |
| 三段派生斩击 `1509_15094031_SelfSkill` | 1.5 | 0.2 | 前置 `15091031`/`15091032` · `auxiliary` ≤ 0 | `Tinsley_Eskill_Attack03` State1 |
| 发射三发钢弹 `1509_15094001_shot_SelfSkill` | 1.2 | 单次开火结束 | `auxiliary` ≥ 1 · `primary` ≥ 1 | `Tinsley_Eskill_idle` State4 |
| 发射多合金重弹 `1509_15094001_heavy_SelfSkill` | 2.6 | 0.2 | 点一次普攻 · `auxiliary` ≥ 1 · `primary` = 0 · `reserve` ≥ 1 · 重弹可后台命中 | `Tinsley_Eskill_idle` State6 |
| 冲刺攻击 `1509_15091101_BasicAttack` | 0.7 估 | 0.2 | `auxiliary` ≤ 0 · 解包标签 `4` | `Tinsley_RushAttack` |
| 化解反击 `1509_15091201_BasicAttack` | 1.4 | 0.2 | 敌方动作 · `auxiliary` ≤ 0 · 解包标签 `15091201` | `Tinsley_CounterAttack` State1 |
| 极限闪反 `1509_15096301_BasicAttack` | 1.0 估 | 0.2 | 敌方动作 · `auxiliary` ≤ 0 · 解包标签 `15096301` | `Tinsley_PerfectDodgeAttack` |
| 调试实验 `1509_15093001_Ultimate` | 0（走表） | 绝技结束 | 绝技能量 ≥ 120 · `secondary` ≥ 0 · `secondary` ≤ 0 | `Tinsley_Ultimate` |
| 调试实验 · 3 层弱点击破 `1509_15093001_3_Ultimate` | 0（走表） | 绝技结束 | 绝技能量 ≥ 120 · `secondary` ≥ 3 · `secondary` ≤ 3 | `Tinsley_Ultimate` |
| 调试实验 · 6 层弱点击破 `1509_15093001_6_Ultimate` | 0（走表） | 绝技结束 | 绝技能量 ≥ 120 · `secondary` ≥ 6 · `secondary` ≤ 6 | `Tinsley_Ultimate` |
| 调试实验 · 9 层弱点击破 `1509_15093001_9_Ultimate` | 0（走表） | 绝技结束 | 绝技能量 ≥ 120 · `secondary` ≥ 9 · `secondary` ≤ 9 | `Tinsley_Ultimate` |
| 调试实验 · 12 层弱点击破 `1509_15093001_12_Ultimate` | 0（走表） | 绝技结束 | 绝技能量 ≥ 120 · `secondary` ≥ 12 · `secondary` ≤ 12 | `Tinsley_Ultimate` |
| 奇袭 `1509_15097001_ChainSkill` | 2.4 预设 | 0.2 | 换人时前台反应釜满 · 解包标签 `1000` | `Tinsley_ChainSkill` |
| 处决技 `1509_15095001_Execution` | 2.4 估 | 收招 估 | 可处决 · 解包标签 `401` | `Tinsley_Execution1_Stand` |
| 化解成功 `1509_parry_success` | 0.2 估 | 收招 估 | 按键见图鉴 | 站内化解事件 |

[公测运行配置](https://github.com/mc-ctrl/SilverPalaceAssets/tree/fd299c5944a52d3df91e98c2eec291ad60c697be/SPSkill) · [动作时序估算记录](MISSING_ACTION_DETAILS.md)
