import type { HitQuality, WeaponId } from '../shared/protocol';
import {
  WEAPONS,
  SHIELD_DURATION_MS,
  SHIELD_COOLDOWN_MS,
  MAX_HP,
  HEALTH_REGEN_DELAY_MS,
  HEALTH_REGEN_MOVING_DELAY_MS,
  HEALTH_REGEN_RATE_PER_SEC,
  HEALTH_REGEN_MOVING_RATE_PER_SEC,
  ACTIVE_RELOAD_WINDOW_START,
  ACTIVE_RELOAD_WINDOW_END,
  ACTIVE_RELOAD_PENALTY_MS,
  createFullAmmoMap,
  computeDistanceFalloff,
} from '../shared/protocol';

export type DroneArchetype = 'scout' | 'armored' | 'sentinel';

export interface ArDrone {
  id: number;
  archetype: DroneArchetype;
  baseX: number;
  baseY: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  phase: number;
  radius: number;
  hp: number;
  maxHp: number;
  distanceM: number;
  hitFlash: number;
  spawnAnim: number;
  chargeProgress: number;
  chargeWarned: boolean;
  attackCooldown: number;
  points: number;
}

export interface TrainingSnapshot {
  hp: number;
  maxHp: number;
  regenerating: boolean;
  ammo: number;
  maxAmmo: number;
  ammoByWeapon: Record<WeaponId, number>;
  reloadingUntil: number;
  reloadingStartedAt: number;
  reloadingDurationMs: number;
  activeReloadAttempted: boolean;
  swapReadyAt: number;
  shieldActiveUntil: number;
  shieldCooldownUntil: number;
  weapon: WeaponId;
  score: number;
  bestScore: number;
  wave: number;
  combo: number;
  maxCombo: number;
  kills: number;
  hits: number;
  shots: number;
  crits: number;
  activeTargets: number;
  gameOver: boolean;
}

export interface FireTrainingResult {
  fired: boolean;
  reason?: 'reloading' | 'swapping' | 'empty' | 'cooldown' | 'gameover';
  hitQuality: HitQuality;
  damage: number;
  killed: boolean;
  outOfRange?: boolean;
  startedReload: boolean;
  impactX: number;
  impactY: number;
  pelletImpacts: Array<{ x: number; y: number; hit: boolean }>;
  targetArchetype?: DroneArchetype;
}

const BEST_SCORE_KEY = 'mira_ar_training_best';

export class TrainingSimulation {
  public drones: ArDrone[] = [];
  public hp = MAX_HP;
  public maxHp = MAX_HP;
  public weapon: WeaponId = 'pulse';
  public ammoByWeapon: Record<WeaponId, number> = createFullAmmoMap();
  public reloadingUntil = 0;
  public reloadingStartedAt = 0;
  public reloadingDurationMs = 0;
  public reloadingWeapon: WeaponId | null = null;
  public activeReloadAttempted = false;
  public swapReadyAt = 0;
  public shieldActiveUntil = 0;
  public shieldCooldownUntil = 0;
  public lastShotAt = 0;
  public score = 0;
  public bestScore = 0;
  public wave = 1;
  public combo = 0;
  public maxCombo = 0;
  public kills = 0;
  public hits = 0;
  public shots = 0;
  public crits = 0;
  public gameOver = false;

  public lookOffsetX = 0;
  public lookOffsetY = 0;

  private nextId = 1;
  private waveKills = 0;
  private waveTarget = 6;
  private spawnTimer = 0.6;
  private hitstopTimer = 0;
  private hpFloat = MAX_HP;
  private lastDamagedAt = 0;
  private movingUntil = 0;
  public regenerating = false;

  constructor() {
    this.bestScore = this.loadBest();
    this.reset('pulse');
  }

  public get ammo(): number {
    return this.ammoByWeapon[this.weapon] ?? 0;
  }

  private loadBest(): number {
    try {
      const val = Number(localStorage.getItem(BEST_SCORE_KEY) || 0);
      return Number.isFinite(val) ? val : 0;
    } catch {
      return 0;
    }
  }

  private saveBest(val: number): void {
    try {
      localStorage.setItem(BEST_SCORE_KEY, String(val));
    } catch {
      // ignore
    }
  }

  private clearReload(): void {
    this.reloadingUntil = 0;
    this.reloadingStartedAt = 0;
    this.reloadingDurationMs = 0;
    this.reloadingWeapon = null;
    this.activeReloadAttempted = false;
  }

