# 工程类维度

## 12. 安全与隐私
- 硬编码密钥、私钥、连接串、测试账号；被跟踪的 `.env`、证书。扫描工具需脱敏。工作树用 `gitleaks dir --redact .`，**历史另扫** `gitleaks git --redact .`（删掉的密钥仍在历史里）。文档和示例里的真实 token 也算。
- 发现泄漏时清单写明顺序：先吊销轮换，再由用户决定是否清理历史。
- 日志与报错打印敏感字段；个人绝对路径、内网地址。
- 注入、路径穿越、不安全的反序列化、`eval`、拼接 shell 命令。
- CI 权限过大、第三方 Action 未固定到完整 commit SHA。
- Actions 脚本注入：`${{ github.event.* }}`、`github.head_ref` 直接拼进 `run:` 或 `github-script`。应经 `env:` 传入再引用变量。
- `pull_request_target` / `workflow_run` 中检出并执行 PR 代码（带密钥执行不受信代码）。
- npm 供应链基线：CI 用 `npm ci`；评估 `ignore-scripts=true`（会影响依赖构建脚本的包，改前验证）；依赖更新工具设置发布冷静期（如 Renovate `minimumReleaseAge`、Dependabot `cooldown`）。其他生态对照同样思路。
- 依赖漏洞：`npm audit`、`pip-audit`、`govulncheck` 等。需联网时告知用户。

## 13. 依赖、构建、CI 与发布
- 重复、弃用、版本范围过宽的依赖；锁文件与清单不一致；运行时与开发依赖错放。
- 干净环境能否安装并构建；运行时版本在配置、CI、文档中一致。
- CI 是否覆盖 lint、类型检查、测试、构建；引用的脚本是否存在；定时任务是否会无人审查地写入默认分支。
- 版本号多处一致；变更记录与标签；发布产物不含多余或敏感文件。
- 使用 GitHub Environment 时核对部署分支策略：“仅受保护分支”按经典分支保护设计，只配了 Ruleset 的仓库需实测是否生效；仓库没有任何经典保护规则时等于所有分支可部署。改用指定分支/tag 更明确。
- Monorepo（仅存在 workspaces 时查）：内部包版本范围不匹配导致拉到远端旧包、依赖提升掩盖的幽灵依赖、workspace 循环引用、同一依赖多版本。
- 升级主版本、改发布流程为 P0。

## 14. 仓库卫生、许可证、可访问性、性能与兼容性
- 误提交的产物、大文件、个人 IDE 配置；`.gitignore`、`.gitattributes`；编码与换行。
- `.git` 体积（`git count-objects -vH`）：历史里的大对象删工作区文件不会变小；接近 GitHub 100 MiB 单文件上限的要提示。
- `CODEOWNERS` 静默失效：后面的规则覆盖前面的；同一模式的多个 owner 要写在一行；路径区分大小写；owner 须有写权限；文件超过 3 MB 不生效。可用 `gh api repos/{owner}/{repo}/codeowners/errors` 查语法与 owner 错误。
- 容器（仅存在 Dockerfile 时查）：以 root 运行、基础镜像未固定 digest、缺 `.dockerignore` 导致 `.git` / `.env` 进镜像。
- 第三方代码、字体、素材的来源与许可证；与项目许可证是否冲突（只提示，不下法律结论）。
- 有界面时：替代文字、表单标签、键盘操作、对比度、语义标签。
- 明显的性能问题：循环中的重复查询或 IO、无上限的缓存与列表。优化前要有证据。
- 声明支持的平台与版本是否被代码和 CI 支持（路径分隔符、大小写敏感、shell 差异）。

发现表外问题时记为“补充发现”。
