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

import {
  BOW_INNER_CIRCLE_RADIUS,
  BOW_OUTER_CIRCLE_RADIUS,
} from '../../core/combat/BowController.ts';
import type { ActiveProjectile } from '../../core/combat/ProjectileSystem.ts';
import type { BowDrawDirection } from '../../core/settings/GameSettings.ts';
import { getPotionPalette, POTION_HEX } from '../../core/entities/Item.ts';
import { clamp } from '../../core/math/MathUtils.ts';
import type { GameSettings } from '../../core/settings/GameSettings.ts';
import type { DroppedItem } from '../../core/world/DroppedItem.ts';
import type { WindField, WindGust } from '../../core/world/WindField.ts';
import type {
  WorldFlower,
  WorldGrassBlade,
  WorldMap,
  WorldPineTree,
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

    // 1. Área externa além do recorte dos 27 chunks (verde floresta profundo)
    ctx.fillStyle = '#4c6d48';
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    ctx.translate(width * 0.5 - camera.position.x, height * 0.5 - camera.position.y);

    const cullPad = 90;
    const minVisX = camera.position.x - width * 0.5 - cullPad;
    const maxVisX = camera.position.x + width * 0.5 + cullPad;
    const minVisY = camera.position.y - height * 0.5 - cullPad;
    const maxFullVisY = camera.position.y + height * 0.5 + cullPad;
    const maxVisY = Math.min(maxFullVisY, splitY);

    // 2. Superfície principal dos chunks visíveis (1 a 4 chunks no máximo — custo O(1)!)
    ctx.fillStyle = '#739a6d';
    ctx.strokeStyle = 'rgba(42, 66, 39, 0.55)';
    ctx.lineWidth = 4;
    world.forEachVisibleChunk(minVisX, minVisY, maxVisX, maxFullVisY, (chunk) => {
      const cw = chunk.maxX - chunk.minX;
      const ch = chunk.maxY - chunk.minY;
      ctx.fillRect(chunk.minX, chunk.minY, cw + 1, ch + 1);

      // Desenha borda artesanal APENAS nas arestas externas do mapa (transições internas invisíveis!)
      ctx.beginPath();
      if (!world.isValidChunk(chunk.cx - 1, chunk.cy)) {
        ctx.moveTo(chunk.minX + 10, chunk.minY + 10);
        ctx.lineTo(chunk.minX + 10, chunk.maxY - 10);
      }
      if (!world.isValidChunk(chunk.cx + 1, chunk.cy)) {
        ctx.moveTo(chunk.maxX - 10, chunk.minY + 10);
        ctx.lineTo(chunk.maxX - 10, chunk.maxY - 10);
      }
      if (!world.isValidChunk(chunk.cx, chunk.cy - 1)) {
        ctx.moveTo(chunk.minX + 10, chunk.minY + 10);
        ctx.lineTo(chunk.maxX - 10, chunk.minY + 10);
      }
      if (!world.isValidChunk(chunk.cx, chunk.cy + 1)) {
        ctx.moveTo(chunk.minX + 10, chunk.maxY - 10);
        ctx.lineTo(chunk.maxX - 10, chunk.maxY - 10);
      }
      ctx.stroke();
    });

    // 2.5 Lagos cristalinos artesanais (Lago 1 redondo + Grande Lago curvo na Região 3!)
    this.drawLakes(ctx, world, minVisX, minVisY, maxVisX, maxFullVisY);

    // 3. Grama, flores e pinheiros atrás da linha dos pés dos personagens (2.5D Y-sorted!)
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

      world.forEachPineInRect(minVisX - 60, minVisY - 120, maxVisX + 60, maxVisY + 30, (tree) => {
        if (tree.y <= splitY) {
          this.drawPineTree(ctx, tree, visuals.grassMotion);
        }
      });
    }

    ctx.restore();
  }

  /**
   * Camada 2 (À FRENTE DO BONECO):
   * Desenha a grama, flores e pinheiros com base y > splitY (para os pés e corpos
   * entrarem de verdade na vegetação e atrás das copas!) + rajadas de vento reais.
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

    const cullPad = 90;
    const minVisX = camera.position.x - width * 0.5 - cullPad;
    const maxVisX = camera.position.x + width * 0.5 + cullPad;
    const minVisY = Math.max(camera.position.y - height * 0.5 - cullPad, splitY);
    const maxVisY = camera.position.y + height * 0.5 + cullPad;

    // 1. Gramas, flores e pinheiros à frente da linha dos pés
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

      world.forEachPineInRect(minVisX - 60, minVisY - 40, maxVisX + 60, maxVisY + 130, (tree) => {
        if (tree.y > splitY) {
          this.drawPineTree(ctx, tree, visuals.grassMotion);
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
      } else if (drop.item.kind === 'BOW') {
        ctx.beginPath();
        ctx.moveTo(-4, -13);
        ctx.lineTo(-4, 13);
        ctx.strokeStyle = '#1b1713';
        ctx.lineWidth = 1.6;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(-4, -13);
        ctx.quadraticCurveTo(11, 0, -4, 13);
        ctx.quadraticCurveTo(6, 0, -4, -13);
        ctx.closePath();
        ctx.fillStyle = '#9e6740';
        ctx.fill();
        ctx.strokeStyle = '#1b1713';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      } else if (drop.item.kind === 'QUIVER') {
        ctx.beginPath();
        ctx.moveTo(-6, -11);
        ctx.lineTo(6, -11);
        ctx.lineTo(4, 11);
        ctx.lineTo(-4, 11);
        ctx.closePath();
        ctx.fillStyle = '#7d4f32';
        ctx.fill();
        ctx.strokeStyle = '#1b1713';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        if ((drop.item.arrowCount ?? 0) > 0) {
          ctx.strokeStyle = '#fafafa';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(-2, -11);
          ctx.lineTo(-4, -17);
          ctx.moveTo(2, -11);
          ctx.lineTo(4, -17);
          ctx.stroke();
        }
      } else if (drop.item.kind === 'BOTTLE_EMPTY' || drop.item.kind === 'BOTTLE_WATER') {
        const hasWater = drop.item.kind === 'BOTTLE_WATER';
        ctx.beginPath();
        ctx.arc(0, 4, 9.2, 0, Math.PI * 2);
        ctx.fillStyle = hasWater ? 'rgba(98, 198, 240, 0.88)' : 'rgba(232, 245, 248, 0.65)';
        ctx.fill();
        ctx.strokeStyle = '#1b1713';
        ctx.lineWidth = 1.8;
        ctx.stroke();

        ctx.fillStyle = 'rgba(232, 245, 248, 0.85)';
        ctx.fillRect(-3.2, -9.5, 6.4, 5.5);
        ctx.strokeRect(-3.2, -9.5, 6.4, 5.5);

        ctx.beginPath();
        ctx.arc(3.4, 2.5, 2.4, 0, Math.PI * 2);
        ctx.fillStyle = hasWater ? 'rgba(225, 248, 255, 0.92)' : 'rgba(255, 255, 255, 0.85)';
        ctx.fill();
      } else if (drop.item.kind === 'FLOWER') {
        const col = drop.item.potionColor ?? 'red';
        const pal = POTION_HEX[col];
        if (col === 'green') {
          // Ramo denso de erva verde cortada do arbusto
          ctx.fillStyle = '#1c8c3d';
          ctx.strokeStyle = '#14381e';
          ctx.lineWidth = 1.4;
          for (let l = -1; l <= 1; l++) {
            ctx.beginPath();
            ctx.ellipse(l * 4.5, -Math.abs(l) * 1.5, 4.4, 7.2, l * 0.45, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
          ctx.beginPath();
          ctx.ellipse(0, 1, 4.5, 6, 0, 0, Math.PI * 2);
          ctx.fillStyle = pal.highlight;
          ctx.fill();
        } else {
          // Flor colorida solta do talo (vermelha, azul ou laranja)
          ctx.strokeStyle = '#2f6a2e';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(0, 2);
          ctx.lineTo(-4, 9);
          ctx.stroke();

          ctx.fillStyle = pal.fill;
          for (let p = 0; p < 6; p++) {
            const ang = (p / 6) * Math.PI * 2;
            ctx.beginPath();
            ctx.arc(Math.cos(ang) * 4.6, Math.sin(ang) * 4.6, 3.4, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.fillStyle = '#f8df74';
          ctx.beginPath();
          ctx.arc(0, 0, 2.9, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // Etapa 6.6 / 6.9.3: frasco maior no chão respeitando a cor real misturada!
        const pal = getPotionPalette(drop.item);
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

  /**
   * Pack 3/13 — Desenha os 2 círculos concêntricos no chão ao redor do arqueiro
   * (Círculo Interno Tracejado + Círculo Grande Contínuo — Imagem 2!),
   * exibidos APENAS quando o jogador está com o Arco Curvo equipado!
   */
  public renderBowRangeCircles(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    camera: Camera2D,
    worldX: number,
    worldY: number,
    drawTension: number,
    drawDirection: BowDrawDirection,
  ): void {
    const sx = worldX - camera.position.x + width * 0.5;
    const sy = worldY - camera.position.y + height * 0.5;
    // Perspectiva 2.5D suave (elipse levemente achatada no chão, igual à Imagem 2!)
    const ySquash = 0.72;

    ctx.save();
    ctx.translate(sx, sy);

    // 1. Círculo Grande Contínuo (não tracejado)
    ctx.beginPath();
    ctx.ellipse(
      0,
      0,
      BOW_OUTER_CIRCLE_RADIUS,
      BOW_OUTER_CIRCLE_RADIUS * ySquash,
      0,
      0,
      Math.PI * 2,
    );
    ctx.strokeStyle =
      drawDirection === 'OUTWARD' && drawTension > 0.75
        ? 'rgba(230, 245, 210, 0.58)'
        : 'rgba(34, 48, 30, 0.48)';
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // 2. Círculo Interno Tracejado
    ctx.beginPath();
    ctx.setLineDash([9, 7]);
    ctx.ellipse(
      0,
      0,
      BOW_INNER_CIRCLE_RADIUS,
      BOW_INNER_CIRCLE_RADIUS * ySquash,
      0,
      0,
      Math.PI * 2,
    );
    ctx.strokeStyle =
      drawDirection === 'INWARD' && drawTension > 0.75
        ? 'rgba(230, 245, 210, 0.62)'
        : 'rgba(34, 48, 30, 0.56)';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.restore();
  }

  /**
   * Pack 3/13 — Renderiza todos os projéteis ativos do Arco (Flechas voando/fincadas,
   * Poções parabólicas e Espadas girando no ar) no estilo artesanal do jogo!
   */
  public renderProjectiles(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    camera: Camera2D,
    projectiles: readonly ActiveProjectile[],
  ): void {
    ctx.save();
    ctx.translate(width * 0.5 - camera.position.x, height * 0.5 - camera.position.y);

    for (let i = 0; i < projectiles.length; i++) {
      const p = projectiles[i];
      if (!p.active) continue;

      const fade = p.stuck ? clamp((p.maxAge - p.age) / 1.0, 0, 1) : 1;
      const drawY = p.y - p.z * 0.65;

      // Sombra no solo
      ctx.fillStyle = `rgba(22, 34, 20, ${(0.24 * fade).toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + 2, p.kind === 'ARROW' ? 7 : 10, 3.5, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(p.x, drawY);
      ctx.rotate(p.angle);

      if (p.kind === 'ARROW') {
        // Haste de madeira
        ctx.strokeStyle = '#9c663e';
        ctx.lineWidth = 2.0;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-14, 0);
        ctx.lineTo(12, 0);
        ctx.stroke();

        // Ponta cinza metálica
        ctx.fillStyle = '#8b929a';
        ctx.strokeStyle = '#1b1713';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(16, 0);
        ctx.lineTo(9, -3.2);
        ctx.lineTo(10.5, 0);
        ctx.lineTo(9, 3.2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Penas brancas com contorno preto (fiel ao esboço!)
        ctx.fillStyle = '#f7f7f7';
        ctx.strokeStyle = '#141414';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(-13, 0);
        ctx.lineTo(-17, -4.2);
        ctx.lineTo(-10, -3.5);
        ctx.lineTo(-7, 0);
        ctx.lineTo(-10, 3.5);
        ctx.lineTo(-17, 4.2);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (p.kind === 'POTION') {
        const pal = p.potionPalette ?? POTION_HEX[p.potionColor ?? 'green'];
        ctx.beginPath();
        ctx.arc(0, 0, 7.5, 0, Math.PI * 2);
        ctx.fillStyle = pal.fill;
        ctx.fill();
        ctx.strokeStyle = '#1b1713';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      } else if (p.kind === 'SWORD') {
        ctx.strokeStyle = '#1b1713';
        ctx.lineWidth = 1.6;
        ctx.fillStyle = '#6f4529';
        ctx.fillRect(-11, -1.8, 7, 3.6);
        ctx.strokeRect(-11, -1.8, 7, 3.6);
        ctx.beginPath();
        ctx.moveTo(-3, -2.8);
        ctx.lineTo(14, -1.8);
        ctx.lineTo(18, 0);
        ctx.lineTo(14, 1.8);
        ctx.lineTo(-3, 2.8);
        ctx.closePath();
        ctx.fillStyle = '#cbd2da';
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#9aa0a6';
        ctx.fillRect(-4, -6.5, 2.6, 13);
        ctx.strokeRect(-4, -6.5, 2.6, 13);
      }

      ctx.restore();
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

  /**
   * Desenha todos os lagos visíveis (Lago 1 redondo + Grande Lago curvo em L na Região 3).
   * Renderização em camadas (margem -> borda profunda -> água cristalina -> ondas) para que
   * lobos sobrepostos se fundam num único lago contínuo e orgânico — sem createRadialGradient!
   */
  private drawLakes(
    ctx: CanvasRenderingContext2D,
    world: WorldMap,
    minVisX: number,
    minVisY: number,
    maxVisX: number,
    maxVisY: number,
  ): void {
    const lakes = world.lakes;
    let anyVisible = false;
    for (let i = 0; i < lakes.length; i++) {
      const l = lakes[i];
      if (
        l.x + l.rx + 24 >= minVisX &&
        l.x - l.rx - 24 <= maxVisX &&
        l.y + l.ry + 24 >= minVisY &&
        l.y - l.ry - 24 <= maxVisY
      ) {
        anyVisible = true;
        break;
      }
    }
    if (!anyVisible) return;

    // Camada 1: margem úmida de terra/areia (funde lobos vizinhos sem costuras!)
    ctx.fillStyle = '#9e9c70';
    for (let i = 0; i < lakes.length; i++) {
      const l = lakes[i];
      if (
        l.x + l.rx + 24 < minVisX ||
        l.x - l.rx - 24 > maxVisX ||
        l.y + l.ry + 24 < minVisY ||
        l.y - l.ry - 24 > maxVisY
      ) {
        continue;
      }
      ctx.beginPath();
      ctx.ellipse(l.x, l.y, l.rx + 12, l.ry + 9, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Camada 2: água azul-profunda externa
    ctx.fillStyle = '#257aa6';
    for (let i = 0; i < lakes.length; i++) {
      const l = lakes[i];
      if (
        l.x + l.rx + 24 < minVisX ||
        l.x - l.rx - 24 > maxVisX ||
        l.y + l.ry + 24 < minVisY ||
        l.y - l.ry - 24 > maxVisY
      ) {
        continue;
      }
      ctx.beginPath();
      ctx.ellipse(l.x, l.y, l.rx, l.ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Camada 3: corpo cristalino intermediário
    ctx.fillStyle = '#38a3d1';
    for (let i = 0; i < lakes.length; i++) {
      const l = lakes[i];
      if (
        l.x + l.rx + 24 < minVisX ||
        l.x - l.rx - 24 > maxVisX ||
        l.y + l.ry + 24 < minVisY ||
        l.y - l.ry - 24 > maxVisY
      ) {
        continue;
      }
      ctx.beginPath();
      ctx.ellipse(l.x - l.rx * 0.05, l.y - l.ry * 0.05, l.rx * 0.86, l.ry * 0.84, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Camada 4: brilho central + ondinhas suaves animadas
    ctx.lineCap = 'round';
    for (let i = 0; i < lakes.length; i++) {
      const l = lakes[i];
      if (
        l.x + l.rx + 24 < minVisX ||
        l.x - l.rx - 24 > maxVisX ||
        l.y + l.ry + 24 < minVisY ||
        l.y - l.ry - 24 > maxVisY
      ) {
        continue;
      }
      ctx.fillStyle = '#5bc5e8';
      ctx.beginPath();
      ctx.ellipse(l.x - l.rx * 0.14, l.y - l.ry * 0.14, l.rx * 0.46, l.ry * 0.44, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(225, 250, 255, 0.42)';
      ctx.lineWidth = 2.0;
      for (let w = 0; w < 3; w++) {
        const phase = this.elapsedTime * 1.35 + i * 2.1 + w * 1.7;
        const wx = l.x + Math.cos(w * 2.1 + i) * l.rx * 0.42 + Math.sin(phase) * 8;
        const wy = l.y + Math.sin(w * 2.3 + i) * l.ry * 0.4;
        const wLen = 18 + (w % 2) * 12;
        ctx.beginPath();
        ctx.moveTo(wx - wLen * 0.5, wy);
        ctx.quadraticCurveTo(wx, wy - 4, wx + wLen * 0.5, wy);
        ctx.stroke();
      }
    }
  }

  /**
   * Desenha um pinheiro artesanal em camadas (sombra, tronco escuro e 3 copas cônicas
   * fiéis à arte do mapa desenhado, com leve balanço ao vento).
   */
  private drawPineTree(
    ctx: CanvasRenderingContext2D,
    tree: WorldPineTree,
    motionEnabled: boolean,
  ): void {
    const s = tree.scale;
    const sway = motionEnabled
      ? Math.sin(this.elapsedTime * 1.6 + tree.swayPhase) * 2.6 * s
      : 0;

    ctx.save();
    ctx.translate(tree.x, tree.y);

    // Sombra suave no chão
    ctx.fillStyle = 'rgba(22, 36, 20, 0.28)';
    ctx.beginPath();
    ctx.ellipse(4 * s, 3 * s, 26 * s, 11 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    // Tronco firme
    ctx.fillStyle = '#533925';
    ctx.fillRect(-4.5 * s, -18 * s, 9 * s, 20 * s);

    // 3 camadas cônicas de folhagem de pinheiro (do mais escuro embaixo ao mais claro no topo)
    ctx.fillStyle = '#385534';
    ctx.beginPath();
    ctx.moveTo(-27 * s, -14 * s);
    ctx.lineTo(sway * 0.4, -56 * s);
    ctx.lineTo(27 * s, -14 * s);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#42633c';
    ctx.beginPath();
    ctx.moveTo(-22 * s, -34 * s);
    ctx.lineTo(sway * 0.72, -76 * s);
    ctx.lineTo(22 * s, -34 * s);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#4d7346';
    ctx.beginPath();
    ctx.moveTo(-16 * s, -54 * s);
    ctx.lineTo(sway, -94 * s);
    ctx.lineTo(16 * s, -54 * s);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  private drawFlower(
    ctx: CanvasRenderingContext2D,
    flower: WorldFlower,
    motionEnabled: boolean,
  ): void {
    const bx = motionEnabled ? flower.bendX : 0;
    const by = motionEnabled ? flower.bendY : 0;
    const bendMag = Math.hypot(bx, by);

    // Se já foi cortada pela espada, mostra apenas o talinho cortado rente ao chão!
    if (flower.cut) {
      ctx.strokeStyle = '#386832';
      ctx.lineWidth = flower.isBush ? 2.4 : 1.7;
      ctx.beginPath();
      ctx.moveTo(flower.x, flower.y);
      ctx.lineTo(flower.x + (flower.isBush ? 2 : 1), flower.y - (flower.isBush ? 5 : 4.5));
      ctx.stroke();
      return;
    }

    const effStem = Math.max(5.5, flower.stemHeight - bendMag * 0.25);
    const headX = flower.x + bx;
    const headY = flower.y - effStem + by * 0.3;

    if (flower.isBush) {
      // Arbusto / grama mais densa e verde (fonte da Poção Verde — Etapa 6.7!)
      const r = flower.petalRadius;
      ctx.save();
      ctx.fillStyle = '#1b7a36';
      ctx.strokeStyle = '#12381c';
      ctx.lineWidth = 1.7;

      const lobes = [
        { ox: -r * 0.62, oy: 4, rx: r * 0.62, ry: r * 0.56 },
        { ox: r * 0.62, oy: 4, rx: r * 0.62, ry: r * 0.56 },
        { ox: 0, oy: -2, rx: r * 0.78, ry: r * 0.7 },
      ];
      for (const l of lobes) {
        ctx.beginPath();
        ctx.ellipse(headX + l.ox, headY + l.oy, l.rx, l.ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Folhas brilhantes no topo para destacar imediatamente o arbusto verde denso!
      ctx.fillStyle = '#4ad872';
      ctx.beginPath();
      ctx.ellipse(headX - 2.5, headY - 3, r * 0.36, r * 0.28, -0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(headX + 4, headY + 1, r * 0.28, r * 0.22, 0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    // Caule curvado da flor colorida (Vermelha, Azul ou Laranja)
    ctx.beginPath();
    ctx.moveTo(flower.x, flower.y);
    ctx.quadraticCurveTo(
      flower.x + bx * 0.35,
      flower.y - effStem * 0.5,
      headX,
      headY,
    );
    ctx.strokeStyle = '#386832';
    ctx.lineWidth = 1.75;
    ctx.stroke();

    // Pétalas na cor da poção correspondente!
    const pal = POTION_HEX[flower.color];
    ctx.fillStyle = pal.fill;
    const r = flower.petalRadius;
    for (let p = 0; p < 6; p++) {
      const ang = (p / 6) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(
        headX + Math.cos(ang) * r * 0.74,
        headY + Math.sin(ang) * r * 0.74,
        r * 0.54,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }

    // Miolo claro contrastante
    ctx.fillStyle = flower.color === 'orange' ? '#fff3b8' : '#f4cf52';
    ctx.beginPath();
    ctx.arc(headX, headY, r * 0.44, 0, Math.PI * 2);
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
