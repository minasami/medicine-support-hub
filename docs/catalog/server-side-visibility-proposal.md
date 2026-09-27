# Proposal: server-side enforcement of catalog visibility (proposal only, no production change)

**Status: proposal.** Nothing in this document has been applied to production. No permissions, collections or
documents were changed.

## The problem

The Appwrite `medicines` collection is readable by `Role.any()`, and document security is off. Anyone can read
**every** document through the public API, including hidden, merged, withdrawn and archived records, for
example `GET /v1/databases/medicine_support_hub/collections/medicines/documents?queries[]=equal("canonical_id",[10899])`.
The app filters these records out of search and the signed catalog, and with PR #254 the detail page no longer
shows them as products. **Frontend filtering does not make a record private.** It only stops the app from
presenting it.

## Options

### A. Document-level permissions (recommended first step)
1. Enable **document security** on `medicines`, keeping the collection-level `read("any")`.
2. When a record is hidden, merged, withdrawn or archived, set its document permissions without `read("any")`,
   for example `read("label:admin")` / `read("team:platform-admins")`. `setMedicineHidden` and
   `mergeMedicineIntoTarget` (apps/web/src/lib/catalog-admin-actions.ts) would move to a server function
   (API key, audited) that updates the flags and the permissions in the same operation. Unhide restores `read("any")`.
3. Caveat: with document security on, Appwrite grants read if **either** the collection or the document grants
   it. The collection-level `read("any")` therefore has to be **removed**, and `read("any")` then has to be set
   on every public document. That is a one-time migration that writes permissions on ~85,895 documents. It
   needs its own approval, a dry run and a rollback plan.

### B. Separate public collection or view
Keep `medicines` private (admin/API key only). Publish a `medicines_public` collection (or the signed static
catalog alone) containing only publishable records, rebuilt by a scheduled function with the same policy as
scripts/publish-local-catalog.mjs. Anonymous clients read only the public copy. This is cleaner, but every
anonymous query path (search fallback, barcode lookup, company pages) has to move to the new collection.

### C. Server function for single-record lookups
Remove anonymous read and serve detail/barcode lookups through a small function that applies the policy and
returns 404 for ineligible records, or `{ merged_into }` for merged ones (following a chain of at most 3 hops
to a publishable target). This fits the local-first catalog, because the cloud is only a fallback.

## Recommendation
Do B or C together with the signed local catalog, which already carries only publishable rows. A is the smallest
change that makes hidden records private, but it needs a permissions migration over every document. Whichever
option is chosen, the catalog export (scripts/export-appwrite-medicines.mjs, currently anonymous) would need a
read-only key limited to `documents.read`, because anonymous reads would no longer see every record.

## Not done here
- No permission change, no document-security toggle, no backfill, no new collection.
- Requires explicit approval, a migration plan with dry run and rollback, and a check of every anonymous read path.
