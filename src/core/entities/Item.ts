/**
 * ============================================================================
 * ARQUIVO: src/core/entities/Item.ts
 * CAMADA: core/entities (Simulação Pura — Entidade Item)
 * RESPONSABILIDADE: Definir a estrutura OO de qualquer item manipulável no
 *                   ToysShield (Espada, Escudo, Poções coloridas) e criar o
 *                   kit inicial fiel às artes conceituais do Inventário.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: (nenhuma — modelo puro de domínio)
 * - Usado por: Hand.ts, InventorySystem.ts, DroppedItem.ts,
 *              InventoryOverlay.ts, WorldRenderer.ts, StickmanRenderer.ts
 * ============================================================================
 */

export type ItemKind =
  | 'SWORD'
  | 'SHIELD'
  | 'POTION'
  | 'BOTTLE_EMPTY'
  | 'BOTTLE_WATER'
  | 'FLOWER';

export type PotionColor = 'green' | 'red' | 'blue' | 'orange';

export interface GameItem {
  readonly id: string;
  kind: ItemKind;
  name: string;
  /** Cor do líquido (POTION) ou da planta colhida (FLOWER) */
  potionColor?: PotionColor;
  /** Nível do líquido dentro da garrafa (0 = vazia, 1 = cheia — Etapa 6.6/6.7) */
  potionFill?: number;
  /** Posição orgânica normalizada X dentro da bolsa (0.14 .. 0.86) */
  bagX: number;
  /** Posição orgânica normalizada Y dentro da bolsa (0.24 .. 0.80) */
  bagY: number;
  /** Inclinação natural em graus dentro da bolsa (ex: -42°, +28°) */
  bagRotationDeg: number;
}

/**
 * Mapa de cores vivas fiéis às 4 poções e ingredientes naturais do campo.
 */
export const POTION_HEX: Record<PotionColor, { fill: string; highlight: string }> = {
  green: { fill: '#22b34b', highlight: '#7ef29a' },
  red: { fill: '#c82032', highlight: '#ff7b89' },
  blue: { fill: '#1297dc', highlight: '#7cd8ff' },
  orange: { fill: '#f37a1d', highlight: '#ffc078' },
};

export const POTION_NAMES: Record<PotionColor, string> = {
  green: 'Poção Verde (Vitalidade)',
  red: 'Poção Vermelha (Força)',
  blue: 'Poção Azul (Velocidade)',
  orange: 'Poção Laranja (Mãos Rápidas)',
};

export const FLOWER_NAMES: Record<PotionColor, string> = {
  green: 'Erva Verde Densa',
  red: 'Flor Vermelha',
  blue: 'Flor Azul',
  orange: 'Flor Laranja',
};

let dynamicItemCounter = 1;
function nextItemId(prefix: string): string {
  dynamicItemCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${dynamicItemCounter}`;
}

export function createEmptyBottle(bagX = 0.24, bagY = 0.66, rot = -14): GameItem {
  return {
    id: nextItemId('bottle-empty'),
    kind: 'BOTTLE_EMPTY',
    name: 'Garrafa Vazia',
    potionFill: 0,
    bagX,
    bagY,
    bagRotationDeg: rot,
  };
}

export function createCutFlowerItem(color: PotionColor): GameItem {
  return {
    id: nextItemId(`flower-${color}`),
    kind: 'FLOWER',
    name: FLOWER_NAMES[color],
    potionColor: color,
    bagX: 0.28 + Math.random() * 0.44,
    bagY: 0.34 + Math.random() * 0.36,
    bagRotationDeg: Math.round((Math.random() - 0.5) * 60),
  };
}

export function createCraftedPotion(color: PotionColor): GameItem {
  return {
    id: nextItemId(`potion-${color}`),
    kind: 'POTION',
    name: POTION_NAMES[color],
    potionColor: color,
    potionFill: 1,
    bagX: 0.32 + Math.random() * 0.38,
    bagY: 0.36 + Math.random() * 0.34,
    bagRotationDeg: Math.round((Math.random() - 0.5) * 44),
  };
}

/**
 * Cria o equipamento inicial exato das duas artes de referência:
 * - Mão Esquerda: Escudo de Madeira;
 * - Mão Direita: Espada Curta;
 * - Bolsa de Mantimentos: 4 Poções coloridas (Verde, Vermelha, Azul e Laranja)
 *   posicionadas e inclinadas como no desenho original!
 */
export function createStarterLoadout(): {
  leftHand: GameItem;
  rightHand: GameItem;
  bag: GameItem[];
} {
  return {
    leftHand: {
      id: 'item-shield-starter',
      kind: 'SHIELD',
      name: 'Escudo Portátil',
      bagX: 0.34,
      bagY: 0.48,
      bagRotationDeg: -8,
    },
    rightHand: {
      id: 'item-sword-starter',
      kind: 'SWORD',
      name: 'Espada Curta',
      bagX: 0.64,
      bagY: 0.46,
      bagRotationDeg: -38,
    },
    bag: [
      {
        id: 'item-potion-green',
        kind: 'POTION',
        name: 'Poção Verde (Vitalidade)',
        potionColor: 'green',
        potionFill: 1,
        bagX: 0.34,
        bagY: 0.42,
        bagRotationDeg: -3,
      },
      {
        id: 'item-potion-red',
        kind: 'POTION',
        name: 'Poção Vermelha (Força)',
        potionColor: 'red',
        potionFill: 1,
        bagX: 0.61,
        bagY: 0.56,
        bagRotationDeg: 36,
      },
      {
        id: 'item-potion-blue',
        kind: 'POTION',
        name: 'Poção Azul (Velocidade)',
        potionColor: 'blue',
        potionFill: 1,
        bagX: 0.44,
        bagY: 0.72,
        bagRotationDeg: -42,
      },
      {
        id: 'item-potion-orange',
        kind: 'POTION',
        name: 'Poção Laranja (Mãos Rápidas)',
        potionColor: 'orange',
        potionFill: 1,
        bagX: 0.78,
        bagY: 0.68,
        bagRotationDeg: 4,
      },
      // Etapa 6.7: garrafas vazias iniciais prontas para encher no lago e fazer craft!
      createEmptyBottle(0.22, 0.66, -16),
      createEmptyBottle(0.74, 0.36, 18),
    ],
  };
}
