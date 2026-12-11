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
import { POTION_HEX } from '../../core/entities/Item.ts';
import { clamp } from '../../core/math/MathUtils.ts';
import { Vector2 } from '../../core/math/Vector2.ts';
import type { GameSettings } from '../../core/settings/GameSettings.ts';
import type { DroppedItem } from '../../core/world/DroppedItem.ts';
import type { WoodLogEntity } from '../../core/world/TreeInteractionSystem.ts';
import type { WindField, WindGust } from '../../core/world/WindField.ts';
import type {
  WorldCabin,
  WorldFlower,
  WorldGrassBlade,
  WorldMap,
  WorldPineTree,
} from '../../core/world/WorldMap.ts';
import type { Camera2D } from './Camera2D.ts';
import {
  drawDroppedGameItemSprite,
  drawRemasteredGreenFlowerGlyph,
  drawWorldArrowSprite,
  drawWorldPotionOrbSprite,
  drawWorldSwordSprite,
} from './ItemSpriteDrawer.ts';

interface WaterWakeRipple {
  active: boolean;
  worldX: number;
  worldY: number;
  dirX: number;
  dirY: number;
  age: number;
  life: number;
}

const WATER_WAKE_POOL_SIZE = 24;

export class WorldRenderer {
  private readonly settings: GameSettings;
  private elapsedTime = 0;
  /** Vetor reutilizado para projeção 2.5D de vegetação/itens/projéteis (zero alocação!) */
  private readonly projScratch = new Vector2(0, 0);
  /** Pack 7/13 — Pool de pequenas linhas brancas de ondas seguindo o caminho do personagem na água! */
  private readonly waterWakes: WaterWakeRipple[] = [];
  private waterWakeCursor = 0;

  constructor(settings: GameSettings) {
    this.settings = settings;
    for (let i = 0; i < WATER_WAKE_POOL_SIZE; i++) {
      this.waterWakes.push({
        active: false,
        worldX: 0,
        worldY: 0,
        dirX: 1,
        dirY: 0,
        age: 0,
        life: 0.9,
      });
    }
  }

  public update(dt: number): void {
    this.elapsedTime += dt;
    for (let i = 0; i < WATER_WAKE_POOL_SIZE; i++) {
      const w = this.waterWakes[i];
      if (!w.active) continue;
      w.age += dt;
      if (w.age >= w.life) {
        w.active = false;
      }
    }
  }

  /** Emite uma pequena linha branca de onda na superfície do lago seguindo o sentido do caminho! */
  public emitWaterWake(worldX: number, worldY: number, dirX: number, dirY: number): void {
    const slot = this.waterWakes[this.waterWakeCursor];
    this.waterWakeCursor = (this.waterWakeCursor + 1) % WATER_WAKE_POOL_SIZE;
    slot.active = true;
    slot.worldX = worldX;
    slot.worldY = worldY;
    slot.dirX = dirX;
    slot.dirY = dirY;
    slot.age = 0;
    slot.life = 0.85 + Math.random() * 0.35;
  }

