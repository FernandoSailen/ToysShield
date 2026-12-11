/**
 * ============================================================================
 * ARQUIVO: src/presentation/animation/StickmanBiomechanics.ts
 * CAMADA: presentation/animation (Motor Biomecânico 3D Unificado -> 2D)
 * RESPONSABILIDADE: Reproduzir com 100% de fidelidade o corpo único 3D
 *                   (CAM_D = 430, pitch = 26°, Y_FOCUS = 68) de TODOS os 5
 *                   módulos validados da aba MOVIMENTAÇÃO:
 *                   1. computeSprint360Pose: Corrida Circular 360° (W, WD, D,
 *                      SD, S, SA, A, WA + curvas suaves com inclinação 11°);
 *                   2. computeSkid360Pose: Frenagem, Derrapagem, Giro 3D (0.74s)
 *                      e Arrancada em qualquer ângulo 360° (Horizontal, Vertical
 *                      e Diagonais!) com fragmentos 3D na ordenação Z real;
 *                   3. computeStopAndIdlePose: Desaceleração suave, passo curto
 *                      de recomposição e Idle vivo respirando em todas as 8
 *                      direções.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts
 * - Usado por: src/presentation/renderer/StickmanRenderer.ts
 * ============================================================================
 */

import type {
  EquippedItemKind,
  Hand,
  HandMotionMode,
  HandSide,
} from '../../core/entities/Hand.ts';
import type { PotionColor, PotionPalette } from '../../core/entities/Item.ts';
import {
  clamp,
  DEG,
  lerp,
  positiveMod,
  shortestAngleDelta,
  smoothstep,
  TAU,
} from '../../core/math/MathUtils.ts';

type Vec2 = [number, number];
type Vec3 = [number, number, number];
type ProjPt = [number, number, number, number]; // [sx, sy, scale, depth]

/**
 * Corpo único 3D e câmera elevada compartilhados por TODOS os 5 módulos validados.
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
  H_IDLE: 98.0,
  TORSO: 64,
  HX: 21,
  HY: 20,
  UA: 40,
  FA: 32,
  HIP_W: 14,
  SH_W: 21,
  CAM_D: 430,
  CAM_PITCH: 26 * DEG,
  Y_FOCUS: 68,
} as const;

const V = (C.xF + C.xB) / C.s;
const CYCLE = 0.48;

const T_SKID_START = 0.48;
const T_SKID_END = 0.96;
const T_PIVOT_END = 1.22;
const T_ACCEL_END = 1.92;

const T_STOP_START = 0.48;
const T_STOP_END = 0.96;
const T_RECOV_END = 1.48;
const T_STOP_TOTAL = 2.4;

// ==================== PRIMITIVAS UNIFICADAS DE DESENHO ====================

export interface StickmanShadow {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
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

export interface QuiverPoseSpec {
  arrowCount: number;
  maxArrows: number;
  yaw: number;
  cycleU: number;
  mode: 'IDLE' | 'WALK' | 'RUN';
  bankDeg: number;
  turnDir: 1 | -1;
  breathTime: number;
}

export interface DualHandPoseOverride {
  leftHand: Hand;
  rightHand: Hand;
  /** Etapa 6.4: 0 = em pé, 1 = agachado pleno (recalcula joelhos 3D e abaixa torso/ombros!) */
  crouchAmount?: number;
  /** Pack 7/13: profundidade na água do lago (0..1) -> ergue braços p/ mantê-los secos! */
  waterDepth?: number;
  /** Refinamento de Combate: reação corporal viva ao levar golpe (0..1) */
  hitRecoil?: number;
  /** Direção do empurrão sofrido no plano XZ/XY para chicotear o tronco no sentido do golpe */
  hitRecoilDirX?: number;
  hitRecoilDirY?: number;
  /** Refinamento de Combate: absorção corporal ao bloquear no escudo (0..1) */
  blockRecoil?: number;
  /** Pack 3/13: Aljava Cônica 3D real do Gravin (zero ombro extra, Z-sorted em 360°!) */
  quiver?: QuiverPoseSpec;
}

export type StickmanDrawItem =
  | {
      kind: 'polyline';
      points: Vec2[];
      lineWidth: number;
      /** 0 = perto da câmera (preto sólido), 1 = longe (tom grafite-verde) */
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
    }
  | {
      kind: 'frag';
      x: number;
      y: number;
      size: number;
      rotationDeg: number;
      opacity: number;
    }
  | {
      kind: 'equippedItem';
      side: HandSide;
      item: EquippedItemKind;
      potionColor?: PotionColor;
      potionPalette?: PotionPalette;
      potionFill?: number;
      drinkTilt?: number;
      drinkSideSign?: 1 | -1;
      waterFillProgress?: number;
      handX: number;
      handY: number;
      angle: number;
      scale: number;
      motionMode: HandMotionMode;
      activeBlend: number;
    }
  | {
      kind: 'fist';
      side: HandSide;
      handX: number;
      handY: number;
      scale: number;
      motionMode: HandMotionMode;
      comboReadyGlow: number;
    }
  | {
      kind: 'quiverCone';
      rim: Vec2[];
      topC: Vec2;
      botTip: Vec2;
      topScale: number;
      botScale: number;
      arrows: Array<{ base: Vec2; tip: Vec2; scale: number }>;
    }
  | {
      kind: 'quiverStrap';
      p1: Vec2;
      p2: Vec2;
      lineWidth: number;
    };

export interface RenderableStickmanPose {
  shadow: StickmanShadow;
  streaks: GroundStreak[];
  dust: DustPuff[];
  /** Todos os segmentos, cabeça e fragmentos 3D já ordenados por profundidade Z */
  items: StickmanDrawItem[];
}

// ==================== CURVAS E PROJEÇÃO 3D COMPARTILHADAS ====================

function hh(u: number): number {
  const p = 2 * TAU * (u - C.s / 2);
  return C.H0 - C.D1 * Math.cos(p) + C.D2 * Math.cos(2 * p);
}

function dh(u: number): number {
  const p = 2 * TAU * (u - C.s / 2);
  return 2 * TAU * (C.D1 * Math.sin(p) - 2 * C.D2 * Math.sin(2 * p));
}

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

