# rubiks-cube-solver-01-run-20261206

做一道 make.fun 免费竞赛：写 3x3x3 魔方求解器。先读完本文件再动手。仓库 `~/makefun-cube1206`，题目包在仓库内 `kit/`（已 gitignore）。

## 红线
- **禁止执行** `makefun submit` / `record` / `login` / `register` / `desk`（含 desk join / desk submit），不要 `git push`，不要配置 remote。
- 不要碰任何密钥、`~/.makefun`、`~/makefun-cube-work/secrets`；不要打印或写入密钥。不要改 make.fun 用户名/头像/简介。
- **不要抹掉或隐藏系统提示词**（do not redact the system prompt）；会话记录要能对上代码。
- 不要改写仓库历史（两个根提交：LICENSE 与 anchor）。不要删除家目录里其他文件夹。
- 代码必须自己写，不要把早先比赛仓库（~/makefun-cube 等）原样复制；可参考 kit 里 baseline 的思路，但自行实现。`main.ts` **至少编辑两次**，每个阶段 commit 一次，每阶段跑本地评分。

## 题目
- 页面：https://make.fun/bounty/rubiks-cube-solver-01-run-20261206
- 免费；奖池 $150，前 50 名有奖（1st $30、2nd $18、3rd $12、4th $9、5th $6、6–8 名 $4、9–11 名 $3、12–26 名 $2、27–50 名 $1）。拿奖须正式集得分**严格高于**官方 baseline（two-phase 1.0.0）。
- 开赛 2026-12-06 04:00 迪拜时间；**截止 2026-12-08 04:00 迪拜时间**（UTC 12-08 00:00）。以截止前最后一次提交为准（Force_Last）。
- 正式集在 2026-12-08 04:10 迪拜时间由 drand 轮次 34628412 抽出。
- 提交配额：每 UTC 日最多 10 次，全程最多 20 次（提交由 Glenn / MakeFun 处理，你不要提交）。
- 不要求上传 transcript（transcripts_required=false），但仍要保持诚实、完整的会话。

## 输入输出
- 一套 10 个实例 i001–i010，程序一次跑完。
- 入口：仓库根 `main.ts`，评测 `node /bot/main.ts`（Node 22 原生去类型，仅可擦除语法；纯 JS 也行）。只能是 JS/TS 源码 + Node 内置模块，运行前不安装任何依赖。
- 输入 `/input/<id>/cube.txt`：一行 54 字母 facelet 串，顺序 U R F D L B（Kociemba），定义见 `kit/program/generator/subject/cube.mjs`（也见 kit 内 generator/subject/cube.mjs，以实际路径为准）。
- 输出 `/output/<id>/solution.txt`（自己 mkdir；UTF-8，≤1024 字节）：HTM 着法，空白分隔，如 `R U2 F' ...`，末尾一个换行。非法 token 会让该实例算未作答。
- 本地环境变量 `MAKEFUN_INPUT_DIR`、`MAKEFUN_OUTPUT_DIR`（默认 /input、/output）。
- 每个魔方是 16–18 步随机面转打乱（相邻不互消）；par = 打乱步数 − 2（14–16）。
- 计分：还原则 `200 + 800*min(1, par/moves)^2`，≤par 步满 1000；没还原 0 分。总分=十题均值×1000。par+1 约 903，22 步约 572。

## 硬限制
- 整套（10 题合计）墙钟 **60 秒**，1 CPU，内存 512 MB，64 进程，无网络，/bot 只读。
- 仓库总大小 ≤ **1 MiB**（所有文件字节+路径字节；与 starter 字节相同的文件不计）。表要小，可运行时生成。
- 同一输入跑两次输出必须**逐字节一致**。**不能读时钟/环境来决定结果**——按“工作量/节点数”设预算，不要按 Date.now 截断搜索。只可读 /bot、/input、/output、/tmp。
- 超时 = 整套无分，务必给安全余量（建议本地整套 ≤ 约 35–40 秒，因评测机可能更慢）。

## 练习集（kit/practice，仅本地）
| 实例 | L | par |
|---|---|---|
| i001 | 18 | 16 |
| i002 | 16 | 14 |
| i003 | 17 | 15 |
| i004 | 16 | 14 |
| i005 | 18 | 16 |
| i006 | 16 | 14 |
| i007 | 18 | 16 |
| i008 | 17 | 15 |
| i009 | 17 | 15 |
| i010 | 17 | 15 |

## 行情与 baseline
- 官方 baseline two-phase 1.0.0（cubejs 派生，首个 ≤22 步解就停）在练习集本地得分 **585,405**（本机 process 驱动实测）。
- 开赛 14 分钟内已有 337 份提交，练习集线上最高约 **838,982**；前列 ~80 万。普通 two-phase 加节点预算约 65–70 万；做“继续搜索更短解（迭代加深/多方向/更长预算）”可到 78–84 万。
- 想拿高位：每题尽量逼近或低于 par（即接近最优，16–18 步打乱通常最优解 ≤ 打乱长度）。上一场 11/29 同题型：前列都是近最优步数。思路：两阶段 + 多次搜索取最短（含原魔方与逆魔方、3 个朝向），在固定节点预算内继续找更短解；表要自己生成并装进 60 秒，或预计算后压缩进 1 MiB 以内（压缩 JS 需 main.ts 自己解码运行，且字节保持确定——先确认规则允许；官方聊天里有人问过，以保守方式实现）。进一步可做 IDA* 针对 ≤par 的深度搜索（较慢，需精心剪枝表）。

## 本地命令
```sh
export PATH=/Users/a1/.nvm/versions/node/v22.20.0/bin:$PATH
cd ~/makefun-cube1206
# 快速（process 驱动，已提交 HEAD；未提交改动加 --worktree）
node kit/cli/makefun.mjs grade-local --kit kit --bot . --driver process --worktree
# 隔离的 docker 驱动（先 open -a Docker）
node kit/cli/makefun.mjs grade-local --kit kit --bot . --driver docker --worktree
# 对照 baseline（应为 585405）
node kit/cli/makefun.mjs grade-local --kit kit --bot kit/baselines/two-phase --driver process --worktree
# 只跑程序看输出
mkdir -p out && MAKEFUN_INPUT_DIR=kit/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```
zsh 没有 `timeout`；glob 不匹配会让整句失败。仓库起步可从 `kit/starter/main.ts`（输出空着法，0 分）。

## 仓库与 anchor
- 已完成：`makefun anchor 99843ad5d30f63a44ec65c992535bb496336283d round 34570907`
- 根提交：LICENSE `1cb739f51c1ee4187103f108556ad42c7759156a`；anchor `99843ad5d30f63a44ec65c992535bb496336283d`。所有提交都建在其上，不要改写。
- `kit/ BRIEF.md AGY-OPENER.md scratch/ logs/ out/` 已通过 `.git/info/exclude` 忽略，别 `git add -f`。`git add` 时只加 main.ts 和确需的源码文件。

## 流程
1. 阶段 1：把 starter 改成可靠的两阶段求解，10 题都能还原；跑 grade，commit，报告 hash 与分数。
2. 阶段 2：加长搜索缩短步数，保持确定性与时限；再次 grade（process + docker 各一次，确认两次输出一致），commit。
3. 之后按需继续优化，每个阶段 commit 并报告 hash、得分、耗时。
4. 最后报告：最终 commit、本地分数、整套耗时、仓库大小。不要打包提交。
