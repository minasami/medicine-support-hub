import { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  Image,
  Keyboard,
  LoaderCircle,
  ScanLine,
  Smartphone,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  isMlKitBarcodeSupported,
  isNativePlatform,
  prewarmMlKitBarcode,
  scanBarcodeWithMlKit,
} from "@/lib/native-mlkit-barcode";
import {
  detectBarcodeFromImageFile,
  ensureBarcodeDetector,
  hasNativeBarcodeDetector,
  PACK_SCAN_FORMATS,
} from "@/lib/ensure-barcode-detector";

type Props = {
  onDetected: (code: string) => void;
  active?: boolean;
};

export function BarcodeScanner({ onDetected, active = true }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);
  const frameSkipRef = useRef(0);
  const lastCodeRef = useRef("");
  const detectingRef = useRef(false);
  const [detectorReady, setDetectorReady] = useState<boolean | null>(null);
  const [nativeMlKit, setNativeMlKit] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const [cameraOn, setCameraOn] = useState(false);
  const [nativeBusy, setNativeBusy] = useState(false);
  const [polyfillBusy, setPolyfillBusy] = useState(false);

  const stopCamera = useCallback(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setCameraOn(false);
  }, []);

  const startNativeMlKit = useCallback(async () => {
    setError(null);
    setInfo(null);
    setNativeBusy(true);
    try {
      const code = await scanBarcodeWithMlKit("fast");
      if (code) onDetected(code);
      else setError("No barcode or QR detected. Try again or type the code.");
    } catch (e: any) {
      setError(e?.message || "Native ML Kit scan failed.");
    } finally {
      setNativeBusy(false);
    }
  }, [onDetected]);

  const startCamera = useCallback(async () => {
    setError(null);
    setInfo(null);

    if (isNativePlatform()) {
      const ok = await isMlKitBarcodeSupported();
      if (ok) {
        await startNativeMlKit();
        return;
      }
    }

    setPolyfillBusy(true);
    const ready = await ensureBarcodeDetector();
    setPolyfillBusy(false);
    setDetectorReady(ready);

    if (!ready || !window.BarcodeDetector) {
      setInfo(
        "Live camera decode is limited on this browser. Type the barcode, paste a QR URL, or upload a pack photo.",
      );
      return;
    }

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setInfo(
          "No camera API in this browser. Type the barcode, paste QR text, or upload a photo.",
        );
        return;
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280, max: 1280 },
          height: { ideal: 720, max: 720 },
          frameRate: { ideal: 24, max: 30 },
        },
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play();
      setCameraOn(true);

      const detector = new window.BarcodeDetector!({ formats: PACK_SCAN_FORMATS });

      const tick = async () => {
        if (!videoRef.current || videoRef.current.readyState < 2) {
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        frameSkipRef.current = (frameSkipRef.current + 1) % 3;
        if (frameSkipRef.current !== 0 || detectingRef.current) {
          rafRef.current = requestAnimationFrame(tick);
          return;
        }
        detectingRef.current = true;
        try {
          const codes = await detector.detect(videoRef.current);
          if (codes.length) {
            const value = String(codes[0].rawValue || "").trim();
            if (value && value !== lastCodeRef.current) {
              lastCodeRef.current = value;
              onDetected(value);
            }
          }
        } catch {
          /* frame skip */
        } finally {
          detectingRef.current = false;
        }
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch (e: any) {
      setError(
        e?.name === "NotAllowedError"
          ? "Camera permission denied. Allow camera access, type the code, or upload a photo."
          : e?.message || "Could not open camera. Type the code or upload a photo.",
      );
      setCameraOn(false);
    }
  }, [onDetected, startNativeMlKit]);

  const onPickImage = useCallback(
    async (file: File | null) => {
      if (!file) return;
      setError(null);
      setInfo(null);
      setPolyfillBusy(true);
      try {
        const value = await detectBarcodeFromImageFile(file, PACK_SCAN_FORMATS);
        if (value) onDetected(value);
        else
          setError(
            "No barcode or QR found in that image. Use a sharp photo of the pack code or type it below.",
          );
      } catch (e: any) {
        setError(e?.message || "Could not read barcode from image.");
      } finally {
        setPolyfillBusy(false);
      }
    },
    [onDetected],
  );

  useEffect(() => {
    setDetectorReady(hasNativeBarcodeDetector());
    void ensureBarcodeDetector().then(setDetectorReady);
    void isMlKitBarcodeSupported().then(setNativeMlKit);
    void prewarmMlKitBarcode();
    return () => stopCamera();
  }, [stopCamera]);

  useEffect(() => {
    if (!active) stopCamera();
  }, [active, stopCamera]);

  return (
    <div className="space-y-4">
      <div className="relative overflow-hidden rounded-2xl border bg-black aspect-[3/4] max-h-[60vh] mx-auto w-full max-w-md">
        <video
          ref={videoRef}
          className="h-full w-full object-cover"
          playsInline
          muted
        />
        {!cameraOn && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-900/90 text-white p-6 text-center">
            <ScanLine className="h-12 w-12 text-teal-400" />
            <p className="text-sm text-slate-200">
              Scan a pack barcode or QR (EAN-13 / QR / Data Matrix)
            </p>
            <p className="text-xs text-slate-400 max-w-xs">
              On a laptop, typing the digits or uploading a photo is often
              easier than the webcam.
            </p>
            {nativeMlKit && (
              <p className="text-xs text-teal-300/90 flex items-center gap-1">
                <Smartphone className="h-3.5 w-3.5" />
                Native ML Kit (barcode + QR)
              </p>
            )}
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button
                type="button"
                onClick={() => void startCamera()}
                disabled={nativeBusy || polyfillBusy}
                className="bg-teal-600 hover:bg-teal-700"
              >
                {nativeBusy || polyfillBusy ? (
                  <>
                    <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                    Preparing…
                  </>
                ) : (
                  <>
                    <Camera className="mr-2 h-4 w-4" />
                    {nativeMlKit ? "Scan with ML Kit" : "Start camera"}
                  </>
                )}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={polyfillBusy}
                onClick={() => fileRef.current?.click()}
              >
                <Image className="mr-2 h-4 w-4" />
                Upload photo
              </Button>
            </div>
          </div>
        )}
        {cameraOn && (
          <>
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="h-28 w-[80%] max-w-xs rounded-xl border-2 border-teal-400/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
            </div>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="absolute top-3 right-3"
              onClick={stopCamera}
            >
              <X className="h-4 w-4" />
            </Button>
          </>
        )}
      </div>

      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0] || null;
          void onPickImage(f);
          e.target.value = "";
        }}
      />

      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {info && !error && (
        <Alert>
          <AlertDescription>{info}</AlertDescription>
        </Alert>
      )}

      {detectorReady === false && !nativeMlKit && (
        <p className="text-xs text-muted-foreground text-center">
          Live webcam decoding needs the barcode polyfill or a browser with
          BarcodeDetector. You can always type the number or upload a photo.
        </p>
      )}

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const v = manual.trim();
          if (v) onDetected(v);
        }}
      >
        <div className="relative flex-1">
          <Keyboard className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            placeholder="Type EAN digits, QR text, or a product name…"
            className="pl-9 rounded-xl"
            inputMode="text"
            autoComplete="off"
            autoFocus
          />
        </div>
        <Button type="submit" className="rounded-xl bg-teal-700 hover:bg-teal-800">
          Look up
        </Button>
      </form>
    </div>
  );
}

export function BarcodeLookupBusy() {
  return (
    <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
      <LoaderCircle className="h-4 w-4 animate-spin" />
      Searching encyclopedia…
    </div>
  );
}
