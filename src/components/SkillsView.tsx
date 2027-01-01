import React, { useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertCircle,
  CheckCircle2,
  FileCode2,
  FileText,
  FolderArchive,
  GitBranch,
  History,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { SkillFile, SkillPackage } from '../types/studio';
import {
  bumpPatchVersion,
  inspectSkillFiles,
  parseSingleSkillTextFile,
  parseSkillZipFile,
} from '../lib/skillParser';
import { ConfirmModal } from './ConfirmModal';

interface SkillsViewProps {
  skills: SkillPackage[];
  onUpsertSkill: (skill: SkillPackage) => void;
  onDeleteSkill: (skillId: string) => void;
  onNotify: (message: string, tone?: 'ok' | 'warn' | 'error') => void;
}

export function SkillsView({
  skills,
  onUpsertSkill,
  onDeleteSkill,
  onNotify,
}: SkillsViewProps) {
  const [selectedId, setSelectedId] = useState<string>(skills[0]?.id || '');
  const [selectedFilePath, setSelectedFilePath] = useState<string>('');
  const [detailTab, setDetailTab] = useState<'files' | 'history' | 'validation'>('files');
  const [githubUrl, setGithubUrl] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SkillPackage | null>(null);
  const [overwriteTarget, setOverwriteTarget] = useState<SkillPackage | null>(null);
  const [editingFile, setEditingFile] = useState(false);
  const [draftContent, setDraftContent] = useState('');
  const [draftChangelog, setDraftChangelog] = useState('');
  const [addingFile, setAddingFile] = useState(false);
  const [newFileName, setNewFileName] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const overwriteInputRef = useRef<HTMLInputElement | null>(null);

  const activeSkill = useMemo(
    () => skills.find((s) => s.id === selectedId) || skills[0] || null,
    [skills, selectedId]
  );

  const activeFile: SkillFile | null = useMemo(() => {
    if (!activeSkill) return null;
    if (selectedFilePath) {
      const found = activeSkill.files.find((f) => f.path === selectedFilePath);
      if (found) return found;
    }
    return (
      activeSkill.files.find((f) => f.path === activeSkill.entryPromptPath) ||
      activeSkill.files[0] ||
      null
    );
  }, [activeSkill, selectedFilePath]);

  const commitImportedSkill = (
    payload: {
      files: SkillFile[];
      sourceType: SkillPackage['sourceType'];
      sourceUrl?: string;
      fileName?: string;
      fallbackName: string;
    },
    targetToOverwrite?: SkillPackage | null
  ) => {
    const meta = inspectSkillFiles(payload.files, payload.fallbackName);
    const now = Date.now();

    if (targetToOverwrite) {
      const nextVersion =
        meta.version && meta.version !== targetToOverwrite.version
          ? meta.version
          : bumpPatchVersion(targetToOverwrite.version);

      const snapshot = {
        version: nextVersion,
        updatedAt: now,
        sourceLabel:
          payload.sourceType === 'github'
            ? `GitHub 同步更新`
            : `手动覆盖上传 (${payload.fileName || 'ZIP'})`,
        changelog: `由 v${targetToOverwrite.version} 升级至 v${nextVersion}（${payload.files.length} 个文件）`,
        files: payload.files,
        entryPromptPath: meta.entryPromptPath,
      };

      const updated: SkillPackage = {
        ...targetToOverwrite,
        name: meta.name || targetToOverwrite.name,
        version: nextVersion,
        description: meta.description || targetToOverwrite.description,
        author: meta.author || targetToOverwrite.author,
        tags: meta.tags.length > 0 ? meta.tags : targetToOverwrite.tags,
        sourceType: payload.sourceType,
        sourceUrl: payload.sourceUrl || targetToOverwrite.sourceUrl,
        fileName: payload.fileName || targetToOverwrite.fileName,
        entryPromptPath: meta.entryPromptPath,
        isValid: meta.isValid,
        validationIssues: meta.validationIssues,
        files: payload.files,
        history: [snapshot, ...targetToOverwrite.history].slice(0, 15),
        updatedAt: now,
      };

      onUpsertSkill(updated);
      setSelectedId(updated.id);
      setSelectedFilePath(updated.entryPromptPath);
      onNotify(`技能包「${updated.name}」已覆盖更新至 v${updated.version}`, 'ok');
      return;
    }

    const newSkill: SkillPackage = {
      id: `skill-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: meta.name,
      version: meta.version,
      description: meta.description,
      author: meta.author,
      tags: meta.tags,
      sourceType: payload.sourceType,
      sourceUrl: payload.sourceUrl,
      fileName: payload.fileName,
      entryPromptPath: meta.entryPromptPath,
      isValid: meta.isValid,
      validationIssues: meta.validationIssues,
      files: payload.files,
      history: [
        {
          version: meta.version,
          updatedAt: now,
          sourceLabel:
            payload.sourceType === 'github'
              ? `GitHub 导入`
              : payload.sourceType === 'zip-upload'
                ? `ZIP 上传 (${payload.fileName || 'archive.zip'})`
                : `单文件导入 (${payload.fileName || 'file'})`,
          changelog: `首次导入，包含 ${payload.files.length} 个文件`,
          files: payload.files,
          entryPromptPath: meta.entryPromptPath,
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    onUpsertSkill(newSkill);
    setSelectedId(newSkill.id);
    setSelectedFilePath(newSkill.entryPromptPath);
    onNotify(
      meta.isValid
        ? `成功导入 SKILL「${newSkill.name}」（共 ${newSkill.files.length} 个文件）`
        : `已导入「${newSkill.name}」，但未检测到有效文本入口，请检查校验详情`,
      meta.isValid ? 'ok' : 'warn'
    );
  };

  const handleLocalFile = async (
    file: File,
    targetToOverwrite?: SkillPackage | null
  ) => {
    setLoading(true);
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.zip') || lower.endsWith('.skill')) {
        const parsed = await parseSkillZipFile(file);
        commitImportedSkill(
          {
            files: parsed.files,
            sourceType: 'zip-upload',
            fileName: file.name,
            fallbackName: file.name.replace(/\.(zip|skill)$/i, ''),
          },
          targetToOverwrite
        );
      } else {
        const parsed = await parseSingleSkillTextFile(file);
        commitImportedSkill(
          {
            files: parsed.files,
            sourceType: 'single-file',
            fileName: file.name,
            fallbackName: file.name.replace(/\.(md|txt|json|yaml|yml)$/i, ''),
          },
          targetToOverwrite
        );
      }
    } catch (err) {
      onNotify(
        `解析压缩包失败：${err instanceof Error ? err.message : '请确认为有效 ZIP 技能包'}`,
        'error'
      );
    } finally {
      setLoading(false);
      setOverwriteTarget(null);
    }
  };

  const handleFetchGithub = async (
    rawUrl: string,
    targetToOverwrite?: SkillPackage | null
  ) => {
    if (!rawUrl.trim()) {
      onNotify('请输入 GitHub 仓库或子目录链接', 'warn');
      return;
    }
    setLoading(true);
    try {
      const resp = await fetch('/api/skills/fetch-github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: rawUrl.trim() }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        error?: string;
        repo?: string;
        sourceUrl?: string;
        files?: SkillFile[];
      };
      if (!data.ok || !data.files) {
        throw new Error(data.error || '拉取失败');
      }
      commitImportedSkill(
        {
          files: data.files,
          sourceType: 'github',
          sourceUrl: data.sourceUrl || rawUrl.trim(),
          fallbackName: (data.repo || 'github-skill').split('/').pop() || 'github-skill',
        },
        targetToOverwrite
      );
      if (!targetToOverwrite) setGithubUrl('');
    } catch (err) {
      onNotify(
        `GitHub 拉取失败：${err instanceof Error ? err.message : '请稍后重试或改用本地 ZIP 上传'}`,
        'error'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleRollback = (skill: SkillPackage, snapIdx: number) => {
    const snap = skill.history[snapIdx];
    if (!snap) return;
    const restored: SkillPackage = {
      ...skill,
      version: snap.version,
      files: snap.files.map((f) => ({ ...f })),
      entryPromptPath: snap.entryPromptPath,
      updatedAt: Date.now(),
    };
    onUpsertSkill(restored);
    setSelectedFilePath(restored.entryPromptPath);
    setEditingFile(false);
    onNotify(`已回滚至版本 v${snap.version}`, 'ok');
  };

  const handleSaveEditedFile = () => {
    if (!activeSkill || !activeFile) return;
    const now = Date.now();
    const byteSize = new Blob([draftContent]).size;
    const nextFiles = activeSkill.files.map((f) =>
      f.path === activeFile.path
        ? { ...f, content: draftContent, size: byteSize, isBinary: false }
        : f
    );
    const meta = inspectSkillFiles(nextFiles, activeSkill.name);
    const nextVersion = bumpPatchVersion(activeSkill.version);
    const note = draftChangelog.trim() || `在线修改 ${activeFile.path}`;
    const snapshot = {
      version: nextVersion,
      updatedAt: now,
      sourceLabel: '站内在线编辑',
      changelog: note,
      files: nextFiles,
      entryPromptPath: activeSkill.entryPromptPath,
    };
    const updated: SkillPackage = {
      ...activeSkill,
      name: meta.name || activeSkill.name,
      version: nextVersion,
      description: meta.description || activeSkill.description,
      author: meta.author || activeSkill.author,
      tags: meta.tags.length > 0 ? meta.tags : activeSkill.tags,
      isValid: meta.isValid,
      validationIssues: meta.validationIssues,
      files: nextFiles,
      history: [snapshot, ...activeSkill.history].slice(0, 15),
      updatedAt: now,
    };
    onUpsertSkill(updated);
    setEditingFile(false);
    setDraftChangelog('');
    onNotify(`已保存 ${activeFile.path}（v${nextVersion}）`, 'ok');
  };

  const handleCreateNewFile = () => {
    if (!activeSkill) return;
    const cleaned = newFileName
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\/+/, '');
    if (!cleaned || cleaned.includes('..')) {
      onNotify('请输入合法的相对文件名，例如 rules/pacing.md', 'warn');
      return;
    }
    if (activeSkill.files.some((f) => f.path === cleaned)) {
      onNotify('该文件路径已存在', 'warn');
      return;
    }
    const starter = `# ${cleaned.split('/').pop()?.replace(/\.[^.]+$/, '') || '规则说明'}\n\n在此编写该 SKILL 的补充规则、示例或输出模板。\n`;
    const nextFiles: SkillFile[] = [
      ...activeSkill.files,
      {
        path: cleaned,
        size: new Blob([starter]).size,
        content: starter,
        isBinary: false,
      },
    ].sort((a, b) => a.path.localeCompare(b.path));
    const meta = inspectSkillFiles(nextFiles, activeSkill.name);
    const now = Date.now();
    const nextVersion = bumpPatchVersion(activeSkill.version);
    const updated: SkillPackage = {
      ...activeSkill,
      version: nextVersion,
      isValid: meta.isValid,
      validationIssues: meta.validationIssues,
      files: nextFiles,
      history: [
        {
          version: nextVersion,
          updatedAt: now,
          sourceLabel: '站内新增文件',
          changelog: `新增文件 ${cleaned}`,
          files: nextFiles,
          entryPromptPath: activeSkill.entryPromptPath,
        },
        ...activeSkill.history,
      ].slice(0, 15),
      updatedAt: now,
    };
    onUpsertSkill(updated);
    setAddingFile(false);
    setNewFileName('');
    setSelectedFilePath(cleaned);
    setDraftContent(starter);
    setDraftChangelog(`编辑 ${cleaned}`);
    setEditingFile(true);
    onNotify(`已新增文件 ${cleaned}，请编辑内容并保存`, 'ok');
  };

  return (
    <div className="flex h-full overflow-hidden">
      {/* Left List & Importer */}
      <aside className="flex w-[340px] shrink-0 flex-col border-r border-black/[0.08] dark:border-white/[0.07] bg-white dark:bg-[#0F1013]">
        {/* Drop Zone */}
        <div className="border-b border-black/[0.08] dark:border-white/[0.07] p-4 space-y-3">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleLocalFile(f);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`cursor-pointer rounded-xl border border-dashed p-4 text-center transition-colors ${
              isDragging
                ? 'border-[#D4A853] bg-[#D4A853]/10'
                : 'border-black/[0.12] dark:border-white/[0.12] bg-[#F6F5F1] dark:bg-[#0B0C0E] hover:border-[#D4A853]/70'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".zip,.skill,.md,.txt,.json,.yaml,.yml"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleLocalFile(f);
                e.target.value = '';
              }}
            />
            <FolderArchive className="mx-auto h-5 w-5 text-[#B5852A] dark:text-[#D4A853]" />
            <div className="mt-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-200">
              拖拽或点击上传 SKILL 压缩包（.zip）
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500 dark:text-zinc-400">
              自动解包多文件目录、识别 SKILL.md 与 manifest.json
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="url"
              value={githubUrl}
              onChange={(e) => setGithubUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && githubUrl.trim()) {
                  handleFetchGithub(githubUrl);
                }
              }}
              placeholder="输入 GitHub 仓库或子目录链接…"
              className="flex-1 min-w-0 rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-2.5 py-1.5 text-xs text-[#141413] dark:text-[#F4F4F5] focus:border-[#D4A853] focus:outline-none"
            />
            <button
              type="button"
              disabled={loading || !githubUrl.trim()}
              onClick={() => handleFetchGithub(githubUrl)}
              className="inline-flex items-center gap-1 rounded-lg bg-[#141413] dark:bg-[#23262E] px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 dark:hover:bg-[#323B4F] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <GitBranch className="h-3.5 w-3.5" />
              )}
              获取
            </button>
          </div>
        </div>

        {/* Hidden input for manual overwrite update */}
        <input
          ref={overwriteInputRef}
          type="file"
          accept=".zip,.skill,.md,.txt,.json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f && overwriteTarget) handleLocalFile(f, overwriteTarget);
            e.target.value = '';
          }}
        />

        {/* Skill List */}
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {skills.map((skill) => {
            const isSelected = skill.id === activeSkill?.id;
            return (
              <button
                key={skill.id}
                type="button"
                onClick={() => {
                  setSelectedId(skill.id);
                  setSelectedFilePath(skill.entryPromptPath);
                  setEditingFile(false);
                  setAddingFile(false);
                }}
                className={`w-full rounded-lg px-3 py-3 text-left transition-colors ${
                  isSelected
                    ? 'bg-[#D4A853]/12 text-[#141413] dark:text-white'
                    : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.04] text-zinc-700 dark:text-zinc-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">
                    {skill.name}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-[#B5852A] dark:text-[#D4A853] shrink-0">
                    v{skill.version}
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                  <span>{skill.isValid ? '已验证' : '待修正'}</span>
                  <span aria-hidden="true">·</span>
                  <span>{skill.files.length} 文件</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {skill.sourceType === 'github'
                      ? 'GitHub'
                      : skill.sourceType === 'zip-upload'
                        ? 'ZIP 包'
                        : skill.sourceType === 'builtin'
                          ? '内置'
                          : '单文件'}
                  </span>
                </div>
                <p className="mt-1.5 line-clamp-2 text-xs text-zinc-500 dark:text-zinc-400">
                  {skill.description}
                </p>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right Detail Inspector */}
      <div className="flex flex-1 flex-col overflow-hidden bg-[#F6F5F1] dark:bg-[#0B0C0E]">
        {!activeSkill ? (
          <div className="flex flex-1 items-center justify-center text-sm text-zinc-500">
            请上传或从 GitHub 获取一个 SKILL 技能包
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-black/[0.08] dark:border-white/[0.07] bg-white dark:bg-[#0F1013] px-6 py-4">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                  <span className="font-mono font-medium text-[#B5852A] dark:text-[#D4A853]">
                    v{activeSkill.version}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>作者：{activeSkill.author}</span>
                  <span aria-hidden="true">·</span>
                  <span>入口：{activeSkill.entryPromptPath}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    更新于 {new Date(activeSkill.updatedAt).toLocaleDateString()}
                  </span>
                </div>
                <h2 className="mt-1 text-lg font-semibold text-[#141413] dark:text-[#F4F4F5]">
                  {activeSkill.name}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                  {activeSkill.description}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {activeSkill.sourceType === 'github' && activeSkill.sourceUrl && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() =>
                      handleFetchGithub(activeSkill.sourceUrl!, activeSkill)
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-black/[0.08] dark:border-white/[0.09] px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-black/[0.04] dark:hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                    同步更新
                  </button>
                )}
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setOverwriteTarget(activeSkill);
                    overwriteInputRef.current?.click();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-black/[0.08] dark:border-white/[0.09] px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-black/[0.04] dark:hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
                >
                  <Upload className="h-3.5 w-3.5" />
                  覆盖更新
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(activeSkill)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 dark:border-red-900/50 px-3 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 transition-colors whitespace-nowrap shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  删除
                </button>
              </div>
            </div>

            {/* Detail Sub-tabs */}
            <div className="flex items-center gap-1 border-b border-black/[0.08] dark:border-white/[0.07] bg-white dark:bg-[#0F1013] px-6 py-2">
              {[
                { id: 'files' as const, label: `文件结构 (${activeSkill.files.length})` },
                { id: 'history' as const, label: `版本记录 (${activeSkill.history.length})` },
                { id: 'validation' as const, label: '识别校验' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDetailTab(tab.id)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    detailTab === tab.id
                      ? 'bg-[#141413] dark:bg-white/[0.1] text-white'
                      : 'text-zinc-600 dark:text-zinc-400 hover:bg-black/[0.04] dark:hover:bg-white/5'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-hidden">
              {detailTab === 'files' && (
                <div className="flex h-full overflow-hidden">
                  {/* File tree */}
                  <div className="flex w-[248px] shrink-0 flex-col border-r border-black/[0.08] dark:border-white/[0.07] bg-white/60 dark:bg-[#0D0E11]">
                    <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
                      {activeSkill.files.map((f) => {
                        const isEntry = f.path === activeSkill.entryPromptPath;
                        const isActive = f.path === activeFile?.path;
                        return (
                          <button
                            key={f.path}
                            type="button"
                            onClick={() => {
                              setSelectedFilePath(f.path);
                              setEditingFile(false);
                            }}
                            className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                              isActive
                                ? 'bg-[#D4A853]/15 text-[#8C6419] dark:text-[#F0CF89] font-medium'
                                : 'text-zinc-600 dark:text-zinc-400 hover:bg-black/[0.04] dark:hover:bg-white/5'
                            }`}
                          >
                            {f.path.endsWith('.json') || f.path.endsWith('.yaml') ? (
                              <FileCode2 className="h-3.5 w-3.5 shrink-0 opacity-75" />
                            ) : (
                              <FileText className="h-3.5 w-3.5 shrink-0 opacity-75" />
                            )}
                            <span className="truncate flex-1">{f.path}</span>
                            {isEntry && (
                              <span className="text-[10px] font-medium text-[#B5852A] dark:text-[#D4A853] shrink-0">
                                主
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <div className="border-t border-black/[0.07] dark:border-white/[0.07] p-2">
                      {addingFile ? (
                        <div className="space-y-1.5">
                          <input
                            type="text"
                            autoFocus
                            value={newFileName}
                            onChange={(e) => setNewFileName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleCreateNewFile();
                              if (e.key === 'Escape') {
                                setAddingFile(false);
                                setNewFileName('');
                              }
                            }}
                            placeholder="如 rules/style.md"
                            className="w-full rounded-md border border-black/[0.1] dark:border-white/[0.12] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-2 py-1 font-mono text-[11px] text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
                          />
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={handleCreateNewFile}
                              className="flex-1 rounded-md bg-[#141413] dark:bg-[#F4F4F5] py-1 text-[11px] font-medium text-white dark:text-[#0B0C0E]"
                            >
                              创建
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setAddingFile(false);
                                setNewFileName('');
                              }}
                              className="rounded-md border border-black/[0.1] dark:border-white/[0.1] px-2 py-1 text-[11px] text-zinc-500"
                            >
                              取消
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setAddingFile(true)}
                          className="flex w-full items-center justify-center gap-1 rounded-md border border-dashed border-black/[0.12] dark:border-white/[0.12] py-1.5 text-[11px] text-zinc-500 dark:text-zinc-400 hover:border-[#D4A853] hover:text-[#B5852A] dark:hover:text-[#D4A853] transition-colors"
                        >
                          <Plus className="h-3 w-3" />
                          新建规则文件
                        </button>
                      )}
                    </div>
                  </div>

                  {/* File content viewer & inline editor */}
                  <div className="flex flex-1 flex-col overflow-hidden p-6">
                    {activeFile ? (
                      <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col min-h-0">
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-black/[0.08] dark:border-white/[0.07] pb-2 shrink-0">
                          <span className="font-mono text-xs font-medium text-zinc-800 dark:text-zinc-200">
                            {activeFile.path}
                          </span>
                          <div className="flex items-center gap-3 text-xs">
                            <span className="font-mono tabular-nums text-zinc-500">
                              {activeFile.isBinary
                                ? '二进制资源文件'
                                : `${editingFile ? new Blob([draftContent]).size : activeFile.size} bytes`}
                            </span>
                            {!activeFile.isBinary && !editingFile && (
                              <button
                                type="button"
                                onClick={() => {
                                  setDraftContent(activeFile.content);
                                  setDraftChangelog('');
                                  setEditingFile(true);
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-black/[0.1] dark:border-white/[0.1] px-2.5 py-1 text-[11px] font-medium text-zinc-700 dark:text-zinc-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0"
                              >
                                <Pencil className="h-3 w-3" />
                                编辑文件
                              </button>
                            )}
                            {activeFile.path !== activeSkill.entryPromptPath &&
                              !activeFile.isBinary &&
                              !editingFile && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onUpsertSkill({
                                      ...activeSkill,
                                      entryPromptPath: activeFile.path,
                                      updatedAt: Date.now(),
                                    });
                                    onNotify(`已将 ${activeFile.path} 设为主提示词入口`, 'ok');
                                  }}
                                  className="text-[#B5852A] dark:text-[#D4A853] hover:underline whitespace-nowrap shrink-0"
                                >
                                  设为主入口文件
                                </button>
                              )}
                          </div>
                        </div>

                        {activeFile.isBinary ? (
                          <div className="py-12 text-center text-xs text-zinc-500">
                            该文件为二进制资产（如图片/字体），已索引但不在文本区预览。
                          </div>
                        ) : editingFile ? (
                          <div className="flex flex-1 flex-col gap-3 min-h-0">
                            <textarea
                              value={draftContent}
                              onChange={(e) => setDraftContent(e.target.value)}
                              className="flex-1 min-h-[260px] w-full resize-none rounded-xl border border-black/[0.1] dark:border-white/[0.1] bg-white dark:bg-[#111216] p-4 font-mono text-xs leading-relaxed text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
                            />
                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <input
                                type="text"
                                value={draftChangelog}
                                onChange={(e) => setDraftChangelog(e.target.value)}
                                placeholder="可选：修改说明（将记录到版本历史）"
                                className="flex-1 min-w-[200px] rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-white dark:bg-[#111216] px-3 py-1.5 text-xs text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => setEditingFile(false)}
                                className="inline-flex items-center gap-1 rounded-lg border border-black/[0.1] dark:border-white/[0.1] px-3 py-1.5 text-xs text-zinc-600 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.05] whitespace-nowrap shrink-0"
                              >
                                <X className="h-3.5 w-3.5" />
                                取消
                              </button>
                              <button
                                type="button"
                                onClick={handleSaveEditedFile}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[#141413] dark:bg-[#F4F4F5] px-4 py-1.5 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 whitespace-nowrap shrink-0"
                              >
                                <Save className="h-3.5 w-3.5" />
                                保存为新版本
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex-1 overflow-y-auto">
                            {activeFile.path.toLowerCase().endsWith('.md') ? (
                              <div className="studio-prose text-zinc-800 dark:text-zinc-200">
                                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                                  {activeFile.content.replace(/^---[\s\S]*?---\s*/, '')}
                                </ReactMarkdown>
                              </div>
                            ) : (
                              <pre className="overflow-x-auto rounded-lg border border-black/[0.08] dark:border-white/[0.07] bg-[#141413] p-4 font-mono text-xs leading-relaxed text-zinc-200">
                                {activeFile.content}
                              </pre>
                            )}
                          </div>
                        )}
                      </div>
                    ) : null}
                  </div>
                </div>
              )}

              {detailTab === 'history' && (
                <div className="h-full overflow-y-auto p-6">
                  <div className="mx-auto max-w-3xl space-y-3">
                    {activeSkill.history.map((snap, idx) => (
                      <div
                        key={`${snap.version}-${snap.updatedAt}`}
                        className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-black/[0.08] dark:border-white/[0.07] bg-white dark:bg-[#111216] p-4"
                      >
                        <div>
                          <div className="flex items-center gap-2 text-sm font-semibold text-[#141413] dark:text-[#F4F4F5]">
                            <History className="h-4 w-4 text-[#D4A853]" />
                            <span className="font-mono">v{snap.version}</span>
                            {idx === 0 && (
                              <span className="text-xs font-normal text-emerald-600 dark:text-emerald-400">
                                当前生效
                              </span>
                            )}
                          </div>
                          <div className="mt-1 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                            {new Date(snap.updatedAt).toLocaleString()} · {snap.sourceLabel} · {snap.files.length} 个文件
                          </div>
                          <p className="mt-1.5 text-xs text-zinc-600 dark:text-zinc-300">
                            {snap.changelog}
                          </p>
                        </div>
                        {idx > 0 && (
                          <button
                            type="button"
                            onClick={() => handleRollback(activeSkill, idx)}
                            className="inline-flex items-center gap-1 rounded-lg border border-black/[0.08] dark:border-white/[0.09] px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-black/[0.04] dark:hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            回滚至此版本
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {detailTab === 'validation' && (
                <div className="h-full overflow-y-auto p-6">
                  <div className="mx-auto max-w-2xl space-y-2.5">
                    {activeSkill.validationIssues.map((issue, idx) => (
                      <div
                        key={idx}
                        className="flex items-start gap-3 rounded-lg border border-black/[0.08] dark:border-white/[0.07] bg-white dark:bg-[#111216] p-4 text-sm"
                      >
                        {issue.level === 'ok' ? (
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                        ) : (
                          <AlertCircle
                            className={`mt-0.5 h-4 w-4 shrink-0 ${
                              issue.level === 'error' ? 'text-red-500' : 'text-[#D4A853]'
                            }`}
                          />
                        )}
                        <span className="text-zinc-700 dark:text-zinc-200">
                          {issue.message}
                        </span>
                      </div>
                    ))}
                    {activeSkill.sourceUrl && (
                      <div className="mt-4 rounded-lg border border-black/[0.08] dark:border-white/[0.07] bg-white dark:bg-[#111216] p-4 text-xs text-zinc-500 dark:text-zinc-400">
                        来源地址：<span className="font-mono break-all text-zinc-700 dark:text-zinc-300">{activeSkill.sourceUrl}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        danger
        title={`删除 SKILL 包「${deleteTarget?.name || ''}」？`}
        description="删除后该技能包及其所有版本历史将被移除。若已有项目集数引用此技能，下次创作时将自动切换至其他可用技能包。"
        confirmLabel="确认删除"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            onDeleteSkill(deleteTarget.id);
            setDeleteTarget(null);
          }
        }}
      />
    </div>
  );
}
