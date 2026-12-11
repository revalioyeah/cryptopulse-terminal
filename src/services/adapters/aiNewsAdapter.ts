import type { AiNewsConfig, TradeDirection } from '../../types';
import type { CoinNewsCondition } from '../newsIntelligence';

export interface AiNewsSynthesisResult {
  impact: 'BULLISH' | 'BEARISH' | 'VOLATILE' | 'NEUTRAL';
  summary: string;
  setupTip: string;
  providerLabel: string;
  generatedAt: number;
}

const DEFAULT_GEMINI_MODELS = ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
const DEFAULT_DEEPSEEK_MODELS = ['deepseek-chat', 'deepseek-reasoner'];
const DEFAULT_YETA_MODELS = ['deepseek-v4.1-flash', 'deepseek-v4.1-flash-uncensored'];
const DEFAULT_GROQ_MODELS = ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'];

const synthesisCache = new Map<string, AiNewsSynthesisResult>();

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

export async function callAiProviderText(
  config: AiNewsConfig,
  prompt: string,
  timeoutMs = 16_000,
  maxTokens = 480,
): Promise<{ ok: true; text: string; providerLabel: string } | { ok: false; error: string }> {
  const apiKey = (config.apiKey || config.apiKeys?.[config.provider] || '').trim();
  if (!apiKey) {
    return { ok: false, error: 'API Key belum diisi di Settings → AI Co-Pilot.' };
  }
  if (config.provider === 'GEMINI' && apiKey.startsWith('gsk_')) {
    return {
      ok: false,
      error: 'Kunci berawalan "gsk_" adalah API Key Groq — silakan pilih provider Groq.',
    };
  }
  if (config.provider === 'GEMINI' && apiKey.startsWith('sk-')) {
    return {
      ok: false,
      error: 'Kunci berawalan "sk-" adalah API Key DeepSeek — silakan pilih provider DeepSeek.',
    };
  }
  if (config.provider === 'DEEPSEEK' && (apiKey.startsWith('AQ.') || apiKey.startsWith('AIza'))) {
    return {
      ok: false,
      error: 'Kunci berawalan "AQ." / "AIza" adalah API Key Gemini — silakan pilih provider Gemini 4.',
    };
  }
  if (config.provider === 'DEEPSEEK' && apiKey.startsWith('gsk_')) {
    return {
      ok: false,
      error: 'Kunci berawalan "gsk_" adalah API Key Groq — silakan pilih provider Groq.',
    };
  }
  if (config.provider === 'GROQ' && (apiKey.startsWith('AQ.') || apiKey.startsWith('AIza'))) {
    return {
      ok: false,
      error: 'Kunci berawalan "AQ." / "AIza" adalah API Key Gemini — silakan pilih provider Gemini 4.',
    };
  }
  if (config.provider === 'GROQ' && apiKey.startsWith('sk-')) {
    return {
      ok: false,
      error: 'Kunci berawalan "sk-" adalah API Key DeepSeek — silakan pilih provider DeepSeek.',
    };
  }
  if (config.provider === 'YETA' && (apiKey.startsWith('AQ.') || apiKey.startsWith('AIza'))) {
    return {
      ok: false,
      error: 'Kunci berawalan "AQ." / "AIza" adalah API Key Gemini — silakan pilih provider Gemini 4.',
    };
  }
  if (config.provider === 'YETA' && apiKey.startsWith('gsk_')) {
    return {
      ok: false,
      error: 'Kunci berawalan "gsk_" adalah API Key Groq — silakan pilih provider Groq.',
    };
  }

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (config.provider === 'GEMINI') {
      const customModel = config.model?.trim();
      const modelsToTry = customModel ? [customModel] : DEFAULT_GEMINI_MODELS;

      let lastErr = 'Gagal menghubungi Gemini API.';
      for (const model of modelsToTry) {
        const res = await fetch('https://generativelanguage.googleapis.com/v1/interactions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            model,
            input: prompt,
            store: false,
          }),
          signal: controller.signal,
        });

        if (!res.ok) {
          let detail = '';
          try {
            const errJson = (await res.json()) as
              | { error?: { message?: string } }
              | Array<{ error?: { message?: string } }>;
            const msg = Array.isArray(errJson)
              ? errJson[0]?.error?.message
              : errJson.error?.message;
            if (msg) detail = ` (${msg.slice(0, 140)})`;
          } catch {
            // ignore non-json error body
          }
          lastErr = `Gemini API HTTP ${res.status}${detail || ' — periksa API Key atau kuota.'}`;
          const shouldFallback = res.status === 404 || res.status === 429 || res.status >= 500;
          if (shouldFallback && modelsToTry.length > 1) {
            continue;
          }
          return { ok: false, error: lastErr };
        }

        const data = (await res.json()) as {
          steps?: Array<{
            type?: string;
            content?: Array<{ type?: string; text?: string }>;
          }>;
          outputs?: Array<{ type?: string; text?: string }>;
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };

        const stepTexts = (data.steps ?? [])
          .filter((s) => s.type === 'model_output')
          .flatMap((s) =>
            (s.content ?? []).filter((c) => c.type === 'text' && c.text).map((c) => c.text!),
          );
        const legacyOutputs = (data.outputs ?? [])
          .filter((o) => o.type === 'text' && o.text)
          .map((o) => o.text!);
        const text =
          stepTexts.join('\n').trim() ||
          legacyOutputs.join('\n').trim() ||
          data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ||
          '';
        if (!text) return { ok: false, error: 'Respons Gemini kosong.' };
        return { ok: true, text, providerLabel: `Gemini (${model})` };
      }

      return { ok: false, error: lastErr };
    }

    // DEEPSEEK (OpenAI-compatible endpoint, CORS enabled: deepseek-chat V3 / deepseek-reasoner R1)
    if (config.provider === 'DEEPSEEK') {
      const customDsModel = config.model?.trim();
      const dsModelsToTry = customDsModel ? [customDsModel] : DEFAULT_DEEPSEEK_MODELS;

      let lastDsErr = 'Gagal menghubungi DeepSeek API.';
      for (const model of dsModelsToTry) {
        const isReasoner = model.includes('reasoner');
        const bodyPayload: Record<string, unknown> = {
          model,
          max_tokens: Math.max(maxTokens, isReasoner ? 2400 : 1200),
          messages: [
            {
              role: 'system',
              content:
                'Kamu analis risiko kripto Bahasa Indonesia yang singkat, objektif, dan memprioritaskan keselamatan modal (Defense First). Balas HANYA dalam JSON valid.',
            },
            { role: 'user', content: prompt },
          ],
        };
        if (!isReasoner) {
          bodyPayload.temperature = 0.25;
          bodyPayload.response_format = { type: 'json_object' };
        }

        const res = await fetch('https://api.deepseek.com/chat/completions', {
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
            const errJson = (await res.json()) as { error?: { message?: string } };
            if (errJson.error?.message) {
              detail = ` (${errJson.error.message.slice(0, 140)})`;
            }
          } catch {
            // ignore non-json error body
          }
          lastDsErr = `DeepSeek API HTTP ${res.status}${detail || ' — periksa API Key atau saldo DeepSeek.'}`;
          const shouldFallback = res.status === 404 || res.status === 429 || res.status >= 500;
          if (shouldFallback && dsModelsToTry.length > 1) {
            continue;
          }
          return { ok: false, error: lastDsErr };
        }

        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string | null; reasoning_content?: string | null } }>;
        };
        const text = extractChatCompletionText(data.choices?.[0]);
        if (!text) return { ok: false, error: 'Model belum menyelesaikan JSON (coba klik Perbarui).' };
        return { ok: true, text, providerLabel: `DeepSeek (${model})` };
      }

      return { ok: false, error: lastDsErr };
    }

    // YETA (OpenAI-compatible endpoint, full wildcard CORS: deepseek-v4.1-flash / deepseek-v4.1-flash-uncensored)
    if (config.provider === 'YETA') {
      const customYetaModel = config.model?.trim();
      const yetaModelsToTry = customYetaModel ? [customYetaModel] : DEFAULT_YETA_MODELS;

      let lastYetaErr = 'Gagal menghubungi Yeta AI API.';
      for (const model of yetaModelsToTry) {
        const res = await fetch('https://platform.yeta.ai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            temperature: 0.25,
            max_tokens: Math.max(maxTokens, 2400),
            messages: [
              {
                role: 'system',
                content:
                  'Kamu analis risiko kripto Bahasa Indonesia yang singkat, objektif, dan memprioritaskan keselamatan modal (Defense First). Berpikir singkat (<80 kata) lalu balas HANYA dalam JSON valid Bahasa Indonesia.',
              },
              { role: 'user', content: prompt },
            ],
          }),
          signal: controller.signal,
        });

        if (!res.ok) {
          let detail = '';
          try {
            const errJson = (await res.json()) as { error?: { message?: string }; message?: string };
            const msg = errJson.error?.message || errJson.message;
            if (msg) detail = ` (${msg.slice(0, 140)})`;
          } catch {
            // ignore non-json error body
          }
          lastYetaErr = `Yeta API HTTP ${res.status}${detail || ' — periksa Inference Key atau model Yeta.'}`;
          const shouldFallback = res.status === 404 || res.status === 429 || res.status >= 500;
          if (shouldFallback && yetaModelsToTry.length > 1) {
            continue;
          }
          return { ok: false, error: lastYetaErr };
        }

        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string | null; reasoning_content?: string | null } }>;
        };
        const text = extractChatCompletionText(data.choices?.[0]);
        if (!text) {
          return {
            ok: false,
            error: 'Model Yeta kehabisan token saat reasoning — silakan klik Perbarui.',
          };
        }
        return { ok: true, text, providerLabel: `Yeta (${model})` };
      }

      return { ok: false, error: lastYetaErr };
    }

    // GROQ (OpenAI-compatible endpoint, CORS enabled)
    const customGroqModel = config.model?.trim();
    const groqModelsToTry = customGroqModel ? [customGroqModel] : DEFAULT_GROQ_MODELS;

    let lastGroqErr = 'Gagal menghubungi Groq API.';
    for (const model of groqModelsToTry) {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.25,
          max_tokens: maxTokens,
          messages: [
            {
              role: 'system',
              content:
                'Kamu analis risiko kripto Bahasa Indonesia yang singkat, objektif, dan memprioritaskan keselamatan modal (Defense First). Balas HANYA dalam JSON valid.',
            },
            { role: 'user', content: prompt },
          ],
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        let detail = '';
        try {
          const errJson = (await res.json()) as { error?: { message?: string } };
          if (errJson.error?.message) {
            detail = ` (${errJson.error.message.slice(0, 140)})`;
          }
        } catch {
          // ignore non-json error body
        }
        lastGroqErr = `Groq API HTTP ${res.status}${detail || ' — periksa API Key atau limit.'}`;
        const shouldFallback = res.status === 404 || res.status === 429 || res.status >= 500;
        if (shouldFallback && groqModelsToTry.length > 1) {
          continue;
        }
        return { ok: false, error: lastGroqErr };
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = data.choices?.[0]?.message?.content?.trim() ?? '';
      if (!text) return { ok: false, error: 'Respons Groq kosong.' };
      return { ok: true, text, providerLabel: `Groq (${model})` };
    }

    return { ok: false, error: lastGroqErr };
  } catch (err) {
    const msg = err instanceof Error && err.name === 'AbortError'
      ? 'Request AI timeout (>14 detik).'
      : 'Gagal menghubungi API AI (cek koneksi / CORS / API key).';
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
    'Balas singkat dalam JSON: {"impact":"NEUTRAL","summary":"Koneksi AI News CryptoPulse aktif.","setupTip":"Siap menganalisa berita kripto."}',
    10_000,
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
    return { ok: false, error: 'AI News belum diaktifkan di Settings → AI News.' };
  }

  const cacheKey = `${config.provider}:${symbol}:${direction}:${newsCondition.regime}:${newsCondition.triggerHeadlines.map((h) => h.id).join('|')}`;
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
