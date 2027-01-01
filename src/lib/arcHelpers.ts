import JSZip from 'jszip';
import {
  Episode,
  Project,
  ProjectArc,
  ProjectExportBundle,
} from '../types/studio';
import { downloadTextFile } from './storage';

const DEFAULT_ARC_SIZE = 10;

function sanitizeFileSegment(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_').trim() || 'untitled';
}

export function ensureProjectArcs(
  project: Project,
  arcSize = DEFAULT_ARC_SIZE
): { arcs: ProjectArc[]; episodes: Episode[] } {
  const sortedEps = [...project.episodes].sort(
    (a, b) => a.episodeNumber - b.episodeNumber
  );

  // If project already has arcs, preserve them and attach any unassigned episodes safely
  if (Array.isArray(project.arcs) && project.arcs.length > 0) {
    const arcs = [...project.arcs]
      .sort((a, b) => a.order - b.order)
      .map((a) => ({ ...a }));
    const arcIds = new Set(arcs.map((a) => a.id));

    const mappedEpisodes = sortedEps.map((ep) => {
      if (ep.arcId && arcIds.has(ep.arcId)) return ep;
      const byRange = arcs.find(
        (a) => ep.episodeNumber >= a.startEp && ep.episodeNumber <= a.endEp
      );
      const fallbackArc = byRange || arcs[arcs.length - 1];
      return { ...ep, arcId: fallbackArc.id };
    });

    // Recompute ranges accurately based on assigned episodes
    const recomputedArcs = arcs.map((arc) => {
      const members = mappedEpisodes.filter((e) => e.arcId === arc.id);
      if (members.length === 0) return arc;
      return {
        ...arc,
        startEp: Math.min(...members.map((m) => m.episodeNumber)),
        endEp: Math.max(...members.map((m) => m.episodeNumber)),
      };
    });

    return { arcs: recomputedArcs, episodes: mappedEpisodes };
  }

  // Initial grouping for legacy projects or brand-new projects (10 eps per card)
  const now = Date.now();
  if (sortedEps.length === 0) {
    const firstArc: ProjectArc = {
      id: `arc-1-${now}`,
      order: 1,
      title: '第 1 卡',
      startEp: 1,
      endEp: 10,
      summary: '',
      archived: false,
      updatedAt: now,
    };
    return { arcs: [firstArc], episodes: [] };
  }

  const bucketMap = new Map<number, Episode[]>();
  for (const ep of sortedEps) {
    const bucketIdx = Math.floor((Math.max(1, ep.episodeNumber) - 1) / arcSize);
    const list = bucketMap.get(bucketIdx) || [];
    list.push(ep);
    bucketMap.set(bucketIdx, list);
  }

  const sortedKeys = Array.from(bucketMap.keys()).sort((a, b) => a - b);
  const arcs: ProjectArc[] = [];
  const episodeToArc = new Map<string, string>();

  sortedKeys.forEach((key, idx) => {
    const members = bucketMap.get(key) || [];
    const startEp = Math.min(...members.map((m) => m.episodeNumber));
    const endEp = Math.max(...members.map((m) => m.episodeNumber));
    const arcId = `arc-${idx + 1}-${now}-${key}`;
    arcs.push({
      id: arcId,
      order: idx + 1,
      title: `第 ${idx + 1} 卡`,
      startEp,
      endEp,
      summary: '',
      archived: false,
      updatedAt: now,
    });
    for (const m of members) {
      episodeToArc.set(m.id, arcId);
    }
  });

  const mappedEpisodes = sortedEps.map((ep) => ({
    ...ep,
    arcId: episodeToArc.get(ep.id) || arcs[0].id,
  }));

  return { arcs, episodes: mappedEpisodes };
}

