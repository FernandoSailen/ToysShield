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
  leftJustReleased: boolean;
  rightJustReleased: boolean;
}

export interface DualHandStepResult {
  /** Mãos cuja pegada falhou após os 5s de sobrecarga em exaustão (devem dropar o item!) */
  exhaustionDroppedSides: HandSide[];
  /** True enquanto o jogador estiver ativamente forçando alguma mão já sem fôlego */
  isPushingWhileExhausted: boolean;
  /** Impulso corporal à frente gerado por um soco agressivo ou COMBO_PUNCH (px/s no mundo) */
  punchBodyLungeX: number;
  punchBodyLungeY: number;
  /** True no frame em que um soco normal agressivo disparou impulso */
  triggeredPunch: boolean;
  /** True no frame em que o combo cronometrado Esq->Dir disparou COMBO_PUNCH! */
  triggeredComboPunch: boolean;
}

const APPROX_SHOULDER_Y_PROTO = -140;

export class DualHandController {
  public readonly leftHand: Hand;
  public readonly rightHand: Hand;

  private readonly settings: GameSettings;
  private readonly stamina: StaminaSystem;

  // Etapa 6.3: controle de timing do combo Mão Esquerda (soltar) -> Mão Direita (soco potente)
  private leftPunchHoldTime = 0;
  private leftPunchCommitted = false;
  private rightComboWindow = 0;
  private leftPunchLungeCd = 0;
  private rightPunchLungeCd = 0;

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

    this.leftPunchLungeCd = Math.max(0, this.leftPunchLungeCd - dt);
    this.rightPunchLungeCd = Math.max(0, this.rightPunchLungeCd - dt);
    this.rightComboWindow = Math.max(0, this.rightComboWindow - dt);

    let punchBodyLungeX = 0;
    let punchBodyLungeY = 0;
    let triggeredPunch = false;
    let triggeredComboPunch = false;

    // 1. Mão Esquerda (Botão Esquerdo + leftHandSensitivity)
    this.leftHand.isActive = input.leftDown;
    if (input.leftJustPressed) {
      this.leftHand.setTargetClamped(cursorRelShoulderX, cursorRelShoulderY);
      if (this.leftHand.equippedItem === 'EMPTY') {
        this.leftPunchHoldTime = 0;
        this.leftPunchCommitted = Math.hypot(cursorRelShoulderX, cursorRelShoulderY) > 28;
      }
    } else if (input.leftDown) {
      this.leftHand.moveTargetBy(
        baseDeltaProtoX * leftHandSensitivity,
        baseDeltaProtoY * leftHandSensitivity,
      );
      if (this.leftHand.equippedItem === 'EMPTY') {
        this.leftPunchHoldTime += dt;
        if (
          this.leftHand.motionMode === 'PUNCH' ||
          this.leftHand.smoothedSpeed > 150 ||
          Math.hypot(this.leftHand.currentX, this.leftHand.currentY) > 36
        ) {
          this.leftPunchCommitted = true;
        }
      }
    }

    // Etapa 6.3: Soltar a mão esquerda vazia no timer correto (0.045s .. 0.62s)
    // abre a janela de combo potente para a mão direita!
    if (input.leftJustReleased) {
      if (
        this.leftHand.equippedItem === 'EMPTY' &&
        this.rightHand.equippedItem === 'EMPTY' &&
        this.leftPunchCommitted &&
        this.leftPunchHoldTime >= 0.045 &&
        this.leftPunchHoldTime <= 0.62
      ) {
        this.rightComboWindow = 0.45;
        this.rightHand.comboReadyGlow = 1.0;
      }
      this.leftPunchHoldTime = 0;
      this.leftPunchCommitted = false;
    }

    // 2. Mão Direita (Botão Direito + rightHandSensitivity + COMBO_PUNCH!)
    this.rightHand.isActive = input.rightDown;
    const canFireCombo =
      this.rightComboWindow > 0 && this.rightHand.equippedItem === 'EMPTY';

    if (canFireCombo) {
      this.rightHand.comboReadyGlow = Math.max(
        this.rightHand.comboReadyGlow,
        this.rightComboWindow / 0.45,
      );
    }

    const rightWantsCombo =
      canFireCombo &&
      (input.rightJustPressed ||
        (input.rightDown &&
          (Math.hypot(baseDeltaProtoX, baseDeltaProtoY) > 3.2 ||
            this.rightHand.smoothedSpeed > 135)));

