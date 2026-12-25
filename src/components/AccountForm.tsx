import { motion, useReducedMotionConfig } from 'motion/react';
import { useEffect, useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import { CircleX, LoaderCircle } from 'lucide-react';
import { wakeServer } from '../lib/api';
import { play } from '../lib/sound';
import { useCourierStore } from '../state/courier-store';
import { Button } from './ui';

/** A server that is awake answers well within this. */
const SLOW_MS = 4000;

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
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [busy]);
  return (
    <>
      <Button type="submit" kind="primary" disabled={busy} className="w-full">
        {busy && <LoaderCircle size={16} className="animate-spin" />}
        {children}
      </Button>
      {slow && (
        <p role="status" className="text-center text-[13px] text-ink-2">
          Still trying. The server may be waking up, which can take a minute.
        </p>
      )}
    </>
  );
}

/** Signing in, creating an account, and confirming the email address. */
export function AccountForm({
  first = 'signin',
  onUsername,
}: {
  first?: Step;
  /** Hears the username as it is typed. */
  onUsername?: (username: string) => void;
}) {
  const store = useCourierStore();
  const reduceMotion = useReducedMotionConfig();
  const [step, setStep] = useState<Step>(first);
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [info, setInfo] = useState<string | null>(null);
  // Counts refusals, so the same message shakes again the second time.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => void wakeServer(), []);

  const refuse = () => {
    setAttempt((count) => count + 1);
    play('failure');
  };

  const signIn = async () => {
    const ok = await store.signIn(email, password);
    if (ok) play('success');
    else refuse();
    return ok;
  };

  const submitSignIn = async (event: FormEvent) => {
    event.preventDefault();
    setInfo(null);
    await signIn();
  };

  const submitSignUp = async (event: FormEvent) => {
    event.preventDefault();
    setInfo(null);
    const result = await store.signUp(email, username, password);
    if (!result.ok) {
      refuse();
      return;
    }
    if (result.verificationSent) {
      // Local dev surfaces the token so it can be pasted straight back in.
      if (result.devToken) setCode(result.devToken);
      setInfo(`We sent a verification code to ${email}.`);
      setStep('verify');
      return;
    }
    // DEV_SKIP_EMAIL_VERIFY mode: account is verified — sign in right away.
    await signIn();
  };

  const submitVerify = async (event: FormEvent) => {
    event.preventDefault();
    setInfo(null);
    const verified = await store.verifyEmail(email, code);
    if (!verified) {
      refuse();
      return;
    }
    // Verification never mints a token — complete the flow with a login.
    const signedIn = await signIn();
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
    <>
      <h2 className="display text-center text-[26px]">{heading}</h2>

      {info && <p className="mt-3 text-ink-2">{info}</p>}
      {store.authError && (
        <motion.p
          key={attempt}
          role="alert"
          className="mt-3 flex items-start gap-2 font-medium text-red"
          initial={reduceMotion ? false : { x: 0 }}
          animate={reduceMotion ? undefined : { x: [0, -9, 8, -6, 4, 0] }}
          transition={{ duration: 0.42 }}
        >
          <CircleX size={18} className="mt-px shrink-0" aria-hidden="true" />
          {store.authError}
        </motion.p>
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
            onChange={(event) => {
              setUsername(event.target.value);
              onUsername?.(event.target.value);
            }}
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
    </>
  );
}