export function buildTieredMemoryContext(
  project: Project,
  currentEpisode: Episode | null
): string {
  const { arcs } = ensureProjectArcs(project);
  const currentArc = currentEpisode?.arcId
    ? arcs.find((a) => a.id === currentEpisode.arcId) || null
    : null;

  // Tier 1: Core permanent anchors (always injected, keep lean!)
  const coreChars = project.memory.characters
    .filter((c) => c.locked && (c.tier || 'core') === 'core')
    .map(
      (c) =>
        `- ${c.name}：${c.appearance}${c.temperament ? `（气质：${c.temperament}）` : ''}`
    )
    .join('\n');

  const coreScenes = project.memory.scenes
    .filter((s) => s.locked && (s.tier || 'core') === 'core')
    .map((s) => `- ${s.name}：${s.visualStyle}`)
    .join('\n');

  const coreProps = project.memory.props
    .filter((p) => (p.tier || 'core') === 'core')
    .map((p) => `- ${p.name}（${p.status}）：${p.description}`)
    .join('\n');

  // Local arc-scoped anchors (only injected when working in that specific volume)
  const localChars = currentArc
    ? project.memory.characters
        .filter(
          (c) => c.locked && c.tier === 'arc' && c.arcId === currentArc.id
        )
        .map(
          (c) =>
            `- ${c.name}：${c.appearance}${c.temperament ? `（气质：${c.temperament}）` : ''}`
        )
        .join('\n')
    : '';

  const localScenes = currentArc
    ? project.memory.scenes
        .filter(
          (s) => s.locked && s.tier === 'arc' && s.arcId === currentArc.id
        )
        .map((s) => `- ${s.name}：${s.visualStyle}`)
        .join('\n')
    : '';

  const localProps = currentArc
    ? project.memory.props
        .filter((p) => p.tier === 'arc' && p.arcId === currentArc.id)
        .map((p) => `- ${p.name}（${p.status}）：${p.description}`)
        .join('\n')
    : '';

  // Tier 2: Prior Volume / Arc Plot Summaries (compact rolling digest for 80–300 eps!)
  const priorArcs = currentArc
    ? arcs.filter((a) => a.order < currentArc.order && a.summary.trim().length > 0)
    : [];

  const arcSummariesText = priorArcs
    .map((arc, idx) => {
      const isRecent = idx >= priorArcs.length - 2;
      const body = isRecent
        ? arc.summary.trim()
        : arc.summary.trim().length > 110
          ? `${arc.summary.trim().slice(0, 110)}…`
          : arc.summary.trim();
      return `- ${arc.title}（EP${String(arc.startEp).padStart(2, '0')}–EP${String(arc.endEp).padStart(2, '0')}）：${body}`;
    })
    .join('\n');

  // Tier 3: Recent 3 episodes continuity notes
  const recentNotes = [...project.memory.continuityNotes]
    .filter((n) => currentEpisode && n.episodeNumber < currentEpisode.episodeNumber)
    .sort((a, b) => a.episodeNumber - b.episodeNumber)
    .slice(-3)
    .map(
      (n) =>
        `- 第${n.episodeNumber}集《${n.episodeTitle}》结尾：${n.endingAnchor}\n  衔接建议：${n.transitionAdvice}`
    )
    .join('\n');

  return [
    project.memory.globalNotes
      ? `【全局风格备忘】\n${project.memory.globalNotes}`
      : '',
    coreChars ? `【常驻核心 · 角色视觉锚点】\n${coreChars}` : '',
    coreScenes ? `【常驻核心 · 场景光影锚点】\n${coreScenes}` : '',
    coreProps ? `【常驻核心 · 关键道具追踪】\n${coreProps}` : '',
    localChars || localScenes || localProps
      ? `【本卡限定（${currentArc?.title || ''}）局部锚点】\n${[localChars, localScenes, localProps].filter(Boolean).join('\n')}`
      : '',
    arcSummariesText ? `【前序分卷剧情摘要】\n${arcSummariesText}` : '',
    recentNotes ? `【近 3 集衔接记忆】\n${recentNotes}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function exportEpisodeFile(
  project: Project,
  ep: Episode,
  format: 'md' | 'txt'
) {
  const safeProj = sanitizeFileSegment(project.name);
  const epNum = String(ep.episodeNumber).padStart(2, '0');
  const safeTitle = sanitizeFileSegment(ep.title);
  const content = ep.storyboard.trim() || ep.rawText.trim();
  const mime =
    format === 'md'
      ? 'text/markdown;charset=utf-8'
      : 'text/plain;charset=utf-8';
  downloadTextFile(
    `${safeProj}-EP${epNum}-${safeTitle}.${format}`,
    content,
    mime
  );
}

export async function exportArcBundle(
  project: Project,
  arc: ProjectArc,
  episodes: Episode[],
  format: 'md' | 'txt' | 'zip'
) {
  const safeProj = sanitizeFileSegment(project.name);
  const safeArc = sanitizeFileSegment(arc.title);
  const sorted = [...episodes].sort((a, b) => a.episodeNumber - b.episodeNumber);

  if (format === 'zip') {
    const zip = new JSZip();
    const folder = zip.folder(`${String(arc.order).padStart(2, '0')}-${safeArc}`);
    if (arc.summary.trim()) {
      folder?.file(
        '00-本卡剧情摘要.md',
        `# ${project.name} · ${arc.title}（EP${arc.startEp}–EP${arc.endEp}）\n\n${arc.summary.trim()}\n`
      );
    }
    for (const ep of sorted) {
      const epTag = String(ep.episodeNumber).padStart(2, '0');
      const body = ep.storyboard.trim() || '（本集尚未生成分镜提示词）';
      folder?.file(
        `EP${epTag}-${sanitizeFileSegment(ep.title)}.md`,
        `# 第 ${ep.episodeNumber} 集《${ep.title}》\n\n${body}\n`
      );
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    triggerBlobDownload(blob, `${safeProj}-${safeArc}.zip`);
    return;
  }

  const header =
    format === 'md'
      ? `# ${project.name} · ${arc.title}（第${arc.startEp}–${arc.endEp}集）\n\n${arc.summary.trim() ? `> 分卷摘要：${arc.summary.trim()}\n\n` : ''}`
      : `${project.name} · ${arc.title}（第${arc.startEp}–${arc.endEp}集）\n${arc.summary.trim() ? `分卷摘要：${arc.summary.trim()}\n` : ''}${'='.repeat(40)}\n\n`;

  const body = sorted
    .map((ep) => {
      const titleLine =
        format === 'md'
          ? `## 第 ${ep.episodeNumber} 集《${ep.title}》`
          : `【第 ${ep.episodeNumber} 集《${ep.title}》】`;
      const content = ep.storyboard.trim() || '（尚未生成分镜提示词）';
      return `${titleLine}\n\n${content}`;
    })
    .join('\n\n---\n\n');

  downloadTextFile(
    `${safeProj}-${safeArc}.${format}`,
    header + body + '\n',
    format === 'md'
      ? 'text/markdown;charset=utf-8'
      : 'text/plain;charset=utf-8'
  );
}

