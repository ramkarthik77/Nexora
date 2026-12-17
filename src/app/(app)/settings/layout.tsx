import { SettingsNav } from "@/components/settings/settings-nav";

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-5 lg:flex-row lg:gap-8">
      <aside className="lg:sticky lg:top-20 lg:w-52 lg:shrink-0 lg:self-start"><SettingsNav /></aside>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
