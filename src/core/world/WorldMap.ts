/**
 * ============================================================================
 * ARQUIVO: src/core/world/WorldMap.ts
 * CAMADA: core/world (Simulação Pura — Mapa Inicial e Grade Espacial)
 * RESPONSABILIDADE: Definir as dimensões e limites físicos do campo inicial,
 *                   armazenar as hastes de grama e flores com seus estados
 *                   físicos de flexão (mola amortecida) e manter uma grade
 *                   espacial (Spatial Grid) para consultas ultra-rápidas ao
 *                   redor dos jogadores e da câmera.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts, src/core/math/Vector2.ts
 * - Usado por: Player.ts, WindField.ts, GrassSimulation.ts, Camera2D.ts,
 *              WorldRenderer.ts, PlayingScreen.ts
 * ============================================================================
 */

import { clamp } from '../math/MathUtils.ts';
import type { Vector2 } from '../math/Vector2.ts';

/**
 * Haste individual de grama no mundo, contendo forma base + estado físico
 * dinâmico de mola (bendX/bendY e velX/velY) atualizado pela GrassSimulation.
 */
export interface WorldGrassBlade {
  readonly x: number;
  readonly y: number;
  readonly height: number;
  readonly curve: number;
  readonly phase: number;
  readonly bright: boolean;
  /** Rigidez individual (varia levemente para movimento orgânico) */
  readonly stiffness: number;

  /** Deslocamento físico atual da ponta no eixo X (unidades de mundo) */
  bendX: number;
  /** Deslocamento físico atual da ponta no eixo Y (unidades de mundo) */
  bendY: number;
  /** Velocidade da mola no eixo X */
  velX: number;
  /** Velocidade da mola no eixo Y */
  velY: number;
}

/**
 * Flor no campo, também com estado físico de flexão para reagir ao vento
 * e à passagem dos jogadores.
 */
export interface WorldFlower {
  readonly x: number;
  readonly y: number;
  readonly petalRadius: number;
  readonly stemHeight: number;
  readonly phase: number;

