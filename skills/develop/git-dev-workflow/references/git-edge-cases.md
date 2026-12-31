# 特殊仓库结构：worktree、submodule、Git LFS

仅在第 1 节预检发现对应结构时阅读。

## git worktree
- 新 worktree 不带未跟踪文件（`.env`、依赖目录、构建产物），先按项目文档初始化。
- 多个 worktree 仍共享数据库、缓存服务、端口和全局缓存。并行验证前确认隔离方式，否则失败或通过都可能来自别的工作区。
- 同一分支不能被两个 worktree 同时检出；不要删除不是自己创建的 worktree。

## Submodule
- `git submodule status` 前缀 `-` 表示未初始化：`git submodule update --init --recursive`。
- 前缀 `+` 表示检出的提交与主仓库记录不一致。先弄清是不是用户有意为之，不要顺手更新或提交指针。
- 改了子模块内容时，先在子模块仓库提交并推送，再提交主仓库的指针。

## Git LFS
- 文件内容以 `version https://git-lfs.github.com/spec/v1` 开头说明只拿到了指针：`git lfs pull`。
- 未装 `git-lfs` 时不要修改或提交受 LFS 管理的文件，否则会把大文件直接写进历史。
