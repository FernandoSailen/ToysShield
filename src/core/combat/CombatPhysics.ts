/**
 * ============================================================================
 * ARQUIVO: src/core/combat/CombatPhysics.ts
 * CAMADA: core/combat (Simulação Pura — Física de Espadas, Escudo e Impactos)
 * RESPONSABILIDADE: Calcular colisões geométricas exatas no espaço do mundo
 *                   entre dois combatentes:
 *                   1. Espada × Espada (SWORD_CLASH): rebote físico das mãos,
 *                      custo maior de stamina e disparo de faíscas + tremor;
 *                   2. Espada × Escudo (SHIELD_BLOCK): defesa portátil com
 *                      muito menos custo de stamina do que defender na espada;
 *                   3. Espada × Corpo (BODY_HIT): dano proporcional à precisão
 *                      do golpe (Estocada Linear / Corte / Giro) + knockback.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/combat/StaminaSystem.ts,
 *               src/core/entities/Hand.ts,
 *               src/core/entities/Player.ts,
 *               src/core/math/MathUtils.ts,
 *               src/core/math/Vector2.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import type { Hand, HandSide } from '../entities/Hand.ts';
import { LOCOMOTION_CONSTANTS } from '../entities/Player.ts';
import { clamp } from '../math/MathUtils.ts';
import type { Vector2 } from '../math/Vector2.ts';
import type { StaminaSystem } from './StaminaSystem.ts';

export type CombatEventKind = 'SWORD_CLASH' | 'SHIELD_BLOCK' | 'BODY_HIT' | 'PUNCH_HIT';

/**
 * Evento puro emitido pela simulação para a camada presentation/ (faíscas,
 * screen shake e SFX) sem que core/ conheça nada de Canvas ou Áudio.
 */
export interface CombatEvent {
  readonly kind: CombatEventKind;
  /** Coordenada exata no mundo 2D onde ocorreu o contato */
  readonly worldX: number;
  readonly worldY: number;
  /** Intensidade normalizada do choque (0.25 .. 1.0) */
  readonly intensity: number;
  /** Direção unitária do impacto (para orientar faíscas/knockback) */
  readonly dirX: number;
  readonly dirY: number;
}

export interface CombatantActor {
  readonly id: string;
  position: Vector2;
  velocity: Vector2;
  /** Postura vertical atual: 0 = em pé (alto), 1 = agachado (baixo) — Etapa 6.4 */
  crouchAmount: number;
  leftHand: Hand;
  rightHand: Hand;
  stamina: StaminaSystem;
  /** Vida/integridade atual (0..maxHealth) */
  health: number;
  maxHealth: number;
  /** Cooldown interno para não registrar o mesmo choque 60x por segundo */
  hitCooldown: number;
  /** Multiplicador de força física do golpe (1.0 padrão; elevado por Poções Laranja/Vermelha) */
  attackForceMultiplier?: number;
  /** Multiplicador de dano causado (1.0 padrão; elevado por Poções Laranja/Vermelha) */
  damageMultiplier?: number;
  /** Multiplicador de dano sofrido (1.0 padrão; reduzido para 0.75 pela Poção Verde!) */
  incomingDamageMultiplier?: number;
  /** True quando a trajetória da espada NÃO pode ser interrompida em choques (Poção Vermelha) */
  unstoppableTrajectory?: boolean;
  /**
   * True quando `leftHand/rightHand` do ator estão em screen-space (caso do Player com câmera orbital).
   * NPCs calculam mãos direto em world-space (`false`/undefined).
   */
  handsInScreenSpace?: boolean;
  /** Callback de reação visual/física ao tomar golpe no corpo */
  onDamaged?: (damage: number, knockX: number, knockY: number) => void;
  /** Callback de reação corporal ao bloquear golpe no escudo (recuo + absorção nos joelhos!) */
  onBlocked?: (knockX: number, knockY: number, intensity: number) => void;
  /** Callback quando um choque forte sem fôlego faz o personagem soltar a arma/escudo */
  onExhaustedDisarm?: (side: HandSide) => void;
}

interface WorldSegment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

const SCALE = LOCOMOTION_CONSTANTS.RENDER_SCALE;
/** Altura aproximada do ombro em pé acima do ponto do chão em unidades de mundo */
const SHOULDER_WORLD_OFFSET_Y = -44;
/** Rebaixamento real do ombro ao agachar totalmente (42 * 0.36 ≈ 15.5 px no mundo) */
const CROUCH_SHOULDER_DROP_WORLD = 16;
/** Comprimento da lâmina da espada no espaço do mundo (58 * 0.36 ≈ 21 px) */
const SWORD_WORLD_LEN = 58 * SCALE;
/** Meia-largura protetora do escudo portátil no espaço do mundo (ampliado p/ proporção fiel ao inventário) */
const SHIELD_WORLD_HALF = 34 * SCALE;

