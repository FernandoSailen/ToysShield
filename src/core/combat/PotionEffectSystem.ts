/**
 * ============================================================================
 * ARQUIVO: src/core/combat/PotionEffectSystem.ts
 * CAMADA: core/combat (Simulação Pura — Buffs das Poções & Fusões Nível 1..3)
 * RESPONSABILIDADE: Gerenciar os efeitos ativos de poções simples e fundidas
 *                   (Passo 6.9.3), com durações generosas (40s / 52s / 64s),
 *                   escalonamento linear por número de flores/doses (1..3) e
 *                   regeneração contínua de stamina da Poção Verde MESMO
 *                   correndo ou golpeando!
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/entities/Item.ts
 * - Usado por: PlayingScreen.ts, StickmanRenderer.ts
 * ============================================================================
 */

import type { PotionColor, PotionFormula } from '../entities/Item.ts';

export interface ActivePotionBuff {
  readonly color: PotionColor;
  level: number;
  remaining: number;
  duration: number;
}

export interface PotionModifiersSnapshot {
  moveSpeedMultiplier: number;
  handSpeedMultiplier: number;
  attackForceMultiplier: number;
  damageMultiplier: number;
  unstoppableTrajectory: boolean;
  dropSusceptibility: number;
  maxHealthBonus: number;
  bonusHealthRegenPerSec: number;
  staminaRegenMultiplier: number;
  /** Regeneração contínua de stamina da Poção Verde MESMO correndo/atacando! */
  activeStaminaRegenPerSec: number;
  incomingDamageMultiplier: number;
  activeBuffs: ActivePotionBuff[];
}

const ALL_COLORS: readonly PotionColor[] = ['blue', 'orange', 'red', 'green'];

function durationForLevel(level: number): number {
  if (level >= 3) return 64;
  if (level === 2) return 52;
  return 40;
}

export class PotionEffectSystem {
  private readonly timers: Record<PotionColor, number> = {
    blue: 0,
    orange: 0,
    red: 0,
    green: 0,
  };

  private readonly durations: Record<PotionColor, number> = {
    blue: 40,
    orange: 40,
    red: 40,
    green: 40,
  };

  private readonly levels: Record<PotionColor, number> = {
    blue: 0,
    orange: 0,
    red: 0,
    green: 0,
  };

  /** Buffers reutilizados (zero alocação por frame!) */
  private readonly activeBuffsScratch: ActivePotionBuff[] = [];
  private readonly modifiersScratch: PotionModifiersSnapshot = {
    moveSpeedMultiplier: 1,
    handSpeedMultiplier: 1,
    attackForceMultiplier: 1,
    damageMultiplier: 1,
    unstoppableTrajectory: false,
    dropSusceptibility: 1,
    maxHealthBonus: 0,
    bonusHealthRegenPerSec: 0,
    staminaRegenMultiplier: 1,
    activeStaminaRegenPerSec: 0,
    incomingDamageMultiplier: 1,
    activeBuffs: [],
  };

  public applyPotion(color: PotionColor, level = 1): void {
    const clampedLevel = Math.min(3, Math.max(1, Math.round(level)));
    const newLevel = Math.max(this.levels[color], clampedLevel);
    const dur = durationForLevel(newLevel);
    this.levels[color] = newLevel;
    this.durations[color] = dur;
    this.timers[color] = dur;
  }

  /**
   * Aplica todos os efeitos combinados de uma poção fundida (flores/frascos)!
   */
  public applyFormula(formula: PotionFormula): void {
    for (let i = 0; i < ALL_COLORS.length; i++) {
      const c = ALL_COLORS[i];
      const dose = formula[c] ?? 0;
      if (dose > 0) {
        this.applyPotion(c, dose);
      }
    }
  }

  public update(dt: number): void {
    for (let i = 0; i < ALL_COLORS.length; i++) {
      const c = ALL_COLORS[i];
      if (this.timers[c] > 0) {
        this.timers[c] = Math.max(0, this.timers[c] - dt);
        if (this.timers[c] <= 0) {
          this.levels[c] = 0;
        }
      }
    }
  }

  public clearAll(): void {
    for (let i = 0; i < ALL_COLORS.length; i++) {
      const c = ALL_COLORS[i];
      this.timers[c] = 0;
      this.levels[c] = 0;
    }
  }

  public getModifiers(): PotionModifiersSnapshot {
    const bLvl = this.timers.blue > 0 ? this.levels.blue : 0;
    const oLvl = this.timers.orange > 0 ? this.levels.orange : 0;
    const rLvl = this.timers.red > 0 ? this.levels.red : 0;
    const gLvl = this.timers.green > 0 ? this.levels.green : 0;

    this.activeBuffsScratch.length = 0;
    for (let i = 0; i < ALL_COLORS.length; i++) {
      const c = ALL_COLORS[i];
      if (this.timers[c] > 0) {
        this.activeBuffsScratch.push({
          color: c,
          level: this.levels[c],
          remaining: this.timers[c],
          duration: this.durations[c],
        });
      }
    }

    const m = this.modifiersScratch;
    // Escalonamento linear claro por nível de fusão (1, 2 ou 3 flores!)
    m.moveSpeedMultiplier = bLvl > 0 ? 1 + 0.38 * bLvl : 1.0;
    m.handSpeedMultiplier = oLvl > 0 ? 1 + 0.58 * oLvl : 1.0;
    m.attackForceMultiplier =
      (oLvl > 0 ? 1 + 0.45 * oLvl : 1.0) * (rLvl > 0 ? 1 + 0.55 * rLvl : 1.0);
    m.damageMultiplier =
      (oLvl > 0 ? 1 + 0.3 * oLvl : 1.0) * (rLvl > 0 ? 1 + 0.28 * rLvl : 1.0);
    m.unstoppableTrajectory = rLvl > 0;
    m.dropSusceptibility = rLvl >= 3 ? 0.05 : rLvl === 2 ? 0.12 : rLvl === 1 ? 0.22 : 1.0;

    m.maxHealthBonus = gLvl * 45;
    m.bonusHealthRegenPerSec = gLvl * 8.0;
    m.staminaRegenMultiplier = gLvl > 0 ? 1 + 0.55 * gLvl : 1.0;
    // Poção Verde regenera stamina continuamente MESMO enquanto corre ou ataca!
    m.activeStaminaRegenPerSec = gLvl * 9.5;
    m.incomingDamageMultiplier =
      gLvl >= 3 ? 0.45 : gLvl === 2 ? 0.6 : gLvl === 1 ? 0.75 : 1.0;
    m.activeBuffs = this.activeBuffsScratch;
    return m;
  }
}
