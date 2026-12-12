import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';
import {
  DEFAULT_HEIGHT_CM,
  type HallGeometry,
  type Seat,
  personLayout,
  personVariant,
  seatDims,
} from '@shared';
import { makeScreenMaterial, makeSubtitleTexture } from './screenMaterial';

RectAreaLightUniformsLib.init();

// Оформление по мотивам двух типов залов: серые кресла с красными подголовниками и чёрные кожаные лаунж-кресла
const FABRIC = new THREE.Color('#56575c');
const SHELL = new THREE.Color('#2c2d31');
const HEADREST = new THREE.Color('#c8323c');
const LEATHER = new THREE.Color('#18181a');
const GRAPHITE = new THREE.Color('#232326');
const AMBER = new THREE.Color('#F0B44C'); // выбранное место

export interface SceneProps {
  hall: HallGeometry;
  sessionId: string;
  /** места, где сидят зрители (по выбранному режиму) */
  occupied: Set<string>;
  heights: Map<string, number>;
  selected: Set<string>;
  activeSeat: string | null;
  subtitles: boolean;
  subtitleLines: [string, string];
  quality: 'high' | 'low';
}

const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const v = new THREE.Vector3();
const sc = new THREE.Vector3();

function setTRS(mesh: THREE.InstancedMesh, i: number, pos: [number, number, number], scale: [number, number, number] = [1, 1, 1], rot?: THREE.Quaternion) {
  m4.compose(v.set(...pos), rot ?? q.identity(), sc.set(...scale));
  mesh.setMatrixAt(i, m4);
}