function getShoulderWorldY(actor: CombatantActor): number {
  return (
    actor.position.y +
    SHOULDER_WORLD_OFFSET_Y +
    actor.crouchAmount * CROUCH_SHOULDER_DROP_WORLD
  );
}

/**
 * ============================================================================
 * Scratch structs reutilizados (ZERO alocação/GC por frame em CombatPhysics!)
 * ============================================================================
 */
interface SegmentClosestResult {
  dist: number;
  cx: number;
  cy: number;
}

const SCRATCH_HAND_POS = { x: 0, y: 0 };
const SCRATCH_SEG_A: WorldSegment = { ax: 0, ay: 0, bx: 0, by: 0 };
const SCRATCH_SEG_B: WorldSegment = { ax: 0, ay: 0, bx: 0, by: 0 };
const SCRATCH_SEG_ATTACK: WorldSegment = { ax: 0, ay: 0, bx: 0, by: 0 };
const SCRATCH_SEG_SHIELD: WorldSegment = { ax: 0, ay: 0, bx: 0, by: 0 };
const SCRATCH_SEG_BODY: WorldSegment = { ax: 0, ay: 0, bx: 0, by: 0 };
const SCRATCH_CLOSEST: SegmentClosestResult = { dist: 0, cx: 0, cy: 0 };
const SCRATCH_PT_SAMPLE = { d2: 0, qx: 0, qy: 0 };
const SCRATCH_DIR_A = { x: 0, y: 0 };
const SCRATCH_DIR_B = { x: 0, y: 0 };

function samplePointToSegmentInto(
  px: number,
  py: number,
  s: WorldSegment,
): void {
  const abx = s.bx - s.ax;
  const aby = s.by - s.ay;
  const len2 = abx * abx + aby * aby;
  const t = len2 > 1e-6 ? clamp(((px - s.ax) * abx + (py - s.ay) * aby) / len2, 0, 1) : 0;
  const qx = s.ax + abx * t;
  const qy = s.ay + aby * t;
  const dx = px - qx;
  const dy = py - qy;
  SCRATCH_PT_SAMPLE.d2 = dx * dx + dy * dy;
  SCRATCH_PT_SAMPLE.qx = qx;
  SCRATCH_PT_SAMPLE.qy = qy;
}

/**
 * Calcula a menor distância e o ponto de contato entre dois segmentos 2D (AB e CD)
 * escrevendo diretamente em SCRATCH_CLOSEST (zero alocação de memória!).
 */
function closestPointsBetweenSegmentsInto(
  seg1: WorldSegment,
  seg2: WorldSegment,
  out: SegmentClosestResult,
): SegmentClosestResult {
  // Verifica primeiro interseção exata de segmentos
  const rX = seg1.bx - seg1.ax;
  const rY = seg1.by - seg1.ay;
  const sX = seg2.bx - seg2.ax;
  const sY = seg2.by - seg2.ay;
  const denom = rX * sY - rY * sX;
  if (Math.abs(denom) > 1e-6) {
    const qpX = seg2.ax - seg1.ax;
    const qpY = seg2.ay - seg1.ay;
    const t = (qpX * sY - qpY * sX) / denom;
    const u = (qpX * rY - qpY * rX) / denom;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
      out.dist = 0;
      out.cx = seg1.ax + rX * t;
      out.cy = seg1.ay + rY * t;
      return out;
    }
  }

  // Sem cruzamento direto: testa os 4 pares extremidade->segmento sem alocar arrays
  let bestD2 = Infinity;
  let bestCx = seg1.ax;
  let bestCy = seg1.ay;

  samplePointToSegmentInto(seg1.ax, seg1.ay, seg2);
  if (SCRATCH_PT_SAMPLE.d2 < bestD2) {
    bestD2 = SCRATCH_PT_SAMPLE.d2;
    bestCx = (seg1.ax + SCRATCH_PT_SAMPLE.qx) * 0.5;
    bestCy = (seg1.ay + SCRATCH_PT_SAMPLE.qy) * 0.5;
  }

  samplePointToSegmentInto(seg1.bx, seg1.by, seg2);
  if (SCRATCH_PT_SAMPLE.d2 < bestD2) {
    bestD2 = SCRATCH_PT_SAMPLE.d2;
    bestCx = (seg1.bx + SCRATCH_PT_SAMPLE.qx) * 0.5;
    bestCy = (seg1.by + SCRATCH_PT_SAMPLE.qy) * 0.5;
  }

  samplePointToSegmentInto(seg2.ax, seg2.ay, seg1);
  if (SCRATCH_PT_SAMPLE.d2 < bestD2) {
    bestD2 = SCRATCH_PT_SAMPLE.d2;
    bestCx = (seg2.ax + SCRATCH_PT_SAMPLE.qx) * 0.5;
    bestCy = (seg2.ay + SCRATCH_PT_SAMPLE.qy) * 0.5;
  }

  samplePointToSegmentInto(seg2.bx, seg2.by, seg1);
  if (SCRATCH_PT_SAMPLE.d2 < bestD2) {
    bestD2 = SCRATCH_PT_SAMPLE.d2;
    bestCx = (seg2.bx + SCRATCH_PT_SAMPLE.qx) * 0.5;
    bestCy = (seg2.by + SCRATCH_PT_SAMPLE.qy) * 0.5;
  }

  out.dist = Math.sqrt(bestD2);
  out.cx = bestCx;
  out.cy = bestCy;
  return out;
}

