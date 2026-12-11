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
import {
  createEmptyBottle,
  createFusedPotion,
  createStarterLoadout,
  getItemPotionFormula,
  isTwoHandedItem,
  resolveMixedPotionMeta,
  type GameItem,
  type PotionColor,
  type PotionFormula,
  type PotionPalette,
} from '../entities/Item.ts';
import { clamp } from '../math/MathUtils.ts';

export interface CraftRecipePreview {
  readonly primaryColor: PotionColor;
  readonly formula: PotionFormula;
  readonly palette: PotionPalette;
  readonly resultName: string;
  readonly consumedSlots: number[];
  /** Quantas garrafas vazias sobram de volta para a bolsa ao fundir múltiplos frascos */
  readonly returnedEmptyBottles: number;
}

export type InventoryListener = () => void;

type ItemLocation =
  | { area: 'LEFT_HAND' }
  | { area: 'RIGHT_HAND' }
  | { area: 'QUIVER_SLOT' }
  | { area: 'BAG'; index: number }
  | { area: 'QUICK_SLOT'; index: number };

export class InventorySystem {
  public leftHandItem: GameItem | null;
  public rightHandItem: GameItem | null;
  /** Slot dedicado nas costas para a Aljava de couro (gerencia flechas reais — Pack 3/13!) */
  public quiverItem: GameItem | null;
  public readonly bagItems: GameItem[];
  /** 4 slots quadrados extras do canto inferior direito da arte refinada */
  public readonly quickSlots: Array<GameItem | null> = [null, null, null, null];

  private readonly listeners = new Set<InventoryListener>();

  constructor() {
    const starter = createStarterLoadout();
    this.leftHandItem = starter.leftHand;
    this.rightHandItem = starter.rightHand;
    this.quiverItem = starter.quiver;
    this.bagItems = starter.bag;
  }

  public hasEquippedQuiver(): boolean {
    return this.quiverItem !== null && this.quiverItem.kind === 'QUIVER';
  }

  public getQuiverArrowCount(): number {
    if (!this.quiverItem || this.quiverItem.kind !== 'QUIVER') return 0;
    return this.quiverItem.arrowCount ?? 0;
  }

  public getQuiverMaxArrows(): number {
    if (!this.quiverItem || this.quiverItem.kind !== 'QUIVER') return 16;
    return this.quiverItem.maxArrows ?? 16;
  }

  /** Puxa 1 flecha real da aljava equipada nas costas (retorna false se vazia ou sem aljava!) */
  public takeArrowFromQuiver(): boolean {
    if (!this.quiverItem || this.quiverItem.kind !== 'QUIVER') return false;
    const count = this.quiverItem.arrowCount ?? 0;
    if (count <= 0) return false;
    this.quiverItem.arrowCount = count - 1;
    this.notify();
    return true;
  }

  /** Devolve 1 flecha para a aljava (ao cancelar antes de travar no arco!) */
  public returnArrowToQuiver(): boolean {
    if (!this.quiverItem || this.quiverItem.kind !== 'QUIVER') return false;
    const max = this.quiverItem.maxArrows ?? 16;
    const count = this.quiverItem.arrowCount ?? 0;
    if (count >= max) return false;
    this.quiverItem.arrowCount = count + 1;
    this.notify();
    return true;
  }

  public getHandItem(side: HandSide): GameItem | null {
    return side === 'LEFT' ? this.leftHandItem : this.rightHandItem;
  }

  /** True quando um item de Duas Mãos (ex: Machado) ocupa os dois slots juntos */
  public hasTwoHandedEquipped(): boolean {
    return (
      this.leftHandItem !== null &&
      this.leftHandItem === this.rightHandItem &&
      isTwoHandedItem(this.leftHandItem)
    );
  }

  /**
   * Etapa 6.6/6.7: atualiza o nível de líquido de uma poção na mão; ao zerar,
   * converte o frasco em BOTTLE_EMPTY ("Garrafa Vazia"), pronta para encher no lago!
   */
  public setHandPotionFill(side: HandSide, fill: number): void {
    const item = side === 'LEFT' ? this.leftHandItem : this.rightHandItem;
    if (!item || item.kind !== 'POTION') return;

    const clamped = clamp(fill, 0, 1);
    item.potionFill = clamped;

    if (clamped <= 0.001) {
      item.kind = 'BOTTLE_EMPTY';
      item.potionColor = undefined;
      item.potionFormula = undefined;
      item.potionCustomHex = undefined;
      item.potionFill = 0;
      item.name = 'Garrafa Vazia';
      this.notify();
    }
  }

