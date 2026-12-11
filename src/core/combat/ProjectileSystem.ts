/**
 * ============================================================================
 * ARQUIVO: src/core/combat/ProjectileSystem.ts
 * CAMADA: core/combat (Simulação Pura — Object Pool de Projéteis do Arco)
 * RESPONSABILIDADE: Gerenciar todos os projéteis lançados pelo Arco Curvo
 *                   (1–4 Flechas, Poções parabólicas e Espadas girando) usando
 *                   Object Pool pré-alocado (zero GC por frame!), com física de
 *                   voo, gravidade leve, colisão contra escudo/corpo do NPC,
 *                   fincada no solo e drop físico da espada ao aterrissar!
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/combat/CombatPhysics.ts,
 *               src/core/entities/Item.ts,
 *               src/core/world/WorldMap.ts
 * - Usado por: PlayingScreen.ts, WorldRenderer.ts
 * ============================================================================
 */

import type { GameItem, PotionColor, PotionPalette } from '../entities/Item.ts';
import type { WorldMap } from '../world/WorldMap.ts';
import type { CombatantActor, CombatEvent } from './CombatPhysics.ts';

export type ProjectileKind = 'ARROW' | 'POTION' | 'SWORD';

export interface ActiveProjectile {
  active: boolean;
  kind: ProjectileKind;
  ownerId: string;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  angle: number;
  spinSpeed: number;
  damage: number;
  stuck: boolean;
  age: number;
  maxAge: number;
  potionColor?: PotionColor;
  potionPalette?: PotionPalette;
  carriedItem?: GameItem;
}

export interface ProjectileLandedCallbacks {
  onPotionSplash?: (x: number, y: number, color: PotionColor) => void;
  onSwordLanded?: (item: GameItem, x: number, y: number, dirX: number, dirY: number) => void;
}

const PROJECTILE_POOL_SIZE = 32;
const GRAVITY = 210;

export class ProjectileSystem {
  public readonly pool: ActiveProjectile[] = [];
  private cursor = 0;
  private readonly eventsScratch: CombatEvent[] = [];

  constructor() {
    for (let i = 0; i < PROJECTILE_POOL_SIZE; i++) {
      this.pool.push({
        active: false,
        kind: 'ARROW',
        ownerId: '',
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        angle: 0,
        spinSpeed: 0,
        damage: 0,
        stuck: false,
        age: 0,
        maxAge: 4,
      });
    }
  }

  public clearAll(): void {
    for (let i = 0; i < PROJECTILE_POOL_SIZE; i++) {
      this.pool[i].active = false;
      this.pool[i].carriedItem = undefined;
    }
  }

  public spawnArrowVolley(
    ownerId: string,
    x: number,
    y: number,
    aimAngle: number,
    tension: number,
    count: number,
    spreadTotalRad: number,
    damageMultiplier = 1.0,
  ): void {
    const speed = 340 + tension * 520;
    const baseDmg = Math.round((10 + tension * 18) * damageMultiplier);
    for (let i = 0; i < count; i++) {
      const t = count <= 1 ? 0 : i / (count - 1) - 0.5;
      const ang = aimAngle + t * spreadTotalRad;
      const slot = this.acquireSlot();
      slot.kind = 'ARROW';
      slot.ownerId = ownerId;
      slot.x = x;
      slot.y = y;
      slot.z = 26;
      slot.vx = Math.cos(ang) * speed;
      slot.vy = Math.sin(ang) * speed;
      slot.vz = 28 + tension * 22;
      slot.angle = ang;
      slot.spinSpeed = 0;
      slot.damage = baseDmg;
      slot.stuck = false;
      slot.age = 0;
      slot.maxAge = 4.5;
      slot.potionColor = undefined;
      slot.potionPalette = undefined;
      slot.carriedItem = undefined;
    }
  }

  public spawnPotionShot(
    ownerId: string,
    x: number,
    y: number,
    aimAngle: number,
    tension: number,
    color: PotionColor,
    palette?: PotionPalette,
  ): void {
    const speed = 220 + tension * 340;
    const slot = this.acquireSlot();
    slot.kind = 'POTION';
    slot.ownerId = ownerId;
    slot.x = x;
    slot.y = y;
    slot.z = 26;
    slot.vx = Math.cos(aimAngle) * speed;
    slot.vy = Math.sin(aimAngle) * speed;
    slot.vz = 110 + tension * 85;
    slot.angle = aimAngle;
    slot.spinSpeed = 9.5;
    slot.damage = Math.round(14 + tension * 12);
    slot.stuck = false;
    slot.age = 0;
    slot.maxAge = 3.0;
    slot.potionColor = color;
    slot.potionPalette = palette;
    slot.carriedItem = undefined;
  }

