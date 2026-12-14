// Information card shown beside the booking form.
const steps = [
  {
    title: "Send your request",
    text: "Choose the service you need and a preferred weekday.",
  },
  {
    title: "We confirm a time",
    text: "We review your request and email you to arrange a suitable time.",
  },
  {
    title: "Meet with us",
    text: "We talk through where your organisation is now and the practical next steps.",
  },
] as const;

export default function WhatToExpect() {
  return (
    <section
      aria-labelledby="what-to-expect-heading"
      className="flex flex-col items-start gap-4 rounded-fps-large border border-border bg-surface p-5 shadow-[0_6px_18px_rgba(15,36,56,0.1)] min-[600px]:gap-6 min-[600px]:p-8"
    >
      <h2
        id="what-to-expect-heading"
        className="text-xl/[normal] font-semibold text-foreground min-[600px]:text-[26px]/[normal]"
      >
        What to expect
      </h2>
      <ol className="flex w-full flex-col gap-4 min-[600px]:gap-6">
        {steps.map((step, index) => (
          <li key={step.title} className="flex items-start gap-3 min-[600px]:gap-4">
            <span
              aria-hidden="true"
              className="grid size-[38px] shrink-0 place-items-center rounded-[9px] bg-[rgba(47,125,122,0.14)] text-[15px]/[normal] font-semibold text-brand-secondary min-[600px]:size-11 min-[600px]:rounded-[10px] min-[600px]:text-[17px]/[normal]"
            >
              {index + 1}
            </span>
            <div className="flex min-w-0 flex-col gap-0.5 min-[600px]:gap-[3px]">
              <h3 className="text-[15px]/[normal] font-semibold text-foreground min-[600px]:text-base/[normal]">
                {step.title}
              </h3>
              <p className="text-[13px]/[normal] text-muted min-[600px]:text-sm/[normal]">{step.text}</p>
            </div>
          </li>
        ))}
      </ol>
      <div className="w-full rounded-[10px] bg-alternate px-5 py-4">
        <p className="text-sm/[normal] text-muted">
          Prefer email? Write to{" "}
          <a
            href="mailto:hello@futurepathstudio.com"
            className="font-semibold text-brand-primary hover:underline"
          >
            hello@futurepathstudio.com
          </a>
          .
        </p>
      </div>
    </section>
  );
}
