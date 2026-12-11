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
import type { GameItem, PotionColor, PotionFormula } from '../entities/Item.ts';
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
  /** Poções bebidas completamente neste frame (com fórmula fundida completa!) */
  consumedPotions: Array<{ side: HandSide; color: PotionColor; formula: PotionFormula }>;
  /** Atualizações contínuas do nível de líquido na garrafa */
  potionFillUpdates: Array<{ side: HandSide; fill: number }>;
  /** True enquanto o personagem está ativamente bebendo uma poção */
  isDrinkingAny: boolean;
}

const APPROX_SHOULDER_Y_PROTO = -140;

export class DualHandController {
  public readonly leftHand: Hand;
  public readonly rightHand: Hand;

  private readonly settings: GameSettings;
  private readonly stamina: StaminaSystem;

  // Etapa 6.3: controle de guarda alta sob clique, retorno elástico e combo Esq -> Dir
  private leftPunchHoldTime = 0;
  private leftPunchCommitted = false;
  private rightComboWindow = 0;
  private leftPunchLungeCd = 0;
  private rightPunchLungeCd = 0;
  private leftMouseIdleTime = 0;
  private rightMouseIdleTime = 0;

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
    crouchAmount = 0,
    handSpeedMultiplier = 1.0,
  ): DualHandStepResult {
    const { leftHandSensitivity, rightHandSensitivity } = this.settings.getSnapshot();
    const scale = LOCOMOTION_CONSTANTS.RENDER_SCALE;
    const speedInputBoost = 1 + (handSpeedMultiplier - 1) * 0.45;
    const effLeftSens = leftHandSensitivity * speedInputBoost;
    const effRightSens = rightHandSensitivity * speedInputBoost;

    // Acompanha o rebaixamento real do ombro quando o personagem está agachado!
    const shoulderYProto = APPROX_SHOULDER_Y_PROTO + crouchAmount * 40;
    const cursorRelShoulderX = input.cursorRelPlayerScreenX / scale;
    const cursorRelShoulderY = input.cursorRelPlayerScreenY / scale - shoulderYProto;

    const baseDeltaProtoX = input.mouseDeltaScreenX / scale;
    const baseDeltaProtoY = input.mouseDeltaScreenY / scale;

    this.leftPunchLungeCd = Math.max(0, this.leftPunchLungeCd - dt);
    this.rightPunchLungeCd = Math.max(0, this.rightPunchLungeCd - dt);
    this.rightComboWindow = Math.max(0, this.rightComboWindow - dt);

    let punchBodyLungeX = 0;
    let punchBodyLungeY = 0;
    let triggeredPunch = false;
    let triggeredComboPunch = false;

    // Âncora da Guarda Alta (punhos junto ao queixo/rosto voltados levemente na direção do cursor)
    const cursorBiasX =
      cursorRelShoulderX > 12 ? 9 : cursorRelShoulderX < -12 ? -9 : 0;
    const leftGuardX = -11 + cursorBiasX;
    const leftGuardY = -18;
    const rightGuardX = 12 + cursorBiasX;
    const rightGuardY = -18;

    const rawDeltaMag = Math.hypot(baseDeltaProtoX, baseDeltaProtoY);
    const mouseIsMoving = rawDeltaMag > 1.25;
    const isTwoHandedAxe =
      this.leftHand.equippedItem === 'AXE' && this.rightHand.equippedItem === 'AXE';

    if (isTwoHandedAxe) {
      // Pack 8/13 (Simplificado) — Ambas as mãos seguram no MESMO ponto do cabo;
      // qualquer clique (LMB/RMB) move o Machado com a ponta seguindo o mouse igual à Espada!
      const anyDown = input.leftDown || input.rightDown;
      const justPressed =
        (input.leftJustPressed && !input.rightDown) ||
        (input.rightJustPressed && !input.leftDown);
      this.rightHand.isActive = anyDown;
      this.leftHand.isActive = anyDown;

      if (justPressed) {
        this.rightHand.setTargetClamped(cursorRelShoulderX, cursorRelShoulderY);
      } else if (anyDown) {
        this.rightHand.moveTargetBy(
          baseDeltaProtoX * effRightSens,
          baseDeltaProtoY * effRightSens,
        );
      }
      this.leftHand.setTargetClamped(this.rightHand.targetX, this.rightHand.targetY);
    } else {
    // 1. Mão Esquerda (Botão Esquerdo + leftHandSensitivity)
    this.leftHand.isActive = input.leftDown;
    if (this.leftHand.equippedItem === 'EMPTY') {
      // Mão vazia: ao clicar/segurar sobe para GUARDA ALTA; só projeta o golpe quando mexe o mouse!
      if (input.leftJustPressed) {
        this.leftHand.setTargetClamped(leftGuardX, leftGuardY);
        this.leftHand.currentX = leftGuardX;
        this.leftHand.currentY = leftGuardY;
        this.leftPunchHoldTime = 0;
        this.leftPunchCommitted = false;
        this.leftMouseIdleTime = 0;
      } else if (input.leftDown) {
        this.leftPunchHoldTime += dt;
        if (mouseIsMoving) {
          this.leftMouseIdleTime = 0;
          // Movimento linear ou rotacional do mouse projeta o soco direto da guarda alta!
          const punchGain = 1.45;
          this.leftHand.moveTargetBy(
            baseDeltaProtoX * effLeftSens * punchGain,
            baseDeltaProtoY * effLeftSens * punchGain,
          );
          if (
            this.leftHand.motionMode === 'PUNCH' ||
            rawDeltaMag > 5.5 ||
            Math.hypot(this.leftHand.targetX - leftGuardX, this.leftHand.targetY - leftGuardY) > 22
          ) {
            this.leftPunchCommitted = true;
          }
        } else {
          // Segurando o clique parado -> recolhe suavemente de volta à Guarda Alta!
          this.leftMouseIdleTime += dt;
          if (this.leftMouseIdleTime > 0.14) {
            const ret = 1 - Math.exp(-10 * dt);
            this.leftHand.setTargetClamped(
              this.leftHand.targetX + (leftGuardX - this.leftHand.targetX) * ret,
              this.leftHand.targetY + (leftGuardY - this.leftHand.targetY) * ret,
            );
          }
        }
      }
    } else if (input.leftJustPressed) {
      this.leftHand.setTargetClamped(cursorRelShoulderX, cursorRelShoulderY);
    } else if (input.leftDown) {
      this.leftHand.moveTargetBy(
        baseDeltaProtoX * effLeftSens,
        baseDeltaProtoY * effLeftSens,
      );
    }

    // Etapa 6.3: Soltar a mão esquerda vazia no timer correto após projetar um golpe
    // abre a janela de combo potente para a mão direita!
    if (input.leftJustReleased) {
      if (
        this.leftHand.equippedItem === 'EMPTY' &&
        this.rightHand.equippedItem === 'EMPTY' &&
        this.leftPunchCommitted &&
        this.leftPunchHoldTime >= 0.045 &&
        this.leftPunchHoldTime <= 0.72
      ) {
        this.rightComboWindow = 0.5;
        this.rightHand.comboReadyGlow = 1.0;
      }
      this.leftPunchHoldTime = 0;
      this.leftPunchCommitted = false;
      this.leftMouseIdleTime = 0;
    }

    // 2. Mão Direita (Botão Direito + rightHandSensitivity + COMBO_PUNCH!)
    this.rightHand.isActive = input.rightDown;
    const canFireCombo =
      this.rightComboWindow > 0 && this.rightHand.equippedItem === 'EMPTY';

    if (canFireCombo) {
      this.rightHand.comboReadyGlow = Math.max(
        this.rightHand.comboReadyGlow,
        this.rightComboWindow / 0.5,
      );
    }

    if (this.rightHand.equippedItem === 'EMPTY') {
      if (input.rightJustPressed) {
        // Sobe primeiro na Guarda Alta (pronta para disparar assim que mexer o mouse!)
        this.rightHand.setTargetClamped(rightGuardX, rightGuardY);
        this.rightHand.currentX = rightGuardX;
        this.rightHand.currentY = rightGuardY;
        this.rightMouseIdleTime = 0;
      }

      if (input.rightDown) {
        if (mouseIsMoving) {
          this.rightMouseIdleTime = 0;
          if (canFireCombo && rawDeltaMag > 2.4) {
            // BOOM! Combo Esq (solta no timing) -> Dir mexendo o mouse dispara COMBO_PUNCH!
            this.rightComboWindow = 0;
            this.rightHand.comboChargeTimer = 0.3;
            this.rightHand.comboReadyGlow = 0;

            const dirX = baseDeltaProtoX / rawDeltaMag;
            const dirY = baseDeltaProtoY / rawDeltaMag;
            const reach = this.rightHand.getEffectiveMaxReach();
            this.rightHand.setTargetClamped(dirX * reach, dirY * reach);

            punchBodyLungeX += dirX * 112;
            punchBodyLungeY += dirY * 74;
            triggeredComboPunch = true;
            this.rightPunchLungeCd = 0.24;
          } else {
            const punchGain = this.rightHand.comboChargeTimer > 0 ? 1.85 : 1.45;
            this.rightHand.moveTargetBy(
              baseDeltaProtoX * effRightSens * punchGain,
              baseDeltaProtoY * effRightSens * punchGain,
            );
          }
        } else {
          // Segurando o botão direito parado -> mantém / retorna suavemente para a Guarda Alta!
          this.rightMouseIdleTime += dt;
          if (this.rightMouseIdleTime > 0.14 && this.rightHand.comboChargeTimer <= 0) {
            const ret = 1 - Math.exp(-10 * dt);
            this.rightHand.setTargetClamped(
              this.rightHand.targetX + (rightGuardX - this.rightHand.targetX) * ret,
              this.rightHand.targetY + (rightGuardY - this.rightHand.targetY) * ret,
            );
          }
        }
      }
    } else if (input.rightJustPressed) {
      this.rightHand.setTargetClamped(cursorRelShoulderX, cursorRelShoulderY);
    } else if (input.rightDown) {
      this.rightHand.moveTargetBy(
        baseDeltaProtoX * effRightSens,
        baseDeltaProtoY * effRightSens,
      );
    }
    } // fim do else (!isTwoHandedAxe)

    // 3. Integra física das mãos (passando powerFactor, fadiga e bônus de velocidade da Poção Laranja!)
    const powerFactor = this.stamina.getPowerFactor();
    const fatigueFactor = this.stamina.exhausted ? this.stamina.gripOverload : 0;
    const leftCost = this.leftHand.stepPhysics(dt, powerFactor, fatigueFactor, handSpeedMultiplier);
    const rightCost = this.rightHand.stepPhysics(dt, powerFactor, fatigueFactor, handSpeedMultiplier);
    let totalHandCost = isTwoHandedAxe ? rightCost * 1.15 : leftCost + rightCost;

    // Ambas as mãos seguram exatamente no MESMO ponto do cabo do Machado (sem deslocamento!)
    if (isTwoHandedAxe) {
      this.leftHand.currentX = this.rightHand.currentX;
      this.leftHand.currentY = this.rightHand.currentY;
      this.leftHand.itemAngle = this.rightHand.itemAngle;
      this.leftHand.controlBlend = this.rightHand.controlBlend;
      this.leftHand.smoothedSpeed = this.rightHand.smoothedSpeed;
    }

    const consumedPotions: Array<{
      side: HandSide;
      color: PotionColor;
      formula: PotionFormula;
    }> = [];
    const potionFillUpdates: Array<{ side: HandSide; fill: number }> = [];
    for (const h of [this.leftHand, this.rightHand]) {
      if (h.equippedItem === 'POTION') {
        if (h.isDrinking || h.justFinishedPotionColor) {
          potionFillUpdates.push({ side: h.side, fill: h.potionFill });
        }
        if (h.justFinishedPotionColor) {
          consumedPotions.push({
            side: h.side,
            color: h.justFinishedPotionColor,
            formula: h.justFinishedPotionFormula ?? { [h.justFinishedPotionColor]: 1 },
          });
        }
      }
    }
    const isDrinkingAny = this.leftHand.isDrinking || this.rightHand.isDrinking;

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

    // Stamina liquefeita em Dupla Ativação: manter Escudo + Espada ativos AO MESMO TEMPO
    // drena fôlego rapidamente! Para atacar com eficiência, solte o escudo durante o golpe.
    const leftShieldActive =
      this.leftHand.isActive && this.leftHand.equippedItem === 'SHIELD';
    const rightShieldActive =
      this.rightHand.isActive && this.rightHand.equippedItem === 'SHIELD';
    const leftSwordActive =
      this.leftHand.isActive && this.leftHand.equippedItem === 'SWORD';
    const rightSwordActive =
      this.rightHand.isActive && this.rightHand.equippedItem === 'SWORD';
    const dualShieldSwordActive =
      (leftShieldActive && rightSwordActive) || (rightShieldActive && leftSwordActive);

    if (dualShieldSwordActive) {
      totalHandCost += 14.0 * dt;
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
          dualShieldSwordActive ||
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
      consumedPotions,
      potionFillUpdates,
      isDrinkingAny,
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
