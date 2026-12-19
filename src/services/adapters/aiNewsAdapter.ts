import type { AiNewsConfig, TradeDirection } from '../../types';
import type { CoinNewsCondition } from '../newsIntelligence';

export interface AiNewsSynthesisResult {
  impact: 'BULLISH' | 'BEARISH' | 'VOLATILE' | 'NEUTRAL';
  summary: string;
  setupTip: string;
  providerLabel: string;
  generatedAt: number;
}

/**
 * ZephRouter CORS-enabled OpenAI-compatible base URL.
 * NOTE: `/v1/chat/completions` returns `access-control-allow-origin: *` for browser apps;
 * `/chat/completions` without `/v1` does NOT include CORS headers.
 */
export const ZEPHROUTER_API_BASE = 'https://api.zephrouter.com/v1';

/**
 * Default model cascade on ZephRouter.
 * If a model returns 404 or 5xx, falls back once to the secondary catalog model.
 */
export const ZEPHROUTER_DEFAULT_MODELS = [
  'zr/deepseek-v4.1-flash-1214',
  'zr/gemma-4-31b',
] as const;

export const ZEPHROUTER_QUICK_MODELS: ReadonlyArray<{ id: string; label: string; hint: string }> = [
  { id: '', label: 'Default (DeepSeek V4.1 Flash)', hint: 'zr/deepseek-v4.1-flash-1214 → zr/gemma-4-31b' },
  { id: 'zr/deepseek-v4.1-flash-1214', label: 'DeepSeek V4.1 Flash', hint: 'Cepat & hemat saldo' },
  { id: 'zr/deepseek-v4-pro-0813', label: 'DeepSeek V4 Pro', hint: 'Analisa teknikal mendalam' },
  { id: 'zr/gemma-4-31b', label: 'Gemma 4 31B', hint: 'Keluarga Google Gemma 4' },
  { id: 'zr/gpt-5.6-sol', label: 'GPT-5.6 Sol', hint: 'Struktur JSON sangat rapi' },
  { id: 'zr/glm-5.3', label: 'GLM 5.3', hint: 'Cepat & stabil' },
  { id: 'zr/uc-qwen3.6-plus', label: 'Qwen 3.6 Plus', hint: 'Alternatif pool Uncensored' },
];

const NON_CHAT_MODEL_RE =
  /(embed|embedding|whisper|tts|audio|speech|realtime|transcribe|moderation|dall-e|flux|imagen|midjourney|sora|veo|kling|runway|luma|suno|udio|music|video|upscale|inpaint|rerank|ocr|vision-only)/i;

const REASONING_NO_TEMP_RE = /(thinking|reasoner|deepseek-r1|^o[134](-|$)|\/o[134](-|$))/i;

const synthesisCache = new Map<string, AiNewsSynthesisResult>();
let cachedModels: { fetchedAt: number; keyHint: string; models: string[] } | null = null;
const MODELS_CACHE_TTL_MS = 15 * 60_000;
let zephRateLimitUntilMs = 0;

/**
 * Parses retry cooldown seconds from ZephRouter 429 headers/messages.
 */
export function parseRateLimitWaitSeconds(message: string, retryAfterHeader?: string | null): number {
  const fromHeader = retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) : Number.NaN;
  if (Number.isFinite(fromHeader) && fromHeader > 0) {
    return Math.min(fromHeader, 300);
  }
  const match = message.match(/try again in\s+(\d+)\s*s/i);
  if (match) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(parsed, 300);
    }
  }
  return 60;
}

export function resetZephRouterRateLimitGuard(): void {
  zephRateLimitUntilMs = 0;
}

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
 * Fetches the live chat-capable model catalog from ZephRouter (`GET /v1/models`).
 * ZephRouter requires Bearer auth on `/v1/models`; falls back gracefully to curated presets.
 */
