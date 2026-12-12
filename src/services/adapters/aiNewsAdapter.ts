import type { AiNewsConfig, TradeDirection } from '../../types';
import type { CoinNewsCondition } from '../newsIntelligence';

export interface AiNewsSynthesisResult {
  impact: 'BULLISH' | 'BEARISH' | 'VOLATILE' | 'NEUTRAL';
  summary: string;
  setupTip: string;
  providerLabel: string;
  generatedAt: number;
}

export const ELECTRONHUB_API_BASE = 'https://api.electronhub.ai/v1';

/**
 * Default model cascade on ElectronHub:
 * Gemini 4 Hydrogen primary, with automatic fallback if a model hits 429/503/404.
 */
export const ELECTRONHUB_DEFAULT_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'deepseek-v3.1',
  'gpt-5.4-mini',
] as const;

export const ELECTRONHUB_QUICK_MODELS: ReadonlyArray<{ id: string; label: string; hint: string }> = [
  { id: '', label: 'Default (Gemini 4 + Fallback)', hint: 'gemini-4-hydrogen → 3.8-flash → deepseek-v3.1 → gpt-5.4-mini' },
  { id: 'auto', label: 'Auto Router', hint: 'ElectronHub otomatis pilih model terbaik' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', hint: 'Cepat & tajam' },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', hint: 'Super cepat & stabil' },
  { id: 'deepseek-v3.1', label: 'DeepSeek V3.1', hint: 'Analisa teknikal kuat' },
  { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6', hint: 'Penalaran risiko sangat rapi' },
  { id: 'gpt-5.4-mini', label: 'GPT-5.4 Mini', hint: 'JSON sangat konsisten' },
];

const NON_CHAT_MODEL_RE =
  /(embed|embedding|whisper|tts|audio|speech|realtime|transcribe|moderation|dall-e|flux|imagen|midjourney|sora|veo|kling|runway|luma|suno|udio|music|video|upscale|inpaint|rerank|ocr|vision-only)/i;

const REASONING_NO_TEMP_RE = /(thinking|reasoner|deepseek-r1|^o[134](-|$))/i;

const synthesisCache = new Map<string, AiNewsSynthesisResult>();
let cachedModels: { fetchedAt: number; models: string[] } | null = null;
const MODELS_CACHE_TTL_MS = 15 * 60_000;

function stripThinkingTags(raw: string): string {
  return raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

function extractChatCompletionText(choice?: {
  message?: { content?: string | null; reasoning_content?: string | null };
}): string {
  const content = stripThinkingTags(choice?.message?.content ?? '');
  if (content) return content;
  // Only salvage from reasoning_content if it actually contains a complete JSON object
  const reasoning = choice?.message?.reasoning_content ?? '';
  const jsonMatch = reasoning.match(/\{[\s\S]*\}/);
  return jsonMatch ? jsonMatch[0].trim() : '';
}

function parseAiJsonBlock(rawText: string): {
  impact: AiNewsSynthesisResult['impact'];
  summary: string;
  setupTip: string;
} {
  const cleaned = stripThinkingTags(rawText)
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim();

  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]) as {
        impact?: string;
        summary?: string;
        setupTip?: string;
      };
      const rawImpact = (parsed.impact ?? 'NEUTRAL').toUpperCase();
      const impact: AiNewsSynthesisResult['impact'] =
        rawImpact === 'BULLISH' ||
        rawImpact === 'BEARISH' ||
        rawImpact === 'VOLATILE' ||
        rawImpact === 'NEUTRAL'
          ? rawImpact
          : 'NEUTRAL';
      return {
        impact,
        summary: (parsed.summary ?? '').trim() || cleaned.slice(0, 220),
        setupTip:
          (parsed.setupTip ?? '').trim() ||
          'Tetap ikuti batas risiko maksimal 0.5%–1% dan gunakan Limit Order di zona POI.',
      };
    } catch {
      // Fall through to clean text summary
    }
  }

  return {
    impact: 'NEUTRAL',
    summary: cleaned.slice(0, 220),
    setupTip: 'Tetap utamakan proteksi SL Anti-Wick dan sesuaikan risiko sesuai kondisi news.',
  };
}

