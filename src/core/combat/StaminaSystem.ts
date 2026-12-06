/**
 * ============================================================================
 * ARQUIVO: src/core/combat/StaminaSystem.ts
 * CAMADA: core/combat (Simulação Pura — Economia de Stamina e Fadiga de Pegada)
 * RESPONSABILIDADE: Gerenciar o fôlego do personagem (corrida, frenagem, golpes
 *                   e bloqueios):
 *                   - Tanque ampliado (160) para suportar duelos prolongados;
 *                   - Caminhar e movimentos lentos preservam/regeneram stamina;
 *                   - Correr e ataques intensos drenam stamina;
 *                   - Exigir demais já sem fôlego acumula fadiga de pegada
 *                     (gripOverload), podendo fazer o boneco soltar a arma ou
 *                     o escudo no chão!
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts
 * - Usado por: DualHandController.ts, CombatPhysics.ts, DuelOpponent.ts,
 *              PlayingScreen.ts
 * ============================================================================
 */

import { clamp } from '../math/MathUtils.ts';

export class StaminaSystem {
  public readonly max: number;
  public current: number;

  /** True quando o jogador gastou todo o fôlego e precisa recuperar o mínimo */
  public exhausted = false;

  /**
   * Acumulador de sobrecarga nas mãos quando o jogador insiste em forçar
   * golpes/movimentos intensos já sem fôlego (0..1 -> ao atingir 1, solta o item!).
   */
  public gripOverload = 0;

  /**
   * Multiplicador de resistência à queda de arma (1.0 normal; reduzido pela
   * Poção Vermelha na Etapa 6.6 para quase zerar a chance de soltar a arma!).
   */
  public dropSusceptibility = 1.0;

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
   * Consome stamina. Retorna false se o jogador estiver sem fôlego (zerado).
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
   * Registra sobrecarga de pegada quando o jogador continua exigindo das mãos
   * já estando exausto (ou muito próximo de zero).
   * Retorna true no instante em que a pegada falha e a arma/escudo deve cair!
   */
  public registerOverexertion(amount: number): boolean {
    if (!this.exhausted && this.current > this.max * 0.06) {
      return false;
    }

    this.gripOverload += amount * this.dropSusceptibility;
    if (this.gripOverload >= 1.0) {
      this.gripOverload = 0;
      return true;
    }
    return false;
  }

  /**
   * Atualiza o atraso de regeneração, a recuperação de fôlego e o alívio
   * da sobrecarga de pegada quando o jogador descansa.
   */
  public update(dt: number, isExertingEffort: boolean): void {
    if (!isExertingEffort || !this.exhausted) {
      this.gripOverload = Math.max(0, this.gripOverload - dt * 1.15);
    }

    if (isExertingEffort) {
      this.regenCooldown = this.regenDelaySeconds;
      return;
    }

    if (this.regenCooldown > 0) {
      this.regenCooldown = Math.max(0, this.regenCooldown - dt);
      return;
    }

    const rate = this.exhausted
      ? this.exhaustedRegenPerSec
      : this.normalRegenPerSec;
    this.current = clamp(this.current + rate * dt, 0, this.max);

    if (this.exhausted && this.current >= this.recoverExhaustionThreshold) {
      this.exhausted = false;
      this.gripOverload = 0;
    }
  }

  public getRatio(): number {
    return this.current / this.max;
  }

  public getPowerFactor(): number {
    return this.exhausted ? 0.56 : 1.0;
  }
}