  /**
   * Etapa 6.7: converte uma Garrafa Vazia na mão em Garrafa com Água após encher no lago!
   */
  public fillHandBottleWithWater(side: HandSide): boolean {
    const item = side === 'LEFT' ? this.leftHandItem : this.rightHandItem;
    if (!item || item.kind !== 'BOTTLE_EMPTY') return false;

    item.kind = 'BOTTLE_WATER';
    item.potionColor = undefined;
    item.potionFormula = undefined;
    item.potionCustomHex = undefined;
    item.potionFill = 1;
    item.name = 'Garrafa com Água';
    this.notify();
    return true;
  }

  /**
   * Passo 6.9.3 — Craft & Fusão Alquímica 2×2 (flores + frascos com mistura real de cores!):
   * Aceita:
   * 1. 1 Garrafa com Água + 1..3 Flores/Ervas (cores iguais = mais forte; cores diferentes = fusão!);
   * 2. 1 Poção + 1..3 Flores/Ervas (infunde e fortalece/mistura a poção existente!);
   * 3. 2..4 Poções (+ flores opcionais) -> funde os frascos numa poção super potente e devolve
   *    os frascos sobressalentes como "Garrafa Vazia" para a bolsa!
   */
  public getCraftPreview(): CraftRecipePreview | null {
    let waterCount = 0;
    let potionCount = 0;
    let flowerCount = 0;
    const consumedSlots: number[] = [];
    const formula: PotionFormula = {};

    const addDose = (color: PotionColor, amount: number): void => {
      // Sem teto rígido: o jogador pode fundir quantas doses quiser (acima de 3 gera sobrecarga de vida!)
      formula[color] = (formula[color] ?? 0) + amount;
    };

    for (let i = 0; i < this.quickSlots.length; i++) {
      const it = this.quickSlots[i];
      if (!it) continue;

      if (it.kind === 'BOTTLE_WATER') {
        waterCount += 1;
        consumedSlots.push(i);
      } else if (it.kind === 'POTION' && (it.potionFill ?? 1) > 0.05) {
        potionCount += 1;
        consumedSlots.push(i);
        const f = getItemPotionFormula(it);
        const cols: PotionColor[] = ['red', 'blue', 'orange', 'green'];
        for (let c = 0; c < cols.length; c++) {
          const col = cols[c];
          if ((f[col] ?? 0) > 0) addDose(col, f[col]!);
        }
      } else if (it.kind === 'FLOWER' && it.potionColor) {
        flowerCount += 1;
        consumedSlots.push(i);
        addDose(it.potionColor, 1);
      } else {
        // Item não-alquímico na grade (espada/escudo/garrafa vazia) bloqueia receita
        return null;
      }
    }

    const validWaterCraft = waterCount === 1 && potionCount === 0 && flowerCount >= 1;
    const validPotionInfuse = waterCount === 0 && potionCount === 1 && flowerCount >= 1;
    const validFlaskFusion = waterCount === 0 && potionCount >= 2;

    if (!validWaterCraft && !validPotionInfuse && !validFlaskFusion) {
      return null;
    }

    const meta = resolveMixedPotionMeta(formula);
    return {
      primaryColor: meta.primaryColor,
      formula,
      palette: meta.palette,
      resultName: meta.name,
      consumedSlots,
      returnedEmptyBottles: Math.max(0, potionCount - 1),
    };
  }

