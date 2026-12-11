/**
 * ============================================================================
 * ARQUIVO: src/core/world/WorldMap.ts
 * CAMADA: core/world (Simulação Pura — Mundo Expandido em 27 Chunks + Grade Espacial)
 * RESPONSABILIDADE: Gerenciar o mundo aberto em 3 regiões escalonadas 3×3
 *                   (27 chunks de 1800×1350 px cada), com:
 *                   - Geração preguiçosa (lazy) e determinística por chunk;
 *                   - Múltiplos lagos (Lago 1 redondo na Região 1 + Grande Lago
 *                     curvo em L na Região 3) interativos para encher garrafas;
 *                   - Bosques de pinheiros com colisão sólida no tronco;
 *                   - Fronteiras não-retangulares precisas acompanhando o recorte
 *                     real dos 27 chunks;
 *                   - Grade espacial (Spatial Grid) para consultas O(1) na bolha
 *                     ativa da câmera (60+ FPS constantes independente do tamanho!).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts, src/core/math/Vector2.ts
 * - Usado por: Player.ts, WindField.ts, GrassSimulation.ts, Camera2D.ts,
 *              WorldRenderer.ts, WorldInteractionController.ts, PlayingScreen.ts
 * ============================================================================
 */

import type { PotionColor } from '../entities/Item.ts';
import { clamp } from '../math/MathUtils.ts';
import type { Vector2 } from '../math/Vector2.ts';

export const CHUNK_WIDTH = 1800;
export const CHUNK_HEIGHT = 1350;

export interface LakeZone {
  readonly x: number;
  readonly y: number;
  readonly rx: number;
  readonly ry: number;
}

/**
 * Pack 10/15 — Cabana 2.5D de madeira de NPC (rotacionável em 360° pela câmera orbital!).
 */
export interface WorldCabin {
  readonly id: number;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly halfW: number;
  readonly halfD: number;
  readonly wallH: number;
  readonly roofH: number;
  readonly region: 1 | 2 | 3;
}

export type PineTreeState = 'STANDING' | 'FALLING' | 'FALLEN_WITH_LEAVES' | 'STUMP_ONLY';

/**
 * Pinheiro artesanal do mundo: tronco sólido + copa em perspectiva 2.5D (Y-sorted),
 * totalmente interativo com o Machado no Pack 8/13 (corte -> queda -> folhas -> tronco!).
 */
export interface WorldPineTree {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
  readonly trunkRadius: number;
  readonly swayPhase: number;
  readonly isBorderTree: boolean;
  state: PineTreeState;
  hp: number;
  maxHp: number;
  /** Lado do entalhe triangular no tronco (-1 = esquerda, +1 = direita) */
  notchDir: 1 | -1;
  /** Segundos sem receber machadadas: após 10s sem bater, a árvore regenera de volta ao normal! */
  lastChoppedTimer: number;
  /** True enquanto está regenerando o entalhe após 10s sem golpes */
  isRegenerating: boolean;
  /** 3 sessões independentes de folhas na árvore caída (cada uma precisa de 10 ataques completos!) */
  tierHp: [number, number, number];
  hitShakeTimer: number;
  fallDir: 1 | -1;
  fallProgress: number;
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
  readonly stiffness: number;

  bendX: number;
  bendY: number;
  velX: number;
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
  readonly isBush: boolean;
  readonly petalRadius: number;
  readonly stemHeight: number;
  readonly phase: number;

  cut: boolean;
  regrowTimer: number;

  bendX: number;
  bendY: number;
  velX: number;
  velY: number;
}

export interface WorldChunk {
  readonly cx: number;
  readonly cy: number;
  readonly key: string;
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly regionIndex: 1 | 2 | 3;
  readonly grassBlades: WorldGrassBlade[];
  readonly flowers: WorldFlower[];
  readonly pineTrees: WorldPineTree[];
}

interface PineGroveSpec {
  /** Posição normalizada dentro do chunk (0..1) */
  readonly u: number;
  readonly v: number;
  readonly count: number;
  readonly spreadX: number;
  readonly spreadY: number;
}

/**
 * Definição fiel dos 27 chunks escalonados (3 regiões de 3×3) desenhados pelo jogador:
 * - Região 1 (Noroeste): cx 0..2, cy 0..2  [Origem (0,0) no centro do chunk (1,1)]
 * - Região 2 (Centro):   cx 3..5, cy 1..3
 * - Região 3 (Sudeste):  cx 6..8, cy 2..4
 */
