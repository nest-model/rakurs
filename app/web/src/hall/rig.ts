import * as THREE from 'three';
import { type HallGeometry, type Seat, eyePosition } from '@shared';

export interface Pose {
  pos: THREE.Vector3;
  yaw: number; // 0 — взгляд на экран (−Z), + вправо
  pitch: number; // + вверх
  fpx: number; // фокус в CSS-пикселях
  cx: number; // главная точка (центр проекции) на холсте
  cy: number;
}
export interface Align {
  s: number;
  ox: number;
  oy: number;
  x0: number;
  z0: number;
}
export interface FreeRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type RigState = 'map' | 'in' | 'seat' | 'out' | 'hop';

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const smooth = (a: number, b: number, t: number) => {
  const x = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return x * x * (3 - 2 * x);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function bezier(p0: THREE.Vector3, p1: THREE.Vector3, p2: THREE.Vector3, p3: THREE.Vector3, t: number, out: THREE.Vector3) {
  const u = 1 - t;
  return out
    .set(0, 0, 0)
    .addScaledVector(p0, u * u * u)
    .addScaledVector(p1, 3 * u * u * t)
    .addScaledVector(p2, 3 * u * t * t)
    .addScaledVector(p3, t * t * t);
}

export interface RigCallbacks {
  /** Управление DOM-слоями: p ∈ [0,1] — доля пути от схемы к 3D. Возвращает совмещение схемы. */
  dom(p: number): Align | null;
  free(): FreeRect;
  viewport(): { w: number; h: number };
  onArrive?(): void;
  onReturn?(): void;
  onState?(s: RigState): void;
}

/**
 * Камера: одна оптика на устройство (фокус в px не зависит от места),
 * главная точка смещается в центр свободной от панели области.
 */
export class CameraRig {
  state: RigState = 'map';
  pose: Pose = { pos: new THREE.Vector3(0, 40, 8), yaw: 0, pitch: -Math.PI / 2, fpx: 300, cx: 0, cy: 0 };
  private anim: null | {
    kind: 'in' | 'out' | 'hop' | 'height' | 'look';
    t0: number;
    dur: number;
    from: Pose;
    to?: Pose;
    p0?: THREE.Vector3;
    p1?: THREE.Vector3;
    p2?: THREE.Vector3;
    p3?: THREE.Vector3;
    seat?: Seat;
    pStart?: number;
  } = null;
  seat: Seat | null = null;
  heightCm = 175;
  trimCm = 0;
  reduced = false;
  private tmp = new THREE.Vector3();
  constructor(
    public hall: HallGeometry,
    private cb: RigCallbacks,
  ) {}

  /** Фокус для устройства (не зависит от места): портрет ≈ 68° по ширине, альбом/компьютер ≈ 90° по ширине и ≥ 64° по высоте. */
  deviceFpx() {
    const { w, h } = this.cb.viewport();
    if (w < h) return w / (2 * Math.tan(THREE.MathUtils.degToRad(34)));
    return Math.min(w / (2 * Math.tan(THREE.MathUtils.degToRad(45))), h / (2 * Math.tan(THREE.MathUtils.degToRad(32))));
  }

  screenCenter() {
    const s = this.hall.screen;
    return new THREE.Vector3(0, s.bottomY + s.height / 2, s.z);
  }

  seatPose(seat: Seat, keepLook = false): Pose {
    const e = eyePosition(seat, this.heightCm, this.trimCm);
    const pos = new THREE.Vector3(...e);
    const d = this.screenCenter().sub(pos);
    const yaw = Math.atan2(d.x, -d.z);
    const pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
    const f = this.cb.free();
    return {
      pos,
      yaw: keepLook ? this.pose.yaw : yaw,
      pitch: keepLook ? this.pose.pitch : pitch,
      fpx: this.deviceFpx(),
      cx: f.x + f.w / 2,
      cy: f.y + f.h / 2,
    };
  }

  baseLook(seat: Seat) {
    const p = this.seatPose(seat);
    return { yaw: p.yaw, pitch: p.pitch };
  }

  /** Вид сверху, совмещённый со схемой: проекция центров кресел совпадает с 2D. */
  topPose(a: Align): Pose {
    const fpxTop = this.deviceFpx() * 6;
    const yRef = this.hall.seats.reduce((acc, s) => acc + s.floorY + s.cushionY + 0.12, 0) / this.hall.seats.length;
    const zs = this.hall.seats.map((s) => s.z);
    const zc = (Math.min(...zs) + Math.max(...zs)) / 2;
    const xc = 0;
    const h = fpxTop / a.s;
    return {
      pos: new THREE.Vector3(xc, yRef + h, zc),
      yaw: 0,
      pitch: -Math.PI / 2 + 1e-4,
      fpx: fpxTop,
      cx: a.ox + (xc - a.x0) * a.s,
      cy: a.oy + (zc - a.z0) * a.s,
    };
  }

  flyIn(seat: Seat, now: number) {
    this.seat = seat;
    const dur = this.reduced ? 0 : 1650;
    this.anim = { kind: 'in', t0: now, dur, from: this.clonePose(this.pose), seat, pStart: 0 };
    this.setState('in');
  }

  flyOut(now: number) {
    if (this.state === 'map' || this.state === 'out') return;
    const from = this.clonePose(this.pose);
    const curP = this.anim?.kind === 'in' ? this.progress(now) : 1;
    const dur = this.reduced ? 0 : 1200 * Math.max(0.3, curP);
    this.anim = { kind: 'out', t0: now, dur, from, pStart: curP };
    this.setState('out');
  }

  hop(seat: Seat, now: number) {
    const from = this.clonePose(this.pose);
    this.seat = seat;
    const to = this.seatPose(seat);
    this.anim = { kind: 'hop', t0: now, dur: this.reduced ? 0 : 480, from, to };
    this.setState('hop');
  }

  setHeight(heightCm: number, trimCm: number, now: number) {
    this.heightCm = heightCm;
    this.trimCm = trimCm;
    if (this.state !== 'seat' || !this.seat) return;
    const to = this.seatPose(this.seat, true);
    this.anim = { kind: 'height', t0: now, dur: this.reduced ? 0 : 200, from: this.clonePose(this.pose), to };
  }

  lookToScreen(now: number) {
    if (!this.seat || this.state !== 'seat') return;
    const to = this.seatPose(this.seat);
    this.anim = { kind: 'look', t0: now, dur: this.reduced ? 0 : 380, from: this.clonePose(this.pose), to };
  }

  /** Поворот головы пальцем/мышью (в пределах естественного осмотра). */
  look(dx: number, dy: number) {
    if (this.state !== 'seat' || !this.seat) return;
    if (this.anim?.kind === 'look') this.anim = null;
    const base = this.baseLook(this.seat);
    const k = 1 / this.pose.fpx;
    this.pose.yaw = clamp(this.pose.yaw - dx * k, base.yaw - 1.9, base.yaw + 1.9);
    this.pose.pitch = clamp(this.pose.pitch + dy * k, -0.9, 0.75);
  }

  /** Для автотестов: зафиксировать перелёт на доле пути p (детерминированные кадры). */
  freezeAt(p: number, now: number) {
    if (!this.anim) return;
    const big = 1e9;
    this.anim.dur = big;
    this.anim.t0 = now - p * big;
  }

  skip(now: number) {
    if (this.anim && (this.anim.kind === 'in' || this.anim.kind === 'out' || this.anim.kind === 'hop')) this.anim.dur = 0;
    this.update(now);
  }

  /** Поворот экрана / смена размера во время перелёта — завершаем переход корректно. */
  onResize(now: number) {
    if (this.anim && (this.anim.kind === 'in' || this.anim.kind === 'out' || this.anim.kind === 'hop')) this.skip(now);
    else if (this.state === 'seat' && this.seat) {
      const p = this.seatPose(this.seat, true);
      this.pose.fpx = p.fpx;
      this.pose.cx = p.cx;
      this.pose.cy = p.cy;
    }
  }

  cancel() {
    this.anim = null;
    this.setState('map');
    this.cb.dom(0);
  }

  private setState(s: RigState) {
    if (this.state === s) return;
    this.state = s;
    this.cb.onState?.(s);
  }

  private clonePose(p: Pose): Pose {
    return { ...p, pos: p.pos.clone() };
  }

  private progress(now: number) {
    const a = this.anim;
    if (!a) return 1;
    return a.dur <= 0 ? 1 : Math.min(1, (now - a.t0) / a.dur);
  }

  /** Путь полёта: над спинками и головами, затем мягкое опускание к глазам. */
  private flightPos(top: Pose, seat: Seat, u: number, eye: THREE.Vector3, out: THREE.Vector3) {
    const p0 = top.pos;
    const p1 = new THREE.Vector3(lerp(p0.x, seat.x, 0.4), Math.max(6, p0.y * 0.3), seat.z + 7);
    const p2 = new THREE.Vector3(seat.x, eye.y + 2.0, seat.z + 2.4); // над головами ряда сзади при стадионном подъёме
    return bezier(p0, p1, p2, eye, u, out);
  }

  update(now: number) {
    const a = this.anim;
    const f = this.cb.free();
    if (!a) {
      if (this.state === 'seat') {
        // мягкое следование главной точки за панелью (свернуть/развернуть)
        this.pose.cx = lerp(this.pose.cx, f.x + f.w / 2, 0.2);
        this.pose.cy = lerp(this.pose.cy, f.y + f.h / 2, 0.2);
      }
      return;
    }
    const t = this.progress(now);
    if (a.kind === 'in' || a.kind === 'out') {
      const seat = a.kind === 'in' ? a.seat! : this.seat!;
      const p = a.kind === 'in' ? t : lerp(a.pStart ?? 1, 0, t);
      const align = this.cb.dom(p);
      if (!align) return;
      const top = this.topPose(align);
      const target = a.kind === 'in' ? this.seatPose(seat) : a.from; // при возврате стартуем из текущей позы
      if (p <= 0.2) {
        Object.assign(this.pose, this.clonePose(top));
      } else {
        const u = ease((p - 0.2) / 0.8);
        this.flightPos(top, seat, u, target.pos, this.tmp);
        this.pose.pos.copy(this.tmp);
        const w = smooth(0.12, 0.92, u);
        this.pose.pitch = lerp(top.pitch, target.pitch, w);
        this.pose.yaw = lerp(top.yaw, target.yaw, w);
        const wf = smooth(0, 0.62, u);
        this.pose.fpx = Math.exp(lerp(Math.log(top.fpx), Math.log(target.fpx), wf));
        const wc = smooth(0.05, 0.85, u);
        this.pose.cx = lerp(top.cx, target.cx, wc);
        this.pose.cy = lerp(top.cy, target.cy, wc);
      }
      if (t >= 1) {
        this.anim = null;
        if (a.kind === 'in') {
          Object.assign(this.pose, this.seatPose(seat));
          this.setState('seat');
          this.cb.onArrive?.();
        } else {
          this.setState('map');
          this.cb.onReturn?.();
        }
      }
      return;
    }
    if (a.kind === 'hop' && a.to) {
      const u = ease(t);
      this.pose.pos.lerpVectors(a.from.pos, a.to.pos, u);
      this.pose.pos.y += Math.sin(Math.PI * u) * Math.min(0.9, a.from.pos.distanceTo(a.to.pos) * 0.12);
      this.pose.yaw = lerp(a.from.yaw, a.to.yaw, u);
      this.pose.pitch = lerp(a.from.pitch, a.to.pitch, u);
      this.pose.fpx = a.to.fpx;
      this.pose.cx = lerp(a.from.cx, f.x + f.w / 2, u);
      this.pose.cy = lerp(a.from.cy, f.y + f.h / 2, u);
      if (t >= 1) {
        this.anim = null;
        this.setState('seat');
        this.cb.onArrive?.();
      }
      return;
    }
    if ((a.kind === 'height' || a.kind === 'look') && a.to) {
      const u = easeOut(t);
      if (a.kind === 'height') this.pose.pos.y = lerp(a.from.pos.y, a.to.pos.y, u); // X, Z, оптика и взгляд — без изменений
      else {
        this.pose.yaw = lerp(a.from.yaw, a.to.yaw, u);
        this.pose.pitch = lerp(a.from.pitch, a.to.pitch, u);
      }
      if (t >= 1) this.anim = null;
    }
  }

  /** Применение позы к камере: ориентация без крена (горизонт не заваливается) и проекция со смещённым центром. */
  apply(camera: THREE.PerspectiveCamera, w: number, h: number) {
    const p = this.pose;
    camera.position.copy(p.pos);
    camera.rotation.set(p.pitch, -p.yaw, 0, 'YXZ');
    camera.updateMatrixWorld();
    const near = 0.03;
    const far = 400;
    const left = (-p.cx / p.fpx) * near;
    const right = ((w - p.cx) / p.fpx) * near;
    const top = (p.cy / p.fpx) * near;
    const bottom = (-(h - p.cy) / p.fpx) * near;
    camera.near = near;
    camera.far = far;
    camera.projectionMatrix.makePerspective(left, right, top, bottom, near, far);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }
}
