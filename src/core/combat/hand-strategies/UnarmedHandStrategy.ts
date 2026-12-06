/**
 * ============================================================================
 * ARQUIVO: src/core/combat/hand-strategies/UnarmedHandStrategy.ts
 * CAMADA: core/combat/hand-strategies (Simulação Pura — Strategy Mão Vazia)
 * RESPONSABILIDADE: Controlar Guarda Alta sob clique, socos agressivos de
 *                   grande impulso (PUNCH) e o soco turbinado COMBO_PUNCH!
 * ============================================================================
 */

import type { Hand } from '../../entities/Hand.ts';
import { clamp, shortestAngleDelta } from '../../math/MathUtils.ts';
import type { HandBehaviorStrategy, HandStepContext } from './HandBehaviorStrategy.ts';

export const UnarmedHandStrategy: HandBehaviorStrategy = {
  supportedKinds: ['EMPTY'],

  getBaseFollowRate(hand: Hand): number {
    return hand.comboChargeTimer > 0 ? 56 : 38;
  },

  stepActive(ctx: HandStepContext): number {
    const { hand, dt, powerFactor, polarAngle, radialSpeed } = ctx;
    const radius = Math.hypot(hand.currentX, hand.currentY) || 1;
    const punchAngle =
      hand.smoothedSpeed > 110 ? Math.atan2(hand.vy, hand.vx) : polarAngle;
    hand.itemAngle += shortestAngleDelta(hand.itemAngle, punchAngle) * (1 - Math.exp(-26 * dt));

    const isComboStrike =
      hand.comboChargeTimer > 0 &&
      (radialSpeed > 65 || hand.smoothedSpeed > 130 || radius > 40);
    const isAggressivePunch =
      (radialSpeed > 120 || hand.smoothedSpeed > 205) && radius > 26;

    if (isComboStrike) {
      hand.motionMode = 'COMBO_PUNCH';
      hand.intensity = clamp(0.88 + hand.smoothedSpeed / 920, 0.88, 1.0) * powerFactor;
      hand.punchImpulse = clamp(0.95 + hand.smoothedSpeed / 780, 0.95, 1.3) * powerFactor;
      return 5.5 * dt;
    }

    if (isAggressivePunch) {
      hand.motionMode = 'PUNCH';
      hand.intensity = clamp(hand.smoothedSpeed / 440, 0.5, 0.96) * powerFactor;
      hand.punchImpulse = clamp(hand.smoothedSpeed / 400, 0.58, 1.08) * powerFactor;
      const excess = Math.max(0, hand.smoothedSpeed - 210) / 110;
      return (7.2 + excess * 4.5) * dt;
    }

    hand.motionMode = 'HIGH_GUARD';
    hand.intensity = clamp(hand.smoothedSpeed / 260, 0, 0.25) * powerFactor;
    hand.punchImpulse = 0;
    return 0;
  },
};
