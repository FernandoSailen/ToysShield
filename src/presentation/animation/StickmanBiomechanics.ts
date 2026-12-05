/**
 * ============================================================================
 * ARQUIVO: src/presentation/animation/StickmanBiomechanics.ts
 * CAMADA: presentation/animation (Motor Biomecânico 3D -> 2D)
 * RESPONSABILIDADE: Reproduzir com 100% de fidelidade matemática os 3 ciclos
 *                   validados em docs/referencias/Animações-3-de-4-sentidos-corridas/:
 *                   1. Sprint Horizontal (60 frames, voo pleno 20%, Hermite C¹);
 *                   2. Frenagem, Derrapagem, Giro 3D (180° em 0.74s) e Arrancada;
 *                   3. Sprint Vertical pelas Costas W (projeção 3D + Z-sort + poeira);
 *                   Além de Idle e Sprint Vertical de Frente S (provisório até
 *                   a Missão 4 de animação).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts
 * - Usado por: src/presentation/renderer/StickmanRenderer.ts
 * ============================================================================
 */

import {
  clamp,
  DEG,
  lerp,
  positiveMod,
  smoothstep,
  TAU,
} from '../../core/math/MathUtils.ts';

type Vec2 = [number, number];
type Vec3 = [number, number, number];
type ProjPt = [number, number, number, number]; // [sx, sy, scale, depth]

/**
 * Constantes biomecânicas exatas validadas nos 3 protótipos HTML/MD.
 */
const C = {
  L1: 53,
  L2: 51,
  FOOT: 14,
  s: 0.3,
  xF: 55,
  xB: 57,
  H0: 78.5,
  D1: 11.0,
  D2: 2.5,
  TORSO: 64,
  HX: 22,
  HY: 19,
  UA: 40,
  FA: 32,
  HIP_Z: 7,
  SH_Z: 10,
  // Parâmetros da vista traseira/frontal 3D (Missão 3)
  BACK_HX: 21,
  BACK_HY: 20,
  HIP_W: 14,
  SH_W: 21,
  CAM_D: 430,
  CAM_PITCH: 26 * DEG,
  Y_FOCUS: 68,
} as const;

const V = (C.xF + C.xB) / C.s;
const CYCLE = 0.48;
const T_RUN_R = 0.48;
const T_SKID = 0.96;
const T_PIVOT = 1.22;
const T_ACCEL = 1.92;

// ==================== PRIMITIVAS DE DESENHO UNIFICADAS ====================

export interface StickmanShadow {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  opacity: number;
}

export type StickmanDrawItem =
  | {
      kind: 'polyline';
      points: Vec2[];
      lineWidth: number;
      /** 0 = frente/perto da câmera (preto sólido), 1 = longe (tom mais suave) */
      farFactor: number;
    }
  | {
      kind: 'head';
      cx: number;
      cy: number;
      rx: number;
      ry: number;
      rotationDeg: number;
      lineWidth: number;
      filled: boolean;
    };

export interface GroundDebris {
  x: number;
  y: number;
  size: number;
  rotationDeg: number;
  opacity: number;
}

export interface GroundStreak {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  opacity: number;
}

export interface DustPuff {
  x: number;
  y: number;
  radius: number;
  opacity: number;
}

export interface RenderableStickmanPose {
  shadow: StickmanShadow;
  /** Lista já ordenada de trás para frente (Painter's Algorithm / Z-sort real) */
  items: StickmanDrawItem[];
  debris: GroundDebris[];
  streaks: GroundStreak[];
  dust: DustPuff[];
}

// ==================== CURVAS BIOMECÂNICAS COMPARTILHADAS ====================

function hh(u: number): number {
  const p = 2 * TAU * (u - C.s / 2);
  return C.H0 - C.D1 * Math.cos(p) + C.D2 * Math.cos(2 * p);
}

function dh(u: number): number {
  const p = 2 * TAU * (u - C.s / 2);
  return 2 * TAU * (C.D1 * Math.sin(p) - 2 * C.D2 * Math.sin(2 * p));
}

/**
 * Spline Hermite C¹ validada do pé no ar (fase aérea de 20% por passada).
 */
const SWING_SPLINE = (() => {
  const tau = [0, 0.14, 0.31, 0.5, 0.7, 0.855, 1];
  const pts: Vec2[] = [
    [-C.xB, hh(C.s)],
    [-88, 28],
    [-64, 20],
    [5, 38],
    [49, 53],
    [65, 74],
    [C.xF, hh(1)],
  ];
  const t = tau.map((a) => C.s + (1 - C.s) * a);
  const vx = -V;
  const m: Vec2[] = pts.map((_, i) => {
    if (i === 0) return [vx, dh(C.s)];
    if (i === pts.length - 1) return [vx, dh(1)];
    const dt = t[i + 1] - t[i - 1];
    return [
      (pts[i + 1][0] - pts[i - 1][0]) / dt,
      (pts[i + 1][1] - pts[i - 1][1]) / dt,
    ];
  });
  return { t, pts, m };
})();

function footRel(uXRaw: number): Vec2 {
  const uX = positiveMod(uXRaw, 1);
  if (uX < C.s) {
    return [C.xF - ((C.xF + C.xB) * uX) / C.s, hh(uX)];
  }
  const { t, pts, m } = SWING_SPLINE;
  let i = 0;
  while (i < t.length - 2 && uX > t[i + 1]) i++;
  const dt = t[i + 1] - t[i];
  const k = (uX - t[i]) / dt;
  const k2 = k * k;
  const k3 = k2 * k;
  const h00 = 2 * k3 - 3 * k2 + 1;
  const h10 = k3 - 2 * k2 + k;
  const h01 = -2 * k3 + 3 * k2;
  const h11 = k3 - k2;
  return [
    h00 * pts[i][0] + h10 * dt * m[i][0] + h01 * pts[i + 1][0] + h11 * dt * m[i + 1][0],
    h00 * pts[i][1] + h10 * dt * m[i][1] + h01 * pts[i + 1][1] + h11 * dt * m[i + 1][1],
  ];
}

