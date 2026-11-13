import { useEffect, useState } from "react";
import { Check, Package, X } from "lucide-react";
import {
  loadCompanyProductReviewQueue,
  reviewCompanyWorkspaceProduct,
  type PendingWorkspaceProduct,
} from "@/lib/company-claim-server";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";

export function AdminCompanyProductReview() {
  const [rows, setRows] = useState<PendingWorkspaceProduct[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  async function load() {
    try {
      setRows(await loadCompanyProductReviewQueue());
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load company products waiting for review.");
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function review(id: string, decision: "approved" | "rejected") {
    setBusy(id);
    setError("");
    try {
      await reviewCompanyWorkspaceProduct(id, decision, notes[id]);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Review failed. Nothing was published.");
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="mt-10">
      <h2 className="text-2xl font-bold">Company product listings</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        Products added from a company workspace stay pending until approval. Approving publishes the existing product page and QR link. Rejecting does not publish the product.
      </p>
      {error && (
        <Alert variant="destructive" className="mt-3">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Card className="mt-5">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Package className="h-5 w-5" />
            Needs review <span className="text-sm font-normal text-muted-foreground">({rows.length})</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {rows.map((row) => (
            <div key={row.id} className="rounded-xl border p-4">
              <div className="font-semibold">{row.brand_name_en}</div>
              <div className="text-sm text-muted-foreground">
                {row.company_name || row.company_slug} · {row.scientific_name} · {row.strength} · {row.dosage_form} · {row.pack_size}
              </div>
              {row.eda_registration_number && (
                <div className="text-xs text-muted-foreground">EDA {row.eda_registration_number}</div>
              )}
              <Textarea
                className="my-3 min-h-16"
                placeholder="Optional reviewer note"
                value={notes[row.id] || ""}
                onChange={(event) => setNotes((current) => ({ ...current, [row.id]: event.target.value }))}
              />
              <div className="flex gap-2">
                <Button size="sm" disabled={busy === row.id} onClick={() => void review(row.id, "approved")}>
                  <Check className="mr-1 h-4 w-4" />
                  Approve
                </Button>
                <Button size="sm" variant="destructive" disabled={busy === row.id} onClick={() => void review(row.id, "rejected")}>
                  <X className="mr-1 h-4 w-4" />
                  Reject
                </Button>
              </div>
            </div>
          ))}
          {!rows.length && (
            <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">No company products are waiting for review.</p>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
