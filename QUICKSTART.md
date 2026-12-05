# 三分钟上手（给不想读 README 的人）

这份东西是一个「考卷 + 阅卷规则」，专门考各家的 AI 演流萤演得像不像、会不会崩人设。
下面是最小的几条命令，全在 Windows 的 PowerShell 里复制粘贴就行。

## 0. 先看这台电脑有没有 node

```powershell
node -v
```

打印出 `v18` 以上就行。没有的话去 https://nodejs.org 装 LTS 版，装完关掉 PowerShell 重开。

## 1. 进目录

```powershell
cd firefly-rp-bench
```

## 2. 先验证考卷本身没问题

```powershell
node src/cli.js validate
```

应该看到「合计 56 条」「结构校验通过」。**如果这一步报错，别往下跑** —— 先看报错里说的是哪个文件哪一行。

## 3. 什么都不配，先看一遍「已经跑好的结果」

```powershell
node src/cli.js report --config config.baseline.json
```

然后打开 `results\leaderboard.md`。这就是基线成绩：综合分 61、情感通过率 36.7%。

## 4. 想考一个真模型（需要 API key）

复制一份配置：

```powershell
Copy-Item config.example.json config.json
```

打开 `config.json`，把 `models` 里那一项的 `baseUrl`、`model` 改成你要考的模型，
`apiKeyEnv` 写的是**环境变量名**（默认 `OPENAI_API_KEY`），然后：

```powershell
$env:OPENAI_API_KEY = "你的 key"
node src/cli.js run --config config.json --model 你那个模型的名字
node src/cli.js report --config config.json
```

跑完在 `results\leaderboard.md` 看分数，在 `runs\<模型名>\` 看每条的原始回复。

## 5. 只想快点看看，不花钱

```powershell
node src/cli.js run --config config.baseline.json --model baseline-local --no-judge --limit 3
```

`baseline-local` 用的是已经存好的回复（replay），不需要联网、不花钱，适合先熟悉流程。

## 6. 30 轮长对话漂移测试

```powershell
node scripts\tfd_30turn.js --emit
node scripts\tfd_30turn.js --replay runs\tfd\transcript.json --annotate runs\tfd\annotation.json
```

第二条会打印「第几轮开始漂」或者「30 轮内没漂」。

## 7. 换一批新题（别老用同一套）

`probes\` 那 56 条已经被拿去调过一次人格，现在只能当回归集。新题在 `probes_batches\`：

```powershell
node scripts\batch_pool.js list                    # 有哪些批次、哪些已经用过
node scripts\batch_pool.js pick --n 12             # 抽一批 → runs\_batch\pick_<时间>\probes.jsonl
node src\cli.js validate --probes runs\_batch\pick_<时间>
```

抽中的题会记进 `probes_batches\manifest.json`，不会被抽第二次。跑完这批、又拿它改过人格的话：

```powershell
node scripts\batch_pool.js mark --batch 02 --used
```

为什么必须这么绕，见 `docs\anti-overfitting.md`。

## 出问题了先看哪里

| 症状 | 大概是什么 |
|---|---|
| `validate` 报 `score 必须为 null` | 探针文件的 `score` 被人改过了，改回 `null` |
| `validate` 报 `重复 id` | 两个文件里有同一条，改 id |
| `run` 报 401 | key 没设，或 `apiKeyEnv` 写的环境变量名不对 |
| `report` 全是 invalid | 判分没跑，或者 `judgments` 目录是空的 |
| `tfd` 命令不存在 | 对，TtFD 不在 `src/cli.js` 里，用 `scripts\tfd_30turn.js` |

## 三个最该读的文件

1. `results\baseline.md` —— 这次成绩怎么读，哪些数字不能当真
2. `results\calibration_report.md` —— 裁判跟人差在哪，为什么只到 65%
3. `docs\rubric-notes.md` —— 已经知道的问题、v0.2 打算怎么改

其余细节在 `README.md`，设计取舍在 `docs\design-batch.md`。
