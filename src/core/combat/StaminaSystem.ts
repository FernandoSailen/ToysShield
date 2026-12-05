/**
 * ============================================================================
 * ARQUIVO: src/core/combat/StaminaSystem.ts
 * CAMADA: core/combat (Simulação Pura — Economia de Stamina)
 * RESPONSABILIDADE: Gerenciar o recurso de Stamina do jogador conforme a regra
 *                   tática do ToysShield:
 *                   - Movimentos lentos e estratégicos preservam 100% da stamina;
 *                   - Estocadas lineares consomem pouca stamina;
 *                   - Giros frenéticos drenam stamina rapidamente;
 *                   - Se zerar, entra em breve estado de exaustão até recuperar
 *                     o mínimo para atacar em força plena novamente.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts
 * - Usado por: DualHandController.ts, PlayingScreen.ts
 * ============================================================================
 */

import { clamp } from '../math/MathUtils.ts';

export class StaminaSystem {
  public readonly max: number;
  public current: number;

  /** True quando o jogador gastou tudo e precisa recuperar o limiar mínimo */
  public exhausted = false;

  /** Tempo restante antes de iniciar a regeneração após um esforço intenso */
  private regenCooldown = 0;

  private readonly regenDelaySeconds = 0.45;
  private readonly normalRegenPerSec = 26;
  private readonly exhaustedRegenPerSec = 19;
  private readonly recoverExhaustionThreshold = 25;

  constructor(maxStamina = 100) {
    this.max = maxStamina;
    this.current = maxStamina;
  }

  /**
   * Consome uma quantidade de stamina (ex: giro rápido, estocada ou bloqueio).
   * Retorna false se o jogador estiver sem fôlego.
   */
  public consume(amount: number): boolean {
    if (amount <= 0) {
      return true;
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
   * Atualiza o atraso e a regeneração natural da stamina em dt segundos.
   *
   * @param dt Delta de tempo em segundos
   * @param isExertingEffort True se alguma mão gastou stamina neste frame
   */
  public update(dt: number, isExertingEffort: boolean): void {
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
    }
  }

  /**
   * Retorna a fração atual de stamina (0.0 a 1.0) para o HUD e multiplicadores.
   */
  public getRatio(): number {
    return this.current / this.max;
  }

  /**
   * Multiplicador de firmeza/velocidade das mãos: cai levemente durante exaustão
   * para punir o giro frenético sem controle.
   */
  public getPowerFactor(): number {
    return this.exhausted ? 0.52 : 1.0;
  }
}
