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
  | 'AXE'
  | 'SHIELD'
  | 'BOW'
  | 'QUIVER'
  | 'POTION'
  | 'BOTTLE_EMPTY'
  | 'BOTTLE_WATER'
  | 'FLOWER';

export type PotionColor = 'green' | 'red' | 'blue' | 'orange';

/**
 * Fórmula alquímica de uma poção: quantidade de flores/doses (1..3) de cada cor
 * fundida dentro do frasco. Permite somar efeitos e misturar cores reais!
 */
export type PotionFormula = Partial<Record<PotionColor, number>>;

export interface PotionPalette {
  readonly fill: string;
  readonly highlight: string;
}

export interface GameItem {
  readonly id: string;
  kind: ItemKind;
  name: string;
  /** Cor primária do líquido (POTION) ou da planta colhida (FLOWER) */
  potionColor?: PotionColor;
  /** Fórmula completa (suporta fusão de flores e frascos — Passo 6.9.3!) */
  potionFormula?: PotionFormula;
  /** Cor real resultante da mistura de pigmentos (quando fundida) */
  potionCustomHex?: PotionPalette;
  /** Nível do líquido dentro da garrafa (0 = vazia, 1 = cheia — Etapa 6.6/6.7) */
  potionFill?: number;
  /** Quantidade atual de flechas dentro da Aljava (QUIVER — Pack 3/13) */
  arrowCount?: number;
  /** Capacidade máxima de flechas da Aljava */
  maxArrows?: number;
  /** True quando o item exige empunhadura com as DUAS MÃOS (ex: Machado de Lenhador!) */
  twoHanded?: boolean;
  /** Posição orgânica normalizada X dentro da bolsa (0.14 .. 0.86) */
  bagX: number;
  /** Posição orgânica normalizada Y dentro da bolsa (0.24 .. 0.80) */
  bagY: number;
  /** Inclinação natural em graus dentro da bolsa (ex: -42°, +28°) */
  bagRotationDeg: number;
}

export function isTwoHandedItem(item: GameItem | null | undefined): boolean {
  return Boolean(item && (item.twoHanded || item.kind === 'AXE'));
}

/**
 * Mapa de cores vivas fiéis às 4 poções e ingredientes naturais do campo.
 */
export const POTION_HEX: Record<PotionColor, PotionPalette> = {
  green: { fill: '#22b34b', highlight: '#7ef29a' },
  red: { fill: '#c82032', highlight: '#ff7b89' },
  blue: { fill: '#1297dc', highlight: '#7cd8ff' },
  orange: { fill: '#f37a1d', highlight: '#ffc078' },
};

const POTION_RGB: Record<PotionColor, [number, number, number]> = {
  green: [34, 179, 75],
  red: [200, 32, 50],
  blue: [18, 151, 220],
  orange: [243, 122, 29],
};

function toHexByte(v: number): string {
  return Math.max(0, Math.min(255, Math.round(v)))
    .toString(16)
    .padStart(2, '0');
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
}

/**
 * Normaliza a fórmula de qualquer item de poção (retrocompatível com poções simples).
 */
export function getItemPotionFormula(item: Pick<GameItem, 'potionColor' | 'potionFormula'>): PotionFormula {
  if (item.potionFormula) {
    return item.potionFormula;
  }
  return item.potionColor ? { [item.potionColor]: 1 } : { green: 1 };
}

/**
 * Mistura as cores reais de uma fórmula alquímica (ex.: Vermelho + Azul = Roxo,
 * Azul + Verde = Turquesa, Vermelho + Laranja = Rubi-Fogo, etc.) e escolhe o
 * nome + paleta resultante!
 */
