"use client";

import { useState } from "react";

const SOURCES = ["X", "Hackathon", "Friend", "Other"] as const;
const MIN = 10;
const MAX = 1000;

type State = { status: "idle" | "sending" | "done" } | { status: "error"; message: string };

const field =
  "border-line bg-panel focus:border-chute w-full rounded-2xl border px-4 py-3 text-sm outline-none placeholder:text-faint";

export function FeedbackForm() {
  const [message, setMessage] = useState("");
  const [source, setSource] = useState("");
  const [trader, setTrader] = useState("");
  const [contact, setContact] = useState("");
  const [website, setWebsite] = useState("");
  const [state, setState] = useState<State>({ status: "idle" });

  if (state.status === "done") {
    return (
      <div role="status" className="border-line bg-panel rounded-3xl border p-6">
        <p className="text-lg font-medium">Thanks! It went straight to the two people who built this.</p>
        <button
          type="button"
          className="text-mute hover:text-text mt-4 text-sm underline underline-offset-4"
          onClick={() => {
            setMessage("");
            setContact("");
            setState({ status: "idle" });
          }}
        >
          Send another
        </button>
      </div>
    );
  }

  const length = message.trim().length;
  const tooShort = length < MIN;

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={async (e) => {
        e.preventDefault();
        if (tooShort) return setState({ status: "error", message: `Please write at least ${MIN} characters.` });
        setState({ status: "sending" });
        try {
          const res = await fetch("/api/feedback", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ message, source, trader, contact, website }),
          });
          const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
          if (res.ok && data?.ok) setState({ status: "done" });
          else setState({ status: "error", message: data?.error ?? "We couldn't deliver that just now. Please try again in a minute." });
        } catch {
          setState({ status: "error", message: "We couldn't reach the server. Check your connection and try again." });
        }
      }}
    >
      <div>
        <label htmlFor="fb-message" className="text-sm font-medium">
          Your message <span className="text-label font-normal">(required)</span>
        </label>
        <textarea
          id="fb-message"
          required
          minLength={MIN}
          maxLength={MAX}
          rows={6}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="What worked, what didn't, what you'd want before trusting it with a real position…"
          className={`${field} mt-2 resize-y`}
        />
        <p className="text-label mt-1 text-right text-xs" aria-live="polite">
          {message.length} / {MAX}
        </p>
      </div>

      <fieldset>
        <legend className="text-sm font-medium">How did you find us?</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {SOURCES.map((s) => (
            <label
              key={s}
              className={`has-[:focus-visible]:ring-chute inline-flex h-10 cursor-pointer items-center rounded-full border px-4 text-sm transition-colors has-[:focus-visible]:ring-2 ${
                source === s ? "border-chute text-text bg-white/[0.06]" : "border-line text-mute hover:text-text"
              }`}
            >
              <input type="radio" name="source" value={s} checked={source === s} onChange={() => setSource(s)} className="sr-only" />
              {s}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="text-sm font-medium">Are you a Phoenix trader?</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {(
            [
              ["yes", "Yes"],
              ["no", "No"],
            ] as const
          ).map(([v, label]) => (
            <label
              key={v}
              className={`has-[:focus-visible]:ring-chute inline-flex h-10 cursor-pointer items-center rounded-full border px-4 text-sm transition-colors has-[:focus-visible]:ring-2 ${
                trader === v ? "border-chute text-text bg-white/[0.06]" : "border-line text-mute hover:text-text"
              }`}
            >
              <input type="radio" name="trader" value={v} checked={trader === v} onChange={() => setTrader(v)} className="sr-only" />
              {label}
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <label htmlFor="fb-contact" className="text-sm font-medium">
          How can we reply? <span className="text-label font-normal">(optional: X handle, Telegram or email)</span>
        </label>
        <input
          id="fb-contact"
          maxLength={100}
          value={contact}
          onChange={(e) => setContact(e.target.value)}
          autoComplete="off"
          className={`${field} mt-2 rounded-full`}
        />
      </div>

      {/* Honeypot: hidden from people and screen readers; bots that fill it are dropped. */}
      <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <label htmlFor="fb-website">Website</label>
        <input id="fb-website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" disabled={state.status === "sending"} className="btn btn-primary disabled:opacity-60">
          {state.status === "sending" ? "Sending…" : "Send feedback"}
        </button>
        {state.status === "error" && (
          <p role="alert" className="text-danger text-sm">
            {state.message}
          </p>
        )}
      </div>
      <p className="text-label text-xs">We don&apos;t store your message on this site or set any cookies; it&apos;s delivered once to our team chat.</p>
    </form>
  );
}
