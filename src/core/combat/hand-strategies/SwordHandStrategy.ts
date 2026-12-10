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

  /** Peso físico real do aço: menos "pena" colada no mouse, mais massa e momento! */
  getBaseFollowRate(): number {
    return 16.5;
  },

  stepActive(ctx: HandStepContext): number {
    const { hand, dt, powerFactor, polarAngle, radialSpeed, tangentialSpeed, tremorAngle } = ctx;
    const absAngSpeed = Math.abs(hand.angularSpeed);
    const absTanSpeed = Math.abs(tangentialSpeed);

    const isLinearThrust =
      radialSpeed > 165 &&
      absTanSpeed < radialSpeed * 0.72 &&
      absAngSpeed < 4.2;

    const isFrenetic = absAngSpeed > 10.5 || hand.smoothedSpeed > 620;
    const isSwing = !isLinearThrust && (absTanSpeed > 185 || absAngSpeed > 4.2);

    if (isFrenetic) {
      hand.motionMode = 'FRENETIC';
      const swingLead = clamp(hand.angularSpeed * 0.065, -0.78, 0.78);
      const targetAngle = polarAngle + swingLead + tremorAngle;
      hand.itemAngle += shortestAngleDelta(hand.itemAngle, targetAngle) * (1 - Math.exp(-14.5 * dt));

      hand.intensity = 1.0 * powerFactor;
      const excess = Math.max(0, hand.smoothedSpeed - 300) / 100;
      return (8.5 + excess * excess * 2.6) * dt;
    }

    if (isLinearThrust) {
      hand.motionMode = 'THRUST';
      const thrustAngle = Math.atan2(hand.vy, hand.vx) + tremorAngle;
      hand.itemAngle += shortestAngleDelta(hand.itemAngle, thrustAngle) * (1 - Math.exp(-16.5 * dt));

      hand.intensity = clamp((radialSpeed - 135) / 340, 0.35, 0.92) * powerFactor;
      return (3.2 + (radialSpeed - 165) * 0.009) * dt;
    }

    if (isSwing) {
      hand.motionMode = 'SWING';
      const swingLead = clamp(hand.angularSpeed * 0.06, -0.58, 0.58);
      const targetAngle = polarAngle + swingLead + tremorAngle;
      hand.itemAngle += shortestAngleDelta(hand.itemAngle, targetAngle) * (1 - Math.exp(-13.5 * dt));

      hand.intensity = clamp(hand.smoothedSpeed / 520, 0.4, 0.9) * powerFactor;
      const excess = Math.max(0, hand.smoothedSpeed - 200) / 110;
      return (4.5 + excess * 4.2) * dt;
    }

    hand.motionMode = 'CONTROLLED';
    hand.itemAngle +=
      shortestAngleDelta(hand.itemAngle, polarAngle + tremorAngle) * (1 - Math.exp(-11.5 * dt));
    hand.intensity = clamp(hand.smoothedSpeed / 240, 0, 0.3) * powerFactor;
    return 0;
  },
};
