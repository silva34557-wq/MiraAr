import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { WeaponId } from '../shared/protocol';
import { WeaponStage3D, type WeaponStageInputState } from '../game/weaponStage3d';

export interface WeaponStageHandle {
  triggerShot: (weaponId: WeaponId) => void;
  getMuzzleNormalized: () => { x: number; y: number };
}

interface WeaponStageCanvasProps {
  getState: () => WeaponStageInputState;
  className?: string;
}

export const WeaponStageCanvas = forwardRef<WeaponStageHandle, WeaponStageCanvasProps>(
  function WeaponStageCanvas({ getState, className = '' }, ref) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const stageRef = useRef<WeaponStage3D | null>(null);
    const getStateRef = useRef(getState);
    getStateRef.current = getState;

    useImperativeHandle(
      ref,
      () => ({
        triggerShot: (weaponId: WeaponId) => {
          stageRef.current?.triggerShot(weaponId);
        },
        getMuzzleNormalized: () => {
          return stageRef.current?.getMuzzleNormalized() ?? { x: 0.56, y: 0.6 };
        },
      }),
      [],
    );

    useEffect(() => {
      const el = mountRef.current;
      if (!el) return;
      const stage = new WeaponStage3D(el, () => getStateRef.current());
      stageRef.current = stage;
      return () => {
        stage.dispose();
        stageRef.current = null;
      };
    }, []);

    return (
      <div
        ref={mountRef}
        className={`pointer-events-none absolute inset-0 z-[12] ${className}`}
      />
    );
  },
);