function footSagittal(uXRaw: number): Vec2 {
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

// Pré-integração da rampa de fase na arrancada pós-giro 3D
const accelSpeed = (k: number): number => 0.32 + 0.68 * smoothstep(0, 0.85, k);
const ACCEL_STEPS = 240;
const ACCEL_DUR = T_ACCEL_END - T_PIVOT_END;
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

// Projeção perspectiva 3D (CAM_D = 430, pitch = 26°), ancorada para o chão (y=0,z=0) ficar em sy = 0
const CP = Math.cos(C.CAM_PITCH);
const SP = Math.sin(C.CAM_PITCH);
const GROUND_OFFSET_Y = (() => {
  const yc = -C.Y_FOCUS * CP;
  const zc = C.Y_FOCUS * SP;
  const sc = C.CAM_D / (C.CAM_D + zc);
  return -yc * sc;
})();

function proj(pt: Vec3): ProjPt {
  const [x, y, z] = pt;
  const yc = (y - C.Y_FOCUS) * CP + z * SP;
  const zc = z * CP - (y - C.Y_FOCUS) * SP;
  const depth = C.CAM_D + zc;
  const sc = C.CAM_D / Math.max(depth, 80);
  return [x * sc, -yc * sc - GROUND_OFFSET_Y, sc, depth];
}

function depthToFar(depth: number): number {
  return clamp((depth - 385) / 115, 0, 0.82);
}

/**
 * Rotaciona um ponto 3D ao redor do eixo vertical Y por um ângulo yaw
 * (0° = +Z / W ↑, 90° = +X / D →, 180° = -Z / S ↓, 270° = -X / A ←).
 */
function rotateY(pt: Vec3, yaw: number): Vec3 {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  return [pt[0] * cy + pt[2] * sy, pt[1], -pt[0] * sy + pt[2] * cy];
}

function ik3dWorld(
  hip: Vec3,
  foot: Vec3,
  yaw: number,
  kneeOutSide: number,
): { knee: Vec3; ankle: Vec3 } {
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

  const sy = Math.sin(yaw);
  const cy = Math.cos(yaw);
  let fx = sy + kneeOutSide * cy;
  const fy = 0;
  let fz = cy - kneeOutSide * sy;
  const fn = Math.hypot(fx, fz) || 1;
  fx /= fn;
  fz /= fn;

  const dot = fx * ux + fy * uy + fz * uz;
  let px = fx - dot * ux;
  let py = fy - dot * uy;
  let pz = fz - dot * uz;
  const pn = Math.hypot(px, py, pz);
  if (pn < 1e-4) {
    px = 0;
    py = 1;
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

function toe3dWorld(
  knee: Vec3,
  ankle: Vec3,
  yaw: number,
  side: number,
  mode: 'sprint' | 'brake' | 'support' | 'push' | 'flat' | 'tilt',
  uXRaw = 0,
  tiltDeg = 0,
): Vec3 {
  const sy = Math.sin(yaw);
  const cy = Math.cos(yaw);
  const toeOut = side * 4.2 * Math.abs(cy);

  if (mode === 'flat' || mode === 'support' || mode === 'push') {
    return [
      ankle[0] + C.FOOT * sy + toeOut * cy,
      Math.max(0, ankle[1]),
      ankle[2] + C.FOOT * cy - toeOut * sy,
    ];
  }

  if (mode === 'brake' || mode === 'tilt') {
    const ang = tiltDeg * DEG;
    const cf = Math.cos(ang);
    const sf = Math.sin(ang);
    return [
      ankle[0] + C.FOOT * cf * sy + toeOut * cy,
      Math.max(0, ankle[1] + C.FOOT * sf),
      ankle[2] + C.FOOT * cf * cy - toeOut * sy,
    ];
  }

  const dsx = ankle[0] - knee[0];
  const dsy = ankle[1] - knee[1];
  const dsz = ankle[2] - knee[2];
  let sFwd = dsx * sy + dsz * cy;
  let sUp = dsy;
  const n = Math.hypot(sFwd, sUp) || 1;
  sFwd /= n;
  sUp /= n;
  let ff = -sUp;
  let fu = sFwd;

  const uX = positiveMod(uXRaw, 1);
  const kickW = uX >= C.s ? 1 - smoothstep(C.s + 0.16, C.s + 0.34, uX) : 0;
  if (kickW > 0) {
    const rot = -28 * DEG * kickW;
    const cs = Math.cos(rot);
    const sn = Math.sin(rot);
    const rff = ff * cs - fu * sn;
    const rfu = ff * sn + fu * cs;
    ff = rff;
    fu = rfu;
  }

  const w =
    uX < C.s ? smoothstep(0, 0.05, uX) * (1 - smoothstep(C.s - 0.09, C.s, uX)) : 0;
  ff = ff * (1 - w) + w;
  fu = fu * (1 - w);
  const ml = Math.hypot(ff, fu) || 1;
  ff /= ml;
  fu /= ml;

  if (ankle[1] + C.FOOT * fu < 0) {
    fu = Math.max(0, -ankle[1] / C.FOOT);
    ff = Math.sqrt(Math.max(0, 1 - fu * fu));
  }

  return [
    ankle[0] + C.FOOT * ff * sy + toeOut * cy,
    ankle[1] + C.FOOT * fu,
    ankle[2] + C.FOOT * ff * cy - toeOut * sy,
  ];
}

// ==================== PROJETOR + Z-SORT UNIFICADO DO ESQUELETO 3D ====================

interface Skeleton3D {
  hipC: Vec3;
  H: number;
  neck: Vec3;
  head: Vec3;
  headRot: number;
  legs: Array<{ hip: Vec3; knee: Vec3; ankle: Vec3; toe: Vec3 }>;
  arms: Array<{ sh: Vec3; el: Vec3; hand: Vec3 }>;
}

interface ExtraZFrag {
  pt3d: Vec3;
  size: number;
  opacity: number;
  rotationDeg: number;
}

/**
 * Cinemática Inversa (IK) 2D de 2 ossos para os braços controlados pelo mouse:
 * calcula a posição natural do cotovelo entre ombro e mão respeitando os
 * comprimentos exatos do braço (UA) e antebraço (FA).
 */
function solveArmIK2D(
  shoulder: Vec2,
  targetHand: Vec2,
  upperLen: number,
  foreLen: number,
  bendPreference: 1 | -1,
): { elbow: Vec2; hand: Vec2 } {
  const dx = targetHand[0] - shoulder[0];
  const dy = targetHand[1] - shoulder[1];
  const rawDist = Math.hypot(dx, dy) || 1;
  const maxDist = upperLen + foreLen - 0.1;
  const minDist = Math.abs(upperLen - foreLen) + 1.0;
  const d = clamp(rawDist, minDist, maxDist);

  const ux = dx / rawDist;
  const uy = dy / rawDist;
  const a = (upperLen * upperLen - foreLen * foreLen + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(upperLen * upperLen - a * a, 0));

  // Duas soluções possíveis de cotovelo; escolhemos a que dobra naturalmente para baixo/fora
  const e1: Vec2 = [shoulder[0] + ux * a - uy * h, shoulder[1] + uy * a + ux * h];
  const e2: Vec2 = [shoulder[0] + ux * a + uy * h, shoulder[1] + uy * a - ux * h];

  // Prefere o cotovelo mais baixo (+y) e coerente com o lado do braço (bendPreference)
  const score1 = e1[1] + e1[0] * 0.18 * bendPreference;
  const score2 = e2[1] + e2[0] * 0.18 * bendPreference;

  return {
    elbow: score1 >= score2 ? e1 : e2,
    hand: [shoulder[0] + ux * d, shoulder[1] + uy * d],
  };
}

/**
 * Etapa 6.4 — Aplica postura 3D agachada real ao Skeleton3D (IDLE / WALK / STOP):
 * - Abaixa quadril, coluna, ombros e cabeça em até 36 unidades no eixo Y 3D;
 * - Mantém os pés firmes no chão (mesmo ankle/toe) e recalcula os joelhos com IK 3D
 *   para dobra anatômica natural sem escorregar em 360°!
 */
function applyCrouchToSkeleton3D(sk: Skeleton3D, crouchAmt: number): void {
  const c = clamp(crouchAmt, 0, 1);
  if (c <= 0.004) return;

  const dropY = 36 * c;
  // Direção frontal aproximada a partir dos ombros para inclinar levemente o tronco ao agachar
  const shDx = sk.arms[0].sh[0] - sk.arms[1].sh[0];
  const shDz = sk.arms[0].sh[2] - sk.arms[1].sh[2];
  const shLen = Math.hypot(shDx, shDz) || 1;
  // Vetor frontal perpendicular à linha dos ombros (R = [cy, 0, -sy] -> F = [sy, 0, cy])
  const fwdX = -shDz / shLen;
  const fwdZ = shDx / shLen;
  const torsoFwd = 9 * c;

  sk.H = Math.max(46, sk.H - dropY);
  sk.hipC = [sk.hipC[0], Math.max(44, sk.hipC[1] - dropY), sk.hipC[2]];
  sk.neck = [sk.neck[0] + fwdX * torsoFwd, sk.neck[1] - dropY - 4 * c, sk.neck[2] + fwdZ * torsoFwd];
  sk.head = [sk.head[0] + fwdX * (torsoFwd * 1.15), sk.head[1] - dropY - 5 * c, sk.head[2] + fwdZ * (torsoFwd * 1.15)];

  for (const arm of sk.arms) {
    arm.sh = [arm.sh[0] + fwdX * (torsoFwd * 0.9), arm.sh[1] - dropY - 4 * c, arm.sh[2] + fwdZ * (torsoFwd * 0.9)];
    arm.el = [arm.el[0] + fwdX * (torsoFwd * 0.7), arm.el[1] - dropY - 3 * c, arm.el[2] + fwdZ * (torsoFwd * 0.7)];
    arm.hand = [arm.hand[0] + fwdX * (torsoFwd * 0.6), arm.hand[1] - dropY - 2 * c, arm.hand[2] + fwdZ * (torsoFwd * 0.6)];
  }

  for (let i = 0; i < sk.legs.length; i++) {
    const leg = sk.legs[i];
    const sideSign = i === 0 ? 1 : -1;
    const loweredHip: Vec3 = [leg.hip[0], Math.max(42, leg.hip[1] - dropY), leg.hip[2]];

    // Polo do joelho: dobra para frente e levemente para fora (estabilidade marcial ao agachar)
    const poleX = fwdX + (shDx / shLen) * 0.28 * sideSign;
    const poleZ = fwdZ + (shDz / shLen) * 0.28 * sideSign;
    const poleLen = Math.hypot(poleX, poleZ) || 1;
    const pole: Vec3 = [poleX / poleLen, 0.08, poleZ / poleLen];

    const solved = ik2Generic3D(loweredHip, leg.ankle, C.L1, C.L2, pole);
    leg.hip = loweredHip;
    leg.knee = solved.mid;
    leg.ankle = solved.end;
  }
}

/**
 * Refinamento de Combate — Aplica reação corporal viva de impacto (hitRecoil) e
 * absorção de bloqueio (blockRecoil) sobre o Skeleton3D SEM substituir nenhuma
 * animação validada: o tronco chicoteia no sentido do golpe e os joelhos absorvem!
 */
function applyCombatRecoilToSkeleton3D(
  sk: Skeleton3D,
  hitRecoil: number,
  dirX: number,
  dirY: number,
  blockRecoil: number,
): void {
  const h = clamp(hitRecoil, 0, 1);
  const b = clamp(blockRecoil, 0, 1);
  if (h <= 0.005 && b <= 0.005) return;

  // Curva de impacto: pico imediato e recomposição suave
  const hitCurve = Math.sin(h * Math.PI * 0.5);
  const blockCurve = Math.sin(b * Math.PI * 0.5);

  const rx = dirX * (22 * hitCurve + 9 * blockCurve);
  const rz = -dirY * (16 * hitCurve + 7 * blockCurve);
  const kneeDip = 10 * hitCurve + 9 * blockCurve;

  sk.H = Math.max(44, sk.H - kneeDip);
  sk.hipC = [sk.hipC[0] + rx * 0.35, Math.max(42, sk.hipC[1] - kneeDip), sk.hipC[2] + rz * 0.35];
  sk.neck = [sk.neck[0] + rx * 1.15, sk.neck[1] - kneeDip * 0.75 - 4 * hitCurve, sk.neck[2] + rz * 1.15];
  sk.head = [sk.head[0] + rx * 1.55, sk.head[1] - kneeDip * 0.65 - 6 * hitCurve, sk.head[2] + rz * 1.55];
  sk.headRot += clamp(dirX * 18 * hitCurve, -20, 20);

  for (let i = 0; i < sk.arms.length; i++) {
    const arm = sk.arms[i];
    const spread = (i === 0 ? 1 : -1) * 14 * hitCurve;
    arm.sh = [arm.sh[0] + rx * 1.05, arm.sh[1] - kneeDip * 0.75, arm.sh[2] + rz * 1.05];
    arm.el = [arm.el[0] + rx * 1.2 + spread * 0.6, arm.el[1] - kneeDip * 0.5 + 6 * hitCurve, arm.el[2] + rz * 1.2];
    arm.hand = [arm.hand[0] + rx * 1.3 + spread, arm.hand[1] - kneeDip * 0.3 + 10 * hitCurve, arm.hand[2] + rz * 1.3];
  }

  // Recalcula joelhos absorvendo o peso sem tirar os pés do chão!
  for (let i = 0; i < sk.legs.length; i++) {
    const leg = sk.legs[i];
    const loweredHip: Vec3 = [
      leg.hip[0] + rx * 0.35,
      Math.max(40, leg.hip[1] - kneeDip),
      leg.hip[2] + rz * 0.35,
    ];
    const kdx = leg.knee[0] - (leg.hip[0] + leg.ankle[0]) * 0.5;
    const kdz = leg.knee[2] - (leg.hip[2] + leg.ankle[2]) * 0.5;
    const klen = Math.hypot(kdx, kdz) || 1;
    const pole: Vec3 = [kdx / klen, 0.1, kdz / klen];
    const solved = ik2Generic3D(loweredHip, leg.ankle, C.L1, C.L2, pole);
    leg.hip = loweredHip;
    leg.knee = solved.mid;
    leg.ankle = solved.end;
  }
}

/**
 * Pack 3/13 — Aljava Cônica 3D fiel às animações validadas do Gravin (horizontal e circular 360°):
 * - Construída no espaço 3D real do tronco (hipC -> neck) SEM adicionar ombro no stickman;
 * - Física secundária de pêndulo com atraso de fase (lag), quique vertical, afastamento
 *   das costas (qGap) e abertura centrífuga nas curvas;
 * - Aro circular 3D (16 vértices) + ponta cônica + flechas reais saindo da boca +
 *   alça única de couro segmentada em 3D pelo pescoço/peito, tudo ordenado por Z real!
 */
function pushQuiver3DItems(
  zItems: Array<{ depth: number; item: StickmanDrawItem }>,
  hipC: Vec3,
  neck: Vec3,
  quiver: QuiverPoseSpec,
): void {
  const yaw = quiver.yaw;
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const u0 = quiver.cycleU;
  const isWalk = quiver.mode === 'WALK';
  const isRun = quiver.mode === 'RUN';

  // Vetor da coluna no espaço local do corpo (desfaz rotação yaw para ler inclinação real `lean`)
  const spWx = neck[0] - hipC[0];
  const spWy = neck[1] - hipC[1];
  const spWz = neck[2] - hipC[2];
  const spLen = Math.hypot(spWx, spWy, spWz) || C.TORSO;
  const spFwd = (spWx * sy + spWz * cy) / spLen;
  const spUp = spWy / spLen;
  const lean = Math.atan2(spFwd, Math.max(0.15, spUp));

  // Física secundária fiel ao Gravin (Aljava na Movimentacao + Ciclo de Corrida 360°)
  let qSwingDeg = 0;
  let qLift = 0;
  let qGap = 7.2;
  let qLatSwing = 0;
  let pivLatOff = 0;

  if (isRun) {
    const lag = u0 - C.s * 0.5 - 0.13;
    qSwingDeg = -9.5 + 17.5 * Math.sin(2 * TAU * lag) + 4.5 * Math.cos(TAU * (u0 - 0.16));
    qLift = 5.4 * Math.cos(2 * TAU * lag);
    qGap = 9.0 + 4.6 * (0.5 + 0.5 * Math.cos(2 * TAU * lag));
    const cent = quiver.bankDeg > 0.2 ? clamp(quiver.bankDeg / 11.0, 0, 1.2) * quiver.turnDir : 0;
    qLatSwing = (12.0 * Math.cos(TAU * (u0 - 0.18)) - 8.0 * cent) * DEG;
    pivLatOff = 4.2 * Math.cos(TAU * (u0 - 0.2)) - 3.5 * cent;
  } else if (isWalk) {
    const lag = u0 - 0.2 - 0.11;
    qSwingDeg = 7.8 * Math.sin(2 * TAU * lag) + 3.0 * Math.cos(TAU * (u0 - 0.18));
    qLift = 2.6 * Math.cos(2 * TAU * lag);
    qGap = 7.5 + 1.8 * (0.5 + 0.5 * Math.cos(2 * TAU * lag));
    const cent = quiver.bankDeg > 0.2 ? clamp(quiver.bankDeg / 5.5, 0, 1.2) * quiver.turnDir : 0;
    qLatSwing = (6.0 * Math.cos(TAU * (u0 - 0.18)) - 3.8 * cent) * DEG;
    pivLatOff = 2.4 * Math.cos(TAU * (u0 - 0.2)) - 1.8 * cent;
  } else {
    // Idle / Guarda: respiração sutil natural na aljava
    const breath = Math.sin(quiver.breathTime * 2.1);
    qSwingDeg = 1.6 * breath;
    qLift = 0.8 * breath;
    qGap = 7.2 + 0.5 * breath;
    qLatSwing = 1.2 * Math.cos(quiver.breathTime * 1.3) * DEG;
  }

  // Converte pontos locais do tronco para mundo 3D ancorados em hipC/neck reais
  const toWorld = (base: Vec3, lx: number, ly: number, lz: number): Vec3 => [
    base[0] + lx * cy + lz * sy,
    base[1] + ly,
    base[2] - lx * sy + lz * cy,
  ];

  const spY = Math.cos(lean);
  const spZ = Math.sin(lean);
  const bnY = Math.sin(lean);
  const bnZ = -Math.cos(lean);

  // Ponto superior das costas (92% da coluna, exatamente como no Gravin!)
  const shCWorld: Vec3 = [
    lerp(hipC[0], neck[0], 0.92),
    lerp(hipC[1], neck[1], 0.92),
    lerp(hipC[2], neck[2], 0.92),
  ];

  const pivW = toWorld(
    shCWorld,
    pivLatOff,
    bnY * qGap - spY * 5.0 + qLift,
    bnZ * qGap - spZ * 5.0,
  );

  const qPitch = lean + (12.0 + qSwingDeg) * DEG;
  const axLen =
    Math.hypot(
      Math.sin(qLatSwing),
      -Math.cos(qPitch) * Math.cos(qLatSwing),
      -Math.sin(qPitch) * Math.cos(qLatSwing),
    ) || 1;
  const axL: Vec3 = [
    Math.sin(qLatSwing) / axLen,
    (-Math.cos(qPitch) * Math.cos(qLatSwing)) / axLen,
    (-Math.sin(qPitch) * Math.cos(qLatSwing)) / axLen,
  ];
  const ref: Vec3 = Math.abs(axL[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
  // Cross products para montar a base ortonormal (uRimL, vRimL) da boca circular 3D
  const uRaw: Vec3 = [
    axL[1] * ref[2] - axL[2] * ref[1],
    axL[2] * ref[0] - axL[0] * ref[2],
    axL[0] * ref[1] - axL[1] * ref[0],
  ];
  const uLen = Math.hypot(uRaw[0], uRaw[1], uRaw[2]) || 1;
  const uRimL: Vec3 = [uRaw[0] / uLen, uRaw[1] / uLen, uRaw[2] / uLen];
  const vRaw: Vec3 = [
    axL[1] * uRimL[2] - axL[2] * uRimL[1],
    axL[2] * uRimL[0] - axL[0] * uRimL[2],
    axL[0] * uRimL[1] - axL[1] * uRimL[0],
  ];
  const vLen = Math.hypot(vRaw[0], vRaw[1], vRaw[2]) || 1;
  const vRimL: Vec3 = [vRaw[0] / vLen, vRaw[1] / vLen, vRaw[2] / vLen];
  const backDirL: Vec3 = [0, Math.sin(qPitch), -Math.cos(qPitch)];

  const mouthR = 10.5;
  const coneLen = 47.0;

  const addLocalToPiv = (lx: number, ly: number, lz: number): Vec3 =>
    toWorld(pivW, lx, ly, lz);

  const topOff: Vec3 = [
    axL[0] * -10.0 + backDirL[0] * (mouthR * 0.85),
    axL[1] * -10.0 + backDirL[1] * (mouthR * 0.85),
    axL[2] * -10.0 + backDirL[2] * (mouthR * 0.85),
  ];
  const botOff: Vec3 = [
    topOff[0] + axL[0] * coneLen - backDirL[0] * (mouthR * 0.48),
    topOff[1] + axL[1] * coneLen - backDirL[1] * (mouthR * 0.48),
    topOff[2] + axL[2] * coneLen - backDirL[2] * (mouthR * 0.48),
  ];

  const topCP = proj(addLocalToPiv(topOff[0], topOff[1], topOff[2]));
  const botP = proj(addLocalToPiv(botOff[0], botOff[1], botOff[2]));

  // Aro circular 3D (16 vértices projetados pela câmera 26°)
  const rim: Vec2[] = [];
  for (let i = 0; i < 16; i++) {
    const ang = (i / 16) * TAU;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const ptW = addLocalToPiv(
      topOff[0] + (uRimL[0] * ca + vRimL[0] * sa) * mouthR,
      topOff[1] + (uRimL[1] * ca + vRimL[1] * sa) * mouthR,
      topOff[2] + (uRimL[2] * ca + vRimL[2] * sa) * mouthR,
    );
    const pr = proj(ptW);
    rim.push([pr[0], pr[1]]);
  }

  // Flechas reais saindo pela boca da aljava 3D (0 se vazia; 1..4 proporcional ao estoque!)
  const visibleArrows =
    quiver.arrowCount <= 0
      ? 0
      : Math.min(
          4,
          Math.max(1, Math.ceil((quiver.arrowCount / Math.max(1, quiver.maxArrows)) * 4)),
        );
  const arrows: Array<{ base: Vec2; tip: Vec2; scale: number }> = [];
  for (let a = 0; a < visibleArrows; a++) {
    const spread = (a - (visibleArrows - 1) * 0.5) * 3.6;
    const ang = (a / Math.max(1, visibleArrows)) * TAU + 0.4;
    const bPt = addLocalToPiv(
      topOff[0] + uRimL[0] * spread + vRimL[0] * Math.sin(ang) * 2.5,
      topOff[1] + uRimL[1] * spread + vRimL[1] * Math.sin(ang) * 2.5,
      topOff[2] + uRimL[2] * spread + vRimL[2] * Math.sin(ang) * 2.5,
    );
    const tPt = addLocalToPiv(
      topOff[0] - axL[0] * 17.5 + uRimL[0] * (spread * 1.45),
      topOff[1] - axL[1] * 17.5 + uRimL[1] * (spread * 1.45),
      topOff[2] - axL[2] * 17.5 + uRimL[2] * (spread * 1.45),
    );
    const bp = proj(bPt);
    const tp = proj(tPt);
    arrows.push({ base: [bp[0], bp[1]], tip: [tp[0], tp[1]], scale: tp[2] });
  }

  zItems.push({
    depth: (topCP[3] + botP[3]) * 0.5,
    item: {
      kind: 'quiverCone',
      rim,
      topC: [topCP[0], topCP[1]],
      botTip: [botP[0], botP[1]],
      topScale: topCP[2],
      botScale: botP[2],
      arrows,
    },
  });

  // Alça única de couro em 3D: sai da borda frontal superior -> contorna pescoço pela frente -> peito -> ponta inferior
  const strapPts: ProjPt[] = [
    proj(
      addLocalToPiv(
        topOff[0] + axL[0] * 5.0 - backDirL[0] * (mouthR * 0.85),
        topOff[1] + axL[1] * 5.0 - backDirL[1] * (mouthR * 0.85),
        topOff[2] + axL[2] * 5.0 - backDirL[2] * (mouthR * 0.85),
      ),
    ),
    proj(toWorld(neck, 7.2, 2.2, 3.2)),
    proj(toWorld(neck, 1.0, -4.0, 9.2)),
    proj(
      toWorld(
        [
          lerp(hipC[0], neck[0], 0.54),
          lerp(hipC[1], neck[1], 0.54),
          lerp(hipC[2], neck[2], 0.54),
        ],
        -3.8,
        0,
        8.5,
      ),
    ),
    proj(
      addLocalToPiv(
        botOff[0] - axL[0] * 5.0,
        botOff[1] - axL[1] * 5.0,
        botOff[2] - axL[2] * 5.0,
      ),
    ),
  ];

  for (let i = 0; i < strapPts.length - 1; i++) {
    const a = strapPts[i];
    const b = strapPts[i + 1];
    zItems.push({
      depth: (a[3] + b[3]) * 0.5 - 1.5,
      item: {
        kind: 'quiverStrap',
        p1: [a[0], a[1]],
        p2: [b[0], b[1]],
        lineWidth: Math.max(2.0, 3.3 * ((a[2] + b[2]) * 0.5)),
      },
    });
  }
}

function projectSkeletonToPose(
  sk: Skeleton3D,
  shadowBaseRx: number,
  shadowBaseRy: number,
  shadowLiftMinH: number,
  shadowLiftSpan: number,
  shadowOpacityDrop: number,
  streaks: GroundStreak[],
  dust: DustPuff[],
  frags3d: ExtraZFrag[],
  handsOverride?: DualHandPoseOverride,
): RenderableStickmanPose {
  const crouchAmt = clamp(handsOverride?.crouchAmount ?? 0, 0, 1);
  if (crouchAmt > 0.004) {
    applyCrouchToSkeleton3D(sk, crouchAmt);
  }
  if ((handsOverride?.hitRecoil ?? 0) > 0.005 || (handsOverride?.blockRecoil ?? 0) > 0.005) {
    applyCombatRecoilToSkeleton3D(
      sk,
      handsOverride?.hitRecoil ?? 0,
      handsOverride?.hitRecoilDirX ?? 0,
      handsOverride?.hitRecoilDirY ?? 0,
      handsOverride?.blockRecoil ?? 0,
    );
  }
  const waterAmt = clamp(handsOverride?.waterDepth ?? 0, 0, 1);
  if (waterAmt > 0.1) {
    const raise = smoothstep(0.1, 0.72, waterAmt);
    for (let a = 0; a < sk.arms.length; a++) {
      const arm = sk.arms[a];
      const sh = arm.sh;
      const sideSign = a === 0 ? -1 : 1;
      // Cotovelos dobrados para fora/cima e mãos erguidas acima dos ombros (mantendo secos!)
      arm.el = [
        lerp(arm.el[0], sh[0] + sideSign * 22, raise),
        lerp(arm.el[1], sh[1] - 4, raise),
        lerp(arm.el[2], sh[2] + 8, raise),
      ];
      arm.hand = [
        lerp(arm.hand[0], sh[0] + sideSign * 28, raise),
        lerp(arm.hand[1], sh[1] + 24, raise),
        lerp(arm.hand[2], sh[2] + 14, raise),
      ];
    }
  }

  const shP = proj([sk.hipC[0], 0, sk.hipC[2]]);
  const lift = clamp((sk.H - shadowLiftMinH) / shadowLiftSpan, 0, 1);

  const shadow: StickmanShadow = {
    cx: shP[0],
    cy: shP[1],
    rx: (shadowBaseRx + 7 * crouchAmt - 14 * lift) * shP[2],
    ry: (shadowBaseRy + 2.2 * crouchAmt - 3.2 * lift) * shP[2],
    opacity: (0.34 + 0.06 * crouchAmt) * (1 - shadowOpacityDrop * lift),
  };

  type ZEntry = { depth: number; item: StickmanDrawItem };
  const zItems: ZEntry[] = [];

  const hipP = proj(sk.hipC);
  const neckP = proj(sk.neck);
  const headP = proj(sk.head);
  const s0 = proj(sk.arms[0].sh);
  const s1 = proj(sk.arms[1].sh);
  const h0 = proj(sk.legs[0].hip);
  const h1 = proj(sk.legs[1].hip);

  zItems.push({
    depth: headP[3],
    item: {
      kind: 'head',
      cx: headP[0],
      cy: headP[1],
      rx: C.HX * headP[2],
      ry: C.HY * headP[2],
      rotationDeg: sk.headRot,
      lineWidth: Math.max(3.6, 5.2 * headP[2]),
    },
  });

  // Pelve, coluna vertebral e ombros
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
        farFactor: 0.08,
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

  // arms[0] = lado Direito (+1), arms[1] = lado Esquerdo (-1)
  const isTwoHandedAxe =
    handsOverride?.leftHand.equippedItem === 'AXE' &&
    handsOverride?.rightHand.equippedItem === 'AXE';
  let sharedAxeGripX = 0;
  let sharedAxeGripY = 0;
  let hasSharedAxeGrip = false;

  for (let armIdx = 0; armIdx < sk.arms.length; armIdx++) {
    const A = sk.arms[armIdx];
    const ps = proj(A.sh);
    let pe: ProjPt = proj(A.el);
    let ph: ProjPt = proj(A.hand);

    const controlledHand =
      handsOverride && (armIdx === 0 ? handsOverride.rightHand : handsOverride.leftHand);

    let depthBoost = 0;
    let itemAngle = Math.atan2(ph[1] - pe[1], ph[0] - pe[0]);

    if (isTwoHandedAxe && armIdx === 1 && hasSharedAxeGrip && controlledHand) {
      // Machado de 2 Mãos: braço esquerdo mira EXATAMENTE no ponto da mão direita no cabo (zero descolamento!)
      const sc = ps[2];
      const solved = solveArmIK2D(
        [ps[0], ps[1]],
        [sharedAxeGripX, sharedAxeGripY],
        (C.UA + 10) * sc,
        (C.FA + 10) * sc,
        -1,
      );
      pe = [solved.elbow[0], solved.elbow[1], sc, ps[3] - 12];
      ph = [sharedAxeGripX, sharedAxeGripY, sc, ps[3] - 24];
      depthBoost = 28;
      itemAngle = controlledHand.itemAngle;
    } else if (controlledHand) {
      const mouseBlend = controlledHand.controlBlend;
      // Etapa 6.2: esticada automática da mão vazia rumo ao drop (cede espaço suave se o mouse clicar!)
      const reachBlend = controlledHand.reachBlend * (1 - mouseBlend);
      const totalBlend = clamp(mouseBlend + reachBlend, 0, 1);

      if (totalBlend > 0.005) {
        const sc = ps[2];
        const mouseHandX = ps[0] + controlledHand.currentX * sc;
        const mouseHandY = ps[1] + controlledHand.currentY * sc;
        const reachHandX = controlledHand.reachTargetLocalX;
        const reachHandY = controlledHand.reachTargetLocalY;

        const overrideX = (mouseHandX * mouseBlend + reachHandX * reachBlend) / totalBlend;
        const overrideY = (mouseHandY * mouseBlend + reachHandY * reachBlend) / totalBlend;

        // Etapa 6.6: ao levantar a poção, guia a mão suavemente até perto da boca!
        const drinkPull =
          controlledHand.equippedItem === 'POTION' ? controlledHand.drinkTilt * mouseBlend : 0;
        const drinkSide: 1 | -1 =
          controlledHand.currentX < -4 ? -1 : controlledHand.currentX > 4 ? 1 : armIdx === 0 ? 1 : -1;
        const mouthTargetX = headP[0] + drinkSide * 22 * headP[2];
        const mouthTargetY = headP[1] + 5 * headP[2];
        const finalOverrideX = lerp(overrideX, mouthTargetX, drinkPull * 0.85);
        const finalOverrideY = lerp(overrideY, mouthTargetY, drinkPull * 0.85);

        // Blend suave entre a posição da animação de corrida/idle e o alvo (mouse, drop ou boca)
        const blendedHand: Vec2 = [
          lerp(ph[0], finalOverrideX, totalBlend),
          lerp(ph[1], finalOverrideY, totalBlend),
        ];

        // No COMBO_PUNCH (mão direita após soltar a esquerda no timer), o ombro gira e o braço estica mais!
        const extraReach =
          controlledHand.equippedItem === 'EMPTY' && mouseBlend > 0.05
            ? controlledHand.comboChargeTimer > 0
              ? 16 * mouseBlend
              : controlledHand.motionMode === 'PUNCH'
                ? 5 * mouseBlend
                : 0
            : 0;

        const bendSide: 1 | -1 = armIdx === 0 ? 1 : -1;
        const solved = solveArmIK2D(
          [ps[0], ps[1]],
          blendedHand,
          (C.UA + extraReach * 0.52) * sc,
          (C.FA + extraReach * 0.48) * sc,
          bendSide,
        );

        // Suaviza o cotovelo também para evitar salto no início do blend
        pe = [
          lerp(pe[0], solved.elbow[0], totalBlend),
          lerp(pe[1], solved.elbow[1], totalBlend),
          sc,
          ps[3] - 12 * totalBlend,
        ];
        ph = [solved.hand[0], solved.hand[1], sc, ps[3] - 24 * totalBlend];
        depthBoost = 28 * totalBlend;

        const naturalAngle = Math.atan2(ph[1] - pe[1], ph[0] - pe[0]);
        itemAngle =
          naturalAngle + shortestAngleDelta(naturalAngle, controlledHand.itemAngle) * mouseBlend;
      }

      if (isTwoHandedAxe && armIdx === 0) {
        sharedAxeGripX = ph[0];
        sharedAxeGripY = ph[1];
        hasSharedAxeGrip = true;
      }

      // Registra rastro da ponta da espada OU do punho em socos agressivos / COMBO_PUNCH!
      if (controlledHand.equippedItem === 'SWORD' && controlledHand.controlBlend > 0.35) {
        const swordLen = 58 * ph[2];
        const tipX = ph[0] + Math.cos(itemAngle) * swordLen;
        const tipY = ph[1] + Math.sin(itemAngle) * swordLen;
        controlledHand.pushTrailTip(tipX, tipY);
      } else if (
        controlledHand.equippedItem === 'EMPTY' &&
        controlledHand.controlBlend > 0.3 &&
        (controlledHand.motionMode === 'PUNCH' ||
          controlledHand.motionMode === 'COMBO_PUNCH')
      ) {
        controlledHand.pushTrailTip(ph[0], ph[1]);
      }

      // Item equipado (Espada, Escudo, Arco ou Poção) OU arco em descarga sequencial de flechas!
      const effectiveItem: EquippedItemKind = controlledHand.unloadingBowVisual
        ? 'BOW'
        : controlledHand.equippedItem;
      if (effectiveItem !== 'EMPTY') {
        const drinkSideSign: 1 | -1 =
          controlledHand.currentX < -4
            ? -1
            : controlledHand.currentX > 4
              ? 1
              : armIdx === 0
                ? 1
                : -1;
        zItems.push({
          depth: ph[3] - depthBoost - 2,
          item: {
            kind: 'equippedItem',
            side: controlledHand.side,
            item: effectiveItem,
            potionColor: controlledHand.equippedPotionColor,
            potionPalette: controlledHand.equippedPotionPalette,
            potionFill: controlledHand.potionFill,
            drinkTilt: controlledHand.drinkTilt,
            drinkSideSign,
            waterFillProgress: controlledHand.waterFillProgress,
            handX: ph[0],
            handY: ph[1],
            angle: itemAngle,
            scale: ph[2],
            motionMode: controlledHand.motionMode,
            activeBlend: controlledHand.controlBlend,
          },
        });
      } else if (
        controlledHand.controlBlend > 0.2 ||
        controlledHand.comboReadyGlow > 0.05
      ) {
        zItems.push({
          depth: ph[3] - depthBoost - 3,
          item: {
            kind: 'fist',
            side: controlledHand.side,
            handX: ph[0],
            handY: ph[1],
            scale: ph[2],
            motionMode: controlledHand.motionMode,
            comboReadyGlow: controlledHand.comboReadyGlow,
          },
        });
      }
    }

    const d1 = (ps[3] + pe[3]) * 0.5 - depthBoost * 0.6;
    const d2 = (pe[3] + ph[3]) * 0.5 - depthBoost;
    zItems.push(
      {
        depth: d1,
        item: {
          kind: 'polyline',
          points: [
            [ps[0], ps[1]],
            [pe[0], pe[1]],
          ],
          lineWidth: Math.max(3.4, 5.3 * ((ps[2] + pe[2]) * 0.5)),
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
          lineWidth: Math.max(3.4, 5.3 * ((pe[2] + ph[2]) * 0.5)),
          farFactor: depthToFar(d2),
        },
      },
    );
  }

  for (const L of sk.legs) {
    const ph = proj(L.hip);
    const pk = proj(L.knee);
    const pa = proj(L.ankle);
    const pt = proj(L.toe);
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
          lineWidth: Math.max(3.4, 5.4 * ((ph[2] + pk[2]) * 0.5)),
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
          lineWidth: Math.max(3.4, 5.4 * ((pk[2] + pa[2]) * 0.5)),
          farFactor: depthToFar(d2),
        },
      },
    );
  }

  // Fragmentos 3D integrados na ordenação Z real!
  for (const frag of frags3d) {
    const fp = proj(frag.pt3d);
    zItems.push({
      depth: fp[3],
      item: {
        kind: 'frag',
        x: fp[0],
        y: fp[1],
        size: frag.size * fp[2],
        rotationDeg: frag.rotationDeg,
        opacity: frag.opacity,
      },
    });
  }

  // Aljava Cônica 3D real do Gravin (Z-sorted junto com tronco, cabeça e braços!)
  if (handsOverride?.quiver) {
    pushQuiver3DItems(zItems, sk.hipC, sk.neck, handsOverride.quiver);
  }

  // Painter's algorithm: maior depth (mais distante da câmera) desenha primeiro
  zItems.sort((a, b) => b.depth - a.depth);

  return {
    shadow,
    streaks,
    dust,
    items: zItems.map((entry) => entry.item),
  };
}

// ==================== 1. CORRIDA CIRCULAR 360° (TODAS AS 8 DIREÇÕES + CURVAS) ====================

export function computeSprint360Pose(
  uRaw: number,
  yaw: number,
  bankDeg: number,
  turnDir: 1 | -1,
  handsOverride?: DualHandPoseOverride,
): RenderableStickmanPose {
  const u0 = positiveMod(uRaw, 1);
  const u1 = positiveMod(u0 + 0.5, 1);
  const H = hh(u0);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);

  // Transição C¹ suave no hemisfério frontal (SD / S / SA) mantendo 47° exatos em W, D e A
  const frontW = smoothstep(0.08, -0.78, cy);
  const backW = smoothstep(-0.08, 0.85, cy);

  const baseLean = 47.0 - 17.0 * frontW;
  const headDropBase = 3.2 + 3.3 * backW - 2.7 * frontW;
  const headAngAdd = 11.0 + 3.0 * backW - 5.0 * frontW;
  const armCenter = -51.0 + 9.0 * frontW;

  const bank = bankDeg * turnDir * DEG;
  const cb = Math.cos(bank);
  const sb = Math.sin(bank);
  const bodyToWorld = (lx: number, ly: number, lz: number): Vec3 => {
    const bx = lx * cb + ly * sb;
    const by = -lx * sb + ly * cb;
    return [bx * cy + lz * sy, by, -bx * sy + lz * cy];
  };

  const bw = Math.cos(TAU * (u0 - C.s / 2));
  const hipLx = 8.5 * bw;
  const hipRoll = -9.5 * DEG * bw;
  const hipYaw = -12.0 * DEG * Math.cos(TAU * (u0 - 0.9));
  const hipC = bodyToWorld(hipLx, H, 0);

  const legs = (
    [
      [1, u0],
      [-1, u1],
    ] as const
  ).map(([side, uX]) => {
    const hs = bodyToWorld(
      hipLx + side * C.HIP_W * Math.cos(hipRoll),
      H + side * C.HIP_W * Math.sin(hipRoll),
      side * C.HIP_W * Math.sin(hipYaw),
    );
    const [fz, dyDown] = footSagittal(uX);
    const fy = Math.max(0, H - dyDown);
    const sf = uX < C.s ? 0 : 6.5 * Math.sin((Math.PI * (uX - C.s)) / (1 - C.s));
    const fx = side * (16.5 + sf) + 3.0 * bw;

    let footW: Vec3;
    if (uX < C.s) {
      footW = [fx * cy + fz * sy, 0, -fx * sy + fz * cy];
    } else {
      const fw = bodyToWorld(fx, fy, fz);
      footW = [fw[0], Math.max(0, fw[1]), fw[2]];
    }
    const kneeYaw = yaw + (bankDeg > 0.5 ? 0.08 * turnDir * (bankDeg / 11) : 0);
    const r = ik3dWorld(hs, footW, kneeYaw, side * 0.24);
    return {
      hip: hs,
      knee: r.knee,
      ankle: r.ankle,
      toe: toe3dWorld(r.knee, r.ankle, yaw, side, 'sprint', uX),
    };
  });

  const lean = (baseLean + 2.5 * Math.cos(2 * TAU * (u0 - C.s / 2))) * DEG;
  const es = Math.cos(TAU * (u0 - 0.9));
  const torsoLat = -11.0 * es;
  const shRoll = 13.5 * DEG * es;
  const shYaw = 22.0 * DEG * es;

  const neckL: Vec3 = [
    hipLx + torsoLat,
    H + Math.cos(lean) * C.TORSO,
    Math.sin(lean) * C.TORSO,
  ];
  const shCL: Vec3 = [
    hipLx + torsoLat * 0.92,
    H + Math.cos(lean) * C.TORSO * 0.92,
    Math.sin(lean) * C.TORSO * 0.92,
  ];
  const neck = bodyToWorld(neckL[0], neckL[1], neckL[2]);

  const iw = Math.cos(2 * TAU * (u0 - 0.16));
  const hsw = Math.cos(TAU * (u0 - 0.96));
  const headAng = lean + (headAngAdd + 8.5 * iw) * DEG;
  const headDrop = headDropBase + 3.8 * iw;
  const headLeadX = bankDeg > 0.5 ? 5.5 * turnDir * (bankDeg / 11) : 0;
  const head = bodyToWorld(
    neckL[0] - 12.5 * hsw + headLeadX,
    neckL[1] + Math.cos(headAng) * 20 - headDrop,
    neckL[2] + Math.sin(headAng) * 20,
  );
  const headRot = (-18.0 * hsw + bankDeg * turnDir * 0.6) * cy + (22.0 + 7.0 * iw) * sy;

  const arms = (
    [
      [1, u0],
      [-1, u1],
    ] as const
  ).map(([side, ph]) => {
    const shL: Vec3 = [
      shCL[0] + side * C.SH_W * Math.cos(shRoll) * Math.cos(shYaw),
      shCL[1] + side * C.SH_W * Math.sin(shRoll),
      shCL[2] - side * C.SH_W * Math.sin(shYaw),
    ];
    const c = Math.cos(TAU * (ph - 0.9));
    const a = (armCenter - 67.0 * c) * DEG;
    const fl = (79.0 - 2.0 * c) * DEG;
    const elL: Vec3 = [
      shL[0] + side * (14.0 + 7.5 * Math.abs(c)),
      shL[1] - Math.cos(a) * C.UA,
      shL[2] + Math.sin(a) * C.UA,
    ];
    const hnL: Vec3 = [
      elL[0] + side * (5.0 + 7.0 * c),
      elL[1] - Math.cos(a + fl) * C.FA,
      elL[2] + Math.sin(a + fl) * C.FA,
    ];
    return {
      sh: bodyToWorld(shL[0], shL[1], shL[2]),
      el: bodyToWorld(elL[0], elL[1], elL[2]),
      hand: bodyToWorld(hnL[0], hnL[1], hnL[2]),
    };
  });

  // Poeira leve seguindo a tangente da corrida atrás de cada pisada
  const dust: DustPuff[] = [];
  for (const [side, uOff] of [
    [1, 0],
    [-1, 0.5],
  ] as const) {
    const uX = positiveMod(u0 + uOff, 1);
    if (uX < 0.34) {
      const k = uX / 0.34;
      const zD = C.xF - V * uX - 18 * k;
      const xD = side * 17.5 - (bankDeg / 11) * 12 * k * turnDir;
      const wx = xD * cy + zD * sy;
      const wz = -xD * sy + zD * cy;
      const dp = proj([wx, 2 + 8 * k, wz]);
      dust.push({
        x: dp[0],
        y: dp[1],
        radius: (2.6 + 4.4 * k) * dp[2],
        opacity: 0.48 * (1 - k),
      });
    }
  }

  return projectSkeletonToPose(
    { hipC, H, neck, head, headRot, legs, arms },
    38,
    10,
    69,
    23,
    0.44,
    [],
    dust,
    [],
    handsOverride,
  );
}

// ==================== 2. FRENAGEM, GIRO 3D E ARRANCADA EM 360° ====================

const SKID_FRAGS_3D: ReadonlyArray<
  [number, number, number, number, number, number, number, number, number]
> = [
  [0.5, -18, 68, -42, 175, 185, 4.0, 0.4, 420],
  [0.52, -18, 72, 36, 235, 130, 4.4, 0.44, -360],
  [0.54, -17, 74, -55, 200, 205, 3.2, 0.4, 520],
  [0.55, 22, -26, 30, 125, 115, 2.8, 0.34, 280],
  [0.57, -18, 76, 48, 255, 110, 4.6, 0.45, -410],
  [0.59, -17, 78, -28, 135, 195, 3.2, 0.38, 480],
  [0.62, -18, 80, 52, 215, 150, 4.0, 0.42, -330],
  [0.64, 22, -26, -26, 145, 95, 2.6, 0.34, 310],
  [0.66, -18, 81, -46, 170, 175, 3.6, 0.4, 390],
  [0.69, -18, 81, 38, 230, 120, 4.2, 0.44, -450],
  [0.73, -18, 80, -34, 140, 155, 3.2, 0.38, 340],
  [0.77, -18, 79, 40, 180, 105, 3.8, 0.38, -290],
  [0.81, -18, 78, -26, 115, 125, 2.8, 0.34, 370],
  [0.85, -18, 77, 22, 130, 85, 2.4, 0.3, -260],
  [1.18, 16, 67, 40, 155, 170, 3.8, 0.36, 420],
  [1.2, 16, 68, -36, 225, 125, 4.2, 0.4, -380],
  [1.23, 16, 66, 48, 180, 195, 3.2, 0.36, 460],
  [1.26, 15, 65, -26, 160, 110, 2.8, 0.34, -300],
];

/**
 * Generaliza a Frenada Vertical 3D validada para QUALQUER ângulo originYaw:
 * - originYaw = 0° (W -> S) e 180° (S -> W): 100% idêntico à Frenada Vertical;
 * - originYaw = 90° (D -> A) e 270° (A -> D): Frenada Horizontal na mesma câmera 3D;
 * - originYaw = 45°, 135°, 225°, 315°: Frenada Diagonal 3D completa com partículas!
 */
export function computeSkid360Pose(
  tRaw: number,
  originYaw: number,
  handsOverride?: DualHandPoseOverride,
): RenderableStickmanPose {
  const t = clamp(tRaw, T_SKID_START, T_ACCEL_END);

  // Adapta inclinação inicial e final conforme o hemisfério frontal/traseiro do ângulo
  const cyStart = Math.cos(originYaw);
  const frontStart = smoothstep(0.08, -0.78, cyStart);
  const backStart = smoothstep(-0.08, 0.85, cyStart);
  const L_START = 47.0 - 17.0 * frontStart;
  const HD_START = 3.2 + 3.3 * backStart - 2.7 * frontStart;
  const HA_START = 11.0 + 3.0 * backStart - 5.0 * frontStart;
  const AC_START = -51.0 + 9.0 * frontStart;

  const cyEnd = Math.cos(originYaw + Math.PI);
  const frontEnd = smoothstep(0.08, -0.78, cyEnd);
  const backEnd = smoothstep(-0.08, 0.85, cyEnd);
  const L_END = 47.0 - 17.0 * frontEnd;
  const L_LAUNCH = L_END + 8.0;
  const HD_END = 3.2 + 3.3 * backEnd - 2.7 * frontEnd;
  const HA_END = 11.0 + 3.0 * backEnd - 5.0 * frontEnd;
  const AC_END = -51.0 + 9.0 * frontEnd;

  let localYaw: number;
  let H: number;
  let hipC: Vec3;
  let hipRoll: number;
  let hipYaw: number;
  let legsSpec: Array<[Vec3, 'sprint' | 'brake' | 'support' | 'push', number, number]>;
  let lean: number | null = null;
  let worldLeanZ = 0;
  let torsoLat: number;
  let shRoll: number;
  let shYaw: number;
  let headAng = 0;
  let worldHeadZ = 0;
  let headDrop: number;
  let headLat: number;
  let headRoll: number;
  let armSpecs: Array<[number, number, number, number]>;

  if (t < T_SKID_END) {
    // Ato 2: Frenagem / Derrapagem
    const k = (t - T_SKID_START) / (T_SKID_END - T_SKID_START);
    localYaw = 26 * DEG * smoothstep(0, 0.55, k);
    const Hs = hh(0.5);
    H = lerp(Hs, 59.5, smoothstep(0, 0.68, k)) - 2.0 * Math.sin(Math.PI * smoothstep(0.2, 0.95, k));

    const bw0 = Math.cos(TAU * (0.5 - C.s / 2));
    hipC = [lerp(8.5 * bw0, 4.0, smoothstep(0, 0.6, k)), H, 0];
    hipRoll = lerp(-9.5 * DEG * bw0, -6.0 * DEG, smoothstep(0, 0.6, k));
    hipYaw = lerp(-12.0 * DEG * Math.cos(TAU * (0.5 - 0.9)), 14.0 * DEG, smoothstep(0, 0.65, k));

    const f1x = lerp(-16.5 + 3.0 * bw0, -18.0, smoothstep(0, 0.5, k));
    const f1z = lerp(55, 82, smoothstep(0, 0.48, k)) - 4 * smoothstep(0.72, 1, k);
    const brakeTilt = 32 * Math.sin(Math.PI * clamp(k / 0.92, 0, 1));

    const [f0sz, f0sdy] = footSagittal(0.5);
    const f0sy = Math.max(0, Hs - f0sdy);
    const f0sx = 16.5 + 6.5 * Math.sin((Math.PI * (0.5 - C.s)) / (1 - C.s)) + 3.0 * bw0;
    const dropK = smoothstep(0, 0.34, k);

    legsSpec = [
      [
        [lerp(f0sx, 22, smoothstep(0, 0.52, k)), lerp(f0sy, 0, dropK), lerp(f0sz, -28, smoothstep(0, 0.52, k))],
        dropK > 0.85 ? 'support' : 'sprint',
        0.5,
        0,
      ],
      [[f1x, 0, f1z], 'brake', 0, brakeTilt],
    ];

    const lean0 = (L_START + 2.5 * Math.cos(2 * TAU * (0.5 - C.s / 2))) * DEG;
    worldLeanZ = lerp(lean0, -31 * DEG, smoothstep(0, 0.58, k));
    const es0 = Math.cos(TAU * (0.5 - 0.9));
    torsoLat = lerp(-11.0 * es0, 4.0, smoothstep(0, 0.6, k));
    shRoll = lerp(13.5 * DEG * es0, -8.0 * DEG, smoothstep(0, 0.6, k));
    shYaw = lerp(22.0 * DEG * es0, 18.0 * DEG, smoothstep(0, 0.65, k));

    const iw0 = Math.cos(2 * TAU * (0.5 - 0.16));
    const hsw0 = Math.cos(TAU * (0.5 - 0.96));
    worldHeadZ =
      lerp(lean0 + (HA_START + 8.5 * iw0) * DEG, -14 * DEG, smoothstep(0.08, 0.78, k)) +
      12 * DEG * Math.sin(Math.PI * clamp(k / 0.42, 0, 1));
    headDrop = lerp(HD_START + 3.8 * iw0, 1.5, smoothstep(0, 0.6, k));
    headLat = lerp(-12.5 * hsw0, 4.0, smoothstep(0, 0.65, k));
    headRoll = lerp(-18.0 * hsw0, 10.0, smoothstep(0, 0.65, k));

    const c0 = Math.cos(TAU * (0.5 - 0.9));
    const c1 = Math.cos(TAU * (0.0 - 0.9));
    armSpecs = [
      [
        lerp((AC_START - 67 * c0) * DEG, 58 * DEG, smoothstep(0, 0.62, k)),
        lerp((79 - 2 * c0) * DEG, 36 * DEG, smoothstep(0, 0.62, k)),
        lerp(14.0 + 7.5 * Math.abs(c0), 24, smoothstep(0, 0.62, k)),
        lerp(5.0 + 7.0 * c0, 10, smoothstep(0, 0.62, k)),
      ],
      [
        lerp((AC_START - 67 * c1) * DEG, -84 * DEG, smoothstep(0, 0.62, k)),
        lerp((79 - 2 * c1) * DEG, 48 * DEG, smoothstep(0, 0.62, k)),
        lerp(-(14.0 + 7.5 * Math.abs(c1)), -24, smoothstep(0, 0.62, k)),
        lerp(-(5.0 + 7.0 * c1), -12, smoothstep(0, 0.62, k)),
      ],
    ];
  } else if (t < T_PIVOT_END) {
    // Ato 3: Parada e Giro 3D de 180° em 0.26s (total 0.74s < 0.8s!)
    const k = (t - T_SKID_END) / (T_PIVOT_END - T_SKID_END);
    localYaw = lerp(26 * DEG, Math.PI, smoothstep(0.05, 0.9, k));
    const Hend = hh(0.3) - 3.0;
    H = lerp(59.5, Hend, smoothstep(0.28, 1, k)) - 2.0 * Math.sin(Math.PI * k);

    const bwe = Math.cos(TAU * (0.8 - C.s / 2));
    hipC = [lerp(4.0, -8.5 * bwe, smoothstep(0.1, 1, k)), H, 0];
    hipRoll = lerp(-6.0 * DEG, -9.5 * DEG * bwe, smoothstep(0.1, 1, k));
    hipYaw = lerp(14.0 * DEG, -12.0 * DEG * Math.cos(TAU * (0.8 - 0.9)), smoothstep(0.1, 1, k));

    const f1x = lerp(-18.0, 16.5 - 3.0 * bwe, smoothstep(0.25, 1, k));
    const f1z = lerp(78, 67, smoothstep(0, 1, k));

    const [f0ez, f0edy] = footSagittal(0.8);
    const f0esf = 6.5 * Math.sin((Math.PI * (0.8 - C.s)) / (1 - C.s));
    const f0ex = -(16.5 + f0esf + 3.0 * bwe);
    const f0ey = Math.max(0, Hend - f0edy - 2.0);
    const liftK = smoothstep(0.45, 1, k);

    legsSpec = [
      [
        [lerp(22, f0ex, smoothstep(0.35, 1, k)), lerp(0, f0ey, liftK), lerp(-28, -f0ez * 0.86, smoothstep(0.25, 1, k))],
        liftK > 0.25 ? 'sprint' : 'support',
        0.8,
        0,
      ],
      [[f1x, 0, f1z], 'push', 0.3, 0],
    ];

    worldLeanZ = lerp(-31 * DEG, -L_LAUNCH * DEG, smoothstep(0.12, 1, k));
    const ese = Math.cos(TAU * (0.8 - 0.9));
    torsoLat = lerp(4.0, -11.0 * ese, smoothstep(0.1, 1, k));
    shRoll = lerp(-8.0 * DEG, 13.5 * DEG * ese, smoothstep(0.1, 1, k));
    shYaw = lerp(18.0 * DEG, 22.0 * DEG * ese, smoothstep(0.1, 1, k));

    const iwe = Math.cos(2 * TAU * (0.8 - 0.16));
    const hswe = Math.cos(TAU * (0.8 - 0.96));
    worldHeadZ = lerp(-14 * DEG, -L_LAUNCH * DEG - (HA_END + 8.5 * iwe) * DEG, smoothstep(0.1, 0.95, k));
    headDrop = lerp(1.5, HD_END + 3.8 * iwe, smoothstep(0.2, 1, k));
    headLat = lerp(4.0, -12.5 * hswe, smoothstep(0.1, 1, k));
    headRoll = lerp(10.0, -18.0 * hswe, smoothstep(0.15, 0.95, k));

    const c0e = Math.cos(TAU * (0.8 - 0.9));
    const c1e = Math.cos(TAU * (0.3 - 0.9));
    armSpecs = [
      [
        lerp(58 * DEG, (AC_END - 67 * c0e) * DEG, smoothstep(0.1, 1, k)),
        lerp(36 * DEG, (79 - 2 * c0e) * DEG, smoothstep(0.1, 1, k)),
        lerp(24, 14.0 + 7.5 * Math.abs(c0e), smoothstep(0.1, 1, k)),
        lerp(10, 5.0 + 7.0 * c0e, smoothstep(0.1, 1, k)),
      ],
      [
        lerp(-84 * DEG, (AC_END - 67 * c1e) * DEG, smoothstep(0.1, 1, k)),
        lerp(48 * DEG, (79 - 2 * c1e) * DEG, smoothstep(0.1, 1, k)),
        lerp(-24, -(14.0 + 7.5 * Math.abs(c1e)), smoothstep(0.1, 1, k)),
        lerp(-12, -(5.0 + 7.0 * c1e), smoothstep(0.1, 1, k)),
      ],
    ];
  } else {
    // Ato 4: Arrancada explosiva na direção oposta
    const k = (t - T_PIVOT_END) / (T_ACCEL_END - T_PIVOT_END);
    localYaw = Math.PI;
    const u1 = positiveMod(getAccelU(k), 1);
    const u0 = positiveMod(u1 + 0.5, 1);
    const ramp = smoothstep(0, 0.78, k);
    const hipOff = 3.0 * (1 - ramp);
    const strideSc = lerp(0.86, 1.0, ramp);
    const pushExtra = 10.0 * (1 - smoothstep(0, 0.14, k));

    H = hh(u0) - hipOff;
    const bw = Math.cos(TAU * (u0 - C.s / 2));
    hipC = [-8.5 * bw, H, 0];
    hipRoll = -9.5 * DEG * bw;
    hipYaw = -12.0 * DEG * Math.cos(TAU * (u0 - 0.9));

    legsSpec = (
      [
        [0, 1, u0],
        [1, -1, u1],
      ] as const
    ).map(([idx, side, uX]) => {
      const [fzl, dy] = footSagittal(uX);
      const fy = uX < C.s ? 0 : Math.max(0, H - dy - 2.0 * (1 - ramp));
      const sf = uX < C.s ? 0 : 6.5 * Math.sin((Math.PI * (uX - C.s)) / (1 - C.s));
      const fxl = side * (16.5 + sf) + 3.0 * bw;
      const fzw =
        -fzl * (uX < C.s ? 1 : strideSc) + (idx === 1 && u1 < C.s + 0.04 ? pushExtra : 0);
      return [[-fxl, fy, fzw] as Vec3, 'sprint', uX, 0];
    });

    const baseLean = lerp(L_LAUNCH, L_END, ramp);
    lean = (baseLean + 2.5 * Math.cos(2 * TAU * (u0 - C.s / 2))) * DEG;
    const es = Math.cos(TAU * (u0 - 0.9));
    torsoLat = -11.0 * es;
    shRoll = 13.5 * DEG * es;
    shYaw = 22.0 * DEG * es;

    const iw = Math.cos(2 * TAU * (u0 - 0.16));
    const hsw = Math.cos(TAU * (u0 - 0.96));
    headAng = lean + (HA_END + 8.5 * iw) * DEG;
    headDrop = HD_END + 3.8 * iw;
    headLat = -12.5 * hsw;
    headRoll = -18.0 * hsw;

    armSpecs = (
      [
        [1, u0],
        [-1, u1],
      ] as const
    ).map(([side, ph]) => {
      const c = Math.cos(TAU * (ph - 0.9));
      return [
        (AC_END - 67 * c) * DEG,
        (79 - 2 * c) * DEG,
        side * (14.0 + 7.5 * Math.abs(c)),
        side * (5.0 + 7.0 * c),
      ];
    });
  }

  const sy = Math.sin(localYaw);
  const cy = Math.cos(localYaw);
  const l2w = (o: Vec3, lx: number, ly: number, lz: number): Vec3 => [
    o[0] + lx * cy + lz * sy,
    o[1] + ly,
    o[2] - lx * sy + lz * cy,
  ];

  const legs = (
    [
      [0, 1],
      [1, -1],
    ] as const
  ).map(([idx, side]) => {
    const [tgt, mode, uX, btilt] = legsSpec[idx];
    const hs = l2w(
      hipC,
      side * C.HIP_W * Math.cos(hipRoll),
      side * C.HIP_W * Math.sin(hipRoll),
      side * C.HIP_W * Math.sin(hipYaw),
    );
    const r = ik3dWorld(hs, tgt, localYaw, side * 0.24);
    const to = toe3dWorld(r.knee, r.ankle, localYaw, side, mode, uX, btilt);
    return {
      hip: rotateY(hs, originYaw),
      knee: rotateY(r.knee, originYaw),
      ankle: rotateY(r.ankle, originYaw),
      toe: rotateY(to, originYaw),
    };
  });

  let neckLocal: Vec3;
  let shCLocal: Vec3;
  let headLocal: Vec3;
  if (lean !== null) {
    neckLocal = l2w(hipC, torsoLat, Math.cos(lean) * C.TORSO, Math.sin(lean) * C.TORSO);
    shCLocal = l2w(
      hipC,
      torsoLat * 0.92,
      Math.cos(lean) * C.TORSO * 0.92,
      Math.sin(lean) * C.TORSO * 0.92,
    );
    headLocal = l2w(
      neckLocal,
      headLat,
      Math.cos(headAng) * 20 - headDrop,
      Math.sin(headAng) * 20,
    );
  } else {
    neckLocal = [
      hipC[0] + torsoLat * cy,
      hipC[1] + Math.cos(worldLeanZ) * C.TORSO,
      hipC[2] - torsoLat * sy + Math.sin(worldLeanZ) * C.TORSO,
    ];
    shCLocal = [
      hipC[0] + torsoLat * 0.92 * cy,
      hipC[1] + Math.cos(worldLeanZ) * C.TORSO * 0.92,
      hipC[2] - torsoLat * 0.92 * sy + Math.sin(worldLeanZ) * C.TORSO * 0.92,
    ];
    headLocal = [
      neckLocal[0] + headLat * cy,
      neckLocal[1] + Math.cos(worldHeadZ) * 20 - headDrop,
      neckLocal[2] - headLat * sy + Math.sin(worldHeadZ) * 20,
    ];
  }

  const arms = (
    [
      [0, 1],
      [1, -1],
    ] as const
  ).map(([idx, side]) => {
    const [a, fl, elF, hnX] = armSpecs[idx];
    const sh = l2w(
      shCLocal,
      side * C.SH_W * Math.cos(shRoll) * Math.cos(shYaw),
      side * C.SH_W * Math.sin(shRoll),
      -side * C.SH_W * Math.sin(shYaw),
    );
    const el = l2w(sh, elF, -Math.cos(a) * C.UA, Math.sin(a) * C.UA);
    const hn = l2w(el, hnX, -Math.cos(a + fl) * C.FA, Math.sin(a + fl) * C.FA);
    return {
      sh: rotateY(sh, originYaw),
      el: rotateY(el, originYaw),
      hand: rotateY(hn, originYaw),
    };
  });

  // Riscos de derrapagem no solo projetados em 3D
  const streaks: GroundStreak[] = [];
  if (t >= T_SKID_START + 0.02 && t <= T_SKID_END - 0.04) {
    const k = (t - T_SKID_START) / (T_SKID_END - T_SKID_START);
    const op = 0.55 * Math.sin(Math.PI * k);
    const zB = lerp(55, 81, smoothstep(0, 0.48, k));
    const pairs: Array<[Vec3, Vec3]> = [
      [
        [-18, 0, zB - 18],
        [-22, 2, zB + 16],
      ],
      [
        [-14, 0, zB - 6],
        [-10, 3, zB + 26],
      ],
      [
        [22, 0, -40],
        [24, 2, -16],
      ],
    ];
    for (const [p1, p2] of pairs) {
      const a = proj(rotateY(p1, originYaw));
      const b = proj(rotateY(p2, originYaw));
      streaks.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1], opacity: op });
    }
  }

  // Fragmentos 3D voando exatamente no sentido originYaw (ou atrás no disparo!)
  const frags3d: ExtraZFrag[] = [];
  const G = 620;
  for (const [t0, x0, z0, vx, vyU, vz, sz, life, rotSpd] of SKID_FRAGS_3D) {
    const dt = t - t0;
    if (dt < 0 || dt > life) continue;
    const fx = x0 + vx * dt;
    const fy = Math.max(0, vyU * dt - 0.5 * G * dt * dt);
    const fz = z0 + vz * dt;
    frags3d.push({
      pt3d: rotateY([fx, fy, fz], originYaw),
      size: sz,
      opacity: 1 - smoothstep(life * 0.55, life, dt),
      rotationDeg: rotSpd * dt,
    });
  }

  const worldYaw = originYaw + localYaw;
  const headRot = headRoll * Math.cos(worldYaw);

  return projectSkeletonToPose(
    {
      hipC: rotateY(hipC, originYaw),
      H,
      neck: rotateY(neckLocal, originYaw),
      head: rotateY(headLocal, originYaw),
      headRot,
      legs,
      arms,
    },
    44,
    11,
    58,
    34,
    0.44,
    streaks,
    [],
    frags3d,
    handsOverride,
  );
}

