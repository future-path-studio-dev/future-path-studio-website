"use client";

import { useEffect, useRef } from "react";
import { CAPTCHA_FIELD } from "@/features/abuse/types";

// Cloudflare Turnstile widget (S1). Renders inside a <form>; Turnstile adds a
// hidden input named "cf-turnstile-response" that the Server Action reads.
//
// - Renders nothing when NEXT_PUBLIC_TURNSTILE_SITE_KEY is not set. The
//   server then fails closed in production (features/abuse/config.ts), so a
//   missing widget can never mean an unprotected form.
// - Tokens are single use: pass the latest action result as `resetSignal`, and
//   the widget is reset after every submission.
// - `action` must match CAPTCHA_ACTION_NAMES in features/abuse/policy.ts; the
//   server checks it.
// - Loads https://challenges.cloudflare.com/turnstile/v0/api.js and an iframe
//   from the same origin; a future Content-Security-Policy must allow both.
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
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const container = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);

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
        });
      })
      .catch(() => {
        // The server refuses the submission without a token and tells the visitor.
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

  if (!siteKey) return null;
  return <div ref={container} className="min-h-[65px] w-full" />;
}
