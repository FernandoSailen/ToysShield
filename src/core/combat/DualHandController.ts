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
import {
  EXHAUSTION_DROP_DURATION_SEC,
  type StaminaSystem,
} from './StaminaSystem.ts';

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
  /** Mãos cuja pegada falhou após os 5s de sobrecarga em exaustão (devem dropar o item!) */
  exhaustionDroppedSides: HandSide[];
  /** True enquanto o jogador estiver ativamente forçando alguma mão já sem fôlego */
  isPushingWhileExhausted: boolean;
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

    // 3. Integra física das mãos (passando powerFactor e fadiga de pegada para lentidão + tremor!)
    const powerFactor = this.stamina.getPowerFactor();
    const fatigueFactor = this.stamina.exhausted ? this.stamina.gripOverload : 0;
    const leftCost = this.leftHand.stepPhysics(dt, powerFactor, fatigueFactor);
    const rightCost = this.rightHand.stepPhysics(dt, powerFactor, fatigueFactor);
    const totalHandCost = leftCost + rightCost;

    if (totalHandCost > 0) {
      this.stamina.consume(totalHandCost);
    }

    // 4. Regra da Etapa 6.1 refinada: exige PELO MENOS 5 segundos contínuos forçando
    //    sem fôlego (gripOverload: 0 -> 1 em 5.0s) antes de a arma/escudo cair!
    const exhaustionDroppedSides: HandSide[] = [];
    let isPushingWhileExhausted = false;

    if (this.stamina.exhausted) {
      const mouseDemand = Math.hypot(baseDeltaProtoX, baseDeltaProtoY);
      const measureDemand = (hand: Hand, handCost: number): number => {
        if (hand.equippedItem === 'EMPTY' || !hand.isActive) return 0;

        // Mesmo quando a arma fica lenta/pesada nos últimos segundos, o atraso
        // entre o alvo do mouse e a mão (lag) confirma que o jogador ainda está forçando!
        const lag = Math.hypot(hand.targetX - hand.currentX, hand.targetY - hand.currentY);
        const pushing =
          handCost > 0 ||
          lag > 7.5 ||
          mouseDemand > 2.2 ||
          hand.motionMode === 'FRENETIC' ||
          hand.motionMode === 'SWING' ||
          hand.motionMode === 'THRUST' ||
          hand.smoothedSpeed > 130;

        if (!pushing) return 0;
        return 1 + handCost * 20 + lag * 0.08 + hand.smoothedSpeed * 0.005;
      };

      const rightEffort = measureDemand(this.rightHand, rightCost);
      const leftEffort = measureDemand(this.leftHand, leftCost);

      if (rightEffort > 0 || leftEffort > 0) {
        isPushingWhileExhausted = true;
        // Avança UMA única vez por frame (máximo 1/5.0 por segundo) -> mínimo de 5s garantido!
        const overloadDelta = dt / EXHAUSTION_DROP_DURATION_SEC;
        if (this.stamina.registerOverexertion(overloadDelta)) {
          const dropSide: HandSide = rightEffort >= leftEffort ? 'RIGHT' : 'LEFT';
          exhaustionDroppedSides.push(dropSide);
        }
      }
    }

    const isExerting = totalHandCost > 0 || externalExertion || isPushingWhileExhausted;
    this.stamina.update(dt, isExerting);

    return { exhaustionDroppedSides, isPushingWhileExhausted };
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
