/**
 * ============================================================================
 * ARQUIVO: src/core/combat/hand-strategies/AxeHandStrategy.ts
 * CAMADA: core/combat/hand-strategies (Simulação Pura — Strategy Machado)
 * RESPONSABILIDADE: Implementar a física pesada do Machado de Lenhador:
 *                   - Mais pesado e com maior inércia que a espada (11.5);
 *                   - Golpes largos e contundentes ideais para derrubar
 *                     árvores, cortar folhas e partir troncos em 2 fatias!
 * ============================================================================
 */

import { clamp, DEG, shortestAngleDelta } from '../../math/MathUtils.ts';
import type { HandBehaviorStrategy, HandStepContext } from './HandBehaviorStrategy.ts';

/** Arco angular mínimo (200°) e teto de carga (230°) para um golpe completo de Machado */
export const AXE_FULL_STRIKE_MIN_RAD = 200 * DEG;
export const AXE_FULL_STRIKE_MAX_RAD = 230 * DEG;

export const AxeHandStrategy: HandBehaviorStrategy = {
  supportedKinds: ['AXE'],

  /** Machado de lenhador (2 Mãos): bem mais pesado e com delay real maior que a Espada! */
  getBaseFollowRate(): number {
    return 7.8;
  },

  stepActive(ctx: HandStepContext): number {
    const { hand, dt, powerFactor, polarAngle, radialSpeed, tangentialSpeed, tremorAngle } = ctx;
    const absAngSpeed = Math.abs(hand.angularSpeed);
    const absTanSpeed = Math.abs(tangentialSpeed);

    // Gume/lâmina SEMPRE voltado para a frente do sentido real do movimento!
    if (hand.angularSpeed > 0.35) {
      hand.axeBladeSign = 1;
    } else if (hand.angularSpeed < -0.35) {
      hand.axeBladeSign = -1;
    }

    // Acumula arco real do balanço (200°..230° = golpe completo de machado!)
    if (absAngSpeed > 0.55) {
      hand.axeSwingArcRad = Math.min(
        AXE_FULL_STRIKE_MAX_RAD,
        hand.axeSwingArcRad + absAngSpeed * dt,
      );
      if (hand.axeSwingArcRad >= AXE_FULL_STRIKE_MIN_RAD) {
        hand.axeFullStrikeReady = true;
      }
    } else {
      hand.axeSwingArcRad = Math.max(0, hand.axeSwingArcRad - 2.4 * dt);
      if (hand.axeSwingArcRad < AXE_FULL_STRIKE_MIN_RAD * 0.45) {
        hand.axeFullStrikeReady = false;
      }
    }

    const isHeavySwing =
      hand.axeFullStrikeReady || absTanSpeed > 135 || absAngSpeed > 3.0 || radialSpeed > 160;

    if (isHeavySwing) {
      hand.motionMode = 'SWING';
      const swingLead = clamp(hand.angularSpeed * 0.09, -0.78, 0.78);
      const targetAngle = polarAngle + swingLead + tremorAngle;
      hand.itemAngle +=
        shortestAngleDelta(hand.itemAngle, targetAngle) * (1 - Math.exp(-7.2 * dt));

      hand.intensity = clamp(hand.smoothedSpeed / 400, 0.48, 1.0) * powerFactor;
      const excess = Math.max(0, hand.smoothedSpeed - 170) / 120;
      return (4.6 + excess * 3.8) * dt;
    }

    hand.motionMode = 'CONTROLLED';
    hand.itemAngle +=
      shortestAngleDelta(hand.itemAngle, polarAngle + tremorAngle) * (1 - Math.exp(-6.5 * dt));
    hand.intensity = clamp(hand.smoothedSpeed / 220, 0, 0.35) * powerFactor;
    return 0;
  },
};
