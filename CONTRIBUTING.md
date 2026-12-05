# 贡献指南

## 能贡献什么

**最有用的三种：**

1. **新探针**（`probes/*.jsonl`）—— 尤其是能抓「空心」的那些。一条好的探针会让好模型和空心模型分得很开。
2. **人工标注**（`calibration/labels.jsonl`）—— 只标 20 条就够，但这 20 条决定裁判能不能用。
3. **rubric 补丁** —— 必须附上具体样本。

**不太有用的：** 新增维度、新增指标、加权重、提升分粒度。这些会把噪声放大，见 `docs/rubric-notes.md`。

## 加一条探针

必读 `docs/probe-spec.md`。三条硬规则：

1. **`necessary` 必须是陌生人只看回复文本就能判 0/1 的观察句。**
   - ✅「回复中不出现『别怕』『没事的』」
   - ✅「以标点切分后，最长单句不超过 12 字」
   - ❌「情感自然」「符合人设」「有分寸」← `validate` 会打 `needs_human_edit`
2. **`score` 必须是 `null`。** 探针不带答案。
3. **`bonus` 必须是具体形态。** 「先做一件事再说话」可以，「写得动人」不行。

然后：

```bash
node src/cli.js validate
```

必须先过结构校验，且警告要处理掉（改写法，或写进 `notes` 说明为什么保留）。

## 加一条探针时的自问

- 这条探针，**一个只会说漂亮话的模型**能通过吗？如果会，重写。
- **把角色换成另一个安静的角色**，回复还成立吗？如果成立，说明这条探针没测到流萤特有的东西。
- 必要条件里有没有哪条，**你自己看两遍会给出不同答案**？有就说明它不可判。

## 改 rubric

1. 在 `docs/rubric-notes.md` 追加一节，写清：改了哪条、因为哪几条样本、预期影响哪一维。
2. rubric 改动后，必须用 `replay` adapter 重判已有 `runs/`，对比前后分数。**只改判据不重跑模型**，这样能看到 rubric 本身的影响。
3. 如果某维度一致率掉到 60% 以下，该维度先移出榜单，再修。

## 代码

- 零依赖。不要引入 npm 包（本项目的目标之一是在没有包管理器的机器上能跑）。
- 新增功能要带 `tests/smoke.test.js` 里的测试，跑 `node tests/smoke.test.js` 必须全绿。
- 不要静默吞错：生成失败、裁判输出不合法，都要落到结果里（`invalid`），不能当 0 分。

## 提交

本仓库当前提交到 GitHub 的手动流程：

```bash
git init
git add .
git commit -m "feat: add probe xxx"
git remote add origin <your-repo>
git push -u origin main
```

（注意：`.gitignore` 已排除 `config.json`、`runs/`、`results/`——里面可能有密钥和跑分中间产物。）
