import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { PerformanceMonitor } from '@react-three/drei';
import * as THREE from 'three';
import type { HallGeometry, Seat } from '@shared';
import { CameraRig, type RigCallbacks, type RigState } from './rig';
import { HallScene, type SceneProps } from './scene/HallScene';

export interface Hall3DHandle {
  rig(): CameraRig | null;
  invalidate(): void;
}

interface Props extends Omit<SceneProps, 'quality'> {
  callbacks: RigCallbacks;
  heightCm: number;
  trimCm: number;
  reduced: boolean;
  onState: (s: RigState) => void;
  onError: () => void;
  visible: boolean;
}

function RigDriver({ rig, onInvalidate }: { rig: CameraRig; onInvalidate: (f: () => void) => void }) {
  const { camera, size, invalidate } = useThree();
  useEffect(() => onInvalidate(invalidate), [invalidate, onInvalidate]);
  useEffect(() => {
    rig.onResize(performance.now());
    invalidate();
  }, [size.width, size.height, rig, invalidate]);
  useFrame(() => {
    rig.update(performance.now());
    rig.apply(camera as THREE.PerspectiveCamera, size.width, size.height);
  }, -1);
  return null;
}

export const Hall3D = forwardRef<Hall3DHandle, Props>(function Hall3D(props, ref) {
  const { hall, callbacks, heightCm, trimCm, reduced, onState, onError, visible } = props;
  const rigRef = useRef<CameraRig | null>(null);
  if (!rigRef.current || rigRef.current.hall !== hall) {
    rigRef.current = new CameraRig(hall, { ...callbacks, onState });
  }
  const rig = rigRef.current;
  rig.reduced = reduced;
  const inval = useRef<() => void>(() => undefined);
  const [quality, setQuality] = useState<'high' | 'low'>(() => (navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 4 ? 'low' : 'high'));
  const [dpr, setDpr] = useState(() => Math.min(window.devicePixelRatio || 1, quality === 'high' ? 2 : 1.25));

  useImperativeHandle(ref, () => ({ rig: () => rigRef.current, invalidate: () => inval.current() }));
  // отладка/автотесты: window.__RAKURS_DEBUG открывает доступ к камере для детерминированных скриншотов
  useEffect(() => {
    if ((window as unknown as { __RAKURS_DEBUG?: boolean }).__RAKURS_DEBUG) (window as unknown as { __rig?: CameraRig }).__rig = rig;
  }, [rig]);

  useEffect(() => {
    rig.heightCm = heightCm;
    rig.trimCm = trimCm;
  }, [rig, heightCm, trimCm]);

  // осмотр: палец/мышь
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);
  const onDown = (e: React.PointerEvent) => {
    if (rig.state !== 'seat') return;
    drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    rig.look(e.clientX - d.x, e.clientY - d.y);
    d.x = e.clientX;
    d.y = e.clientY;
  };
  const onUp = () => (drag.current = null);
  const onKey = (e: React.KeyboardEvent) => {
    const step = 40;
    if (e.key === 'ArrowLeft') rig.look(step, 0);
    else if (e.key === 'ArrowRight') rig.look(-step, 0);
    else if (e.key === 'ArrowUp') rig.look(0, step);
    else if (e.key === 'ArrowDown') rig.look(0, -step);
    else return;
    e.preventDefault();
  };

  return (
    <div
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onKeyDown={onKey}
      tabIndex={visible ? 0 : -1}
      aria-label="3D-вид зала. Стрелки — осмотреться."
      style={{ position: 'absolute', inset: 0 }}
    >
      <Canvas
        dpr={dpr}
        frameloop={visible ? 'always' : 'demand'}
        gl={{ antialias: true, powerPreference: 'high-performance', alpha: false }}
        camera={{ manual: true, near: 0.03, far: 400, position: [0, 30, 8] } as never}
        onCreated={({ gl, scene }) => {
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = 1.15;
          scene.background = new THREE.Color('#0b0b0e');
          gl.domElement.addEventListener('webglcontextlost', (ev) => {
            ev.preventDefault();
            onError();
          });
        }}
        fallback={null}
      >
        <PerformanceMonitor
          onDecline={() => {
            // на слабом устройстве сначала снижаем тени/детализацию, затем плотность пикселей
            if (quality === 'high') setQuality('low');
            else setDpr((d) => Math.max(0.75, d - 0.25));
          }}
        />
        <RigDriver rig={rig} onInvalidate={(f) => (inval.current = f)} />
        <HallScene {...props} quality={quality} />
      </Canvas>
    </div>
  );
});

export type { Seat };
