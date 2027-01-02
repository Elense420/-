import React, { useMemo, useState } from 'react';
import { ArrowUpRight, CheckSquare, Replace, Search, Square } from 'lucide-react';
import { Episode, Project } from '../types/studio';
import { ensureProjectArcs } from '../lib/arcHelpers';
import { parseStoryboardShots } from '../lib/scriptParser';
import { ConfirmModal } from './ConfirmModal';

interface GlobalSearchReplacePanelProps {
  project: Project;
  defaultArcId?: string;
  onUpdateProject: (updated: Project) => void;
  onJumpToEpisode?: (episodeId: string) => void;
  onNotify: (message: string, tone?: 'ok' | 'warn' | 'error') => void;
}

type SearchScope = 'both' | 'storyboard' | 'rawText';

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function countOccurrences(text: string, needle: string, caseSensitive: boolean): number {
  if (!needle || !text) return 0;
  const src = caseSensitive ? text : text.toLowerCase();
  const target = caseSensitive ? needle : needle.toLowerCase();
  let count = 0;
  let pos = 0;
  while ((pos = src.indexOf(target, pos)) !== -1) {
    count++;
    pos += target.length;
  }
  return count;
}

function extractSnippetParts(
  text: string,
  needle: string,
  caseSensitive: boolean
): Array<{ text: string; hit: boolean }> | null {
  if (!needle || !text) return null;
  const src = caseSensitive ? text : text.toLowerCase();
  const target = caseSensitive ? needle : needle.toLowerCase();
  const idx = src.indexOf(target);
  if (idx === -1) return null;
  const start = Math.max(0, idx - 26);
  const end = Math.min(text.length, idx + needle.length + 42);
  const slice = text.slice(start, end).replace(/\n+/g, ' ');
  const relStart = idx - start;
  const relEnd = relStart + needle.length;
  const parts: Array<{ text: string; hit: boolean }> = [];
  if (start > 0) parts.push({ text: '…', hit: false });
  if (relStart > 0) parts.push({ text: slice.slice(0, relStart), hit: false });
  parts.push({ text: slice.slice(relStart, relEnd), hit: true });
  if (relEnd < slice.length) parts.push({ text: slice.slice(relEnd), hit: false });
  if (end < text.length) parts.push({ text: '…', hit: false });
  return parts;
}

interface SearchHit {
  episode: Episode;
  arcTitle: string;
  scriptHits: number;
  storyboardHits: number;
  scriptSnippet: Array<{ text: string; hit: boolean }> | null;
  storyboardSnippet: Array<{ text: string; hit: boolean }> | null;
}

