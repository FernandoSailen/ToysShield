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

export type ItemKind = 'SWORD' | 'SHIELD' | 'POTION';

export type PotionColor = 'green' | 'red' | 'blue' | 'orange';

export interface GameItem {
  readonly id: string;
  readonly kind: ItemKind;
  name: string;
  /** Cor do líquido (apenas quando kind === 'POTION') */
  potionColor?: PotionColor;
  /** Nível do líquido dentro da garrafa (0 = vazia, 1 = cheia — Etapa 6.6) */
  potionFill?: number;
  /** Posição orgânica normalizada X dentro da bolsa (0.14 .. 0.86) */
  bagX: number;
  /** Posição orgânica normalizada Y dentro da bolsa (0.24 .. 0.80) */
  bagY: number;
  /** Inclinação natural em graus dentro da bolsa (ex: -42°, +28°) */
  bagRotationDeg: number;
}

/**
 * Mapa de cores vivas fiéis às 4 poções desenhadas na arte da Bolsa de Mantimentos.
 */
export const POTION_HEX: Record<PotionColor, { fill: string; highlight: string }> = {
  green: { fill: '#22b34b', highlight: '#7ef29a' },
  red: { fill: '#9f1323', highlight: '#e35d6b' },
  blue: { fill: '#1297dc', highlight: '#7cd8ff' },
  orange: { fill: '#f37a1d', highlight: '#ffc078' },
};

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
    ],
  };
}
