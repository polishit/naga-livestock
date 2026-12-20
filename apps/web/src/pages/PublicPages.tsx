import { FormChoice } from '@/components/ChoiceInput';
import { zodResolver } from '@hookform/resolvers/zod';
import { Check, IdCard, MapPin, ShieldCheck, Smartphone, UserRound } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import {
  BARANGAYS,
  ID_TYPES,
  ID_TYPE_LABELS,
  PASSWORD_RULE,
  ownerRegisterSchema,
  type OwnerRegisterInput,
  ZONES,
} from '@livestock/shared';
import { ApiError, api, shrinkImage } from '@/lib/api';
import { useAuth, type User } from '@/lib/auth';
import { cn } from '@/lib/utils';
import { IdPhotoInput } from '@/components/IdPhotoInput';
import { Logo } from '@/components/Logo';
import { Button, Field, Input, Select } from '@/components/ui';

const big = 'h-12 text-[16px]';

/** The frame of the registration page: the logo (back to the home page) and the sage title. */
function Shell({ children, title }: { children: React.ReactNode; title: string }) {
  return (
    <div className="min-h-[100dvh] bg-[#F5F5F5]">
      <header className="mx-auto max-w-[1440px] px-4 pt-4 sm:px-6 sm:pt-6 lg:px-8">
        <Link to="/" aria-label="Naga City Livestock home" className="inline-block">
          <Logo small />
        </Link>
      </header>
      <main className="mx-auto max-w-[1130px] px-4 pb-10 pt-6 sm:px-6 lg:pt-10">
        <h1 className="mb-6 text-center text-[28px] font-semibold tracking-tight text-brand sm:text-[34px] lg:mb-14 lg:text-[40px]">
          {title}
        </h1>
        {children}
      </main>
    </div>
  );
}

/* ---------------- owner registration ---------------- */

const STEPS = [
  { title: 'About You', icon: UserRound, fields: ['fullName', 'phone', 'email'] },
  { title: 'Address', icon: MapPin, fields: ['barangay', 'zone', 'street', 'rsbsa'] },
  { title: 'Valid ID', icon: IdCard, fields: ['idType', 'idNumber'] },
  { title: 'Password', icon: ShieldCheck, fields: ['password', 'confirm', 'consent'] },
] as const;

