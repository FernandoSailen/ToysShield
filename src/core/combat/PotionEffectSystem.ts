/**
 * ============================================================================
 * ARQUIVO: src/core/combat/PotionEffectSystem.ts
 * CAMADA: core/combat (Simulação Pura — Alquimia Sem Limite & Sobrecarga)
 * RESPONSABILIDADE: Gerenciar efeitos de poções simples e fundidas SEM teto
 *                   rígido de doses:
 *                   - Até 3 doses (Poção Suprema): teto seguro sem penalidade;
 *                   - Acima de 3 doses (4+): poder continua escalando, porém
 *                     gera dreno constante de vida (overdoseHealthDrainPerSec)
 *                     que NUNCA mata o jogador, deixando-o vulnerável com 7 HP
 *                     (1 soco especial pode finalizá-lo!);
 *                   - Poção Verde (Vitalidade) luta ativamente contra essa perda
 *                     de vida (e regenera stamina mesmo correndo!), porém dura
 *                     4,5s MENOS que as outras poções para que no fim da fusão
 *                     a vitalidade acabe antes e deixe o corpo vulnerável!
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/entities/Item.ts
 * - Usado por: PlayingScreen.ts, StickmanRenderer.ts
 * ============================================================================
 */

import type { PotionColor, PotionFormula } from '../entities/Item.ts';

/** Piso de vulnerabilidade da sobrecarga: nunca mata, mas 1 soco especial (9 dmg) finaliza! */
export const OVERDOSE_MIN_HP = 7;
/** Diferença de duração para que a Vitalidade (Verde) acabe 8s antes das outras poções */
const VITALITY_SHORTER_BY_SEC = 8.0;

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
  /** Perda contínua de vida ao ultrapassar a Poção Suprema (4+ doses -> drena até 7 HP) */
  overdoseHealthDrainPerSec: number;
  /** True durante os pulsos tóxicos (ou 4.5s finais sem Verde) quando o veneno está vencendo */
  isToxicSpasmActive: boolean;
  incomingDamageMultiplier: number;
  activeBuffs: ActivePotionBuff[];
}

const ALL_COLORS: readonly PotionColor[] = ['blue', 'orange', 'red', 'green'];