// Pré-integração da rampa de fase na arrancada (Missão 2)
const accelSpeed = (k: number): number => 0.32 + 0.68 * smoothstep(0, 0.85, k);
const ACCEL_STEPS = 240;
const ACCEL_DUR = T_ACCEL - T_PIVOT;
const ACCEL_U: number[] = [0.3];
for (let i = 0; i < ACCEL_STEPS; i++) {
  const km = (i + 0.5) / ACCEL_STEPS;
  ACCEL_U.push(ACCEL_U[i] + (accelSpeed(km) / CYCLE) * (ACCEL_DUR / ACCEL_STEPS));
}

function getAccelU(k: number): number {
  const idx = clamp(k * ACCEL_STEPS, 0, ACCEL_STEPS - 1e-6);
  const i = Math.floor(idx);
  return lerp(ACCEL_U[i], ACCEL_U[i + 1], idx - i);
}

// Fragmentos determinísticos de solo da Missão 2 (voam no sentido da derrapagem!)
const SKID_FRAGS: ReadonlyArray<[number, number, number, number, number, number, number]> = [
  [0.5, 66, 235, -135, 3.8, 0.4, 420],
  [0.52, 70, 145, -245, 4.4, 0.46, -360],
  [0.54, 72, 265, -195, 3.0, 0.42, 520],
  [0.55, -28, 120, -105, 2.8, 0.34, 280],
  [0.57, 75, 115, -265, 4.8, 0.48, -410],
  [0.59, 77, 250, -110, 3.2, 0.38, 480],
  [0.62, 79, 175, -215, 4.0, 0.44, -330],
  [0.64, -26, 95, -145, 2.6, 0.34, 310],
  [0.66, 80, 215, -155, 3.6, 0.42, 390],
  [0.69, 81, 130, -230, 4.5, 0.45, -450],
  [0.73, 81, 185, -125, 3.2, 0.38, 340],
  [0.77, 80, 105, -175, 3.8, 0.4, -290],
  [0.81, 79, 140, -100, 2.8, 0.34, 370],
  [0.85, 78, 85, -125, 2.4, 0.32, -260],
  [1.18, 62, 210, -130, 3.6, 0.36, 420],
  [1.2, 63, 145, -225, 4.2, 0.42, -380],
  [1.23, 62, 240, -170, 3.0, 0.38, 460],
  [1.26, 61, 125, -150, 2.8, 0.34, -300],
];

// ==================== CINEMÁTICA INVERSA (2D e 3D) ====================

function ik2d(hip: Vec2, foot: Vec2): { knee: Vec2; ankle: Vec2 } {
  const dx = foot[0] - hip[0];
  const dy = foot[1] - hip[1];
  const d = Math.hypot(dx, dy) || 1;
  const dc = clamp(d, Math.abs(C.L1 - C.L2) + 0.5, C.L1 + C.L2 - 0.01);
  const ux = dx / d;
  const uy = dy / d;
  const a = (C.L1 * C.L1 - C.L2 * C.L2 + dc * dc) / (2 * dc);
  const hg = Math.sqrt(Math.max(C.L1 * C.L1 - a * a, 0));
  return {
    knee: [hip[0] + ux * a + uy * hg, hip[1] + uy * a - ux * hg],
    ankle: [hip[0] + ux * dc, hip[1] + uy * dc],
  };
}

function toe2d(knee: Vec2, ankle: Vec2, uX: number): Vec2 {
  let sx = ankle[0] - knee[0];
  let sy = ankle[1] - knee[1];
  const n = Math.hypot(sx, sy) || 1;
  sx /= n;
  sy /= n;

  let fx = sy;
  let fy = -sx;

  const kickW = uX >= C.s ? 1 - smoothstep(C.s + 0.16, C.s + 0.34, uX) : 0;
  if (kickW > 0) {
    const rot = 28 * DEG * kickW;
    const cs = Math.cos(rot);
    const sn = Math.sin(rot);
    const rfx = fx * cs - fy * sn;
    const rfy = fx * sn + fy * cs;
    fx = rfx;
    fy = rfy;
  }

  const w =
    uX < C.s ? smoothstep(0, 0.05, uX) * (1 - smoothstep(C.s - 0.09, C.s, uX)) : 0;
  fx = fx * (1 - w) + w;
  fy = fy * (1 - w);
  const m = Math.hypot(fx, fy) || 1;
  fx /= m;
  fy /= m;

  if (ankle[1] + C.FOOT * fy > 0) {
    fy = Math.min(0, -ankle[1] / C.FOOT);
    const rem = Math.sqrt(Math.max(0, 1 - fy * fy));
    fx = fx >= 0 ? rem : -rem;
  }

  return [ankle[0] + C.FOOT * fx, ankle[1] + C.FOOT * fy];
}

function ik3d(hip: Vec3, foot: Vec3, yaw: number): { knee: Vec3; ankle: Vec3 } {
  const dx = foot[0] - hip[0];
  const dy = foot[1] - hip[1];
  const dz = foot[2] - hip[2];
  const d = Math.hypot(dx, dy, dz) || 1;
  const dc = clamp(d, Math.abs(C.L1 - C.L2) + 0.5, C.L1 + C.L2 - 0.01);
  const ux = dx / d;
  const uy = dy / d;
  const uz = dz / d;
  const a = (C.L1 * C.L1 - C.L2 * C.L2 + dc * dc) / (2 * dc);
  const hg = Math.sqrt(Math.max(C.L1 * C.L1 - a * a, 0));

  const fx = Math.cos(yaw);
  const fy = 0;
  const fz = Math.sin(yaw);
  const dot = fx * ux + fy * uy + fz * uz;
  let px = fx - dot * ux;
  let py = fy - dot * uy;
  let pz = fz - dot * uz;
  const pn = Math.hypot(px, py, pz);
  if (pn < 1e-4) {
    px = 0;
    py = -1;
    pz = 0;
  } else {
    px /= pn;
    py /= pn;
    pz /= pn;
  }

  return {
    knee: [hip[0] + ux * a + px * hg, hip[1] + uy * a + py * hg, hip[2] + uz * a + pz * hg],
    ankle: [hip[0] + ux * dc, hip[1] + uy * dc, hip[2] + uz * dc],
  };
}

