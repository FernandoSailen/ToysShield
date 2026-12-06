/**
 * ============================================================================
 * ARQUIVO: src/core/combat/DualHandController.ts
 * CAMADA: core/combat (Simulação Pura — Coordenador das Duas Mãos)
 * RESPONSABILIDADE: Traduzir os dados brutos de mouse (botão esquerdo, botão
 *                   direito, deltaX/deltaY e posição relativa ao corpo) junto
 *                   com as sensibilidades independentes de GameSettings em
 *                   movimentos físicos precisos das duas mãos, alimentar o
 *                   StaminaSystem e detectar falha de pegada (soltar arma ou
 *                   escudo) quando o jogador exige demais já sem fôlego.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/combat/StaminaSystem.ts,
 *               src/core/entities/Hand.ts,
 *               src/core/entities/Item.ts,
 *               src/core/entities/Player.ts,
 *               src/core/settings/GameSettings.ts
 * - Usado por: PlayingScreen.ts, StickmanRenderer.ts
 * ============================================================================
 */

import { Hand, type HandSide } from '../entities/Hand.ts';
import type { GameItem } from '../entities/Item.ts';
import { LOCOMOTION_CONSTANTS } from '../entities/Player.ts';
import type { GameSettings } from '../settings/GameSettings.ts';
import type { StaminaSystem } from './StaminaSystem.ts';

export interface DualHandInput {
  cursorRelPlayerScreenX: number;
  cursorRelPlayerScreenY: number;
  mouseDeltaScreenX: number;
  mouseDeltaScreenY: number;
  leftDown: boolean;
  rightDown: boolean;
  leftJustPressed: boolean;
  rightJustPressed: boolean;
}

export interface DualHandStepResult {
  /** Mãos cuja pegada falhou por exigir demais sem stamina (devem dropar o item!) */
  exhaustionDroppedSides: HandSide[];
}

const APPROX_SHOULDER_Y_PROTO = -140;

export class DualHandController {
  public readonly leftHand: Hand;
  public readonly rightHand: Hand;

  private readonly settings: GameSettings;
  private readonly stamina: StaminaSystem;

  constructor(settings: GameSettings, stamina: StaminaSystem) {
    this.settings = settings;
    this.stamina = stamina;

    this.leftHand = new Hand('LEFT', 'SHIELD');
    this.rightHand = new Hand('RIGHT', 'SWORD');
  }

  /**
   * Atualiza as duas mãos, alimenta a Stamina (combinando esforço das mãos +
   * esforço externo de corrida) e detecta se alguma mão deve soltar a arma ou
   * o escudo por sobrecarga de exaustão.
   */
  public update(
    dt: number,
    input: DualHandInput,
    externalExertion = false,
  ): DualHandStepResult {
    const { leftHandSensitivity, rightHandSensitivity } = this.settings.getSnapshot();
    const scale = LOCOMOTION_CONSTANTS.RENDER_SCALE;

    const cursorRelShoulderX = input.cursorRelPlayerScreenX / scale;
    const cursorRelShoulderY =
      input.cursorRelPlayerScreenY / scale - APPROX_SHOULDER_Y_PROTO;

    const baseDeltaProtoX = input.mouseDeltaScreenX / scale;
    const baseDeltaProtoY = input.mouseDeltaScreenY / scale;

    // 1. Mão Esquerda (Botão Esquerdo + leftHandSensitivity)
    this.leftHand.isActive = input.leftDown;
    if (input.leftJustPressed) {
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

    // 3. Integra física das mãos e consumo de stamina (0 em movimentos lentos!)
    const powerFactor = this.stamina.getPowerFactor();
    const leftCost = this.leftHand.stepPhysics(dt, powerFactor);
    const rightCost = this.rightHand.stepPhysics(dt, powerFactor);
    const totalHandCost = leftCost + rightCost;

    if (totalHandCost > 0) {
      this.stamina.consume(totalHandCost);
    }

    const isExerting = totalHandCost > 0 || externalExertion;
    this.stamina.update(dt, isExerting);

    // 4. Regra da Etapa 6.1: exigir demais já sem fôlego pode fazer soltar
    //    a espada ou o escudo da mão que está sendo forçada!
    const exhaustionDroppedSides: HandSide[] = [];

    if (this.stamina.exhausted) {
      const checkHandOverload = (hand: Hand, handCost: number): void => {
        if (hand.equippedItem === 'EMPTY' || !hand.isActive) return;

        // Considera "forçando" quando há golpe/giro rápido com arma ou esforço intenso segurando escudo
        const pushingHard =
          handCost > 0 ||
          hand.motionMode === 'FRENETIC' ||
          hand.motionMode === 'SWING' ||
          hand.motionMode === 'THRUST' ||
          (hand.equippedItem === 'SHIELD' && hand.smoothedSpeed > 260);

        if (!pushingHard) return;

        // ~0.65s de insistência contínua já exausto faz a mão perder a firmeza e soltar o item
        const overloadDelta =
          (hand.motionMode === 'FRENETIC' ? 1.85 : 1.35) * dt;
        if (this.stamina.registerOverexertion(overloadDelta)) {
          exhaustionDroppedSides.push(hand.side);
        }
      };

      checkHandOverload(this.rightHand, rightCost);
      checkHandOverload(this.leftHand, leftCost);
    }

    return { exhaustionDroppedSides };
  }

  public syncInventory(leftItem: GameItem | null, rightItem: GameItem | null): void {
    this.leftHand.syncEquippedItem(leftItem);
    this.rightHand.syncEquippedItem(rightItem);
  }

  public releaseHands(): void {
    this.leftHand.isActive = false;
    this.rightHand.isActive = false;
  }
}
