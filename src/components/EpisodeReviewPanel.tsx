import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckSquare,
  Loader2,
  ShieldCheck,
  Sparkles,
  Square,
  Wand2,
  X,
} from 'lucide-react';
import {
  ApiProviderConfig,
  Episode,
  EpisodeReviewReport,
  Project,
  ReviewIssue,
} from '../types/studio';
import { parseStoryboardShots } from '../lib/scriptParser';

interface EpisodeReviewPanelProps {
  project: Project;
  episode: Episode;
  provider: ApiProviderConfig | null;
  memoryContext: string;
  prevEpisodeStoryboard: string;
  skillBundle: string;
  onUpdateEpisode: (updater: (ep: Episode) => Episode) => void;
  onNotify: (message: string, tone?: 'ok' | 'warn' | 'error') => void;
  onJumpTab: (tab: 'text' | 'script') => void;
}

type CategoryFilter = 'all' | 'logic' | 'prompt' | 'camera';

const CATEGORY_META: Record<
  ReviewIssue['category'],
  { label: string; tone: string }
> = {
  logic: {
    label: '剧情逻辑',
    tone: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  },
  prompt: {
    label: '提示词专业度',
    tone: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  },
  camera: {
    label: '镜头与运镜',
    tone: 'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300',
  },
};

const SEVERITY_META: Record<ReviewIssue['severity'], { label: string; dot: string }> = {
  high: { label: '高优先', dot: 'bg-red-500' },
  medium: { label: '建议改', dot: 'bg-amber-500' },
  low: { label: '可优化', dot: 'bg-zinc-400' },
};

