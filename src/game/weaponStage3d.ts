import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { WeaponId } from '../shared/protocol';
import { createWeaponMaterialPack, type WeaponMaterialPack } from './weaponMaterials';
import { buildAllWeapons, type WeaponRig } from './weaponModels';
import { loadExternalWeaponRig } from './gltfWeaponLoader';
import { FpsArmsRig } from './fpsArmsLoader';

const EXTERNAL_WEAPON_MODELS: Partial<Record<WeaponId, { url: string; targetLength: number }>> = {
  pulse: { url: '/models/pulse.glb', targetLength: 0.28 },
  smg: { url: '/models/smg.glb', targetLength: 0.54 },
  carbine: { url: '/models/carbine.glb', targetLength: 0.72 },
  rifle: { url: '/models/rifle.glb', targetLength: 0.88 },
  scatter: { url: '/models/scatter.glb', targetLength: 0.82 },
};

export interface WeaponStageInputState {
  weapon: WeaponId;
  reloadProgress: number; // 0 idle, 0..1 reloading
  swapProgress: number; // 0 ready, 0..1 drawing
  timeSinceShotSec: number;
  reticleX: number; // 0..1
  reticleY: number; // 0..1
  swayX: number; // gyro / parallax
  swayY: number;
  runIntensity?: number; // 0..1 accelerometer motion
  adsActive?: boolean;
  videoEl: HTMLVideoElement | null;
}

interface ShellInstance {
  mesh: THREE.Mesh;
  active: boolean;
  life: number;
  maxLife: number;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
}

