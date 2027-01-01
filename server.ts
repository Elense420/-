import dotenv from 'dotenv';
dotenv.config();

import express, { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import JSZip from 'jszip';
import { z } from 'zod';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const app = express();
app.use(express.json({ limit: '25mb' }));

// Official Gemini models catalog (no deprecated models)
const OFFICIAL_GEMINI_MODELS = [
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite（推荐 · 极速流式）' },
  { id: 'gemini-helium', label: 'Gemini Helium（深度构思 · 较慢）' },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon（强推理 · 精细分镜）' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen（长文本综合）' },
  { id: 'gemini-4-argon', label: 'Gemini 4 Argon（复杂导演统筹）' },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon（深度叙事推理）' },
];

function getManagedGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function getCustomGeminiClient(apiKey: string, baseUrl?: string): GoogleGenAI {
  const httpOptions: { headers: Record<string, string>; baseUrl?: string } = {
    headers: { 'User-Agent': 'aistudio-build' },
  };
  if (baseUrl && baseUrl.trim()) {
    httpOptions.baseUrl = baseUrl.trim().replace(/\/+$/, '');
  }
  return new GoogleGenAI({ apiKey, httpOptions });
}

// Strict URL validation to prevent SSRF to internal/loopback/metadata endpoints
function isPrivateOrBlockedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().trim();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '0.0.0.0' ||
    lower === '::1' ||
    lower === '[::1]' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal' ||
    lower === '169.254.169.254'
  ) {
    return true;
  }

  // IPv4 private / link-local ranges
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }
  return false;
}

function validateExternalUrl(rawUrl: string): { ok: true; url: URL } | { ok: false; error: string } {
  try {
    const url = new URL(rawUrl.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return { ok: false, error: '仅支持 http 或 https 协议地址' };
    }
    if (isPrivateOrBlockedHostname(url.hostname)) {
      return { ok: false, error: '不允许访问本机或内网地址' };
    }
    return { ok: true, url };
  } catch {
    return { ok: false, error: '无效的 URL 地址格式' };
  }
}

const ProviderConfigSchema = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  type: z.enum(['gemini-managed', 'gemini-custom', 'openai', 'anthropic']),
  baseUrl: z.string().optional().default(''),
  apiKey: z.string().optional().default(''),
  model: z.string().optional().default('gemini-helium'),
  extraHeaders: z.record(z.string(), z.string()).optional(),
});

type ProviderConfigInput = z.infer<typeof ProviderConfigSchema>;

function normalizeOpenAIBase(baseUrl: string): string {
  const cleaned = baseUrl.trim().replace(/\/+$/, '');
  if (!cleaned) return 'https://api.openai.com/v1';
  if (cleaned.endsWith('/chat/completions')) {
    return cleaned.slice(0, -'/chat/completions'.length);
  }
  if (cleaned.endsWith('/models')) {
    return cleaned.slice(0, -'/models'.length);
  }
  return cleaned;
}

function formatProviderError(err: unknown): string {
  if (err instanceof Error) {
    const msg = err.message || '请求失败';
    if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
      return `鉴权失败：请检查 API Key 是否有效（${msg}）`;
    }
    if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
      return `配额不足或请求过于频繁（429）：请稍后重试或切换模型/密钥`;
    }
    if (msg.includes('NOT_FOUND') || msg.includes('404')) {
      return `模型或接口地址不存在（404）：${msg}`;
    }
    return msg;
  }
  return '未知网络或服务端错误';
}

