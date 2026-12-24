import type { ReactNode } from 'react';

export function Page({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <div className="scroll-quiet h-full overflow-y-auto">
      <div className="max-w-3xl px-6 py-7 sm:px-8 sm:py-8">
        <h1 className="display text-[32px]">{title}</h1>
        {intro && <p className="mt-2 max-w-prose text-[15px] text-ink-2">{intro}</p>}
        <div className="mt-6">{children}</div>
      </div>
    </div>
  );
}

export function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8 first:mt-0">
      <h2 className="text-[15px] font-semibold">{title}</h2>
      <div className="mt-1 divide-y divide-line border-y border-line">{children}</div>
    </section>
  );
}
