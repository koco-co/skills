# kaf-cli 安装与参数

项目：https://github.com/ystyle/kaf-cli （发布页 `/releases/latest`）

| 平台 | 安装 |
|---|---|
| Windows | `winget install kaf-cli` |
| Arch Linux | `yay -S kaf-cli` |
| macOS / 其他 Linux | 发布页下载对应压缩包，解压后放进 PATH |

没装时先征得用户同意再安装，或用 `build --kaf /路径/kaf-cli` 指定已有程序。

## 常用参数

| 参数 | 说明 |
|---|---|
| `-filename` | 输入文件，只接受 `.txt` |
| `-format` | `epub` / `mobi` / `azw3` / `all`；1.3.16 默认 `all` |
| `-bookname` `-author` | 书名、作者；作者默认是 `YSTYLE`，要显式传 |
| `-cover` | 图片路径、`orly`（联网生成）、`none` |
| `-match` | 章节正则，如 `第.{1,8}节`、`Chapter \d+` |
| `-volume-match` | 卷正则，`false` 关闭 |
| `-tips=false` | 不插入软件教程页 |
| `-custom-css-file` | 自定义样式（`h2.volume`、`h3.title`、`.content`） |
| `-out` | 输出文件名（不含后缀） |

用户需要 `build` 没暴露的样式参数时，直接调用 kaf-cli，之后照常执行 polish 和 verify。
