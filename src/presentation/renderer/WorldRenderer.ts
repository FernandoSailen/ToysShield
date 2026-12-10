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
import { Vector2 } from '../../core/math/Vector2.ts';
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
  /** Vetor reutilizado para projeção 2.5D de vegetação/itens/projéteis (zero alocação!) */
  private readonly projScratch = new Vector2(0, 0);

  constructor(settings: GameSettings) {
    this.settings = settings;
  }

  public update(dt: number): void {
    this.elapsedTime += dt;
  }

  /**
   * Camada 1 (ATRÁS DO BONECO):
   * Desenha o chão do campo, bordas, lagos (rotacionados com a câmera orbital)
   * e toda a grama/flores/pinheiros com base projetada `screenY <= splitScreenY`
   * sempre em pé na tela (perspectiva 2.5D!).
   */
  public renderBackLayer(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    camera: Camera2D,
    world: WorldMap,
    splitScreenY: number,
  ): void {
    const { visuals } = this.settings.getSnapshot();
    const rotated = camera.yaw !== 0;
    const z = camera.zoom;
    const invZ = 1 / z;

    // 1. Área externa além do recorte dos 27 chunks (verde floresta profundo)
    ctx.fillStyle = '#4c6d48';
    ctx.fillRect(0, 0, width, height);

    const cullPad = 75;
    const halfW = (rotated ? Math.hypot(width, height) * 0.5 : width * 0.5) * invZ;
    const halfH = rotated ? halfW : height * 0.5 * invZ;
    const minVisX = camera.position.x - halfW - cullPad;
    const maxVisX = camera.position.x + halfW + cullPad;
    const minVisY = camera.position.y - halfH - cullPad;
    const maxFullVisY = camera.position.y + halfH + cullPad;

    // 2. Superfície dos chunks + lagos (no plano do chão com zoom fixo 150% e rotação orbital)
    ctx.save();
    ctx.translate(width * 0.5, height * 0.5);
    ctx.scale(z, z);
    if (rotated) {
      ctx.rotate(-camera.yaw);
    }
    ctx.translate(-camera.position.x, -camera.position.y);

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
    if (!rotated) {
      // Caminho rápido 0°: desenha direto em world-space já escalado por `z`!
      const splitWorldY = (splitScreenY - height * 0.5) * invZ + camera.position.y;
      const maxVisY = Math.min(maxFullVisY, splitWorldY);
      if (minVisY <= maxVisY) {
        ctx.lineCap = 'round';
        world.forEachGrassInRect(minVisX, minVisY, maxVisX, maxVisY, (blade) => {
          if (blade.y <= splitWorldY) {
            this.drawGrassBladeAt(
              ctx,
              blade,
              blade.x,
              blade.y,
              visuals.grassMotion ? blade.bendX : 0,
              visuals.grassMotion ? blade.bendY : 0,
            );
          }
        });

        world.forEachFlowerInRect(minVisX, minVisY, maxVisX, maxVisY, (flower) => {
          if (flower.y <= splitWorldY) {
            this.drawFlowerAt(
              ctx,
              flower,
              flower.x,
              flower.y,
              visuals.grassMotion ? flower.bendX : 0,
              visuals.grassMotion ? flower.bendY : 0,
            );
          }
        });

        world.forEachPineInRect(minVisX - 55, minVisY - 110, maxVisX + 55, maxVisY + 30, (tree) => {
          if (tree.y <= splitWorldY) {
            this.drawPineTreeAt(ctx, tree, tree.x, tree.y, visuals.grassMotion);
          }
        });
      }
      ctx.restore();
      return;
    }

    ctx.restore();

    // Caminho 2.5D rotacionado: projeta cada base no plano da tela e desenha EM PÉ (billboard) com zoom!
    const c = camera.getCosYaw();
    const s = camera.getSinYaw();
    const p = this.projScratch;
    ctx.save();
    ctx.lineCap = 'round';

    world.forEachGrassInRect(minVisX, minVisY, maxVisX, maxFullVisY, (blade) => {
      camera.worldToScreenInto(blade.x, blade.y, width, height, p);
      if (p.y <= splitScreenY && p.x >= -40 && p.x <= width + 40 && p.y >= -40) {
        const bx = visuals.grassMotion ? blade.bendX * c + blade.bendY * s : 0;
        const by = visuals.grassMotion ? -blade.bendX * s + blade.bendY * c : 0;
        this.drawGrassBladeAt(ctx, blade, p.x, p.y, bx * z, by * z, z);
      }
    });

    world.forEachFlowerInRect(minVisX, minVisY, maxVisX, maxFullVisY, (flower) => {
      camera.worldToScreenInto(flower.x, flower.y, width, height, p);
      if (p.y <= splitScreenY && p.x >= -50 && p.x <= width + 50 && p.y >= -50) {
        const bx = visuals.grassMotion ? flower.bendX * c + flower.bendY * s : 0;
        const by = visuals.grassMotion ? -flower.bendX * s + flower.bendY * c : 0;
        this.drawFlowerAt(ctx, flower, p.x, p.y, bx * z, by * z, z);
      }
    });

    world.forEachPineInRect(minVisX - 65, minVisY - 65, maxVisX + 65, maxFullVisY + 65, (tree) => {
      camera.worldToScreenInto(tree.x, tree.y, width, height, p);
      if (p.y <= splitScreenY && p.x >= -120 && p.x <= width + 120 && p.y >= -180) {
        this.drawPineTreeAt(ctx, tree, p.x, p.y, visuals.grassMotion, z);
      }
    });

    ctx.restore();
  }

  /**
   * Camada 2 (À FRENTE DO BONECO):
   * Desenha a grama, flores e pinheiros com base projetada `screenY > splitScreenY`
   * (para os pés e corpos entrarem de verdade na vegetação e atrás das copas!)
   * + rajadas de vento reais.
   */
  public renderForegroundLayer(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    camera: Camera2D,
    world: WorldMap,
    windField: WindField,
    splitScreenY: number,
  ): void {
    const { visuals } = this.settings.getSnapshot();
    const rotated = camera.yaw !== 0;
    const z = camera.zoom;
    const invZ = 1 / z;

    const cullPad = 75;
    const halfW = (rotated ? Math.hypot(width, height) * 0.5 : width * 0.5) * invZ;
    const halfH = rotated ? halfW : height * 0.5 * invZ;
    const minVisX = camera.position.x - halfW - cullPad;
    const maxVisX = camera.position.x + halfW + cullPad;
    const minFullVisY = camera.position.y - halfH - cullPad;
    const maxFullVisY = camera.position.y + halfH + cullPad;

    // 1. Gramas, flores e pinheiros à frente da linha dos pés
    if (!rotated) {
      const splitWorldY = (splitScreenY - height * 0.5) * invZ + camera.position.y;
      const minVisY = Math.max(minFullVisY, splitWorldY);
      ctx.save();
      ctx.translate(width * 0.5, height * 0.5);
      ctx.scale(z, z);
      ctx.translate(-camera.position.x, -camera.position.y);

      if (minVisY <= maxFullVisY) {
        ctx.lineCap = 'round';
        world.forEachGrassInRect(minVisX, minVisY, maxVisX, maxFullVisY, (blade) => {
          if (blade.y > splitWorldY) {
            this.drawGrassBladeAt(
              ctx,
              blade,
              blade.x,
              blade.y,
              visuals.grassMotion ? blade.bendX : 0,
              visuals.grassMotion ? blade.bendY : 0,
            );
          }
        });

        world.forEachFlowerInRect(minVisX, minVisY, maxVisX, maxFullVisY, (flower) => {
          if (flower.y > splitWorldY) {
            this.drawFlowerAt(
              ctx,
              flower,
              flower.x,
              flower.y,
              visuals.grassMotion ? flower.bendX : 0,
              visuals.grassMotion ? flower.bendY : 0,
            );
          }
        });

        world.forEachPineInRect(minVisX - 55, minVisY - 40, maxVisX + 55, maxFullVisY + 120, (tree) => {
          if (tree.y > splitWorldY) {
            this.drawPineTreeAt(ctx, tree, tree.x, tree.y, visuals.grassMotion);
          }
        });
      }

      if (visuals.windVisuals) {
        const gusts = windField.getActiveGusts();
        for (let i = 0; i < gusts.length; i++) {
          this.drawWindGustVisuals(ctx, gusts[i], minVisX, maxVisX, minFullVisY, maxFullVisY);
        }
      }

      ctx.restore();
      return;
    }

    // Caminho 2.5D rotacionado (billboard em pé com zoom!)
    const c = camera.getCosYaw();
    const s = camera.getSinYaw();
    const p = this.projScratch;
    ctx.save();
    ctx.lineCap = 'round';

    world.forEachGrassInRect(minVisX, minFullVisY, maxVisX, maxFullVisY, (blade) => {
      camera.worldToScreenInto(blade.x, blade.y, width, height, p);
      if (p.y > splitScreenY && p.x >= -40 && p.x <= width + 40 && p.y <= height + 48) {
        const bx = visuals.grassMotion ? blade.bendX * c + blade.bendY * s : 0;
        const by = visuals.grassMotion ? -blade.bendX * s + blade.bendY * c : 0;
        this.drawGrassBladeAt(ctx, blade, p.x, p.y, bx * z, by * z, z);
      }
    });

    world.forEachFlowerInRect(minVisX, minFullVisY, maxVisX, maxFullVisY, (flower) => {
      camera.worldToScreenInto(flower.x, flower.y, width, height, p);
      if (p.y > splitScreenY && p.x >= -50 && p.x <= width + 50 && p.y <= height + 56) {
        const bx = visuals.grassMotion ? flower.bendX * c + flower.bendY * s : 0;
        const by = visuals.grassMotion ? -flower.bendX * s + flower.bendY * c : 0;
        this.drawFlowerAt(ctx, flower, p.x, p.y, bx * z, by * z, z);
      }
    });

    world.forEachPineInRect(minVisX - 65, minFullVisY - 65, maxVisX + 65, maxFullVisY + 65, (tree) => {
      camera.worldToScreenInto(tree.x, tree.y, width, height, p);
      if (p.y > splitScreenY && p.x >= -120 && p.x <= width + 120 && p.y <= height + 180) {
        this.drawPineTreeAt(ctx, tree, p.x, p.y, visuals.grassMotion, z);
      }
    });

    ctx.restore();

    // 2. Fitas visuais das rajadas de vento reais no plano rotacionado + zoom
    if (visuals.windVisuals) {
      ctx.save();
      ctx.translate(width * 0.5, height * 0.5);
      ctx.scale(z, z);
      ctx.rotate(-camera.yaw);
      ctx.translate(-camera.position.x, -camera.position.y);
      const gusts = windField.getActiveGusts();
      for (let i = 0; i < gusts.length; i++) {
        this.drawWindGustVisuals(ctx, gusts[i], minVisX, maxVisX, minFullVisY, maxFullVisY);
      }
      ctx.restore();
    }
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
    const p = this.projScratch;
    const z = camera.zoom;

    for (const drop of droppedItems) {
      camera.worldToScreenInto(drop.position.x, drop.position.y, width, height, p);
      const x = p.x;
      const y = p.y;
      if (x < -90 || x > width + 90 || y < -90 || y > height + 90) continue;

      const bob = drop.z <= 0.1 ? Math.sin(this.elapsedTime * 3.2 + drop.age) * 1.5 : 0;
      const drawY = y - (drop.z + 6 - bob) * z;

      // Sombra no chão (encolhe enquanto quica no ar)
      const shadowScale = clamp(1 - drop.z / 70, 0.45, 1) * z;
      ctx.fillStyle = `rgba(20, 32, 18, ${(0.28 * clamp(1 - drop.z / 70, 0.45, 1)).toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(x, y + 2 * z, 11 * shadowScale, 4 * shadowScale, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.translate(x, drawY);
      ctx.scale(z, z);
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
          // Flor Verde Remasterizada dropada no chão (fiel à flor verde.jpeg!)
          this.drawRemasteredGreenFlowerGlyph(ctx, 0, 5, 0.72);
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
        ctx.font = '600 13px ToysShieldHand, Segoe UI, system-ui, sans-serif';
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
    const scr = camera.worldToScreenInto(worldX, worldY, width, height, this.projScratch);
    const sx = scr.x;
    const sy = scr.y;
    // Perspectiva 2.5D suave (elipse levemente achatada no chão, igual à Imagem 2!)
    const ySquash = 0.72;

    ctx.save();
    ctx.translate(sx, sy);
    ctx.scale(camera.zoom, camera.zoom);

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
    const scr = this.projScratch;
    const camYaw = camera.yaw;
    const z = camera.zoom;

    for (let i = 0; i < projectiles.length; i++) {
      const p = projectiles[i];
      if (!p.active) continue;

      camera.worldToScreenInto(p.x, p.y, width, height, scr);
      const sx = scr.x;
      const sy = scr.y;
      if (sx < -80 || sx > width + 80 || sy < -80 || sy > height + 80) continue;

      const fade = p.stuck ? clamp((p.maxAge - p.age) / 1.0, 0, 1) : 1;
      const drawY = sy - p.z * 0.65 * z;

      // Sombra no solo
      ctx.fillStyle = `rgba(22, 34, 20, ${(0.24 * fade).toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(sx, sy + 2 * z, (p.kind === 'ARROW' ? 7 : 10) * z, 3.5 * z, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(sx, drawY);
      ctx.scale(z, z);
      ctx.rotate(p.angle - camYaw);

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

  private drawGrassBladeAt(
    ctx: CanvasRenderingContext2D,
    blade: WorldGrassBlade,
    x: number,
    y: number,
    bx: number,
    by: number,
    zoom = 1,
  ): void {
    const bendMag = Math.hypot(bx, by);

    // Quanto mais amassada pela passagem/vento, mais a haste encurta verticalmente (perspectiva 2.5D!)
    const effectiveHeight = Math.max(4.0 * zoom, blade.height * zoom - bendMag * 0.34);
    const curveZ = blade.curve * zoom;
    const tipX = x + curveZ + bx;
    const tipY = y - effectiveHeight + by * 0.36;
    const ctrlX = x + (curveZ + bx) * 0.44;
    const ctrlY = y - effectiveHeight * 0.58 + by * 0.16;

    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);

    if (blade.bright) {
      ctx.strokeStyle = 'rgba(136, 206, 98, 0.84)';
      ctx.lineWidth = 2.1 * zoom;
    } else {
      ctx.strokeStyle = 'rgba(54, 88, 50, 0.66)';
      ctx.lineWidth = 1.6 * zoom;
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
  private drawPineTreeAt(
    ctx: CanvasRenderingContext2D,
    tree: WorldPineTree,
    x: number,
    y: number,
    motionEnabled: boolean,
    zoom = 1,
  ): void {
    const s = tree.scale * zoom;
    const sway = motionEnabled
      ? Math.sin(this.elapsedTime * 1.6 + tree.swayPhase) * 2.6 * s
      : 0;

    ctx.save();
    ctx.translate(x, y);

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

  private drawFlowerAt(
    ctx: CanvasRenderingContext2D,
    flower: WorldFlower,
    x: number,
    y: number,
    bx: number,
    by: number,
    zoom = 1,
  ): void {
    const bendMag = Math.hypot(bx, by);

    // Se já foi cortada pela espada, mostra apenas o talinho cortado rente ao chão!
    if (flower.cut) {
      ctx.strokeStyle = '#386832';
      ctx.lineWidth = (flower.isBush ? 2.4 : 1.7) * zoom;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(
        x + (flower.isBush ? 2 : 1) * zoom,
        y - (flower.isBush ? 5 : 4.5) * zoom,
      );
      ctx.stroke();
      return;
    }

    const effStem = Math.max(5.5 * zoom, flower.stemHeight * zoom - bendMag * 0.25);
    const headX = x + bx;
    const headY = y - effStem + by * 0.3;

    if (flower.isBush) {
      // Flor Verde Remasterizada no campo (fiel à flor verde.jpeg: 4 folhas pontiagudas + 3 florzinhas creme!)
      const scale = (flower.petalRadius / 10.5) * zoom;
      ctx.save();
      ctx.translate(x + bx * 0.35, y + by * 0.12);
      ctx.rotate(clamp(bx / (26 * zoom), -0.35, 0.35));
      this.drawRemasteredGreenFlowerGlyph(ctx, 0, 0, scale);
      ctx.restore();
      return;
    }

    // Caule curvado da flor colorida (Vermelha, Azul ou Laranja)
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(
      x + bx * 0.35,
      y - effStem * 0.5,
      headX,
      headY,
    );
    ctx.strokeStyle = '#386832';
    ctx.lineWidth = 1.75 * zoom;
    ctx.stroke();

    // Pétalas na cor da poção correspondente!
    const pal = POTION_HEX[flower.color];
    ctx.fillStyle = pal.fill;
    const r = flower.petalRadius * zoom;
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
   * Desenha a Flor Verde Remasterizada fiel à arte `docs/referencias/Ambiente/flor verde.jpeg`:
   * touceira de 4 folhas largas pontiagudas verde-esmeralda com contorno escuro +
   * 3 hastes finas com florzinhas creme/amarelo-claro e miolo dourado.
   * Ancorada na base `(ox, oy)` (no chão).
   */
  private drawRemasteredGreenFlowerGlyph(
    ctx: CanvasRenderingContext2D,
    ox: number,
    oy: number,
    s: number,
  ): void {
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(s, s);

    // 1. 3 hastes finas + florzinhas creme saindo entre as folhas
    ctx.strokeStyle = '#153d19';
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-4, -9);
    ctx.quadraticCurveTo(-7, -15, -9.5, -17.5);
    ctx.moveTo(-0.5, -14);
    ctx.quadraticCurveTo(-1.5, -21, -0.5, -24.5);
    ctx.moveTo(5.5, -9);
    ctx.quadraticCurveTo(8, -14.5, 11.5, -16.5);
    ctx.stroke();

    // Pétalas creme das 3 florzinhas + miolo dourado
    const blooms: Array<[number, number, number]> = [
      [-9.8, -18, 2.7],
      [-0.5, -25.2, 3.0],
      [11.8, -16.8, 3.3],
    ];
    for (let b = 0; b < blooms.length; b++) {
      const [bx, by, br] = blooms[b];
      ctx.fillStyle = '#faf2be';
      ctx.strokeStyle = '#153d19';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(bx - br * 0.45, by - br * 0.25, br * 0.72, 0, Math.PI * 2);
      ctx.arc(bx + br * 0.45, by - br * 0.2, br * 0.72, 0, Math.PI * 2);
      ctx.arc(bx, by + br * 0.28, br * 0.72, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#e8c338';
      ctx.beginPath();
      ctx.arc(bx, by - br * 0.05, br * 0.36, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. 4 folhas largas pontiagudas verde-esmeralda (esquerda, centro-esq, centro-dir alta, direita)
    ctx.lineJoin = 'round';
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#143b18';

    // Folha 1 (esquerda aberta)
    ctx.fillStyle = '#25ac43';
    ctx.beginPath();
    ctx.moveTo(-6, 0);
    ctx.quadraticCurveTo(-9, -8, -15.5, -14);
    ctx.quadraticCurveTo(-7, -15, -2.5, -8.5);
    ctx.lineTo(-1.5, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Folha 2 (centro-esquerda erguida)
    ctx.fillStyle = '#2cc24d';
    ctx.beginPath();
    ctx.moveTo(-2.5, 1);
    ctx.quadraticCurveTo(-5, -11, -8.5, -21);
    ctx.quadraticCurveTo(-0.5, -19, 2.2, -9.5);
    ctx.lineTo(1, 1);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Folha 3 (centro-direita mais alta e curvada)
    ctx.fillStyle = '#2cc24d';
    ctx.beginPath();
    ctx.moveTo(0.5, 1);
    ctx.quadraticCurveTo(-0.5, -14, 0, -18.5);
    ctx.quadraticCurveTo(4, -24, 10.5, -23.5);
    ctx.quadraticCurveTo(6.5, -13, 6, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Folha 4 (direita menor)
    ctx.fillStyle = '#25ac43';
    ctx.beginPath();
    ctx.moveTo(4.5, 0);
    ctx.quadraticCurveTo(5.5, -7, 6.2, -10.5);
    ctx.quadraticCurveTo(10.5, -13, 15.5, -12.5);
    ctx.quadraticCurveTo(10.5, -5.5, 10.2, 1.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Nervuras sutis internas
    ctx.strokeStyle = '#1b7c30';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(-10.5, -11.5);
    ctx.quadraticCurveTo(-6.5, -9, -4.5, -4);
    ctx.moveTo(-4, -15.5);
    ctx.quadraticCurveTo(-1.8, -10.5, -1.5, -4);
    ctx.moveTo(5.2, -18.5);
    ctx.quadraticCurveTo(3.8, -12, 3.8, -4.5);
    ctx.stroke();

    ctx.restore();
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
