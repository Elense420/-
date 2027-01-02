import React, { useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Download,
  FilePlus2,
  FolderPlus,
  ImagePlus,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ApiProviderConfig,
  AspectRatio,
  DramaType,
  Episode,
  MemoryTier,
  Project,
  ProjectArc,
  ProjectStyle,
  SkillPackage,
} from '../types/studio';
import {
  ensureProjectArcs,
  exportArcBundle,
  exportEpisodeFile,
  exportProjectAllBundle,
  exportProjectsJsonBundle,
} from '../lib/arcHelpers';
import {
  readUploadedScriptFile,
  splitScriptLocally,
} from '../lib/scriptParser';
import { ProjectMemoryPanel } from './ProjectMemoryPanel';
import { COVER_3D, COVER_LIVE, compressCoverImage } from './ProjectsView';
import { ConfirmModal } from './ConfirmModal';
import { GlobalSearchReplacePanel } from './GlobalSearchReplacePanel';

interface ProjectOverviewViewProps {
  project: Project;
  skills: SkillPackage[];
  apiProviders: ApiProviderConfig[];
  onBackToLibrary: () => void;
  onEnterWorkspace: (episodeId?: string) => void;
  onUpdateProject: (updated: Project) => void;
  onNotify: (message: string, tone?: 'ok' | 'warn' | 'error') => void;
}

type OverviewTab = 'arcs' | 'search' | 'info' | 'memory' | 'export';

const EP_PAGE_SIZE = 30;