export function GlobalSearchReplacePanel({
  project,
  defaultArcId = 'all',
  onUpdateProject,
  onJumpToEpisode,
  onNotify,
}: GlobalSearchReplacePanelProps) {
  const { arcs, episodes } = useMemo(() => ensureProjectArcs(project), [project]);
  const arcTitleMap = useMemo(() => {
    const m = new Map<string, string>();
    arcs.forEach((a) => m.set(a.id, a.title));
    return m;
  }, [arcs]);

  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [scope, setScope] = useState<SearchScope>('both');
  const [arcFilter, setArcFilter] = useState<string>(defaultArcId);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [excludedIds, setExcludedIds] = useState<string[]>([]);
  const [showConfirm, setShowConfirm] = useState(false);

  const hits = useMemo<SearchHit[]>(() => {
    const needle = query;
    if (!needle.trim()) return [];
    return episodes
      .filter((ep) => arcFilter === 'all' || ep.arcId === arcFilter)
      .map((ep) => {
        const scriptHits =
          scope === 'both' || scope === 'rawText'
            ? countOccurrences(ep.rawText, needle, caseSensitive)
            : 0;
        const storyboardHits =
          scope === 'both' || scope === 'storyboard'
            ? countOccurrences(ep.storyboard, needle, caseSensitive)
            : 0;
        if (scriptHits === 0 && storyboardHits === 0) return null;
        return {
          episode: ep,
          arcTitle: (ep.arcId && arcTitleMap.get(ep.arcId)) || '未分卡',
          scriptHits,
          storyboardHits,
          scriptSnippet:
            scriptHits > 0 ? extractSnippetParts(ep.rawText, needle, caseSensitive) : null,
          storyboardSnippet:
            storyboardHits > 0
              ? extractSnippetParts(ep.storyboard, needle, caseSensitive)
              : null,
        };
      })
      .filter((h): h is SearchHit => h !== null);
  }, [episodes, query, scope, arcFilter, caseSensitive, arcTitleMap]);

  const selectedHits = useMemo(
    () => hits.filter((h) => !excludedIds.includes(h.episode.id)),
    [hits, excludedIds]
  );

  const totalMatches = useMemo(
    () => selectedHits.reduce((sum, h) => sum + h.scriptHits + h.storyboardHits, 0),
    [selectedHits]
  );

  const toggleEpisode = (epId: string) => {
    setExcludedIds((prev) =>
      prev.includes(epId) ? prev.filter((id) => id !== epId) : [...prev, epId]
    );
  };

  const executeBatchReplace = () => {
    if (!query || selectedHits.length === 0) return;
    const selectedSet = new Set(selectedHits.map((h) => h.episode.id));
    const re = new RegExp(escapeRegExp(query), caseSensitive ? 'g' : 'gi');
    const now = Date.now();
    let replacedCount = 0;

    const nextEpisodes = project.episodes.map((ep) => {
      if (!selectedSet.has(ep.id)) return ep;
      let changed = false;
      let nextRaw = ep.rawText;
      let nextBoard = ep.storyboard;
      let nextRevs = ep.revisions;

      if ((scope === 'both' || scope === 'rawText') && ep.rawText) {
        const count = countOccurrences(ep.rawText, query, caseSensitive);
        if (count > 0) {
          nextRaw = ep.rawText.replace(re, () => replacement);
          replacedCount += count;
          changed = true;
        }
      }

      if ((scope === 'both' || scope === 'storyboard') && ep.storyboard) {
        const count = countOccurrences(ep.storyboard, query, caseSensitive);
        if (count > 0) {
          // Keep automatic backup revision before modifying storyboard
          nextRevs = [
            {
              id: `rev-rep-${now}-${ep.episodeNumber}`,
              createdAt: now,
              label: `批量替换前备份：${query.slice(0, 12)}`,
              content: ep.storyboard,
              model: '批量术语替换',
              skillName: '自动备份',
            },
            ...ep.revisions,
          ].slice(0, 12);
          nextBoard = ep.storyboard.replace(re, () => replacement);
          replacedCount += count;
          changed = true;
        }
      }

      if (!changed) return ep;
      const parsed = nextBoard !== ep.storyboard ? parseStoryboardShots(nextBoard) : null;
      return {
        ...ep,
        rawText: nextRaw,
        storyboard: nextBoard,
        revisions: nextRevs,
        ...(parsed
          ? {
              shotCount: parsed.shotCount,
              estimatedDurationSec: parsed.totalDurationSec,
            }
          : {}),
        updatedAt: now,
      };
    });

    onUpdateProject({
      ...project,
      episodes: nextEpisodes,
      updatedAt: now,
    });
    setShowConfirm(false);
    setExcludedIds([]);
    onNotify(
      `已完成跨集批量替换：${selectedHits.length} 集共 ${replacedCount} 处（涉及的分镜已自动备份到修订记录）`,
      'ok'
    );
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111216] p-4 space-y-3">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              查找术语 / 角色名 / 提示词片段
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setExcludedIds([]);
                }}
                placeholder="例如：林烬、青云宗、冷暖撞色…"
                className="w-full rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#0B0C0E] py-2 pl-9 pr-3 text-xs text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
              替换为（留空表示删除命中词）
            </label>
            <div className="relative">
              <Replace className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                value={replacement}
                onChange={(e) => setReplacement(e.target.value)}
                placeholder="输入新术语或新角色名…"
                className="w-full rounded-lg border border-black/[0.1] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#0B0C0E] py-2 pl-9 pr-3 text-xs text-[#141413] dark:text-zinc-100 focus:border-[#D4A853] focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 rounded-lg bg-black/[0.04] dark:bg-white/[0.05] p-0.5">
              {(
                [
                  { id: 'both', label: '剧本 + 分镜' },
                  { id: 'storyboard', label: '仅分镜' },
                  { id: 'rawText', label: '仅剧本' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setScope(opt.id)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    scope === opt.id
                      ? 'bg-white dark:bg-[#23262E] text-[#141413] dark:text-white shadow-sm'
                      : 'text-zinc-500 dark:text-zinc-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <select
              value={arcFilter}
              onChange={(e) => setArcFilter(e.target.value)}
              className="rounded-lg border border-black/[0.09] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-2.5 py-1 text-[11px] text-zinc-700 dark:text-zinc-200 focus:border-[#D4A853] focus:outline-none"
            >
              <option value="all">全部分卡（{episodes.length} 集）</option>
              {arcs.map((a) => (
                <option key={a.id} value={a.id}>
                  仅 {a.title}
                </option>
              ))}
            </select>

            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-zinc-600 dark:text-zinc-300">
              <input
                type="checkbox"
                checked={caseSensitive}
                onChange={(e) => setCaseSensitive(e.target.checked)}
                className="h-3.5 w-3.5 accent-[#D4A853]"
              />
              区分大小写
            </label>
          </div>

          <button
            type="button"
            disabled={!query.trim() || selectedHits.length === 0}
            onClick={() => setShowConfirm(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#141413] dark:bg-[#F4F4F5] px-4 py-1.5 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 disabled:opacity-40 transition-opacity whitespace-nowrap shrink-0 tabular-nums"
          >
            <Replace className="h-3.5 w-3.5" />
            批量替换所选（{selectedHits.length} 集 / {totalMatches} 处）
          </button>
        </div>
      </div>

      {/* Results List */}
      {!query.trim() ? (
        <div className="rounded-xl border border-dashed border-black/[0.1] dark:border-white/[0.1] py-12 text-center text-xs text-zinc-500 dark:text-zinc-400">
          输入关键词即可在全剧或指定分卡内检索角色名、术语与提示词，并支持批量替换（自动备份原分镜版本）
        </div>
      ) : hits.length === 0 ? (
        <div className="rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111216] py-12 text-center text-xs text-zinc-500 dark:text-zinc-400">
          未在当前范围内找到匹配「{query}」的内容
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111216]">
          <div className="flex items-center justify-between gap-3 border-b border-black/[0.06] dark:border-white/[0.06] px-4 py-2.5 text-xs">
            <span className="text-zinc-600 dark:text-zinc-300 tabular-nums">
              共命中 <strong>{hits.length}</strong> 集，已选 <strong>{selectedHits.length}</strong> 集（{totalMatches} 处）
            </span>
            <button
              type="button"
              onClick={() =>
                setExcludedIds(
                  excludedIds.length === 0 ? hits.map((h) => h.episode.id) : []
                )
              }
              className="text-[11px] font-medium text-[#9A6F1E] dark:text-[#D4A853] hover:underline"
            >
              {excludedIds.length === 0 ? '取消全选' : '全选所有命中'}
            </button>
          </div>

          <div className="divide-y divide-black/[0.06] dark:divide-white/[0.06] max-h-[420px] overflow-y-auto">
            {hits.map((h) => {
              const checked = !excludedIds.includes(h.episode.id);
              return (
                <div
                  key={h.episode.id}
                  className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => toggleEpisode(h.episode.id)}
                    className="mt-0.5 shrink-0 text-zinc-500"
                    title={checked ? '取消勾选' : '勾选替换'}
                  >
                    {checked ? (
                      <CheckSquare className="h-4 w-4 text-[#B5852A] dark:text-[#D4A853]" />
                    ) : (
                      <Square className="h-4 w-4 text-zinc-400" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-semibold text-[#9A6F1E] dark:text-[#D4A853] tabular-nums">
                        EP{String(h.episode.episodeNumber).padStart(2, '0')}
                      </span>
                      <span className="font-medium text-[#141413] dark:text-[#F4F4F5]">
                        {h.episode.title}
                      </span>
                      <span className="text-[11px] text-zinc-400">· {h.arcTitle}</span>
                      {h.storyboardHits > 0 && (
                        <span className="text-[11px] text-emerald-600 dark:text-emerald-400 tabular-nums">
                          分镜 {h.storyboardHits} 处
                        </span>
                      )}
                      {h.scriptHits > 0 && (
                        <span className="text-[11px] text-sky-600 dark:text-sky-400 tabular-nums">
                          剧本 {h.scriptHits} 处
                        </span>
                      )}
                    </div>

                    {h.storyboardSnippet && (
                      <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400 break-all">
                        <span className="mr-1.5 font-medium text-zinc-400">分镜：</span>
                        {h.storyboardSnippet.map((seg, i) =>
                          seg.hit ? (
                            <mark
                              key={i}
                              className="rounded bg-[#D4A853]/30 px-0.5 text-[#141413] dark:text-[#F5DBA0]"
                            >
                              {seg.text}
                            </mark>
                          ) : (
                            <span key={i}>{seg.text}</span>
                          )
                        )}
                      </p>
                    )}

                    {h.scriptSnippet && (
                      <p className="text-[11px] leading-relaxed text-zinc-500 dark:text-zinc-400 break-all">
                        <span className="mr-1.5 font-medium text-zinc-400">剧本：</span>
                        {h.scriptSnippet.map((seg, i) =>
                          seg.hit ? (
                            <mark
                              key={i}
                              className="rounded bg-[#D4A853]/30 px-0.5 text-[#141413] dark:text-[#F5DBA0]"
                            >
                              {seg.text}
                            </mark>
                          ) : (
                            <span key={i}>{seg.text}</span>
                          )
                        )}
                      </p>
                    )}
                  </div>

                  {onJumpToEpisode && (
                    <button
                      type="button"
                      onClick={() => onJumpToEpisode(h.episode.id)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-black/[0.09] dark:border-white/[0.1] px-2.5 py-1 text-[11px] font-medium text-zinc-600 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap"
                    >
                      打开
                      <ArrowUpRight className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <ConfirmModal
        open={showConfirm}
        title={`确认批量替换 ${selectedHits.length} 集中的「${query}」？`}
        description={`将把共 ${totalMatches} 处「${query}」替换为「${replacement || '（空）'}」。涉及修改的分镜提示词会先自动保存到各集的修订历史中，可随时回滚。`}
        confirmLabel="确认批量替换"
        onCancel={() => setShowConfirm(false)}
        onConfirm={executeBatchReplace}
      />
    </div>
  );
}
