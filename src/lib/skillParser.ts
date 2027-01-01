import JSZip from 'jszip';
import { SkillFile, SkillPackage, SkillValidationIssue } from '../types/studio';

const TEXT_EXTENSIONS = new Set([
  '.md',
  '.markdown',
  '.mdc',
  '.txt',
  '.json',
  '.yaml',
  '.yml',
  '.toml',
  '.csv',
  '.tsv',
  '.xml',
  '.prompt',
  '.system',
  '.instructions',
  '.template',
  '.tpl',
  '.rst',
  '.cfg',
  '.conf',
  '.ini',
]);

function isTextFile(pathName: string): boolean {
  const lower = pathName.toLowerCase();
  const base = lower.split('/').pop() || lower;
  if (base === 'readme' || base === 'skill' || base === 'license' || base === 'prompt' || base === 'system') return true;
  const dot = base.lastIndexOf('.');
  if (dot === -1) return false;
  return TEXT_EXTENSIONS.has(base.slice(dot));
}

function safePath(raw: string): string | null {
  const normalized = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..') || normalized.includes('\0')) return null;
  if (normalized.startsWith('__MACOSX/')) return null;
  if (normalized.endsWith('/.DS_Store') || normalized === '.DS_Store') return null;
  return normalized;
}

function parseYamlFrontmatter(content: string): Record<string, string | string[]> {
  const match = /^---\s*\r?\n([\s\S]*?)\r?\n---/.exec(content);
  if (!match) return {};
  const result: Record<string, string | string[]> = {};
  const lines = match[1].split(/\r?\n/);
  for (const line of lines) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const rawVal = line.slice(idx + 1).trim();
    if (!key) continue;
    if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
      result[key] = rawVal
        .slice(1, -1)
        .split(',')
        .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
        .filter(Boolean);
    } else {
      result[key] = rawVal.replace(/^['"]|['"]$/g, '');
    }
  }
  return result;
}

export interface ParsedSkillMeta {
  name: string;
  version: string;
  description: string;
  author: string;
  tags: string[];
  entryPromptPath: string;
  isValid: boolean;
  validationIssues: SkillValidationIssue[];
}

