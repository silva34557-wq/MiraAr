import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  ClientMessage,
  RoomSnapshot,
  ServerMessage,
  ShotResultEvent,
} from '../shared/protocol';

interface UseGameSocketOptions {
  onShotEvent?: (ev: ShotResultEvent) => void;
  onReloadResult?: (success: boolean) => void;
  onMatchEnded?: (room: RoomSnapshot, winnerId: string | null) => void;
  onRoomSync?: (room: RoomSnapshot, playerId: string | null) => void;
}

const SESSION_STORAGE_KEY = 'mira_ar_session';

interface SavedSession {
  code: string;
  playerId: string;
  name: string;
  vestColor: string;
  weapon: string;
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
  const activeSessionRef = useRef<SavedSession | null>(loadSavedSession());
  const playerIdRef = useRef<string | null>(null);
  const callbacksRef = useRef(options);
  callbacksRef.current = options;

  const [connected, setConnected] = useState(false);
  const [room, setRoom] = useState<RoomSnapshot | null>(null);
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [timeOffsetMs, setTimeOffsetMs] = useState(0);

  playerIdRef.current = playerId;

  const clearError = useCallback(() => setError(null), []);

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
      } else if (msg.type === 'room:joined') {
        setPlayerId(msg.playerId);
        playerIdRef.current = msg.playerId;
        callbacksRef.current.onRoomSync?.(msg.room, msg.playerId);
        setRoom(msg.room);
        setError(null);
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
      if (pingTimerRef.current !== null) {
        window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
      if (wsRef.current === ws) {
        wsRef.current = null;
      }
      if (activeSessionRef.current && reconnectTimerRef.current === null) {
        reconnectTimerRef.current = window.setTimeout(() => {
          reconnectTimerRef.current = null;
          connect();
        }, 1200);
      }
    };

    ws.onerror = () => {
      setError('Sem conexão com o servidor de duelo.');
    };

    return ws;
  }, []);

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

  const leaveRoom = useCallback(() => {
    activeSessionRef.current = null;
    persistSession(null);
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

  useEffect(() => {
    connect();
    return () => {
      activeSessionRef.current = null;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      if (pingTimerRef.current !== null) {
        window.clearInterval(pingTimerRef.current);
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
    clearError,
    send,
    leaveRoom,
    connect,
  };
}