  /** Desenha todas as pequenas linhas brancas de ondas no lago seguindo o caminho do personagem */
  public renderWaterWakes(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    camera: Camera2D,
  ): void {
    const z = camera.zoom;
    const p = this.projScratch;
    const camYaw = camera.yaw;

    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 0; i < WATER_WAKE_POOL_SIZE; i++) {
      const w = this.waterWakes[i];
      if (!w.active) continue;

      camera.worldToScreenInto(w.worldX, w.worldY, width, height, p);
      if (p.x < -50 || p.x > width + 50 || p.y < -50 || p.y > height + 50) continue;

      const t = w.age / w.life;
      const alpha = (1 - t) * 0.72;
      const spread = (8 + t * 18) * z;
      const trailLen = (7 + t * 11) * z;
      const moveAng = Math.atan2(w.dirY, w.dirX) - camYaw;

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(moveAng);
      ctx.strokeStyle = `rgba(240, 252, 255, ${alpha.toFixed(2)})`;
      ctx.lineWidth = Math.max(1.0, (2.1 - t * 1.1) * z);

      // Duas pequenas linhas brancas em V abrindo atrás do sentido do caminho!
      ctx.beginPath();
      ctx.moveTo(2 * z, -spread * 0.42);
      ctx.quadraticCurveTo(-trailLen * 0.5, -spread * 0.78, -trailLen, -spread);
      ctx.moveTo(2 * z, spread * 0.42);
      ctx.quadraticCurveTo(-trailLen * 0.5, spread * 0.78, -trailLen, spread);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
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
      drawDroppedGameItemSprite(ctx, drop.item);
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
        drawWorldArrowSprite(ctx);
      } else if (p.kind === 'POTION') {
        drawWorldPotionOrbSprite(ctx, p.potionColor, p.potionPalette);
      } else if (p.kind === 'SWORD') {
        drawWorldSwordSprite(ctx, '#cbd2da');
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
   * Pack 10/15 — Renderiza as Cabanas 2.5D de NPCs em 360° (acompanhando a câmera orbital!),
   * respeitando o recorte de profundidade Y (`drawFront`) e acendendo as janelas à noite!
   */
  public renderCabinsLayer(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    camera: Camera2D,
    world: WorldMap,
    splitScreenY: number,
    drawFront: boolean,
    nightFactor: number,
  ): void {
    const p = this.projScratch;
    for (let i = 0; i < world.cabins.length; i++) {
      const cabin = world.cabins[i];
      camera.worldToScreenInto(cabin.x, cabin.y, width, height, p);
      if (p.x < -280 || p.x > width + 280 || p.y < -280 || p.y > height + 280) continue;

      const isFront = p.y > splitScreenY;
      if (isFront !== drawFront) continue;

      this.drawCabin25D(ctx, width, height, camera, cabin, nightFactor);
    }
  }

  private drawCabin25D(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    camera: Camera2D,
    c: WorldCabin,
    nightFactor: number,
  ): void {
    const z = camera.zoom;
    const p = this.projScratch;

    // Projeta os 4 cantos da base (NW, NE, SE, SW) com a rotação orbital da câmera!
    const corners: Array<[number, number]> = [
      [c.x - c.halfW, c.y - c.halfD],
      [c.x + c.halfW, c.y - c.halfD],
      [c.x + c.halfW, c.y + c.halfD],
      [c.x - c.halfW, c.y + c.halfD],
    ];
    const bx: number[] = [0, 0, 0, 0];
    const by: number[] = [0, 0, 0, 0];
    const tx: number[] = [0, 0, 0, 0];
    const ty: number[] = [0, 0, 0, 0];
    const wallPx = c.wallH * z;

    for (let i = 0; i < 4; i++) {
      camera.worldToScreenInto(corners[i][0], corners[i][1], width, height, p);
      bx[i] = p.x;
      by[i] = p.y;
      tx[i] = p.x;
      ty[i] = p.y - wallPx;
    }

    camera.worldToScreenInto(c.x, c.y, width, height, p);
    const apexX = p.x;
    const apexY = p.y - (c.wallH + c.roofH) * z;

    ctx.save();

    // 1. Sombra suave sob a cabana
    ctx.fillStyle = 'rgba(20, 32, 18, 0.28)';
    ctx.beginPath();
    ctx.moveTo(bx[0] + 10 * z, by[0] + 6 * z);
    ctx.lineTo(bx[1] + 10 * z, by[1] + 6 * z);
    ctx.lineTo(bx[2] + 10 * z, by[2] + 6 * z);
    ctx.lineTo(bx[3] + 10 * z, by[3] + 6 * z);
    ctx.closePath();
    ctx.fill();

    // 2. As 4 paredes ordenadas por profundidade (trás -> frente) para girar em 360° perfeito!
    // Face 0: Norte (0->1), Face 1: Leste (1->2), Face 2: Sul/Porta (2->3), Face 3: Oeste (3->0)
    const wallShades = ['#8b623f', '#7d5636', '#9a6e47', '#754f31'];
    const faces = [
      { idx: 0, a: 0, b: 1, avgY: (by[0] + by[1]) * 0.5 },
      { idx: 1, a: 1, b: 2, avgY: (by[1] + by[2]) * 0.5 },
      { idx: 2, a: 2, b: 3, avgY: (by[2] + by[3]) * 0.5 },
      { idx: 3, a: 3, b: 0, avgY: (by[3] + by[0]) * 0.5 },
    ];
    faces.sort((u, v) => u.avgY - v.avgY);

    const windowLit = nightFactor > 0.22;
    const windowFill = windowLit
      ? `rgba(255, 206, 108, ${(0.55 + nightFactor * 0.4).toFixed(2)})`
      : '#3b4a56';

    for (let f = 0; f < 4; f++) {
      const face = faces[f];
      const a = face.a;
      const b = face.b;

      // Parede de tábuas de madeira
      ctx.fillStyle = wallShades[face.idx];
      ctx.strokeStyle = '#2d1c10';
      ctx.lineWidth = 2.0;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(bx[a], by[a]);
      ctx.lineTo(bx[b], by[b]);
      ctx.lineTo(tx[b], ty[b]);
      ctx.lineTo(tx[a], ty[a]);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Tábuas horizontais discretas
      ctx.strokeStyle = 'rgba(45, 28, 16, 0.35)';
      ctx.lineWidth = 1.1;
      for (let plank = 1; plank <= 3; plank++) {
        const k = plank / 4;
        ctx.beginPath();
        ctx.moveTo(bx[a], by[a] - wallPx * k);
        ctx.lineTo(bx[b], by[b] - wallPx * k);
        ctx.stroke();
      }

      // Porta na parede Sul (face.idx === 2)
      if (face.idx === 2) {
        const d0 = 0.36;
        const d1 = 0.64;
        const dH = wallPx * 0.68;
        const px0 = bx[a] + (bx[b] - bx[a]) * d0;
        const py0 = by[a] + (by[b] - by[a]) * d0;
        const px1 = bx[a] + (bx[b] - bx[a]) * d1;
        const py1 = by[a] + (by[b] - by[a]) * d1;
        ctx.fillStyle = '#4e311c';
        ctx.strokeStyle = '#23140a';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(px0, py0);
        ctx.lineTo(px1, py1);
        ctx.lineTo(px1, py1 - dH);
        ctx.lineTo(px0, py0 - dH);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Maçaneta dourada
        ctx.fillStyle = '#e0b858';
        ctx.beginPath();
        ctx.arc(
          px0 + (px1 - px0) * 0.78,
          py0 + (py1 - py0) * 0.78 - dH * 0.45,
          2.2 * z,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      } else if (face.idx === 1 || face.idx === 3) {
        // Janelinhas laterais (acendem quentinhas à noite!)
        const w0 = 0.36;
        const w1 = 0.64;
        const wyBot = wallPx * 0.34;
        const wyTop = wallPx * 0.68;
        const wx0 = bx[a] + (bx[b] - bx[a]) * w0;
        const wy0 = by[a] + (by[b] - by[a]) * w0;
        const wx1 = bx[a] + (bx[b] - bx[a]) * w1;
        const wy1 = by[a] + (by[b] - by[a]) * w1;

        ctx.fillStyle = windowFill;
        ctx.strokeStyle = '#2a1a0e';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(wx0, wy0 - wyBot);
        ctx.lineTo(wx1, wy1 - wyBot);
        ctx.lineTo(wx1, wy1 - wyTop);
        ctx.lineTo(wx0, wy0 - wyTop);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    // 3. Telhado em 4 águas (piramidal artesanal de madeira/telha escura)
    const roofShades = ['#5c3822', '#6b4228', '#784b2e', '#52321e'];
    for (let f = 0; f < 4; f++) {
      const face = faces[f];
      const a = face.a;
      const b = face.b;
      // Beiral sutil projetando para fora
      const exA = tx[a] + (tx[a] - apexX) * 0.14;
      const eyA = ty[a] + (ty[a] - apexY) * 0.1;
      const exB = tx[b] + (tx[b] - apexX) * 0.14;
      const eyB = ty[b] + (ty[b] - apexY) * 0.1;

      ctx.fillStyle = roofShades[face.idx];
      ctx.strokeStyle = '#26160c';
      ctx.lineWidth = 2.0;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(exA, eyA);
      ctx.lineTo(exB, eyB);
      ctx.lineTo(apexX, apexY);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Pack 8/13 (Refinado) — Renderiza troncos inteiros (WHOLE) e fatias cortadas (SLICE)
   * com projeção 2.5D contínua das 8 perspectivas (escorço real, casca cilíndrica e anéis
   * de madeira aparecendo na face cortada conforme o ângulo relativo à câmera!).
   */
  public renderWoodLogs(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    camera: Camera2D,
    logs: readonly WoodLogEntity[],
    playerX: number,
    playerY: number,
    bothHandsFree = false,
  ): void {
    if (logs.length === 0) return;

    const z = camera.zoom;
    const p = this.projScratch;
    const camYaw = camera.yaw;

    ctx.save();
    for (let i = 0; i < logs.length; i++) {
      const log = logs[i];
      camera.worldToScreenInto(log.x, log.y, width, height, p);
      if (p.x < -120 || p.x > width + 120 || p.y < -120 || p.y > height + 120) continue;

      const shakeX =
        log.hitShakeTimer > 0 ? Math.sin(log.hitShakeTimer * 55) * 3.5 * z : 0;
      const halfL = log.length * 0.5;
      const r = log.radius;

      // Projeção 2.5D verdadeira para todas as 8 perspectivas (escorço em profundidade!)
      const relAng = log.angle - camYaw;
      const dx = Math.cos(relAng);
      const dy = Math.sin(relAng);
      const depthSquash = 0.56;
      const pvx = dx * halfL;
      const pvy = dy * halfL * depthSquash;
      const projLen = Math.hypot(pvx, pvy);
      const screenAng = projLen > 0.5 ? Math.atan2(pvy, pvx) : 0;
      // Quanto a face frontal do corte está virada para a câmera (0 = perfil lateral, 1 = de frente!)
      const endFaceFactor = Math.abs(dy);
      const capRx = r * (0.34 + 0.64 * endFaceFactor);
      const capRy = r;
      // Define qual extremidade fica mais próxima da câmera (positiva em Y na tela)
      const frontSign = dy >= 0 ? 1 : -1;

      ctx.save();
      ctx.translate(p.x + shakeX, p.y);
      ctx.scale(z, z);

      // 1. Sombra 2.5D acompanhando a perspectiva exata do tronco
      ctx.save();
      ctx.rotate(screenAng);
      ctx.fillStyle = 'rgba(20, 32, 18, 0.28)';
      ctx.beginPath();
      ctx.ellipse(0, r * 0.6, projLen + capRx * 0.85 + 2, r * 0.82, 0, 0, Math.PI * 2);
      ctx.fill();

      // 2. Corpo cilíndrico da casca (encolhe naturalmente quando visto de frente/trás!)
      const liftY = log.draggedByPlayer ? -3.5 : 0;
      ctx.translate(0, liftY);

      // Extremidade traseira arredondada
      ctx.fillStyle = '#5a381f';
      ctx.strokeStyle = '#26170b';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(-frontSign * projLen, 0, capRx, capRy, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Casca lateral ligando a ponta traseira à dianteira
      if (projLen > 1.5) {
        ctx.fillStyle = '#6f4729';
        ctx.beginPath();
        ctx.rect(-projLen, -capRy, projLen * 2, capRy * 2);
        ctx.fill();

        // Contornos superior e inferior da casca
        ctx.strokeStyle = '#26170b';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(-projLen, -capRy);
        ctx.lineTo(projLen, -capRy);
        ctx.moveTo(-projLen, capRy);
        ctx.lineTo(projLen, capRy);
        ctx.stroke();

        // Veios da casca proporcionais ao comprimento projetado
        ctx.strokeStyle = '#472c18';
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.moveTo(-projLen * 0.72, -capRy * 0.36);
        ctx.lineTo(projLen * 0.72, -capRy * 0.28);
        ctx.moveTo(-projLen * 0.65, capRy * 0.34);
        ctx.lineTo(projLen * 0.68, capRy * 0.24);
        ctx.stroke();

        // Entalhe triangular central crescendo conforme o jogador corta o tronco em 2 fatias (0..10 golpes!)
        if (log.kind === 'WHOLE' && log.hp < log.maxHp) {
          const splitNotchK = clamp(1 - log.hp / Math.max(1, log.maxHp), 0, 1);
          const notchDepth = capRy * 1.45 * splitNotchK;
          const notchHalfW = Math.min(projLen * 0.35, 6.5);
          ctx.fillStyle = '#dbb88c';
          ctx.strokeStyle = '#28180e';
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(-notchHalfW, -capRy);
          ctx.lineTo(notchHalfW, -capRy);
          ctx.lineTo(0, -capRy + notchDepth);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      }

      // 3. Extremidade dianteira cortada (clara com anéis de crescimento bem visíveis nas 8 perspectivas!)
      const fx = frontSign * projLen;
      ctx.fillStyle = '#dfb986';
      ctx.strokeStyle = '#331f10';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(fx, 0, capRx, capRy, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Anel interno da madeira
      ctx.strokeStyle = 'rgba(116, 74, 38, 0.55)';
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.ellipse(fx, 0, capRx * 0.56, capRy * 0.56, 0, 0, Math.PI * 2);
      ctx.stroke();

      ctx.restore();
      ctx.restore();

      // Dica discreta quando o jogador está perto (sem poluir enquanto já está segurando!)
      const dist = Math.hypot(log.x - playerX, log.y - playerY);
      if (!log.draggedByPlayer && dist < 74) {
        const label = bothHandsFree
          ? 'Segure LMB+RMB: Agarrar e girar'
          : log.kind === 'WHOLE'
            ? 'Mãos livres: Agarrar · Machado: 2 Fatias'
            : 'Mãos livres + LMB+RMB: Agarrar';
        ctx.font = '600 12px ToysShieldHand, Segoe UI, system-ui, sans-serif';
        const tw = ctx.measureText(label).width;
        const bw = tw + 14;
        const bx = p.x - bw * 0.5;
        const by = p.y - (r + 22) * z;
        ctx.fillStyle = 'rgba(239, 229, 207, 0.92)';
        ctx.strokeStyle = '#4d4740';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.roundRect(bx, by, bw, 19, 6);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#1d1a16';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, p.x, by + 9.5);
      }
    }
    ctx.restore();
  }

  /**
   * Desenha um pinheiro artesanal em camadas (em pé tremendo ao golpe, caindo com
   * animação gravitacional, tombado com folhas cortáveis ou apenas o toco cortado!).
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
    const shakeX =
      tree.hitShakeTimer > 0
        ? Math.sin(tree.hitShakeTimer * 62) * 3.8 * s
        : 0;

    ctx.save();
    ctx.translate(x, y);

    // 1. Toco/cepo na raiz (sempre desenhado quando a árvore está caindo, caída ou já cortada!)
    if (tree.state !== 'STANDING') {
      ctx.fillStyle = 'rgba(22, 36, 20, 0.24)';
      ctx.beginPath();
      ctx.ellipse(2 * s, 2 * s, 13 * s, 5.5 * s, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#533925';
      ctx.strokeStyle = '#2c1c10';
      ctx.lineWidth = 1.4;
      ctx.fillRect(-5.2 * s, -8 * s, 10.4 * s, 10 * s);
      ctx.strokeRect(-5.2 * s, -8 * s, 10.4 * s, 10 * s);

      ctx.fillStyle = '#d9b584';
      ctx.beginPath();
      ctx.ellipse(0, -8 * s, 5.2 * s, 2.3 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (tree.state === 'STUMP_ONLY') {
        ctx.restore();
        return;
      }
    }

    // 2. Rotação da queda (0 em pé -> ±86° tombada no chão!)
    const sway =
      tree.state === 'STANDING' && motionEnabled
        ? Math.sin(this.elapsedTime * 1.6 + tree.swayPhase) * 2.6 * s
        : 0;

    if (tree.state === 'STANDING') {
      // Sombra suave no chão em pé
      ctx.fillStyle = 'rgba(22, 36, 20, 0.28)';
      ctx.beginPath();
      ctx.ellipse(4 * s, 3 * s, 26 * s, 11 * s, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.translate(shakeX, 0);
    } else {
      // Queda lenta gravitacional (curva k^2.35 fiel à animação validada!)
      const fallAngle = tree.fallDir * Math.pow(tree.fallProgress, 2.35) * 1.52;
      ctx.translate(shakeX, -5 * s);
      ctx.rotate(fallAngle);
    }

    // Tronco firme (mais longo quando tombado, revelando a madeira sob as 3 sessões de folhas!)
    ctx.fillStyle = '#533925';
    const trunkH = tree.state === 'STANDING' ? 20 * s : 72 * s;
    const trunkTopY = tree.state === 'STANDING' ? -18 * s : -70 * s;
    ctx.fillRect(-4.8 * s, trunkTopY, 9.6 * s, trunkH);

    // Deformação triangular do entalhe no tronco em pé (0..10 golpes; regenera após 10s parado!)
    if (tree.state === 'STANDING' && tree.hp < tree.maxHp) {
      const notchK = clamp(1 - tree.hp / Math.max(1, tree.maxHp), 0, 1);
      const side = tree.notchDir;
      const edgeX = side * 4.8 * s;
      const tipX = edgeX - side * (8.4 * s * notchK);
      ctx.fillStyle = '#dbb88c';
      ctx.strokeStyle = tree.isRegenerating ? '#38bdf8' : '#28180e';
      ctx.lineWidth = tree.isRegenerating ? 1.8 : 1.3;
      ctx.beginPath();
      ctx.moveTo(edgeX, -13.5 * s);
      ctx.lineTo(tipX, -9.0 * s);
      ctx.lineTo(edgeX, -4.5 * s);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // 3 camadas/sessões independentes de folhagem de pinheiro (cada sessão some após 10 golpes!)
    const t0 = tree.state === 'FALLEN_WITH_LEAVES' ? clamp(tree.tierHp[0] / 10, 0, 1) : 1;
    const t1 = tree.state === 'FALLEN_WITH_LEAVES' ? clamp(tree.tierHp[1] / 10, 0, 1) : 1;
    const t2 = tree.state === 'FALLEN_WITH_LEAVES' ? clamp(tree.tierHp[2] / 10, 0, 1) : 1;

    if (t0 > 0.02) {
      const w0 = 27 * s * (0.32 + 0.68 * t0);
      const top0 = -14 * s - 42 * s * (0.35 + 0.65 * t0);
      ctx.save();
      ctx.globalAlpha = 0.35 + 0.65 * t0;
      ctx.fillStyle = '#385534';
      ctx.beginPath();
      ctx.moveTo(-w0, -14 * s);
      ctx.lineTo(sway * 0.4, top0);
      ctx.lineTo(w0, -14 * s);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    if (t1 > 0.02) {
      const w1 = 22 * s * (0.32 + 0.68 * t1);
      const top1 = -34 * s - 42 * s * (0.35 + 0.65 * t1);
      ctx.save();
      ctx.globalAlpha = 0.35 + 0.65 * t1;
      ctx.fillStyle = '#42633c';
      ctx.beginPath();
      ctx.moveTo(-w1, -34 * s);
      ctx.lineTo(sway * 0.72, top1);
      ctx.lineTo(w1, -34 * s);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    if (t2 > 0.02) {
      const w2 = 16 * s * (0.32 + 0.68 * t2);
      const top2 = -54 * s - 40 * s * (0.35 + 0.65 * t2);
      ctx.save();
      ctx.globalAlpha = 0.35 + 0.65 * t2;
      ctx.fillStyle = '#4d7346';
      ctx.beginPath();
      ctx.moveTo(-w2, -54 * s);
      ctx.lineTo(sway, top2);
      ctx.lineTo(w2, -54 * s);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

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
      // Flor Verde Remasterizada no campo (fiel à flor verde.jpeg — compartilhada via ItemSpriteDrawer!)
      const scale = (flower.petalRadius / 10.5) * zoom;
      ctx.save();
      ctx.translate(x + bx * 0.35, y + by * 0.12);
      ctx.rotate(clamp(bx / (26 * zoom), -0.35, 0.35));
      drawRemasteredGreenFlowerGlyph(ctx, 0, 0, scale);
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