/**
 * Calcula a posição mundial aproximada da mão de um combatente em SCRATCH_HAND_POS.
 */
function writeHandWorldPos(actor: CombatantActor, hand: Hand): void {
  const shoulderOffX = hand.side === 'RIGHT' ? 7 : -7;
  SCRATCH_HAND_POS.x = actor.position.x + shoulderOffX + hand.currentX * SCALE;
  SCRATCH_HAND_POS.y = getShoulderWorldY(actor) + hand.currentY * SCALE;
}

/**
 * Segmento mundial da Espada (punho -> ponta) caso a mão esteja segurando SWORD.
 */
function writeSwordWorldSegment(
  actor: CombatantActor,
  hand: Hand,
  out: WorldSegment,
): boolean {
  if (
    (hand.equippedItem !== 'SWORD' && hand.equippedItem !== 'AXE') ||
    hand.controlBlend < 0.2
  ) {
    return false;
  }
  const bladeLen = hand.equippedItem === 'AXE' ? 74 * SCALE : SWORD_WORLD_LEN;
  writeHandWorldPos(actor, hand);
  out.ax = SCRATCH_HAND_POS.x;
  out.ay = SCRATCH_HAND_POS.y;
  out.bx = SCRATCH_HAND_POS.x + Math.cos(hand.itemAngle) * bladeLen;
  out.by = SCRATCH_HAND_POS.y + Math.sin(hand.itemAngle) * bladeLen;
  return true;
}

/**
 * Segmento mundial da face frontal do Escudo portátil caso a mão segure SHIELD.
 */
function writeShieldWorldSegment(
  actor: CombatantActor,
  hand: Hand,
  out: WorldSegment,
): boolean {
  if (hand.equippedItem !== 'SHIELD' || hand.controlBlend < 0.2) {
    return false;
  }
  writeHandWorldPos(actor, hand);
  const nx = Math.cos(hand.itemAngle);
  const ny = Math.sin(hand.itemAngle);
  // Face do escudo fica um pouco à frente da mão e perpendicular ao braço
  const cx = SCRATCH_HAND_POS.x + nx * 4.5;
  const cy = SCRATCH_HAND_POS.y + ny * 4.5;
  const px = -ny;
  const py = nx;
  out.ax = cx - px * SHIELD_WORLD_HALF;
  out.ay = cy - py * SHIELD_WORLD_HALF;
  out.bx = cx + px * SHIELD_WORLD_HALF;
  out.by = cy + py * SHIELD_WORLD_HALF;
  return true;
}

/**
 * Segmento mundial de ataque do punho desarmado (antebraço -> punho estendido)
 * para socos agressivos e COMBO_PUNCH (Etapa 6.3).
 */
function writePunchWorldSegment(
  actor: CombatantActor,
  hand: Hand,
  out: WorldSegment,
): boolean {
  if (hand.equippedItem !== 'EMPTY' || hand.controlBlend < 0.25) {
    return false;
  }
  const shoulderOffX = hand.side === 'RIGHT' ? 7 : -7;
  const shX = actor.position.x + shoulderOffX;
  const shY = getShoulderWorldY(actor);
  const reachBonus = hand.comboChargeTimer > 0 ? 7.5 : 2.5;
  const hx = shX + hand.currentX * SCALE;
  const hy = shY + hand.currentY * SCALE;
  const dx = hx - shX;
  const dy = hy - shY;
  const len = Math.hypot(dx, dy) || 1;
  out.ax = shX + dx * 0.45;
  out.ay = shY + dy * 0.45;
  out.bx = hx + (dx / len) * reachBonus;
  out.by = hy + (dy / len) * reachBonus;
  return true;
}

function isHandAttacking(hand: Hand): boolean {
  // Se a mão acabou de ser rebatida/projetada por um golpe mais forte, precisa se recompor antes de acertar!
  if (hand.deflectYieldTimer > 0.06) {
    return false;
  }
  if (hand.equippedItem === 'AXE') {
    // Machado de 2 Mãos: apenas a mão direita (principal) registra o ataque (evita duplo hit no mesmo frame!)
    if (hand.side !== 'RIGHT' || !hand.isActive) return false;
    return (
      hand.axeFullStrikeReady ||
      hand.axeSwingArcRad >= 2.2 ||
      (hand.motionMode === 'SWING' && hand.smoothedSpeed > 125)
    );
  }
  if (hand.equippedItem === 'SWORD') {
    if (!hand.isActive) return false;
    const extendedReach = Math.hypot(hand.currentX, hand.currentY);
    return (
      hand.motionMode === 'THRUST' ||
      hand.motionMode === 'SWING' ||
      hand.motionMode === 'FRENETIC' ||
      hand.smoothedSpeed > 130 ||
      // Lâmina estendida à frente em estocada ativa (evita atravessar o corpo sem dar dano!)
      (extendedReach > 46 && hand.smoothedSpeed > 42)
    );
  }
  if (hand.equippedItem === 'EMPTY') {
    return (
      hand.isActive &&
      (hand.motionMode === 'PUNCH' || hand.motionMode === 'COMBO_PUNCH')
    );
  }
  return false;
}

