import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  ClientMessage,
  ServerMessage,
  RoomSnapshot,
  RoomSettings,
  PlayerSnapshot,
  VestColorId,
  WeaponId,
  HitQuality,
  MatchStatus,
  OnlinePlayerInfo,
  OnlinePlayerStatus,
  RoomInviteInfo,
} from './src/shared/protocol.ts';
import {
  WEAPONS,
  VEST_COLORS,
  MAX_HP,
  SHIELD_DURATION_MS,
  SHIELD_COOLDOWN_MS,
  RESPAWN_DURATION_MS,
  INVULN_AFTER_RESPAWN_MS,
  COUNTDOWN_MS,
  HEALTH_REGEN_DELAY_MS,
  HEALTH_REGEN_MOVING_DELAY_MS,
  HEALTH_REGEN_RATE_PER_SEC,
  HEALTH_REGEN_MOVING_RATE_PER_SEC,
  ACTIVE_RELOAD_WINDOW_START,
  ACTIVE_RELOAD_WINDOW_END,
  ACTIVE_RELOAD_PENALTY_MS,
  createFullAmmoMap,
  computeDistanceFalloff,
} from './src/shared/protocol.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const VALID_VESTS = new Set<string>(Object.keys(VEST_COLORS));
const VALID_WEAPONS = new Set<string>(Object.keys(WEAPONS));
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

interface InternalPlayer extends PlayerSnapshot {
  socket: WebSocket | null;
  lastShotAt: number;
  lastSeenAt: number;
  hpFloat: number;
  movingUntil: number;
  headingDeg: number | null;
  adsActive: boolean;
}

interface OnlineClientEntry {
  id: string;
  socket: WebSocket;
  name: string;
  vestColor: VestColorId;
  weapon: WeaponId;
}

interface PendingInviteEntry extends RoomInviteInfo {
  targetOnlineId: string;
}

interface InternalRoom {
  code: string;
  hostId: string;
  status: MatchStatus;
  settings: RoomSettings;
  players: Map<string, InternalPlayer>;
  countdownEndsAt: number;
  matchEndsAt: number;
  winnerId: string | null;
  lastEvent: string | null;
  createdAt: number;
  updatedAt: number;
}

const rooms = new Map<string, InternalRoom>();
const socketMeta = new WeakMap<WebSocket, { roomCode: string; playerId: string }>();
const onlineClients = new Map<string, OnlineClientEntry>();
const socketOnlineId = new WeakMap<WebSocket, string>();
const pendingInvites = new Map<string, PendingInviteEntry>();

function sanitizeName(raw: unknown): string {
  if (typeof raw !== 'string') return 'Jogador';
  const cleaned = raw.trim().replace(/\s+/g, ' ').slice(0, 16);
  return cleaned.length > 0 ? cleaned : 'Jogador';
}

function sanitizeVest(raw: unknown): VestColorId {
  return typeof raw === 'string' && VALID_VESTS.has(raw) ? (raw as VestColorId) : 'orange';
}

function sanitizeWeapon(raw: unknown): WeaponId {
  return typeof raw === 'string' && VALID_WEAPONS.has(raw) ? (raw as WeaponId) : 'pulse';
}

function sanitizeHitQuality(raw: unknown): HitQuality {
  if (raw === 'crit' || raw === 'body' || raw === 'miss') return raw;
  return 'miss';
}

function clamp(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, val));
}

function generateRoomCode(): string {
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return `M${Math.floor(100 + Math.random() * 899)}`;
}