// ==================== 3. PARADA SUAVE, RECOMPOSIÇÃO E IDLE VIVO (MISSÃO 5) ====================

const STOP_FRAGS_3D: ReadonlyArray<
  [number, number, number, number, number, number, number, number, number]
> = [
  [0.5, -16, 58, -28, 130, 150, 3.4, 0.36, 380],
  [0.53, -15, 61, 22, 165, 110, 3.8, 0.38, -320],
  [0.56, -16, 62, -36, 145, 160, 2.8, 0.36, 440],
  [0.58, 17, -18, 22, 95, 90, 2.5, 0.3, 260],
  [0.61, -16, 63, 30, 150, 105, 3.6, 0.38, -350],
  [0.65, -15, 63, -22, 110, 130, 3.0, 0.34, 310],
  [0.7, -16, 62, 24, 120, 95, 2.8, 0.32, -290],
  [0.75, -16, 62, -18, 90, 80, 2.4, 0.28, 240],
];

/**
 * Reproduz fielmente os Atos 2 (Desaceleração), 3 (Recomposição com passo curto)
 * e 4 (Idle vivo respirando contínuo) da Missão 5 em qualquer ângulo yaw 360°.
 */
export function computeStopAndIdlePose(
  mode: 'STOP_DECEL' | 'STOP_RECOVER' | 'IDLE',
  stopTime: number,
  yaw: number,
  idleElapsed: number,
  handsOverride?: DualHandPoseOverride,
): RenderableStickmanPose {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const frontW = smoothstep(0.08, -0.78, cy);
  const backW = smoothstep(-0.08, 0.85, cy);

  const L_SPRINT = 47.0 - 17.0 * frontW;
  const HD_SPRINT = 3.2 + 3.3 * backW - 2.7 * frontW;
  const HA_SPRINT = 11.0 + 3.0 * backW - 5.0 * frontW;
  const AC_SPRINT = -51.0 + 9.0 * frontW;

  const Hs = hh(0.5);
  const bw0 = Math.cos(TAU * (0.5 - C.s / 2));
  const es0 = Math.cos(TAU * (0.5 - 0.9));
  const iw0 = Math.cos(2 * TAU * (0.5 - 0.16));
  const hsw0 = Math.cos(TAU * (0.5 - 0.96));
  const lean0 = (L_SPRINT + 2.5 * Math.cos(2 * TAU * (0.5 - C.s / 2))) * DEG;
  const ha0 = lean0 + (HA_SPRINT + 8.5 * iw0) * DEG;
  const hd0 = HD_SPRINT + 3.8 * iw0;

  const [f0sz, f0sdy] = footSagittal(0.5);
  const f0sy = Math.max(0, Hs - f0sdy);
  const f0sx = 16.5 + 6.5 * Math.sin((Math.PI * (0.5 - C.s)) / (1 - C.s)) + 3.0 * bw0;
  const f1sx = -16.5 + 3.0 * bw0;

  const c0_0 = Math.cos(TAU * (0.5 - 0.9));
  const c1_0 = Math.cos(TAU * (0.0 - 0.9));
  const a0_0 = (AC_SPRINT - 67 * c0_0) * DEG;
  const fl0_0 = (79 - 2 * c0_0) * DEG;
  const a1_0 = (AC_SPRINT - 67 * c1_0) * DEG;
  const fl1_0 = (79 - 2 * c1_0) * DEG;
  const ef0_0 = 14.0 + 7.5 * Math.abs(c0_0);
  const hx0_0 = 5.0 + 7.0 * c0_0;
  const ef1_0 = -(14.0 + 7.5 * Math.abs(c1_0));
  const hx1_0 = -(5.0 + 7.0 * c1_0);

  const l2w = (lx: number, ly: number, lz: number): Vec3 => [
    lx * cy + lz * sy,
    ly,
    -lx * sy + lz * cy,
  ];

  let H: number;
  let hipLx: number;
  let hipRoll: number;
  let hipYaw: number;
  let legsLocal: Array<[Vec3, 'sprint' | 'flat' | 'tilt', number, number]>;
  let lean: number;
  let torsoLat: number;
  let shRoll: number;
  let shYaw: number;
  let headAng: number;
  let headDrop: number;
  let headLat: number;
  let headRoll: number;
  let shLift: number;
  let armSpecs: Array<[number, number, number, number]>;

  const t = mode === 'IDLE' ? T_STOP_TOTAL : clamp(stopTime, T_STOP_START, T_RECOV_END);

  if (mode === 'STOP_DECEL') {
    const k = clamp((t - T_STOP_START) / (T_STOP_END - T_STOP_START), 0, 1);
    H = lerp(Hs, 67.5, smoothstep(0, 0.65, k)) - 2.5 * Math.sin(Math.PI * smoothstep(0.15, 0.95, k));
    hipLx = lerp(8.5 * bw0, 1.5, smoothstep(0, 0.7, k));
    hipRoll = lerp(-9.5 * DEG * bw0, -3.5 * DEG, smoothstep(0, 0.7, k));
    hipYaw = lerp(-12.0 * DEG * Math.cos(TAU * (0.5 - 0.9)), 8.0 * DEG, smoothstep(0, 0.7, k));

    const f1x = lerp(f1sx, -15.5, smoothstep(0, 0.6, k));
    const f1z = lerp(55, 64, smoothstep(0, 0.5, k)) - 3 * smoothstep(0.72, 1, k);
    const brakeTilt = 22 * Math.sin(Math.PI * clamp(k / 0.88, 0, 1));

    const dropK = smoothstep(0, 0.36, k);
    legsLocal = [
      [
        [
          lerp(f0sx, 16.5, smoothstep(0, 0.6, k)),
          lerp(f0sy, 0, dropK),
          lerp(f0sz, -18, smoothstep(0, 0.58, k)),
        ],
        dropK > 0.85 ? 'flat' : 'sprint',
        0.5,
        0,
      ],
      [[f1x, 0, f1z], 'tilt', 0, brakeTilt],
    ];

    lean = lerp(lean0, -13 * DEG, smoothstep(0, 0.68, k));
    torsoLat = lerp(-11.0 * es0, 2.0, smoothstep(0, 0.7, k));
    shRoll = lerp(13.5 * DEG * es0, -4.0 * DEG, smoothstep(0, 0.7, k));
    shYaw = lerp(22.0 * DEG * es0, 10.0 * DEG, smoothstep(0, 0.7, k));

    headAng =
      lerp(ha0, -2 * DEG, smoothstep(0.1, 0.85, k)) +
      10 * DEG * Math.sin(Math.PI * clamp(k / 0.45, 0, 1));
    headDrop = lerp(hd0, 1.0, smoothstep(0, 0.7, k));
    headLat = lerp(-12.5 * hsw0, 1.5, smoothstep(0, 0.75, k));
    headRoll = lerp(-18.0 * hsw0, 4.0, smoothstep(0, 0.75, k));
    shLift = 0;

    armSpecs = [
      [
        lerp(a0_0, 48 * DEG, smoothstep(0, 0.7, k)),
        lerp(fl0_0, 38 * DEG, smoothstep(0, 0.7, k)),
        lerp(ef0_0, 16, smoothstep(0, 0.7, k)),
        lerp(hx0_0, 6, smoothstep(0, 0.7, k)),
      ],
      [
        lerp(a1_0, -44 * DEG, smoothstep(0, 0.7, k)),
        lerp(fl1_0, 46 * DEG, smoothstep(0, 0.7, k)),
        lerp(ef1_0, -16, smoothstep(0, 0.7, k)),
        lerp(hx1_0, -6, smoothstep(0, 0.7, k)),
      ],
    ];
  } else if (mode === 'STOP_RECOVER') {
    const k = clamp((t - T_STOP_END) / (T_RECOV_END - T_STOP_END), 0, 1);
    H = lerp(67.5, C.H_IDLE, smoothstep(0.05, 0.88, k)) + 1.2 * Math.sin(Math.PI * smoothstep(0.6, 1, k));
    hipLx = lerp(1.5, 0, smoothstep(0, 0.75, k));
    hipRoll = lerp(-3.5 * DEG, 0, smoothstep(0, 0.75, k));
    hipYaw = lerp(8.0 * DEG, 3.0 * DEG, smoothstep(0, 0.8, k));

    const stepK = smoothstep(0.06, 0.68, k);
    const stepArc = 14.5 * Math.sin(Math.PI * stepK);
    const f1Tilt = -16 * Math.sin(Math.PI * stepK);

    legsLocal = [
      [
        [lerp(16.5, 15.0, smoothstep(0, 0.7, k)), 0, lerp(-18, -5, smoothstep(0.15, 0.75, k))],
        'flat',
        0,
        0,
      ],
      [
        [lerp(-15.5, -15.0, stepK), stepArc, lerp(61, 6, stepK)],
        stepArc > 0.5 ? 'tilt' : 'flat',
        0,
        f1Tilt,
      ],
    ];

    const exhaleDip = 9.0 * DEG * Math.sin(Math.PI * smoothstep(0.12, 0.88, k));
    lean = lerp(-13 * DEG, 3 * DEG, smoothstep(0, 0.85, k)) + exhaleDip;
    torsoLat = lerp(2.0, 0, smoothstep(0, 0.7, k));
    shRoll = lerp(-4.0 * DEG, 0, smoothstep(0, 0.75, k));
    shYaw = lerp(10.0 * DEG, 3.0 * DEG, smoothstep(0, 0.8, k));

    headAng =
      lerp(-2 * DEG, 2 * DEG, smoothstep(0, 0.88, k)) +
      7.5 * DEG * Math.sin(Math.PI * smoothstep(0.18, 0.92, k));
    headDrop = lerp(1.0, 0, smoothstep(0, 0.8, k)) + 1.4 * Math.sin(Math.PI * smoothstep(0.18, 0.92, k));
    headLat = lerp(1.5, 0, smoothstep(0, 0.75, k));
    headRoll = lerp(4.0, 0, smoothstep(0, 0.75, k));
    shLift = 1.8 * Math.sin(Math.PI * smoothstep(0.35, 1, k));

    const pend = -9.0 * DEG * Math.sin(Math.PI * smoothstep(0.35, 0.98, k));
    armSpecs = [
      [
        lerp(48 * DEG, -4 * DEG, smoothstep(0, 0.82, k)) + pend,
        lerp(38 * DEG, 18 * DEG, smoothstep(0, 0.88, k)),
        lerp(16, 5.5, smoothstep(0, 0.88, k)),
        lerp(6, 1.5, smoothstep(0, 0.88, k)),
      ],
      [
        lerp(-44 * DEG, 4 * DEG, smoothstep(0, 0.82, k)) - pend * 0.6,
        lerp(46 * DEG, 18 * DEG, smoothstep(0, 0.88, k)),
        lerp(-16, -5.5, smoothstep(0, 0.88, k)),
        lerp(-6, -1.5, smoothstep(0, 0.88, k)),
      ],
    ];
  } else {
    // Ato 4: Idle vivo respirando (respiração pós-sprint acalmando até ritmo tranquilo contínuo!)
    const settle = clamp(idleElapsed / 1.8, 0, 1);
    const amp = lerp(1.0, 0.48, settle);
    // Frequência acalma suavemente de ~2.1 ciclos/s pós-sprint para respiração calma
    const breathUp = (0.5 - 0.5 * Math.cos(idleElapsed * 2.6)) * amp;

    H = C.H_IDLE + 0.9 * breathUp;
    hipLx = 0;
    hipRoll = 0;
    hipYaw = 3.0 * DEG;

    legsLocal = [
      [[15, 0, -5], 'flat', 0, 0],
      [[-15, 0, 6], 'flat', 0, 0],
    ];

    lean = (3.0 - 1.8 * breathUp) * DEG;
    torsoLat = 0;
    shRoll = 0;
    shYaw = 3.0 * DEG;

    headAng = (2.0 - 1.5 * breathUp) * DEG;
    headDrop = -0.8 * breathUp;
    headLat = 0;
    headRoll = 0;
    shLift = 2.4 * breathUp;

    armSpecs = [
      [(-4.0 - 2.5 * breathUp) * DEG, (18.0 + 3.0 * breathUp) * DEG, 5.5 + 1.0 * breathUp, 1.5],
      [(4.0 - 2.5 * breathUp) * DEG, (18.0 + 3.0 * breathUp) * DEG, -5.5 - 1.0 * breathUp, -1.5],
    ];
  }

  const hipC = l2w(hipLx, H, 0);
  const legs = (
    [
      [0, 1],
      [1, -1],
    ] as const
  ).map(([idx, side]) => {
    const [tgtL, footMode, uX, btilt] = legsLocal[idx];
    const hs = l2w(
      hipLx + side * C.HIP_W * Math.cos(hipRoll),
      H + side * C.HIP_W * Math.sin(hipRoll),
      side * C.HIP_W * Math.sin(hipYaw),
    );
    const r = ik3dWorld(hs, l2w(tgtL[0], tgtL[1], tgtL[2]), yaw, side * 0.2);
    return {
      hip: hs,
      knee: r.knee,
      ankle: r.ankle,
      toe: toe3dWorld(r.knee, r.ankle, yaw, side, footMode, uX, btilt),
    };
  });

  const neckL: Vec3 = [
    hipLx + torsoLat,
    H + Math.cos(lean) * C.TORSO + shLift * 0.6,
    Math.sin(lean) * C.TORSO,
  ];
  const shCL: Vec3 = [
    hipLx + torsoLat * 0.92,
    H + Math.cos(lean) * C.TORSO * 0.92 + shLift,
    Math.sin(lean) * C.TORSO * 0.92,
  ];
  const neck = l2w(neckL[0], neckL[1], neckL[2]);
  const head = l2w(
    neckL[0] + headLat,
    neckL[1] + Math.cos(headAng) * 20 - headDrop,
    neckL[2] + Math.sin(headAng) * 20,
  );

  const sprintRotW = mode === 'IDLE' ? 0 : 1 - smoothstep(T_STOP_START, T_RECOV_END, t);
  const headRot = headRoll * cy + (22 + 7 * iw0) * sprintRotW * sy;

  const arms = (
    [
      [0, 1],
      [1, -1],
    ] as const
  ).map(([idx, side]) => {
    const [a, fl, elF, hnX] = armSpecs[idx];
    const shL: Vec3 = [
      shCL[0] + side * C.SH_W * Math.cos(shRoll) * Math.cos(shYaw),
      shCL[1] + side * C.SH_W * Math.sin(shRoll),
      shCL[2] - side * C.SH_W * Math.sin(shYaw),
    ];
    const elL: Vec3 = [
      shL[0] + elF,
      shL[1] - Math.cos(a) * C.UA,
      shL[2] + Math.sin(a) * C.UA,
    ];
    const hnL: Vec3 = [
      elL[0] + hnX,
      elL[1] - Math.cos(a + fl) * C.FA,
      elL[2] + Math.sin(a + fl) * C.FA,
    ];
    return {
      sh: l2w(shL[0], shL[1], shL[2]),
      el: l2w(elL[0], elL[1], elL[2]),
      hand: l2w(hnL[0], hnL[1], hnL[2]),
    };
  });

  // Leves riscos de frenagem e partículas de terra durante a desaceleração suave
  const streaks: GroundStreak[] = [];
  const frags3d: ExtraZFrag[] = [];

  if (mode === 'STOP_DECEL' && t >= T_STOP_START + 0.02 && t <= T_STOP_END - 0.08) {
    const k = (t - T_STOP_START) / (T_STOP_END - T_STOP_START);
    const op = 0.45 * Math.sin(Math.PI * k);
    const zB = lerp(55, 64, smoothstep(0, 0.5, k));
    const a1 = proj(l2w(-16, 0, zB - 14));
    const b1 = proj(l2w(-18, 2, zB + 12));
    const a2 = proj(l2w(-12, 0, zB - 4));
    const b2 = proj(l2w(-10, 2, zB + 18));
    streaks.push(
      { x1: a1[0], y1: a1[1], x2: b1[0], y2: b1[1], opacity: op },
      { x1: a2[0], y1: a2[1], x2: b2[0], y2: b2[1], opacity: op },
    );
  }

  if (mode !== 'IDLE') {
    for (const [t0, x0, z0, vx, vyU, vz, sz, life, rotSpd] of STOP_FRAGS_3D) {
      const dt = t - t0;
      if (dt < 0 || dt > life) continue;
      const fx = x0 + vx * dt;
      const fy = Math.max(0, vyU * dt - 0.5 * 620 * dt * dt);
      const fz = z0 + vz * dt;
      frags3d.push({
        pt3d: l2w(fx, fy, fz),
        size: sz,
        opacity: 1 - smoothstep(life * 0.55, life, dt),
        rotationDeg: rotSpd * dt,
      });
    }
  }

  return projectSkeletonToPose(
    { hipC, H, neck, head, headRot, legs, arms },
    42,
    10.5,
    66,
    34,
    0.35,
    streaks,
    [],
    frags3d,
    handsOverride,
  );
}

