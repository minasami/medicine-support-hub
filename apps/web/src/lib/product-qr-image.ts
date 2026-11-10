/**
 * Render a product QR image whose payload is productQrPayload() / drugDeepLink().
 * SVG works without a canvas. PNG uses the qrcode package (pngjs in node, canvas in the browser).
 */
import QRCode from "qrcode";
import { productQrPayload } from "./product-qr.ts";

const RENDER = {
  errorCorrectionLevel: "M" as const,
  margin: 2,
  width: 512,
  color: { dark: "#111827", light: "#ffffff" },
};

export type RenderedProductQr = {
  payload: string;
  svg: string;
  pngDataUrl: string | null;
};

export function isSafeQrSvg(svg: string): boolean {
  const text = svg.trim();
  return text.startsWith("<svg") && !/<script/i.test(text) && !/\son\w+=/i.test(text);
}

export async function renderProductQr(canonicalId: string | number): Promise<RenderedProductQr> {
  const payload = productQrPayload(canonicalId);
  const svg = await QRCode.toString(payload, { ...RENDER, type: "svg" });
  if (!isSafeQrSvg(svg)) throw new Error("QR SVG was not usable");
  let pngDataUrl: string | null = null;
  try {
    const dataUrl = await QRCode.toDataURL(payload, { ...RENDER, type: "image/png" });
    pngDataUrl = dataUrl.startsWith("data:image/png") ? dataUrl : null;
  } catch {
    pngDataUrl = null;
  }
  return { payload, svg, pngDataUrl };
}
