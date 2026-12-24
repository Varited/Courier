import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { useCourierStore } from '../state/courier-store';
import { AccountForm } from './AccountForm';

/**
 * Modal for signing in, creating an account, and completing email
 * verification. Lives above the shell; closes on success.
 */
export function AuthOverlay() {
  const store = useCourierStore();

  const reduceMotion = useReducedMotion();
  const dialog = useRef<HTMLDivElement>(null);

  const close = () => store.setShowAuth(false);

  // A native dialog would do this, but jsdom and the webviews disagree on it.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector<HTMLInputElement>('input')?.focus();
    return () => previous?.focus?.();
  }, []);

  const keepFocusInside = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') close();
    if (event.key !== 'Tab') return;
    const items = dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input');
    if (!items?.length) return;
    const [first, last] = [items[0], items[items.length - 1]];
    if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  };

  return (
    <motion.div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-[#0a1424]/45 p-4 backdrop-blur-[3px]"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
      onKeyDown={keepFocusInside}
    >
      <motion.div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label="Account"
        className="airmail w-full max-w-[25rem] rounded-[20px] p-2 shadow-[var(--shadow-2)]"
        initial={reduceMotion ? false : { y: 28, rotate: -2.5, scale: 0.96 }}
        animate={{ y: 0, rotate: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 380, damping: 28 }}
      >
        <div className="rounded-[13px] bg-sheet p-6">
          <AccountForm
            action={
              <button
                  type="button"
                  aria-label="Close"
                  onClick={close}
                  className="-mr-1.5 -mt-1 rounded-lg p-1.5 text-ink-2 hover:bg-hover hover:text-ink"
                >
                  <X size={18} />
                </button>
            }
          />
        </div>
      </motion.div>
    </motion.div>
  );
}
