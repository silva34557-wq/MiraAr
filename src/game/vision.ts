import type { HitQuality, VestColorId, VestColorPreset } from '../shared/protocol';
import { VEST_COLORS } from '../shared/protocol';

export interface CustomColorTarget {
  h: number;
  hTol: number;
  sMin: number;
  vMin: number;
  hex: string;
  label: string;
}

export interface TargetCandidate {
  id: string;
  name: string;
  vestColor: VestColorId;
  customTarget?: CustomColorTarget | null;
}

export interface DetectedTarget {
  id: string | null;
  label: string;
  colorHex: string;
  /** Whether a credible target cluster is locked in the frame */
  locked: boolean;
  /** Normalized bounding box [0..1] in visible display coordinates */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Normalized center of mass [0..1] */
  cx: number;
  cy: number;
  /** Density / confidence 0..1 */
  confidence: number;
  /** Estimated distance in meters */
  distanceM: number;
  /** Hit quality if shot fires straight through center crosshair (0.5, 0.5) */
  crosshairHit: HitQuality;
  /** Whether crosshair itself lands on matching pixels */
  centerMatchRatio: number;
  /** Motion ratio inside crosshair (0..1) */
  motionScore: number;
}

interface SmoothedBox {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  confidence: number;
  locked: boolean;
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  return [h, s, max];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`;
}

function hueDistance(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

const EMPTY_TARGET: DetectedTarget = {
  id: null,
  label: '',
  colorHex: '#FF5A1F',
  locked: false,
  x: 0.35,
  y: 0.25,
  w: 0.3,
  h: 0.5,
  cx: 0.5,
  cy: 0.5,
  confidence: 0,
  distanceM: 5,
  crosshairHit: 'miss',
  centerMatchRatio: 0,
  motionScore: 0,
};

export class ArVisionTracker {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private sampleW = 128;
  private sampleH = 72;
  private prevLuma: Uint8Array | null = null;
  private smoothedMap = new Map<string, SmoothedBox>();
  private lastProcessTime = 0;
  private lastPrimary: DetectedTarget = { ...EMPTY_TARGET };
  private lastAll: DetectedTarget[] = [];

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.sampleW;
    this.canvas.height = this.sampleH;
    const context = this.canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
      throw new Error('Could not initialize offscreen vision canvas');
    }
    this.ctx = context;
  }

  /**
   * Adapts sample canvas orientation to match the real viewport aspect ratio
   * (so portrait phones analyze a 9:16 crop matching object-cover accurately).
   */
  private syncCanvasAspect(displayW: number, displayH: number): void {
    const aspect = displayW > 0 && displayH > 0 ? displayW / displayH : 16 / 9;
    let targetW: number;
    let targetH: number;
    if (aspect >= 1) {
      targetW = 144;
      targetH = Math.max(64, Math.min(144, Math.round(targetW / aspect)));
    } else {
      targetH = 144;
      targetW = Math.max(64, Math.min(144, Math.round(targetH * aspect)));
    }
    if (targetW !== this.sampleW || targetH !== this.sampleH) {
      this.sampleW = targetW;
      this.sampleH = targetH;
      this.canvas.width = targetW;
      this.canvas.height = targetH;
      this.prevLuma = null;
    }
  }

  /**
   * Mirrors the EXACT video crop displayed by CSS `object-cover` + `transform: scale(opticalZoom)`.
   */
  private drawVideoExactCrop(
    video: HTMLVideoElement,
    displayW: number,
    displayH: number,
    opticalZoom: number,
    mirrored: boolean,
  ): void {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (vw === 0 || vh === 0) return;

    this.syncCanvasAspect(displayW, displayH);

    const viewRatio = displayW > 0 && displayH > 0 ? displayW / displayH : this.sampleW / this.sampleH;
    const videoRatio = vw / vh;
    let sx = 0;
    let sy = 0;
    let sw = vw;
    let sh = vh;

    // Step 1: exact object-cover crop
    if (videoRatio > viewRatio) {
      sw = vh * viewRatio;
      sx = (vw - sw) * 0.5;
    } else {
      sh = vw / viewRatio;
      sy = (vh - sh) * 0.5;
    }

    // Step 2: apply optical zoom centered on frame (matching CSS scale())
    const zoom = Math.max(1, opticalZoom || 1);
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
      this.ctx.translate(this.sampleW, 0);
      this.ctx.scale(-1, 1);
    }
    this.ctx.drawImage(video, sx, sy, sw, sh, 0, 0, this.sampleW, this.sampleH);
    this.ctx.restore();
  }

  /**
   * Captures a small sample region right under the visible crosshair (zoom- & aspect-accurate)
   * so players can tap "Calibrar Rival" while aiming at any shirt/jacket color.
   */
  public calibrateFromVideo(
    video: HTMLVideoElement,
    displayW: number,
    displayH: number,
    opticalZoom: number,
    mirrored = false,
  ): CustomColorTarget | null {
    if (!video || video.readyState < 2 || video.videoWidth === 0) return null;

    this.drawVideoExactCrop(video, displayW, displayH, opticalZoom, mirrored);
    const img = this.ctx.getImageData(0, 0, this.sampleW, this.sampleH).data;

    const half = 5;
    const cx = Math.floor(this.sampleW / 2);
    const cy = Math.floor(this.sampleH / 2);

    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let sinSum = 0;
    let cosSum = 0;
    let sSum = 0;
    let vSum = 0;
    let count = 0;

    for (let y = Math.max(0, cy - half); y <= Math.min(this.sampleH - 1, cy + half); y++) {
      for (let x = Math.max(0, cx - half); x <= Math.min(this.sampleW - 1, cx + half); x++) {
        const idx = (y * this.sampleW + x) * 4;
        const r = img[idx];
        const g = img[idx + 1];
        const b = img[idx + 2];
        const [h, s, v] = rgbToHsv(r, g, b);
        const rad = (h * Math.PI) / 180;
        sinSum += Math.sin(rad);
        cosSum += Math.cos(rad);
        sSum += s;
        vSum += v;
        sumR += r;
        sumG += g;
        sumB += b;
        count++;
      }
    }

    if (count === 0) return null;
    let avgH = (Math.atan2(sinSum / count, cosSum / count) * 180) / Math.PI;
    if (avgH < 0) avgH += 360;
    const avgS = sSum / count;
    const avgV = vSum / count;

    // Adaptive tolerance handles outdoor sun/shadow shifts much better
    const hTol = avgS < 0.24 ? 26 : 19;
    return {
      h: avgH,
      hTol,
      sMin: Math.max(0.14, avgS * 0.48),
      vMin: Math.max(0.14, avgV * 0.40),
      hex: rgbToHex(sumR / count, sumG / count, sumB / count),
      label: 'Calibrada',
    };
  }

  public processMulti(
    video: HTMLVideoElement | null,
    candidates: TargetCandidate[],
    displayW: number,
    displayH: number,
    opticalZoom: number,
    mirrored: boolean,
    nowMs: number,
    totalZoom?: number,
  ): { primary: DetectedTarget; all: DetectedTarget[] } {
    const distanceZoom = totalZoom ?? opticalZoom;
    if (!video || video.readyState < 2 || video.videoWidth === 0 || candidates.length === 0) {
      this.lastPrimary = { ...EMPTY_TARGET };
      this.lastAll = [];
      return { primary: this.lastPrimary, all: this.lastAll };
    }

    // ~28Hz vision sampling keeps phones cool while canvas stays silky 60fps
    if (nowMs - this.lastProcessTime < 35) {
      return { primary: this.lastPrimary, all: this.lastAll };
    }
    this.lastProcessTime = nowMs;

    this.drawVideoExactCrop(video, displayW, displayH, opticalZoom, mirrored);
    const sw = this.sampleW;
    const sh = this.sampleH;
    const data = this.ctx.getImageData(0, 0, sw, sh).data;

    // Precompute HSV + motion map once for all opponents in the room
    const pixelCount = sw * sh;
    const hArr = new Float32Array(pixelCount);
    const sArr = new Float32Array(pixelCount);
    const vArr = new Float32Array(pixelCount);
    const luma = new Uint8Array(pixelCount);

    const cxIdx = sw * 0.5;
    const cyIdx = sh * 0.5;
    const centerRadius = Math.max(7, Math.round(Math.min(sw, sh) * 0.095));
    let centerMotion = 0;
    let centerTotal = 0;

    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        const pIdx = y * sw + x;
        const i = pIdx * 4;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const lum = (r * 77 + g * 150 + b * 29) >> 8;
        luma[pIdx] = lum;
        const [h, s, v] = rgbToHsv(r, g, b);
        hArr[pIdx] = h;
        sArr[pIdx] = s;
        vArr[pIdx] = v;

        if (Math.abs(x - cxIdx) <= centerRadius && Math.abs(y - cyIdx) <= centerRadius) {
          centerTotal++;
          if (this.prevLuma && Math.abs(lum - this.prevLuma[pIdx]) > 18) {
            centerMotion++;
          }
        }
      }
    }
    this.prevLuma = luma;
    const motionScore = centerTotal > 0 ? Math.min(1, (centerMotion / centerTotal) * 3.2) : 0;

    const gridW = sw >= sh ? 16 : 12;
    const gridH = sw >= sh ? 12 : 16;
    const cellW = sw / gridW;
    const cellH = sh / gridH;
    const minCellHits = Math.max(4, Math.round((sw * sh) / (gridW * gridH) * 0.1));

    const results: DetectedTarget[] = [];

    for (const cand of candidates) {
      const preset: VestColorPreset | CustomColorTarget = cand.customTarget ?? VEST_COLORS[cand.vestColor];
      const cellCounts = new Uint16Array(gridW * gridH);
      let centerMatches = 0;
      let totalMatches = 0;

      for (let y = 0; y < sh; y++) {
        const gy = Math.min(gridH - 1, Math.floor(y / cellH));
        for (let x = 0; x < sw; x++) {
          const pIdx = y * sw + x;
          if (sArr[pIdx] >= preset.sMin && vArr[pIdx] >= preset.vMin && hueDistance(hArr[pIdx], preset.h) <= preset.hTol) {
            totalMatches++;
            const gx = Math.min(gridW - 1, Math.floor(x / cellW));
            cellCounts[gy * gridW + gx]++;
            if (Math.abs(x - cxIdx) <= centerRadius && Math.abs(y - cyIdx) <= centerRadius) {
              centerMatches++;
            }
          }
        }
      }

      const centerRatio = centerTotal > 0 ? centerMatches / centerTotal : 0;
      let smooth = this.smoothedMap.get(cand.id);
      if (!smooth) {
        smooth = { x: 0.35, y: 0.25, w: 0.3, h: 0.45, cx: 0.5, cy: 0.48, confidence: 0, locked: false };
        this.smoothedMap.set(cand.id, smooth);
      }

      // Reject background walls/sky (> 68% of screen matching same hue)
      if (totalMatches > pixelCount * 0.68 || totalMatches < Math.max(12, minCellHits * 2)) {
        smooth.locked = false;
        smooth.confidence *= 0.7;
        results.push({
          id: cand.id,
          label: cand.name,
          colorHex: preset.hex,
          locked: false,
          x: smooth.x,
          y: smooth.y,
          w: smooth.w,
          h: smooth.h,
          cx: smooth.cx,
          cy: smooth.cy,
          confidence: smooth.confidence,
          distanceM: 6,
          crosshairHit: centerRatio >= 0.28 && totalMatches <= pixelCount * 0.68 ? 'body' : 'miss',
          centerMatchRatio: centerRatio,
          motionScore,
        });
        continue;
      }

      // Find best dense cluster near crosshair
      let bestCell = -1;
      let bestScore = 0;
      for (let gy = 0; gy < gridH; gy++) {
        for (let gx = 0; gx < gridW; gx++) {
          const c = cellCounts[gy * gridW + gx];
          if (c < minCellHits) continue;
          const dx = (gx + 0.5) / gridW - 0.5;
          const dy = (gy + 0.5) / gridH - 0.5;
          const distPenalty = Math.max(0.5, 1 - Math.hypot(dx, dy) * 0.75);
          const score = c * distPenalty;
          if (score > bestScore) {
            bestScore = score;
            bestCell = gy * gridW + gx;
          }
        }
      }

      if (bestCell === -1) {
        smooth.locked = false;
        smooth.confidence *= 0.7;
        results.push({
          id: cand.id,
          label: cand.name,
          colorHex: preset.hex,
          locked: false,
          x: smooth.x,
          y: smooth.y,
          w: smooth.w,
          h: smooth.h,
          cx: smooth.cx,
          cy: smooth.cy,
          confidence: smooth.confidence,
          distanceM: 6,
          crosshairHit: centerRatio >= 0.24 ? 'body' : 'miss',
          centerMatchRatio: centerRatio,
          motionScore,
        });
        continue;
      }

      // BFS flood-fill connected cluster to isolate the person's shirt/vest
      const visited = new Uint8Array(gridW * gridH);
      const queue: number[] = [bestCell];
      visited[bestCell] = 1;
      let minGX = gridW;
      let maxGX = 0;
      let minGY = gridH;
      let maxGY = 0;
      let sumX = 0;
      let sumY = 0;
      let sumWeight = 0;

      while (queue.length > 0) {
        const curr = queue.pop()!;
        const gx = curr % gridW;
        const gy = Math.floor(curr / gridW);
        const count = cellCounts[curr];
        minGX = Math.min(minGX, gx);
        maxGX = Math.max(maxGX, gx);
        minGY = Math.min(minGY, gy);
        maxGY = Math.max(maxGY, gy);
        sumX += (gx + 0.5) * count;
        sumY += (gy + 0.5) * count;
        sumWeight += count;

        const neighbors = [
          [gx - 1, gy],
          [gx + 1, gy],
          [gx, gy - 1],
          [gx, gy + 1],
        ];
        for (const [nx, ny] of neighbors) {
          if (nx < 0 || ny < 0 || nx >= gridW || ny >= gridH) continue;
          const ni = ny * gridW + nx;
          if (!visited[ni] && cellCounts[ni] >= Math.max(3, Math.floor(minCellHits * 0.75))) {
            visited[ni] = 1;
            queue.push(ni);
          }
        }
      }

      const rawX = minGX / gridW;
      const rawY = minGY / gridH;
      const rawW = Math.max(0.06, (maxGX - minGX + 1) / gridW);
      const rawH = Math.max(0.08, (maxGY - minGY + 1) / gridH);

      // Penalize very flat horizontal stripes (cars, curbs, banners)
      const blobArea = rawW * rawH;
      const aspectPenalty = rawW > rawH * 2.4 ? 0.55 : 1;
      const tooHuge = blobArea > 0.72;

      const rawCX = sumWeight > 0 ? sumX / (sumWeight * gridW) : rawX + rawW * 0.5;
      const rawCY = sumWeight > 0 ? sumY / (sumWeight * gridH) : rawY + rawH * 0.5;

      const lerp = smooth.locked ? 0.36 : 0.72;
      smooth.x += (rawX - smooth.x) * lerp;
      smooth.y += (rawY - smooth.y) * lerp;
      smooth.w += (rawW - smooth.w) * lerp;
      smooth.h += (rawH - smooth.h) * lerp;
      smooth.cx += (rawCX - smooth.cx) * lerp;
      smooth.cy += (rawCY - smooth.cy) * lerp;
      smooth.locked = !tooHuge;
      const targetConf = Math.min(1, (sumWeight / (minCellHits * 9)) * aspectPenalty);
      smooth.confidence += (targetConf - smooth.confidence) * 0.35;

      // Account for total zoom (hardware + digital) when estimating physical distance in meters
      const apparentH = Math.max(0.025, smooth.h / Math.max(1, distanceZoom));
      const distanceM = Math.max(1.5, Math.min(60, Number((1.55 / apparentH).toFixed(1))));

      // Hit zone check at center crosshair (0.5, 0.5)
      const padX = Math.max(0.028, smooth.w * 0.14);
      const padY = Math.max(0.032, smooth.h * 0.14);
      const inBody =
        !tooHuge &&
        0.5 >= smooth.x - padX &&
        0.5 <= smooth.x + smooth.w + padX &&
        0.5 >= smooth.y - padY &&
        0.5 <= smooth.y + smooth.h + padY;

      // Upper torso / head zone (fair critical area, no belly-shot shortcut!)
      const critY = Math.max(0.08, smooth.y + smooth.h * 0.18);
      const critDx = Math.abs(0.5 - smooth.cx);
      const critDy = Math.abs(0.5 - critY);
      const inCrit =
        !tooHuge &&
        critDx <= Math.max(0.048, smooth.w * 0.25) &&
        critDy <= Math.max(0.055, smooth.h * 0.22);

      let crosshairHit: HitQuality = 'miss';
      if (inCrit) crosshairHit = 'crit';
      else if (inBody || (!tooHuge && centerRatio >= 0.2)) crosshairHit = 'body';

      results.push({
        id: cand.id,
        label: cand.name,
        colorHex: preset.hex,
        locked: smooth.locked,
        x: smooth.x,
        y: smooth.y,
        w: smooth.w,
        h: smooth.h,
        cx: smooth.cx,
        cy: smooth.cy,
        confidence: smooth.confidence,
        distanceM,
        crosshairHit,
        centerMatchRatio: centerRatio,
        motionScore,
      });
    }

    // Choose best primary target: prioritize crit under crosshair -> body under crosshair -> locked closest to center
    results.sort((a, b) => {
      const rank = (t: DetectedTarget) => {
        if (t.crosshairHit === 'crit') return 3;
        if (t.crosshairHit === 'body') return 2;
        if (t.locked) return 1;
        return 0;
      };
      const ra = rank(a);
      const rb = rank(b);
      if (rb !== ra) return rb - ra;
      const da = Math.hypot(a.cx - 0.5, a.cy - 0.5);
      const db = Math.hypot(b.cx - 0.5, b.cy - 0.5);
      return da - db;
    });

    this.lastAll = results.filter((r) => r.locked);
    this.lastPrimary = results[0] ?? { ...EMPTY_TARGET };
    return { primary: this.lastPrimary, all: this.lastAll };
  }

  public getCurrent(): { primary: DetectedTarget; all: DetectedTarget[] } {
    return { primary: this.lastPrimary, all: this.lastAll };
  }

  public getMotionScore(): number {
    return this.lastPrimary.motionScore;
  }
}