// ==================== 4. CAMINHADA 360° UNIFICADA (FUSÃO WALK <-> IDLE / SPRINT) ====================

/**
 * Ciclo de caminhada 360° unificado no mesmo corpo 3D validado:
 * - Duplo suporte real (s = 0.56 -> sempre há pelo menos 1 pé no chão, zero voo);
 * - Quadril alto e ereto (H0 = 92.5), tronco suave (~8°) e braços cadenciados;
 * - Quando walkWeight cai de 1 -> 0 (soltar tecla andando), reduz a amplitude
 *   da passada e funde suavemente direto no Idle (H = 98, tronco 3°) sem corte seco!
 */
export function computeWalk360Pose(
  uRaw: number,
  yaw: number,
  bankDeg: number,
  turnDir: 1 | -1,
  walkWeightRaw: number,
  handsOverride?: DualHandPoseOverride,
): RenderableStickmanPose {
  const u0 = positiveMod(uRaw, 1);
  const u1 = positiveMod(u0 + 0.5, 1);
  const w = clamp(walkWeightRaw, 0, 1);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);

  // Parâmetros de caminhada natural (sem fase aérea, passo cadenciado e equilibrado)
  const sWalk = 0.56;
  const strideF = 34 * w;
  const strideB = 34 * w;
  const stepLift = 15.5 * w;

  // Quadril sobe suavemente no meio do apoio (movimento pendular invertido da caminhada)
  const hipBob = 3.2 * w * Math.cos(2 * TAU * (u0 - 0.25));
  const H = lerp(C.H_IDLE, 92.5, w) + hipBob;

  const bank = bankDeg * turnDir * DEG;
  const cb = Math.cos(bank);
  const sb = Math.sin(bank);
  const bodyToWorld = (lx: number, ly: number, lz: number): Vec3 => {
    const bx = lx * cb + ly * sb;
    const by = -lx * sb + ly * cb;
    return [bx * cy + lz * sy, by, -bx * sy + lz * cy];
  };

  const bw = Math.cos(TAU * (u0 - sWalk * 0.5));
  const hipLx = 3.8 * w * bw;
  const hipRoll = -4.2 * DEG * w * bw;
  const hipYaw = -6.5 * DEG * w * Math.cos(TAU * (u0 - 0.9)) + 3.0 * DEG * (1 - w);
  const hipC = bodyToWorld(hipLx, H, 0);

  const walkFootLocal = (uX: number, side: number): { pt: Vec3; mode: 'flat' | 'tilt'; tilt: number } => {
    const idleZ = side === 1 ? -5 : 6;
    const baseX = side * lerp(15.0, 15.8, w) + 1.5 * w * bw;

    if (w < 0.02) {
      return { pt: [baseX, 0, idleZ], mode: 'flat', tilt: 0 };
    }

    if (uX < sWalk) {
      // Pé apoiado deslizando para trás em velocidade constante (no-slip!)
      const p = uX / sWalk;
      const fz = lerp(idleZ, lerp(strideF, -strideB, p), w);
      return { pt: [baseX, 0, fz], mode: 'flat', tilt: 0 };
    }

    // Pé no ar avançando em arco baixo e limpo
    const p = (uX - sWalk) / (1 - sWalk);
    const fz = lerp(idleZ, lerp(-strideB, strideF, smoothstep(0, 1, p)), w);
    const fy = stepLift * Math.sin(Math.PI * p);
    const tilt = -12 * Math.sin(Math.PI * p) * w;
    return { pt: [baseX, fy, fz], mode: fy > 0.6 ? 'tilt' : 'flat', tilt };
  };

  const legs = (
    [
      [1, u0],
      [-1, u1],
    ] as const
  ).map(([side, uX]) => {
    const hs = bodyToWorld(
      hipLx + side * C.HIP_W * Math.cos(hipRoll),
      H + side * C.HIP_W * Math.sin(hipRoll),
      side * C.HIP_W * Math.sin(hipYaw),
    );
    const footSpec = walkFootLocal(uX, side);
    const footW =
      footSpec.pt[1] <= 0.05
        ? ([
            footSpec.pt[0] * cy + footSpec.pt[2] * sy,
            0,
            -footSpec.pt[0] * sy + footSpec.pt[2] * cy,
          ] as Vec3)
        : bodyToWorld(footSpec.pt[0], footSpec.pt[1], footSpec.pt[2]);
    const r = ik3dWorld(hs, [footW[0], Math.max(0, footW[1]), footW[2]], yaw, side * 0.2);
    return {
      hip: hs,
      knee: r.knee,
      ankle: r.ankle,
      toe: toe3dWorld(r.knee, r.ankle, yaw, side, footSpec.mode, uX, footSpec.tilt),
    };
  });

  const frontW = smoothstep(0.08, -0.78, cy);
  const leanDeg = lerp(3.0, 9.0 - 2.5 * frontW, w) + 1.0 * w * Math.cos(2 * TAU * (u0 - 0.25));
  const lean = leanDeg * DEG;

  const es = Math.cos(TAU * (u0 - 0.9));
  const torsoLat = -3.8 * w * es;
  const shRoll = 5.0 * DEG * w * es;
  const shYaw = 9.0 * DEG * w * es + 3.0 * DEG * (1 - w);

  const neckL: Vec3 = [hipLx + torsoLat, H + Math.cos(lean) * C.TORSO, Math.sin(lean) * C.TORSO];
  const shCL: Vec3 = [
    hipLx + torsoLat * 0.92,
    H + Math.cos(lean) * C.TORSO * 0.92,
    Math.sin(lean) * C.TORSO * 0.92,
  ];
  const neck = bodyToWorld(neckL[0], neckL[1], neckL[2]);

  const headSway = Math.cos(TAU * (u0 - 0.95));
  const headAng = lean + lerp(2.0, 3.5, w) * DEG;
  const head = bodyToWorld(
    neckL[0] - 3.5 * w * headSway,
    neckL[1] + Math.cos(headAng) * 20 - 0.5 * w,
    neckL[2] + Math.sin(headAng) * 20,
  );
  const headRot = -4.5 * w * headSway * cy;

  const arms = (
    [
      [1, u0],
      [-1, u1],
    ] as const
  ).map(([side, ph]) => {
    const shL: Vec3 = [
      shCL[0] + side * C.SH_W * Math.cos(shRoll) * Math.cos(shYaw),
      shCL[1] + side * C.SH_W * Math.sin(shRoll),
      shCL[2] - side * C.SH_W * Math.sin(shYaw),
    ];
    const c = Math.cos(TAU * (ph - 0.9));
    // Braços relaxados em pêndulo suave (contralateral às pernas)
    const a = (lerp(side === 1 ? -4 : 4, -8, w) - 24 * w * c) * DEG;
    const fl = lerp(18, 28 + 5 * c, w) * DEG;
    const elL: Vec3 = [
      shL[0] + side * lerp(5.5, 8.5, w),
      shL[1] - Math.cos(a) * C.UA,
      shL[2] + Math.sin(a) * C.UA,
    ];
    const hnL: Vec3 = [
      elL[0] + side * lerp(1.5, 2.5, w),
      elL[1] - Math.cos(a + fl) * C.FA,
      elL[2] + Math.sin(a + fl) * C.FA,
    ];
    return {
      sh: bodyToWorld(shL[0], shL[1], shL[2]),
      el: bodyToWorld(elL[0], elL[1], elL[2]),
      hand: bodyToWorld(hnL[0], hnL[1], hnL[2]),
    };
  });

  return projectSkeletonToPose(
    { hipC, H, neck, head, headRot, legs, arms },
    38,
    9.5,
    85,
    18,
    0.18,
    [],
    [],
    [],
    handsOverride,
  );
}

