/**
 * ============================================================================
 * ARQUIVO: src/presentation/renderer/StickmanRenderer.ts
 * CAMADA: presentation/renderer (Renderizador do Personagem Articulado 3D->2D)
 * RESPONSABILIDADE: Ler o estado puro do Player (core/entities/Player.ts),
 *                   obter a pose 3D projetada de StickmanBiomechanics e
 *                   desenhar sombra dinâmica, riscos no solo, poeira, membros
 *                   e fragmentos 3D ordenados por profundidade Z no Canvas 2D.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/entities/Player.ts,
 *               src/presentation/animation/StickmanBiomechanics.ts,
 *               src/presentation/renderer/Camera2D.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import {
  LOCOMOTION_CONSTANTS,
  type Player,
} from '../../core/entities/Player.ts';
import {
  computeSkid360Pose,
  computeSprint360Pose,
  computeStopAndIdlePose,
  type RenderableStickmanPose,
} from '../animation/StickmanBiomechanics.ts';
import type { Camera2D } from './Camera2D.ts';

/**
 * Interpola a cor do traço entre preto absoluto (perto da câmera) e um
 * grafite-esverdeado suave (longe da câmera) para criar impressão 3D nítida
 * sobre o campo verde suave.
 */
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
  ): void {
    const pose = this.resolvePose(player);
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

    // 1. Sombra dinâmica no chão (encolhe no voo, expande na frenagem)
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

    // 2. Riscos de raspagem no solo (projetados em 3D durante derrapagem/parada)
    ctx.lineCap = 'round';
    for (const streak of pose.streaks) {
      ctx.strokeStyle = `rgba(58, 48, 36, ${streak.opacity.toFixed(3)})`;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(streak.x1, streak.y1);
      ctx.lineTo(streak.x2, streak.y2);
      ctx.stroke();
    }

    // 3. Poeira leve das pisadas (Sprint 360°)
    for (const puff of pose.dust) {
      ctx.fillStyle = `rgba(226, 236, 214, ${puff.opacity.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(puff.x, puff.y, Math.max(0.5, puff.radius), 0, Math.PI * 2);
      ctx.fill();
    }

    // 4. Corpo articulado + fragmentos 3D ordenados em Z real (de trás para frente)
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

  private resolvePose(player: Player): RenderableStickmanPose {
    switch (player.locomotionState) {
      case 'IDLE':
        return computeStopAndIdlePose('IDLE', player.stopTime, player.yaw, player.idleTime);
      case 'STOP_DECEL':
        return computeStopAndIdlePose('STOP_DECEL', player.stopTime, player.yaw, player.idleTime);
      case 'STOP_RECOVER':
        return computeStopAndIdlePose('STOP_RECOVER', player.stopTime, player.yaw, player.idleTime);
      case 'SPRINT':
        return computeSprint360Pose(
          player.cycleU,
          player.yaw,
          player.bankDeg,
          player.turnDir,
        );
      case 'SKID_TURN':
      case 'PIVOT_3D':
      case 'ACCEL':
        return computeSkid360Pose(player.transitionTime, player.skidOriginYaw);
    }
  }
}
