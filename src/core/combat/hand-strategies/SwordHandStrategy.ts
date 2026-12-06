/**
 * ============================================================================
 * ARQUIVO: src/core/combat/hand-strategies/SwordHandStrategy.ts
 * CAMADA: core/combat/hand-strategies (Simulação Pura — Strategy Espada)
 * RESPONSABILIDADE: Classificar e orientar golpes de Espada (CONTROLLED com
 *                   0 stamina, THRUST estocada linear, SWING corte em arco e
 *                   FRENETIC giro de alta intensidade).
 * ============================================================================
 */

import { clamp, shortestAngleDelta } from '../../math/MathUtils.ts';
import type { HandBehaviorStrategy, HandStepContext } from './HandBehaviorStrategy.ts';

export const SwordHandStrategy: HandBehaviorStrategy = {
  supportedKinds: ['SWORD'],

  getBaseFollowRate(): number {
    return 28;
  },

  stepActive(ctx: HandStepContext): number {
    const { hand, dt, powerFactor, polarAngle, radialSpeed, tangentialSpeed, tremorAngle } = ctx;
    const absAngSpeed = Math.abs(hand.angularSpeed);
    const absTanSpeed = Math.abs(tangentialSpeed);

    const isLinearThrust =
      radialSpeed > 185 &&
      absTanSpeed < radialSpeed * 0.7 &&
      absAngSpeed < 4.2;

    const isFrenetic = absAngSpeed > 10.5 || hand.smoothedSpeed > 660;
    const isSwing = !isLinearThrust && (absTanSpeed > 210 || absAngSpeed > 4.6);

    if (isFrenetic) {
      hand.motionMode = 'FRENETIC';
      const swingLead = clamp(hand.angularSpeed * 0.06, -0.78, 0.78);
      const targetAngle = polarAngle + swingLead + tremorAngle;
      hand.itemAngle += shortestAngleDelta(hand.itemAngle, targetAngle) * (1 - Math.exp(-22 * dt));

      hand.intensity = 1.0 * powerFactor;
      const excess = Math.max(0, hand.smoothedSpeed - 300) / 100;
      return (14 + excess * excess * 4.5) * dt;
    }

    if (isLinearThrust) {
      hand.motionMode = 'THRUST';
      const thrustAngle = Math.atan2(hand.vy, hand.vx) + tremorAngle;
      hand.itemAngle += shortestAngleDelta(hand.itemAngle, thrustAngle) * (1 - Math.exp(-26 * dt));

      hand.intensity = clamp((radialSpeed - 150) / 360, 0.35, 0.9) * powerFactor;
      return (5.5 + (radialSpeed - 185) * 0.015) * dt;
    }

    if (isSwing) {
      hand.motionMode = 'SWING';
      const swingLead = clamp(hand.angularSpeed * 0.055, -0.58, 0.58);
      const targetAngle = polarAngle + swingLead + tremorAngle;
      hand.itemAngle += shortestAngleDelta(hand.itemAngle, targetAngle) * (1 - Math.exp(-20 * dt));

      hand.intensity = clamp(hand.smoothedSpeed / 560, 0.4, 0.88) * powerFactor;
      const excess = Math.max(0, hand.smoothedSpeed - 220) / 110;
      return (8 + excess * 7.5) * dt;
    }

    hand.motionMode = 'CONTROLLED';
    hand.itemAngle +=
      shortestAngleDelta(hand.itemAngle, polarAngle + tremorAngle) * (1 - Math.exp(-16 * dt));
    hand.intensity = clamp(hand.smoothedSpeed / 260, 0, 0.3) * powerFactor;
    return 0;
  },
};
