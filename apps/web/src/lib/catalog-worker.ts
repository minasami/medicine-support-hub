/// Dedicated worker: all catalog download/verification/parsing/search work stays off the UI thread.
import { runCatalogOp, type CatalogOp } from "./catalog-engine";

type Scope = { postMessage(message: unknown): void; onmessage: ((event: MessageEvent) => void) | null };
const scope = self as unknown as Scope;

scope.onmessage = (event: MessageEvent) => {
  const { id, message } = event.data as { id: number; message: CatalogOp };
  runCatalogOp(message).then(
    result => scope.postMessage({ id, ok: true, result }),
    error => scope.postMessage({ id, ok: false, error: error instanceof Error ? error.message : String(error) }),
  );
};