/** Комната: ступенчатый пол, стены с акустическими панелями, экран с рамкой, огни проходов. */
function Room({ hall, quality }: { hall: HallGeometry; quality: 'high' | 'low' }) {
  const { screen } = hall;
  const rows = hall.rows.map((r) => hall.seats.find((s) => s.row === r)!);
  const lastZ = rows[rows.length - 1].z + 1.4;
  const halfW = Math.max(...hall.seats.map((x) => Math.abs(x.x))) + 1.75;
  const decor = hall.decor ?? 'lounge';
  const topY = screen.bottomY + screen.height + 2.4;
  const aisleX = useMemo(() => {
    if (hall.aisleX) return hall.aisleX;
    const xs: number[] = [];
    for (const a of hall.aisleAfter) {
      const s1 = hall.seats.find((s) => s.row === hall.rows[0] && s.number === a);
      const s2 = hall.seats.find((s) => s.row === hall.rows[0] && s.number === a + 1);
      if (s1 && s2) xs.push((s1.x + s2.x) / 2);
    }
    return xs;
  }, [hall]);
  const screenMat = useMemo(() => makeScreenMaterial(screen.width / screen.height), [screen.width, screen.height]);
  useFrame((_, dt) => {
    screenMat.uniforms.uTime.value += dt;
  });
  const floorMat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#141216', roughness: 0.95 }), []);
  const wallMat = useMemo(() => new THREE.MeshStandardMaterial({ color: decor === 'comfort' ? '#2a2b2f' : '#0e0e10', roughness: 0.92 }), [decor]);
  const panelMat = useMemo(() => new THREE.MeshStandardMaterial({ color: decor === 'comfort' ? '#323337' : '#151517', roughness: 0.85 }), [decor]);
  const stepEdge = useMemo(() => new THREE.MeshStandardMaterial({ color: '#221f22', roughness: 0.6, metalness: 0.1 }), []);
  const aisleLight = useMemo(() => new THREE.MeshStandardMaterial({ color: '#000', emissive: '#f4f1ea', emissiveIntensity: 1.4 }), []);
  const panels = useMemo(() => {
    const out: { x: number; y: number; z: number; w: number; h: number }[] = [];
    for (const side of [-1, 1])
      for (let z = 1.2; z < lastZ - 0.5; z += 1.6) for (let y = 1.0; y < topY - 0.8; y += 1.5) out.push({ x: side * (halfW - 0.06), y: y + 0.65, z: z + 0.7, w: 1.42, h: 1.36 });
    return out;
  }, [lastZ, topY]);
  const panelRef = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const m = panelRef.current!;
    panels.forEach((p, i) => setTRS(m, i, [p.x, p.y, p.z], [0.08, p.h, p.w]));
    m.instanceMatrix.needsUpdate = true;
  }, [panels]);

  return (
    <group>
      {/* экран: собственная процедурная текстура на плоскости */}
      <mesh position={[0, screen.bottomY + screen.height / 2, screen.z]} material={screenMat} name="screen">
        <planeGeometry args={[screen.width, screen.height]} />
      </mesh>
      <mesh position={[0, screen.bottomY + screen.height / 2, screen.z - 0.02]}>
        <planeGeometry args={[screen.width + 0.5, screen.height + 0.4]} />
        <meshBasicMaterial color="#050506" />
      </mesh>
      <rectAreaLight
        position={[0, screen.bottomY + screen.height / 2, screen.z + 0.05]}
        width={screen.width}
        height={screen.height}
        intensity={quality === 'high' ? 4.2 : 3.6}
        color="#f2d2b0"
        rotation={[0, 0, 0]}
        onUpdate={(l) => l.lookAt(0, screen.bottomY + screen.height / 2, 10)}
      />
      <hemisphereLight args={['#4a3d42', '#0d0c0e', 0.75]} />
      <ambientLight intensity={0.22} />
      {/* пол перед первым рядом */}
      <mesh position={[0, -0.01, (rows[0].z - 0.5) / 2]} material={floorMat}>
        <boxGeometry args={[halfW * 2, 0.02, rows[0].z - 0.5]} />
      </mesh>
      {/* ступени рядов */}
      {rows.map((s, i) => {
        const z0 = i === 0 ? s.z - 0.5 : (rows[i - 1].z + s.z) / 2;
        const z1 = i === rows.length - 1 ? lastZ : (s.z + rows[i + 1].z) / 2;
        const top = s.floorY;
        return (
          <group key={s.row}>
            <mesh position={[0, top / 2 - 0.005, (z0 + z1) / 2]} material={floorMat}>
              <boxGeometry args={[halfW * 2, top + 0.01, z1 - z0]} />
            </mesh>
            <mesh position={[0, top - 0.005, z0 + 0.01]} material={stepEdge}>
              <boxGeometry args={[halfW * 2, 0.012, 0.03]} />
            </mesh>
            {aisleX.map((ax) => (
              <mesh key={ax} position={[ax, top + 0.006, z0 + 0.03]} material={aisleLight}>
                <boxGeometry args={[0.9, 0.012, 0.02]} />
              </mesh>
            ))}
            {/* промежуточные ступени в проходах: подъём ряда ≈0,4 м делится на 2–3 ступени с подсветкой */}
            {i > 0 &&
              aisleX.flatMap((ax) => {
                const prev = rows[i - 1].floorY;
                const rise = top - prev;
                const n = Math.max(1, Math.round(rise / 0.15));
                const d = Math.min(0.3, (z0 - rows[i - 1].z - 0.1) / n);
                return Array.from({ length: n - 1 }, (_, k) => {
                  const h = prev + (rise * (k + 1)) / n;
                  const zs = z0 - (n - 1 - k) * d;
                  return (
                    <group key={`${ax}-${k}`}>
                      <mesh position={[ax, (prev + h) / 2, zs - d / 2 + 0.001]} material={floorMat}>
                        <boxGeometry args={[0.92, h - prev, d]} />
                      </mesh>
                      <mesh position={[ax, h + 0.006, zs - d + 0.02]} material={aisleLight}>
                        <boxGeometry args={[0.9, 0.012, 0.02]} />
                      </mesh>
                    </group>
                  );
                });
              })}
          </group>
        );
      })}
      {/* стены и потолок — плоскости, обращённые внутрь зала: при виде сверху/снаружи они не закрывают кресла */}
      {[-1, 1].map((side) => (
        <mesh key={side} position={[side * halfW, topY / 2, lastZ / 2]} rotation={[0, -side * Math.PI / 2, 0]} material={wallMat}>
          <planeGeometry args={[lastZ + 1, topY + 1]} />
        </mesh>
      ))}
      <instancedMesh ref={panelRef} args={[undefined, undefined, panels.length]} material={panelMat}>
        <boxGeometry args={[1, 1, 1]} />
      </instancedMesh>
      <mesh position={[0, topY, lastZ / 2]} rotation={[Math.PI / 2, 0, 0]} material={wallMat}>
        <planeGeometry args={[halfW * 2, lastZ + 1]} />
      </mesh>
      <mesh position={[0, topY / 2, lastZ + 0.05]} rotation={[0, Math.PI, 0]} material={wallMat}>
        <planeGeometry args={[halfW * 2, topY + 1]} />
      </mesh>
      <mesh position={[0, topY / 2, -0.08]} material={wallMat}>
        <planeGeometry args={[halfW * 2, topY + 1]} />
      </mesh>
      {/* слабый свет из проекционной: спины и затылки читаются */}
      <directionalLight position={[0, topY + 1, lastZ + 4]} intensity={0.55} color="#cfc6bd" />
      <Decor decor={decor} halfW={halfW} lastZ={lastZ} topY={topY} firstZ={rows[0].z} quality={quality} />
      {quality === 'high' &&
        aisleX.map((ax) => <pointLight key={ax} position={[ax, 0.5, (rows[0].z + lastZ) / 2]} intensity={0.35} distance={8} color="#f4f1ea" decay={2} />)}
    </group>
  );
}

