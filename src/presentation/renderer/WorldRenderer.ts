/**
 * ============================================================================
 * ARQUIVO: src/presentation/renderer/WorldRenderer.ts
 * CAMADA: presentation/renderer (Apresentação do Campo 2D)
 * RESPONSABILIDADE: Desenhar o campo verde suave, limites do mapa, flores e
 *                   tufos de grama em coordenadas reais do mundo usando a
 *                   Camera2D, aplicando frustum culling (só desenha o que está
 *                   na tela) e respeitando GameSettings ao vivo.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/settings/GameSettings.ts,
 *               src/core/world/WorldMap.ts,
 *               src/presentation/renderer/Camera2D.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import type { GameSettings } from '../../core/settings/GameSettings.ts';
import type { WorldMap } from '../../core/world/WorldMap.ts';
import type { Camera2D } from './Camera2D.ts';

interface WorldWindStreak {
  x: number;
  y: number;
  length: number;
  speed: number;
  alpha: number;
}

export class WorldRenderer {
  private readonly settings: GameSettings;
  private readonly windStreaks: WorldWindStreak[] = [];
  private elapsedTime = 0;

  constructor(settings: GameSettings, world: WorldMap) {
    this.settings = settings;
    this.populateWind(world);
  }

  private populateWind(world: WorldMap): void {
    // 26 rajadas leves distribuídas no mapa inicial
    for (let i = 0; i < 26; i++) {
      const rx = ((i * 73) % 100) / 100 - 0.5;
      const ry = ((i * 41) % 100) / 100 - 0.5;
      this.windStreaks.push({
        x: rx * world.halfWidth * 2,
        y: ry * world.halfHeight * 2,
        length: 70 + (i % 5) * 22,
        speed: 115 + (i % 4) * 35,
        alpha: 0.14 + (i % 3) * 0.05,
      });
    }
  }

  public update(dt: number, world: WorldMap): void {
    this.elapsedTime += dt;
    const { visuals } = this.settings.getSnapshot();
    if (!visuals.windVisuals) {
      return;
    }

    for (const streak of this.windStreaks) {
      streak.x += streak.speed * dt;
      streak.y += Math.sin(this.elapsedTime * 1.1 + streak.x * 0.005) * 14 * dt;
      if (streak.x > world.halfWidth + 140) {
        streak.x = -world.halfWidth - 140;
      }
    }
  }

  public render(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    camera: Camera2D,
    world: WorldMap,
  ): void {
    const { visuals } = this.settings.getSnapshot();

    // 1. Área externa além do limite do campo (verde floresta mais profundo)
    ctx.fillStyle = '#4c6d48';
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    // Transforma o Canvas para o espaço do mundo centrado na câmera
    ctx.translate(width * 0.5 - camera.position.x, height * 0.5 - camera.position.y);

    // 2. Superfície principal do campo verde suave (paleta da arte de Ambiente)
    ctx.fillStyle = '#739a6d';
    ctx.fillRect(
      -world.halfWidth,
      -world.halfHeight,
      world.halfWidth * 2,
      world.halfHeight * 2,
    );

    // Borda artesanal do campo inicial
    ctx.strokeStyle = 'rgba(42, 66, 39, 0.55)';
    ctx.lineWidth = 4;
    ctx.strokeRect(
      -world.halfWidth + 10,
      -world.halfHeight + 10,
      world.halfWidth * 2 - 20,
      world.halfHeight * 2 - 20,
    );

    // Retângulo visível da câmera (Frustum Culling) para só desenhar o que está na tela
    const cullPad = 60;
    const minVisX = camera.position.x - width * 0.5 - cullPad;
    const maxVisX = camera.position.x + width * 0.5 + cullPad;
    const minVisY = camera.position.y - height * 0.5 - cullPad;
    const maxVisY = camera.position.y + height * 0.5 + cullPad;

    // 3. Hastes de grama desenhadas à mão no espaço do mundo
    ctx.lineCap = 'round';
    for (const blade of world.grassBlades) {
      if (
        blade.x < minVisX ||
        blade.x > maxVisX ||
        blade.y < minVisY ||
        blade.y > maxVisY
      ) {
        continue;
      }

      const windSway = visuals.grassMotion
        ? Math.sin(this.elapsedTime * 2.1 + blade.phase + blade.x * 0.006 - blade.y * 0.004) *
            5.8 +
          Math.sin(this.elapsedTime * 0.75 + blade.x * 0.0025) * 2.5
        : 0;

      const tipX = blade.x + blade.curve + windSway;
      const tipY = blade.y - blade.height;
      const ctrlX = blade.x + (blade.curve + windSway) * 0.42;
      const ctrlY = blade.y - blade.height * 0.58;

      ctx.beginPath();
      ctx.moveTo(blade.x, blade.y);
      ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
      ctx.strokeStyle = blade.bright
        ? 'rgba(136, 206, 98, 0.82)'
        : 'rgba(54, 88, 50, 0.64)';
      ctx.lineWidth = blade.bright ? 2.1 : 1.55;
      ctx.stroke();
    }

    // 4. Flores vermelhas de miolo amarelo (inspiradas na primeira referência de campo)
    for (const flower of world.flowers) {
      if (
        flower.x < minVisX ||
        flower.x > maxVisX ||
        flower.y < minVisY ||
        flower.y > maxVisY
      ) {
        continue;
      }

      const sway = visuals.grassMotion
        ? Math.sin(this.elapsedTime * 1.9 + flower.phase) * 2.8
        : 0;
      const headX = flower.x + sway;
      const headY = flower.y - flower.stemHeight;

      // Caule verde curvado
      ctx.beginPath();
      ctx.moveTo(flower.x, flower.y);
      ctx.quadraticCurveTo(flower.x + sway * 0.3, flower.y - flower.stemHeight * 0.5, headX, headY);
      ctx.strokeStyle = '#386832';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Pétalas vermelhas simples
      ctx.fillStyle = '#c93a32';
      const r = flower.petalRadius;
      for (let p = 0; p < 6; p++) {
        const ang = (p / 6) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(headX + Math.cos(ang) * r * 0.72, headY + Math.sin(ang) * r * 0.72, r * 0.52, 0, Math.PI * 2);
        ctx.fill();
      }

      // Miolo amarelo
      ctx.fillStyle = '#f2c94c';
      ctx.beginPath();
      ctx.arc(headX, headY, r * 0.45, 0, Math.PI * 2);
      ctx.fill();
    }

    // 5. Efeitos visuais de vento (rajadas suaves no espaço do mundo)
    if (visuals.windVisuals) {
      ctx.lineCap = 'round';
      for (const streak of this.windStreaks) {
        if (
          streak.x + streak.length < minVisX ||
          streak.x > maxVisX ||
          streak.y < minVisY ||
          streak.y > maxVisY
        ) {
          continue;
        }

        const wave = Math.sin(this.elapsedTime * 2.6 + streak.y * 0.02) * 8;
        ctx.beginPath();
        ctx.moveTo(streak.x, streak.y);
        ctx.quadraticCurveTo(
          streak.x + streak.length * 0.5,
          streak.y + wave,
          streak.x + streak.length,
          streak.y + wave * 0.35,
        );
        ctx.strokeStyle = `rgba(235, 248, 228, ${streak.alpha.toFixed(2)})`;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
    }

    ctx.restore();
  }
}
