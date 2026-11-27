import { AlertCircle, Info, X } from 'lucide-react';
import { useAppStore } from './store';

export function Toasts() {
  const toasts = useAppStore((state) => state.toasts);
  const dismiss = useAppStore((state) => state.dismissToast);
  if (toasts.length === 0) return null;
  return (
    <div className="pointer-events-none fixed bottom-5 left-1/2 z-[80] flex -translate-x-1/2 flex-col items-center gap-2">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`pointer-events-auto flex items-center gap-2 rounded-md border px-3 py-1.5 text-[12px] shadow-panel ${
            toast.kind === 'error'
              ? 'border-danger/30 bg-danger-soft text-danger'
              : 'border-line bg-surface text-ink'
          }`}
        >
          {toast.kind === 'error' ? <AlertCircle size={13} /> : <Info size={13} />}
          <span>{toast.message}</span>
          <button
            type="button"
            aria-label="dismiss"
            className="ml-1 text-ink-3 hover:text-ink"
            onClick={() => dismiss(toast.id)}
          >
            <X size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
