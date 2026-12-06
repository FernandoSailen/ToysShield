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
  /** Callback de reação visual/física ao tomar golpe */
  onDamaged?: (damage: number, knockX: number, knockY: number) => void;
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
/** Meia-largura protetora do escudo portátil no espaço do mundo */
const SHIELD_WORLD_HALF = 22 * SCALE;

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

function pointToSegmentDist(
  px: number,
  py: number,
  seg: WorldSegment,
): { dist: number; cx: number; cy: number } {
  const abx = seg.bx - seg.ax;
  const aby = seg.by - seg.ay;
  const len2 = abx * abx + aby * aby;
  const t = len2 > 1e-6 ? clamp(((px - seg.ax) * abx + (py - seg.ay) * aby) / len2, 0, 1) : 0;
  const cx = seg.ax + abx * t;
  const cy = seg.ay + aby * t;
  return { dist: Math.hypot(px - cx, py - cy), cx, cy };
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
  if (hand.equippedItem === 'SWORD') {
    return (
      hand.isActive &&
      (hand.motionMode === 'THRUST' ||
        hand.motionMode === 'SWING' ||
        hand.motionMode === 'FRENETIC' ||
        hand.smoothedSpeed > 155)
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
 * Aplica rebote físico na mão ao chocar contra outra espada ou escudo,
 * afastando o alvo da mão na direção de repulsão para dar peso real ao impacto!
 */
function applyHandRebound(hand: Hand, awayDirX: number, awayDirY: number, impulse: number): void {
  hand.moveTargetBy(awayDirX * impulse, awayDirY * impulse);
  hand.vx = awayDirX * impulse * 7;
  hand.vy = awayDirY * impulse * 7;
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

          // Rebote físico nas duas mãos e leve afastamento dos corpos
          applyHandRebound(hA, -nx, -ny, 24 + 22 * intensity);
          applyHandRebound(hB, nx, ny, 24 + 22 * intensity);

          actorA.velocity.x -= nx * (65 * intensity);
          actorA.velocity.y -= ny * (65 * intensity);
          actorB.velocity.x += nx * (65 * intensity);
          actorB.velocity.y += ny * (65 * intensity);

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
      // Etapa 6.4 (Altura de Combate): golpes baixos (agachado) passam POR BAIXO
      // de um escudo mantido alto em pé! O defensor precisa agachar para ficar linear!
      const atkLowLevel = getAttackLowLevel(attacker, atkHand);
      let blockedByShield = false;
      if (this.clashCooldown <= 0) {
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
          if (dist <= 7.5) {
            const intensity = isComboPunch
              ? 0.85
              : isPunch
                ? clamp(atkHand.smoothedSpeed / 850, 0.18, 0.45)
                : clamp(atkHand.smoothedSpeed / 650, 0.3, 0.95);
            const dx = attacker.position.x - defender.position.x;
            const dy = attacker.position.y - defender.position.y;
            const len = Math.hypot(dx, dy) || 1;
            const awayX = dx / len;
            const awayY = dy / len;

            // Rebote na mão do atacante:
            // - Soco normal contra escudo NÃO abala o defensor (apenas o especial COMBO_PUNCH empurra leve!)
            applyHandRebound(atkHand, awayX, awayY, (isPunch ? 24 : 32) + 18 * intensity);
            attacker.velocity.x += awayX * 55 * intensity;
            attacker.velocity.y += awayY * 55 * intensity;
            if (isComboPunch) {
              defender.velocity.x -= awayX * 68;
              defender.velocity.y -= awayY * 68;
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
            blockedByShield = true;
            break;
          }
        }
      }

      if (blockedByShield) continue;

      // 2B. Se não foi bloqueado pelo escudo, testa acerto direto no CORPO (e pernas se golpe baixo!)
      if (defender.hitCooldown > 0) continue;

      const bodyCenterX = defender.position.x;
      const bodyCenterY =
        defender.position.y - (34 - defender.crouchAmount * 11) + atkLowLevel * 14;
      const { dist, cx, cy } = pointToSegmentDist(bodyCenterX, bodyCenterY, attackSeg);

      if (dist <= (isComboPunch ? 19.5 : 17.5)) {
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
          Math.round(baseDamage * attacker.stamina.getPowerFactor()),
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

        // Leve recuo na arma/punho ao acertar o alvo
        applyHandRebound(atkHand, -(dx / len), -(dy / len), isPunch ? 10 : 14);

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
