---
name: skills-curator
description: 策展与维护 Agent Skills 合集仓库：收录、下架、改名、移组 Skill，管理并审查上游同步，规划分类目录，适配各 Agent 平台的 Plugin，处理版本发布与定期体检。当任务涉及 skills/ 的内容或结构、sources.json、Plugin 清单，或用户说“收录/下架这个 skill”“同步上游”“这个 skill 放哪类”“加一个新分类”“适配某平台插件”“发版”“体检技能库”时使用。编写或评测单个 Skill 的正文不属于本 skill。
---

# skills-curator：技能库策展与维护

本 skill 讲“怎么做”。分组、清单、数量、版本号一律从仓库现状读取，不凭记忆，也不写进本 skill。

## 先看现状

```bash
git status --short && git pull --ff-only
find skills -mindepth 3 -maxdepth 3 -name SKILL.md | sort   # 现有分组与 Skill
cat sources.json                                            # 上游来源
```

删除、改名、移组、强推、打 tag、发布包、写用户主目录之前，先向用户确认。

## 按任务执行

### 收录 Skill

1. 查重：名称全局唯一；对比现有 `description`，避免两个 Skill 抢同一类请求。
2. 按来源处理：
   - **自建**：放到 `skills/<分组>/<name>/`。
   - **上游仓库**：走下节流程，不手工复制。
   - **外部归档**（无仓库地址）：解压收录，记录来源与许可证。
   - **仅本机使用**：放到 `skills/private/<name>/`，用 `git check-ignore -v` 确认被忽略。
3. 归组见 [references/grouping.md](references/grouping.md)。

### 引入与更新上游

引入前读完上游内容。Skill 是会被代理执行的指令和代码：

- 许可证允许再分发；没有许可证就不收录。
- 没有读取密钥、外传数据、`curl | sh`、改写用户配置、诱导忽略规则的内容。
- 二进制、字体等第三方资源的授权清楚。

在 `sources.json` 登记后生成并审查：

```bash
node scripts/sync-skills.mjs --check   # 只检查是否过期
node scripts/sync-skills.mjs           # 拉取并生成
git diff --stat && git diff -- skills/
```

- 上游同步由人工触发并审查，CI 仅做只读校验、不会自动提交或推送到 `main`。
- `sources.json` 的 `ref` 必须始终锁定为已审查的完整 40 位小写 commit SHA，禁止分支名与标签。
- 上游删库或改路径：更新 `repo`/`path`，下架，或移出 `sources.json` 转本地维护（保留许可证与署名）。
- 需要改正文时给上游提 PR，或另建不同名的自建 Skill。直接改生成目录会被下次同步覆盖。

### 下架、改名、移组

1. `git grep -n "<旧名>"` 找出全部引用。
2. 上游 Skill 先改 `sources.json`，再用 `git rm -r` 或 `git mv` 处理旧目录；同步脚本不会代劳。
3. 告知影响：用户机器上的旧副本不会自动删除，改名相当于删旧增新。

### 分类规划

读 [references/grouping.md](references/grouping.md)。

### 平台适配

读 [references/platforms.md](references/platforms.md)，打开官方链接按当前规范修改，不凭记忆写字段和命令。

### 发布

1. Plugin 版本与 CLI 版本相互独立，分别按语义化版本判断，并向用户确认。
2. 删除、改名、分组变化属于不兼容变更，写进发布说明。
3. 推送后确认 CI 与扁平产物发布成功。

## 收尾

任何增删改之后：

```bash
python3 .agents/skills/skills-curator/scripts/check_inventory.py
node scripts/validate-repo.mjs
npm run typecheck && npm test
git diff --stat
```

- `check_inventory.py` 只做名称匹配，描述文字是否正确仍需人工看。
- `.github/workflows/` 里还有本节未列出的校验时，一并执行。
- 打包冒烟 `node scripts/smoke-cli.mjs` 要求改动已提交。
- 没能执行的项目写明“未执行”。

汇报：改了什么、校验结果、未执行项、需要用户决定的事。

## 定期体检

先出清单，用户确认后再改：上游过期或换许可证；触发条件重叠、描述失实的 Skill；失效链接（含平台链接表）；误入库的密钥、缓存、私有内容；收录清单与实际不一致。
