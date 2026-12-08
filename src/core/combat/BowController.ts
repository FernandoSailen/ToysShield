/**
 * ============================================================================
 * ARQUIVO: src/core/combat/BowController.ts
 * CAMADA: core/combat (Simulação Pura — Máquina de Estados do Arco e Flecha)
 * RESPONSABILIDADE: Controlar toda a mecânica dual-mouse do Arco Curvo:
 *                   1. EMPTY: sem munição, braço do arco esticado para baixo
 *                      apontando à frente do pé.
 *                   2. NOCK_ARC (220°): clicar a mão livre/apoio leva-a atrás da
 *                      cabeça (aljava); varrer o mouse para baixo (~220°) até os
 *                      joelhos trava (LOCK) a munição no arco! Antes de 220°,
 *                      voltar de baixo para cima devolve à aljava sem gastar!
 *                   3. ARMED (Mira + Força ao Centro): braço do arco SEMPRE
 *                      esticado acompanhando o ângulo do mouse; segurar o clique
 *                      da mão de apoio e puxar o mouse em direção ao centro do
 *                      personagem estica a corda (0% -> 100%) definindo a força!
 *                   4. Munições suportadas: 1 a 4 Flechas (leque até 30°),
 *                      Poção (arremesso parabólico) e Espada (lançamento girando!).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/combat/StaminaSystem.ts,
 *               src/core/entities/Hand.ts,
 *               src/core/entities/Item.ts,
 *               src/core/entities/Player.ts,
 *               src/core/math/MathUtils.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import type { Hand, HandSide } from '../entities/Hand.ts';
import type { GameItem, PotionColor, PotionPalette } from '../entities/Item.ts';
import { LOCOMOTION_CONSTANTS } from '../entities/Player.ts';
import { clamp, DEG, lerp, shortestAngleDelta } from '../math/MathUtils.ts';
import type { StaminaSystem } from './StaminaSystem.ts';

export type BowPhase = 'EMPTY' | 'NOCK_ARC' | 'ARMED' | 'RELEASE';
export type BowAmmoKind = 'NONE' | 'ARROW' | 'POTION' | 'SWORD';

export interface BowMouseFrame {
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

export interface BowFiredShot {
  readonly kind: 'ARROW' | 'POTION' | 'SWORD';
  readonly count: number;
  readonly aimAngle: number;
  readonly tension: number;
  readonly spreadTotalRad: number;
  readonly originOffsetX: number;
  readonly originOffsetY: number;
  readonly potionColor?: PotionColor;
  readonly potionPalette?: PotionPalette;
  readonly consumedSupportSide?: HandSide;
}

export interface BowStepResult {
  readonly active: boolean;
  readonly nockLockedCount: number;
  readonly firedShot: BowFiredShot | null;
  readonly aimAngle: number;
  readonly isDrawing: boolean;
}

const BOW_REACH_PROTO = 70.5;
const NOCK_LOCK_DEG = 212; // ~220° de varredura de trás da cabeça até os joelhos!

export class BowController {
  public phase: BowPhase = 'EMPTY';
  public nockedKind: BowAmmoKind = 'NONE';
  public nockedCount = 0;
  public nockedPotionColor?: PotionColor;
  public nockedPotionPalette?: PotionPalette;
  public nockedFromSupportSide?: HandSide;

  /** Progresso angular do gesto de saque na aljava até os joelhos (0° .. 220°) */
  public nockArcDeg = 0;
  /** Direção atual de mira do arco (radianos em tela: 0 = direita, +π/2 = baixo) */
  public aimAngle = 0;
  /** Tensão atual da corda (0..1) controlada pela aproximação do mouse ao centro */
  public drawTension = 0;
  /** Vibração amortecida pós-disparo (twang) */
  public twang = 0;

  private releaseTimer = 0;
  private lastBowSide: HandSide | null = null;
  private tremorClock = 0;

  public reset(): void {
    this.phase = 'EMPTY';
    this.nockedKind = 'NONE';
    this.nockedCount = 0;
    this.nockedPotionColor = undefined;
    this.nockedPotionPalette = undefined;
    this.nockedFromSupportSide = undefined;
    this.nockArcDeg = 0;
    this.drawTension = 0;
    this.twang = 0;
    this.releaseTimer = 0;
  }

  /**
   * Detecta se o jogador está com um Arco Curvo equipado em uma das mãos e,
   * em caso positivo, executa toda a coreografia dual-mouse do arco.
   */
  public update(
    dt: number,
    leftHand: Hand,
    rightHand: Hand,
    leftItem: GameItem | null,
    rightItem: GameItem | null,
    input: BowMouseFrame,
    stamina: StaminaSystem,
    facingSign: 1 | -1,
  ): BowStepResult {
    const bowSide: HandSide | null =
      leftHand.equippedItem === 'BOW'
        ? 'LEFT'
        : rightHand.equippedItem === 'BOW'
          ? 'RIGHT'
          : null;

    if (!bowSide) {
      if (this.lastBowSide !== null) {
        this.reset();
        this.clearHandVisuals(leftHand);
        this.clearHandVisuals(rightHand);
        this.lastBowSide = null;
      }
      return {
        active: false,
        nockLockedCount: 0,
        firedShot: null,
        aimAngle: this.aimAngle,
        isDrawing: false,
      };
    }

    if (this.lastBowSide !== bowSide) {
      this.reset();
      this.lastBowSide = bowSide;
      this.aimAngle = facingSign >= 0 ? 0 : Math.PI;
    }

    const bowHand = bowSide === 'LEFT' ? leftHand : rightHand;
    const supportHand = bowSide === 'LEFT' ? rightHand : leftHand;
    const supportSide: HandSide = bowSide === 'LEFT' ? 'RIGHT' : 'LEFT';
    const supportItem = supportSide === 'LEFT' ? leftItem : rightItem;

    const bowDown = bowSide === 'LEFT' ? input.leftDown : input.rightDown;
    const drawDown = supportSide === 'LEFT' ? input.leftDown : input.rightDown;
    const drawJustPressed =
      supportSide === 'LEFT' ? input.leftJustPressed : input.rightJustPressed;
    const drawJustReleased =
      supportSide === 'LEFT' ? input.leftJustReleased : input.rightJustReleased;

    const scale = LOCOMOTION_CONSTANTS.RENDER_SCALE;
    // Posição do cursor relativa ao centro do torso/ombro do personagem (espaço protótipo)
    const relX = input.cursorRelPlayerScreenX / scale;
    const relY = input.cursorRelPlayerScreenY / scale + 112;
    const cursorDist = Math.hypot(relX, relY);
    const cursorAng = Math.atan2(relY, relX);

    this.twang = Math.max(0, this.twang - dt * 3.8);
    this.tremorClock += dt * 34;

    let nockLockedCount = 0;
    let firedShot: BowFiredShot | null = null;
    let isDrawing = false;

    // Ângulo baixo padrão do arco quando VAZIO (esticado para baixo à frente do pé!)
    const emptyDownAngle = facingSign >= 0 ? 1.12 : Math.PI - 1.12;
    const downX = Math.cos(emptyDownAngle) * (BOW_REACH_PROTO * 0.94);
    const downY = Math.sin(emptyDownAngle) * (BOW_REACH_PROTO * 0.94);

    if (this.phase === 'RELEASE') {
      this.releaseTimer = Math.max(0, this.releaseTimer - dt);
      bowHand.isActive = bowDown || this.releaseTimer > 0.08;
      supportHand.isActive = false;
      supportHand.holdingNockArrow = false;
      const recoilAng = this.aimAngle - facingSign * 0.14 * (this.releaseTimer / 0.22);
      this.driveHandDirect(
        bowHand,
        Math.cos(recoilAng) * BOW_REACH_PROTO,
        Math.sin(recoilAng) * BOW_REACH_PROTO,
        recoilAng,
        dt,
        24,
      );
      if (this.releaseTimer <= 0) {
        this.phase = 'EMPTY';
      }
      this.syncHandVisuals(bowHand, supportHand);
      return {
        active: true,
        nockLockedCount: 0,
        firedShot: null,
        aimAngle: this.aimAngle,
        isDrawing: false,
      };
    }

    // ------------------------------------------------------------------------
    // ESTADO 1: ARCO VAZIO (EMPTY)
    // Condição: sem flecha/munição, braço do arco fica esticado para baixo à frente do pé!
    // ------------------------------------------------------------------------
    if (this.phase === 'EMPTY') {
      this.drawTension = 0;
      bowHand.isActive = bowDown || drawDown;
      supportHand.isActive = false;
      supportHand.holdingNockArrow = false;

      if (bowHand.isActive) {
        this.driveHandDirect(bowHand, downX, downY, emptyDownAngle, dt, 16);
      }

      // Clicar na mão livre/de apoio inicia o saque atrás da cabeça (arco de 220°!)
      if (drawJustPressed) {
        const canLoadSupport =
          supportHand.equippedItem === 'EMPTY' ||
          supportHand.equippedItem === 'POTION' ||
          supportHand.equippedItem === 'SWORD';
        if (canLoadSupport) {
          this.phase = 'NOCK_ARC';
          this.nockArcDeg = 12; // Começa atrás da cabeça / aljava!
        }
      }
    }

    // ------------------------------------------------------------------------
    // ESTADO 2: SAQUE NA ALJAVA & ARCO DE 220° (NOCK_ARC)
    // Vai de trás da cabeça (0°) por cima até os joelhos (220°).
    // - Antes de 220°: mover de baixo para cima devolve à aljava (cancela!).
    // - Ao completar ~220°: LOCK irreversível na corda -> ARMED!
    // ------------------------------------------------------------------------
    if (this.phase === 'NOCK_ARC') {
      bowHand.isActive = true;
      supportHand.isActive = true;
      supportHand.holdingNockArrow = supportHand.equippedItem === 'EMPTY';

      // Mantém o arco firme embaixo nos joelhos esperando o encaixe!
      this.driveHandDirect(bowHand, downX, downY, emptyDownAngle, dt, 18);

      // Contribuição natural do movimento do mouse:
      // - Mover para baixo (+deltaY) ou varrer no sentido do arco avança 0° -> 220°
      // - Mover para cima (-deltaY) reverte 220° -> 0° (devolve para a aljava!)
      const forwardSweep =
        input.mouseDeltaScreenY * 0.92 +
        input.mouseDeltaScreenX * facingSign * 0.35;
      this.nockArcDeg = clamp(this.nockArcDeg + forwardSweep, 0, 225);

      // Também permite guiar diretamente pela posição vertical do cursor ao redor do boneco
      const cursorProgressDeg = clamp(((relY + 70) / 145) * 225, 0, 225);
      if (Math.abs(input.mouseDeltaScreenX) + Math.abs(input.mouseDeltaScreenY) > 1.2) {
        this.nockArcDeg = lerp(this.nockArcDeg, cursorProgressDeg, clamp(dt * 4.5, 0, 0.35));
      }

      // Trajetória visual em arco de 220°: atrás da cabeça (-135°) -> topo (-90°) -> frente (0°) -> joelhos (+85°)
      const arcRad =
        facingSign >= 0
          ? (-135 + this.nockArcDeg) * DEG
          : (-45 - this.nockArcDeg) * DEG;
      const arcRadius = lerp(42, 62, clamp(this.nockArcDeg / 220, 0, 1));
      const supX = Math.cos(arcRad) * arcRadius;
      const supY = Math.sin(arcRad) * arcRadius - 12 * (1 - this.nockArcDeg / 220);
      this.driveHandDirect(supportHand, supX, supY, arcRad + facingSign * 0.6, dt, 26);

      if (this.nockArcDeg >= NOCK_LOCK_DEG) {
        // LOCK! Munição encaixada no arco — não volta mais para a aljava!
        if (supportHand.equippedItem === 'POTION') {
          this.nockedKind = 'POTION';
          this.nockedCount = 1;
          this.nockedPotionColor = supportHand.equippedPotionColor;
          this.nockedPotionPalette = supportHand.equippedPotionPalette;
          this.nockedFromSupportSide = supportSide;
        } else if (supportHand.equippedItem === 'SWORD') {
          this.nockedKind = 'SWORD';
          this.nockedCount = 1;
          this.nockedFromSupportSide = supportSide;
        } else {
          this.nockedKind = 'ARROW';
          this.nockedCount = Math.min(4, this.nockedCount + 1);
          this.nockedFromSupportSide = undefined;
        }

        this.phase = 'ARMED';
        this.drawTension = 0.08;
        this.aimAngle = cursorAng;
        supportHand.holdingNockArrow = false;
        nockLockedCount = this.nockedCount;
      } else if (!drawDown || (this.nockArcDeg <= 5 && input.mouseDeltaScreenY < -2)) {
        // Devolveu para cima na aljava ou soltou antes de 220°: cancela limpo!
        supportHand.holdingNockArrow = false;
        this.phase = this.nockedCount > 0 ? 'ARMED' : 'EMPTY';
        this.nockArcDeg = 0;
      }
    }

    // ------------------------------------------------------------------------
    // ESTADO 3: ARMADO — MIRA 360° + FORÇA AO CENTRO + ATÉ 4 FLECHAS!
    // - Braço do arco SEMPRE esticado acompanhando o ângulo do mouse!
    // - Segurar a mão livre e aproximar o mouse do centro do personagem estica
    //   a corda (drawTension: 0 -> 1); soltar a mão livre DISPARA!
    // ------------------------------------------------------------------------
    if (this.phase === 'ARMED') {
      // Permite empilhar até 4 flechas: se clicar a mão vazia com o cursor atrás/acima
      // da cabeça enquanto ainda não esticou a corda, faz novo saque de 220°!
      if (
        drawJustPressed &&
        this.nockedKind === 'ARROW' &&
        this.nockedCount < 4 &&
        supportHand.equippedItem === 'EMPTY' &&
        relY < -32 &&
        this.drawTension < 0.2
      ) {
        this.phase = 'NOCK_ARC';
        this.nockArcDeg = 14;
      } else {
        bowHand.isActive = true;
        supportHand.isActive = drawDown;
        supportHand.holdingNockArrow = false;

        // Mira livre 360° enquanto a mão do arco (ou de apoio) está segurada
        if (bowDown || drawDown) {
          const dAng = shortestAngleDelta(this.aimAngle, cursorAng);
          const aimRate = this.nockedKind === 'SWORD' ? 11 : 18;
          this.aimAngle += dAng * (1 - Math.exp(-aimRate * dt));
        }

        // Força controlada puxando o mouse em direção ao CENTRO do personagem
        // (r: 145px fora -> 0% força; r: 40px perto do centro -> 100% força!)
        if (drawDown) {
          isDrawing = true;
          const targetTension = clamp((148 - cursorDist) / (148 - 40), 0.12, 1.0);
          // Também permite puxar sutilmente movendo o mouse no sentido oposto à mira
          const aimDirX = Math.cos(this.aimAngle);
          const aimDirY = Math.sin(this.aimAngle);
          const pullBackDelta =
            -(input.mouseDeltaScreenX * aimDirX + input.mouseDeltaScreenY * aimDirY) * 0.0055;
          const desired = clamp(
            Math.max(targetTension, this.drawTension + pullBackDelta),
            0.12,
            1.0,
          );
          const drawSpeed = this.nockedKind === 'SWORD' ? 7.5 : 12.5;
          this.drawTension = lerp(this.drawTension, desired, 1 - Math.exp(-drawSpeed * dt));

          // Gasto moderado de stamina ao segurar tensão alta (Espada exige mais!)
          const heavyMult = this.nockedKind === 'SWORD' ? 1.8 : 1.0;
          if (this.drawTension > 0.35) {
            stamina.consume((5.5 + this.drawTension * 8.5) * heavyMult * dt);
          }
        } else if (drawJustReleased && this.drawTension >= 0.16) {
          // DISPARO!
          const count = this.nockedKind === 'ARROW' ? Math.max(1, this.nockedCount) : 1;
          const spreadDeg = count > 1 ? Math.min(30, (count - 1) * 10) : 0;
          const originX = Math.cos(this.aimAngle) * (BOW_REACH_PROTO * scale);
          const originY = Math.sin(this.aimAngle) * (BOW_REACH_PROTO * scale);

          firedShot = {
            kind: this.nockedKind === 'NONE' ? 'ARROW' : this.nockedKind,
            count,
            aimAngle: this.aimAngle,
            tension: clamp(this.drawTension, 0.2, 1.0),
            spreadTotalRad: spreadDeg * DEG,
            originOffsetX: originX,
            originOffsetY: originY,
            potionColor: this.nockedPotionColor ?? supportItem?.potionColor,
            potionPalette: this.nockedPotionPalette,
            consumedSupportSide: this.nockedFromSupportSide,
          };

          this.twang = 1.0;
          this.releaseTimer = 0.2;
          this.phase = 'RELEASE';
          this.nockedKind = 'NONE';
          this.nockedCount = 0;
          this.nockedPotionColor = undefined;
          this.nockedPotionPalette = undefined;
          this.nockedFromSupportSide = undefined;
          this.drawTension = 0;
        } else {
          // Soltou sem tensionar o suficiente: relaxa a corda mas mantém a flecha encaixada!
          this.drawTension = lerp(this.drawTension, 0.05, 1 - Math.exp(-10 * dt));
        }

        // Tremor muscular quando segurando tensão máxima (1.8× mais intenso com Espada!)
        const tremorAmp =
          this.drawTension > 0.72
            ? (this.drawTension - 0.72) * (this.nockedKind === 'SWORD' ? 0.11 : 0.04)
            : 0;
        const tremor = Math.sin(this.tremorClock) * tremorAmp;
        const finalAim = this.aimAngle + tremor;

        // Braço do arco SEMPRE esticado no ângulo da mira!
        const bowX = Math.cos(finalAim) * BOW_REACH_PROTO;
        const bowY = Math.sin(finalAim) * BOW_REACH_PROTO;
        this.driveHandDirect(bowHand, bowX, bowY, finalAim, dt, 26);

        // Mão de apoio acompanha o ponto da corda puxando de volta para o rosto!
        if (drawDown) {
          const pullDist = lerp(18, 62, this.drawTension);
          const drawX = bowX - Math.cos(finalAim) * pullDist;
          const drawY = bowY - Math.sin(finalAim) * pullDist;
          this.driveHandDirect(supportHand, drawX, drawY, finalAim, dt, 26);
        }
      }
    }

    this.syncHandVisuals(bowHand, supportHand);
    return {
      active: true,
      nockLockedCount,
      firedShot,
      aimAngle: this.aimAngle,
      isDrawing,
    };
  }

  private driveHandDirect(
    hand: Hand,
    tx: number,
    ty: number,
    angle: number,
    dt: number,
    rate: number,
  ): void {
    hand.targetX = tx;
    hand.targetY = ty;
    const k = 1 - Math.exp(-rate * dt);
    hand.currentX = lerp(hand.currentX, tx, k);
    hand.currentY = lerp(hand.currentY, ty, k);
    hand.itemAngle += shortestAngleDelta(hand.itemAngle, angle) * k;
    hand.controlBlend = Math.min(1, hand.controlBlend + dt * 11);
    hand.vx = 0;
    hand.vy = 0;
    hand.smoothedSpeed = 0;
    hand.trail.length = 0;
  }

  private syncHandVisuals(bowHand: Hand, supportHand: Hand): void {
    bowHand.bowDrawTension = this.drawTension;
    bowHand.bowTwang = this.twang;
    bowHand.bowNockedKind = this.nockedKind;
    bowHand.bowNockedCount = this.nockedCount;
    bowHand.bowNockedPotionColor = this.nockedPotionColor;
    bowHand.bowNockedPotionPalette = this.nockedPotionPalette;
    bowHand.holdingNockArrow = false;

    supportHand.bowDrawTension = 0;
    supportHand.bowTwang = 0;
    supportHand.bowNockedKind = 'NONE';
    supportHand.bowNockedCount = 0;
  }

  private clearHandVisuals(hand: Hand): void {
    hand.bowDrawTension = 0;
    hand.bowTwang = 0;
    hand.bowNockedKind = 'NONE';
    hand.bowNockedCount = 0;
    hand.bowNockedPotionColor = undefined;
    hand.bowNockedPotionPalette = undefined;
    hand.holdingNockArrow = false;
  }
}
