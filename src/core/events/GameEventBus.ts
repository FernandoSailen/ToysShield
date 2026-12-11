/**
 * ============================================================================
 * ARQUIVO: src/core/events/GameEventBus.ts
 * CAMADA: core/events (Simulação Pura — Observer / Event Bus Leve)
 * RESPONSABILIDADE: Desacoplar completamente a simulação pura (core/) da
 *                   camada de apresentação (SparkSystem, ScreenShake,
 *                   SoundEffects), permitindo que sistemas de áudio e efeitos
 *                   escutem eventos tipados de combate, coleta, poções e flora
 *                   sem acoplar core/ a Canvas, DOM ou Web Audio!
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/combat/CombatPhysics.ts,
 *               src/core/entities/Hand.ts,
 *               src/core/entities/Item.ts
 * - Usado por: PlayingScreen.ts, SparkSystem.ts, ScreenShake.ts, SoundEffects.ts
 * ============================================================================
 */

import type { CombatEvent } from '../combat/CombatPhysics.ts';
import type { HandSide } from '../entities/Hand.ts';
import type { PotionColor } from '../entities/Item.ts';

export interface GameEventMap {
  /** Qualquer impacto físico de combate (SWORD_CLASH, SHIELD_BLOCK, BODY_HIT, PUNCH_HIT) */
  'combat:event': CombatEvent;
  /** Flor colorida ou arbusto verde cortado pela espada */
  'world:plantCut': { worldX: number; worldY: number; color: PotionColor };
  /** Item coletado do chão */
  'player:pickup': { side?: HandSide };
  /** Disparo de soco normal agressivo ou COMBO_PUNCH */
  'player:punchSnap': { isCombo: boolean };
  /** Gole periódico enquanto bebe uma poção */
  'player:drinkGlug': undefined;
  /** Som periódico enquanto enche garrafa no lago */
  'player:waterFill': undefined;
  /** Buff de poção ativado, craft concluído ou garrafa cheia de água */
  'player:chime': { color?: PotionColor };
  /** Arma/escudo solto por sobrecarga de exaustão após os 5s */
  'player:exhaustionDrop': { side: HandSide };
  /** Estouro sônico ao arrancar em super velocidade (Poção Azul+ — Pack 2/13) */
  'player:sonicBoom': {
    worldX: number;
    worldY: number;
    dirX: number;
    dirY: number;
    intensity: number;
  };
  /** Encaixe travado (LOCK 220°) de flecha/poção/espada na corda do arco (Pack 3/13) */
  'player:bowNock': { ammoCount: number };
  /** Disparo da corda do arco (twang + assobio proporcional à tensão — Pack 3/13) */
  'player:bowTwang': { tension: number; isHeavy: boolean };
  /** Queda de relâmpago durante tempestade (Pack 6/13) */
  'weather:lightning': { worldX: number; worldY: number; intensity: number };
}

export type GameEventName = keyof GameEventMap;
export type GameEventListener<K extends GameEventName> = (
  payload: GameEventMap[K],
) => void;

export class GameEventBus {
  private readonly listeners = new Map<
    GameEventName,
    Set<GameEventListener<never>>
  >();

  public on<K extends GameEventName>(
    event: K,
    listener: GameEventListener<K>,
  ): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener as GameEventListener<never>);

    return () => {
      set?.delete(listener as GameEventListener<never>);
    };
  }

  public emit<K extends GameEventName>(event: K, payload: GameEventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set || set.size === 0) return;

    for (const listener of set) {
      (listener as GameEventListener<K>)(payload);
    }
  }

  public clear(): void {
    this.listeners.clear();
  }
}