  /**
   * Executa o Craft / Fusão 2×2: consome os ingredientes dos slots, cria a poção
   * fundida com cor real misturada e devolve eventuais frascos vazios à bolsa!
   */
  public executeCraft(): GameItem | null {
    const preview = this.getCraftPreview();
    if (!preview) return null;

    for (let i = 0; i < preview.consumedSlots.length; i++) {
      this.quickSlots[preview.consumedSlots[i]] = null;
    }

    const crafted = createFusedPotion(preview.formula);
    this.bagItems.push(crafted);

    for (let b = 0; b < preview.returnedEmptyBottles; b++) {
      this.bagItems.push(
        createEmptyBottle(
          0.22 + Math.random() * 0.54,
          0.32 + Math.random() * 0.42,
          Math.round((Math.random() - 0.5) * 36),
        ),
      );
    }

    this.notify();
    return crafted;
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

    // Se já está equipado em duas mãos, arrastar entre as mãos não faz nada
    if (
      this.hasTwoHandedEquipped() &&
      this.leftHandItem?.id === itemId &&
      (source.area === 'LEFT_HAND' || source.area === 'RIGHT_HAND')
    ) {
      return false;
    }

    if (
      (targetSide === 'LEFT' && source.area === 'LEFT_HAND') ||
      (targetSide === 'RIGHT' && source.area === 'RIGHT_HAND')
    ) {
      return false;
    }

    // Troca direta Mão Esquerda <-> Mão Direita (para itens de 1 mão)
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

    // Caso 1: Equipando um item de DUAS MÃOS (ex: Machado) -> ocupa os 2 slots juntos!
    if (isTwoHandedItem(movingItem)) {
      const displacedList: GameItem[] = [];
      if (this.leftHandItem) displacedList.push(this.leftHandItem);
      if (this.rightHandItem && this.rightHandItem !== this.leftHandItem) {
        displacedList.push(this.rightHandItem);
      }

      this.leftHandItem = movingItem;
      this.rightHandItem = movingItem;

      for (let i = 0; i < displacedList.length; i++) {
        const disp = displacedList[i];
        if (i === 0 && source.area === 'QUICK_SLOT') {
          this.quickSlots[source.index] = disp;
        } else {
          this.placeInsideBag(
            disp,
            movingItem.bagX + (i === 0 ? 0 : 0.08),
            movingItem.bagY + (i === 0 ? 0 : 0.05),
          );
        }
      }
      this.notify();
      return true;
    }

    // Caso 2: Equipando item de 1 mão enquanto há um item de DUAS MÃOS nas mãos -> devolve o 2H!
    let displaced: GameItem | null = null;
    if (this.hasTwoHandedEquipped()) {
      displaced = this.leftHandItem;
      this.leftHandItem = null;
      this.rightHandItem = null;
    } else {
      displaced = targetSide === 'LEFT' ? this.leftHandItem : this.rightHandItem;
    }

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

    if (this.hasTwoHandedEquipped() && item === this.leftHandItem) {
      this.leftHandItem = null;
      this.rightHandItem = null;
    } else if (side === 'LEFT') {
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
    if (isTwoHandedItem(item)) {
      if (!this.leftHandItem && !this.rightHandItem) {
        this.leftHandItem = item;
        this.rightHandItem = item;
        this.notify();
        return 'RIGHT_HAND';
      }
      this.placeInsideBag(item, 0.28 + Math.random() * 0.44, 0.34 + Math.random() * 0.36);
      this.notify();
      return 'BAG';
    }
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
   * Equipa uma Aljava no slot das costas (ou troca com a aljava anterior).
   */
  public moveToQuiverSlot(itemId: string): boolean {
    const source = this.findItemLocation(itemId);
    if (!source) return false;
    if (source.area === 'QUIVER_SLOT') return true;

    const candidate =
      source.area === 'LEFT_HAND'
        ? this.leftHandItem
        : source.area === 'RIGHT_HAND'
          ? this.rightHandItem
          : source.area === 'QUICK_SLOT'
            ? this.quickSlots[source.index]
            : this.bagItems[source.index];
    if (!candidate || candidate.kind !== 'QUIVER') return false;

    const movingItem = this.removeAt(source);
    if (!movingItem) return false;
    const displaced = this.quiverItem;
    this.quiverItem = movingItem;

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
   * Recolhe um item do chão: prioriza Aljava nas costas ou uma mão vazia,
   * senão guarda com posição orgânica dentro da bolsa.
   */
  public pickupItem(item: GameItem): 'LEFT_HAND' | 'RIGHT_HAND' | 'BAG' {
    if (isTwoHandedItem(item)) {
      if (!this.leftHandItem && !this.rightHandItem) {
        this.leftHandItem = item;
        this.rightHandItem = item;
        this.notify();
        return 'RIGHT_HAND';
      }
      this.placeInsideBag(
        item,
        0.28 + Math.random() * 0.44,
        0.34 + Math.random() * 0.36,
      );
      this.notify();
      return 'BAG';
    }
    if (item.kind === 'QUIVER' && !this.quiverItem) {
      this.quiverItem = item;
      this.notify();
      return 'BAG';
    }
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
    if (this.quiverItem?.id === itemId) return { area: 'QUIVER_SLOT' };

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
        if (this.hasTwoHandedEquipped() && it === this.rightHandItem) {
          this.rightHandItem = null;
        }
        this.leftHandItem = null;
        return it;
      }
      case 'RIGHT_HAND': {
        const it = this.rightHandItem;
        if (this.hasTwoHandedEquipped() && it === this.leftHandItem) {
          this.leftHandItem = null;
        }
        this.rightHandItem = null;
        return it;
      }
      case 'QUIVER_SLOT': {
        const it = this.quiverItem;
        this.quiverItem = null;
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