function wallWashTexture() {
  // V-образная заливка света от настенного бра вверх
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d')!;
  const img = g.createImageData(128, 128);
  for (let y = 0; y < 128; y++)
    for (let x = 0; x < 128; x++) {
      const u = (x - 64) / 64;
      const v = 1 - y / 128; // 0 внизу (источник) → 1 вверху
      const cone = Math.max(0, 1 - Math.abs(u) / (0.08 + v * 0.95));
      const a = cone * Math.pow(1 - v, 1.4) * 255;
      const i = (y * 128 + x) * 4;
      img.data[i] = 255;
      img.data[i + 1] = 226;
      img.data[i + 2] = 180;
      img.data[i + 3] = a;
    }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Декор двух типов залов: «Лаунж» — чёрные стены с V-подсветкой и лентой; «Комфорт» — серые стены с вертикальными LED-полосами. */
function Decor({ decor, halfW, lastZ, topY, firstZ, quality }: { decor: 'lounge' | 'comfort'; halfW: number; lastZ: number; topY: number; firstZ: number; quality: 'high' | 'low' }) {
  const led = useMemo(() => new THREE.MeshStandardMaterial({ color: '#000', emissive: decor === 'comfort' ? '#ffffff' : '#ffd7a0', emissiveIntensity: decor === 'comfort' ? 2.2 : 1.4 }), [decor]);
  const dark = useMemo(() => new THREE.MeshStandardMaterial({ color: '#111113', roughness: 0.6 }), []);
  const wash = useMemo(() => new THREE.MeshBasicMaterial({ map: wallWashTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.55 }), []);
  const zs: number[] = [];
  for (let z = firstZ - 1.5; z < lastZ - 0.6; z += decor === 'comfort' ? 2.4 : 1.9) zs.push(z);
  return (
    <group>
      {[-1, 1].map((side) => (
        <group key={side}>
          {decor === 'comfort' &&
            zs.map((z) => (
              <group key={z}>
                <mesh position={[side * (halfW - 0.03), topY * 0.55, z]} material={led}>
                  <boxGeometry args={[0.03, topY * 0.62, 0.04]} />
                </mesh>
                <mesh position={[side * (halfW - 0.14), topY - 1.4, z + 1.2]} material={dark}>
                  <boxGeometry args={[0.25, 0.42, 0.32]} />
                </mesh>
              </group>
            ))}
          {decor === 'lounge' && (
            <>
              <mesh position={[side * (halfW - 0.03), 2.15, lastZ / 2]} material={led}>
                <boxGeometry args={[0.03, 0.025, lastZ]} />
              </mesh>
              {zs.map((z) => (
                <group key={z}>
                  <mesh position={[side * (halfW - 0.06), 2.75, z]} material={dark}>
                    <boxGeometry args={[0.08, 0.1, 0.16]} />
                  </mesh>
                  <mesh position={[side * (halfW - 0.02), 3.45, z]} rotation={[0, (-side * Math.PI) / 2, 0]} material={wash}>
                    <planeGeometry args={[1.7, 1.5]} />
                  </mesh>
                </group>
              ))}
            </>
          )}
        </group>
      ))}
      {decor === 'lounge' &&
        quality === 'high' &&
        [-0.5, 0.5].flatMap((fx) =>
          zs.filter((_, i) => i % 2 === 0).map((z) => (
            <mesh key={`${fx}-${z}`} position={[fx * halfW, topY - 0.01, z]} rotation={[Math.PI / 2, 0, 0]}>
              <circleGeometry args={[0.07, 16]} />
              <meshBasicMaterial color="#fff3dc" side={THREE.DoubleSide} />
            </mesh>
          )),
        )}
      {/* световая линия по краю переднего прохода */}
      <mesh position={[0, 0.01, firstZ - 0.62]} material={led}>
        <boxGeometry args={[halfW * 2 - 0.2, 0.012, 0.025]} />
      </mesh>
    </group>
  );
}

function useGeoms() {
  return useMemo(() => {
    const std = seatDims('standard');
    const rec = seatDims('recliner');
    return {
      // обычное кресло: серая спинка, тёмный пластиковый корпус, красная накладка-подголовник
      stdBack: new RoundedBoxGeometry(std.width, std.backHeight - 0.42, std.backThickness, 4, 0.05),
      stdShell: new RoundedBoxGeometry(std.width + 0.03, std.backHeight - 0.38, std.backThickness * 0.7, 3, 0.04),
      stdHead: new RoundedBoxGeometry(std.width * 0.66, 0.15, 0.035, 3, 0.012),
      stdCushion: new RoundedBoxGeometry(std.width - 0.04, 0.13, std.cushionDepth, 3, 0.05),
      // лаунж: чёрная кожа, мягкие округлые формы
      recBase: new RoundedBoxGeometry(rec.width + 0.02, 0.34, 0.86, 4, 0.1),
      recBack: new RoundedBoxGeometry(rec.width - 0.02, rec.backHeight - 0.36, rec.backThickness, 5, 0.09),
      recHead: new RoundedBoxGeometry(rec.width * 0.6, 0.16, 0.12, 4, 0.06),
      recCushion: new RoundedBoxGeometry(rec.width - 0.14, 0.12, rec.cushionDepth, 4, 0.05),
      recArm: new RoundedBoxGeometry(0.08, 0.22, 0.78, 4, 0.04),
      arm: new RoundedBoxGeometry(0.07, 0.06, 0.48, 3, 0.025),
      cup: new THREE.CylinderGeometry(0.042, 0.036, 0.06, 14, 1, true),
      base: new RoundedBoxGeometry(0.06, 0.42, 0.36, 2, 0.02),
      shadow: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    };
  }, []);
}

function shadowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  gr.addColorStop(0, 'rgba(0,0,0,0.75)');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/** Кресла — инстансинг по частям. Выбранное: янтарная подушка и подголовник. */
function Seats({ hall, selected, quality }: { hall: HallGeometry; selected: Set<string>; quality: 'high' | 'low' }) {
  const g = useGeoms();
  const std = hall.seats.filter((s) => s.type === 'standard');
  const rec = hall.seats.filter((s) => s.type === 'recliner');
  const fabric = useMemo(() => new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9 }), []);
  const shell = useMemo(() => new THREE.MeshStandardMaterial({ color: SHELL, roughness: 0.55, metalness: 0.1 }), []);
  const leather = useMemo(() => new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.38, metalness: 0.04 }), []);
  const graphite = useMemo(() => new THREE.MeshStandardMaterial({ color: GRAPHITE, roughness: 0.4, metalness: 0.3, side: THREE.DoubleSide }), []);
  const shadowMat = useMemo(() => new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, opacity: 0.85 }), []);
  const refs = {
    sBack: useRef<THREE.InstancedMesh>(null),
    sShell: useRef<THREE.InstancedMesh>(null),
    sHead: useRef<THREE.InstancedMesh>(null),
    sCush: useRef<THREE.InstancedMesh>(null),
    rBase: useRef<THREE.InstancedMesh>(null),
    rBack: useRef<THREE.InstancedMesh>(null),
    rHead: useRef<THREE.InstancedMesh>(null),
    rCush: useRef<THREE.InstancedMesh>(null),
    rArms: useRef<THREE.InstancedMesh>(null),
    arms: useRef<THREE.InstancedMesh>(null),
    cups: useRef<THREE.InstancedMesh>(null),
    base: useRef<THREE.InstancedMesh>(null),
    shadow: useRef<THREE.InstancedMesh>(null),
  };
  useLayoutEffect(() => {
    const tilt = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.1);
    const tiltR = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.22);
    std.forEach((s, i) => {
      const d = seatDims('standard');
      const backH = d.backHeight - 0.42;
      setTRS(refs.sBack.current!, i, [s.x, s.floorY + d.backHeight - backH / 2, s.z + d.backZ], [1, 1, 1], tilt);
      setTRS(refs.sShell.current!, i, [s.x, s.floorY + d.backHeight - backH / 2 - 0.01, s.z + d.backZ + d.backThickness * 0.6], [1, 1, 1], tilt);
      setTRS(refs.sHead.current!, i, [s.x, s.floorY + d.backHeight - 0.1, s.z + d.backZ - d.backThickness / 2 - 0.004], [1, 1, 1], tilt);
      setTRS(refs.sCush.current!, i, [s.x, s.floorY + s.cushionY - 0.06, s.z - 0.02]);
    });
    for (const r of [refs.sBack, refs.sShell, refs.sHead, refs.sCush]) r.current!.instanceMatrix.needsUpdate = true;
    if (rec.length) {
      rec.forEach((s, i) => {
        const d = seatDims('recliner');
        setTRS(refs.rBase.current!, i, [s.x, s.floorY + 0.17, s.z - 0.04]);
        setTRS(refs.rBack.current!, i, [s.x, s.floorY + d.backHeight - (d.backHeight - 0.36) / 2, s.z + d.backZ], [1, 1, 1], tiltR);
        setTRS(refs.rHead.current!, i, [s.x, s.floorY + d.backHeight - 0.08, s.z + d.backZ - 0.13], [1, 1, 1], tiltR);
        setTRS(refs.rCush.current!, i, [s.x, s.floorY + s.cushionY - 0.05, s.z - 0.06]);
        setTRS(refs.rArms.current!, i * 2, [s.x - d.width / 2 + 0.02, s.floorY + 0.45, s.z - 0.04]);
        setTRS(refs.rArms.current!, i * 2 + 1, [s.x + d.width / 2 - 0.02, s.floorY + 0.45, s.z - 0.04]);
      });
      for (const r of [refs.rBase, refs.rBack, refs.rHead, refs.rCush, refs.rArms]) r.current!.instanceMatrix.needsUpdate = true;
    }
    // подлокотники с подстаканниками и опоры — общие между соседями одного блока
    let ai = 0;
    for (const row of hall.rows) {
      const rs = std.filter((s) => s.row === row).sort((a, b) => a.number - b.number);
      const d = seatDims('standard');
      const put = (x: number, s: Seat) => {
        setTRS(refs.arms.current!, ai, [x, s.floorY + d.armHeight, s.z - 0.01]);
        setTRS(refs.cups.current!, ai, [x, s.floorY + d.armHeight + 0.0, s.z - 0.27]);
        setTRS(refs.base.current!, ai, [x, s.floorY + 0.21, s.z + 0.04]);
        ai++;
      };
      for (let i = 0; i < rs.length; i++) {
        const s = rs[i];
        if (i === 0 || rs[i - 1].block !== s.block) put(s.x - 0.3, s);
        const right = i === rs.length - 1 || rs[i + 1].block !== s.block;
        put(right ? s.x + 0.3 : (s.x + rs[i + 1].x) / 2, s);
      }
    }
    for (const r of [refs.arms, refs.cups, refs.base]) {
      r.current!.count = ai;
      r.current!.instanceMatrix.needsUpdate = true;
    }
    hall.seats.forEach((s, i) => setTRS(refs.shadow.current!, i, [s.x, s.floorY + 0.004, s.z + 0.05], [s.type === 'recliner' ? 0.95 : 0.78, 1, s.type === 'recliner' ? 1.1 : 0.9]));
    refs.shadow.current!.instanceMatrix.needsUpdate = true;
  }, [hall]);

  useLayoutEffect(() => {
    const paint = (list: Seat[], mesh: THREE.InstancedMesh | null, base: THREE.Color) => {
      if (!mesh) return;
      list.forEach((s, i) => mesh.setColorAt(i, selected.has(s.id) ? AMBER : base));
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    };
    const plain = (list: Seat[], mesh: THREE.InstancedMesh | null, base: THREE.Color) => {
      if (!mesh) return;
      list.forEach((_, i) => mesh.setColorAt(i, base));
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    };
    paint(std, refs.sCush.current, FABRIC);
    paint(std, refs.sHead.current, HEADREST);
    plain(std, refs.sBack.current, FABRIC);
    paint(rec, refs.rCush.current, LEATHER);
    paint(rec, refs.rHead.current, LEATHER);
    plain(rec, refs.rBack.current, LEATHER);
    plain(rec, refs.rBase.current, LEATHER);
    if (refs.rArms.current) {
      rec.forEach((_, i) => {
        refs.rArms.current!.setColorAt(i * 2, LEATHER);
        refs.rArms.current!.setColorAt(i * 2 + 1, LEATHER);
      });
      if (refs.rArms.current.instanceColor) refs.rArms.current.instanceColor.needsUpdate = true;
    }
  }, [selected, hall]);

  const nArm = std.length * 2;
  return (
    <group>
      <instancedMesh ref={refs.sBack} args={[g.stdBack, fabric, Math.max(1, std.length)]} />
      <instancedMesh ref={refs.sShell} args={[g.stdShell, shell, Math.max(1, std.length)]} />
      <instancedMesh ref={refs.sHead} args={[g.stdHead, fabric, Math.max(1, std.length)]} />
      <instancedMesh ref={refs.sCush} args={[g.stdCushion, fabric, Math.max(1, std.length)]} />
      {rec.length > 0 && (
        <>
          <instancedMesh ref={refs.rBase} args={[g.recBase, leather, rec.length]} />
          <instancedMesh ref={refs.rBack} args={[g.recBack, leather, rec.length]} />
          <instancedMesh ref={refs.rHead} args={[g.recHead, leather, rec.length]} />
          <instancedMesh ref={refs.rCush} args={[g.recCushion, leather, rec.length]} />
          <instancedMesh ref={refs.rArms} args={[g.recArm, leather, rec.length * 2]} />
        </>
      )}
      <instancedMesh ref={refs.arms} args={[g.arm, graphite, Math.max(1, nArm)]} />
      <instancedMesh ref={refs.cups} args={[g.cup, graphite, Math.max(1, nArm)]} />
      <instancedMesh ref={refs.base} args={[g.base, graphite, Math.max(1, nArm)]} />
      <instancedMesh ref={refs.shadow} args={[g.shadow, shadowMat, hall.seats.length]} visible={quality === 'high'} renderOrder={1} />
    </group>
  );
}