// ==================== 5. GUARDA PARADO E ATAQUE 3D (ATAQUE-GUARDA-MOUSE) ====================

export interface CombatGuardPoseParams {
  aimYaw: number;
  aimElev: number;
  shieldOn: boolean;
  swordOn: boolean;
  activeAmt: number;
  thrustAmt: number;
  breathTime: number;
  footStep: number;
}

const H_GUARD = 86.5;

const vAdd = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const vSub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vMul = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const vDot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vCross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const vLen = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const vNorm = (a: Vec3): Vec3 => {
  const l = vLen(a);
  return l > 1e-6 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 1, 0];
};
const vLerp = (a: Vec3, b: Vec3, t: number): Vec3 => [
  lerp(a[0], b[0], t),
  lerp(a[1], b[1], t),
  lerp(a[2], b[2], t),
];

function ik2Generic3D(
  root: Vec3,
  target: Vec3,
  l1: number,
  l2: number,
  poleHint: Vec3,
): { mid: Vec3; end: Vec3 } {
  const diff = vSub(target, root);
  const d = vLen(diff) || 1;
  const dc = clamp(d, Math.abs(l1 - l2) + 0.5, l1 + l2 - 0.05);
  const u = vMul(diff, 1 / d);
  const a = (l1 * l1 - l2 * l2 + dc * dc) / (2 * dc);
  const hg = Math.sqrt(Math.max(l1 * l1 - a * a, 0));

  let p = vSub(poleHint, vMul(u, vDot(poleHint, u)));
  const pl = vLen(p);
  if (pl < 1e-4) {
    p = vCross(u, [0, 1, 0]);
    p = vLen(p) < 1e-4 ? [1, 0, 0] : vNorm(p);
  } else {
    p = vMul(p, 1 / pl);
  }

  return {
    mid: vAdd(root, vAdd(vMul(u, a), vMul(p, hg))),
    end: vAdd(root, vMul(u, dc)),
  };
}