// Unified non-streaming text call
async function generateTextWithProvider(
  provider: ProviderConfigInput,
  params: {
    systemInstruction: string;
    prompt: string;
    jsonMode?: boolean;
  }
): Promise<string> {
  const model = (provider.model || 'gemini-helium').trim();

  if (provider.type === 'gemini-managed' || provider.type === 'gemini-custom') {
    const client =
      provider.type === 'gemini-managed'
        ? getManagedGeminiClient()
        : (() => {
            if (!provider.apiKey.trim()) {
              throw new Error('请先在 API 配置中填写 Gemini API Key');
            }
            if (provider.baseUrl.trim()) {
              const check = validateExternalUrl(provider.baseUrl);
              if (!check.ok) throw new Error(check.error);
            }
            return getCustomGeminiClient(provider.apiKey.trim(), provider.baseUrl);
          })();

    if (!client) {
      throw new Error('服务端托管 Gemini 密钥未配置，请在 Settings > Secrets 中设置 GEMINI_API_KEY 或切换至自定义第三方 API');
    }

    const interaction = await client.interactions.create({
      model,
      input: params.prompt,
      system_instruction: params.systemInstruction,
      store: false,
      ...(model.includes('flash-lite') || model.includes('helium')
        ? { generation_config: { thinking_level: 'minimal' } }
        : {}),
      ...(params.jsonMode
        ? {
            response_format: {
              type: 'text',
              mime_type: 'application/json',
            },
          }
        : {}),
    });

    return interaction.output_text ?? '';
  }

  if (provider.type === 'openai') {
    const base = normalizeOpenAIBase(provider.baseUrl);
    const check = validateExternalUrl(`${base}/chat/completions`);
    if (!check.ok) throw new Error(check.error);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(provider.extraHeaders || {}),
    };
    if (provider.apiKey.trim()) {
      headers.Authorization = `Bearer ${provider.apiKey.trim()}`;
    }

    const body: Record<string, unknown> = {
      model,
      messages: [
        { role: 'system', content: params.systemInstruction },
        { role: 'user', content: params.prompt },
      ],
      stream: false,
    };
    if (params.jsonMode) {
      body.response_format = { type: 'json_object' };
    }

    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content ?? '';
  }

  if (provider.type === 'anthropic') {
    const cleaned = (provider.baseUrl.trim() || 'https://api.anthropic.com').replace(/\/+$/, '');
    const endpoint = cleaned.endsWith('/v1/messages')
      ? cleaned
      : cleaned.endsWith('/v1')
        ? `${cleaned}/messages`
        : `${cleaned}/v1/messages`;
    const check = validateExternalUrl(endpoint);
    if (!check.ok) throw new Error(check.error);

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': provider.apiKey.trim(),
        'anthropic-version': '2023-06-01',
        ...(provider.extraHeaders || {}),
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        system: params.systemInstruction,
        messages: [{ role: 'user', content: params.prompt }],
      }),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
    }

    const data = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    return (data.content || [])
      .filter((c) => c.type === 'text' && c.text)
      .map((c) => c.text)
      .join('');
  }

  throw new Error('不支持的 API 协议类型');
}

// Health & server Gemini availability
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    managedGeminiAvailable: Boolean(getManagedGeminiClient()),
    defaultModels: OFFICIAL_GEMINI_MODELS,
  });
});