function baseDurationForLevel(color: PotionColor, level: number): number {
  const capped = Math.min(8, Math.max(1, level));
  const standard = 40 + (capped - 1) * 10;
  return color === 'green' ? standard - VITALITY_SHORTER_BY_SEC : standard;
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
    green: 35.5,
  };

  private readonly levels: Record<PotionColor, number> = {
    blue: 0,
    orange: 0,
    red: 0,
    green: 0,
  };

  /**
   * Excesso máximo acima da Poção Suprema (> 3 doses) atingido no ciclo atual.
   * Persiste até o último efeito acabar para garantir que, nos 4.5s finais após
   * a Poção Verde expirar, o personagem caia para o piso vulnerável (7 HP)!
   */
  private peakOverdoseExcess = 0;
  /** Relógio contínuo do ciclo intermitente (Surto de Vitalidade <-> Espasmo Tóxico) */
  private tugOfWarClock = 0;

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
    overdoseHealthDrainPerSec: 0,
    isToxicSpasmActive: false,
    incomingDamageMultiplier: 1,
    activeBuffs: [],
  };

  public applyPotion(color: PotionColor, level = 1): void {
    const add = Math.max(1, Math.round(level));
    const newLevel = this.timers[color] > 0 ? this.levels[color] + add : add;
    const dur = baseDurationForLevel(color, newLevel);
    this.levels[color] = newLevel;
    this.durations[color] = dur;
    this.timers[color] = dur;
    this.syncOverdosePeak();
  }

  /**
   * Aplica todos os efeitos combinados de uma poção fundida (sem teto de doses!).
   * Garante que, quando há Verde junto com outras poções, as outras durem pelo
   * menos 4.5s a mais para que a Vitalidade acabe antes no final do efeito!
   */
  public applyFormula(formula: PotionFormula): void {
    const appliedNonGreen: PotionColor[] = [];
    let appliedGreen = false;

    for (let i = 0; i < ALL_COLORS.length; i++) {
      const c = ALL_COLORS[i];
      const dose = Math.max(0, Math.round(formula[c] ?? 0));
      if (dose <= 0) continue;

      const newLevel = this.timers[c] > 0 ? this.levels[c] + dose : dose;
      const dur = baseDurationForLevel(c, newLevel);
      this.levels[c] = newLevel;
      this.durations[c] = dur;
      this.timers[c] = dur;

      if (c === 'green') appliedGreen = true;
      else appliedNonGreen.push(c);
    }

    // Garante que as outras poções durem 4.5s a mais que a Poção Verde!
    if (appliedGreen && appliedNonGreen.length > 0) {
      const minOtherTimer = this.timers.green + VITALITY_SHORTER_BY_SEC;
      for (let i = 0; i < appliedNonGreen.length; i++) {
        const c = appliedNonGreen[i];
        if (this.timers[c] < minOtherTimer) {
          this.timers[c] = minOtherTimer;
          this.durations[c] = Math.max(this.durations[c], minOtherTimer);
        }
      }
    }

    this.syncOverdosePeak();
  }

  private syncOverdosePeak(): void {
    const totalActiveDoses =
      (this.timers.blue > 0 ? this.levels.blue : 0) +
      (this.timers.orange > 0 ? this.levels.orange : 0) +
      (this.timers.red > 0 ? this.levels.red : 0) +
      (this.timers.green > 0 ? this.levels.green : 0);

    if (totalActiveDoses > 3) {
      this.peakOverdoseExcess = Math.max(this.peakOverdoseExcess, totalActiveDoses - 3);
    }
  }

  public update(dt: number): void {
    let anyActive = false;
    for (let i = 0; i < ALL_COLORS.length; i++) {
      const c = ALL_COLORS[i];
      if (this.timers[c] > 0) {
        this.timers[c] = Math.max(0, this.timers[c] - dt);
        if (this.timers[c] <= 0) {
          this.levels[c] = 0;
        } else {
          anyActive = true;
        }
      }
    }

    if (!anyActive) {
      this.peakOverdoseExcess = 0;
      this.tugOfWarClock = 0;
    } else if (this.peakOverdoseExcess > 0) {
      this.tugOfWarClock += dt;
    }
  }

  public clearAll(): void {
    for (let i = 0; i < ALL_COLORS.length; i++) {
      const c = ALL_COLORS[i];
      this.timers[c] = 0;
      this.levels[c] = 0;
    }
    this.peakOverdoseExcess = 0;
    this.tugOfWarClock = 0;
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
    // Escalonamento sem teto (suavizado apenas nas velocidades para manter controle físico)
    m.moveSpeedMultiplier =
      bLvl > 0 ? 1 + 0.38 * Math.min(bLvl, 3) + 0.16 * Math.max(0, bLvl - 3) : 1.0;
    m.handSpeedMultiplier =
      oLvl > 0 ? 1 + 0.58 * Math.min(oLvl, 3) + 0.22 * Math.max(0, oLvl - 3) : 1.0;
    m.attackForceMultiplier =
      (oLvl > 0 ? 1 + 0.45 * oLvl : 1.0) * (rLvl > 0 ? 1 + 0.55 * rLvl : 1.0);
    m.damageMultiplier =
      (oLvl > 0 ? 1 + 0.3 * oLvl : 1.0) * (rLvl > 0 ? 1 + 0.28 * rLvl : 1.0);
    m.unstoppableTrajectory = rLvl > 0;
    m.dropSusceptibility = rLvl > 0 ? Math.max(0.03, 0.22 / rLvl) : 1.0;

    m.maxHealthBonus = gLvl * 45;
    m.staminaRegenMultiplier = gLvl > 0 ? 1 + 0.55 * gLvl : 1.0;
    m.activeStaminaRegenPerSec = gLvl * 9.5;
    m.incomingDamageMultiplier = gLvl > 0 ? Math.max(0.2, 1 / (1 + gLvl * 0.35)) : 1.0;

    // Sobrecarga Alquímica (> 3 doses) com INTERMITÊNCIA (Cabo-de-Guerra Vitalidade × Veneno):
    // - Enquanto Verde está ativo: alterna entre Surtos de Invencibilidade (Verde enche
    //   rápido a vida até o máximo!) e Espasmos Tóxicos breves (Veneno puxa a vida para
    //   um fio antes da Vitalidade devolver a vida cheia!). Quanto mais Verde, mais longo
    //   e dominante é o intervalo de invencibilidade!
    // - Nos 4.5s finais após o Verde acabar (gLvl === 0): sem Vitalidade para lutar de volta,
    //   o veneno drena direto até o piso vulnerável (7 HP)!
    if (this.peakOverdoseExcess > 0 && this.activeBuffsScratch.length > 0) {
      if (gLvl > 0) {
        const cycleDuration = 12.5;
        const phase = (this.tugOfWarClock % cycleDuration) / cycleDuration;
        // Quanto mais Poções Verdes, maior a janela de invencibilidade (64% -> 74% -> 82%!)
        const vitalityWindow = Math.min(0.84, 0.54 + gLvl * 0.1);

        if (phase < vitalityWindow) {
          // SURTO DE VITALIDADE: regeneração esmagadora devolve a vida cheia!
          m.bonusHealthRegenPerSec = 32 + gLvl * 26;
          m.overdoseHealthDrainPerSec = 0;
          m.isToxicSpasmActive = false;
        } else {
          // ESPASMO TÓXICO: veneno vence momentaneamente e puxa a vida para o fio!
          const spasmSec = Math.max(2.0, cycleDuration * (1 - vitalityWindow));
          const targetDropRate = (115 + gLvl * 35) / spasmSec;
          m.bonusHealthRegenPerSec = 0;
          m.overdoseHealthDrainPerSec = targetDropRate;
          m.isToxicSpasmActive = true;
        }
      } else {
        // Sem Verde (ou nos 8s finais após o Verde expirar): vulnerável em 7 HP!
        m.bonusHealthRegenPerSec = 0;
        m.overdoseHealthDrainPerSec = Math.max(24, 14 + this.peakOverdoseExcess * 7);
        m.isToxicSpasmActive = true;
      }
    } else {
      m.bonusHealthRegenPerSec = gLvl * 11.0;
      m.overdoseHealthDrainPerSec = 0;
      m.isToxicSpasmActive = false;
    }

    m.activeBuffs = this.activeBuffsScratch;
    return m;
  }
}
