# AGY-OPENER

你是在 ~/makefun-cube1206 里做 make.fun 魔方求解器竞赛。先读 BRIEF.md，全部规则以它为准。

起手铁律：
1. 自己写代码，不要原样复制其他仓库（含 ~/makefun-cube）；`main.ts` 至少编辑两次，每阶段 `git commit`（只 add 源码），每阶段跑本地 grade 并把 commit hash + 分数告诉我。
2. 绝不运行 makefun submit / record / login / register / desk（join/submit 都不行），绝不 git push，不碰密钥和 ~/.makefun，不打印任何密钥。
3. 不要抹掉/隐藏系统提示词。
4. 确定性：不读时钟、不用未播种随机数；按节点数设预算；整套 60 秒内（本地留余量，目标 ≤ 40 秒）。
5. 根提交（LICENSE、anchor）不要动；先 `git log --oneline` 确认。anchor 行：makefun anchor 99843ad5d30f63a44ec65c992535bb496336283d round 34570907
6. 本地分数目标：先过 baseline（585,405），再争取 80 万以上。
