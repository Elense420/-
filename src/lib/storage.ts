import {
  ApiProviderConfig,
  KnowledgeEntry,
  Project,
  SkillPackage,
  StudioBackupPayload,
} from '../types/studio';
import { BUILTIN_SKILLS } from '../data/seedSkills';

const DB_NAME = 'jingshu_studio_db';
const DB_VERSION = 1;
const STORE_NAME = 'kv_store';

export interface StudioStateSnapshot {
  projects: Project[];
  skills: SkillPackage[];
  apiProviders: ApiProviderConfig[];
  customKnowledge: KnowledgeEntry[];
  activeProjectId: string | null;
  theme: 'dark' | 'light';
  sidebarCollapsed?: boolean;
}

export const DEFAULT_MANAGED_PROVIDER: ApiProviderConfig = {
  id: 'provider-gemini-managed',
  name: 'Google Gemini 官方（服务端托管）',
  type: 'gemini-managed',
  baseUrl: '',
  apiKey: '',
  model: 'gemini-3.5-flash-lite',
  availableModels: [
    'gemini-3.5-flash-lite',
    'gemini-helium',
    'gemini-4-neon',
    'gemini-4-hydrogen',
    'gemini-4-argon',
    'gemini-4-carbon',
  ],
  isDefault: true,
  notes: '默认推荐 Gemini 3.5 Flash Lite，极速流式响应；如需深度推理可切换至其他模型。',
  createdAt: 1735689600000,
  updatedAt: 1735689600000,
};

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openDb();
  if (!db) {
    try {
      const raw = localStorage.getItem(`jingshu_${key}`);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(key);
    req.onsuccess = () => resolve((req.result as T) ?? null);
    req.onerror = () => resolve(null);
  });
}

async function idbSet<T>(key: string, value: T): Promise<void> {
  const db = await openDb();
  if (!db) {
    try {
      localStorage.setItem(`jingshu_${key}`, JSON.stringify(value));
    } catch {
      // quota exceeded fallback ignored
    }
    return;
  }
  return new Promise((resolve) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function loadStudioState(): Promise<StudioStateSnapshot> {
  const saved = await idbGet<Partial<StudioStateSnapshot>>('studio_state_v1');

  const skills =
    saved?.skills && saved.skills.length > 0 ? saved.skills : BUILTIN_SKILLS;
  const providers =
    saved?.apiProviders && saved.apiProviders.length > 0
      ? saved.apiProviders
      : [DEFAULT_MANAGED_PROVIDER];

  // Ensure built-in managed Gemini entry always exists if list lost it
  const hasDefault = providers.some((p) => p.isDefault);
  const normalizedProviders = hasDefault
    ? providers
    : providers.map((p, idx) => (idx === 0 ? { ...p, isDefault: true } : p));

  return {
    projects: saved?.projects ?? [],
    skills,
    apiProviders: normalizedProviders,
    customKnowledge: saved?.customKnowledge ?? [],
    activeProjectId: saved?.activeProjectId ?? null,
    theme: saved?.theme ?? 'dark',
    sidebarCollapsed: saved?.sidebarCollapsed ?? false,
  };
}

export async function saveStudioState(snapshot: StudioStateSnapshot): Promise<void> {
  await idbSet('studio_state_v1', snapshot);
}

export function buildBackupPayload(
  snapshot: StudioStateSnapshot,
  includeApiKeys: boolean
): StudioBackupPayload {
  return {
    schemaVersion: 1,
    exportedAt: Date.now(),
    appName: '镜枢 — AI漫剧分镜提示词工作台',
    includesApiKeys: includeApiKeys,
    data: {
      projects: snapshot.projects,
      skills: snapshot.skills,
      apiProviders: snapshot.apiProviders.map((p) => ({
        ...p,
        apiKey: includeApiKeys ? p.apiKey : '',
      })),
      customKnowledge: snapshot.customKnowledge,
    },
  };
}

export function parseBackupFileContent(raw: string): StudioBackupPayload {
  const parsed = JSON.parse(raw) as Partial<StudioBackupPayload>;
  if (!parsed || parsed.schemaVersion !== 1 || !parsed.data) {
    throw new Error('备份文件格式不兼容或已损坏（缺少 schemaVersion / data）');
  }
  const { projects, skills, apiProviders, customKnowledge } = parsed.data;
  if (!Array.isArray(projects) || !Array.isArray(skills) || !Array.isArray(apiProviders)) {
    throw new Error('备份数据结构不完整');
  }
  return {
    schemaVersion: 1,
    exportedAt: typeof parsed.exportedAt === 'number' ? parsed.exportedAt : Date.now(),
    appName: typeof parsed.appName === 'string' ? parsed.appName : '镜枢备份',
    includesApiKeys: Boolean(parsed.includesApiKeys),
    data: {
      projects,
      skills,
      apiProviders,
      customKnowledge: Array.isArray(customKnowledge) ? customKnowledge : [],
    },
  };
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