export function EpisodeReviewPanel({
  project,
  episode,
  provider,
  memoryContext,
  prevEpisodeStoryboard,
  skillBundle,
  onUpdateEpisode,
  onNotify,
  onJumpTab,
}: EpisodeReviewPanelProps) {
  const report = episode.lastReview;
  const [auditing, setAuditing] = useState(false);
  const [repairingTarget, setRepairingTarget] = useState<'script' | 'storyboard' | null>(null);
  const [catFilter, setCatFilter] = useState<CategoryFilter>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [customFixNote, setCustomFixNote] = useState('');
  const [pendingRepair, setPendingRepair] = useState<{
    target: 'script' | 'storyboard';
    content: string;
    changeSummary: string;
  } | null>(null);

  // Pre-select high & medium issues when report updates or episode changes
  useEffect(() => {
    if (!report) {
      setSelectedIds([]);
      setPendingRepair(null);
      return;
    }
    setSelectedIds(
      report.issues
        .filter((i) => i.severity === 'high' || i.severity === 'medium')
        .map((i) => i.id)
    );
    setPendingRepair(null);
  }, [episode.id, report?.auditedAt]);

  const filteredIssues = useMemo(() => {
    if (!report) return [];
    if (catFilter === 'all') return report.issues;
    return report.issues.filter((i) => i.category === catFilter);
  }, [report, catFilter]);

  const selectedScriptIssues = useMemo(
    () =>
      (report?.issues || []).filter(
        (i) => selectedIds.includes(i.id) && i.target === 'script'
      ),
    [report, selectedIds]
  );

  const selectedBoardIssues = useMemo(
    () =>
      (report?.issues || []).filter(
        (i) => selectedIds.includes(i.id) && i.target === 'storyboard'
      ),
    [report, selectedIds]
  );

  const handleAudit = async () => {
    if (!provider) {
      onNotify('请先在 API 接口中配置可用模型', 'warn');
      return;
    }
    if (!episode.rawText.trim() && !episode.storyboard.trim()) {
      onNotify('当前集剧本原文与分镜提示词均为空，无法审校', 'warn');
      return;
    }

    setAuditing(true);
    setPendingRepair(null);
    try {
      const resp = await fetch('/api/review/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: {
            ...provider,
            model: episode.generationParams.model || provider.model,
          },
          projectName: project.name,
          style: project.style,
          aspectRatio: project.aspectRatio,
          episodeNumber: episode.episodeNumber,
          episodeTitle: episode.title,
          dramaType: episode.generationParams.dramaType || episode.dramaType,
          pacing: episode.generationParams.pacing,
          rawScript: episode.rawText,
          storyboardText: episode.storyboard,
          memoryContext,
          prevEpisodeStoryboard,
          skillSummary: skillBundle.slice(0, 3000),
        }),
      });
      const json = (await resp.json()) as {
        ok?: boolean;
        data?: EpisodeReviewReport;
        error?: string;
      };
      if (!json.ok || !json.data) {
        onNotify(json.error || '审校失败，请检查 API 连通性', 'error');
        return;
      }
      onUpdateEpisode((ep) => ({
        ...ep,
        lastReview: json.data,
        updatedAt: Date.now(),
      }));
      onNotify(
        `已完成第 ${episode.episodeNumber} 集审校：综合 ${json.data.overallScore} 分，发现 ${json.data.issues.length} 处待优化点`,
        'ok'
      );
    } catch {
      onNotify('审校请求失败，请检查网络或模型配置', 'error');
    } finally {
      setAuditing(false);
    }
  };

  const handleRepair = async (target: 'script' | 'storyboard') => {
    if (!provider) {
      onNotify('请先在 API 接口中配置可用模型', 'warn');
      return;
    }
    if (target === 'script' && !episode.rawText.trim()) {
      onNotify('本集剧本原文为空，无法修复', 'warn');
      return;
    }
    if (target === 'storyboard' && !episode.storyboard.trim()) {
      onNotify('本集尚未生成分镜提示词，无法优化', 'warn');
      return;
    }

    const picked =
      target === 'script'
        ? selectedScriptIssues.length > 0
          ? selectedScriptIssues
          : (report?.issues || []).filter((i) => i.target === 'script' || i.category === 'logic')
        : selectedBoardIssues.length > 0
          ? selectedBoardIssues
          : (report?.issues || []).filter((i) => i.target === 'storyboard');

    setRepairingTarget(target);
    try {
      const resp = await fetch('/api/review/repair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: {
            ...provider,
            model: episode.generationParams.model || provider.model,
          },
          target,
          projectName: project.name,
          style: project.style,
          aspectRatio: project.aspectRatio,
          episodeNumber: episode.episodeNumber,
          episodeTitle: episode.title,
          dramaType: episode.generationParams.dramaType || episode.dramaType,
          pacing: episode.generationParams.pacing,
          rawScript: episode.rawText,
          storyboardText: episode.storyboard,
          memoryContext,
          skillBundle,
          selectedIssues: picked.map((i) => ({
            category: CATEGORY_META[i.category].label,
            location: i.location,
            problem: i.problem,
            suggestion: i.suggestion,
          })),
          customInstruction: customFixNote.trim(),
        }),
      });
      const json = (await resp.json()) as {
        ok?: boolean;
        content?: string;
        changeSummary?: string;
        error?: string;
      };
      if (!json.ok || !json.content) {
        onNotify(json.error || 'AI 修复失败，请稍后重试', 'error');
        return;
      }
      setPendingRepair({
        target,
        content: json.content,
        changeSummary: json.changeSummary || '已完成定向修复。',
      });
      onNotify('已生成修复预览稿，请核对后点击采纳应用', 'ok');
    } catch {
      onNotify('AI 修复请求失败，请检查网络或 API 配置', 'error');
    } finally {
      setRepairingTarget(null);
    }
  };

  const applyPendingRepair = () => {
    if (!pendingRepair) return;
    const now = Date.now();
    if (pendingRepair.target === 'script') {
      onUpdateEpisode((ep) => ({
        ...ep,
        rawText: pendingRepair.content,
        updatedAt: now,
      }));
      onNotify('已将 AI 逻辑修复稿应用到本集剧本原文', 'ok');
      setPendingRepair(null);
      onJumpTab('script');
      return;
    }

    const parsed = parseStoryboardShots(pendingRepair.content);
    onUpdateEpisode((ep) => ({
      ...ep,
      revisions: [
        {
          id: `rev-audit-${now}`,
          createdAt: now,
          label: '审校优化前备份',
          content: ep.storyboard,
          model: '手动审校备份',
          skillName: '自动备份',
        },
        ...ep.revisions,
      ].slice(0, 12),
      storyboard: pendingRepair.content,
      estimatedDurationSec: parsed.totalDurationSec,
      shotCount: parsed.shotCount,
      status: 'completed',
      updatedAt: now,
    }));
    onNotify('已采纳 AI 优化后的分镜提示词（原稿已自动存入修订历史）', 'ok');
    setPendingRepair(null);
    onJumpTab('text');
  };

  const toggleIssue = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const scoreColor = (score: number) => {
    if (score === 0) return 'text-zinc-400';
    if (score >= 85) return 'text-emerald-600 dark:text-emerald-400';
    if (score >= 70) return 'text-[#B5852A] dark:text-[#D4A853]';
    return 'text-red-500 dark:text-red-400';
  };

  return (
    <div className="space-y-4">
      {/* Control Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111216] p-4">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-[#141413] dark:text-[#F4F4F5]">
            <ShieldCheck className="h-4 w-4 text-[#B5852A] dark:text-[#D4A853]" />
            连续审校与剧情一致性自检
          </h3>
          <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
            仅在你主动点击时运行：核查原剧本逻辑与前情衔接、提示词专业度、镜头与运镜有效性，并支持 AI 定向修复预览。
          </p>
        </div>

        <button
          type="button"
          disabled={auditing || repairingTarget !== null}
          onClick={handleAudit}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#141413] dark:bg-[#F4F4F5] px-4 py-2 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap shrink-0"
        >
          {auditing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" />
          )}
          {auditing ? '正在深度审校…' : report ? '重新审校本集' : '开始全面审校'}
        </button>
      </div>

      {/* Empty State */}
      {!report && !auditing && (
        <div className="rounded-xl border border-dashed border-black/[0.1] dark:border-white/[0.1] px-6 py-14 text-center space-y-2">
          <div className="text-xs font-medium text-zinc-700 dark:text-zinc-200">
            尚未对第 {episode.episodeNumber} 集执行审校
          </div>
          <p className="mx-auto max-w-md text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
            点击上方「开始全面审校」即可检查本集原剧本是否存在逻辑漏洞（即使尚未生成分镜也能先审剧本），或在生成分镜后核查提示词专业度与运镜合理性。
          </p>
        </div>
      )}

      {/* Pending AI Repair Preview */}
      {pendingRepair && (
        <div className="overflow-hidden rounded-xl border border-[#D4A853]/45 bg-white dark:bg-[#111216] shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D4A853]/25 bg-[#D4A853]/10 px-4 py-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#7B5613] dark:text-[#F0CF89]">
                {pendingRepair.target === 'script'
                  ? 'AI 原剧本逻辑修复预览（尚未覆盖原稿）'
                  : 'AI 分镜提示词优化预览（采纳时会自动备份原稿）'}
              </div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-700 dark:text-zinc-300">
                改动摘要：{pendingRepair.changeSummary}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setPendingRepair(null)}
                className="inline-flex items-center gap-1 rounded-md border border-black/[0.12] dark:border-white/[0.15] px-2.5 py-1.5 text-xs text-zinc-600 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
              >
                <X className="h-3.5 w-3.5" />
                放弃
              </button>
              <button
                type="button"
                onClick={applyPendingRepair}
                className="inline-flex items-center gap-1 rounded-md bg-[#141413] dark:bg-[#D4A853] px-3 py-1.5 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90"
              >
                <Check className="h-3.5 w-3.5" />
                {pendingRepair.target === 'script' ? '采纳并应用到剧本' : '采纳并应用到分镜'}
              </button>
            </div>
          </div>
          <pre className="max-h-[340px] overflow-y-auto whitespace-pre-wrap break-words bg-[#FAF9F6] dark:bg-[#0B0C0E] p-4 font-mono text-xs leading-relaxed text-zinc-800 dark:text-zinc-200">
            {pendingRepair.content}
          </pre>
        </div>
      )}

      {/* Report Scores & Verdict */}
      {report && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: '综合评分', value: report.overallScore },
              { label: '剧情逻辑一致', value: report.scores.logicConsistency },
              { label: '提示词专业度', value: report.scores.promptProfessionalism },
              { label: '镜头运镜有效', value: report.scores.cameraCraft },
            ].map((item) => (
              <div
                key={item.label}
                className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111216] px-4 py-3"
              >
                <div className="text-[11px] text-zinc-500 dark:text-zinc-400">
                  {item.label}
                </div>
                <div
                  className={`mt-1 font-mono text-xl font-semibold tabular-nums ${scoreColor(item.value)}`}
                >
                  {item.value === 0 ? '—' : item.value}
                </div>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111216] p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#141413] dark:text-[#F4F4F5]">
                审校总评
              </span>
              <span className="text-[11px] text-zinc-400 tabular-nums">
                {new Date(report.auditedAt).toLocaleString()}
              </span>
            </div>
            <p className="text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
              {report.summary}
            </p>
            {report.strengths.length > 0 && (
              <div className="pt-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                亮点：{report.strengths.join('；')}
              </div>
            )}
          </div>

          {/* Filter & AI Repair Actions */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-black/[0.04] dark:bg-white/[0.05] p-1">
              {(
                [
                  { id: 'all', label: `全部 (${report.issues.length})` },
                  {
                    id: 'logic',
                    label: `剧情逻辑 (${report.issues.filter((i) => i.category === 'logic').length})`,
                  },
                  {
                    id: 'prompt',
                    label: `提示词 (${report.issues.filter((i) => i.category === 'prompt').length})`,
                  },
                  {
                    id: 'camera',
                    label: `运镜 (${report.issues.filter((i) => i.category === 'camera').length})`,
                  },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setCatFilter(f.id)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    catFilter === f.id
                      ? 'bg-white dark:bg-[#23262E] text-[#141413] dark:text-white shadow-sm'
                      : 'text-zinc-500 dark:text-zinc-400'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {episode.rawText.trim() && (
                <button
                  type="button"
                  disabled={repairingTarget !== null || auditing}
                  onClick={() => handleRepair('script')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-500/15 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                >
                  {repairingTarget === 'script' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5" />
                  )}
                  AI 修复原剧本逻辑
                  {selectedScriptIssues.length > 0 ? ` (${selectedScriptIssues.length})` : ''}
                </button>
              )}
              {episode.storyboard.trim() && (
                <button
                  type="button"
                  disabled={repairingTarget !== null || auditing}
                  onClick={() => handleRepair('storyboard')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#141413] dark:bg-[#F4F4F5] px-3 py-1.5 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 disabled:opacity-50 transition-opacity whitespace-nowrap shrink-0"
                >
                  {repairingTarget === 'storyboard' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="h-3.5 w-3.5" />
                  )}
                  AI 优化分镜提示词
                  {selectedBoardIssues.length > 0 ? ` (${selectedBoardIssues.length})` : ''}
                </button>
              )}
            </div>
          </div>

          <input
            type="text"
            value={customFixNote}
            onChange={(e) => setCustomFixNote(e.target.value)}
            placeholder="可选：补充修复要求（例如：保留结尾悬念不变，只补足反派动机和第 4 镜正反打衔接）"
            className="w-full rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-[#111216] px-3 py-2 text-xs text-[#141413] dark:text-zinc-100 placeholder:text-zinc-400 focus:border-[#D4A853] focus:outline-none"
          />

          {/* Issue Checklist */}
          <div className="space-y-2.5">
            {filteredIssues.length === 0 ? (
              <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111216] py-8 text-center text-xs text-zinc-500">
                当前分类下未检出问题
              </div>
            ) : (
              filteredIssues.map((iss) => {
                const checked = selectedIds.includes(iss.id);
                const cat = CATEGORY_META[iss.category];
                const sev = SEVERITY_META[iss.severity];
                return (
                  <div
                    key={iss.id}
                    onClick={() => toggleIssue(iss.id)}
                    className={`cursor-pointer rounded-xl border p-3.5 transition-colors ${
                      checked
                        ? 'border-[#B5852A]/50 dark:border-[#D4A853]/45 bg-white dark:bg-[#13141A]'
                        : 'border-black/[0.08] dark:border-white/[0.08] bg-white/80 dark:bg-[#111216] opacity-80'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <span className="mt-0.5 shrink-0">
                        {checked ? (
                          <CheckSquare className="h-4 w-4 text-[#B5852A] dark:text-[#D4A853]" />
                        ) : (
                          <Square className="h-4 w-4 text-zinc-400" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          <span
                            className={`rounded border px-1.5 py-0.5 font-medium ${cat.tone}`}
                          >
                            {cat.label}
                          </span>
                          <span className="inline-flex items-center gap-1 text-zinc-500 dark:text-zinc-400">
                            <span className={`h-1.5 w-1.5 rounded-full ${sev.dot}`} />
                            {sev.label}
                          </span>
                          <span className="rounded bg-black/[0.05] dark:bg-white/[0.07] px-1.5 py-0.5 text-zinc-600 dark:text-zinc-300">
                            目标：{iss.target === 'script' ? '原剧本' : '分镜稿'}
                          </span>
                          <span className="font-mono text-zinc-500 dark:text-zinc-400 truncate">
                            {iss.location}
                          </span>
                        </div>
                        <p className="text-xs leading-relaxed text-[#141413] dark:text-zinc-100">
                          {iss.problem}
                        </p>
                        {iss.suggestion && (
                          <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
                            <span className="font-medium text-[#9A6F1E] dark:text-[#D4A853]">
                              建议：
                            </span>
                            {iss.suggestion}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </>
      )}
    </div>
  );
}
