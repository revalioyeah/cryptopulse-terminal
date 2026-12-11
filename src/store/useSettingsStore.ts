import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type {
  AiNewsConfig,
  AlertCondition,
  CloudSyncConfig,
  PriceAlert,
  TelegramConfig,
} from '../types';
import { generateId } from '../utils/format';

export interface SettingsPersistedData {
  priceAlerts: PriceAlert[];
  telegramConfig: TelegramConfig;
  cloudSyncConfig?: CloudSyncConfig;
  aiNewsConfig?: AiNewsConfig;
  beginnerMode?: boolean;
  privacyMode?: boolean;
  watchedWallets?: WatchedWallet[];
}

export interface WatchedWalletSnapshot {
  capturedAt: number;
  totalUsd: number;
  /** Total token quantity per baseAsset (across chains) for delta tracking. */
  holdings: Record<string, number>;
}

export interface WatchedWallet {
  address: string;
  label: string;
  addedAt: number;
  baselineSnapshot?: WatchedWalletSnapshot;
}

interface SettingsState extends SettingsPersistedData {
  cloudSyncConfig: CloudSyncConfig;
  aiNewsConfig: AiNewsConfig;
  beginnerMode: boolean;
  privacyMode: boolean;
  watchedWallets: WatchedWallet[];
  demoCleanedV2?: boolean;
  defaultWhalesSeededV1?: boolean;
  addPriceAlert: (input: {
    symbol: string;
    baseAsset: string;
    condition: AlertCondition;
    targetPrice: number;
    note: string;
  }) => PriceAlert;
  togglePriceAlert: (id: string) => void;
  resetPriceAlert: (id: string) => void;
  markAlertTriggered: (id: string, triggeredPrice: number) => void;
  deletePriceAlert: (id: string) => void;
  updateTelegramConfig: (partial: Partial<TelegramConfig>) => void;
  updateCloudSyncConfig: (partial: Partial<CloudSyncConfig>) => void;
  updateAiNewsConfig: (partial: Partial<AiNewsConfig>) => void;
  toggleBeginnerMode: () => void;
  togglePrivacyMode: () => void;
  addWatchedWallet: (address: string, label: string, snapshot?: WatchedWalletSnapshot) => void;
  saveWatchedWalletBaseline: (address: string, snapshot: WatchedWalletSnapshot) => void;
  removeWatchedWallet: (address: string) => void;
  hydrateSettings: (data: Partial<SettingsPersistedData>) => void;
}

const DEFAULT_WATCHED_WALLETS: WatchedWallet[] = [
  {
    address: '0xEf1Ca39Ed10254809E5E37C4c065FECf5f7c60E4',
    label: 'Whale Multi-Chain (ONDO/AVAX/HYPE)',
    addedAt: Date.now(),
  },
];

const DEFAULT_TELEGRAM: TelegramConfig = {
  botToken: (import.meta.env.VITE_TELEGRAM_BOT_TOKEN as string | undefined)?.trim() || '',
  chatId: (import.meta.env.VITE_TELEGRAM_CHAT_ID as string | undefined)?.trim() || '',
  enabled: false,
  autoSendFutures: true,
  autoSendSpot: true,
  autoSendScanner: true,
  autoSendAlerts: true,
};

const DEFAULT_CLOUD_SYNC: CloudSyncConfig = {
  enabled: false,
  githubToken: '',
  gistId: '',
  autoSync: true,
  includeSecrets: true,
};

const DEFAULT_AI_NEWS: AiNewsConfig = {
  enabled: false,
  provider: 'GEMINI',
  apiKey: '',
  apiKeys: {},
  model: '',
};

