# Third-Party Notices

This file lists upstream and third-party skills included in this repository along with their source and license information. Locally authored skills are not listed here. When adding an upstream or third-party skill, record its provenance and copyright notice here and place full license texts in `LICENSES/`.

## nextlevelbuilder/ui-ux-pro-max-skill

The `ui-ux-pro-max-skill` bundle is mirrored from the following upstream directory (pinned at commit `c5bf3c9af7498dd38ffc0cf74b3c244208d42ea6`):

- <https://github.com/nextlevelbuilder/ui-ux-pro-max-skill/tree/c5bf3c9af7498dd38ffc0cf74b3c244208d42ea6/.claude/skills>

The upstream project is licensed under the MIT License, Copyright (c) 2024 Next Level Builder. Full license text: [`LICENSES/MIT-ui-ux-pro-max-skill.txt`](LICENSES/MIT-ui-ux-pro-max-skill.txt).

Per-skill license metadata as declared in each `SKILL.md` frontmatter:

| Skill | Frontmatter | Upstream Metadata | License Note |
| --- | --- | --- | --- |
| `banner-design` | `license: MIT` | `metadata.author: claudekit`, `version: 1.0.0` | Covered by upstream root MIT License |
| `brand` | no `license` field | `metadata.author: claudekit`, `version: 1.0.0` | No separate license field; covered by upstream root MIT License |
| `design` | `license: MIT` | `metadata.author: claudekit`, `version: 2.1.0` | Covered by upstream root MIT License |
| `design-system` | `license: MIT` | `metadata.author: claudekit`, `version: 1.0.0` | Covered by upstream root MIT License |
| `slides` | no `license` field | `metadata.author: claudekit`, `version: 1.0.0` | No separate license field; covered by upstream root MIT License |
| `ui-styling` | `license: MIT` | `metadata.author: claudekit`, `version: 1.0.0` | Covered by upstream root MIT License; also bundles `ui-styling/LICENSE.txt` (Apache License 2.0, copyright holder not named in file), full text in [`LICENSES/Apache-2.0.txt`](LICENSES/Apache-2.0.txt) |
| `ui-ux-pro-max` | no `license` field | no `metadata` | No separate license field; covered by upstream root MIT License |

`ui-styling/canvas-fonts/` distributes 29 font families, 54 TTF files, and 27 `*-OFL.txt` files under the SIL Open Font License 1.1. Per-font license files and copyright notices are preserved verbatim alongside the font files, and the standard OFL 1.1 text is stored in [`LICENSES/OFL-1.1.txt`](LICENSES/OFL-1.1.txt).

Font-by-font verification results:

- 27 families (48 TTF files) include a corresponding `*-OFL.txt` file and copyright notice in `canvas-fonts/`.
- The following 2 families (6 TTF files) omit a standalone `*-OFL.txt` file in upstream `nextlevelbuilder/ui-ux-pro-max-skill` (mirrored directories are kept unmodified per repository rules). Inspecting the embedded TTF `name` table (`nameID 0 / 13 / 14`) confirms both are licensed under the **SIL Open Font License 1.1** (full text in [`LICENSES/OFL-1.1.txt`](LICENSES/OFL-1.1.txt)):

| Font Family | Files | Embedded TTF Copyright Notice | License / Upstream Source |
| --- | --- | --- | --- |
| `IBM Plex Serif` | `IBMPlexSerif-Bold.ttf`, `IBMPlexSerif-BoldItalic.ttf`, `IBMPlexSerif-Italic.ttf`, `IBMPlexSerif-Regular.ttf` | `Copyright 2020 IBM Corp. All rights reserved.` | SIL Open Font License 1.1 (`http://scripts.sil.org/OFL`); upstream: <https://github.com/IBM/plex> |
| `Instrument Serif` | `InstrumentSerif-Italic.ttf`, `InstrumentSerif-Regular.ttf` | `Copyright 2022 The Instrument Serif Project Authors (https://github.com/Instrument/instrument-serif)` | SIL Open Font License 1.1 (`https://scripts.sil.org/OFL`); upstream: <https://github.com/Instrument/instrument-serif> |

## mattpocock/skills

The `grill-batch` skill is generated from the following upstream directory:

- <https://github.com/mattpocock/skills/tree/558baad362af1352fb24c7998d758ba15ed8d581/skills/productivity/grilling>

Upstream documentation page:

- <https://github.com/mattpocock/skills/blob/558baad362af1352fb24c7998d758ba15ed8d581/docs/productivity/grill-me.md>

Upstream MIT License text (preserved verbatim):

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

The `playwright-cli` skill is generated from the following upstream files:

- <https://github.com/microsoft/playwright-cli/blob/030f1f2d2e9462631507ec8a4957d79d5f9ae5c5/skills/playwright-cli/SKILL.md>
- <https://github.com/microsoft/playwright-cli/tree/030f1f2d2e9462631507ec8a4957d79d5f9ae5c5/skills/playwright-cli/references>

Licensed under the Apache License 2.0, Copyright (c) Microsoft Corporation. Full license text: [`LICENSES/Apache-2.0.txt`](LICENSES/Apache-2.0.txt) (also available at <https://www.apache.org/licenses/LICENSE-2.0>).

## tt-a1i/archify

The `archify` skill is generated from the following upstream directory (core `archify` only; `archify-pr` is not included):

- <https://github.com/tt-a1i/archify/tree/4e9bcf344738873b4ae4601aee8be5a47262ddfa/archify>

Maintained by `tt-a1i` and licensed under the Apache License 2.0 (bundled `LICENSE`, `LICENSE-MIT`, `NOTICE`, and `THIRD_PARTY_NOTICES.md` are preserved inside the skill directory). Full license text: [`LICENSES/Apache-2.0.txt`](LICENSES/Apache-2.0.txt) and [`skills/docs/archify/LICENSE`](skills/docs/archify/LICENSE) (also available at <https://www.apache.org/licenses/LICENSE-2.0>).

## anthropics/skills

The `skill-creator` skill is generated from the following upstream directory:

- <https://github.com/anthropics/skills/tree/719bc4d770751e89b8937629f83a2f87bcdef070/skills/skill-creator>

Maintained by Anthropic and licensed under the Apache License 2.0. Full license text: [`LICENSES/Apache-2.0.txt`](LICENSES/Apache-2.0.txt) and [`skills/agent/skill-creator/LICENSE.txt`](skills/agent/skill-creator/LICENSE.txt) (also available at <https://www.apache.org/licenses/LICENSE-2.0>).

## GeminiDock contributors

The `gemini-app` skill is extracted from an externally provided `gemini-app.skill` archive (no upstream GitHub repository URL is included in the archive, so it is not registered in `sources.json` for automated sync). Full license text: [`skills/agent/gemini-app/LICENSE`](skills/agent/gemini-app/LICENSE).

Bundled MIT License text (preserved verbatim):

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
