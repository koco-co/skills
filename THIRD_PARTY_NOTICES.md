# 第三方声明

本文件列出本仓库收录的上游 Skill 及其许可信息；自建 Skill 不在此列出。新增上游 Skill 时，请在此补充来源与版权信息；完整许可证原文统一保存在 `LICENSES/`。

## nextlevelbuilder/ui-ux-pro-max-skill

`ui-ux-pro-max-skill` 整包由以下上游目录同步（锁定 commit `c5bf3c9af7498dd38ffc0cf74b3c244208d42ea6`）：

- https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/tree/c5bf3c9af7498dd38ffc0cf74b3c244208d42ea6/.claude/skills

上游主项目采用 MIT License，Copyright (c) 2024 Next Level Builder。完整许可证原文见 [`LICENSES/MIT-ui-ux-pro-max-skill.txt`](LICENSES/MIT-ui-ux-pro-max-skill.txt)。

各子 Skill 的许可信息按各自 `SKILL.md` frontmatter 如实记录：

| Skill | frontmatter | 上游元数据 | 许可说明 |
| --- | --- | --- | --- |
| `banner-design` | `license: MIT` | `metadata.author: claudekit`，`version: 1.0.0` | 适用上游根 MIT License |
| `brand` | 未声明 `license` | `metadata.author: claudekit`，`version: 1.0.0` | 无单独许可声明，按上游根 MIT License 收录 |
| `design` | `license: MIT` | `metadata.author: claudekit`，`version: 2.1.0` | 适用上游根 MIT License |
| `design-system` | `license: MIT` | `metadata.author: claudekit`，`version: 1.0.0` | 适用上游根 MIT License |
| `slides` | 未声明 `license` | `metadata.author: claudekit`，`version: 1.0.0` | 无单独许可声明，按上游根 MIT License 收录 |
| `ui-styling` | `license: MIT` | `metadata.author: claudekit`，`version: 1.0.0` | 适用上游根 MIT License；另随附 `ui-styling/LICENSE.txt`（Apache License 2.0，原文未标注版权人），完整原文见 [`LICENSES/Apache-2.0.txt`](LICENSES/Apache-2.0.txt) |
| `ui-ux-pro-max` | 未声明 `license` | 无 `metadata` | 无单独许可声明，按上游根 MIT License 收录 |

`ui-styling/canvas-fonts/` 随包分发 29 个字体家族、54 个 TTF 文件与 27 份 `*-OFL.txt`，均按 SIL Open Font License 1.1 授权；各 OFL 文件内的版权声明与字体文件原样保留，OFL 1.1 标准原文另存于 [`LICENSES/OFL-1.1.txt`](LICENSES/OFL-1.1.txt)。

逐字体核对结果：

- 27 个家族（48 个 TTF）在 `canvas-fonts/` 内随附对应的 `*-OFL.txt` 与版权声明。
- 以下 2 个家族（6 个 TTF）在上游 `nextlevelbuilder/ui-ux-pro-max-skill` 目录中缺少独立的 `*-OFL.txt` 随附文件（按仓库约定不修改上游镜像目录）；经直接读取 TTF 内嵌 `name` 表（`nameID 0 / 13 / 14`）核实，均明确采用 **SIL Open Font License 1.1**（完整原文见 [`LICENSES/OFL-1.1.txt`](LICENSES/OFL-1.1.txt)）：

| 字体家族 | 文件 | TTF 内嵌版权声明 | 许可证 / 上游来源 |
| --- | --- | --- | --- |
| `IBM Plex Serif` | `IBMPlexSerif-Bold.ttf`、`IBMPlexSerif-BoldItalic.ttf`、`IBMPlexSerif-Italic.ttf`、`IBMPlexSerif-Regular.ttf` | `Copyright 2020 IBM Corp. All rights reserved.` | SIL Open Font License 1.1（`http://scripts.sil.org/OFL`）；上游仓库 https://github.com/IBM/plex |
| `Instrument Serif` | `InstrumentSerif-Italic.ttf`、`InstrumentSerif-Regular.ttf` | `Copyright 2022 The Instrument Serif Project Authors (https://github.com/Instrument/instrument-serif)` | SIL Open Font License 1.1（`https://scripts.sil.org/OFL`）；上游仓库 https://github.com/Instrument/instrument-serif |

## mattpocock/skills

`grill-batch` Skill 由以下上游目录生成：

- https://github.com/mattpocock/skills/tree/558baad362af1352fb24c7998d758ba15ed8d581/skills/productivity/grilling

上游文档页面：

- https://github.com/mattpocock/skills/blob/558baad362af1352fb24c7998d758ba15ed8d581/docs/productivity/grill-me.md

以下为上游 MIT License 原文（保留英文，以维持法律效力）：

MIT License

Copyright (c) 2026 Matt Pocock

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## microsoft/playwright-cli

`playwright-cli` Skill 由以下上游文件生成：

- https://github.com/microsoft/playwright-cli/blob/030f1f2d2e9462631507ec8a4957d79d5f9ae5c5/skills/playwright-cli/SKILL.md
- https://github.com/microsoft/playwright-cli/tree/030f1f2d2e9462631507ec8a4957d79d5f9ae5c5/skills/playwright-cli/references

上游采用 Apache License 2.0，Copyright (c) Microsoft Corporation。完整许可证原文见 [`LICENSES/Apache-2.0.txt`](LICENSES/Apache-2.0.txt)，也可从 https://www.apache.org/licenses/LICENSE-2.0 获取。

## tt-a1i/archify

`archify` Skill 由以下上游目录生成（仅收录核心 `archify`，未收录 `archify-pr`）：

- https://github.com/tt-a1i/archify/tree/4e9bcf344738873b4ae4601aee8be5a47262ddfa/archify

上游由 `tt-a1i` 维护，采用 Apache License 2.0（目录内同时保留随附的 `LICENSE`、`LICENSE-MIT`、`NOTICE`、`THIRD_PARTY_NOTICES.md`）。完整许可证原文见 [`LICENSES/Apache-2.0.txt`](LICENSES/Apache-2.0.txt) 与同步后的 [`skills/docs/archify/LICENSE`](skills/docs/archify/LICENSE)，也可从 https://www.apache.org/licenses/LICENSE-2.0 获取。

## anthropics/skills

`skill-creator` Skill 由以下上游目录生成：

- https://github.com/anthropics/skills/tree/719bc4d770751e89b8937629f83a2f87bcdef070/skills/skill-creator

上游由 Anthropic 维护，采用 Apache License 2.0。完整许可证原文见 [`LICENSES/Apache-2.0.txt`](LICENSES/Apache-2.0.txt) 与同步后的 [`skills/agent/skill-creator/LICENSE.txt`](skills/agent/skill-creator/LICENSE.txt)，也可从 https://www.apache.org/licenses/LICENSE-2.0 获取。

## GeminiDock contributors

`gemini-app` Skill 由外部提供的 `gemini-app.skill` 归档解压收录（归档未附上游 GitHub 仓库地址，暂未登记至 `sources.json` 自动同步）。完整许可证原文见 [`skills/agent/gemini-app/LICENSE`](skills/agent/gemini-app/LICENSE)。

以下为随包附带的 MIT License 原文（保留英文，以维持法律效力）：

MIT License

Copyright (c) 2026 GeminiDock contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
