import { useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Columns2,
  Copy,
  Download,
  Eye,
  History,
  Loader2,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Square,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  ApiProviderConfig,
  DRAMA_TYPES,
  DramaType,
  Episode,
  KnowledgeEntry,
  PACING_LEVELS,
  PacingLevel,
  Project,
  SkillPackage,
} from '../types/studio';
import { buildSkillPromptBundleInfo } from '../lib/skillParser';
import {
  parseStoryboardShots,
  splitScriptLocally,
} from '../lib/scriptParser';
import { downloadTextFile } from '../lib/storage';
import { buildTieredMemoryContext, ensureProjectArcs } from '../lib/arcHelpers';
import { ProjectMemoryPanel } from './ProjectMemoryPanel';
import { KnowledgePickerModal } from './KnowledgePickerModal';
import { ConfirmModal } from './ConfirmModal';
import { EpisodeReviewPanel } from './EpisodeReviewPanel';
import { GlobalSearchReplacePanel } from './GlobalSearchReplacePanel';

interface ProjectWorkspaceProps {
  project: Project;
  skills: SkillPackage[];
  apiProviders: ApiProviderConfig[];
  knowledgeEntries: KnowledgeEntry[];
  initialEpisodeId?: string;
  onBack: () => void;
  onBackToOverview?: () => void;
  onUpdateProject: (updated: Project) => void;
  onNotify: (message: string, tone?: 'ok' | 'warn' | 'error') => void;
}

type SidebarTab = 'episodes' | 'memory' | 'info';
type OutputTab = 'text' | 'raw' | 'review' | 'history' | 'script';
type TextRenderMode = 'segments' | 'rendered' | 'plain';

interface PromptSegment {
  index: number;
  start: number;
  end: number;
  content: string;
  label: string;
}

