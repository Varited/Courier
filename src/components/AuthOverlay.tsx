import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import { LoaderCircle, X } from 'lucide-react';
import { useCourierStore } from '../state/courier-store';
import { Button } from './ui';

type Step = 'signin' | 'signup' | 'verify';

function Field({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className="block text-[13px] font-medium">
      {label}
      <input
        required
        {...props}
        className="mt-1 h-11 w-full rounded-[10px] bg-raised px-3 text-[15px] font-normal shadow-[inset_0_0_0_1px_var(--line)] read-only:text-ink-2"
      />
    </label>
  );
}

function Submit({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <Button type="submit" kind="primary" disabled={busy} className="w-full">
      {busy && <LoaderCircle size={16} className="animate-spin" />}
      {children}
    </Button>
  );
}

/**
 * Modal for signing in, creating an account, and completing email
 * verification. Lives above the shell; closes on success.
 */
export function AuthOverlay() {
  const store = useCourierStore();
  const [step, setStep] = useState<Step>('signin');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [info, setInfo] = useState<string | null>(null);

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

  const submitSignIn = async (event: FormEvent) => {
    event.preventDefault();
    setInfo(null);
    await store.signIn(email, password);
  };

  const submitSignUp = async (event: FormEvent) => {
    event.preventDefault();
    setInfo(null);
    const result = await store.signUp(email, username, password);
    if (!result.ok) return;
    if (result.verificationSent) {
      // Local dev surfaces the token so it can be pasted straight back in.
      if (result.devToken) setCode(result.devToken);
      setInfo(`We sent a verification code to ${email}.`);
      setStep('verify');
      return;
    }
    // DEV_SKIP_EMAIL_VERIFY mode: account is verified — sign in right away.
    await store.signIn(email, password);
  };

  const submitVerify = async (event: FormEvent) => {
    event.preventDefault();
    setInfo(null);
    const verified = await store.verifyEmail(email, code);
    if (!verified) return;
    // Verification never mints a token — complete the flow with a login.
    const signedIn = await store.signIn(email, password);
    if (!signedIn && !store.authError) {
      setInfo('Verified! Sign in with your credentials.');
      setStep('signin');
    }
  };

  const heading =
    step === 'signin' ? 'Sign in to Courier' : step === 'signup' ? 'Create your account' : 'Verify your email';

  const go = (next: Step) => {
    setStep(next);
    setInfo(null);
  };

  const emailField = (
    <Field
      label="Email"
      type="email"
      autoComplete="email"
      value={email}
      readOnly={step === 'verify'}
      onChange={(event) => setEmail(event.target.value)}
    />
  );

  const passwordField = (
    <Field
      label="Password"
      type="password"
      autoComplete={step === 'signup' ? 'new-password' : 'current-password'}
      minLength={8}
      value={password}
      onChange={(event) => setPassword(event.target.value)}
    />
  );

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
          <div className="flex items-start justify-between gap-4">
            <h2 className="display text-[26px]">{heading}</h2>
            <button
              type="button"
              aria-label="Close"
              onClick={close}
              className="-mr-1.5 -mt-1 rounded-lg p-1.5 text-ink-2 hover:bg-hover hover:text-ink"
            >
              <X size={18} />
            </button>
          </div>

          {info && <p className="mt-3 text-ink-2">{info}</p>}
          {store.authError && (
            <p role="alert" className="mt-3 text-red">
              {store.authError}
            </p>
          )}

          {step === 'signin' && (
            <form className="mt-5 space-y-3.5" onSubmit={submitSignIn}>
              {emailField}
              {passwordField}
              <div className="space-y-2 pt-1.5">
                <Submit busy={store.authBusy}>Sign in</Submit>
                <Button kind="quiet" className="w-full" onClick={() => go('signup')}>
                  Create an account
                </Button>
              </div>
            </form>
          )}

          {step === 'signup' && (
            <form className="mt-5 space-y-3.5" onSubmit={submitSignUp}>
              {emailField}
              <Field
                label="Username"
                type="text"
                autoComplete="username"
                autoCapitalize="none"
                minLength={3}
                maxLength={32}
                pattern="[a-z0-9_]+"
                title="Lowercase letters, digits, and underscores"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
              />
              {passwordField}
              <div className="space-y-2 pt-1.5">
                <Submit busy={store.authBusy}>Create account</Submit>
                <Button kind="quiet" className="w-full" onClick={() => go('signin')}>
                  Sign in instead
                </Button>
              </div>
            </form>
          )}

          {step === 'verify' && (
            <form className="mt-5 space-y-3.5" onSubmit={submitVerify}>
              {emailField}
              <Field
                label="Verification code"
                type="text"
                autoComplete="one-time-code"
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
              <div className="pt-1.5">
                <Submit busy={store.authBusy}>Verify email</Submit>
              </div>
            </form>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
