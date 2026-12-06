/**
 * ============================================================================
 * ARQUIVO: src/core/combat/PotionEffectSystem.ts
 * CAMADA: core/combat (Simulação Pura — Atributos e Buffs das 4 Poções)
 * RESPONSABILIDADE: Gerenciar os efeitos ativos de cada poção bebida até o fim
 *                   (Etapa 6.6) sem acoplar com UI ou renderização:
 *                   - AZUL: Velocidade de movimentação (+45%);
 *                   - LARANJA: Velocidade das mãos (+65%) e força do golpe (+55%);
 *                   - VERMELHA: Força considerável (+75%), trajetória irrefreável
 *                     (espada não é interrompida em choques nem escudo) e baixa
 *                     chance de soltar a arma por exaustão;
 *                   - VERDE: Vitalidade e Virtude (cura imediata, +45 vida máx,
 *                     regeneração de vida/stamina acelerada e -25% dano sofrido).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/entities/Item.ts
 * - Usado por: PlayingScreen.ts, StickmanRenderer.ts
 * ============================================================================
 */

import type { PotionColor } from '../entities/Item.ts';

export interface ActivePotionBuff {
  readonly color: PotionColor;
  remaining: number;
  readonly duration: number;
}

export interface PotionModifiersSnapshot {
  /** Multiplicador de velocidade de caminhada/corrida (Azul) */
  moveSpeedMultiplier: number;
  /** Multiplicador de velocidade de resposta das mãos (Laranja) */
  handSpeedMultiplier: number;
  /** Multiplicador de força física nos choques e dano (Laranja + Vermelha) */
  attackForceMultiplier: number;
  /** Multiplicador de dano final dos golpes (Laranja + Vermelha) */
  damageMultiplier: number;
  /** True quando a trajetória da espada não pode ser interrompida (Vermelha) */
  unstoppableTrajectory: boolean;
  /** Suscetibilidade à queda de arma por exaustão (Vermelha reduz para 0.22!) */
  dropSusceptibility: number;
  /** Bônus de vida máxima enquanto Verde estiver ativa */
  maxHealthBonus: number;
  /** Regeneração extra de vida por segundo (Verde) */
  bonusHealthRegenPerSec: number;
  /** Multiplicador de regeneração de stamina (Verde) */
  staminaRegenMultiplier: number;
  /** Multiplicador de dano recebido (Verde reduz para 0.75 = +25% virtude/resistência) */
  incomingDamageMultiplier: number;
  /** Lista de buffs ativos para feedback visual diegético e bolinhas do HUD */
  activeBuffs: ActivePotionBuff[];
}

const BUFF_DURATIONS: Record<PotionColor, number> = {
  blue: 16,
  orange: 16,
  red: 16,
  green: 18,
};

export class PotionEffectSystem {
  private readonly timers: Record<PotionColor, number> = {
    blue: 0,
    orange: 0,
    red: 0,
    green: 0,
  };

  /**
   * Ativa (ou renova) o efeito da poção bebida completamente.
   */
  public applyPotion(color: PotionColor): void {
    this.timers[color] = BUFF_DURATIONS[color];
  }

  public update(dt: number): void {
    const colors: PotionColor[] = ['blue', 'orange', 'red', 'green'];
    for (const c of colors) {
      if (this.timers[c] > 0) {
        this.timers[c] = Math.max(0, this.timers[c] - dt);
      }
    }
  }

  public clearAll(): void {
    this.timers.blue = 0;
    this.timers.orange = 0;
    this.timers.red = 0;
    this.timers.green = 0;
  }

  public isActive(color: PotionColor): boolean {
    return this.timers[color] > 0.01;
  }

  public getModifiers(): PotionModifiersSnapshot {
    const blue = this.timers.blue > 0;
    const orange = this.timers.orange > 0;
    const red = this.timers.red > 0;
    const green = this.timers.green > 0;

    const activeBuffs: ActivePotionBuff[] = [];
    const order: PotionColor[] = ['blue', 'orange', 'red', 'green'];
    for (const c of order) {
      if (this.timers[c] > 0) {
        activeBuffs.push({
          color: c,
          remaining: this.timers[c],
          duration: BUFF_DURATIONS[c],
        });
      }
    }

    return {
      moveSpeedMultiplier: blue ? 1.45 : 1.0,
      handSpeedMultiplier: orange ? 1.68 : 1.0,
      attackForceMultiplier: (orange ? 1.55 : 1.0) * (red ? 1.75 : 1.0),
      damageMultiplier: (orange ? 1.38 : 1.0) * (red ? 1.35 : 1.0),
      unstoppableTrajectory: red,
      dropSusceptibility: red ? 0.22 : 1.0,
      maxHealthBonus: green ? 45 : 0,
      bonusHealthRegenPerSec: green ? 7.5 : 0,
      staminaRegenMultiplier: green ? 1.55 : 1.0,
      incomingDamageMultiplier: green ? 0.75 : 1.0,
      activeBuffs,
    };
  }
}
