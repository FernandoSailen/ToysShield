/**
 * ============================================================================
 * ARQUIVO: src/presentation/effects/SparkSystem.ts
 * CAMADA: presentation/effects (Pós-Processamento Leve — Object Pool de Faíscas)
 * RESPONSABILIDADE: Gerar e renderizar faíscas incandescentes de fogo, clarões
 *                   de impacto e pétalas cortadas usando OBJECT POOL pré-alocado
 *                   (256 partículas + 32 clarões -> ZERO push/splice/GC em
 *                   trocas rápidas de golpes!), escutando o GameEventBus e
 *                   obedecendo ao vivo a settings.visuals.clashSparks.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/combat/CombatPhysics.ts,
 *               src/core/entities/Item.ts,
 *               src/core/events/GameEventBus.ts,
 *               src/core/settings/GameSettings.ts,
 *               src/presentation/renderer/Camera2D.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import type { CombatEvent } from '../../core/combat/CombatPhysics.ts';
import { POTION_HEX, type PotionColor } from '../../core/entities/Item.ts';
import type { GameEventBus } from '../../core/events/GameEventBus.ts';
import type { GameSettings } from '../../core/settings/GameSettings.ts';
import type { Camera2D } from '../renderer/Camera2D.ts';

type SparkKind = 'FIRE' | 'METAL' | 'HIT' | 'PETAL';

interface SparkParticle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  kind: SparkKind;
  customColor: string;
}

interface FlashBurst {
  active: boolean;
  x: number;
  y: number;
  age: number;
  life: number;
  maxRadius: number;
  color: string;
}

const PARTICLE_POOL_SIZE = 256;
const FLASH_POOL_SIZE = 32;

export class SparkSystem {
  private readonly settings: GameSettings;
  private readonly particlePool: SparkParticle[];
  private readonly flashPool: FlashBurst[];
  private particleCursor = 0;
  private flashCursor = 0;
  private activeParticleCount = 0;
  private activeFlashCount = 0;

  constructor(settings: GameSettings) {
    this.settings = settings;

    // Pré-alocação única de memória (Object Pool): zero alocações durante o combate!
    this.particlePool = new Array<SparkParticle>(PARTICLE_POOL_SIZE);
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      this.particlePool[i] = {
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        age: 0,
        life: 0.2,
        size: 2,
        kind: 'FIRE',
        customColor: '#7ef29a',
      };
    }

    this.flashPool = new Array<FlashBurst>(FLASH_POOL_SIZE);
    for (let i = 0; i < FLASH_POOL_SIZE; i++) {
      this.flashPool[i] = {
        active: false,
        x: 0,
        y: 0,
        age: 0,
        life: 0.12,
        maxRadius: 16,
        color: '255, 224, 130',
      };
    }
  }

  /**
   * Inscreve o SparkSystem no GameEventBus (Observer) para reagir automaticamente
   * a choques de espada, bloqueios de escudo, socos e corte de flores/arbustos!
   */
  public bindToEventBus(bus: GameEventBus): () => void {
    const unsubs = [
      bus.on('combat:event', (ev) => this.emitForEvent(ev)),
      bus.on('world:plantCut', ({ worldX, worldY, color }) =>
        this.emitPlantCut(worldX, worldY, color),
      ),
    ];
    return () => {
      for (const unsub of unsubs) unsub();
    };
  }

  private spawnParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    life: number,
    size: number,
    kind: SparkKind,
    customColor = '',
  ): void {
    // Procura próximo slot livre (ou reutiliza o mais antigo no anel se o pool estiver 100% cheio)
    let slot = this.particlePool[this.particleCursor];
    for (let probe = 0; probe < PARTICLE_POOL_SIZE; probe++) {
      const idx = (this.particleCursor + probe) % PARTICLE_POOL_SIZE;
      if (!this.particlePool[idx].active) {
        slot = this.particlePool[idx];
        this.particleCursor = (idx + 1) % PARTICLE_POOL_SIZE;
        break;
      }
    }
    if (!slot.active) {
      this.activeParticleCount++;
    } else {
      this.particleCursor = (this.particleCursor + 1) % PARTICLE_POOL_SIZE;
    }

    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.vx = vx;
    slot.vy = vy;
    slot.age = 0;
    slot.life = life;
    slot.size = size;
    slot.kind = kind;
    slot.customColor = customColor;
  }

  private spawnFlash(
    x: number,
    y: number,
    life: number,
    maxRadius: number,
    color: string,
  ): void {
    let slot = this.flashPool[this.flashCursor];
    for (let probe = 0; probe < FLASH_POOL_SIZE; probe++) {
      const idx = (this.flashCursor + probe) % FLASH_POOL_SIZE;
      if (!this.flashPool[idx].active) {
        slot = this.flashPool[idx];
        this.flashCursor = (idx + 1) % FLASH_POOL_SIZE;
        break;
      }
    }
    if (!slot.active) {
      this.activeFlashCount++;
    } else {
      this.flashCursor = (this.flashCursor + 1) % FLASH_POOL_SIZE;
    }

    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.age = 0;
    slot.life = life;
    slot.maxRadius = maxRadius;
    slot.color = color;
  }

  public emitForEvent(event: CombatEvent): void {
    const { visuals } = this.settings.getSnapshot();
    if (!visuals.clashSparks) {
      return;
    }

    if (event.kind === 'SWORD_CLASH') {
      const count = Math.round(14 + event.intensity * 16);
      this.spawnFlash(
        event.worldX,
        event.worldY,
        0.14,
        16 + event.intensity * 14,
        '255, 224, 130',
      );

      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = (95 + Math.random() * 210) * (0.65 + event.intensity * 0.55);
        this.spawnParticle(
          event.worldX,
          event.worldY,
          Math.cos(ang) * spd,
          Math.sin(ang) * spd - 45,
          0.22 + Math.random() * 0.28,
          1.8 + Math.random() * 2.2,
          'FIRE',
        );
      }
    } else if (event.kind === 'SHIELD_BLOCK') {
      const count = Math.round(8 + event.intensity * 8);
      this.spawnFlash(
        event.worldX,
        event.worldY,
        0.11,
        12 + event.intensity * 8,
        '240, 245, 255',
      );

      const baseAng = Math.atan2(event.dirY, event.dirX);
      for (let i = 0; i < count; i++) {
        const ang = baseAng + (Math.random() - 0.5) * 1.9;
        const spd = 80 + Math.random() * 145;
        this.spawnParticle(
          event.worldX,
          event.worldY,
          Math.cos(ang) * spd,
          Math.sin(ang) * spd - 35,
          0.16 + Math.random() * 0.18,
          1.5 + Math.random() * 1.6,
          'METAL',
        );
      }
    } else if (event.kind === 'BODY_HIT') {
      this.spawnFlash(event.worldX, event.worldY, 0.12, 13, '255, 120, 96');

      for (let i = 0; i < 8; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 65 + Math.random() * 110;
        this.spawnParticle(
          event.worldX,
          event.worldY,
          Math.cos(ang) * spd,
          Math.sin(ang) * spd - 30,
          0.18 + Math.random() * 0.16,
          1.8 + Math.random() * 1.4,
          'HIT',
        );
      }
    } else if (event.kind === 'PUNCH_HIT') {
      const isHeavy = event.intensity >= 0.92;
      this.spawnFlash(
        event.worldX,
        event.worldY,
        isHeavy ? 0.17 : 0.12,
        isHeavy ? 22 : 14,
        isHeavy ? '255, 206, 76' : '240, 246, 255',
      );

      const count = isHeavy ? 14 : 7;
      const baseAng = Math.atan2(event.dirY, event.dirX);
      for (let i = 0; i < count; i++) {
        const ang = baseAng + (Math.random() - 0.5) * 1.4;
        const spd = (95 + Math.random() * 165) * (isHeavy ? 1.25 : 0.95);
        this.spawnParticle(
          event.worldX,
          event.worldY,
          Math.cos(ang) * spd,
          Math.sin(ang) * spd - 20,
          0.16 + Math.random() * 0.16,
          isHeavy ? 2.4 : 1.7,
          isHeavy ? 'FIRE' : 'METAL',
        );
      }
    }
  }

  public emitPlantCut(worldX: number, worldY: number, color: PotionColor): void {
    const pal = POTION_HEX[color];
    for (let i = 0; i < 7; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 45 + Math.random() * 85;
      this.spawnParticle(
        worldX,
        worldY,
        Math.cos(ang) * spd,
        Math.sin(ang) * spd - 65,
        0.34 + Math.random() * 0.22,
        2.6 + Math.random() * 1.6,
        'PETAL',
        i % 2 === 0 ? pal.fill : pal.highlight,
      );
    }
  }

  public update(dt: number): void {
    if (this.activeParticleCount === 0 && this.activeFlashCount === 0) {
      return;
    }

    const gravity = 460;
    const drag = Math.exp(-3.2 * dt);

    if (this.activeParticleCount > 0) {
      for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
        const p = this.particlePool[i];
        if (!p.active) continue;

        p.age += dt;
        if (p.age >= p.life) {
          p.active = false;
          this.activeParticleCount--;
          continue;
        }
        p.vy += gravity * dt;
        p.vx *= drag;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
    }

    if (this.activeFlashCount > 0) {
      for (let i = 0; i < FLASH_POOL_SIZE; i++) {
        const f = this.flashPool[i];
        if (!f.active) continue;

        f.age += dt;
        if (f.age >= f.life) {
          f.active = false;
          this.activeFlashCount--;
        }
      }
    }
  }

  public render(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    camera: Camera2D,
  ): void {
    const { visuals } = this.settings.getSnapshot();
    if (
      !visuals.clashSparks ||
      (this.activeParticleCount === 0 && this.activeFlashCount === 0)
    ) {
      return;
    }

    ctx.save();
    ctx.translate(width * 0.5 - camera.position.x, height * 0.5 - camera.position.y);

    // 1. Clarões radiais ativos
    if (this.activeFlashCount > 0) {
      for (let i = 0; i < FLASH_POOL_SIZE; i++) {
        const f = this.flashPool[i];
        if (!f.active) continue;

        const t = f.age / f.life;
        const r = f.maxRadius * (0.4 + 0.6 * t);
        const alpha = (1 - t) * 0.72;
        const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
        grad.addColorStop(0, `rgba(255, 255, 245, ${alpha.toFixed(3)})`);
        grad.addColorStop(0.45, `rgba(${f.color}, ${(alpha * 0.8).toFixed(3)})`);
        grad.addColorStop(1, `rgba(${f.color}, 0)`);
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(f.x, f.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 2. Faíscas e pétalas ativas
    if (this.activeParticleCount > 0) {
      ctx.lineCap = 'round';
      for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
        const p = this.particlePool[i];
        if (!p.active) continue;

        const t = p.age / p.life;
        const alpha = 1 - t;
        const tailX = p.x - p.vx * 0.028;
        const tailY = p.y - p.vy * 0.028;

        let strokeColor: string;
        if (p.kind === 'FIRE') {
          strokeColor =
            t < 0.3
              ? `rgba(255, 250, 210, ${alpha.toFixed(2)})`
              : t < 0.65
                ? `rgba(255, 178, 48, ${alpha.toFixed(2)})`
                : `rgba(235, 76, 28, ${alpha.toFixed(2)})`;
        } else if (p.kind === 'METAL') {
          strokeColor = `rgba(232, 244, 255, ${alpha.toFixed(2)})`;
        } else if (p.kind === 'PETAL') {
          strokeColor = p.customColor || '#7ef29a';
        } else {
          strokeColor = `rgba(220, 62, 54, ${alpha.toFixed(2)})`;
        }

        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = Math.max(1.1, p.size * (1 - t * 0.5));
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }
    }

    ctx.restore();
  }
}
