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
  readonly maxHealth: number;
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
 * Classifica o plano de altura de um ataque (0 = alto/em pé, 1 = baixo/agachado).
 * Usado na Etapa 6.4 para exigir escudo agachado/linear contra ataques baixos!
 */
function getAttackLowLevel(actor: CombatantActor, hand: Hand): number {
  const handDownBias = clamp((hand.currentY - 12) / 38, 0, 0.55);
  return clamp(actor.crouchAmount * 0.92 + handDownBias, 0, 1);
}

/**
 * Classifica o plano de altura da defesa do escudo (0 = guarda alta, 1 = guarda baixa).
 */
function getShieldLowLevel(actor: CombatantActor, shieldHand: Hand): number {
  const handDownBias = clamp((shieldHand.currentY - 14) / 40, 0, 0.45);
  return clamp(actor.crouchAmount * 0.92 + handDownBias, 0, 1);
}

/**
 * Calcula a menor distância e o ponto de contato entre dois segmentos 2D (AB e CD).
 */
function closestPointsBetweenSegments(
  seg1: WorldSegment,
  seg2: WorldSegment,
): { dist: number; cx: number; cy: number } {
  // Amostragem analítica rápida de 5 pontos + projeção ortogonal (precisão < 1px, super leve)
  const sampleSegToPoint = (
    px: number,
    py: number,
    s: WorldSegment,
  ): { d2: number; qx: number; qy: number } => {
    const abx = s.bx - s.ax;
    const aby = s.by - s.ay;
    const len2 = abx * abx + aby * aby;
    const t = len2 > 1e-6 ? clamp(((px - s.ax) * abx + (py - s.ay) * aby) / len2, 0, 1) : 0;
    const qx = s.ax + abx * t;
    const qy = s.ay + aby * t;
    const dx = px - qx;
    const dy = py - qy;
    return { d2: dx * dx + dy * dy, qx, qy };
  };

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
      return {
        dist: 0,
        cx: seg1.ax + rX * t,
        cy: seg1.ay + rY * t,
      };
    }
  }

  // Sem cruzamento direto: encontra o par de pontos mais próximo entre as extremidades
  let bestD2 = Infinity;
  let bestCx = seg1.ax;
  let bestCy = seg1.ay;

  const checks: Array<[number, number, WorldSegment]> = [
    [seg1.ax, seg1.ay, seg2],
    [seg1.bx, seg1.by, seg2],
    [seg2.ax, seg2.ay, seg1],
    [seg2.bx, seg2.by, seg1],
  ];

  for (const [px, py, targetSeg] of checks) {
    const res = sampleSegToPoint(px, py, targetSeg);
    if (res.d2 < bestD2) {
      bestD2 = res.d2;
      bestCx = (px + res.qx) * 0.5;
      bestCy = (py + res.qy) * 0.5;
    }
  }

  return { dist: Math.sqrt(bestD2), cx: bestCx, cy: bestCy };
}

/**
 * Calcula a posição mundial aproximada da mão de um combatente.
 */
function getHandWorldPos(actor: CombatantActor, hand: Hand): { x: number; y: number } {
  const shoulderOffX = hand.side === 'RIGHT' ? 7 : -7;
  return {
    x: actor.position.x + shoulderOffX + hand.currentX * SCALE,
    y: getShoulderWorldY(actor) + hand.currentY * SCALE,
  };
}

/**
 * Segmento mundial da Espada (punho -> ponta) caso a mão esteja segurando SWORD.
 */
function getSwordWorldSegment(actor: CombatantActor, hand: Hand): WorldSegment | null {
  if (hand.equippedItem !== 'SWORD' || hand.controlBlend < 0.2) {
    return null;
  }
  const h = getHandWorldPos(actor, hand);
  return {
    ax: h.x,
    ay: h.y,
    bx: h.x + Math.cos(hand.itemAngle) * SWORD_WORLD_LEN,
    by: h.y + Math.sin(hand.itemAngle) * SWORD_WORLD_LEN,
  };
}

/**
 * Segmento mundial da face frontal do Escudo portátil caso a mão segure SHIELD.
 */