function toeGuardFlat(ankle: Vec3, yaw: number, side: number): Vec3 {
  const sy = Math.sin(yaw);
  const cy = Math.cos(yaw);
  const toeOut = side * 4.2 * Math.abs(cy);
  return [
    ankle[0] + C.FOOT * sy + toeOut * cy,
    Math.max(0, ankle[1]),
    ankle[2] + C.FOOT * cy - toeOut * sy,
  ];
}

/**
 * Port 100% fiel de Ataque-Guarda-Mouse/Guarda e Ataque.html:
 * - Base atlética ("pé esquerdo à frente +29, pé direito atrás -27, H = 86.5");
 * - Separação tática 3D quando Escudo + Espada estão ativos juntos;
 * - Espada 3D e Escudo Heater 3D ordenados em profundidade Z real!
 */
export function computeCombatGuardPose(
  params: CombatGuardPoseParams,
  handsOverride?: DualHandPoseOverride,
): RenderableStickmanPose {
  const {
    aimYaw,
    aimElev,
    shieldOn,
    swordOn,
    activeAmt,
    thrustAmt,
    breathTime,
    footStep,
  } = params;

  const breath = 0.5 - 0.5 * Math.cos(breathTime * 2.6);
  const bothOn = shieldOn && swordOn;

  let stanceOff = 0;
  let shTwist = 0;
  if (swordOn && !shieldOn) {
    stanceOff = (-14 - 12 * thrustAmt) * DEG * activeAmt;
    shTwist = (-10 - 18 * thrustAmt) * DEG * activeAmt;
  } else if (shieldOn && !swordOn) {
    stanceOff = (22 + 6 * thrustAmt) * DEG * activeAmt;
    shTwist = (16 + 8 * thrustAmt) * DEG * activeAmt;
  } else if (bothOn) {
    stanceOff = (14 - 10 * thrustAmt) * DEG * activeAmt;
    shTwist = (8 - 14 * thrustAmt) * DEG * activeAmt;
  }

  const bodyYaw = aimYaw + stanceOff;
  const sy = Math.sin(bodyYaw);
  const cy = Math.cos(bodyYaw);
  const asy = Math.sin(aimYaw);
  const acy = Math.cos(aimYaw);

  const aimF: Vec3 = [asy, 0, acy];
  const aimR: Vec3 = [acy, 0, -asy];
  const bodyR: Vec3 = [cy, 0, -sy];

  const crouchAmt = clamp(handsOverride?.crouchAmount ?? 0, 0, 1);
  const hitRecoil = clamp(handsOverride?.hitRecoil ?? 0, 0, 1);
  const blockRecoil = clamp(handsOverride?.blockRecoil ?? 0, 0, 1);
  const hitCurve = Math.sin(hitRecoil * Math.PI * 0.5);
  const blockCurve = Math.sin(blockRecoil * Math.PI * 0.5);
  const recoilDip = 10 * hitCurve + 9 * blockCurve;

  const H =
    lerp(C.H_IDLE, H_GUARD, activeAmt) -
    4.5 * thrustAmt -
    36 * crouchAmt -
    recoilDip +
    1.4 * breath;
  const lunge = 11.0 * thrustAmt * activeAmt - 12 * hitCurve - 5 * blockCurve;
  const hipC: Vec3 = [aimF[0] * lunge, Math.max(44, H), aimF[2] * lunge];

  const liftL = footStep ? Math.max(0, Math.sin(footStep * TAU)) * 5.0 : 0;
  const liftR = footStep ? Math.max(0, -Math.sin(footStep * TAU)) * 5.0 : 0;
  const aimPt = (lat: number, up: number, fwd: number): Vec3 => [
    aimR[0] * lat + aimF[0] * fwd,
    up,
    aimR[2] * lat + aimF[2] * fwd,
  ];

  const crouchStanceWide = 5 * crouchAmt;
  const footRTgt = aimPt(lerp(15, 18, activeAmt) + crouchStanceWide, liftR, lerp(-5, -27, activeAmt));
  const footLTgt = aimPt(lerp(-15, -17, activeAmt) - crouchStanceWide, liftL, lerp(6, 29, activeAmt));

  const hipR = vAdd(hipC, vMul(bodyR, C.HIP_W));
  const hipL = vAdd(hipC, vMul(bodyR, -C.HIP_W));

  const poleR = vNorm(vAdd(aimF, vMul(aimR, 0.32 + 0.14 * crouchAmt)));
  const poleL = vNorm(vAdd(aimF, vMul(aimR, -0.28 - 0.14 * crouchAmt)));

  const legR = ik2Generic3D(hipR, footRTgt, C.L1, C.L2, poleR);
  const legL = ik2Generic3D(hipL, footLTgt, C.L1, C.L2, poleL);

  const legs = [
    { hip: hipR, knee: legR.mid, ankle: legR.end, toe: toeGuardFlat(legR.end, aimYaw + 15 * DEG * activeAmt, 1) },
    { hip: hipL, knee: legL.mid, ankle: legL.end, toe: toeGuardFlat(legL.end, aimYaw - 6 * DEG * activeAmt, -1) },
  ];

  const frontW = smoothstep(0.08, -0.78, acy);
  const baseLean =
    lerp(3, 14 - 4 * frontW, activeAmt) +
    (9 - 3 * frontW) * thrustAmt +
    12 * crouchAmt -
    26 * hitCurve -
    12 * blockCurve -
    1.5 * breath;
  const leanRad = baseLean * DEG;

  const neck = vAdd(hipC, vAdd(vMul(aimF, Math.sin(leanRad) * C.TORSO), [0, Math.cos(leanRad) * C.TORSO, 0]));
  const shC = vAdd(
    hipC,
    vAdd(vMul(aimF, Math.sin(leanRad) * C.TORSO * 0.92), [0, Math.cos(leanRad) * C.TORSO * 0.92 + 1.6 * breath, 0]),
  );

  const shYaw = aimYaw + shTwist;
  const shRDir: Vec3 = [Math.cos(shYaw), 0, -Math.sin(shYaw)];
  const shR = vAdd(shC, vMul(shRDir, C.SH_W));
  const shL = vAdd(shC, vMul(shRDir, -C.SH_W));

  const headLean = baseLean * 0.65 * DEG;
  const head = vAdd(
    neck,
    vAdd(vMul(aimF, Math.sin(headLean) * 20), [0, Math.cos(headLean) * 20 - 1.0 * activeAmt + aimElev * 4, 0]),
  );

  const elevY = aimElev * 32;
  const idleR = vAdd(shR, vAdd(vMul(aimR, 6), vAdd(vMul(aimF, 5), [0, -56, 0])));
  const idleL = vAdd(shL, vAdd(vMul(aimR, -6), vAdd(vMul(aimF, 5), [0, -56, 0])));

  let tgtR: Vec3;
  if (swordOn) {
    const gR = bothOn
      ? vAdd(shC, vAdd(vMul(aimR, 26), vAdd(vMul(aimF, 36), [0, -14 + 2.0 * breath + elevY * 0.7, 0])))
      : vAdd(shC, vAdd(vMul(aimR, 22), vAdd(vMul(aimF, 40), [0, -16 + 2.0 * breath + elevY * 0.7, 0])));
    const tR = bothOn
      ? vAdd(shC, vAdd(vMul(aimR, 18), vAdd(vMul(aimF, 68), [0, -4 + elevY, 0])))
      : vAdd(shC, vAdd(vMul(aimR, 12), vAdd(vMul(aimF, 70), [0, -4 + elevY, 0])));
    tgtR = vLerp(idleR, vLerp(gR, tR, thrustAmt), activeAmt);
  } else {
    const lowR = vAdd(shC, vAdd(vMul(aimR, 28), vAdd(vMul(aimF, -12), [0, -44 + 1.5 * breath, 0])));
    tgtR = vLerp(idleR, lowR, activeAmt);
  }

  let tgtL: Vec3;
  if (shieldOn) {
    const gL = bothOn
      ? vAdd(shC, vAdd(vMul(aimR, -16), vAdd(vMul(aimF, 42), [0, -8 + 1.8 * breath + elevY * 0.65, 0])))
      : vAdd(shC, vAdd(vMul(aimR, -10), vAdd(vMul(aimF, 46), [0, -8 + 1.8 * breath + elevY * 0.75, 0])));
    const tL = bothOn
      ? vAdd(shC, vAdd(vMul(aimR, -20), vAdd(vMul(aimF, 50), [0, -4 + elevY * 0.75, 0])))
      : vAdd(shC, vAdd(vMul(aimR, -6), vAdd(vMul(aimF, 62), [0, -3 + elevY * 0.85, 0])));
    tgtL = vLerp(idleL, vLerp(gL, tL, thrustAmt), activeAmt);
  } else {
    const lowL = vAdd(shC, vAdd(vMul(aimR, -28), vAdd(vMul(aimF, -8), [0, -42 + 1.5 * breath, 0])));
    tgtL = vLerp(idleL, lowL, activeAmt);
  }

  const elPoleR = vNorm(vAdd(vMul(aimR, 0.55), vAdd(vMul(aimF, -0.35), [0, -0.75, 0])));
  const elPoleL = vNorm(vAdd(vMul(aimR, -0.6), vAdd(vMul(aimF, -0.25), [0, -0.75, 0])));

  const armR = ik2Generic3D(shR, tgtR, C.UA, C.FA, elPoleR);
  const armL = ik2Generic3D(shL, tgtL, C.UA, C.FA, elPoleL);

  const arms = [
    { sh: shR, el: armR.mid, hand: armR.end },
    { sh: shL, el: armL.mid, hand: armL.end },
  ];

  // Orientação 3D da Espada
  const swRest = vNorm(vAdd(vMul(aimF, 0.15), [0, -0.98, 0]));
  let swDir: Vec3;
  if (swordOn) {
    const swUp = lerp(0.55, 0.08, thrustAmt) + aimElev * 0.75;
    const swIn = lerp(-0.18, -0.05, thrustAmt);
    const swAim = vNorm(vAdd(aimF, vAdd([0, swUp, 0], vMul(aimR, swIn))));
    swDir = vNorm(vLerp(swRest, swAim, activeAmt));
  } else {
    swDir = vNorm(
      vLerp(swRest, vNorm(vAdd(vMul(aimF, -0.15), vAdd(vMul(aimR, 0.15), [0, -0.96, 0]))), activeAmt),
    );
  }

  // Orientação 3D do Escudo Heater
  const shRest = vNorm(vAdd(vMul(aimR, -0.85), vMul(aimF, 0.35)));
  let shNorm = shRest;
  if (shieldOn) {
    const shAim = vNorm(vAdd(aimF, vAdd(vMul(aimR, -0.22 * (1 - thrustAmt)), [0, aimElev * 0.35, 0])));
    shNorm = vNorm(vLerp(shRest, shAim, activeAmt));
  }

  // Projeção + Z-sort incluindo Espada 3D e Escudo Heater 3D
  const shP = proj([hipC[0], 0, hipC[2]]);
  const shadow: StickmanShadow = {
    cx: shP[0],
    cy: shP[1],
    rx: 38 * shP[2],
    ry: 10 * shP[2],
    opacity: 0.32,
  };

  type ZEntry = { depth: number; item: StickmanDrawItem };
  const zItems: ZEntry[] = [];

  const hipP = proj(hipC);
  const neckP = proj(neck);
  const headP = proj(head);
  const s0 = proj(shR);
  const s1 = proj(shL);
  const h0 = proj(hipR);
  const h1 = proj(hipL);

  zItems.push({
    depth: headP[3],
    item: {
      kind: 'head',
      cx: headP[0],
      cy: headP[1],
      rx: C.HX * headP[2],
      ry: C.HY * headP[2],
      rotationDeg: 0,
      lineWidth: Math.max(3.6, 5.2 * headP[2]),
    },
  });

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
        farFactor: 0.08,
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

  // arms[0] = Mão Direita, arms[1] = Mão Esquerda
  // Regra de ouro do combate:
  // - Escudo mantém a postura firme 3D da Base de Guarda (proteção direcional);
  // - Espada (ou mão não-escudo) quando controlada pelo mouse ganha LIBERDADE
  //   TOTAL 360° em todos os ângulos da tela (incluindo erguer acima da cabeça,
  //   cortes verticais, estocadas lineares em qualquer direção e giros livres!).
  for (let armIdx = 0; armIdx < arms.length; armIdx++) {
    const A = arms[armIdx];
    const side: HandSide = armIdx === 0 ? 'RIGHT' : 'LEFT';
    const controlledHand =
      handsOverride && (armIdx === 0 ? handsOverride.rightHand : handsOverride.leftHand);
    const isShield = controlledHand?.equippedItem === 'SHIELD';

    const ps = proj(A.sh);
    let pe: ProjPt = proj(A.el);
    let ph: ProjPt = proj(A.hand);
    let depthBoost = 0;

    // Ângulo base do item segundo a Base de Guarda 3D
    let itemAngle: number;
    if (isShield) {
      const dirRefP = proj(vAdd(A.hand, vMul(shNorm, 30)));
      itemAngle = Math.atan2(dirRefP[1] - ph[1], dirRefP[0] - ph[0]);
    } else {
      const tipRefP = proj(vAdd(A.hand, vMul(swDir, 45)));
      itemAngle = Math.atan2(tipRefP[1] - ph[1], tipRefP[0] - ph[0]);
    }

    // Liberdade total 360° de tela via IK 2D para Espada, esticada vazia e Guarda Alta/Socos sob clique!
    if (controlledHand) {
      const mouseBlend = !isShield ? controlledHand.controlBlend : 0;
      const reachBlend = controlledHand.reachBlend * (1 - controlledHand.controlBlend);
      const totalBlend = clamp(mouseBlend + reachBlend, 0, 1);

      if (totalBlend > 0.005) {
        const sc = ps[2];
        const mouseHandX = ps[0] + controlledHand.currentX * sc;
        const mouseHandY = ps[1] + controlledHand.currentY * sc;
        const reachHandX = controlledHand.reachTargetLocalX;
        const reachHandY = controlledHand.reachTargetLocalY;

        const overrideX = (mouseHandX * mouseBlend + reachHandX * reachBlend) / totalBlend;
        const overrideY = (mouseHandY * mouseBlend + reachHandY * reachBlend) / totalBlend;

        const drinkPull =
          controlledHand.equippedItem === 'POTION' ? controlledHand.drinkTilt * mouseBlend : 0;
        const drinkSide: 1 | -1 =
          controlledHand.currentX < -4 ? -1 : controlledHand.currentX > 4 ? 1 : armIdx === 0 ? 1 : -1;
        const mouthTargetX = headP[0] + drinkSide * 22 * headP[2];
        const mouthTargetY = headP[1] + 5 * headP[2];
        const finalOverrideX = lerp(overrideX, mouthTargetX, drinkPull * 0.85);
        const finalOverrideY = lerp(overrideY, mouthTargetY, drinkPull * 0.85);

        const blendedHand: Vec2 = [
          lerp(ph[0], finalOverrideX, totalBlend),
          lerp(ph[1], finalOverrideY, totalBlend),
        ];

        const extraReach =
          controlledHand.equippedItem === 'EMPTY' && mouseBlend > 0.05
            ? controlledHand.comboChargeTimer > 0
              ? 16 * mouseBlend
              : controlledHand.motionMode === 'PUNCH'
                ? 5 * mouseBlend
                : 0
            : 0;

        const bendSide: 1 | -1 = armIdx === 0 ? 1 : -1;
        const solved = solveArmIK2D(
          [ps[0], ps[1]],
          blendedHand,
          (C.UA + extraReach * 0.52) * sc,
          (C.FA + extraReach * 0.48) * sc,
          bendSide,
        );

        pe = [
          lerp(pe[0], solved.elbow[0], totalBlend),
          lerp(pe[1], solved.elbow[1], totalBlend),
          sc,
          ps[3] - 12 * totalBlend,
        ];
        ph = [solved.hand[0], solved.hand[1], sc, ps[3] - 24 * totalBlend];
        depthBoost = 28 * totalBlend;

        const naturalAngle = Math.atan2(ph[1] - pe[1], ph[0] - pe[0]);
        const targetAngle =
          mouseBlend > 0.01
            ? itemAngle + shortestAngleDelta(itemAngle, controlledHand.itemAngle) * mouseBlend
            : naturalAngle;
        itemAngle = itemAngle + shortestAngleDelta(itemAngle, targetAngle) * totalBlend;
      }
    }

    const d1 = (ps[3] + pe[3]) * 0.5 - depthBoost * 0.6;
    const d2 = (pe[3] + ph[3]) * 0.5 - depthBoost;
    zItems.push(
      {
        depth: d1,
        item: {
          kind: 'polyline',
          points: [
            [ps[0], ps[1]],
            [pe[0], pe[1]],
          ],
          lineWidth: Math.max(3.4, 5.3 * ((ps[2] + pe[2]) * 0.5)),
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
          lineWidth: Math.max(3.4, 5.3 * ((pe[2] + ph[2]) * 0.5)),
          farFactor: depthToFar(d2),
        },
      },
    );

    const itemKind: EquippedItemKind = controlledHand
      ? controlledHand.unloadingBowVisual
        ? 'BOW'
        : controlledHand.equippedItem
      : armIdx === 0
        ? 'SWORD'
        : 'SHIELD';

    if (itemKind !== 'EMPTY') {
      const handIsOn = armIdx === 0 ? swordOn : shieldOn;

      if (controlledHand && itemKind === 'SWORD' && controlledHand.controlBlend > 0.35) {
        const swordLen = 58 * ph[2];
        controlledHand.pushTrailTip(
          ph[0] + Math.cos(itemAngle) * swordLen,
          ph[1] + Math.sin(itemAngle) * swordLen,
        );
      }

      const drinkSideSign: 1 | -1 =
        (controlledHand?.currentX ?? 0) < -4
          ? -1
          : (controlledHand?.currentX ?? 0) > 4
            ? 1
            : armIdx === 0
              ? 1
              : -1;
      zItems.push({
        depth: ph[3] - depthBoost - 4,
        item: {
          kind: 'equippedItem',
          side,
          item: itemKind,
          potionColor: controlledHand?.equippedPotionColor,
          potionPalette: controlledHand?.equippedPotionPalette,
          potionFill: controlledHand?.potionFill,
          drinkTilt: controlledHand?.drinkTilt,
          drinkSideSign,
          waterFillProgress: controlledHand?.waterFillProgress,
          handX: ph[0],
          handY: ph[1],
          angle: itemAngle,
          scale: ph[2],
          motionMode:
            controlledHand?.motionMode ??
            (handIsOn ? (isShield ? 'GUARD_ACTIVE' : 'CONTROLLED') : 'RELAXED'),
          activeBlend: isShield
            ? handIsOn
              ? activeAmt
              : 0
            : controlledHand?.controlBlend ?? 0,
        },
      });
    } else if (controlledHand) {
      if (
        controlledHand.controlBlend > 0.3 &&
        (controlledHand.motionMode === 'PUNCH' ||
          controlledHand.motionMode === 'COMBO_PUNCH')
      ) {
        controlledHand.pushTrailTip(ph[0], ph[1]);
      }

      if (
        controlledHand.controlBlend > 0.2 ||
        controlledHand.comboReadyGlow > 0.05
      ) {
        zItems.push({
          depth: ph[3] - depthBoost - 4,
          item: {
            kind: 'fist',
            side,
            handX: ph[0],
            handY: ph[1],
            scale: ph[2],
            motionMode: controlledHand.motionMode,
            comboReadyGlow: controlledHand.comboReadyGlow,
          },
        });
      }
    }
  }

  for (const L of legs) {
    const ph = proj(L.hip);
    const pk = proj(L.knee);
    const pa = proj(L.ankle);
    const pt = proj(L.toe);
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
          lineWidth: Math.max(3.4, 5.4 * ((ph[2] + pk[2]) * 0.5)),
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
          lineWidth: Math.max(3.4, 5.4 * ((pk[2] + pa[2]) * 0.5)),
          farFactor: depthToFar(d2),
        },
      },
    );
  }

  if (handsOverride?.quiver) {
    pushQuiver3DItems(zItems, hipC, neck, handsOverride.quiver);
  }

  zItems.sort((a, b) => b.depth - a.depth);

  return {
    shadow,
    streaks: [],
    dust: [],
    items: zItems.map((entry) => entry.item),
  };
}