export async function exportProjectAllBundle(
  project: Project,
  format: 'md' | 'txt' | 'zip'
) {
  const safeProj = sanitizeFileSegment(project.name);
  const { arcs, episodes } = ensureProjectArcs(project);

  if (format === 'zip') {
    const zip = new JSZip();
    const root = zip.folder(safeProj);
    root?.file(
      '00-项目基础资料.md',
      `# ${project.name}\n\n- 美术风格：${project.style}\n- 画幅比例：${project.aspectRatio}\n- 总集数：${episodes.length}\n\n## 剧本大纲\n${project.outline || '未填写'}\n\n## 人物小传\n${project.charactersBio || '未填写'}\n`
    );

    for (const arc of arcs) {
      const arcFolder = root?.folder(
        `${String(arc.order).padStart(2, '0')}-${sanitizeFileSegment(arc.title)}`
      );
      if (arc.summary.trim()) {
        arcFolder?.file('00-本卡摘要.md', `# ${arc.title}\n\n${arc.summary.trim()}\n`);
      }
      const members = episodes
        .filter((e) => e.arcId === arc.id)
        .sort((a, b) => a.episodeNumber - b.episodeNumber);
      for (const ep of members) {
        const epTag = String(ep.episodeNumber).padStart(2, '0');
        arcFolder?.file(
          `EP${epTag}-${sanitizeFileSegment(ep.title)}.md`,
          `# 第 ${ep.episodeNumber} 集《${ep.title}》\n\n${ep.storyboard.trim() || '（尚未生成分镜提示词）'}\n`
        );
      }
    }

    const blob = await zip.generateAsync({ type: 'blob' });
    triggerBlobDownload(blob, `${safeProj}-全剧分镜.zip`);
    return;
  }

  const sections = arcs.map((arc) => {
    const members = episodes
      .filter((e) => e.arcId === arc.id)
      .sort((a, b) => a.episodeNumber - b.episodeNumber);
    const arcTitle =
      format === 'md'
        ? `# ${arc.title}（EP${arc.startEp}–EP${arc.endEp}）`
        : `======== ${arc.title}（EP${arc.startEp}–EP${arc.endEp}） ========`;
    const epBlocks = members
      .map((ep) => {
        const h =
          format === 'md'
            ? `## 第 ${ep.episodeNumber} 集《${ep.title}》`
            : `【第 ${ep.episodeNumber} 集《${ep.title}》】`;
        return `${h}\n\n${ep.storyboard.trim() || '（尚未生成分镜提示词）'}`;
      })
      .join('\n\n---\n\n');
    return `${arcTitle}\n${arc.summary.trim() ? `\n分卷摘要：${arc.summary.trim()}\n` : ''}\n${epBlocks}`;
  });

  const mime =
    format === 'md'
      ? 'text/markdown;charset=utf-8'
      : 'text/plain;charset=utf-8';
  downloadTextFile(
    `${safeProj}-全剧分镜.${format}`,
    sections.join('\n\n\n') + '\n',
    mime
  );
}

