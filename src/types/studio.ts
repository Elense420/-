export type StudioView =
  | 'projects'
  | 'project-detail'
  | 'workspace'
  | 'skills'
  | 'knowledge'
  | 'apis'
  | 'backup';

export type ProjectStyle = '3D漫' | '仿真人';
export type AspectRatio = '16:9' | '9:16';

export type DramaType =
  | '文戏'
  | '打戏'
  | '情感戏'
  | '悬疑权谋'
  | '大场面特效'
  | '喜剧日常'
  | '追逐戏'
  | '混剪卡点'
  | '过渡铺垫';

export const DRAMA_TYPES: DramaType[] = [
  '文戏',
  '打戏',
  '情感戏',
  '悬疑权谋',
  '大场面特效',
  '喜剧日常',
  '追逐戏',
  '混剪卡点',
  '过渡铺垫',
];

export type PacingLevel =
  | '舒缓沉浸'
  | '标准叙事'
  | '紧凑推进'
  | '高能快剪'
  | '极速卡点';

export const PACING_LEVELS: Array<{ value: PacingLevel; hint: string; shotAvg: string }> = [
  { value: '舒缓沉浸', hint: '情绪留白、氛围渲染', shotAvg: '4.5–7s / 镜' },
  { value: '标准叙事', hint: '稳健交代、正反打清晰', shotAvg: '3–4.5s / 镜' },
  { value: '紧凑推进', hint: '信息密度高、冲突递进', shotAvg: '2–3.5s / 镜' },
  { value: '高能快剪', hint: '打戏交锋、情绪爆发', shotAvg: '1.2–2.5s / 镜' },
  { value: '极速卡点', hint: '黄金钩子、预告/混剪节奏', shotAvg: '0.8–1.8s / 镜' },
];

export type ProviderType = 'gemini-managed' | 'gemini-custom' | 'openai' | 'anthropic';

export interface ApiProviderConfig {
  id: string;
  name: string;
  type: ProviderType;
  baseUrl: string;
  apiKey: string;
  model: string;
  availableModels: string[];
  isDefault: boolean;
  lastTestStatus?: 'ok' | 'error';
  lastTestLatencyMs?: number;
  lastTestMessage?: string;
  lastTestedAt?: number;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface SkillFile {
  path: string;
  size: number;
  content: string;
  isBinary: boolean;
}

export interface SkillVersionSnapshot {
  version: string;
  updatedAt: number;
  sourceLabel: string;
  changelog: string;
  files: SkillFile[];
  entryPromptPath: string;
}

export interface SkillValidationIssue {
  level: 'ok' | 'warning' | 'error';
  message: string;
}

export interface SkillPackage {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  tags: string[];
  sourceType: 'builtin' | 'zip-upload' | 'github' | 'single-file';
  sourceUrl?: string;
  fileName?: string;
  entryPromptPath: string;
  isValid: boolean;
  validationIssues: SkillValidationIssue[];
  files: SkillFile[];
  history: SkillVersionSnapshot[];
  isBuiltin?: boolean;
  createdAt: number;
  updatedAt: number;
}

export type MemoryTier = 'core' | 'arc';

export interface CharacterAnchor {
  id: string;
  name: string;
  appearance: string;
  temperament: string;
  locked: boolean;
  tier?: MemoryTier;
  arcId?: string;
}

export interface SceneAnchor {
  id: string;
  name: string;
  visualStyle: string;
  locked: boolean;
  tier?: MemoryTier;
  arcId?: string;
}

export interface PropAnchor {
  id: string;
  name: string;
  description: string;
  status: string;
  tier?: MemoryTier;
  arcId?: string;
}

export interface EpisodeContinuityNote {
  episodeId: string;
  episodeNumber: number;
  episodeTitle: string;
  endingAnchor: string;
  transitionAdvice: string;
  keyChanges: string;
  updatedAt: number;
}

export interface ProjectMemory {
  characters: CharacterAnchor[];
  scenes: SceneAnchor[];
  props: PropAnchor[];
  continuityNotes: EpisodeContinuityNote[];
  globalNotes: string;
}

export interface EpisodeGenerationParams {
  skillId: string;
  providerId: string;
  model: string;
  pacing: PacingLevel;
  minDurationSec: number;
  dramaType: DramaType;
  extraTags: string[];
  customInstructions: string;
  checkPrevEpisode: boolean;
  confirmedForEpisode: boolean;
  temperature?: number;
  maxOutputTokens?: number;
}

export interface StoryboardRevision {
  id: string;
  createdAt: number;
  label: string;
  content: string;
  model: string;
  skillName: string;
}

export interface ProjectArc {
  id: string;
  order: number;
  title: string;
  startEp: number;
  endEp: number;
  summary: string;
  archived: boolean;
  updatedAt: number;
}

export interface ReviewIssue {
  id: string;
  category: 'logic' | 'prompt' | 'camera';
  severity: 'high' | 'medium' | 'low';
  target: 'script' | 'storyboard';
  location: string;
  problem: string;
  suggestion: string;
}

export interface EpisodeReviewReport {
  auditedAt: number;
  overallScore: number;
  summary: string;
  scores: {
    logicConsistency: number;
    promptProfessionalism: number;
    cameraCraft: number;
  };
  issues: ReviewIssue[];
  strengths: string[];
}

export interface Episode {
  id: string;
  arcId?: string;
  episodeNumber: number;
  title: string;
  dramaType: DramaType;
  secondaryTags: string[];
  summary: string;
  characters: string[];
  scenes: string[];
  rawText: string;
  status: 'pending' | 'draft' | 'completed';
  generationParams: EpisodeGenerationParams;
  storyboard: string;
  revisions: StoryboardRevision[];
  lastContinuityBrief?: string;
  lastReview?: EpisodeReviewReport;
  estimatedDurationSec: number;
  shotCount: number;
  updatedAt: number;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  style: ProjectStyle;
  aspectRatio: AspectRatio;
  coverImage?: string;
  outline: string;
  charactersBio: string;
  rawScriptFull: string;
  arcs?: ProjectArc[];
  episodes: Episode[];
  memory: ProjectMemory;
  createdAt: number;
  updatedAt: number;
}

export type KnowledgeCategory =
  | '基础运镜'
  | '复合运镜'
  | '组合运镜'
  | '特殊运镜'
  | '视听语言'
  | '导演思维';

export const KNOWLEDGE_CATEGORIES: KnowledgeCategory[] = [
  '基础运镜',
  '复合运镜',
  '组合运镜',
  '特殊运镜',
  '视听语言',
  '导演思维',
];

export interface KnowledgeEntry {
  id: string;
  category: KnowledgeCategory;
  title: string;
  enName: string;
  keywords: string;
  summary: string;
  effect: string;
  bestFor: string[];
  promptExample: string;
  pitfalls?: string;
  isCustom?: boolean;
  createdAt: number;
}

export interface StudioBackupPayload {
  schemaVersion: 1;
  exportedAt: number;
  appName: string;
  includesApiKeys: boolean;
  data: {
    projects: Project[];
    skills: SkillPackage[];
    apiProviders: ApiProviderConfig[];
    customKnowledge: KnowledgeEntry[];
  };
}

export interface ProjectExportBundle {
  schemaVersion: 1;
  bundleType: 'projects-export';
  exportedAt: number;
  appName: string;
  projects: Project[];
}
