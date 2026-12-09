/**
 * ============================================================================
 * ARQUIVO: src/core/combat/BowController.ts
 * CAMADA: core/combat (Simulação Pura — Máquina de Estados do Arco e Flecha)
 * RESPONSABILIDADE: Controlar toda a mecânica dual-mouse do Arco Curvo:
 *                   1. EMPTY: sem munição encaixada, braço do arco fica FIXO
 *                      esticado para baixo à frente do pé. Clicar na mão livre
 *                      NÃO cria flecha automaticamente — o jogador precisa levar
 *                      a mão atrás da cabeça até a boca da ALJAVA equipada!
 *                   2. NOCK_ARC (~230°): ao tocar na boca da aljava (com flechas
 *                      reais > 0), puxa 1 flecha. Levar de trás da cabeça por cima
 *                      até o arco nos joelhos (~230°) trava (LOCK) na corda!
 *                      Antes de 230°, voltar de baixo para cima devolve a flecha
 *                      para a aljava (+1 flecha).
 *                   3. ARMED (Mira + 2 Círculos de Força):
 *                      - Mão do Arco: APENAS aponta em 360° (braço esticado).
 *                      - Mão Auxiliar: puxa a corda conforme a distância nos 2
 *                        círculos (Tracejado Interno <-> Grande Contínuo),
 *                        obedecendo `bowDrawDirection` ('OUTWARD' ou 'INWARD')!
 *                      - Relaxar de volta até 0% desarma a tensão sem disparar!
 *                   4. Suporta 1 a 4 flechas (leque até 30°), Poção e Espada!
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/combat/StaminaSystem.ts,
 *               src/core/entities/Hand.ts,
 *               src/core/entities/Item.ts,
 *               src/core/entities/Player.ts,
 *               src/core/inventory/InventorySystem.ts,
 *               src/core/math/MathUtils.ts,
 *               src/core/settings/GameSettings.ts
 * - Usado por: PlayingScreen.ts, WorldRenderer.ts
 * ============================================================================
 */

import type { Hand, HandSide } from '../entities/Hand.ts';
import type { GameItem, PotionColor, PotionPalette } from '../entities/Item.ts';
import { LOCOMOTION_CONSTANTS } from '../entities/Player.ts';
import type { InventorySystem } from '../inventory/InventorySystem.ts';
import { clamp, DEG, lerp, shortestAngleDelta } from '../math/MathUtils.ts';
import type { BowDrawDirection } from '../settings/GameSettings.ts';
import type { StaminaSystem } from './StaminaSystem.ts';

export type BowPhase = 'EMPTY' | 'NOCK_ARC' | 'ARMED' | 'RELEASE';
export type BowAmmoKind = 'NONE' | 'ARROW' | 'POTION' | 'SWORD';

/** Raios em pixels de tela dos 2 círculos concêntricos ao redor do arqueiro (Imagem 2!) */
export const BOW_INNER_CIRCLE_RADIUS = 62;
export const BOW_OUTER_CIRCLE_RADIUS = 190;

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
  readonly pulledFromQuiver: boolean;
  readonly returnedToQuiver: boolean;
  readonly firedShot: BowFiredShot | null;
  readonly aimAngle: number;
  readonly isDrawing: boolean;
}

const BOW_REACH_PROTO = 70.5;
const NOCK_LOCK_DEG = 224; // ~230° de varredura de trás da cabeça até os joelhos!

export class BowController {
  public phase: BowPhase = 'EMPTY';
  public nockedKind: BowAmmoKind = 'NONE';
  public nockedCount = 0;
  public nockedPotionColor?: PotionColor;
  public nockedPotionPalette?: PotionPalette;
  public nockedFromSupportSide?: HandSide;

