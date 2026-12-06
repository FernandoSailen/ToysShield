/**
 * ============================================================================
 * ARQUIVO: src/core/combat/hand-strategies/PotionAndUtilityStrategy.ts
 * CAMADA: core/combat/hand-strategies (Simulação Pura — Strategy Poções/Garrafas)
 * RESPONSABILIDADE: Controlar a inclinação da poção até a boca ao levantar o
 *                   mouse (DRINKING) e o manuseio de garrafas/flores/água.
 * ============================================================================
 */

import { clamp, shortestAngleDelta } from '../../math/MathUtils.ts';
import type { HandBehaviorStrategy, HandStepContext } from './HandBehaviorStrategy.ts';

export const PotionHandStrategy: HandBehaviorStrategy = {
  supportedKinds: ['POTION'],

  getBaseFollowRate(): number {
    return 28;
  },

  stepActive(ctx: HandStepContext): number {
    const { hand, dt, polarAngle } = ctx;
    const raiseTarget = clamp((-hand.currentY - 8) / 34, 0, 1);
    hand.drinkTilt += (raiseTarget - hand.drinkTilt) * (1 - Math.exp(-12 * dt));

    hand.itemAngle += shortestAngleDelta(hand.itemAngle, polarAngle) * (1 - Math.exp(-14 * dt));
    hand.intensity = 0;

    if (hand.drinkTilt >= 0.56 && hand.potionFill > 0.001) {
      hand.isDrinking = true;
      hand.motionMode = 'DRINKING';
      hand.potionFill = Math.max(0, hand.potionFill - dt / 1.45);
      if (hand.potionFill <= 0.001) {
        hand.potionFill = 0;
        hand.isDrinking = false;
        const color = hand.equippedPotionColor ?? 'green';
        hand.justFinishedPotionColor = color;
        hand.justFinishedPotionFormula = hand.equippedPotionFormula ?? { [color]: 1 };
      }
    } else {
      hand.isDrinking = false;
      hand.motionMode = 'CONTROLLED';
    }
    return 0;
  },
};

export const UtilityHandStrategy: HandBehaviorStrategy = {
  supportedKinds: ['BOTTLE_EMPTY', 'BOTTLE_WATER', 'FLOWER'],

  getBaseFollowRate(): number {
    return 28;
  },

  stepActive(ctx: HandStepContext): number {
    const { hand, dt, polarAngle } = ctx;
    hand.itemAngle += shortestAngleDelta(hand.itemAngle, polarAngle) * (1 - Math.exp(-16 * dt));
    hand.intensity = 0;
    hand.motionMode = hand.isFillingWater ? 'FILLING_WATER' : 'CONTROLLED';
    return 0;
  },
};
