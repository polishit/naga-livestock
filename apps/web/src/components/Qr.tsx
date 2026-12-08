import { Camera, CameraOff, Download, Loader2, Printer, SwitchCamera } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { qrLink } from '@livestock/shared';
import { Button, Dialog } from './ui';

/** The link a printed QR holds: any phone camera opens the system on it. */
export const linkFor = (code: string) => qrLink(window.location.origin, code);

/** Makes the QR picture (a PNG data URL) for a code. */
export function useQrDataUrl(code: string | null | undefined, size = 240) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (!code) return;
    void import('qrcode').then((QR) =>
      QR.toDataURL(linkFor(code), { margin: 1, width: size, errorCorrectionLevel: 'M' })
        .then((u) => live && setUrl(u))
        .catch(() => live && setUrl(null)),
    );
    return () => {
      live = false;
    };
  }, [code, size]);
  return url;
}

export function QrImage({
  code,
  size = 160,
  className,
}: {
  code: string;
  size?: number;
  className?: string;
}) {
  const url = useQrDataUrl(code, size * 2);
  return url ? (
    <img src={url} width={size} height={size} alt={`QR code ${code}`} className={className} />
  ) : (
    <div
      style={{ width: size, height: size }}
      className={`flex items-center justify-center bg-slate-50 ${className ?? ''}`}
    >
      <Loader2 className="h-5 w-5 animate-spin text-slate-400" />
    </div>
  );
}

/** Saves the QR picture as a PNG file. */
export async function downloadQr(code: string, name?: string) {
  const QR = await import('qrcode');
  const url = await QR.toDataURL(linkFor(code), { margin: 2, width: 600, errorCorrectionLevel: 'M' });
  const a = document.createElement('a');
  a.href = url;
  a.download = `${name ?? code}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Opens the print page for labels (blank tags, animals, a farm's animals or an owner's card). */
export function openPrint(params: Record<string, string | number | (string | number)[]>) {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) p.set(k, Array.isArray(v) ? v.join(',') : String(v));
  window.open(`/print?${p.toString()}`, '_blank');
}

/** A QR with Print and Download buttons (animal page, owner page, owner app). */
export function QrCard({
  code,
  caption,
  print,
  fileName,
}: {
  code: string;
  caption?: string;
  print?: Record<string, string | number>;
  fileName?: string;
}) {
  return (
    <div className="flex flex-col items-center gap-2 text-center">
      <QrImage code={code} size={150} className="rounded-md border border-slate-200 bg-white p-1" />
      <p className="font-mono text-[15px] font-semibold text-slate-900">{code}</p>
      {caption && <p className="text-[12.5px] text-slate-500">{caption}</p>}
      <div className="flex flex-wrap justify-center gap-2">
        {print && (
          <Button size="sm" variant="outline" onClick={() => openPrint(print)}>
            <Printer /> Print
          </Button>
        )}
        <Button size="sm" variant="outline" onClick={() => void downloadQr(code, fileName)}>
          <Download /> Download
        </Button>
      </div>
    </div>
  );
}

/**
 * Reads QR codes with the phone or laptop camera. Gives back the text in the code (a link or a
 * plain code); the caller looks it up.
 */
export function CameraScanner({
  open,
  onOpenChange,
  onCode,
  title = 'Scan QR Code',
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onCode: (text: string) => void;
  title?: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const scanner = useRef<{
    stop: () => void;
    destroy: () => void;
    setCamera: (id: string) => Promise<void>;
  } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [cams, setCams] = useState<{ id: string; label: string }[]>([]);
  const [camIdx, setCamIdx] = useState(0);
  const done = useRef(false);

  useEffect(() => {
    if (!open) return;
    done.current = false;
    setProblem(null);
    if (!window.isSecureContext) {
      setProblem(
        'The camera only works on a secure (https) address. Open the system with https:// and try again.',
      );
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setProblem('This browser cannot use the camera. Type the code instead.');
      return;
    }
    let cancelled = false;
    setStarting(true);
    // Wait for the dialog to put the video on the page.
    const t = setTimeout(async () => {
      try {
        const { default: QrScanner } = await import('qr-scanner');
        if (cancelled || !video.current) return;
        const s = new QrScanner(
          video.current,
          (r) => {
            if (done.current || !r.data) return;
            done.current = true;
            navigator.vibrate?.(80);
            onCode(r.data);
            onOpenChange(false);
          },
          {
            preferredCamera: 'environment',
            highlightScanRegion: true,
            highlightCodeOutline: true,
            returnDetailedScanResult: true,
          },
        );
        scanner.current = s;
        await s.start();
        if (cancelled) return;
        const list = await QrScanner.listCameras(true).catch(() => []);
        setCams(list);
      } catch (e) {
        const msg = String((e as Error)?.message ?? e);
        setProblem(
          /denied|NotAllowed|permission/i.test(msg)
            ? 'The camera is blocked. Allow the camera for this site in the browser settings, then try again.'
            : /no camera|NotFound|Requested device not found/i.test(msg)
              ? 'No camera was found on this device. Type the code instead.'
              : 'The camera could not start. Close other apps using the camera, or type the code instead.',
        );
      } finally {
        if (!cancelled) setStarting(false);
      }
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(t);
      scanner.current?.stop();
      scanner.current?.destroy();
      scanner.current = null;
      setStarting(false);
    };
    // onCode and onOpenChange change on each render of the parent; the scanner keeps the first.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const switchCam = async () => {
    if (cams.length < 2 || !scanner.current) return;
    const next = (camIdx + 1) % cams.length;
    setCamIdx(next);
    await scanner.current.setCamera(cams[next].id).catch(() => undefined);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title} size="sm" guardChanges={false}>
      {problem ? (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <CameraOff className="h-10 w-10 text-slate-400" />
          <p className="text-[14.5px] text-slate-700">{problem}</p>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="relative overflow-hidden rounded-lg bg-black">
            <video ref={video} className="aspect-square w-full object-cover" muted playsInline />
            {starting && (
              <div className="absolute inset-0 flex items-center justify-center text-white">
                <Loader2 className="h-8 w-8 animate-spin" />
              </div>
            )}
          </div>
          <div className="flex items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-[13px] text-slate-600">
              <Camera className="h-4 w-4" /> Point the camera at the QR code.
            </p>
            {cams.length > 1 && (
              <Button size="sm" variant="outline" onClick={() => void switchCam()}>
                <SwitchCamera /> Switch
              </Button>
            )}
          </div>
        </div>
      )}
    </Dialog>
  );
}

/** A small camera button that fills a field from a QR code (ear tag field, chip field…). */
export function CameraButton({
  onCode,
  label = 'Scan with camera',
}: {
  onCode: (text: string) => void;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)} aria-label={label} title={label}>
        <Camera />
      </Button>
      <CameraScanner open={open} onOpenChange={setOpen} onCode={onCode} />
    </>
  );
}
