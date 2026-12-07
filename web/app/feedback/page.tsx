import type { Metadata } from "next";
import { FeedbackForm } from "@/components/FeedbackForm";

export const metadata: Metadata = {
  title: "Feedback",
  description: "Tell the two people who built PerpChute what you think. It goes straight to them.",
};

export default function FeedbackPage() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-12 sm:py-16">
      <p className="label-inst text-chute">Feedback</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-[-0.03em] text-balance sm:text-4xl">Tell us what you think.</h1>
      <p className="text-mute mt-3">
        Something confusing, broken or missing? Would you protect your own Phoenix account with this? Your message goes
        straight to the two people who built PerpChute.
      </p>
      <div className="mt-8">
        <FeedbackForm />
      </div>
    </main>
  );
}
