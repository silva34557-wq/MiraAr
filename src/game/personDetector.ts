import { FilesetResolver, ObjectDetector } from '@mediapipe/tasks-vision';

export type PersonDetectorStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface DetectedPersonBox {
  /** Normalized [0..1] bounding box matching visible viewport crop */
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  score: number;
}

const WASM_CDN = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/latest/efficientdet_lite0.tflite';

/**
 * Lightweight browser-native neural person detector powered by MediaPipe EfficientDet-Lite0.
 * Detects human silhouettes regardless of shirt color, lighting, or dark indoor rooms.
 */
export class PersonDetector {
  private detector: ObjectDetector | null = null;
  private status: PersonDetectorStatus = 'idle';
  private initPromise: Promise<void> | null = null;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private lastDetectMs = 0;
  private lastVideoTs = 0;
  private lastBoxes: DetectedPersonBox[] = [];
  private retries = 0;
  private lastFailAt = 0;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = 256;
    this.canvas.height = 320;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: false });
  }

  public getStatus(): PersonDetectorStatus {
    return this.status;
  }

  public ensureLoaded(): void {
    if (this.status === 'ready' || this.status === 'loading') return;
    if (this.initPromise) return;
    if (this.status === 'error') {
      if (this.retries >= 3 || Date.now() - this.lastFailAt < 4000) return;
    }
    this.status = 'loading';
    this.initPromise = this.loadInternal();
  }

  private async loadInternal(): Promise<void> {
    try {
      const fileset = await FilesetResolver.forVisionTasks(WASM_CDN);
      try {
        this.detector = await ObjectDetector.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: MODEL_URL,
            delegate: 'GPU',
          },
          scoreThreshold: 0.34,
          maxResults: 6,
          categoryAllowlist: ['person'],
          runningMode: 'VIDEO',
        });
      } catch {
        // Fallback cleanly to CPU delegate on devices without WebGL2/GPU support
        this.detector = await ObjectDetector.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath: MODEL_URL,
            delegate: 'CPU',
          },
          scoreThreshold: 0.34,
          maxResults: 6,
          categoryAllowlist: ['person'],
          runningMode: 'VIDEO',
        });
      }
      this.status = 'ready';
      this.retries = 0;
    } catch {
      this.status = 'error';
      this.retries += 1;
      this.lastFailAt = Date.now();
      this.detector = null;
    } finally {
      this.initPromise = null;
    }
  }

  public detect(
    video: HTMLVideoElement | null,
    displayW: number,
    displayH: number,
    residualZoom: number,
    mirrored: boolean,
    nowMs: number,
  ): DetectedPersonBox[] {
    if (this.status !== 'ready' || !this.detector || !this.ctx) return [];
    if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return [];
    }

    // Run neural detection at ~12Hz to keep mobile phones cool and responsive
    if (nowMs - this.lastDetectMs < 80) {
      return this.lastBoxes;
    }
    this.lastDetectMs = nowMs;

    const aspect = displayW > 0 && displayH > 0 ? displayW / displayH : 16 / 9;
    let cw: number;
    let ch: number;
    if (aspect >= 1) {
      cw = 320;
      ch = Math.max(160, Math.min(320, Math.round(cw / aspect)));
    } else {
      ch = 320;
      cw = Math.max(160, Math.min(320, Math.round(ch * aspect)));
    }
    if (this.canvas.width !== cw || this.canvas.height !== ch) {
      this.canvas.width = cw;
      this.canvas.height = ch;
    }

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const viewRatio = displayW > 0 && displayH > 0 ? displayW / displayH : cw / ch;
    const videoRatio = vw / vh;
    let sx = 0;
    let sy = 0;
    let sw = vw;
    let sh = vh;

    // Exact object-cover crop matching CSS video rendering
    if (videoRatio > viewRatio) {
      sw = vh * viewRatio;
      sx = (vw - sw) * 0.5;
    } else {
      sh = vw / viewRatio;
      sy = (vh - sh) * 0.5;
    }

    // Apply residual digital zoom centered on frame
    const zoom = Math.max(1, residualZoom || 1);
    if (zoom > 1.001) {
      const zsw = sw / zoom;
      const zsh = sh / zoom;
      sx += (sw - zsw) * 0.5;
      sy += (sh - zsh) * 0.5;
      sw = zsw;
      sh = zsh;
    }

    this.ctx.save();
    if (mirrored) {
      this.ctx.translate(cw, 0);
      this.ctx.scale(-1, 1);
    }
    this.ctx.drawImage(video, sx, sy, sw, sh, 0, 0, cw, ch);
    this.ctx.restore();

    // MediaPipe requires strictly increasing video timestamps
    const ts = Math.max(this.lastVideoTs + 1, Math.round(performance.now()));
    this.lastVideoTs = ts;

    try {
      const result = this.detector.detectForVideo(this.canvas, ts);
      const boxes: DetectedPersonBox[] = [];
      for (const det of result.detections) {
        const bb = det.boundingBox;
        if (!bb || bb.width < 14 || bb.height < 22) continue;
        const score = det.categories[0]?.score ?? 0;
        if (score < 0.34) continue;
        const x = Math.max(0, Math.min(1, bb.originX / cw));
        const y = Math.max(0, Math.min(1, bb.originY / ch));
        const w = Math.max(0.05, Math.min(1 - x, bb.width / cw));
        const h = Math.max(0.08, Math.min(1 - y, bb.height / ch));
        boxes.push({
          x,
          y,
          w,
          h,
          cx: x + w * 0.5,
          cy: y + h * 0.5,
          score,
        });
      }
      this.lastBoxes = boxes;
      return boxes;
    } catch {
      return this.lastBoxes;
    }
  }

  public dispose(): void {
    if (this.detector) {
      try {
        this.detector.close();
      } catch {
        // ignore
      }
      this.detector = null;
    }
    this.lastBoxes = [];
    this.status = 'idle';
    this.initPromise = null;
  }
}
