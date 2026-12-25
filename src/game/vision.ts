import type { HitQuality, VestColorId, VestColorPreset } from '../shared/protocol';
import { VEST_COLORS } from '../shared/protocol';
import {
  PersonDetector,
  type DetectedPersonBox,
  type PersonDetectorStatus,
} from './personDetector';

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
  /** Whether a credible target cluster or human silhouette is locked in the frame */
  locked: boolean;
  /** Whether this lock comes from neural person detection ('ai') or color fallback ('color') */
  source: 'ai' | 'color';
  /** Normalized bounding box [0..1] in visible display coordinates */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Normalized center of mass [0..1] */
  cx: number;
  cy: number;
  /** Normalized head critical zone center & radius */
  headX: number;
  headY: number;
  headR: number;
  /** Density / confidence 0..1 */
  confidence: number;
  /** Estimated distance in meters */
  distanceM: number;
  /** Hit quality if shot fires straight through active crosshair (aimX, aimY) */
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
  source: 'color',
  x: 0.35,
  y: 0.25,
  w: 0.3,
  h: 0.5,
  cx: 0.5,
  cy: 0.5,
  headX: 0.5,
  headY: 0.32,
  headR: 0.055,
  confidence: 0,
  distanceM: 5,
  crosshairHit: 'miss',
  centerMatchRatio: 0,
  motionScore: 0,
};

const HIT_GRACE_MS = 180;

export class ArVisionTracker {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private sampleW = 128;
  private sampleH = 72;
  private prevLuma: Uint8Array | null = null;
  private smoothedMap = new Map<string, SmoothedBox>();
  private aiSmoothedMap = new Map<string, SmoothedBox>();
  private lastProcessTime = 0;
  private lastPrimary: DetectedTarget = { ...EMPTY_TARGET };
  private lastAll: DetectedTarget[] = [];
  private lastValidHit: { target: DetectedTarget; timestamp: number } | null = null;
  private lastAiSeenAt = 0;
  private personDetector = new PersonDetector();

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

  public ensurePersonDetector(): void {
    this.personDetector.ensureLoaded();
  }

  public getDetectorStatus(): PersonDetectorStatus {
    return this.personDetector.getStatus();
  }

  public dispose(): void {
    this.personDetector.dispose();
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

    // Step 2: apply residual digital zoom centered on frame (matching CSS scale())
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

    const half = 6;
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

    // Generous adaptive tolerance handles indoor shadow shifts & dark/neutral shirts
    const hTol = avgS < 0.28 ? 32 : 22;
    return {
      h: avgH,
      hTol,
      sMin: Math.max(0.08, avgS * 0.42),
      vMin: Math.max(0.08, avgV * 0.35),
      hex: rgbToHex(sumR / count, sumG / count, sumB / count),
      label: 'Calibrada',
    };
  }

  /**
   * Measures how well pixels inside a person's torso region match a candidate's vest/calibrated color.
   */
  private scoreTorsoColorMatch(
    box: DetectedPersonBox,
    preset: VestColorPreset | CustomColorTarget,
    hArr: Float32Array,
    sArr: Float32Array,
    vArr: Float32Array,
    sw: number,
    sh: number,
  ): number {
    const x0 = Math.max(0, Math.floor((box.x + box.w * 0.16) * sw));
    const x1 = Math.min(sw - 1, Math.ceil((box.x + box.w * 0.84) * sw));
    const y0 = Math.max(0, Math.floor((box.y + box.h * 0.22) * sh));
    const y1 = Math.min(sh - 1, Math.ceil((box.y + box.h * 0.66) * sh));
    let total = 0;
    let hits = 0;
    for (let y = y0; y <= y1; y += 2) {
      for (let x = x0; x <= x1; x += 2) {
        total++;
        const idx = y * sw + x;
        if (sArr[idx] >= preset.sMin && vArr[idx] >= preset.vMin && hueDistance(hArr[idx], preset.h) <= preset.hTol) {
          hits++;
        }
      }
    }
    return total > 0 ? hits / total : 0;
  }

