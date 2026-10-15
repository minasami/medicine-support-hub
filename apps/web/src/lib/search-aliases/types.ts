/** auto_approved = promoted by the auto-approval engine (logged, reversible); demoted = auto-removed, back for review. */
export type AliasStatus = "pending_review" | "approved" | "auto_approved" | "demoted" | "rejected";
export type AliasKind = "generic_to_brand" | "colloquial_spelling" | "nickname" | "typo";
export type AliasSource = "seed" | "user_suggestion" | "implicit_signal";

/** One alias rule: any of `aliases` (whole query, normalised) also searches the `targets` (name_en prefixes). */
export type SearchAlias = {
  id: string;
  kind: AliasKind;
  aliases: string[];
  targets: string[];
  status: AliasStatus;
  source: AliasSource;
  note?: string;
  reviewedBy?: string | null; // reviewer account id (never an email/name)
  reviewedAt?: string | null;
  evidence?: { distinctUsers?: number; events?: number } | null;
};
export type AliasFile = { version: number; entries: SearchAlias[] };

export type AliasAuditAction = "suggested" | "auto_approved" | "auto_demoted" | "approved" | "rejected" | "reverted";
export type AliasAuditEvent = { aliasId: string; action: AliasAuditAction; actor: "system" | string; at: string; reason: string };
