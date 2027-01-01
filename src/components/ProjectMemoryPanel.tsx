import { useState } from 'react';
import { Lock, Plus, Trash2, Unlock } from 'lucide-react';
import { MemoryTier, ProjectArc, ProjectMemory } from '../types/studio';

interface ProjectMemoryPanelProps {
  memory: ProjectMemory;
  arcs?: ProjectArc[];
  onChange: (next: ProjectMemory) => void;
}

export function ProjectMemoryPanel({ memory, arcs = [], onChange }: ProjectMemoryPanelProps) {
  const [newCharName, setNewCharName] = useState('');
  const [newCharAppearance, setNewCharAppearance] = useState('');
  const [newCharTier, setNewCharTier] = useState<MemoryTier>('core');
  const [newCharArcId, setNewCharArcId] = useState<string>(arcs[0]?.id || '');

  const [newSceneName, setNewSceneName] = useState('');
  const [newSceneStyle, setNewSceneStyle] = useState('');
  const [newSceneTier, setNewSceneTier] = useState<MemoryTier>('core');
  const [newSceneArcId, setNewSceneArcId] = useState<string>(arcs[0]?.id || '');

  const [newPropName, setNewPropName] = useState('');
  const [newPropDesc, setNewPropDesc] = useState('');
  const [newPropTier, setNewPropTier] = useState<MemoryTier>('core');
  const [newPropArcId, setNewPropArcId] = useState<string>(arcs[0]?.id || '');

  const resolveArcId = (chosen: string) =>
    chosen && arcs.some((a) => a.id === chosen) ? chosen : arcs[0]?.id;

  const addCharacter = () => {
    if (!newCharName.trim() || !newCharAppearance.trim()) return;
    const arcId = newCharTier === 'arc' ? resolveArcId(newCharArcId) : undefined;
    onChange({
      ...memory,
      characters: [
        ...memory.characters,
        {
          id: `char-${Date.now()}`,
          name: newCharName.trim(),
          appearance: newCharAppearance.trim(),
          temperament: '',
          locked: true,
          tier: newCharTier,
          ...(arcId ? { arcId } : {}),
        },
      ],
    });
    setNewCharName('');
    setNewCharAppearance('');
  };

  const addScene = () => {
    if (!newSceneName.trim() || !newSceneStyle.trim()) return;
    const arcId = newSceneTier === 'arc' ? resolveArcId(newSceneArcId) : undefined;
    onChange({
      ...memory,
      scenes: [
        ...memory.scenes,
        {
          id: `scene-${Date.now()}`,
          name: newSceneName.trim(),
          visualStyle: newSceneStyle.trim(),
          locked: true,
          tier: newSceneTier,
          ...(arcId ? { arcId } : {}),
        },
      ],
    });
    setNewSceneName('');
    setNewSceneStyle('');
  };

  const addProp = () => {
    if (!newPropName.trim()) return;
    const arcId = newPropTier === 'arc' ? resolveArcId(newPropArcId) : undefined;
    onChange({
      ...memory,
      props: [
        ...memory.props,
        {
          id: `prop-${Date.now()}`,
          name: newPropName.trim(),
          description: newPropDesc.trim(),
          status: '追踪中',
          tier: newPropTier,
          ...(arcId ? { arcId } : {}),
        },
      ],
    });
    setNewPropName('');
    setNewPropDesc('');
  };

  const coreCharCount = memory.characters.filter((c) => (c.tier || 'core') === 'core').length;
  const arcCharCount = memory.characters.length - coreCharCount;

  const renderTierSelector = (
    tier: MemoryTier,
    arcId: string | undefined,
    onChangeTier: (nextTier: MemoryTier, nextArcId?: string) => void
  ) => (
    <div className="flex items-center gap-1.5 shrink-0">
      <select
        value={tier}
        onChange={(e) => {
          const next = e.target.value as MemoryTier;
          onChangeTier(next, next === 'arc' ? resolveArcId(arcId || '') : undefined);
        }}
        className="rounded-md border border-black/[0.09] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-1.5 py-1 text-[11px] text-zinc-700 dark:text-zinc-300 focus:border-[#D4A853] focus:outline-none"
        title="记忆层级"
      >
        <option value="core">常驻核心</option>
        <option value="arc">分卡局部</option>
      </select>
      {tier === 'arc' && arcs.length > 0 && (
        <select
          value={resolveArcId(arcId || '') || ''}
          onChange={(e) => onChangeTier('arc', e.target.value)}
          className="max-w-[104px] rounded-md border border-black/[0.09] dark:border-white/[0.1] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-1.5 py-1 text-[11px] text-zinc-700 dark:text-zinc-300 focus:border-[#D4A853] focus:outline-none"
          title="所属分卡"
        >
          {arcs.map((a) => (
            <option key={a.id} value={a.id}>
              {a.title}
            </option>
          ))}
        </select>
      )}
    </div>
  );

  return (
    <div className="space-y-6 p-5">
      <div>
        <h3 className="text-sm font-semibold text-[#141413] dark:text-[#F4F4F5]">
          全局风格与世界观备忘
        </h3>
        <p className="mt-1 text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
          已启用超长剧三层记忆：<strong>常驻核心</strong>随每集必注，<strong>分卡局部</strong>仅在对应分卷内注入，<strong>前序分卷摘要 + 近 3 集衔接</strong>自动滚动注入，防止上下文溢出。
        </p>
        <textarea
          rows={3}
          value={memory.globalNotes}
          onChange={(e) => onChange({ ...memory, globalNotes: e.target.value })}
          placeholder="填写全剧色调基准、渲染管线后缀、绝对禁用元素等…"
          className="mt-2.5 w-full rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-[#0B0C0E] px-3 py-2 text-xs leading-relaxed text-[#141413] dark:text-[#F4F4F5] focus:border-[#D4A853] focus:outline-none"
        />
      </div>

      {/* Character Anchors */}
      <section className="border-t border-black/[0.08] dark:border-white/[0.07] pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[#141413] dark:text-[#F4F4F5]">
            角色视觉锚点（{memory.characters.length}）
          </h3>
          <span className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
            常驻核心 {coreCharCount} · 分卡局部 {arcCharCount}
          </span>
        </div>

        <div className="mt-3 space-y-2.5">
          {memory.characters.map((c) => (
            <div
              key={c.id}
              className="rounded-lg border border-black/[0.08] dark:border-white/[0.07] bg-white dark:bg-[#111216] p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-[#141413] dark:text-[#F4F4F5]">
                  {c.name}
                </span>
                <div className="flex items-center gap-1.5">
                  {renderTierSelector(c.tier || 'core', c.arcId, (nextTier, nextArcId) =>
                    onChange({
                      ...memory,
                      characters: memory.characters.map((item) =>
                        item.id === c.id ? { ...item, tier: nextTier, arcId: nextArcId } : item
                      ),
                    })
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      onChange({
                        ...memory,
                        characters: memory.characters.map((item) =>
                          item.id === c.id ? { ...item, locked: !item.locked } : item
                        ),
                      })
                    }
                    className={`rounded-md p-1 transition-colors ${
                      c.locked
                        ? 'text-[#B5852A] dark:text-[#D4A853] hover:bg-[#D4A853]/10'
                        : 'text-zinc-400 hover:bg-black/[0.04] dark:hover:bg-white/5'
                    }`}
                    title={c.locked ? '已锁定注入' : '未锁定'}
                  >
                    {c.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChange({
                        ...memory,
                        characters: memory.characters.filter((item) => item.id !== c.id),
                      })
                    }
                    className="rounded-md p-1 text-zinc-400 hover:bg-red-500/10 hover:text-red-500 transition-colors"
                    title="移除角色锚点"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <textarea
                rows={2}
                value={c.appearance}
                onChange={(e) =>
                  onChange({
                    ...memory,
                    characters: memory.characters.map((item) =>
                      item.id === c.id ? { ...item, appearance: e.target.value } : item
                    ),
                  })
                }
                className="mt-2 w-full rounded border border-black/[0.08] dark:border-white/[0.08] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-2.5 py-1.5 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300 focus:border-[#D4A853] focus:outline-none"
              />
            </div>
          ))}
        </div>

        <div className="mt-3 space-y-2">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
            <input
              type="text"
              value={newCharName}
              onChange={(e) => setNewCharName(e.target.value)}
              placeholder="角色名"
              className="sm:col-span-3 rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-[#0B0C0E] px-2.5 py-1.5 text-xs text-[#141413] dark:text-[#F4F4F5] focus:border-[#D4A853] focus:outline-none"
            />
            <input
              type="text"
              value={newCharAppearance}
              onChange={(e) => setNewCharAppearance(e.target.value)}
              placeholder="发型、服化道、五官特征固定描述…"
              className="sm:col-span-7 rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-[#0B0C0E] px-2.5 py-1.5 text-xs text-[#141413] dark:text-[#F4F4F5] focus:border-[#D4A853] focus:outline-none"
            />
            <button
              type="button"
              onClick={addCharacter}
              className="sm:col-span-2 inline-flex items-center justify-center gap-1 rounded-lg bg-[#141413] dark:bg-[#23262E] px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 dark:hover:bg-[#31394A] transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              添加
            </button>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
            <span>新增层级：</span>
            {renderTierSelector(newCharTier, newCharArcId, (t, a) => {
              setNewCharTier(t);
              setNewCharArcId(a || '');
            })}
          </div>
        </div>
      </section>

      {/* Scene Anchors */}
      <section className="border-t border-black/[0.08] dark:border-white/[0.07] pt-5">
        <h3 className="text-sm font-semibold text-[#141413] dark:text-[#F4F4F5]">
          场景与光影锚点（{memory.scenes.length}）
        </h3>
        <div className="mt-3 space-y-2.5">
          {memory.scenes.map((s) => (
            <div
              key={s.id}
              className="rounded-lg border border-black/[0.08] dark:border-white/[0.07] bg-white dark:bg-[#111216] p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-medium text-[#141413] dark:text-[#F4F4F5]">
                  {s.name}
                </span>
                <div className="flex items-center gap-1.5">
                  {renderTierSelector(s.tier || 'core', s.arcId, (nextTier, nextArcId) =>
                    onChange({
                      ...memory,
                      scenes: memory.scenes.map((item) =>
                        item.id === s.id ? { ...item, tier: nextTier, arcId: nextArcId } : item
                      ),
                    })
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      onChange({
                        ...memory,
                        scenes: memory.scenes.map((item) =>
                          item.id === s.id ? { ...item, locked: !item.locked } : item
                        ),
                      })
                    }
                    className={`rounded-md p-1 transition-colors ${
                      s.locked
                        ? 'text-[#B5852A] dark:text-[#D4A853] hover:bg-[#D4A853]/10'
                        : 'text-zinc-400 hover:bg-black/[0.04] dark:hover:bg-white/5'
                    }`}
                  >
                    {s.locked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChange({
                        ...memory,
                        scenes: memory.scenes.filter((item) => item.id !== s.id),
                      })
                    }
                    className="rounded-md p-1 text-zinc-400 hover:bg-red-500/10 hover:text-red-500 transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
              <textarea
                rows={2}
                value={s.visualStyle}
                onChange={(e) =>
                  onChange({
                    ...memory,
                    scenes: memory.scenes.map((item) =>
                      item.id === s.id ? { ...item, visualStyle: e.target.value } : item
                    ),
                  })
                }
                className="mt-2 w-full rounded border border-black/[0.08] dark:border-white/[0.08] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-2.5 py-1.5 text-xs leading-relaxed text-zinc-700 dark:text-zinc-300 focus:border-[#D4A853] focus:outline-none"
              />
            </div>
          ))}
        </div>

        <div className="mt-3 space-y-2">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
            <input
              type="text"
              value={newSceneName}
              onChange={(e) => setNewSceneName(e.target.value)}
              placeholder="场景名"
              className="sm:col-span-3 rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-[#0B0C0E] px-2.5 py-1.5 text-xs text-[#141413] dark:text-[#F4F4F5] focus:border-[#D4A853] focus:outline-none"
            />
            <input
              type="text"
              value={newSceneStyle}
              onChange={(e) => setNewSceneStyle(e.target.value)}
              placeholder="时代材质、色温、光源方向、雾效氛围…"
              className="sm:col-span-7 rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-[#0B0C0E] px-2.5 py-1.5 text-xs text-[#141413] dark:text-[#F4F4F5] focus:border-[#D4A853] focus:outline-none"
            />
            <button
              type="button"
              onClick={addScene}
              className="sm:col-span-2 inline-flex items-center justify-center gap-1 rounded-lg bg-[#141413] dark:bg-[#23262E] px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 dark:hover:bg-[#31394A] transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              添加
            </button>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
            <span>新增层级：</span>
            {renderTierSelector(newSceneTier, newSceneArcId, (t, a) => {
              setNewSceneTier(t);
              setNewSceneArcId(a || '');
            })}
          </div>
        </div>
      </section>

      {/* Props */}
      <section className="border-t border-black/[0.08] dark:border-white/[0.07] pt-5">
        <h3 className="text-sm font-semibold text-[#141413] dark:text-[#F4F4F5]">
          关键道具与伏笔追踪（{memory.props.length}）
        </h3>
        <div className="mt-3 space-y-2">
          {memory.props.map((pr) => (
            <div
              key={pr.id}
              className="flex items-start justify-between gap-3 rounded-lg border border-black/[0.08] dark:border-white/[0.07] bg-white dark:bg-[#111216] p-3"
            >
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-[#141413] dark:text-[#F4F4F5]">
                  {pr.name}
                  {pr.status ? (
                    <span className="ml-2 font-normal text-zinc-500 dark:text-zinc-400">
                      · {pr.status}
                    </span>
                  ) : null}
                </div>
                <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400">
                  {pr.description}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {renderTierSelector(pr.tier || 'core', pr.arcId, (nextTier, nextArcId) =>
                  onChange({
                    ...memory,
                    props: memory.props.map((item) =>
                      item.id === pr.id ? { ...item, tier: nextTier, arcId: nextArcId } : item
                    ),
                  })
                )}
                <button
                  type="button"
                  onClick={() =>
                    onChange({
                      ...memory,
                      props: memory.props.filter((item) => item.id !== pr.id),
                    })
                  }
                  className="rounded-md p-1 text-zinc-400 hover:bg-red-500/10 hover:text-red-500 transition-colors"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
        <div className="mt-3 space-y-2">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
            <input
              type="text"
              value={newPropName}
              onChange={(e) => setNewPropName(e.target.value)}
              placeholder="道具名"
              className="sm:col-span-3 rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-[#0B0C0E] px-2.5 py-1.5 text-xs text-[#141413] dark:text-[#F4F4F5] focus:border-[#D4A853] focus:outline-none"
            />
            <input
              type="text"
              value={newPropDesc}
              onChange={(e) => setNewPropDesc(e.target.value)}
              placeholder="外观特征与剧情状态变化…"
              className="sm:col-span-7 rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-white dark:bg-[#0B0C0E] px-2.5 py-1.5 text-xs text-[#141413] dark:text-[#F4F4F5] focus:border-[#D4A853] focus:outline-none"
            />
            <button
              type="button"
              onClick={addProp}
              className="sm:col-span-2 inline-flex items-center justify-center gap-1 rounded-lg bg-[#141413] dark:bg-[#23262E] px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 dark:hover:bg-[#31394A] transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              添加
            </button>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
            <span>新增层级：</span>
            {renderTierSelector(newPropTier, newPropArcId, (t, a) => {
              setNewPropTier(t);
              setNewPropArcId(a || '');
            })}
          </div>
        </div>
      </section>

      {/* Episode Continuity Logs */}
      <section className="border-t border-black/[0.08] dark:border-white/[0.07] pt-5">
        <h3 className="text-sm font-semibold text-[#141413] dark:text-[#F4F4F5]">
          分集结尾衔接记忆（{memory.continuityNotes.length}）
        </h3>
        {memory.continuityNotes.length === 0 ? (
          <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400">
            完成任意一集分镜提示词生成后，系统将自动提炼该集结尾落点、光线色温与下集开场建议。
          </p>
        ) : (
          <div className="mt-3 space-y-2.5">
            {[...memory.continuityNotes]
              .sort((a, b) => a.episodeNumber - b.episodeNumber)
              .map((note) => (
                <div
                  key={note.episodeId}
                  className="rounded-lg border border-black/[0.08] dark:border-white/[0.07] bg-white dark:bg-[#111216] p-3.5"
                >
                  <div className="flex items-center justify-between">
                    <div className="text-xs font-semibold text-[#141413] dark:text-[#F4F4F5] tabular-nums">
                      第 {note.episodeNumber} 集 · {note.episodeTitle}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onChange({
                          ...memory,
                          continuityNotes: memory.continuityNotes.filter(
                            (n) => n.episodeId !== note.episodeId
                          ),
                        })
                      }
                      className="rounded-md p-1 text-zinc-400 hover:bg-red-500/10 hover:text-red-500 transition-colors"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="mt-2 space-y-1.5 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                    <div>
                      <span className="font-medium text-zinc-800 dark:text-zinc-200">
                        结尾画面落点：
                      </span>
                      {note.endingAnchor}
                    </div>
                    {note.transitionAdvice && (
                      <div>
                        <span className="font-medium text-amber-700 dark:text-amber-400">
                          下集开场建议：
                        </span>
                        {note.transitionAdvice}
                      </div>
                    )}
                    {note.keyChanges && (
                      <div>
                        <span className="font-medium text-zinc-800 dark:text-zinc-200">
                          状态变化：
                        </span>
                        {note.keyChanges}
                      </div>
                    )}
                  </div>
                </div>
              ))}
          </div>
        )}
      </section>
    </div>
  );
}