function mergeAiNewsConfigSafe(
  local: AiNewsConfig | undefined,
  incoming: Partial<AiNewsConfig> | undefined,
): AiNewsConfig {
  const base = { ...DEFAULT_AI_NEWS, ...(local ?? {}) };
  if (!incoming) return base;

  const mergedKeys: Partial<Record<AiNewsConfig['provider'], string>> = {
    ...(base.apiKeys ?? {}),
  };
  if (base.apiKey.trim()) {
    mergedKeys[base.provider] = base.apiKey.trim();
  }
  for (const [prov, val] of Object.entries(incoming.apiKeys ?? {})) {
    const trimmed = typeof val === 'string' ? val.trim() : '';
    if (trimmed) {
      mergedKeys[prov as AiNewsConfig['provider']] = trimmed;
    }
  }

  const nextProvider = incoming.provider ?? base.provider;
  const incomingKey = typeof incoming.apiKey === 'string' ? incoming.apiKey.trim() : '';
  if (incomingKey) {
    mergedKeys[nextProvider] = incomingKey;
  }

  // Never wipe a non-empty local key with an empty incoming key from Cloud Sync / backup
  const resolvedKey =
    incomingKey || mergedKeys[nextProvider] || (nextProvider === base.provider ? base.apiKey : '');

  return {
    ...base,
    ...incoming,
    provider: nextProvider,
    apiKey: resolvedKey,
    apiKeys: mergedKeys,
    enabled: Boolean(incoming.enabled || (base.enabled && Boolean(resolvedKey))),
  };
}

