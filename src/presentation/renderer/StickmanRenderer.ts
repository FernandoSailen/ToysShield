/**
 * ============================================================================
 * ARQUIVO: src/presentation/renderer/StickmanRenderer.ts
 * CAMADA: presentation/renderer (Renderizador Universal de Personagens)
 * RESPONSABILIDADE: Renderizar QUALQUER personagem articulado do mundo (Player,
 *                   DuelOpponent ou futuros jogadores online), desenhando sombra,
 *                   poeira, membros com profundidade 3D, itens unificados nas
 *                   mãos (Espada, Escudo, Poção), flash de dano e barra discreta
 *                   de integridade quando em duelo.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/entities/Hand.ts,
 *               src/core/entities/Item.ts,
 *               src/core/entities/Player.ts,
 *               src/presentation/animation/StickmanBiomechanics.ts,
 *               src/presentation/renderer/Camera2D.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import type {
  EquippedItemKind,
  Hand,
  HandMotionMode,
} from '../../core/entities/Hand.ts';
import { POTION_HEX, type PotionColor } from '../../core/entities/Item.ts';
import {
  LOCOMOTION_CONSTANTS,
  type Player,
} from '../../core/entities/Player.ts';
import {
  computeCombatGuardPose,
  computeSkid360Pose,
  computeSprint360Pose,
  computeStopAndIdlePose,
  computeWalk360Pose,
  type DualHandPoseOverride,
  type RenderableStickmanPose,
} from '../animation/StickmanBiomechanics.ts';
import type { Camera2D } from './Camera2D.ts';

export interface StickmanVisualStyle {
  /** Cor base RGB do boneco (padrão preto [17, 17, 19]; oponente tom carmesim escuro) */
  baseRgb: [number, number, number];
  /** Intensidade de flash de impacto (0..1) */
  damageFlash: number;
  /** Razão de vida (0..1) para exibir barra minimalista acima quando ferido */
  healthRatio?: number;
  /** Exibir faixa/bandana carmesim discreta para identificar o oponente no duelo */
  isOpponent?: boolean;
}

const DEFAULT_STYLE: StickmanVisualStyle = {
  baseRgb: [17, 17, 19],
  damageFlash: 0,
};

function strokeColorForDepth(
  farFactor: number,
  baseRgb: [number, number, number],
  damageFlash: number,
): string {
  const t = Math.min(1, Math.max(0, farFactor));
  let r = baseRgb[0] + (82 - baseRgb[0]) * t;
  let g = baseRgb[1] + (98 - baseRgb[1]) * t;
  let b = baseRgb[2] + (78 - baseRgb[2]) * t;

  if (damageFlash > 0.01) {
    r = r + (215 - r) * damageFlash * 0.75;
    g = g + (48 - g) * damageFlash * 0.75;
    b = b + (42 - b) * damageFlash * 0.75;
  }

  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}