  /** True enquanto a mão auxiliar segura 1 flecha física recém-sacada da aljava */
  private holdingArrowFromQuiver = false;
  /** Progresso angular do gesto de saque na aljava até o arco nos joelhos (0° .. 230°) */
  public nockArcDeg = 0;
  /** Direção atual de mira do arco (radianos em tela: 0 = direita, +π/2 = baixo) */
  public aimAngle = 0;
  /** Tensão atual da corda (0..1) controlada pela mão auxiliar nos 2 círculos */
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
    this.holdingArrowFromQuiver = false;
    this.nockArcDeg = 0;
    this.drawTension = 0;
    this.twang = 0;
    this.releaseTimer = 0;
  }

  public update(
    dt: number,
    leftHand: Hand,
    rightHand: Hand,
    leftItem: GameItem | null,
    rightItem: GameItem | null,
    inventory: InventorySystem,
    input: BowMouseFrame,
    stamina: StaminaSystem,
    facingSign: 1 | -1,
    drawDirection: BowDrawDirection,
  ): BowStepResult {
    const bowSide: HandSide | null =
      leftHand.equippedItem === 'BOW'
        ? 'LEFT'
        : rightHand.equippedItem === 'BOW'
          ? 'RIGHT'
          : null;

    if (!bowSide) {
      if (this.lastBowSide !== null) {
        if (this.holdingArrowFromQuiver) {
          inventory.returnArrowToQuiver();
        }
        this.reset();
        this.clearHandVisuals(leftHand);
        this.clearHandVisuals(rightHand);
        this.lastBowSide = null;
      }
      return {
        active: false,
        nockLockedCount: 0,
        pulledFromQuiver: false,
        returnedToQuiver: false,
        firedShot: null,
        aimAngle: this.aimAngle,
        isDrawing: false,
      };
    }

    if (this.lastBowSide !== bowSide) {
      if (this.holdingArrowFromQuiver) {
        inventory.returnArrowToQuiver();
      }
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
    const drawJustReleased =
      supportSide === 'LEFT' ? input.leftJustReleased : input.rightJustReleased;

    const scale = LOCOMOTION_CONSTANTS.RENDER_SCALE;
    // Posição do cursor relativa ao ombro/centro do boneco (espaço protótipo e espaço tela)
    const relX = input.cursorRelPlayerScreenX / scale;
    const relY = input.cursorRelPlayerScreenY / scale + 112;
    const cursorScreenDist = Math.hypot(
      input.cursorRelPlayerScreenX,
      input.cursorRelPlayerScreenY,
    );
    const cursorAng = Math.atan2(relY, relX);

    // Zona real da boca da Aljava (atrás da cabeça/costas do personagem!)
    const inQuiverMouthZone = relX * facingSign < -6 && relY < -24;

    this.twang = Math.max(0, this.twang - dt * 3.8);
    this.tremorClock += dt * 34;

    let nockLockedCount = 0;
    let pulledFromQuiver = false;
    let returnedToQuiver = false;
    let firedShot: BowFiredShot | null = null;
    let isDrawing = false;

    // Ângulo baixo estático do arco quando VAZIO (braço esticado para baixo à frente do pé!)
    const emptyDownAngle = facingSign >= 0 ? 1.15 : Math.PI - 1.15;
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
        pulledFromQuiver: false,
        returnedToQuiver: false,
        firedShot: null,
        aimAngle: this.aimAngle,
        isDrawing: false,
      };
    }

    // ------------------------------------------------------------------------
    // ESTADO 1: ARCO VAZIO (EMPTY)
    // - Braço do arco FIXO esticado para baixo à frente do pé!
    // - Segurar clique da mão auxiliar NÃO cria flecha automaticamente:
    //   a mão livre segue o mouse livremente; SÓ quando vai ATRÁS DA CABEÇA
    //   (boca da Aljava) com flechas disponíveis é que saca 1 flecha real!
    // ------------------------------------------------------------------------
    if (this.phase === 'EMPTY') {
      this.drawTension = 0;
      bowHand.isActive = true;
      this.driveHandDirect(bowHand, downX, downY, emptyDownAngle, dt, 16);

      if (drawDown) {
        supportHand.isActive = true;
        if (supportHand.equippedItem === 'EMPTY') {
          // Move a mão livre naturalmente até onde o mouse está (sem flecha ainda!)
          const clampedDist = Math.min(72, Math.hypot(relX, relY));
          const sx = Math.cos(cursorAng) * clampedDist;
          const sy = Math.sin(cursorAng) * clampedDist;
          this.driveHandDirect(supportHand, sx, sy, cursorAng, dt, 24);
          supportHand.holdingNockArrow = false;

          // Tocou na boca da Aljava atrás da cabeça -> PUXA 1 flecha real!
          if (inQuiverMouthZone && inventory.takeArrowFromQuiver()) {
            this.holdingArrowFromQuiver = true;
            this.nockArcDeg = 10;
            this.phase = 'NOCK_ARC';
            pulledFromQuiver = true;
          }
        } else if (
          supportHand.equippedItem === 'POTION' ||
          supportHand.equippedItem === 'SWORD'
        ) {
          // Item já está na mão auxiliar -> pronto para descer até o arco (~230°)!
          this.holdingArrowFromQuiver = false;
          this.nockArcDeg = 45;
          this.phase = 'NOCK_ARC';
        }
      } else {
        supportHand.isActive = false;
        supportHand.holdingNockArrow = false;
      }
    }

    // ------------------------------------------------------------------------
    // ESTADO 2: FLECHA LIVRE NA MÃO -> ARCO DE ~230° ATÉ OS JOELHOS (NOCK_ARC)
    // - Arco continua FIXO apontando para baixo!
    // - Antes dos ~230°: voltar de baixo para cima (ou soltar) devolve a flecha
    //   para a aljava (+1 flecha).
    // - Ao completar ~230°: LOCK irreversível na corda -> ARMED!
    // ------------------------------------------------------------------------
    if (this.phase === 'NOCK_ARC') {
      bowHand.isActive = true;
      supportHand.isActive = true;
      supportHand.holdingNockArrow = this.holdingArrowFromQuiver;

      // Arco permanece fixo embaixo à frente do pé aguardando o encaixe!
      this.driveHandDirect(bowHand, downX, downY, emptyDownAngle, dt, 18);

      // Varredura real do mouse: para baixo (+Y) avança 0° -> 230°; para cima (-Y) devolve!
      const forwardSweep =
        input.mouseDeltaScreenY * 0.95 +
        input.mouseDeltaScreenX * facingSign * 0.35;
      this.nockArcDeg = clamp(this.nockArcDeg + forwardSweep, 0, 232);

      // Acompanha suavemente o ângulo real do cursor em torno do boneco
      const cursorProgressDeg = clamp(((relY + 72) / 148) * 232, 0, 232);
      if (Math.abs(input.mouseDeltaScreenX) + Math.abs(input.mouseDeltaScreenY) > 1.2) {
        this.nockArcDeg = lerp(this.nockArcDeg, cursorProgressDeg, clamp(dt * 4.2, 0, 0.35));
      }

      const arcRad =
        facingSign >= 0
          ? (-138 + this.nockArcDeg) * DEG
          : (-42 - this.nockArcDeg) * DEG;
      const arcRadius = lerp(42, 64, clamp(this.nockArcDeg / 230, 0, 1));
      const supX = Math.cos(arcRad) * arcRadius;
      const supY = Math.sin(arcRad) * arcRadius - 12 * (1 - this.nockArcDeg / 230);
      this.driveHandDirect(supportHand, supX, supY, arcRad + facingSign * 0.55, dt, 26);

      if (this.nockArcDeg >= NOCK_LOCK_DEG) {
        // LOCK! Munição presa na corda — o arco agora sai da posição estática!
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

        this.holdingArrowFromQuiver = false;
        this.phase = 'ARMED';
        this.drawTension = 0;
        this.aimAngle = cursorAng;
        supportHand.holdingNockArrow = false;
        nockLockedCount = this.nockedCount;
      } else if (
        !drawDown ||
        (this.nockArcDeg <= 8 && inQuiverMouthZone && input.mouseDeltaScreenY < -1.5)
      ) {
        // Desistiu ANTES dos 230°: devolve a flecha para a aljava!
        if (this.holdingArrowFromQuiver) {
          inventory.returnArrowToQuiver();
          this.holdingArrowFromQuiver = false;
          returnedToQuiver = true;
        }
        supportHand.holdingNockArrow = false;
        this.phase = this.nockedCount > 0 ? 'ARMED' : 'EMPTY';
        this.nockArcDeg = 0;
      }
    }

    // ------------------------------------------------------------------------
    // ESTADO 3: ARMADO — MÃO DO ARCO APONTA 360° | MÃO AUXILIAR PUXA NOS 2 CÍRCULOS
    // ------------------------------------------------------------------------
    if (this.phase === 'ARMED') {
      // Permite buscar 2ª, 3ª ou 4ª flecha na boca da aljava quando tensão está relaxada!
      if (
        drawDown &&
        this.nockedKind === 'ARROW' &&
        this.nockedCount < 4 &&
        supportHand.equippedItem === 'EMPTY' &&
        this.drawTension < 0.12 &&
        inQuiverMouthZone &&
        inventory.takeArrowFromQuiver()
      ) {
        this.holdingArrowFromQuiver = true;
        this.nockArcDeg = 12;
        this.phase = 'NOCK_ARC';
        pulledFromQuiver = true;
      } else {
        bowHand.isActive = true;
        supportHand.isActive = drawDown;
        supportHand.holdingNockArrow = false;

        // 1. MÃO DO ARCO: APENAS aponta o arco em 360° (braço sempre esticado!)
        if (bowDown) {
          const dAng = shortestAngleDelta(this.aimAngle, cursorAng);
          const aimRate = this.nockedKind === 'SWORD' ? 11 : 19;
          this.aimAngle += dAng * (1 - Math.exp(-aimRate * dt));
        }

        // 2. MÃO AUXILIAR: controla tensão da corda pelos 2 círculos (OUTWARD ou INWARD!)
        if (drawDown) {
          isDrawing = true;
          const span = Math.max(1, BOW_OUTER_CIRCLE_RADIUS - BOW_INNER_CIRCLE_RADIUS);

          let targetTension: number;
          let inRelaxZone: boolean;

          if (drawDirection === 'OUTWARD') {
            // Tracejado -> Maior: dentro do tracejado relaxa (0%); até o maior = 100%!
            inRelaxZone = cursorScreenDist <= BOW_INNER_CIRCLE_RADIUS;
            targetTension = clamp((cursorScreenDist - BOW_INNER_CIRCLE_RADIUS) / span, 0, 1);
          } else {
            // Maior -> Tracejado: no círculo maior relaxa (0%); até o tracejado = 100%!
            inRelaxZone = cursorScreenDist >= BOW_OUTER_CIRCLE_RADIUS;
            targetTension = clamp((BOW_OUTER_CIRCLE_RADIUS - cursorScreenDist) / span, 0, 1);
          }

          const rate = inRelaxZone ? 5.5 : this.nockedKind === 'SWORD' ? 7.5 : 12.0;
          this.drawTension = lerp(this.drawTension, targetTension, 1 - Math.exp(-rate * dt));
          if (this.drawTension < 0.01) this.drawTension = 0;

          // Gasto moderado de stamina ao segurar tensão alta (Espada exige 1.8x!)
          const heavyMult = this.nockedKind === 'SWORD' ? 1.8 : 1.0;
          if (this.drawTension > 0.35) {
            stamina.consume((5.5 + this.drawTension * 8.5) * heavyMult * dt);
          }
        } else if (drawJustReleased && this.drawTension >= 0.14) {
          // DISPARO!
          const count = this.nockedKind === 'ARROW' ? Math.max(1, this.nockedCount) : 1;
          const spreadDeg = count > 1 ? Math.min(30, (count - 1) * 10) : 0;
          const originX = Math.cos(this.aimAngle) * (BOW_REACH_PROTO * scale);
          const originY = Math.sin(this.aimAngle) * (BOW_REACH_PROTO * scale);

          firedShot = {
            kind: this.nockedKind === 'NONE' ? 'ARROW' : this.nockedKind,
            count,
            aimAngle: this.aimAngle,
            tension: clamp(this.drawTension, 0.18, 1.0),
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
          // Soltou após relaxar a tensão (< 0.14): NÃO dispara, mantém a flecha armada no arco!
          this.drawTension = lerp(this.drawTension, 0, 1 - Math.exp(-10 * dt));
        }

        // Tremor muscular em tensão máxima (1.8× na Espada)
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

        // Mão auxiliar puxa a corda de volta para o rosto proporcionalmente à drawTension!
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
      pulledFromQuiver,
      returnedToQuiver,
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
