import { useCallback, useEffect, useRef, useState } from 'react';

export type CameraFacing = 'environment' | 'user';
export type CameraStatus = 'idle' | 'starting' | 'active' | 'simulated' | 'error';

interface ZoomCapability {
  min: number;
  max: number;
  step?: number;
}

export function useCamera() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const zoomCapRef = useRef<ZoomCapability | null>(null);
  const [facing, setFacing] = useState<CameraFacing>('environment');
  const [status, setStatus] = useState<CameraStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [hardwareZoom, setHardwareZoom] = useState<number>(1);
  const [supportsHardwareZoom, setSupportsHardwareZoom] = useState<boolean>(false);

  const readTrackZoomCapability = useCallback((stream: MediaStream | null) => {
    zoomCapRef.current = null;
    setSupportsHardwareZoom(false);
    setHardwareZoom(1);
    if (!stream) return;
    const track = stream.getVideoTracks()[0];
    if (!track || typeof track.getCapabilities !== 'function') return;
    try {
      const caps = track.getCapabilities() as MediaTrackCapabilities & { zoom?: ZoomCapability };
      if (caps.zoom && Number.isFinite(caps.zoom.max) && caps.zoom.max > 1.05) {
        zoomCapRef.current = caps.zoom;
        setSupportsHardwareZoom(true);
      }
    } catch {
      // ignore unsupported browsers
    }
  }, []);

  /**
   * Requests real native camera lens zoom when supported by the phone hardware.
   * Returns the hardware zoom factor applied so the UI only applies residual CSS digital zoom.
   */
  const applyOpticalZoom = useCallback(async (targetZoom: number) => {
    const cap = zoomCapRef.current;
    const stream = streamRef.current;
    const track = stream?.getVideoTracks()[0];
    if (!cap || !track || typeof track.applyConstraints !== 'function') {
      setHardwareZoom(1);
      return 1;
    }
    const clamped = Math.max(cap.min, Math.min(cap.max, targetZoom));
    try {
      await track.applyConstraints({
        advanced: [{ zoom: clamped } as MediaTrackConstraintSet],
      });
      setHardwareZoom(clamped);
      return clamped;
    } catch {
      setHardwareZoom(1);
      return 1;
    }
  }, []);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    zoomCapRef.current = null;
    setHardwareZoom(1);
    setSupportsHardwareZoom(false);
  }, []);

  const startCamera = useCallback(
    async (requestedFacing?: CameraFacing) => {
      const targetFacing = requestedFacing ?? facing;
      stopCamera();
      setStatus('starting');
      setErrorMessage(null);

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setStatus('simulated');
        setErrorMessage('Câmera indisponível neste dispositivo. Usando arena virtual.');
        return false;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.playsInline = true;
          videoRef.current.muted = true;
          await videoRef.current.play().catch(() => {});
        }
        readTrackZoomCapability(stream);
        setFacing(targetFacing);
        setStatus('active');
        return true;
      } catch {
        // Fallback smoothly to front/any camera before entering simulated mode
        if (targetFacing === 'environment') {
          try {
            const fallback = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
            streamRef.current = fallback;
            if (videoRef.current) {
              videoRef.current.srcObject = fallback;
              videoRef.current.playsInline = true;
              videoRef.current.muted = true;
              await videoRef.current.play().catch(() => {});
            }
            readTrackZoomCapability(fallback);
            setFacing('user');
            setStatus('active');
            return true;
          } catch {
            // Fall through to simulated arena
          }
        }
        setStatus('simulated');
        setErrorMessage('Permissão da câmera negada. Jogando com arena simulada.');
        return false;
      }
    },
    [facing, readTrackZoomCapability, stopCamera],
  );

  const flipCamera = useCallback(async () => {
    const next: CameraFacing = facing === 'environment' ? 'user' : 'environment';
    await startCamera(next);
  }, [facing, startCamera]);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  return {
    videoRef,
    facing,
    status,
    errorMessage,
    startCamera,
    stopCamera,
    flipCamera,
    applyOpticalZoom,
    hardwareZoom,
    supportsHardwareZoom,
    isMirrored: facing === 'user',
    isSimulated: status === 'simulated' || status === 'error',
  };
}
