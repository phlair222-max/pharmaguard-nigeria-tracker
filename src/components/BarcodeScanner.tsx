// =====================================================================
// STEP 37d-2c: the camera barcode scanner, rebuilt so it reads on every phone.
// Before, the camera showed but often never read anything:
//   * iPhones and computers used a backup reader that was started in a way
//     that could wait forever for the video to "start again", and that
//     stopped reading for good, silently, after one unexpected error;
//   * the whole picture was read at ordinary video quality, without asking
//     the phone to keep focusing, so small pack barcodes were never sharp.
// Now one loop runs on every phone: it asks for a sharper picture and
// continuous focus, reads the box in the middle (and, in turn, the whole
// picture and the box turned sideways), and keeps trying until a code is
// read or the window is closed. It uses the phone's own reader when that
// knows both ordinary barcodes and the square GS1 code (Android), and the
// ZXing reader everywhere (iPhone, computers) — both already in the app.
// The square code (GS1 DataMatrix) is returned as read; the pages work out
// its product number, batch and expiry (src/lib/gs1.ts).
// =====================================================================
import { useEffect, useRef, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScanLine, CameraOff, RefreshCw, Upload, ImageIcon, Flashlight, FlashlightOff } from "lucide-react";
import { toast } from "sonner";

interface BarcodeScannerProps {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onScanned: (barcode: string) => void;
  title?: string;
}

// ── Readers ────────────────────────────────────────────────────────────
type Decoder = { name: "native" | "zxing"; decode: (canvas: HTMLCanvasElement, invert?: boolean) => Promise<string | null> };

const NATIVE_FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf", "qr_code", "data_matrix"];

let zxingPromise: Promise<Decoder> | null = null;
function zxingDecoder(): Promise<Decoder> {
  if (!zxingPromise) {
    zxingPromise = import("@zxing/library").then((z) => {
      const hints = new Map<any, any>();
      hints.set(z.DecodeHintType.POSSIBLE_FORMATS, [
        z.BarcodeFormat.EAN_13, z.BarcodeFormat.EAN_8, z.BarcodeFormat.UPC_A, z.BarcodeFormat.UPC_E,
        z.BarcodeFormat.CODE_128, z.BarcodeFormat.CODE_39, z.BarcodeFormat.ITF,
        z.BarcodeFormat.QR_CODE, z.BarcodeFormat.DATA_MATRIX,
      ]);
      hints.set(z.DecodeHintType.TRY_HARDER, true);
      const reader = new z.MultiFormatReader();
      reader.setHints(hints);
      return {
        name: "zxing" as const,
        // the picture's grey levels, read once per attempt (invert = light code on a dark pack)
        decode: async (canvas: HTMLCanvasElement, invert = false) => {
          try {
            const ctx = canvas.getContext("2d", { willReadFrequently: true } as any) as CanvasRenderingContext2D | null;
            if (!ctx || !canvas.width || !canvas.height) return null;
            const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const lum = new Uint8ClampedArray(canvas.width * canvas.height);
            for (let i = 0, j = 0; j < lum.length; i += 4, j++) {
              const v = (306 * data[i] + 601 * data[i + 1] + 117 * data[i + 2] + 0x200) >> 10;
              lum[j] = invert ? 255 - v : v;
            }
            const bitmap = new z.BinaryBitmap(new z.HybridBinarizer(new z.RGBLuminanceSource(lum, canvas.width, canvas.height)));
            return reader.decodeWithState(bitmap).getText();
          } catch {
            return null; // nothing readable in this picture: the loop tries the next one
          }
        },
      };
    });
    zxingPromise.catch(() => { zxingPromise = null; });
  }
  return zxingPromise;
}

async function nativeDecoder(): Promise<Decoder | null> {
  const BD = (window as any).BarcodeDetector;
  if (!BD) return null;
  try {
    const supported: string[] = typeof BD.getSupportedFormats === "function" ? await BD.getSupportedFormats() : [];
    const formats = NATIVE_FORMATS.filter((f) => supported.includes(f));
    // only when the phone's own reader knows the usual barcode AND the square code
    if (!formats.includes("ean_13") || !formats.includes("data_matrix")) return null;
    const detector = new BD({ formats });
    return {
      name: "native",
      decode: async (canvas: HTMLCanvasElement) => {
        const found = await detector.detect(canvas);
        return found?.[0]?.rawValue ?? null;
      },
    };
  } catch {
    return null;
  }
}