// Fetch models from provider
app.post('/api/providers/models', async (req: Request, res: Response) => {
  const parsed = ProviderConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ ok: false, error: 'API 配置参数格式不正确' });
    return;
  }

  const provider = parsed.data;
  try {
    if (provider.type === 'gemini-managed') {
      res.json({
        ok: true,
        models: OFFICIAL_GEMINI_MODELS.map((m) => m.id),
        catalog: OFFICIAL_GEMINI_MODELS,
      });
      return;
    }

    if (provider.type === 'gemini-custom') {
      const key = provider.apiKey.trim();
      if (!key) {
        res.status(400).json({ ok: false, error: '请先填写 API Key' });
        return;
      }
      const base = (provider.baseUrl.trim() || 'https://generativelanguage.googleapis.com').replace(/\/+$/, '');
      const urlCheck = validateExternalUrl(`${base}/v1beta/models`);
      if (!urlCheck.ok) {
        res.status(400).json({ ok: false, error: urlCheck.error });
        return;
      }
      const r = await fetch(`${base}/v1beta/models`, {
        headers: { 'x-goog-api-key': key },
      });
      if (!r.ok) {
        // Return official catalog fallback note on error
        const text = await r.text().catch(() => '');
        throw new Error(`HTTP ${r.status}: ${text.slice(0, 200)}`);
      }
      const data = (await r.json()) as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> };
      const models = (data.models || [])
        .map((m) => (m.name || '').replace(/^models\//, ''))
        .filter((name) => name && name.includes('gemini'));
      res.json({
        ok: true,
        models: models.length > 0 ? Array.from(new Set(models)) : OFFICIAL_GEMINI_MODELS.map((m) => m.id),
      });
      return;
    }

    if (provider.type === 'openai') {
      const base = normalizeOpenAIBase(provider.baseUrl);
      const urlCheck = validateExternalUrl(`${base}/models`);
      if (!urlCheck.ok) {
        res.status(400).json({ ok: false, error: urlCheck.error });
        return;
      }
      const headers: Record<string, string> = { ...(provider.extraHeaders || {}) };
      if (provider.apiKey.trim()) {
        headers.Authorization = `Bearer ${provider.apiKey.trim()}`;
      }
      const r = await fetch(`${base}/models`, { headers });
      if (!r.ok) {
        const text = await r.text().catch(() => '');
        throw new Error(`HTTP ${r.status}: ${text.slice(0, 200)}`);
      }
      const data = (await r.json()) as { data?: Array<{ id?: string }> };
      const models = (data.data || [])
        .map((m) => m.id || '')
        .filter(Boolean)
        .sort();
      res.json({ ok: true, models: Array.from(new Set(models)) });
      return;
    }

    if (provider.type === 'anthropic') {
      const cleaned = (provider.baseUrl.trim() || 'https://api.anthropic.com').replace(/\/+$/, '');
      const endpoint = cleaned.endsWith('/v1') ? `${cleaned}/models` : `${cleaned}/v1/models`;
      const urlCheck = validateExternalUrl(endpoint);
      if (!urlCheck.ok) {
        res.status(400).json({ ok: false, error: urlCheck.error });
        return;
      }
      const r = await fetch(endpoint, {
        headers: {
          'x-api-key': provider.apiKey.trim(),
          'anthropic-version': '2023-06-01',
          ...(provider.extraHeaders || {}),
        },
      });
      if (!r.ok) {
        throw new Error(`HTTP ${r.status}`);
      }
      const data = (await r.json()) as { data?: Array<{ id?: string }> };
      const models = (data.data || []).map((m) => m.id || '').filter(Boolean);
      res.json({ ok: true, models: Array.from(new Set(models)) });
      return;
    }

    res.status(400).json({ ok: false, error: '未知协议类型' });
  } catch (err) {
    res.status(502).json({ ok: false, error: formatProviderError(err) });
  }
});

// Test connection latency & response
app.post('/api/providers/test', async (req: Request, res: Response) => {
  const parsed = ProviderConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ ok: false, error: 'API 配置参数格式不正确' });
    return;
  }

  const startedAt = Date.now();
  try {
    const reply = await generateTextWithProvider(parsed.data, {
      systemInstruction: '你是一个连通性测试助手，请仅回复 OK。',
      prompt: 'ping',
    });
    const latencyMs = Date.now() - startedAt;
    res.json({
      ok: true,
      latencyMs,
      reply: reply.trim().slice(0, 80) || 'OK',
    });
  } catch (err) {
    res.status(502).json({
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: formatProviderError(err),
    });
  }
});

// AI-assisted script episode breakdown & classification
const AnalyzeScriptSchema = z.object({
  provider: ProviderConfigSchema,
  projectName: z.string().min(1),
  style: z.string().default('3D漫'),
  aspectRatio: z.string().default('9:16'),
  outline: z.string().default(''),
  characters: z.string().default(''),
  rawScript: z.string().min(1),
});

