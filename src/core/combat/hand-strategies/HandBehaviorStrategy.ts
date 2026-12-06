/**
 * ============================================================================
 * ARQUIVO: src/core/combat/hand-strategies/HandBehaviorStrategy.ts
 * CAMADA: core/combat/hand-strategies (Simulação Pura — Padrão Strategy)
 * RESPONSABILIDADE: Definir o contrato único para o comportamento físico e
 *                   tático de qualquer item segurado por uma Hand (Espada,
 *                   Escudo, Mão Vazia, Poção ou Garrafa/Flor), eliminando
 *                   blocos gigantes de if/else em Hand.ts.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/entities/Hand.ts (apenas tipos)
 * - Usado por: Hand.ts, SwordHandStrategy.ts, ShieldHandStrategy.ts,
 *              UnarmedHandStrategy.ts, PotionHandStrategy.ts,
 *              UtilityHandStrategy.ts
 * ============================================================================
 */

import type { EquippedItemKind, Hand } from '../../entities/Hand.ts';

export interface HandStepContext {
  readonly hand: Hand;
  readonly dt: number;
  readonly powerFactor: number;
  readonly polarAngle: number;
  readonly radialSpeed: number;
  readonly tangentialSpeed: number;
  readonly tremorAngle: number;
}

export interface HandBehaviorStrategy {
  readonly supportedKinds: readonly EquippedItemKind[];
  /** Velocidade base de acompanhamento do mouse para este tipo de item */
  getBaseFollowRate(hand: Hand): number;
  /** Executa a lógica tática do frame e retorna o custo de stamina */
  stepActive(ctx: HandStepContext): number;
}
