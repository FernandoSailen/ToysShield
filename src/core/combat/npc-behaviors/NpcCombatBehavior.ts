/**
 * ============================================================================
 * ARQUIVO: src/core/combat/npc-behaviors/NpcCombatBehavior.ts
 * CAMADA: core/combat/npc-behaviors (Simulação Pura — Padrão Strategy para NPCs)
 * RESPONSABILIDADE: Definir o contrato único de tomada de decisão para qualquer
 *                   NPC do ToysShield (Duelista de Espada/Escudo, Pugilista,
 *                   Guarda, etc.), separando a inteligência tática da entidade
 *                   física NpcEntity.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/combat/StaminaSystem.ts,
 *               src/core/entities/Hand.ts,
 *               src/core/math/Vector2.ts
 * - Usado por: NpcEntity.ts, DuelistSwordShieldBehavior.ts
 * ============================================================================
 */

import type { EquippedItemKind, Hand } from '../../entities/Hand.ts';
import type { Vector2 } from '../../math/Vector2.ts';
import type { StaminaSystem } from '../StaminaSystem.ts';

export interface NpcPerceptionContext {
  readonly dt: number;
  readonly selfPos: Vector2;
  readonly homePos: Vector2;
  readonly targetPos: Vector2;
  readonly dx: number;
  readonly dy: number;
  readonly dist: number;
  readonly dirX: number;
  readonly dirY: number;
  readonly screenAngle: number;
  readonly stamina: StaminaSystem;
  readonly leftHand: Hand;
  readonly rightHand: Hand;
  readonly health: number;
  readonly maxHealth: number;
  /** Pack 10/15: false = NPC neutro/pacífico na sua cabana; true = provocado (revida!) */
  readonly isHostile: boolean;
}

export interface NpcActionIntent {
  readonly moveIntent: Vector2;
  shieldActive: boolean;
  swordActive: boolean;
  crouching: boolean;
  sprintMode: boolean;
  thrustVisual: number;
}

export interface NpcCombatBehavior {
  readonly id: string;
  readonly initialLeftItem: EquippedItemKind;
  readonly initialRightItem: EquippedItemKind;
  readonly maxHealth: number;
  readonly maxStamina: number;

  onRoundReset?(): void;
  decide(ctx: NpcPerceptionContext, out: NpcActionIntent): void;
}