  private finishReloadIfDue(nowMs: number): boolean {
    if (this.reloadingUntil > 0 && nowMs >= this.reloadingUntil) {
      const rw = this.reloadingWeapon ?? this.weapon;
      this.ammoByWeapon[rw] = WEAPONS[rw].magazineSize;
      this.clearReload();
      return true;
    }
    return false;
  }

  public setMoving(moving: boolean, nowMs: number): void {
    if (moving) {
      this.movingUntil = nowMs + 1500;
    }
  }

  public reset(weapon: WeaponId = 'pulse'): void {
    this.drones = [];
    this.hp = MAX_HP;
    this.hpFloat = MAX_HP;
    this.lastDamagedAt = 0;
    this.movingUntil = 0;
    this.regenerating = false;
    this.weapon = weapon;
    this.ammoByWeapon = createFullAmmoMap();
    this.clearReload();
    this.swapReadyAt = 0;
    this.shieldActiveUntil = 0;
    this.shieldCooldownUntil = 0;
    this.lastShotAt = 0;
    this.score = 0;
    this.wave = 1;
    this.waveKills = 0;
    this.waveTarget = 6;
    this.combo = 0;
    this.maxCombo = 0;
    this.kills = 0;
    this.hits = 0;
    this.shots = 0;
    this.crits = 0;
    this.gameOver = false;
    this.spawnTimer = 0.25;
    this.hitstopTimer = 0;
    this.lookOffsetX = 0;
    this.lookOffsetY = 0;
    this.spawnDrone();
    this.spawnDrone();
  }

  public setWeapon(weapon: WeaponId, nowMs: number): boolean {
    if (this.weapon === weapon) return false;
    this.finishReloadIfDue(nowMs);
    // Cancel active reload cleanly without gifting ammo to either weapon
    this.clearReload();
    this.weapon = weapon;
    this.swapReadyAt = nowMs + WEAPONS[weapon].drawMs;
    return true;
  }

  public startReload(nowMs: number): boolean {
    this.finishReloadIfDue(nowMs);
    const spec = WEAPONS[this.weapon];
    const curAmmo = this.ammoByWeapon[this.weapon] ?? spec.magazineSize;
    if (this.gameOver || this.reloadingUntil > nowMs || curAmmo >= spec.magazineSize) return false;
    const durationMs = curAmmo > 0 ? spec.tacticalReloadMs : spec.reloadMs;
    this.reloadingWeapon = this.weapon;
    this.reloadingStartedAt = nowMs;
    this.reloadingDurationMs = durationMs;
    this.reloadingUntil = nowMs + durationMs;
    this.activeReloadAttempted = false;
    return true;
  }

  public attemptActiveReload(nowMs: number): 'success' | 'fail' | 'ignored' {
    if (this.reloadingUntil <= nowMs || this.activeReloadAttempted || this.reloadingDurationMs <= 0) {
      return 'ignored';
    }
    const progress = (nowMs - this.reloadingStartedAt) / this.reloadingDurationMs;
    if (progress < 0.18) return 'ignored';
    this.activeReloadAttempted = true;
    if (progress >= ACTIVE_RELOAD_WINDOW_START && progress <= ACTIVE_RELOAD_WINDOW_END) {
      const rw = this.reloadingWeapon ?? this.weapon;
      this.ammoByWeapon[rw] = WEAPONS[rw].magazineSize;
      this.clearReload();
      return 'success';
    }
    this.reloadingUntil += ACTIVE_RELOAD_PENALTY_MS;
    this.reloadingDurationMs += ACTIVE_RELOAD_PENALTY_MS;
    return 'fail';
  }

  public activateShield(nowMs: number): boolean {
    if (this.gameOver || this.shieldCooldownUntil > nowMs || this.shieldActiveUntil > nowMs) return false;
    this.shieldActiveUntil = nowMs + SHIELD_DURATION_MS;
    this.shieldCooldownUntil = nowMs + SHIELD_COOLDOWN_MS;
    return true;
  }

  public triggerHitstop(durationSec = 0.045): void {
    this.hitstopTimer = Math.max(this.hitstopTimer, durationSec);
  }

