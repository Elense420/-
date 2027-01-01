import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  CheckSquare,
  Download,
  ImagePlus,
  Loader2,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ApiProviderConfig,
  AspectRatio,
  DramaType,
  Project,
  ProjectStyle,
  SkillPackage,
} from '../types/studio';
import {
  extractMemoryFromBios,
  readUploadedScriptFile,
  splitScriptLocally,
} from '../lib/scriptParser';
import {
  ensureProjectArcs,
  exportProjectsJsonBundle,
  parseImportedProjectsJson,
} from '../lib/arcHelpers';
import { SAMPLE_PROJECT_TEMPLATE } from '../data/seedSkills';
import { ConfirmModal } from './ConfirmModal';

const HERO_IMAGE = '/src/assets/images/studio_hero_backdrop_1798807260112.jpg';
export const COVER_3D = '/src/assets/images/cover_3d_xianxia_1798807259853.jpg';
export const COVER_LIVE = '/src/assets/images/cover_liveaction_noir_1798807266076.jpg';

export async function compressCoverImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('请选择图片文件（JPG / PNG / WebP 等）');
  }
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });

  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const maxW = 960;
      const scale = img.width > maxW ? maxW / img.width : 1;
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(rawDataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve(canvas.toDataURL('image/jpeg', 0.84));
    };
    img.onerror = () => reject(new Error('无法解析该图片格式'));
    img.src = rawDataUrl;
  });
}

interface ProjectsViewProps {
  projects: Project[];
  skills: SkillPackage[];
  apiProviders: ApiProviderConfig[];
  onOpenProject: (projectId: string) => void;
  onCreateProject: (project: Project) => void;
  onUpdateProject: (project: Project) => void;
  onDeleteProject: (projectId: string) => void;
  onImportProjects: (projects: Project[]) => void;
  onNotify: (message: string, tone?: 'ok' | 'warn' | 'error') => void;
  externalCreateTrigger?: number;
}