export class StickmanRenderer {
  public render(
    ctx: CanvasRenderingContext2D,
    viewportWidth: number,
    viewportHeight: number,
    camera: Camera2D,
    player: Player,
    hands: DualHandPoseOverride,
    style: StickmanVisualStyle = DEFAULT_STYLE,
  ): void {
    const pose = this.resolvePose(player, hands);
    const screenPos = camera.worldToScreen(
      player.position.x,
      player.position.y,
      viewportWidth,
      viewportHeight,
    );
    const scale = LOCOMOTION_CONSTANTS.RENDER_SCALE;

    ctx.save();
    ctx.translate(screenPos.x, screenPos.y);
    ctx.scale(scale, scale);

    // 1. Sombra dinâmica no chão
    ctx.fillStyle = `rgba(22, 34, 20, ${pose.shadow.opacity.toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(
      pose.shadow.cx,
      pose.shadow.cy,
      Math.max(1, pose.shadow.rx),
      Math.max(1, pose.shadow.ry),
      0,
      0,
      Math.PI * 2,
    );
    ctx.fill();

    // 2. Riscos de raspagem no solo
    ctx.lineCap = 'round';
    for (const streak of pose.streaks) {
      ctx.strokeStyle = `rgba(58, 48, 36, ${streak.opacity.toFixed(3)})`;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(streak.x1, streak.y1);
      ctx.lineTo(streak.x2, streak.y2);
      ctx.stroke();
    }

    // 3. Poeira leve das pisadas
    for (const puff of pose.dust) {
      ctx.fillStyle = `rgba(226, 236, 214, ${puff.opacity.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(puff.x, puff.y, Math.max(0.5, puff.radius), 0, Math.PI * 2);
      ctx.fill();
    }

    // 4. Rastro metálico da lâmina
    this.drawHandTrail(ctx, hands.leftHand);
    this.drawHandTrail(ctx, hands.rightHand);

    // 5. Corpo articulado + itens equipados + fragmentos ordenados em Z real
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const mainHeadColor = strokeColorForDepth(0, style.baseRgb, style.damageFlash);
    let headTopY = -180;

    for (const item of pose.items) {
      if (item.kind === 'polyline') {
        if (item.points.length < 2) continue;
        ctx.beginPath();
        ctx.moveTo(item.points[0][0], item.points[0][1]);
        for (let i = 1; i < item.points.length; i++) {
          ctx.lineTo(item.points[i][0], item.points[i][1]);
        }
        ctx.strokeStyle = strokeColorForDepth(
          item.farFactor,
          style.baseRgb,
          style.damageFlash,
        );
        ctx.lineWidth = item.lineWidth;
        ctx.stroke();
      } else if (item.kind === 'head') {
        headTopY = item.cy - item.ry;
        ctx.save();
        ctx.translate(item.cx, item.cy);
        ctx.rotate((item.rotationDeg * Math.PI) / 180);
        ctx.beginPath();
        ctx.ellipse(0, 0, item.rx, item.ry, 0, 0, Math.PI * 2);
        ctx.fillStyle = mainHeadColor;
        ctx.fill();
        ctx.strokeStyle = mainHeadColor;
        ctx.lineWidth = item.lineWidth;
        ctx.stroke();

        // Bandana carmesim discreta para identificar o oponente instantaneamente no duelo
        if (style.isOpponent) {
          ctx.strokeStyle = '#c9382e';
          ctx.lineWidth = 4.6;
          ctx.beginPath();
          ctx.moveTo(-item.rx * 0.92, -item.ry * 0.18);
          ctx.lineTo(item.rx * 0.92, -item.ry * 0.18);
          ctx.stroke();
        }
        ctx.restore();
      } else if (item.kind === 'equippedItem') {
        this.drawEquippedItem(
          ctx,
          item.item,
          item.potionColor,
          item.handX,
          item.handY,
          item.angle,
          item.scale,
          item.motionMode,
          item.activeBlend,
        );
      } else if (item.kind === 'fist') {
        // Etapa 6.3: punho fechado em guarda alta / soco + brilho sutil da janela de combo!
        ctx.save();
        if (item.comboReadyGlow > 0.05) {
          const glowR = (9.5 + (1 - item.comboReadyGlow) * 6) * item.scale;
          ctx.beginPath();
          ctx.arc(item.handX, item.handY, glowR, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(255, 198, 62, ${(0.85 * item.comboReadyGlow).toFixed(2)})`;
          ctx.lineWidth = 3.0 * item.scale;
          ctx.stroke();
        }
        if (item.motionMode === 'COMBO_PUNCH') {
          ctx.beginPath();
          ctx.arc(item.handX, item.handY, 10.5 * item.scale, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(255, 206, 92, 0.45)';
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(item.handX, item.handY, 5.1 * item.scale, 0, Math.PI * 2);
        ctx.fillStyle = mainHeadColor;
        ctx.fill();
        ctx.restore();
      } else if (item.kind === 'frag') {
        ctx.save();
        ctx.translate(item.x, item.y);
        ctx.rotate((item.rotationDeg * Math.PI) / 180);
        ctx.fillStyle = `rgba(60, 50, 38, ${item.opacity.toFixed(3)})`;
        const s1 = item.size * 1.15;
        const s2 = item.size * 0.85;
        ctx.beginPath();
        ctx.moveTo(0, -s1);
        ctx.lineTo(s1, 0);
        ctx.lineTo(0, s2);
        ctx.lineTo(-s2, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    // Barra minimalista de integridade (aparece discretamente quando ferido em duelo)
    if (style.healthRatio !== undefined && style.healthRatio < 0.995) {
      const barW = 74;
      const barH = 9;
      const bx = -barW * 0.5;
      const by = headTopY - 26;

      ctx.fillStyle = 'rgba(29, 26, 22, 0.65)';
      ctx.beginPath();
      ctx.roundRect(bx - 2, by - 2, barW + 4, barH + 4, 5);
      ctx.fill();

      ctx.fillStyle = style.isOpponent ? '#cf4238' : '#3a9c52';
      ctx.beginPath();
      ctx.roundRect(bx, by, barW * Math.max(0, style.healthRatio), barH, 3.5);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawHandTrail(ctx: CanvasRenderingContext2D, hand: Hand): void {
    const pts = hand.trail;
    if (pts.length < 2) return;

    ctx.lineCap = 'round';
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const lifeRatio = 1 - b.age / 0.14;
      if (lifeRatio <= 0) continue;

      let rgb = '235, 244, 250';
      let baseWidth = 6.5;
      if (b.mode === 'THRUST') {
        rgb = '250, 255, 255';
        baseWidth = 7.5;
      } else if (b.mode === 'FRENETIC') {
        rgb = '255, 168, 76';
        baseWidth = 9.0;
      } else if (b.mode === 'PUNCH') {
        rgb = '244, 248, 255';
        baseWidth = 8.2;
      } else if (b.mode === 'COMBO_PUNCH') {
        rgb = '255, 204, 72';
        baseWidth = 11.5;
      }

      ctx.strokeStyle = `rgba(${rgb}, ${(0.55 * lifeRatio).toFixed(3)})`;
      ctx.lineWidth = Math.max(1.5, baseWidth * lifeRatio);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }

  private drawEquippedItem(
    ctx: CanvasRenderingContext2D,
    item: EquippedItemKind,
    potionColor: PotionColor | undefined,
    handX: number,
    handY: number,
    angle: number,
    scale: number,
    motionMode: HandMotionMode,
    activeBlend: number,
  ): void {
    ctx.save();
    ctx.translate(handX, handY);
    ctx.rotate(angle);
    ctx.scale(scale, scale);

    if (item === 'SWORD') {
      ctx.strokeStyle = '#1b1713';
      ctx.lineWidth = 2.6;

      ctx.fillStyle = '#6f4529';
      ctx.fillRect(-13, -3.2, 14, 6.4);
      ctx.strokeRect(-13, -3.2, 14, 6.4);

      ctx.fillStyle = '#a3a8ae';
      ctx.beginPath();
      ctx.arc(-15.5, 0, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(3, -5.2);
      ctx.lineTo(48, -3.8);
      ctx.lineTo(60, 0);
      ctx.lineTo(48, 3.8);
      ctx.lineTo(3, 5.2);
      ctx.closePath();
      ctx.fillStyle = motionMode === 'THRUST' ? '#d8e2ea' : '#aeb5bc';
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(6, 0);
      ctx.lineTo(54, 0);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.fillStyle = '#9aa0a6';
      ctx.strokeStyle = '#1b1713';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.roundRect(0, -13.5, 6.2, 27, 2.5);
      ctx.fill();
      ctx.stroke();
    } else if (item === 'SHIELD') {
      ctx.save();
      ctx.translate(7 + activeBlend * 4, 0);

      if (motionMode === 'GUARD_ACTIVE' && activeBlend > 0.25) {
        ctx.beginPath();
        ctx.arc(4, 0, 25, -Math.PI * 0.42, Math.PI * 0.42);
        ctx.strokeStyle = `rgba(255, 246, 210, ${(0.58 * activeBlend).toFixed(2)})`;
        ctx.lineWidth = 3.2;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.moveTo(-7, -18);
      ctx.quadraticCurveTo(10, -15, 13, 0);
      ctx.quadraticCurveTo(10, 15, -7, 18);
      ctx.lineTo(-10, 12);
      ctx.lineTo(-10, -12);
      ctx.closePath();

      ctx.fillStyle = '#7e5335';
      ctx.fill();
      ctx.strokeStyle = '#a5aab0';
      ctx.lineWidth = 4.2;
      ctx.stroke();

      ctx.strokeStyle = '#1b1713';
      ctx.lineWidth = 2.0;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(1, -11);
      ctx.lineTo(3, 11);
      ctx.strokeStyle = 'rgba(42, 24, 12, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.restore();
    } else if (item === 'POTION') {
      const palette = POTION_HEX[potionColor ?? 'green'];
      ctx.save();
      ctx.rotate(-angle * 0.55);

      ctx.beginPath();
      ctx.arc(0, 6, 10.5, 0, Math.PI * 2);
      ctx.fillStyle = palette.fill;
      ctx.fill();
      ctx.strokeStyle = '#1b1713';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      ctx.fillStyle = palette.fill;
      ctx.fillRect(-3.8, -10, 7.6, 8);
      ctx.strokeRect(-3.8, -10, 7.6, 8);

      ctx.fillStyle = '#c58f5c';
      ctx.fillRect(-4.6, -15, 9.2, 5.5);
      ctx.strokeRect(-4.6, -15, 9.2, 5.5);

      ctx.beginPath();
      ctx.arc(4, 4, 2.8, 0, Math.PI * 2);
      ctx.fillStyle = palette.highlight;
      ctx.fill();

      ctx.restore();
    }

    ctx.restore();
  }

  private resolvePose(
    player: Player,
    handsOverride: DualHandPoseOverride,
  ): RenderableStickmanPose {
    const poseHands: DualHandPoseOverride = {
      ...handsOverride,
      crouchAmount: player.crouchAmount,
    };

    switch (player.locomotionState) {
      case 'IDLE':
        return computeStopAndIdlePose(
          'IDLE',
          player.stopTime,
          player.yaw,
          player.idleTime,
          poseHands,
        );
      case 'GUARD_STANCE':
        return computeCombatGuardPose(
          {
            aimYaw: player.guardAimYaw,
            aimElev: player.guardAimElev,
            shieldOn: player.guardShieldOn,
            swordOn: player.guardSwordOn,
            activeAmt: player.guardActiveAmt,
            thrustAmt: player.guardThrustAmt,
            breathTime: player.idleTime,
            footStep: player.guardFootStep,
          },
          poseHands,
        );
      case 'WALK':
        return computeWalk360Pose(
          player.cycleU,
          player.yaw,
          player.bankDeg,
          player.turnDir,
          player.walkWeight,
          poseHands,
        );
      case 'STOP_DECEL':
        return computeStopAndIdlePose(
          'STOP_DECEL',
          player.stopTime,
          player.yaw,
          player.idleTime,
          poseHands,
        );
      case 'STOP_RECOVER':
        return computeStopAndIdlePose(
          'STOP_RECOVER',
          player.stopTime,
          player.yaw,
          player.idleTime,
          poseHands,
        );
      case 'SPRINT':
        return computeSprint360Pose(
          player.cycleU,
          player.yaw,
          player.bankDeg,
          player.turnDir,
          poseHands,
        );
      case 'SKID_TURN':
      case 'PIVOT_3D':
      case 'ACCEL':
        return computeSkid360Pose(
          player.transitionTime,
          player.skidOriginYaw,
          poseHands,
        );
    }
  }
}