function toe3d(
  knee: Vec3,
  ankle: Vec3,
  yaw: number,
  mode: 'sprint' | 'brake' | 'support' | 'push',
  uX = 0,
  brakeTilt = 0,
): Vec3 {
  let sx = ankle[0] - knee[0];
  let sy = ankle[1] - knee[1];
  const n = Math.hypot(sx, sy) || 1;
  sx /= n;
  sy /= n;
  const c = Math.cos(yaw);
  const sn = Math.sin(yaw);
  const sign = c >= 0 ? 1 : -1;

  if (mode === 'brake') {
    const ang = -brakeTilt * DEG;
    return [
      ankle[0] + C.FOOT * Math.cos(ang) * c,
      Math.min(0, ankle[1] + C.FOOT * Math.sin(ang)),
      ankle[2] + C.FOOT * sn * 0.5,
    ];
  }
  if (mode === 'support' || mode === 'push') {
    return [ankle[0] + C.FOOT * c, Math.min(0, ankle[1]), ankle[2] + C.FOOT * sn];
  }

  let fx = sign * sy;
  let fy = -sign * sx;
  const uNorm = positiveMod(uX, 1);
  const kickW = uNorm >= C.s ? 1 - smoothstep(C.s + 0.16, C.s + 0.34, uNorm) : 0;
  if (kickW > 0) {
    const rot = sign * 28 * DEG * kickW;
    const cs = Math.cos(rot);
    const sr = Math.sin(rot);
    const rfx = fx * cs - fy * sr;
    const rfy = fx * sr + fy * cs;
    fx = rfx;
    fy = rfy;
  }
  const w =
    uNorm < C.s
      ? smoothstep(0, 0.05, uNorm) * (1 - smoothstep(C.s - 0.09, C.s, uNorm))
      : 0;
  fx = fx * (1 - w) + sign * w;
  fy = fy * (1 - w);
  const ml = Math.hypot(fx, fy) || 1;
  fx /= ml;
  fy /= ml;

  if (ankle[1] + C.FOOT * fy > 0) {
    fy = Math.min(0, -ankle[1] / C.FOOT);
    const rem = Math.sqrt(Math.max(0, 1 - fy * fy));
    fx = fx >= 0 ? rem : -rem;
  }
  return [
    ankle[0] + C.FOOT * fx * Math.abs(c),
    ankle[1] + C.FOOT * fy,
    ankle[2] + C.FOOT * sn * 0.4,
  ];
}

function ikBack3d(hip: Vec3, foot: Vec3, kneeOutX: number, forwardZ: 1 | -1): {
  knee: Vec3;
  ankle: Vec3;
} {
  const dx = foot[0] - hip[0];
  const dy = foot[1] - hip[1];
  const dz = foot[2] - hip[2];
  const d = Math.hypot(dx, dy, dz) || 1;
  const dc = clamp(d, Math.abs(C.L1 - C.L2) + 0.5, C.L1 + C.L2 - 0.01);
  const ux = dx / d;
  const uy = dy / d;
  const uz = dz / d;
  const a = (C.L1 * C.L1 - C.L2 * C.L2 + dc * dc) / (2 * dc);
  const hg = Math.sqrt(Math.max(C.L1 * C.L1 - a * a, 0));

  const fn = Math.hypot(kneeOutX, 1);
  const fx = kneeOutX / fn;
  const fy = 0;
  const fz = forwardZ / fn;
  const dot = fx * ux + fy * uy + fz * uz;
  let px = fx - dot * ux;
  let py = fy - dot * uy;
  let pz = fz - dot * uz;
  const pn = Math.hypot(px, py, pz) || 1;
  px /= pn;
  py /= pn;
  pz /= pn;

  return {
    knee: [hip[0] + ux * a + px * hg, hip[1] + uy * a + py * hg, hip[2] + uz * a + pz * hg],
    ankle: [hip[0] + ux * dc, hip[1] + uy * dc, hip[2] + uz * dc],
  };
}

function toeBack3d(knee: Vec3, ankle: Vec3, uXRaw: number, side: number, forwardZ: 1 | -1): Vec3 {
  let sz = (ankle[2] - knee[2]) * forwardZ;
  let sy = ankle[1] - knee[1];
  const n = Math.hypot(sz, sy) || 1;
  sz /= n;
  sy /= n;
  let fz = -sy;
  let fy = sz;

  const uX = positiveMod(uXRaw, 1);
  const kickW = uX >= C.s ? 1 - smoothstep(C.s + 0.16, C.s + 0.34, uX) : 0;
  if (kickW > 0) {
    const rot = -28 * DEG * kickW;
    const cs = Math.cos(rot);
    const sn = Math.sin(rot);
    const rfz = fz * cs - fy * sn;
    const rfy = fz * sn + fy * cs;
    fz = rfz;
    fy = rfy;
  }

  const w =
    uX < C.s ? smoothstep(0, 0.05, uX) * (1 - smoothstep(C.s - 0.09, C.s, uX)) : 0;
  fz = fz * (1 - w) + w;
  fy = fy * (1 - w);
  const m = Math.hypot(fz, fy) || 1;
  fz /= m;
  fy /= m;

  if (ankle[1] + C.FOOT * fy < 0) {
    fy = Math.max(0, -ankle[1] / C.FOOT);
    fz = Math.sqrt(Math.max(0, 1 - fy * fy));
  }

  return [
    ankle[0] + side * 4.2,
    ankle[1] + C.FOOT * fy,
    ankle[2] + C.FOOT * fz * forwardZ,
  ];
}

