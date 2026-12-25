import { motion, useReducedMotionConfig } from 'motion/react';
import { AccountForm } from '../AccountForm';
import { CourierLogo } from '../CourierMark';
import { Sky } from '../Sky';

/** All there is to see until someone signs in. */
export function SignInScreen() {
  const reduceMotion = useReducedMotionConfig();
  return (
    <div className="relative flex min-h-full items-center justify-center overflow-hidden p-6">
      <Sky />
      <motion.section
        aria-label="Account"
        className="relative w-full max-w-sm rounded-[20px] bg-sheet p-6 shadow-[var(--shadow-2)] sm:p-7"
        initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 26, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 320, damping: 26 }}
      >
        <CourierLogo />
        <div className="h-5" />
        <AccountForm />
      </motion.section>
    </div>
  );
}
