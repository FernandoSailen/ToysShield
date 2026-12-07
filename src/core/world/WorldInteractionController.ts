/**
 * ============================================================================
 * ARQUIVO: src/core/world/WorldInteractionController.ts
 * CAMADA: core/world (Simulação Pura — Controlador de Interações com o Mundo)
 * RESPONSABILIDADE: Concentrar fora de PlayingScreen.ts todas as interações
 *                   físicas entre o jogador e o cenário vivo:
 *                   - Drop de itens das mãos ativas [Q] e por exaustão (5s);
 *                   - Busca do drop mais próximo e esticada automática da mão
 *                     vazia rumo ao item no chão (Etapa 6.2);
 *                   - Sequência de coleta [F] (esticar -> agarrar -> recolher);
 *                   - Corte de flores coloridas e arbustos verdes densos com a
 *                     espada (Etapa 6.7);
 *                   - Enchimento de garrafa vazia agachado na beira do lago.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/combat/DualHandController.ts,
 *               src/core/entities/Hand.ts,
 *               src/core/entities/Item.ts,
 *               src/core/entities/Player.ts,
 *               src/core/events/GameEventBus.ts,
 *               src/core/inventory/InventorySystem.ts,
 *               src/core/math/MathUtils.ts,
 *               src/core/world/DroppedItem.ts,
 *               src/core/world/DroppedItemPool.ts,
 *               src/core/world/WorldMap.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import type { DualHandController } from '../combat/DualHandController.ts';
import type { HandSide } from '../entities/Hand.ts';
import { createCutFlowerItem } from '../entities/Item.ts';
import { LOCOMOTION_CONSTANTS, type Player } from '../entities/Player.ts';
import type { GameEventBus } from '../events/GameEventBus.ts';
import type { InventorySystem } from '../inventory/InventorySystem.ts';
import { clamp, smoothstep } from '../math/MathUtils.ts';
import type { DroppedItem } from './DroppedItem.ts';
import type { DroppedItemPool } from './DroppedItemPool.ts';
import type { WorldMap } from './WorldMap.ts';

const PICKUP_RADIUS = 72;
const AUTO_REACH_RADIUS = 112;
const PICKUP_GRAB_DURATION = 0.11;
const PICKUP_RETRACT_DURATION = 0.14;

interface ActivePickupReach {
  side: HandSide;
  drop: DroppedItem;
  phase: 'EXTENDING' | 'RETRACTING';
  elapsed: number;
  lastLocalX: number;
  lastLocalY: number;
}

export class WorldInteractionController {
  private readonly world: WorldMap;
  private readonly player: Player;
  private readonly inventory: InventorySystem;
  private readonly dualHands: DualHandController;
  private readonly droppedItemPool: DroppedItemPool;
  private readonly eventBus: GameEventBus;

  private activePickup: ActivePickupReach | null = null;
  private waterFillSfxCooldown = 0;

  /** Scratch para evitar alocações de { x, y } ao calcular posição local de drops */
  private readonly localProtoScratch = { x: 0, y: 0 };

  constructor(
    world: WorldMap,
    player: Player,
    inventory: InventorySystem,
    dualHands: DualHandController,
    droppedItemPool: DroppedItemPool,
    eventBus: GameEventBus,
  ) {
    this.world = world;
    this.player = player;
    this.inventory = inventory;
    this.dualHands = dualHands;
    this.droppedItemPool = droppedItemPool;
    this.eventBus = eventBus;
  }

  public reset(): void {
    this.activePickup = null;
    this.waterFillSfxCooldown = 0;
    this.dualHands.leftHand.reachBlend = 0;
    this.dualHands.rightHand.reachBlend = 0;
  }

  public update(dt: number, isPlayingActive: boolean): void {
    this.world.updateFlora(dt);
    if (isPlayingActive) {
      this.updateSwordFloraCutting();
    }
    this.updateLakeWaterFilling(dt, isPlayingActive);
    this.droppedItemPool.updateAll(dt, this.world);
    this.updateEmptyHandDropReach(dt, isPlayingActive);
  }

  /**
   * Drop físico de espada/escudo quando um NPC é desarmado por exaustão!
   */
  public spawnNpcDroppedEquipment(
    kind: 'SWORD' | 'SHIELD',
    worldX: number,
    worldY: number,
    dirX: number,
    dirY: number,
  ): void {
    const item =
      kind === 'SWORD'
        ? {
            id: `npc-sword-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            kind: 'SWORD' as const,
            name: 'Espada do Duelista',
            bagX: 0.62,
            bagY: 0.48,
            bagRotationDeg: -36,
          }
        : {
            id: `npc-shield-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            kind: 'SHIELD' as const,
            name: 'Escudo do Duelista',
            bagX: 0.36,
            bagY: 0.48,
            bagRotationDeg: -8,
          };

    this.droppedItemPool.acquire(item, worldX, worldY, dirX, dirY);
    this.eventBus.emit('player:exhaustionDrop', {
      side: kind === 'SHIELD' ? 'LEFT' : 'RIGHT',
    });
  }

  /**
   * Drop de equipamento quando o personagem exige demais já sem fôlego (5s).
   */
  public dropHandByExhaustion(side: HandSide): void {
    const dropped = this.inventory.dropFromHand(side);
    if (!dropped) return;

    const hand = side === 'LEFT' ? this.dualHands.leftHand : this.dualHands.rightHand;
    const angle = hand.itemAngle + (Math.random() - 0.5) * 0.7;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);

    this.droppedItemPool.acquire(
      dropped,
      this.player.position.x + dx * 18,
      this.player.position.y + dy * 14,
      dx * 1.15,
      dy * 1.15,
    );
    this.eventBus.emit('player:exhaustionDrop', { side });
  }

  /**
   * Drop manual [Clique + Q] a partir das mãos ativas.
   */
  public dropFromActiveHands(leftDown: boolean, rightDown: boolean): void {
    const forwardX = Math.sin(this.player.yaw);
    const forwardY = -Math.cos(this.player.yaw);

    if (leftDown) {
      const dropped = this.inventory.dropFromHand('LEFT');
      if (dropped) {
        const angle = this.dualHands.leftHand.itemAngle;
        const dx = Math.cos(angle) * 0.7 + forwardX * 0.3;
        const dy = Math.sin(angle) * 0.7 + forwardY * 0.3;
        const len = Math.hypot(dx, dy) || 1;
        this.droppedItemPool.acquire(
          dropped,
          this.player.position.x + (dx / len) * 14,
          this.player.position.y + (dy / len) * 10,
          dx / len,
          dy / len,
        );
      }
    }

    if (rightDown) {
      const dropped = this.inventory.dropFromHand('RIGHT');
      if (dropped) {
        const angle = this.dualHands.rightHand.itemAngle;
        const dx = Math.cos(angle) * 0.7 + forwardX * 0.3;
        const dy = Math.sin(angle) * 0.7 + forwardY * 0.3;
        const len = Math.hypot(dx, dy) || 1;
        this.droppedItemPool.acquire(
          dropped,
          this.player.position.x + (dx / len) * 14,
          this.player.position.y + (dy / len) * 10,
          dx / len,
          dy / len,
        );
      }
    }
  }

  /**
   * Tenta coletar o drop mais próximo ([F] com suporte a Input Buffering!).
   * Retorna true se iniciou a coleta / pegou o item (para consumir o comando do buffer).
   */
  public tryPickupNearest(): boolean {
    const nearest = this.findNearestDroppedItem(PICKUP_RADIUS);
    if (!nearest) return false;

    if (this.activePickup?.phase === 'EXTENDING' && this.activePickup.drop === nearest) {
      return true;
    }

    const emptySide = this.selectEmptyHandForDrop(nearest, false);
    if (emptySide) {
      const local = this.dropToLocalProto(nearest);
      this.activePickup = {
        side: emptySide,
        drop: nearest,
        phase: 'EXTENDING',
        elapsed: 0,
        lastLocalX: local.x,
        lastLocalY: local.y,
      };
      return true;
    }

    // Ambas as mãos ocupadas: guarda direto na bolsa sem esticar nenhum braço!
    if (this.droppedItemPool.release(nearest)) {
      this.inventory.pickupItem(nearest.item);
      this.eventBus.emit('player:pickup', {});
      return true;
    }
    return false;
  }

  public findNearestDroppedItem(maxRadius = PICKUP_RADIUS): DroppedItem | null {
    let best: DroppedItem | null = null;
    let bestDist = maxRadius;
    const active = this.droppedItemPool.activeItems;

    for (let i = 0; i < active.length; i++) {
      const drop = active[i];
      const d = this.player.position.distanceTo(drop.position);
      if (d <= bestDist) {
        bestDist = d;
        best = drop;
      }
    }
    return best;
  }

  private dropToLocalProto(drop: DroppedItem): { x: number; y: number } {
    const scale = LOCOMOTION_CONSTANTS.RENDER_SCALE;
    this.localProtoScratch.x = (drop.position.x - this.player.position.x) / scale;
    this.localProtoScratch.y = (drop.position.y - drop.z - 6 - this.player.position.y) / scale;
    return this.localProtoScratch;
  }

  private selectEmptyHandForDrop(
    drop: DroppedItem,
    requireNotClicked: boolean,
  ): HandSide | null {
    const lh = this.dualHands.leftHand;
    const rh = this.dualHands.rightHand;

    const leftAvail = lh.equippedItem === 'EMPTY' && (!requireNotClicked || !lh.isActive);
    const rightAvail = rh.equippedItem === 'EMPTY' && (!requireNotClicked || !rh.isActive);

    if (!leftAvail && !rightAvail) return null;
    if (leftAvail && !rightAvail) return 'LEFT';
    if (rightAvail && !leftAvail) return 'RIGHT';

    if (lh.reachBlend > rh.reachBlend + 0.18) return 'LEFT';
    if (rh.reachBlend > lh.reachBlend + 0.18) return 'RIGHT';

    const dx = drop.position.x - this.player.position.x;
    if (dx < -10) return 'LEFT';
    if (dx > 10) return 'RIGHT';
    return drop.item.kind === 'SHIELD' ? 'LEFT' : 'RIGHT';
  }

  private updateEmptyHandDropReach(dt: number, isPlayingActive: boolean): void {
    const lh = this.dualHands.leftHand;
    const rh = this.dualHands.rightHand;

    if (!isPlayingActive) {
      if (this.activePickup?.phase === 'EXTENDING') {
        this.activePickup = null;
      }
      lh.stepAutoReach(dt, 0, 0, 0, 12);
      rh.stepAutoReach(dt, 0, 0, 0, 12);
      return;
    }

    if (this.activePickup) {
      const ap = this.activePickup;
      const activeHand = ap.side === 'LEFT' ? lh : rh;
      const otherHand = ap.side === 'LEFT' ? rh : lh;
      otherHand.stepAutoReach(dt, 0, 0, 0, 14);
      ap.elapsed += dt;

      if (ap.phase === 'EXTENDING') {
        if (!this.droppedItemPool.contains(ap.drop) || activeHand.equippedItem !== 'EMPTY') {
          this.activePickup = null;
          activeHand.stepAutoReach(dt, 0, 0, 0, 16);
          return;
        }

        const local = this.dropToLocalProto(ap.drop);
        ap.lastLocalX = local.x;
        ap.lastLocalY = local.y;
        activeHand.stepAutoReach(dt, 1.0, local.x, local.y, 34);

        if (ap.elapsed >= PICKUP_GRAB_DURATION) {
          const item = ap.drop.item;
          this.droppedItemPool.release(ap.drop);
          this.inventory.pickupItemIntoHand(item, ap.side);
          this.eventBus.emit('player:pickup', { side: ap.side });
          ap.phase = 'RETRACTING';
          ap.elapsed = 0;
        }
        return;
      }

      if (activeHand.isActive) {
        this.activePickup = null;
        activeHand.stepAutoReach(dt, 0, 0, 0, 28);
        return;
      }

      const retractT = clamp(ap.elapsed / PICKUP_RETRACT_DURATION, 0, 1);
      activeHand.stepAutoReach(dt, 1 - retractT, ap.lastLocalX, ap.lastLocalY, 24);
      if (retractT >= 1) {
        this.activePickup = null;
      }
      return;
    }

    const nearDrop = this.findNearestDroppedItem(AUTO_REACH_RADIUS);
    const chosenSide = nearDrop ? this.selectEmptyHandForDrop(nearDrop, true) : null;

    if (nearDrop && chosenSide) {
      const dist = this.player.position.distanceTo(nearDrop.position);
      const reachFactor = smoothstep(AUTO_REACH_RADIUS, 54, dist) * 0.94;
      const local = this.dropToLocalProto(nearDrop);

      if (chosenSide === 'LEFT') {
        lh.stepAutoReach(dt, reachFactor, local.x, local.y, 12);
        rh.stepAutoReach(dt, 0, 0, 0, 12);
      } else {
        rh.stepAutoReach(dt, reachFactor, local.x, local.y, 12);
        lh.stepAutoReach(dt, 0, 0, 0, 12);
      }
    } else {
      lh.stepAutoReach(dt, 0, 0, 0, 12);
      rh.stepAutoReach(dt, 0, 0, 0, 12);
    }
  }

  private updateSwordFloraCutting(): void {
    const scale = LOCOMOTION_CONSTANTS.RENDER_SCALE;
    const shoulderY = this.player.position.y - 44 + this.player.crouchAmount * 16;
    const swordLen = 58 * scale;

    for (let hIdx = 0; hIdx < 2; hIdx++) {
      const hand = hIdx === 0 ? this.dualHands.leftHand : this.dualHands.rightHand;
      if (hand.equippedItem !== 'SWORD' || !hand.isActive) continue;

      const swinging =
        hand.motionMode === 'THRUST' ||
        hand.motionMode === 'SWING' ||
        hand.motionMode === 'FRENETIC' ||
        hand.smoothedSpeed > 135;
      if (!swinging) continue;

      const shoulderOffX = hand.side === 'RIGHT' ? 7 : -7;
      const ax = this.player.position.x + shoulderOffX + hand.currentX * scale;
      const ay = shoulderY + hand.currentY * scale;
      const bx = ax + Math.cos(hand.itemAngle) * swordLen;
      const by = ay + Math.sin(hand.itemAngle) * swordLen;

      const minX = Math.min(ax, bx) - 24;
      const maxX = Math.max(ax, bx) + 24;
      const minY = Math.min(ay, by) - 24;
      const maxY = Math.max(ay, by) + 32;

      const abx = bx - ax;
      const aby = by - ay;
      const abLen2 = abx * abx + aby * aby || 1;

      this.world.forEachFlowerInRect(minX, minY, maxX, maxY, (flower) => {
        if (flower.cut) return;
        const fx = flower.x;
        const fy = flower.y - flower.stemHeight * 0.5;
        const t = clamp(((fx - ax) * abx + (fy - ay) * aby) / abLen2, 0, 1);
        const cx = ax + abx * t;
        const cy = ay + aby * t;
        if (Math.hypot(fx - cx, fy - cy) <= 22) {
          flower.cut = true;
          flower.regrowTimer = 28;

          const spd = Math.hypot(hand.vx, hand.vy) || 1;
          const dirX = spd > 20 ? hand.vx / spd : Math.cos(hand.itemAngle);
          const dirY = spd > 20 ? hand.vy / spd : Math.sin(hand.itemAngle);

          this.droppedItemPool.acquire(
            createCutFlowerItem(flower.color),
            flower.x,
            flower.y - 4,
            dirX * 0.65,
            dirY * 0.65,
          );
          this.eventBus.emit('world:plantCut', {
            worldX: flower.x,
            worldY: flower.y - 10,
            color: flower.color,
          });
        }
      });
    }
  }

  private updateLakeWaterFilling(dt: number, isPlayingActive: boolean): void {
    this.waterFillSfxCooldown = Math.max(0, this.waterFillSfxCooldown - dt);
    const nearLake = this.world.isNearLakeShore(
      this.player.position.x,
      this.player.position.y,
      62,
    );

    for (let hIdx = 0; hIdx < 2; hIdx++) {
      const hand = hIdx === 0 ? this.dualHands.leftHand : this.dualHands.rightHand;
      if (
        isPlayingActive &&
        nearLake &&
        this.player.isCrouching &&
        hand.equippedItem === 'BOTTLE_EMPTY' &&
        hand.isActive &&
        hand.currentY > 12
      ) {
        hand.isFillingWater = true;
        hand.motionMode = 'FILLING_WATER';
        hand.waterFillProgress = Math.min(1, hand.waterFillProgress + dt / 1.1);

        if (this.waterFillSfxCooldown <= 0) {
          this.eventBus.emit('player:waterFill', undefined);
          this.waterFillSfxCooldown = 0.28;
        }

        if (hand.waterFillProgress >= 1) {
          hand.waterFillProgress = 0;
          hand.isFillingWater = false;
          if (this.inventory.fillHandBottleWithWater(hand.side)) {
            this.eventBus.emit('player:chime', {});
          }
        }
      } else {
        hand.isFillingWater = false;
        hand.waterFillProgress = Math.max(0, hand.waterFillProgress - dt * 1.4);
      }
    }
  }
}