// Projeção perspectiva 3D da Missão 3 (CAM_D = 430, pitch = 26°),
// alinhada para que o pé apoiado no chão (y=0, z=0) fique próximo a screenY = 0.
const CP = Math.cos(C.CAM_PITCH);
const SP = Math.sin(C.CAM_PITCH);
const GROUND_SCREEN_OFFSET_Y = (() => {
  const yc = -C.Y_FOCUS * CP;
  const zc = C.Y_FOCUS * SP;
  const sc = C.CAM_D / (C.CAM_D + zc);
  return -yc * sc;
})();

function project3D(pt: Vec3): ProjPt {
  const [x, y, z] = pt;
  const yc = (y - C.Y_FOCUS) * CP + z * SP;
  const zc = z * CP - (y - C.Y_FOCUS) * SP;
  const depth = C.CAM_D + zc;
  const sc = C.CAM_D / Math.max(depth, 80);
  return [x * sc, -yc * sc - GROUND_SCREEN_OFFSET_Y, sc, depth];
}

// ==================== 1. POSTURA PARADA (IDLE) ====================

export function computeIdlePose(elapsed: number): RenderableStickmanPose {
  const breath = Math.sin(elapsed * 2.5) * 2.6;
  const hipY = -88 + breath * 0.35;
  const neckY = hipY - C.TORSO + breath * 0.65;
  const shY = hipY - C.TORSO * 0.9 + breath * 0.65;
  const headY = neckY - 21;

  return {
    shadow: { cx: 0, cy: 2, rx: 32, ry: 5.2, opacity: 0.28 },
    items: [
      { kind: 'polyline', points: [[0, hipY], [-16, -42], [-22, 0], [-32, 0]], lineWidth: 5.2, farFactor: 0.15 },
      { kind: 'polyline', points: [[0, hipY], [16, -42], [22, 0], [32, 0]], lineWidth: 5.4, farFactor: 0 },
      { kind: 'polyline', points: [[0, hipY], [0, neckY]], lineWidth: 5.8, farFactor: 0 },
      { kind: 'polyline', points: [[0, shY], [-22, shY + 30], [-28, shY + 56]], lineWidth: 5.0, farFactor: 0.1 },
      { kind: 'polyline', points: [[0, shY], [22, shY + 30], [28, shY + 56]], lineWidth: 5.2, farFactor: 0 },
      { kind: 'head', cx: 0, cy: headY, rx: C.HX * 0.92, ry: C.HY * 0.95, rotationDeg: 0, lineWidth: 5.0, filled: true },
    ],
    debris: [],
    streaks: [],
    dust: [],
  };
}

// ==================== 2. SPRINT HORIZONTAL (MISSÃO 1) ====================

export function computeHorizontalSprintPose(
  uRaw: number,
  facingX: 1 | -1,
): RenderableStickmanPose {
  const u = positiveMod(uRaw, 1);
  const H = hh(u);
  const hip: Vec2 = [0, -H];

  const legs = [u, positiveMod(u + 0.5, 1)].map((uX) => {
    const f = footRel(uX);
    const r = ik2d(hip, [hip[0] + f[0], hip[1] + f[1]]);
    return { knee: r.knee, ankle: r.ankle, toe: toe2d(r.knee, r.ankle, uX) };
  });

  const lean = (47 + 2.5 * Math.cos(2 * TAU * (u - C.s / 2))) * DEG;
  const dir: Vec2 = [Math.sin(lean), -Math.cos(lean)];
  const neck: Vec2 = [hip[0] + dir[0] * C.TORSO, hip[1] + dir[1] * C.TORSO];
  const sh: Vec2 = [hip[0] + dir[0] * C.TORSO * 0.92, hip[1] + dir[1] * C.TORSO * 0.92];

  const impactWave = Math.cos(2 * TAU * (u - 0.16));
  const headAngle = lean + (11 + 8.5 * impactWave) * DEG;
  const headDrop = 3.2 * impactWave;
  const head: Vec2 = [
    neck[0] + Math.sin(headAngle) * 21,
    neck[1] - Math.cos(headAngle) * 21 + headDrop,
  ];
  const headTilt = (22 + 7 * impactWave) * facingX;

  const uPeak = 0.9;
  const arms = [u, positiveMod(u + 0.5, 1)].map((phase) => {
    const c = Math.cos(TAU * (phase - uPeak));
    const a = (-51 - 67 * c) * DEG;
    const fl = (79 - 2 * c) * DEG;
    const el: Vec2 = [sh[0] + Math.sin(a) * C.UA, sh[1] + Math.cos(a) * C.UA];
    const hand: Vec2 = [el[0] + Math.sin(a + fl) * C.FA, el[1] + Math.cos(a + fl) * C.FA];
    return { el, hand };
  });

  // Espelha eixo X quando correndo para a esquerda (facingX = -1)
  const fx = (pt: Vec2): Vec2 => [pt[0] * facingX, pt[1]];

  const lift = clamp((H - 69) / 23, 0, 1);

  return {
    shadow: {
      cx: 6 * facingX,
      cy: 1.5,
      rx: 44 - 13 * lift,
      ry: 5.2 - 1.6 * lift,
      opacity: 0.32 * (1 - 0.42 * lift),
    },
    items: [
      // Camada traseira (membros distantes)
      {
        kind: 'polyline',
        points: [fx(hip), fx(legs[1].knee), fx(legs[1].ankle), fx(legs[1].toe)],
        lineWidth: 4.8,
        farFactor: 0.72,
      },
      {
        kind: 'polyline',
        points: [fx(sh), fx(arms[1].el), fx(arms[1].hand)],
        lineWidth: 4.6,
        farFactor: 0.72,
      },
      // Tronco e cabeça (camada central)
      {
        kind: 'polyline',
        points: [fx(hip), fx(neck)],
        lineWidth: 5.8,
        farFactor: 0,
      },
      {
        kind: 'head',
        cx: head[0] * facingX,
        cy: head[1],
        rx: C.HX,
        ry: C.HY,
        rotationDeg: headTilt,
        lineWidth: 5.0,
        filled: true,
      },
      // Camada frontal (membros próximos)
      {
        kind: 'polyline',
        points: [fx(hip), fx(legs[0].knee), fx(legs[0].ankle), fx(legs[0].toe)],
        lineWidth: 5.5,
        farFactor: 0,
      },
      {
        kind: 'polyline',
        points: [fx(sh), fx(arms[0].el), fx(arms[0].hand)],
        lineWidth: 5.3,
        farFactor: 0,
      },
    ],
    debris: [],
    streaks: [],
    dust: [],
  };
}