  /**
   * Converts neural person detections into smoothed tactical targets with generous close-range hitboxes.
   */
  private buildTargetsFromPersons(
    persons: DetectedPersonBox[],
    candidates: TargetCandidate[],
    hArr: Float32Array,
    sArr: Float32Array,
    vArr: Float32Array,
    sw: number,
    sh: number,
    aimX: number,
    aimY: number,
    distanceZoom: number,
    motionScore: number,
  ): DetectedTarget[] {
    // Match persons to candidate opponents by torso color when multiple players are in the room
    const usedCandIds = new Set<string>();
    const results: DetectedTarget[] = [];

    persons.forEach((p, idx) => {
      let chosen: TargetCandidate = candidates[0];
      let bestMatch = -1;

      if (candidates.length > 1) {
        for (const cand of candidates) {
          if (usedCandIds.has(cand.id) && usedCandIds.size < candidates.length) continue;
          const preset = cand.customTarget ?? VEST_COLORS[cand.vestColor];
          const score = this.scoreTorsoColorMatch(p, preset, hArr, sArr, vArr, sw, sh);
          if (score > bestMatch) {
            bestMatch = score;
            chosen = cand;
          }
        }
        usedCandIds.add(chosen.id);
      }

      const trackKey = `ai_${idx}_${chosen.id}`;
      let smooth = this.aiSmoothedMap.get(trackKey);
      if (!smooth) {
        smooth = { x: p.x, y: p.y, w: p.w, h: p.h, cx: p.cx, cy: p.cy, confidence: p.score, locked: true };
        this.aiSmoothedMap.set(trackKey, smooth);
      } else {
        const lerp = 0.56;
        smooth.x += (p.x - smooth.x) * lerp;
        smooth.y += (p.y - smooth.y) * lerp;
        smooth.w += (p.w - smooth.w) * lerp;
        smooth.h += (p.h - smooth.h) * lerp;
        smooth.cx += (p.cx - smooth.cx) * lerp;
        smooth.cy += (p.cy - smooth.cy) * lerp;
        smooth.confidence += (p.score - smooth.confidence) * 0.4;
        smooth.locked = true;
      }

      // Standing human height (~1.72m) gives reliable distance across close, mid, and sniper zoom ranges
      const apparentH = Math.max(0.025, smooth.h / Math.max(1, distanceZoom));
      const distanceM = Math.max(1.5, Math.min(60, Number((1.72 / apparentH).toFixed(1))));

      // Head / upper chest critical zone (top 22% of human bounding box)
      const headX = smooth.cx;
      const headY = Math.max(0.04, smooth.y + smooth.h * 0.14);
      const headR = Math.max(0.048, Math.min(0.18, Math.min(smooth.w * 0.34, smooth.h * 0.15)));

      // Forgiving hitbox padding ensures face-to-face shots never miss due to hand recoil
      const padX = Math.max(0.045, smooth.w * 0.1);
      const padY = Math.max(0.045, smooth.h * 0.06);
      const inBody =
        aimX >= smooth.x - padX &&
        aimX <= smooth.x + smooth.w + padX &&
        aimY >= smooth.y - padY &&
        aimY <= smooth.y + smooth.h + padY;

      const headDist = Math.hypot(aimX - headX, (aimY - headY) * 1.05);
      const inCrit = headDist <= headR * 1.08;

      let crosshairHit: HitQuality = 'miss';
      if (inCrit) crosshairHit = 'crit';
      else if (inBody) crosshairHit = 'body';

      const preset = chosen.customTarget ?? VEST_COLORS[chosen.vestColor];
      results.push({
        id: chosen.id,
        label: chosen.name,
        colorHex: preset.hex,
        locked: true,
        source: 'ai',
        x: smooth.x,
        y: smooth.y,
        w: smooth.w,
        h: smooth.h,
        cx: smooth.cx,
        cy: smooth.cy,
        headX,
        headY,
        headR,
        confidence: smooth.confidence,
        distanceM,
        crosshairHit,
        centerMatchRatio: inBody ? 1 : 0,
        motionScore,
      });
    });

    return results;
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
    aimX = 0.5,
    aimY = 0.5,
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

    const cxIdx = sw * aimX;
    const cyIdx = sh * aimY;
    const centerRadius = Math.max(8, Math.round(Math.min(sw, sh) * 0.11));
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
          if (this.prevLuma && Math.abs(lum - this.prevLuma[pIdx]) > 16) {
            centerMotion++;
          }
        }
      }
    }
    this.prevLuma = luma;
    const motionScore = centerTotal > 0 ? Math.min(1, (centerMotion / centerTotal) * 3.2) : 0;

    // LAYER 1: Real-time neural person detection (works on ANY shirt/skin/lighting!)
    const aiPersons = this.personDetector.detect(video, displayW, displayH, opticalZoom, mirrored, nowMs);
    if (aiPersons.length > 0) {
      this.lastAiSeenAt = nowMs;
      const aiResults = this.buildTargetsFromPersons(
        aiPersons,
        candidates,
        hArr,
        sArr,
        vArr,
        sw,
        sh,
        aimX,
        aimY,
        distanceZoom,
        motionScore,
      );
      aiResults.sort((a, b) => {
        const rank = (t: DetectedTarget) => {
          if (t.crosshairHit === 'crit') return 3;
          if (t.crosshairHit === 'body') return 2;
          return 1;
        };
        const rb = rank(b) - rank(a);
        if (rb !== 0) return rb;
        return Math.hypot(a.cx - aimX, a.cy - aimY) - Math.hypot(b.cx - aimX, b.cy - aimY);
      });
      this.lastAll = aiResults;
      this.lastPrimary = aiResults[0] ?? { ...EMPTY_TARGET };
      if (this.lastPrimary.crosshairHit !== 'miss') {
        this.lastValidHit = { target: { ...this.lastPrimary }, timestamp: nowMs };
      }
      return { primary: this.lastPrimary, all: this.lastAll };
    }

    // Brief AI hold window (~240ms) keeps lock steady if a hand shake blurs one frame
    if (this.personDetector.getStatus() === 'ready' && nowMs - this.lastAiSeenAt < 240 && this.lastAll.length > 0 && this.lastAll[0].source === 'ai') {
      return { primary: this.lastPrimary, all: this.lastAll };
    }

    // LAYER 2: Hardened color/vest cluster fallback (close-range bug fixed!)
    const gridW = sw >= sh ? 16 : 12;
    const gridH = sw >= sh ? 12 : 16;
    const cellW = sw / gridW;
    const cellH = sh / gridH;
    const minCellHits = Math.max(4, Math.round(((sw * sh) / (gridW * gridH)) * 0.09));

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

      // Only reject nearly uniform solid-hue walls (> 92% with zero motion); allow face-to-face close-ups!
      const isFlatWall = totalMatches > pixelCount * 0.92 && motionScore < 0.06;
      if (isFlatWall || totalMatches < Math.max(10, minCellHits * 2)) {
        smooth.locked = false;
        smooth.confidence *= 0.7;
        results.push({
          id: cand.id,
          label: cand.name,
          colorHex: preset.hex,
          locked: false,
          source: 'color',
          x: smooth.x,
          y: smooth.y,
          w: smooth.w,
          h: smooth.h,
          cx: smooth.cx,
          cy: smooth.cy,
          headX: smooth.cx,
          headY: smooth.y + smooth.h * 0.18,
          headR: 0.055,
          confidence: smooth.confidence,
          distanceM: 5,
          crosshairHit: !isFlatWall && centerRatio >= 0.22 ? 'body' : 'miss',
          centerMatchRatio: centerRatio,
          motionScore,
        });
        continue;
      }

      // Find best dense cluster near active crosshair
      let bestCell = -1;
      let bestScore = 0;
      for (let gy = 0; gy < gridH; gy++) {
        for (let gx = 0; gx < gridW; gx++) {
          const c = cellCounts[gy * gridW + gx];
          if (c < minCellHits) continue;
          const dx = (gx + 0.5) / gridW - aimX;
          const dy = (gy + 0.5) / gridH - aimY;
          const distPenalty = Math.max(0.48, 1 - Math.hypot(dx, dy) * 0.75);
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
          source: 'color',
          x: smooth.x,
          y: smooth.y,
          w: smooth.w,
          h: smooth.h,
          cx: smooth.cx,
          cy: smooth.cy,
          headX: smooth.cx,
          headY: smooth.y + smooth.h * 0.18,
          headR: 0.055,
          confidence: smooth.confidence,
          distanceM: 5,
          crosshairHit: centerRatio >= 0.2 ? 'body' : 'miss',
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
          if (!visited[ni] && cellCounts[ni] >= Math.max(3, Math.floor(minCellHits * 0.72))) {
            visited[ni] = 1;
            queue.push(ni);
          }
        }
      }

      const rawX = minGX / gridW;
      const rawY = minGY / gridH;
      const rawW = Math.max(0.06, (maxGX - minGX + 1) / gridW);
      const rawH = Math.max(0.08, (maxGY - minGY + 1) / gridH);

      const aspectPenalty = rawW > rawH * 2.6 ? 0.55 : 1;
      const rawCX = sumWeight > 0 ? sumX / (sumWeight * gridW) : rawX + rawW * 0.5;
      const rawCY = sumWeight > 0 ? sumY / (sumWeight * gridH) : rawY + rawH * 0.5;

      const lerp = smooth.locked ? 0.42 : 0.75;
      smooth.x += (rawX - smooth.x) * lerp;
      smooth.y += (rawY - smooth.y) * lerp;
      smooth.w += (rawW - smooth.w) * lerp;
      smooth.h += (rawH - smooth.h) * lerp;
      smooth.cx += (rawCX - smooth.cx) * lerp;
      smooth.cy += (rawCY - smooth.cy) * lerp;
      smooth.locked = true;
      const targetConf = Math.min(1, (sumWeight / (minCellHits * 9)) * aspectPenalty);
      smooth.confidence += (targetConf - smooth.confidence) * 0.35;

      const apparentH = Math.max(0.025, smooth.h / Math.max(1, distanceZoom));
      const distanceM = Math.max(1.5, Math.min(60, Number((1.55 / apparentH).toFixed(1))));

      const padX = Math.max(0.04, smooth.w * 0.16);
      const padY = Math.max(0.04, smooth.h * 0.14);
      const inBody =
        aimX >= smooth.x - padX &&
        aimX <= smooth.x + smooth.w + padX &&
        aimY >= smooth.y - padY &&
        aimY <= smooth.y + smooth.h + padY;

      const headX = smooth.cx;
      const headY = Math.max(0.06, smooth.y + smooth.h * 0.18);
      const headR = Math.max(0.05, Math.min(0.16, smooth.w * 0.28));
      const inCrit = Math.hypot(aimX - headX, (aimY - headY) * 1.05) <= headR * 1.05;

      let crosshairHit: HitQuality = 'miss';
      if (inCrit) crosshairHit = 'crit';
      else if (inBody || centerRatio >= 0.16) crosshairHit = 'body';

      results.push({
        id: cand.id,
        label: cand.name,
        colorHex: preset.hex,
        locked: smooth.locked,
        source: 'color',
        x: smooth.x,
        y: smooth.y,
        w: smooth.w,
        h: smooth.h,
        cx: smooth.cx,
        cy: smooth.cy,
        headX,
        headY,
        headR,
        confidence: smooth.confidence,
        distanceM,
        crosshairHit,
        centerMatchRatio: centerRatio,
        motionScore,
      });
    }

    results.sort((a, b) => {
      const rank = (t: DetectedTarget) => {
        if (t.crosshairHit === 'crit') return 3;
        if (t.crosshairHit === 'body') return 2;
        if (t.locked) return 1;
        return 0;
      };
      const rb = rank(b) - rank(a);
      if (rb !== 0) return rb;
      return Math.hypot(a.cx - aimX, a.cy - aimY) - Math.hypot(b.cx - aimX, b.cy - aimY);
    });

    this.lastAll = results.filter((r) => r.locked);
    this.lastPrimary = results[0] ?? { ...EMPTY_TARGET };
    if (this.lastPrimary.crosshairHit !== 'miss') {
      this.lastValidHit = { target: { ...this.lastPrimary }, timestamp: nowMs };
    }
    return { primary: this.lastPrimary, all: this.lastAll };
  }

  public getCurrent(): { primary: DetectedTarget; all: DetectedTarget[] } {
    return { primary: this.lastPrimary, all: this.lastAll };
  }

  /**
   * Returns the current target lock or a brief 180ms grace lock so recoil/shutter blur
   * at trigger pull doesn't drop a valid hit when firing face-to-face.
   */
  public getShotTarget(nowMs: number): DetectedTarget {
    if (this.lastPrimary.crosshairHit !== 'miss') return this.lastPrimary;
    if (this.lastValidHit && nowMs - this.lastValidHit.timestamp <= HIT_GRACE_MS) {
      return this.lastValidHit.target;
    }
    return this.lastPrimary;
  }

  public getMotionScore(): number {
    return this.lastPrimary.motionScore;
  }
}
