"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="text-center">
      <p role="alert">We couldn’t load the workspace.</p>
      <button className="mt-4 underline" onClick={reset}>Try again</button>
    </main>
  );
}