function generatePlayerId(): string {
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function generateOnlineId(): string {
  return `u_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function generateInviteId(): string {
  return `inv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function serializeOnlinePlayers(): OnlinePlayerInfo[] {
  const list: OnlinePlayerInfo[] = [];
  for (const entry of onlineClients.values()) {
    if (entry.socket.readyState !== WebSocket.OPEN) continue;
    const meta = socketMeta.get(entry.socket);
    const room = meta ? rooms.get(meta.roomCode) : undefined;
    const roomPlayer = meta && room ? room.players.get(meta.playerId) : undefined;
    let status: OnlinePlayerStatus = 'available';
    let roomCode: string | null = null;
    if (room && roomPlayer) {
      roomCode = room.code;
      status = room.status === 'countdown' || room.status === 'playing' ? 'in_match' : 'in_room';
    }
    list.push({
      id: entry.id,
      name: roomPlayer?.name ?? entry.name,
      vestColor: roomPlayer?.vestColor ?? entry.vestColor,
      weapon: roomPlayer?.weapon ?? entry.weapon,
      status,
      roomCode,
    });
  }
  return list;
}

function broadcastOnlineList(): void {
  const payload = JSON.stringify({ type: 'presence:list', players: serializeOnlinePlayers() } satisfies ServerMessage);
  for (const entry of onlineClients.values()) {
    if (entry.socket.readyState === WebSocket.OPEN) {
      try {
        entry.socket.send(payload);
      } catch {
        // Ignore closed socket errors
      }
    }
  }
}

function pickDistinctVest(room: InternalRoom, preferred: VestColorId): VestColorId {
  const taken = new Set<VestColorId>();
  for (const p of room.players.values()) taken.add(p.vestColor);
  if (!taken.has(preferred)) return preferred;
  const order: VestColorId[] = ['orange', 'cyan', 'lime', 'yellow', 'red', 'magenta'];
  return order.find((c) => !taken.has(c)) ?? preferred;
}

function syncCurrentWeaponAmmo(p: InternalPlayer): void {
  const spec = WEAPONS[p.weapon];
  p.maxAmmo = spec.magazineSize;
  p.ammo = p.ammoByWeapon[p.weapon] ?? spec.magazineSize;
}

function serializeRoom(room: InternalRoom): RoomSnapshot {
  const now = Date.now();
  const players: PlayerSnapshot[] = [];
  for (const p of room.players.values()) {
    syncCurrentWeaponAmmo(p);
    players.push({
      id: p.id,
      name: p.name,
      vestColor: p.vestColor,
      weapon: p.weapon,
      ready: p.ready,
      connected: p.connected,
      hp: p.hp,
      maxHp: p.maxHp,
      ammo: p.ammo,
      maxAmmo: p.maxAmmo,
      ammoByWeapon: { ...p.ammoByWeapon },
      reloadingUntil: p.reloadingUntil,
      reloadingStartedAt: p.reloadingStartedAt,
      reloadingDurationMs: p.reloadingDurationMs,
      reloadingWeapon: p.reloadingWeapon,
      activeReloadAttempted: p.activeReloadAttempted,
      swapReadyAt: p.swapReadyAt,
      shieldActiveUntil: p.shieldActiveUntil,
      shieldCooldownUntil: p.shieldCooldownUntil,
      respawnAt: p.respawnAt,
      invulnUntil: p.invulnUntil,
      lastDamagedAt: p.lastDamagedAt,
      regenerating: p.regenerating,
      alive: p.alive,
      adsActive: p.adsActive,
      kills: p.kills,
      deaths: p.deaths,
      hits: p.hits,
      shots: p.shots,
      crits: p.crits,
      combo: p.combo,
      maxCombo: p.maxCombo,
      score: p.score,
    });
  }
  return {
    code: room.code,
    hostId: room.hostId,
    status: room.status,
    settings: { ...room.settings },
    players,
    countdownEndsAt: room.countdownEndsAt,
    matchEndsAt: room.matchEndsAt,
    serverTime: now,
    winnerId: room.winnerId,
    lastEvent: room.lastEvent,
  };
}

function sendJson(socket: WebSocket | null, msg: ServerMessage): void {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  try {
    socket.send(JSON.stringify(msg));
  } catch {
    // Ignore closed socket send errors
  }
}

function broadcast(room: InternalRoom, msg: ServerMessage): void {
  const serialized = JSON.stringify(msg);
  for (const p of room.players.values()) {
    if (p.socket && p.socket.readyState === WebSocket.OPEN) {
      try {
        p.socket.send(serialized);
      } catch {
        // Ignore
      }
    }
  }
}

function broadcastRoomState(room: InternalRoom): void {
  room.updatedAt = Date.now();
  broadcast(room, { type: 'room:state', room: serializeRoom(room) });
}

function beginReload(p: InternalPlayer, now: number): boolean {
  const spec = WEAPONS[p.weapon];
  const curAmmo = p.ammoByWeapon[p.weapon] ?? spec.magazineSize;
  if (p.reloadingUntil > now || curAmmo >= spec.magazineSize) return false;
  const durationMs = curAmmo > 0 ? spec.tacticalReloadMs : spec.reloadMs;
  p.reloadingWeapon = p.weapon;
  p.reloadingStartedAt = now;
  p.reloadingDurationMs = durationMs;
  p.reloadingUntil = now + durationMs;
  p.activeReloadAttempted = false;
  return true;
}

function clearReload(p: InternalPlayer): void {
  p.reloadingUntil = 0;
  p.reloadingStartedAt = 0;
  p.reloadingDurationMs = 0;
  p.reloadingWeapon = null;
  p.activeReloadAttempted = false;
}

function finishReloadIfDue(p: InternalPlayer, now: number): boolean {
  if (p.reloadingUntil > 0 && now >= p.reloadingUntil) {
    const rw = p.reloadingWeapon ?? p.weapon;
    p.ammoByWeapon[rw] = WEAPONS[rw].magazineSize;
    clearReload(p);
    syncCurrentWeaponAmmo(p);
    return true;
  }
  return false;
}

function resetPlayerForMatch(p: InternalPlayer): void {
  p.ammoByWeapon = createFullAmmoMap();
  syncCurrentWeaponAmmo(p);
  p.hp = MAX_HP;
  p.hpFloat = MAX_HP;
  p.maxHp = MAX_HP;
  clearReload(p);
  p.swapReadyAt = 0;
  p.shieldActiveUntil = 0;
  p.shieldCooldownUntil = 0;
  p.respawnAt = 0;
  p.invulnUntil = 0;
  p.lastDamagedAt = 0;
  p.movingUntil = 0;
  p.regenerating = false;
  p.alive = true;
  p.adsActive = false;
  p.kills = 0;
  p.deaths = 0;
  p.hits = 0;
  p.shots = 0;
  p.crits = 0;
  p.combo = 0;
  p.maxCombo = 0;
  p.score = 0;
  p.lastShotAt = 0;
}

function computeWinner(room: InternalRoom): string | null {
  const list = Array.from(room.players.values());
  if (list.length === 0) return null;
  list.sort((a, b) => {
    if (b.kills !== a.kills) return b.kills - a.kills;
    if (b.score !== a.score) return b.score - a.score;
    return a.deaths - b.deaths;
  });
  return list[0].id;
}

function endMatch(room: InternalRoom, winnerId: string | null, reason: string): void {
  if (room.status === 'ended') return;
  room.status = 'ended';
  room.winnerId = winnerId;
  room.lastEvent = reason;
  room.updatedAt = Date.now();
  broadcast(room, { type: 'match:ended', room: serializeRoom(room), winnerId });
  broadcastOnlineList();
}

function createPlayer(id: string, name: string, vestColor: VestColorId, weapon: WeaponId, socket: WebSocket): InternalPlayer {
  const ammoByWeapon = createFullAmmoMap();
  const spec = WEAPONS[weapon];
  return {
    id,
    name,
    vestColor,
    weapon,
    ready: false,
    connected: true,
    socket,
    hp: MAX_HP,
    maxHp: MAX_HP,
    ammo: ammoByWeapon[weapon],
    maxAmmo: spec.magazineSize,
    ammoByWeapon,
    reloadingUntil: 0,
    reloadingStartedAt: 0,
    reloadingDurationMs: 0,
    reloadingWeapon: null,
    activeReloadAttempted: false,
    swapReadyAt: 0,
    shieldActiveUntil: 0,
    shieldCooldownUntil: 0,
    respawnAt: 0,
    invulnUntil: 0,
    lastDamagedAt: 0,
    regenerating: false,
    alive: true,
    kills: 0,
    deaths: 0,
    hits: 0,
    shots: 0,
    crits: 0,
    combo: 0,
    maxCombo: 0,
    score: 0,
    lastShotAt: 0,
    lastSeenAt: Date.now(),
    hpFloat: MAX_HP,
    movingUntil: 0,
    headingDeg: null,
    adsActive: false,
  };
}

function sanitizeSettings(partial?: Partial<RoomSettings>, current?: RoomSettings): RoomSettings {
  const base: RoomSettings = current ?? {
    mode: 'color_ar',
    targetKills: 5,
    durationSec: 180,
  };
  const mode = partial?.mode === 'free_duel' || partial?.mode === 'color_ar' ? partial.mode : base.mode;
  const rawKills = Number(partial?.targetKills);
  const targetKills = Number.isFinite(rawKills) ? Math.max(3, Math.min(20, Math.round(rawKills))) : base.targetKills;
  const rawDur = Number(partial?.durationSec);
  const durationSec = Number.isFinite(rawDur) ? Math.max(60, Math.min(600, Math.round(rawDur))) : base.durationSec;
  return { mode, targetKills, durationSec };
}

function detachSocketFromRoom(ws: WebSocket): void {
  const meta = socketMeta.get(ws);
  if (!meta) return;
  socketMeta.delete(ws);
  const room = rooms.get(meta.roomCode);
  if (!room) return;
  const player = room.players.get(meta.playerId);
  if (!player) return;
  if (player.socket === ws) {
    player.socket = null;
    player.connected = false;
    player.adsActive = false;
    player.lastSeenAt = Date.now();
    // Auto-transfer host to an active connected player so room never gets stuck
    if (room.hostId === player.id) {
      const nextHost = Array.from(room.players.values()).find((p) => p.id !== player.id && p.connected);
      if (nextHost) {
        room.hostId = nextHost.id;
        room.lastEvent = `${nextHost.name} agora é o anfitrião.`;
      }
    }
    broadcastRoomState(room);
    broadcastOnlineList();
  }
}

function unregisterOnlineSocket(ws: WebSocket): void {
  const onlineId = socketOnlineId.get(ws);
  if (!onlineId) return;
  socketOnlineId.delete(ws);
  const existing = onlineClients.get(onlineId);
  if (existing && existing.socket === ws) {
    onlineClients.delete(onlineId);
    for (const [invId, inv] of pendingInvites.entries()) {
      if (inv.fromId === onlineId || inv.targetOnlineId === onlineId) {
        pendingInvites.delete(invId);
      }
    }
    broadcastOnlineList();
  }
}

function handleMessage(ws: WebSocket, rawText: string): void {
  let msg: ClientMessage;
  try {
    msg = JSON.parse(rawText) as ClientMessage;
  } catch {
    sendJson(ws, { type: 'room:error', message: 'Mensagem inválida.' });
    return;
  }

  if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

  if (msg.type === 'ping') {
    sendJson(ws, { type: 'pong', clientTime: msg.clientTime, serverTime: Date.now() });
    return;
  }

  if (msg.type === 'presence:register') {
    const onlineId = socketOnlineId.get(ws);
    if (!onlineId) return;
    const entry = onlineClients.get(onlineId);
    if (!entry) return;
    const nextName = sanitizeName(msg.name);
    const nextVest = sanitizeVest(msg.vestColor);
    const nextWeapon = sanitizeWeapon(msg.weapon);
    if (entry.name !== nextName || entry.vestColor !== nextVest || entry.weapon !== nextWeapon) {
      entry.name = nextName;
      entry.vestColor = nextVest;
      entry.weapon = nextWeapon;
      broadcastOnlineList();
    }
    return;
  }

  if (msg.type === 'invite:respond') {
    const responderId = socketOnlineId.get(ws);
    const responder = responderId ? onlineClients.get(responderId) : undefined;
    const invite = typeof msg.inviteId === 'string' ? pendingInvites.get(msg.inviteId) : undefined;
    if (!invite) {
      if (msg.accepted) {
        sendJson(ws, { type: 'room:error', message: 'Este convite já expirou ou foi cancelado.' });
      }
      return;
    }
    pendingInvites.delete(invite.id);
    if (Date.now() > invite.expiresAt) {
      if (msg.accepted) {
        sendJson(ws, { type: 'room:error', message: 'Este convite expirou.' });
      }
      return;
    }
    if (!msg.accepted) {
      const inviter = onlineClients.get(invite.fromId);
      if (inviter) {
        sendJson(inviter.socket, {
          type: 'invite:declined',
          inviteId: invite.id,
          targetId: responderId ?? invite.targetOnlineId,
          targetName: responder?.name ?? 'Jogador',
          roomCode: invite.roomCode,
        });
      }
      return;
    }
    const targetRoom = rooms.get(invite.roomCode);
    if (!targetRoom) {
      sendJson(ws, { type: 'room:error', message: 'A sala deste convite já foi encerrada.' });
    }
    return;
  }

  if (msg.type === 'room:create') {
    detachSocketFromRoom(ws);
    const code = generateRoomCode();
    const playerId = generatePlayerId();
    const name = sanitizeName(msg.name);
    const vestColor = sanitizeVest(msg.vestColor);
    const weapon = sanitizeWeapon(msg.weapon);
    const onlineId = socketOnlineId.get(ws);
    if (onlineId && onlineClients.has(onlineId)) {
      const oc = onlineClients.get(onlineId)!;
      oc.name = name;
      oc.vestColor = vestColor;
      oc.weapon = weapon;
    }
    const room: InternalRoom = {
      code,
      hostId: playerId,
      status: 'lobby',
      settings: sanitizeSettings(msg.settings),
      players: new Map(),
      countdownEndsAt: 0,
      matchEndsAt: 0,
      winnerId: null,
      lastEvent: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const player = createPlayer(playerId, name, vestColor, weapon, ws);
    player.ready = true;
    room.players.set(playerId, player);
    rooms.set(code, room);
    socketMeta.set(ws, { roomCode: code, playerId });
    sendJson(ws, { type: 'room:joined', code, playerId, room: serializeRoom(room) });
    broadcastOnlineList();
    return;
  }

  if (msg.type === 'room:join') {
    detachSocketFromRoom(ws);
    const code = typeof msg.code === 'string' ? msg.code.trim().toUpperCase().slice(0, 6) : '';
    const room = rooms.get(code);
    if (!room) {
      sendJson(ws, { type: 'room:error', message: 'Sala não encontrada. Verifique o código.' });
      return;
    }

    const onlineId = socketOnlineId.get(ws);
    if (onlineId && onlineClients.has(onlineId)) {
      const oc = onlineClients.get(onlineId)!;
      if (msg.name) oc.name = sanitizeName(msg.name);
      if (msg.vestColor) oc.vestColor = sanitizeVest(msg.vestColor);
      if (msg.weapon) oc.weapon = sanitizeWeapon(msg.weapon);
    }

    if (typeof msg.playerId === 'string' && room.players.has(msg.playerId)) {
      const existing = room.players.get(msg.playerId)!;
      existing.socket = ws;
      existing.connected = true;
      existing.lastSeenAt = Date.now();
      if (msg.name) existing.name = sanitizeName(msg.name);
      if (msg.vestColor) existing.vestColor = sanitizeVest(msg.vestColor);
      socketMeta.set(ws, { roomCode: code, playerId: existing.id });
      sendJson(ws, { type: 'room:joined', code, playerId: existing.id, room: serializeRoom(room) });
      broadcastRoomState(room);
      broadcastOnlineList();
      return;
    }

    if (room.players.size >= 8) {
      sendJson(ws, { type: 'room:error', message: 'A sala já atingiu o limite de 8 jogadores.' });
      return;
    }

    const playerId = generatePlayerId();
    const name = sanitizeName(msg.name);
    const vestColor = pickDistinctVest(room, sanitizeVest(msg.vestColor));
    const weapon = sanitizeWeapon(msg.weapon);
    const player = createPlayer(playerId, name, vestColor, weapon, ws);
    player.ready = true;
    room.players.set(playerId, player);
    socketMeta.set(ws, { roomCode: code, playerId });
    sendJson(ws, { type: 'room:joined', code, playerId, room: serializeRoom(room) });
    broadcastRoomState(room);
    broadcastOnlineList();
    return;
  }

  const meta = socketMeta.get(ws);
  if (!meta) return;
  const room = rooms.get(meta.roomCode);
  if (!room) return;
  const player = room.players.get(meta.playerId);
  if (!player) return;
  player.lastSeenAt = Date.now();
  const now = Date.now();

  finishReloadIfDue(player, now);

  switch (msg.type) {
    case 'invite:send': {
      const senderOnlineId = socketOnlineId.get(ws);
      if (!senderOnlineId) return;
      const target = typeof msg.targetId === 'string' ? onlineClients.get(msg.targetId) : undefined;
      if (!target || target.socket.readyState !== WebSocket.OPEN) {
        sendJson(ws, { type: 'room:error', message: 'Esse jogador acabou de ficar offline.' });
        return;
      }
      if (target.id === senderOnlineId) return;
      const targetMeta = socketMeta.get(target.socket);
      if (targetMeta?.roomCode === room.code) {
        sendJson(ws, { type: 'room:error', message: `${target.name} já está nesta sala.` });
        return;
      }
      if (room.players.size >= 8) {
        sendJson(ws, { type: 'room:error', message: 'A sala já está lotada.' });
        return;
      }
      const targetRoom = targetMeta ? rooms.get(targetMeta.roomCode) : undefined;
      if (targetRoom && (targetRoom.status === 'countdown' || targetRoom.status === 'playing')) {
        sendJson(ws, { type: 'room:error', message: `${target.name} está no meio de um duelo.` });
        return;
      }

      // Deduplicate any existing invite from the same room to the same recipient
      for (const [id, existingInv] of pendingInvites.entries()) {
        if (existingInv.roomCode === room.code && existingInv.targetOnlineId === target.id) {
          pendingInvites.delete(id);
        }
      }

      const invite: PendingInviteEntry = {
        id: generateInviteId(),
        roomCode: room.code,
        fromId: senderOnlineId,
        fromName: player.name,
        fromVestColor: player.vestColor,
        mode: room.settings.mode,
        expiresAt: now + 45000,
        targetOnlineId: target.id,
      };
      pendingInvites.set(invite.id, invite);
      sendJson(target.socket, {
        type: 'invite:received',
        invite: {
          id: invite.id,
          roomCode: invite.roomCode,
          fromId: invite.fromId,
          fromName: invite.fromName,
          fromVestColor: invite.fromVestColor,
          mode: invite.mode,
          expiresAt: invite.expiresAt,
        },
      });
      sendJson(ws, {
        type: 'invite:sent',
        inviteId: invite.id,
        targetId: target.id,
        targetName: target.name,
      });
      break;
    }

    case 'room:leave': {
      socketMeta.delete(ws);
      room.players.delete(player.id);
      if (room.players.size === 0) {
        rooms.delete(room.code);
      } else {
        if (room.hostId === player.id) {
          room.hostId = Array.from(room.players.keys())[0];
        }
        broadcastRoomState(room);
      }
      broadcastOnlineList();
      break;
    }

    case 'player:update': {
      if (msg.name !== undefined) player.name = sanitizeName(msg.name);
      if (msg.vestColor !== undefined) player.vestColor = sanitizeVest(msg.vestColor);
      if (msg.weapon !== undefined) {
        const nextWeapon = sanitizeWeapon(msg.weapon);
        if (nextWeapon !== player.weapon) {
          // Cancel any in-progress reload without gifting free ammo to either weapon
          clearReload(player);
          player.weapon = nextWeapon;
          player.adsActive = false;
          syncCurrentWeaponAmmo(player);
          if (room.status === 'playing' && player.alive) {
            // Fast tactical draw time rather than bogus reload penalty
            player.swapReadyAt = now + WEAPONS[nextWeapon].drawMs;
          } else {
            player.swapReadyAt = 0;
          }
        }
      }
      if (typeof msg.ready === 'boolean') player.ready = msg.ready;
      const oid = socketOnlineId.get(ws);
      if (oid && onlineClients.has(oid)) {
        const oc = onlineClients.get(oid)!;
        oc.name = player.name;
        oc.vestColor = player.vestColor;
        oc.weapon = player.weapon;
      }
      broadcastRoomState(room);
      broadcastOnlineList();
      break;
    }

    case 'player:ads': {
      const nextAds = Boolean(msg.active) && WEAPONS[player.weapon].opticType !== 'none';
      if (player.adsActive !== nextAds) {
        player.adsActive = nextAds;
        broadcastRoomState(room);
      }
      break;
    }

    case 'match:configure': {
      if (room.hostId !== player.id) return;
      room.settings = sanitizeSettings(msg.settings, room.settings);
      broadcastRoomState(room);
      break;
    }

    case 'match:start': {
      if (room.hostId !== player.id) return;
      if (room.players.size < 2) {
        sendJson(ws, { type: 'room:error', message: 'Aguarde pelo menos 2 jogadores na sala.' });
        return;
      }
      for (const p of room.players.values()) {
        resetPlayerForMatch(p);
      }
      room.status = 'countdown';
      room.winnerId = null;
      room.lastEvent = null;
      room.countdownEndsAt = now + COUNTDOWN_MS;
      room.matchEndsAt = room.countdownEndsAt + room.settings.durationSec * 1000;
      broadcastRoomState(room);
      broadcastOnlineList();
      break;
    }

    case 'match:rematch': {
      if (room.hostId !== player.id) return;
      room.status = 'lobby';
      room.winnerId = null;
      room.lastEvent = null;
      for (const p of room.players.values()) {
        resetPlayerForMatch(p);
        p.ready = true;
      }
      broadcastRoomState(room);
      broadcastOnlineList();
      break;
    }

    case 'player:reload': {
      if (room.status !== 'playing' || !player.alive) return;
      if (beginReload(player, now)) {
        broadcastRoomState(room);
      }
      break;
    }

    case 'player:active_reload': {
      if (room.status !== 'playing' || !player.alive) return;
      if (player.reloadingUntil <= now || player.activeReloadAttempted || player.reloadingDurationMs <= 0) return;
      const progress = (now - player.reloadingStartedAt) / player.reloadingDurationMs;
      // Ignore accidental instant double-taps right at start of reload
      if (progress < 0.18) return;
      player.activeReloadAttempted = true;
      if (progress >= ACTIVE_RELOAD_WINDOW_START && progress <= ACTIVE_RELOAD_WINDOW_END) {
        const rw = player.reloadingWeapon ?? player.weapon;
        player.ammoByWeapon[rw] = WEAPONS[rw].magazineSize;
        clearReload(player);
        syncCurrentWeaponAmmo(player);
        sendJson(ws, { type: 'reload:result', playerId: player.id, success: true });
      } else {
        player.reloadingUntil += ACTIVE_RELOAD_PENALTY_MS;
        player.reloadingDurationMs += ACTIVE_RELOAD_PENALTY_MS;
        sendJson(ws, { type: 'reload:result', playerId: player.id, success: false });
      }
      broadcastRoomState(room);
      break;
    }

    case 'player:shield': {
      if (room.status !== 'playing' || !player.alive) return;
      if (player.shieldCooldownUntil > now || player.shieldActiveUntil > now) return;
      player.shieldActiveUntil = now + SHIELD_DURATION_MS;
      player.shieldCooldownUntil = now + SHIELD_COOLDOWN_MS;
      broadcastRoomState(room);
      break;
    }

    case 'player:movement': {
      if (msg.moving) {
        player.movingUntil = now + 1500;
      }
      break;
    }

    case 'player:heading': {
      if (typeof msg.headingDeg === 'number' && Number.isFinite(msg.headingDeg)) {
        player.headingDeg = ((msg.headingDeg % 360) + 360) % 360;
      }
      break;
    }

    case 'shot:fired': {
      if (room.status !== 'playing' || !player.alive) return;
      if (player.swapReadyAt > now) return;
      const weaponId = player.weapon;
      const spec = WEAPONS[weaponId];

      if (player.reloadingUntil > now) return;
      const currentAmmo = player.ammoByWeapon[weaponId] ?? 0;
      if (currentAmmo <= 0) {
        if (beginReload(player, now)) broadcastRoomState(room);
        return;
      }
      if (now - player.lastShotAt < Math.max(80, spec.fireIntervalMs - 30)) {
        return;
      }

      player.lastShotAt = now;
      const nextAmmo = Math.max(0, currentAmmo - 1);
      player.ammoByWeapon[weaponId] = nextAmmo;
      syncCurrentWeaponAmmo(player);
      player.shots += 1;

      if (nextAmmo === 0) {
        beginReload(player, now);
      }

      const distanceM = clamp(msg.distanceM, 1.5, 60, spec.optimalRangeM);
      if (typeof msg.headingDeg === 'number' && Number.isFinite(msg.headingDeg)) {
        player.headingDeg = ((msg.headingDeg % 360) + 360) % 360;
      }
      let rawQuality = sanitizeHitQuality(msg.hitQuality);

      // Anti-exploit: in free_duel, never allow 100% auto-crits without verified aim
      if (room.settings.mode === 'free_duel' && rawQuality === 'crit') {
        rawQuality = 'body';
      }

      let target: InternalPlayer | null = null;
      if (rawQuality !== 'miss') {
        if (typeof msg.targetId === 'string' && room.players.has(msg.targetId) && msg.targetId !== player.id) {
          const candidate = room.players.get(msg.targetId)!;
          if (candidate.connected && candidate.alive) target = candidate;
        }
        if (!target) {
          for (const candidate of room.players.values()) {
            if (candidate.id !== player.id && candidate.connected && candidate.alive) {
              target = candidate;
              break;
            }
          }
        }
      }

      let damage = 0;
      let blocked = false;
      let eliminated = false;
      let outOfRange = false;
      let effectiveQuality: HitQuality = 'miss';

      if (target && target.alive && now >= target.invulnUntil) {
        const falloff = computeDistanceFalloff(weaponId, distanceM);
        if (falloff <= 0) {
          // Beyond weapon max effective range: shot does not connect
          outOfRange = true;
          effectiveQuality = 'miss';
          player.combo = 0;
        } else if (target.shieldActiveUntil > now) {
          blocked = true;
          effectiveQuality = rawQuality;
          player.combo = 0;
        } else {
          effectiveQuality = rawQuality;
          const mult = rawQuality === 'crit' ? spec.critMultiplier : 1;
          // Distance-aware pellet hits for scattergun
          let pelletsHit = 1;
          if (weaponId === 'scatter') {
            if (distanceM <= spec.optimalRangeM) {
              pelletsHit = rawQuality === 'crit' ? 5 : 4;
            } else if (distanceM <= 7.0) {
              pelletsHit = rawQuality === 'crit' ? 3 : 2;
            } else {
              pelletsHit = rawQuality === 'crit' ? 2 : 1;
            }
          }
          damage = Math.max(3, Math.round(spec.damage * pelletsHit * mult * falloff));
          target.hpFloat = Math.max(0, target.hpFloat - damage);
          target.hp = Math.round(target.hpFloat);
          target.lastDamagedAt = now;
          target.regenerating = false;
          player.hits += 1;
          player.combo += 1;
          if (player.combo > player.maxCombo) player.maxCombo = player.combo;
          if (rawQuality === 'crit') player.crits += 1;
          player.score += damage + (rawQuality === 'crit' ? 25 : 0);

          if (target.hp <= 0) {
            eliminated = true;
            target.hp = 0;
            target.hpFloat = 0;
            target.alive = false;
            target.adsActive = false;
            target.deaths += 1;
            target.combo = 0;
            target.respawnAt = now + RESPAWN_DURATION_MS;
            target.shieldActiveUntil = 0;
            clearReload(target);
            player.kills += 1;
            player.score += 100 + Math.min(player.combo * 15, 75);
            room.lastEvent = `${player.name} eliminou ${target.name}`;
          }
        }
      } else {
        player.combo = 0;
      }

      // Compute relative incoming hit direction in victim's screen frame (-PI/2 = front, +PI/2 = behind)
      let hitAngleRad: number | undefined;
      if (target && player.headingDeg !== null && target.headingDeg !== null) {
        const incomingBearing = (player.headingDeg + 180) % 360;
        const relDeg = ((incomingBearing - target.headingDeg + 540) % 360) - 180;
        hitAngleRad = -Math.PI * 0.5 + (relDeg * Math.PI) / 180;
      }

      broadcast(room, {
        type: 'combat:shot',
        shooterId: player.id,
        shooterName: player.name,
        targetId: target ? target.id : null,
        targetName: target ? target.name : null,
        weapon: weaponId,
        hitQuality: effectiveQuality,
        damage,
        blocked,
        eliminated,
        outOfRange,
        hitAngleRad,
        shooterHeadingDeg: player.headingDeg ?? undefined,
        ads: Boolean(msg.ads) || player.adsActive,
        distanceM,
        screenX: clamp(msg.screenX, 0, 1, 0.5),
        screenY: clamp(msg.screenY, 0, 1, 0.5),
        timestamp: now,
      });

      if (eliminated && player.kills >= room.settings.targetKills) {
        endMatch(room, player.id, `${player.name} venceu por abates!`);
      } else {
        broadcastRoomState(room);
      }
      break;
    }
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    let changed = false;

    if (room.status === 'countdown' && now >= room.countdownEndsAt) {
      room.status = 'playing';
      room.lastEvent = 'Duelo iniciado!';
      changed = true;
    }

    if (room.status === 'playing') {
      for (const p of room.players.values()) {
        if (finishReloadIfDue(p, now)) {
          changed = true;
        }
        if (!p.alive && p.respawnAt > 0 && now >= p.respawnAt) {
          p.alive = true;
          p.respawnAt = 0;
          p.hp = MAX_HP;
          p.hpFloat = MAX_HP;
          p.lastDamagedAt = 0;
          p.regenerating = false;
          p.ammoByWeapon = createFullAmmoMap();
          syncCurrentWeaponAmmo(p);
          clearReload(p);
          p.swapReadyAt = 0;
          p.invulnUntil = now + INVULN_AFTER_RESPAWN_MS;
          changed = true;
        } else if (p.alive && p.hp < MAX_HP && p.lastDamagedAt > 0) {
          const isMoving = p.movingUntil > now;
          const delayMs = isMoving ? HEALTH_REGEN_MOVING_DELAY_MS : HEALTH_REGEN_DELAY_MS;
          const canRegen = now - p.lastDamagedAt >= delayMs;
          if (canRegen) {
            const rate = isMoving ? HEALTH_REGEN_MOVING_RATE_PER_SEC : HEALTH_REGEN_RATE_PER_SEC;
            const nextHpFloat = Math.min(MAX_HP, p.hpFloat + rate * 0.2);
            const nextHp = Math.min(MAX_HP, Math.round(nextHpFloat));
            const wasRegen = p.regenerating;
            p.hpFloat = nextHpFloat;
            p.regenerating = nextHp < MAX_HP;
            if (nextHp !== p.hp || wasRegen !== p.regenerating) {
              p.hp = nextHp;
              changed = true;
            }
          } else if (p.regenerating) {
            p.regenerating = false;
            changed = true;
          }
        } else if (p.regenerating) {
          p.regenerating = false;
          changed = true;
        }
      }

      if (now >= room.matchEndsAt) {
        endMatch(room, computeWinner(room), 'Tempo esgotado!');
        continue;
      }
    }

    if (changed) {
      broadcastRoomState(room);
    }

    const anyConnected = Array.from(room.players.values()).some((p) => p.connected);
    if (!anyConnected && now - room.updatedAt > 30 * 60 * 1000) {
      rooms.delete(code);
    }
  }
}, 200);

async function startServer() {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: rooms.size });
  });

  app.get('/api/rooms/:code', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase().slice(0, 6);
    const room = rooms.get(code);
    if (!room) {
      res.status(404).json({ error: 'Sala não encontrada' });
      return;
    }
    res.json({ code: room.code, players: room.players.size, status: room.status });
  });

  const server = http.createServer(app);
  const hmrDisabled = process.env.DISABLE_HMR === 'true';

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: !hmrDisabled,
        ws: { server },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } else if (isProduction) {
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    // Disable TCP Nagle buffering so real-time shot/death packets leave immediately
    const rawSock = (ws as unknown as { _socket?: { setNoDelay?: (on: boolean) => void } })._socket;
    rawSock?.setNoDelay?.(true);

    const onlineId = generateOnlineId();
    socketOnlineId.set(ws, onlineId);
    onlineClients.set(onlineId, {
      id: onlineId,
      socket: ws,
      name: 'Jogador',
      vestColor: 'orange',
      weapon: 'pulse',
    });
    sendJson(ws, { type: 'presence:welcome', onlineId, players: serializeOnlinePlayers() });
    broadcastOnlineList();

    let msgWindowStart = Date.now();
    let msgCount = 0;
    ws.on('message', (data) => {
      const now = Date.now();
      if (now - msgWindowStart >= 1000) {
        msgWindowStart = now;
        msgCount = 0;
      }
      msgCount += 1;
      if (msgCount > 60) return;
      handleMessage(ws, data.toString());
    });
    ws.on('close', () => {
      detachSocketFromRoom(ws);
      unregisterOnlineSocket(ws);
    });
    ws.on('error', () => {
      detachSocketFromRoom(ws);
      unregisterOnlineSocket(ws);
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`MiraAR server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
