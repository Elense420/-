import React, { useMemo, useState } from 'react';
import { Check, Copy, Plus, Search, Trash2, X } from 'lucide-react';
import {
  DRAMA_TYPES,
  KNOWLEDGE_CATEGORIES,
  KnowledgeCategory,
  KnowledgeEntry,
} from '../types/studio';

interface KnowledgeBaseViewProps {
  entries: KnowledgeEntry[];
  onAddCustom: (entry: KnowledgeEntry) => void;
  onDeleteCustom: (id: string) => void;
  onNotify: (message: string, tone?: 'ok' | 'warn' | 'error') => void;
}

export function KnowledgeBaseView({
  entries,
  onAddCustom,
  onDeleteCustom,
  onNotify,
}: KnowledgeBaseViewProps) {
  const [category, setCategory] = useState<'全部' | KnowledgeCategory>('全部');
  const [dramaFilter, setDramaFilter] = useState<string>('全部');
  const [search, setSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);

  // Add form state
  const [fCat, setFCat] = useState<KnowledgeCategory>('基础运镜');
  const [fTitle, setFTitle] = useState('');
  const [fEn, setFEn] = useState('');
  const [fKeywords, setFKeywords] = useState('');
  const [fSummary, setFSummary] = useState('');
  const [fEffect, setFEffect] = useState('');
  const [fExample, setFExample] = useState('');
  const [fBestFor, setFBestFor] = useState<string[]>(['打戏']);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((item) => {
      if (category !== '全部' && item.category !== category) return false;
      if (dramaFilter !== '全部' && !item.bestFor.includes(dramaFilter)) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.enName.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.promptExample.toLowerCase().includes(q)
      );
    });
  }, [entries, category, dramaFilter, search]);

  const handleCopy = (id: string, text: string, label: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    onNotify(`已复制${label}`, 'ok');
    setTimeout(() => setCopiedId(null), 1400);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fTitle.trim() || !fKeywords.trim()) {
      onNotify('请填写词条名称与 Prompt 关键词', 'warn');
      return;
    }
    onAddCustom({
      id: `kb-custom-${Date.now()}`,
      category: fCat,
      title: fTitle.trim(),
      enName: fEn.trim() || fTitle.trim(),
      keywords: fKeywords.trim(),
      summary: fSummary.trim(),
      effect: fEffect.trim() || fSummary.trim(),
      bestFor: fBestFor.length > 0 ? fBestFor : ['文戏'],
      promptExample: fExample.trim(),
      isCustom: true,
      createdAt: Date.now(),
    });
    setFTitle('');
    setFEn('');
    setFKeywords('');
    setFSummary('');
    setFEffect('');
    setFExample('');
    setShowAdd(false);
    onNotify('已添加自定义知识词条', 'ok');
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Filter Header */}
      <div className="border-b border-black/[0.08] dark:border-white/[0.07] bg-white dark:bg-[#0F1013] px-6 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0">
            <div className="relative w-full max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="检索运镜手法、英文Prompt词、视听法则…"
                className="w-full rounded-lg border border-black/[0.08] dark:border-white/[0.08] bg-[#F6F5F1] dark:bg-[#0B0C0E] py-1.5 pl-9 pr-3 text-sm text-[#141413] dark:text-[#F4F4F5] placeholder:text-zinc-400 focus:border-[#D4A853] focus:outline-none"
              />
            </div>

            <select
              value={dramaFilter}
              onChange={(e) => setDramaFilter(e.target.value)}
              className="rounded-lg border border-black/[0.08] dark:border-white/[0.08] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-1.5 text-xs text-zinc-700 dark:text-zinc-200 focus:border-[#D4A853] focus:outline-none"
            >
              <option value="全部">全部适用戏种</option>
              {DRAMA_TYPES.map((dt) => (
                <option key={dt} value={dt}>
                  适用：{dt}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#141413] dark:bg-[#F4F4F5] px-3.5 py-1.5 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            新增词条
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(['全部', ...KNOWLEDGE_CATEGORIES] as const).map((cat) => {
            const count =
              cat === '全部'
                ? entries.length
                : entries.filter((e) => e.category === cat).length;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  category === cat
                    ? 'bg-[#141413] dark:bg-white/[0.1] text-white'
                    : 'bg-black/[0.04] dark:bg-[#17191F] text-zinc-600 dark:text-zinc-400 hover:text-[#141413] dark:hover:text-zinc-200'
                }`}
              >
                {cat} ({count})
              </button>
            );
          })}
        </div>
      </div>

      {/* Cards Grid */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filtered.map((item) => (
            <article
              key={item.id}
              className="flex flex-col rounded-xl border border-black/[0.08] dark:border-white/[0.07] bg-white dark:bg-[#111216] p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                    <span>{item.category}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{item.enName}</span>
                    {item.isCustom && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#B5852A] dark:text-[#D4A853]">自定义</span>
                      </>
                    )}
                  </div>
                  <h3 className="mt-1 text-base font-semibold text-[#141413] dark:text-[#F4F4F5]">
                    {item.title}
                  </h3>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      handleCopy(`kw-${item.id}`, item.keywords, '英文关键词')
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-black/[0.08] dark:border-white/[0.09] px-2.5 py-1 text-xs text-zinc-600 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
                  >
                    {copiedId === `kw-${item.id}` ? (
                      <Check className="h-3 w-3 text-emerald-500" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    复制词条
                  </button>
                  {item.isCustom && (
                    <button
                      type="button"
                      onClick={() => onDeleteCustom(item.id)}
                      className="rounded-md p-1.5 text-zinc-400 hover:bg-red-500/10 hover:text-red-500 transition-colors"
                      title="删除自定义词条"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="mt-2.5 font-mono text-xs text-[#9A6F1E] dark:text-[#D4A853]/90 break-words">
                {item.keywords}
              </div>

              <p className="mt-3 text-sm leading-relaxed text-zinc-600 dark:text-zinc-300">
                {item.summary}
              </p>

              <div className="mt-2.5 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
                <span className="font-medium text-zinc-700 dark:text-zinc-200">
                  视听作用：
                </span>
                {item.effect}
              </div>

              {item.promptExample && (
                <div className="mt-3 rounded-lg border border-black/[0.08] dark:border-white/[0.08] bg-[#F6F5F1] dark:bg-[#0D0E11] p-3">
                  <div className="flex items-center justify-between text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                    <span>AI漫剧提示词示范</span>
                    <button
                      type="button"
                      onClick={() =>
                        handleCopy(`ex-${item.id}`, item.promptExample, '提示词示范')
                      }
                      className="text-[#B5852A] dark:text-[#D4A853] hover:underline"
                    >
                      {copiedId === `ex-${item.id}` ? '已复制' : '复制示范'}
                    </button>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300">
                    {item.promptExample}
                  </p>
                </div>
              )}

              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500 dark:text-zinc-400 pt-2 border-t border-black/[0.06] dark:border-white/[0.07]">
                <span>适用：{item.bestFor.join(' / ')}</span>
                {item.pitfalls && (
                  <span className="text-[#9A6F1E] dark:text-[#D4A853]/90">
                    避坑：{item.pitfalls}
                  </span>
                )}
              </div>
            </article>
          ))}
        </div>

        {filtered.length === 0 && (
          <div className="py-16 text-center text-sm text-zinc-500">
            没有匹配的知识词条
          </div>
        )}
      </div>

      {/* Add Custom Knowledge Modal */}
      {showAdd && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
          onClick={() => setShowAdd(false)}
        >
          <form
            onSubmit={handleSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl rounded-xl border border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-[#111216] p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[#141413] dark:text-[#F4F4F5]">
                新增个人知识库词条
              </h3>
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="rounded-md p-1 text-zinc-400 hover:bg-black/[0.04] dark:hover:bg-white/5"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-zinc-500">分类</label>
                <select
                  value={fCat}
                  onChange={(e) => setFCat(e.target.value as KnowledgeCategory)}
                  className="w-full rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 text-xs text-[#141413] dark:text-[#F4F4F5] focus:border-[#D4A853] focus:outline-none"
                >
                  {KNOWLEDGE_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-500">中文名称</label>
                <input
                  required
                  value={fTitle}
                  onChange={(e) => setFTitle(e.target.value)}
                  placeholder="例如：旋转急降转场"
                  className="w-full rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 text-xs text-[#141413] dark:text-[#F4F4F5] focus:border-[#D4A853] focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-zinc-500">英文术语</label>
                <input
                  value={fEn}
                  onChange={(e) => setFEn(e.target.value)}
                  placeholder="Spinning Drop Transition"
                  className="w-full rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 text-xs text-[#141413] dark:text-[#F4F4F5] focus:border-[#D4A853] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-zinc-500">核心 Prompt 关键词</label>
                <input
                  required
                  value={fKeywords}
                  onChange={(e) => setFKeywords(e.target.value)}
                  placeholder="spinning drop, motion blur cut"
                  className="w-full rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 font-mono text-xs text-[#141413] dark:text-[#F4F4F5] focus:border-[#D4A853] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs text-zinc-500">手法说明与效果</label>
              <textarea
                rows={2}
                value={fSummary}
                onChange={(e) => {
                  setFSummary(e.target.value);
                  setFEffect(e.target.value);
                }}
                placeholder="解释该手法的运镜逻辑与情绪效果…"
                className="w-full rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 text-xs text-[#141413] dark:text-[#F4F4F5] focus:border-[#D4A853] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs text-zinc-500">AI漫剧提示词示范</label>
              <textarea
                rows={2}
                value={fExample}
                onChange={(e) => setFExample(e.target.value)}
                placeholder="写一段可直接复制套用的示范分镜提示词…"
                className="w-full rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 text-xs text-[#141413] dark:text-[#F4F4F5] focus:border-[#D4A853] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs text-zinc-500">适用戏种</label>
              <div className="flex flex-wrap gap-1.5">
                {DRAMA_TYPES.map((dt) => {
                  const selected = fBestFor.includes(dt);
                  return (
                    <button
                      key={dt}
                      type="button"
                      onClick={() =>
                        setFBestFor((prev) =>
                          prev.includes(dt) ? prev.filter((x) => x !== dt) : [...prev, dt]
                        )
                      }
                      className={`rounded-md border px-2 py-1 text-xs transition-colors ${
                        selected
                          ? 'border-[#D4A853] bg-[#D4A853]/15 text-[#8C6419] dark:text-[#F0CF89]'
                          : 'border-black/[0.08] dark:border-white/[0.09] text-zinc-500 dark:text-zinc-400'
                      }`}
                    >
                      {dt}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="rounded-lg border border-black/[0.08] dark:border-white/[0.09] px-4 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-300"
              >
                取消
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[#141413] dark:bg-[#F4F4F5] px-4 py-2 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90"
              >
                保存词条
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