export function resolveMixedPotionMeta(formula: PotionFormula): {
  primaryColor: PotionColor;
  palette: PotionPalette;
  name: string;
  totalDoses: number;
} {
  const colors: PotionColor[] = ['red', 'blue', 'orange', 'green'];
  const present: Array<{ color: PotionColor; count: number }> = [];
  let totalDoses = 0;
  let primaryColor: PotionColor = 'green';
  let maxCount = 0;

  for (let i = 0; i < colors.length; i++) {
    const c = colors[i];
    const count = Math.max(0, Math.round(formula[c] ?? 0));
    if (count > 0) {
      present.push({ color: c, count });
      totalDoses += count;
      if (count > maxCount) {
        maxCount = count;
        primaryColor = c;
      }
    }
  }

  if (present.length === 0) {
    return {
      primaryColor: 'green',
      palette: POTION_HEX.green,
      name: POTION_NAMES.green,
      totalDoses: 1,
    };
  }

  // 1 única cor (sem limite de doses: 1=Normal, 2=Forte, 3=Suprema, 4+=Proibida ★N!)
  if (present.length === 1) {
    const { color, count } = present[0];
    const base = POTION_RGB[color];
    const boost = count >= 4 ? 1.24 : count === 3 ? 1.16 : count === 2 ? 1.07 : 1.0;
    const fill =
      count === 1
        ? POTION_HEX[color].fill
        : rgbToHex(base[0] * boost, base[1] * boost, base[2] * boost);
    const highlight =
      count === 1
        ? POTION_HEX[color].highlight
        : rgbToHex(
            base[0] + (255 - base[0]) * 0.62,
            base[1] + (255 - base[1]) * 0.62,
            base[2] + (255 - base[2]) * 0.62,
          );
    const tierSuffix =
      count >= 4
        ? ` Proibida ★${count}`
        : count === 3
          ? ' Suprema'
          : count === 2
            ? ' Forte'
            : '';
    const baseName = POTION_NAMES[color].split(' (')[0];
    const attrPart = POTION_NAMES[color].includes('(')
      ? ` (${POTION_NAMES[color].split('(')[1]}`
      : '';
    return {
      primaryColor: color,
      palette: { fill, highlight },
      name: `${baseName}${tierSuffix}${attrPart}`,
      totalDoses,
    };
  }

  // Mistura real de pigmentos entre 2+ cores!
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i < present.length; i++) {
    const [cr, cg, cb] = POTION_RGB[present[i].color];
    const w = present[i].count / totalDoses;
    r += cr * w;
    g += cg * w;
    b += cb * w;
  }

  // Ajuste de saturação para combinações clássicas ficarem bem vivas (ex.: Vermelho+Azul -> Roxo vibrante!)
  const hasRed = (formula.red ?? 0) > 0;
  const hasBlue = (formula.blue ?? 0) > 0;
  const hasGreen = (formula.green ?? 0) > 0;
  const hasOrange = (formula.orange ?? 0) > 0;

  let mixTitle = 'Elixir Alquímico';
  if (present.length === 2) {
    if (hasRed && hasBlue) {
      r = Math.min(255, r * 1.28);
      g *= 0.55;
      b = Math.min(255, b * 1.25);
      mixTitle = 'Poção Roxa (Força + Vel.)';
    } else if (hasBlue && hasGreen) {
      g = Math.min(255, g * 1.12);
      b = Math.min(255, b * 1.12);
      mixTitle = 'Poção Turquesa (Vel. + Vital.)';
    } else if (hasRed && hasOrange) {
      r = Math.min(255, r * 1.08);
      mixTitle = 'Poção Rubi-Solar (Força + Mãos)';
    } else if (hasGreen && hasOrange) {
      mixTitle = 'Poção Âmbar-Musgo (Vital. + Mãos)';
    } else if (hasRed && hasGreen) {
      mixTitle = 'Poção Bronze (Força + Vital.)';
    } else if (hasBlue && hasOrange) {
      mixTitle = 'Poção Tempestade (Vel. + Mãos)';
    }
  } else if (present.length === 3) {
    mixTitle = 'Elixir Triplo';
  } else {
    mixTitle = 'Elixir Supremo (4 Cores)';
  }

  const fill = rgbToHex(r, g, b);
  const highlight = rgbToHex(
    r + (255 - r) * 0.52,
    g + (255 - g) * 0.52,
    b + (255 - b) * 0.52,
  );

  return {
    primaryColor,
    palette: { fill, highlight },
    name: totalDoses >= 4 ? `${mixTitle} ★${totalDoses}` : totalDoses >= 3 && present.length === 2 ? `${mixTitle} ★` : mixTitle,
    totalDoses,
  };
}

export function getPotionPalette(
  item: Pick<GameItem, 'potionColor' | 'potionCustomHex'>,
): PotionPalette {
  if (item.potionCustomHex) return item.potionCustomHex;
  return POTION_HEX[item.potionColor ?? 'green'];
}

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
  return createFusedPotion({ [color]: 1 });
}

export function createFusedPotion(formula: PotionFormula): GameItem {
  const cleanFormula: PotionFormula = {};
  const colors: PotionColor[] = ['red', 'blue', 'orange', 'green'];
  for (let i = 0; i < colors.length; i++) {
    const c = colors[i];
    const v = Math.max(0, Math.round(formula[c] ?? 0));
    if (v > 0) cleanFormula[c] = v;
  }

  const meta = resolveMixedPotionMeta(cleanFormula);
  return {
    id: nextItemId(`potion-${meta.primaryColor}`),
    kind: 'POTION',
    name: meta.name,
    potionColor: meta.primaryColor,
    potionFormula: cleanFormula,
    potionCustomHex: meta.palette,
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
  quiver: GameItem;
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
    quiver: {
      id: 'item-quiver-starter',
      kind: 'QUIVER',
      name: 'Aljava de Couro',
      arrowCount: 16,
      maxArrows: 16,
      bagX: 0.82,
      bagY: 0.44,
      bagRotationDeg: 10,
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
      // Pack 3/13: Arco Curvo pronto na bolsa para equipar em qualquer mão!
      {
        id: 'item-bow-starter',
        kind: 'BOW',
        name: 'Arco Curvo',
        bagX: 0.2,
        bagY: 0.34,
        bagRotationDeg: 18,
      },
      // Pack 8/13: Machado de Lenhador (2 Mãos) pronto na bolsa para derrubar árvores e partir troncos!
      {
        id: 'item-axe-starter',
        kind: 'AXE',
        name: 'Machado de Lenhador (2 Mãos)',
        twoHanded: true,
        bagX: 0.56,
        bagY: 0.34,
        bagRotationDeg: -26,
      },
    ],
  };
}
