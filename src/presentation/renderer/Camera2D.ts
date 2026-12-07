/**
 * ============================================================================
 * ARQUIVO: src/presentation/renderer/Camera2D.ts
 * CAMADA: presentation/renderer (Câmera 2D de Acompanhamento)
 * RESPONSABILIDADE: Seguir suavemente a posição do jogador no mundo com
 *                   amortecimento independente de FPS e converter coordenadas
 *                   entre espaço do Mundo e espaço da Tela (já preparando
 *                   screenToWorld para o controle do mouse na Etapa 4).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts,
 *               src/core/math/Vector2.ts,
 *               src/core/world/WorldMap.ts
 * - Usado por: WorldRenderer.ts, StickmanRenderer.ts, PlayingScreen.ts
 * ============================================================================
 */

import { clamp, lerp } from '../../core/math/MathUtils.ts';
import { Vector2 } from '../../core/math/Vector2.ts';
import type { WorldMap } from '../../core/world/WorldMap.ts';

export class Camera2D {
  /** Centro atual da câmera em coordenadas de mundo */
  public readonly position = new Vector2(0, 0);

  /** Velocidade de acompanhamento exponencial (maior = mais colada no boneco) */
  private readonly followSpeed = 8.5;

  /**
   * Posiciona a câmera instantaneamente sobre um alvo (ex: ao entrar no jogo).
   */
  public snapTo(target: Vector2): void {
    this.position.set(target.x, target.y);
  }

  /**
   * Move a câmera suavemente em direção ao alvo respeitando os limites do mapa
   * (mantendo uma pequena folga nas bordas para o jogador enxergar o limite).
   */
  public follow(
    target: Vector2,
    dt: number,
    viewportWidth: number,
    viewportHeight: number,
    world: WorldMap,
  ): void {
    // Amortecimento exponencial: tem o mesmo "feeling" em 60Hz, 120Hz ou 144Hz
    const alpha = 1 - Math.exp(-this.followSpeed * dt);
    this.position.x = lerp(this.position.x, target.x, alpha);
    this.position.y = lerp(this.position.y, target.y, alpha);

    // Limita o enquadramento aos limites globais do mundo expandido (27 chunks!)
    const outerMargin = 140;
    const minCamX = world.minWorldX - outerMargin + viewportWidth * 0.5;
    const maxCamX = world.maxWorldX + outerMargin - viewportWidth * 0.5;
    const minCamY = world.minWorldY - outerMargin + viewportHeight * 0.5;
    const maxCamY = world.maxWorldY + outerMargin - viewportHeight * 0.5;

    this.position.x =
      minCamX < maxCamX ? clamp(this.position.x, minCamX, maxCamX) : (minCamX + maxCamX) * 0.5;
    this.position.y =
      minCamY < maxCamY ? clamp(this.position.y, minCamY, maxCamY) : (minCamY + maxCamY) * 0.5;
  }

  /**
   * Converte um ponto do Mundo (wx, wy) para coordenadas em pixels da Tela
   * escrevendo direto em `out` (zero alocação por frame!).
   */
  public worldToScreenInto(
    wx: number,
    wy: number,
    viewportWidth: number,
    viewportHeight: number,
    out: Vector2,
  ): Vector2 {
    return out.set(
      wx - this.position.x + viewportWidth * 0.5,
      wy - this.position.y + viewportHeight * 0.5,
    );
  }

  /**
   * Converte um ponto do Mundo (wx, wy) para coordenadas em pixels da Tela.
   */
  public worldToScreen(
    wx: number,
    wy: number,
    viewportWidth: number,
    viewportHeight: number,
  ): Vector2 {
    return new Vector2(
      wx - this.position.x + viewportWidth * 0.5,
      wy - this.position.y + viewportHeight * 0.5,
    );
  }

  /**
   * Converte um ponto da Tela (sx, sy) — ex: cursor do mouse — para o Mundo.
   */
  public screenToWorld(
    sx: number,
    sy: number,
    viewportWidth: number,
    viewportHeight: number,
  ): Vector2 {
    return new Vector2(
      sx - viewportWidth * 0.5 + this.position.x,
      sy - viewportHeight * 0.5 + this.position.y,
    );
  }
}
