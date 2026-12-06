/**
 * ============================================================================
 * ARQUIVO: src/core/combat/hand-strategies/ShieldHandStrategy.ts
 * CAMADA: core/combat/hand-strategies (Simulação Pura — Strategy Escudo)
 * RESPONSABILIDADE: Firmar o Escudo Portátil à frente do corpo (GUARD_ACTIVE)
 *                   com custo zero em movimento estratégico.
 * ============================================================================
 */

import { clamp, shortestAngleDelta } from '../../math/MathUtils.ts';
import type { HandBehaviorStrategy, HandStepContext } from './HandBehaviorStrategy.ts';

export const ShieldHandStrategy: HandBehaviorStrategy = {
  supportedKinds: ['SHIELD'],

  getBaseFollowRate(): number {
    return 22;
  },

  stepActive(ctx: HandStepContext): number {
    const { hand, dt, powerFactor, polarAngle, tremorAngle } = ctx;
    hand.motionMode = 'GUARD_ACTIVE';

    const targetAngle = polarAngle + tremorAngle;
    const dItem = shortestAngleDelta(hand.itemAngle, targetAngle);
    hand.itemAngle += dItem * (1 - Math.exp(-20 * dt));

    hand.intensity = clamp(hand.smoothedSpeed / 420, 0.15, 1) * powerFactor;
    if (hand.smoothedSpeed > 440) {
      return ((hand.smoothedSpeed - 440) / 140) * 9 * dt;
    }
    return 0;
  },
};
