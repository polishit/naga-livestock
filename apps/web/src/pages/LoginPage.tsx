import { Logo } from '@/components/Logo';
import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, EyeOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { signInSchema } from '@livestock/shared';

interface LoginInput {
  email: string;
  password: string;
}
import { ApiError } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { SIGNED_OUT_NOTE, useAuth } from '@/lib/auth';
import { Button, Input } from '@/components/ui';

/**
 * Sign-in screen. The illustration is laid out at its native aspect ratio and scaled to cover the
 * viewport; on wide screens the card sits exactly where the prototype places it.
 */
function useIsWide() {
  const q = '(min-width: 1024px)';
  const [wide, setWide] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return wide;
}

export default function LoginPage() {
  const wide = useIsWide();
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Why the user landed here (for example signed out after no activity); shown once.
  const [note] = useState(() => {
    try {
      const n = sessionStorage.getItem(SIGNED_OUT_NOTE);
      sessionStorage.removeItem(SIGNED_OUT_NOTE);
      return n;
    } catch {
      return null;
    }
  });
  const form = useForm<LoginInput>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: '', password: '' },
  });
  const e = form.formState.errors;

  if (user)
    return (
      <Navigate
        to={
          user.role === 'OWNER'
            ? // A scanned link (/s/…) or an owner page asked for from the home page still opens.
              /^\/(s|app)\//.test((location.state as { from?: string })?.from ?? '')
              ? (location.state as { from: string }).from
              : '/app'
            : ((location.state as { from?: string })?.from ?? '/')
        }
        replace
      />
    );

  const onSubmit = form.handleSubmit(async (v) => {
    setError(null);
    try {
      await login(v.email, v.password);
      navigate((location.state as { from?: string })?.from ?? '/', { replace: true });
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : navigator.onLine
            ? 'Unable to sign in. Please try again.'
            : 'You are offline. Connect to sign in.',
      );
    }
  });

  return (
    <div className="relative min-h-[100dvh] overflow-hidden bg-background">
      {/* Background scaled like object-fit: cover, keeping the 1634×1014 artwork proportions */}
      <div
        className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
        style={{ width: 'max(100vw, calc(100dvh * 1.6114))', height: 'max(100dvh, calc(100vw / 1.6114))' }}
      >
        <picture>
          <source media="(max-width: 900px)" srcSet="/login-bg-sm.jpg" />
          <img
            src="/login-bg.jpg"
            alt=""
            className="h-full w-full select-none object-cover"
            draggable={false}
          />
        </picture>
        {/* Card anchored to the artwork on large screens */}
        {wide && (
          <div className="absolute" style={{ left: '31.5%', top: '16.1%', width: '33.45%', height: '65.8%' }}>
            <LoginCard {...{ form, onSubmit, e, show, setShow, error, note }} className="h-full w-full" />
          </div>
        )}
      </div>
      {/* Small screens: centred card */}
      {!wide && (
        <div className="relative z-10 flex min-h-[100dvh] items-center justify-center px-4 py-10">
          <LoginCard
            {...{ form, onSubmit, e, show, setShow, error, note }}
            className="w-full max-w-[440px]"
          />
        </div>
      )}
    </div>
  );
}

function LoginCard({
  form,
  onSubmit,
  e,
  show,
  setShow,
  error,
  note,
  className,
}: {
  form: ReturnType<typeof useForm<LoginInput>>;
  onSubmit: () => void;
  e: Record<string, { message?: string } | undefined>;
  show: boolean;
  setShow: (v: boolean) => void;
  error: string | null;
  note: string | null;
  className?: string;
}) {
  const [forgot, setForgot] = useState(false);
  return (
    <div
      className={`flex flex-col justify-center rounded-[20px] border border-white/70 bg-white/55 px-7 py-10 shadow-[0_8px_40px_rgba(15,23,42,0.08)] backdrop-blur-xl sm:px-[15%] ${className}`}
    >
      <Link to="/" aria-label="Back to the home page" className="mx-auto mb-2 block w-fit">
        <Logo small />
      </Link>
      <h1 className="sr-only">Sign In</h1>
      {note && !error && (
        <p
          role="status"
          className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-[14px] text-amber-900"
        >
          {note}
        </p>
      )}
      <form className={`${note && !error ? 'mt-4' : 'mt-10'} space-y-5`} onSubmit={onSubmit} noValidate>
        <div>
          <label htmlFor="email" className="mb-1.5 block text-[15px] font-medium text-brand-deep">
            Email or mobile number
          </label>
          <Input
            id="email"
            type="text"
            inputMode="email"
            placeholder="name@email.com or 09171234567"
            autoComplete="username"
            {...form.register('email')}
            aria-invalid={!!e.email}
            className="bg-white"
          />
          {e.email && <p className="mt-1 text-[13px] text-red-600">{e.email.message}</p>}
        </div>
        <div>
          <label htmlFor="password" className="mb-1.5 block text-[15px] font-medium text-brand-deep">
            Password
          </label>
          <div className="relative">
            <Input
              id="password"
              type={show ? 'text' : 'password'}
              autoComplete="current-password"
              {...form.register('password')}
              aria-invalid={!!e.password}
              className="bg-white pr-10"
            />
            <button
              type="button"
              onClick={() => setShow(!show)}
              aria-label={show ? 'Hide password' : 'Show password'}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-700"
            >
              {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {e.password && <p className="mt-1 text-[13px] text-red-600">{e.password.message}</p>}
          <div className="mt-2 text-right">
            <button
              type="button"
              onClick={() => setForgot(!forgot)}
              aria-expanded={forgot}
              className="text-[14px] font-medium text-brand-dark hover:underline"
            >
              Forgot password?
            </button>
          </div>
          {forgot && <ForgotPassword />}
        </div>
        {error && (
          <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-[14px] text-red-700">
            {error}
          </p>
        )}
        <Button
          type="submit"
          className="!mt-10 h-11 w-full text-[16px]"
          loading={form.formState.isSubmitting}
        >
          Sign In
        </Button>
      </form>
      <div className="mt-6 space-y-3 text-center text-[15px]">
        <Link to="/register" className="font-semibold text-brand-deep underline underline-offset-4">
          Create an Account
        </Link>
        <p>
          <Link to="/" className="text-[14px] text-slate-600 hover:underline">
            Back to home
          </Link>
        </p>
      </div>
    </div>
  );
}

/** What to do after forgetting the password: the office gives a new one (Reset Login). */
function ForgotPassword() {
  const { data } = useApi<{ name: string; contact: string; email: string }>('/api/public/office');
  return (
    <div
      role="status"
      className="mt-2 space-y-1.5 rounded-xl bg-brand-light px-3.5 py-3 text-[14px] text-brand-deep"
    >
      <p>
        <b>Livestock owners:</b> call or visit the {data?.name || 'City Veterinary Office'}
        {data?.contact ? (
          <>
            {' '}
            at{' '}
            <a href={`tel:${data.contact.replace(/[^\d+]/g, '')}`} className="font-semibold underline">
              {data.contact}
            </a>
          </>
        ) : null}
        {data?.email ? (
          <>
            {' '}
            or email{' '}
            <a href={`mailto:${data.email}`} className="font-semibold underline">
              {data.email}
            </a>
          </>
        ) : null}
        . Give your name and mobile number, and they will give you a new temporary password.
      </p>
      <p>
        <b>Office staff:</b> ask your system administrator to reset it in Users.
      </p>
    </div>
  );
}