const up = new THREE.Vector3(0, 1, 0);
function segment(mesh: THREE.InstancedMesh, i: number, a: [number, number, number], b: [number, number, number], r: number) {
  const A = new THREE.Vector3(...a);
  const B = new THREE.Vector3(...b);
  const dir = B.clone().sub(A);
  const len = dir.length();
  q.setFromUnitVectors(up, dir.normalize());
  m4.compose(A.add(B).multiplyScalar(0.5), q, sc.set(r, len, r));
  mesh.setMatrixAt(i, m4);
}

/**
 * Анонимные объёмные зрители: спина, плечи, шея, голова, причёски, руки на подлокотниках.
 * Размеры берутся из personLayout — тех же данных, что и расчёт видимости.
 * Ближние — детальная геометрия, дальние — упрощённая (два набора инстансов).
 */
function People({ hall, sessionId, occupied, heights, activeSeat, quality }: Omit<SceneProps, 'selected' | 'subtitles' | 'subtitleLines'>) {
  const active = activeSeat ? hall.seats.find((s) => s.id === activeSeat) : undefined;
  const people = useMemo(
    () =>
      hall.seats
        .filter((s) => occupied.has(s.id) && s.id !== activeSeat)
        .map((s) => ({ seat: s, v: personVariant(sessionId, s.id, heights.get(s.id) ?? DEFAULT_HEIGHT_CM) })),
    [hall, occupied, heights, activeSeat, sessionId],
  );
  const near = people.filter((p) => !active || (Math.abs(p.seat.z - active.z) < 2.2 && Math.abs(p.seat.x - active.x) < 2.6));
  const far = people.filter((p) => !near.includes(p));
  return (
    <>
      <PeopleSet people={near} cap={hall.seats.length} detail={quality === 'high' ? 'hi' : 'mid'} />
      <PeopleSet people={far} cap={hall.seats.length} detail="lo" />
    </>
  );
}

