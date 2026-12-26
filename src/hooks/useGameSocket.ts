import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ClientMessage,
  OnlinePlayerInfo,
  RoomInviteInfo,
  RoomSnapshot,
  ServerMessage,
  ShotResultEvent,
  VestColorId,
  WeaponId,
} from '../shared/protocol';

interface UseGameSocketOptions {
  onShotEvent?: (ev: ShotResultEvent) => void;
  onReloadResult?: (success: boolean) => void;
  onMatchEnded?: (room: RoomSnapshot, winnerId: string | null) => void;
  onRoomSync?: (room: RoomSnapshot, playerId: string | null) => void;
  onInviteReceived?: (invite: RoomInviteInfo) => void;
}

const SESSION_STORAGE_KEY = 'mira_ar_session';

interface SavedSession {
  code: string;
  playerId: string;
  name: string;
  vestColor: string;
  weapon: string;
}

interface PresenceProfile {
  name: string;
  vestColor: VestColorId;
  weapon: WeaponId;
}

function loadSavedSession(): SavedSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedSession;
    if (parsed && typeof parsed.code === 'string' && typeof parsed.playerId === 'string') {
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function persistSession(session: SavedSession | null): void {
  try {
    if (session) sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    else sessionStorage.removeItem(SESSION_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function useGameSocket(options: UseGameSocketOptions = {}) {
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const inviteNoticeTimerRef = useRef<number | null>(null);
  const unmountedRef = useRef(false);
  const activeSessionRef = useRef<SavedSession | null>(loadSavedSession());
  const presenceProfileRef = useRef<PresenceProfile>({
    name: 'Jogador',
    vestColor: 'orange',
    weapon: 'pulse',
  });
  const lastSentProfileKeyRef = useRef<string>('');
  const playerIdRef = useRef<string | null>(null);
  const callbacksRef = useRef(options);
  callbacksRef.current = options;

  const [connected, setConnected] = useState(false);
  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [timeOffsetMs, setTimeOffsetMs] = useState(0);
  const [onlineId, setOnlineId] = useState<string | null>(null);
  const [onlinePlayers, setOnlinePlayers] = useState<OnlinePlayerInfo[]>([]);
  const [incomingInvite, setIncomingInvite] = useState<RoomInviteInfo | null>(null);
  const [sentInvites, setSentInvites] = useState<Record<string, number>>({});
  const [inviteNotice, setInviteNotice] = useState<string | null>(null);

  playerIdRef.current = playerId;

  const clearError = useCallback(() => setError(null), []);
  const clearInviteNotice = useCallback(() => {
    setInviteNotice(null);
    if (inviteNoticeTimerRef.current !== null) {
      window.clearTimeout(inviteNoticeTimerRef.current);
      inviteNoticeTimerRef.current = null;
    }
  }, []);

  const showNotice = useCallback((text: string) => {
    setInviteNotice(text);
    if (inviteNoticeTimerRef.current !== null) {
      window.clearTimeout(inviteNoticeTimerRef.current);
    }
    inviteNoticeTimerRef.current = window.setTimeout(() => {
      setInviteNotice(null);
      inviteNoticeTimerRef.current = null;
    }, 3200);
  }, []);

  const syncSessionFromRoom = (nextRoom: RoomSnapshot, myId: string | null) => {
    if (!myId) return;
    const me = nextRoom.players.find((p) => p.id === myId);
    if (me) {
      const nextSession: SavedSession = {
        code: nextRoom.code,
        playerId: myId,
        name: me.name,
        vestColor: me.vestColor,
        weapon: me.weapon,
      };
      activeSessionRef.current = nextSession;
      persistSession(nextSession);
    }
  };

  const connect = useCallback(() => {
    if (wsRef.current && (wsRef.current.readyState === WebSocket.OPEN || wsRef.current.readyState === WebSocket.CONNECTING)) {
      return wsRef.current;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;
    const ws = new WebSocket(url);
    wsRef.current = ws;

    ws.onopen = () => {
      setConnected(true);
      setError(null);
      ws.send(JSON.stringify({ type: 'ping', clientTime: Date.now() }));

      const prof = presenceProfileRef.current;
      ws.send(
        JSON.stringify({
          type: 'presence:register',
          name: prof.name,
          vestColor: prof.vestColor,
          weapon: prof.weapon,
        }),
      );
      lastSentProfileKeyRef.current = `${prof.name}|${prof.vestColor}|${prof.weapon}`;

      if (pingTimerRef.current !== null) window.clearInterval(pingTimerRef.current);
      pingTimerRef.current = window.setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping', clientTime: Date.now() }));
        }
      }, 4000);
      const saved = activeSessionRef.current;
      if (saved) {
        ws.send(
          JSON.stringify({
            type: 'room:join',
            code: saved.code,
            playerId: saved.playerId,
            name: saved.name,
            vestColor: saved.vestColor,
            weapon: saved.weapon,
          }),
        );
      }
    };

    ws.onmessage = (event) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(event.data)) as ServerMessage;
      } catch {
        return;
      }

      if (msg.type === 'pong') {
        const rtt = Date.now() - msg.clientTime;
        setTimeOffsetMs(msg.serverTime + rtt * 0.5 - Date.now());
      } else if (msg.type === 'presence:welcome') {
        setOnlineId(msg.onlineId);
        setOnlinePlayers(msg.players);
      } else if (msg.type === 'presence:list') {
        setOnlinePlayers(msg.players);
      } else if (msg.type === 'invite:received') {
        setIncomingInvite(msg.invite);
        callbacksRef.current.onInviteReceived?.(msg.invite);
      } else if (msg.type === 'invite:sent') {
        setSentInvites((prev) => ({ ...prev, [msg.targetId]: Date.now() }));
        showNotice(`Convite enviado para ${msg.targetName}!`);
      } else if (msg.type === 'invite:declined') {
        setSentInvites((prev) => {
          const next = { ...prev };
          delete next[msg.targetId];
          return next;
        });
        showNotice(`${msg.targetName} recusou o convite.`);
      } else if (msg.type === 'room:joined') {
        setPlayerId(msg.playerId);
        playerIdRef.current = msg.playerId;
        callbacksRef.current.onRoomSync?.(msg.room, msg.playerId);
        setRoom(msg.room);
        setError(null);
        setIncomingInvite(null);
        syncSessionFromRoom(msg.room, msg.playerId);
      } else if (msg.type === 'room:state') {
        // Keep RTT-compensated timeOffsetMs intact (updated by ping/pong every 4s)
        callbacksRef.current.onRoomSync?.(msg.room, playerIdRef.current);
        setRoom(msg.room);
        syncSessionFromRoom(msg.room, playerIdRef.current);
      } else if (msg.type === 'room:error') {
        setError(msg.message);
        if (msg.message.toLowerCase().includes('não encontrada')) {
          activeSessionRef.current = null;
          persistSession(null);
        }
      } else if (msg.type === 'combat:shot') {
        callbacksRef.current.onShotEvent?.(msg);
      } else if (msg.type === 'reload:result') {
        if (msg.playerId === playerIdRef.current) {
          callbacksRef.current.onReloadResult?.(msg.success);
        }
      } else if (msg.type === 'match:ended') {
        callbacksRef.current.onRoomSync?.(msg.room, playerIdRef.current);
        setRoom(msg.room);
        callbacksRef.current.onMatchEnded?.(msg.room, msg.winnerId);
      }
    };

    ws.onclose = () => {
      setConnected(false);
      setOnlinePlayers([]);
      setIncomingInvite(null);
      lastSentProfileKeyRef.current = '';
      if (pingTimerRef.current !== null) {
        window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
      if (!unmountedRef.current && reconnectTimerRef.current === null) {
        const delay = activeSessionRef.current ? 1100 : 2200;
        reconnectTimerRef.current = window.setTimeout(() => {
          reconnectTimerRef.current = null;
          connect();
        }, delay);
      }
    };

    ws.onerror = () => {
      setError('Sem conexão com o servidor de duelo.');
    };

    return ws;
  }, [showNotice]);

  const send = useCallback(
    (msg: ClientMessage) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(msg));
        return true;
      }
      const next = connect();
      if (next) {
        const handleOpen = () => {
          if (next.readyState === WebSocket.OPEN) {
            next.send(JSON.stringify(msg));
          }
          next.removeEventListener('open', handleOpen);
        };
        next.addEventListener('open', handleOpen);
        return true;
      }
      return false;
    },
    [connect],
  );

  const registerPresence = useCallback(
    (name: string, vestColor: VestColorId, weapon: WeaponId) => {
      const cleanName = name.trim() || 'Jogador';
      presenceProfileRef.current = { name: cleanName, vestColor, weapon };
      const key = `${cleanName}|${vestColor}|${weapon}`;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN && lastSentProfileKeyRef.current !== key) {
        lastSentProfileKeyRef.current = key;
        ws.send(
          JSON.stringify({
            type: 'presence:register',
            name: cleanName,
            vestColor,
            weapon,
          }),
        );
      }
    },
    [],
  );

  const sendInvite = useCallback(
    (targetId: string) => {
      send({ type: 'invite:send', targetId });
    },
    [send],
  );

  const respondInvite = useCallback(
    (inviteId: string, accepted: boolean) => {
      send({ type: 'invite:respond', inviteId, accepted });
      setIncomingInvite(null);
    },
    [send],
  );

  const leaveRoom = useCallback(() => {
    activeSessionRef.current = null;
    persistSession(null);
    setSentInvites({});
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'room:leave' }));
    }
    setRoom(null);
    setPlayerId(null);
    setError(null);
  }, []);

  // Auto-expire incoming invite cleanly
  useEffect(() => {
    if (!incomingInvite) return;
    const msLeft = Math.max(0, incomingInvite.expiresAt - Date.now());
    const id = window.setTimeout(() => {
      setIncomingInvite((cur) => (cur?.id === incomingInvite.id ? null : cur));
    }, msLeft);
    return () => window.clearTimeout(id);
  }, [incomingInvite]);

  // Clear sent invite badges once target joins our room or goes offline
  useEffect(() => {
    setSentInvites((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      let changed = false;
      const next = { ...prev };
      const now = Date.now();
      for (const id of keys) {
        const op = onlinePlayers.find((p) => p.id === id);
        if (!op || (room && op.roomCode === room.code) || now - prev[id] > 15000) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [onlinePlayers, room]);

  useEffect(() => {
    unmountedRef.current = false;
    connect();
    return () => {
      unmountedRef.current = true;
      activeSessionRef.current = null;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (pingTimerRef.current !== null) {
        window.clearInterval(pingTimerRef.current);
      }
      if (inviteNoticeTimerRef.current !== null) {
        window.clearTimeout(inviteNoticeTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [connect]);

  return {
    connected,
    room,
    playerId,
    error,
    timeOffsetMs,
    onlineId,
    onlinePlayers,
    incomingInvite,
    sentInvites,
    inviteNotice,
    clearError,
    clearInviteNotice,
    registerPresence,
    sendInvite,
    respondInvite,
    send,
    leaveRoom,
    connect,
  };
}