// ============================================================================
// PACK 1/13 + 2/13 — ARRANCADA EXPONENCIAL (Parado → Sprint 100%, 0.50s · u: 0.14 → 0.0)
// Conectada matematicamente (C¹ sem tranco) diretamente na nossa corrida validada!
// ============================================================================

const T_LAUNCH = 0.5;
const LAUNCH_U_START = 0.14;
const LAUNCH_DU_TOTAL = 1.0 - LAUNCH_U_START;
const LAUNCH_V_SEC = V / CYCLE;

const LAUNCH_P_CAD = (() => {
  const targetMean = LAUNCH_DU_TOTAL / (T_LAUNCH / CYCLE);
  let lo = 0.2;
  let hi = 3.0;
  for (let it = 0; it < 44; it++) {
    const mid = 0.5 * (lo + hi);
    let acc = 0;
    for (let i = 0; i < 1000; i++) {
      acc += smoothstep(0, 1, Math.pow((i + 0.5) / 1000, mid));
    }
    if (acc / 1000 > targetMean) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
})();

const launchCadenceNorm = (s: number): number =>
  s <= 0 ? 0 : s >= 1 ? 1 : smoothstep(0, 1, Math.pow(s, LAUNCH_P_CAD));
const launchStrideAmp = (s: number): number =>
  s <= 0 ? 0 : s >= 1 ? 1 : smoothstep(0, 1, Math.pow(s, 1.05));

/** Velocidade normalizada exponencial da arrancada (0..1), compartilhada com Player.ts */
export function computeSprintLaunchSpeedNorm(t: number): number {
  const s = clamp(t / T_LAUNCH, 0, 1);
  return launchCadenceNorm(s) * launchStrideAmp(s);
}

const LAUNCH_STEPS = 480;
const LAUNCH_U_TAB: number[] = [0];
const LAUNCH_GD_TAB: number[] = [0];
for (let i = 0; i < LAUNCH_STEPS; i++) {
  const smid = (i + 0.5) / LAUNCH_STEPS;
  const cad = launchCadenceNorm(smid);
  const spd = cad * launchStrideAmp(smid);
  LAUNCH_U_TAB.push(LAUNCH_U_TAB[i] + (cad / CYCLE) * (T_LAUNCH / LAUNCH_STEPS));
  LAUNCH_GD_TAB.push(LAUNCH_GD_TAB[i] + spd * LAUNCH_V_SEC * (T_LAUNCH / LAUNCH_STEPS));
}
const LAUNCH_U_SCALE = LAUNCH_DU_TOTAL / LAUNCH_U_TAB[LAUNCH_STEPS];
for (let i = 0; i <= LAUNCH_STEPS; i++) {
  LAUNCH_U_TAB[i] = LAUNCH_U_START + LAUNCH_U_TAB[i] * LAUNCH_U_SCALE;
}

function launchPhaseAt(t: number): number {
  if (t <= 0) return LAUNCH_U_START;
  if (t >= T_LAUNCH) return 0;
  const fidx = (t / T_LAUNCH) * LAUNCH_STEPS;
  const i = Math.min(LAUNCH_STEPS - 1, Math.floor(fidx));
  return lerp(LAUNCH_U_TAB[i], LAUNCH_U_TAB[i + 1], fidx - i);
}

function launchGroundDAt(t: number): number {
  if (t <= 0) return 0;
  if (t >= T_LAUNCH) return LAUNCH_GD_TAB[LAUNCH_STEPS];
  const fidx = (t / T_LAUNCH) * LAUNCH_STEPS;
  const i = Math.min(LAUNCH_STEPS - 1, Math.floor(fidx));
  return lerp(LAUNCH_GD_TAB[i], LAUNCH_GD_TAB[i + 1], fidx - i);
}

interface LaunchDustSpec {
  t0: number;
  life: number;
  x0: number;
  z0: number;
  vx: number;
  vy: number;
  vz: number;
  r: number;
}

// 2 jatos determinísticos de poeira/terra nos 2 impulsos explosivos da arrancada
const LAUNCH_DUST_SPEC: readonly LaunchDustSpec[] = (() => {
  const out: LaunchDustSpec[] = [];
  let seed = 4219;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const bursts = [
    { t0: 0.12, span: 0.14, footX: 16, footZ: -26, count: 10, power: 1.0 },
    { t0: 0.31, span: 0.13, footX: -16, footZ: -38, count: 12, power: 1.3 },
  ];
  for (const b of bursts) {
    for (let i = 0; i < b.count; i++) {
      out.push({
        t0: b.t0 + rnd() * b.span,
        life: 0.22 + rnd() * 0.22,
        x0: b.footX + (rnd() - 0.5) * 14,
        z0: b.footZ + (rnd() - 0.5) * 12,
        vx: (rnd() - 0.5) * 56 * b.power,
        vy: (60 + rnd() * 110) * b.power,
        vz: (-120 - rnd() * 150) * b.power,
        r: 2.0 + rnd() * 2.4,
      });
    }
  }
  return out;
})();

/**
 * Pose biomecânica 3D da Arrancada Exponencial (Parado → Sprint 100%) em 360°.
 * Entrega exatamente u = 0.0 ao final de 0.76s para conectar na nossa corrida validada!
 */
export function computeSprintLaunch360Pose(
  launchTime: number,
  yaw: number,
  handsOverride?: DualHandPoseOverride,
): RenderableStickmanPose {
  const t = clamp(launchTime, 0, T_LAUNCH);
  const s = clamp(t / T_LAUNCH, 0, 1);
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const frontW = smoothstep(0.08, -0.78, cy);
  const backW = smoothstep(-0.08, 0.85, cy);

  const L_SPRINT = 47.0 - 17.0 * frontW;
  const HD_SPRINT = 3.2 + 3.3 * backW - 2.7 * frontW;
  const HA_SPRINT = 11.0 + 3.0 * backW - 5.0 * frontW;
  const AC_SPRINT = -51.0 + 9.0 * frontW;

  const u0 = launchPhaseAt(t);
  const u1 = positiveMod(u0 + 0.5, 1);

  const coil = Math.sin(Math.PI * clamp(s / 0.34, 0, 1));
  const driveBoost = Math.sin(Math.PI * smoothstep(0.18, 0.96, s));
  const swayGain = smoothstep(0.08, 0.38, s) * (1 + 0.45 * driveBoost);

  const Hspr = hh(u0);
  const H = lerp(C.H_IDLE, Hspr, smoothstep(0, 0.58, s)) - 4.2 * coil;

  const bw = Math.cos(TAU * (u0 - C.s / 2));
  const es = Math.cos(TAU * (u0 - 0.9));
  const hipLx = 8.5 * bw * swayGain;
  const hipRoll = -9.5 * DEG * bw * swayGain;
  const hipYaw =
    lerp(3.0 * DEG, -12.0 * DEG * es, smoothstep(0.04, 0.52, s)) * (1 + 0.25 * driveBoost);

  const legK = smoothstep(0.06, 0.56, s);
  const legsLocal: Array<{ tgt: Vec3; mode: 'sprint' | 'tilt'; uX: number; tiltDeg: number }> = [
    [1, u0] as const,
    [-1, u1] as const,
  ].map(([side, uX]) => {
    const [fzS, dyS] = footSagittal(uX);
    const fyS = Math.max(0, Hspr - dyS);
    const sf = uX < C.s ? 0 : 6.5 * Math.sin((Math.PI * (uX - C.s)) / (1 - C.s));
    const fxS = side * (16.5 + sf) + 3.0 * bw;

    if (s >= 0.999) {
      return { tgt: [fxS, fyS, fzS], mode: 'sprint', uX, tiltDeg: 0 };
    }

    const idleZ = side === 1 ? -5 : 6;
    const coilZ = side === 1 ? -18 : -4;
    const baseZ = lerp(idleZ, coilZ, coil);
    const baseY = side === 1 ? 0 : 4.0 * smoothstep(0.08, 0.22, s);
    const baseX = side * 15;

    const fx = lerp(baseX, fxS, legK);
    const fy = lerp(baseY, fyS, smoothstep(0.08, 0.48, s));
    const fz = lerp(baseZ, fzS, legK);

    if (legK < 0.22) {
      return {
        tgt: [fx, fy, fz],
        mode: 'tilt',
        uX,
        tiltDeg: -16.0 * smoothstep(0.04, 0.2, s),
      };
    }
    return { tgt: [fx, fy, fz], mode: 'sprint', uX, tiltDeg: 0 };
  });

  const leanSpr = (L_SPRINT + 2.5 * Math.cos(2 * TAU * (u0 - C.s / 2))) * DEG;
  const overLean = (3.5 - 1.5 * frontW) * DEG * Math.sin(Math.PI * smoothstep(0.32, 1.0, s));
  const lean = lerp(3.0 * DEG, leanSpr, smoothstep(0, 0.48, s)) + overLean;

  const torsoLat = -11.0 * es * swayGain;
  const shRoll = 13.5 * DEG * es * swayGain;
  const shYaw =
    lerp(3.0 * DEG, 22.0 * DEG * es, smoothstep(0.05, 0.5, s)) * (1 + 0.3 * driveBoost);

  const iw = Math.cos(2 * TAU * (u0 - 0.16));
  const hsw = Math.cos(TAU * (u0 - 0.96));
  const haSpr = leanSpr + (HA_SPRINT + 8.5 * iw) * DEG;
  const hdSpr = HD_SPRINT + 3.8 * iw;
  const headAng = lerp(2.0 * DEG, haSpr, smoothstep(0.06, 0.65, s));
  const headDrop = lerp(0, hdSpr, smoothstep(0.12, 0.68, s));
  const headLat = -12.5 * hsw * swayGain;
  const headRoll = -18.0 * hsw * swayGain;

  const armK = smoothstep(0.03, 0.52, s);
  const armSpecs = [
    [1, u0] as const,
    [-1, u1] as const,
  ].map(([side, ph]) => {
    const c = Math.cos(TAU * (ph - 0.9));
    const aSpr = (AC_SPRINT - 67 * c) * DEG;
    const flSpr = (79 - 2 * c) * DEG;
    const efSpr = side * (14.0 + 7.5 * Math.abs(c));
    const hxSpr = side * (5.0 + 7.0 * c);

    const aIdle = (side === 1 ? -4 : 4) * DEG;
    const launchAntic = (side === 1 ? -14 : 14) * DEG * coil * (1 - armK);
    return {
      a: lerp(aIdle, aSpr, armK) + launchAntic,
      fl: lerp(18 * DEG, flSpr, smoothstep(0.02, 0.36, s)),
      ef: lerp(side * 5.5, efSpr, armK),
      hx: lerp(side * 1.5, hxSpr, armK),
    };
  });

  const hipC = rotateY([hipLx, H, 0], yaw);
  const legs = [0, 1].map((idx) => {
    const side = idx === 0 ? 1 : -1;
    const spec = legsLocal[idx];
    const hs = rotateY(
      [
        hipLx + side * C.HIP_W * Math.cos(hipRoll),
        H + side * C.HIP_W * Math.sin(hipRoll),
        side * C.HIP_W * Math.sin(hipYaw),
      ],
      yaw,
    );
    const r = ik3dWorld(hs, rotateY(spec.tgt, yaw), yaw, side * 0.2);
    return {
      hip: hs,
      knee: r.knee,
      ankle: r.ankle,
      toe: toe3dWorld(r.knee, r.ankle, yaw, side, spec.mode, spec.uX, spec.tiltDeg),
    };
  });

  const neckL: Vec3 = [hipLx + torsoLat, H + Math.cos(lean) * C.TORSO, Math.sin(lean) * C.TORSO];
  const shCL: Vec3 = [
    hipLx + torsoLat * 0.92,
    H + Math.cos(lean) * C.TORSO * 0.92,
    Math.sin(lean) * C.TORSO * 0.92,
  ];
  const neck = rotateY(neckL, yaw);
  const head = rotateY(
    [
      neckL[0] + headLat,
      neckL[1] + Math.cos(headAng) * 20 - headDrop,
      neckL[2] + Math.sin(headAng) * 20,
    ],
    yaw,
  );
  const headRot = headRoll * cy + (22 + 7 * iw) * smoothstep(0.15, 0.7, s) * sy;

  const arms = [0, 1].map((idx) => {
    const side = idx === 0 ? 1 : -1;
    const sp = armSpecs[idx];
    const shL: Vec3 = [
      shCL[0] + side * C.SH_W * Math.cos(shRoll),
      shCL[1] + side * C.SH_W * Math.sin(shRoll),
      shCL[2] + side * C.SH_W * Math.sin(shYaw),
    ];
    const elL: Vec3 = [
      shL[0] + sp.ef,
      shL[1] - Math.cos(sp.a) * C.UA,
      shL[2] + Math.sin(sp.a) * C.UA,
    ];
    const haL: Vec3 = [
      elL[0] + sp.hx,
      elL[1] - Math.cos(sp.a + sp.fl) * C.FA,
      elL[2] + Math.sin(sp.a + sp.fl) * C.FA,
    ];
    return { sh: rotateY(shL, yaw), el: rotateY(elL, yaw), hand: rotateY(haL, yaw) };
  });

  // Poeira/terra lançada para trás nos 2 impulsos explosivos da arrancada
  const dust: DustPuff[] = [];
  const gdNow = launchGroundDAt(t);
  for (let i = 0; i < LAUNCH_DUST_SPEC.length; i++) {
    const d = LAUNCH_DUST_SPEC[i];
    const age = t - d.t0;
    if (age < 0 || age > d.life) continue;
    const k = age / d.life;
    const gdShift = gdNow - launchGroundDAt(d.t0);
    const lx = d.x0 + d.vx * age;
    const ly = Math.max(1.5, d.vy * age - 390 * age * age);
    const lz = d.z0 + d.vz * age - gdShift * 0.55;
    const pr = proj(rotateY([lx, ly, lz], yaw));
    dust.push({
      x: pr[0],
      y: pr[1],
      radius: d.r * pr[2] * (1 - 0.35 * k),
      opacity: (1 - k * k) * 0.72,
    });
  }

  const sk: Skeleton3D = { hipC, neck, head, headRot, H, legs, arms };
  return projectSkeletonToPose(
    sk,
    34,
    8.5,
    66,
    36,
    0.26,
    [],
    dust,
    [],
    handsOverride,
  );
}
