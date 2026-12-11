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

import type { GameEventBus } from '../../core/events/GameEventBus.ts';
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
   * Inscreve o ScreenShake no Event Bus para reagir automaticamente a impactos
   * de combate, combos de soco e queda de arma por exaustão!
   */
  public bindToEventBus(bus: GameEventBus): () => void {
    const unsubs = [
      bus.on('combat:event', (ev) => {
        if (ev.kind === 'SWORD_CLASH') {
          this.addTrauma(0.42 + ev.intensity * 0.48);
        } else if (ev.kind === 'SHIELD_BLOCK') {
          this.addTrauma(0.24 + ev.intensity * 0.25);
        } else if (ev.kind === 'BODY_HIT') {
          this.addTrauma(0.32 + ev.intensity * 0.28);
        } else if (ev.kind === 'PUNCH_HIT') {
          this.addTrauma(ev.intensity >= 0.92 ? 0.52 : 0.28 + ev.intensity * 0.22);
        }
      }),
      bus.on('player:punchSnap', ({ isCombo }) => {
        if (isCombo) {
          this.addTrauma(0.18);
        }
      }),
      bus.on('player:exhaustionDrop', () => {
        this.addTrauma(0.28);
      }),
      bus.on('player:sonicBoom', ({ intensity }) => {
        this.addTrauma(0.24 + intensity * 0.24);
      }),
      bus.on('weather:lightning', ({ intensity }) => {
        this.addTrauma(0.3 + intensity * 0.24);
      }),
    ];

    return () => {
      for (const unsub of unsubs) unsub();
    };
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
