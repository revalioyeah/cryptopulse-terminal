import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import type { ToastItem, ToastVariant } from '../../types';
import { useAppStore } from '../../store/useAppStore';

const VARIANT_STYLES: Record<
  ToastVariant,
  { border: string; iconColor: string; Icon: typeof Info }
> = {
  success: { border: 'border-[#00C087]/50', iconColor: 'text-[#00C087]', Icon: CheckCircle2 },
  error: { border: 'border-[#F6465D]/50', iconColor: 'text-[#F6465D]', Icon: XCircle },
  warning: { border: 'border-[#F0B90B]/50', iconColor: 'text-[#F0B90B]', Icon: AlertTriangle },
  info: { border: 'border-[#2B3139]', iconColor: 'text-[#EAECEF]', Icon: Info },
};

function ToastRow({ toast, onDismiss }: { toast: ToastItem; onDismiss: (id: string) => void }) {
  const { border, iconColor, Icon } = VARIANT_STYLES[toast.variant];

  useEffect(() => {
    const timer = window.setTimeout(() => {
      onDismiss(toast.id);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [toast.id, onDismiss]);

  return (
    <div
      role="status"
      aria-live="polite"
      className={`cp-fade-in pointer-events-auto flex items-start gap-3 rounded-xl border ${border} bg-[#14181E]/95 p-3.5 shadow-2xl backdrop-blur-md`}
    >
      <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${iconColor}`} />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold tracking-tight text-[#EAECEF]">{toast.title}</p>
        {toast.description && (
          <p className="mt-0.5 text-xs leading-relaxed text-[#8B949E]">{toast.description}</p>
        )}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        aria-label="Tutup notifikasi"
        className="flex h-8 w-8 -mr-1 -mt-1 shrink-0 items-center justify-center rounded-lg text-[#8B949E] transition hover:bg-white/[0.06] hover:text-[#EAECEF]"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

export function ToastContainer() {
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);

  if (toasts.length === 0 || typeof document === 'undefined') return null;

  return createPortal(
    <div className="pointer-events-none fixed inset-x-3 top-14 z-[120] mx-auto flex max-w-sm flex-col gap-2 sm:inset-x-auto sm:right-4 lg:right-5 lg:top-5">
      {toasts.map((toast) => (
        <ToastRow key={toast.id} toast={toast} onDismiss={dismissToast} />
      ))}
    </div>,
    document.body,
  );
}
