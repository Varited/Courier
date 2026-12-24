import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useCourierStore } from '../state/courier-store';

type Step = 'signin' | 'signup' | 'verify';

const inputClass =
  'w-full rounded-2xl border border-[var(--line)] bg-transparent px-3 py-2 text-sm outline-none focus:border-[var(--brass)]';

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

  const close = () => store.setShowAuth(false);

  const submitSignIn = async (event: React.FormEvent) => {
    event.preventDefault();
    setInfo(null);
    await store.signIn(email, password);
  };

  const submitSignUp = async (event: React.FormEvent) => {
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

  const submitVerify = async (event: React.FormEvent) => {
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Account"
      onClick={close}
      onKeyDown={(event) => {
        if (event.key === 'Escape') close();
      }}
    >
      <div
        className="w-full max-w-md rounded-3xl border border-[var(--line)] bg-[var(--bg)] p-6 shadow-[0_40px_120px_rgba(0,0,0,0.5)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-[0.22em] text-[var(--text-muted)]">Courier account</p>
            <h2 className="mt-1 text-xl font-semibold">{heading}</h2>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={close}
            className="rounded-full border border-[var(--line)] px-3 py-1 text-xs text-[var(--text-muted)] hover:text-[var(--text)]"
          >
            Close
          </button>
        </div>

        {info && (
          <p className="mt-3 rounded-2xl border border-[var(--line)] px-3 py-2 text-xs text-[var(--text-muted)]">
            {info}
          </p>
        )}
        {store.authError && (
          <p role="alert" className="mt-3 rounded-2xl border border-red-400/40 px-3 py-2 text-xs text-red-300">
            {store.authError}
          </p>
        )}

        {step === 'signin' && (
          <form className="mt-4 space-y-3" onSubmit={submitSignIn}>
            <label className="block text-sm">
              Email
              <input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className={`mt-1 ${inputClass}`}
              />
            </label>
            <label className="block text-sm">
              Password
              <input
                type="password"
                autoComplete="current-password"
                required
                minLength={8}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className={`mt-1 ${inputClass}`}
              />
            </label>
            <button
              type="submit"
              disabled={store.authBusy}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-[var(--brass)] px-4 py-2.5 text-sm font-semibold text-[#1b140c] disabled:opacity-60"
            >
              {store.authBusy && <Loader2 size={14} className="animate-spin" />}
              Sign in
            </button>
            <button
              type="button"
              className="w-full rounded-full border border-[var(--line)] px-4 py-2.5 text-sm text-[var(--text-muted)] hover:text-[var(--text)]"
              onClick={() => {
                setStep('signup');
                setInfo(null);
              }}
            >
              Create an account
            </button>
          </form>
        )}

        {step === 'signup' && (
          <form className="mt-4 space-y-3" onSubmit={submitSignUp}>
            <label className="block text-sm">
              Email
              <input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className={`mt-1 ${inputClass}`}
              />
            </label>
            <label className="block text-sm">
              Username
              <input
                type="text"
                autoComplete="username"
                required
                minLength={3}
                maxLength={32}
                pattern="[a-z0-9_]+"
                title="Lowercase letters, digits, and underscores"
                value={username}
                onChange={(event) => setUsername(event.target.value)}
                className={`mt-1 ${inputClass}`}
              />
            </label>
            <label className="block text-sm">
              Password
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className={`mt-1 ${inputClass}`}
              />
            </label>
            <button
              type="submit"
              disabled={store.authBusy}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-[var(--brass)] px-4 py-2.5 text-sm font-semibold text-[#1b140c] disabled:opacity-60"
            >
              {store.authBusy && <Loader2 size={14} className="animate-spin" />}
              Create account
            </button>
            <button
              type="button"
              className="w-full rounded-full border border-[var(--line)] px-4 py-2.5 text-sm text-[var(--text-muted)] hover:text-[var(--text)]"
              onClick={() => {
                setStep('signin');
                setInfo(null);
              }}
            >
              Sign in instead
            </button>
          </form>
        )}

        {step === 'verify' && (
          <form className="mt-4 space-y-3" onSubmit={submitVerify}>
            <label className="block text-sm">
              Email
              <input
                type="email"
                readOnly
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                className={`mt-1 ${inputClass} opacity-70`}
              />
            </label>
            <label className="block text-sm">
              Verification code
              <input
                type="text"
                required
                value={code}
                onChange={(event) => setCode(event.target.value)}
                className={`mt-1 ${inputClass}`}
              />
            </label>
            <button
              type="submit"
              disabled={store.authBusy}
              className="flex w-full items-center justify-center gap-2 rounded-full bg-[var(--brass)] px-4 py-2.5 text-sm font-semibold text-[#1b140c] disabled:opacity-60"
            >
              {store.authBusy && <Loader2 size={14} className="animate-spin" />}
              Verify email
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
