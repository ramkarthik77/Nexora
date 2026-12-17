"use client";
// Placeholder launcher; the Ask Nexora implementation replaces this file.
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
export function AssistantLauncher() {
  return <Button variant="ghost" size="sm" data-testid="ask-nexora-launcher"><Sparkles className="text-accent" />Ask Nexora</Button>;
}