const LEGACY_DEMO_ALERT_IDS = new Set(['alert_seed_btc', 'alert_seed_sol']);

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      priceAlerts: [],
      telegramConfig: DEFAULT_TELEGRAM,
      cloudSyncConfig: DEFAULT_CLOUD_SYNC,
      aiNewsConfig: DEFAULT_AI_NEWS,
      beginnerMode: true,
      privacyMode: false,
      watchedWallets: DEFAULT_WATCHED_WALLETS,
      demoCleanedV2: true,
      defaultWhalesSeededV1: true,

      addPriceAlert: (input) => {
        const alert: PriceAlert = {
          id: generateId('alert'),
          symbol: input.symbol,
          baseAsset: input.baseAsset,
          condition: input.condition,
          targetPrice: input.targetPrice,
          note: input.note.trim(),
          active: true,
          triggered: false,
          createdAt: Date.now(),
        };
        set((state) => ({
          priceAlerts: [alert, ...state.priceAlerts],
        }));
        return alert;
      },

      togglePriceAlert: (id) =>
        set((state) => ({
          priceAlerts: state.priceAlerts.map((a) =>
            a.id === id ? { ...a, active: !a.active } : a,
          ),
        })),

      resetPriceAlert: (id) =>
        set((state) => ({
          priceAlerts: state.priceAlerts.map((a) =>
            a.id === id
              ? { ...a, active: true, triggered: false, triggeredAt: undefined, triggeredPrice: undefined }
              : a,
          ),
        })),

      markAlertTriggered: (id, triggeredPrice) =>
        set((state) => ({
          priceAlerts: state.priceAlerts.map((a) =>
            a.id === id
              ? {
                  ...a,
                  active: false,
                  triggered: true,
                  triggeredAt: Date.now(),
                  triggeredPrice,
                }
              : a,
          ),
        })),

      deletePriceAlert: (id) =>
        set((state) => ({
          priceAlerts: state.priceAlerts.filter((a) => a.id !== id),
        })),

      updateTelegramConfig: (partial) =>
        set((state) => ({
          telegramConfig: { ...state.telegramConfig, ...partial },
        })),

      updateCloudSyncConfig: (partial) =>
        set((state) => ({
          cloudSyncConfig: { ...state.cloudSyncConfig, ...partial },
        })),

      updateAiNewsConfig: (partial) =>
        set((state) => {
          const prev = state.aiNewsConfig;
          const nextProvider = partial.provider ?? prev.provider;
          const nextKeys: Partial<Record<AiNewsConfig['provider'], string>> = {
            ...(prev.apiKeys ?? {}),
          };
          if (prev.apiKey.trim()) {
            nextKeys[prev.provider] = prev.apiKey.trim();
          }

          let nextKey = prev.apiKey;
          if (partial.apiKey !== undefined) {
            nextKey = partial.apiKey;
            nextKeys[nextProvider] = partial.apiKey.trim();
          } else if (partial.provider && partial.provider !== prev.provider) {
            nextKey = nextKeys[nextProvider] ?? '';
          }

          return {
            aiNewsConfig: {
              ...prev,
              ...partial,
              provider: nextProvider,
              apiKey: nextKey,
              apiKeys: nextKeys,
            },
          };
        }),

      toggleBeginnerMode: () =>
        set((state) => ({
          beginnerMode: !state.beginnerMode,
        })),

      togglePrivacyMode: () =>
        set((state) => ({
          privacyMode: !state.privacyMode,
        })),

      addWatchedWallet: (address, label, snapshot) =>
        set((state) => {
          const lower = address.toLowerCase();
          const existing = state.watchedWallets.find((w) => w.address.toLowerCase() === lower);
          const rest = state.watchedWallets.filter((w) => w.address.toLowerCase() !== lower);
          return {
            watchedWallets: [
              {
                address,
                label: label.trim() || existing?.label || `${address.slice(0, 6)}…${address.slice(-4)}`,
                addedAt: existing?.addedAt ?? Date.now(),
                baselineSnapshot: snapshot ?? existing?.baselineSnapshot,
              },
              ...rest,
            ].slice(0, 30),
          };
        }),

      saveWatchedWalletBaseline: (address, snapshot) =>
        set((state) => {
          const lower = address.toLowerCase();
          return {
            watchedWallets: state.watchedWallets.map((w) =>
              w.address.toLowerCase() === lower ? { ...w, baselineSnapshot: snapshot } : w,
            ),
          };
        }),

      removeWatchedWallet: (address) =>
        set((state) => ({
          watchedWallets: state.watchedWallets.filter((w) => w.address.toLowerCase() !== address.toLowerCase()),
        })),

      hydrateSettings: (data) =>
        set((state) => ({
          watchedWallets: Array.isArray(data.watchedWallets) ? data.watchedWallets : state.watchedWallets,
          priceAlerts: Array.isArray(data.priceAlerts)
            ? data.priceAlerts.filter((a) => !LEGACY_DEMO_ALERT_IDS.has(a.id))
            : state.priceAlerts,
          telegramConfig: data.telegramConfig
            ? { ...DEFAULT_TELEGRAM, ...data.telegramConfig }
            : state.telegramConfig,
          cloudSyncConfig: data.cloudSyncConfig
            ? { ...state.cloudSyncConfig, ...data.cloudSyncConfig }
            : state.cloudSyncConfig,
          aiNewsConfig: mergeAiNewsConfigSafe(state.aiNewsConfig, data.aiNewsConfig),
        })),
    }),
    {
      name: 'cryptopulse-settings-v1',
      version: 2,
      migrate: (persistedState) => {
        const persisted = (persistedState ?? {}) as Partial<SettingsState>;
        const rawAlerts = Array.isArray(persisted.priceAlerts) ? persisted.priceAlerts : [];
        return {
          ...persisted,
          priceAlerts: rawAlerts.filter((a) => !LEGACY_DEMO_ALERT_IDS.has(a.id)),
          telegramConfig: {
            ...DEFAULT_TELEGRAM,
            ...(persisted.telegramConfig ?? {}),
          },
          cloudSyncConfig: {
            ...DEFAULT_CLOUD_SYNC,
            ...(persisted.cloudSyncConfig ?? {}),
          },
          aiNewsConfig: {
            ...DEFAULT_AI_NEWS,
            ...(persisted.aiNewsConfig ?? {}),
          },
          demoCleanedV2: true,
        };
      },
      merge: (persistedState, currentState) => {
        const persisted = (persistedState ?? {}) as Partial<SettingsState>;
        const rawAlerts = Array.isArray(persisted.priceAlerts) ? persisted.priceAlerts : [];
        const cleanedAlerts = persisted.demoCleanedV2
          ? rawAlerts
          : rawAlerts.filter((a) => !LEGACY_DEMO_ALERT_IDS.has(a.id));

        const existingWallets = Array.isArray(persisted.watchedWallets)
          ? persisted.watchedWallets
          : [];
        const mergedWallets = persisted.defaultWhalesSeededV1
          ? existingWallets
          : [
              ...existingWallets,
              ...DEFAULT_WATCHED_WALLETS.filter(
                (seed) =>
                  !existingWallets.some(
                    (w) => w.address.toLowerCase() === seed.address.toLowerCase(),
                  ),
              ),
            ];

        return {
          ...currentState,
          ...persisted,
          priceAlerts: cleanedAlerts,
          watchedWallets: mergedWallets,
          telegramConfig: {
            ...DEFAULT_TELEGRAM,
            ...(persisted.telegramConfig ?? {}),
          },
          cloudSyncConfig: {
            ...DEFAULT_CLOUD_SYNC,
            ...(persisted.cloudSyncConfig ?? {}),
          },
          aiNewsConfig: {
            ...DEFAULT_AI_NEWS,
            ...(persisted.aiNewsConfig ?? {}),
          },
          demoCleanedV2: true,
          defaultWhalesSeededV1: true,
        };
      },
    },
  ),
);