export function inspectSkillFiles(files: SkillFile[], fallbackName: string): ParsedSkillMeta {
  const issues: SkillValidationIssue[] = [];
  const textFiles = files.filter((f) => !f.isBinary && f.content.trim().length > 0);

  if (textFiles.length === 0) {
    issues.push({ level: 'error', message: '未找到任何可读的文本/Markdown/JSON 技能文件' });
    return {
      name: fallbackName,
      version: '1.0.0',
      description: '未检测到有效技能说明文件。',
      author: '未知来源',
      tags: [],
      entryPromptPath: files[0]?.path || '',
      isValid: false,
      validationIssues: issues,
    };
  }

  // Prefer SKILL.md / skill.md at root or shallowest depth
  const sortedByDepth = [...textFiles].sort((a, b) => a.path.split('/').length - b.path.split('/').length);
  const skillMd =
    sortedByDepth.find((f) => f.path.toLowerCase().endsWith('skill.md')) ||
    sortedByDepth.find((f) => f.path.toLowerCase().endsWith('prompt.md')) ||
    sortedByDepth.find((f) => f.path.toLowerCase().endsWith('system.md')) ||
    sortedByDepth.find((f) => f.path.toLowerCase().endsWith('readme.md'));

  const manifestFile = sortedByDepth.find((f) => {
    const base = f.path.toLowerCase().split('/').pop() || '';
    return base === 'manifest.json' || base === 'skill.json' || base === 'package.json';
  });

  let name = fallbackName;
  let version = '1.0.0';
  let description = '';
  let author = '自定义导入';
  let tags: string[] = [];
  let entryPromptPath = skillMd?.path || sortedByDepth[0].path;

  if (manifestFile) {
    try {
      const m = JSON.parse(manifestFile.content) as Record<string, unknown>;
      if (typeof m.name === 'string' && m.name.trim()) name = m.name.trim();
      if (typeof m.version === 'string' && m.version.trim()) version = m.version.trim();
      if (typeof m.description === 'string' && m.description.trim()) description = m.description.trim();
      if (typeof m.author === 'string' && m.author.trim()) author = m.author.trim();
      if (Array.isArray(m.tags)) {
        tags = m.tags.filter((t): t is string => typeof t === 'string').slice(0, 8);
      }
      if (typeof m.entry === 'string' && textFiles.some((f) => f.path === m.entry)) {
        entryPromptPath = m.entry;
      }
      issues.push({ level: 'ok', message: `成功解析清单文件 ${manifestFile.path}` });
    } catch {
      issues.push({ level: 'warning', message: `清单文件 ${manifestFile.path} 不是有效 JSON，已跳过元数据解析` });
    }
  }

  if (skillMd) {
    const fm = parseYamlFrontmatter(skillMd.content);
    if (typeof fm.name === 'string' && fm.name) name = fm.name;
    if (typeof fm.version === 'string' && fm.version) version = fm.version;
    if (typeof fm.description === 'string' && fm.description) description = fm.description;
    if (typeof fm.author === 'string' && fm.author) author = fm.author;
    if (Array.isArray(fm.tags) && fm.tags.length > 0) tags = fm.tags;

    const lowerName = skillMd.path.toLowerCase();
    if (lowerName.endsWith('skill.md')) {
      issues.push({ level: 'ok', message: `已识别标准入口文件 ${skillMd.path}` });
    } else {
      issues.push({ level: 'warning', message: `未发现标准 SKILL.md，已回退选用 ${skillMd.path} 作为核心提示词` });
    }
  } else {
    issues.push({ level: 'warning', message: `未发现 SKILL.md / README.md，已自动选用 ${entryPromptPath}` });
  }

  if (!description) {
    const sampleSource = textFiles.find((f) => f.path === entryPromptPath) || textFiles[0];
    const cleanBody = sampleSource.content
      .replace(/^---[\s\S]*?---\s*/, '')
      .replace(/^#+\s*/gm, '')
      .replace(/\s+/g, ' ')
      .trim();
    description = cleanBody.slice(0, 120) + (cleanBody.length > 120 ? '…' : '');
  }

  const refCount = textFiles.length - 1;
  if (refCount > 0) {
    issues.push({ level: 'ok', message: `共识别 ${files.length} 个文件（含 ${textFiles.length} 个可读文本资料）` });
  }

  const hasBinaryOnly = files.length > 0 && textFiles.length === 0;
  return {
    name,
    version,
    description,
    author,
    tags,
    entryPromptPath,
    isValid: !hasBinaryOnly,
    validationIssues: issues,
  };
}

export async function parseSkillZipFile(file: File): Promise<{
  files: SkillFile[];
  meta: ParsedSkillMeta;
}> {
  const buf = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buf);
  const rawEntries = Object.values(zip.files).filter((e) => !e.dir);

  const validPaths = rawEntries
    .map((e) => safePath(e.name))
    .filter((p): p is string => Boolean(p));

  const firstSegments = new Set(validPaths.map((p) => p.split('/')[0]));
  const rootPrefix =
    firstSegments.size === 1 && validPaths.every((p) => p.includes('/'))
      ? `${Array.from(firstSegments)[0]}/`
      : '';

  const files: SkillFile[] = [];
  let totalBytes = 0;
  const MAX_FILES = 150;
  const MAX_TOTAL_BYTES = 8 * 1024 * 1024;

  for (const entry of rawEntries) {
    if (files.length >= MAX_FILES) break;
    const sp = safePath(entry.name);
    if (!sp) continue;
    const rel = rootPrefix && sp.startsWith(rootPrefix) ? sp.slice(rootPrefix.length) : sp;
    if (!rel) continue;

    if (isTextFile(rel) && totalBytes < MAX_TOTAL_BYTES) {
      const content = await entry.async('string');
      const size = new Blob([content]).size;
      if (size <= 512 * 1024 && totalBytes + size <= MAX_TOTAL_BYTES) {
        totalBytes += size;
        files.push({ path: rel, size, content, isBinary: false });
        continue;
      }
    }
    files.push({ path: rel, size: 0, content: '', isBinary: !isTextFile(rel) });
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  const fallbackName = file.name.replace(/\.(zip|skill|md|txt)$/i, '');
  const meta = inspectSkillFiles(files, fallbackName);
  return { files, meta };
}

export async function parseSingleSkillTextFile(file: File): Promise<{
  files: SkillFile[];
  meta: ParsedSkillMeta;
}> {
  const content = await file.text();
  const size = new Blob([content]).size;
  const files: SkillFile[] = [{ path: file.name, size, content, isBinary: false }];
  const fallbackName = file.name.replace(/\.(md|txt|json|yaml|yml)$/i, '');
  const meta = inspectSkillFiles(files, fallbackName);
  return { files, meta };
}

export interface SkillBundleInfo {
  bundle: string;
  entryPath: string;
  includedFiles: string[];
  totalChars: number;
  truncated: boolean;
}

export function buildSkillPromptBundleInfo(
  skill: SkillPackage,
  maxChars = 120000
): SkillBundleInfo {
  const readable = skill.files.filter((f) => !f.isBinary && f.content.trim().length > 0);
  const entry =
    readable.find((f) => f.path === skill.entryPromptPath) ||
    readable.find((f) => f.path.toLowerCase().endsWith('skill.md')) ||
    readable[0];

  const others = readable.filter((f) => f.path !== entry?.path);

  const scorePath = (p: string): number => {
    const l = p.toLowerCase();
    const base = l.split('/').pop() || l;
    if (base === 'license' || base.startsWith('license.')) return 99;
    if (base === 'changelog.md') return 90;
    if (base === 'manifest.json' || base === 'skill.json' || base === 'package.json') return 80;
    if (base === 'readme.md' && entry && !entry.path.toLowerCase().endsWith('readme.md')) return 70;
    if (l.includes('rule') || l.includes('template') || l.includes('prompt') || l.includes('reference') || l.includes('guide') || l.includes('example') || l.includes('format')) return 0;
    if (l.endsWith('.md') || l.endsWith('.mdc') || l.endsWith('.txt')) return 1;
    if (l.endsWith('.json') || l.endsWith('.yaml') || l.endsWith('.yml')) return 2;
    return 3;
  };

  const prioritized = [...others]
    .filter((f) => scorePath(f.path) < 95)
    .sort((a, b) => scorePath(a.path) - scorePath(b.path) || a.path.localeCompare(b.path));

  let used = 0;
  let truncated = false;
  const includedFiles: string[] = [];
  const chunks: string[] = [];

  if (entry) {
    const cleanEntry = entry.content.trim();
    const slice = cleanEntry.length > maxChars ? cleanEntry.slice(0, maxChars) : cleanEntry;
    if (slice.length < cleanEntry.length) truncated = true;
    chunks.push(`## 【核心 SKILL 主规范：${entry.path}】\n${slice}`);
    includedFiles.push(entry.path);
    used += slice.length;
  }

  for (const f of prioritized) {
    if (used >= maxChars) {
      truncated = true;
      break;
    }
    const remain = maxChars - used;
    if (remain < 100) {
      truncated = true;
      break;
    }
    const cleanBody = f.content.trim();
    const slice = cleanBody.length > remain ? cleanBody.slice(0, remain) : cleanBody;
    if (slice.length < cleanBody.length) truncated = true;
    chunks.push(`## 【SKILL 附属资料：${f.path}】\n${slice}`);
    includedFiles.push(f.path);
    used += slice.length;
  }

  return {
    bundle: chunks.join('\n\n---\n\n'),
    entryPath: entry?.path || '',
    includedFiles,
    totalChars: used,
    truncated,
  };
}

export function buildSkillPromptBundle(skill: SkillPackage, maxChars = 120000): string {
  return buildSkillPromptBundleInfo(skill, maxChars).bundle;
}

export function bumpPatchVersion(version: string): string {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!m) return version.trim() || '1.0.1';
  return `${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
}