// ==================== 3. FRENAGEM, GIRO 3D E ARRANCADA (MISSÃO 2) ====================

export function computeSkidSequencePose(
  tRaw: number,
  originDir: 1 | -1,
): RenderableStickmanPose {
  const t = clamp(tRaw, T_RUN_R, T_ACCEL);

  let yaw: number;
  let H: number;
  let hipC: Vec3;
  let legsTarget: Array<[Vec3, 'sprint' | 'brake' | 'support' | 'push', number, number]>;
  let lean: number;
  let headAng: number;
  let headDrop: number;
  let headTilt: number;
  let armParams: Array<[number, number]>;

  if (t < T_SKID) {
    // Ato 2: Frenagem / derrapagem
    const k = (t - T_RUN_R) / (T_SKID - T_RUN_R);
    yaw = 0;
    const H0s = hh(0.5);
    H = lerp(H0s, 59.5, smoothstep(0, 0.68, k)) - 2.0 * Math.sin(Math.PI * smoothstep(0.2, 0.95, k));
    hipC = [0, -H, 0];

    const f1x = lerp(55, 82, smoothstep(0, 0.48, k)) - 4 * smoothstep(0.72, 1, k);
    const brakeTilt = 32 * Math.sin(Math.PI * clamp(k / 0.92, 0, 1));

    const f0s = footRel(0.5);
    const dropK = smoothstep(0, 0.34, k);
    const f0x = lerp(f0s[0], -26, smoothstep(0, 0.52, k));
    const f0y = lerp(-H0s + f0s[1], 0, dropK);

    legsTarget = [
      [[f0x, f0y, C.HIP_Z], dropK > 0.85 ? 'support' : 'sprint', 0.5, 0],
      [[f1x, 0, -C.HIP_Z], 'brake', 0, brakeTilt],
    ];

    const lean0 = (47 + 2.5 * Math.cos(2 * TAU * (0.5 - C.s / 2))) * DEG;
    lean = lerp(lean0, -31 * DEG, smoothstep(0, 0.58, k));

    const iw0 = Math.cos(2 * TAU * (0.5 - 0.16));
    const ha0 = lean0 + (11 + 8.5 * iw0) * DEG;
    headAng =
      lerp(ha0, -14 * DEG, smoothstep(0.08, 0.78, k)) +
      12 * DEG * Math.sin(Math.PI * clamp(k / 0.42, 0, 1));
    headDrop = lerp(3.2 * iw0, 1.5, smoothstep(0, 0.6, k));
    headTilt = lerp(22 + 7 * iw0, -14, smoothstep(0.05, 0.75, k));

    const c0 = Math.cos(TAU * (0.5 - 0.9));
    const c1 = Math.cos(TAU * (0.0 - 0.9));
    armParams = [
      [
        lerp((-51 - 67 * c0) * DEG, 58 * DEG, smoothstep(0, 0.62, k)),
        lerp((79 - 2 * c0) * DEG, 36 * DEG, smoothstep(0, 0.62, k)),
      ],
      [
        lerp((-51 - 67 * c1) * DEG, -84 * DEG, smoothstep(0, 0.62, k)),
        lerp((79 - 2 * c1) * DEG, 48 * DEG, smoothstep(0, 0.62, k)),
      ],
    ];
  } else if (t < T_PIVOT) {
    // Ato 3: Parada + Giro 3D de 180° em 0.26s
    const k = (t - T_SKID) / (T_PIVOT - T_SKID);
    yaw = Math.PI * smoothstep(0.06, 0.88, k);

    const Hend = hh(0.3) - 3.0;
    H = lerp(59.5, Hend, smoothstep(0.28, 1, k)) - 2.0 * Math.sin(Math.PI * k);
    hipC = [0, -H, 0];

    const f0e = footRel(0.8);
    const liftK = smoothstep(0.45, 1, k);
    const f0x = lerp(-26, -f0e[0] * 0.86, smoothstep(0.25, 1, k));
    const f0y = lerp(0, -Hend + f0e[1] + 2.0, liftK);
    const f1x = lerp(78, 67, smoothstep(0, 1, k));

    const rz = Math.cos(yaw);
    legsTarget = [
      [[f0x, f0y, C.HIP_Z * rz], liftK > 0.25 ? 'sprint' : 'support', 0.8, 0],
      [[f1x, 0, -C.HIP_Z * rz], 'push', 0.3, 0],
    ];

    lean = lerp(-31 * DEG, -55 * DEG, smoothstep(0.12, 1, k));
    const iwe = Math.cos(2 * TAU * (0.3 - 0.16));
    const hae = -55 * DEG - (11 + 8.5 * iwe) * DEG;
    headAng = lerp(-14 * DEG, hae, smoothstep(0.1, 0.95, k));
    headDrop = lerp(1.5, 3.2 * iwe, smoothstep(0.2, 1, k));
    headTilt = lerp(-14, -(22 + 7 * iwe), smoothstep(0.15, 0.95, k));

    const c1e = Math.cos(TAU * (0.3 - 0.9));
    const c0e = Math.cos(TAU * (0.8 - 0.9));
    armParams = [
      [
        lerp(58 * DEG, -(-51 - 67 * c0e) * DEG, smoothstep(0.1, 1, k)),
        lerp(36 * DEG, -(79 - 2 * c0e) * DEG, smoothstep(0.1, 1, k)),
      ],
      [
        lerp(-84 * DEG, -(-51 - 67 * c1e) * DEG, smoothstep(0.1, 1, k)),
        lerp(48 * DEG, -(79 - 2 * c1e) * DEG, smoothstep(0.1, 1, k)),
      ],
    ];
  } else {
    // Ato 4: Arrancada explosiva e aceleração
    const k = (t - T_PIVOT) / (T_ACCEL - T_PIVOT);
    yaw = Math.PI;
    const u1 = positiveMod(getAccelU(k), 1);
    const u0 = positiveMod(u1 + 0.5, 1);
    const ramp = smoothstep(0, 0.78, k);
    const hipOff = 3.0 * (1 - ramp);
    const strideScale = lerp(0.86, 1.0, ramp);
    H = hh(u1) - hipOff;
    hipC = [0, -H, 0];

    const f0 = footRel(u0);
    const f1 = footRel(u1);
    const pushExtra = 10.0 * (1 - smoothstep(0, 0.14, k));
    const f0x = -f0[0] * (u0 < C.s ? 1 : strideScale);
    const f0y = u0 < C.s ? 0 : -H + f0[1] + 2.0 * (1 - ramp);
    const f1x =
      -f1[0] * (u1 < C.s ? 1 : strideScale) + (u1 < C.s + 0.04 ? pushExtra : 0);
    const f1y = u1 < C.s ? 0 : -H + f1[1] + 2.0 * (1 - ramp);

    legsTarget = [
      [[f0x, f0y, -C.HIP_Z], 'sprint', u0, 0],
      [[f1x, f1y, C.HIP_Z], 'sprint', u1, 0],
    ];

    const baseLean = lerp(55, 47, ramp);
    lean = -(baseLean + 2.5 * Math.cos(2 * TAU * (u1 - C.s / 2))) * DEG;
    const iw = Math.cos(2 * TAU * (u1 - 0.16));
    headAng = lean - (11 + 8.5 * iw) * DEG;
    headDrop = 3.2 * iw;
    headTilt = -(22 + 7 * iw);

    armParams = [u0, u1].map((ph) => {
      const c = Math.cos(TAU * (ph - 0.9));
      return [-(-51 - 67 * c) * DEG, -(79 - 2 * c) * DEG];
    });
  }

  const rz = Math.cos(yaw);
  const rx = -Math.sin(yaw);
  const hipSockets: Vec3[] = [
    [hipC[0] + C.HIP_Z * rx, hipC[1], hipC[2] + C.HIP_Z * rz],
    [hipC[0] - C.HIP_Z * rx, hipC[1], hipC[2] - C.HIP_Z * rz],
  ];

  const legs = [0, 1].map((idx) => {
    const [tgt, mode, uX, btilt] = legsTarget[idx];
    const hs = hipSockets[idx];
    const r = ik3d(hs, tgt, yaw);
    return {
      hip: hs,
      knee: r.knee,
      ankle: r.ankle,
      toe: toe3d(r.knee, r.ankle, yaw, mode, uX, btilt),
      z: hs[2],
    };
  });

  const dxT = Math.sin(lean);
  const dyT = -Math.cos(lean);
  const neck: Vec3 = [hipC[0] + dxT * C.TORSO, hipC[1] + dyT * C.TORSO, 0];
  const shC: Vec3 = [hipC[0] + dxT * C.TORSO * 0.92, hipC[1] + dyT * C.TORSO * 0.92, 0];
  const shSockets: Vec3[] = [
    [shC[0] + C.SH_Z * rx, shC[1], shC[2] + C.SH_Z * rz],
    [shC[0] - C.SH_Z * rx, shC[1], shC[2] - C.SH_Z * rz],
  ];

  const head: Vec3 = [
    neck[0] + Math.sin(headAng) * 21,
    neck[1] - Math.cos(headAng) * 21 + headDrop,
    0,
  ];

  const arms = [0, 1].map((idx) => {
    const sh = shSockets[idx];
    const [a, fl] = armParams[idx];
    const zSw = Math.sin(yaw) * (idx === 0 ? 1 : -1) * 10;
    const el: Vec3 = [sh[0] + Math.sin(a) * C.UA, sh[1] + Math.cos(a) * C.UA, sh[2] + zSw];
    const hand: Vec3 = [
      el[0] + Math.sin(a + fl) * C.FA,
      el[1] + Math.cos(a + fl) * C.FA,
      el[2] + zSw * 0.5,
    ];
    return { sh, el, hand, z: sh[2] };
  });

  // Ordenação Z real (troca suave no meio do giro 3D em yaw = 90°!)
  const legsZ = [...legs].sort((a, b) => a.z - b.z);
  const armsZ = [...arms].sort((a, b) => a.z - b.z);

  const fx = (p: Vec3): Vec2 => [p[0] * originDir, p[1]];
  const lift = clamp((H - 58) / 34, 0, 1);

  // Fragmentos do solo e riscos de derrapagem (Missão 2)
  const debris: GroundDebris[] = [];
  const streaks: GroundStreak[] = [];
  const G = 620;

  if (t >= T_RUN_R + 0.02 && t <= T_SKID - 0.04) {
    const k = (t - T_RUN_R) / (T_SKID - T_RUN_R);
    const op = 0.55 * Math.sin(Math.PI * k);
    const xBase = lerp(55, 81, smoothstep(0, 0.48, k));
    streaks.push(
      { x1: (xBase - 4) * originDir, y1: -2, x2: (xBase + 22) * originDir, y2: -7, opacity: op },
      { x1: (xBase + 4) * originDir, y1: -1, x2: (xBase + 34) * originDir, y2: -3, opacity: op },
      { x1: (xBase - 98) * originDir, y1: -1, x2: (xBase - 74) * originDir, y2: -4, opacity: op },
    );
  }

  for (const [t0, x0, vx, vy, sz, life, rotSpd] of SKID_FRAGS) {
    const dt = t - t0;
    if (dt < 0 || dt > life) continue;
    const x = (x0 + vx * dt) * originDir;
    const y = Math.min(0, vy * dt + 0.5 * G * dt * dt);
    const opacity = 1 - smoothstep(life * 0.55, life, dt);
    debris.push({ x, y, size: sz, rotationDeg: rotSpd * dt * originDir, opacity });
  }

  return {
    shadow: {
      cx: 12 * Math.cos(yaw) * originDir,
      cy: 1.5,
      rx: 50 - 18 * lift,
      ry: 5.2 - 1.8 * lift,
      opacity: 0.34 * (1 - 0.45 * lift),
    },
    items: [
      {
        kind: 'polyline',
        points: [fx(legsZ[0].hip), fx(legsZ[0].knee), fx(legsZ[0].ankle), fx(legsZ[0].toe)],
        lineWidth: 4.8,
        farFactor: 0.72,
      },
      {
        kind: 'polyline',
        points: [fx(armsZ[0].sh), fx(armsZ[0].el), fx(armsZ[0].hand)],
        lineWidth: 4.6,
        farFactor: 0.72,
      },
      {
        kind: 'polyline',
        points: [fx(hipC), fx(neck)],
        lineWidth: 5.8,
        farFactor: 0,
      },
      {
        kind: 'head',
        cx: head[0] * originDir,
        cy: head[1],
        rx: C.HX,
        ry: C.HY,
        rotationDeg: headTilt * originDir,
        lineWidth: 5.0,
        filled: true,
      },
      {
        kind: 'polyline',
        points: [fx(legsZ[1].hip), fx(legsZ[1].knee), fx(legsZ[1].ankle), fx(legsZ[1].toe)],
        lineWidth: 5.5,
        farFactor: 0,
      },
      {
        kind: 'polyline',
        points: [fx(armsZ[1].sh), fx(armsZ[1].el), fx(armsZ[1].hand)],
        lineWidth: 5.3,
        farFactor: 0,
      },
    ],
    debris,
    streaks,
    dust: [],
  };
}