// Pre-allocated math helpers outside render loop (zero per-frame GC)
const _vec3A = new THREE.Vector3();
const _vec3B = new THREE.Vector3();
const _ikRightTarget = new THREE.Vector3();
const _ikLeftTarget = new THREE.Vector3();
const _targetColor = new THREE.Color();
const _baseKeyColor = new THREE.Color(0xfff1dc);
const _baseSkyColor = new THREE.Color(0xcce0f5);
const _baseGroundColor = new THREE.Color(0x3a322a);

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createMuzzleFlashTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const half = size * 0.5;

  const glow = ctx.createRadialGradient(half, half, 4, half, half, half);
  glow.addColorStop(0, 'rgba(255, 255, 255, 1)');
  glow.addColorStop(0.22, 'rgba(255, 224, 150, 0.95)');
  glow.addColorStop(0.5, 'rgba(255, 120, 40, 0.42)');
  glow.addColorStop(1, 'rgba(255, 60, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  ctx.save();
  ctx.translate(half, half);
  ctx.fillStyle = 'rgba(255, 252, 235, 0.92)';
  const spikes = 7;
  ctx.beginPath();
  for (let i = 0; i < spikes * 2; i++) {
    const a = (i * Math.PI) / spikes;
    const r = i % 2 === 0 ? half * (0.72 + (i % 3) * 0.1) : half * 0.18;
    const px = Math.cos(a) * r;
    const py = Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class WeaponStage3D {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly mats: WeaponMaterialPack;
  private readonly weapons: Record<WeaponId, WeaponRig>;
  private readonly pivotGroup: THREE.Group;
  private readonly swayGroup: THREE.Group;
  private readonly flashMesh: THREE.Mesh;
  private readonly flashMat: THREE.MeshBasicMaterial;
  private readonly flashTex: THREE.CanvasTexture;
  private readonly flashLight: THREE.PointLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly envTexture: THREE.Texture;
  private readonly shells: ShellInstance[] = [];
  private readonly shellGeoBrass: THREE.CylinderGeometry;
  private readonly shellGeoShotgun: THREE.CylinderGeometry;
  private readonly lightCanvas: HTMLCanvasElement;
  private readonly lightCtx: CanvasRenderingContext2D | null;
  private readonly isSoftwareGl: boolean;
  private readonly resizeObserver: ResizeObserver;
  private fpsArms: FpsArmsRig | null = null;

  private activeWeapon: WeaponId = 'pulse';
  private recoilKick = 0;
  private recoilPitch = 0;
  private muzzleFlash = 0;
  private curYaw = 0;
  private curPitch = 0;
  private curSwayX = 0;
  private curSwayY = 0;
  private curAds = 0;
  private curRun = 0;
  private curTime = 0;
  private lightSampleTimer = 0;
  private targetAmbientGain = 1.0;
  private curAmbientGain = 1.0;
  private disposed = false;

  // Frame loop control
  private frameId = 0;
  private lastTs = 0;
  private getState: () => WeaponStageInputState;

  constructor(container: HTMLElement, getState: () => WeaponStageInputState) {
    this.container = container;
    this.getState = getState;
    this.isSoftwareGl = detectSoftwareGl();

    this.renderer = new THREE.WebGLRenderer({
      alpha: true,
      premultipliedAlpha: false,
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.pointerEvents = 'none';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(h > w ? 62 : 46, w / h, 0.05, 10);
    this.camera.position.set(0, 0, 0);

    // Studio IBL environment map so brushed steel, chrome barrels, and optics reflect realistically
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envTexture;
    pmrem.dispose();

    // 3-point warm/cool lighting rig tuned for metallic weapon silhouettes over live video
    this.hemiLight = new THREE.HemisphereLight(0xcce0f5, 0x3a322a, 1.05);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfff1dc, 2.35);
    this.keyLight.position.set(1.6, 2.8, 1.4);
    this.scene.add(this.keyLight);

    // Cool rear-left rim light carving bevel highlights instead of cartoon black outlines
    this.rimLight = new THREE.DirectionalLight(0x9ec5ff, 1.55);
    this.rimLight.position.set(-2.2, 1.4, -1.6);
    this.scene.add(this.rimLight);

    // Dynamic muzzle flash light lighting up steel slide, receiver & gloves on fire
    this.flashLight = new THREE.PointLight(0xff9f40, 0, 2.4, 2);
    this.scene.add(this.flashLight);

    // Materials & procedural 3D weapon rigs
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.mats = createWeaponMaterialPack(maxAniso);
    this.weapons = buildAllWeapons(this.mats);

    this.pivotGroup = new THREE.Group();
    this.swayGroup = new THREE.Group();
    this.pivotGroup.add(this.swayGroup);
    this.scene.add(this.pivotGroup);

    (Object.keys(this.weapons) as WeaponId[]).forEach((id) => {
      const rig = this.weapons[id];
      rig.root.visible = id === this.activeWeapon;
      this.swayGroup.add(rig.root);
    });

    // Asynchronously upgrade weapons that have a real `.glb` 3D model in /public/models/
    (Object.entries(EXTERNAL_WEAPON_MODELS) as Array<[WeaponId, { url: string; targetLength: number }]>).forEach(
      ([id, cfg]) => {
        void loadExternalWeaponRig(id, cfg.url, maxAniso, cfg.targetLength, this.mats)
          .then((glbRig) => {
            if (this.disposed) {
              glbRig.dispose();
              return;
            }
            const prev = this.weapons[id];
            glbRig.root.visible = id === this.activeWeapon;
            if (this.fpsArms) {
              glbRig.leftHandGroup.visible = false;
              if (glbRig.rightHandGroup) glbRig.rightHandGroup.visible = false;
            }
            this.swayGroup.add(glbRig.root);
            this.swayGroup.remove(prev.root);
            prev.dispose();
            this.weapons[id] = glbRig;
            if (!this.isSoftwareGl) {
              this.renderer.compile(this.scene, this.camera);
            }
          })
          .catch((err) => {
            console.warn(`Fallback procedural mantido para ${id}:`, err);
          });
      },
    );

    // Asynchronously load the single shared 47-bone rigged FPS gloved arms model
    void FpsArmsRig.load('/models/fps_arms_gloved.glb', maxAniso)
      .then((arms) => {
        if (this.disposed) {
          arms.dispose();
          return;
        }
        this.fpsArms = arms;
        this.swayGroup.add(arms.root);
        (Object.keys(this.weapons) as WeaponId[]).forEach((id) => {
          const wRig = this.weapons[id];
          wRig.leftHandGroup.visible = false;
          if (wRig.rightHandGroup) wRig.rightHandGroup.visible = false;
        });
        if (!this.isSoftwareGl) {
          this.renderer.compile(this.scene, this.camera);
        }
      })
      .catch((err) => {
        console.warn('Mãos procedurais mantidas (falha ao carregar fps_arms_gloved.glb):', err);
      });

    // Additive volumetric muzzle flash starburst billboard
    this.flashTex = createMuzzleFlashTexture();
    this.flashMat = new THREE.MeshBasicMaterial({
      map: this.flashTex,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.flashMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.32), this.flashMat);
    this.flashMesh.visible = false;
    this.flashMesh.renderOrder = 10;
    this.scene.add(this.flashMesh);

    // Reusable 3D ejected shell casing pool (14 casings)
    this.shellGeoBrass = new THREE.CylinderGeometry(0.0052, 0.0054, 0.026, 10);
    this.shellGeoShotgun = new THREE.CylinderGeometry(0.0105, 0.0108, 0.056, 12);
    for (let i = 0; i < 14; i++) {
      const mesh = new THREE.Mesh(this.shellGeoBrass, this.mats.brass);
      mesh.visible = false;
      this.scene.add(mesh);
      this.shells.push({
        mesh,
        active: false,
        life: 0,
        maxLife: 0.72,
        vel: new THREE.Vector3(),
        spin: new THREE.Vector3(),
      });
    }

    // Tiny offscreen canvas for low-cost real-time camera light estimation
    this.lightCanvas = document.createElement('canvas');
    this.lightCanvas.width = 16;
    this.lightCanvas.height = 9;
    this.lightCtx = this.lightCanvas.getContext('2d', { willReadFrequently: true });

    this.resize();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.lastTs = performance.now();
    this.startLoop();
  }

  private resize(): void {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // Slightly wider vertical FOV on portrait phones so forward-pointing barrels look natural and clear the HUD
    this.camera.fov = h > w ? 62 : 46;
    this.camera.updateProjectionMatrix();
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private startLoop(): void {
    const tick = (ts: number) => {
      if (this.disposed) return;
      const dt = Math.min(0.05, Math.max(0.001, (ts - this.lastTs) / 1000));
      this.lastTs = ts;

      this.update(dt);
      this.renderer.render(this.scene, this.camera);

      if (this.isSoftwareGl) {
        this.afterDraw(() => tick(performance.now()));
      } else {
        this.frameId = window.requestAnimationFrame(tick);
      }
    };
    this.frameId = window.requestAnimationFrame(tick);
  }

  private sampleCameraLighting(video: HTMLVideoElement | null): void {
    if (!video || !this.lightCtx || video.readyState < 2 || video.videoWidth === 0) {
      this.targetAmbientGain = 1.0;
      return;
    }
    try {
      this.lightCtx.drawImage(video, 0, 0, 16, 9);
      const data = this.lightCtx.getImageData(0, 0, 16, 9).data;
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      const count = 16 * 9;
      for (let i = 0; i < data.length; i += 4) {
        rSum += data[i];
        gSum += data[i + 1];
        bSum += data[i + 2];
      }
      const rAvg = rSum / count / 255;
      const gAvg = gSum / count / 255;
      const bAvg = bSum / count / 255;
      const lum = rAvg * 0.299 + gAvg * 0.587 + bAvg * 0.114;

      // Adapt lighting mood to match dark bedroom vs bright daylight without crushing gun readability
      this.targetAmbientGain = Math.max(0.58, Math.min(1.42, 0.55 + lum * 1.15));

      _targetColor.setRGB(
        Math.min(1, rAvg * 0.55 + 0.55),
        Math.min(1, gAvg * 0.55 + 0.55),
        Math.min(1, bAvg * 0.55 + 0.55),
      );
      this.keyLight.color.copy(_baseKeyColor).lerp(_targetColor, 0.45);
      this.hemiLight.color.copy(_baseSkyColor).lerp(_targetColor, 0.4);
      this.hemiLight.groundColor.copy(_baseGroundColor).lerp(_targetColor, 0.28);
    } catch {
      // Ignore cross-origin or transient video decode errors
    }
  }

  public triggerShot(weaponId: WeaponId): void {
    const kick =
      weaponId === 'scatter'
        ? 0.088
        : weaponId === 'rifle'
          ? 0.095
          : weaponId === 'carbine'
            ? 0.042
            : weaponId === 'smg'
              ? 0.026
              : 0.036;
    const flip =
      weaponId === 'scatter'
        ? 0.19
        : weaponId === 'rifle'
          ? 0.2
          : weaponId === 'carbine'
            ? 0.072
            : weaponId === 'smg'
              ? 0.048
              : 0.068;

    this.recoilKick = Math.min(0.14, this.recoilKick + kick);
    this.recoilPitch = Math.min(0.28, this.recoilPitch + flip);
    this.muzzleFlash = 1.0;

    // Tint flash light blue-white for sniper or fiery amber for ballistic firearms
    if (weaponId === 'rifle') {
      this.flashLight.color.setHex(0xbde4ff);
      this.flashMat.color.setHex(0xd8f0ff);
    } else if (weaponId === 'scatter') {
      this.flashLight.color.setHex(0xffa938);
      this.flashMat.color.setHex(0xffd27a);
    } else {
      this.flashLight.color.setHex(0xffb347);
      this.flashMat.color.setHex(0xffe19c);
    }

    // Spawn spinning 3D brass casing (or red 12G shotgun hull delayed slightly for pump)
    const spawnDelayMs = weaponId === 'scatter' ? 300 : weaponId === 'rifle' ? 45 : 12;
    window.setTimeout(() => {
      if (!this.disposed) this.spawnCasing(weaponId);
    }, spawnDelayMs);
  }

  private spawnCasing(weaponId: WeaponId): void {
    const rig = this.weapons[this.activeWeapon];
    if (!rig) return;
    const slot = this.shells.find((s) => !s.active);
    if (!slot) return;

    rig.ejectionAnchor.getWorldPosition(_vec3A);
    slot.mesh.geometry = weaponId === 'scatter' ? this.shellGeoShotgun : this.shellGeoBrass;
    slot.mesh.material = weaponId === 'scatter' ? this.mats.shellRed : this.mats.brass;
    slot.mesh.position.copy(_vec3A);
    slot.mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    slot.mesh.visible = true;

    slot.active = true;
    slot.life = 0.78;
    slot.maxLife = 0.78;
    slot.vel.set(1.1 + Math.random() * 0.55, 0.95 + Math.random() * 0.4, 0.25 + (Math.random() - 0.5) * 0.35);
    slot.spin.set(12 + Math.random() * 14, 10 + Math.random() * 12, 8 + Math.random() * 10);
  }

  /**
   * Projects the exact 3D barrel muzzle world position onto normalized screen coordinates (0..1)
   * so 2D tracers burst straight out of the weapon tip.
   */
  public getMuzzleNormalized(): { x: number; y: number } {
    const rig = this.weapons[this.activeWeapon];
    if (!rig) return { x: 0.55, y: 0.6 };
    rig.root.updateWorldMatrix(true, true);
    rig.muzzleAnchor.getWorldPosition(_vec3A);
    _vec3A.project(this.camera);
    return {
      x: Math.max(0.05, Math.min(0.95, (_vec3A.x + 1) * 0.5)),
      y: Math.max(0.08, Math.min(0.92, (1 - _vec3A.y) * 0.5)),
    };
  }

  private update(dt: number): void {
    this.curTime += dt;
    const state = this.getState();

    // Switch visible 3D weapon rig
    if (state.weapon !== this.activeWeapon) {
      this.weapons[this.activeWeapon].root.visible = false;
      this.activeWeapon = state.weapon;
      this.weapons[this.activeWeapon].root.visible = true;
    }
    const rig = this.weapons[this.activeWeapon];

    // Real-time ambient light estimation (~5 times per second)
    this.lightSampleTimer += dt;
    if (this.lightSampleTimer >= 0.2) {
      this.lightSampleTimer = 0;
      this.sampleCameraLighting(state.videoEl);
    }
    this.curAmbientGain = THREE.MathUtils.damp(this.curAmbientGain, this.targetAmbientGain, 4.0, dt);
    this.keyLight.intensity = 2.25 * this.curAmbientGain;
    this.hemiLight.intensity = 1.0 * this.curAmbientGain;

    // Smooth recoil & muzzle flash decay
    this.recoilKick = THREE.MathUtils.damp(this.recoilKick, 0, 14, dt);
    this.recoilPitch = THREE.MathUtils.damp(this.recoilPitch, 0, 12, dt);
    this.muzzleFlash = Math.max(0, this.muzzleFlash - dt * 15);

    // Smooth aim tracking toward reticle + mobile gyro sway
    const isPortrait = this.camera.aspect < 0.9;
    const targetYaw = -(state.reticleX - 0.5) * 0.44 - state.swayX * 0.14;
    const targetPitch = (0.45 - state.reticleY) * 0.34 + state.swayY * 0.11;
    this.curYaw = THREE.MathUtils.damp(this.curYaw, targetYaw, 14, dt);
    this.curPitch = THREE.MathUtils.damp(this.curPitch, targetPitch, 14, dt);
    this.curSwayX = THREE.MathUtils.damp(this.curSwayX, state.swayX * 0.025, 10, dt);
    this.curSwayY = THREE.MathUtils.damp(this.curSwayY, state.swayY * 0.018, 10, dt);

    // Smoothly tuck weapon toward center & hide behind binocular/sniper scope glass during ADS
    this.curAds = THREE.MathUtils.damp(this.curAds, state.adsActive ? 1 : 0, 14, dt);
    this.swayGroup.visible = this.curAds < 0.65;

    // Physical movement sprint bob driven by phone accelerometer (damped out in ADS)
    const targetRun = Math.max(0, Math.min(1, state.runIntensity ?? 0)) * (1 - this.curAds * 0.85);
    this.curRun = THREE.MathUtils.damp(this.curRun, targetRun, 7, dt);

    // Mount weapon naturally at lower-right shoulder, keeping full gun & hands cleanly visible above mobile HUD
    const baseX = (isPortrait ? 0.045 : 0.125) * (1 - this.curAds * 0.72);
    const baseY = (isPortrait ? -0.14 : -0.11) - this.curAds * 0.08;
    const baseZ = (isPortrait ? -0.56 : -0.46) + this.curAds * 0.08;
    const breathX = Math.sin(this.curTime * 1.35) * 0.004;
    const breathY = Math.cos(this.curTime * 2.0) * 0.0035;
    const stride = this.curTime * 9.5;
    const runBobX = Math.sin(stride) * 0.014 * this.curRun;
    const runBobY = (Math.abs(Math.cos(stride)) - 0.5) * 0.016 * this.curRun;
    const runRoll = Math.sin(stride) * 0.045 * this.curRun;

    // Reload choreography (tilt, mag drop, bolt rack, shell flash)
    const rp = state.reloadProgress;
    let reloadRoll = 0;
    let reloadDropY = 0;
    let magDropY = 0;
    let actionBackZ = 0;
    let leftOffX = 0;
    let leftOffY = 0;

    if (rp > 0) {
      if (rp < 0.28) {
        const p = rp / 0.28;
        reloadRoll = -0.34 * p;
        reloadDropY = -0.045 * p;
        magDropY = -0.22 * p;
        leftOffX = -0.05 * p;
        leftOffY = -0.14 * p;
      } else if (rp < 0.58) {
        const p = (rp - 0.28) / 0.3;
        reloadRoll = -0.34;
        reloadDropY = -0.045 + Math.sin(p * Math.PI) * 0.012;
        magDropY = -0.22 * (1 - p);
        leftOffX = -0.05 * (1 - p);
        leftOffY = -0.14 * (1 - p);
      } else if (rp < 0.86) {
        const p = (rp - 0.58) / 0.28;
        reloadRoll = -0.34 * (1 - p * 0.75);
        reloadDropY = -0.036 * (1 - p * 0.75);
        actionBackZ = Math.sin(p * Math.PI) * 0.085;
        leftOffY = 0.025 * Math.sin(p * Math.PI);
      } else {
        const p = (rp - 0.86) / 0.14;
        reloadRoll = -0.085 * (1 - p);
        reloadDropY = -0.009 * (1 - p);
      }
    }

    const swapDropY = -state.swapProgress * 0.26;
    const swapRoll = state.swapProgress * 0.45;

    this.pivotGroup.position.set(
      baseX + breathX + runBobX + this.curSwayX,
      baseY + breathY + runBobY + this.curSwayY + reloadDropY + swapDropY,
      baseZ + this.recoilKick,
    );
    this.pivotGroup.rotation.set(
      this.curPitch + this.recoilPitch,
      this.curYaw,
      reloadRoll + swapRoll + runRoll,
      'YXZ',
    );

    // Per-weapon animated mechanical cycles along +Z (backward toward player!)
    const tShot = state.timeSinceShotSec;
    if (rig.slideGroup) {
      const slideRec = tShot < 0.09 ? Math.sin((tShot / 0.09) * Math.PI) * 0.055 : 0;
      const slideOffset = Math.max(slideRec, actionBackZ);
      if (rig.slideAxisLocal && rig.defaultSlidePos) {
        rig.slideGroup.position
          .copy(rig.defaultSlidePos)
          .addScaledVector(rig.slideAxisLocal, slideOffset);
      } else {
        rig.slideGroup.position.z = rig.defaultSlideZ + slideOffset;
      }
    }

    if (rig.boltGroup) {
      if (rig.id === 'rifle' && tShot > 0.22 && tShot < 0.72) {
        const p = (tShot - 0.22) / 0.5;
        const lift = p < 0.2 ? p / 0.2 : p > 0.8 ? (1 - p) / 0.2 : 1;
        const pull = Math.sin(p * Math.PI);
        rig.boltGroup.rotation.z = lift * 0.92;
        rig.boltGroup.position.z = rig.defaultBoltZ + pull * 0.075;
      } else {
        rig.boltGroup.rotation.z = 0;
        rig.boltGroup.position.z = rig.defaultBoltZ + actionBackZ;
      }
    }

    let pumpOffset = 0;
    if (rig.pumpGroup) {
      const pumpCycle =
        tShot > 0.16 && tShot < 0.54 ? Math.sin(((tShot - 0.16) / 0.38) * Math.PI) * 0.088 : 0;
      pumpOffset = Math.max(pumpCycle, actionBackZ);
      if (rig.pumpAxisLocal && rig.defaultPumpPos) {
        rig.pumpGroup.position
          .copy(rig.defaultPumpPos)
          .addScaledVector(rig.pumpAxisLocal, pumpOffset);
      } else {
        rig.pumpGroup.position.z = rig.defaultPumpZ + pumpOffset;
      }
      if (rig.isExternalGlb) {
        rig.leftHandGroup.position.set(
          rig.defaultLeftHandPos.x + leftOffX,
          rig.defaultLeftHandPos.y + leftOffY,
          rig.defaultLeftHandPos.z + pumpOffset,
        );
      }
    } else {
      rig.leftHandGroup.position.set(
        rig.defaultLeftHandPos.x + leftOffX,
        rig.defaultLeftHandPos.y + leftOffY,
        rig.defaultLeftHandPos.z,
      );
    }

    // Drive real 47-bone skinned FPS gloved arms via analytical 2-bone IK
    if (this.fpsArms) {
      const rSrc = rig.rightGripLocal ?? _vec3A.set(0.014, -0.044, 0.02);
      const lSrc = rig.leftGripLocal ?? rig.defaultLeftHandPos;
      _ikRightTarget.copy(rSrc);
      _ikLeftTarget.set(
        lSrc.x + leftOffX,
        lSrc.y + leftOffY,
        lSrc.z + (rig.pumpGroup && rig.isExternalGlb ? pumpOffset : 0),
      );
      this.fpsArms.update({
        weaponId: rig.id,
        rightTargetInParent: _ikRightTarget,
        leftTargetInParent: _ikLeftTarget,
        reloadProgress: rp,
        isPortrait,
      });
    }

    if (rig.magGroup) {
      if (rig.magAxisLocal) {
        rig.magGroup.position
          .copy(rig.defaultMagPos)
          .addScaledVector(rig.magAxisLocal, magDropY);
      } else {
        rig.magGroup.position.set(
          rig.defaultMagPos.x,
          rig.defaultMagPos.y + magDropY,
          rig.defaultMagPos.z,
        );
      }
    }

    if (rig.reloadShell) {
      const showShell = rp > 0.12 && rp < 0.72;
      rig.reloadShell.visible = showShell;
      if (showShell) {
        const phase = ((rp - 0.12) / 0.6) * Math.PI * 2;
        rig.reloadShell.position.y = -0.095 + Math.max(0, Math.sin(phase)) * 0.068;
      }
    }

    // Update dynamic muzzle flash light + volumetric billboard right at barrel tip
    rig.root.updateWorldMatrix(true, true);
    rig.muzzleAnchor.getWorldPosition(_vec3B);
    this.flashLight.position.copy(_vec3B);
    this.flashLight.intensity = this.muzzleFlash * 5.2;

    if (this.muzzleFlash > 0.05) {
      this.flashMesh.visible = true;
      this.flashMesh.position.copy(_vec3B);
      this.flashMesh.lookAt(this.camera.position);
      this.flashMesh.rotateZ(Math.sin(this.curTime * 97) * Math.PI);
      const flashScale =
        (rig.id === 'scatter' ? 1.35 : rig.id === 'rifle' ? 1.25 : 0.85) *
        (0.55 + this.muzzleFlash * 0.7);
      this.flashMesh.scale.setScalar(flashScale);
      this.flashMat.opacity = Math.min(1, this.muzzleFlash * 1.15);
    } else {
      this.flashMesh.visible = false;
    }

    // Step spinning 3D brass shell casings
    for (const s of this.shells) {
      if (!s.active) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        s.mesh.visible = false;
        continue;
      }
      s.vel.y -= 5.8 * dt;
      s.mesh.position.addScaledVector(s.vel, dt);
      s.mesh.rotation.x += s.spin.x * dt;
      s.mesh.rotation.y += s.spin.y * dt;
      s.mesh.rotation.z += s.spin.z * dt;
    }
  }

  public dispose(): void {
    this.disposed = true;
    window.cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.resizeObserver.disconnect();

    (Object.keys(this.weapons) as WeaponId[]).forEach((id) => this.weapons[id].dispose());
    this.fpsArms?.dispose();
    this.mats.dispose();
    this.flashMesh.geometry.dispose();
    this.flashMat.dispose();
    this.flashTex.dispose();
    this.shellGeoBrass.dispose();
    this.shellGeoShotgun.dispose();
    this.envTexture.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
