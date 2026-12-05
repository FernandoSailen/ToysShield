/**
 * ============================================================================
 * ARQUIVO: src/presentation/renderer/StickmanRenderer.ts
 * CAMADA: presentation/renderer (Renderizador do Personagem, Braços IK e Armas)
 * RESPONSABILIDADE: Ler o estado puro do Player e do DualHandController,
 *                   escolher o motor biomecânico exato (Idle, Guarda 3D Parado,
 *                   Caminhada 360°, Corrida 360°, Frenagem 3D ou Parada Suave)
 *                   e desenhar sombra, poeira, membros, Espada 3D, Escudo
 *                   Heater 3D e fragmentos em ordenação Z real no Canvas 2D.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/combat/DualHandController.ts,
 *               src/core/entities/Hand.ts,
 *               src/core/entities/Player.ts,
 *               src/presentation/animation/StickmanBiomechanics.ts,
 *               src/presentation/renderer/Camera2D.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import type { DualHandController } from '../../core/combat/DualHandController.ts';
import type {
  EquippedItemKind,
  Hand,
  HandMotionMode,
} from '../../core/entities/Hand.ts';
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

function strokeColorForDepth(farFactor: number): string {
  const t = Math.min(1, Math.max(0, farFactor));
  const r = Math.round(17 + (82 - 17) * t);
  const g = Math.round(17 + (98 - 17) * t);
  const b = Math.round(19 + (78 - 19) * t);
  return `rgb(${r}, ${g}, ${b})`;
}

export class StickmanRenderer {
  public render(
    ctx: CanvasRenderingContext2D,
    viewportWidth: number,
    viewportHeight: number,
    camera: Camera2D,
    player: Player,
    dualHands: DualHandController,
  ): void {
    const handsOverride: DualHandPoseOverride = {
      leftHand: dualHands.leftHand,
      rightHand: dualHands.rightHand,
    };

    const pose = this.resolvePose(player, handsOverride);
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
    this.drawHandTrail(ctx, dualHands.leftHand);
    this.drawHandTrail(ctx, dualHands.rightHand);

    // 5. Corpo articulado + armas 2D/3D + fragmentos ordenados em Z real
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const item of pose.items) {
      if (item.kind === 'polyline') {
        if (item.points.length < 2) continue;
        ctx.beginPath();
        ctx.moveTo(item.points[0][0], item.points[0][1]);
        for (let i = 1; i < item.points.length; i++) {
          ctx.lineTo(item.points[i][0], item.points[i][1]);
        }
        ctx.strokeStyle = strokeColorForDepth(item.farFactor);
        ctx.lineWidth = item.lineWidth;
        ctx.stroke();
      } else if (item.kind === 'head') {
        ctx.save();
        ctx.translate(item.cx, item.cy);
        ctx.rotate((item.rotationDeg * Math.PI) / 180);
        ctx.beginPath();
        ctx.ellipse(0, 0, item.rx, item.ry, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#111111';
        ctx.fill();
        ctx.strokeStyle = '#111111';
        ctx.lineWidth = item.lineWidth;
        ctx.stroke();
        ctx.restore();
      } else if (item.kind === 'equippedItem') {
        this.drawEquippedItem2D(
          ctx,
          item.item,
          item.handX,
          item.handY,
          item.angle,
          item.scale,
          item.motionMode,
          item.activeBlend,
        );
      } else if (item.kind === 'sword3d') {
        // Espada 3D fiel ao Guarda e Ataque.html
        const { pommel, guardC, guardL, guardR, bladeL, bladeR, tip, active, motionMode } = item;
        ctx.save();
        ctx.globalAlpha = active ? 1 : 0.85;

        // Empunhadura marrom
        ctx.strokeStyle = '#7e4a23';
        ctx.lineWidth = Math.max(2.6, 5.2 * guardC[2]);
        ctx.beginPath();
        ctx.moveTo(pommel[0], pommel[1]);
        ctx.lineTo(guardC[0], guardC[1]);
        ctx.stroke();

        // Lâmina prateada em perspectiva 3D
        ctx.beginPath();
        ctx.moveTo(bladeL[0], bladeL[1]);
        ctx.lineTo(tip[0], tip[1]);
        ctx.lineTo(bladeR[0], bladeR[1]);
        ctx.closePath();
        ctx.fillStyle = motionMode === 'THRUST' ? '#eef5fb' : '#dfe5ee';
        ctx.fill();
        ctx.strokeStyle = '#4c5460';
        ctx.lineWidth = 2.0;
        ctx.stroke();

        // Vinco central iluminado
        ctx.beginPath();
        ctx.moveTo(guardC[0], guardC[1]);
        ctx.lineTo(tip[0], tip[1]);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
        ctx.lineWidth = 1.4;
        ctx.stroke();

        // Guarda transversal metálica
        ctx.strokeStyle = '#aeb6c4';
        ctx.lineWidth = Math.max(2.6, 4.8 * guardC[2]);
        ctx.beginPath();
        ctx.moveTo(guardL[0], guardL[1]);
        ctx.lineTo(guardR[0], guardR[1]);
        ctx.stroke();

        ctx.restore();
      } else if (item.kind === 'shield3d') {
        // Escudo Heater 3D fiel ao Guarda e Ataque.html (madeira + borda metálica + umbo central!)
        const { poly, boss, active } = item;
        if (poly.length >= 3) {
          ctx.save();
          ctx.globalAlpha = active ? 1 : 0.85;
          ctx.beginPath();
          ctx.moveTo(poly[0][0], poly[0][1]);
          for (let i = 1; i < poly.length; i++) {
            ctx.lineTo(poly[i][0], poly[i][1]);
          }
          ctx.closePath();
          ctx.fillStyle = '#8e582c';
          ctx.fill();
          ctx.strokeStyle = '#b5bcc8';
          ctx.lineWidth = Math.max(2.4, 3.6 * boss[2]);
          ctx.stroke();

          ctx.strokeStyle = '#1b1713';
          ctx.lineWidth = 1.5;
          ctx.stroke();

          // Umbo central metálico
          ctx.beginPath();
          ctx.arc(boss[0], boss[1], Math.max(2.2, 4.2 * boss[2]), 0, Math.PI * 2);
          ctx.fillStyle = '#cfd6e2';
          ctx.fill();
          ctx.strokeStyle = '#4e5561';
          ctx.lineWidth = 1.4;
          ctx.stroke();
          ctx.restore();
        }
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
      }

      ctx.strokeStyle = `rgba(${rgb}, ${(0.55 * lifeRatio).toFixed(3)})`;
      ctx.lineWidth = Math.max(1.5, baseWidth * lifeRatio);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }

  private drawEquippedItem2D(
    ctx: CanvasRenderingContext2D,
    item: EquippedItemKind,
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

      ctx.fillStyle = '#8e582c';
      ctx.fill();
      ctx.strokeStyle = '#b5bcc8';
      ctx.lineWidth = 4.2;
      ctx.stroke();

      ctx.strokeStyle = '#1b1713';
      ctx.lineWidth = 2.0;
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore();
  }

  private resolvePose(
    player: Player,
    handsOverride: DualHandPoseOverride,
  ): RenderableStickmanPose {
    switch (player.locomotionState) {
      case 'IDLE':
        return computeStopAndIdlePose(
          'IDLE',
          player.stopTime,
          player.yaw,
          player.idleTime,
          handsOverride,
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
          handsOverride,
        );
      case 'WALK':
        return computeWalk360Pose(
          player.cycleU,
          player.yaw,
          player.bankDeg,
          player.turnDir,
          player.walkWeight,
          handsOverride,
        );
      case 'STOP_DECEL':
        return computeStopAndIdlePose(
          'STOP_DECEL',
          player.stopTime,
          player.yaw,
          player.idleTime,
          handsOverride,
        );
      case 'STOP_RECOVER':
        return computeStopAndIdlePose(
          'STOP_RECOVER',
          player.stopTime,
          player.yaw,
          player.idleTime,
          handsOverride,
        );
      case 'SPRINT':
        return computeSprint360Pose(
          player.cycleU,
          player.yaw,
          player.bankDeg,
          player.turnDir,
          handsOverride,
        );
      case 'SKID_TURN':
      case 'PIVOT_3D':
      case 'ACCEL':
        return computeSkid360Pose(
          player.transitionTime,
          player.skidOriginYaw,
          handsOverride,
        );
    }
  }
}
