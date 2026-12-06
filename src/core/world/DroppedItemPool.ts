/**
 * ============================================================================
 * ARQUIVO: src/core/world/DroppedItemPool.ts
 * CAMADA: core/world (Simulação Pura — Object Pool de Itens Dropados)
 * RESPONSABILIDADE: Reutilizar instâncias pré-alocadas de DroppedItem (e seus
 *                   Vector2 internos) sempre que flores são cortadas ou armas
 *                   são soltas no chão, zerando alocações e coletas de lixo
 *                   (GC) durante o combate e a exploração!
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/entities/Item.ts,
 *               src/core/world/DroppedItem.ts,
 *               src/core/world/WorldMap.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import { createEmptyBottle, type GameItem } from '../entities/Item.ts';
import { DroppedItem } from './DroppedItem.ts';
import type { WorldMap } from './WorldMap.ts';

export class DroppedItemPool {
  private readonly pool: DroppedItem[];
  /** Lista densa apenas dos itens ativos atualmente no mundo (sem alocar cópia!) */
  private readonly activeList: DroppedItem[] = [];

  constructor(capacity = 64) {
    this.pool = new Array<DroppedItem>(capacity);
    const dummy = createEmptyBottle();
    for (let i = 0; i < capacity; i++) {
      const slot = new DroppedItem(dummy, 0, 0, 0, 0);
      slot.active = false;
      this.pool[i] = slot;
    }
  }

  public get activeItems(): readonly DroppedItem[] {
    return this.activeList;
  }

  public acquire(
    item: GameItem,
    x: number,
    y: number,
    throwDirX: number,
    throwDirY: number,
  ): DroppedItem {
    for (let i = 0; i < this.pool.length; i++) {
      const slot = this.pool[i];
      if (!slot.active) {
        slot.reset(item, x, y, throwDirX, throwDirY);
        this.activeList.push(slot);
        return slot;
      }
    }

    // Se atingir a capacidade máxima, recicla o drop mais antigo do chão
    const oldest = this.activeList[0];
    if (oldest) {
      oldest.reset(item, x, y, throwDirX, throwDirY);
      return oldest;
    }

    const extra = new DroppedItem(item, x, y, throwDirX, throwDirY);
    this.pool.push(extra);
    this.activeList.push(extra);
    return extra;
  }

  public release(drop: DroppedItem): boolean {
    const idx = this.activeList.indexOf(drop);
    if (idx === -1) return false;

    drop.active = false;
    // Remoção O(1) swap-and-pop sem deslocar o array inteiro!
    const lastIdx = this.activeList.length - 1;
    if (idx !== lastIdx) {
      this.activeList[idx] = this.activeList[lastIdx];
    }
    this.activeList.pop();
    return true;
  }

  public contains(drop: DroppedItem): boolean {
    return drop.active && this.activeList.indexOf(drop) !== -1;
  }

  public updateAll(dt: number, world: WorldMap): void {
    for (let i = 0; i < this.activeList.length; i++) {
      this.activeList[i].update(dt, world);
    }
  }

  public clear(): void {
    for (let i = 0; i < this.activeList.length; i++) {
      this.activeList[i].active = false;
    }
    this.activeList.length = 0;
  }
}
