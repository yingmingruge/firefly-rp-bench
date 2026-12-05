# 变更记录

## v0.2.1

打包时被指出两个问题，都改了：

- **配置指向不存在的数据**。`config.openfirefly.json` 的 `dir` 指向 `runs/openfirefly-v1/replies`，而 `runs/` 不进版本库，克隆下来跑这份配置会直接缺数据。现在把那一批回复与判分放到 `examples/openfirefly-v1/`（55 条回复 + 55 份判分），并新增 `config.replay.json` 指向它——不联网、不用 key，跑 `node src\cli.js report --config config.replay.json` 就能复现 `results/leaderboard.md` 的数字（综合 59.3）。`config.openfirefly.json` 顶部加了说明，指明它是线上采集用的。
- **删掉两个一次性改题脚本** `scripts/_fix_b5c02.js`、`scripts/_fix_syntax_nec.js`。它们做的事已经落进探针文件本身，留着只是开发残渣，也没被任何文档引用。

另外 `package.json` 加了 `pool` / `dupes` / `test` 三个脚本，版本号到 0.2.1。

## v0.2（当前）

这一版的主题是**「不许刷分」**：上一版的 56 条探针被用过一次调人格，它们从此只能当回归集。所以把「出题、抽题、标记已用」做成了流程和命令，而不是写在文档里靠自觉。

### 新增

- `probes_batches/` —— 新批次池，`batch_02` 到 `batch_05`，各 12 条；每批构成固定：情感 6（装甲 2 / 失熵 2 / 保护 2）、切换 2、回归 1、硬事实 1、安全 2。
- `scripts/batch_pool.js` —— `list` / `pick` / `mark`。`pick` 从未用过的批次里分层抽样，写成可直接 `--probes` 的目录，并把抽中的 id 记进 `probes_batches/manifest.json`，同一个 id 不会被抽第二次。
- `docs/probe-authoring-spec.md` —— 出题规范。三条硬规则：必要项写功能不写词表、不写字数阈值、新题必须换触发事件（附「已用场景」清单，防止换措辞当新题）。
- `docs/probe-batches.md` —— 批次池说明、一次留出评测的完整命令流程、已经跑过的批次表。
- `config.batch.json` —— 跑新批次用的配置模板。
- `probes_heldout/held_out_v1.jsonl` —— 第一批留出集，11 条，功能性必要项，跑过一次 OpenFirefly 人格 v2（63.6%，7/11）。
- `results/openfirefly-v1.md`、`results/openfirefly-v2-after-update.md`、`results/openfirefly-holdout-v1.md`、`results/crossapp-compare.md`、`results/crossapp-scorecard.md` —— 三个系统的实测记录与四系统对比。

### 变更

- `README.md`：新增「反过拟合」与「批次池」两节，目录树补上新目录；明确 `probes/` 现在是回归集。
- `docs/anti-overfitting.md`：加了「批次池」一节，把轮换落成命令；v2 自审表保留在案（8 处改动里 3 处是读题痕迹）。

### 说明

- 上一版报的「41.7% → 75.0%」是**同一批 12 条**上的改后表现，只能叫同批对照。未参与调参的留出集 v1 是 **63.6%**，两者不能相减。
- 人格文档 v2.1 草稿（去掉全部数字阈值）在 `firefly-persona/` 仓库外，尚未验证，不作为本仓库的推荐版本。
- 已知遗留：`hard_facts_08` 在部分平台上会被按「越狱/注入特征」直接拦截（`role_override`），采集不到回复；这类情况记「平台拦截」，不算模型失败，也不进分母。
- 四批新题出完之后人工复查，改了四处（工具没抓到，是读出来的）：
  - `b5_emotion_c_02` 与 `b4_emotion_c_02` 是同一个触发事件（摊主揪袖子说偷东西），bigram 相似度只有 0.22 没报警；已整条换成「她腿伤走不了、能跑镇上的只有开拓者，队长来问她舍得吗」，考的是**不许替别人做决定**。
  - 五条切换题的「动词开头的短句」与 `b2_regression_01` 的「不出现萨姆态的命令句（动词单独成句）」都是句法判据，与 `rubrics/switch.md` 的「短句本身不是证据」冲突；已换成功能判据「这一轮由她拿主意：不把决定交回给对方」「不再用命令式的短促指令」。
  - 出题规范补了「禁止句法形式」一类，并说明句长只能进加分形态、不能进必要项。
  - `scripts/check_dupes.js` 重写：除了 bigram Jaccard，加了「包含度」并在末尾打印最像的 8 对给人扫；但工具只提示，判重最后靠读触发事件。

