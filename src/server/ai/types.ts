import { z } from "zod";

/** Bounds applied to every assistant answer (spec §17: outputs are bounded). */
export const LIMITS = {
  question: 1000,
  summary: 1200,
  sectionBody: 2000,
  sections: 8,
  sectionItems: 25,
  metrics: 8,
  citations: 20,
  knownUnknown: 10,
  snippet: 360,
} as const;

export const MetricSchema = z.object({
  label: z.string().min(1).max(80),
  value: z.union([z.number().finite(), z.string().max(40)]),
  status: z.enum(["verified", "potential", "missing"]),
  detail: z.string().max(240).optional(),
});
export type AnswerMetric = z.infer<typeof MetricSchema>;

export const CitationSchema = z.object({
  documentId: z.string().uuid(),
  fileName: z.string().max(300),
  locator: z.record(z.string(), z.unknown()),
  locatorLabel: z.string().max(200),
  snippet: z.string().max(LIMITS.snippet + 10),
  segmentId: z.string().uuid().optional(),
  entityId: z.string().uuid().optional(),
  findingId: z.string().uuid().optional(),
  controlId: z.string().uuid().optional(),
});
export type Citation = z.infer<typeof CitationSchema>;

export const SectionItemSchema = z.object({
  label: z.string().max(200),
  detail: z.string().max(300).optional(),
  status: z.enum(["verified", "potential", "missing"]).optional(),
  entityId: z.string().uuid().optional(),
  findingId: z.string().uuid().optional(),
  controlId: z.string().uuid().optional(),
  href: z.string().max(300).regex(/^\/[A-Za-z0-9/_\-?=&.%]*$/, "internal link only").optional(),
});

export const SectionSchema = z.object({
  title: z.string().min(1).max(120),
  body: z.string().max(LIMITS.sectionBody).optional(),
  items: z.array(SectionItemSchema).max(LIMITS.sectionItems).optional(),
});

export const INTENTS = ["estate", "security", "assessment", "graph", "incident", "roadmap", "certificates", "websites", "access", "dependencies", "ownership", "debt", "recovery", "conflicts", "gaps", "guardrail", "unknown"] as const;
export type Intent = (typeof INTENTS)[number];

export const AssistantAnswerSchema = z.object({
  intent: z.enum(INTENTS),
  summary: z.string().min(1).max(LIMITS.summary),
  sections: z.array(SectionSchema).max(LIMITS.sections),
  metrics: z.array(MetricSchema).max(LIMITS.metrics),
  citations: z.array(CitationSchema).max(LIMITS.citations),
  known: z.array(z.string().max(300)).max(LIMITS.knownUnknown),
  unknown: z.array(z.string().max(300)).max(LIMITS.knownUnknown),
  confidence: z.number().min(0).max(1),
  suggestions: z.array(z.string().max(200)).max(4).optional(),
});
export type AssistantAnswer = z.infer<typeof AssistantAnswerSchema>;

/** Result of one deterministic tool that queried actual workspace records. */
export interface ToolResult {
  tool: string;
  input: Record<string, unknown>;
  /** Structured records the tool returned (bounded). */
  data: Record<string, unknown>;
  /** Facts the tool established, already separated by certainty. */
  metrics: AnswerMetric[];
  sections: z.infer<typeof SectionSchema>[];
  known: string[];
  unknown: string[];
  citations: Citation[];
  /** Deterministic one-paragraph summary used by the local provider. */
  headline: string;
}

export interface AskContext { entityId?: string; label?: string }

export interface ProviderInput {
  question: string;
  intent: Intent;
  context: { entity?: { id: string; name: string; type: string } | null };
  toolResults: ToolResult[];
}

export interface ProviderHealth { ok: boolean; provider: string; model?: string; message: string }

/** Provider-independent intelligence interface (spec §17 AI provider architecture). */
export interface IntelligenceProvider {
  readonly id: string;
  readonly label: string;
  answer(input: ProviderInput): Promise<AssistantAnswer>;
  health(): Promise<ProviderHealth>;
}

export class ProviderError extends Error {
  constructor(public code: "not_approved" | "unavailable" | "invalid_output" | "refused", message: string) { super(message); }
}