  bendX: number;
  bendY: number;
  velX: number;
  velY: number;
}

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export class WorldMap {
  /** Metade da largura do campo (coordenadas X vão de -halfWidth a +halfWidth) */
  public readonly halfWidth: number;
  /** Metade da altura do campo (coordenadas Y vão de -halfHeight a +halfHeight) */
  public readonly halfHeight: number;
  /** Margem interna de segurança nas bordas do campo */
  public readonly boundaryPadding = 40;

  /** Tamanho de cada célula da grade espacial para acelerar física e desenho */
  public readonly cellSize = 140;

  public readonly grassBlades: WorldGrassBlade[];
  public readonly flowers: WorldFlower[];

  /** Índice espacial: chave "cx,cy" -> lista de hastes dentro daquela célula */
  private readonly grassGrid = new Map<string, WorldGrassBlade[]>();
  /** Índice espacial das flores */
  private readonly flowerGrid = new Map<string, WorldFlower[]>();

  constructor(width = 1800, height = 1350) {
    this.halfWidth = width * 0.5;
    this.halfHeight = height * 0.5;

    const generated = this.generateFlora();
    this.grassBlades = generated.blades;
    this.flowers = generated.flowers;
    this.buildSpatialIndex();
  }

  /**
   * Mantém qualquer entidade dentro das bordas físicas do campo inicial.
   */
  public clampPosition(position: Vector2): void {
    const maxX = this.halfWidth - this.boundaryPadding;
    const maxY = this.halfHeight - this.boundaryPadding;
    position.x = clamp(position.x, -maxX, maxX);
    position.y = clamp(position.y, -maxY, maxY);
  }

  /**
   * Percorre apenas as hastes de grama cujas células tocam o retângulo informado.
   * Fundamental para manter 60+ FPS tanto na interação com o corpo do jogador
   * quanto no frustum culling da câmera (sem alocar arrays temporários!).
   */
  public forEachGrassInRect(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    visitor: (blade: WorldGrassBlade) => void,
  ): void {
    const cMinX = Math.floor(minX / this.cellSize);
    const cMaxX = Math.floor(maxX / this.cellSize);
    const cMinY = Math.floor(minY / this.cellSize);
    const cMaxY = Math.floor(maxY / this.cellSize);

    for (let cy = cMinY; cy <= cMaxY; cy++) {
      for (let cx = cMinX; cx <= cMaxX; cx++) {
        const bucket = this.grassGrid.get(`${cx},${cy}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          visitor(bucket[i]);
        }
      }
    }
  }

  /**
   * Percorre apenas as flores dentro das células que tocam o retângulo informado.
   */
  public forEachFlowerInRect(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    visitor: (flower: WorldFlower) => void,
  ): void {
    const cMinX = Math.floor(minX / this.cellSize);
    const cMaxX = Math.floor(maxX / this.cellSize);
    const cMinY = Math.floor(minY / this.cellSize);
    const cMaxY = Math.floor(maxY / this.cellSize);

    for (let cy = cMinY; cy <= cMaxY; cy++) {
      for (let cx = cMinX; cx <= cMaxX; cx++) {
        const bucket = this.flowerGrid.get(`${cx},${cy}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          visitor(bucket[i]);
        }
      }
    }
  }

  private buildSpatialIndex(): void {
    for (const blade of this.grassBlades) {
      const key = `${Math.floor(blade.x / this.cellSize)},${Math.floor(blade.y / this.cellSize)}`;
      let bucket = this.grassGrid.get(key);
      if (!bucket) {
        bucket = [];
        this.grassGrid.set(key, bucket);
      }
      bucket.push(blade);
    }

    for (const flower of this.flowers) {
      const key = `${Math.floor(flower.x / this.cellSize)},${Math.floor(flower.y / this.cellSize)}`;
      let bucket = this.flowerGrid.get(key);
      if (!bucket) {
        bucket = [];
        this.flowerGrid.set(key, bucket);
      }
      bucket.push(flower);
    }
  }

  private generateFlora(): {
    blades: WorldGrassBlade[];
    flowers: WorldFlower[];
  } {
    const rand = createSeededRandom(9137);
    const blades: WorldGrassBlade[] = [];
    const flowers: WorldFlower[] = [];

    const spanX = this.halfWidth * 2 - 60;
    const spanY = this.halfHeight * 2 - 60;

    // ~540 tufos espalhados (~2.150 hastes orgânicas no campo inicial)
    for (let cluster = 0; cluster < 540; cluster++) {
      const cx = (rand() - 0.5) * spanX;
      const cy = (rand() - 0.5) * spanY;
      const isBrightCluster = rand() > 0.85;
      const count = 3 + Math.floor(rand() * 3);

      for (let b = 0; b < count; b++) {
        blades.push({
          x: cx + (rand() - 0.5) * 34,
          y: cy + (rand() - 0.5) * 28,
          height: 11 + rand() * 14,
          curve: (rand() - 0.35) * 13,
          phase: rand() * Math.PI * 2,
          bright: isBrightCluster && b % 2 === 0,
          stiffness: 0.82 + rand() * 0.36,
          bendX: 0,
          bendY: 0,
          velX: 0,
          velY: 0,
        });
      }
    }

    // 32 flores vermelhas de miolo amarelo espalhadas pelo campo
    for (let f = 0; f < 32; f++) {
      flowers.push({
        x: (rand() - 0.5) * (spanX - 80),
        y: (rand() - 0.5) * (spanY - 80),
        petalRadius: 4.5 + rand() * 2.2,
        stemHeight: 12 + rand() * 6,
        phase: rand() * Math.PI * 2,
        bendX: 0,
        bendY: 0,
        velX: 0,
        velY: 0,
      });
    }

    return { blades, flowers };
  }
}
