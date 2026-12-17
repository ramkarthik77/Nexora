import { redirect } from "next/navigation";
import { currentUser } from "@/server/auth";
import { LoginForm } from "./login-form";
import { Logo } from "@/components/shell/logo";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (await currentUser()) redirect("/overview");
  const { next } = await searchParams;
  return (
    <main className="relative grid min-h-screen place-items-center overflow-hidden bg-bg px-4">
      <div aria-hidden className="pointer-events-none absolute inset-0 [background:radial-gradient(60%_50%_at_50%_0%,hsl(var(--accent)/0.12),transparent)]" />
      <div className="relative w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <Logo className="size-10" />
          <h1 className="mt-4 text-xl font-semibold tracking-tight">Sign in to Nexora</h1>
          <p className="mt-1 text-sm text-fg-muted">Enterprise security intelligence for your estate.</p>
        </div>
        <LoginForm next={next && next.startsWith("/") && !next.startsWith("//") ? next : "/overview"} />
        <p className="mt-6 text-center text-xs text-fg-subtle">Local development authentication · Enterprise SSO is configured for production deployments.</p>
      </div>
    </main>
  );
}
