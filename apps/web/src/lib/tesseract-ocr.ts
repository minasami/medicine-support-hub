/**
 * Browser / WebView OCR via tesseract.js (eng + ara).
 * Workers and traineddata load from jsDelivr so the Vite bundle stays small.
 */
import type { Worker } from "tesseract.js";

const TESS_VERSION = "5.1.1";
const CDN = `https://cdn.jsdelivr.net/npm/tesseract.js@${TESS_VERSION}`;
const CORE = "https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1";
const LANG = "https://tessdata.projectnaptha.com/4.0.0";

let workerPromise: Promise<Worker> | null = null;

/** Never let the reader hang the upload: the photo still has to reach the server. */
const OCR_TIMEOUT_MS = 20000;

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("tesseract timeout")), ms);
    work.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}

async function getWorker(onProgress?: (ratio: number) => void): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = await import("tesseract.js");
      const worker = await createWorker("eng+ara", 1, {
        workerPath: `${CDN}/dist/worker.min.js`,
        corePath: `${CORE}/tesseract-core.wasm.js`,
        langPath: LANG,
        logger: (m) => {
          if (m.status === "recognizing text" && typeof m.progress === "number") {
            onProgress?.(m.progress);
          }
        },
      });
      return worker;
    })();
  }
  return workerPromise;
}

export async function recognizeWithTesseract(
  file: File | Blob | string,
  onProgress?: (ratio: number) => void,
): Promise<string | null> {
  try {
    const worker = await withTimeout(getWorker(onProgress), OCR_TIMEOUT_MS);
    const { data } = await withTimeout(worker.recognize(file), OCR_TIMEOUT_MS);
    // Keep line breaks: a prescription is one medicine per line, and the parser splits on them.
    const text = String(data?.text || "")
      .replace(/\r/g, "")
      .replace(/[^\S\n]+/g, " ")
      .replace(/ ?\n ?/g, "\n")
      .replace(/\n{2,}/g, "\n")
      .trim();
    return text.length >= 2 ? text : null;
  } catch {
    // A worker that failed or hung must not poison the next attempt: drop the cached one so a retry starts clean.
    workerPromise = null;
    return null;
  }
  }