export function exportProjectsJsonBundle(projects: Project[]) {
  if (projects.length === 0) return;
  const payload: ProjectExportBundle = {
    schemaVersion: 1,
    bundleType: 'projects-export',
    exportedAt: Date.now(),
    appName: '镜枢 — AI漫剧分镜提示词工作台',
    projects,
  };
  const stamp = new Date().toISOString().slice(0, 10);
  const filename =
    projects.length === 1
      ? `${sanitizeFileSegment(projects[0].name)}-项目导出-${stamp}.json`
      : `镜枢-批量项目导出-${projects.length}个-${stamp}.json`;
  downloadTextFile(
    filename,
    JSON.stringify(payload, null, 2),
    'application/json;charset=utf-8'
  );
}

export function parseImportedProjectsJson(raw: string): Project[] {
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('JSON 内容无效');
  }

  // Case 1: projects-export bundle
  if (Array.isArray(parsed.projects)) {
    return (parsed.projects as Project[]).filter(
      (p) => p && typeof p.name === 'string' && Array.isArray(p.episodes)
    );
  }

  // Case 2: full StudioBackupPayload
  if (
    parsed.data &&
    typeof parsed.data === 'object' &&
    Array.isArray((parsed.data as { projects?: unknown }).projects)
  ) {
    return ((parsed.data as { projects: Project[] }).projects || []).filter(
      (p) => p && typeof p.name === 'string' && Array.isArray(p.episodes)
    );
  }

  // Case 3: single raw Project object
  if (typeof parsed.name === 'string' && Array.isArray(parsed.episodes)) {
    return [parsed as unknown as Project];
  }

  throw new Error('未识别的项目 JSON 格式，请选择由镜枢导出的项目或备份文件');
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
