/**
 * ============================================================================
 * ARQUIVO: src/core/combat/DualHandController.ts
 * CAMADA: core/combat (Simulação Pura — Coordenador das Duas Mãos)
 * RESPONSABILIDADE: Traduzir os dados brutos de mouse (botão esquerdo, botão
 *                   direito, deltaX/deltaY e posição relativa ao corpo) junto
 *                   com as sensibilidades independentes de GameSettings em
 *                   movimentos físicos precisos das duas mãos e consumo no
 *                   StaminaSystem.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/combat/StaminaSystem.ts,
 *               src/core/entities/Hand.ts,
 *               src/core/entities/Player.ts,
 *               src/core/settings/GameSettings.ts
 * - Usado por: PlayingScreen.ts, StickmanRenderer.ts
 * ============================================================================
 */

import { Hand } from '../entities/Hand.ts';
import type { GameItem } from '../entities/Item.ts';
import { LOCOMOTION_CONSTANTS } from '../entities/Player.ts';
import type { GameSettings } from '../settings/GameSettings.ts';
import type { StaminaSystem } from './StaminaSystem.ts';

/**
 * Entrada pura de controle das mãos (desacoplada de DOM/HTML para futura rede!).
 */
export interface DualHandInput {
  /** Posição do cursor relativa ao ponto do chão sob o boneco (em pixels de tela) */
  cursorRelPlayerScreenX: number;
  cursorRelPlayerScreenY: number;
  /** Deslocamento do mouse neste frame (em pixels de tela) */
  mouseDeltaScreenX: number;
  mouseDeltaScreenY: number;
  leftDown: boolean;
  rightDown: boolean;
  leftJustPressed: boolean;
  rightJustPressed: boolean;
}

/** Altura média aproximada dos ombros acima do ponto do chão (unidades do protótipo) */
const APPROX_SHOULDER_Y_PROTO = -140;

export class DualHandController {
  /** Mão Esquerda (Botão Esquerdo do mouse — começa com Escudo) */
  public readonly leftHand: Hand;
  /** Mão Direita (Botão Direito do mouse — começa com Espada) */
  public readonly rightHand: Hand;

  private readonly settings: GameSettings;
  private readonly stamina: StaminaSystem;

  constructor(settings: GameSettings, stamina: StaminaSystem) {
    this.settings = settings;
    this.stamina = stamina;

    // Configuração inicial idêntica às suas artes do Inventário!
    this.leftHand = new Hand('LEFT', 'SHIELD');
    this.rightHand = new Hand('RIGHT', 'SWORD');
  }

  /**
   * Atualiza as duas mãos independentemente com suas sensibilidades configuradas
   * e alimenta o StaminaSystem.
   */
  public update(dt: number, input: DualHandInput): void {
    const { leftHandSensitivity, rightHandSensitivity } = this.settings.getSnapshot();
    const scale = LOCOMOTION_CONSTANTS.RENDER_SCALE;

    // Converte o cursor e os deltas de tela para o espaço local do boneco (unidades do protótipo)
    const cursorRelShoulderX = input.cursorRelPlayerScreenX / scale;
    const cursorRelShoulderY =
      input.cursorRelPlayerScreenY / scale - APPROX_SHOULDER_Y_PROTO;

    const baseDeltaProtoX = input.mouseDeltaScreenX / scale;
    const baseDeltaProtoY = input.mouseDeltaScreenY / scale;

    // 1. Mão Esquerda (Botão Esquerdo + leftHandSensitivity)
    this.leftHand.isActive = input.leftDown;
    if (input.leftJustPressed) {
      // No instante do clique, orienta a mão na direção onde o jogador clicou
      this.leftHand.setTargetClamped(cursorRelShoulderX, cursorRelShoulderY);
    } else if (input.leftDown) {
      this.leftHand.moveTargetBy(
        baseDeltaProtoX * leftHandSensitivity,
        baseDeltaProtoY * leftHandSensitivity,
      );
    }

    // 2. Mão Direita (Botão Direito + rightHandSensitivity)
    this.rightHand.isActive = input.rightDown;
    if (input.rightJustPressed) {
      this.rightHand.setTargetClamped(cursorRelShoulderX, cursorRelShoulderY);
    } else if (input.rightDown) {
      this.rightHand.moveTargetBy(
        baseDeltaProtoX * rightHandSensitivity,
        baseDeltaProtoY * rightHandSensitivity,
      );
    }

    // 3. Integra física das mãos e calcula o custo de stamina (0 em movimentos lentos!)
    const powerFactor = this.stamina.getPowerFactor();
    const leftCost = this.leftHand.stepPhysics(dt, powerFactor);
    const rightCost = this.rightHand.stepPhysics(dt, powerFactor);
    const totalCost = leftCost + rightCost;

    if (totalCost > 0) {
      this.stamina.consume(totalCost);
    }
    this.stamina.update(dt, totalCost > 0);
  }

  /**
   * Sincroniza os equipamentos das duas mãos com o InventorySystem.
   */
  public syncInventory(leftItem: GameItem | null, rightItem: GameItem | null): void {
    this.leftHand.syncEquippedItem(leftItem);
    this.rightHand.syncEquippedItem(rightItem);
  }

  /**
   * Solta suavemente as duas mãos (ex: quando o jogador abre o Menu ESC ou Inventário).
   */
  public releaseHands(): void {
    this.leftHand.isActive = false;
    this.rightHand.isActive = false;
  }
}