app.post('/api/script/analyze', async (req: Request, res: Response) => {
  const parsed = AnalyzeScriptSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ ok: false, error: '请求参数不完整' });
    return;
  }

  const { provider, projectName, style, aspectRatio, outline, characters, rawScript } = parsed.data;
  const systemInstruction = `你是资深AI漫剧总导演兼剧本统筹。请将用户提供的"一卡"剧本原文拆解为单集列表，并对每集进行专业剧情分类与视觉特征分析。
必须返回严格合法的 JSON 对象，格式如下：
{
  "episodes": [
    {
      "episodeNumber": 1,
      "title": "本集短标题（6-14字）",
      "dramaType": "文戏 | 打戏 | 情感戏 | 悬疑权谋 | 大场面特效 | 喜剧日常 | 追逐戏 | 混剪卡点 | 过渡铺垫",
      "secondaryTags": ["冲突升级", "强钩子"],
      "summary": "60字以内的本集剧情梗概",
      "characters": ["出场主要角色1", "出场主要角色2"],
      "scenes": ["核心场景1", "核心场景2"],
      "suggestedPacing": "舒缓沉浸 | 标准叙事 | 紧凑推进 | 高能快剪 | 极速卡点",
      "suggestedMinDuration": 90,
      "rawText": "该集完整原文内容（尽量忠实保留对白和动作描写，不要缩写）"
    }
  ],
  "memoryAnchors": {
    "characters": [
      { "name": "角色名", "appearance": "用于AI绘图/视频一致性的外貌、服装、发型、道具固定视觉锚点", "temperament": "气质与微表情习惯" }
    ],
    "scenes": [
      { "name": "场景名", "visualStyle": "美术风格、色温、材质、光源方向、环境氛围锚点" }
    ],
    "props": [
      { "name": "关键道具名", "description": "外观特征与剧情意义" }
    ]
  }
}`;

  const prompt = `项目名称：${projectName}
美术风格：${style} | 画幅比例：${aspectRatio}

【剧本大纲】
${outline || '（未提供）'}

【人物小传】
${characters || '（未提供）'}

【一卡剧本原文】
${rawScript.slice(0, 60000)}

请严格按 JSON 结构拆解全部集数，并提取角色、场景、道具视觉一致性锚点。不要输出 Markdown 代码块之外的多余解释。`;

  try {
    const raw = await generateTextWithProvider(provider, {
      systemInstruction,
      prompt,
      jsonMode: true,
    });
    const cleaned = raw
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const json = JSON.parse(cleaned);
    res.json({ ok: true, data: json });
  } catch (err) {
    res.status(502).json({ ok: false, error: formatProviderError(err) });
  }
});

// Streaming storyboard generation & revision (SSE)
const GenerateStreamSchema = z.object({
  provider: ProviderConfigSchema,
  mode: z.enum(['generate', 'revise']).default('generate'),
  systemPrompt: z.string().min(1),
  userPrompt: z.string().min(1),
  checkPrevEpisode: z.boolean().default(false),
  prevEpisodeTitle: z.string().optional(),
  prevEpisodeStoryboard: z.string().optional(),
  temperature: z.number().min(0).max(2).optional(),
  maxOutputTokens: z.number().int().min(256).max(65536).optional(),
});