  private spawnDrone(): void {
    const roll = Math.random();
    let archetype: DroneArchetype = 'scout';
    if (this.wave >= 2 && roll > 0.62) archetype = 'sentinel';
    if (this.wave >= 3 && roll > 0.82) archetype = 'armored';

    const distanceM = Number((2.8 + Math.random() * 14.2).toFixed(1));
    const scale = 1 / Math.max(0.7, distanceM * 0.16);

    const maxHp =
      archetype === 'armored' ? 84 + this.wave * 10 : archetype === 'sentinel' ? 46 + this.wave * 6 : 28 + this.wave * 4;
    const baseRadius =
      archetype === 'armored' ? 0.095 : archetype === 'sentinel' ? 0.072 : 0.062;

    const drone: ArDrone = {
      id: this.nextId++,
      archetype,
      baseX: (Math.random() - 0.5) * 0.68,
      baseY: (Math.random() - 0.5) * 0.34,
      x: 0.5,
      y: 0.5,
      vx: (Math.random() - 0.5) * (archetype === 'scout' ? 0.24 : 0.12) * (1 + this.wave * 0.08),
      vy: (Math.random() - 0.5) * 0.08,
      phase: Math.random() * Math.PI * 2,
      radius: Math.max(0.048, Math.min(0.11, baseRadius * Math.min(1.15, Math.max(0.75, scale)))),
      hp: maxHp,
      maxHp,
      distanceM,
      hitFlash: 0,
      spawnAnim: 0,
      chargeProgress: 0,
      chargeWarned: false,
      attackCooldown: archetype === 'sentinel' ? 2.4 + Math.random() * 1.4 : 4.2 + Math.random() * 1.6,
      points: archetype === 'armored' ? 180 : archetype === 'sentinel' ? 140 : 100,
    };
    drone.x = 0.5 + drone.baseX;
    drone.y = 0.5 + drone.baseY;
    this.drones.push(drone);
  }

  public update(
    rawDt: number,
    nowMs: number,
    callbacks: {
      onEnemyAttack: (damage: number, blocked: boolean, screenX: number, screenY: number) => void;
      onEnemyCharge?: () => void;
      onReloadComplete?: () => void;
    },
  ): void {
    if (this.gameOver) return;
    const dt = Math.min(rawDt, 0.05);

    if (this.finishReloadIfDue(nowMs)) {
      callbacks.onReloadComplete?.();
    }

    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      return;
    }

    const maxActive = Math.min(5, 2 + Math.floor((this.wave - 1) / 2));
    this.spawnTimer -= dt;
    if (this.drones.length < maxActive && this.spawnTimer <= 0) {
      this.spawnDrone();
      this.spawnTimer = Math.max(0.75, 1.8 - this.wave * 0.12);
    }

    const shieldUp = this.shieldActiveUntil > nowMs;

    for (const d of this.drones) {
      d.spawnAnim = Math.min(1, d.spawnAnim + dt * 4.5);
      d.hitFlash = Math.max(0, d.hitFlash - dt * 6);
      d.phase += dt * (d.archetype === 'scout' ? 2.6 : 1.5);

      d.baseX += d.vx * dt;
      d.baseY += d.vy * dt;

      if (d.baseX > 0.36 || d.baseX < -0.36) d.vx *= -1;
      if (d.baseY > 0.2 || d.baseY < -0.22) d.vy *= -1;

      const bobX = Math.sin(d.phase) * (d.archetype === 'scout' ? 0.032 : 0.015);
      const bobY = Math.cos(d.phase * 1.3) * 0.022;

      d.x = Math.max(0.1, Math.min(0.9, 0.5 + d.baseX + bobX + this.lookOffsetX));
      d.y = Math.max(0.18, Math.min(0.76, 0.46 + d.baseY + bobY + this.lookOffsetY));

      if (d.archetype === 'sentinel' || d.archetype === 'armored') {
        if (d.attackCooldown > 0) {
          d.attackCooldown -= dt;
          d.chargeProgress = 0;
          d.chargeWarned = false;
        } else {
          const chargeRate = d.archetype === 'sentinel' ? 0.56 : 0.42;
          d.chargeProgress += dt * chargeRate * (1 + Math.min(0.5, this.wave * 0.06));
          if (!d.chargeWarned && d.chargeProgress >= 0.38) {
            d.chargeWarned = true;
            callbacks.onEnemyCharge?.();
          }
          if (d.chargeProgress >= 1) {
            d.chargeProgress = 0;
            d.chargeWarned = false;
            d.attackCooldown = d.archetype === 'sentinel' ? 2.8 : 3.6;
            const dmg = d.archetype === 'armored' ? 18 : 12;
            if (!shieldUp) {
              this.hpFloat = Math.max(0, this.hpFloat - dmg);
              this.hp = Math.round(this.hpFloat);
              this.lastDamagedAt = nowMs;
              this.regenerating = false;
              this.combo = 0;
              if (this.hp <= 0) {
                this.hp = 0;
                this.hpFloat = 0;
                this.gameOver = true;
                if (this.score > this.bestScore) {
                  this.bestScore = this.score;
                  this.saveBest(this.bestScore);
                }
              }
            }
            callbacks.onEnemyAttack(dmg, shieldUp, d.x, d.y);
          }
        }
      }
    }

