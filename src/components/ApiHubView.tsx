import { useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  Star,
  Trash2,
  Wifi,
  XCircle,
} from 'lucide-react';
import { ApiProviderConfig, ProviderType } from '../types/studio';
import { ConfirmModal } from './ConfirmModal';

interface ApiHubViewProps {
  providers: ApiProviderConfig[];
  onUpsertProvider: (provider: ApiProviderConfig) => void;
  onSetDefault: (id: string) => void;
  onDeleteProvider: (id: string) => void;
  onNotify: (message: string, tone?: 'ok' | 'warn' | 'error') => void;
}

const OPENAI_PRESETS = [
  { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', model: 'google/gemini-2.5-pro' },
  { label: '硅基流动', baseUrl: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V3' },
  { label: '通义千问', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  { label: 'Moonshot Kimi', baseUrl: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-32k' },
];

export function ApiHubView({
  providers,
  onUpsertProvider,
  onSetDefault,
  onDeleteProvider,
  onNotify,
}: ApiHubViewProps) {
  const [selectedId, setSelectedId] = useState<string>(providers[0]?.id || '');
  const [showKey, setShowKey] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [fetchingId, setFetchingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ApiProviderConfig | null>(null);

  const active = providers.find((p) => p.id === selectedId) || providers[0] || null;

  const handleAddNew = (type: ProviderType) => {
    const now = Date.now();
    const id = `provider-${now}-${Math.random().toString(36).slice(2, 6)}`;
    const defaults: Record<ProviderType, Partial<ApiProviderConfig>> = {
      'gemini-managed': {
        name: 'Google Gemini 官方（服务端托管）',
        baseUrl: '',
        model: 'gemini-helium',
        availableModels: ['gemini-helium', 'gemini-4-neon', 'gemini-3.5-flash-lite'],
      },
      'gemini-custom': {
        name: '自定义 Gemini API 通道',
        baseUrl: 'https://generativelanguage.googleapis.com',
        model: 'gemini-helium',
        availableModels: ['gemini-helium', 'gemini-4-neon', 'gemini-3.5-flash-lite'],
      },
      openai: {
        name: '第三方 OpenAI 兼容 API',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o',
        availableModels: [],
      },
      anthropic: {
        name: 'Anthropic Claude 兼容 API',
        baseUrl: 'https://api.anthropic.com',
        model: 'claude-3-7-sonnet-20250219',
        availableModels: [],
      },
    };
    const item: ApiProviderConfig = {
      id,
      name: defaults[type].name || '新 API 配置',
      type,
      baseUrl: defaults[type].baseUrl || '',
      apiKey: '',
      model: defaults[type].model || '',
      availableModels: defaults[type].availableModels || [],
      isDefault: false,
      createdAt: now,
      updatedAt: now,
    };
    onUpsertProvider(item);
    setSelectedId(id);
    onNotify('已新增 API 配置，请填写地址、密钥并点击测试连接', 'ok');
  };

  const handleClone = (p: ApiProviderConfig) => {
    if (p.type === 'gemini-managed') return;
    const now = Date.now();
    const clone: ApiProviderConfig = {
      ...p,
      id: `provider-${now}-${Math.random().toString(36).slice(2, 6)}`,
      name: `${p.name}（副本）`,
      isDefault: false,
      createdAt: now,
      updatedAt: now,
    };
    onUpsertProvider(clone);
    setSelectedId(clone.id);
    onNotify('已复制 API 配置', 'ok');
  };

  const handleFetchModels = async (p: ApiProviderConfig) => {
    setFetchingId(p.id);
    try {
      const resp = await fetch('/api/providers/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        models?: string[];
        error?: string;
      };
      if (!data.ok || !data.models) {
        throw new Error(data.error || '未能获取到模型列表');
      }
      onUpsertProvider({
        ...p,
        availableModels: data.models,
        model: p.model || data.models[0] || '',
        updatedAt: Date.now(),
      });
      onNotify(`成功获取 ${data.models.length} 个可用模型`, 'ok');
    } catch (err) {
      onNotify(
        `获取模型失败：${err instanceof Error ? err.message : '请检查地址与密钥'}`,
        'error'
      );
    } finally {
      setFetchingId(null);
    }
  };

  const handleTestConnection = async (p: ApiProviderConfig) => {
    setTestingId(p.id);
    try {
      const resp = await fetch('/api/providers/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(p),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        latencyMs?: number;
        reply?: string;
        error?: string;
      };
      if (!data.ok) {
        onUpsertProvider({
          ...p,
          lastTestStatus: 'error',
          lastTestLatencyMs: data.latencyMs,
          lastTestMessage: data.error || '连接失败',
          lastTestedAt: Date.now(),
        });
        onNotify(`连接失败：${data.error || '请检查配置'}`, 'error');
      } else {
        onUpsertProvider({
          ...p,
          lastTestStatus: 'ok',
          lastTestLatencyMs: data.latencyMs,
          lastTestMessage: `响应正常（${data.latencyMs}ms）`,
          lastTestedAt: Date.now(),
        });
        onNotify(`连接成功 · 延迟 ${data.latencyMs}ms`, 'ok');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '网络异常';
      onUpsertProvider({
        ...p,
        lastTestStatus: 'error',
        lastTestMessage: msg,
        lastTestedAt: Date.now(),
      });
      onNotify(`连接异常：${msg}`, 'error');
    } finally {
      setTestingId(null);
    }
  };

  const typeLabel = (t: ProviderType) => {
    switch (t) {
      case 'gemini-managed':
        return 'Gemini 官方托管';
      case 'gemini-custom':
        return 'Gemini 自定义';
      case 'openai':
        return 'OpenAI 兼容';
      case 'anthropic':
        return 'Anthropic 兼容';
    }
  };

  return (
    <div className="flex h-full overflow-hidden">
      {/* Left List */}
      <aside className="flex w-[320px] shrink-0 flex-col border-r border-black/[0.08] dark:border-white/[0.07] bg-white dark:bg-[#0F1013]">
        <div className="border-b border-black/[0.08] dark:border-white/[0.07] p-4 space-y-2.5">
          <div className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            新增 API 通道
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => handleAddNew('openai')}
              className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#141413] dark:bg-[#F4F4F5] px-3 py-2 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              第三方 OpenAI
            </button>
            <button
              type="button"
              onClick={() => handleAddNew('gemini-custom')}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-black/[0.08] dark:border-white/[0.09] px-3 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-black/[0.04] dark:hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Gemini 自定义
            </button>
          </div>
          <button
            type="button"
            onClick={() => handleAddNew('anthropic')}
            className="w-full rounded-lg border border-black/[0.08] dark:border-white/[0.09] py-1.5 text-xs text-zinc-600 dark:text-zinc-300 hover:bg-black/[0.04] dark:hover:bg-white/5 transition-colors"
          >
            + 新增 Anthropic Claude 兼容通道
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {providers.map((p) => {
            const isSelected = p.id === active?.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setSelectedId(p.id);
                  setShowKey(false);
                }}
                className={`w-full rounded-lg px-3 py-3 text-left transition-colors ${
                  isSelected
                    ? 'bg-[#D4A853]/12 text-[#141413] dark:text-white'
                    : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.04] text-zinc-700 dark:text-zinc-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">{p.name}</span>
                  {p.isDefault && (
                    <span className="text-[11px] font-medium text-[#B5852A] dark:text-[#D4A853] shrink-0">
                      默认
                    </span>
                  )}
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                  <span>{typeLabel(p.type)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate font-mono">{p.model}</span>
                </div>
                {p.lastTestStatus && (
                  <div
                    className={`mt-1.5 flex items-center gap-1 text-[11px] ${
                      p.lastTestStatus === 'ok'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-red-500'
                    }`}
                  >
                    {p.lastTestStatus === 'ok' ? (
                      <CheckCircle2 className="h-3 w-3 shrink-0" />
                    ) : (
                      <XCircle className="h-3 w-3 shrink-0" />
                    )}
                    <span className="truncate">{p.lastTestMessage}</span>
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right Editor */}
      <div className="flex-1 overflow-y-auto bg-[#F6F5F1] dark:bg-[#0B0C0E] p-6">
        {active ? (
          <div className="mx-auto max-w-2xl rounded-xl border border-black/[0.08] dark:border-white/[0.07] bg-white dark:bg-[#111216] p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-black/[0.06] dark:border-white/[0.07] pb-4">
              <div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400">
                  {typeLabel(active.type)}
                  {active.isDefault ? ' · 当前默认通道' : ''}
                </div>
                <h2 className="mt-1 text-lg font-semibold text-[#141413] dark:text-[#F4F4F5]">
                  {active.name}
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!active.isDefault && (
                  <button
                    type="button"
                    onClick={() => {
                      onSetDefault(active.id);
                      onNotify(`已将「${active.name}」设为默认 API 通道`, 'ok');
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-black/[0.08] dark:border-white/[0.09] px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-black/[0.04] dark:hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Star className="h-3.5 w-3.5" />
                    设为默认
                  </button>
                )}
                {active.type !== 'gemini-managed' && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleClone(active)}
                      className="inline-flex items-center gap-1 rounded-lg border border-black/[0.08] dark:border-white/[0.09] px-3 py-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-black/[0.04] dark:hover:bg-white/5 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      复制
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(active)}
                      className="inline-flex items-center gap-1 rounded-lg border border-red-200 dark:border-red-900/50 px-3 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      删除
                    </button>
                  </>
                )}
              </div>
            </div>

            {active.type === 'gemini-managed' ? (
              <div className="rounded-lg border border-black/[0.08] dark:border-white/[0.08] bg-[#F6F5F1] dark:bg-[#0D0E11] p-4 text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                该通道直接通过服务端官方 <code className="font-mono">@google/genai</code> SDK 调用托管环境中的 Gemini 模型，无需在此输入 API Key。你可以直接点击下方「获取模型」与「测试连接」。
              </div>
            ) : (
              <>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                    配置名称
                  </label>
                  <input
                    type="text"
                    value={active.name}
                    onChange={(e) =>
                      onUpsertProvider({
                        ...active,
                        name: e.target.value,
                        updatedAt: Date.now(),
                      })
                    }
                    className="w-full rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 text-sm text-[#141413] dark:text-[#F4F4F5] focus:border-[#D4A853] focus:outline-none"
                  />
                </div>

                {active.type === 'openai' && (
                  <div>
                    <div className="mb-1.5 text-xs text-zinc-500 dark:text-zinc-400">
                      常用第三方接口地址快捷填充（仅填充 URL，不预设密钥）
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {OPENAI_PRESETS.map((preset) => (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() =>
                            onUpsertProvider({
                              ...active,
                              name: active.name.startsWith('第三方')
                                ? preset.label
                                : active.name,
                              baseUrl: preset.baseUrl,
                              model: preset.model,
                              updatedAt: Date.now(),
                            })
                          }
                          className="rounded-md border border-black/[0.08] dark:border-white/[0.09] px-2.5 py-1 text-xs text-zinc-600 dark:text-zinc-300 hover:border-[#D4A853] hover:text-amber-600 dark:hover:text-amber-400 transition-colors whitespace-nowrap shrink-0"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                    接口地址（Base URL）
                  </label>
                  <input
                    type="url"
                    value={active.baseUrl}
                    onChange={(e) =>
                      onUpsertProvider({
                        ...active,
                        baseUrl: e.target.value,
                        updatedAt: Date.now(),
                      })
                    }
                    placeholder={
                      active.type === 'gemini-custom'
                        ? 'https://generativelanguage.googleapis.com'
                        : active.type === 'anthropic'
                          ? 'https://api.anthropic.com'
                          : 'https://api.openai.com/v1'
                    }
                    className="w-full rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 font-mono text-xs text-[#141413] dark:text-[#F4F4F5] focus:border-[#D4A853] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                    API Key（仅保存在本地浏览器存储，转发时通过服务端代理请求）
                  </label>
                  <div className="relative">
                    <input
                      type={showKey ? 'text' : 'password'}
                      value={active.apiKey}
                      onChange={(e) =>
                        onUpsertProvider({
                          ...active,
                          apiKey: e.target.value,
                          updatedAt: Date.now(),
                        })
                      }
                      placeholder="输入此第三方通道的 API Key"
                      className="w-full rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-[#F6F5F1] dark:bg-[#0B0C0E] py-2 pl-3 pr-10 font-mono text-xs text-[#141413] dark:text-[#F4F4F5] focus:border-[#D4A853] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
                      aria-label={showKey ? '隐藏密钥' : '显示密钥'}
                    >
                      {showKey ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
              </>
            )}

            {/* Model selection */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  默认调用模型
                </label>
                <button
                  type="button"
                  disabled={fetchingId === active.id}
                  onClick={() => handleFetchModels(active)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#B5852A] dark:text-[#D4A853] hover:underline whitespace-nowrap shrink-0"
                >
                  {fetchingId === active.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  获取模型列表
                </button>
              </div>
              <input
                type="text"
                list={`models-${active.id}`}
                value={active.model}
                onChange={(e) =>
                  onUpsertProvider({
                    ...active,
                    model: e.target.value,
                    updatedAt: Date.now(),
                  })
                }
                placeholder="手动输入或从下方拉取的模型列表选择"
                className="w-full rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 font-mono text-xs text-[#141413] dark:text-[#F4F4F5] focus:border-[#D4A853] focus:outline-none"
              />
              <datalist id={`models-${active.id}`}>
                {active.availableModels.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>

              {active.availableModels.length > 0 && (
                <div className="mt-2.5 flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
                  {active.availableModels.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() =>
                        onUpsertProvider({
                          ...active,
                          model: m,
                          updatedAt: Date.now(),
                        })
                      }
                      className={`rounded-md border px-2 py-1 font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 ${
                        active.model === m
                          ? 'border-[#D4A853] bg-[#D4A853]/15 text-[#8C6419] dark:text-[#F0CF89]'
                          : 'border-black/[0.08] dark:border-white/[0.08] text-zinc-600 dark:text-zinc-400 hover:text-[#141413] dark:hover:text-white'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                备注（可选）
              </label>
              <input
                type="text"
                value={active.notes || ''}
                onChange={(e) =>
                  onUpsertProvider({
                    ...active,
                    notes: e.target.value,
                    updatedAt: Date.now(),
                  })
                }
                placeholder="例如：主用于高燃打戏精修、备用高并发通道…"
                className="w-full rounded-lg border border-black/[0.08] dark:border-white/[0.09] bg-[#F6F5F1] dark:bg-[#0B0C0E] px-3 py-2 text-xs text-[#141413] dark:text-[#F4F4F5] focus:border-[#D4A853] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-black/[0.06] dark:border-white/[0.07] pt-4">
              <div className="text-xs">
                {active.lastTestStatus === 'ok' && (
                  <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 tabular-nums">
                    <CheckCircle2 className="h-4 w-4" />
                    {active.lastTestMessage}
                  </span>
                )}
                {active.lastTestStatus === 'error' && (
                  <span className="inline-flex items-center gap-1.5 text-red-500">
                    <XCircle className="h-4 w-4 shrink-0" />
                    <span className="max-w-sm truncate">{active.lastTestMessage}</span>
                  </span>
                )}
              </div>

              <button
                type="button"
                disabled={testingId === active.id}
                onClick={() => handleTestConnection(active)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#141413] dark:bg-[#F4F4F5] px-4 py-2 text-xs font-medium text-white dark:text-[#0B0C0E] hover:opacity-90 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
              >
                {testingId === active.id ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Wifi className="h-3.5 w-3.5" />
                )}
                测试连接是否成功
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        danger
        title={`删除 API 配置「${deleteTarget?.name || ''}」？`}
        description="删除后该接口配置将从本地移除，已关联此通道的分集在下次生成时会自动切换至默认通道。"
        confirmLabel="确认删除"
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (deleteTarget) {
            onDeleteProvider(deleteTarget.id);
            setDeleteTarget(null);
          }
        }}
      />
    </div>
  );
}
