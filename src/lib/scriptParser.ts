import mammoth from 'mammoth';
import {
  DramaType,
  Episode,
  PacingLevel,
  ProjectMemory,
} from '../types/studio';

const CN_NUM_MAP: Record<string, number> = {
  零: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

function parseChineseOrArabicNumber(raw: string): number {
  const arabic = Number(raw);
  if (Number.isFinite(arabic) && arabic > 0) return arabic;
  const s = raw.trim();
  if (s === '十') return 10;
  if (s.startsWith('十') && s.length === 2) return 10 + (CN_NUM_MAP[s[1]] || 0);
  if (s.endsWith('十') && s.length === 2) return (CN_NUM_MAP[s[0]] || 1) * 10;
  if (s.includes('十')) {
    const [a, b] = s.split('十');
    return (CN_NUM_MAP[a] || 1) * 10 + (CN_NUM_MAP[b] || 0);
  }
  return CN_NUM_MAP[s] || 0;
}

export function classifyDramaType(text: string): {
  dramaType: DramaType;
  secondaryTags: string[];
  suggestedPacing: PacingLevel;
  suggestedMinDuration: number;
} {
  const t = text;
  const countMatches = (words: string[]) =>
    words.reduce((acc, w) => acc + (t.split(w).length - 1), 0);

  const scores: Array<{ type: DramaType; score: number }> = [
    {
      type: '打戏',
      score:
        countMatches(['出剑', '挥剑', '斩', '拳', '踢', '撞碎', '轰', '格挡', '硬撼', '击飞', '尸傀', '厮杀', '刀光', '寒霜炸裂', '交手', '爆退']) *
        2,
    },
    {
      type: '追逐戏',
      score: countMatches(['逃', '追兵', '奔跑', '疾掠', '跃上', '翻越', '追逐', '逃亡', '逼近', '狂奔']) * 2,
    },
    {
      type: '悬疑权谋',
      score: countMatches(['真相', '密信', '暗探', '阴笑', '逼问', '陷阱', '证据', '线索', '灭门', '伪装', '试探', '剑谱', '暗算']) * 2,
    },
    {
      type: '情感戏',
      score: countMatches(['眼泪', '哭', '心痛', '拥抱', '告别', '思念', '发抖', '眷恋', '吻', '遗憾', '心碎']) * 2,
    },
    {
      type: '大场面特效',
      score: countMatches(['雷云', '阵法', '万丈', '风暴', '坍塌', '火海', '灵气', '炸裂', '星辰', '法相', '巨爪', '闪电']) * 1.5,
    },
    {
      type: '喜剧日常',
      score: countMatches(['尴尬', '吐槽', '傻眼', '哈哈', '偷吃', '社死', '翻白眼', '搞笑']) * 2,
    },
    {
      type: '文戏',
      score: countMatches(['说：', '说道', '问：', '冷笑', '对峙', '谈判', '茶', '大堂', '议事', '密谈']) + 2,
    },
  ];

  scores.sort((a, b) => b.score - a.score);
  const top = scores[0];
  const secondary = scores
    .slice(1, 3)
    .filter((s) => s.score >= 3)
    .map((s) => s.type);

  const dramaType: DramaType = top.score > 2 ? top.type : '文戏';
  let suggestedPacing: PacingLevel = '标准叙事';
  let suggestedMinDuration = 90;

  if (dramaType === '打戏' || dramaType === '追逐戏') {
    suggestedPacing = '高能快剪';
    suggestedMinDuration = 100;
  } else if (dramaType === '大场面特效') {
    suggestedPacing = '紧凑推进';
    suggestedMinDuration = 110;
  } else if (dramaType === '悬疑权谋') {
    suggestedPacing = '紧凑推进';
    suggestedMinDuration = 95;
  } else if (dramaType === '情感戏') {
    suggestedPacing = '舒缓沉浸';
    suggestedMinDuration = 90;
  }

  return {
    dramaType,
    secondaryTags: secondary,
    suggestedPacing,
    suggestedMinDuration,
  };
}

function extractInlineMeta(block: string): {
  characters: string[];
  scenes: string[];
} {
  const charMatches = new Set<string>();
  const sceneMatches = new Set<string>();

  const sceneLine = /(?:场景|地点)[：:]\s*([^\n]+)/g;
  let m: RegExpExecArray | null;
  while ((m = sceneLine.exec(block)) !== null) {
    m[1]
      .split(/[、，,\/|]/)
      .map((s) => s.trim())
      .filter((s) => s && s.length <= 24)
      .forEach((s) => sceneMatches.add(s));
  }

  const charLine = /(?:人物|角色)[：:]\s*([^\n]+)/g;
  while ((m = charLine.exec(block)) !== null) {
    m[1]
      .split(/[、，,\/|]/)
      .map((s) => s.trim())
      .filter((s) => s && s.length <= 16)
      .forEach((s) => charMatches.add(s));
  }

  return {
    characters: Array.from(charMatches).slice(0, 8),
    scenes: Array.from(sceneMatches).slice(0, 6),
  };
}

export function splitScriptLocally(
  rawScript: string,
  defaultSkillId: string,
  defaultProviderId: string,
  defaultModel: string
): Episode[] {
  const text = rawScript.replace(/\r\n/g, '\n').trim();
  if (!text) return [];

  // Match episode headers such as: 第1集：标题 / 第一集 标题 / 【第2集】 / EP01 Title / Episode 1
  const headerRegex =
    /^(?:[【\[#\s]*)?(?:第\s*([0-9一二三四五六七八九十百零两]+)\s*[集话回章]|(?:EP|Episode)\s*0?(\d+))[】\]：:\-\s—·.]*([^\n]*)$/gim;

  const matches: Array<{ index: number; fullLen: number; epNum: number; title: string }> = [];
  let match: RegExpExecArray | null;
  while ((match = headerRegex.exec(text)) !== null) {
    const numRaw = match[1] || match[2] || '';
    const epNum = parseChineseOrArabicNumber(numRaw) || matches.length + 1;
    const title = (match[3] || '').replace(/[】\]]+$/, '').trim();
    matches.push({
      index: match.index,
      fullLen: match[0].length,
      epNum,
      title: title || `第${epNum}集`,
    });
  }

  const now = Date.now();
  const buildEpisode = (epNum: number, title: string, body: string): Episode => {
    const analysis = classifyDramaType(body);
    const meta = extractInlineMeta(body);
    const cleanSummary = body
      .replace(/(?:场景|人物|地点|角色)[：:][^\n]+\n?/g, '')
      .replace(/【[^】]+】/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 72);

    return {
      id: `ep-${epNum}-${Math.random().toString(36).slice(2, 8)}`,
      episodeNumber: epNum,
      title,
      dramaType: analysis.dramaType,
      secondaryTags: analysis.secondaryTags,
      summary: cleanSummary + (cleanSummary.length >= 72 ? '…' : ''),
      characters: meta.characters,
      scenes: meta.scenes,
      rawText: body.trim(),
      status: 'pending',
      generationParams: {
        skillId: defaultSkillId,
        providerId: defaultProviderId,
        model: defaultModel,
        pacing: analysis.suggestedPacing,
        minDurationSec: analysis.suggestedMinDuration,
        dramaType: analysis.dramaType,
        extraTags: [],
        customInstructions: '',
        checkPrevEpisode: epNum > 1,
        confirmedForEpisode: false,
      },
      storyboard: '',
      revisions: [],
      estimatedDurationSec: 0,
      shotCount: 0,
      updatedAt: now,
    };
  };

  if (matches.length === 0) {
    return [buildEpisode(1, '第1集（整稿导入）', text)];
  }

  const episodes: Episode[] = [];
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const next = matches[i + 1];
    const bodyStart = cur.index;
    const bodyEnd = next ? next.index : text.length;
    const body = text.slice(bodyStart, bodyEnd).trim();
    episodes.push(buildEpisode(cur.epNum, cur.title, body));
  }

  return episodes;
}

export function extractMemoryFromBios(outline: string, charactersBio: string): ProjectMemory {
  const characters = [] as ProjectMemory['characters'];
  const lines = charactersBio.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  for (const line of lines) {
    const m = /^(?:\d+[\.\、]\s*)?([^（(：:\s]{1,10})(?:[（(][^）)]*[）)])?\s*[：:]\s*(.+)$/.exec(line);
    if (m) {
      characters.push({
        id: `char-${Math.random().toString(36).slice(2, 8)}`,
        name: m[1].trim(),
        appearance: m[2].trim(),
        temperament: '',
        locked: true,
      });
    }
  }

  return {
    characters,
    scenes: [],
    props: [],
    continuityNotes: [],
    globalNotes: outline ? outline.slice(0, 600) : '',
  };
}

export interface ParsedShotRow {
  shotNo: string;
  durationSec: number;
  durationLabel: string;
  scale: string;
  cameraMove: string;
  promptCn: string;
  promptEn: string;
  audio: string;
}

export function parseStoryboardShots(markdown: string): {
  shots: ParsedShotRow[];
  totalDurationSec: number;
  shotCount: number;
} {
  if (!markdown || !markdown.trim()) {
    return { shots: [], totalDurationSec: 0, shotCount: 0 };
  }

  const lines = markdown.split(/\r?\n/);
  const shots: ParsedShotRow[] = [];
  let inTable = false;
  let headerCols: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line.startsWith('|')) {
      if (inTable && shots.length > 0) {
        inTable = false;
        headerCols = [];
      }
      continue;
    }

    const cells = line
      .split('|')
      .map((c) => c.trim())
      .filter((_, idx, arr) => idx > 0 && idx < arr.length - 1);

    if (cells.length < 4) continue;

    // Skip separator line | --- | --- |
    if (cells.every((c) => /^[:\-\s]+$/.test(c))) {
      inTable = true;
      continue;
    }

    // Detect header row
    if (!inTable && headerCols.length === 0) {
      const joined = cells.join(' ');
      if (/镜号|景别|运镜|时长|提示词|画面/.test(joined)) {
        headerCols = cells;
        continue;
      }
    }

    if (inTable && headerCols.length > 0) {
      const pick = (keywords: RegExp, fallbackIdx: number) => {
        const idx = headerCols.findIndex((h) => keywords.test(h));
        if (idx >= 0 && cells[idx] !== undefined) return cells[idx];
        return cells[fallbackIdx] || '';
      };

      const shotNo = pick(/镜号|编号|序号|#/, 0);
      const durationRaw = pick(/时长|秒/, 1);
      const scale = pick(/景别|焦段/, 2);
      const cameraMove = pick(/运镜|镜头运动|机位/, 3);
      const promptCn = pick(/中文|画面提示词|画面描述|画面内容/, 4);
      const promptEn = pick(/英文|english|prompt/i, headerCols.length >= 7 ? 5 : -1);
      const audio = pick(/台词|音效|对白|sfx|声音/i, headerCols.length >= 7 ? 6 : 5);

      const durMatch = /(\d+(?:\.\d+)?)/.exec(durationRaw);
      const durationSec = durMatch ? Number(durMatch[1]) : 0;

      if (shotNo || promptCn) {
        shots.push({
          shotNo: shotNo || String(shots.length + 1),
          durationSec: Number.isFinite(durationSec) ? durationSec : 0,
          durationLabel: durationRaw || (durationSec ? `${durationSec}s` : '—'),
          scale,
          cameraMove,
          promptCn,
          promptEn: promptEn === promptCn ? '' : promptEn,
          audio,
        });
      }
    }
  }

  const totalDurationSec = Number(
    shots.reduce((sum, s) => sum + (s.durationSec || 0), 0).toFixed(1)
  );
  return {
    shots,
    totalDurationSec,
    shotCount: shots.length,
  };
}

export function exportShotsToCsv(episodeTitle: string, shots: ParsedShotRow[]): string {
  const esc = (v: string) => `"${(v || '').replace(/"/g, '""')}"`;
  const header = ['镜号', '时长(s)', '景别', '运镜手法', '中文画面提示词', '英文核心Prompt', '台词/音效'].map(esc).join(',');
  const rows = shots.map((s) =>
    [s.shotNo, String(s.durationSec || s.durationLabel), s.scale, s.cameraMove, s.promptCn, s.promptEn, s.audio]
      .map(esc)
      .join(',')
  );
  // UTF-8 BOM for Excel compatibility
  return '\uFEFF' + [header, ...rows].join('\n') + `\n# ${episodeTitle}`;
}

export async function readUploadedScriptFile(file: File): Promise<string> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.docx')) {
    const buffer = await file.arrayBuffer();
    const res = await mammoth.extractRawText({ arrayBuffer: buffer });
    return res.value || '';
  }
  return await file.text();
}
