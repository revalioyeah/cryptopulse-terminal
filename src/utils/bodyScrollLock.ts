let activeLockCount = 0;
let previousOverflow = '';

/**
 * Ref-counted body scroll lock so stacked modals (e.g. Settings -> ConfirmModal)
 * keep background scrolling locked until the final modal closes.
 */
export function lockBodyScroll(): void {
  if (typeof document === 'undefined') return;
  if (activeLockCount === 0) {
    previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  activeLockCount += 1;
}

export function unlockBodyScroll(): void {
  if (typeof document === 'undefined') return;
  activeLockCount = Math.max(0, activeLockCount - 1);
  if (activeLockCount === 0) {
    document.body.style.overflow = previousOverflow;
  }
}
