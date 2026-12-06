/**
 * ============================================================================
 * ARQUIVO: src/core/combat/StaminaSystem.ts
 * CAMADA: core/combat (Simulação Pura — Economia de Stamina e Fadiga de 5s)
 * RESPONSABILIDADE: Gerenciar o fôlego do personagem (tanque 160) e a curva
 *                   progressiva de fadiga de pegada (gripOverload: 0 -> 1 ao
 *                   longo de pelo menos 5 segundos de esforço contínuo sem
 *                   fôlego):
 *                   - Durante os 5s, a mão vai ficando progressivamente mais
 *                     lenta e fraca (getPowerFactor() cai até 0.22);
 *                   - Só ao atingir 1.0 (5s exigindo sem fôlego) a pegada cede
 *                     e solta a arma/escudo no chão.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts
 * - Usado por: DualHandController.ts, CombatPhysics.ts, DuelOpponent.ts,
 *              PlayingScreen.ts
 * ============================================================================
 */

import { clamp, lerp } from '../math/MathUtils.ts';

/** Tempo mínimo (segundos) exigindo sem fôlego antes de a mão ceder e soltar a arma */
export const EXHAUSTION_DROP_DURATION_SEC = 5.0;

export class StaminaSystem {
  public readonly max: number;
  public current: number;

  /** True quando o jogador gastou todo o fôlego e precisa recuperar o mínimo */
  public exhausted = false;

  /**
   * Progresso de fadiga de pegada (0.0 -> 1.0 em 5 segundos de sobrecarga).
   * Usado para desacelerar a arma, reduzir força dos golpes, tremer a mão e
   * aumentar progressivamente o screen shake antes do drop!
   */
  public gripOverload = 0;

  /**
   * Multiplicador de suscetibilidade à queda de arma (1.0 normal; reduzido pela
   * Poção Vermelha na Etapa 6.6).
   */
  public dropSusceptibility = 1.0;

  /**
   * Multiplicador de regeneração de stamina (1.0 normal; elevado pela Poção Verde!).
   */
  public regenMultiplier = 1.0;

  /**
   * Regeneração contínua de stamina da Poção Verde de Vitalidade que funciona
   * MESMO enquanto o personagem corre ou golpeia!
   */
  public activeRegenPerSec = 0;

  /** Tempo restante antes de iniciar a regeneração após um esforço */
  private regenCooldown = 0;

  private readonly regenDelaySeconds = 0.5;
  private readonly normalRegenPerSec = 24;
  private readonly exhaustedRegenPerSec = 18;
  private readonly recoverExhaustionThreshold: number;

  constructor(maxStamina = 160) {
    this.max = maxStamina;
    this.current = maxStamina;
    this.recoverExhaustionThreshold = maxStamina * 0.24;
  }

  /**
   * Consome stamina. Retorna false se o jogador estiver sem fôlego.
   */
  public consume(amount: number): boolean {
    if (amount <= 0) {
      return !this.exhausted;
    }

    this.current = clamp(this.current - amount, 0, this.max);
    this.regenCooldown = this.regenDelaySeconds;

    if (this.current <= 0.01) {
      this.current = 0;
      this.exhausted = true;
      return false;
    }

    return true;
  }

  /**
   * Acumula sobrecarga de pegada (0 -> 1 ao longo de >= 5s) quando o jogador
   * continua exigindo já estando exausto.
   * Retorna true somente quando atingir 1.0 (hora de soltar o item!).
   */
  public registerOverexertion(fractionDelta: number): boolean {
    if (!this.exhausted && this.current > this.max * 0.05) {
      return false;
    }

    this.gripOverload = clamp(
      this.gripOverload + fractionDelta * this.dropSusceptibility,
      0,
      1.05,
    );

    if (this.gripOverload >= 1.0) {
      this.gripOverload = 0;
      return true;
    }
    return false;
  }

  /**
   * Atualiza o atraso de regeneração, recuperação de fôlego e alívio gradual
   * da sobrecarga de pegada quando o jogador deixa de forçar.
   */
  public update(dt: number, isExertingEffort: boolean): void {
    if (!isExertingEffort || !this.exhausted) {
      // Alivia gradualmente a tensão na mão quando o jogador dá uma folga
      this.gripOverload = Math.max(0, this.gripOverload - dt * 0.42);
    }

    if (isExertingEffort) {
      this.regenCooldown = this.regenDelaySeconds;
      // Poção Verde (Vitalidade): regenera stamina continuamente mesmo correndo/atacando!
      if (this.activeRegenPerSec > 0) {
        this.current = clamp(this.current + this.activeRegenPerSec * dt, 0, this.max);
        if (this.exhausted && this.current >= this.recoverExhaustionThreshold) {
          this.exhausted = false;
          this.gripOverload = 0;
        }
      }
      return;
    }

    if (this.regenCooldown > 0) {
      this.regenCooldown = Math.max(0, this.regenCooldown - dt);
      return;
    }

    const rate =
      (this.exhausted ? this.exhaustedRegenPerSec : this.normalRegenPerSec) *
      this.regenMultiplier;
    this.current = clamp(this.current + rate * dt, 0, this.max);

    if (this.exhausted && this.current >= this.recoverExhaustionThreshold) {
      this.exhausted = false;
      this.gripOverload = 0;
    }
  }

  public getRatio(): number {
    return this.current / this.max;
  }

  /**
   * Fator progressivo de velocidade e força das mãos:
   * - Saudável: 1.0 (100% ágil e forte);
   * - Exausto no início (gripOverload = 0): 0.68;
   * - Ao longo dos 5 segundos de sobrecarga (gripOverload -> 1): cai
   *   progressivamente até 0.22 (arma visivelmente lenta, pesada e sem força!).
   */
  public getPowerFactor(): number {
    if (!this.exhausted) {
      return 1.0;
    }
    return lerp(0.68, 0.22, clamp(this.gripOverload, 0, 1));
  }
}