/**
 * Etapa 6.5 — Calcula a força física efetiva de um golpe ou defesa no momento do choque.
 * O golpe com maior força domina o impacto e projeta o mais fraco no sentido da força maior!
 */
function computeStrikeForce(actor: CombatantActor, hand: Hand): number {
  const power = actor.stamina.getPowerFactor();
  const buff = actor.attackForceMultiplier ?? 1.0;

  if (hand.equippedItem === 'SHIELD') {
    const isBraced = hand.isActive && hand.motionMode === 'GUARD_ACTIVE';
    const baseStability = isBraced ? 300 : 130;
    return (baseStability + hand.smoothedSpeed * 0.45) * power * buff;
  }

  if (hand.equippedItem === 'EMPTY') {
    const basePunch = hand.motionMode === 'COMBO_PUNCH' ? 235 : 95;
    return (basePunch + hand.smoothedSpeed * 0.25) * power * buff;
  }

  if (hand.equippedItem === 'AXE') {
    const baseAxe = hand.axeFullStrikeReady ? 195 : 140;
    return (
      (hand.smoothedSpeed * 0.72 + Math.abs(hand.angularSpeed) * 30 + baseAxe) *
      power *
      buff
    );
  }

  // Espada: Estocada Linear concentrada > Corte amplo > Giro frenético > Parada
  const modeBonus =
    hand.motionMode === 'THRUST'
      ? 150
      : hand.motionMode === 'SWING'
        ? 122
        : hand.motionMode === 'FRENETIC'
          ? 98
          : 35;

  return (
    (hand.smoothedSpeed * 0.65 + Math.abs(hand.angularSpeed) * 26 + modeBonus) *
    power *
    buff
  );
}

/**
 * Escreve em `out` a direção unitária real em que o golpe está viajando
 * (zero alocação por frame!).
 */
function writeStrikeDirectionInto(
  source: CombatantActor,
  target: CombatantActor,
  hand: Hand,
  out: { x: number; y: number },
): void {
  const spd = Math.hypot(hand.vx, hand.vy);
  if (spd > 45) {
    out.x = hand.vx / spd;
    out.y = hand.vy / spd;
    return;
  }
  const dx = target.position.x - source.position.x;
  const dy = target.position.y - source.position.y;
  const len = Math.hypot(dx, dy) || 1;
  out.x = dx / len;
  out.y = dy / len;
}

export class CombatPhysics {
  /** Cooldown global curto entre choques de lâmina para evitar spam no mesmo frame */
  private clashCooldown = 0;
  /** Lista reutilizada de eventos do frame (zero alocação em stepDuel!) */
  private readonly eventsScratch: CombatEvent[] = [];

  /**
   * Resolve todas as interações de combate entre dois combatentes A e B e
   * retorna a lista de CombatEvents ocorridos neste frame.
   */
  public stepDuel(
    dt: number,
    actorA: CombatantActor,
    actorB: CombatantActor,
    cameraYaw = 0,
  ): CombatEvent[] {
    const rotateA = cameraYaw !== 0 && Boolean(actorA.handsInScreenSpace);
    const rotateB = cameraYaw !== 0 && Boolean(actorB.handsInScreenSpace);
    const cosCam = rotateA || rotateB ? Math.cos(cameraYaw) : 1;
    const sinCam = rotateA || rotateB ? Math.sin(cameraYaw) : 0;

    if (rotateA) {
      actorA.leftHand.rotateSpace(cosCam, sinCam, cameraYaw);
      actorA.rightHand.rotateSpace(cosCam, sinCam, cameraYaw);
    }
    if (rotateB) {
      actorB.leftHand.rotateSpace(cosCam, sinCam, cameraYaw);
      actorB.rightHand.rotateSpace(cosCam, sinCam, cameraYaw);
    }

    try {
      return this.stepDuelWorldSpace(dt, actorA, actorB);
    } finally {
      if (rotateA) {
        actorA.leftHand.rotateSpace(cosCam, -sinCam, -cameraYaw);
        actorA.rightHand.rotateSpace(cosCam, -sinCam, -cameraYaw);
      }
      if (rotateB) {
        actorB.leftHand.rotateSpace(cosCam, -sinCam, -cameraYaw);
        actorB.rightHand.rotateSpace(cosCam, -sinCam, -cameraYaw);
      }
    }
  }