const SHOT_BOUNDARY_RE =
  /^(?:#{1,4}\s+\S|\[(?:CLIP|SHOT|SCENE|镜号|镜头|片段)[^\]]*\]|(?:镜头|镜号|Shot|SHOT|Clip|CLIP|Scene|SCENE)\s*#?\d+|第\s*[0-9一二三四五六七八九十百]+\s*(?:镜|幕|场)|-{3,}\s*$)/;

function splitPromptSegments(text: string): PromptSegment[] {
  if (!text || !text.trim()) return [];

  const lineOffsets: Array<{ start: number; end: number; text: string }> = [];
  let cursor = 0;
  while (cursor < text.length) {
    const nl = text.indexOf('\n', cursor);
    const end = nl === -1 ? text.length : nl;
    lineOffsets.push({ start: cursor, end, text: text.slice(cursor, end) });
    if (nl === -1) break;
    cursor = nl + 1;
  }

  const makeSegment = (index: number, rawStart: number, rawEnd: number): PromptSegment | null => {
    let s = rawStart;
    let e = rawEnd;
    while (s < e && /\s/.test(text[s])) s++;
    while (e > s && /\s/.test(text[e - 1])) e--;
    if (s >= e) return null;
    const content = text.slice(s, e);
    const firstLine = (content.split('\n').find((l) => l.trim().length > 0) || '')
      .replace(/^#+\s*/, '')
      .trim();
    const label = firstLine.length > 34 ? `${firstLine.slice(0, 34)}…` : firstLine || `段落 ${index + 1}`;
    return { index, start: s, end: e, content, label };
  };

  // Strategy 1: Split on strong shot / clip / heading boundaries
  const boundaryStarts: number[] = [];
  for (let i = 0; i < lineOffsets.length; i++) {
    const line = lineOffsets[i].text.trim();
    if (!line) continue;
    if (SHOT_BOUNDARY_RE.test(line)) {
      if (line.match(/^-{3,}\s*$/)) {
        const nextLine = lineOffsets[i + 1];
        if (nextLine) boundaryStarts.push(nextLine.start);
      } else {
        boundaryStarts.push(lineOffsets[i].start);
      }
    }
  }

  const uniqueStarts = Array.from(new Set(boundaryStarts)).sort((a, b) => a - b);
  if (uniqueStarts.length >= 2) {
    const ranges: Array<[number, number]> = [];
    if (uniqueStarts[0] > 0) {
      ranges.push([0, uniqueStarts[0]]);
    }
    for (let i = 0; i < uniqueStarts.length; i++) {
      const start = uniqueStarts[i];
      const end = i + 1 < uniqueStarts.length ? uniqueStarts[i + 1] : text.length;
      ranges.push([start, end]);
    }
    const segs: PromptSegment[] = [];
    for (const [s, e] of ranges) {
      const seg = makeSegment(segs.length, s, e);
      if (seg) segs.push(seg);
    }
    if (segs.length >= 2) return segs;
  }

  // Strategy 2: Fall back to blank-line separated paragraphs
  const sepRe = /\n[ \t]*\n+/g;
  const segs: PromptSegment[] = [];
  let lastEnd = 0;
  let match: RegExpExecArray | null;
  while ((match = sepRe.exec(text)) !== null) {
    const seg = makeSegment(segs.length, lastEnd, match.index);
    if (seg) segs.push(seg);
    lastEnd = match.index + match[0].length;
  }
  const tail = makeSegment(segs.length, lastEnd, text.length);
  if (tail) segs.push(tail);
  return segs;
}

function buildCarryOverParams(
  source: Episode['generationParams'],
  target: Episode['generationParams']
): Episode['generationParams'] {
  return {
    ...target,
    skillId: source.skillId,
    providerId: source.providerId,
    model: source.model,
    pacing: source.pacing,
    minDurationSec: source.minDurationSec,
    // Keep target episode's own dramaType instead of overwriting it with previous episode's
    dramaType: target.dramaType || source.dramaType,
    checkPrevEpisode: source.checkPrevEpisode,
    temperature: source.temperature,
    maxOutputTokens: source.maxOutputTokens,
    confirmedForEpisode: false,
  };
}

export function ProjectWorkspace({
  project,
  skills,
  apiProviders,
  knowledgeEntries,
  initialEpisodeId,
  onBack,
  onBackToOverview,
  onUpdateProject,
  onNotify,
}: ProjectWorkspaceProps) {
  const normalizedData = useMemo(() => ensureProjectArcs(project), [project]);
  const normalizedArcs = normalizedData.arcs;
  const sortedEpisodes = normalizedData.episodes;

  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('episodes');
  const [selectedEpId, setSelectedEpId] = useState<string>(() => {
    if (initialEpisodeId && project.episodes.some((e) => e.id === initialEpisodeId)) {
      return initialEpisodeId;
    }
    return project.episodes[0]?.id || '';
  });
  const [expandedArcIds, setExpandedArcIds] = useState<Record<string, boolean>>(() => {
    const startEpId =
      initialEpisodeId && normalizedData.episodes.some((e) => e.id === initialEpisodeId)
        ? initialEpisodeId
        : normalizedData.episodes[0]?.id;
    const startEp = normalizedData.episodes.find((e) => e.id === startEpId);
    const arcId = startEp?.arcId || normalizedData.arcs[0]?.id;
    return arcId ? { [arcId]: true } : {};
  });
  const [showArchivedArcs, setShowArchivedArcs] = useState(false);
  const [outputTab, setOutputTab] = useState<OutputTab>('text');
  const [textRenderMode, setTextRenderMode] = useState<TextRenderMode>('segments');
  const [compareScript, setCompareScript] = useState(false);
  const [editingCompareScript, setEditingCompareScript] = useState(false);
  const [editingSegIdx, setEditingSegIdx] = useState<number | null>(null);
  const [editingSegDraft, setEditingSegDraft] = useState('');
  const [showSkillFiles, setShowSkillFiles] = useState(false);
  const [showAdvancedModel, setShowAdvancedModel] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [showPrevPreview, setShowPrevPreview] = useState(false);
  const [showKnowledgePicker, setShowKnowledgePicker] = useState(false);
  const [showSearchModal, setShowSearchModal] = useState(false);
  const [autoExtractMemory, setAutoExtractMemory] = useState(true);
  const [autoCarryOverNext, setAutoCarryOverNext] = useState(true);

  // Generation & streaming state
  const [isGenerating, setIsGenerating] = useState(false);
  const [genPhase, setGenPhase] = useState<'idle' | 'checking_prev' | 'generating' | 'extracting_memory'>('idle');
  const [genStatusMsg, setGenStatusMsg] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [streamingText, setStreamingText] = useState('');
  const [reviseInput, setReviseInput] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [extractingMemory, setExtractingMemory] = useState(false);
  const [deleteEpTarget, setDeleteEpTarget] = useState<Episode | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const streamEndRef = useRef<HTMLDivElement | null>(null);
  const projectRef = useRef(project);
  projectRef.current = project;
  const lastSyncedInitialEpIdRef = useRef<string | undefined>(initialEpisodeId);

  // Live elapsed timer during streaming so users always see active progress
  useEffect(() => {
    if (!isGenerating && !extractingMemory) {
      setElapsedSec(0);
      return;
    }
    const start = Date.now();
    const timer = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - start) / 1000));
    }, 500);
    return () => window.clearInterval(timer);
  }, [isGenerating, extractingMemory]);

  // Smooth auto-scroll while streaming
  useEffect(() => {
    if (isGenerating && streamingText) {
      streamEndRef.current?.scrollIntoView({ behavior: 'auto', block: 'end' });
    }
  }, [isGenerating, streamingText]);

  // Reset inline segment edit when changing episode
  useEffect(() => {
    setEditingSegIdx(null);
    setEditingSegDraft('');
    setEditingCompareScript(false);
  }, [selectedEpId]);

  // Sync initialEpisodeId ONLY when the prop itself actually changes (never on project updates)
  useEffect(() => {
    if (initialEpisodeId === lastSyncedInitialEpIdRef.current) return;
    lastSyncedInitialEpIdRef.current = initialEpisodeId;
    if (initialEpisodeId && projectRef.current.episodes.some((e) => e.id === initialEpisodeId)) {
      setSelectedEpId(initialEpisodeId);
      const targetEp = projectRef.current.episodes.find((e) => e.id === initialEpisodeId);
      if (targetEp?.arcId) {
        setExpandedArcIds((prev) => ({ ...prev, [targetEp.arcId!]: true }));
      }
    }
  }, [initialEpisodeId]);

  const currentEpisode = useMemo(
    () =>
      sortedEpisodes.find((e) => e.id === selectedEpId) || sortedEpisodes[0] || null,
    [sortedEpisodes, selectedEpId]
  );

  // Auto-expand current episode's arc when navigating next/prev
  useEffect(() => {
    if (currentEpisode?.arcId) {
      setExpandedArcIds((prev) =>
        prev[currentEpisode.arcId!] ? prev : { ...prev, [currentEpisode.arcId!]: true }
      );
    }
  }, [currentEpisode?.arcId]);

  const previousEpisode = useMemo(() => {
    if (!currentEpisode) return null;
    const idx = sortedEpisodes.findIndex((e) => e.id === currentEpisode.id);
    return idx > 0 ? sortedEpisodes[idx - 1] : null;
  }, [sortedEpisodes, currentEpisode]);

  const nextEpisode = useMemo(() => {
    if (!currentEpisode) return null;
    const idx = sortedEpisodes.findIndex((e) => e.id === currentEpisode.id);
    return idx >= 0 && idx < sortedEpisodes.length - 1 ? sortedEpisodes[idx + 1] : null;
  }, [sortedEpisodes, currentEpisode]);

  const activeProvider = useMemo(() => {
    const pid = currentEpisode?.generationParams.providerId;
    return (
      apiProviders.find((p) => p.id === pid) ||
      apiProviders.find((p) => p.isDefault) ||
      apiProviders[0]
    );
  }, [apiProviders, currentEpisode]);

  const activeSkill = useMemo(() => {
    const sid = currentEpisode?.generationParams.skillId;
    return skills.find((s) => s.id === sid) || skills[0] || null;
  }, [skills, currentEpisode]);

  const activeSkillBundle = useMemo(
    () => (activeSkill ? buildSkillPromptBundleInfo(activeSkill) : null),
    [activeSkill]
  );

  const skillFellBack = Boolean(
    currentEpisode?.generationParams.skillId &&
      activeSkill &&
      currentEpisode.generationParams.skillId !== activeSkill.id
  );

  const displayedStoryboard = isGenerating
    ? streamingText
    : currentEpisode?.storyboard || '';

  const parsedStoryboard = useMemo(
    () => parseStoryboardShots(displayedStoryboard),
    [displayedStoryboard]
  );

  const promptSegments = useMemo(
    () => splitPromptSegments(displayedStoryboard),
    [displayedStoryboard]
  );

  const updateEpisode = (epId: string, updater: (ep: Episode) => Episode) => {
    onUpdateProject({
      ...project,
      episodes: project.episodes.map((ep) => (ep.id === epId ? updater(ep) : ep)),
      updatedAt: Date.now(),
    });
  };

  const updateParams = (patch: Partial<Episode['generationParams']>) => {
    if (!currentEpisode) return;
    updateEpisode(currentEpisode.id, (ep) => ({
      ...ep,
      generationParams: {
        ...ep.generationParams,
        ...patch,
        confirmedForEpisode: true,
      },
      ...(patch.dramaType ? { dramaType: patch.dramaType } : {}),
      updatedAt: Date.now(),
    }));
  };

  const handleCopy = (key: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const buildMemoryPromptContext = () =>
    buildTieredMemoryContext(project, currentEpisode);

  const runMemoryExtraction = async (
    ep: Episode,
    storyboardText: string,
    overrideEpisodes?: Episode[]
  ) => {
    if (!activeProvider || storyboardText.trim().length < 20) return;
    setExtractingMemory(true);
    try {
      const existingSummary = buildMemoryPromptContext();
      const resp = await fetch('/api/memory/extract', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: {
            ...activeProvider,
            model: ep.generationParams.model || activeProvider.model,
          },
          episodeNumber: ep.episodeNumber,
          episodeTitle: ep.title,
          storyboardText,
          existingMemorySummary: existingSummary,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        data?: {
          endingAnchor?: string;
          transitionAdvice?: string;
          keyChanges?: string;
          newCharacters?: Array<{ name: string; appearance: string; temperament?: string }>;
          newScenes?: Array<{ name: string; visualStyle: string }>;
          newProps?: Array<{ name: string; description: string }>;
        };
      };

      if (data.ok && data.data) {
        const d = data.data;
        const latestProject = projectRef.current;
        const nextChars = [...latestProject.memory.characters];
        (d.newCharacters || []).forEach((nc) => {
          if (nc.name && !nextChars.some((c) => c.name === nc.name)) {
            nextChars.push({
              id: `char-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              name: nc.name,
              appearance: nc.appearance || '',
              temperament: nc.temperament || '',
              locked: false,
            });
          }
        });
        const nextScenes = [...latestProject.memory.scenes];
        (d.newScenes || []).forEach((ns) => {
          if (ns.name && !nextScenes.some((s) => s.name === ns.name)) {
            nextScenes.push({
              id: `scene-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              name: ns.name,
              visualStyle: ns.visualStyle || '',
              locked: false,
            });
          }
        });
        const nextProps = [...latestProject.memory.props];
        (d.newProps || []).forEach((np) => {
          if (np.name && !nextProps.some((p) => p.name === np.name)) {
            nextProps.push({
              id: `prop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              name: np.name,
              description: np.description || '',
              status: `第${ep.episodeNumber}集新增`,
            });
          }
        });

        const nextNotes = [
          ...latestProject.memory.continuityNotes.filter((n) => n.episodeId !== ep.id),
          {
            episodeId: ep.id,
            episodeNumber: ep.episodeNumber,
            episodeTitle: ep.title,
            endingAnchor: d.endingAnchor || '',
            transitionAdvice: d.transitionAdvice || '',
            keyChanges: d.keyChanges || '',
            updatedAt: Date.now(),
          },
        ];

        const baseEpisodes = latestProject.episodes.length > 0 ? latestProject.episodes : (overrideEpisodes || []);
        onUpdateProject({
          ...latestProject,
          episodes: baseEpisodes.map((item) =>
            item.id === ep.id
              ? {
                  ...item,
                  storyboard: storyboardText,
                  status: 'completed',
                  updatedAt: Date.now(),
                }
              : item
          ),
          memory: {
            ...latestProject.memory,
            characters: nextChars,
            scenes: nextScenes,
            props: nextProps,
            continuityNotes: nextNotes,
          },
          updatedAt: Date.now(),
        });
        onNotify(`第 ${ep.episodeNumber} 集衔接记忆已自动同步`, 'ok');
      }
    } catch {
      // soft failure
    } finally {
      setExtractingMemory(false);
    }
  };

  const handleStopGeneration = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsGenerating(false);
    setGenPhase('idle');
    setGenStatusMsg('');
    if (currentEpisode && streamingText.trim()) {
      const parsed = parseStoryboardShots(streamingText);
      updateEpisode(currentEpisode.id, (ep) => ({
        ...ep,
        storyboard: streamingText,
        status: 'draft',
        estimatedDurationSec: parsed.totalDurationSec,
        shotCount: parsed.shotCount,
        updatedAt: Date.now(),
      }));
      onNotify('已停止生成并保留当前已输出内容', 'warn');
    }
  };

  const executeStream = async (mode: 'generate' | 'revise', instruction?: string) => {
    if (!currentEpisode) return;
    if (!activeProvider) {
      onNotify('请先在「API 接口」中配置至少一个可用模型通道', 'error');
      return;
    }

    const params = currentEpisode.generationParams;
    const chosenModel = params.model || activeProvider.model || 'gemini-3.5-flash-lite';
    const skillBundleText = activeSkillBundle?.bundle.trim() || '';
    const skillHeader =
      activeSkill && skillBundleText
        ? `# 最高优先级指令：严格执行以下 SKILL 技能包
你必须完全遵循下方 SKILL「${activeSkill.name}」（v${activeSkill.version}，主入口：${activeSkillBundle?.entryPath || '默认文本'}）的全部角色设定、创作流程、规则、字段结构、输出格式、语言风格与示例。
严禁擅自更改、替换或忽略 SKILL 定义的输出格式；除非该 SKILL 本身明确要求输出表格，否则绝对不要强行输出 Markdown 表格。

${skillBundleText}`
        : `# 创作角色
你是专业 AI 漫剧分镜提示词导演。请根据项目参数与剧本原文，输出清晰、可直接复制用于 AI 视频/绘图工具的分镜提示词文本。`;

    const memoryContext = buildMemoryPromptContext();
    const systemPrompt = `${skillHeader}

---
# 当前项目创作参数（作为输入条件与内容约束参考，不覆盖上述 SKILL 的输出格式）
- 项目名称：${project.name}
- 美术风格：**${project.style}**
- 画幅比例：**${project.aspectRatio}**
- 当前集数：第 ${currentEpisode.episodeNumber} 集《${currentEpisode.title}》
- 本集剧情类型：**${params.dramaType}**
- 本集节奏快慢：**${params.pacing}**
- 本集最低时长目标：**${params.minDurationSec} 秒**（请尽量使总时长达到或超过 ${params.minDurationSec}s）
${params.customInstructions.trim() ? `- 导演个人要求：${params.customInstructions.trim()}` : ''}

# 项目长期记忆库
${memoryContext || '（暂无锁定记忆锚点）'}

# 输出格式再次确认
严格按照上述 SKILL 规定的格式、结构与语气直接输出正文，不要额外强加未要求的表格列名或多余开场白。`;

    const skillCallHint =
      activeSkill && skillBundleText
        ? `【调用 SKILL】${activeSkill.name}（v${activeSkill.version}，已载入 ${activeSkillBundle?.includedFiles.length || 0} 个文件）。请严格按该 SKILL 的规范、字段与输出格式执行。\n\n`
        : '';

    const userPrompt =
      mode === 'revise'
        ? `${skillCallHint}请基于以下本集已有分镜提示词，严格按导演修改意见进行修订/优化（未要求改动的优秀段落尽量保持连贯与记忆一致性），并严格保持原 SKILL 的格式与输出结构，重新输出完整分镜提示词文本：

【导演修改指令】
${instruction || ''}

【当前本集分镜提示词】
${currentEpisode.storyboard}

【本集剧本原文（核对用）】
${currentEpisode.rawText}`
        : `${skillCallHint}请创作第 ${currentEpisode.episodeNumber} 集《${currentEpisode.title}》的完整 AI 漫剧分镜提示词。

【创作参数确认】
- 风格/画幅：${project.style} · ${project.aspectRatio}
- 剧情分类：${params.dramaType}
- 节奏快慢：${params.pacing}
- 最低总时长目标：≥ ${params.minDurationSec} 秒
- 导演个人要求：${params.customInstructions.trim() || '按 SKILL 规范发挥最佳视听张力'}

【本集剧本原文】
${currentEpisode.rawText}`;

    const shouldCheckPrev =
      mode === 'generate' &&
      params.checkPrevEpisode &&
      Boolean(previousEpisode && previousEpisode.storyboard.trim().length > 20);

    setIsGenerating(true);
    setStreamingText('');
    setOutputTab('text');
    setGenPhase(shouldCheckPrev ? 'checking_prev' : 'generating');
    setGenStatusMsg(
      shouldCheckPrev
        ? `正在查阅前集《${previousEpisode?.title}》分镜提示词以核对衔接…`
        : `已连接 ${chosenModel}，正在构思分镜…`
    );

    const controller = new AbortController();
    abortRef.current = controller;

    let accumulated = '';
    let latestContinuityBrief = '';

    try {
      const resp = await fetch('/api/generate/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          provider: {
            ...activeProvider,
            model: chosenModel,
          },
          mode,
          systemPrompt,
          userPrompt,
          checkPrevEpisode: shouldCheckPrev,
          prevEpisodeTitle: previousEpisode
            ? `第${previousEpisode.episodeNumber}集 ${previousEpisode.title}`
            : undefined,
          prevEpisodeStoryboard: shouldCheckPrev
            ? previousEpisode?.storyboard
            : undefined,
          ...(typeof params.temperature === 'number'
            ? { temperature: params.temperature }
            : {}),
          ...(typeof params.maxOutputTokens === 'number'
            ? { maxOutputTokens: params.maxOutputTokens }
            : {}),
        }),
      });

      if (!resp.ok || !resp.body) {
        const rawErr = await resp.text().catch(() => '');
        let message = rawErr.trim();
        if (message.startsWith('{')) {
          try {
            const parsedErr = JSON.parse(message) as { error?: string };
            if (parsedErr.error) message = parsedErr.error;
          } catch {
            // keep raw response text
          }
        }
        if (
          resp.status === 404 &&
          (!message ||
            message.includes('NOT_FOUND') ||
            message.includes('The page could not be found') ||
            message.includes('<!DOCTYPE') ||
            message.includes('<html'))
        ) {
          throw new Error(
            `后端接口 /api/generate/stream 未找到（404）。当前站点可能仅部署了纯静态前端，未挂载 Node.js 后端服务（server.ts / api）。请重新部署包含 api/index.ts 与 vercel.json 的版本，或在 AI Studio 预览环境中使用。（原始响应：${message.replace(/\s+/g, ' ').slice(0, 140)}）`
          );
        }
        throw new Error(message || `HTTP ${resp.status}`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let currentEvent = 'message';

      const handleLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line || line.startsWith(':')) return;
        if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim();
          return;
        }
        if (line.startsWith('data:')) {
          const payloadStr = line.slice(5).trim();
          if (!payloadStr) return;
          const payload = JSON.parse(payloadStr) as {
            phase?: 'checking_prev' | 'generating';
            message?: string;
            summary?: string;
            text?: string;
            fullText?: string;
            error?: string;
          };
          if (currentEvent === 'phase') {
            setGenPhase(payload.phase || 'generating');
            if (payload.message) setGenStatusMsg(payload.message);
          } else if (currentEvent === 'continuity' && payload.summary) {
            latestContinuityBrief = payload.summary;
          } else if (currentEvent === 'delta' && payload.text) {
            accumulated += payload.text;
            setStreamingText(accumulated);
          } else if (currentEvent === 'error') {
            throw new Error(payload.error || '生成失败');
          } else if (currentEvent === 'done' && payload.fullText) {
            accumulated = payload.fullText;
            setStreamingText(accumulated);
          }
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const rawLine of lines) {
          handleLine(rawLine);
        }
      }
      if (buffer.trim()) {
        handleLine(buffer);
      }

      if (!accumulated.trim()) {
        throw new Error('模型未返回任何分镜内容，请重试或切换为 Gemini 3.5 Flash Lite / 第三方 API');
      }

      const parsed = parseStoryboardShots(accumulated);
      const rev = {
        id: `rev-${Date.now()}`,
        createdAt: Date.now(),
        label:
          mode === 'revise'
            ? `局部修订：${(instruction || '').slice(0, 18)}`
            : `生成 v${currentEpisode.revisions.length + 1}`,
        content: accumulated,
        model: chosenModel,
        skillName: activeSkill?.name || '默认规范',
      };

      const updatedEp: Episode = {
        ...currentEpisode,
        storyboard: accumulated,
        status: 'completed',
        estimatedDurationSec: parsed.totalDurationSec,
        shotCount: parsed.shotCount,
        lastContinuityBrief: latestContinuityBrief || currentEpisode.lastContinuityBrief,
        generationParams: {
          ...currentEpisode.generationParams,
          confirmedForEpisode: true,
        },
        revisions: [rev, ...currentEpisode.revisions].slice(0, 12),
        updatedAt: Date.now(),
      };

      const shouldAutoCarry =
        mode === 'generate' &&
        autoCarryOverNext &&
        Boolean(nextEpisode && nextEpisode.status === 'pending' && !nextEpisode.generationParams.confirmedForEpisode);

      const latestProject = projectRef.current;
      const updatedEpisodes = latestProject.episodes.map((ep) => {
        if (ep.id === currentEpisode.id) return updatedEp;
        if (shouldAutoCarry && nextEpisode && ep.id === nextEpisode.id) {
          return {
            ...ep,
            // Preserve nextEpisode's own dramaType classification
            generationParams: buildCarryOverParams(
              updatedEp.generationParams,
              ep.generationParams
            ),
            updatedAt: Date.now(),
          };
        }
        return ep;
      });

      onUpdateProject({
        ...latestProject,
        episodes: updatedEpisodes,
        updatedAt: Date.now(),
      });

      setOutputTab('text');
      setReviseInput('');
      setEditingSegIdx(null);
      const statsText =
        parsed.shotCount > 0
          ? `${parsed.shotCount} 镜 · 约 ${parsed.totalDurationSec}s`
          : `${accumulated.length.toLocaleString()} 字`;
      onNotify(
        `第 ${currentEpisode.episodeNumber} 集分镜完成（${statsText}）${
          shouldAutoCarry && nextEpisode
            ? `，已带入参数至第 ${nextEpisode.episodeNumber} 集`
            : ''
        }`,
        'ok'
      );

      if (autoExtractMemory) {
        setGenPhase('extracting_memory');
        await runMemoryExtraction(updatedEp, accumulated, updatedEpisodes);
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        onNotify(
          `创作失败：${err instanceof Error ? err.message : '请检查 API 连接与密钥'}`,
          'error'
        );
      }
    } finally {
      setIsGenerating(false);
      setGenPhase('idle');
      setGenStatusMsg('');
      abortRef.current = null;
    }
  };

  const handleAddEpisode = (arcIdOverride?: string) => {
    const maxNum = sortedEpisodes.reduce((max, e) => Math.max(max, e.episodeNumber), 0);
    const nextNum = maxNum + 1;
    const fallbackArc =
      [...normalizedArcs].reverse().find((a) => !a.archived) || normalizedArcs[0];
    const targetArcId = arcIdOverride || currentEpisode?.arcId || fallbackArc?.id;
    const newEp: Episode = {
      id: `ep-${nextNum}-${Date.now()}`,
      episodeNumber: nextNum,
      title: `新分集 ${nextNum}`,
      ...(targetArcId ? { arcId: targetArcId } : {}),
      dramaType: '文戏',
      secondaryTags: [],
      summary: '',
      characters: [],
      scenes: [],
      rawText: '',
      status: 'pending',
      generationParams: {
        skillId: skills[0]?.id || '',
        providerId: activeProvider?.id || '',
        model: activeProvider?.model || 'gemini-3.5-flash-lite',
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
      updatedAt: Date.now(),
    };
    const nextProject = {
      ...project,
      arcs: normalizedArcs,
      episodes: [...project.episodes, newEp],
      updatedAt: Date.now(),
    };
    onUpdateProject(nextProject);
    if (targetArcId) {
      setExpandedArcIds((prev) => ({ ...prev, [targetArcId]: true }));
    }
    setSelectedEpId(newEp.id);
    setOutputTab('script');
    onNotify(`已新增第 ${nextNum} 集，请填入剧本原文`, 'ok');
  };

  const handleConfirmDeleteEpisode = () => {
    if (!deleteEpTarget) return;
    if (isGenerating) {
      onNotify('请先停止当前流式生成再删除集数', 'warn');
      setDeleteEpTarget(null);
      return;
    }
    const targetId = deleteEpTarget.id;
    const targetNum = deleteEpTarget.episodeNumber;
    const remaining = sortedEpisodes.filter((e) => e.id !== targetId);
    const nextNotes = project.memory.continuityNotes.filter(
      (n) => n.episodeId !== targetId
    );
    const nextArcs = normalizedArcs.map((arc) => {
      const members = remaining.filter((e) => e.arcId === arc.id);
      if (members.length === 0) return arc;
      return {
        ...arc,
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
        continuityNotes: nextNotes,
      },
      updatedAt: Date.now(),
    });
    if (selectedEpId === targetId) {
      const oldIdx = sortedEpisodes.findIndex((e) => e.id === targetId);
      const fallback = remaining[Math.min(oldIdx, remaining.length - 1)] || remaining[0];
      setSelectedEpId(fallback?.id || '');
    }
    setDeleteEpTarget(null);
    onNotify(`已删除第 ${targetNum} 集`, 'ok');
  };

  const handleResplitScript = () => {
    const eps = splitScriptLocally(
      project.rawScriptFull,
      skills[0]?.id || '',
      activeProvider?.id || '',
      activeProvider?.model || 'gemini-3.5-flash-lite'
    );
    if (eps.length === 0) {
      onNotify('未检测到可拆分的剧本原文', 'warn');
      return;
    }
    const merged = eps.map((fresh) => {
      const existing = project.episodes.find((old) => old.episodeNumber === fresh.episodeNumber);
      if (existing && existing.storyboard.trim()) {
        return {
          ...fresh,
          ...(existing.arcId ? { arcId: existing.arcId } : {}),
          storyboard: existing.storyboard,
          status: existing.status,
          revisions: existing.revisions,
          estimatedDurationSec: existing.estimatedDurationSec,
          shotCount: existing.shotCount,
          lastContinuityBrief: existing.lastContinuityBrief,
        };
      }
      return existing?.arcId ? { ...fresh, arcId: existing.arcId } : fresh;
    });
    onUpdateProject({
      ...project,
      episodes: merged,
      updatedAt: Date.now(),
    });
    setSelectedEpId(merged[0].id);
    onNotify(`已重新拆解为 ${merged.length} 集（已保留原有分镜稿）`, 'ok');
  };

  const handleSaveManualRevision = () => {
    if (!currentEpisode) return;
    const parsed = parseStoryboardShots(currentEpisode.storyboard);
    const rev = {
      id: `rev-${Date.now()}`,
      createdAt: Date.now(),
      label: `手动保存 v${currentEpisode.revisions.length + 1}`,
      content: currentEpisode.storyboard,
      model: '手动编辑',
      skillName: activeSkill?.name || '人工修订',
    };
    updateEpisode(currentEpisode.id, (ep) => ({
      ...ep,
      estimatedDurationSec: parsed.totalDurationSec,
      shotCount: parsed.shotCount,
      status: ep.storyboard.trim() ? 'completed' : ep.status,
      revisions: [rev, ...ep.revisions].slice(0, 12),
      updatedAt: Date.now(),
    }));
    onNotify('已保存当前手动修订版本', 'ok');
  };

  const handleSaveSegmentEdit = (seg: PromptSegment) => {
    if (!currentEpisode) return;
    const nextText =
      currentEpisode.storyboard.slice(0, seg.start) +
      editingSegDraft +
      currentEpisode.storyboard.slice(seg.end);
    const parsed = parseStoryboardShots(nextText);
    updateEpisode(currentEpisode.id, (ep) => ({
      ...ep,
      storyboard: nextText,
      estimatedDurationSec: parsed.totalDurationSec,
      shotCount: parsed.shotCount,
      status: nextText.trim() ? 'completed' : ep.status,
      updatedAt: Date.now(),
    }));
    setEditingSegIdx(null);
    setEditingSegDraft('');
    onNotify(`已更新段落 ${String(seg.index + 1).padStart(2, '0')}`, 'ok');
  };

  const handleCarryToNextEpisode = () => {
    if (!currentEpisode || !nextEpisode) return;
    const updatedEpisodes = project.episodes.map((ep) =>
      ep.id === nextEpisode.id
        ? {
            ...ep,
            // Preserve nextEpisode's own dramaType classification
            generationParams: buildCarryOverParams(
              currentEpisode.generationParams,
              ep.generationParams
            ),
            updatedAt: Date.now(),
          }
        : ep
    );
    onUpdateProject({
      ...project,
      episodes: updatedEpisodes,
      updatedAt: Date.now(),
    });
    setSelectedEpId(nextEpisode.id);
    onNotify(
      `已将第 ${currentEpisode.episodeNumber} 集工具与节奏参数带入第 ${nextEpisode.episodeNumber} 集（保留该集原戏种）`,
      'ok'
    );
  };

  const durationMet =
    parsedStoryboard.totalDurationSec > 0 &&
    currentEpisode &&
    parsedStoryboard.totalDurationSec >= currentEpisode.generationParams.minDurationSec;

  return (
    <div className="flex h-full overflow-hidden">
      {/* Pane 1: Left Episode Filmstrip */}
      <aside className="flex w-[244px] shrink-0 flex-col border-r border-black/[0.07] dark:border-white/[0.07] bg-white dark:bg-[#0F1013]">
        <div className="border-b border-black/[0.06] dark:border-white/[0.06] px-4 py-3">
          <button
            type="button"
            onClick={onBackToOverview || onBack}
            className="inline-flex items-center gap-1 text-xs text-zinc-500 dark:text-zinc-400 hover:text-[#141413] dark:hover:text-zinc-100 transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {onBackToOverview ? '返回项目概览' : '返回项目库'}
          </button>
          <h2 className="mt-2 truncate font-display text-sm font-semibold text-[#141413] dark:text-[#F4F4F5]">
            {project.name}
          </h2>
          <div className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
            {project.style} · <span className="font-mono">{project.aspectRatio}</span> · {normalizedArcs.length} 卡 / {project.episodes.length} 集
          </div>
        </div>

        <div className="grid grid-cols-3 border-b border-black/[0.06] dark:border-white/[0.06] p-1.5 gap-1">
          {[
            { id: 'episodes' as const, label: '分集' },
            { id: 'memory' as const, label: '记忆库' },
            { id: 'info' as const, label: '资料' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSidebarTab(tab.id)}
              className={`rounded-md py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                sidebarTab === tab.id
                  ? 'bg-black/[0.06] dark:bg-white/[0.09] text-[#141413] dark:text-white'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-[#141413] dark:hover:text-zinc-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {sidebarTab === 'episodes' && (() => {
            const activeArcs = normalizedArcs.filter((a) => !a.archived);
            const archivedArcs = normalizedArcs.filter((a) => a.archived);

            const renderArcGroup = (arc: (typeof normalizedArcs)[number]) => {
              const members = sortedEpisodes.filter((e) => e.arcId === arc.id);
              const done = members.filter((e) => e.storyboard.trim().length > 0).length;
              const isOpen = Boolean(expandedArcIds[arc.id]);
              return (
                <div key={arc.id} className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedArcIds((prev) => ({ ...prev, [arc.id]: !prev[arc.id] }))
                    }
                    className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors"
                  >
                    <span className="flex min-w-0 items-center gap-1">
                      {isOpen ? (
                        <ChevronDown className="h-3 w-3 shrink-0 opacity-70" />
                      ) : (
                        <ChevronRight className="h-3 w-3 shrink-0 opacity-70" />
                      )}
                      <span className="truncate">{arc.title}</span>
                    </span>
                    <span className="font-mono text-[10px] text-zinc-400 tabular-nums shrink-0">
                      {done}/{members.length}
                    </span>
                  </button>

                  {isOpen && (
                    <div className="pl-2 space-y-0.5">
                      {members.map((ep) => {
                        const isSelected = ep.id === currentEpisode?.id;
                        const hasBoard = ep.storyboard.trim().length > 0;
                        return (
                          <div
                            key={ep.id}
                            className={`group relative rounded-lg transition-colors ${
                              isSelected
                                ? 'bg-[#D4A853]/12 text-[#141413] dark:text-white'
                                : 'hover:bg-black/[0.03] dark:hover:bg-white/[0.04] text-zinc-700 dark:text-zinc-300'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                if (isGenerating) {
                                  onNotify('请先停止当前流式生成再切换集数', 'warn');
                                  return;
                                }
                                setSelectedEpId(ep.id);
                              }}
                              className="w-full px-2.5 py-2 pr-7 text-left"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`font-mono text-[11px] font-semibold tabular-nums ${
                                    isSelected
                                      ? 'text-[#9A6F1E] dark:text-[#D4A853]'
                                      : 'text-zinc-400 dark:text-zinc-500'
                                  }`}
                                >
                                  EP{String(ep.episodeNumber).padStart(2, '0')}
                                </span>
                                <span className="text-[10px] text-zinc-400 dark:text-zinc-500 tabular-nums">
                                  {hasBoard ? '已完成' : '待创作'}
                                </span>
                              </div>
                              <div className="mt-0.5 truncate text-xs font-medium">
                                {ep.title}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                                <span>{ep.dramaType}</span>
                                {ep.shotCount > 0 && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span>{ep.shotCount} 镜</span>
                                  </>
                                )}
                                {ep.estimatedDurationSec > 0 && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono">{ep.estimatedDurationSec}s</span>
                                  </>
                                )}
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (isGenerating) {
                                  onNotify('请先停止当前流式生成再删除集数', 'warn');
                                  return;
                                }
                                setDeleteEpTarget(ep);
                              }}
                              className="absolute right-1.5 top-1.5 rounded p-1 text-zinc-400 opacity-0 group-hover:opacity-100 hover:bg-red-500/10 hover:text-red-500 transition-all"
                              title={`删除第 ${ep.episodeNumber} 集`}
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => handleAddEpisode(arc.id)}
                        className="flex w-full items-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] text-zinc-400 hover:bg-black/[0.03] dark:hover:bg-white/[0.04] hover:text-[#B5852A] dark:hover:text-[#D4A853] transition-colors"
                      >
                        <Plus className="h-3 w-3" />
                        在此卡新建一集
                      </button>
                    </div>
                  )}
                </div>
              );
            };

            return (
              <>
                {activeArcs.map(renderArcGroup)}

                {archivedArcs.length > 0 && (
                  <div className="mt-2 border-t border-black/[0.06] dark:border-white/[0.06] pt-2">
                    <button
                      type="button"
                      onClick={() => setShowArchivedArcs((v) => !v)}
                      className="flex w-full items-center gap-1 px-2 py-1 text-[11px] text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 transition-colors tabular-nums"
                    >
                      {showArchivedArcs ? (
                        <ChevronDown className="h-3 w-3" />
                      ) : (
                        <ChevronRight className="h-3 w-3" />
                      )}
                      已归档分卡（{archivedArcs.length}）
                    </button>
                    {showArchivedArcs && (
                      <div className="mt-1 space-y-1 opacity-85">
                        {archivedArcs.map(renderArcGroup)}
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => handleAddEpisode()}
                  className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-black/[0.12] dark:border-white/[0.12] py-2 text-xs text-zinc-500 dark:text-zinc-400 hover:border-[#D4A853] hover:text-[#B5852A] dark:hover:text-[#D4A853] transition-colors"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新增一集
                </button>
              </>
            );
          })()}

          {sidebarTab === 'memory' && (
            <div className="p-2.5 text-xs text-zinc-500 dark:text-zinc-400 space-y-3">
              <p className="leading-relaxed">
                可在中央画布完整编辑锚点。当前摘要：
              </p>
              <div className="space-y-1">
                <div className="font-medium text-zinc-800 dark:text-zinc-200">
                  角色（{project.memory.characters.length}）
                </div>
                {project.memory.characters.map((c) => (
                  <div key={c.id} className="truncate text-[11px]">
                    {c.name}
                  </div>
                ))}
              </div>
              <div className="space-y-1 border-t border-black/[0.06] dark:border-white/[0.06] pt-2.5">
                <div className="font-medium text-zinc-800 dark:text-zinc-200">
                  衔接记录（{project.memory.continuityNotes.length}）
                </div>
                {project.memory.continuityNotes.map((n) => (
                  <div key={n.episodeId} className="text-[11px] leading-relaxed">
                    第{n.episodeNumber}集：{n.transitionAdvice || n.endingAnchor}
                  </div>
                ))}
              </div>
            </div>
          )}

          {sidebarTab === 'info' && (
            <div className="p-2.5 space-y-3 text-xs">
              <div>
                <div className="font-medium text-zinc-800 dark:text-zinc-200">
                  剧本大纲
                </div>
                <p className="mt-1 whitespace-pre-wrap leading-relaxed text-zinc-500 dark:text-zinc-400">
                  {project.outline || '未填写'}
                </p>
              </div>
              <div className="border-t border-black/[0.06] dark:border-white/[0.06] pt-3">
                <div className="font-medium text-zinc-800 dark:text-zinc-200">
                  人物小传
                </div>
                <p className="mt-1 whitespace-pre-wrap leading-relaxed text-zinc-500 dark:text-zinc-400">
                  {project.charactersBio || '未填写'}
                </p>
              </div>
              <div className="border-t border-black/[0.06] dark:border-white/[0.06] pt-3">
                <button
                  type="button"
                  onClick={handleResplitScript}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-black/[0.1] dark:border-white/[0.1] py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  重新按原文拆集
                </button>
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Pane 2: Center Storyboard Canvas */}
      <div className="flex flex-1 flex-col overflow-hidden min-w-0 bg-[#F6F5F1] dark:bg-[#0B0C0E]">
        {sidebarTab === 'memory' ? (
          <div className="flex-1 overflow-y-auto">
            <div className="mx-auto max-w-4xl">
              <div className="border-b border-black/[0.07] dark:border-white/[0.07] px-6 py-4">
                <h1 className="font-display text-lg font-semibold text-[#141413] dark:text-[#F4F4F5]">
                  项目长期记忆库
                </h1>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  跨集角色一致性锚点、场景光影规范、关键道具与每集结尾衔接记录
                </p>
              </div>
              <ProjectMemoryPanel
                memory={project.memory}
                arcs={normalizedArcs}
                onChange={(nextMem) =>
                  onUpdateProject({
                    ...project,
                    memory: nextMem,
                    updatedAt: Date.now(),
                  })
                }
              />
            </div>
          </div>
        ) : !currentEpisode ? (
          <div className="flex flex-1 items-center justify-center text-sm text-zinc-500">
            请先新增或选择一集开始创作
          </div>
        ) : (
          <div className="flex flex-1 flex-col overflow-hidden">
            {/* Stage Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.07] dark:border-white/[0.07] bg-white/70 dark:bg-[#0D0E11] px-5 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                  <span className="font-mono font-semibold text-[#9A6F1E] dark:text-[#D4A853]">
                    第 {currentEpisode.episodeNumber} 集
                  </span>
                  {normalizedArcs.length > 1 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <select
                        value={currentEpisode.arcId || normalizedArcs[0]?.id}
                        onChange={(e) => {
                          const targetArcId = e.target.value;
                          const targetArc = normalizedArcs.find((a) => a.id === targetArcId);
                          if (!targetArc || targetArcId === currentEpisode.arcId) return;
                          const now = Date.now();
                          const nextEpisodes = project.episodes.map((ep) =>
                            ep.id === currentEpisode.id
                              ? { ...ep, arcId: targetArcId, updatedAt: now }
                              : ep
                          );
                          const nextArcs = normalizedArcs.map((a) => {
                            const members = nextEpisodes.filter((ep) => ep.arcId === a.id);
                            if (members.length === 0) return a;
                            return {
                              ...a,
                              startEp: Math.min(...members.map((m) => m.episodeNumber)),
                              endEp: Math.max(...members.map((m) => m.episodeNumber)),
                              updatedAt: now,
                            };
                          });
                          onUpdateProject({
                            ...project,
                            arcs: nextArcs,
                            episodes: nextEpisodes,
                            updatedAt: now,
                          });
                          setExpandedArcIds((prev) => ({ ...prev, [targetArcId]: true }));
                          onNotify(`已将第 ${currentEpisode.episodeNumber} 集移动至「${targetArc.title}」`, 'ok');
                        }}
                        className="rounded border border-black/[0.08] dark:border-white/[0.1] bg-transparent px-1.5 py-0.5 text-[10px] text-zinc-600 dark:text-zinc-300 focus:border-[#D4A853] focus:outline-none"
                        title="跨分卡移动当前分集"
                      >
                        {normalizedArcs.map((a) => (
                          <option key={a.id} value={a.id} className="bg-white dark:bg-[#111216]">
                            {a.title}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>{currentEpisode.dramaType}</span>
                  {displayedStoryboard.trim().length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">
                        字数 {displayedStoryboard.length.toLocaleString()}
                      </span>
                    </>
                  )}
                  {parsedStoryboard.totalDurationSec > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span
                        className={`font-mono ${
                          durationMet
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-[#B5852A] dark:text-[#D4A853]'
                        }`}
                      >
                        累计 {parsedStoryboard.totalDurationSec}s / ≥{currentEpisode.generationParams.minDurationSec}s
                      </span>
                    </>
                  )}
                </div>
                <input
                  type="text"
                  value={currentEpisode.title}
                  onChange={(e) =>
                    updateEpisode(currentEpisode.id, (ep) => ({
                      ...ep,
                      title: e.target.value,
                    }))
                  }
                  className="mt-0.5 w-full max-w-md bg-transparent font-display text-base font-semibold text-[#141413] dark:text-[#F4F4F5] focus:outline-none focus:underline"
                />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowSearchModal(true)}
                  className="inline-flex items-center gap-1 rounded-md border border-black/[0.08] dark:border-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap shrink-0"
                  title="跨集全局搜索与批量替换术语"
                >
                  <Search className="h-3.5 w-3.5" />
                  全局替换
                </button>
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => setDeleteEpTarget(currentEpisode)}
                  className="inline-flex items-center gap-1 rounded-md border border-black/[0.08] dark:border-white/[0.1] px-2 py-1.5 text-xs text-zinc-500 dark:text-zinc-400 hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-500 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
                  title="删除当前分集"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
                {currentEpisode.storyboard && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        runMemoryExtraction(currentEpisode, currentEpisode.storyboard)
                      }
                      disabled={extractingMemory}
                      className="inline-flex items-center gap-1 rounded-md border border-black/[0.08] dark:border-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap shrink-0"
                    >
                      <Brain className="h-3.5 w-3.5" />
                      同步记忆
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopy('all', currentEpisode.storyboard)}
                      className="inline-flex items-center gap-1 rounded-md border border-black/[0.08] dark:border-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap shrink-0"
                    >
                      {copiedKey === 'all' ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      复制
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadTextFile(
                          `${project.name}-第${currentEpisode.episodeNumber}集-分镜.md`,
                          currentEpisode.storyboard,
                          'text/markdown;charset=utf-8'
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-black/[0.08] dark:border-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap shrink-0"
                    >
                      <Download className="h-3.5 w-3.5" />
                      MD
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        downloadTextFile(
                          `${project.name}-第${currentEpisode.episodeNumber}集-分镜.txt`,
                          currentEpisode.storyboard,
                          'text/plain;charset=utf-8'
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-black/[0.08] dark:border-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap shrink-0"
                    >
                      <Download className="h-3.5 w-3.5" />
                      TXT
                    </button>
                    {nextEpisode && !isGenerating && (
                      <button
                        type="button"
                        onClick={handleCarryToNextEpisode}
                        className="inline-flex items-center gap-1 rounded-md border border-[#D4A853]/35 bg-[#D4A853]/10 px-2.5 py-1.5 text-xs font-medium text-[#8C6419] dark:text-[#F0CF89] hover:bg-[#D4A853]/18 transition-colors whitespace-nowrap shrink-0"
                        title={`将本集 SKILL、模型、节奏、时长、戏种带入第 ${nextEpisode.episodeNumber} 集并跳转`}
                      >
                        带入至 EP{String(nextEpisode.episodeNumber).padStart(2, '0')}
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setInspectorOpen((v) => !v)}
                  className="rounded-md border border-black/[0.08] dark:border-white/[0.1] p-1.5 text-zinc-500 dark:text-zinc-400 hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors"
                  title={inspectorOpen ? '收起参数栏' : '展开参数栏'}
                >
                  {inspectorOpen ? (
                    <PanelRightClose className="h-4 w-4" />
                  ) : (
                    <PanelRightOpen className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Output Tabs */}
            <div className="flex items-center justify-between gap-2 border-b border-black/[0.06] dark:border-white/[0.06] bg-white/50 dark:bg-[#0D0E11] px-5 py-1.5">
              <div className="flex items-center gap-1">
                {[
                  { id: 'text' as const, label: '文本' },
                  { id: 'raw' as const, label: '原文编辑' },
                  {
                    id: 'review' as const,
                    label: currentEpisode.lastReview
                      ? `审校 (${currentEpisode.lastReview.overallScore})`
                      : '审校',
                  },
                  { id: 'history' as const, label: `修订 (${currentEpisode.revisions.length})` },
                  { id: 'script' as const, label: '本集剧本' },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setOutputTab(t.id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                      outputTab === t.id
                        ? 'bg-black/[0.06] dark:bg-white/[0.09] text-[#141413] dark:text-white'
                        : 'text-zinc-500 dark:text-zinc-400 hover:text-[#141413] dark:hover:text-zinc-200'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {(outputTab === 'text' || outputTab === 'raw') && (
                  <button
                    type="button"
                    onClick={() => setCompareScript((v) => !v)}
                    className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      compareScript
                        ? 'border-[#B5852A] dark:border-[#D4A853] bg-[#D4A853]/12 text-[#8C6419] dark:text-[#F0CF89]'
                        : 'border-black/[0.08] dark:border-white/[0.09] text-zinc-500 dark:text-zinc-400 hover:text-[#141413] dark:hover:text-zinc-200'
                    }`}
                  >
                    <Columns2 className="h-3 w-3" />
                    对照剧本
                  </button>
                )}
                {outputTab === 'text' && displayedStoryboard && (
                  <div className="flex items-center gap-0.5 rounded-md border border-black/[0.07] dark:border-white/[0.08] p-0.5 shrink-0">
                    {[
                      { id: 'segments' as const, label: '分段' },
                      { id: 'rendered' as const, label: '排版' },
                      { id: 'plain' as const, label: '纯文本' },
                    ].map((modeOpt) => (
                      <button
                        key={modeOpt.id}
                        type="button"
                        onClick={() => {
                          setEditingSegIdx(null);
                          setTextRenderMode(modeOpt.id);
                        }}
                        className={`rounded px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                          textRenderMode === modeOpt.id
                            ? 'bg-black/[0.07] dark:bg-white/[0.12] text-[#141413] dark:text-white'
                            : 'text-zinc-500 dark:text-zinc-400 hover:text-[#141413] dark:hover:text-zinc-200'
                        }`}
                      >
                        {modeOpt.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Output Canvas (supports independent-scroll split view with original script) */}
            {(() => {
              const showSplit = compareScript && (outputTab === 'text' || outputTab === 'raw');

              const banners = (
                <>
                  {(isGenerating || extractingMemory) && (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-[#D4A853]/35 bg-[#D4A853]/10 px-4 py-2.5 text-xs text-[#7B5613] dark:text-[#F0CF89]">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                        <span className="truncate font-medium">
                          {extractingMemory && !isGenerating
                            ? '正在提炼本集衔接记忆并写入记忆库…'
                            : genPhase === 'checking_prev'
                              ? genStatusMsg || '正在查阅前集分镜衔接…'
                              : genStatusMsg || '正在流式输出分镜提示词…'}
                        </span>
                      </div>
                      <span className="font-mono tabular-nums text-[11px] opacity-80 shrink-0">
                        已用时 {elapsedSec}s
                      </span>
                    </div>
                  )}

                  {!isGenerating &&
                    !currentEpisode.generationParams.confirmedForEpisode &&
                    currentEpisode.status === 'pending' &&
                    currentEpisode.episodeNumber > 1 && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#D4A853]/30 bg-[#D4A853]/8 px-4 py-2.5 text-xs text-[#7B5613] dark:text-[#ECCB82]">
                        <span>
                          新一集已就绪：请在右侧参数栏重新确认本集节奏、最低时长、戏种与个人要求；开启前集衔接后将先查阅第 {currentEpisode.episodeNumber - 1} 集再创作。
                        </span>
                        <button
                          type="button"
                          onClick={() => updateParams({ confirmedForEpisode: true })}
                          className="rounded-md border border-[#D4A853]/40 px-2.5 py-1 text-[11px] font-medium hover:bg-[#D4A853]/15 whitespace-nowrap shrink-0"
                        >
                          已知悉
                        </button>
                      </div>
                    )}

                  {currentEpisode.lastContinuityBrief && !showSplit && (
                    <div className="rounded-xl border border-black/[0.06] dark:border-white/[0.07] bg-white dark:bg-[#111216] px-4 py-3 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                      <div className="mb-1 font-medium text-[#141413] dark:text-zinc-100">
                        前集衔接查阅备忘
                      </div>
                      <p className="whitespace-pre-wrap">
                        {currentEpisode.lastContinuityBrief}
                      </p>
                    </div>
                  )}
                </>
              );

              const rawEditorContent = (
                <div className={showSplit ? 'flex h-full flex-col gap-2.5 min-h-0' : 'space-y-3'}>
                  <div className="flex items-center justify-between gap-2 shrink-0">
                    <span className="text-xs text-zinc-500">
                      直接修改分镜提示词原文，文本视图将实时同步
                    </span>
                    <button
                      type="button"
                      onClick={handleSaveManualRevision}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#141413] dark:bg-[#F4F4F5] px-3 py-1.5 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
                    >
                      <Save className="h-3.5 w-3.5" />
                      存为修订版
                    </button>
                  </div>
                  <textarea
                    rows={showSplit ? undefined : 22}
                    value={displayedStoryboard}
                    readOnly={isGenerating}
                    onChange={(e) => {
                      const next = e.target.value;
                      const parsed = parseStoryboardShots(next);
                      updateEpisode(currentEpisode.id, (ep) => ({
                        ...ep,
                        storyboard: next,
                        estimatedDurationSec: parsed.totalDurationSec,
                        shotCount: parsed.shotCount,
                      }));
                    }}
                    className={`w-full rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111216] p-4 font-mono text-xs leading-relaxed text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none ${
                      showSplit ? 'flex-1 min-h-0 resize-none' : ''
                    }`}
                  />
                </div>
              );

              const textDisplayContent = displayedStoryboard ? (
                textRenderMode === 'plain' ? (
                  <div className="rounded-xl border border-black/[0.07] dark:border-white/[0.07] bg-white dark:bg-[#111216] p-6">
                    <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-7 text-[#141413] dark:text-zinc-200">
                      {displayedStoryboard}
                    </pre>
                    <div ref={streamEndRef} />
                  </div>
                ) : textRenderMode === 'rendered' ? (
                  <div className="rounded-xl border border-black/[0.07] dark:border-white/[0.07] bg-white dark:bg-[#111216] p-6 studio-prose text-[#141413] dark:text-zinc-200">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {displayedStoryboard}
                    </ReactMarkdown>
                    <div ref={streamEndRef} />
                  </div>
                ) : (
                  <div className="space-y-3">
                    {promptSegments.map((seg) => {
                      const isEditingSeg = !isGenerating && editingSegIdx === seg.index;
                      const copyKey = `seg-${seg.index}`;
                      return (
                        <div
                          key={`${seg.index}-${seg.start}`}
                          className="rounded-xl border border-black/[0.07] dark:border-white/[0.07] bg-white dark:bg-[#111216] overflow-hidden"
                        >
                          <div className="flex items-center justify-between gap-2 border-b border-black/[0.05] dark:border-white/[0.06] bg-black/[0.015] dark:bg-white/[0.02] px-4 py-2">
                            <div className="flex items-center gap-2 min-w-0 text-[11px] tabular-nums">
                              <span className="font-mono font-semibold text-[#9A6F1E] dark:text-[#D4A853] shrink-0">
                                {String(seg.index + 1).padStart(2, '0')}
                              </span>
                              <span className="truncate text-zinc-500 dark:text-zinc-400">
                                {seg.label}
                              </span>
                              <span className="font-mono text-zinc-400 dark:text-zinc-500 shrink-0">
                                {seg.content.length} 字
                              </span>
                            </div>
                            {!isGenerating && !isEditingSeg && (
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingSegIdx(seg.index);
                                    setEditingSegDraft(seg.content);
                                  }}
                                  className="inline-flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400 hover:text-[#141413] dark:hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0"
                                >
                                  <Pencil className="h-3 w-3" />
                                  编辑
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleCopy(copyKey, seg.content)}
                                  className="inline-flex items-center gap-1 text-[11px] text-zinc-500 dark:text-zinc-400 hover:text-[#B5852A] dark:hover:text-[#D4A853] transition-colors whitespace-nowrap shrink-0"
                                >
                                  {copiedKey === copyKey ? (
                                    <Check className="h-3 w-3 text-emerald-500" />
                                  ) : (
                                    <Copy className="h-3 w-3" />
                                  )}
                                  复制
                                </button>
                              </div>
                            )}
                          </div>
                          {isEditingSeg ? (
                            <div className="p-4 space-y-2.5">
                              <textarea
                                autoFocus
                                rows={Math.max(4, Math.min(18, editingSegDraft.split('\n').length + 2))}
                                value={editingSegDraft}
                                onChange={(e) => setEditingSegDraft(e.target.value)}
                                className="w-full rounded-lg border border-[#D4A853]/50 bg-[#F6F5F1] dark:bg-[#0B0C0E] p-3 font-mono text-xs leading-relaxed text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
                              />
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingSegIdx(null);
                                    setEditingSegDraft('');
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md border border-black/[0.1] dark:border-white/[0.1] px-2.5 py-1 text-xs text-zinc-600 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.05] whitespace-nowrap shrink-0"
                                >
                                  <X className="h-3 w-3" />
                                  取消
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleSaveSegmentEdit(seg)}
                                  className="inline-flex items-center gap-1 rounded-md bg-[#141413] dark:bg-[#F4F4F5] px-3 py-1 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 whitespace-nowrap shrink-0"
                                >
                                  <Save className="h-3 w-3" />
                                  保存
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="px-5 py-4 studio-prose text-[#141413] dark:text-zinc-200">
                              <ReactMarkdown remarkPlugins={[remarkGfm]}>
                                {seg.content}
                              </ReactMarkdown>
                            </div>
                          )}
                        </div>
                      );
                    })}
                    <div ref={streamEndRef} />
                  </div>
                )
              ) : (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-black/[0.1] dark:border-white/[0.1] py-24 text-center">
                  <Wand2 className="h-7 w-7 text-zinc-400" />
                  <p className="mt-3 font-display text-base font-medium text-zinc-800 dark:text-zinc-200">
                    {isGenerating
                      ? '等待模型首字输出…'
                      : `准备创作第 ${currentEpisode.episodeNumber} 集分镜`}
                  </p>
                  <p className="mt-1.5 max-w-sm text-xs leading-relaxed text-zinc-500">
                    {isGenerating
                      ? '正在按所选 SKILL 进行前置构思，收到内容后将实时流式展开'
                      : '在右侧确认 SKILL 包、模型、节奏快慢、最低时长与导演要求，点击底部「开始创作分镜」即可实时流式输出。'}
                  </p>
                </div>
              );

              if (showSplit) {
                return (
                  <div className="flex flex-1 flex-col overflow-hidden px-5 py-4 gap-3 min-h-0">
                    {banners}
                    <div className="grid flex-1 grid-cols-1 xl:grid-cols-2 gap-4 min-h-0 overflow-hidden">
                      {/* Left: Original Script Reference */}
                      <div className="flex flex-col min-h-0 overflow-hidden rounded-xl border border-black/[0.07] dark:border-white/[0.07] bg-white dark:bg-[#111216]">
                        <div className="flex items-center justify-between gap-2 border-b border-black/[0.06] dark:border-white/[0.06] px-4 py-2 shrink-0">
                          <div className="flex items-center gap-2 text-xs font-medium text-[#141413] dark:text-zinc-200 tabular-nums">
                            <span>本集剧本原文</span>
                            <span className="font-mono text-[11px] font-normal text-zinc-400">
                              {currentEpisode.rawText.length.toLocaleString()} 字
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setEditingCompareScript((v) => !v)}
                            className="text-[11px] text-[#9A6F1E] dark:text-[#D4A853] hover:underline whitespace-nowrap shrink-0"
                          >
                            {editingCompareScript ? '完成' : '编辑剧本'}
                          </button>
                        </div>
                        {editingCompareScript ? (
                          <textarea
                            value={currentEpisode.rawText}
                            onChange={(e) =>
                              updateEpisode(currentEpisode.id, (ep) => ({
                                ...ep,
                                rawText: e.target.value,
                              }))
                            }
                            placeholder="粘贴本集剧本原文…"
                            className="flex-1 min-h-0 w-full resize-none bg-transparent p-4 font-mono text-xs leading-7 text-[#141413] dark:text-zinc-200 focus:outline-none"
                          />
                        ) : (
                          <div className="flex-1 overflow-y-auto p-5 text-[13px] leading-7 text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap">
                            {currentEpisode.rawText.trim() || '本集尚未填入剧本原文，可点击右上角「编辑剧本」添加。'}
                          </div>
                        )}
                      </div>

                      {/* Right: Prompts / Raw Editor */}
                      <div className="flex flex-col min-h-0 overflow-hidden">
                        {outputTab === 'raw' ? (
                          rawEditorContent
                        ) : (
                          <div className="flex-1 overflow-y-auto pr-0.5">
                            {textDisplayContent}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              }

              return (
                <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
                  {banners}

                  {outputTab === 'script' && (
                    <textarea
                      rows={22}
                      value={currentEpisode.rawText}
                      onChange={(e) =>
                        updateEpisode(currentEpisode.id, (ep) => ({
                          ...ep,
                          rawText: e.target.value,
                        }))
                      }
                      placeholder="粘贴本集剧本原文…"
                      className="w-full rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111216] p-4 font-mono text-xs leading-relaxed text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
                    />
                  )}

                  {outputTab === 'history' && (
                    <div className="space-y-2.5">
                      {currentEpisode.revisions.length === 0 ? (
                        <div className="py-16 text-center text-xs text-zinc-500">
                          暂无历史修订版本
                        </div>
                      ) : (
                        currentEpisode.revisions.map((rev) => (
                          <div
                            key={rev.id}
                            className="flex items-center justify-between gap-4 rounded-xl border border-black/[0.07] dark:border-white/[0.07] bg-white dark:bg-[#111216] px-4 py-3"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-[#141413] dark:text-zinc-100">
                                {rev.label}
                              </div>
                              <div className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                                {new Date(rev.createdAt).toLocaleString()} · {rev.model} · {rev.skillName}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const parsed = parseStoryboardShots(rev.content);
                                updateEpisode(currentEpisode.id, (ep) => ({
                                  ...ep,
                                  storyboard: rev.content,
                                  estimatedDurationSec: parsed.totalDurationSec,
                                  shotCount: parsed.shotCount,
                                }));
                                setOutputTab('text');
                                onNotify(`已恢复至版本：${rev.label}`, 'ok');
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-black/[0.1] dark:border-white/[0.1] px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              恢复
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {outputTab === 'review' && (
                    <EpisodeReviewPanel
                      project={project}
                      episode={currentEpisode}
                      provider={activeProvider}
                      memoryContext={buildMemoryPromptContext()}
                      prevEpisodeStoryboard={previousEpisode?.storyboard || ''}
                      skillBundle={activeSkillBundle?.bundle || ''}
                      onUpdateEpisode={(updater) => updateEpisode(currentEpisode.id, updater)}
                      onNotify={onNotify}
                      onJumpTab={(nextTab) => setOutputTab(nextTab)}
                    />
                  )}

                  {outputTab === 'raw' && rawEditorContent}
                  {outputTab === 'text' && textDisplayContent}
                </div>
              );
            })()}

            {/* Docked AI Revise Bar */}
            {currentEpisode.storyboard && !isGenerating && (
              <div className="flex items-center gap-2.5 border-t border-black/[0.07] dark:border-white/[0.07] bg-white/80 dark:bg-[#0D0E11] px-5 py-3">
                <input
                  type="text"
                  value={reviseInput}
                  onChange={(e) => setReviseInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && reviseInput.trim()) {
                      executeStream('revise', reviseInput.trim());
                    }
                  }}
                  placeholder="输入修改指令，例如：强化第3段动作细节、调整镜头节奏或扩充到110秒以上…"
                  className="flex-1 min-w-0 rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#121418] px-3 py-2 text-xs text-[#141413] dark:text-zinc-100 placeholder:text-zinc-400 focus:border-[#D4A853] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!reviseInput.trim()}
                  onClick={() => executeStream('revise', reviseInput.trim())}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#141413] dark:bg-[#F4F4F5] px-4 py-2 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 disabled:opacity-40 transition-opacity whitespace-nowrap shrink-0"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  AI 修订
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Pane 3: Right Director Parameters Inspector (Always side-by-side on PC!) */}
      {sidebarTab !== 'memory' && currentEpisode && inspectorOpen && (
        <aside className="flex w-[328px] shrink-0 flex-col border-l border-black/[0.07] dark:border-white/[0.07] bg-white dark:bg-[#0F1013]">
          <div className="border-b border-black/[0.06] dark:border-white/[0.06] px-4 py-3">
            <h3 className="text-xs font-semibold tracking-wide text-[#141413] dark:text-zinc-100">
              本集创作参数
            </h3>
            <p className="mt-0.5 text-[11px] text-zinc-500">
              切换集数后请重新核对节奏与要求
            </p>
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
            {/* Skill */}
            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                SKILL 技能包
              </label>
              <select
                value={activeSkill?.id || ''}
                onChange={(e) => {
                  setShowSkillFiles(false);
                  updateParams({ skillId: e.target.value });
                }}
                className="w-full rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#14161B] px-2.5 py-2 text-xs text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
              >
                {skills.length === 0 ? (
                  <option value="">暂无可用 SKILL 包</option>
                ) : (
                  skills.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}（v{s.version}）
                    </option>
                  ))
                )}
              </select>
              {activeSkill && activeSkillBundle ? (
                <div className="space-y-1 text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                  <div className="flex items-center justify-between gap-2 tabular-nums">
                    <span className="truncate">
                      已挂载：{activeSkillBundle.includedFiles.length} 个文件 ·{' '}
                      {activeSkillBundle.totalChars.toLocaleString()} 字
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowSkillFiles((v) => !v)}
                      className="text-[#9A6F1E] dark:text-[#D4A853] hover:underline whitespace-nowrap shrink-0"
                    >
                      {showSkillFiles ? '收起' : '查看文件'}
                    </button>
                  </div>
                  {skillFellBack && (
                    <div className="text-amber-600 dark:text-amber-400">
                      原选 SKILL 已不存在，已自动切换至当前技能包
                    </div>
                  )}
                  {activeSkillBundle.truncated && (
                    <div className="text-amber-600 dark:text-amber-400">
                      技能包体积较大，已按优先级载入前{' '}
                      {activeSkillBundle.totalChars.toLocaleString()} 字
                    </div>
                  )}
                  {showSkillFiles && (
                    <div className="max-h-36 overflow-y-auto rounded-lg border border-black/[0.07] dark:border-white/[0.07] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-2.5 py-2 space-y-0.5 font-mono text-[10px]">
                      {activeSkillBundle.includedFiles.map((fp) => (
                        <div
                          key={fp}
                          className={
                            fp === activeSkillBundle.entryPath
                              ? 'truncate text-[#9A6F1E] dark:text-[#D4A853] font-medium'
                              : 'truncate text-zinc-500 dark:text-zinc-400'
                          }
                          title={fp}
                        >
                          {fp === activeSkillBundle.entryPath ? `${fp}（主入口）` : fp}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-[11px] text-amber-600 dark:text-amber-400">
                  未挂载 SKILL，将使用通用分镜提示词规范
                </div>
              )}
            </div>

            {/* Provider & Model */}
            <div className="space-y-2">
              <label className="block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                API 通道与模型
              </label>
              <select
                value={activeProvider?.id || ''}
                onChange={(e) => {
                  const nextProv = apiProviders.find((p) => p.id === e.target.value);
                  if (nextProv) {
                    updateParams({
                      providerId: nextProv.id,
                      model: nextProv.model,
                    });
                  }
                }}
                className="w-full rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#14161B] px-2.5 py-2 text-xs text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
              >
                {apiProviders.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                list="inspector-models"
                value={currentEpisode.generationParams.model || activeProvider?.model || ''}
                onChange={(e) => updateParams({ model: e.target.value })}
                placeholder="输入模型 ID"
                className="w-full rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#14161B] px-2.5 py-2 font-mono text-xs text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
              />
              <datalist id="inspector-models">
                {(activeProvider?.availableModels || []).map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
              {activeProvider?.type === 'gemini-managed' &&
                (currentEpisode.generationParams.model || activeProvider.model) ===
                  'gemini-helium' && (
                  <button
                    type="button"
                    onClick={() => updateParams({ model: 'gemini-3.5-flash-lite' })}
                    className="w-full rounded-md border border-[#D4A853]/35 bg-[#D4A853]/10 px-2.5 py-1.5 text-left text-[11px] text-[#8C6419] dark:text-[#ECCB82] hover:bg-[#D4A853]/20 transition-colors"
                  >
                    提示：当前模型响应较慢，点击切换为极速 gemini-3.5-flash-lite
                  </button>
                )}

              {/* Collapsible Advanced Model Controls */}
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setShowAdvancedModel((v) => !v)}
                  className="flex w-full items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400 hover:text-[#141413] dark:hover:text-zinc-200 transition-colors"
                >
                  <span>高级模型参数</span>
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums text-[10px] opacity-80">
                    {typeof currentEpisode.generationParams.temperature === 'number' ||
                    typeof currentEpisode.generationParams.maxOutputTokens === 'number'
                      ? `${typeof currentEpisode.generationParams.temperature === 'number' ? `T=${currentEpisode.generationParams.temperature.toFixed(1)}` : 'T=默认'} · ${currentEpisode.generationParams.maxOutputTokens || '自动'}`
                      : '默认'}
                    {showAdvancedModel ? (
                      <ChevronUp className="h-3 w-3" />
                    ) : (
                      <ChevronDown className="h-3 w-3" />
                    )}
                  </span>
                </button>

                {showAdvancedModel && (
                  <div className="mt-2.5 space-y-3 rounded-lg border border-black/[0.07] dark:border-white/[0.07] bg-[#F6F5F1] dark:bg-[#0B0C0E] p-3">
                    <div>
                      <div className="mb-1 flex items-center justify-between text-[11px]">
                        <span className="text-zinc-500 dark:text-zinc-400">创意温度</span>
                        <div className="flex items-center gap-2">
                          <span className="font-mono tabular-nums text-[#9A6F1E] dark:text-[#D4A853]">
                            {typeof currentEpisode.generationParams.temperature === 'number'
                              ? currentEpisode.generationParams.temperature.toFixed(1)
                              : '默认'}
                          </span>
                          {typeof currentEpisode.generationParams.temperature === 'number' && (
                            <button
                              type="button"
                              onClick={() => updateParams({ temperature: undefined })}
                              className="text-[10px] text-zinc-400 hover:text-zinc-200"
                            >
                              重置
                            </button>
                          )}
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={2}
                        step={0.1}
                        value={currentEpisode.generationParams.temperature ?? 0.7}
                        onChange={(e) =>
                          updateParams({ temperature: Number(e.target.value) })
                        }
                        className="w-full accent-[#D4A853]"
                      />
                      <div className="mt-0.5 text-[10px] text-zinc-400">
                        低值更稳健贴合规则，高值更有画面创意
                      </div>
                    </div>

                    <div>
                      <div className="mb-1.5 flex items-center justify-between text-[11px]">
                        <span className="text-zinc-500 dark:text-zinc-400">最大输出长度</span>
                        <span className="font-mono tabular-nums text-[#9A6F1E] dark:text-[#D4A853]">
                          {currentEpisode.generationParams.maxOutputTokens || '自动'}
                        </span>
                      </div>
                      <div className="grid grid-cols-4 gap-1">
                        {[
                          { label: '自动', val: undefined },
                          { label: '4K', val: 4096 },
                          { label: '8K', val: 8192 },
                          { label: '16K', val: 16384 },
                        ].map((opt) => {
                          const active =
                            currentEpisode.generationParams.maxOutputTokens === opt.val;
                          return (
                            <button
                              key={opt.label}
                              type="button"
                              onClick={() => updateParams({ maxOutputTokens: opt.val })}
                              className={`rounded py-1 font-mono text-[10px] tabular-nums transition-colors ${
                                active
                                  ? 'bg-[#D4A853]/18 text-[#8C6419] dark:text-[#F0CF89] font-medium'
                                  : 'bg-black/[0.04] dark:bg-white/[0.05] text-zinc-500 dark:text-zinc-400 hover:text-[#141413] dark:hover:text-white'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Min Duration */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  最低时长要求
                </label>
                <span className="font-mono text-xs font-semibold tabular-nums text-[#9A6F1E] dark:text-[#D4A853]">
                  {currentEpisode.generationParams.minDurationSec}s
                </span>
              </div>
              <input
                type="range"
                min={30}
                max={300}
                step={5}
                value={currentEpisode.generationParams.minDurationSec}
                onChange={(e) => updateParams({ minDurationSec: Number(e.target.value) })}
                className="w-full accent-[#D4A853]"
              />
              <div className="mt-2 grid grid-cols-4 gap-1.5">
                {[60, 90, 120, 180].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => updateParams({ minDurationSec: preset })}
                    className={`rounded-md py-1 font-mono text-[11px] tabular-nums transition-colors ${
                      currentEpisode.generationParams.minDurationSec === preset
                        ? 'bg-[#D4A853]/18 text-[#8C6419] dark:text-[#F0CF89] font-medium'
                        : 'bg-black/[0.04] dark:bg-white/[0.05] text-zinc-500 dark:text-zinc-400 hover:text-[#141413] dark:hover:text-white'
                    }`}
                  >
                    {preset}s
                  </button>
                ))}
              </div>
            </div>

            {/* Pacing */}
            <div>
              <label className="mb-1.5 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                本集节奏快慢
              </label>
              <div className="flex flex-wrap gap-1.5">
                {PACING_LEVELS.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    title={`${p.hint}（${p.shotAvg}）`}
                    onClick={() => updateParams({ pacing: p.value as PacingLevel })}
                    className={`rounded-md border px-2.5 py-1 text-xs transition-colors whitespace-nowrap shrink-0 ${
                      currentEpisode.generationParams.pacing === p.value
                        ? 'border-[#B5852A] dark:border-[#D4A853] bg-[#D4A853]/12 text-[#8C6419] dark:text-[#F0CF89] font-medium'
                        : 'border-black/[0.08] dark:border-white/[0.08] text-zinc-600 dark:text-zinc-400 hover:text-[#141413] dark:hover:text-zinc-200'
                    }`}
                  >
                    {p.value}
                  </button>
                ))}
              </div>
            </div>

            {/* Drama Type */}
            <div>
              <label className="mb-1.5 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                剧情戏种分类
              </label>
              <div className="flex flex-wrap gap-1.5">
                {DRAMA_TYPES.map((dt) => (
                  <button
                    key={dt}
                    type="button"
                    onClick={() => updateParams({ dramaType: dt as DramaType })}
                    className={`rounded-md border px-2 py-1 text-xs transition-colors whitespace-nowrap shrink-0 ${
                      currentEpisode.generationParams.dramaType === dt
                        ? 'border-[#B5852A] dark:border-[#D4A853] bg-[#D4A853]/12 text-[#8C6419] dark:text-[#F0CF89] font-medium'
                        : 'border-black/[0.08] dark:border-white/[0.08] text-zinc-600 dark:text-zinc-400 hover:text-[#141413] dark:hover:text-zinc-200'
                    }`}
                  >
                    {dt}
                  </button>
                ))}
              </div>
            </div>

            {/* Custom Instructions */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  个人导演要求
                </label>
                <button
                  type="button"
                  onClick={() => setShowKnowledgePicker(true)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#B5852A] dark:text-[#D4A853] hover:underline"
                >
                  <BookOpen className="h-3 w-3" />
                  插入运镜
                </button>
              </div>
              <textarea
                rows={4}
                value={currentEpisode.generationParams.customInstructions}
                onChange={(e) => updateParams({ customInstructions: e.target.value })}
                placeholder="例如：开场前3秒高空俯冲入场；打戏高潮加入子弹时间环绕与黑白闪帧…"
                className="w-full rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#14161B] px-3 py-2 text-xs leading-relaxed text-[#141413] dark:text-zinc-100 placeholder:text-zinc-400 focus:border-[#D4A853] focus:outline-none"
              />
            </div>

            {/* Continuity & Auto Memory */}
            <div className="space-y-2.5 border-t border-black/[0.06] dark:border-white/[0.06] pt-4 text-xs">
              {previousEpisode && (
                <label className="flex cursor-pointer items-start gap-2 text-zinc-600 dark:text-zinc-300 leading-snug">
                  <input
                    type="checkbox"
                    checked={currentEpisode.generationParams.checkPrevEpisode}
                    onChange={(e) =>
                      updateParams({ checkPrevEpisode: e.target.checked })
                    }
                    className="mt-0.5 h-3.5 w-3.5 accent-[#D4A853]"
                  />
                  <span>先查阅第 {previousEpisode.episodeNumber} 集分镜提示词再创作</span>
                </label>
              )}
              <label className="flex cursor-pointer items-start gap-2 text-zinc-600 dark:text-zinc-300 leading-snug">
                <input
                  type="checkbox"
                  checked={autoExtractMemory}
                  onChange={(e) => setAutoExtractMemory(e.target.checked)}
                  className="mt-0.5 h-3.5 w-3.5 accent-[#D4A853]"
                />
                <span>完成后自动写入项目记忆库</span>
              </label>
              {nextEpisode && (
                <label className="flex cursor-pointer items-start gap-2 text-zinc-600 dark:text-zinc-300 leading-snug">
                  <input
                    type="checkbox"
                    checked={autoCarryOverNext}
                    onChange={(e) => setAutoCarryOverNext(e.target.checked)}
                    className="mt-0.5 h-3.5 w-3.5 accent-[#D4A853]"
                  />
                  <span>完成后自动带入参数至第 {nextEpisode.episodeNumber} 集</span>
                </label>
              )}

              {previousEpisode?.storyboard && (
                <button
                  type="button"
                  onClick={() => setShowPrevPreview((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-[#D4A853]"
                >
                  <Eye className="h-3 w-3" />
                  {showPrevPreview ? '收起上集结尾' : '预览上集结尾分镜'}
                </button>
              )}

              {showPrevPreview && previousEpisode?.storyboard && (
                <div className="max-h-40 overflow-y-auto rounded-lg border border-black/[0.07] dark:border-white/[0.07] bg-[#F6F5F1] dark:bg-[#0B0C0E] p-2.5 font-mono text-[10px] leading-relaxed text-zinc-500 dark:text-zinc-400 whitespace-pre-wrap">
                  {previousEpisode.storyboard.slice(-1500)}
                </div>
              )}
            </div>
          </div>

          {/* Pinned Generate CTA */}
          <div className="border-t border-black/[0.07] dark:border-white/[0.07] p-4">
            {isGenerating ? (
              <button
                type="button"
                onClick={handleStopGeneration}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-red-600 py-2.5 text-xs font-medium text-white hover:bg-red-500 transition-colors"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                停止生成（{elapsedSec}s）
              </button>
            ) : (
              <button
                type="button"
                onClick={() => executeStream('generate')}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#141413] dark:bg-[#F4F4F5] py-2.5 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 transition-opacity"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                {currentEpisode.storyboard ? '重新生成本集分镜' : '开始创作分镜'}
              </button>
            )}
          </div>
        </aside>
      )}

      <KnowledgePickerModal
        open={showKnowledgePicker}
        entries={knowledgeEntries}
        onClose={() => setShowKnowledgePicker(false)}
        onInsert={(snippet) => {
          if (!currentEpisode) return;
          const prev = currentEpisode.generationParams.customInstructions.trim();
          updateParams({
            customInstructions: prev ? `${prev}\n${snippet}` : snippet,
          });
          onNotify('已插入运镜词条到本集要求', 'ok');
        }}
      />

      {showSearchModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={() => setShowSearchModal(false)}
        >
          <div
            className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#0D0E11] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-black/[0.07] dark:border-white/[0.07] bg-white dark:bg-[#111216] px-5 py-3.5">
              <div>
                <h2 className="font-display text-base font-semibold text-[#141413] dark:text-[#F4F4F5]">
                  跨集全局搜索与批量替换
                </h2>
                <p className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                  批量修改角色名、术语或提示词片段，涉及的分镜稿将自动存入修订记录
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowSearchModal(false)}
                className="rounded-md p-1.5 text-zinc-400 hover:bg-black/[0.05] dark:hover:bg-white/[0.06]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              <GlobalSearchReplacePanel
                project={project}
                defaultArcId="all"
                onUpdateProject={onUpdateProject}
                onJumpToEpisode={(epId) => {
                  setSelectedEpId(epId);
                  setShowSearchModal(false);
                }}
                onNotify={onNotify}
              />
            </div>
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
    </div>
  );
}