app.post('/api/generate/stream', async (req: Request, res: Response) => {
  const parsed = GenerateStreamSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ ok: false, error: '生成参数格式不正确' });
    return;
  }

  const {
    provider,
    mode,
    systemPrompt,
    userPrompt,
    checkPrevEpisode,
    prevEpisodeTitle,
    prevEpisodeStoryboard,
    temperature,
    maxOutputTokens,
  } = parsed.data;

  // Set up SSE headers
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let clientClosed = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      clientClosed = true;
    }
  });

  const keepAlive = setInterval(() => {
    if (!clientClosed && !res.writableEnded) {
      res.write(': keepalive\n\n');
    }
  }, 8000);

  const sendEvent = (event: string, data: unknown) => {
    if (clientClosed || res.writableEnded) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    let finalSystemPrompt = systemPrompt;
    let finalUserPrompt = userPrompt;

    // Real 2-step continuity inspection when previous episode storyboard is provided
    if (mode === 'generate' && checkPrevEpisode && prevEpisodeStoryboard && prevEpisodeStoryboard.trim()) {
      sendEvent('phase', {
        phase: 'checking_prev',
        message: `正在查阅前集《${prevEpisodeTitle || '上一集'}》的分镜提示词以核对镜头衔接…`,
      });

      const tailPreview =
        prevEpisodeStoryboard.length > 4500
          ? prevEpisodeStoryboard.slice(-4500)
          : prevEpisodeStoryboard;

      const continuityBrief = await generateTextWithProvider(provider, {
        systemInstruction:
          '你是AI漫剧分镜连续性统筹。请快速阅读上一集分镜提示词的结尾段落，提炼下一集开场必须避开或顺接的要点（限250字以内）：1) 上集最后2-3镜的景别、运镜、光线与人物站位；2) 情绪与悬念落点；3) 下集第1镜建议采用何种景别/时空缓冲或匹配剪辑来避免两集剪辑衔接过紧。',
        prompt: `【上一集《${prevEpisodeTitle || '上一集'}》分镜结尾原文】\n${tailPreview}`,
      });

      if (continuityBrief.trim()) {
        sendEvent('continuity', { summary: continuityBrief.trim() });
        finalSystemPrompt += `\n\n【已核对的上一集衔接备忘】\n${continuityBrief.trim()}\n务必在本集开头前3镜中自然承接或留出视听呼吸感，避免与上一集末尾同景别同运镜生硬撞切。`;
        finalUserPrompt = `（前置步骤已完成：你已查阅上一集《${prevEpisodeTitle || '上一集'}》的分镜衔接备忘）\n\n${finalUserPrompt}`;
      }
    }

    sendEvent('phase', {
      phase: 'generating',
      message: mode === 'revise' ? '正在按修改指令重绘分镜提示词…' : '已连接模型，正在构思分镜调度与节奏…',
    });

    const model = (provider.model || 'gemini-helium').trim();
    let fullText = '';
    let sentOutputStarted = false;

    if (provider.type === 'gemini-managed' || provider.type === 'gemini-custom') {
      const client =
        provider.type === 'gemini-managed'
          ? getManagedGeminiClient()
          : (() => {
              if (!provider.apiKey.trim()) {
                throw new Error('请先在 API 配置中填写 Gemini API Key');
              }
              if (provider.baseUrl.trim()) {
                const check = validateExternalUrl(provider.baseUrl);
                if (!check.ok) throw new Error(check.error);
              }
              return getCustomGeminiClient(provider.apiKey.trim(), provider.baseUrl);
            })();

      if (!client) {
        throw new Error('服务端托管 Gemini 密钥未配置，请在 Settings > Secrets 中设置 GEMINI_API_KEY 或切换至自定义第三方 API');
      }

      const generationConfig: Record<string, unknown> = {};
      if (model.includes('flash-lite') || model.includes('helium')) {
        generationConfig.thinking_level = 'minimal';
      } else if (model.includes('neon') || model.includes('hydrogen')) {
        generationConfig.thinking_level = 'low';
      }
      if (typeof temperature === 'number') {
        generationConfig.temperature = temperature;
      }
      if (typeof maxOutputTokens === 'number') {
        generationConfig.max_output_tokens = maxOutputTokens;
      }

      const stream = await client.interactions.create({
        model,
        input: finalUserPrompt,
        system_instruction: finalSystemPrompt,
        stream: true,
        store: false,
        ...(Object.keys(generationConfig).length > 0
          ? { generation_config: generationConfig }
          : {}),
      });

      for await (const event of stream) {
        if (clientClosed) break;
        if (event.event_type === 'step.start' && event.step?.type === 'thought') {
          sendEvent('phase', {
            phase: 'generating',
            message: '模型正在推演景别节奏与镜头衔接…',
          });
        }
        if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta.text) {
          if (!sentOutputStarted) {
            sentOutputStarted = true;
            sendEvent('phase', {
              phase: 'generating',
              message: '正在实时流式输出分镜提示词…',
            });
          }
          fullText += event.delta.text;
          sendEvent('delta', { text: event.delta.text });
        }
      }
    } else if (provider.type === 'openai') {
      const base = normalizeOpenAIBase(provider.baseUrl);
      const urlCheck = validateExternalUrl(`${base}/chat/completions`);
      if (!urlCheck.ok) throw new Error(urlCheck.error);

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        ...(provider.extraHeaders || {}),
      };
      if (provider.apiKey.trim()) {
        headers.Authorization = `Bearer ${provider.apiKey.trim()}`;
      }

      const upstream = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: finalSystemPrompt },
            { role: 'user', content: finalUserPrompt },
          ],
          stream: true,
          ...(typeof temperature === 'number' ? { temperature } : {}),
          ...(typeof maxOutputTokens === 'number' ? { max_tokens: maxOutputTokens } : {}),
        }),
      });

      if (!upstream.ok || !upstream.body) {
        const errText = await upstream.text().catch(() => '');
        throw new Error(`HTTP ${upstream.status}: ${errText.slice(0, 300)}`);
      }

      const reader = upstream.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (!clientClosed) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const json = JSON.parse(payload) as {
              choices?: Array<{ delta?: { content?: string } }>;
            };
            const piece = json.choices?.[0]?.delta?.content;
            if (piece) {
              fullText += piece;
              sendEvent('delta', { text: piece });
            }
          } catch {
            // ignore partial SSE JSON frames
          }
        }
      }
    } else if (provider.type === 'anthropic') {
      const cleaned = (provider.baseUrl.trim() || 'https://api.anthropic.com').replace(/\/+$/, '');
      const endpoint = cleaned.endsWith('/v1/messages')
        ? cleaned
        : cleaned.endsWith('/v1')
          ? `${cleaned}/messages`
          : `${cleaned}/v1/messages`;
      const urlCheck = validateExternalUrl(endpoint);
      if (!urlCheck.ok) throw new Error(urlCheck.error);

      const upstream = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': provider.apiKey.trim(),
          'anthropic-version': '2023-06-01',
          ...(provider.extraHeaders || {}),
        },
        body: JSON.stringify({
          model,
          max_tokens: typeof maxOutputTokens === 'number' ? maxOutputTokens : 8192,
          ...(typeof temperature === 'number' ? { temperature } : {}),
          stream: true,
          system: finalSystemPrompt,
          messages: [{ role: 'user', content: finalUserPrompt }],
        }),
      });

      if (!upstream.ok || !upstream.body) {
        const errText = await upstream.text().catch(() => '');
        throw new Error(`HTTP ${upstream.status}: ${errText.slice(0, 300)}`);
      }

      const reader = upstream.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';

      while (!clientClosed) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith('data:')) continue;
          const payload = line.slice(5).trim();
          if (!payload) continue;
          try {
            const json = JSON.parse(payload) as {
              type?: string;
              delta?: { type?: string; text?: string };
            };
            if (json.type === 'content_block_delta' && json.delta?.text) {
              fullText += json.delta.text;
              sendEvent('delta', { text: json.delta.text });
            }
          } catch {
            // ignore non-JSON events
          }
        }
      }
    }

    if (!clientClosed && !fullText.trim()) {
      sendEvent('error', { error: '模型已响应但未返回分镜正文，请重试或切换其他模型（如 Gemini 4 Neon / 第三方 API）' });
      res.end();
      return;
    }

    sendEvent('done', { fullText });
    res.end();
  } catch (err) {
    sendEvent('error', { error: formatProviderError(err) });
    res.end();
  } finally {
    clearInterval(keepAlive);
  }
});