  private stepDuelWorldSpace(
    dt: number,
    actorA: CombatantActor,
    actorB: CombatantActor,
  ): CombatEvent[] {
    const events = this.eventsScratch;
    events.length = 0;

    this.clashCooldown = Math.max(0, this.clashCooldown - dt);
    actorA.hitCooldown = Math.max(0, actorA.hitCooldown - dt);
    actorB.hitCooldown = Math.max(0, actorB.hitCooldown - dt);

    // ------------------------------------------------------------------------
    // PRIORIDADE 1: CHOQUE DE ESPADA × ESPADA (SWORD_CLASH)
    // Se ambos girarem/atacarem, as lâminas rebatem, consomem stamina extra e
    // disparam faíscas de fogo + tremor de tela!
    // ------------------------------------------------------------------------
    if (this.clashCooldown <= 0) {
      for (let i = 0; i < 2; i++) {
        const hA = i === 0 ? actorA.leftHand : actorA.rightHand;
        if (!writeSwordWorldSegment(actorA, hA, SCRATCH_SEG_A)) continue;

        for (let j = 0; j < 2; j++) {
          const hB = j === 0 ? actorB.leftHand : actorB.rightHand;
          if (!writeSwordWorldSegment(actorB, hB, SCRATCH_SEG_B)) continue;

          closestPointsBetweenSegmentsInto(SCRATCH_SEG_A, SCRATCH_SEG_B, SCRATCH_CLOSEST);
          if (SCRATCH_CLOSEST.dist > 6.5) continue;

          const combinedSpeed = hA.smoothedSpeed + hB.smoothedSpeed;
          if (combinedSpeed < 130 && !isHandAttacking(hA) && !isHandAttacking(hB)) {
            continue;
          }

          const intensity = clamp(combinedSpeed / 780, 0.35, 1.0);
          const dx = actorB.position.x - actorA.position.x;
          const dy = actorB.position.y - actorA.position.y;
          const len = Math.hypot(dx, dy) || 1;
          const nx = dx / len;
          const ny = dy / len;

          // Etapa 6.5 — Domínio de Impacto: compara a força dos dois golpes!
          // O golpe mais fraco é projetado e rebatido na direção do golpe mais forte!
          const forceA = computeStrikeForce(actorA, hA);
          const forceB = computeStrikeForce(actorB, hB);
          writeStrikeDirectionInto(actorA, actorB, hA, SCRATCH_DIR_A);
          writeStrikeDirectionInto(actorB, actorA, hB, SCRATCH_DIR_B);
          const ratio = forceA / Math.max(1, forceB);

          const aUnstoppable = Boolean(actorA.unstoppableTrajectory);
          const bUnstoppable = Boolean(actorB.unstoppableTrajectory);
          const aDominates = (aUnstoppable && !bUnstoppable) || ratio > 1.18;
          const bDominates = (bUnstoppable && !aUnstoppable) || ratio < 1 / 1.18;

          if (aDominates) {
            // Golpe de A é mais forte -> B é projetado no sentido do golpe de A!
            hB.applyDeflection(SCRATCH_DIR_A.x, SCRATCH_DIR_A.y, 440 + 260 * intensity, 0.27, 20);
            if (!aUnstoppable) {
              hA.applyDeflection(SCRATCH_DIR_B.x, SCRATCH_DIR_B.y, 95, 0.07, 0);
            }
            actorA.velocity.x -= nx * (22 * intensity);
            actorA.velocity.y -= ny * (22 * intensity);
            actorB.velocity.x += nx * (95 * intensity);
            actorB.velocity.y += ny * (95 * intensity);
          } else if (bDominates) {
            // Golpe de B é mais forte -> A é projetado no sentido do golpe de B!
            hA.applyDeflection(SCRATCH_DIR_B.x, SCRATCH_DIR_B.y, 440 + 260 * intensity, 0.27, 20);
            if (!bUnstoppable) {
              hB.applyDeflection(SCRATCH_DIR_A.x, SCRATCH_DIR_A.y, 95, 0.07, 0);
            }
            actorA.velocity.x -= nx * (95 * intensity);
            actorA.velocity.y -= ny * (95 * intensity);
            actorB.velocity.x += nx * (22 * intensity);
            actorB.velocity.y += ny * (22 * intensity);
          } else {
            // Forças equivalentes -> choque equilibrado, cada espada reboteia no sentido do golpe rival!
            if (!aUnstoppable) {
              hA.applyDeflection(SCRATCH_DIR_B.x, SCRATCH_DIR_B.y, 310 + 180 * intensity, 0.19, 12);
            }
            if (!bUnstoppable) {
              hB.applyDeflection(SCRATCH_DIR_A.x, SCRATCH_DIR_A.y, 310 + 180 * intensity, 0.19, 12);
            }
            actorA.velocity.x -= nx * (65 * intensity);
            actorA.velocity.y -= ny * (65 * intensity);
            actorB.velocity.x += nx * (65 * intensity);
            actorB.velocity.y += ny * (65 * intensity);
          }

          // Defender/chocar usando espada consome bastante stamina (pune giro frenético!)
          const swordClashStamina = 11 + 9 * intensity;
          const aHasStamina = actorA.stamina.consume(swordClashStamina);
          const bHasStamina = actorB.stamina.consume(swordClashStamina);

          if (!aHasStamina && actorA.stamina.registerOverexertion(0.14 * intensity)) {
            actorA.onExhaustedDisarm?.(hA.side);
          }
          if (!bHasStamina && actorB.stamina.registerOverexertion(0.14 * intensity)) {
            actorB.onExhaustedDisarm?.(hB.side);
          }

          this.clashCooldown = 0.16;
          events.push({
            kind: 'SWORD_CLASH',
            worldX: SCRATCH_CLOSEST.cx,
            worldY: SCRATCH_CLOSEST.cy,
            intensity,
            dirX: -ny,
            dirY: nx,
          });
          return events;
        }
      }
    }

    // ------------------------------------------------------------------------
    // PRIORIDADE 2 & 3: ATAQUE DE A CONTRA B (ESCUDO PRIMEIRO, DEPOIS CORPO)
    // E ATAQUE DE B CONTRA A
    // ------------------------------------------------------------------------
    this.resolveDirectionalAttacks(actorA, actorB, events);
    this.resolveDirectionalAttacks(actorB, actorA, events);

    return events;
  }

