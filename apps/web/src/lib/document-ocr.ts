import { recognizeTextFromFile } from "@/lib/native-mlkit-text";
import { recognizeWithTesseract } from "@/lib/tesseract-ocr";

export type DocumentOcrResult = {
  text: string | null;
  source: "mlkit" | "tesseract" | "none";
};

/**
 * Native ML Kit first (Android/iOS), then Tesseract.js in the WebView/browser.
 */
/** The whole read is capped: a slow or blocked CDN must not keep the upload from starting. */
const TOTAL_BUDGET_MS = 15000;

function within<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    work.then(
      (value) => { clearTimeout(timer); resolve(value); },
      () => { clearTimeout(timer); resolve(fallback); },
    );
  });
}

export async function recognizeDocumentText(file: File): Promise<DocumentOcrResult> {
  const started = Date.now();
  try {
    const native = await within(recognizeTextFromFile(file).catch(() => null), 3000, null);
    if (native && native.trim().length >= 2) {
      return { text: native.trim(), source: "mlkit" };
    }
  } catch {
    /* fall through */
  }
  const left = Math.max(1000, TOTAL_BUDGET_MS - (Date.now() - started));
  const tess = await within(recognizeWithTesseract(file).catch(() => null), left, null);
  if (tess) return { text: tess, source: "tesseract" };
  return { text: null, source: "none" };
}
