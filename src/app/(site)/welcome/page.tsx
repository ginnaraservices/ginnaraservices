import type { Metadata } from "next";
import { Suspense } from "react";
import { WelcomeForm } from "@/components/forms/CustomerAuth";

export const metadata: Metadata = { title: "One last thing", robots: { index: false } };

export default function WelcomePage() {
  return (
    <Suspense>
      <WelcomeForm />
    </Suspense>
  );
}
