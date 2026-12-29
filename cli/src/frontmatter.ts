/**
 * TypeScript re-export facade over the shared zero-dependency frontmatter parser.
 */

export { parseFrontmatter, parseSkillName } from './shared/frontmatter.js';
export type { Frontmatter, FrontmatterValue } from './shared/frontmatter.js';

import { parseSkillName } from './shared/frontmatter.js';

export function extractSkillNameFromContent(content: string): string | null {
  return parseSkillName(content);
}