function getShieldWorldSegment(actor: CombatantActor, hand: Hand): WorldSegment | null {
  if (hand.equippedItem !== 'SHIELD' || hand.controlBlend < 0.2) {
    return null;
  }
  const h = getHandWorldPos(actor, hand);
  const nx = Math.cos(hand.itemAngle);
  const ny = Math.sin(hand.itemAngle);
  // Face do escudo fica um pouco à frente da mão e perpendicular ao braço
  const cx = h.x + nx * 4.5;
  const cy = h.y + ny * 4.5;
  const px = -ny;
  const py = nx;
  return {
    ax: cx - px * SHIELD_WORLD_HALF,
    ay: cy - py * SHIELD_WORLD_HALF,
    bx: cx + px * SHIELD_WORLD_HALF,
    by: cy + py * SHIELD_WORLD_HALF,
  };
}

/**
 * Segmento mundial de ataque do punho desarmado (antebraço -> punho estendido)
 * para socos agressivos e COMBO_PUNCH (Etapa 6.3).
 */
function getPunchWorldSegment(actor: CombatantActor, hand: Hand): WorldSegment | null {
  if (hand.equippedItem !== 'EMPTY' || hand.controlBlend < 0.25) {
    return null;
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
  return {
    ax: shX + dx * 0.45,
    ay: shY + dy * 0.45,
    bx: hx + (dx / len) * reachBonus,
    by: hy + (dy / len) * reachBonus,
  };
}

function isHandAttacking(hand: Hand): boolean {
  // Se a mão acabou de ser rebatida/projetada por um golpe mais forte, precisa se recompor antes de acertar!
  if (hand.deflectYieldTimer > 0.06) {
    return false;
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
 * Retorna a direção unitária real em que o golpe está viajando (velocidade real da mão
 * no instante do choque, com fallback na linha atacante -> defensor).
 */
function getStrikeDirection(
  source: CombatantActor,
  target: CombatantActor,
  hand: Hand,
): { x: number; y: number } {
  const spd = Math.hypot(hand.vx, hand.vy);
  if (spd > 45) {
    return { x: hand.vx / spd, y: hand.vy / spd };
  }
  const dx = target.position.x - source.position.x;
  const dy = target.position.y - source.position.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: dx / len, y: dy / len };
}

export class CombatPhysics {
  /** Cooldown global curto entre choques de lâmina para evitar spam no mesmo frame */
  private clashCooldown = 0;

  /**
   * Resolve todas as interações de combate entre dois combatentes A e B e
   * retorna a lista de CombatEvents ocorridos neste frame.
   */
  public stepDuel(
    dt: number,
    actorA: CombatantActor,
    actorB: CombatantActor,
  ): CombatEvent[] {
    const events: CombatEvent[] = [];

    this.clashCooldown = Math.max(0, this.clashCooldown - dt);
    actorA.hitCooldown = Math.max(0, actorA.hitCooldown - dt);
    actorB.hitCooldown = Math.max(0, actorB.hitCooldown - dt);

    const handsA = [actorA.leftHand, actorA.rightHand];
    const handsB = [actorB.leftHand, actorB.rightHand];

    // ------------------------------------------------------------------------
    // PRIORIDADE 1: CHOQUE DE ESPADA × ESPADA (SWORD_CLASH)
    // Se ambos girarem/atacarem, as lâminas rebatem, consomem stamina extra e
    // disparam faíscas de fogo + tremor de tela!
    // ------------------------------------------------------------------------
    if (this.clashCooldown <= 0) {
      for (const hA of handsA) {
        const segA = getSwordWorldSegment(actorA, hA);
        if (!segA) continue;

        for (const hB of handsB) {
          const segB = getSwordWorldSegment(actorB, hB);
          if (!segB) continue;

          const { dist, cx, cy } = closestPointsBetweenSegments(segA, segB);
          if (dist > 6.5) continue;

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
          const dirA = getStrikeDirection(actorA, actorB, hA);
          const dirB = getStrikeDirection(actorB, actorA, hB);
          const ratio = forceA / Math.max(1, forceB);

          const aUnstoppable = Boolean(actorA.unstoppableTrajectory);
          const bUnstoppable = Boolean(actorB.unstoppableTrajectory);
          const aDominates = (aUnstoppable && !bUnstoppable) || ratio > 1.18;
          const bDominates = (bUnstoppable && !aUnstoppable) || ratio < 1 / 1.18;

          if (aDominates) {
            // Golpe de A é mais forte -> B é projetado no sentido do golpe de A!
            hB.applyDeflection(dirA.x, dirA.y, 440 + 260 * intensity, 0.27, 20);
            if (!aUnstoppable) {
              hA.applyDeflection(dirB.x, dirB.y, 95, 0.07, 0);
            }
            actorA.velocity.x -= nx * (22 * intensity);
            actorA.velocity.y -= ny * (22 * intensity);
            actorB.velocity.x += nx * (95 * intensity);
            actorB.velocity.y += ny * (95 * intensity);
          } else if (bDominates) {
            // Golpe de B é mais forte -> A é projetado no sentido do golpe de B!
            hA.applyDeflection(dirB.x, dirB.y, 440 + 260 * intensity, 0.27, 20);
            if (!bUnstoppable) {
              hB.applyDeflection(dirA.x, dirA.y, 95, 0.07, 0);
            }
            actorA.velocity.x -= nx * (95 * intensity);
            actorA.velocity.y -= ny * (95 * intensity);
            actorB.velocity.x += nx * (22 * intensity);
            actorB.velocity.y += ny * (22 * intensity);
          } else {
            // Forças equivalentes -> choque equilibrado, cada espada reboteia no sentido do golpe rival!
            if (!aUnstoppable) {
              hA.applyDeflection(dirB.x, dirB.y, 310 + 180 * intensity, 0.19, 12);
            }
            if (!bUnstoppable) {
              hB.applyDeflection(dirA.x, dirA.y, 310 + 180 * intensity, 0.19, 12);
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

          // Etapa 6.1 refinada: choque sem fôlego soma apenas fadiga moderada (~0.14 = ~0.7s dos 5s),
          // evitando drop instantâneo e frustrante no primeiro impacto!
          if (!aHasStamina && actorA.stamina.registerOverexertion(0.14 * intensity)) {
            actorA.onExhaustedDisarm?.(hA.side);
          }
          if (!bHasStamina && actorB.stamina.registerOverexertion(0.14 * intensity)) {
            actorB.onExhaustedDisarm?.(hB.side);
          }

          this.clashCooldown = 0.16;
          events.push({
            kind: 'SWORD_CLASH',
            worldX: cx,
            worldY: cy,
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
    const attackerHands = [attacker.leftHand, attacker.rightHand];
    const defenderHands = [defender.leftHand, defender.rightHand];

    for (const atkHand of attackerHands) {
      if (!isHandAttacking(atkHand)) continue;
      const isPunch = atkHand.equippedItem === 'EMPTY';
      const isComboPunch = isPunch && atkHand.motionMode === 'COMBO_PUNCH';
      const attackSeg = isPunch
        ? getPunchWorldSegment(attacker, atkHand)
        : getSwordWorldSegment(attacker, atkHand);
      if (!attackSeg) continue;

      // 2A. Verifica primeiro bloqueio pelo ESCUDO portátil do defensor!
      //     IMPORTANTE: a barreira física do escudo roda em 100% dos frames (NUNCA é pulada
      //     pelo clashCooldown!), evitando que a espada atravesse o escudo no frame seguinte.
      //     O clashCooldown controla apenas faíscas, som, stamina e impulso de impacto!
      // Etapa 6.4 (Altura de Combate): golpes baixos (agachado) passam POR BAIXO
      // de um escudo mantido alto em pé! O defensor precisa agachar para ficar linear!
      const atkLowLevel = getAttackLowLevel(attacker, atkHand);
      let blockedByShield = false;
      for (const defHand of defenderHands) {
        const shieldSeg = getShieldWorldSegment(defender, defHand);
        if (!shieldSeg) continue;

        // Verifica alinhamento vertical (Alto vs Baixo): diferença grande deixa o golpe vazar!
        const shieldLowLevel = getShieldLowLevel(defender, defHand);
        const heightMismatch = Math.abs(atkLowLevel - shieldLowLevel);
        if (atkLowLevel >= 0.52 && shieldLowLevel < 0.34) {
          // Golpe baixo passando por baixo da guarda alta do escudo!
          continue;
        }
        if (heightMismatch > 0.62) {
          continue;
        }

        const { dist, cx, cy } = closestPointsBetweenSegments(attackSeg, shieldSeg);
        if (dist <= 8.5) {
          // Normal frontal do escudo (apontando para fora da face protegida)
          const shNx = Math.cos(defHand.itemAngle);
          const shNy = Math.sin(defHand.itemAngle);
          const shCenterX = (shieldSeg.ax + shieldSeg.bx) * 0.5;
          const shCenterY = (shieldSeg.ay + shieldSeg.by) * 0.5;

          // Barreira Unilateral (One-Way): só bloqueia e empurra golpes vindos pela FACE FRONTAL!
          // Se o punho já flanqueou totalmente por trás ou o atacante estiver puxando a espada
          // para fora, NÃO oferece resistência (impossível prender a espada atrás do escudo!).
          const hiltSigned =
            (attackSeg.ax - shCenterX) * shNx + (attackSeg.ay - shCenterY) * shNy;
          const tipSigned =
            (attackSeg.bx - shCenterX) * shNx + (attackSeg.by - shCenterY) * shNy;
          if (hiltSigned < -3.0 && tipSigned < -2.0) {
            continue;
          }

          const atkUnstoppable = Boolean(attacker.unstoppableTrajectory) && !isPunch;
          const shieldBraced = defHand.isActive && defHand.motionMode === 'GUARD_ACTIVE';
          const atkForce = computeStrikeForce(attacker, atkHand);
          const shieldForce = computeStrikeForce(defender, defHand);

          // Um escudo FIRME com stamina SEMPRE barra ataques normais!
          // Só é sobrepujado por Poção Vermelha (irrefreável), defensor exausto sem fôlego,
          // ou se o escudo estiver solto/passivo contra um golpe muito forte.
          const attackOverpowersShield =
            atkUnstoppable ||
            (!isPunch &&
              (defender.stamina.exhausted ||
                (!shieldBraced && atkForce > shieldForce * 1.45)));

          // Física sólida unilateral APENAS para o escudo: impede que a lâmina atravesse o plano
          // frontal enquanto o golpe não sobrepujar o escudo, deixando-a resvalar livremente!
          if (!attackOverpowersShield) {
            const velAlongNormal = atkHand.vx * shNx + atkHand.vy * shNy;
            // Remove apenas velocidade entrando (de fora p/ dentro); puxar p/ fora é 100% livre!
            if (velAlongNormal < 0) {
              atkHand.vx -= velAlongNormal * shNx;
              atkHand.vy -= velAlongNormal * shNy;
            }
            // Empurra a mão para fora até a ponta da espada ficar fora da face frontal do escudo
            const minClearance = 4.5;
            if (tipSigned < minClearance && velAlongNormal < 140) {
              const penetrationWorld = minClearance - tipSigned;
              const pushLocal = Math.min(58, penetrationWorld / SCALE);
              atkHand.currentX += shNx * pushLocal;
              atkHand.currentY += shNy * pushLocal;

              // Se o atacante está avançando de corpo contra o escudo, o escudo também
              // segura/empurra o corpo do atacante para fora (evita enfiar a espada pelo avanço!)
              const bodyPushWorld = Math.min(8, penetrationWorld * 0.48);
              attacker.position.x += shNx * bodyPushWorld;
              attacker.position.y += shNy * bodyPushWorld;
            }
          }

          blockedByShield = true;

          // Eventos de impacto (faísca, som, recuo e gasto de stamina) respeitam clashCooldown
          if (this.clashCooldown <= 0) {
            const intensity = isComboPunch
              ? 0.85
              : isPunch
                ? clamp(atkHand.smoothedSpeed / 850, 0.18, 0.45)
                : clamp(atkHand.smoothedSpeed / 650, 0.35, 0.95);
            const dx = attacker.position.x - defender.position.x;
            const dy = attacker.position.y - defender.position.y;
            const len = Math.hypot(dx, dy) || 1;
            const awayX = dx / len;
            const awayY = dy / len;

            const atkDir = getStrikeDirection(attacker, defender, atkHand);

            // Direção de repulsão do escudo (combina normal frontal + empurrão ativo do escudo)
            const shSpd = Math.hypot(defHand.vx, defHand.vy);
            const shieldPushX =
              shSpd > 50 ? shNx * 0.65 + (defHand.vx / shSpd) * 0.35 : shNx;
            const shieldPushY =
              shSpd > 50 ? shNy * 0.65 + (defHand.vy / shSpd) * 0.35 : shNy;

            if (attackOverpowersShield) {
              // Poção Vermelha ou defensor exausto: golpe projeta o escudo no sentido do golpe!
              defHand.applyDeflection(atkDir.x, atkDir.y, 380 + 190 * intensity, 0.25, 16);
              defender.onBlocked?.(
                atkDir.x * (125 * intensity),
                atkDir.y * (125 * intensity),
                1.0,
              );
              if (!atkUnstoppable) {
                atkHand.applyDeflection(shieldPushX, shieldPushY, 115, 0.08, 0);
              }
            } else {
              // Escudo firme vence: rebate a espada para trás com clareza + empurra o atacante!
              atkHand.applyDeflection(
                shieldPushX,
                shieldPushY,
                (isPunch ? 340 : 540) + 230 * intensity,
                isPunch ? 0.22 : 0.34,
                22,
              );
              attacker.onBlocked?.(
                awayX * (135 + 65 * intensity),
                awayY * (135 + 65 * intensity),
                Math.min(1.0, 0.55 + intensity * 0.35),
              );
              if (isComboPunch) {
                defender.onBlocked?.(-awayX * 95, -awayY * 95, 0.8);
                defHand.applyDeflection(atkDir.x, atkDir.y, 90, 0.08, 0);
              } else if (!isPunch) {
                defender.onBlocked?.(
                  -awayX * 70 * intensity,
                  -awayY * 70 * intensity,
                  intensity * 0.65,
                );
              }
            }

            // Rebalanceamento: soco normal no escudo quase não gasta stamina do defensor;
            // COMBO_PUNCH tem impacto relevante, mas ainda muito abaixo de uma espada!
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

            // Soco normal não desarma escudo; apenas espada ou COMBO_PUNCH pressionam fadiga!
            if (
              (!isPunch || isComboPunch) &&
              !defHasStamina &&
              defender.stamina.registerOverexertion((isComboPunch ? 0.06 : 0.12) * intensity)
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
              worldX: cx,
              worldY: cy,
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

      const bodySeg: WorldSegment = {
        ax: defender.position.x,
        ay: defender.position.y - 6,
        bx: defender.position.x,
        by: defender.position.y - (52 - defender.crouchAmount * 16),
      };
      const { dist, cx, cy } = closestPointsBetweenSegments(bodySeg, attackSeg);

      if (dist <= (isComboPunch ? 16.5 : 13.5)) {
        const isThrust = atkHand.motionMode === 'THRUST';
        const isFrenetic = atkHand.motionMode === 'FRENETIC';
        const intensity = isComboPunch
          ? 0.96
          : clamp(atkHand.smoothedSpeed / 600, 0.35, 1.0);

        // Rebalanceamento pedido: Espada é MUITO mais letal que socos!
        // Soco normal dá dano mínimo (foco em knockback/empurrão);
        // COMBO_PUNCH dá dano relevante, mas ainda incomparável à espada!
        const baseDamage = isComboPunch
          ? 9
          : isPunch
            ? 4
            : isThrust
              ? 24
              : isFrenetic
                ? 15
                : 19;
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
        // Socos agressivos têm grande impulso de empurrão (e COMBO_PUNCH projeta com potência máxima!)
        const knockMag = isComboPunch
          ? 265 + 90 * intensity
          : isPunch
            ? 165 + 75 * intensity
            : 120 + 60 * intensity;
        const knockX = (dx / len) * knockMag;
        const knockY = (dy / len) * knockMag;

        defender.health = Math.max(0, defender.health - damage);
        defender.velocity.x += knockX;
        defender.velocity.y += knockY;
        defender.hitCooldown = isComboPunch ? 0.28 : isPunch ? 0.24 : 0.34;
        defender.onDamaged?.(damage, knockX, knockY);

        // Etapa 6.5 — Sem parede invisível para a espada no corpo inimigo!
        // A espada atravessa/invade o alvo seguindo a intenção do mouse (apenas leve peso de corte),
        // enquanto o punho desarmado sofre um pequeno recuo tátil ao bater no tronco.
        if (isPunch) {
          atkHand.applyDeflection(-(dx / len), -(dy / len), 130, 0.07, 0);
        } else {
          atkHand.vx *= 0.86;
          atkHand.vy *= 0.86;
        }

        events.push({
          kind: isPunch ? 'PUNCH_HIT' : 'BODY_HIT',
          worldX: cx,
          worldY: cy,
          intensity,
          dirX: dx / len,
          dirY: dy / len,
        });
      }
    }
  }
}