// which part of the picture each attempt reads, in turn. The phone's own
// reader turns codes itself; ZXing also gets the box turned sideways.
type Area = "middle" | "whole" | "sideways";
const AREAS_NATIVE: Area[] = ["middle", "middle", "whole"];
const AREAS_ZXING: Area[] = ["middle", "middle", "whole", "middle", "sideways"];
const MAX_SIDE = 1280;

/** copies one area of the current video picture onto the canvas; false = no picture yet */
function grab(video: HTMLVideoElement, canvas: HTMLCanvasElement, area: Area): boolean {
  const vw = video.videoWidth, vh = video.videoHeight;
  if (!vw || !vh) return false;
  let sx = 0, sy = 0, sw = vw, sh = vh;
  if (area !== "whole") { // the box drawn in the middle of the screen (70% wide, 50% high)
    sw = Math.round(vw * 0.7); sh = Math.round(vh * 0.5);
    sx = Math.round((vw - sw) / 2); sy = Math.round((vh - sh) / 2);
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const dw = Math.max(1, Math.round(sw * scale)), dh = Math.max(1, Math.round(sh * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true } as any) as CanvasRenderingContext2D | null;
  if (!ctx) return false;
  if (area === "sideways") { // a barcode held upright
    canvas.width = dh; canvas.height = dw;
    ctx.save(); ctx.translate(dh, 0); ctx.rotate(Math.PI / 2);
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh);
    ctx.restore();
  } else {
    canvas.width = dw; canvas.height = dh;
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, dw, dh);
  }
  return true;
}

function waitFor<T>(get: () => T | null | undefined, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const step = () => {
      const v = get();
      if (v) return resolve(v);
      if (Date.now() - t0 > ms) return resolve(null);
      setTimeout(step, 50);
    };
    step();
  });
}

