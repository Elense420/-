import { useMemo, useState } from 'react';
import { Check, Copy, Plus, Search, X } from 'lucide-react';
import { KNOWLEDGE_CATEGORIES, KnowledgeCategory, KnowledgeEntry } from '../types/studio';

interface KnowledgePickerModalProps {
  open: boolean;
  entries: KnowledgeEntry[];
  onClose: () => void;
  onInsert: (text: string) => void;
}

export function KnowledgePickerModal({
  open,
  entries,
  onClose,
  onInsert,
}: KnowledgePickerModalProps) {
  const [category, setCategory] = useState<KnowledgeCategory | '全部'>('全部');
  const [query, setQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((item) => {
      if (category !== '全部' && item.category !== category) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.enName.toLowerCase().includes(q) ||
        item.keywords.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.bestFor.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [entries, category, query]);

  if (!open) return null;

  const handleCopy = (item: KnowledgeEntry) => {
    navigator.clipboard?.writeText(`${item.title}（${item.enName}）：${item.keywords}`);
    setCopiedId(item.id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="flex h-[82vh] w-full max-w-4xl flex-col rounded-xl border border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-[#111216] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-black/[0.08] dark:border-white/[0.07] px-5 py-4">
          <div>
            <h3 className="text-base font-semibold text-[#141413] dark:text-[#F4F4F5]">
              插入专业运镜与视听词条
            </h3>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              选择需要的运镜、光线或导演法则，点击即可追加到本集创作要求中
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-black/[0.04] dark:hover:bg-white/5 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-black/[0.08] dark:border-white/[0.07] px-5 py-3 space-y-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索运镜名、英文关键词、适用戏种（如：希区柯克、打戏、竖屏）…"
              className="w-full rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-[#F6F5F1] dark:bg-[#0B0C0E] py-2 pl-9 pr-3 text-sm text-[#141413] dark:text-[#F4F4F5] placeholder:text-zinc-400 focus:border-[#D4A853] focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(['全部', ...KNOWLEDGE_CATEGORIES] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  category === cat
                    ? 'bg-[#141413] dark:bg-[#F4F4F5] text-white dark:text-[#0B0C0E]'
                    : 'bg-black/[0.04] dark:bg-[#181A20] text-zinc-600 dark:text-zinc-300 hover:text-[#141413] dark:hover:text-white'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {filtered.map((item) => (
              <div
                key={item.id}
                className="flex flex-col rounded-lg border border-black/[0.08] dark:border-white/[0.07] bg-[#F6F5F1]/60 dark:bg-[#14161B] p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs text-zinc-500 dark:text-zinc-400">
                      {item.category} · {item.enName}
                    </div>
                    <h4 className="mt-0.5 text-sm font-semibold text-[#141413] dark:text-[#F4F4F5]">
                      {item.title}
                    </h4>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleCopy(item)}
                      className="rounded-md p-1.5 text-zinc-400 hover:bg-slate-200/70 dark:hover:bg-white/10 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors"
                      title="复制关键词"
                    >
                      {copiedId === item.id ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onInsert(`运用「${item.title}（${item.enName}）」：${item.keywords}`);
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-[#D4A853]/15 px-2.5 py-1 text-xs font-medium text-[#8C6419] dark:text-[#F0CF89] hover:bg-[#D4A853] hover:text-[#0B0C0E] transition-colors whitespace-nowrap shrink-0"
                    >
                      <Plus className="h-3 w-3" />
                      插入
                    </button>
                  </div>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                  {item.effect}
                </p>
                <div className="mt-2 font-mono text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                  {item.keywords}
                </div>
              </div>
            ))}
          </div>
          {filtered.length === 0 && (
            <div className="py-12 text-center text-sm text-zinc-500">
              未找到匹配的知识词条
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