const VALID_CHUNK_COORDS: ReadonlyArray<readonly [number, number, 1 | 2 | 3]> = [
  // Região 1 (Noroeste)
  [0, 0, 1], [1, 0, 1], [2, 0, 1],
  [0, 1, 1], [1, 1, 1], [2, 1, 1],
  [0, 2, 1], [1, 2, 1], [2, 2, 1],
  // Região 2 (Centro — deslocada 1 linha para baixo)
  [3, 1, 2], [4, 1, 2], [5, 1, 2],
  [3, 2, 2], [4, 2, 2], [5, 2, 2],
  [3, 3, 2], [4, 3, 2], [5, 3, 2],
  // Região 3 (Sudeste — deslocada mais 1 linha para baixo)
  [6, 2, 3], [7, 2, 3], [8, 2, 3],
  [6, 3, 3], [7, 3, 3], [8, 3, 3],
  [6, 4, 3], [7, 4, 3], [8, 4, 3],
];

/** Bosques de pinheiros posicionados fielmente conforme o mapa desenhado */
const CHUNK_PINE_GROVES: Readonly<Record<string, readonly PineGroveSpec[]>> = {
  '0,0': [{ u: 0.16, v: 0.18, count: 2, spreadX: 90, spreadY: 70 }],
  '2,0': [{ u: 0.72, v: 0.28, count: 6, spreadX: 280, spreadY: 220 }],
  '0,1': [{ u: 0.18, v: 0.72, count: 4, spreadX: 200, spreadY: 160 }],
  '2,1': [{ u: 0.72, v: 0.62, count: 6, spreadX: 280, spreadY: 240 }],
  '1,2': [{ u: 0.56, v: 0.42, count: 6, spreadX: 320, spreadY: 220 }],
  '3,1': [{ u: 0.52, v: 0.76, count: 6, spreadX: 320, spreadY: 230 }],
  '4,1': [
    { u: 0.14, v: 0.56, count: 5, spreadX: 240, spreadY: 200 },
    { u: 0.62, v: 0.74, count: 4, spreadX: 220, spreadY: 180 },
  ],
  '3,2': [{ u: 0.44, v: 0.68, count: 7, spreadX: 340, spreadY: 260 }],
  '3,3': [{ u: 0.46, v: 0.62, count: 6, spreadX: 320, spreadY: 240 }],
  '5,3': [{ u: 0.66, v: 0.58, count: 6, spreadX: 300, spreadY: 220 }],
  '6,2': [{ u: 0.26, v: 0.46, count: 2, spreadX: 110, spreadY: 90 }],
  '7,2': [{ u: 0.64, v: 0.46, count: 6, spreadX: 300, spreadY: 210 }],
  '6,4': [{ u: 0.62, v: 0.56, count: 6, spreadX: 280, spreadY: 240 }],
  '8,4': [{ u: 0.72, v: 0.66, count: 6, spreadX: 280, spreadY: 220 }],
};

