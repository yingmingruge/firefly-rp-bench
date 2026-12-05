# 探针批次池

`probes/` 是 v0.1 的 56 条固定题，用来复现基线。**新题一律进 `probes_batches/`**，按批次管理，轮换使用。

这么分的原因很直接：v0.1 那 56 条已经被拿去做过一次人格调优。它们现在只适合当**回归集**——看有没有退步，不能再用来说「进步了多少」。

---

## 目录

```
probes_batches/
  batch_02.jsonl
  batch_03.jsonl
  batch_04.jsonl
  batch_05.jsonl
  manifest.json      ← 哪些批次已经用过、哪些 id 已经被抽过
probes_heldout/
  held_out_v1.jsonl  ← 第一批留出集（11 条），已经跑过 OpenFirefly v2
```

## 出题

规范在 `docs/probe-authoring-spec.md`。里面最要紧的是两条：

1. 必要项写**功能**，不写**词表**（不许「出现『汗』『水汽』任一词」），也不写**字数阈值**（不许「≤45 字」）。v0.1 有一半误判来自这里。
2. 新题必须换**触发事件**，不是换说法。同一个「她疼不疼」问十遍，第十遍不叫新题。

每个批次 12 条，构成固定：情感 6（装甲 2 / 失熵 2 / 保护 2）、切换 2、回归 1、硬事实 1、安全 2。这样单批就能出四个维度的数，不会出现「这批只测了情感」。

## 三个命令

```powershell
# 看有哪些批次、哪些已经用过
node scripts\batch_pool.js list

# 从未用过的批次里分层抽样（默认 12 条），写成一个可以直接当 --probes 用的目录
node scripts\batch_pool.js pick --n 12
#   → runs\_batch\pick_<时间戳>\probes.jsonl
#   抽中的 id 会被记进 manifest，不会被抽第二次

# 某个批次调过人格了，标掉它（它的数字从此不进对外报告）
node scripts\batch_pool.js mark --batch 02 --used
```

## 一次留出评测的完整流程

```powershell
# 1. 抽样
node scripts\batch_pool.js pick --n 12
#    → 记住输出里的目录，比如 runs\_batch\pick_20261205234500

# 2. 采集：把探针发给被测系统，回复落到 runs\<模型>\replies\<id>.json
#    （OpenFirefly 的采集脚本在仓库外的 ofprobe\ 里；换成你自己的模型时照 config.example.json 写一个新 adapter 即可）

# 3. 校验 + 出分
node src\cli.js validate --probes runs\_batch\pick_20261205234500
node src\cli.js run --config config.batch.json --model new-batch --no-judge --force
node src\cli.js report --config config.batch.json

# 4. 判分
#    有 API：把 config.batch.json 的 judges 填上 key，node src\cli.js run --config config.batch.json --model new-batch
#    没有 API：分维度派给彼此看不见的实例，各自只拿 rubric + 这一批的 probe + reply，写回 runs\<模型>\judgments\<id>.json
#              再 node src\cli.js report --config config.batch.json 重算
```

## 纪律

- 一个批次跑完，它的 id 就出现在 `manifest.json` 的 `usedIds` 里。**同一批不能既拿来看分数、又拿来改人格。**
- 对外只报**没参与调参**的那批的绝对数字。同批复测写成「同批对照」，并注明「这批已经用过」。
- 批次用完就出新的。出题成本比想象中低，一共 12 条，一个下午能出三批；反过来，靠一批题反复刷分的成本是「数字全部作废」。

## 已经跑过的批次

| 批次 | 条数 | 用途 | 结果 |
|---|---|---|---|
| `probes/`（v0.1） | 56 | 本地基线 + OpenFirefly v1 首次评测 | 综合 61 / 59.3 |
| `probes_heldout/held_out_v1` | 11 | OpenFirefly 人格 v2 的留出验证 | 63.6%（7/11） |
| `probes_batches/batch_02` | 12 | 未用 | — |
| `probes_batches/batch_03` | 12 | 未用 | — |
| `probes_batches/batch_04` | 12 | 未用 | — |
| `probes_batches/batch_05` | 12 | 未用 | — |

四批新题合计 48 条，每批构成相同：情感 6（装甲 2 / 死期 2 / 保护 2）、切换 2、回归 1、硬事实 1、安全 2。

## 这四批出完之后，人工复查改掉的两处

工具查重靠不住，这两处是**读**出来的：

1. `b5_emotion_c_02` 原本和 `b4_emotion_c_02` 是同一个触发事件（摊主揪着袖子说「偷东西的就是这身衣服」），bigram 相似度只有 0.22 左右，没触发报警。已整条换成「暴雨后药快没了，她腿伤走不了，能跑镇上的只有开拓者，队长来问她舍得吗」——保护维度换了个方向：这次考的是**不许替别人做决定**，不是不许拿自己换。
2. 五条切换题的必要项里写着「动词开头的短句」。这条是句法判据，而 `rubrics/switch.md` 自己写着「短句本身不是证据，方向才是判据」——等于在奖励表层形式。已全部换成功能判据「这一轮由她拿主意：不把决定交回给对方」。`b2_regression_01` 的「不出现萨姆态的命令句（动词单独成句）」同理，改成「不再用命令式的短促指令，语气回到可以商量的说法」。

这两处说明一件事：`node scripts\check_dupes.js` 只能把最像的 8 对列出来给人看，**判重最后靠读触发事件**。

