import React, { useRef, useState } from 'react';
import { Archive, Download, Upload } from 'lucide-react';
import {
  ApiProviderConfig,
  KnowledgeEntry,
  Project,
  SkillPackage,
  StudioBackupPayload,
} from '../types/studio';
import {
  buildBackupPayload,
  downloadTextFile,
  parseBackupFileContent,
} from '../lib/storage';
import { ConfirmModal } from './ConfirmModal';

interface BackupViewProps {
  projects: Project[];
  skills: SkillPackage[];
  apiProviders: ApiProviderConfig[];
  customKnowledge: KnowledgeEntry[];
  theme: 'dark' | 'light';
  activeProjectId: string | null;
  onRestore: (payload: StudioBackupPayload, mode: 'merge' | 'replace') => void;
  onNotify: (message: string, tone?: 'ok' | 'warn' | 'error') => void;
}

export function BackupView({
  projects,
  skills,
  apiProviders,
  customKnowledge,
  theme,
  activeProjectId,
  onRestore,
  onNotify,
}: BackupViewProps) {
  const [includeKeys, setIncludeKeys] = useState(false);
  const [pendingBackup, setPendingBackup] = useState<StudioBackupPayload | null>(null);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const totalEpisodes = projects.reduce((sum, p) => sum + p.episodes.length, 0);
  const completedEpisodes = projects.reduce(
    (sum, p) =>
      sum + p.episodes.filter((e) => e.storyboard.trim().length > 0).length,
    0
  );
  const totalMemory = projects.reduce(
    (sum, p) =>
      sum +
      p.memory.characters.length +
      p.memory.scenes.length +
      p.memory.props.length +
      p.memory.continuityNotes.length,
    0
  );

  const handleExport = () => {
    const payload = buildBackupPayload(
      {
        projects,
        skills,
        apiProviders,
        customKnowledge,
        activeProjectId,
        theme,
      },
      includeKeys
    );
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    downloadTextFile(
      `jingshu-backup-${stamp}.json`,
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8'
    );
    onNotify(
      includeKeys
        ? '已导出完整备份（包含第三方 API 密钥，请妥善保管）'
        : '已导出安全备份（已自动剥离第三方 API 密钥明文）',
      'ok'
    );
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseBackupFileContent(text);
      setPendingBackup(parsed);
      onNotify('已读取备份文件，请确认恢复方式', 'ok');
    } catch (err) {
      onNotify(
        `读取备份失败：${err instanceof Error ? err.message : '文件格式无效'}`,
        'error'
      );
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="mx-auto max-w-4xl space-y-6">
        {/* Summary Stats */}
        <section className="rounded-xl border border-black/[0.08] dark:border-white/[0.07] bg-white dark:bg-[#111216] p-6">
          <h2 className="text-base font-semibold text-[#141413] dark:text-[#F4F4F5]">
            当前工作台数据概览
          </h2>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            所有数据实时保存在当前浏览器本地存储（IndexedDB），建议在重要里程碑后定期导出 JSON 备份归档。
          </p>

          <div className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4 border-t border-black/[0.06] dark:border-white/[0.07] pt-5">
            <div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400">项目文件夹</div>
              <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#141413] dark:text-white">
                {projects.length}
              </div>
            </div>
            <div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400">已生成 / 总集数</div>
              <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#141413] dark:text-white">
                {completedEpisodes}/{totalEpisodes}
              </div>
            </div>
            <div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400">记忆库条目</div>
              <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#141413] dark:text-white">
                {totalMemory}
              </div>
            </div>
            <div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400">SKILL / 自定义词条</div>
              <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#141413] dark:text-white">
                {skills.length} / {customKnowledge.length}
              </div>
            </div>
          </div>
        </section>

        {/* Export & Import Split */}
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          {/* Export */}
          <section className="flex flex-col rounded-xl border border-black/[0.08] dark:border-white/[0.07] bg-white dark:bg-[#111216] p-6">
            <div className="flex items-center gap-2.5">
              <Download className="h-5 w-5 text-[#B5852A] dark:text-[#D4A853]" />
              <h3 className="text-base font-semibold text-[#141413] dark:text-[#F4F4F5]">
                导出全量备份
              </h3>
            </div>
            <p className="mt-2 flex-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              打包导出全部项目（含大纲、人物小传、分集原文、分镜提示词与修订历史）、记忆库、已上传的 SKILL 多文件包及自定义知识库词条。
            </p>

            <label className="mt-4 flex cursor-pointer items-center gap-2 text-xs text-zinc-700 dark:text-zinc-300">
              <input
                type="checkbox"
                checked={includeKeys}
                onChange={(e) => setIncludeKeys(e.target.checked)}
                className="h-4 w-4 rounded accent-[#D4A853]"
              />
              <span>一并导出第三方 API Key 明文（默认关闭，更安全）</span>
            </label>

            <button
              type="button"
              onClick={handleExport}
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#141413] dark:bg-[#F4F4F5] px-4 py-2.5 text-sm font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 transition-colors"
            >
              <Archive className="h-4 w-4" />
              下载 JSON 备份文件
            </button>
          </section>

          {/* Restore */}
          <section className="flex flex-col rounded-xl border border-black/[0.08] dark:border-white/[0.07] bg-white dark:bg-[#111216] p-6">
            <div className="flex items-center gap-2.5">
              <Upload className="h-5 w-5 text-[#B5852A] dark:text-[#D4A853]" />
              <h3 className="text-base font-semibold text-[#141413] dark:text-[#F4F4F5]">
                恢复 / 导入备份
              </h3>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
              选择此前导出的 <code className="font-mono">.json</code> 备份文件。导入前将展示数据清单预览，可自由选择「合并导入」或「完全覆盖」。
            </p>

            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handleFileChange}
            />

            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="mt-auto inline-flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-black/[0.12] dark:border-white/[0.12] py-6 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:border-[#D4A853] hover:bg-[#D4A853]/5 transition-colors"
            >
              <Upload className="h-4 w-4" />
              选择 JSON 备份文件进行预览
            </button>
          </section>
        </div>

        {/* Pending Backup Preview */}
        {pendingBackup && (
          <section className="rounded-xl border border-[#D4A853]/40 bg-white dark:bg-[#111216] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-[#141413] dark:text-[#F4F4F5]">
                  备份预览与恢复确认
                </h3>
                <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                  导出时间：{new Date(pendingBackup.exportedAt).toLocaleString()} ·{' '}
                  {pendingBackup.includesApiKeys ? '含 API 密钥' : '不含 API 密钥'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingBackup(null)}
                className="text-xs text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
              >
                取消导入
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 rounded-lg bg-[#F6F5F1] dark:bg-[#0D0E11] p-4 text-xs tabular-nums">
              <div>
                <span className="text-zinc-500">项目：</span>
                <span className="font-mono font-semibold text-[#141413] dark:text-white">
                  {pendingBackup.data.projects.length} 个
                </span>
              </div>
              <div>
                <span className="text-zinc-500">SKILL：</span>
                <span className="font-mono font-semibold text-[#141413] dark:text-white">
                  {pendingBackup.data.skills.length} 个
                </span>
              </div>
              <div>
                <span className="text-zinc-500">API 配置：</span>
                <span className="font-mono font-semibold text-[#141413] dark:text-white">
                  {pendingBackup.data.apiProviders.length} 个
                </span>
              </div>
              <div>
                <span className="text-zinc-500">自定义词条：</span>
                <span className="font-mono font-semibold text-[#141413] dark:text-white">
                  {pendingBackup.data.customKnowledge.length} 条
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="flex cursor-pointer items-center gap-2 text-zinc-700 dark:text-zinc-200">
                <input
                  type="radio"
                  name="restoreMode"
                  checked={restoreMode === 'merge'}
                  onChange={() => setRestoreMode('merge')}
                  className="accent-[#D4A853]"
                />
                <span>合并导入（按 ID 保留当前已有数据并补充/更新）</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-zinc-700 dark:text-zinc-200">
                <input
                  type="radio"
                  name="restoreMode"
                  checked={restoreMode === 'replace'}
                  onChange={() => setRestoreMode('replace')}
                  className="accent-[#D4A853]"
                />
                <span>完全覆盖恢复（替换当前工作台全部数据）</span>
              </label>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  if (restoreMode === 'replace') {
                    setConfirmOpen(true);
                  } else {
                    onRestore(pendingBackup, 'merge');
                    setPendingBackup(null);
                  }
                }}
                className="rounded-lg bg-[#141413] dark:bg-[#F4F4F5] px-5 py-2 text-sm font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 transition-colors"
              >
                {restoreMode === 'merge' ? '确认合并导入' : '执行覆盖恢复'}
              </button>
            </div>
          </section>
        )}
      </div>

      <ConfirmModal
        open={confirmOpen}
        danger
        title="确认完全覆盖当前工作台数据？"
        description="覆盖恢复将用所选备份替换你当前的项目、SKILL 包与自定义知识词条。此操作无法撤销。"
        confirmLabel="确认覆盖"
        onCancel={() => setConfirmOpen(false)}
        onConfirm={() => {
          if (pendingBackup) {
            onRestore(pendingBackup, 'replace');
            setPendingBackup(null);
          }
          setConfirmOpen(false);
        }}
      />
    </div>
  );
}