// ==================== 4. SPRINT VERTICAL 3D — COSTAS (W) E FRENTE (S) ====================

/**
 * Missão 3 (forwardZ = +1 -> Vista das Costas correndo para cima W)
 * e versão provisória frontal (forwardZ = -1 -> correndo para baixo S).
 */
export function computeVerticalSprintPose(
  uRaw: number,
  forwardZ: 1 | -1,
): RenderableStickmanPose {
  const u = positiveMod(uRaw, 1);
  const H = hh(u);
  const boundWave = Math.cos(TAU * (u - C.s / 2));
  const hipX = 8.5 * boundWave;
  const hipRoll = -9.5 * DEG * boundWave;
  const hipYaw = -12.0 * DEG * Math.cos(TAU * (u - 0.9)) * forwardZ;
  const hipC: Vec3 = [hipX, H, 0];

  const legs = (
    [
      [0, 1],
      [1, -1],
    ] as const
  ).map(([idx, side]) => {
    const uX = positiveMod(u + (idx === 0 ? 0 : 0.5), 1);
    const hs: Vec3 = [
      hipC[0] + side * C.HIP_W * Math.cos(hipRoll),
      hipC[1] + side * C.HIP_W * Math.sin(hipRoll),
      hipC[2] + side * C.HIP_W * Math.sin(hipYaw),
    ];
    const [fzSag, dyDown] = footSagittalForVertical(uX);
    const fy = Math.max(0, H - dyDown);
    const swingFlare = uX < C.s ? 0 : 6.5 * Math.sin((Math.PI * (uX - C.s)) / (1 - C.s));
    const fx = side * (16.5 + swingFlare) + 3.0 * boundWave;
    const r = ikBack3d(hs, [fx, fy, fzSag * forwardZ], side * 0.24, forwardZ);
    return {
      hip: hs,
      knee: r.knee,
      ankle: r.ankle,
      toe: toeBack3d(r.knee, r.ankle, uX, side, forwardZ),
    };
  });

  const lean = (47 + 2.5 * Math.cos(2 * TAU * (u - C.s / 2))) * DEG;
  const effortSway = Math.cos(TAU * (u - 0.9));
  const torsoLat = -11.0 * effortSway;
  const shRoll = 13.5 * DEG * effortSway;
  const shYaw = 22.0 * DEG * effortSway * forwardZ;

  const neck: Vec3 = [
    hipC[0] + torsoLat,
    hipC[1] + Math.cos(lean) * C.TORSO,
    hipC[2] + Math.sin(lean) * C.TORSO * forwardZ,
  ];
  const shC: Vec3 = [
    hipC[0] + torsoLat * 0.92,
    hipC[1] + Math.cos(lean) * C.TORSO * 0.92,
    hipC[2] + Math.sin(lean) * C.TORSO * 0.92 * forwardZ,
  ];

  const impactW = Math.cos(2 * TAU * (u - 0.16));
  const headSwayW = Math.cos(TAU * (u - 0.96));
  const headAng = lean + (14 + 8.5 * impactW) * DEG;
  const headDrop = 6.5 + 3.8 * impactW;
  const head: Vec3 = [
    neck[0] - 12.5 * headSwayW,
    neck[1] + Math.cos(headAng) * 20 - headDrop,
    neck[2] + Math.sin(headAng) * 20 * forwardZ,
  ];
  const headRoll = -18.0 * headSwayW;

  const arms = (
    [
      [0, 1],
      [1, -1],
    ] as const
  ).map(([idx, side]) => {
    const ph = positiveMod(u + (idx === 0 ? 0 : 0.5), 1);
    const sh: Vec3 = [
      shC[0] + side * C.SH_W * Math.cos(shRoll) * Math.cos(shYaw),
      shC[1] + side * C.SH_W * Math.sin(shRoll),
      shC[2] - side * C.SH_W * Math.sin(shYaw),
    ];
    const c = Math.cos(TAU * (ph - 0.9));
    const a = (-51 - 67 * c) * DEG;
    const fl = (79 - 2 * c) * DEG;
    const elFlare = side * (14.0 + 7.5 * Math.abs(c));
    const handX = side * (5.0 + 7.0 * c);

    const el: Vec3 = [
      sh[0] + elFlare,
      sh[1] - Math.cos(a) * C.UA,
      sh[2] + Math.sin(a) * C.UA * forwardZ,
    ];
    const hand: Vec3 = [
      el[0] + handX,
      el[1] - Math.cos(a + fl) * C.FA,
      el[2] + Math.sin(a + fl) * C.FA * forwardZ,
    ];
    return { sh, el, hand };
  });

  // Projeção perspectiva 3D + ordenação Z real segmento a segmento
  const hipP = project3D(hipC);
  const neckP = project3D(neck);
  const headP = project3D(head);
  const s0 = project3D(arms[0].sh);
  const s1 = project3D(arms[1].sh);
  const h0 = project3D(legs[0].hip);
  const h1 = project3D(legs[1].hip);

  type ZEntry = { depth: number; item: StickmanDrawItem };
  const zItems: ZEntry[] = [];

  const depthToFar = (depth: number): number => clamp((depth - 385) / 115, 0, 0.8);

  zItems.push({
    depth: headP[3],
    item: {
      kind: 'head',
      cx: headP[0],
      cy: headP[1],
      rx: C.BACK_HX * headP[2],
      ry: C.BACK_HY * headP[2],
      rotationDeg: headRoll,
      lineWidth: Math.max(3.6, 5.2 * headP[2]),
      filled: true,
    },
  });

  // Pelve, coluna e ombros
  const torsoDepth = (hipP[3] + neckP[3]) * 0.5;
  zItems.push(
    {
      depth: torsoDepth + 0.2,
      item: {
        kind: 'polyline',
        points: [
          [h0[0], h0[1]],
          [h1[0], h1[1]],
        ],
        lineWidth: 4.4 * hipP[2],
        farFactor: 0.1,
      },
    },
    {
      depth: torsoDepth,
      item: {
        kind: 'polyline',
        points: [
          [hipP[0], hipP[1]],
          [neckP[0], neckP[1]],
        ],
        lineWidth: 5.8 * ((hipP[2] + neckP[2]) * 0.5),
        farFactor: 0,
      },
    },
    {
      depth: torsoDepth - 0.2,
      item: {
        kind: 'polyline',
        points: [
          [s0[0], s0[1]],
          [s1[0], s1[1]],
        ],
        lineWidth: 4.8 * neckP[2],
        farFactor: 0.05,
      },
    },
  );

  for (const A of arms) {
    const ps = project3D(A.sh);
    const pe = project3D(A.el);
    const ph = project3D(A.hand);
    const d1 = (ps[3] + pe[3]) * 0.5;
    const d2 = (pe[3] + ph[3]) * 0.5;
    zItems.push(
      {
        depth: d1,
        item: {
          kind: 'polyline',
          points: [
            [ps[0], ps[1]],
            [pe[0], pe[1]],
          ],
          lineWidth: Math.max(3.5, 5.4 * ((ps[2] + pe[2]) * 0.5)),
          farFactor: depthToFar(d1),
        },
      },
      {
        depth: d2,
        item: {
          kind: 'polyline',
          points: [
            [pe[0], pe[1]],
            [ph[0], ph[1]],
          ],
          lineWidth: Math.max(3.5, 5.4 * ((pe[2] + ph[2]) * 0.5)),
          farFactor: depthToFar(d2),
        },
      },
    );
  }

  for (const L of legs) {
    const ph = project3D(L.hip);
    const pk = project3D(L.knee);
    const pa = project3D(L.ankle);
    const pt = project3D(L.toe);
    const d1 = (ph[3] + pk[3]) * 0.5;
    const d2 = (pk[3] + pa[3]) * 0.5;
    zItems.push(
      {
        depth: d1,
        item: {
          kind: 'polyline',
          points: [
            [ph[0], ph[1]],
            [pk[0], pk[1]],
          ],
          lineWidth: Math.max(3.5, 5.4 * ((ph[2] + pk[2]) * 0.5)),
          farFactor: depthToFar(d1),
        },
      },
      {
        depth: d2,
        item: {
          kind: 'polyline',
          points: [
            [pk[0], pk[1]],
            [pa[0], pa[1]],
            [pt[0], pt[1]],
          ],
          lineWidth: Math.max(3.5, 5.4 * ((pk[2] + pa[2]) * 0.5)),
          farFactor: depthToFar(d2),
        },
      },
    );
  }

  // Ordenação Z real: maior profundidade = mais longe da câmera = desenha primeiro!
  zItems.sort((a, b) => b.depth - a.depth);

  // Nuvens de poeira saindo de cada pisada (Missão 3)
  const dust: DustPuff[] = [];
  for (const [side, uOff] of [
    [1, 0],
    [-1, 0.5],
  ] as const) {
    const uX = positiveMod(u + uOff, 1);
    if (uX < 0.34) {
      const k = uX / 0.34;
      const zDust = (C.xF - V * uX - 18 * k) * forwardZ;
      const xDust = side * 17.5;
      const dp = project3D([xDust, 2 + 8 * k, zDust]);
      const r = (2.8 + 4.8 * k) * dp[2];
      dust.push({ x: dp[0], y: dp[1], radius: r, opacity: 0.48 * (1 - k) });
      const dp2 = project3D([xDust + side * (5 + 6 * k), 1 + 5 * k, zDust - 10 * k * forwardZ]);
      dust.push({ x: dp2[0], y: dp2[1], radius: r * 0.65, opacity: 0.34 * (1 - k) });
    }
  }

  const shP = project3D([hipC[0], 0, 0]);
  const lift = clamp((H - 69) / 23, 0, 1);

  return {
    shadow: {
      cx: shP[0],
      cy: shP[1],
      rx: (38 - 12 * lift) * shP[2],
      ry: (10 - 3.2 * lift) * shP[2],
      opacity: 0.32 * (1 - 0.44 * lift),
    },
    items: zItems.map((entry) => entry.item),
    debris: [],
    streaks: [],
    dust,
  };
}

function footSagittalForVertical(uX: number): Vec2 {
  return footRel(uX);
}
