/**
 * ============================================================================
 * ARQUIVO: src/presentation/effects/ScreenShake.ts
 * CAMADA: presentation/effects (Pós-Processamento Leve — Vibração da Tela)
 * RESPONSABILIDADE: Aplicar tremidas táteis de câmera (screen shake) proporcionais
 *                   à intensidade de choques de espada e impactos, respeitando
 *                   ao vivo o toggle settings.visuals.screenShake.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts,
 *               src/core/settings/GameSettings.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import { clamp } from '../../core/math/MathUtils.ts';
import type { GameSettings } from '../../core/settings/GameSettings.ts';

export class ScreenShake {
  private readonly settings: GameSettings;
  private trauma = 0;
  private elapsed = 0;

  public offsetX = 0;
  public offsetY = 0;

  constructor(settings: GameSettings) {
    this.settings = settings;
  }

  /**
   * Adiciona trauma (0..1) que decai rapidamente e produz vibração quadrática.
   */
  public addTrauma(amount: number): void {
    if (!this.settings.getSnapshot().visuals.screenShake) {
      return;
    }
    this.trauma = clamp(this.trauma + amount, 0, 1);
  }

  /**
   * Mantém um piso mínimo de tremor progressivo enquanto o personagem estiver
   * forçando a arma nos 5 segundos de fadiga antes do drop (respeita Settings!).
   */
  public applySustainedFloor(minTrauma: number): void {
    if (!this.settings.getSnapshot().visuals.screenShake) {
      return;
    }
    const clampedFloor = clamp(minTrauma, 0, 0.78);
    if (clampedFloor > this.trauma) {
      this.trauma = clampedFloor;
    }
  }

  public update(dt: number): void {
    this.elapsed += dt;
    const { visuals } = this.settings.getSnapshot();

    if (!visuals.screenShake || this.trauma <= 0.001) {
      this.trauma = 0;
      this.offsetX = 0;
      this.offsetY = 0;
      return;
    }

    // Decaimento rápido para impacto seco e responsivo (sem enjoo visual)
    this.trauma = Math.max(0, this.trauma - dt * 3.4);
    const shakeMag = this.trauma * this.trauma * 11.5;

    // Oscilação pseudo-orgânica de alta frequência
    this.offsetX = Math.sin(this.elapsed * 78) * shakeMag;
    this.offsetY = Math.cos(this.elapsed * 94 + 1.3) * shakeMag;
  }
}