export function ProjectsView({
  projects,
  skills,
  apiProviders,
  onOpenProject,
  onCreateProject,
  onUpdateProject,
  onDeleteProject,
  onImportProjects,
  onNotify,
  externalCreateTrigger,
}: ProjectsViewProps) {
  const [search, setSearch] = useState('');
  const [styleFilter, setStyleFilter] = useState<'全部' | ProjectStyle>('全部');
  const [ratioFilter, setRatioFilter] = useState<'全部' | AspectRatio>('全部');
  const [showCreate, setShowCreate] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const importProjectInputRef = useRef<HTMLInputElement | null>(null);

  const lastTriggerRef = useRef(externalCreateTrigger || 0);
  useEffect(() => {
    if (
      typeof externalCreateTrigger === 'number' &&
      externalCreateTrigger !== lastTriggerRef.current
    ) {
      lastTriggerRef.current = externalCreateTrigger;
      setShowCreate(true);
    }
  }, [externalCreateTrigger]);

  // Project Initiation Form
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [style, setStyle] = useState<ProjectStyle>('3D漫');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('9:16');
  const [outline, setOutline] = useState('');
  const [charactersBio, setCharactersBio] = useState('');
  const [rawScript, setRawScript] = useState('');
  const [coverImage, setCoverImage] = useState('');
  const [useAiSplit, setUseAiSplit] = useState(false);
  const [creating, setCreating] = useState(false);
  const [readingFile, setReadingFile] = useState(false);
  const [coverTargetProjectId, setCoverTargetProjectId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const createCoverInputRef = useRef<HTMLInputElement | null>(null);
  const cardCoverInputRef = useRef<HTMLInputElement | null>(null);

  const defaultProvider = useMemo(
    () => apiProviders.find((p) => p.isDefault) || apiProviders[0],
    [apiProviders]
  );
  const defaultSkill = useMemo(() => skills[0], [skills]);

  const totalEpisodes = useMemo(
    () => projects.reduce((sum, p) => sum + p.episodes.length, 0),
    [projects]
  );
  const totalCompleted = useMemo(
    () =>
      projects.reduce(
        (sum, p) => sum + p.episodes.filter((e) => e.storyboard.trim().length > 0).length,
        0
      ),
    [projects]
  );
  const totalAnchors = useMemo(
    () =>
      projects.reduce(
        (sum, p) => sum + p.memory.characters.length + p.memory.scenes.length,
        0
      ),
    [projects]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...projects]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .filter((p) => {
        if (styleFilter !== '全部' && p.style !== styleFilter) return false;
        if (ratioFilter !== '全部' && p.aspectRatio !== ratioFilter) return false;
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          p.outline.toLowerCase().includes(q)
        );
      });
  }, [projects, search, styleFilter, ratioFilter]);

  const resetForm = () => {
    setName('');
    setDescription('');
    setStyle('3D漫');
    setAspectRatio('9:16');
    setOutline('');
    setCharactersBio('');
    setRawScript('');
    setCoverImage('');
    setUseAiSplit(false);
  };

  const handleUploadCardCover = async (file: File, projectId: string) => {
    const target = projects.find((p) => p.id === projectId);
    if (!target) return;
    try {
      const dataUrl = await compressCoverImage(file);
      onUpdateProject({
        ...target,
        coverImage: dataUrl,
        updatedAt: Date.now(),
      });
      onNotify(`已更新「${target.name}」的封面图片`, 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '封面上传失败', 'error');
    }
  };

  const handleUploadCreateCover = async (file: File) => {
    try {
      const dataUrl = await compressCoverImage(file);
      setCoverImage(dataUrl);
      onNotify('已选择自定义封面图片', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '封面上传失败', 'error');
    }
  };

  const handleImportProjectsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const raw = await file.text();
      const imported = parseImportedProjectsJson(raw);
      if (imported.length === 0) {
        onNotify('未在该 JSON 文件中找到可导入的项目', 'warn');
        return;
      }
      onImportProjects(imported);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '导入项目 JSON 失败', 'error');
    }
  };

  const toggleSelected = (projectId: string) => {
    setSelectedIds((prev) =>
      prev.includes(projectId) ? prev.filter((id) => id !== projectId) : [...prev, projectId]
    );
  };

  const handleExportSelected = () => {
    const targets = projects.filter((p) => selectedIds.includes(p.id));
    if (targets.length === 0) {
      onNotify('请先勾选至少一个要导出的项目', 'warn');
      return;
    }
    exportProjectsJsonBundle(targets);
    onNotify(`已导出 ${targets.length} 个项目 JSON 文件`, 'ok');
    setSelectMode(false);
    setSelectedIds([]);
  };

  const handleLoadSample = () => {
    setName(SAMPLE_PROJECT_TEMPLATE.name);
    setDescription(SAMPLE_PROJECT_TEMPLATE.description);
    setStyle(SAMPLE_PROJECT_TEMPLATE.style);
    setAspectRatio(SAMPLE_PROJECT_TEMPLATE.aspectRatio);
    setOutline(SAMPLE_PROJECT_TEMPLATE.outline);
    setCharactersBio(SAMPLE_PROJECT_TEMPLATE.charactersBio);
    setRawScript(SAMPLE_PROJECT_TEMPLATE.rawScript);
    onNotify('已填入示例一卡剧本资料，点击立项即可自动拆集体验', 'ok');
  };

  const handleUploadScript = async (
    e: React.ChangeEvent<HTMLInputElement>,
    target: 'script' | 'outline' | 'characters'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setReadingFile(true);
    try {
      const content = await readUploadedScriptFile(file);
      if (target === 'script') setRawScript(content);
      if (target === 'outline') setOutline(content);
      if (target === 'characters') setCharactersBio(content);
      onNotify(`已读取文档 ${file.name}`, 'ok');
    } catch {
      onNotify('读取文档失败，请确认为 .txt / .md / .docx 文件', 'error');
    } finally {
      setReadingFile(false);
      e.target.value = '';
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      onNotify('请输入项目（剧本）名称', 'warn');
      return;
    }
    if (!rawScript.trim()) {
      onNotify('请粘贴或上传一卡（前十集）剧本原文文档', 'warn');
      return;
    }

    setCreating(true);
    try {
      const skillId = defaultSkill?.id || '';
      const providerId = defaultProvider?.id || '';
      const model = defaultProvider?.model || 'gemini-3.5-flash-lite';
      const now = Date.now();

      let episodes = splitScriptLocally(rawScript, skillId, providerId, model);
      let memory = extractMemoryFromBios(outline, charactersBio);

      if (useAiSplit && defaultProvider) {
        try {
          const resp = await fetch('/api/script/analyze', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              provider: defaultProvider,
              projectName: name.trim(),
              style,
              aspectRatio,
              outline,
              characters: charactersBio,
              rawScript,
            }),
          });
          const data = (await resp.json()) as {
            ok?: boolean;
            error?: string;
            data?: {
              episodes?: Array<{
                episodeNumber?: number;
                title?: string;
                dramaType?: DramaType;
                secondaryTags?: string[];
                summary?: string;
                characters?: string[];
                scenes?: string[];
                suggestedPacing?: Project['episodes'][number]['generationParams']['pacing'];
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
            episodes = data.data.episodes.map((ep, idx) => {
              const epNum = Number(ep.episodeNumber) || idx + 1;
              return {
                id: `ep-${epNum}-${Math.random().toString(36).slice(2, 8)}`,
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
                  checkPrevEpisode: epNum > 1,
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
              if (data.data.memoryAnchors.characters?.length) {
                memory.characters = data.data.memoryAnchors.characters.map((c) => ({
                  id: `char-${Math.random().toString(36).slice(2, 8)}`,
                  name: c.name,
                  appearance: c.appearance,
                  temperament: c.temperament || '',
                  locked: true,
                }));
              }
              if (data.data.memoryAnchors.scenes?.length) {
                memory.scenes = data.data.memoryAnchors.scenes.map((s) => ({
                  id: `scene-${Math.random().toString(36).slice(2, 8)}`,
                  name: s.name,
                  visualStyle: s.visualStyle,
                  locked: true,
                }));
              }
              if (data.data.memoryAnchors.props?.length) {
                memory.props = data.data.memoryAnchors.props.map((pr) => ({
                  id: `prop-${Math.random().toString(36).slice(2, 8)}`,
                  name: pr.name,
                  description: pr.description,
                  status: '初始状态',
                }));
              }
            }
            onNotify(`AI 智能拆解完成：共拆出 ${episodes.length} 集并提取视觉记忆锚点`, 'ok');
          } else {
            onNotify(
              `AI 拆集未返回结果（${data.error || '请检查 API 连通性'}），已切换为本地规则拆集`,
              'warn'
            );
          }
        } catch {
          onNotify('AI 拆集请求失败，已自动回退为本地规则精准拆集', 'warn');
        }
      } else {
        onNotify(`立项成功：已自动拆出 ${episodes.length} 集并初始化项目记忆库`, 'ok');
      }

      const baseProject: Project = {
        id: `proj-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: name.trim(),
        description: description.trim(),
        style,
        aspectRatio,
        ...(coverImage ? { coverImage } : {}),
        outline: outline.trim(),
        charactersBio: charactersBio.trim(),
        rawScriptFull: rawScript.trim(),
        episodes,
        memory,
        createdAt: now,
        updatedAt: now,
      };
      const normalized = ensureProjectArcs(baseProject);
      const project: Project = {
        ...baseProject,
        arcs: normalized.arcs,
        episodes: normalized.episodes,
      };

      onCreateProject(project);
      resetForm();
      setShowCreate(false);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-6xl px-6 py-6 space-y-8">
        {/* Cinematic Studio Hero */}
        <section className="relative overflow-hidden rounded-2xl border border-black/[0.08] dark:border-white/[0.08] bg-[#101114] min-h-[210px] flex items-end">
          <img
            src={HERO_IMAGE}
            alt="导演审片与分镜工作台"
            referrerPolicy="no-referrer"
            className="absolute inset-0 h-full w-full object-cover object-center opacity-70"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0B0C0E]/95 via-[#0B0C0E]/55 to-[#0B0C0E]/20" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0B0C0E]/85 via-[#0B0C0E]/35 to-transparent" />

          <div className="relative z-10 flex w-full flex-wrap items-end justify-between gap-6 p-7 md:p-8">
            <div className="max-w-xl">
              <h1 className="font-display text-2xl md:text-3xl font-semibold tracking-wide text-white leading-tight">
                AI漫剧分镜提示词创作台
              </h1>
              <p className="mt-2.5 text-sm leading-relaxed text-zinc-300">
                以剧本立项统筹一卡集数，结合多文件 SKILL 规范、长期视觉记忆与跨集衔接核查，输出可直接投产的分镜提示词。
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-3 text-xs text-zinc-400 tabular-nums">
                <span>项目 {projects.length} 个</span>
                <span aria-hidden="true">·</span>
                <span>已完成分镜 {totalCompleted}/{totalEpisodes} 集</span>
                <span aria-hidden="true">·</span>
                <span>锁定记忆锚点 {totalAnchors} 项</span>
                <span aria-hidden="true">·</span>
                <span>技能包 {skills.length} 套</span>
              </div>
            </div>

            {projects.length === 0 && (
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => importProjectInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-4 py-2 text-xs font-medium text-white backdrop-blur-sm hover:bg-white/20 transition-colors whitespace-nowrap shrink-0"
                >
                  <Upload className="h-3.5 w-3.5" />
                  导入项目 JSON
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleLoadSample();
                    setShowCreate(true);
                  }}
                  className="rounded-lg border border-white/25 bg-white/10 px-4 py-2 text-xs font-medium text-white backdrop-blur-sm hover:bg-white/20 transition-colors whitespace-nowrap shrink-0"
                >
                  载入示例剧本
                </button>
                <button
                  type="button"
                  onClick={() => setShowCreate(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#F4F4F5] px-4 py-2 text-xs font-medium text-[#0B0C0E] hover:bg-white transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  立即项目立项
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Filter & Search Bar */}
        {projects.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-black/[0.07] dark:border-white/[0.07] pb-4">
            <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0">
              <div className="relative w-full max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索项目名或大纲…"
                  className="w-full rounded-lg border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#121418] py-1.5 pl-9 pr-3 text-xs text-[#141413] dark:text-zinc-100 placeholder:text-zinc-400 focus:border-[#D4A853] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-1 rounded-lg bg-black/[0.04] dark:bg-white/[0.05] p-1">
                {(['全部', '3D漫', '仿真人'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setStyleFilter(s)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      styleFilter === s
                        ? 'bg-white dark:bg-[#23262E] text-[#141413] dark:text-white shadow-sm'
                        : 'text-zinc-500 dark:text-zinc-400 hover:text-[#141413] dark:hover:text-zinc-200'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 rounded-lg bg-black/[0.04] dark:bg-white/[0.05] p-1">
                {(['全部', '9:16', '16:9'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRatioFilter(r)}
                    className={`rounded-md px-2.5 py-1 font-mono text-xs font-medium tabular-nums transition-colors whitespace-nowrap shrink-0 ${
                      ratioFilter === r
                        ? 'bg-white dark:bg-[#23262E] text-[#141413] dark:text-white shadow-sm'
                        : 'text-zinc-500 dark:text-zinc-400 hover:text-[#141413] dark:hover:text-zinc-200'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {selectMode ? (
                <>
                  <span className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums whitespace-nowrap shrink-0">
                    已选 {selectedIds.length} 项
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedIds(
                        selectedIds.length === filtered.length
                          ? []
                          : filtered.map((p) => p.id)
                      )
                    }
                    className="rounded-md border border-black/[0.1] dark:border-white/[0.1] px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
                  >
                    {selectedIds.length === filtered.length && filtered.length > 0
                      ? '取消全选'
                      : '全选'}
                  </button>
                  <button
                    type="button"
                    onClick={handleExportSelected}
                    className="inline-flex items-center gap-1.5 rounded-md bg-[#141413] dark:bg-[#F4F4F5] px-3 py-1.5 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" />
                    导出所选 JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectMode(false);
                      setSelectedIds([]);
                    }}
                    className="rounded-md border border-black/[0.1] dark:border-white/[0.1] px-2.5 py-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:text-[#141413] dark:hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0"
                  >
                    取消
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => importProjectInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-md border border-black/[0.1] dark:border-white/[0.1] px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    导入项目
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectMode(true);
                      setSelectedIds([]);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-black/[0.1] dark:border-white/[0.1] px-2.5 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" />
                    批量导出
                  </button>
                  <span className="ml-1 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums whitespace-nowrap shrink-0">
                    共 {filtered.length} 个项目
                  </span>
                </>
              )}
            </div>
          </div>
        )}

        {/* Project Film Cards Grid */}
        {projects.length === 0 ? (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div
              onClick={() => {
                handleLoadSample();
                setShowCreate(true);
              }}
              className="group relative cursor-pointer overflow-hidden rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-[#121418] aspect-[16/9]"
            >
              <img
                src={COVER_3D}
                alt="3D国漫示范风格"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 p-5">
                <div className="text-xs text-zinc-300 tabular-nums">
                  3D漫 · 9:16 · 内置示例一卡剧本
                </div>
                <div className="mt-1 flex items-center justify-between">
                  <h3 className="font-display text-lg font-semibold text-white">
                    载入《霜刃问心》快速体验
                  </h3>
                  <ArrowUpRight className="h-4 w-4 text-[#D4A853]" />
                </div>
              </div>
            </div>

            <div
              onClick={() => {
                setStyle('仿真人');
                setAspectRatio('9:16');
                setShowCreate(true);
              }}
              className="group relative cursor-pointer overflow-hidden rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-[#121418] aspect-[16/9]"
            >
              <img
                src={COVER_LIVE}
                alt="仿真人写实示范风格"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/35 to-transparent" />
              <div className="absolute inset-x-0 bottom-0 p-5">
                <div className="text-xs text-zinc-300 tabular-nums">
                  仿真人 · 9:16 或 16:9 · 从零导入剧本
                </div>
                <div className="mt-1 flex items-center justify-between">
                  <h3 className="font-display text-lg font-semibold text-white">
                    新建自己的漫剧项目立项
                  </h3>
                  <Plus className="h-4 w-4 text-[#D4A853]" />
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {filtered.map((project) => {
              const completedCount = project.episodes.filter(
                (ep) => ep.status === 'completed' || ep.storyboard.trim().length > 0
              ).length;
              const progressPct =
                project.episodes.length > 0
                  ? Math.round((completedCount / project.episodes.length) * 100)
                  : 0;
              const coverSrc =
                project.coverImage || (project.style === '3D漫' ? COVER_3D : COVER_LIVE);

              const isChecked = selectedIds.includes(project.id);
              const arcCount = ensureProjectArcs(project).arcs.length;

              return (
                <article
                  key={project.id}
                  onClick={() => {
                    if (selectMode) {
                      toggleSelected(project.id);
                    } else {
                      onOpenProject(project.id);
                    }
                  }}
                  className={`group flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-white dark:bg-[#111216] transition-colors ${
                    selectMode && isChecked
                      ? 'border-[#B5852A] dark:border-[#D4A853] ring-1 ring-[#D4A853]/40'
                      : 'border-black/[0.08] dark:border-white/[0.08] hover:border-[#B5852A]/60 dark:hover:border-[#D4A853]/50'
                  }`}
                >
                  <div className="relative aspect-[16/9] overflow-hidden bg-[#121418]">
                    <img
                      src={coverSrc}
                      alt={project.name}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
                    {selectMode ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelected(project.id);
                        }}
                        className="absolute left-2.5 top-2.5 rounded-md bg-black/65 p-1 text-white backdrop-blur-sm"
                        title={isChecked ? '取消勾选' : '勾选导出'}
                      >
                        {isChecked ? (
                          <CheckSquare className="h-4 w-4 text-[#D4A853]" />
                        ) : (
                          <Square className="h-4 w-4 text-zinc-300" />
                        )}
                      </button>
                    ) : (
                      <div className="absolute right-2.5 top-2.5 flex items-center gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            exportProjectsJsonBundle([project]);
                            onNotify(`已导出「${project.name}」项目 JSON`, 'ok');
                          }}
                          className="rounded-md bg-black/55 p-1.5 text-zinc-200 backdrop-blur-sm hover:bg-black/80 transition-colors"
                          title="导出本项目 JSON"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        {project.coverImage && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onUpdateProject({
                                ...project,
                                coverImage: undefined,
                                updatedAt: Date.now(),
                              });
                              onNotify(`已恢复「${project.name}」默认封面`, 'ok');
                            }}
                            className="rounded-md bg-black/55 p-1.5 text-zinc-200 backdrop-blur-sm hover:bg-black/80 transition-colors"
                            title="恢复默认封面"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCoverTargetProjectId(project.id);
                            cardCoverInputRef.current?.click();
                          }}
                          className="rounded-md bg-black/55 p-1.5 text-zinc-200 backdrop-blur-sm hover:bg-[#D4A853] hover:text-[#0B0C0E] transition-colors"
                          title="自定义上传封面"
                        >
                          <ImagePlus className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteTarget(project);
                          }}
                          className="rounded-md bg-black/55 p-1.5 text-zinc-200 backdrop-blur-sm hover:bg-red-600 transition-colors"
                          title="删除项目"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                    <div className="absolute bottom-2.5 left-3.5 right-3.5 flex items-center justify-between text-[11px] text-zinc-200 tabular-nums">
                      <span>
                        {project.style} · <span className="font-mono">{project.aspectRatio}</span> · {arcCount} 卡
                      </span>
                      <span className="font-mono">
                        {completedCount}/{project.episodes.length} 集
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-1 flex-col p-4">
                    <h3 className="truncate font-display text-base font-semibold text-[#141413] dark:text-[#F4F4F5]">
                      {project.name}
                    </h3>
                    <p className="mt-1.5 line-clamp-2 flex-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                      {project.description || project.outline || '点击查看项目详情与分卡集数'}
                    </p>

                    <div className="mt-4 pt-3 border-t border-black/[0.06] dark:border-white/[0.06]">
                      <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                        <span>
                          记忆 {project.memory.characters.length} 角色 · {project.memory.continuityNotes.length} 衔接
                        </span>
                        <span className="font-mono">{progressPct}%</span>
                      </div>
                      <div className="mt-2 h-[2px] w-full overflow-hidden rounded-full bg-black/[0.06] dark:bg-white/[0.08]">
                        <div
                          className="h-full bg-[#B5852A] dark:bg-[#D4A853] transition-all duration-300"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Create Project Initiation Modal */}
      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={() => !creating && setShowCreate(false)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-2xl border border-black/[0.1] dark:border-white/[0.1] bg-white dark:bg-[#111216] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-black/[0.07] dark:border-white/[0.07] px-6 py-4">
              <div>
                <h2 className="font-display text-lg font-semibold text-[#141413] dark:text-[#F4F4F5]">
                  项目立项与一卡自动拆集
                </h2>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
                  设定画幅与美术风格，导入大纲、人物小传与前十集剧本原文
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleLoadSample}
                  className="rounded-md border border-black/[0.1] dark:border-white/[0.12] px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
                >
                  填入示例剧本
                </button>
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => setShowCreate(false)}
                  className="rounded-md p-1.5 text-zinc-400 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <form onSubmit={handleCreateSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
              <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
                <div className="md:col-span-6">
                  <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                    项目名称
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="例如：霜刃问心 / 都市重生：开局退婚"
                    className="w-full rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 text-sm text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
                  />
                </div>

                <div className="md:col-span-3">
                  <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                    美术风格
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(['3D漫', '仿真人'] as ProjectStyle[]).map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setStyle(opt)}
                        className={`rounded-lg border py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                          style === opt
                            ? 'border-[#B5852A] dark:border-[#D4A853] bg-[#D4A853]/12 text-[#8C6419] dark:text-[#F0CF89]'
                            : 'border-black/[0.08] dark:border-white/[0.08] bg-[#F6F5F1] dark:bg-[#0B0C0E] text-zinc-600 dark:text-zinc-400'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="md:col-span-3">
                  <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                    画幅比例
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {(['9:16', '16:9'] as AspectRatio[]).map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setAspectRatio(opt)}
                        className={`rounded-lg border py-2 font-mono text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                          aspectRatio === opt
                            ? 'border-[#B5852A] dark:border-[#D4A853] bg-[#D4A853]/12 text-[#8C6419] dark:text-[#F0CF89]'
                            : 'border-black/[0.08] dark:border-white/[0.08] bg-[#F6F5F1] dark:bg-[#0B0C0E] text-zinc-600 dark:text-zinc-400'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  一句话简介（可选）
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="题材定位、卖点与核心情绪线"
                  className="w-full rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 text-sm text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-4 rounded-xl border border-black/[0.07] dark:border-white/[0.07] bg-black/[0.015] dark:bg-white/[0.02] p-3">
                <div className="relative h-16 w-28 shrink-0 overflow-hidden rounded-lg bg-[#121418]">
                  <img
                    src={coverImage || (style === '3D漫' ? COVER_3D : COVER_LIVE)}
                    alt="项目封面预览"
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="flex-1 min-w-[180px]">
                  <div className="text-xs font-medium text-zinc-700 dark:text-zinc-200">
                    项目封面图（可选）
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
                    未上传时按美术风格使用默认封面，上传后自动压缩并随项目备份
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => createCoverInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-black/[0.1] dark:border-white/[0.12] px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
                  >
                    <ImagePlus className="h-3.5 w-3.5" />
                    上传封面
                  </button>
                  {coverImage && (
                    <button
                      type="button"
                      onClick={() => setCoverImage('')}
                      className="rounded-lg border border-black/[0.1] dark:border-white/[0.1] px-2.5 py-1.5 text-xs text-zinc-500 hover:text-[#141413] dark:hover:text-zinc-200 whitespace-nowrap shrink-0"
                    >
                      恢复默认
                    </button>
                  )}
                  <input
                    ref={createCoverInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadCreateCover(f);
                      e.target.value = '';
                    }}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                      剧本大纲
                    </label>
                    <label className="cursor-pointer text-xs text-[#B5852A] dark:text-[#D4A853] hover:underline">
                      上传文档
                      <input
                        type="file"
                        accept=".txt,.md,.docx"
                        className="hidden"
                        onChange={(e) => handleUploadScript(e, 'outline')}
                      />
                    </label>
                  </div>
                  <textarea
                    rows={5}
                    value={outline}
                    onChange={(e) => setOutline(e.target.value)}
                    placeholder="填写故事主线、世界观规则、一卡核心冲突…"
                    className="w-full rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 text-sm leading-relaxed text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
                  />
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                      人物小传（自动提取视觉锚点）
                    </label>
                    <label className="cursor-pointer text-xs text-[#B5852A] dark:text-[#D4A853] hover:underline">
                      上传文档
                      <input
                        type="file"
                        accept=".txt,.md,.docx"
                        className="hidden"
                        onChange={(e) => handleUploadScript(e, 'characters')}
                      />
                    </label>
                  </div>
                  <textarea
                    rows={5}
                    value={charactersBio}
                    onChange={(e) => setCharactersBio(e.target.value)}
                    placeholder="示例：1. 林烬（男主）：黑发高马尾，玄铁囚衣，右腕暗红布条…"
                    className="w-full rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 text-sm leading-relaxed text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                    一卡剧本原文（通常前十集，支持 第1集 / 第一集 / EP01 自动识别）
                  </label>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={readingFile}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#B5852A] dark:text-[#D4A853] hover:underline"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    {readingFile ? '读取中…' : '上传 .txt / .md / .docx'}
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".txt,.md,.docx,.doc"
                    className="hidden"
                    onChange={(e) => handleUploadScript(e, 'script')}
                  />
                </div>
                <textarea
                  rows={8}
                  required
                  value={rawScript}
                  onChange={(e) => setRawScript(e.target.value)}
                  placeholder={`第1集：标题\n场景：...\n人物：...\n【动作】...\n\n第2集：标题\n...`}
                  className="w-full rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2.5 font-mono text-xs leading-relaxed text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-black/[0.07] dark:border-white/[0.07] bg-black/[0.02] dark:bg-white/[0.02] px-4 py-3">
                <label className="flex cursor-pointer items-center gap-2.5 text-xs text-zinc-700 dark:text-zinc-200">
                  <input
                    type="checkbox"
                    checked={useAiSplit}
                    onChange={(e) => setUseAiSplit(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#D4A853]"
                  />
                  <Sparkles className="h-3.5 w-3.5 text-[#D4A853]" />
                  <span>调用当前默认 API 进行 AI 深度拆集与角色/场景锚点提取</span>
                </label>
                <span className="text-[11px] text-zinc-500">
                  未勾选时本地规则瞬时拆集
                </span>
              </div>

              <div className="flex items-center justify-end gap-3 border-t border-black/[0.07] dark:border-white/[0.07] pt-4">
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => setShowCreate(false)}
                  className="rounded-lg border border-black/[0.1] dark:border-white/[0.1] px-4 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors whitespace-nowrap shrink-0"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#141413] dark:bg-[#F4F4F5] px-5 py-2 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 disabled:opacity-60 transition-opacity whitespace-nowrap shrink-0"
                >
                  {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {creating ? '正在拆解立项…' : '确认立项并拆解一卡'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <input
        ref={cardCoverInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && coverTargetProjectId) {
            handleUploadCardCover(f, coverTargetProjectId);
          }
          setCoverTargetProjectId(null);
          e.target.value = '';
        }}
      />

      <input
        ref={importProjectInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={handleImportProjectsFile}
      />

      <ConfirmModal
        open={Boolean(deleteTarget)}
        danger
        title={`删除项目「${deleteTarget?.name || ''}」？`}
        description="该项目下的所有分集原文、已生成的分镜提示词、修订历史与记忆库记录将被一并移除。"
        confirmLabel="确认删除"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            onDeleteProject(deleteTarget.id);
            setDeleteTarget(null);
          }
        }}
      />
    </div>
  );
}
