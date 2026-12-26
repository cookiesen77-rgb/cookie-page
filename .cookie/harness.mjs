import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(moduleDir, '..');
const bundledSkillsDir = path.resolve(repoRoot, 'skills');

export const EXTREMELY_IMPORTANT_MARKER = '<EXTREMELY_IMPORTANT>';
export const BOOTSTRAP_MARKER = 'adeck:route bootstrap for cookie-harness';
export const BOOTSTRAP_MESSAGE_ID = 'msg_adeck_bootstrap';

const _bootstrapCache = new Map();

export function clearBootstrapCache() {
  _bootstrapCache.clear();
}

export function stripFrontmatter(content) {
  const match = content.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?([\s\S]*)$/);
  return (match ? match[1] : content).trim();
}

export function parseFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return {};

  const frontmatter = {};
  let lastKey = null;

  for (const rawLine of match[1].split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    const colonIdx = line.indexOf(':');
    if (colonIdx > 0 && !/^\s/.test(line)) {
      const key = line.slice(0, colonIdx).trim();
      const value = line.slice(colonIdx + 1).trim();
      frontmatter[key] = /^(?:>[+-]?|\|[+-]?)$/.test(value) ? '' : value;
      lastKey = key;
    } else if (lastKey !== null && line.trim() !== '') {
      frontmatter[lastKey] = `${frontmatter[lastKey]} ${line.trim()}`.trim();
    }
  }

  for (const key of Object.keys(frontmatter)) {
    frontmatter[key] = frontmatter[key].replace(/^(["'])([\s\S]*)\1$/, '$2');
  }

  return frontmatter;
}

export function defaultSkillDirs({ homeDir = os.homedir(), skillsDirs, workspaceRoot } = {}) {
  if (Array.isArray(skillsDirs) && skillsDirs.length > 0) {
    return skillsDirs.map((dir) => path.resolve(dir));
  }

  const candidates = [];
  if (workspaceRoot) {
    candidates.push(path.resolve(workspaceRoot, '.agents', 'skills'));
  }
  if (fs.existsSync(bundledSkillsDir)) {
    candidates.push(bundledSkillsDir);
  }
  if (homeDir) {
    candidates.push(path.join(homeDir, '.agents', 'skills'));
  }
  return [...new Set(candidates)];
}

export function resolveRouteSkillPath(options = {}) {
  for (const dir of defaultSkillDirs(options)) {
    const candidate = path.join(dir, 'route', 'SKILL.md');
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

export function discoverSkills(options = {}) {
  const dirs = defaultSkillDirs(options);
  const byId = new Map();

  for (const rootDir of dirs) {
    let entries;
    try {
      entries = fs.readdirSync(rootDir, { withFileTypes: true });
    } catch {
      continue;
    }
    const sorted = [...entries].sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of sorted) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const skillPath = path.join(rootDir, entry.name, 'SKILL.md');
      if (!fs.existsSync(skillPath)) continue;

      let meta;
      try {
        meta = parseFrontmatter(fs.readFileSync(skillPath, 'utf8'));
      } catch {
        continue;
      }

      const baseId = (meta.name || entry.name).replace(/^(?:adeck|ryugi):/, '');
      if (byId.has(baseId)) continue;

      const isBundled = path.resolve(rootDir) === bundledSkillsDir;
      byId.set(baseId, {
        description: meta.description || '',
        id: baseId,
        name: meta.name || baseId,
        path: skillPath,
        qualifiedName: isBundled || /^(?:adeck|ryugi):/.test(meta.name || '') ? `adeck:${baseId}` : baseId,
      });
    }
  }

  return [...byId.values()].sort((left, right) => left.id.localeCompare(right.id));
}

export function formatSkillIndex(skills) {
  const usable = skills.filter((skill) => skill.id !== 'route');
  if (usable.length === 0) return '';

  const lines = usable.map((skill) => {
    const desc = skill.description ? ` — ${skill.description}` : '';
    return `- \`${skill.qualifiedName}\` (\`${skill.path}\`)${desc}`;
  });
  return `## Available skills\n\nLoad a skill when its trigger applies by reading its \`SKILL.md\` path:\n\n${lines.join('\n')}`;
}

export function cookieHarnessToolMapping() {
  return `## Cookie Harness tool mapping

Cookie Harness (\`cookieHarness\` / \`wbHarness\`) has no \`Skill\` tool. When an Artideck instruction says to load or invoke a skill (such as \`adeck:brainstorming\`, \`adeck:artifacts\`, \`adeck:executing-specs\` or \`adeck:verifying\`), read its \`SKILL.md\` path: use \`read_file\` when the path is inside the workspace (\`.agents/skills/<name>/SKILL.md\`), or read it via \`bash\` (\`cat "<path>"\`) when it lives in \`~/.agents/skills/\` outside the workspace root. Reading \`SKILL.md\` is the native skill-loading mechanism here.

Map Artideck actions to Cookie Harness's built-in tools:
- Read, create or edit workspace files: \`read_file\`, \`write_file\`, \`edit_file\`
- Search files and directories in the workspace: \`list_dir\`, \`glob\`, \`grep\`
- Artifact files (\`.artideck\` symlinks to \`~/.artideck\` outside the workspace root, which \`read_file\` / \`write_file\` / \`edit_file\` block): inspect and manage them through \`adeck\` (\`adeck get\`, \`adeck start\`, \`adeck check\`) or \`bash\`
- Run shell commands (and fetch URLs with \`curl\` when needed): \`bash\`
- Ask your human partner a structured question: \`ask_user\`
- Dispatch a subagent: \`subagent\` (\`profile\`: \`explore\`, \`plan\`, \`coder\` or \`general\`) when present in \`AVAILABLE TOOLS\`; if \`subagent\` is absent, do the step inline in this session and never invent a \`Task\` or \`subagent\` call
- Create or update todos (older \`TodoWrite\` references): Cookie Harness has no todo tool; maintain a checklist in the spec/plan file or \`TODO.md\`
- Finish a turn: call \`attempt_completion\` only when the turn's deliverable is complete, never mid-round before opening or checking an artifact
- Panel: when \`open_artifact\` is in \`AVAILABLE TOOLS\`, call it after \`adeck start\` or \`adeck check\` so the artifact opens in Cookie Code's panel`;
}

export function getBootstrapContent(options = {}) {
  const includeSkillIndex = options.includeSkillIndex !== false;
  const dirs = defaultSkillDirs(options);
  const cacheKey = `${includeSkillIndex ? 'index' : 'noindex'}:${dirs.join(path.delimiter)}`;
  if (_bootstrapCache.has(cacheKey)) return _bootstrapCache.get(cacheKey);

  const routePath = resolveRouteSkillPath(options);
  if (!routePath) {
    _bootstrapCache.set(cacheKey, null);
    return null;
  }

  let body;
  try {
    body = stripFrontmatter(fs.readFileSync(routePath, 'utf8'));
  } catch {
    _bootstrapCache.set(cacheKey, null);
    return null;
  }

  const indexSection = includeSkillIndex ? formatSkillIndex(discoverSkills(options)) : '';
  const sections = [
    `${EXTREMELY_IMPORTANT_MARKER}\n${BOOTSTRAP_MARKER}`,
    'You have Artideck.',
    'The route skill (`adeck:route`) content is included below and is already loaded for this Cookie Harness session. Follow it now. Do not try to load route again.',
    body,
    ...(indexSection ? [indexSection] : []),
    `${cookieHarnessToolMapping()}\n</EXTREMELY_IMPORTANT>`,
  ];

  const assembled = sections.join('\n\n');
  _bootstrapCache.set(cacheKey, assembled);
  return assembled;
}

export function messageHasBootstrap(message) {
  if (!message || typeof message !== 'object') return false;

  if (Array.isArray(message.parts)) {
    return message.parts.some(
      (part) =>
        part?.type === 'text' &&
        typeof part.text === 'string' &&
        part.text.includes(BOOTSTRAP_MARKER),
    );
  }

  if (typeof message.content === 'string') {
    return message.content.includes(BOOTSTRAP_MARKER);
  }

  if (Array.isArray(message.content)) {
    return message.content.some(
      (part) =>
        part?.type === 'text' &&
        typeof part.text === 'string' &&
        part.text.includes(BOOTSTRAP_MARKER),
    );
  }

  return false;
}

function isSubagentContext(options = {}) {
  if (options.isSubagent === true) return true;
  return typeof options.subagentDepth === 'number' && options.subagentDepth > 0;
}

/**
 * Shape B user-message bootstrap injector for Cookie Harness (`HarnessMessage[]`).
 *
 * - Skips child subagents (`subagentDepth > 0`).
 * - Deduplicates when the bootstrap marker is already in `messages`, keeping the prompt prefix stable.
 * - Re-injects right after any leading compaction checkpoint (`isCompactionSummary === true`) when
 *   `compactMessagesIfNeeded` summarizes earlier turns.
 */
export function injectBootstrapMessages(messages, options = {}) {
  if (!Array.isArray(messages) || isSubagentContext(options)) return messages;
  if (messages.some(messageHasBootstrap)) return messages;

  const bootstrap = getBootstrapContent(options);
  if (!bootstrap) return messages;

  const bootstrapMessage = {
    id: options.messageId || BOOTSTRAP_MESSAGE_ID,
    parts: [{ text: bootstrap, type: 'text' }],
    role: 'user',
  };

  let insertAt = 0;
  while (insertAt < messages.length && messages[insertAt]?.isCompactionSummary === true) {
    insertAt += 1;
  }

  return [...messages.slice(0, insertAt), bootstrapMessage, ...messages.slice(insertAt)];
}

/**
 * System-prompt helper for `assembleSystemPrompt` (`packages/wb-harness/src/context.ts`)
 * when Cookie Code wires Artideck directly into system prompt assembly.
 */
export function appendBootstrapSystemSection(baseInstructions = '', options = {}) {
  if (isSubagentContext(options)) return baseInstructions;
  if (typeof baseInstructions === 'string' && baseInstructions.includes(BOOTSTRAP_MARKER)) {
    return baseInstructions;
  }

  const bootstrap = getBootstrapContent(options);
  if (!bootstrap) return baseInstructions;

  const trimmed = typeof baseInstructions === 'string' ? baseInstructions.trim() : '';
  return trimmed ? `${trimmed}\n\n${bootstrap}` : bootstrap;
}
