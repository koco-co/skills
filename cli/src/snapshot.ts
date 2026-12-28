import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppError } from './errors.js';
import { parseSkillName } from './frontmatter.js';
import { walkTreeSync } from './fs-tree.js';
import type { SkillManifest, Snapshot, SnapshotEntry, SnapshotSkill } from './types.js';

const SNAPSHOT_HINT =
  '请重新安装 @koco-co/skills，或在仓库中运行 `node scripts/sync-skills.mjs --assets` 生成内置快照。';

const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function defaultAssetsDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '..', 'assets');
}

function snapshotError(message: string, details?: string): AppError {
  return new AppError('E_SNAPSHOT', `${message}。${SNAPSHOT_HINT}`, { details });
}

export function parseSnapshotObject(raw: unknown): { schemaVersion: 1; commit: string; generatedAt: string; skills: SnapshotSkill[] } {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw snapshotError('内置快照格式无效（顶层必须是对象）');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== 1) {
    throw snapshotError(`内置快照版本不受支持（schemaVersion=${String(obj.schemaVersion)}）`);
  }
  if (typeof obj.commit !== 'string' || obj.commit.trim() === '') {
    throw snapshotError('内置快照缺少 commit 字段');
  }
  if (typeof obj.generatedAt !== 'string' || obj.generatedAt.trim() === '') {
    throw snapshotError('内置快照缺少 generatedAt 字段');
  }
  if (!Array.isArray(obj.skills)) {
    throw snapshotError('内置快照缺少 skills 列表');
  }
  const skills: SnapshotSkill[] = [];
  const seen = new Set<string>();
  for (const [index, entry] of obj.skills.entries()) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw snapshotError(`内置快照 skills[${index}] 格式无效`);
    }
    const item = entry as Record<string, unknown>;
    const name = item.name;
    const group = item.group;
    const description = item.description;
    const platforms = item.platforms;
    if (typeof name !== 'string' || !SAFE_SEGMENT.test(name)) {
      throw snapshotError(`内置快照包含无效的 Skill 名称: ${String(name)}`);
    }
    if (typeof group !== 'string' || !SAFE_SEGMENT.test(group)) {
      throw snapshotError(`内置快照包含无效的 Skill 分组: ${String(group)}`);
    }
    if (typeof description !== 'string') {
      throw snapshotError(`内置快照中 Skill ${name} 缺少 description`);
    }
    if (!Array.isArray(platforms) || platforms.some((p) => typeof p !== 'string')) {
      throw snapshotError(`内置快照中 Skill ${name} 的 platforms 字段无效`);
    }
    if (seen.has(name)) {
      throw snapshotError(`内置快照中存在重复的 Skill: ${name}`);
    }
    seen.add(name);
    skills.push({
      name,
      group,
      description: description.trim(),
      platforms: [...platforms] as string[],
    });
  }
  return { schemaVersion: 1, commit: obj.commit.trim(), generatedAt: obj.generatedAt, skills };
}

export function loadSnapshot(assetsDir: string = defaultAssetsDir()): Snapshot {
  const snapshotPath = path.join(assetsDir, 'snapshot.json');
  let text: string;
  try {
    text = readFileSync(snapshotPath, 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw snapshotError(`未找到内置快照（${snapshotPath}）`);
    }
    throw snapshotError(`无法读取内置快照（${snapshotPath}，${code ?? '读取失败'}）`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw snapshotError(`内置快照不是合法的 JSON（${snapshotPath}）`);
  }
  const data = parseSnapshotObject(parsed);
  const skillsDir = path.join(assetsDir, 'skills');
  const byName = new Map<string, SnapshotSkill>();
  for (const skill of data.skills) {
    byName.set(skill.name, skill);
    const dir = path.join(skillsDir, skill.group, skill.name);
    if (!existsSync(path.join(dir, 'SKILL.md'))) {
      throw snapshotError(`内置快照缺少 Skill 资产: ${skill.group}/${skill.name}`);
    }
  }
  const manifests = new Map<string, SkillManifest>();

  const snapshot: Snapshot = {
    assetsDir,
    skillsDir,
    schemaVersion: 1,
    commit: data.commit,
    generatedAt: data.generatedAt,
    skills: data.skills,
    getSkill(name: string): SnapshotSkill | undefined {
      return byName.get(name);
    },
    skillDir(skill: SnapshotSkill): string {
      return path.join(skillsDir, skill.group, skill.name);
    },
    manifest(skill: SnapshotSkill): SkillManifest {
      const cached = manifests.get(skill.name);
      if (cached) return cached;
      const dir = snapshot.skillDir(skill);
      let walk;
      try {
        walk = walkTreeSync(dir);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code ?? '读取失败';
        throw snapshotError(`内置快照资产无法读取: ${skill.group}/${skill.name}（${code}）`);
      }
      const entries: SnapshotEntry[] = [];
      const files = new Map<string, SnapshotEntry>();
      const dirs = new Map<string, SnapshotEntry>();
      for (const entry of walk) {
        if (entry.type !== 'file' && entry.type !== 'dir') {
          throw snapshotError(`内置快照包含不支持的条目（符号链接或特殊文件）: ${skill.group}/${skill.name}/${entry.rel}`);
        }
        const converted: SnapshotEntry = {
          rel: entry.rel,
          type: entry.type,
          abs: entry.abs,
          exec: entry.exec,
          size: entry.size,
        };
        entries.push(converted);
        if (converted.type === 'dir') dirs.set(converted.rel, converted);
        else files.set(converted.rel, converted);
      }
      const skillMd = files.get('SKILL.md');
      if (!skillMd) {
        throw snapshotError(`内置快照缺少 SKILL.md: ${skill.group}/${skill.name}`);
      }
      let skillText: string;
      try {
        skillText = readFileSync(skillMd.abs, 'utf8');
      } catch {
        throw snapshotError(`内置快照的 SKILL.md 无法读取: ${skill.group}/${skill.name}`);
      }
      const parsedName = parseSkillName(skillText);
      if (parsedName !== skill.name) {
        throw snapshotError(`内置快照的 SKILL.md name 与快照不一致: ${skill.group}/${skill.name}`);
      }
      const manifest: SkillManifest = { skill, entries, files, dirs };
      manifests.set(skill.name, manifest);
      return manifest;
    },
  };
  return snapshot;
}

/** Current OS key used to evaluate SnapshotSkill.platforms. */
export function currentPlatform(): string {
  return process.platform;
}

export function isPlatformCompatible(platforms: readonly string[], platform: string = currentPlatform()): boolean {
  if (platforms.length === 0) return true;
  return platforms.includes(platform);
}

export function platformRestrictionLabel(platforms: readonly string[]): string | null {
  if (platforms.length === 0) return null;
  const names: Record<string, string> = { darwin: 'macOS', linux: 'Linux', win32: 'Windows' };
  return `仅 ${platforms.map((p) => names[p] ?? p).join('/')}`;
}