export function BarcodeScanner({ open, onOpenChange, onScanned, title = "Scan Barcode" }: BarcodeScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const runRef = useRef(0); // each start of the camera gets a number; a stopped run ends its loop
  const loggedRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [tab, setTab] = useState<"camera" | "upload">("camera");
  const [uploadPreview, setUploadPreview] = useState<string | null>(null);
  const [uploadProcessing, setUploadProcessing] = useState(false);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  // the latest page callbacks (the loop started earlier must not use old ones)
  const onScannedRef = useRef(onScanned);
  const onOpenChangeRef = useRef(onOpenChange);
  onScannedRef.current = onScanned;
  onOpenChangeRef.current = onOpenChange;

  const stopCamera = () => {
    runRef.current++;
    if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    if (streamRef.current) { streamRef.current.getTracks().forEach((t) => t.stop()); streamRef.current = null; }
    if (videoRef.current) videoRef.current.srcObject = null;
    setScanning(false);
    setTorchOn(false);
  };

  const found = (text: string) => {
    stopCamera();
    try { navigator.vibrate?.(60); } catch { /* not on this phone */ }
    onScannedRef.current(text);
    onOpenChangeRef.current(false);
  };

  const startCamera = async (facing: "environment" | "user") => {
    stopCamera();
    setError(null);
    setTorchAvailable(false);
    const run = ++runRef.current;
    let stream: MediaStream;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error("no camera access"), { name: "NotSupportedError" });
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
    } catch (e: any) {
      if (run !== runRef.current) return;
      if (e?.name === "NotAllowedError") setError("Camera permission denied. Allow the camera for this site in the browser settings, or use the Upload tab.");
      else if (e?.name === "NotFoundError") setError("No camera found. Use the Upload tab.");
      else setError("Could not start camera. Use the Upload tab.");
      return;
    }
    if (run !== runRef.current) { stream.getTracks().forEach((t) => t.stop()); return; } // closed meanwhile
    streamRef.current = stream;

    // keep focusing (where the phone allows it) and offer the torch if there is one
    const track = stream.getVideoTracks()[0];
    try {
      const caps: any = (track as any)?.getCapabilities?.() ?? {};
      if (Array.isArray(caps.focusMode) && caps.focusMode.includes("continuous")) {
        await track.applyConstraints({ advanced: [{ focusMode: "continuous" }] } as any);
      }
      setTorchAvailable(!!caps.torch);
    } catch { /* the phone keeps its own focus */ }

    // the video appears with the window: wait for it
    const video = await waitFor(() => videoRef.current, 3000);
    if (run !== runRef.current) return;
    if (!video) { stopCamera(); setError("Could not start camera. Use the Upload tab."); return; }
    video.srcObject = stream;
    video.muted = true;
    try { await video.play(); } catch { /* frames still arrive on most phones */ }
    if (run !== runRef.current) return;
    setScanning(true);

    const decoders: Decoder[] = [];
    const native = await nativeDecoder();
    if (native) decoders.push(native);
    try { decoders.push(await zxingDecoder()); } catch { /* the phone's own reader only */ }
    if (run !== runRef.current) return;
    if (decoders.length === 0) { stopCamera(); setError("Camera scanning is not supported on this browser. Use the Upload tab."); return; }

    const canvas = document.createElement("canvas");
    const hasNative = decoders[0].name === "native";
    const zx = decoders.find((d) => d.name === "zxing");
    let attempt = 0;
    const tick = async () => {
      if (run !== runRef.current) return;
      try {
        if (video.readyState >= 2 && video.videoWidth > 0) {
          attempt++;
          // with the phone's own reader: it reads most pictures, ZXing every sixth as a back-up;
          // without it: ZXing every time (and, now and then, a light code on a dark pack)
          const useZx = !!zx && (!hasNative || attempt % 6 === 0);
          const areas = useZx ? AREAS_ZXING : AREAS_NATIVE;
          const area = areas[attempt % areas.length];
          const dec = useZx ? zx! : decoders[0];
          if (grab(video, canvas, area)) {
            const text = await dec.decode(canvas, useZx && attempt % 7 === 0);
            if (text && run === runRef.current) { found(text); return; }
          }
        }
      } catch (e) {
        // never stop because of one bad picture
        if (!loggedRef.current) { loggedRef.current = true; console.warn("[scanner]", e); }
      }
      if (run === runRef.current) timerRef.current = window.setTimeout(tick, 120);
    };
    void tick();
  };

  const switchCamera = () => {
    const next = facingMode === "environment" ? "user" : "environment";
    setFacingMode(next);
    void startCamera(next);
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: !torchOn }] } as any);
      setTorchOn(!torchOn);
    } catch {
      toast.error("The torch cannot be switched on here");
    }
  };

  // ── Image upload decode: the phone's reader, then ZXing (reads the square code too), then Quagga2 ──
  const decodeImageFile = async (file: File) => {
    setUploadProcessing(true);
    setError(null);

    const dataUrl = await new Promise<string>((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result as string);
      fr.onerror = rej;
      fr.readAsDataURL(file);
    });
    setUploadPreview(dataUrl);

    try {
      // 1. Try native BarcodeDetector first (Chrome/Android — instant)
      if ("BarcodeDetector" in window) {
        try {
          const detector = new (window as any).BarcodeDetector({
            formats: ["ean_13", "ean_8", "code_128", "code_39", "qr_code", "upc_a", "upc_e", "itf", "data_matrix"],
          });
          const img = new Image();
          await new Promise<void>((res) => { img.onload = () => res(); img.src = dataUrl; });
          const barcodes = await detector.detect(img);
          if (barcodes.length > 0) {
            setUploadProcessing(false);
            toast.success("Code read");
            onScanned(barcodes[0].rawValue); onOpenChange(false); return;
          }
        } catch (e) { console.warn("BarcodeDetector:", e); }
      }

      // 2. STEP 37d-2c: ZXing on the photo (whole, then the middle) — it also reads the square code
      try {
        const zx = await zxingDecoder();
        const img = new Image();
        await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error("image")); img.src = dataUrl; });
        for (const crop of [0, 0.2]) {
          const canvas = document.createElement("canvas");
          const sw = img.naturalWidth * (1 - crop * 2), sh = img.naturalHeight * (1 - crop * 2);
          const scale = Math.min(1, 2000 / Math.max(sw, sh));
          canvas.width = Math.max(1, Math.round(sw * scale)); canvas.height = Math.max(1, Math.round(sh * scale));
          const ctx = canvas.getContext("2d");
          if (!ctx) break;
          ctx.drawImage(img, img.naturalWidth * crop, img.naturalHeight * crop, sw, sh, 0, 0, canvas.width, canvas.height);
          const text = (await zx.decode(canvas)) ?? (await zx.decode(canvas, true));
          if (text) {
            setUploadProcessing(false);
            toast.success("Code read");
            onScanned(text); onOpenChange(false); return;
          }
        }
      } catch (e) { console.warn("ZXing:", e); }

      // 3. Quagga2 — try original, inverted, and cropped versions
      const Quagga = (await import("@ericblade/quagga2")).default;

      // Helper: run Quagga on a dataUrl
      const tryQuagga = (src: string, size: number): Promise<string | null> =>
        new Promise((resolve) => {
          Quagga.decodeSingle(
            { src, numOfWorkers: 0, inputStream: { size }, decoder: { readers: ["ean_reader","ean_8_reader","code_128_reader","code_39_reader","upc_reader","upc_e_reader","i2of5_reader","code_93_reader"] }, locate: true },
            (res) => resolve(res?.codeResult?.code ?? null)
          );
        });

      // Helper: preprocess image on canvas and return new dataUrl
      const preprocessImage = async (src: string, invert: boolean, cropFraction?: number): Promise<string> => {
        const img = new Image();
        await new Promise<void>((res) => { img.onload = () => res(); img.src = src; });
        const canvas = document.createElement("canvas");
        let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
        if (cropFraction) {
          sx = sw * cropFraction; sy = sh * cropFraction;
          sw = sw * (1 - cropFraction * 2); sh = sh * (1 - cropFraction * 2);
        }
        canvas.width = sw; canvas.height = sh;
        const ctx = canvas.getContext("2d")!;
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
        if (invert) {
          const d = ctx.getImageData(0, 0, sw, sh);
          for (let i = 0; i < d.data.length; i += 4) {
            d.data[i] = 255 - d.data[i];
            d.data[i+1] = 255 - d.data[i+1];
            d.data[i+2] = 255 - d.data[i+2];
          }
          ctx.putImageData(d, 0, 0);
        }
        return canvas.toDataURL("image/png");
      };

      // Try: original → inverted → cropped 15% → cropped+inverted
      const attempts: Array<[boolean, number?]> = [
        [false, undefined],
        [true, undefined],
        [false, 0.15],
        [true, 0.15],
        [false, 0.25],
        [true, 0.25],
      ];

      for (const [invert, crop] of attempts) {
        const processed = await preprocessImage(dataUrl, invert, crop);
        const r = await tryQuagga(processed, 800) ?? await tryQuagga(processed, 1600);
        if (r) {
          setUploadProcessing(false);
          toast.success(`Barcode: ${r}`);
          onScanned(r); onOpenChange(false); return;
        }
      }

      setUploadProcessing(false);
      setError("Could not read a code. Try a clearer photo — the code fills most of the picture, good light, no glare.");

    } catch (e: any) {
      console.error("Decode error:", e);
      setUploadProcessing(false);
      setError("Decode failed: " + (e?.message || "unknown error"));
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) { toast.error("Please select an image file"); return; }
    decodeImageFile(file);
    e.target.value = "";
  };

  useEffect(() => {
    if (open && tab === "camera") void startCamera(facingMode);
    else stopCamera();
    if (!open) { setError(null); setUploadPreview(null); setUploadProcessing(false); }
    return () => stopCamera();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab]);

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) stopCamera(); onOpenChange(o); }}>
      <DialogContent className="max-w-sm p-0 overflow-hidden">
        <DialogHeader className="px-4 pt-4 pb-2">
          <DialogTitle className="flex items-center gap-2 text-base">
            <ScanLine className="h-4 w-4 text-primary" />
            {title}
          </DialogTitle>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(v) => setTab(v as "camera" | "upload")} className="w-full">
          <TabsList className="w-full rounded-none border-b grid grid-cols-2 h-9">
            <TabsTrigger value="camera" className="text-xs">📷 Camera</TabsTrigger>
            <TabsTrigger value="upload" className="text-xs">🖼️ Upload Image</TabsTrigger>
          </TabsList>

          {/* Camera tab */}
          <TabsContent value="camera" className="mt-0">
            <div className="relative bg-black" style={{ aspectRatio: "4/3" }}>
              <video ref={videoRef} className="w-full h-full object-cover" muted playsInline autoPlay />
              {scanning && !error && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  {/* STEP 37d-2c: the box matches the area read most often (70% wide, 50% high) */}
                  <div className="relative" style={{ width: "70%", height: "50%" }}>
                    <div className="absolute top-0 left-0 w-6 h-6 border-t-2 border-l-2 border-primary rounded-tl" />
                    <div className="absolute top-0 right-0 w-6 h-6 border-t-2 border-r-2 border-primary rounded-tr" />
                    <div className="absolute bottom-0 left-0 w-6 h-6 border-b-2 border-l-2 border-primary rounded-bl" />
                    <div className="absolute bottom-0 right-0 w-6 h-6 border-b-2 border-r-2 border-primary rounded-br" />
                    <div className="absolute left-1 right-1 h-0.5 bg-primary/80 animate-bounce" style={{ top: "50%" }} />
                  </div>
                  <div className="absolute bottom-3 left-0 right-0 text-center">
                    <span className="text-xs text-white/90 bg-black/50 px-2 py-1 rounded">Code inside the box, 15–20 cm away, good light</span>
                  </div>
                </div>
              )}
              {error && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/80 gap-3 p-4">
                  <CameraOff className="h-10 w-10 text-destructive" />
                  <p className="text-center text-sm text-white">{error}</p>
                  <Button size="sm" variant="outline" onClick={() => startCamera(facingMode)}>Try again</Button>
                </div>
              )}
            </div>
            <div className="flex items-center justify-between px-4 py-3">
              <p className="text-xs text-muted-foreground">{scanning ? "Scanning…" : "Camera stopped"}</p>
              <div className="flex gap-2">
                {torchAvailable && (
                  <Button size="sm" variant="outline" onClick={toggleTorch} title={torchOn ? "Torch off" : "Torch on"}>
                    {torchOn ? <FlashlightOff className="h-3.5 w-3.5" /> : <Flashlight className="h-3.5 w-3.5" />}
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={switchCamera}>
                  <RefreshCw className="h-3.5 w-3.5 mr-1" /> Flip
                </Button>
                <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
              </div>
            </div>
          </TabsContent>

          {/* Upload tab */}
          <TabsContent value="upload" className="mt-0 px-4 py-4">
            <input ref={fileInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={handleFileChange} />

            {!uploadPreview && !uploadProcessing && (
              <div
                className="border-2 border-dashed border-muted-foreground/30 rounded-lg p-8 flex flex-col items-center gap-3 cursor-pointer hover:border-primary/50 transition-colors"
                onClick={() => fileInputRef.current?.click()}
              >
                <ImageIcon className="h-10 w-10 text-muted-foreground/50" />
                <div className="text-center">
                  <p className="text-sm font-medium">Tap to snap or upload</p>
                  <p className="text-xs text-muted-foreground mt-1">Take a photo or select from gallery</p>
                </div>
                <Button size="sm" variant="outline" className="mt-1">
                  <Upload className="h-3.5 w-3.5 mr-1" /> Choose Image
                </Button>
              </div>
            )}

            {uploadProcessing && (
              <div className="flex flex-col items-center gap-3 py-8">
                <div className="h-8 w-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                <p className="text-sm text-muted-foreground">Reading barcode…</p>
              </div>
            )}

            {uploadPreview && !uploadProcessing && (
              <div className="flex flex-col items-center gap-3">
                <img src={uploadPreview} alt="Uploaded" className="max-h-48 rounded-lg object-contain border" />
                {error && <p className="text-sm text-destructive text-center">{error}</p>}
                <div className="flex gap-2 w-full">
                  <Button size="sm" variant="outline" className="flex-1"
                    onClick={() => { setUploadPreview(null); setError(null); fileInputRef.current?.click(); }}>
                    Try another image
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
                </div>
              </div>
            )}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
