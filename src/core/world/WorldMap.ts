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

import type { PotionColor } from '../entities/Item.ts';
import { clamp } from '../math/MathUtils.ts';
import type { Vector2 } from '../math/Vector2.ts';

export interface LakeZone {
  readonly x: number;
  readonly y: number;
  readonly rx: number;
  readonly ry: number;
}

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
 * Flor colorida (Vermelha, Azul, Laranja) ou Arbusto/Grama Verde Densa (Verde)
 * no campo — reage ao vento/passos e pode ser CORTADA com a espada para cair
 * do talo como drop coletável (Etapa 6.7)!
 */
export interface WorldFlower {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly color: PotionColor;
  /** True para arbustos / grama mais densa e verde (fonte da Poção Verde!) */
  readonly isBush: boolean;
  readonly petalRadius: number;
  readonly stemHeight: number;
  readonly phase: number;

  /** True após cortada pela espada (mostra apenas o talo cortado até rebrotar) */
  cut: boolean;
  regrowTimer: number;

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

  /** Lago cristalino próximo à clareira inicial (para agachar e encher garrafas — Etapa 6.7!) */
  public readonly lake: LakeZone = {
    x: -225,
    y: 165,
    rx: 132,
    ry: 84,
  };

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
   * Retorna true se o ponto (x, y) estiver dentro do lago (com margem opcional).
   */
  public isPointInLake(x: number, y: number, margin = 0): boolean {
    const rx = Math.max(10, this.lake.rx + margin);
    const ry = Math.max(10, this.lake.ry + margin);
    const nx = (x - this.lake.x) / rx;
    const ny = (y - this.lake.y) / ry;
    return nx * nx + ny * ny <= 1;
  }

  /**
   * Retorna true quando o jogador está na margem do lago ao alcance de agachar
   * e mergulhar uma garrafa vazia na água!
   */
  public isNearLakeShore(x: number, y: number, reach = 56): boolean {
    return this.isPointInLake(x, y, reach);
  }

  /**
   * Atualiza o rebrote suave das flores e arbustos cortados no mundo contínuo.
   */
  public updateFlora(dt: number): void {
    for (let i = 0; i < this.flowers.length; i++) {
      const f = this.flowers[i];
      if (!f.cut) continue;
      f.regrowTimer -= dt;
      if (f.regrowTimer <= 0) {
        f.cut = false;
        f.regrowTimer = 0;
      }
    }
  }

  /**
   * Mantém qualquer entidade dentro das bordas físicas do campo inicial
   * e impede andar por cima do fundo do lago (mantendo livre toda a margem!).
   */
  public clampPosition(position: Vector2): void {
    const maxX = this.halfWidth - this.boundaryPadding;
    const maxY = this.halfHeight - this.boundaryPadding;
    position.x = clamp(position.x, -maxX, maxX);
    position.y = clamp(position.y, -maxY, maxY);

    // Impede entrar no miolo profundo do lago, empurrando suavemente para a margem
    const innerRx = this.lake.rx - 12;
    const innerRy = this.lake.ry - 9;
    const dx = position.x - this.lake.x;
    const dy = position.y - this.lake.y;
    const nx = dx / innerRx;
    const ny = dy / innerRy;
    const norm2 = nx * nx + ny * ny;
    if (norm2 < 1 && norm2 > 1e-6) {
      const inv = 1 / Math.sqrt(norm2);
      position.x = this.lake.x + nx * inv * innerRx;
      position.y = this.lake.y + ny * inv * innerRy;
    }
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
        const bx = cx + (rand() - 0.5) * 34;
        const by = cy + (rand() - 0.5) * 28;
        if (this.isPointInLake(bx, by, 14)) continue;

        blades.push({
          x: bx,
          y: by,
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

    // Etapa 6.7: 4 cores de flora cortável (Vermelha, Azul, Laranja + Arbusto Verde Denso!)
    // Primeiro garante um conjunto próximo à clareira inicial e à beira do lago para teste imediato:
    let nextFlowerId = 1;
    const starterFlora: Array<{ x: number; y: number; color: PotionColor }> = [
      { x: -95, y: 70, color: 'red' },
      { x: -128, y: 42, color: 'blue' },
      { x: -62, y: 120, color: 'orange' },
      { x: -135, y: 112, color: 'green' },
      { x: -345, y: 95, color: 'blue' },
      { x: -375, y: 175, color: 'green' },
      { x: -110, y: 268, color: 'orange' },
      { x: -245, y: 278, color: 'red' },
    ];

    const pushFlora = (x: number, y: number, color: PotionColor): void => {
      const isBush = color === 'green';
      flowers.push({
        id: nextFlowerId++,
        x,
        y,
        color,
        isBush,
        petalRadius: isBush ? 9.5 + rand() * 2.5 : 5.4 + rand() * 2.2,
        stemHeight: isBush ? 15 + rand() * 5 : 13 + rand() * 6,
        phase: rand() * Math.PI * 2,
        cut: false,
        regrowTimer: 0,
        bendX: 0,
        bendY: 0,
        velX: 0,
        velY: 0,
      });
    };

    for (const sf of starterFlora) {
      pushFlora(sf.x, sf.y, sf.color);
    }

    // +44 flores coloridas e arbustos verdes densos distribuídos por todo o campo
    const paletteCycle: PotionColor[] = ['red', 'blue', 'orange', 'green'];
    for (let f = 0; f < 44; f++) {
      let fx = 0;
      let fy = 0;
      for (let tries = 0; tries < 8; tries++) {
        fx = (rand() - 0.5) * (spanX - 80);
        fy = (rand() - 0.5) * (spanY - 80);
        if (!this.isPointInLake(fx, fy, 26)) break;
      }
      if (this.isPointInLake(fx, fy, 20)) continue;
      pushFlora(fx, fy, paletteCycle[f % paletteCycle.length]);
    }

    return { blades, flowers };
  }
}
