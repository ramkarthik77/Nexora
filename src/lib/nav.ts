import { LayoutDashboard, Boxes, ShieldCheck, Siren, FileBarChart, type LucideIcon } from "lucide-react";

export interface NavArea { id: string; label: string; icon: LucideIcon; href: string; items: { label: string; href: string }[] }

/** Exactly five primary areas (spec §5). Settings/admin are secondary. */
export const NAV: NavArea[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard, href: "/overview", items: [
    { label: "Command Center", href: "/overview" },
    { label: "Build Intelligence", href: "/overview/build" },
    { label: "Priority actions", href: "/overview/actions" },
  ] },
  { id: "estate", label: "Estate", icon: Boxes, href: "/estate/inventory", items: [
    { label: "Inventory", href: "/estate/inventory" },
    { label: "Applications", href: "/estate/applications" },
    { label: "Infrastructure", href: "/estate/infrastructure" },
    { label: "Graph", href: "/estate/graph" },
    { label: "Evidence", href: "/estate/evidence" },
  ] },
  { id: "security", label: "Security", icon: ShieldCheck, href: "/security/posture", items: [
    { label: "Posture", href: "/security/posture" },
    { label: "Findings", href: "/security/findings" },
    { label: "Assessments", href: "/security/assessments" },
    { label: "Technical debt", href: "/security/debt" },
  ] },
  { id: "response", label: "Response", icon: Siren, href: "/response/investigations", items: [
    { label: "Investigations", href: "/response/investigations" },
    { label: "Impact analysis", href: "/response/impact" },
    { label: "Recovery readiness", href: "/response/recovery" },
  ] },
  { id: "reports", label: "Reports", icon: FileBarChart, href: "/reports/leadership", items: [
    { label: "Leadership", href: "/reports/leadership" },
    { label: "Assessment reports", href: "/reports/assessments" },
    { label: "Remediation roadmap", href: "/reports/roadmap" },
  ] },
];

export const SETTINGS_NAV = [
  { label: "Evidence locations", href: "/settings" },
  { label: "AI provider", href: "/settings/ai" },
  { label: "Frameworks", href: "/settings/frameworks" },
  { label: "Policies", href: "/settings/policies" },
  { label: "Users & access", href: "/settings/users" },
  { label: "Jobs", href: "/settings/jobs" },
  { label: "Audit log", href: "/settings/audit" },
  { label: "Data & backup", href: "/settings/data" },
  { label: "System", href: "/settings/system" },
];
