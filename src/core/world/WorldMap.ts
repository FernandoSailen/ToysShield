/**
 * ============================================================================
 * ARQUIVO: src/core/world/WorldMap.ts
 * CAMADA: core/world (Simulação Pura — Mapa Inicial)
 * RESPONSABILIDADE: Definir as dimensões do campo inicial pequeno, seus limites
 *                   físicos e a distribuição determinística de tufos de grama
 *                   e flores em coordenadas de mundo (preparado para a Etapa 3
 *                   onde a grama reagirá à passagem física do jogador).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts, src/core/math/Vector2.ts
 * - Usado por: Player.ts, Camera2D.ts, WorldRenderer.ts, PlayingScreen.ts
 * ============================================================================
 */

import { clamp } from '../math/MathUtils.ts';
import type { Vector2 } from '../math/Vector2.ts';

export interface WorldGrassBlade {
  x: number;
  y: number;
  height: number;
  curve: number;
  phase: number;
  bright: boolean;
}

export interface WorldFlower {
  x: number;
  y: number;
  petalRadius: number;
  stemHeight: number;
  phase: number;
}

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export class WorldMap {
  /** Largura total do campo inicial (coordenadas vão de -halfWidth a +halfWidth) */
  public readonly halfWidth: number;
  /** Altura total do campo inicial (coordenadas vão de -halfHeight a +halfHeight) */
  public readonly halfHeight: number;
  /** Margem interna para impedir que o personagem encoste fora da borda desenhada */
  public readonly boundaryPadding = 40;

  public readonly grassBlades: readonly WorldGrassBlade[];
  public readonly flowers: readonly WorldFlower[];

  constructor(width = 1800, height = 1350) {
    this.halfWidth = width * 0.5;
    this.halfHeight = height * 0.5;

    const generated = this.generateFlora();
    this.grassBlades = generated.blades;
    this.flowers = generated.flowers;
  }

  /**
   * Garante que uma posição no mundo permaneça dentro dos limites do campo.
   */
  public clampPosition(position: Vector2): void {
    const maxX = this.halfWidth - this.boundaryPadding;
    const maxY = this.halfHeight - this.boundaryPadding;
    position.x = clamp(position.x, -maxX, maxX);
    position.y = clamp(position.y, -maxY, maxY);
  }

  /**
   * Gera tufos de grama e flores vermelhas de miolo amarelo em coordenadas fixas
   * do mundo, seguindo a estética das referências de Ambiente.
   */
  private generateFlora(): {
    blades: WorldGrassBlade[];
    flowers: WorldFlower[];
  } {
    const rand = createSeededRandom(9137);
    const blades: WorldGrassBlade[] = [];
    const flowers: WorldFlower[] = [];

    const spanX = this.halfWidth * 2 - 60;
    const spanY = this.halfHeight * 2 - 60;

    // 460 tufos espalhados pelo campo (~1.800 hastes no mapa inteiro, mas o
    // WorldRenderer só desenha as visíveis na câmera -> super leve!)
    for (let cluster = 0; cluster < 460; cluster++) {
      const cx = (rand() - 0.5) * spanX;
      const cy = (rand() - 0.5) * spanY;
      const isBrightCluster = rand() > 0.86;
      const count = 3 + Math.floor(rand() * 3);

      for (let b = 0; b < count; b++) {
        blades.push({
          x: cx + (rand() - 0.5) * 34,
          y: cy + (rand() - 0.5) * 28,
          height: 10 + rand() * 14,
          curve: (rand() - 0.35) * 14,
          phase: rand() * Math.PI * 2,
          bright: isBrightCluster && b % 2 === 0,
        });
      }
    }

    // 28 flores vermelhas de miolo amarelo espalhadas de forma orgânica
    for (let f = 0; f < 28; f++) {
      flowers.push({
        x: (rand() - 0.5) * (spanX - 80),
        y: (rand() - 0.5) * (spanY - 80),
        petalRadius: 4.5 + rand() * 2.2,
        stemHeight: 11 + rand() * 6,
        phase: rand() * Math.PI * 2,
      });
    }

    return { blades, flowers };
  }
}