    // Gradual out-of-combat health regeneration (faster while running/moving!)
    if (!this.gameOver && this.hp < this.maxHp && this.lastDamagedAt > 0) {
      const isMoving = this.movingUntil > nowMs;
      const delayMs = isMoving ? HEALTH_REGEN_MOVING_DELAY_MS : HEALTH_REGEN_DELAY_MS;
      if (nowMs - this.lastDamagedAt >= delayMs) {
        const rate = isMoving ? HEALTH_REGEN_MOVING_RATE_PER_SEC : HEALTH_REGEN_RATE_PER_SEC;
        this.hpFloat = Math.min(this.maxHp, this.hpFloat + rate * dt);
        this.hp = Math.min(this.maxHp, Math.round(this.hpFloat));
        this.regenerating = this.hp < this.maxHp;
      } else {
        this.regenerating = false;
      }
    } else {
      this.regenerating = false;
    }
  }

  public fire(aimX: number, aimY: number, nowMs: number, onWaveClear?: (wave: number, heal: number) => void): FireTrainingResult {
    const spec = WEAPONS[this.weapon];
    this.finishReloadIfDue(nowMs);

    if (this.gameOver) {
      return { fired: false, reason: 'gameover', hitQuality: 'miss', damage: 0, killed: false, startedReload: false, impactX: aimX, impactY: aimY, pelletImpacts: [] };
    }
    if (this.swapReadyAt > nowMs) {
      return { fired: false, reason: 'swapping', hitQuality: 'miss', damage: 0, killed: false, startedReload: false, impactX: aimX, impactY: aimY, pelletImpacts: [] };
    }
    if (this.reloadingUntil > nowMs) {
      return { fired: false, reason: 'reloading', hitQuality: 'miss', damage: 0, killed: false, startedReload: false, impactX: aimX, impactY: aimY, pelletImpacts: [] };
    }
    const curAmmo = this.ammoByWeapon[this.weapon] ?? 0;
    if (curAmmo <= 0) {
      const startedReload = this.startReload(nowMs);
      return { fired: false, reason: 'empty', hitQuality: 'miss', damage: 0, killed: false, startedReload, impactX: aimX, impactY: aimY, pelletImpacts: [] };
    }
    if (nowMs - this.lastShotAt < spec.fireIntervalMs) {
      return { fired: false, reason: 'cooldown', hitQuality: 'miss', damage: 0, killed: false, startedReload: false, impactX: aimX, impactY: aimY, pelletImpacts: [] };
    }

    this.lastShotAt = nowMs;
    const nextAmmo = Math.max(0, curAmmo - 1);
    this.ammoByWeapon[this.weapon] = nextAmmo;
    this.shots += 1;

    let startedReload = false;
    if (nextAmmo === 0) {
      startedReload = this.startReload(nowMs);
    }

    // Real per-pellet raycast with spread!
    const pelletImpacts: Array<{ x: number; y: number; hit: boolean }> = [];
    const hitTotals = new Map<number, { drone: ArDrone; pellets: number; crit: boolean }>();
    const waveDamageBonus = 1 + Math.max(0, this.wave - 2) * 0.06;

    for (let i = 0; i < spec.pellets; i++) {
      const sx = i === 0 ? (Math.random() - 0.5) * spec.spread * 0.25 : (Math.random() - 0.5) * spec.spread * 1.45;
      const sy = i === 0 ? (Math.random() - 0.5) * spec.spread * 0.25 : (Math.random() - 0.5) * spec.spread * 1.45;
      const px = aimX + sx;
      const py = aimY + sy;

      let hitDrone: ArDrone | null = null;
      let bestDist = Infinity;
      for (const d of this.drones) {
        const dist = Math.hypot(px - d.x, (py - d.y) * 1.15);
        if (dist <= d.radius + 0.015 && dist < bestDist) {
          bestDist = dist;
          hitDrone = d;
        }
      }

      if (hitDrone) {
        pelletImpacts.push({ x: px, y: py, hit: true });
        const existing = hitTotals.get(hitDrone.id);
        const isCrit = bestDist <= hitDrone.radius * 0.48;
        if (existing) {
          existing.pellets += 1;
          existing.crit = existing.crit || isCrit;
        } else {
          hitTotals.set(hitDrone.id, { drone: hitDrone, pellets: 1, crit: isCrit });
        }
      } else {
        pelletImpacts.push({ x: px, y: py, hit: false });
      }
    }

    if (hitTotals.size === 0) {
      this.combo = 0;
      return {
        fired: true,
        hitQuality: 'miss',
        damage: 0,
        killed: false,
        startedReload,
        impactX: aimX,
        impactY: aimY,
        pelletImpacts,
      };
    }

    // Apply real distance-falloff damage to every hit drone
    let totalDamage = 0;
    let anyCrit = false;
    let anyKilled = false;
    let anyOutOfRange = false;
    let primaryDrone: ArDrone | null = null;

    for (const entry of hitTotals.values()) {
      const { drone, pellets, crit } = entry;
      primaryDrone = primaryDrone ?? drone;
      const falloff = computeDistanceFalloff(this.weapon, drone.distanceM);
      if (falloff <= 0) {
        anyOutOfRange = true;
        continue;
      }
      const dmg = Math.max(
        3,
        Math.round(spec.damage * pellets * (crit ? spec.critMultiplier : 1) * falloff * waveDamageBonus),
      );
      drone.hp -= dmg;
      drone.hitFlash = 1;
      totalDamage += dmg;
      if (crit) anyCrit = true;

      if (drone.hp <= 0) {
        anyKilled = true;
        this.kills += 1;
        this.waveKills += 1;
        const bonus = drone.points + Math.min(this.combo * 20, 140) + (crit ? 40 : 0);
        this.score += bonus;
        if (this.score > this.bestScore) {
          this.bestScore = this.score;
          this.saveBest(this.bestScore);
        }
        this.drones = this.drones.filter((item) => item.id !== drone.id);
        if (this.waveKills >= this.waveTarget) {
          this.wave += 1;
          this.waveKills = 0;
          this.waveTarget = 6 + this.wave * 2;
          const heal = Math.min(20, this.maxHp - this.hp);
          this.hpFloat = Math.min(this.maxHp, this.hpFloat + 20);
          this.hp = Math.min(this.maxHp, Math.round(this.hpFloat));
          onWaveClear?.(this.wave, heal);
        }
      } else {
        this.score += Math.round(dmg * 0.5);
      }
    }

    if (totalDamage === 0) {
      this.combo = 0;
      return {
        fired: true,
        hitQuality: 'miss',
        damage: 0,
        killed: false,
        outOfRange: anyOutOfRange,
        startedReload,
        impactX: primaryDrone ? primaryDrone.x : aimX,
        impactY: primaryDrone ? primaryDrone.y : aimY,
        pelletImpacts,
      };
    }

    this.hits += 1;
    this.combo += 1;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;
    if (anyCrit) {
      this.crits += 1;
      this.triggerHitstop(0.045);
    }
    if (anyKilled) {
      this.triggerHitstop(0.055);
    }

    return {
      fired: true,
      hitQuality: anyCrit ? 'crit' : 'body',
      damage: totalDamage,
      killed: anyKilled,
      outOfRange: false,
      startedReload,
      impactX: primaryDrone ? primaryDrone.x : aimX,
      impactY: primaryDrone ? primaryDrone.y : aimY,
      pelletImpacts,
      targetArchetype: primaryDrone?.archetype,
    };
  }

  public getSnapshot(): TrainingSnapshot {
    const spec = WEAPONS[this.weapon];
    return {
      hp: this.hp,
      maxHp: this.maxHp,
      regenerating: this.regenerating,
      ammo: this.ammo,
      maxAmmo: spec.magazineSize,
      ammoByWeapon: { ...this.ammoByWeapon },
      reloadingUntil: this.reloadingUntil,
      reloadingStartedAt: this.reloadingStartedAt,
      reloadingDurationMs: this.reloadingDurationMs,
      activeReloadAttempted: this.activeReloadAttempted,
      swapReadyAt: this.swapReadyAt,
      shieldActiveUntil: this.shieldActiveUntil,
      shieldCooldownUntil: this.shieldCooldownUntil,
      weapon: this.weapon,
      score: this.score,
      bestScore: this.bestScore,
      wave: this.wave,
      combo: this.combo,
      maxCombo: this.maxCombo,
      kills: this.kills,
      hits: this.hits,
      shots: this.shots,
      crits: this.crits,
      activeTargets: this.drones.length,
      gameOver: this.gameOver,
    };
  }
}