// Automatic memory extraction after storyboard generation
const ExtractMemorySchema = z.object({
  provider: ProviderConfigSchema,
  episodeNumber: z.number(),
  episodeTitle: z.string(),
  storyboardText: z.string().min(10),
  existingMemorySummary: z.string().default(''),
});

app.post('/api/memory/extract', async (req: Request, res: Response) => {
  const parsed = ExtractMemorySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ ok: false, error: '记忆提取参数不完整' });
    return;
  }

  const { provider, episodeNumber, episodeTitle, storyboardText, existingMemorySummary } = parsed.data;
  const systemInstruction = `你是AI漫剧连载记忆统筹。请根据本集刚生成的分镜提示词，提炼可供后续集数衔接与角色一致性复用的结构化记忆。
必须输出严格 JSON：
{
  "endingAnchor": "本集最后2镜的画面落点、景别、光线色温、人物姿态站位与悬念钩子（80-150字）",
  "transitionAdvice": "给下一集开场第1-2镜的衔接建议，避免两集紧贴撞切（50-100字）",
  "keyChanges": "本集发生的关键人物关系/伤势/服装/道具状态变化（80字内）",
  "newCharacters": [{ "name": "新增角色名", "appearance": "外貌服装锚点", "temperament": "气质" }],
  "newScenes": [{ "name": "新增场景名", "visualStyle": "视觉/光影/色调锚点" }],
  "newProps": [{ "name": "新增关键道具", "description": "外观与当前状态" }]
}`;

  try {
    const raw = await generateTextWithProvider(provider, {
      systemInstruction,
      prompt: `当前为第 ${episodeNumber} 集《${episodeTitle}》。\n\n【已有记忆摘要】\n${existingMemorySummary.slice(0, 2000)}\n\n【本集分镜提示词】\n${storyboardText.slice(-12000)}`,
      jsonMode: true,
    });
    const cleaned = raw
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const data = JSON.parse(cleaned);
    res.json({ ok: true, data });
  } catch (err) {
    res.status(502).json({ ok: false, error: formatProviderError(err) });
  }
});