  private resolveDirectionalAttacks(
    attacker: CombatantActor,
    defender: CombatantActor,
    events: CombatEvent[],
  ): void {
    // Altura de combate baseada EXCLUSIVAMENTE em postura agachada (crouchAmount)!
    // Jamais misturar direção Norte/Sul da mão (currentY) com golpe baixo!
    const atkIsCrouched = attacker.crouchAmount >= 0.55;
    const defIsCrouched = defender.crouchAmount >= 0.55;

    for (let i = 0; i < 2; i++) {
      const atkHand = i === 0 ? attacker.leftHand : attacker.rightHand;
      if (!isHandAttacking(atkHand)) continue;
      const isPunch = atkHand.equippedItem === 'EMPTY';
      const isComboPunch = isPunch && atkHand.motionMode === 'COMBO_PUNCH';
      const hasAttackSeg = isPunch
        ? writePunchWorldSegment(attacker, atkHand, SCRATCH_SEG_ATTACK)
        : writeSwordWorldSegment(attacker, atkHand, SCRATCH_SEG_ATTACK);
      if (!hasAttackSeg) continue;

      // 2A. CAMPO DE FORÇA FRONTAL DO ESCUDO (simples, direto e confiável em 360°):
      //     - Quando o escudo está erguido, projeta um arco frontal de ~150° à frente do corpo.
      //     - Qualquer golpe vindo pela frente dentro do raio do escudo é bloqueado e rebatido
      //       ignorantemente para trás, INDEPENDENTE de stamina baixa (stamina zerada afeta
      //       apenas a permanência do escudo na mão via desarme!).
      //     - Únicas exceções claras: golpe agachado contra escudo em pé, ou Poção Vermelha!
      let blockedByShield = false;
      const toAtkX = attacker.position.x - defender.position.x;
      const toAtkY = attacker.position.y - defender.position.y;
      const toAtkLen = Math.hypot(toAtkX, toAtkY) || 1;
      const toAtkDirX = toAtkX / toAtkLen;
      const toAtkDirY = toAtkY / toAtkLen;

      for (let j = 0; j < 2; j++) {
        const defHand = j === 0 ? defender.leftHand : defender.rightHand;
        if (!writeShieldWorldSegment(defender, defHand, SCRATCH_SEG_SHIELD)) continue;

        // Golpe genuinamente agachado passa por baixo de escudo mantido em pé!
        if (atkIsCrouched && !defIsCrouched) {
          continue;
        }

        // Normal frontal do escudo (apontando para fora da face protegida)
        const shNx = Math.cos(defHand.itemAngle);
        const shNy = Math.sin(defHand.itemAngle);

        // Verifica se o atacante está no arco frontal de ~150° protegido pelo escudo
        // (cos(75°) ≈ 0.258; se o atacante flanqueou pelas costas/lateral extrema, passa!)
        const frontalDot = shNx * toAtkDirX + shNy * toAtkDirY;
        if (frontalDot < 0.22) {
          continue;
        }

        // Testa contato tanto com a face do escudo quanto com o campo de força à frente do tronco
        closestPointsBetweenSegmentsInto(SCRATCH_SEG_ATTACK, SCRATCH_SEG_SHIELD, SCRATCH_CLOSEST);
        const hitShieldFace = SCRATCH_CLOSEST.dist <= 13.5;
        let hitForceField = hitShieldFace;
        if (!hitForceField) {
          SCRATCH_SEG_BODY.ax = defender.position.x;
          SCRATCH_SEG_BODY.ay = defender.position.y - 6;
          SCRATCH_SEG_BODY.bx = defender.position.x;
          SCRATCH_SEG_BODY.by = defender.position.y - (52 - defender.crouchAmount * 16);
          closestPointsBetweenSegmentsInto(SCRATCH_SEG_BODY, SCRATCH_SEG_ATTACK, SCRATCH_CLOSEST);
          hitForceField = SCRATCH_CLOSEST.dist <= 24.0;
        }

        if (hitForceField) {
          // Apenas Poção Vermelha (trajetória irrefreável) sobrepuja o campo de força do escudo!
          const atkOverpowersShield = Boolean(attacker.unstoppableTrajectory) && !isPunch;

          // Parede sólida unilateral do escudo: barra a espada e empurra o atacante para fora!
          if (!atkOverpowersShield) {
            const velAlongNormal = atkHand.vx * shNx + atkHand.vy * shNy;
            if (velAlongNormal < 0) {
              atkHand.vx -= velAlongNormal * shNx;
              atkHand.vy -= velAlongNormal * shNy;
            }
            const shCenterX = (SCRATCH_SEG_SHIELD.ax + SCRATCH_SEG_SHIELD.bx) * 0.5;
            const shCenterY = (SCRATCH_SEG_SHIELD.ay + SCRATCH_SEG_SHIELD.by) * 0.5;
            const tipSigned =
              (SCRATCH_SEG_ATTACK.bx - shCenterX) * shNx +
              (SCRATCH_SEG_ATTACK.by - shCenterY) * shNy;
            const minClearance = 6.0;
            if (tipSigned < minClearance && velAlongNormal < 160) {
              const penetrationWorld = minClearance - tipSigned;
              const pushLocal = Math.min(64, penetrationWorld / SCALE);
              atkHand.currentX += shNx * pushLocal;
              atkHand.currentY += shNy * pushLocal;

              // Empurra o corpo do atacante para fora do campo de força do escudo
              const bodyPushWorld = Math.min(10, penetrationWorld * 0.55);
              attacker.position.x += toAtkDirX * bodyPushWorld;
              attacker.position.y += toAtkDirY * bodyPushWorld;
            }
          }

          blockedByShield = true;

          // Eventos de impacto (faísca, som, recuo e gasto de stamina) respeitam clashCooldown
          if (this.clashCooldown <= 0) {
            const intensity = isComboPunch
              ? 0.85
              : isPunch
                ? clamp(atkHand.smoothedSpeed / 850, 0.18, 0.45)
                : clamp(atkHand.smoothedSpeed / 650, 0.4, 0.95);
            const awayX = toAtkDirX;
            const awayY = toAtkDirY;

            writeStrikeDirectionInto(attacker, defender, atkHand, SCRATCH_DIR_A);

            const shSpd = Math.hypot(defHand.vx, defHand.vy);
            const shieldPushX =
              shSpd > 50 ? shNx * 0.65 + (defHand.vx / shSpd) * 0.35 : shNx;
            const shieldPushY =
              shSpd > 50 ? shNy * 0.65 + (defHand.vy / shSpd) * 0.35 : shNy;

            if (atkOverpowersShield) {
              // Poção Vermelha: golpe irrefreável projeta o escudo para o lado!
              defHand.applyDeflection(
                SCRATCH_DIR_A.x,
                SCRATCH_DIR_A.y,
                380 + 190 * intensity,
                0.25,
                16,
              );
              defender.onBlocked?.(
                SCRATCH_DIR_A.x * (125 * intensity),
                SCRATCH_DIR_A.y * (125 * intensity),
                1.0,
              );
            } else {
              // Campo de força do escudo rebate ignorantemente a espada + empurra o atacante!
              atkHand.applyDeflection(
                shieldPushX,
                shieldPushY,
                (isPunch ? 360 : 580) + 240 * intensity,
                isPunch ? 0.24 : 0.36,
                24,
              );
              attacker.onBlocked?.(
                awayX * (155 + 70 * intensity),
                awayY * (155 + 70 * intensity),
                Math.min(1.0, 0.6 + intensity * 0.35),
              );
              if (isComboPunch) {
                defender.onBlocked?.(-awayX * 95, -awayY * 95, 0.8);
                defHand.applyDeflection(SCRATCH_DIR_A.x, SCRATCH_DIR_A.y, 90, 0.08, 0);
              } else if (!isPunch) {
                defender.onBlocked?.(
                  -awayX * 65 * intensity,
                  -awayY * 65 * intensity,
                  intensity * 0.6,
                );
              }
            }

            // Economia de stamina: se a stamina zerar, o defensor perde a permanência do escudo na mão!
            const shieldActive = defHand.isActive && defHand.motionMode === 'GUARD_ACTIVE';
            const defStaminaCost = isPunch
              ? isComboPunch
                ? shieldActive
                  ? 4.2
                  : 6.5
                : shieldActive
                  ? 0.8
                  : 1.8
              : shieldActive
                ? 3.8 + 2.8 * intensity
                : 9.5;
            const defHasStamina = defender.stamina.consume(defStaminaCost);
            const atkHasStamina = attacker.stamina.consume(
              isPunch ? 4.5 + 2.0 * intensity : 8.0 + 4.0 * intensity,
            );

            if (
              (!isPunch || isComboPunch) &&
              !defHasStamina &&
              defender.stamina.registerOverexertion((isComboPunch ? 0.06 : 0.14) * intensity)
            ) {
              defender.onExhaustedDisarm?.(defHand.side);
            }
            if (
              !isPunch &&
              !atkHasStamina &&
              attacker.stamina.registerOverexertion(0.14 * intensity)
            ) {
              attacker.onExhaustedDisarm?.(atkHand.side);
            }

            this.clashCooldown = 0.18;
            events.push({
              kind: 'SHIELD_BLOCK',
              worldX: SCRATCH_CLOSEST.cx,
              worldY: SCRATCH_CLOSEST.cy,
              intensity: intensity * (isPunch && !isComboPunch ? 0.45 : 0.78),
              dirX: awayX,
              dirY: awayY,
            });
          }
          break;
        }
      }

      if (blockedByShield) continue;

      // 2B. Se não foi bloqueado pelo escudo, testa acerto contra a CÁPSULA VERTICAL
      //     completa do corpo do defensor (pés/pernas até ombros/peito — zero atravessagem sem dano!)
      if (defender.hitCooldown > 0) continue;

      SCRATCH_SEG_BODY.ax = defender.position.x;
      SCRATCH_SEG_BODY.ay = defender.position.y - 6;
      SCRATCH_SEG_BODY.bx = defender.position.x;
      SCRATCH_SEG_BODY.by = defender.position.y - (52 - defender.crouchAmount * 16);
      closestPointsBetweenSegmentsInto(SCRATCH_SEG_BODY, SCRATCH_SEG_ATTACK, SCRATCH_CLOSEST);

      if (SCRATCH_CLOSEST.dist <= (isComboPunch ? 16.5 : atkHand.equippedItem === 'AXE' ? 17.5 : 13.5)) {
        const isAxe = atkHand.equippedItem === 'AXE';
        const isFullAxeStrike = isAxe && atkHand.axeFullStrikeReady;
        const isThrust = atkHand.motionMode === 'THRUST';
        const isFrenetic = atkHand.motionMode === 'FRENETIC';
        const intensity = isComboPunch
          ? 0.96
          : isFullAxeStrike
            ? 0.98
            : clamp(atkHand.smoothedSpeed / 600, 0.35, 1.0);

        const baseDamage = isComboPunch
          ? 9
          : isPunch
            ? 4
            : isAxe
              ? isFullAxeStrike
                ? 30
                : 21
              : isThrust
                ? 24
                : isFrenetic
                  ? 15
                  : 19;
        if (isAxe) {
          atkHand.axeSwingArcRad = 0;
          atkHand.axeFullStrikeReady = false;
        }
        const damage = Math.max(
          isPunch ? 2 : 5,
          Math.round(
            baseDamage *
              attacker.stamina.getPowerFactor() *
              (attacker.damageMultiplier ?? 1.0) *
              (defender.incomingDamageMultiplier ?? 1.0),
          ),
        );

        const dx = defender.position.x - attacker.position.x;
        const dy = defender.position.y - attacker.position.y;
        const len = Math.hypot(dx, dy) || 1;
        const knockMag = isComboPunch
          ? 265 + 90 * intensity
          : isPunch
            ? 165 + 75 * intensity
            : isAxe
              ? 185 + 85 * intensity
              : 120 + 60 * intensity;
        const knockX = (dx / len) * knockMag;
        const knockY = (dy / len) * knockMag;

        defender.health = Math.max(0, defender.health - damage);
        defender.velocity.x += knockX;
        defender.velocity.y += knockY;
        defender.hitCooldown = isComboPunch ? 0.28 : isPunch ? 0.24 : 0.34;
        defender.onDamaged?.(damage, knockX, knockY);

        if (isPunch) {
          atkHand.applyDeflection(-(dx / len), -(dy / len), 130, 0.07, 0);
        } else {
          atkHand.vx *= 0.86;
          atkHand.vy *= 0.86;
        }

        events.push({
          kind: isPunch ? 'PUNCH_HIT' : 'BODY_HIT',
          worldX: SCRATCH_CLOSEST.cx,
          worldY: SCRATCH_CLOSEST.cy,
          intensity,
          dirX: dx / len,
          dirY: dy / len,
        });
      }
    }
  }
}