function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export class WorldMap {
  public readonly chunkWidth = CHUNK_WIDTH;
  public readonly chunkHeight = CHUNK_HEIGHT;
  /** Limites globais da caixa envolvente dos 27 chunks (compatibilidade + referência) */
  public readonly minWorldX = -CHUNK_WIDTH * 1.5; // -2700 (cx=0 left)
  public readonly maxWorldX = CHUNK_WIDTH * 7.5; // +13500 (cx=8 right)
  public readonly minWorldY = -CHUNK_HEIGHT * 1.5; // -2025 (cy=0 top)
  public readonly maxWorldY = CHUNK_HEIGHT * 3.5; // +4725 (cy=4 bottom)
  public readonly halfWidth = CHUNK_WIDTH * 0.5;
  public readonly halfHeight = CHUNK_HEIGHT * 0.5;
  public readonly boundaryPadding = 40;

  /** Tamanho de cada célula da grade espacial para acelerar física e desenho O(1) */
  public readonly cellSize = 140;

  /**
   * Todos os lobos de água do mundo:
   * - Lago 1 (Região 1, chunk (1,0)): lago redondo cristalino no norte da clareira inicial!
   * - Lago 2 (Região 3, chunks (7,3)-(7,4)): grande lago orgânico em formato de bumerangue/lua!
   */
  public readonly lakes: readonly LakeZone[] = [
    // Lago 1 (chunk 1,0 — centro em x≈0, y≈-1350)
    { x: -30, y: -1290, rx: 250, ry: 165 },
    { x: 200, y: -1320, rx: 95, ry: 72 },
    // Lago 2 (chunks 7,3 e 7,4 — centro em x≈10800, y≈2700..4050)
    { x: 10760, y: 2740, rx: 245, ry: 155 },
    { x: 11020, y: 3000, rx: 185, ry: 210 },
    { x: 10980, y: 3420, rx: 195, ry: 215 },
    { x: 10640, y: 3680, rx: 280, ry: 180 },
  ];

  /** Referência de compatibilidade ao lago principal da Região 1 */
  public readonly lake: LakeZone = this.lakes[0];

  /** Pack 10/15 — Cabanas 2.5D de NPCs distribuídas pelas 3 regiões do mapa! */
  public readonly cabins: readonly WorldCabin[] = [
    { id: 1, name: 'Cabana da Clareira', x: 360, y: -180, halfW: 68, halfD: 52, wallH: 56, roofH: 40, region: 1 },
    { id: 2, name: 'Cabana do Veterano', x: 5400, y: 1180, halfW: 74, halfD: 56, wallH: 60, roofH: 44, region: 2 },
    { id: 3, name: 'Cabana da Beira-Lago', x: 10320, y: 2660, halfW: 72, halfD: 54, wallH: 58, roofH: 42, region: 3 },
  ];

  /** Mapa de validade dos 27 chunks ("cx,cy" -> região 1|2|3) */
  private readonly validChunkRegion = new Map<string, 1 | 2 | 3>();
  /** Cache preguiçoso (lazy) dos chunks já gerados */
  private readonly loadedChunks = new Map<string, WorldChunk>();
  /** Índice espacial global (populado sob demanda conforme cada chunk carrega) */
  private readonly grassGrid = new Map<string, WorldGrassBlade[]>();
  private readonly flowerGrid = new Map<string, WorldFlower[]>();
  private readonly treeGrid = new Map<string, WorldPineTree[]>();
  /** Lista enxuta apenas de flores atualmente cortadas (rebrote O(cutCount)!) */
  private readonly cutFlowers: WorldFlower[] = [];

  private nextFlowerId = 1;

  constructor() {
    for (const [cx, cy, region] of VALID_CHUNK_COORDS) {
      this.validChunkRegion.set(`${cx},${cy}`, region);
    }
    // Pré-carrega a clareira inicial (1,1) e vizinhos imediatos da Região 1
    this.ensureChunksInRect(-1200, -1600, 1200, 900);
  }

  public worldToChunkX(x: number): number {
    return Math.floor((x + CHUNK_WIDTH * 1.5) / CHUNK_WIDTH);
  }

  public worldToChunkY(y: number): number {
    return Math.floor((y + CHUNK_HEIGHT * 1.5) / CHUNK_HEIGHT);
  }

  public isValidChunk(cx: number, cy: number): boolean {
    return this.validChunkRegion.has(`${cx},${cy}`);
  }

  public getRegionAt(x: number, y: number): 1 | 2 | 3 {
    const cx = this.worldToChunkX(x);
    const cy = this.worldToChunkY(y);
    return this.validChunkRegion.get(`${cx},${cy}`) ?? 1;
  }

  /**
   * Garante que todos os chunks válidos dentro do retângulo informado estejam gerados.
   */
  public ensureChunksInRect(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
  ): void {
    const cMinX = this.worldToChunkX(minX);
    const cMaxX = this.worldToChunkX(maxX);
    const cMinY = this.worldToChunkY(minY);
    const cMaxY = this.worldToChunkY(maxY);

    for (let cy = cMinY; cy <= cMaxY; cy++) {
      for (let cx = cMinX; cx <= cMaxX; cx++) {
        const key = `${cx},${cy}`;
        if (!this.validChunkRegion.has(key) || this.loadedChunks.has(key)) {
          continue;
        }
        this.generateAndIndexChunk(cx, cy, this.validChunkRegion.get(key)!);
      }
    }
  }

  /**
   * Percorre apenas os chunks válidos que tocam o retângulo da câmera (O(1): 1 a 4 chunks!).
   */
  public forEachVisibleChunk(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    visitor: (chunk: WorldChunk) => void,
  ): void {
    const cMinX = this.worldToChunkX(minX);
    const cMaxX = this.worldToChunkX(maxX);
    const cMinY = this.worldToChunkY(minY);
    const cMaxY = this.worldToChunkY(maxY);

    for (let cy = cMinY; cy <= cMaxY; cy++) {
      for (let cx = cMinX; cx <= cMaxX; cx++) {
        const key = `${cx},${cy}`;
        const region = this.validChunkRegion.get(key);
        if (!region) continue;
        let chunk = this.loadedChunks.get(key);
        if (!chunk) {
          chunk = this.generateAndIndexChunk(cx, cy, region);
        }
        visitor(chunk);
      }
    }
  }

  /**
   * Retorna true se o ponto (x, y) estiver dentro de QUALQUER lago do mundo.
   */
  public isPointInLake(x: number, y: number, margin = 0): boolean {
    for (let i = 0; i < this.lakes.length; i++) {
      const l = this.lakes[i];
      const rx = Math.max(10, l.rx + margin);
      const ry = Math.max(10, l.ry + margin);
      const nx = (x - l.x) / rx;
      const ny = (y - l.y) / ry;
      if (nx * nx + ny * ny <= 1) {
        return true;
      }
    }
    return false;
  }

  public isNearLakeShore(x: number, y: number, reach = 56): boolean {
    return this.isPointInLake(x, y, reach);
  }

  /**
   * Pack 7/13 — Retorna a profundidade normalizada da água no ponto (x, y):
   * - `0.0` fora do lago;
   * - `0.0 -> 1.0` transição suave da margem (tornozelo/joelho) até o fundo (torso!).
   */
  public getLakeWaterDepth(x: number, y: number): number {
    let maxDepth = 0;
    for (let i = 0; i < this.lakes.length; i++) {
      const l = this.lakes[i];
      const dx = x - l.x;
      const dy = y - l.y;
      if (Math.abs(dx) > l.rx || Math.abs(dy) > l.ry) continue;
      const nx = dx / l.rx;
      const ny = dy / l.ry;
      const norm2 = nx * nx + ny * ny;
      if (norm2 < 1) {
        const edgeDist = 1 - Math.sqrt(norm2);
        const depth = clamp(edgeDist / 0.26, 0, 1);
        if (depth > maxDepth) maxDepth = depth;
      }
    }
    return maxDepth;
  }

  /**
   * Marca uma flor como cortada e a registra na fila de rebrote O(cutCount).
   */
  public markFlowerCut(flower: WorldFlower, regrowSec = 26): void {
    if (flower.cut) return;
    flower.cut = true;
    flower.regrowTimer = regrowSec;
    this.cutFlowers.push(flower);
  }

  /**
   * Atualiza apenas as flores atualmente cortadas (custo zero quando nada foi cortado!).
   */
  public updateFlora(dt: number): void {
    for (let i = this.cutFlowers.length - 1; i >= 0; i--) {
      const f = this.cutFlowers[i];
      if (!f.cut) {
        this.cutFlowers.splice(i, 1);
        continue;
      }
      f.regrowTimer -= dt;
      if (f.regrowTimer <= 0) {
        f.cut = false;
        f.regrowTimer = 0;
        this.cutFlowers.splice(i, 1);
      }
    }
  }

  /**
   * Mantém qualquer entidade dentro do recorte real dos 27 chunks escalonados,
   * impede entrar no miolo profundo de qualquer lago e resolve colisão com troncos de pinheiros!
   */
  public clampPosition(position: Vector2): void {
    const pad = this.boundaryPadding;
    let cx = this.worldToChunkX(position.x);
    let cy = this.worldToChunkY(position.y);

    // 1. Se saiu para fora dos 27 chunks válidos, puxa de volta para o chunk válido mais próximo!
    if (!this.isValidChunk(cx, cy)) {
      let bestDistSq = Infinity;
      let bestX = position.x;
      let bestY = position.y;
      for (let i = 0; i < VALID_CHUNK_COORDS.length; i++) {
        const [vcx, vcy] = VALID_CHUNK_COORDS[i];
        const minX = (vcx - 1) * CHUNK_WIDTH - CHUNK_WIDTH * 0.5 + pad;
        const maxX = minX + CHUNK_WIDTH - pad * 2;
        const minY = (vcy - 1) * CHUNK_HEIGHT - CHUNK_HEIGHT * 0.5 + pad;
        const maxY = minY + CHUNK_HEIGHT - pad * 2;
        const clampedX = clamp(position.x, minX, maxX);
        const clampedY = clamp(position.y, minY, maxY);
        const dx = position.x - clampedX;
        const dy = position.y - clampedY;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestX = clampedX;
          bestY = clampedY;
        }
      }
      position.x = bestX;
      position.y = bestY;
      cx = this.worldToChunkX(position.x);
      cy = this.worldToChunkY(position.y);
    } else {
      // Aplica margem interna suave apenas nas bordas EXTERNAS (onde não há chunk vizinho!)
      const chunkMinX = (cx - 1) * CHUNK_WIDTH - CHUNK_WIDTH * 0.5;
      const chunkMaxX = chunkMinX + CHUNK_WIDTH;
      const chunkMinY = (cy - 1) * CHUNK_HEIGHT - CHUNK_HEIGHT * 0.5;
      const chunkMaxY = chunkMinY + CHUNK_HEIGHT;

      if (!this.isValidChunk(cx - 1, cy) && position.x < chunkMinX + pad) {
        position.x = chunkMinX + pad;
      }
      if (!this.isValidChunk(cx + 1, cy) && position.x > chunkMaxX - pad) {
        position.x = chunkMaxX - pad;
      }
      if (!this.isValidChunk(cx, cy - 1) && position.y < chunkMinY + pad) {
        position.y = chunkMinY + pad;
      }
      if (!this.isValidChunk(cx, cy + 1) && position.y > chunkMaxY - pad) {
        position.y = chunkMaxY - pad;
      }
    }

    // 2. Pack 7/13: lagos agora são atravessáveis até o torso (sem barreira invisível!)

    // 3. Colisão sólida com troncos de pinheiros EM PÉ (árvores derrubadas liberam passagem!)
    this.forEachPineInRect(
      position.x - 44,
      position.y - 44,
      position.x + 44,
      position.y + 44,
      (tree) => {
        if (tree.state !== 'STANDING') return;
        const minDist = tree.trunkRadius + 13;
        const dx = position.x - tree.x;
        const dy = position.y - tree.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < minDist * minDist && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          const push = minDist - d;
          position.x += (dx / d) * push;
          position.y += (dy / d) * push;
        }
      },
    );

    // 4. Pack 10/15: Colisão sólida com as paredes das Cabanas de NPCs (desliza suave pelas paredes!)
    for (let i = 0; i < this.cabins.length; i++) {
      const c = this.cabins[i];
      const padX = c.halfW + 16;
      const padY = c.halfD + 16;
      const dx = position.x - c.x;
      const dy = position.y - c.y;
      if (Math.abs(dx) < padX && Math.abs(dy) < padY) {
        const penX = padX - Math.abs(dx);
        const penY = padY - Math.abs(dy);
        if (penX < penY) {
          position.x = c.x + (dx >= 0 ? padX : -padX);
        } else {
          position.y = c.y + (dy >= 0 ? padY : -padY);
        }
      }
    }
  }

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

  public forEachPineInRect(
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    visitor: (tree: WorldPineTree) => void,
  ): void {
    const cMinX = Math.floor(minX / this.cellSize);
    const cMaxX = Math.floor(maxX / this.cellSize);
    const cMinY = Math.floor(minY / this.cellSize);
    const cMaxY = Math.floor(maxY / this.cellSize);

    for (let cy = cMinY; cy <= cMaxY; cy++) {
      for (let cx = cMinX; cx <= cMaxX; cx++) {
        const bucket = this.treeGrid.get(`${cx},${cy}`);
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          visitor(bucket[i]);
        }
      }
    }
  }

  private generateAndIndexChunk(
    cx: number,
    cy: number,
    regionIndex: 1 | 2 | 3,
  ): WorldChunk {
    const key = `${cx},${cy}`;
    const minX = (cx - 1) * CHUNK_WIDTH - CHUNK_WIDTH * 0.5;
    const minY = (cy - 1) * CHUNK_HEIGHT - CHUNK_HEIGHT * 0.5;
    const maxX = minX + CHUNK_WIDTH;
    const maxY = minY + CHUNK_HEIGHT;

    const seed = ((cx + 17) * 73856093) ^ ((cy + 31) * 19349663) ^ 9137;
    const rand = createSeededRandom(seed);

    const grassBlades: WorldGrassBlade[] = [];
    const flowers: WorldFlower[] = [];
    const pineTrees: WorldPineTree[] = [];

    const addTree = (tx: number, ty: number, scale: number, isBorderTree: boolean): void => {
      const maxHp = 10;
      const tree: WorldPineTree = {
        x: tx,
        y: ty,
        scale,
        trunkRadius: 11 * scale,
        swayPhase: rand() * Math.PI * 2,
        isBorderTree,
        state: 'STANDING',
        hp: maxHp,
        maxHp,
        notchDir: -1,
        lastChoppedTimer: 0,
        isRegenerating: false,
        tierHp: [10, 10, 10],
        hitShakeTimer: 0,
        fallDir: 1,
        fallProgress: 0,
      };
      pineTrees.push(tree);
      this.indexTree(tree);
    };

    // 1A. Pack 8/13: Floresta DENSA em 4 fileiras intercaladas cercando todas as bordas externas
    //     do mapa (substitui a parede invisível com muralha visual fechada — todas cortáveis com Machado!)
    const borderStep = 66;
    const rowOffsets = [26, 74, 122, 168];
    const tryAddBorderTree = (tx: number, ty: number, rowIdx: number): void => {
      if (this.isPointInLake(tx, ty, 34)) return;
      for (let k = 0; k < pineTrees.length; k++) {
        const dx = pineTrees[k].x - tx;
        const dy = pineTrees[k].y - ty;
        if (dx * dx + dy * dy < 38 * 38) return;
      }
      const scale =
        rowIdx >= 3
          ? 1.18 + rand() * 0.52
          : 1.42 + rand() * 0.56;
      addTree(tx, ty, scale, true);
    };

    if (!this.isValidChunk(cx - 1, cy)) {
      for (let r = 0; r < rowOffsets.length; r++) {
        const stag = (r % 2) * (borderStep * 0.5);
        for (let by = minY + 24 + stag; by <= maxY - 20; by += borderStep) {
          const tx = minX + rowOffsets[r] + (rand() - 0.5) * 20;
          const ty = by + (rand() - 0.5) * 20;
          tryAddBorderTree(tx, ty, r);
        }
      }
    }
    if (!this.isValidChunk(cx + 1, cy)) {
      for (let r = 0; r < rowOffsets.length; r++) {
        const stag = (r % 2) * (borderStep * 0.5);
        for (let by = minY + 24 + stag; by <= maxY - 20; by += borderStep) {
          const tx = maxX - rowOffsets[r] + (rand() - 0.5) * 20;
          const ty = by + (rand() - 0.5) * 20;
          tryAddBorderTree(tx, ty, r);
        }
      }
    }
    if (!this.isValidChunk(cx, cy - 1)) {
      for (let r = 0; r < rowOffsets.length; r++) {
        const stag = (r % 2) * (borderStep * 0.5);
        for (let bx = minX + 24 + stag; bx <= maxX - 20; bx += borderStep) {
          const tx = bx + (rand() - 0.5) * 20;
          const ty = minY + rowOffsets[r] + 16 + (rand() - 0.5) * 18;
          tryAddBorderTree(tx, ty, r);
        }
      }
    }
    if (!this.isValidChunk(cx, cy + 1)) {
      for (let r = 0; r < rowOffsets.length; r++) {
        const stag = (r % 2) * (borderStep * 0.5);
        for (let bx = minX + 24 + stag; bx <= maxX - 20; bx += borderStep) {
          const tx = bx + (rand() - 0.5) * 20;
          const ty = maxY - rowOffsets[r] + (rand() - 0.5) * 18;
          tryAddBorderTree(tx, ty, r);
        }
      }
    }

    // Clareira inicial (1,1): 2 árvores próximas (1 grande + 1 muda menor) para teste imediato do Machado!
    if (cx === 1 && cy === 1) {
      addTree(-235, -125, 1.55, false);
      addTree(-310, -55, 0.82, false);
    }

    // 1B. Bosques internos: predominantemente árvores MAIORES, mantendo ~25% de mudas/árvores pequenas!
    const groves = CHUNK_PINE_GROVES[key];
    if (groves) {
      for (let g = 0; g < groves.length; g++) {
        const spec = groves[g];
        const centerX = minX + spec.u * CHUNK_WIDTH;
        const centerY = minY + spec.v * CHUNK_HEIGHT;
        for (let t = 0; t < spec.count; t++) {
          let tx = centerX + (rand() - 0.5) * spec.spreadX;
          let ty = centerY + (rand() - 0.5) * spec.spreadY;
          tx = clamp(tx, minX + 95, maxX - 95);
          ty = clamp(ty, minY + 110, maxY - 75);
          if (this.isPointInLake(tx, ty, 42)) continue;

          let tooClose = false;
          for (let k = 0; k < pineTrees.length; k++) {
            const dx = pineTrees[k].x - tx;
            const dy = pineTrees[k].y - ty;
            if (dx * dx + dy * dy < 74 * 74) {
              tooClose = true;
              break;
            }
          }
          if (tooClose) continue;

          // ~75% árvores maiores (1.28..1.85), ~25% mudas e árvores pequenas (0.62..0.95)
          const isSmallSapling = rand() < 0.25;
          const scale = isSmallSapling
            ? 0.62 + rand() * 0.33
            : 1.28 + rand() * 0.57;
          addTree(tx, ty, scale, false);
        }
      }
    }

    // 2. Grama orgânica reativa (~340 tufos / ~1.350 hastes por chunk — leve e natural!)
    for (let cluster = 0; cluster < 340; cluster++) {
      const gx = minX + 36 + rand() * (CHUNK_WIDTH - 72);
      const gy = minY + 36 + rand() * (CHUNK_HEIGHT - 72);
      const isBrightCluster = rand() > 0.84;
      const count = 3 + Math.floor(rand() * 2);

      for (let b = 0; b < count; b++) {
        const bx = gx + (rand() - 0.5) * 34;
        const by = gy + (rand() - 0.5) * 28;
        if (this.isPointInLake(bx, by, 14)) continue;

        const blade: WorldGrassBlade = {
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
        };
        grassBlades.push(blade);
        this.indexGrass(blade);
      }
    }

    // 3. Flores cortáveis e arbustos verdes densos (Etapa 6.7)
    const pushFlora = (x: number, y: number, color: PotionColor): void => {
      const isBush = color === 'green';
      const flower: WorldFlower = {
        id: this.nextFlowerId++,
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
      };
      flowers.push(flower);
      this.indexFlower(flower);
    };

    // Clareira inicial (1,1): garante flores de todas as cores perto do ponto de spawn (0,0)
    if (cx === 1 && cy === 1) {
      pushFlora(-95, 70, 'red');
      pushFlora(-128, 42, 'blue');
      pushFlora(-62, 120, 'orange');
      pushFlora(-135, 112, 'green');
    }

    // Pack 9/15: Flores menos densas no mapa (11 por chunk em vez de 34 -> campo mais limpo e natural!)
    const paletteCycle: PotionColor[] = ['red', 'blue', 'orange', 'green'];
    for (let f = 0; f < 11; f++) {
      let fx = 0;
      let fy = 0;
      for (let tries = 0; tries < 6; tries++) {
        fx = minX + 60 + rand() * (CHUNK_WIDTH - 120);
        fy = minY + 60 + rand() * (CHUNK_HEIGHT - 120);
        if (!this.isPointInLake(fx, fy, 26)) break;
      }
      if (this.isPointInLake(fx, fy, 20)) continue;
      pushFlora(fx, fy, paletteCycle[f % paletteCycle.length]);
    }

    const chunk: WorldChunk = {
      cx,
      cy,
      key,
      minX,
      minY,
      maxX,
      maxY,
      regionIndex,
      grassBlades,
      flowers,
      pineTrees,
    };
    this.loadedChunks.set(key, chunk);
    return chunk;
  }

  private indexGrass(blade: WorldGrassBlade): void {
    const key = `${Math.floor(blade.x / this.cellSize)},${Math.floor(blade.y / this.cellSize)}`;
    let bucket = this.grassGrid.get(key);
    if (!bucket) {
      bucket = [];
      this.grassGrid.set(key, bucket);
    }
    bucket.push(blade);
  }

  private indexFlower(flower: WorldFlower): void {
    const key = `${Math.floor(flower.x / this.cellSize)},${Math.floor(flower.y / this.cellSize)}`;
    let bucket = this.flowerGrid.get(key);
    if (!bucket) {
      bucket = [];
      this.flowerGrid.set(key, bucket);
    }
    bucket.push(flower);
  }

  private indexTree(tree: WorldPineTree): void {
    const key = `${Math.floor(tree.x / this.cellSize)},${Math.floor(tree.y / this.cellSize)}`;
    let bucket = this.treeGrid.get(key);
    if (!bucket) {
      bucket = [];
      this.treeGrid.set(key, bucket);
    }
    bucket.push(tree);
  }
}
