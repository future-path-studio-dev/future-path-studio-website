"use client";

import { useEffect, useRef, useState } from "react";
import { CAPTCHA_FIELD } from "@/features/abuse/types";

// Cloudflare Turnstile widget (S1). Renders inside a <form>; Turnstile adds a
// hidden input named "cf-turnstile-response" that the Server Action reads.
//
// - When NEXT_PUBLIC_TURNSTILE_SITE_KEY is not set: renders nothing in
//   `next dev`, and says the form cannot be sent in a production build. The
//   server then fails closed (features/abuse/config.ts), so a missing widget
//   can never mean an unprotected form.
// - When the widget cannot load or run, the same notice is shown instead of a
//   form that silently cannot work. The server refuses the submission anyway.
// - Tokens are single use: pass the latest action result as `resetSignal`, and
//   the widget is reset after every submission.
// - `action` must match CAPTCHA_ACTION_NAMES in features/abuse/policy.ts; the
//   server checks it.
// - Loads https://challenges.cloudflare.com/turnstile/v0/api.js and an iframe
//   from the same origin; the Content-Security-Policy must allow both.
// - Not in Figma: placement and appearance need design review (Shahim).

type TurnstileApi = {
  render: (element: HTMLElement, options: Record<string, unknown>) => string;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let scriptPromise: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  scriptPromise ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile unavailable")));
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error("Turnstile failed to load"));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

export default function TurnstileField({ action, resetSignal }: { action: string; resetSignal?: unknown }) {
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim();
  const container = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!siteKey || !container.current) return;
    let cancelled = false;
    loadTurnstile()
      .then((api) => {
        if (cancelled || !container.current || widgetId.current) return;
        widgetId.current = api.render(container.current, {
          sitekey: siteKey,
          action,
          "response-field-name": CAPTCHA_FIELD,
          "refresh-expired": "auto",
          size: "flexible",
          theme: "light",
          callback: () => setFailed(false),
          "error-callback": () => setFailed(true),
          "unsupported-callback": () => setFailed(true),
        });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [siteKey, action]);

  useEffect(() => {
    if (widgetId.current && window.turnstile) window.turnstile.reset(widgetId.current);
  }, [resetSignal]);

  if (!siteKey && process.env.NODE_ENV !== "production") return null;
  return (
    <div className="w-full">
      {siteKey ? <div ref={container} className="min-h-[65px] w-full" /> : null}
      <p role="status" className="text-sm/[22px] text-foreground empty:hidden">
        {failed || !siteKey
          ? "The security check is not available, so this form cannot be sent right now. Please refresh the page, or email us at hello@futurepathstudio.com."
          : null}
      </p>
    </div>
  );
}
