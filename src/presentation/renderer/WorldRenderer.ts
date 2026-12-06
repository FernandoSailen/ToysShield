/**
 * ============================================================================
 * ARQUIVO: src/presentation/renderer/WorldRenderer.ts
 * CAMADA: presentation/renderer (Apresentação do Campo 2D e Vento Visual)
 * RESPONSABILIDADE: Desenhar o campo verde suave, flores, grama reativa em
 *                   duas camadas de profundidade (atrás e à frente dos pés do
 *                   jogador) usando a grade espacial (frustum culling real) e
 *                   as fitas visuais das rajadas de vento na direção exata de
 *                   cada WindGust ativo.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts,
 *               src/core/settings/GameSettings.ts,
 *               src/core/world/WindField.ts,
 *               src/core/world/WorldMap.ts,
 *               src/presentation/renderer/Camera2D.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import { POTION_HEX } from '../../core/entities/Item.ts';
import { clamp } from '../../core/math/MathUtils.ts';
import type { GameSettings } from '../../core/settings/GameSettings.ts';
import type { DroppedItem } from '../../core/world/DroppedItem.ts';
import type { WindField, WindGust } from '../../core/world/WindField.ts';
import type {
  WorldFlower,
  WorldGrassBlade,
  WorldMap,
} from '../../core/world/WorldMap.ts';
import type { Camera2D } from './Camera2D.ts';

export class WorldRenderer {
  private readonly settings: GameSettings;
  private elapsedTime = 0;

  constructor(settings: GameSettings) {
    this.settings = settings;
  }

  public update(dt: number): void {
    this.elapsedTime += dt;
  }

  /**
   * Camada 1 (ATRAS DO BONECO):
   * Desenha o chão do campo, bordas e toda a grama/flores com base y <= splitY.
   */
  public renderBackLayer(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    camera: Camera2D,
    world: WorldMap,
    splitY: number,
  ): void {
    const { visuals } = this.settings.getSnapshot();

    // 1. Área externa além do limite do campo (verde floresta profundo)
    ctx.fillStyle = '#4c6d48';
    ctx.fillRect(0, 0, width, height);

    ctx.save();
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

    const cullPad = 60;
    const minVisX = camera.position.x - width * 0.5 - cullPad;
    const maxVisX = camera.position.x + width * 0.5 + cullPad;
    const minVisY = camera.position.y - height * 0.5 - cullPad;
    const maxVisY = Math.min(camera.position.y + height * 0.5 + cullPad, splitY);

    // 3. Grama e flores que ficam atrás da linha dos pés do boneco
    if (minVisY <= maxVisY) {
      ctx.lineCap = 'round';
      world.forEachGrassInRect(minVisX, minVisY, maxVisX, maxVisY, (blade) => {
        if (blade.y <= splitY) {
          this.drawGrassBlade(ctx, blade, visuals.grassMotion);
        }
      });

      world.forEachFlowerInRect(minVisX, minVisY, maxVisX, maxVisY, (flower) => {
        if (flower.y <= splitY) {
          this.drawFlower(ctx, flower, visuals.grassMotion);
        }
      });
    }

    ctx.restore();
  }

  /**
   * Camada 2 (À FRENTE DO BONECO):
   * Desenha a grama/flores com base y > splitY (para os pés entrarem de verdade
   * na vegetação!) e as fitas visuais das rajadas de vento reais (WindGust).
   */
  public renderForegroundLayer(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    camera: Camera2D,
    world: WorldMap,
    windField: WindField,
    splitY: number,
  ): void {
    const { visuals } = this.settings.getSnapshot();

    ctx.save();
    ctx.translate(width * 0.5 - camera.position.x, height * 0.5 - camera.position.y);

    const cullPad = 60;
    const minVisX = camera.position.x - width * 0.5 - cullPad;
    const maxVisX = camera.position.x + width * 0.5 + cullPad;
    const minVisY = Math.max(camera.position.y - height * 0.5 - cullPad, splitY);
    const maxVisY = camera.position.y + height * 0.5 + cullPad;

    // 1. Gramas e flores à frente da linha dos pés do boneco
    if (minVisY <= maxVisY) {
      ctx.lineCap = 'round';
      world.forEachGrassInRect(minVisX, minVisY, maxVisX, maxVisY, (blade) => {
        if (blade.y > splitY) {
          this.drawGrassBlade(ctx, blade, visuals.grassMotion);
        }
      });

      world.forEachFlowerInRect(minVisX, minVisY, maxVisX, maxVisY, (flower) => {
        if (flower.y > splitY) {
          this.drawFlower(ctx, flower, visuals.grassMotion);
        }
      });
    }

    // 2. Fitas visuais das rajadas de vento reais (respeita settings.visuals.windVisuals)
    if (visuals.windVisuals) {
      const fullMinVisY = camera.position.y - height * 0.5 - cullPad;
      const gusts = windField.getActiveGusts();
      for (let i = 0; i < gusts.length; i++) {
        this.drawWindGustVisuals(ctx, gusts[i], minVisX, maxVisX, fullMinVisY, maxVisY);
      }
    }

    ctx.restore();
  }

  /**
   * Desenha todos os itens dropados no chão (tecla Q) com sombra, altura de
   * quique e etiqueta discreta "[F] Pegar ..." quando o jogador está perto.
   */
  public renderDroppedItems(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    camera: Camera2D,
    droppedItems: readonly DroppedItem[],
    nearestPickup: DroppedItem | null,
  ): void {
    if (droppedItems.length === 0) return;

    ctx.save();
    ctx.translate(width * 0.5 - camera.position.x, height * 0.5 - camera.position.y);

    for (const drop of droppedItems) {
      const { x, y } = drop.position;
      const bob = drop.z <= 0.1 ? Math.sin(this.elapsedTime * 3.2 + drop.age) * 1.5 : 0;
      const drawY = y - drop.z - 6 + bob;

      // Sombra no chão (encolhe enquanto quica no ar)
      const shadowScale = clamp(1 - drop.z / 70, 0.45, 1);
      ctx.fillStyle = `rgba(20, 32, 18, ${(0.28 * shadowScale).toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(x, y + 2, 11 * shadowScale, 4 * shadowScale, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.translate(x, drawY);
      ctx.rotate((drop.rotationDeg * Math.PI) / 180);

      if (drop.item.kind === 'SWORD') {
        ctx.strokeStyle = '#1b1713';
        ctx.lineWidth = 1.6;
        ctx.fillStyle = '#6f4529';
        ctx.fillRect(-10, -1.8, 7, 3.6);
        ctx.strokeRect(-10, -1.8, 7, 3.6);

        ctx.beginPath();
        ctx.moveTo(-2, -2.5);
        ctx.lineTo(13, -1.8);
        ctx.lineTo(17, 0);
        ctx.lineTo(13, 1.8);
        ctx.lineTo(-2, 2.5);
        ctx.closePath();
        ctx.fillStyle = '#bfc6ce';
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#9aa0a6';
        ctx.fillRect(-3.5, -6, 2.6, 12);
        ctx.strokeRect(-3.5, -6, 2.6, 12);
      } else if (drop.item.kind === 'SHIELD') {
        ctx.beginPath();
        ctx.moveTo(-7, -8);
        ctx.lineTo(0, -10);
        ctx.lineTo(7, -8);
        ctx.lineTo(6, 4);
        ctx.quadraticCurveTo(0, 10, 0, 10);
        ctx.quadraticCurveTo(-6, 6, -6, 4);
        ctx.closePath();
        ctx.fillStyle = '#7e5335';
        ctx.fill();
        ctx.strokeStyle = '#a5aab0';
        ctx.lineWidth = 2.4;
        ctx.stroke();
        ctx.strokeStyle = '#1b1713';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      } else {
        // Etapa 6.6: frasco de poção maior no chão para destacar a cor de longe!
        const pal = POTION_HEX[drop.item.potionColor ?? 'green'];
        const fill = drop.item.potionFill ?? 1;

        ctx.beginPath();
        ctx.arc(0, 4, 9.4, 0, Math.PI * 2);
        ctx.fillStyle = fill > 0.05 ? pal.fill : 'rgba(232, 245, 248, 0.72)';
        ctx.fill();
        ctx.strokeStyle = '#1b1713';
        ctx.lineWidth = 1.8;
        ctx.stroke();

        ctx.fillStyle = 'rgba(232, 245, 248, 0.85)';
        ctx.fillRect(-3.2, -9.5, 6.4, 5.5);
        ctx.strokeRect(-3.2, -9.5, 6.4, 5.5);

        if (fill > 0.05) {
          ctx.fillStyle = '#c58f5c';
          ctx.fillRect(-3.5, -13, 7, 4);
          ctx.strokeRect(-3.5, -13, 7, 4);
        }

        ctx.beginPath();
        ctx.arc(3.5, 2.5, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = fill > 0.05 ? pal.highlight : 'rgba(255, 255, 255, 0.85)';
        ctx.fill();
      }

      ctx.restore();

      // Etiqueta de coleta quando o jogador está perto
      if (nearestPickup === drop) {
        const label = `[F] Pegar ${drop.item.name}`;
        ctx.font = '600 11px Segoe UI, system-ui, sans-serif';
        const textW = ctx.measureText(label).width;
        const padX = 8;
        const boxW = textW + padX * 2;
        const boxX = x - boxW * 0.5;
        const boxY = drawY - 30;

        ctx.fillStyle = 'rgba(239, 229, 207, 0.94)';
        ctx.strokeStyle = '#4d4740';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.roundRect(boxX, boxY, boxW, 20, 6);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#1d1a16';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x, boxY + 10);
      }
    }

    ctx.restore();
  }

  private drawGrassBlade(
    ctx: CanvasRenderingContext2D,
    blade: WorldGrassBlade,
    motionEnabled: boolean,
  ): void {
    const bx = motionEnabled ? blade.bendX : 0;
    const by = motionEnabled ? blade.bendY : 0;
    const bendMag = Math.hypot(bx, by);

    // Quanto mais amassada pela passagem/vento, mais a haste encurta verticalmente (perspectiva 2.5D!)
    const effectiveHeight = Math.max(4.0, blade.height - bendMag * 0.34);
    const tipX = blade.x + blade.curve + bx;
    const tipY = blade.y - effectiveHeight + by * 0.36;
    const ctrlX = blade.x + (blade.curve + bx) * 0.44;
    const ctrlY = blade.y - effectiveHeight * 0.58 + by * 0.16;

    ctx.beginPath();
    ctx.moveTo(blade.x, blade.y);
    ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);

    if (blade.bright) {
      ctx.strokeStyle = 'rgba(136, 206, 98, 0.84)';
      ctx.lineWidth = 2.1;
    } else {
      ctx.strokeStyle = 'rgba(54, 88, 50, 0.66)';
      ctx.lineWidth = 1.6;
    }
    ctx.stroke();
  }

  private drawFlower(
    ctx: CanvasRenderingContext2D,
    flower: WorldFlower,
    motionEnabled: boolean,
  ): void {
    const bx = motionEnabled ? flower.bendX : 0;
    const by = motionEnabled ? flower.bendY : 0;
    const bendMag = Math.hypot(bx, by);
    const effStem = Math.max(5.5, flower.stemHeight - bendMag * 0.25);

    const headX = flower.x + bx;
    const headY = flower.y - effStem + by * 0.3;

    // Caule curvado
    ctx.beginPath();
    ctx.moveTo(flower.x, flower.y);
    ctx.quadraticCurveTo(
      flower.x + bx * 0.35,
      flower.y - effStem * 0.5,
      headX,
      headY,
    );
    ctx.strokeStyle = '#386832';
    ctx.lineWidth = 1.65;
    ctx.stroke();

    // Pétalas vermelhas
    ctx.fillStyle = '#c93a32';
    const r = flower.petalRadius;
    for (let p = 0; p < 6; p++) {
      const ang = (p / 6) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(
        headX + Math.cos(ang) * r * 0.72,
        headY + Math.sin(ang) * r * 0.72,
        r * 0.52,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }

    // Miolo amarelo
    ctx.fillStyle = '#f2c94c';
    ctx.beginPath();
    ctx.arc(headX, headY, r * 0.45, 0, Math.PI * 2);
    ctx.fill();
  }

  /**
   * Desenha 4 fitas sutis e curvas acompanhando exatamente a posição, o raio e
   * o ângulo (dirX, dirY) de uma rajada localizada ativa no WindField.
   */
  private drawWindGustVisuals(
    ctx: CanvasRenderingContext2D,
    gust: WindGust,
    minVisX: number,
    maxVisX: number,
    minVisY: number,
    maxVisY: number,
  ): void {
    // Frustum culling da rajada inteira
    if (
      gust.x + gust.radius < minVisX ||
      gust.x - gust.radius > maxVisX ||
      gust.y + gust.radius < minVisY ||
      gust.y - gust.radius > maxVisY
    ) {
      return;
    }

    const lifeRatio = clamp(gust.age / gust.duration, 0, 1);
    const envelope = Math.sin(Math.PI * lifeRatio);
    if (envelope < 0.04) return;

    // Vetor perpendicular à direção da rajada para espalhar as 4 fitas na faixa de vento
    const perpX = -gust.dirY;
    const perpY = gust.dirX;

    ctx.lineCap = 'round';
    for (let s = 0; s < 4; s++) {
      const laneOffset = ((s - 1.5) / 2.2) * gust.radius * 0.72;
      const alongOffset = Math.sin(gust.id * 3.1 + s * 1.7) * gust.radius * 0.35;
      const len = 72 + (s % 2) * 38;

      const cx = gust.x + perpX * laneOffset + gust.dirX * alongOffset;
      const cy = gust.y + perpY * laneOffset + gust.dirY * alongOffset;

      const sx = cx - gust.dirX * (len * 0.5);
      const sy = cy - gust.dirY * (len * 0.5);
      const ex = cx + gust.dirX * (len * 0.5);
      const ey = cy + gust.dirY * (len * 0.5);

      const wave = Math.sin(this.elapsedTime * 5.2 + gust.id + s * 2.1) * 11;
      const mx = cx + perpX * wave;
      const my = cy + perpY * wave;

      const alpha = (0.28 * envelope * (1 - Math.abs(s - 1.5) * 0.16)).toFixed(3);
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.quadraticCurveTo(mx, my, ex, ey);
      ctx.strokeStyle = `rgba(236, 248, 228, ${alpha})`;
      ctx.lineWidth = 1.65;
      ctx.stroke();
    }
  }
}
