---
name: gemini-app
description: 把编码、重构、写测试、代码审查、仓内调研或排查任务派给本机 macOS 的 Gemini 桌面版（Task 模式）在后台执行，取回结果并可在同一对话追问。当用户提到"让 Gemini 做/查/改"、"派给 Gemini App"、"用 Gemini 当子代理"、"省主力额度"或 gemini-app-run 时使用，即使没说"skill"。不用于调用 Gemini API 或网页版。
compatibility: Apple Silicon Mac，macOS 15+，已登录的 /Applications/Gemini.app，swiftc，Python 3.9+
---

# 用本机 Gemini App 当子代理

运行代码已随本 skill 打包在 `scripts/`。必须在用户的 Mac 本机执行；云端沙箱或 Linux 里无法工作，遇到这种环境直接告诉用户。

## 首次安装（每台机器一次）

本 skill 要装在宿主 agent 的目录（如 `~/.claude/skills/`）。**不要**放进 `~/.gemini/config/skills/`，否则 Gemini App 会读到它，可能自己给自己派活。

先向用户说明下面的「安全须知」并取得同意，再运行本 skill 目录下的：

```bash
bash scripts/setup.sh
```

之后需用户手动完成两步（不要代为操作）：
1. 在「系统设置 → 隐私与安全性 → 辅助功能」授权宿主应用和 `~/.local/share/gemini-app/gemini-ax-helper`。
2. 在 Gemini App「设置 → 任务 → 关联的文件夹」添加项目父目录。

然后预建会话槽位并自检。下文 `$RUN` 代表 `~/.local/share/gemini-app/gemini-app-run`（执行时写完整路径，shell 变量不一定跨命令保留）：

```bash
$RUN prepare-pool --dir <已关联的父目录> --count 2
$RUN check
```

skill 更新后重跑 `setup.sh`；若助手被重新编译后出现退出码 10，让用户删除后重新添加辅助功能授权。

## 安全须知

- **自动放行**：等待结果期间，脚本会自动点击租用会话里的「要运行 X 吗」确认框（不区分是哪个工具），且没有关闭开关。若 Gemini 连了能执行任意命令的 MCP，等于无人审核地执行，敏感环境不要这样组合。
- **会重启 App**：长时间运行或变慢时可能自动退出并重启 Gemini.app；设 `GEMINI_APP_RUN_DISABLE_AUTO_RESTART=1` 可关闭。
- **会动屏幕**：息屏或免密屏保时会尝试唤醒屏幕，任务期间阻止显示器休眠。需要密码的锁屏无法工作。
- **会操作界面、读草稿**：会切换 App 内对话、点掉“备份上限”提示；故障重启前会把输入框里未发送的文字存到 `/tmp/gemini-app-run-state/`（权限 0600）。
- **账号条款**：这是对桌面 App 的界面自动化，Google 是否允许请用户自行确认；不要多开账号刷量。
- 任务书里不要放密钥或敏感数据。

## 派活流程

1. 确认目录已关联：`$RUN resolve-mount --dir <项目目录>`。未关联就让用户去添加，不要强行派发。
2. 写任务书（模板见 `references/brief-template.md`）：目标、允许与禁止修改的范围、验收命令，要求把结果写入 `result.md`，全部完成后末行写 `DONE`。每次用独立的临时文件，避免并发覆盖。
3. 派发：
   ```bash
   $RUN --dir <项目目录> --brief <任务书.md> --timeout 20 [--model <模型名>]
   ```
   退出码 0 时，stdout 末行是 `result.md` 的绝对路径。命令是阻塞的：宿主工具调用超时短于任务时长时，放到后台运行，稍后用 `$RUN status --all` 回收，**不要重复派发**。
4. 验收：读 `result.md`，并自己查看 diff、重跑测试。`DONE` 只代表 Gemini 认为做完了。
5. 追问：需要原任务的 `conv_id`（`status` 的输出里**没有**它）。`task_id` 是 `result.md` 所在目录名，用它查状态文件：
   ```bash
   python3 -c 'import json,sys,glob
   for f in glob.glob("/tmp/gemini-app-run-state/tasks/*.json"):
       d=json.load(open(f))
       if d.get("task_id")==sys.argv[1]: print(d.get("conv_id"))' <task_id>
   $RUN --dir <项目目录> --conv-id <conv_id> --brief <追问.md>
   ```
   状态目录在 `/tmp`，重启电脑后可能丢失；丢了就带上背景重新派发。

适合独立、边界清楚、可本地验收的任务。需要联网装包、`git push`、钥匙串登录态的步骤由宿主 agent 自己做。

建议把 `.gemini-task/` 加入项目的 `.gitignore`。

## 退出码

| 码 | 含义 | 处理 |
|---|---|---|
| 0 | 成功 | 读 `result.md` 并验收 |
| 2 | 参数错误 | 检查 `--dir`、`--brief` |
| 10 | 缺辅助功能权限 | 让用户授权 |
| 11 | Gemini.app 不可用 | 确认已安装、主窗口能打开、屏幕没有密码锁定 |
| 12 | 会话或任务模式异常 | 让用户检查 App 界面 |
| 13 | 目录未关联或无空闲槽位 | 关联目录，再 `prepare-pool` |
| 14 | 提示词发送失败 | 先查对话是否已收到，避免重发 |
| 15 | 助手编译/运行失败 | 重跑 `setup.sh` |
| 16 / 17 / 124 | 提前停顿 / 等待确认超时 / 总超时 | 读已有 `result.md`，用 `--conv-id` 续做 |
| 18 | 追问的对话不存在、在跑或被占用 | 改为新派发 |
| 19 | 对话在侧栏找不到且任务文件无动静 | 读已有 `result.md`，检查 App 后重派 |
| 130 | 被中断 | 查 `status` 后再决定 |

## 可选：MCP 方式

宿主支持 stdio MCP 时可注册（Claude Code 示例）：

```bash
claude mcp add -s user gemini-app -- python3 ~/.local/share/gemini-app/mcp_server.py
```

得到 `dispatch`、`followup`、`status` 三个工具，支持后台运行。长任务需把宿主的工具超时调大（Codex：`tool_timeout_sec = 3600`）。返回 `running` 时用 `status(task_id=...)` 回收。

## 卸载

先确认没有任务在跑，再删除 `~/.local/share/gemini-app/`；若 `~/.local/bin/gemini-app-run` 指向该目录，一并删除。注册过 MCP 的要移除，并在系统设置里撤销辅助功能授权。
