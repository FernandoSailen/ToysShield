/**
 * ============================================================================
 * ARQUIVO: src/core/combat/BodyCollisionPhysics.ts
 * CAMADA: core/combat (Simulação Pura — Corpos Sólidos Não Atravessáveis)
 * RESPONSABILIDADE: Impedir que dois personagens se atravessem no plano 2D e
 *                   aplicar a regra física do ToysShield: quando um boneco
 *                   chega por trás ou por baixo encostando em outro, perturba
 *                   levemente os passos/equilíbrio de quem está à frente.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/Vector2.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import type { Vector2 } from '../math/Vector2.ts';

/**
 * Interface mínima de qualquer corpo físico sólido no campo (Player, Oponente
 * ou futuros jogadores online).
 */
export interface SolidBody {
  position: Vector2;
  velocity: Vector2;
  /** Direção para onde o corpo está olhando (convenção 360°: 0 = W ↑, π/2 = D →) */
  yaw: number;
  /** Raio físico sólido no chão (px de mundo) */
  bodyRadius: number;
  /** Callback opcional chamado quando alguém encosta por trás/baixo perturbando os passos */
  onStepDisturbed?: (pushDirX: number, pushDirY: number, strength: number) => void;
}

export interface BodyCollisionResult {
  collided: boolean;
  disturbedA: boolean;
  disturbedB: boolean;
}

/**
 * Resolve a colisão sólida entre dois corpos A e B:
 * 1. Separa ambos igualmente para garantir que NUNCA se atravessem;
 * 2. Verifica se algum corpo chegou por trás (costas) ou por baixo (+Y) do outro,
 *    aplicando uma leve perturbação de passo/equilíbrio em quem está à frente.
 */
export function resolveSolidBodyCollision(
  bodyA: SolidBody,
  bodyB: SolidBody,
): BodyCollisionResult {
  const dx = bodyB.position.x - bodyA.position.x;
  const dy = bodyB.position.y - bodyA.position.y;
  const minDist = bodyA.bodyRadius + bodyB.bodyRadius;
  const distSq = dx * dx + dy * dy;

  if (distSq >= minDist * minDist) {
    return { collided: false, disturbedA: false, disturbedB: false };
  }

  const dist = Math.sqrt(distSq);
  // Normal unitária apontando de A para B
  const nx = dist > 1e-4 ? dx / dist : 1;
  const ny = dist > 1e-4 ? dy / dist : 0;
  const overlap = minDist - dist;

  // 1. Separação física rígida (50% cada corpo -> não atravessáveis!)
  const halfSep = overlap * 0.5;
  bodyA.position.x -= nx * halfSep;
  bodyA.position.y -= ny * halfSep;
  bodyB.position.x += nx * halfSep;
  bodyB.position.y += ny * halfSep;

  // Remove apenas a componente de velocidade que empurrava um para dentro do outro
  const relVx = bodyB.velocity.x - bodyA.velocity.x;
  const relVy = bodyB.velocity.y - bodyA.velocity.y;
  const closingSpeed = -(relVx * nx + relVy * ny);

  if (closingSpeed > 0) {
    const impulse = closingSpeed * 0.55;
    bodyA.velocity.x -= nx * impulse;
    bodyA.velocity.y -= ny * impulse;
    bodyB.velocity.x += nx * impulse;
    bodyB.velocity.y += ny * impulse;
  }

  // 2. Regra da perturbação de passos por trás / por baixo:
  //    Verifica se B encostou por trás/por baixo de A (e vice-versa).
  let disturbedA = false;
  let disturbedB = false;

  const aForwardX = Math.sin(bodyA.yaw);
  const aForwardY = -Math.cos(bodyA.yaw);
  // Vetor de B para A = (-nx, -ny). Se aponta na direção frontal de A, B está atrás de A!
  const bBehindA = -nx * aForwardX + -ny * aForwardY > 0.35;
  const bBelowA = bodyB.position.y > bodyA.position.y + 4;
  const bSpeed = bodyB.velocity.length();

  if ((bBehindA || bBelowA) && (bSpeed > 45 || overlap > 2.5)) {
    const strength = Math.min(1, 0.35 + bSpeed / 260);
    // Leve perturbação nos passos de A (empurrão sutil à frente + leve desequilíbrio lateral)
    bodyA.velocity.x += (-nx * 55 + -ny * 22) * strength;
    bodyA.velocity.y += (-ny * 55 + nx * 22) * strength;
    bodyA.onStepDisturbed?.(-nx, -ny, strength);
    disturbedA = true;
  }

  const bForwardX = Math.sin(bodyB.yaw);
  const bForwardY = -Math.cos(bodyB.yaw);
  const aBehindB = nx * bForwardX + ny * bForwardY > 0.35;
  const aBelowB = bodyA.position.y > bodyB.position.y + 4;
  const aSpeed = bodyA.velocity.length();

  if ((aBehindB || aBelowB) && (aSpeed > 45 || overlap > 2.5)) {
    const strength = Math.min(1, 0.35 + aSpeed / 260);
    bodyB.velocity.x += (nx * 55 + ny * 22) * strength;
    bodyB.velocity.y += (ny * 55 - nx * 22) * strength;
    bodyB.onStepDisturbed?.(nx, ny, strength);
    disturbedB = true;
  }

  return { collided: true, disturbedA, disturbedB };
}
