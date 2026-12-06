/**
 * ============================================================================
 * ARQUIVO: src/core/inventory/InventorySystem.ts
 * CAMADA: core/inventory (Simulação Pura — Bolsa, Mãos e 4 Slots Rápidos)
 * RESPONSABILIDADE: Gerenciar todos os itens do jogador nos 3 compartimentos
 *                   fiéis à arte refinada do Inventário:
 *                   - Slot Mão Esquerda e Slot Mão Direita (substituição rápida);
 *                   - Bolsa de Mantimentos orgânica (posições e ângulos livres);
 *                   - 4 Slots Rápidos (canto inferior direito);
 *                   Além de suportar Drop pela tecla Q e coleta do chão.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/entities/Hand.ts,
 *               src/core/entities/Item.ts,
 *               src/core/math/MathUtils.ts
 * - Usado por: DualHandController.ts, InventoryOverlay.ts, PlayingScreen.ts
 * ============================================================================
 */

import type { HandSide } from '../entities/Hand.ts';
import { createStarterLoadout, type GameItem } from '../entities/Item.ts';
import { clamp } from '../math/MathUtils.ts';

export type InventoryListener = () => void;

type ItemLocation =
  | { area: 'LEFT_HAND' }
  | { area: 'RIGHT_HAND' }
  | { area: 'BAG'; index: number }
  | { area: 'QUICK_SLOT'; index: number };

export class InventorySystem {
  public leftHandItem: GameItem | null;
  public rightHandItem: GameItem | null;
  public readonly bagItems: GameItem[];
  /** 4 slots quadrados extras do canto inferior direito da arte refinada */
  public readonly quickSlots: Array<GameItem | null> = [null, null, null, null];

  private readonly listeners = new Set<InventoryListener>();

  constructor() {
    const starter = createStarterLoadout();
    this.leftHandItem = starter.leftHand;
    this.rightHandItem = starter.rightHand;
    this.bagItems = starter.bag;
  }

  public getHandItem(side: HandSide): GameItem | null {
    return side === 'LEFT' ? this.leftHandItem : this.rightHandItem;
  }

  /**
   * Etapa 6.6: atualiza o nível de líquido de uma poção na mão; ao zerar,
   * converte o frasco em "Garrafa Vazia" (pronta para encher no lago na Etapa 6.7!).
   */
  public setHandPotionFill(side: HandSide, fill: number): void {
    const item = side === 'LEFT' ? this.leftHandItem : this.rightHandItem;
    if (!item || item.kind !== 'POTION') return;

    const clamped = clamp(fill, 0, 1);
    const wasEmpty = (item.potionFill ?? 1) <= 0.001;
    item.potionFill = clamped;

    if (clamped <= 0.001 && !wasEmpty) {
      item.potionFill = 0;
      item.name = 'Garrafa Vazia';
      this.notify();
    }
  }