function PeopleSet({ people, detail, cap }: { people: { seat: Seat; v: ReturnType<typeof personVariant> }[]; detail: 'hi' | 'mid' | 'lo'; cap: number }) {
  const seg = detail === 'hi' ? 24 : detail === 'mid' ? 16 : 10;
  const geo = useMemo(
    () => ({
      sphere: new THREE.SphereGeometry(1, seg, Math.round(seg * 0.75)),
      small: new THREE.SphereGeometry(1, 10, 8),
      hair: new THREE.SphereGeometry(1, seg, Math.round(seg * 0.75), 0, Math.PI * 2, 0, Math.PI * 0.62),
      torso: new RoundedBoxGeometry(1, 1, 1, detail === 'lo' ? 1 : 4, 0.3),
      limb: new THREE.CylinderGeometry(1, 0.88, 1, detail === 'lo' ? 6 : 12),
      shoulders: new THREE.CapsuleGeometry(0.065, 0.36, detail === 'lo' ? 2 : 6, detail === 'lo' ? 6 : 14).rotateZ(Math.PI / 2),
      neck: new THREE.CylinderGeometry(1, 1.15, 1, 12),
      visor: new RoundedBoxGeometry(1, 1, 1, 2, 0.3),
    }),
    [seg, detail],
  );
  const mats = useMemo(
    () => ({
      skin: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.55 }),
      hair: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.62, metalness: 0.05 }),
      cloth: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.92 }),
    }),
    [],
  );
  const keys = ['head', 'ears', 'nose', 'hair', 'extraHair', 'visor', 'hood', 'neck', 'chest', 'belly', 'shoulders', 'upper', 'elbow', 'fore', 'hands'] as const;
  type K = (typeof keys)[number];
  const r = Object.fromEntries(keys.map((k) => [k, useRef<THREE.InstancedMesh>(null)])) as Record<K, React.RefObject<THREE.InstancedMesh | null>>;
  const N = Math.max(cap, 1);
  useLayoutEffect(() => {
    const c = new THREE.Color();
    const n: Record<K, number> = Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
    const put = (k: K, pos: [number, number, number], scale: [number, number, number], color: number, rot?: THREE.Quaternion) => {
      const m = r[k].current!;
      setTRS(m, n[k], pos, scale, rot);
      m.setColorAt(n[k], c.setHex(color));
      n[k]++;
    };
    const seg2 = (k: K, a: [number, number, number], b: [number, number, number], rad: number, color: number) => {
      segment(r[k].current!, n[k], a, b, rad);
      r[k].current!.setColorAt(n[k], c.setHex(color));
      n[k]++;
    };
    for (const { seat, v } of people) {
      const L = personLayout(seat, v);
      put('head', L.head.c, L.head.r, v.skinColor);
      for (const e of L.ears) put('ears', e.c, e.r, v.skinColor);
      put('nose', L.nose.c, L.nose.r, v.skinColor);
      const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(v.hair === 'long' ? 0.5 : v.hair === 'cap' ? 0.15 : 0.35, 0, 0));
      put('hair', L.hair.c, L.hair.r, v.hair === 'cap' ? v.clothColor : v.hairColor, tilt);
      if (L.longHair) put('extraHair', L.longHair.c, L.longHair.r, v.hairColor);
      if (L.bun) put('extraHair', L.bun.c, L.bun.r, v.hairColor);
      if (L.visor) put('visor', L.visor.c, L.visor.size, v.clothColor, new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.12, 0, 0)));
      if (L.hood) put('hood', L.hood.c, L.hood.r, v.sleeve);
      put('neck', L.neck.c, [L.neck.r * 0.8, L.neck.h, L.neck.r * 0.8], v.skinColor);
      const t = L.torso;
      const midY = L.shoulders.c[1] - 0.2;
      const cx = (t.min[0] + t.max[0]) / 2;
      const cz = (t.min[2] + t.max[2]) / 2;
      const w = t.max[0] - t.min[0];
      const d = t.max[2] - t.min[2];
      put('chest', [cx, (midY + t.max[1]) / 2, cz], [w, t.max[1] - midY + 0.04, d], v.clothColor);
      put('belly', [cx, (t.min[1] + midY) / 2, cz + 0.01], [w * 0.86, midY - t.min[1] + 0.04, d * 0.92], v.clothColor);
      const sh = L.shoulders;
      put('shoulders', sh.c, [(2 * sh.halfW + 2 * sh.r) / 0.49, sh.r / 0.065, sh.r / 0.065], v.clothColor);
      for (const arm of L.arms) {
        seg2('upper', arm.from, arm.elbow, 0.047, v.clothColor);
        put('elbow', arm.elbow, [0.045, 0.045, 0.045], v.clothColor);
        seg2('fore', arm.elbow, arm.hand, 0.04, v.sleeve);
        put('hands', arm.hand, [0.042, 0.024, 0.07], v.skinColor);
      }
    }
    for (const k of keys) {
      const m = r[k].current;
      if (!m) continue;
      m.count = n[k];
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [people]);
  return (
    <group>
      <instancedMesh ref={r.head} args={[geo.sphere, mats.skin, N]} />
      <instancedMesh ref={r.ears} args={[geo.small, mats.skin, N * 2]} />
      <instancedMesh ref={r.nose} args={[geo.small, mats.skin, N]} />
      <instancedMesh ref={r.hair} args={[geo.hair, mats.hair, N]} />
      <instancedMesh ref={r.extraHair} args={[geo.sphere, mats.hair, N]} />
      <instancedMesh ref={r.visor} args={[geo.visor, mats.cloth, N]} />
      <instancedMesh ref={r.hood} args={[geo.sphere, mats.cloth, N]} />
      <instancedMesh ref={r.neck} args={[geo.neck, mats.skin, N]} />
      <instancedMesh ref={r.chest} args={[geo.torso, mats.cloth, N]} />
      <instancedMesh ref={r.belly} args={[geo.torso, mats.cloth, N]} />
      <instancedMesh ref={r.shoulders} args={[geo.shoulders, mats.cloth, N]} />
      <instancedMesh ref={r.upper} args={[geo.limb, mats.cloth, N * 2]} />
      <instancedMesh ref={r.elbow} args={[geo.small, mats.cloth, N * 2]} />
      <instancedMesh ref={r.fore} args={[geo.limb, mats.cloth, N * 2]} />
      <instancedMesh ref={r.hands} args={[geo.small, mats.skin, N * 2]} />
    </group>
  );
}

export function HallScene(props: SceneProps) {
  const { hall, subtitles, subtitleLines, quality } = props;
  const subsTex = useMemo(() => makeSubtitleTexture(subtitleLines[0], subtitleLines[1], hall.screen.width / hall.screen.height), [subtitleLines, hall.screen]);
  const groupRef = useRef<THREE.Group>(null);
  useEffect(() => {
    const screen = groupRef.current?.getObjectByName('screen') as THREE.Mesh | undefined;
    const mat = screen?.material as THREE.ShaderMaterial | undefined;
    if (mat) {
      mat.uniforms.uSubsTex.value = subsTex;
      mat.uniforms.uSubs.value = subtitles ? 1 : 0;
    }
  }, [subsTex, subtitles]);
  return (
    <group ref={groupRef}>
      <Room hall={hall} quality={quality} />
      <Seats hall={hall} selected={props.selected} quality={quality} />
      <People {...props} />
    </group>
  );
}