export function RegisterPage() {
  const { user, setUser } = useAuth();
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [front, setFront] = useState<File | null>(null);
  const [back, setBack] = useState<File | null>(null);
  const [frontError, setFrontError] = useState<string | undefined>();
  const form = useForm<OwnerRegisterInput>({
    resolver: zodResolver(ownerRegisterSchema),
    defaultValues: {
      fullName: '',
      phone: '',
      email: '',
      zone: '',
      street: '',
      rsbsa: '',
      idNumber: '',
      password: '',
      confirm: '',
    } as never,
  });
  const e = form.formState.errors;
  if (user) return <Navigate to={user.role === 'OWNER' ? '/app' : '/'} replace />;

  const next = async () => {
    const ok = await form.trigger(STEPS[step].fields as never);
    if (step === 2) {
      setFrontError(front ? undefined : 'Add a photo of the front of your ID');
      if (!front) return;
    }
    if (ok) {
      setStep(step + 1);
      window.scrollTo({ top: 0 });
    }
  };

  const onSubmit = form.handleSubmit(
    async (v) => {
      setError(null);
      if (!front) {
        setFrontError('Add a photo of the front of your ID');
        setStep(2);
        return;
      }
      try {
        const fd = new FormData();
        fd.append('data', JSON.stringify(v));
        fd.append('idFront', await shrinkImage(front), 'id-front.jpg');
        if (back) fd.append('idBack', await shrinkImage(back), 'id-back.jpg');
        const r = await api.post<{ user: User }>('/api/auth/register', fd);
        setUser(r.user);
        navigate('/app', { replace: true });
      } catch (x) {
        if (x instanceof ApiError && x.fieldErrors) {
          for (const [f, m] of Object.entries(x.fieldErrors)) {
            if (f === 'idFront') setFrontError(m[0]);
            else form.setError(f as keyof OwnerRegisterInput, { type: 'server', message: m[0] });
          }
          const first = Object.keys(x.fieldErrors)[0];
          const at =
            first === 'idFront' ? 2 : STEPS.findIndex((s) => (s.fields as readonly string[]).includes(first));
          if (at >= 0) setStep(at);
        } else setError(x instanceof Error ? x.message : 'Could not create the account. Try again.');
      }
    },
    (errs) => {
      const first = Object.keys(errs)[0];
      const at = STEPS.findIndex((s) => (s.fields as readonly string[]).includes(first));
      if (at >= 0 && at !== step) setStep(at);
    },
  );

  const v = form.watch();
  return (
    <Shell title="Create an Owner Account">
      <div className="lg:grid lg:grid-cols-[300px_minmax(0,1fr)] lg:items-start lg:gap-6">
        <aside className="mb-5 space-y-4 lg:sticky lg:top-6 lg:mb-0">
          <ol className="grid grid-cols-4 gap-2 lg:grid-cols-1" aria-label="Steps">
            {STEPS.map((s, i) => (
              <li key={s.title}>
                <button
                  type="button"
                  disabled={i > step}
                  onClick={() => i < step && setStep(i)}
                  aria-current={i === step ? 'step' : undefined}
                  className={cn(
                    'flex w-full flex-col items-center gap-1 rounded-xl border px-1 py-2 text-[12px] lg:h-[54px] lg:flex-row lg:gap-3 lg:px-3 lg:text-[15px]',
                    i === step
                      ? 'border-brand bg-white font-semibold text-brand-deep'
                      : i < step
                        ? 'border-brand-soft bg-brand-light text-brand-deep'
                        : 'border-white bg-white text-slate-500',
                  )}
                >
                  <span
                    className={cn(
                      'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-bold',
                      i < step
                        ? 'bg-brand text-white'
                        : i === step
                          ? 'bg-brand-deep text-white'
                          : 'bg-slate-100',
                    )}
                  >
                    {i < step ? <Check className="h-4 w-4" /> : i + 1}
                  </span>
                  <span className="text-center lg:text-left">{s.title}</span>
                </button>
              </li>
            ))}
          </ol>
          <div className="hidden rounded-2xl bg-white p-4 text-[14px] text-slate-600 lg:block">
            <div className="mb-2 font-semibold text-slate-900">What You Need</div>
            <ul className="space-y-2">
              <li className="flex gap-2">
                <Smartphone className="h-4 w-4 shrink-0 text-brand-dark" /> Your own mobile number
              </li>
              <li className="flex gap-2">
                <IdCard className="h-4 w-4 shrink-0 text-brand-dark" /> One valid government ID with your
                photo
              </li>
            </ul>
            <p className="mt-3">
              The City Veterinary Office checks every registration, usually within 3 working days. You can
              register your farm while you wait.
            </p>
          </div>
        </aside>

        <form noValidate onSubmit={onSubmit} className="min-w-0 space-y-4">
          <section className="space-y-4 rounded-[20px] bg-white p-4 shadow-card md:min-h-[420px] md:p-7">
            <div>
              <p className="text-[13px] font-medium uppercase tracking-wide text-slate-500">
                Step {step + 1} of {STEPS.length}
              </p>
              <h2 className="text-[22px] font-semibold leading-tight">{STEPS[step].title}</h2>
            </div>

            {step === 0 && (
              <>
                <Field label="Full Name *" error={e.fullName?.message} hint="As written on your ID">
                  <Input className={big} autoComplete="name" {...form.register('fullName')} />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label="Mobile Number *"
                    error={e.phone?.message}
                    hint="You will sign in with this number"
                  >
                    <Input
                      className={big}
                      inputMode="tel"
                      autoComplete="tel"
                      placeholder="09171234567"
                      {...form.register('phone')}
                    />
                  </Field>
                  <Field label="Email" error={e.email?.message} hint="Optional">
                    <Input className={big} type="email" autoComplete="email" {...form.register('email')} />
                  </Field>
                </div>
              </>
            )}

            {step === 1 && (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Barangay *" error={e.barangay?.message}>
                    <Select className={big} {...form.register('barangay')}>
                      <option value="">Select…</option>
                      {BARANGAYS.map((b) => (
                        <option key={b}>{b}</option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Zone / Purok" error={e.zone?.message}>
                    <FormChoice form={form} name="zone" options={ZONES} className={big} />
                  </Field>
                </div>
                <Field label="Street or Landmark" error={e.street?.message}>
                  <Input className={big} {...form.register('street')} />
                </Field>
                <Field
                  label="RSBSA Control No."
                  error={e.rsbsa?.message}
                  hint="Optional. If you are registered with the Department of Agriculture"
                >
                  <Input className={big} {...form.register('rsbsa')} />
                </Field>
              </>
            )}

            {step === 2 && (
              <>
                <p className="text-[15px] text-slate-600">
                  The office uses your ID only to confirm who you are. Other owners and the public never see
                  it.
                </p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Type of ID *" error={e.idType?.message}>
                    <Select className={big} {...form.register('idType')}>
                      <option value="">Select…</option>
                      {ID_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {ID_TYPE_LABELS[t]}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="ID Number *" error={e.idNumber?.message}>
                    <Input className={big} {...form.register('idNumber')} />
                  </Field>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <IdPhotoInput
                    label="Front of ID"
                    file={front}
                    onChange={(f) => {
                      setFront(f);
                      if (f) setFrontError(undefined);
                    }}
                    error={frontError}
                  />
                  <IdPhotoInput label="Back of ID" optional file={back} onChange={setBack} />
                </div>
              </>
            )}

            {step === 3 && (
              <>
                <div className="rounded-xl bg-slate-50 p-3 text-[14px]">
                  <div className="mb-1 font-semibold text-slate-900">Please Check Your Details</div>
                  <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
                    <div>
                      <dt className="inline text-slate-500">Name: </dt>
                      <dd className="inline">{v.fullName}</dd>
                    </div>
                    <div>
                      <dt className="inline text-slate-500">Mobile: </dt>
                      <dd className="inline">{v.phone}</dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="inline text-slate-500">Address: </dt>
                      <dd className="inline">
                        {[v.street, v.zone, v.barangay, 'Naga City'].filter(Boolean).join(', ')}
                      </dd>
                    </div>
                    <div className="sm:col-span-2">
                      <dt className="inline text-slate-500">ID: </dt>
                      <dd className="inline">
                        {v.idType ? ID_TYPE_LABELS[v.idType] : ''} · {v.idNumber} ·{' '}
                        {back ? 'front and back photos' : 'front photo'}
                      </dd>
                    </div>
                  </dl>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Password *" error={e.password?.message} hint={PASSWORD_RULE}>
                    <Input
                      className={big}
                      type="password"
                      autoComplete="new-password"
                      {...form.register('password')}
                    />
                  </Field>
                  <Field label="Type the Password Again *" error={e.confirm?.message}>
                    <Input
                      className={big}
                      type="password"
                      autoComplete="new-password"
                      {...form.register('confirm')}
                    />
                  </Field>
                </div>
                <label className="flex items-start gap-3 text-[15px] text-slate-700">
                  <input
                    type="checkbox"
                    className="mt-1 h-5 w-5 accent-brand-strong"
                    {...form.register('consent')}
                  />
                  <span>
                    I agree that the City Veterinary Office of Naga may keep and use my name, contact number,
                    address, ID and farm location to monitor livestock and animal diseases, under the Data
                    Privacy Act of 2012. Other owners and the public cannot see my details.
                  </span>
                </label>
                {e.consent && (
                  <p role="alert" className="-mt-2 text-[13px] text-red-600">
                    {e.consent.message}
                  </p>
                )}
              </>
            )}
          </section>

          {error && (
            <p
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-[15px] text-red-800"
            >
              {error}
            </p>
          )}
          <div className="flex gap-3">
            {step < STEPS.length - 1 ? (
              <Button
                type="button"
                className={cn(big, 'flex-1 sm:flex-none sm:px-10')}
                onClick={() => void next()}
              >
                Next
              </Button>
            ) : (
              <Button
                type="submit"
                loading={form.formState.isSubmitting}
                className={cn(big, 'flex-1 sm:flex-none sm:px-10')}
              >
                Create My Account
              </Button>
            )}
            {step > 0 ? (
              <Button
                type="button"
                variant="outline"
                className={cn(big, 'flex-1 border-brand text-brand sm:flex-none sm:px-8')}
                onClick={() => setStep(step - 1)}
              >
                Previous
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                className={cn(big, 'flex-1 border-brand text-brand sm:flex-none sm:px-8')}
                onClick={() => navigate('/')}
              >
                Cancel
              </Button>
            )}
          </div>
          <p className="pb-6 text-[14px] text-slate-500">
            Already registered?{' '}
            <Link to="/login" className="font-medium text-brand-dark underline">
              Sign in
            </Link>
          </p>
        </form>
      </div>
    </Shell>
  );
}
