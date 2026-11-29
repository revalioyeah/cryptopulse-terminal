import type { TelegramConfig } from '../../types';

export interface TelegramSendResult {
  ok: boolean;
  message: string;
}

export interface TelegramDetectChatResult {
  ok: boolean;
  chatId?: string;
  chatLabel?: string;
  message: string;
}

interface TelegramChatInfo {
  id: number;
  type?: string;
  username?: string;
  first_name?: string;
  title?: string;
}

interface TelegramUpdateItem {
  message?: { chat?: TelegramChatInfo };
  channel_post?: { chat?: TelegramChatInfo };
  my_chat_member?: { chat?: TelegramChatInfo };
}

const RECENT_TG_DEDUPE_MS = 15 * 60 * 1000; // 15 minutes exact-message anti-spam shield
const TG_DEDUPE_STORAGE_KEY = 'cryptopulse-tg-recent-hashes-v1';
const recentMemoryHashes = new Map<string, number>();

function hashMessageKey(chatId: string, htmlText: string): string {
  const normalized = `${chatId}:${htmlText.replace(/\s+/g, ' ').trim()}`;
  let h = 2166136261;
  for (let i = 0; i < normalized.length; i += 1) {
    h ^= normalized.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function isRecentlySentHash(hashKey: string, nowMs: number): boolean {
  const memTs = recentMemoryHashes.get(hashKey);
  if (memTs && nowMs - memTs < RECENT_TG_DEDUPE_MS) return true;

  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(TG_DEDUPE_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, number>;
        const lsTs = parsed[hashKey];
        if (typeof lsTs === 'number' && nowMs - lsTs < RECENT_TG_DEDUPE_MS) {
          recentMemoryHashes.set(hashKey, lsTs);
          return true;
        }
      }
    }
  } catch {
    // Ignore storage quota/SSR
  }
  return false;
}

function recordSentHash(hashKey: string, nowMs: number): void {
  recentMemoryHashes.set(hashKey, nowMs);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(TG_DEDUPE_STORAGE_KEY);
      const parsed = raw ? (JSON.parse(raw) as Record<string, number>) : {};
      const cleaned: Record<string, number> = { [hashKey]: nowMs };
      for (const [k, ts] of Object.entries(parsed)) {
        if (typeof ts === 'number' && nowMs - ts < RECENT_TG_DEDUPE_MS) {
          cleaned[k] = ts;
        }
      }
      window.localStorage.setItem(TG_DEDUPE_STORAGE_KEY, JSON.stringify(cleaned));
    }
  } catch {
    // Ignore storage quota/SSR
  }
}

export async function sendTelegramHtmlMessage(
  config: Pick<TelegramConfig, 'botToken' | 'chatId'>,
  htmlText: string,
  options?: { bypassDedupe?: boolean },
): Promise<TelegramSendResult> {
  const token = config.botToken.trim();
  const chatId = config.chatId.trim();

  if (!token || !chatId) {
    return {
      ok: false,
      message: 'Bot Token atau Chat ID Telegram belum diisi di Settings.',
    };
  }

  const botNumericId = token.split(':')[0]?.trim();
  if (/^@.+bot$/i.test(chatId) || (botNumericId && chatId === botNumericId)) {
    return {
      ok: false,
      message:
        'Chat ID tidak boleh berupa ID/username bot sendiri. Isi Chat ID angka akun pribadi Anda (ambil via @userinfobot atau klik "Deteksi Chat ID").',
    };
  }

  const nowMs = Date.now();
  const msgHash = hashMessageKey(chatId, htmlText);
  if (!options?.bypassDedupe && isRecentlySentHash(msgHash, nowMs)) {
    return {
      ok: true,
      message: 'Pesan identik sudah terkirim baru-baru ini (anti-spam aktif).',
    };
  }

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 8000);

  try {
    const url = `https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        chat_id: chatId,
        text: htmlText,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    });

    const data = (await res.json()) as { ok?: boolean; description?: string };
    if (!res.ok || !data.ok) {
      return {
        ok: false,
        message: data.description || `Telegram API error (HTTP ${res.status})`,
      };
    }

    recordSentHash(msgHash, nowMs);
    return { ok: true, message: 'Pesan berhasil dikirim ke Telegram.' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal menghubungi Telegram API';
    return { ok: false, message: msg };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export async function detectTelegramChatId(botToken: string): Promise<TelegramDetectChatResult> {
  const token = botToken.trim();
  if (!token) {
    return { ok: false, message: 'Isi Telegram Bot Token dari @BotFather terlebih dahulu.' };
  }

  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), 8000);

  try {
    const url = `https://api.telegram.org/bot${encodeURIComponent(token)}/getUpdates?limit=20`;
    const res = await fetch(url, { signal: controller.signal });
    const data = (await res.json()) as {
      ok?: boolean;
      description?: string;
      result?: TelegramUpdateItem[];
    };

    if (!res.ok || !data.ok) {
      return {
        ok: false,
        message: data.description || `Gagal membaca getUpdates (HTTP ${res.status})`,
      };
    }

    const updates = data.result ?? [];
    for (let i = updates.length - 1; i >= 0; i--) {
      const chat =
        updates[i].message?.chat ??
        updates[i].channel_post?.chat ??
        updates[i].my_chat_member?.chat;
      if (chat && typeof chat.id === 'number') {
        const label =
          chat.title ||
          (chat.username ? `@${chat.username}` : chat.first_name) ||
          chat.type ||
          'Telegram Chat';
        return {
          ok: true,
          chatId: String(chat.id),
          chatLabel: label,
          message: `Chat ID ditemukan: ${chat.id} (${label})`,
        };
      }
    }

    return {
      ok: false,
      message:
        'Belum ada pesan masuk ke bot. Buka bot Anda di Telegram, klik START (atau kirim pesan "halo"), lalu klik Deteksi lagi.',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Gagal menghubungi Telegram API';
    return { ok: false, message: msg };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export async function testTelegramConnection(
  config: Pick<TelegramConfig, 'botToken' | 'chatId'>,
): Promise<TelegramSendResult> {
  const html = [
    '<b>⚡ CryptoPulse Terminal — Test Koneksi Berhasil</b>',
    `Status: <code>ONLINE &amp; READY</code> · ${new Date().toLocaleString('id-ID')}`,
    'Notifikasi ringkas & anti-spam siap dikirim.',
  ].join('\n');
  return sendTelegramHtmlMessage(config, html, { bypassDedupe: true });
}