/**
 * Fetches the live chat-capable model catalog from ElectronHub (`GET /v1/models`).
 * Cached for 15 minutes in memory; falls back gracefully to curated presets on network failure.
 */
export async function fetchElectronHubModels(forceRefresh = false): Promise<string[]> {
  const now = Date.now();
  if (!forceRefresh && cachedModels && now - cachedModels.fetchedAt < MODELS_CACHE_TTL_MS) {
    return cachedModels.models;
  }

  const fallbackList = Array.from(
    new Set([
      ...ELECTRONHUB_DEFAULT_MODELS,
      ...ELECTRONHUB_QUICK_MODELS.map((m) => m.id).filter(Boolean),
    ]),
  );

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(`${ELECTRONHUB_API_BASE}/models`, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) return fallbackList;

    const json = (await res.json()) as { data?: Array<{ id?: string }> };
    const rawIds = (json.data ?? [])
      .map((item) => (typeof item.id === 'string' ? item.id.trim() : ''))
      .filter((id) => Boolean(id) && !NON_CHAT_MODEL_RE.test(id));

    if (rawIds.length === 0) return fallbackList;

    const prioritySet = new Set(fallbackList);
    const prioritized = [
      ...fallbackList.filter((id) => rawIds.includes(id)),
      ...rawIds.filter((id) => !prioritySet.has(id)).sort((a, b) => a.localeCompare(b)),
    ];

    cachedModels = { fetchedAt: now, models: prioritized };
    return prioritized;
  } catch {
    return fallbackList;
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export async function callAiProviderText(
  config: AiNewsConfig,
  prompt: string,
  timeoutMs = 24_000,
  maxTokens = 1600,
): Promise<{ ok: true; text: string; providerLabel: string } | { ok: false; error: string }> {
  const apiKey = (config.apiKey ?? '').trim();
  if (!apiKey) {
    return {
      ok: false,
      error: 'API Key ElectronHub belum diisi di Settings → AI Co-Pilot.',
    };
  }
  if (apiKey.startsWith('AQ.') || apiKey.startsWith('AIza')) {
    return {
      ok: false,
      error: 'Kunci "AQ." / "AIza" adalah API Key Google Gemini lama — silakan ganti dengan API Key ElectronHub (ek-...).',
    };
  }
  if (apiKey.startsWith('gsk_')) {
    return {
      ok: false,
      error: 'Kunci "gsk_" adalah API Key Groq lama — silakan ganti dengan API Key ElectronHub (ek-...).',
    };
  }

  const customModel = config.model?.trim() ?? '';
  const modelsToTry: string[] = customModel
    ? [customModel, ...ELECTRONHUB_DEFAULT_MODELS.filter((m) => m !== customModel)]
    : [...ELECTRONHUB_DEFAULT_MODELS];

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

  try {
    let lastErr = 'Gagal menghubungi ElectronHub API.';
    for (const model of modelsToTry) {
      const isReasoning = REASONING_NO_TEMP_RE.test(model);
      const bodyPayload: Record<string, unknown> = {
        model,
        max_tokens: Math.max(maxTokens, isReasoning ? 2600 : 1800),
        messages: [
          {
            role: 'system',
            content:
              'Kamu analis risiko kripto Bahasa Indonesia yang singkat, objektif, dan memprioritaskan keselamatan modal (Defense First). Balas HANYA dalam JSON valid Bahasa Indonesia tanpa markdown.',
          },
          { role: 'user', content: prompt },
        ],
      };
      if (!isReasoning) {
        bodyPayload.temperature = 0.25;
      }

      const res = await fetch(`${ELECTRONHUB_API_BASE}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(bodyPayload),
        signal: controller.signal,
      });

      if (!res.ok) {
        let detail = '';
        try {
          const errJson = (await res.json()) as {
            error?: { message?: string };
            message?: string;
          };
          const msg = errJson.error?.message || errJson.message;
          if (msg) detail = ` (${msg.slice(0, 140)})`;
        } catch {
          // ignore non-json error body
        }
        lastErr = `ElectronHub HTTP ${res.status}${detail || ' — periksa API Key (ek-...) atau kuota ElectronHub.'}`;

        // Immediately return on auth errors (401/403) since switching models won't fix an invalid key
        if (res.status === 401 || res.status === 403) {
          return { ok: false, error: lastErr };
        }

        const shouldFallback = res.status === 400 || res.status === 404 || res.status === 429 || res.status >= 500;
        if (shouldFallback && modelsToTry.length > 1) {
          continue;
        }
        return { ok: false, error: lastErr };
      }

      const routedModel = res.headers.get('X-EH-Routed-Model')?.trim() || '';
      const data = (await res.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string | null; reasoning_content?: string | null } }>;
      };
      const text = extractChatCompletionText(data.choices?.[0]);
      if (!text) {
        lastErr = `Respons model ${model} kosong — mencoba fallback berikutnya.`;
        continue;
      }

      const activeModelLabel = routedModel || data.model?.trim() || model;
      return {
        ok: true,
        text,
        providerLabel: `ElectronHub (${activeModelLabel})`,
      };
    }

    return { ok: false, error: lastErr };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? 'Request ElectronHub timeout — silakan coba lagi.'
        : 'Gagal menghubungi ElectronHub API (cek koneksi / API Key ek-...).';
    return { ok: false, error: msg };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export async function testAiNewsConnection(
  config: AiNewsConfig,
): Promise<{ ok: boolean; message: string }> {
  const res = await callAiProviderText(
    config,
    'Balas singkat dalam JSON: {"impact":"NEUTRAL","summary":"Koneksi AI ElectronHub CryptoPulse aktif.","setupTip":"Siap menganalisa pasar & berita kripto."}',
    15_000,
    400,
  );
  if (!res.ok) return { ok: false, message: res.error };
  return { ok: true, message: `Terhubung ke ${res.providerLabel}!` };
}

export async function synthesizeCoinNewsWithAi(input: {
  config: AiNewsConfig;
  symbol: string;
  baseAsset: string;
  direction: TradeDirection;
  newsCondition: CoinNewsCondition;
  forceRefresh?: boolean;
}): Promise<{ ok: true; result: AiNewsSynthesisResult } | { ok: false; error: string }> {
  const { config, symbol, baseAsset, direction, newsCondition, forceRefresh = false } = input;
  if (!config.enabled || !config.apiKey.trim()) {
    return { ok: false, error: 'AI Co-Pilot belum diaktifkan di Settings → AI Co-Pilot.' };
  }

  const modelKey = config.model?.trim() || 'default';
  const cacheKey = `electronhub:${modelKey}:${symbol}:${direction}:${newsCondition.regime}:${newsCondition.triggerHeadlines.map((h) => h.id).join('|')}`;
  const cached = synthesisCache.get(cacheKey);
  if (!forceRefresh && cached && Date.now() - cached.generatedAt < 300_000) {
    return { ok: true, result: cached };
  }

  const headlinesList =
    newsCondition.triggerHeadlines.length > 0
      ? newsCondition.triggerHeadlines
          .map((h, i) => `${i + 1}. [${h.scope}/${h.sentiment}/${h.ageLabel}] ${h.title} (${h.source})`)
          .join('\n')
      : 'Tidak ada headline spesifik dalam 24–36 jam terakhir.';

  const prompt = [
    `Analisa dampak berita kripto untuk koin ${baseAsset} (${symbol}) dengan rencana arah teknikal ${direction}.`,
    `Status engine lokal: ${newsCondition.badgeLabel} (${newsCondition.regime}).`,
    `Headline & Event terkini:`,
    headlinesList,
    ``,
    `Balas HANYA JSON valid tanpa markdown dengan format persis:`,
    `{"impact":"BULLISH|BEARISH|VOLATILE|NEUTRAL","summary":"1-2 kalimat Bahasa Indonesia gampang dipahami tentang dampak berita ke ${baseAsset}","setupTip":"1 kalimat saran eksekusi aman (Defense First: risk/SL/limit/skip)"}`,
  ].join('\n');

  const res = await callAiProviderText(config, prompt);
  if (!res.ok) return res;

  const parsed = parseAiJsonBlock(res.text);
  const result: AiNewsSynthesisResult = {
    ...parsed,
    providerLabel: res.providerLabel,
    generatedAt: Date.now(),
  };
  synthesisCache.set(cacheKey, result);
  return { ok: true, result };
}