    if (rightWantsCombo) {
      // BOOM! Combo Esq (solta no timing) -> Dir disparado com potência, alcance e velocidade extras!
      this.rightComboWindow = 0;
      this.rightHand.comboChargeTimer = 0.3;
      this.rightHand.comboReadyGlow = 0;

      const aimX = input.rightJustPressed ? cursorRelShoulderX : this.rightHand.targetX + baseDeltaProtoX * 3.5;
      const aimY = input.rightJustPressed ? cursorRelShoulderY : this.rightHand.targetY + baseDeltaProtoY * 3.5;
      const aimLen = Math.hypot(aimX, aimY) || 1;
      const dirX = aimX / aimLen;
      const dirY = aimY / aimLen;

      // Estica o braço direito até o alcance máximo turbinado (HAND_MAX_REACH + 18)!
      const reach = this.rightHand.getEffectiveMaxReach();
      this.rightHand.setTargetClamped(dirX * reach, dirY * reach);

      punchBodyLungeX += dirX * 112;
      punchBodyLungeY += dirY * 74;
      triggeredComboPunch = true;
      this.rightPunchLungeCd = 0.24;
    } else if (input.rightJustPressed) {
      this.rightHand.setTargetClamped(cursorRelShoulderX, cursorRelShoulderY);
    } else if (input.rightDown) {
      this.rightHand.moveTargetBy(
        baseDeltaProtoX * rightHandSensitivity,
        baseDeltaProtoY * rightHandSensitivity,
      );
    }

    // 2.5 Atualiza postura de Guarda Alta (mão vazia mantém punhos erguidos perto do rosto!)
    const updateHighGuard = (hand: Hand): void => {
      const targetGuard =
        hand.equippedItem === 'EMPTY' && hand.reachBlend < 0.12
          ? externalExertion
            ? 0.25
            : 1.0
          : 0;
      hand.highGuardBlend += (targetGuard - hand.highGuardBlend) * (1 - Math.exp(-11 * dt));
      if (targetGuard === 0 && hand.highGuardBlend < 0.01) {
        hand.highGuardBlend = 0;
      }
    };
    updateHighGuard(this.leftHand);
    updateHighGuard(this.rightHand);

    // 3. Integra física das mãos (passando powerFactor e fadiga de pegada para lentidão + tremor!)
    const powerFactor = this.stamina.getPowerFactor();
    const fatigueFactor = this.stamina.exhausted ? this.stamina.gripOverload : 0;
    const leftCost = this.leftHand.stepPhysics(dt, powerFactor, fatigueFactor);
    const rightCost = this.rightHand.stepPhysics(dt, powerFactor, fatigueFactor);
    const totalHandCost = leftCost + rightCost;

    // Impulso corporal leve para socos normais agressivos (peso atlético ao socar!)
    if (
      this.leftHand.equippedItem === 'EMPTY' &&
      this.leftHand.motionMode === 'PUNCH' &&
      this.leftPunchLungeCd <= 0
    ) {
      const len = Math.hypot(this.leftHand.targetX, this.leftHand.targetY) || 1;
      punchBodyLungeX += (this.leftHand.targetX / len) * 52;
      punchBodyLungeY += (this.leftHand.targetY / len) * 34;
      triggeredPunch = true;
      this.leftPunchLungeCd = 0.22;
    }
    if (
      !triggeredComboPunch &&
      this.rightHand.equippedItem === 'EMPTY' &&
      this.rightHand.motionMode === 'PUNCH' &&
      this.rightPunchLungeCd <= 0
    ) {
      const len = Math.hypot(this.rightHand.targetX, this.rightHand.targetY) || 1;
      punchBodyLungeX += (this.rightHand.targetX / len) * 52;
      punchBodyLungeY += (this.rightHand.targetY / len) * 34;
      triggeredPunch = true;
      this.rightPunchLungeCd = 0.22;
    }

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

    return {
      exhaustionDroppedSides,
      isPushingWhileExhausted,
      punchBodyLungeX,
      punchBodyLungeY,
      triggeredPunch,
      triggeredComboPunch,
    };
  }

  public syncInventory(leftItem: GameItem | null, rightItem: GameItem | null): void {
    this.leftHand.syncEquippedItem(leftItem);
    this.rightHand.syncEquippedItem(rightItem);
  }

  public releaseHands(): void {
    this.leftHand.isActive = false;
    this.rightHand.isActive = false;
    this.leftPunchHoldTime = 0;
    this.leftPunchCommitted = false;
    this.rightComboWindow = 0;
  }
}