  public spawnSwordShot(
    ownerId: string,
    x: number,
    y: number,
    aimAngle: number,
    tension: number,
    swordItem: GameItem,
    damageMultiplier = 1.0,
  ): void {
    const speed = 260 + tension * 380;
    const slot = this.acquireSlot();
    slot.kind = 'SWORD';
    slot.ownerId = ownerId;
    slot.x = x;
    slot.y = y;
    slot.z = 26;
    slot.vx = Math.cos(aimAngle) * speed;
    slot.vy = Math.sin(aimAngle) * speed;
    slot.vz = 75 + tension * 55;
    slot.angle = aimAngle;
    slot.spinSpeed = 16.5;
    slot.damage = Math.round((24 + tension * 24) * damageMultiplier);
    slot.stuck = false;
    slot.age = 0;
    slot.maxAge = 3.2;
    slot.potionColor = undefined;
    slot.potionPalette = undefined;
    slot.carriedItem = swordItem;
  }

  public update(
    dt: number,
    world: WorldMap,
    targets: readonly CombatantActor[],
    callbacks: ProjectileLandedCallbacks,
  ): CombatEvent[] {
    const events = this.eventsScratch;
    events.length = 0;

    for (let i = 0; i < PROJECTILE_POOL_SIZE; i++) {
      const p = this.pool[i];
      if (!p.active) continue;

      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        p.carriedItem = undefined;
        continue;
      }

      if (p.stuck) continue;

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vz -= GRAVITY * dt;
      p.z += p.vz * dt;

      if (p.spinSpeed !== 0) {
        p.angle += p.spinSpeed * dt;
      } else {
        p.angle = Math.atan2(p.vy, p.vx);
      }

      // Colisão com alvos (NPCs / jogadores inimigos) — cápsula vertical PÉS/PERNAS até CABEÇA!
      let hitTarget = false;
      const projVisualY = p.y - p.z * 0.45;
      for (let t = 0; t < targets.length; t++) {
        const actor = targets[t];
        if (actor.id === p.ownerId) continue;

        const footY = actor.position.y + 8;
        const headY = actor.position.y - (56 - actor.crouchAmount * 14);
        const clampedY = Math.max(headY, Math.min(footY, projVisualY));
        const dx = p.x - actor.position.x;
        const dy = projVisualY - clampedY;
        const hitRadius = p.kind === 'ARROW' ? 21 : 24;
        if (dx * dx + dy * dy > hitRadius * hitRadius) continue;

        // Verifica escudo frontal do alvo contra flechas/projéteis!
        const speedLen = Math.hypot(p.vx, p.vy) || 1;
        const incomingDirX = p.vx / speedLen;
        const incomingDirY = p.vy / speedLen;
        let blocked = false;
        for (let h = 0; h < 2; h++) {
          const hand = h === 0 ? actor.leftHand : actor.rightHand;
          if (hand.equippedItem === 'SHIELD' && hand.controlBlend >= 0.25) {
            const shNx = Math.cos(hand.itemAngle);
            const shNy = Math.sin(hand.itemAngle);
            // Escudo virado de frente para o projétil que chega!
            if (shNx * -incomingDirX + shNy * -incomingDirY > 0.25) {
              blocked = true;
              break;
            }
          }
        }

        if (blocked && p.kind === 'ARROW') {
          // Flecha ricocheteia no escudo com estalo de madeira!
          p.vx = -p.vx * 0.25 + (Math.random() - 0.5) * 90;
          p.vy = -p.vy * 0.25 + (Math.random() - 0.5) * 90;
          p.vz = 65;
          actor.onBlocked?.(incomingDirX * 55, incomingDirY * 55, 0.55);
          events.push({
            kind: 'SHIELD_BLOCK',
            worldX: p.x,
            worldY: p.y - p.z * 0.5,
            intensity: 0.6,
            dirX: -incomingDirX,
            dirY: -incomingDirY,
          });
          hitTarget = true;
          break;
        }

        // Acerto direto no corpo!
        const finalDamage = Math.max(
          4,
          Math.round(p.damage * (actor.incomingDamageMultiplier ?? 1.0)),
        );
        actor.health = Math.max(0, actor.health - finalDamage);
        const knockMag = p.kind === 'SWORD' ? 210 : p.kind === 'POTION' ? 120 : 115;
        actor.onDamaged?.(finalDamage, incomingDirX * knockMag, incomingDirY * knockMag);
        events.push({
          kind: 'BODY_HIT',
          worldX: p.x,
          worldY: p.y - p.z * 0.5,
          intensity: p.kind === 'SWORD' ? 1.0 : 0.72,
          dirX: incomingDirX,
          dirY: incomingDirY,
        });

        if (p.kind === 'POTION') {
          callbacks.onPotionSplash?.(p.x, p.y, p.potionColor ?? 'green');
          p.active = false;
        } else if (p.kind === 'SWORD' && p.carriedItem) {
          callbacks.onSwordLanded?.(p.carriedItem, p.x, p.y, incomingDirX * 0.5, incomingDirY * 0.5);
          p.carriedItem = undefined;
          p.active = false;
        } else {
          // Reaproveitamento de Flechas: após acertar o alvo, cai no chão recuperável por 45s!
          p.stuck = true;
          p.z = 0;
          p.vx = 0;
          p.vy = 0;
          p.vz = 0;
          p.x += incomingDirX * 10;
          p.y += incomingDirY * 10;
          p.age = 0;
          p.maxAge = 45.0;
        }
        hitTarget = true;
        break;
      }

      if (hitTarget) continue;

      // Colisão com troncos de pinheiros
      let hitTree = false;
      world.forEachPineInRect(p.x - 24, p.y - 24, p.x + 24, p.y + 24, (tree) => {
        if (hitTree) return;
        const dx = p.x - tree.x;
        const dy = p.y - tree.y;
        if (dx * dx + dy * dy <= (tree.trunkRadius + 5) * (tree.trunkRadius + 5)) {
          hitTree = true;
        }
      });

      if (hitTree || p.z <= 0) {
        p.z = Math.max(0, p.z);
        if (p.kind === 'ARROW') {
          // Fica fincada no solo/tronco por 45s e pode ser reaproveitada na Aljava!
          p.stuck = true;
          p.vx = 0;
          p.vy = 0;
          p.vz = 0;
          p.age = 0;
          p.maxAge = 45.0;
        } else if (p.kind === 'POTION') {
          callbacks.onPotionSplash?.(p.x, p.y, p.potionColor ?? 'green');
          p.active = false;
        } else if (p.kind === 'SWORD' && p.carriedItem) {
          const spd = Math.hypot(p.vx, p.vy) || 1;
          callbacks.onSwordLanded?.(
            p.carriedItem,
            p.x,
            p.y,
            (p.vx / spd) * 0.55,
            (p.vy / spd) * 0.55,
          );
          p.carriedItem = undefined;
          p.active = false;
        } else {
          p.active = false;
        }
      }
    }

