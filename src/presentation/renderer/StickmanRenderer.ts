/**
 * ============================================================================
 * ARQUIVO: src/presentation/renderer/StickmanRenderer.ts
 * CAMADA: presentation/renderer (Renderizador do Personagem Articulado)
 * RESPONSABILIDADE: Ler o estado puro do Player (core/entities/Player.ts),
 *                   solicitar a pose biomecânica exata ao StickmanBiomechanics
 *                   e desenhar sombra, poeira, membros com profundidade 3D e
 *                   fragmentos de frenagem no Canvas 2D.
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
  computeHorizontalSprintPose,
  computeIdlePose,
  computeSkidSequencePose,
  computeVerticalSprintPose,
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
  const r = Math.round(17 + (78 - 17) * t);
  const g = Math.round(17 + (92 - 17) * t);
  const b = Math.round(19 + (76 - 19) * t);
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

    // 2. Poeira de pisada (Sprint vertical W/S)
    for (const puff of pose.dust) {
      ctx.fillStyle = `rgba(226, 236, 214, ${puff.opacity.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(puff.x, puff.y, Math.max(0.5, puff.radius), 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Corpo articulado ordenado por profundidade Z real (de trás para frente)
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
        if (item.filled) {
          ctx.fillStyle = '#111111';
          ctx.fill();
        }
        ctx.strokeStyle = '#111111';
        ctx.lineWidth = item.lineWidth;
        ctx.stroke();
        ctx.restore();
      }
    }

    // 4. Riscos de raspagem no solo (Derrapagem da Missão 2)
    for (const streak of pose.streaks) {
      ctx.strokeStyle = `rgba(60, 50, 38, ${streak.opacity.toFixed(3)})`;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(streak.x1, streak.y1);
      ctx.lineTo(streak.x2, streak.y2);
      ctx.stroke();
    }

    // 5. Fragmentos de terra/grama lançados no sentido da derrapagem
    for (const frag of pose.debris) {
      ctx.save();
      ctx.translate(frag.x, frag.y);
      ctx.rotate((frag.rotationDeg * Math.PI) / 180);
      ctx.fillStyle = `rgba(62, 52, 40, ${frag.opacity.toFixed(3)})`;
      const s1 = frag.size * 1.15;
      const s2 = frag.size * 0.85;
      ctx.beginPath();
      ctx.moveTo(0, -s1);
      ctx.lineTo(s1, 0);
      ctx.lineTo(0, s2);
      ctx.lineTo(-s2, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  private resolvePose(player: Player): RenderableStickmanPose {
    switch (player.locomotionState) {
      case 'IDLE':
        return computeIdlePose(player.stateTime);
      case 'SPRINT_HORIZONTAL':
        return computeHorizontalSprintPose(player.cycleU, player.facingX);
      case 'SPRINT_UP':
        return computeVerticalSprintPose(player.cycleU, 1);
      case 'SPRINT_DOWN':
        return computeVerticalSprintPose(player.cycleU, -1);
      case 'SKID_TURN':
      case 'PIVOT_3D':
      case 'ACCEL':
        return computeSkidSequencePose(player.transitionTime, player.skidOriginDir);
    }
  }
}