export function ProjectOverviewView({
  project,
  skills,
  apiProviders,
  onBackToLibrary,
  onEnterWorkspace,
  onUpdateProject,
  onNotify,
}: ProjectOverviewViewProps) {
  const normalized = useMemo(() => ensureProjectArcs(project), [project]);
  const { arcs, episodes } = normalized;

  const [tab, setTab] = useState<OverviewTab>('arcs');
  const [expandedArcIds, setExpandedArcIds] = useState<Record<string, boolean>>(() => {
    const firstActive = arcs.find((a) => !a.archived) || arcs[0];
    return firstActive ? { [firstActive.id]: true } : {};
  });
  const [showArchived, setShowArchived] = useState(false);
  const [arcVisibleCounts, setArcVisibleCounts] = useState<Record<string, number>>({});
  const [summarizingArcId, setSummarizingArcId] = useState<string | null>(null);
  const [exportingKey, setExportingKey] = useState<string | null>(null);
  const [deleteEpTarget, setDeleteEpTarget] = useState<Episode | null>(null);
  const [deleteArcTarget, setDeleteArcTarget] = useState<ProjectArc | null>(null);

  // Basic Info Form
  const [infoName, setInfoName] = useState(project.name);
  const [infoDesc, setInfoDesc] = useState(project.description);
  const [infoStyle, setInfoStyle] = useState<ProjectStyle>(project.style);
  const [infoRatio, setInfoRatio] = useState<AspectRatio>(project.aspectRatio);
  const [infoOutline, setInfoOutline] = useState(project.outline);
  const [infoBios, setInfoBios] = useState(project.charactersBio);
  const coverInputRef = useRef<HTMLInputElement | null>(null);

  // Incremental Append Import Modal
  const [showAppend, setShowAppend] = useState(false);
  const [appendText, setAppendText] = useState('');
  const [appendTargetArcId, setAppendTargetArcId] = useState<string>('new');
  const [appendNewArcTitle, setAppendNewArcTitle] = useState('');
  const [appendAutoOffset, setAppendAutoOffset] = useState(true);
  const [appendUseAi, setAppendUseAi] = useState(false);
  const [appendAnchorTier, setAppendAnchorTier] = useState<MemoryTier>('arc');
  const [appendLoading, setAppendLoading] = useState(false);
  const [readingAppendFile, setReadingAppendFile] = useState(false);
  const appendFileRef = useRef<HTMLInputElement | null>(null);

  const defaultProvider = useMemo(
    () => apiProviders.find((p) => p.isDefault) || apiProviders[0],
    [apiProviders]
  );

  const completedTotal = useMemo(
    () => episodes.filter((e) => e.storyboard.trim().length > 0).length,
    [episodes]
  );
  const coreAnchorCount = useMemo(
    () =>
      project.memory.characters.filter((c) => (c.tier || 'core') === 'core').length +
      project.memory.scenes.filter((s) => (s.tier || 'core') === 'core').length,
    [project.memory]
  );
  const activeArcs = useMemo(() => arcs.filter((a) => !a.archived), [arcs]);
  const archivedArcs = useMemo(() => arcs.filter((a) => a.archived), [arcs]);

  const coverSrc =
    project.coverImage || (project.style === '3D漫' ? COVER_3D : COVER_LIVE);

  const toggleArc = (arcId: string) => {
    setExpandedArcIds((prev) => ({ ...prev, [arcId]: !prev[arcId] }));
  };

  const commitArcsAndEpisodes = (nextArcs: ProjectArc[], nextEpisodes: Episode[]) => {
    onUpdateProject({
      ...project,
      arcs: nextArcs,
      episodes: nextEpisodes,
      updatedAt: Date.now(),
    });
  };

  const handleUpdateArc = (arcId: string, patch: Partial<ProjectArc>) => {
    const nextArcs = arcs.map((a) =>
      a.id === arcId ? { ...a, ...patch, updatedAt: Date.now() } : a
    );
    commitArcsAndEpisodes(nextArcs, episodes);
  };

  const handleCreateArc = () => {
    const nextOrder = arcs.reduce((m, a) => Math.max(m, a.order), 0) + 1;
    const maxEp = episodes.reduce((m, e) => Math.max(m, e.episodeNumber), 0);
    const newArc: ProjectArc = {
      id: `arc-${nextOrder}-${Date.now()}`,
      order: nextOrder,
      title: `第 ${nextOrder} 卡`,
      startEp: maxEp + 1,
      endEp: maxEp + 10,
      summary: '',
      archived: false,
      updatedAt: Date.now(),
    };
    commitArcsAndEpisodes([...arcs, newArc], episodes);
    setExpandedArcIds((prev) => ({ ...prev, [newArc.id]: true }));
    onNotify(`已新建分卡「${newArc.title}」`, 'ok');
  };

  const handleCreateEpisodeInArc = (arcId: string) => {
    const maxEp = episodes.reduce((m, e) => Math.max(m, e.episodeNumber), 0);
    const nextNum = maxEp + 1;
    const now = Date.now();
    const newEp: Episode = {
      id: `ep-${nextNum}-${now}`,
      episodeNumber: nextNum,
      title: `新分集 ${nextNum}`,
      arcId,
      dramaType: '文戏',
      secondaryTags: [],
      summary: '',
      characters: [],
      scenes: [],
      rawText: '',
      status: 'pending',
      generationParams: {
        skillId: skills[0]?.id || '',
        providerId: defaultProvider?.id || '',
        model: defaultProvider?.model || 'gemini-3.5-flash-lite',
        pacing: '标准叙事',
        minDurationSec: 90,
        dramaType: '文戏',
        extraTags: [],
        customInstructions: '',
        checkPrevEpisode: true,
        confirmedForEpisode: false,
      },
      storyboard: '',
      revisions: [],
      estimatedDurationSec: 0,
      shotCount: 0,
      updatedAt: now,
    };
    const nextEpisodes = [...episodes, newEp].sort(
      (a, b) => a.episodeNumber - b.episodeNumber
    );
    const nextArcs = arcs.map((a) => {
      if (a.id !== arcId) return a;
      const members = nextEpisodes.filter((e) => e.arcId === arcId);
      return {
        ...a,
        startEp: Math.min(...members.map((m) => m.episodeNumber)),
        endEp: Math.max(...members.map((m) => m.episodeNumber)),
        archived: false,
        updatedAt: now,
      };
    });
    commitArcsAndEpisodes(nextArcs, nextEpisodes);
    setExpandedArcIds((prev) => ({ ...prev, [arcId]: true }));
    onNotify(`已在当前分卡新建第 ${nextNum} 集`, 'ok');
  };

  const handleConfirmDeleteEpisode = () => {
    if (!deleteEpTarget) return;
    const targetId = deleteEpTarget.id;
    const targetNum = deleteEpTarget.episodeNumber;
    const remaining = episodes.filter((e) => e.id !== targetId);
    const nextArcs = arcs.map((a) => {
      const members = remaining.filter((e) => e.arcId === a.id);
      if (members.length === 0) return a;
      return {
        ...a,
        startEp: Math.min(...members.map((m) => m.episodeNumber)),
        endEp: Math.max(...members.map((m) => m.episodeNumber)),
        updatedAt: Date.now(),
      };
    });
    onUpdateProject({
      ...project,
      arcs: nextArcs,
      episodes: remaining,
      memory: {
        ...project.memory,
        continuityNotes: project.memory.continuityNotes.filter(
          (n) => n.episodeId !== targetId
        ),
      },
      updatedAt: Date.now(),
    });
    setDeleteEpTarget(null);
    onNotify(`已删除第 ${targetNum} 集`, 'ok');
  };

  const handleMoveEpisodeToArc = (episodeId: string, targetArcId: string) => {
    const ep = episodes.find((e) => e.id === episodeId);
    const targetArc = arcs.find((a) => a.id === targetArcId);
    if (!ep || !targetArc || ep.arcId === targetArcId) return;
    const now = Date.now();
    const nextEpisodes = episodes.map((item) =>
      item.id === episodeId ? { ...item, arcId: targetArcId, updatedAt: now } : item
    );
    const nextArcs = arcs.map((a) => {
      const members = nextEpisodes.filter((e) => e.arcId === a.id);
      if (members.length === 0) return a;
      return {
        ...a,
        startEp: Math.min(...members.map((m) => m.episodeNumber)),
        endEp: Math.max(...members.map((m) => m.episodeNumber)),
        updatedAt: now,
      };
    });
    commitArcsAndEpisodes(nextArcs, nextEpisodes);
    setExpandedArcIds((prev) => ({ ...prev, [targetArcId]: true }));
    onNotify(
      `已将第 ${ep.episodeNumber} 集移动至「${targetArc.title}」`,
      'ok'
    );
  };

  const handleRequestDeleteArc = (arc: ProjectArc, memberCount: number) => {
    if (arcs.length <= 1) {
      onNotify('至少需要保留一个分卡', 'warn');
      return;
    }
    if (memberCount > 0) {
      onNotify(`「${arc.title}」内仍有 ${memberCount} 集，请先将分集移动到其他分卡后再删除`, 'warn');
      return;
    }
    setDeleteArcTarget(arc);
  };

  const handleConfirmDeleteArc = () => {
    if (!deleteArcTarget) return;
    const remaining = arcs
      .filter((a) => a.id !== deleteArcTarget.id)
      .map((a, idx) => ({ ...a, order: idx + 1 }));
    commitArcsAndEpisodes(remaining, episodes);
    onNotify(`已删除空分卡「${deleteArcTarget.title}」`, 'ok');
    setDeleteArcTarget(null);
  };

  const handleSummarizeArc = async (arc: ProjectArc) => {
    if (!defaultProvider) {
      onNotify('请先在 API 接口中配置可用模型', 'warn');
      return;
    }
    const members = episodes
      .filter((e) => e.arcId === arc.id)
      .sort((a, b) => a.episodeNumber - b.episodeNumber);
    if (members.length === 0) {
      onNotify('该分卡暂无分集可提炼', 'warn');
      return;
    }

    const digest = members
      .map((ep) => {
        const snippet =
          ep.summary.trim() ||
          ep.storyboard.trim().slice(0, 260) ||
          ep.rawText.trim().slice(0, 260);
        return `第${ep.episodeNumber}集《${ep.title}》（${ep.dramaType}）：${snippet}`;
      })
      .join('\n');

    setSummarizingArcId(arc.id);
    try {
      const resp = await fetch('/api/memory/summarize-arc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: defaultProvider,
          projectName: project.name,
          arcTitle: arc.title,
          episodeRange: `EP${String(arc.startEp).padStart(2, '0')}–EP${String(arc.endEp).padStart(2, '0')}`,
          episodesDigest: digest,
        }),
      });
      const data = (await resp.json()) as { ok?: boolean; summary?: string; error?: string };
      if (!data.ok || !data.summary) {
        onNotify(data.error || '提炼分卷摘要失败，请检查模型连接', 'error');
        return;
      }
      handleUpdateArc(arc.id, { summary: data.summary.trim() });
      onNotify(`已提炼「${arc.title}」分卷剧情摘要`, 'ok');
    } catch {
      onNotify('请求分卷摘要失败，请确认网络或 API 配置', 'error');
    } finally {
      setSummarizingArcId(null);
    }
  };

  const handleSaveBasicInfo = (e: React.FormEvent) => {
    e.preventDefault();
    if (!infoName.trim()) {
      onNotify('项目名称不能为空', 'warn');
      return;
    }
    onUpdateProject({
      ...project,
      name: infoName.trim(),
      description: infoDesc.trim(),
      style: infoStyle,
      aspectRatio: infoRatio,
      outline: infoOutline.trim(),
      charactersBio: infoBios.trim(),
      arcs,
      episodes,
      updatedAt: Date.now(),
    });
    onNotify('已保存项目基础信息', 'ok');
  };

  const handleUploadCover = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const dataUrl = await compressCoverImage(file);
      onUpdateProject({
        ...project,
        coverImage: dataUrl,
        updatedAt: Date.now(),
      });
      onNotify('已更新项目封面图片', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '封面上传失败', 'error');
    }
  };

  const handleReadAppendFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setReadingAppendFile(true);
    try {
      const text = await readUploadedScriptFile(file);
      setAppendText(text);
      onNotify(`已读取 ${file.name}，可预览后确认追加导入`, 'ok');
    } catch {
      onNotify('读取文档失败，请确认为 .txt / .md / .docx 文件', 'error');
    } finally {
      setReadingAppendFile(false);
    }
  };

  const handleOpenAppendModal = () => {
    const nextOrder = arcs.reduce((m, a) => Math.max(m, a.order), 0) + 1;
    setAppendTargetArcId('new');
    setAppendNewArcTitle(`第 ${nextOrder} 卡`);
    setAppendText('');
    setShowAppend(true);
  };

  const handleAppendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!appendText.trim()) {
      onNotify('请粘贴或上传要追加导入的剧本原文', 'warn');
      return;
    }

    setAppendLoading(true);
    try {
      const skillId = skills[0]?.id || '';
      const providerId = defaultProvider?.id || '';
      const model = defaultProvider?.model || 'gemini-3.5-flash-lite';
      const now = Date.now();
      const maxExistingEp = episodes.reduce((m, ep) => Math.max(m, ep.episodeNumber), 0);

      let parsedEpisodes = splitScriptLocally(appendText, skillId, providerId, model);
      let extraChars: Project['memory']['characters'] = [];
      let extraScenes: Project['memory']['scenes'] = [];
      let extraProps: Project['memory']['props'] = [];

      if (appendUseAi && defaultProvider) {
        try {
          const resp = await fetch('/api/script/analyze', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              provider: defaultProvider,
              projectName: project.name,
              style: project.style,
              aspectRatio: project.aspectRatio,
              outline: project.outline,
              characters: project.charactersBio,
              rawScript: appendText.slice(0, 60000),
            }),
          });
          const data = (await resp.json()) as {
            ok?: boolean;
            data?: {
              episodes?: Array<{
                episodeNumber?: number;
                title?: string;
                dramaType?: DramaType;
                secondaryTags?: string[];
                summary?: string;
                characters?: string[];
                scenes?: string[];
                suggestedPacing?: Episode['generationParams']['pacing'];
                suggestedMinDuration?: number;
                rawText?: string;
              }>;
              memoryAnchors?: {
                characters?: Array<{ name: string; appearance: string; temperament?: string }>;
                scenes?: Array<{ name: string; visualStyle: string }>;
                props?: Array<{ name: string; description: string }>;
              };
            };
          };

          if (data.ok && Array.isArray(data.data?.episodes) && data.data.episodes.length > 0) {
            parsedEpisodes = data.data.episodes.map((ep, idx) => {
              const epNum = Number(ep.episodeNumber) || idx + 1;
              return {
                id: `ep-app-${epNum}-${Math.random().toString(36).slice(2, 8)}`,
                episodeNumber: epNum,
                title: ep.title || `第${epNum}集`,
                dramaType: ep.dramaType || '文戏',
                secondaryTags: Array.isArray(ep.secondaryTags) ? ep.secondaryTags : [],
                summary: ep.summary || '',
                characters: Array.isArray(ep.characters) ? ep.characters : [],
                scenes: Array.isArray(ep.scenes) ? ep.scenes : [],
                rawText: ep.rawText || '',
                status: 'pending',
                generationParams: {
                  skillId,
                  providerId,
                  model,
                  pacing: ep.suggestedPacing || '标准叙事',
                  minDurationSec: Number(ep.suggestedMinDuration) || 90,
                  dramaType: ep.dramaType || '文戏',
                  extraTags: [],
                  customInstructions: '',
                  checkPrevEpisode: true,
                  confirmedForEpisode: false,
                },
                storyboard: '',
                revisions: [],
                estimatedDurationSec: 0,
                shotCount: 0,
                updatedAt: now,
              };
            });

            if (data.data.memoryAnchors) {
              const existingCharNames = new Set(
                project.memory.characters.map((c) => c.name.trim())
              );
              const existingSceneNames = new Set(
                project.memory.scenes.map((s) => s.name.trim())
              );
              const existingPropNames = new Set(
                project.memory.props.map((p) => p.name.trim())
              );

              extraChars = (data.data.memoryAnchors.characters || [])
                .filter((c) => c.name && !existingCharNames.has(c.name.trim()))
                .map((c) => ({
                  id: `char-${Math.random().toString(36).slice(2, 8)}`,
                  name: c.name,
                  appearance: c.appearance,
                  temperament: c.temperament || '',
                  locked: true,
                  tier: appendAnchorTier,
                }));

              extraScenes = (data.data.memoryAnchors.scenes || [])
                .filter((s) => s.name && !existingSceneNames.has(s.name.trim()))
                .map((s) => ({
                  id: `scene-${Math.random().toString(36).slice(2, 8)}`,
                  name: s.name,
                  visualStyle: s.visualStyle,
                  locked: true,
                  tier: appendAnchorTier,
                }));

              extraProps = (data.data.memoryAnchors.props || [])
                .filter((pr) => pr.name && !existingPropNames.has(pr.name.trim()))
                .map((pr) => ({
                  id: `prop-${Math.random().toString(36).slice(2, 8)}`,
                  name: pr.name,
                  description: pr.description,
                  status: '追踪中',
                  tier: appendAnchorTier,
                }));
            }
          } else {
            onNotify('AI 拆集未返回结果，已自动回退为本地规则增量拆集', 'warn');
          }
        } catch {
          onNotify('AI 拆集请求失败，已自动回退为本地规则增量拆集', 'warn');
        }
      }

      if (parsedEpisodes.length === 0) {
        onNotify('未识别到可拆分的集数内容，请确认剧本包含“第X集”标记', 'warn');
        return;
      }

      // Compute clean episode numbering without colliding with existing episodes
      const firstParsedNum = Math.min(...parsedEpisodes.map((ep) => ep.episodeNumber));
      const needsOffset =
        appendAutoOffset && maxExistingEp > 0 && firstParsedNum <= maxExistingEp;

      const offsetEpisodesBase = parsedEpisodes.map((ep, idx) => {
        const nextNum = needsOffset ? maxExistingEp + idx + 1 : ep.episodeNumber;
        return {
          ...ep,
          id: `ep-${nextNum}-${now}-${idx}`,
          episodeNumber: nextNum,
          updatedAt: now,
        };
      });

      let targetArcId = appendTargetArcId;
      let nextArcs = [...arcs];

      if (appendTargetArcId === 'new') {
        const nextOrder = arcs.reduce((m, a) => Math.max(m, a.order), 0) + 1;
        targetArcId = `arc-${nextOrder}-${now}`;
        nextArcs.push({
          id: targetArcId,
          order: nextOrder,
          title: appendNewArcTitle.trim() || `第 ${nextOrder} 卡`,
          startEp: Math.min(...offsetEpisodesBase.map((e) => e.episodeNumber)),
          endEp: Math.max(...offsetEpisodesBase.map((e) => e.episodeNumber)),
          summary: '',
          archived: false,
          updatedAt: now,
        });
      }

      const finalNewEpisodes = offsetEpisodesBase.map((ep) => ({
        ...ep,
        arcId: targetArcId,
      }));

      // Attach arcId to newly extracted arc-scoped memory anchors
      const stampAnchorArc = <T extends { tier?: MemoryTier; arcId?: string }>(items: T[]) =>
        items.map((item) =>
          item.tier === 'arc' ? { ...item, arcId: targetArcId } : item
        );

      const nextEpisodes = [...episodes, ...finalNewEpisodes].sort(
        (a, b) => a.episodeNumber - b.episodeNumber
      );

      // Refresh target arc range
      nextArcs = nextArcs.map((arc) => {
        if (arc.id !== targetArcId) return arc;
        const members = nextEpisodes.filter((e) => e.arcId === arc.id);
        return {
          ...arc,
          startEp: Math.min(...members.map((m) => m.episodeNumber)),
          endEp: Math.max(...members.map((m) => m.episodeNumber)),
          archived: false,
          updatedAt: now,
        };
      });

      onUpdateProject({
        ...project,
        arcs: nextArcs,
        episodes: nextEpisodes,
        memory: {
          ...project.memory,
          characters: [...project.memory.characters, ...stampAnchorArc(extraChars)],
          scenes: [...project.memory.scenes, ...stampAnchorArc(extraScenes)],
          props: [...project.memory.props, ...stampAnchorArc(extraProps)],
        },
        updatedAt: now,
      });

      setExpandedArcIds((prev) => ({ ...prev, [targetArcId]: true }));
      setShowAppend(false);
      setAppendText('');
      const newAnchorCount = extraChars.length + extraScenes.length + extraProps.length;
      onNotify(
        `已增量追加 ${finalNewEpisodes.length} 集${newAnchorCount > 0 ? `，并补充 ${newAnchorCount} 项新记忆锚点` : ''}（原有分镜与记忆完整保留）`,
        'ok'
      );
    } finally {
      setAppendLoading(false);
    }
  };

  const handleRunExport = async (key: string, fn: () => Promise<void> | void) => {
    setExportingKey(key);
    try {
      await fn();
    } catch {
      onNotify('导出失败，请稍后重试', 'error');
    } finally {
      setExportingKey(null);
    }
  };

  const renderArcCard = (arc: ProjectArc) => {
    const members = episodes
      .filter((e) => e.arcId === arc.id)
      .sort((a, b) => a.episodeNumber - b.episodeNumber);
    const doneCount = members.filter((e) => e.storyboard.trim().length > 0).length;
    const pct = members.length > 0 ? Math.round((doneCount / members.length) * 100) : 0;
    const isExpanded = Boolean(expandedArcIds[arc.id]);
    const visibleLimit = arcVisibleCounts[arc.id] || EP_PAGE_SIZE;
    const visibleMembers = isExpanded ? members.slice(0, visibleLimit) : [];
    const remaining = members.length - visibleMembers.length;

    return (
      <section
        key={arc.id}
        className="overflow-hidden rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111216]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <button
              type="button"
              onClick={() => toggleArc(arc.id)}
              className="rounded-md p-1 text-zinc-500 hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors shrink-0"
              title={isExpanded ? '折叠本卡' : '展开本卡'}
            >
              {isExpanded ? (
                <ChevronDown className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
            </button>
            <span className="font-mono text-[11px] font-semibold text-[#9A6F1E] dark:text-[#D4A853] tabular-nums shrink-0">
              {members.length > 0
                ? `EP${String(arc.startEp).padStart(2, '0')}–${String(arc.endEp).padStart(2, '0')}`
                : '空分卡'}
            </span>
            <input
              type="text"
              value={arc.title}
              onChange={(e) => handleUpdateArc(arc.id, { title: e.target.value })}
              className="min-w-[100px] max-w-[240px] rounded bg-transparent px-1.5 py-0.5 text-sm font-semibold text-[#141413] dark:text-[#F4F4F5] hover:bg-black/[0.03] dark:hover:bg-white/[0.04] focus:bg-[#F6F5F1] dark:focus:bg-[#0B0C0E] focus:outline-none"
            />
            <span className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums whitespace-nowrap shrink-0">
              {doneCount}/{members.length} 集 ({pct}%)
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => handleCreateEpisodeInArc(arc.id)}
              className="inline-flex items-center gap-1 rounded-md border border-black/[0.09] dark:border-white/[0.1] px-2.5 py-1 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
              title="在此分卡下新建一集"
            >
              <Plus className="h-3 w-3" />
              新建一集
            </button>
            <button
              type="button"
              disabled={summarizingArcId === arc.id}
              onClick={() => handleSummarizeArc(arc)}
              className="inline-flex items-center gap-1 rounded-md border border-black/[0.09] dark:border-white/[0.1] px-2.5 py-1 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              title="使用默认模型提炼本卡剧情摘要（用于第 2 层记忆）"
            >
              {summarizingArcId === arc.id ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Sparkles className="h-3 w-3 text-[#B5852A] dark:text-[#D4A853]" />
              )}
              提炼摘要
            </button>

            <div className="flex items-center rounded-md border border-black/[0.09] dark:border-white/[0.1] overflow-hidden">
              {(['md', 'txt', 'zip'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  disabled={exportingKey === `${arc.id}-${fmt}`}
                  onClick={() =>
                    handleRunExport(`${arc.id}-${fmt}`, async () => {
                      await exportArcBundle(project, arc, members, fmt);
                      onNotify(`已导出「${arc.title}」.${fmt}`, 'ok');
                    })
                  }
                  className="px-2 py-1 font-mono text-[11px] uppercase text-zinc-600 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] border-r last:border-r-0 border-black/[0.08] dark:border-white/[0.08] transition-colors whitespace-nowrap shrink-0"
                  title={`导出本卡为 .${fmt}`}
                >
                  {fmt}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => {
                handleUpdateArc(arc.id, { archived: !arc.archived });
                if (!arc.archived) {
                  setExpandedArcIds((prev) => ({ ...prev, [arc.id]: false }));
                  onNotify(`已归档「${arc.title}」，默认折叠以减少界面负载`, 'ok');
                } else {
                  onNotify(`已取消归档「${arc.title}」`, 'ok');
                }
              }}
              className="rounded-md p-1.5 text-zinc-500 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] hover:text-[#141413] dark:hover:text-zinc-100 transition-colors"
              title={arc.archived ? '取消归档' : '归档本卡'}
            >
              {arc.archived ? (
                <ArchiveRestore className="h-3.5 w-3.5" />
              ) : (
                <Archive className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => handleRequestDeleteArc(arc, members.length)}
              className={`rounded-md p-1.5 transition-colors ${
                members.length === 0 && arcs.length > 1
                  ? 'text-zinc-400 hover:bg-red-500/10 hover:text-red-500'
                  : 'text-zinc-300 dark:text-zinc-600 hover:text-zinc-500'
              }`}
              title={members.length === 0 ? '删除空分卡' : '需先移出分集方可删除'}
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Thin progress line */}
        <div className="h-[2px] w-full bg-black/[0.05] dark:bg-white/[0.06]">
          <div
            className="h-full bg-[#B5852A] dark:bg-[#D4A853] transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>

        {/* Lazy-mounted body only when expanded */}
        {isExpanded && (
          <div className="border-t border-black/[0.06] dark:border-white/[0.06] bg-[#FAF9F6] dark:bg-[#0D0E11] p-4 space-y-4">
            <div>
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-medium text-zinc-600 dark:text-zinc-400">
                  分卷剧情摘要（第 2 层记忆 · 自动注入后续分卡创作上下文）
                </label>
                <span className="text-[11px] text-zinc-400 tabular-nums">
                  {arc.summary.length} 字
                </span>
              </div>
              <textarea
                rows={2}
                value={arc.summary}
                onChange={(e) => handleUpdateArc(arc.id, { summary: e.target.value })}
                placeholder="记录本卡主线转折、战力/关系变化与留给下一卡的核心伏笔（可点击上方「提炼摘要」自动生成）…"
                className="mt-1.5 w-full rounded-lg border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#0B0C0E] px-3 py-2 text-xs leading-relaxed text-[#141413] dark:text-zinc-200 focus:border-[#D4A853] focus:outline-none"
              />
            </div>

            {members.length === 0 ? (
              <div className="rounded-lg border border-dashed border-black/[0.1] dark:border-white/[0.1] py-6 text-center text-xs text-zinc-500">
                本卡暂无分集，请点击「增量追加导入」将剧本放入本卡
              </div>
            ) : (
              <div className="divide-y divide-black/[0.06] dark:divide-white/[0.06] overflow-hidden rounded-lg border border-black/[0.07] dark:border-white/[0.07] bg-white dark:bg-[#111216]">
                {visibleMembers.map((ep) => {
                  const hasBoard = ep.storyboard.trim().length > 0;
                  return (
                    <div
                      key={ep.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <span className="font-mono text-xs font-semibold text-[#9A6F1E] dark:text-[#D4A853] tabular-nums shrink-0">
                          EP{String(ep.episodeNumber).padStart(2, '0')}
                        </span>
                        <span className="truncate text-xs font-medium text-[#141413] dark:text-[#F4F4F5]">
                          {ep.title}
                        </span>
                        <span className="text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0">
                          {ep.dramaType}
                        </span>
                        <span
                          className={`text-[11px] tabular-nums shrink-0 ${
                            hasBoard
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-zinc-400 dark:text-zinc-500'
                          }`}
                        >
                          {hasBoard ? '已完成' : '待创作'}
                        </span>
                        {ep.shotCount > 0 && (
                          <span className="hidden sm:inline font-mono text-[11px] text-zinc-400 tabular-nums shrink-0">
                            {ep.shotCount} 镜 · {ep.estimatedDurationSec}s
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {arcs.length > 1 && (
                          <select
                            value={ep.arcId || arc.id}
                            onChange={(e) => handleMoveEpisodeToArc(ep.id, e.target.value)}
                            className="max-w-[110px] rounded border border-black/[0.08] dark:border-white/[0.09] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-1.5 py-1 text-[10px] text-zinc-600 dark:text-zinc-300 focus:border-[#D4A853] focus:outline-none"
                            title="移动该集到其他分卡"
                          >
                            {arcs.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.title}
                              </option>
                            ))}
                          </select>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            exportEpisodeFile(project, ep, 'md');
                            onNotify(`已导出 EP${String(ep.episodeNumber).padStart(2, '0')}.md`, 'ok');
                          }}
                          className="rounded border border-black/[0.08] dark:border-white/[0.09] px-1.5 py-1 font-mono text-[10px] uppercase text-zinc-500 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] hover:text-[#141413] dark:hover:text-zinc-100 transition-colors"
                          title="导出本集 .md"
                        >
                          MD
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            exportEpisodeFile(project, ep, 'txt');
                            onNotify(`已导出 EP${String(ep.episodeNumber).padStart(2, '0')}.txt`, 'ok');
                          }}
                          className="rounded border border-black/[0.08] dark:border-white/[0.09] px-1.5 py-1 font-mono text-[10px] uppercase text-zinc-500 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] hover:text-[#141413] dark:hover:text-zinc-100 transition-colors"
                          title="导出本集 .txt"
                        >
                          TXT
                        </button>
                        <button
                          type="button"
                          onClick={() => onEnterWorkspace(ep.id)}
                          className="inline-flex items-center gap-1 rounded-md bg-[#141413] dark:bg-[#23262E] px-2.5 py-1 text-[11px] font-medium text-white hover:opacity-90 dark:hover:bg-[#31394A] transition-colors whitespace-nowrap shrink-0"
                        >
                          <Play className="h-3 w-3" />
                          进入创作
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteEpTarget(ep)}
                          className="rounded-md p-1.5 text-zinc-400 hover:bg-red-500/10 hover:text-red-500 transition-colors"
                          title={`删除第 ${ep.episodeNumber} 集`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {remaining > 0 && (
              <div className="flex justify-center">
                <button
                  type="button"
                  onClick={() =>
                    setArcVisibleCounts((prev) => ({
                      ...prev,
                      [arc.id]: (prev[arc.id] || EP_PAGE_SIZE) + EP_PAGE_SIZE,
                    }))
                  }
                  className="rounded-lg border border-black/[0.1] dark:border-white/[0.1] px-4 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors tabular-nums"
                >
                  显示更多分集（剩余 {remaining} 集）
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    );
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-6xl px-6 py-6 space-y-6">
        {/* Hero Overview Banner */}
        <section className="relative overflow-hidden rounded-2xl border border-black/[0.08] dark:border-white/[0.08] bg-[#101114] min-h-[196px] flex items-end">
          <img
            src={coverSrc}
            alt={project.name}
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full object-cover object-center opacity-70"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0B0C0E]/95 via-[#0B0C0E]/55 to-[#0B0C0E]/20" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0B0C0E]/85 via-[#0B0C0E]/35 to-transparent" />

          <button
            type="button"
            onClick={onBackToLibrary}
            className="absolute left-5 top-4 z-10 inline-flex items-center gap-1.5 rounded-md bg-black/45 px-2.5 py-1.5 text-xs font-medium text-zinc-200 backdrop-blur-sm hover:bg-black/70 transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回项目库
          </button>

          <div className="relative z-10 flex w-full flex-wrap items-end justify-between gap-6 p-6 md:p-7">
            <div className="max-w-2xl">
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300 tabular-nums">
                <span>{project.style}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{project.aspectRatio}</span>
                <span aria-hidden="true">·</span>
                <span>共 {arcs.length} 卡</span>
                <span aria-hidden="true">·</span>
                <span>已完成 {completedTotal}/{episodes.length} 集</span>
                <span aria-hidden="true">·</span>
                <span>常驻核心锚点 {coreAnchorCount} 项</span>
              </div>
              <h1 className="mt-1.5 font-display text-2xl md:text-3xl font-semibold tracking-wide text-white leading-tight">
                {project.name}
              </h1>
              {project.description && (
                <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-zinc-300">
                  {project.description}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  exportProjectsJsonBundle([project]);
                  onNotify(`已导出「${project.name}」项目 JSON`, 'ok');
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-white/10 px-3.5 py-2 text-xs font-medium text-white backdrop-blur-sm hover:bg-white/20 transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                导出项目 JSON
              </button>
              <button
                type="button"
                onClick={() => onEnterWorkspace(episodes[0]?.id)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#D4A853] px-5 py-2 text-xs font-semibold text-[#0B0C0E] hover:bg-[#E0B96B] transition-colors whitespace-nowrap shrink-0"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                进入分镜工作台
              </button>
            </div>
          </div>
        </section>

        {/* Sub-navigation Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-black/[0.08] dark:border-white/[0.08] pb-3">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-black/[0.04] dark:bg-white/[0.05] p-1">
            {[
              { id: 'arcs' as const, label: `分卡 / 集数（${episodes.length}）` },
              { id: 'search' as const, label: '搜索替换' },
              { id: 'info' as const, label: '基础信息' },
              { id: 'memory' as const, label: '分层记忆' },
              { id: 'export' as const, label: '导出归档' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  tab === t.id
                    ? 'bg-white dark:bg-[#23262E] text-[#141413] dark:text-white shadow-sm'
                    : 'text-zinc-500 dark:text-zinc-400 hover:text-[#141413] dark:hover:text-zinc-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === 'arcs' && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const allOpen = activeArcs.every((a) => expandedArcIds[a.id]);
                  const next: Record<string, boolean> = {};
                  if (!allOpen) {
                    activeArcs.forEach((a) => {
                      next[a.id] = true;
                    });
                  }
                  setExpandedArcIds(next);
                }}
                className="rounded-md border border-black/[0.09] dark:border-white/[0.1] px-2.5 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
              >
                {activeArcs.length > 0 && activeArcs.every((a) => expandedArcIds[a.id])
                  ? '全部收起'
                  : '展开活跃卡'}
              </button>
              <button
                type="button"
                onClick={handleCreateArc}
                className="inline-flex items-center gap-1.5 rounded-md border border-black/[0.09] dark:border-white/[0.1] px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                新建分卡
              </button>
              <button
                type="button"
                onClick={handleOpenAppendModal}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#141413] dark:bg-[#F4F4F5] px-3.5 py-1.5 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
              >
                <FilePlus2 className="h-3.5 w-3.5" />
                增量追加导入
              </button>
            </div>
          )}
        </div>

        {/* Tab: Arcs / Episodes */}
        {tab === 'arcs' && (
          <div className="space-y-4">
            {activeArcs.map(renderArcCard)}

            {archivedArcs.length > 0 && (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setShowArchived((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-[#141413] dark:hover:text-zinc-100 transition-colors tabular-nums"
                >
                  {showArchived ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  已归档分卡（{archivedArcs.length} 个，默认折叠以保持流畅）
                </button>
                {showArchived && (
                  <div className="mt-3 space-y-3 opacity-90">
                    {archivedArcs.map(renderArcCard)}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Tab: Cross-episode Global Search & Replace */}
        {tab === 'search' && (
          <GlobalSearchReplacePanel
            project={project}
            onUpdateProject={onUpdateProject}
            onJumpToEpisode={(epId) => onEnterWorkspace(epId)}
            onNotify={onNotify}
          />
        )}

        {/* Tab: Basic Info */}
        {tab === 'info' && (
          <form
            onSubmit={handleSaveBasicInfo}
            className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111216] p-6 space-y-5"
          >
            <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
              <div className="md:col-span-4 space-y-2.5">
                <div className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  项目封面图片
                </div>
                <div className="relative aspect-[16/9] overflow-hidden rounded-lg border border-black/[0.08] dark:border-white/[0.08] bg-[#121418]">
                  <img
                    src={coverSrc}
                    alt={project.name}
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => coverInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-black/[0.1] dark:border-white/[0.1] px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
                  >
                    <ImagePlus className="h-3.5 w-3.5" />
                    上传自定义封面
                  </button>
                  {project.coverImage && (
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateProject({
                          ...project,
                          coverImage: undefined,
                          updatedAt: Date.now(),
                        });
                        onNotify('已恢复默认封面', 'ok');
                      }}
                      className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs text-zinc-500 hover:text-[#141413] dark:hover:text-zinc-200 transition-colors"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      恢复默认
                    </button>
                  )}
                </div>
                <input
                  ref={coverInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleUploadCover}
                />
              </div>

              <div className="md:col-span-8 space-y-4">
                <div>
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    项目名称
                  </label>
                  <input
                    type="text"
                    required
                    value={infoName}
                    onChange={(e) => setInfoName(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 text-sm text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    一句话简介
                  </label>
                  <input
                    type="text"
                    value={infoDesc}
                    onChange={(e) => setInfoDesc(e.target.value)}
                    placeholder="用于项目卡片展示与内部统筹…"
                    className="mt-1.5 w-full rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 text-xs text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
                  />
                </div>
                <div className="flex flex-wrap gap-6">
                  <div>
                    <div className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      美术风格
                    </div>
                    <div className="mt-1.5 flex items-center gap-1 rounded-lg bg-black/[0.04] dark:bg-white/[0.05] p-1">
                      {(['3D漫', '仿真人'] as const).map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setInfoStyle(s)}
                          className={`rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            infoStyle === s
                              ? 'bg-white dark:bg-[#23262E] text-[#141413] dark:text-white shadow-sm'
                              : 'text-zinc-500 dark:text-zinc-400'
                          }`}
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      画幅比例
                    </div>
                    <div className="mt-1.5 flex items-center gap-1 rounded-lg bg-black/[0.04] dark:bg-white/[0.05] p-1">
                      {(['9:16', '16:9'] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setInfoRatio(r)}
                          className={`rounded-md px-3 py-1 font-mono text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                            infoRatio === r
                              ? 'bg-white dark:bg-[#23262E] text-[#141413] dark:text-white shadow-sm'
                              : 'text-zinc-500 dark:text-zinc-400'
                          }`}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 border-t border-black/[0.06] dark:border-white/[0.06] pt-5">
              <div>
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  剧本大纲
                </label>
                <textarea
                  rows={8}
                  value={infoOutline}
                  onChange={(e) => setInfoOutline(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 text-xs leading-relaxed text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                  人物小传
                </label>
                <textarea
                  rows={8}
                  value={infoBios}
                  onChange={(e) => setInfoBios(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 text-xs leading-relaxed text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex justify-end border-t border-black/[0.06] dark:border-white/[0.06] pt-4">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#141413] dark:bg-[#F4F4F5] px-5 py-2 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
              >
                <Save className="h-3.5 w-3.5" />
                保存基础信息
              </button>
            </div>
          </form>
        )}

        {/* Tab: Tiered Memory */}
        {tab === 'memory' && (
          <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111216]">
            <ProjectMemoryPanel
              memory={project.memory}
              arcs={arcs}
              onChange={(nextMem) =>
                onUpdateProject({
                  ...project,
                  memory: nextMem,
                  updatedAt: Date.now(),
                })
              }
            />
          </div>
        )}

        {/* Tab: Export & Archive */}
        {tab === 'export' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111216] p-5 space-y-3">
                <h3 className="text-sm font-semibold text-[#141413] dark:text-[#F4F4F5]">
                  单个项目完整包（JSON）
                </h3>
                <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                  包含项目资料、全部分卡与摘要、所有分集原文、分镜提示词、修订历史与三层记忆锚点，可直接分享或在另一台镜枢中一键导入。
                </p>
                <button
                  type="button"
                  onClick={() => {
                    exportProjectsJsonBundle([project]);
                    onNotify(`已导出「${project.name}」项目 JSON`, 'ok');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#141413] dark:bg-[#F4F4F5] px-4 py-2 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  导出本项目 JSON
                </button>
              </div>

              <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111216] p-5 space-y-3">
                <h3 className="text-sm font-semibold text-[#141413] dark:text-[#F4F4F5]">
                  整剧分镜稿导出（按分卡结构）
                </h3>
                <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                  ZIP 将自动按分卡创建子文件夹并附带每卡摘要与单集文档，适合 80–300 集超长剧交接归档。
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {(['md', 'txt', 'zip'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      disabled={exportingKey === `all-${fmt}`}
                      onClick={() =>
                        handleRunExport(`all-${fmt}`, async () => {
                          await exportProjectAllBundle(project, fmt);
                          onNotify(`已导出整剧 .${fmt}`, 'ok');
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-black/[0.1] dark:border-white/[0.12] px-3.5 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                    >
                      {exportingKey === `all-${fmt}` ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      导出整剧 .{fmt.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111216] overflow-hidden">
              <div className="border-b border-black/[0.06] dark:border-white/[0.06] px-5 py-3 text-sm font-semibold text-[#141413] dark:text-[#F4F4F5]">
                按分卡快速导出
              </div>
              <div className="divide-y divide-black/[0.06] dark:divide-white/[0.06]">
                {arcs.map((arc) => {
                  const members = episodes.filter((e) => e.arcId === arc.id);
                  return (
                    <div
                      key={arc.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
                    >
                      <div className="text-xs text-[#141413] dark:text-zinc-200 tabular-nums">
                        <span className="font-mono font-semibold text-[#9A6F1E] dark:text-[#D4A853] mr-2">
                          EP{String(arc.startEp).padStart(2, '0')}–{String(arc.endEp).padStart(2, '0')}
                        </span>
                        <span className="font-medium">{arc.title}</span>
                        <span className="ml-2 text-zinc-400">
                          {members.length} 集{arc.archived ? ' · 已归档' : ''}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {(['md', 'txt', 'zip'] as const).map((fmt) => (
                          <button
                            key={fmt}
                            type="button"
                            onClick={() =>
                              handleRunExport(`tbl-${arc.id}-${fmt}`, async () => {
                                await exportArcBundle(project, arc, members, fmt);
                                onNotify(`已导出「${arc.title}」.${fmt}`, 'ok');
                              })
                            }
                            className="rounded-md border border-black/[0.09] dark:border-white/[0.1] px-2.5 py-1 font-mono text-[11px] uppercase text-zinc-600 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors"
                          >
                            {fmt}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Incremental Append Import Modal */}
      {showAppend && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={() => !appendLoading && setShowAppend(false)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-black/[0.1] dark:border-white/[0.1] bg-white dark:bg-[#111216] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-black/[0.07] dark:border-white/[0.07] px-6 py-4">
              <div>
                <h2 className="font-display text-lg font-semibold text-[#141413] dark:text-[#F4F4F5]">
                  增量追加导入后续分卡剧本
                </h2>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  推荐每次导入 10–20 集（一卡），原有分集、分镜提示词与记忆库将被完整保留
                </p>
              </div>
              <button
                type="button"
                disabled={appendLoading}
                onClick={() => setShowAppend(false)}
                className="rounded-md p-1.5 text-zinc-400 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleAppendSubmit} className="flex-1 overflow-y-auto p-6 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    放入目标分卡
                  </label>
                  <select
                    value={appendTargetArcId}
                    onChange={(e) => setAppendTargetArcId(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 text-xs text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
                  >
                    <option value="new">自动新建下一分卡</option>
                    {arcs.map((a) => (
                      <option key={a.id} value={a.id}>
                        追加到：{a.title}（EP{a.startEp}–{a.endEp}）
                      </option>
                    ))}
                  </select>
                </div>

                {appendTargetArcId === 'new' && (
                  <div>
                    <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                      新分卡名称
                    </label>
                    <input
                      type="text"
                      value={appendNewArcTitle}
                      onChange={(e) => setAppendNewArcTitle(e.target.value)}
                      placeholder="例如：第 2 卡 · 宗门大比"
                      className="mt-1.5 w-full rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 text-xs text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
                    />
                  </div>
                )}
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    追加剧本原文
                  </label>
                  <button
                    type="button"
                    disabled={readingAppendFile}
                    onClick={() => appendFileRef.current?.click()}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#9A6F1E] dark:text-[#D4A853] hover:underline"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    {readingAppendFile ? '读取中…' : '上传 .txt / .md / .docx'}
                  </button>
                  <input
                    ref={appendFileRef}
                    type="file"
                    accept=".txt,.md,.docx,.doc"
                    className="hidden"
                    onChange={handleReadAppendFile}
                  />
                </div>
                <textarea
                  rows={8}
                  required
                  value={appendText}
                  onChange={(e) => setAppendText(e.target.value)}
                  placeholder={`第11集：标题\n场景：...\n人物：...\n【动作】...\n\n（若新文档从“第1集”重新编号，勾选下方自动顺延集号即可）`}
                  className="w-full rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2.5 font-mono text-xs leading-relaxed text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
                />
              </div>

              <div className="space-y-2.5 rounded-lg border border-black/[0.07] dark:border-white/[0.07] bg-black/[0.02] dark:bg-white/[0.02] px-4 py-3 text-xs text-zinc-700 dark:text-zinc-200">
                <label className="flex cursor-pointer items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={appendAutoOffset}
                    onChange={(e) => setAppendAutoOffset(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#D4A853]"
                  />
                  <span>
                    若导入集号与现有集数重叠，自动从第 {episodes.reduce((m, ep) => Math.max(m, ep.episodeNumber), 0) + 1} 集起顺延编号
                  </span>
                </label>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="flex cursor-pointer items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={appendUseAi}
                      onChange={(e) => setAppendUseAi(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#D4A853]"
                    />
                    <Sparkles className="h-3.5 w-3.5 text-[#D4A853]" />
                    <span>调用默认 AI 深度拆集并增量提取新角色/场景记忆</span>
                  </label>
                  {appendUseAi && (
                    <select
                      value={appendAnchorTier}
                      onChange={(e) => setAppendAnchorTier(e.target.value as MemoryTier)}
                      className="rounded-md border border-black/[0.1] dark:border-white/[0.1] bg-white dark:bg-[#0B0C0E] px-2 py-1 text-[11px]"
                    >
                      <option value="arc">新锚点设为：分卡局部</option>
                      <option value="core">新锚点设为：常驻核心</option>
                    </select>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 border-t border-black/[0.07] dark:border-white/[0.07] pt-4">
                <button
                  type="button"
                  disabled={appendLoading}
                  onClick={() => setShowAppend(false)}
                  className="rounded-lg border border-black/[0.1] dark:border-white/[0.1] px-4 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={appendLoading}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#141413] dark:bg-[#F4F4F5] px-5 py-2 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 disabled:opacity-60"
                >
                  {appendLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {appendLoading ? '正在增量拆解…' : '确认追加导入'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      <ConfirmModal
        open={Boolean(deleteEpTarget)}
        danger
        title={`删除第 ${deleteEpTarget?.episodeNumber || ''} 集「${deleteEpTarget?.title || ''}」？`}
        description="该集的剧本原文、分镜提示词、历史修订与对应衔接记忆将被一并移除，其他分集不受影响。"
        confirmLabel="确认删除"
        onCancel={() => setDeleteEpTarget(null)}
        onConfirm={handleConfirmDeleteEpisode}
      />

      <ConfirmModal
        open={Boolean(deleteArcTarget)}
        danger
        title={`删除空分卡「${deleteArcTarget?.title || ''}」？`}
        description="该分卡内暂无分集，删除后不会影响任何剧本或分镜内容。"
        confirmLabel="确认删除分卡"
        onCancel={() => setDeleteArcTarget(null)}
        onConfirm={handleConfirmDeleteArc}
      />
    </div>
  );
}
