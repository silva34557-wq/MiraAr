import type { WeaponId } from '../shared/protocol';

const MUTE_KEY = 'mira_ar_muted';

class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private pinkBuffer: AudioBuffer | null = null;
  private reloadTimers: number[] = [];
  private mechTimers: number[] = [];
  private muted: boolean = false;

  constructor() {
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      this.muted = false;
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    try {
      localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    } catch {
      // ignore
    }
    if (this.muted) {
      this.cancelReloadSounds();
      this.cancelMechSounds();
    }
    return this.muted;
  }

  public unlock(): void {
    if (this.muted) return;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      // Master bus with gentle limiter so loud gunshots stay punchy without clipping
      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -12;
      this.compressor.knee.value = 14;
      this.compressor.ratio.value = 6;
      this.compressor.attack.value = 0.002;
      this.compressor.release.value = 0.14;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.9;
      this.compressor.connect(this.masterGain).connect(this.ctx.destination);

      // Build procedural outdoor canyon/courtyard impulse response for realistic gunshot tail
      const irLen = Math.floor(this.ctx.sampleRate * 0.85);
      const irBuf = this.ctx.createBuffer(2, irLen, this.ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = irBuf.getChannelData(ch);
        for (let i = 0; i < irLen; i++) {
          const t = i / irLen;
          // Early slapback + smooth decay
          const early = i > 1800 && i < 2300 ? 0.35 : 0;
          d[i] = ((Math.random() * 2 - 1) * Math.pow(1 - t, 3.2) * 0.55) + early * (Math.random() * 2 - 1);
        }
      }
      this.reverbNode = this.ctx.createConvolver();
      this.reverbNode.buffer = irBuf;
      this.reverbGain = this.ctx.createGain();
      this.reverbGain.gain.value = 0.32;
      this.reverbNode.connect(this.reverbGain).connect(this.compressor);

      // White noise buffer (1.2s)
      const wLen = Math.floor(this.ctx.sampleRate * 1.2);
      this.noiseBuffer = this.ctx.createBuffer(1, wLen, this.ctx.sampleRate);
      const wData = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < wLen; i++) wData[i] = Math.random() * 2 - 1;

      // Pink-ish warm rumble buffer (1.2s)
      this.pinkBuffer = this.ctx.createBuffer(1, wLen, this.ctx.sampleRate);
      const pData = this.pinkBuffer.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < wLen; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        pData[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.25) * 1.8));
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private getBus(): { ctx: AudioContext; out: AudioNode; wet: AudioNode | null } | null {
    if (this.muted) return null;
    if (!this.ctx) this.unlock();
    if (!this.ctx || !this.compressor || this.ctx.state === 'suspended') return null;
    return { ctx: this.ctx, out: this.compressor, wet: this.reverbNode };
  }

  public cancelReloadSounds(): void {
    for (const id of this.reloadTimers) window.clearTimeout(id);
    this.reloadTimers = [];
  }

  private cancelMechSounds(): void {
    for (const id of this.mechTimers) window.clearTimeout(id);
    this.mechTimers = [];
  }

  private makeNoiseLayer(
    buffer: AudioBuffer,
    startOffset: number,
    duration: number,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    q: number,
    gainPeak: number,
    wetAmount = 0,
  ): void {
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out, wet } = bus;
    const now = ctx.currentTime + startOffset;

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    // Slight pitch randomization so consecutive shots sound organically real
    src.playbackRate.value = 0.92 + Math.random() * 0.16;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + duration);
    }

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter).connect(gain).connect(out);
    if (wet && wetAmount > 0) {
      const send = ctx.createGain();
      send.gain.value = wetAmount;
      gain.connect(send).connect(wet);
    }
    src.start(now);
    src.stop(now + duration + 0.03);
  }

  private makeSubPunch(freqStart: number, freqEnd: number, duration: number, gainPeak: number, startOffset = 0): void {
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(25, freqEnd), now + duration);
    gain.gain.setValueAtTime(gainPeak, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain).connect(out);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  private makeMetalClack(freq: number, dur: number, gainPeak: number, delay = 0): void {
    const bus = this.getBus();
    if (!bus || !this.noiseBuffer) return;
    this.makeNoiseLayer(this.noiseBuffer, delay, dur, 'bandpass', freq, freq * 0.65, 4.5, gainPeak, 0.06);
  }

  /**
   * Authentic multi-layer procedural gunshot synthesis distinct to every firearm.
   */
  public playShot(weapon: WeaponId): void {
    const bus = this.getBus();
    if (!bus || !this.noiseBuffer || !this.pinkBuffer) return;
    this.cancelMechSounds();

    if (weapon === 'pulse') {
      // 9mm Pistol: snappy crisp crack + tight mid-punch + subtle slide snap + brass casing bounce
      this.makeNoiseLayer(this.noiseBuffer, 0, 0.075, 'bandpass', 2400, 620, 0.7, 0.72, 0.25);
      this.makeNoiseLayer(this.pinkBuffer, 0, 0.14, 'lowpass', 1400, 220, 0.6, 0.65, 0.22);
      this.makeSubPunch(210, 58, 0.08, 0.42);
      this.makeMetalClack(3800, 0.032, 0.28, 0.028);
      // Tiny brass shell ping on ground
      const tShell = window.setTimeout(() => {
        this.makeMetalClack(6200 + Math.random() * 900, 0.022, 0.08, 0);
      }, 260 + Math.random() * 90);
      this.mechTimers.push(tShell);
    } else if (weapon === 'smg') {
      // .45 ACP SMG: rapid tight thumping bark, dry compact mechanical cycle
      this.makeNoiseLayer(this.noiseBuffer, 0, 0.058, 'bandpass', 1950, 480, 0.85, 0.56, 0.18);
      this.makeNoiseLayer(this.pinkBuffer, 0, 0.095, 'lowpass', 1050, 190, 0.65, 0.52, 0.14);
      this.makeSubPunch(175, 52, 0.06, 0.34);
      this.makeMetalClack(3200, 0.022, 0.24, 0.018);
    } else if (weapon === 'carbine') {
      // 5.56 Assault Rifle: punchy sharp ballistic crack + rich chamber roar + carrier snap
      this.makeNoiseLayer(this.noiseBuffer, 0, 0.11, 'highpass', 1500, 420, 0.6, 0.78, 0.32);
      this.makeNoiseLayer(this.pinkBuffer, 0, 0.24, 'lowpass', 1650, 160, 0.55, 0.82, 0.36);
      this.makeSubPunch(195, 42, 0.12, 0.55);
      this.makeMetalClack(2900, 0.038, 0.3, 0.042);
      const tShell = window.setTimeout(() => {
        this.makeMetalClack(5600 + Math.random() * 800, 0.02, 0.07, 0);
      }, 310 + Math.random() * 80);
      this.mechTimers.push(tShell);
    } else if (weapon === 'rifle') {
      // .338 Lapua Sniper: thunderous supersonic boom + deep sub-kick + long outdoor tail + BOLT-ACTION cycle!
      this.makeNoiseLayer(this.noiseBuffer, 0, 0.18, 'highpass', 1100, 280, 0.45, 0.95, 0.58);
      this.makeNoiseLayer(this.pinkBuffer, 0, 0.56, 'lowpass', 1500, 95, 0.5, 1.0, 0.65);
      this.makeSubPunch(165, 28, 0.26, 0.82);
      // Heavy echoing crack
      this.makeNoiseLayer(this.noiseBuffer, 0.04, 0.48, 'bandpass', 720, 180, 0.6, 0.36, 0.52);

      // Authentic manual Bolt-Action cycle (lift -> pull back -> eject brass -> push forward -> lock)
      const tBolt = window.setTimeout(() => {
        this.makeMetalClack(2400, 0.045, 0.24, 0);
        this.makeMetalClack(1850, 0.07, 0.22, 0.09);
        this.makeMetalClack(5400, 0.025, 0.11, 0.22); // brass ring
        this.makeMetalClack(2100, 0.065, 0.26, 0.25);
        this.makeMetalClack(3100, 0.04, 0.28, 0.34);
      }, 310);
      this.mechTimers.push(tBolt);
    } else {
      // 12-Gauge Pump Shotgun: massive boomy blast + wide roar + iconic CHK-CHK pump rack!
      this.makeNoiseLayer(this.noiseBuffer, 0, 0.19, 'bandpass', 1200, 220, 0.55, 0.92, 0.42);
      this.makeNoiseLayer(this.pinkBuffer, 0, 0.42, 'lowpass', 980, 88, 0.6, 1.0, 0.48);
      this.makeSubPunch(145, 26, 0.24, 0.88);
      this.makeNoiseLayer(this.noiseBuffer, 0.01, 0.08, 'highpass', 2200, 900, 0.5, 0.38, 0.22);

      // Classic CHK-CHK Pump-Action slide
      const tPump = window.setTimeout(() => {
        this.makeMetalClack(1350, 0.065, 0.34, 0);
        this.makeMetalClack(980, 0.055, 0.26, 0.055);
        this.makeMetalClack(1650, 0.06, 0.36, 0.19);
        this.makeMetalClack(2650, 0.045, 0.3, 0.24);
      }, 270);
      this.mechTimers.push(tPump);
    }
  }

  /**
   * Distant spatial opponent gunshot with stereo pan, distance attenuation, and atmospheric air roll-off.
   */
  public playRemoteShot(weapon: WeaponId, distanceM = 8, pan = 0): void {
    const bus = this.getBus();
    if (!bus || !this.noiseBuffer || !this.pinkBuffer) return;
    const { ctx, out, wet } = bus;
    const now = ctx.currentTime;

    const d = Math.max(1.5, Math.min(60, Number.isFinite(distanceM) ? distanceM : 8));
    const att = Math.max(0.14, Math.min(0.88, 1 / (1 + Math.max(0, d - 2.5) * 0.16)));
    const airCutoff = Math.max(850, 7200 - d * 115);

    const airFilter = ctx.createBiquadFilter();
    airFilter.type = 'lowpass';
    airFilter.frequency.setValueAtTime(airCutoff, now);

    const masterAtt = ctx.createGain();
    masterAtt.gain.value = att;

    let dest: AudioNode = masterAtt;
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-0.92, Math.min(0.92, pan));
      masterAtt.connect(airFilter).connect(panner).connect(out);
      dest = masterAtt;
    } else {
      masterAtt.connect(airFilter).connect(out);
    }

    if (wet) {
      const wetSend = ctx.createGain();
      wetSend.gain.value = Math.min(0.55, 0.18 + d * 0.012);
      airFilter.connect(wetSend).connect(wet);
    }

    const spawnBurst = (buf: AudioBuffer, dur: number, fType: BiquadFilterType, f0: number, f1: number, peak: number) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = 0.94 + Math.random() * 0.12;
      const filt = ctx.createBiquadFilter();
      filt.type = fType;
      filt.frequency.setValueAtTime(f0, now);
      if (f1 !== f0) filt.frequency.exponentialRampToValueAtTime(Math.max(50, f1), now + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(peak, now + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      src.connect(filt).connect(g).connect(dest);
      src.start(now);
      src.stop(now + dur + 0.02);
    };

    if (weapon === 'pulse') {
      spawnBurst(this.noiseBuffer, 0.075, 'bandpass', 2200, 560, 0.58);
      spawnBurst(this.pinkBuffer, 0.14, 'lowpass', 1200, 210, 0.5);
    } else if (weapon === 'smg') {
      spawnBurst(this.noiseBuffer, 0.06, 'bandpass', 1850, 440, 0.48);
      spawnBurst(this.pinkBuffer, 0.1, 'lowpass', 960, 180, 0.42);
    } else if (weapon === 'carbine') {
      spawnBurst(this.noiseBuffer, 0.11, 'highpass', 1400, 390, 0.65);
      spawnBurst(this.pinkBuffer, 0.24, 'lowpass', 1500, 150, 0.68);
    } else if (weapon === 'rifle') {
      spawnBurst(this.noiseBuffer, 0.18, 'highpass', 980, 260, 0.85);
      spawnBurst(this.pinkBuffer, 0.52, 'lowpass', 1350, 95, 0.88);
    } else {
      spawnBurst(this.noiseBuffer, 0.18, 'bandpass', 1150, 210, 0.78);
      spawnBurst(this.pinkBuffer, 0.38, 'lowpass', 900, 90, 0.82);
    }
  }

  /**
   * Synchronized multi-stage firearm reload audio (mag out -> mag in -> bolt/slide/pump rack).
   */
  public playReload(weapon: WeaponId = 'pulse', durationMs = 1350): void {
    if (this.muted) return;
    this.unlock();
    this.cancelReloadSounds();
    this.cancelMechSounds();

    if (weapon === 'scatter') {
      // Shotgun shell clicks + pump finish
      const shells = Math.max(2, Math.min(3, Math.round(durationMs / 620)));
      for (let i = 0; i < shells; i++) {
        const delay = Math.round(durationMs * (0.14 + i * 0.22));
        this.reloadTimers.push(
          window.setTimeout(() => {
            this.makeMetalClack(2100, 0.04, 0.22, 0);
            this.makeSubPunch(140, 85, 0.04, 0.16, 0.025);
          }, delay),
        );
      }
      this.reloadTimers.push(
        window.setTimeout(() => {
          this.makeMetalClack(1350, 0.065, 0.32, 0);
          this.makeMetalClack(1800, 0.06, 0.34, 0.14);
        }, Math.round(durationMs * 0.78)),
      );
      return;
    }

    // Stage 1: Mag release click + slide out
    this.makeMetalClack(3400, 0.032, 0.24, 0);
    this.makeMetalClack(1700, 0.085, 0.2, 0.045);

    // Stage 2: New mag seated firmly with hollow thud + lock click
    const tMagIn = Math.round(durationMs * 0.46);
    this.reloadTimers.push(
      window.setTimeout(() => {
        this.makeSubPunch(weapon === 'rifle' ? 120 : 165, 72, 0.065, 0.26);
        this.makeMetalClack(weapon === 'rifle' ? 1900 : 2500, 0.05, 0.3, 0.015);
        this.makeMetalClack(3800, 0.03, 0.24, 0.06);
      }, tMagIn),
    );

    // Stage 3: Slide / charging handle / bolt rack
    const tRack = Math.round(durationMs * 0.78);
    this.reloadTimers.push(
      window.setTimeout(() => {
        if (weapon === 'pulse') {
          this.makeMetalClack(3100, 0.055, 0.3, 0);
          this.makeMetalClack(4100, 0.045, 0.32, 0.075);
        } else if (weapon === 'smg') {
          this.makeMetalClack(2600, 0.05, 0.26, 0);
          this.makeMetalClack(3400, 0.04, 0.28, 0.065);
        } else if (weapon === 'rifle') {
          this.makeMetalClack(2100, 0.075, 0.32, 0);
          this.makeMetalClack(1550, 0.07, 0.28, 0.09);
          this.makeMetalClack(2950, 0.05, 0.35, 0.19);
        } else {
          // Carbine charging handle slap
          this.makeMetalClack(2400, 0.065, 0.3, 0);
          this.makeMetalClack(3300, 0.045, 0.34, 0.085);
        }
      }, tRack),
    );
  }

  public playReloadComplete(): void {
    this.makeMetalClack(4200, 0.03, 0.18, 0);
  }

  public playActiveReloadSuccess(): void {
    this.cancelReloadSounds();
    this.makeMetalClack(3600, 0.035, 0.32, 0);
    this.playTone(760, 0.06, 'triangle', 0.11, 0.01);
    this.playTone(1140, 0.1, 'sine', 0.12, 0.06);
  }

  public playActiveReloadFail(): void {
    this.playTone(210, 0.09, 'sawtooth', 0.09, 0);
    this.playTone(155, 0.11, 'square', 0.08, 0.06);
  }

  public playWeaponSwap(): void {
    this.cancelReloadSounds();
    this.cancelMechSounds();
    this.makeMetalClack(1200, 0.055, 0.16, 0);
    this.makeMetalClack(2450, 0.04, 0.22, 0.075);
  }

  public playHitMarker(crit: boolean): void {
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = crit ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(crit ? 1520 : 940, now);
    osc.frequency.exponentialRampToValueAtTime(crit ? 2280 : 620, now + 0.075);
    gain.gain.setValueAtTime(crit ? 0.18 : 0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (crit ? 0.13 : 0.08));
    osc.connect(gain).connect(out);
    osc.start(now);
    osc.stop(now + 0.14);
    if (crit) {
      this.playTone(1980, 0.09, 'sine', 0.11, 0.04);
    }
  }

  public playBlocked(): void {
    this.playTone(340, 0.12, 'triangle', 0.12, 0);
    this.playTone(510, 0.1, 'sine', 0.09, 0.03);
  }

  public playIncomingHit(eliminated = false): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(eliminated ? [160, 50, 260] : [95, 28, 45]);
      } catch {
        // ignore
      }
    }
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime;

    // Layer 1: heavy visceral body impact thud
    this.makeSubPunch(eliminated ? 128 : 175, eliminated ? 26 : 36, eliminated ? 0.56 : 0.24, eliminated ? 0.52 : 0.36);
    if (this.pinkBuffer) {
      this.makeNoiseLayer(
        this.pinkBuffer,
        0,
        eliminated ? 0.52 : 0.22,
        'lowpass',
        eliminated ? 480 : 620,
        90,
        0.7,
        eliminated ? 0.72 : 0.52,
        eliminated ? 0.35 : 0.14,
      );
    }

    // Layer 2: sharp armor/flesh snap crack so every hit reads immediately like a real FPS
    if (this.noiseBuffer) {
      this.makeNoiseLayer(
        this.noiseBuffer,
        0,
        eliminated ? 0.12 : 0.068,
        'bandpass',
        eliminated ? 1400 : 2100,
        420,
        1.1,
        eliminated ? 0.62 : 0.44,
        0.1,
      );
    }

    // Layer 3: muffled ear-ring / shock sting (stronger and longer on elimination/death)
    const ringOsc = ctx.createOscillator();
    const ringGain = ctx.createGain();
    ringOsc.type = 'sine';
    ringOsc.frequency.setValueAtTime(eliminated ? 1850 : 2580, now);
    ringOsc.frequency.exponentialRampToValueAtTime(eliminated ? 980 : 2100, now + (eliminated ? 1.15 : 0.26));
    ringGain.gain.setValueAtTime(0.0001, now);
    ringGain.gain.linearRampToValueAtTime(eliminated ? 0.1 : 0.042, now + 0.015);
    ringGain.gain.exponentialRampToValueAtTime(0.0001, now + (eliminated ? 1.2 : 0.28));
    ringOsc.connect(ringGain).connect(out);
    ringOsc.start(now);
    ringOsc.stop(now + (eliminated ? 1.25 : 0.3));

    if (eliminated) {
      // Dramatic low flatline drop when killed
      this.makeSubPunch(82, 24, 0.9, 0.42, 0.18);
    }
  }

  public playHeartbeat(intensity = 0.6): void {
    const vol = Math.max(0.05, Math.min(0.32, intensity * 0.28));
    this.makeSubPunch(62, 34, 0.14, vol, 0);
    this.makeSubPunch(54, 30, 0.16, vol * 0.72, 0.19);
  }

  public playElimination(): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate([45, 25, 85]);
      } catch {
        // ignore
      }
    }
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime;

    // Punchy low confirmation thump
    this.makeSubPunch(190, 52, 0.22, 0.28, 0);

    // Crisp metallic double kill-confirm chime (classic FPS frag cue)
    const notes = [
      { f: 1174.66, d: 0.14, v: 0.2, t: 0 },     // D6
      { f: 1760.0, d: 0.22, v: 0.19, t: 0.055 }, // A6
      { f: 2349.32, d: 0.28, v: 0.13, t: 0.11 }, // D7 shimmer
    ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(n.f, now + n.t);
      gain.gain.setValueAtTime(0.0001, now + n.t);
      gain.gain.linearRampToValueAtTime(n.v, now + n.t + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.t + n.d);
      osc.connect(gain).connect(out);
      osc.start(now + n.t);
      osc.stop(now + n.t + n.d + 0.02);
    }

    // Crisp confirmation snap
    if (this.noiseBuffer) {
      this.makeNoiseLayer(this.noiseBuffer, 0, 0.055, 'highpass', 3200, 1800, 1.0, 0.3, 0.18);
    }
  }

  public playShieldOn(): void {
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(620, now + 0.22);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(gain).connect(out);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  public playEmptyClick(): void {
    this.makeMetalClack(4600, 0.022, 0.24, 0);
  }

  public playLowAmmoTick(remaining: number, maxAmmo: number): void {
    const threshold = maxAmmo <= 8 ? 1 : 3;
    if (remaining <= 0 || remaining > threshold) return;
    // Pitch climbs subtly on the final round to cue magazine exhaustion
    const pitch = remaining === 1 ? 3900 : 3000 + (threshold - remaining) * 320;
    this.makeMetalClack(pitch, 0.018, 0.14, 0.022);
  }

  public playChargeWarning(): void {
    this.playTone(620, 0.08, 'sine', 0.06, 0);
    this.playTone(780, 0.09, 'sine', 0.07, 0.09);
  }

  public playWaveClear(): void {
    this.playTone(440, 0.1, 'triangle', 0.1, 0);
    this.playTone(554.37, 0.1, 'triangle', 0.1, 0.08);
    this.playTone(659.25, 0.18, 'sine', 0.12, 0.16);
  }

  public playLockChirp(): void {
    this.playTone(1320, 0.04, 'sine', 0.05, 0);
  }

  public playCountdown(go = false): void {
    this.playTone(go ? 880 : 440, go ? 0.26 : 0.12, 'triangle', 0.14, 0);
    if (go) this.playTone(1174.66, 0.26, 'sine', 0.1, 0.06);
  }

  public playVictory(): void {
    this.playTone(523.25, 0.14, 'triangle', 0.14, 0);
    this.playTone(659.25, 0.14, 'triangle', 0.14, 0.11);
    this.playTone(783.99, 0.14, 'triangle', 0.14, 0.22);
    this.playTone(1046.5, 0.32, 'sine', 0.16, 0.34);
  }

  public playInviteChime(): void {
    this.playTone(783.99, 0.1, 'sine', 0.11, 0);
    this.playTone(1046.5, 0.16, 'triangle', 0.13, 0.08);
    this.playTone(1318.5, 0.22, 'sine', 0.09, 0.17);
  }

  private playTone(freq: number, dur: number, type: OscillatorType, vol: number, delay: number): void {
    const bus = this.getBus();
    if (!bus) return;
    const { ctx, out } = bus;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain).connect(out);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }
}

export const soundEngine = new SoundEngine();