export async function fetchZephRouterModels(
  apiKey: string,
  forceRefresh = false,
): Promise<string[]> {
  const fallbackList = Array.from(
    new Set([
      ...ZEPHROUTER_DEFAULT_MODELS,
      ...ZEPHROUTER_QUICK_MODELS.map((m) => m.id).filter(Boolean),
    ]),
  );
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) return fallbackList;

  const keyHint = trimmedKey.slice(-6);
  const now = Date.now();
  if (
    !forceRefresh &&
    cachedModels &&
    cachedModels.keyHint === keyHint &&
    now - cachedModels.fetchedAt < MODELS_CACHE_TTL_MS
  ) {
    return cachedModels.models;
  }

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(`${ZEPHROUTER_API_BASE}/models`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${trimmedKey}`,
      },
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

    cachedModels = { fetchedAt: now, keyHint, models: prioritized };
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
  singleAttempt = false,
): Promise<{ ok: true; text: string; providerLabel: string } | { ok: false; error: string }> {
  const apiKey = (config.apiKey ?? '').trim();
  if (!apiKey) {
    return {
      ok: false,
      error: 'API Key ZephRouter belum diisi di Settings → AI Co-Pilot.',
    };
  }
  if (apiKey.startsWith('ek-')) {
    return {
      ok: false,
      error: 'Kunci "ek-" adalah API Key ElectronHub lama — silakan ganti dengan API Key ZephRouter (sk-zeph-...).',
    };
  }
  if (apiKey.startsWith('AQ.') || apiKey.startsWith('AIza')) {
    return {
      ok: false,
      error: 'Kunci "AQ." / "AIza" adalah API Key Google Gemini lama — silakan ganti dengan API Key ZephRouter (sk-zeph-...).',
    };
  }
  if (apiKey.startsWith('gsk_')) {
    return {
      ok: false,
      error: 'Kunci "gsk_" adalah API Key Groq lama — silakan ganti dengan API Key ZephRouter (sk-zeph-...).',
    };
  }

  // Client-side cooldown guard to prevent hammering ZephRouter during HTTP 429 cooldown
  const nowMs = Date.now();
  if (zephRateLimitUntilMs > nowMs) {
    const waitSec = Math.max(1, Math.ceil((zephRateLimitUntilMs - nowMs) / 1000));
    return {
      ok: false,
      error: `Cooldown rate-limit ZephRouter masih aktif — tunggu ${waitSec} detik lagi sebelum klik ulang.`,
    };
  }

  const customModel = config.model?.trim() ?? '';
  const modelsToTry: string[] = singleAttempt
    ? [customModel || ZEPHROUTER_DEFAULT_MODELS[0]]
    : customModel
      ? [customModel, ZEPHROUTER_DEFAULT_MODELS[0]].filter((m, idx, arr) => arr.indexOf(m) === idx)
      : [...ZEPHROUTER_DEFAULT_MODELS];

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

  try {
    let lastErr = 'Gagal menghubungi ZephRouter API.';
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

      const res = await fetch(`${ZEPHROUTER_API_BASE}/chat/completions`, {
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
        let rawMsg = '';
        try {
          const errJson = (await res.json()) as {
            error?: { message?: string };
            message?: string;
          };
          rawMsg = errJson.error?.message || errJson.message || '';
          if (rawMsg) detail = ` (${rawMsg.slice(0, 140)})`;
        } catch {
          // ignore non-json error body
        }

        // Stop immediately on 429 so we never spam retries during rate limit
        if (res.status === 429) {
          const waitSec = parseRateLimitWaitSeconds(rawMsg, res.headers.get('Retry-After'));
          zephRateLimitUntilMs = Date.now() + waitSec * 1000;
          return {
            ok: false,
            error: `ZephRouter Rate Limit (HTTP 429) — tunggu ${waitSec} detik lagi sebelum klik ulang.`,
          };
        }

        // Stop immediately on auth / balance / pool errors (401/402/403)
        if (res.status === 401 || res.status === 402 || res.status === 403) {
          const hint =
            res.status === 402 || /balance|saldo|pool|credit|insufficient/i.test(rawMsg)
              ? ' Periksa saldo pool ZephRouter Anda (Main / Uncensored / Ultra) atau pilih model sesuai pool aktif.'
              : '';
          return {
            ok: false,
            error: `ZephRouter HTTP ${res.status}${detail || ' — periksa API Key (sk-zeph-...) atau saldo ZephRouter.'}${hint}`,
          };
        }

        lastErr = `ZephRouter HTTP ${res.status}${detail || ' — model sedang tidak tersedia.'}`;
        const shouldFallback = res.status === 404 || res.status >= 500;
        if (shouldFallback && modelsToTry.length > 1) {
          continue;
        }
        return { ok: false, error: lastErr };
      }

      const servedModel = res.headers.get('X-Model')?.trim() || '';
      const costIdr = res.headers.get('X-Cost-Rupiah')?.trim() || '';
      const data = (await res.json()) as {
        model?: string;
        choices?: Array<{ message?: { content?: string | null; reasoning_content?: string | null } }>;
      };
      const text = extractChatCompletionText(data.choices?.[0]);
      if (!text) {
        lastErr = `Respons model ${model} kosong — coba klik ulang atau ganti model lain.`;
        if (modelsToTry.length > 1) continue;
        return { ok: false, error: lastErr };
      }

      const activeModelLabel = servedModel || data.model?.trim() || model;
      const costSuffix = costIdr && costIdr !== '0' ? ` · Rp${costIdr}` : '';
      return {
        ok: true,
        text,
        providerLabel: `ZephRouter (${activeModelLabel}${costSuffix})`,
      };
    }

    return { ok: false, error: lastErr };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? 'Request ZephRouter timeout — silakan coba lagi.'
        : 'Gagal menghubungi ZephRouter API (cek koneksi / API Key sk-zeph-...).';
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
    'Balas singkat dalam JSON: {"impact":"NEUTRAL","summary":"Koneksi AI ZephRouter CryptoPulse aktif.","setupTip":"Siap menganalisa pasar & berita kripto."}',
    15_000,
    400,
    true,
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
  const cacheKey = `zephrouter:${modelKey}:${symbol}:${direction}:${newsCondition.regime}:${newsCondition.triggerHeadlines.map((h) => h.id).join('|')}`;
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