    return events;
  }

  /**
   * Reaproveitamento de Flechas: recolhe flechas fincadas no solo/após impacto
   * dentro do raio `radius` (até `maxToCollect` para respeitar a capacidade da Aljava).
   */
  public collectNearbyArrows(
    playerX: number,
    playerY: number,
    radius: number,
    maxToCollect: number,
  ): number {
    if (maxToCollect <= 0) return 0;
    const r2 = radius * radius;
    let collected = 0;
    for (let i = 0; i < PROJECTILE_POOL_SIZE; i++) {
      const p = this.pool[i];
      if (!p.active || !p.stuck || p.kind !== 'ARROW') continue;
      // Breve intervalo de 0.35s após fincar para evitar coleta no instante do disparo
      if (p.age < 0.35) continue;
      const dx = p.x - playerX;
      const dy = p.y - playerY;
      if (dx * dx + dy * dy <= r2) {
        p.active = false;
        collected++;
        if (collected >= maxToCollect) break;
      }
    }
    return collected;
  }

  private acquireSlot(): ActiveProjectile {
    for (let probe = 0; probe < PROJECTILE_POOL_SIZE; probe++) {
      const idx = (this.cursor + probe) % PROJECTILE_POOL_SIZE;
      if (!this.pool[idx].active) {
        this.cursor = (idx + 1) % PROJECTILE_POOL_SIZE;
        this.pool[idx].active = true;
        return this.pool[idx];
      }
    }
    const slot = this.pool[this.cursor];
    this.cursor = (this.cursor + 1) % PROJECTILE_POOL_SIZE;
    slot.active = true;
    return slot;
  }
}
