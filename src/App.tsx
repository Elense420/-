import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  BookOpen,
  CheckCircle2,
  FolderOpen,
  KeyRound,
  Loader2,
  Moon,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Sun,
  XCircle,
} from 'lucide-react';
import {
  ApiProviderConfig,
  KnowledgeEntry,
  Project,
  SkillPackage,
  StudioBackupPayload,
  StudioView,
} from './types/studio';
import { BUILTIN_KNOWLEDGE } from './data/knowledgeBase';
import {
  DEFAULT_MANAGED_PROVIDER,
  loadStudioState,
  saveStudioState,
} from './lib/storage';
import { ensureProjectArcs } from './lib/arcHelpers';
import { ProjectsView } from './components/ProjectsView';
import { ProjectOverviewView } from './components/ProjectOverviewView';
import { ProjectWorkspace } from './components/ProjectWorkspace';
import { SkillsView } from './components/SkillsView';
import { KnowledgeBaseView } from './components/KnowledgeBaseView';
import { ApiHubView } from './components/ApiHubView';
import { BackupView } from './components/BackupView';

interface ToastState {
  id: number;
  message: string;
  tone: 'ok' | 'warn' | 'error';
}

export default function App() {
  const [hydrated, setHydrated] = useState(false);
  const [view, setView] = useState<StudioView>('projects');
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [projects, setProjects] = useState<Project[]>([]);
  const [skills, setSkills] = useState<SkillPackage[]>([]);
  const [apiProviders, setApiProviders] = useState<ApiProviderConfig[]>([
    DEFAULT_MANAGED_PROVIDER,
  ]);
  const [customKnowledge, setCustomKnowledge] = useState<KnowledgeEntry[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [workspaceInitialEpId, setWorkspaceInitialEpId] = useState<string | undefined>(undefined);
  const [createTrigger, setCreateTrigger] = useState(0);

  const [toast, setToast] = useState<ToastState | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const notify = useCallback(
    (message: string, tone: 'ok' | 'warn' | 'error' = 'ok') => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToast({ id: Date.now(), message, tone });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
      }, 3600);
    },
    []
  );

  // Hydrate state from IndexedDB
  useEffect(() => {
    let active = true;
    loadStudioState().then((snapshot) => {
      if (!active) return;
      setProjects(snapshot.projects);
      setSkills(snapshot.skills);
      setApiProviders(snapshot.apiProviders);
      setCustomKnowledge(snapshot.customKnowledge);
      setActiveProjectId(snapshot.activeProjectId);
      setTheme(snapshot.theme);
      setSidebarCollapsed(Boolean(snapshot.sidebarCollapsed));
      setHydrated(true);
    });
    return () => {
      active = false;
    };
  }, []);

  // Sync theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  // Persist state on change (debounced)
  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(() => {
      saveStudioState({
        projects,
        skills,
        apiProviders,
        customKnowledge,
        activeProjectId,
        theme,
        sidebarCollapsed,
      });
    }, 220);
    return () => window.clearTimeout(timer);
  }, [
    hydrated,
    projects,
    skills,
    apiProviders,
    customKnowledge,
    activeProjectId,
    theme,
    sidebarCollapsed,
  ]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || null,
    [projects, activeProjectId]
  );

  const allKnowledgeEntries = useMemo(
    () => [...customKnowledge, ...BUILTIN_KNOWLEDGE],
    [customKnowledge]
  );

  const navItems: Array<{
    id: StudioView;
    label: string;
    icon: typeof FolderOpen;
  }> = [
    { id: 'projects', label: '项目库', icon: FolderOpen },
    { id: 'skills', label: 'SKILL 包', icon: Package },
    { id: 'knowledge', label: '专业知识库', icon: BookOpen },
    { id: 'apis', label: 'API 接口', icon: KeyRound },
    { id: 'backup', label: '备份恢复', icon: Archive },
  ];

  const handleCreateProject = (project: Project) => {
    setProjects((prev) => [project, ...prev]);
    setActiveProjectId(project.id);
    setWorkspaceInitialEpId(undefined);
    setView('project-detail');
  };

  const handleImportProjects = (incoming: Project[]) => {
    if (incoming.length === 0) return;
    setProjects((prev) => {
      const existingIds = new Set(prev.map((p) => p.id));
      const now = Date.now();
      const safeImported = incoming.map((raw, idx) => {
        const normalized = ensureProjectArcs(raw);
        const collides = !raw.id || existingIds.has(raw.id);
        const nextId = collides
          ? `proj-imp-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`
          : raw.id;
        existingIds.add(nextId);
        return {
          ...raw,
          id: nextId,
          arcs: normalized.arcs,
          episodes: normalized.episodes,
          memory: raw.memory || {
            globalNotes: '',
            characters: [],
            scenes: [],
            props: [],
            continuityNotes: [],
          },
          createdAt: raw.createdAt || now,
          updatedAt: now,
        };
      });
      return [...safeImported, ...prev];
    });
    notify(`已成功导入 ${incoming.length} 个项目`, 'ok');
  };

  const handleUpdateProject = (updated: Project) => {
    setProjects((prev) =>
      prev.map((p) => (p.id === updated.id ? updated : p))
    );
  };

  const handleDeleteProject = (projectId: string) => {
    setProjects((prev) => prev.filter((p) => p.id !== projectId));
    if (activeProjectId === projectId) {
      setActiveProjectId(null);
      if (view === 'workspace' || view === 'project-detail') setView('projects');
    }
    notify('项目已删除', 'ok');
  };

  const handleUpsertSkill = (skill: SkillPackage) => {
    setSkills((prev) => {
      const exists = prev.some((s) => s.id === skill.id);
      return exists
        ? prev.map((s) => (s.id === skill.id ? skill : s))
        : [skill, ...prev];
    });
  };

  const handleDeleteSkill = (skillId: string) => {
    setSkills((prev) => prev.filter((s) => s.id !== skillId));
    notify('SKILL 技能包已删除', 'ok');
  };

  const handleUpsertProvider = (provider: ApiProviderConfig) => {
    setApiProviders((prev) => {
      const exists = prev.some((p) => p.id === provider.id);
      return exists
        ? prev.map((p) => (p.id === provider.id ? provider : p))
        : [...prev, provider];
    });
  };

  const handleSetDefaultProvider = (id: string) => {
    setApiProviders((prev) =>
      prev.map((p) => ({ ...p, isDefault: p.id === id }))
    );
  };

  const handleDeleteProvider = (id: string) => {
    setApiProviders((prev) => {
      const remaining = prev.filter((p) => p.id !== id);
      if (remaining.length === 0) return [DEFAULT_MANAGED_PROVIDER];
      if (!remaining.some((p) => p.isDefault)) {
        return remaining.map((p, idx) =>
          idx === 0 ? { ...p, isDefault: true } : p
        );
      }
      return remaining;
    });
    notify('API 配置已删除', 'ok');
  };

  const handleRestore = (
    payload: StudioBackupPayload,
    mode: 'merge' | 'replace'
  ) => {
    if (mode === 'replace') {
      setProjects(payload.data.projects);
      setSkills(payload.data.skills.length > 0 ? payload.data.skills : skills);
      setApiProviders(
        payload.data.apiProviders.length > 0
          ? payload.data.apiProviders
          : [DEFAULT_MANAGED_PROVIDER]
      );
      setCustomKnowledge(payload.data.customKnowledge || []);
      setActiveProjectId(payload.data.projects[0]?.id || null);
      setView('projects');
      notify('已完全覆盖恢复备份数据', 'ok');
      return;
    }

    setProjects((prev) => {
      const map = new Map(prev.map((x) => [x.id, x]));
      payload.data.projects.forEach((p) => map.set(p.id, p));
      return Array.from(map.values());
    });
    setSkills((prev) => {
      const map = new Map(prev.map((x) => [x.id, x]));
      payload.data.skills.forEach((s) => map.set(s.id, s));
      return Array.from(map.values());
    });
    setApiProviders((prev) => {
      const map = new Map(prev.map((x) => [x.id, x]));
      payload.data.apiProviders.forEach((a) => {
        const old = map.get(a.id);
        map.set(a.id, {
          ...a,
          apiKey: a.apiKey || old?.apiKey || '',
        });
      });
      return Array.from(map.values());
    });
    setCustomKnowledge((prev) => {
      const map = new Map(prev.map((x) => [x.id, x]));
      (payload.data.customKnowledge || []).forEach((k) => map.set(k.id, k));
      return Array.from(map.values());
    });
    notify('已合并导入备份数据', 'ok');
  };

  const breadcrumb = useMemo(() => {
    if (view === 'project-detail' && activeProject) {
      return `项目库 / ${activeProject.name}`;
    }
    if (view === 'workspace' && activeProject) {
      return `项目库 / ${activeProject.name} / 分镜工作台`;
    }
    const map: Record<StudioView, string> = {
      projects: '项目库',
      'project-detail': '项目概览',
      workspace: '分镜工作台',
      skills: 'SKILL 包管理',
      knowledge: '专业知识库',
      apis: 'API 接口配置',
      backup: '备份与恢复',
    };
    return map[view];
  }, [view, activeProject]);

  if (!hydrated) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#0B0C0E] text-zinc-400">
        <Loader2 className="h-4 w-4 animate-spin mr-2.5 text-[#D4A853]" />
        <span className="text-sm">正在加载工作台…</span>
      </div>
    );
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#F6F5F1] dark:bg-[#0B0C0E] text-[#141413] dark:text-[#F4F4F5]">
      {/* Refined Cinema Studio Sidebar */}
      <aside
        className={`flex shrink-0 flex-col border-r border-black/[0.07] dark:border-white/[0.07] bg-white dark:bg-[#0F1013] transition-[width] duration-200 ${
          sidebarCollapsed ? 'w-[60px]' : 'w-[208px]'
        }`}
      >
        <div
          className={`flex h-14 items-center ${
            sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={() => setView('projects')}
              className="font-display text-xl font-semibold tracking-wider text-[#141413] dark:text-[#F4F4F5] whitespace-nowrap shrink-0 pl-1"
            >
              镜枢
            </button>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            title={sidebarCollapsed ? '展开导航栏' : '折叠导航栏'}
            aria-label={sidebarCollapsed ? '展开导航栏' : '折叠导航栏'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-zinc-500 dark:text-zinc-400 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] hover:text-[#141413] dark:hover:text-zinc-100 transition-colors shrink-0"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        <nav className={`flex-1 overflow-y-auto py-3 space-y-0.5 ${sidebarCollapsed ? 'px-2' : 'px-3'}`}>
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive =
              view === item.id ||
              (item.id === 'projects' &&
                (view === 'workspace' || view === 'project-detail'));
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                title={sidebarCollapsed ? item.label : undefined}
                aria-label={item.label}
                className={`flex w-full items-center rounded-lg py-2 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  sidebarCollapsed ? 'justify-center px-0' : 'gap-2.5 px-3'
                } ${
                  isActive
                    ? 'bg-black/[0.05] dark:bg-white/[0.07] text-[#141413] dark:text-white'
                    : 'text-zinc-500 dark:text-zinc-400 hover:bg-black/[0.03] dark:hover:bg-white/[0.04] hover:text-[#141413] dark:hover:text-zinc-100'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    isActive ? 'text-[#B5852A] dark:text-[#D4A853]' : 'opacity-70'
                  }`}
                />
                {!sidebarCollapsed && <span>{item.label}</span>}
              </button>
            );
          })}

          {!sidebarCollapsed && projects.length > 0 && (
            <div className="mt-7 pt-4 border-t border-black/[0.06] dark:border-white/[0.06]">
              <div className="px-3 mb-2 text-[11px] font-medium tracking-wide text-zinc-400 dark:text-zinc-500">
                最近项目
              </div>
              <div className="space-y-0.5">
                {[...projects]
                  .sort((a, b) => b.updatedAt - a.updatedAt)
                  .slice(0, 6)
                  .map((p) => {
                    const isCurrent =
                      (view === 'workspace' || view === 'project-detail') &&
                      activeProjectId === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setActiveProjectId(p.id);
                          setWorkspaceInitialEpId(undefined);
                          setView('project-detail');
                        }}
                        className={`flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-xs transition-colors ${
                          isCurrent
                            ? 'bg-black/[0.04] dark:bg-white/[0.06] font-medium text-[#141413] dark:text-white'
                            : 'text-zinc-500 dark:text-zinc-400 hover:bg-black/[0.03] dark:hover:bg-white/[0.03] hover:text-[#141413] dark:hover:text-zinc-200'
                        }`}
                      >
                        <span className="truncate flex-1">{p.name}</span>
                        <span className="font-mono text-[10px] tabular-nums opacity-60 shrink-0">
                          {p.aspectRatio}
                        </span>
                      </button>
                    );
                  })}
              </div>
            </div>
          )}
        </nav>

        <div className={`border-t border-black/[0.06] dark:border-white/[0.06] ${sidebarCollapsed ? 'p-2' : 'p-3'}`}>
          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            title={theme === 'dark' ? '切换为画廊浅色' : '切换为暗室模式'}
            aria-label={theme === 'dark' ? '切换为画廊浅色' : '切换为暗室模式'}
            className={`flex w-full items-center rounded-lg py-2 text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:bg-black/[0.03] dark:hover:bg-white/[0.04] hover:text-[#141413] dark:hover:text-zinc-100 transition-colors ${
              sidebarCollapsed ? 'justify-center px-0' : 'justify-between px-3'
            }`}
          >
            {!sidebarCollapsed && (
              <span>{theme === 'dark' ? '暗室模式' : '画廊浅色'}</span>
            )}
            {theme === 'dark' ? (
              <Sun className="h-3.5 w-3.5 text-[#D4A853]" />
            ) : (
              <Moon className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </aside>

      {/* Right Main Column */}
      <div className="flex flex-1 flex-col overflow-hidden min-w-0">
        {/* Clean Minimal Top Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-8 border-b border-black/[0.07] dark:border-white/[0.07] bg-white/80 dark:bg-[#0B0C0E]/90 px-6 backdrop-blur-sm">
          <div className="truncate text-[13px] font-medium text-zinc-700 dark:text-zinc-300">
            {breadcrumb}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {view === 'projects' && (
              <button
                type="button"
                onClick={() => setCreateTrigger((n) => n + 1)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#141413] dark:bg-[#F4F4F5] px-4 py-1.5 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                新建项目
              </button>
            )}
          </div>
        </header>

        {/* Active View Canvas */}
        <main className="flex-1 overflow-hidden min-h-0">
          {(view === 'projects' ||
            ((view === 'workspace' || view === 'project-detail') && !activeProject)) && (
            <ProjectsView
              projects={projects}
              skills={skills}
              apiProviders={apiProviders}
              onOpenProject={(id) => {
                setActiveProjectId(id);
                setWorkspaceInitialEpId(undefined);
                setView('project-detail');
              }}
              onCreateProject={handleCreateProject}
              onUpdateProject={handleUpdateProject}
              onDeleteProject={handleDeleteProject}
              onImportProjects={handleImportProjects}
              onNotify={notify}
              externalCreateTrigger={createTrigger}
            />
          )}

          {view === 'project-detail' && activeProject && (
            <ProjectOverviewView
              key={activeProject.id}
              project={activeProject}
              skills={skills}
              apiProviders={apiProviders}
              onBackToLibrary={() => setView('projects')}
              onEnterWorkspace={(epId) => {
                setWorkspaceInitialEpId(epId);
                setView('workspace');
              }}
              onUpdateProject={handleUpdateProject}
              onNotify={notify}
            />
          )}

          {view === 'workspace' && activeProject && (
            <ProjectWorkspace
              key={activeProject.id}
              project={activeProject}
              skills={skills}
              apiProviders={apiProviders}
              knowledgeEntries={allKnowledgeEntries}
              initialEpisodeId={workspaceInitialEpId}
              onBack={() => setView('projects')}
              onBackToOverview={() => setView('project-detail')}
              onUpdateProject={handleUpdateProject}
              onNotify={notify}
            />
          )}

          {view === 'skills' && (
            <SkillsView
              skills={skills}
              onUpsertSkill={handleUpsertSkill}
              onDeleteSkill={handleDeleteSkill}
              onNotify={notify}
            />
          )}

          {view === 'knowledge' && (
            <KnowledgeBaseView
              entries={allKnowledgeEntries}
              onAddCustom={(entry) =>
                setCustomKnowledge((prev) => [entry, ...prev])
              }
              onDeleteCustom={(id) => {
                setCustomKnowledge((prev) => prev.filter((e) => e.id !== id));
                notify('自定义词条已删除', 'ok');
              }}
              onNotify={notify}
            />
          )}

          {view === 'apis' && (
            <ApiHubView
              providers={apiProviders}
              onUpsertProvider={handleUpsertProvider}
              onSetDefault={handleSetDefaultProvider}
              onDeleteProvider={handleDeleteProvider}
              onNotify={notify}
            />
          )}

          {view === 'backup' && (
            <BackupView
              projects={projects}
              skills={skills}
              apiProviders={apiProviders}
              customKnowledge={customKnowledge}
              theme={theme}
              activeProjectId={activeProjectId}
              onRestore={handleRestore}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {/* Transient Toast */}
      {toast && (
        <div
          key={toast.id}
          className={`fixed bottom-5 right-5 z-50 flex max-w-md items-center gap-2.5 rounded-lg border px-4 py-2.5 text-xs font-medium shadow-2xl transition-opacity ${
            toast.tone === 'error'
              ? 'border-red-500/35 bg-[#1E1012] text-red-200'
              : toast.tone === 'warn'
                ? 'border-[#D4A853]/35 bg-[#1A160E] text-[#F2D99D]'
                : 'border-white/10 bg-[#181A1F] text-zinc-100'
          }`}
        >
          {toast.tone === 'error' ? (
            <XCircle className="h-4 w-4 shrink-0 text-red-400" />
          ) : (
            <CheckCircle2
              className={`h-4 w-4 shrink-0 ${
                toast.tone === 'warn' ? 'text-[#D4A853]' : 'text-emerald-400'
              }`}
            />
          )}
          <span className="leading-snug">{toast.message}</span>
        </div>
      )}
    </div>
  );
}
