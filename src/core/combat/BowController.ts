/**
 * ============================================================================
 * ARQUIVO: src/core/combat/BowController.ts
 * CAMADA: core/combat (Simulação Pura — Máquina de Estados do Arco e Flecha)
 * RESPONSABILIDADE: Controlar toda a mecânica dual-mouse do Arco Curvo com
 *                   autoridade exclusiva sobre as duas mãos (zero conflito!):
 *                   1. EMPTY: sem munição encaixada, braço do arco fica FIXO
 *                      esticado para baixo à frente do pé. Levar a mão livre
 *                      acima/atrás da cabeça (funciona em 360°!) puxa 1 flecha
 *                      real da Aljava equipada nas costas.
 *                   2. NOCK_ARC (encaixe fluido por ângulo): ao descer/varrer
 *                      o braço auxiliar até a metade frontal/inferior (~148° ou
 *                      abaixo da linha do peito), a flecha encaixa suavemente
 *                      na corda (LOCK!) sem exigir manhas rígidas!
 *                   3. STOW_ARROW (devolução automática): se soltar o clique da
 *                      mão auxiliar antes do LOCK, toca uma animação breve de
 *                      0.24s devolvendo a flecha à aljava automaticamente (+1,
 *                      sem precisar rotacionar o mouse de volta e sem duplicar!).
 *                   4. ARMED: Mão do Arco APENAS aponta em 360°; Mão Auxiliar
 *                      controla a tensão nos 2 círculos (OUTWARD ou INWARD) e
 *                      relaxa suavemente até 0% sem disparar se voltar à zona!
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

export type BowPhase = 'EMPTY' | 'NOCK_ARC' | 'STOW_ARROW' | 'ARMED' | 'RELEASE';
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
const NOCK_LOCK_DEG = 148; // Encaixe fluido assim que o braço auxiliar desce rumo ao arco!
const STOW_DURATION_SEC = 0.24;

export class BowController {
  public phase: BowPhase = 'EMPTY';
  public nockedKind: BowAmmoKind = 'NONE';
  public nockedCount = 0;
  public nockedPotionColor?: PotionColor;
  public nockedPotionPalette?: PotionPalette;
  public nockedFromSupportSide?: HandSide;

  /** True enquanto a mão auxiliar segura 1 flecha física recém-sacada da aljava */
  private holdingArrowFromQuiver = false;
  /** Progresso angular do gesto de saque na aljava até o arco (0° .. 160°) */
  public nockArcDeg = 0;
  /** Direção atual de mira do arco (radianos em tela: 0 = direita, +π/2 = baixo) */
  public aimAngle = 0;
  /** Tensão atual da corda (0..1) controlada pela mão auxiliar nos 2 círculos */
  public drawTension = 0;
  /** Vibração amortecida pós-disparo (twang) */
  public twang = 0;

  private stowTimer = 0;
  private stowStartX = 0;
  private stowStartY = 0;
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
    this.stowTimer = 0;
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
          this.holdingArrowFromQuiver = false;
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
        this.holdingArrowFromQuiver = false;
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
    const relX = input.cursorRelPlayerScreenX / scale;
    const relY = input.cursorRelPlayerScreenY / scale + 112;
    const cursorScreenDist = Math.hypot(
      input.cursorRelPlayerScreenX,
      input.cursorRelPlayerScreenY,
    );
    const cursorAng = Math.atan2(relY, relX);

    // Zona da boca da Aljava funcionando em TODOS os 360° (acima da cabeça OU atrás das costas!)
    const inQuiverMouthZone =
      relY < -24 || (relX * facingSign < -14 && relY < 10);

    this.twang = Math.max(0, this.twang - dt * 3.8);
    this.tremorClock += dt * 34;

    let nockLockedCount = 0;
    let pulledFromQuiver = false;
    let returnedToQuiver = false;
    let firedShot: BowFiredShot | null = null;
    let isDrawing = false;

    // Ângulo baixo estático do arco quando VAZIO (esticado para baixo à frente do pé!)
    const emptyDownAngle = facingSign >= 0 ? 1.15 : Math.PI - 1.15;
    const downX = Math.cos(emptyDownAngle) * (BOW_REACH_PROTO * 0.94);
    const downY = Math.sin(emptyDownAngle) * (BOW_REACH_PROTO * 0.94);

    // ------------------------------------------------------------------------
    // ESTADO: ANIMAÇÃO BREVE DE DEVOLVER A FLECHA À ALJAVA (STOW_ARROW, 0.24s)
    // Dispara automaticamente ao soltar o clique com a flecha na mão!
    // ------------------------------------------------------------------------
    if (this.phase === 'STOW_ARROW') {
      this.stowTimer = Math.max(0, this.stowTimer - dt);
      const t = 1 - this.stowTimer / STOW_DURATION_SEC;
      const quiverX = -facingSign * 18;
      const quiverY = -58;

      bowHand.isActive = true;
      if (this.nockedCount > 0) {
        const bx = Math.cos(this.aimAngle) * BOW_REACH_PROTO;
        const by = Math.sin(this.aimAngle) * BOW_REACH_PROTO;
        this.driveHandDirect(bowHand, bx, by, this.aimAngle, dt, 22);
      } else {
        this.driveHandDirect(bowHand, downX, downY, emptyDownAngle, dt, 18);
      }

      supportHand.isActive = true;
      supportHand.holdingNockArrow = t < 0.78;
      const sx = lerp(this.stowStartX, quiverX, t);
      const sy = lerp(this.stowStartY, quiverY, t) - Math.sin(t * Math.PI) * 18;
      this.driveHandDirect(supportHand, sx, sy, -Math.PI * 0.5 - facingSign * 0.35, dt, 30);

      if (this.stowTimer <= 0) {
        supportHand.holdingNockArrow = false;
        supportHand.isActive = false;
        this.phase = this.nockedCount > 0 ? 'ARMED' : 'EMPTY';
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

    if (this.phase === 'RELEASE') {
      this.releaseTimer = Math.max(0, this.releaseTimer - dt);
      bowHand.isActive = bowDown || this.releaseTimer > 0.08;
      supportHand.isActive = false;
      supportHand.holdingNockArrow = false;
      const recoilAng = this.aimAngle - facingSign * 0.14 * (this.releaseTimer / 0.2);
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
    // - Braço do arco FIXO apontando para baixo à frente do pé.
    // - Levar a mão livre até a boca da Aljava (funciona em 360°!) puxa 1 flecha.
    // ------------------------------------------------------------------------
    if (this.phase === 'EMPTY') {
      this.drawTension = 0;
      bowHand.isActive = true;
      this.driveHandDirect(bowHand, downX, downY, emptyDownAngle, dt, 16);

      if (drawDown) {
        supportHand.isActive = true;
        if (supportHand.equippedItem === 'EMPTY') {
          const clampedDist = Math.min(72, Math.hypot(relX, relY));
          const sx = Math.cos(cursorAng) * clampedDist;
          const sy = Math.sin(cursorAng) * clampedDist;
          this.driveHandDirect(supportHand, sx, sy, cursorAng, dt, 26);
          supportHand.holdingNockArrow = false;

          if (inQuiverMouthZone && inventory.takeArrowFromQuiver()) {
            this.holdingArrowFromQuiver = true;
            this.nockArcDeg = 12;
            this.phase = 'NOCK_ARC';
            pulledFromQuiver = true;
          }
        } else if (
          supportHand.equippedItem === 'POTION' ||
          supportHand.equippedItem === 'SWORD'
        ) {
          this.holdingArrowFromQuiver = false;
          this.nockArcDeg = 40;
          this.phase = 'NOCK_ARC';
        }
      } else {
        this.relaxHandSmooth(supportHand, dt);
        supportHand.holdingNockArrow = false;
      }
    }

    // ------------------------------------------------------------------------
    // ESTADO 2: FLECHA NA MÃO -> ENCAIXE FLUIDO POR ÂNGULO NO ARCO (NOCK_ARC)
    // - Sem manhas: basta levar o mouse para frente/baixo até o ângulo atingir
    //   a metade inferior/frontal (relY > 8 ou >= 148°) -> LOCK imediato!
    // - Soltou o clique antes do LOCK: inicia STOW_ARROW automático (+1 flecha
    //   devolvida uma única vez, zero duplicação!).
    // ------------------------------------------------------------------------
    if (this.phase === 'NOCK_ARC') {
      bowHand.isActive = true;
      supportHand.isActive = true;
      supportHand.holdingNockArrow = this.holdingArrowFromQuiver;

      this.driveHandDirect(bowHand, downX, downY, emptyDownAngle, dt, 18);

      if (!drawDown) {
        // Soltou o clique antes de encaixar -> devolve automaticamente à aljava (1 única vez!)
        if (this.holdingArrowFromQuiver) {
          this.holdingArrowFromQuiver = false;
          inventory.returnArrowToQuiver();
          returnedToQuiver = true;
          this.stowStartX = supportHand.currentX;
          this.stowStartY = supportHand.currentY;
          this.stowTimer = STOW_DURATION_SEC;
          this.phase = 'STOW_ARROW';
        } else {
          supportHand.holdingNockArrow = false;
          this.phase = this.nockedCount > 0 ? 'ARMED' : 'EMPTY';
        }
        this.nockArcDeg = 0;
        this.syncHandVisuals(bowHand, supportHand);
        return {
          active: true,
          nockLockedCount: 0,
          pulledFromQuiver,
          returnedToQuiver,
          firedShot: null,
          aimAngle: this.aimAngle,
          isDrawing: false,
        };
      }

      // Movimento livre e responsivo guiando o arco de cima para baixo até o arco nos joelhos
      const forwardSweep =
        input.mouseDeltaScreenY * 1.15 +
        input.mouseDeltaScreenX * facingSign * 0.45;
      this.nockArcDeg = clamp(this.nockArcDeg + Math.max(0, forwardSweep), 0, 170);

      const cursorDownDeg = clamp(((relY + 62) / 96) * 165, 0, 170);
      this.nockArcDeg = Math.max(this.nockArcDeg, lerp(this.nockArcDeg, cursorDownDeg, clamp(dt * 8, 0, 0.5)));

      const arcT = clamp(this.nockArcDeg / NOCK_LOCK_DEG, 0, 1);
      const arcRad =
        facingSign >= 0
          ? (-130 + arcT * 210) * DEG
          : (-50 - arcT * 210) * DEG;
      const arcRadius = lerp(42, 62, arcT);
      const supX = Math.cos(arcRad) * arcRadius;
      const supY = Math.sin(arcRad) * arcRadius - 10 * (1 - arcT);
      this.driveHandDirect(supportHand, supX, supY, arcRad + facingSign * 0.55, dt, 28);

      // Condição fluida de LOCK: atingiu o ângulo ou baixou a mão até a altura do arco!
      if (this.nockArcDeg >= NOCK_LOCK_DEG || relY > 12) {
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
      }
    }

    // ------------------------------------------------------------------------
    // ESTADO 3: ARMADO — MÃO DO ARCO APONTA 360° | MÃO AUXILIAR PUXA NOS 2 CÍRCULOS
    // ------------------------------------------------------------------------
    if (this.phase === 'ARMED') {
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
        supportHand.holdingNockArrow = false;

        // 1. MÃO DO ARCO: APENAS aponta o arco em 360° (braço esticado)
        if (bowDown) {
          const dAng = shortestAngleDelta(this.aimAngle, cursorAng);
          const aimRate = this.nockedKind === 'SWORD' ? 11 : 19;
          this.aimAngle += dAng * (1 - Math.exp(-aimRate * dt));
        }

        // 2. MÃO AUXILIAR: puxa a corda pelos 2 círculos (OUTWARD ou INWARD)
        if (drawDown) {
          isDrawing = true;
          supportHand.isActive = true;
          const span = Math.max(1, BOW_OUTER_CIRCLE_RADIUS - BOW_INNER_CIRCLE_RADIUS);

          let targetTension: number;
          let inRelaxZone: boolean;

          if (drawDirection === 'OUTWARD') {
            inRelaxZone = cursorScreenDist <= BOW_INNER_CIRCLE_RADIUS;
            targetTension = clamp((cursorScreenDist - BOW_INNER_CIRCLE_RADIUS) / span, 0, 1);
          } else {
            inRelaxZone = cursorScreenDist >= BOW_OUTER_CIRCLE_RADIUS;
            targetTension = clamp((BOW_OUTER_CIRCLE_RADIUS - cursorScreenDist) / span, 0, 1);
          }

          const rate = inRelaxZone ? 5.5 : this.nockedKind === 'SWORD' ? 7.5 : 12.0;
          this.drawTension = lerp(this.drawTension, targetTension, 1 - Math.exp(-rate * dt));
          if (this.drawTension < 0.01) this.drawTension = 0;

          const heavyMult = this.nockedKind === 'SWORD' ? 1.8 : 1.0;
          if (this.drawTension > 0.35) {
            stamina.consume((5.5 + this.drawTension * 8.5) * heavyMult * dt);
          }
        } else if (drawJustReleased && this.drawTension >= 0.14) {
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
          supportHand.isActive = false;
        } else {
          this.relaxHandSmooth(supportHand, dt);
          this.drawTension = lerp(this.drawTension, 0, 1 - Math.exp(-10 * dt));
        }

        const tremorAmp =
          this.drawTension > 0.72
            ? (this.drawTension - 0.72) * (this.nockedKind === 'SWORD' ? 0.11 : 0.04)
            : 0;
        const tremor = Math.sin(this.tremorClock) * tremorAmp;
        const finalAim = this.aimAngle + tremor;

        const bowX = Math.cos(finalAim) * BOW_REACH_PROTO;
        const bowY = Math.sin(finalAim) * BOW_REACH_PROTO;
        this.driveHandDirect(bowHand, bowX, bowY, finalAim, dt, 26);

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
    hand.motionMode = 'CONTROLLED';
    hand.trail.length = 0;
  }

  private relaxHandSmooth(hand: Hand, dt: number): void {
    hand.isActive = false;
    hand.controlBlend = Math.max(0, hand.controlBlend - dt * 7);
    hand.motionMode = 'RELAXED';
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