// Summarize a card/volume (arc) into concise Tier-2 hierarchical memory
const SummarizeArcSchema = z.object({
  provider: ProviderConfigSchema,
  projectName: z.string().min(1),
  arcTitle: z.string().min(1),
  episodeRange: z.string().min(1),
  episodesDigest: z.string().min(5),
});

app.post('/api/memory/summarize-arc', async (req: Request, res: Response) => {
  const parsed = SummarizeArcSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ ok: false, error: '分卷摘要参数不完整' });
    return;
  }

  const { provider, projectName, arcTitle, episodeRange, episodesDigest } = parsed.data;
  const systemInstruction = `你是超长剧连载总编剧统筹。请将这一卡/分卷的剧集梗概与状态变化压缩成 180-280 字的中文「分卷剧情摘要」，供后续几百集创作时作为长期记忆引用。
要求：
1. 只保留核心主线推进、关键人物关系转折、重大伤亡/境界/身份变化、核心道具流向与本卷结尾悬念；
2. 禁止写镜号、运镜词或多余客套，直接输出摘要正文纯文本。`;

  try {
    const summary = await generateTextWithProvider(provider, {
      systemInstruction,
      prompt: `项目：${projectName}\n分卷：${arcTitle}（${episodeRange}）\n\n【本卷各集内容摘要】\n${episodesDigest.slice(0, 18000)}`,
    });
    res.json({ ok: true, summary: summary.trim() });
  } catch (err) {
    res.status(502).json({ ok: false, error: formatProviderError(err) });
  }
});

// Safe GitHub ZIP Skill Fetcher
const FetchGithubSkillSchema = z.object({
  url: z.string().min(5),
});

const TEXT_EXTENSIONS = new Set([
  '.md',
  '.markdown',
  '.mdc',
  '.txt',
  '.json',
  '.yaml',
  '.yml',
  '.toml',
  '.csv',
  '.tsv',
  '.xml',
  '.prompt',
  '.system',
  '.instructions',
  '.template',
  '.tpl',
  '.rst',
  '.cfg',
  '.conf',
  '.ini',
]);

function isTextFileName(name: string): boolean {
  const lower = name.toLowerCase();
  const base = path.posix.basename(lower);
  if (base === 'license' || base === 'readme' || base === 'skill' || base === 'prompt' || base === 'system') return true;
  const ext = path.posix.extname(lower);
  return TEXT_EXTENSIONS.has(ext);
}

function resolveGithubZipCandidates(rawUrl: string): {
  owner: string;
  repo: string;
  subPath: string;
  zipUrls: string[];
  branch?: string;
} {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('请输入有效的 GitHub 链接');
  }

  const host = parsed.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'codeload.github.com' && host !== 'raw.githubusercontent.com') {
    throw new Error('仅支持 github.com 相关链接');
  }

  const parts = parsed.pathname.split('/').filter(Boolean);
  if (parts.length < 2) {
    throw new Error('GitHub 链接格式应类似 https://github.com/owner/repo');
  }

  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, '');
  let branch: string | undefined;
  let subPath = '';

  // Support https://github.com/owner/repo/archive/refs/heads/main.zip
  if (parsed.pathname.endsWith('.zip')) {
    return {
      owner,
      repo,
      subPath: '',
      zipUrls: [parsed.toString()],
    };
  }

  if ((parts[2] === 'tree' || parts[2] === 'blob') && parts.length >= 4) {
    branch = parts[3];
    subPath = parts.slice(4).join('/');
    if (parts[2] === 'blob') {
      subPath = parts.slice(4, -1).join('/');
    }
  }

  const zipUrls = branch
    ? [`https://codeload.github.com/${owner}/${repo}/zip/refs/heads/${encodeURIComponent(branch)}`]
    : [
        `https://codeload.github.com/${owner}/${repo}/zip/refs/heads/main`,
        `https://codeload.github.com/${owner}/${repo}/zip/refs/heads/master`,
      ];

  return { owner, repo, subPath, zipUrls, branch };
}