  /**
   * Inscreve ouvintes (como a UI do Inventário e o DualHandController) para
   * reagirem imediatamente a qualquer troca, drop ou coleta.
   */
  public subscribe(listener: InventoryListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Equipa qualquer item (da bolsa, dos 4 slots ou da outra mão) na Mão Esquerda
   * ou Mão Direita. Se já houver um item na mão de destino, faz troca inteligente
   * (envia o anterior para o local de origem ou para a bolsa, sem jamais perder nada!).
   */
  public equipToHand(itemId: string, targetSide: HandSide): boolean {
    const source = this.findItemLocation(itemId);
    if (!source) return false;

    if (
      (targetSide === 'LEFT' && source.area === 'LEFT_HAND') ||
      (targetSide === 'RIGHT' && source.area === 'RIGHT_HAND')
    ) {
      return false;
    }

    // Troca direta Mão Esquerda <-> Mão Direita
    if (
      (source.area === 'LEFT_HAND' && targetSide === 'RIGHT') ||
      (source.area === 'RIGHT_HAND' && targetSide === 'LEFT')
    ) {
      const temp = this.leftHandItem;
      this.leftHandItem = this.rightHandItem;
      this.rightHandItem = temp;
      this.notify();
      return true;
    }

    const movingItem = this.removeAt(source);
    if (!movingItem) return false;

    const displaced = targetSide === 'LEFT' ? this.leftHandItem : this.rightHandItem;
    if (targetSide === 'LEFT') {
      this.leftHandItem = movingItem;
    } else {
      this.rightHandItem = movingItem;
    }

    // Devolve o item que estava equipado para o local de onde o novo veio (ou para a bolsa)
    if (displaced) {
      if (source.area === 'QUICK_SLOT') {
        this.quickSlots[source.index] = displaced;
      } else {
        this.placeInsideBag(displaced, movingItem.bagX, movingItem.bagY);
      }
    }

    this.notify();
    return true;
  }

  /**
   * Move ou reorganiza livremente um item para uma posição (bagX, bagY) dentro da bolsa.
   */
  public moveToBag(itemId: string, bagX: number, bagY: number): boolean {
    const source = this.findItemLocation(itemId);
    if (!source) return false;

    const clampedX = clamp(bagX, 0.16, 0.84);
    const clampedY = clamp(bagY, 0.25, 0.78);

    if (source.area === 'BAG') {
      const item = this.bagItems[source.index];
      item.bagX = clampedX;
      item.bagY = clampedY;
      // Traz o item manipulado para o topo da pilha visual na bolsa
      this.bagItems.splice(source.index, 1);
      this.bagItems.push(item);
      this.notify();
      return true;
    }

    const movingItem = this.removeAt(source);
    if (!movingItem) return false;

    this.placeInsideBag(movingItem, clampedX, clampedY);
    this.notify();
    return true;
  }

  /**
   * Move um item para um dos 4 slots rápidos (fazendo troca inteligente se ocupado).
   */
  public moveToQuickSlot(itemId: string, slotIndex: number): boolean {
    if (slotIndex < 0 || slotIndex >= this.quickSlots.length) return false;

    const source = this.findItemLocation(itemId);
    if (!source) return false;
    if (source.area === 'QUICK_SLOT' && source.index === slotIndex) return false;

    const movingItem = this.removeAt(source);
    if (!movingItem) return false;

    const displaced = this.quickSlots[slotIndex];
    this.quickSlots[slotIndex] = movingItem;

    if (displaced) {
      if (source.area === 'LEFT_HAND') {
        this.leftHandItem = displaced;
      } else if (source.area === 'RIGHT_HAND') {
        this.rightHandItem = displaced;
      } else if (source.area === 'QUICK_SLOT') {
        this.quickSlots[source.index] = displaced;
      } else {
        this.placeInsideBag(displaced, movingItem.bagX, movingItem.bagY);
      }
    }

    this.notify();
    return true;
  }

  /**
   * Regra da tecla "Q": remove o item atualmente equipado na mão informada
   * para ser dropado no chão do mundo. Retorna o item dropado (ou null se vazia).
   */
  public dropFromHand(side: HandSide): GameItem | null {
    const item = side === 'LEFT' ? this.leftHandItem : this.rightHandItem;
    if (!item) return null;

    if (side === 'LEFT') {
      this.leftHandItem = null;
    } else {
      this.rightHandItem = null;
    }

    this.notify();
    return item;
  }

  /**
   * Recolhe um item do chão tentando equipá-lo primeiro na mão vazia específica
   * que se esticou para pegá-lo (Etapa 6.2). Se a mão já estiver ocupada, cai no
   * fluxo padrão (outra mão vazia ou bolsa).
   */
  public pickupItemIntoHand(
    item: GameItem,
    preferredSide: HandSide,
  ): 'LEFT_HAND' | 'RIGHT_HAND' | 'BAG' {
    if (preferredSide === 'LEFT' && !this.leftHandItem) {
      this.leftHandItem = item;
      this.notify();
      return 'LEFT_HAND';
    }
    if (preferredSide === 'RIGHT' && !this.rightHandItem) {
      this.rightHandItem = item;
      this.notify();
      return 'RIGHT_HAND';
    }
    return this.pickupItem(item);
  }

  /**
   * Recolhe um item do chão: prioriza uma mão vazia (coerente com escudo/espada),
   * senão guarda com posição orgânica dentro da bolsa.
   */
  public pickupItem(item: GameItem): 'LEFT_HAND' | 'RIGHT_HAND' | 'BAG' {
    if (item.kind === 'SHIELD' && !this.leftHandItem) {
      this.leftHandItem = item;
      this.notify();
      return 'LEFT_HAND';
    }
    if (item.kind === 'SWORD' && !this.rightHandItem) {
      this.rightHandItem = item;
      this.notify();
      return 'RIGHT_HAND';
    }
    if (!this.rightHandItem) {
      this.rightHandItem = item;
      this.notify();
      return 'RIGHT_HAND';
    }
    if (!this.leftHandItem) {
      this.leftHandItem = item;
      this.notify();
      return 'LEFT_HAND';
    }

    this.placeInsideBag(
      item,
      0.28 + Math.random() * 0.44,
      0.34 + Math.random() * 0.36,
    );
    this.notify();
    return 'BAG';
  }

  private placeInsideBag(item: GameItem, x: number, y: number): void {
    item.bagX = clamp(x, 0.16, 0.84);
    item.bagY = clamp(y, 0.25, 0.78);
    this.bagItems.push(item);
  }

  private findItemLocation(itemId: string): ItemLocation | null {
    if (this.leftHandItem?.id === itemId) return { area: 'LEFT_HAND' };
    if (this.rightHandItem?.id === itemId) return { area: 'RIGHT_HAND' };

    for (let i = 0; i < this.bagItems.length; i++) {
      if (this.bagItems[i].id === itemId) {
        return { area: 'BAG', index: i };
      }
    }

    for (let i = 0; i < this.quickSlots.length; i++) {
      if (this.quickSlots[i]?.id === itemId) {
        return { area: 'QUICK_SLOT', index: i };
      }
    }

    return null;
  }

  private removeAt(loc: ItemLocation): GameItem | null {
    switch (loc.area) {
      case 'LEFT_HAND': {
        const it = this.leftHandItem;
        this.leftHandItem = null;
        return it;
      }
      case 'RIGHT_HAND': {
        const it = this.rightHandItem;
        this.rightHandItem = null;
        return it;
      }
      case 'BAG': {
        const [it] = this.bagItems.splice(loc.index, 1);
        return it ?? null;
      }
      case 'QUICK_SLOT': {
        const it = this.quickSlots[loc.index];
        this.quickSlots[loc.index] = null;
        return it;
      }
    }
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}