function safeRelativeZipPath(rawPath: string): string | null {
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('..') || normalized.includes('\0')) return null;
  if (normalized.startsWith('__MACOSX/')) return null;
  return normalized;
}

app.post('/api/skills/fetch-github', async (req: Request, res: Response) => {
  const parsed = FetchGithubSkillSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ ok: false, error: '请输入有效的 GitHub 链接' });
    return;
  }

  try {
    const info = resolveGithubZipCandidates(parsed.data.url);
    let zipBuffer: ArrayBuffer | null = null;
    let resolvedZipUrl = '';

    for (const candidate of info.zipUrls) {
      const check = validateExternalUrl(candidate);
      if (!check.ok) continue;
      const r = await fetch(candidate, {
        headers: { 'User-Agent': 'JingShu-Studio-Skill-Fetcher' },
        redirect: 'follow',
      });
      if (r.ok) {
        const len = Number(r.headers.get('content-length') || '0');
        if (len > 20 * 1024 * 1024) {
          throw new Error('压缩包体积超过 20MB 限制');
        }
        const buf = await r.arrayBuffer();
        if (buf.byteLength > 20 * 1024 * 1024) {
          throw new Error('压缩包体积超过 20MB 限制');
        }
        zipBuffer = buf;
        resolvedZipUrl = candidate;
        break;
      }
    }

    if (!zipBuffer) {
      throw new Error('无法下载该 GitHub 仓库压缩包，请确认仓库公开且分支名正确（或改用手动上传 ZIP）');
    }

    const zip = await JSZip.loadAsync(zipBuffer);
    const entries = Object.values(zip.files).filter((f) => !f.dir);

    // Detect single top-level folder (typical for GitHub zipballs)
    const cleanPaths = entries
      .map((e) => safeRelativeZipPath(e.name))
      .filter((p): p is string => Boolean(p));

    const firstSegments = new Set(cleanPaths.map((p) => p.split('/')[0]));
    const rootPrefix = firstSegments.size === 1 ? `${Array.from(firstSegments)[0]}/` : '';

    const files: Array<{ path: string; size: number; content: string; isBinary: boolean }> = [];
    let totalTextSize = 0;
    const MAX_FILES = 150;
    const MAX_TEXT_TOTAL = 8 * 1024 * 1024;

    for (const entry of entries) {
      if (files.length >= MAX_FILES) break;
      const safePath = safeRelativeZipPath(entry.name);
      if (!safePath) continue;

      let relPath = rootPrefix && safePath.startsWith(rootPrefix) ? safePath.slice(rootPrefix.length) : safePath;
      if (info.subPath) {
        const subPrefix = info.subPath.replace(/^\/+|\/+$/g, '') + '/';
        if (!relPath.startsWith(subPrefix)) continue;
        relPath = relPath.slice(subPrefix.length);
      }
      if (!relPath) continue;

      const textLike = isTextFileName(relPath);
      if (textLike && totalTextSize < MAX_TEXT_TOTAL) {
        const content = await entry.async('string');
        const size = Buffer.byteLength(content, 'utf8');
        if (size <= 512 * 1024 && totalTextSize + size <= MAX_TEXT_TOTAL) {
          totalTextSize += size;
          files.push({ path: relPath, size, content, isBinary: false });
          continue;
        }
      }
      files.push({ path: relPath, size: 0, content: '', isBinary: !textLike });
    }

    if (files.length === 0) {
      throw new Error('在指定 GitHub 路径中未找到可用的 SKILL 文件');
    }

    res.json({
      ok: true,
      repo: `${info.owner}/${info.repo}`,
      branch: info.branch || 'main',
      sourceUrl: parsed.data.url.trim(),
      resolvedZipUrl,
      files,
    });
  } catch (err) {
    res.status(502).json({ ok: false, error: formatProviderError(err) });
  }
});

// Mount Vite dev server or serve static production build
async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`JingShu Studio server listening on http://localhost:${PORT}`);
  });
}

startServer();
