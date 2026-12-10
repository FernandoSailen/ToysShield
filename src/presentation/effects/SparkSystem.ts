/**
 * ============================================================================
 * ARQUIVO: src/presentation/effects/SparkSystem.ts
 * CAMADA: presentation/effects (Pós-Processamento Leve — Object Pool Otimizado)
 * RESPONSABILIDADE: Renderizar efeitos de impacto ultra-leves no estilo
 *                   hand-drawn usando OBJECT POOL pré-alocado (ZERO
 *                   createRadialGradient, ZERO alocações em combate!):
 *                   - SWORD_CLASH (aço × aço): no máximo 6–10 faíscas nítidas
 *                     + risco seco em X;
 *                   - SHIELD_BLOCK: sem chuva de faíscas — apenas arco/anel
 *                     seco de bloqueio (custo quase zero!);
 *                   - BODY_HIT / PUNCH_HIT: anel cinético rápido + poucos
 *                     traços curtos de impacto;
 *                   - PETAL: folhinhas/pétalas ao cortar flores com a espada.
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

type SparkKind = 'FIRE' | 'HIT' | 'PUNCH' | 'PETAL';
type RingKind = 'CLASH_X' | 'SHIELD_ARC' | 'IMPACT_RING';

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

interface ImpactMark {
  active: boolean;
  x: number;
  y: number;
  dirX: number;
  dirY: number;
  age: number;
  life: number;
  maxRadius: number;
  color: string;
  kind: RingKind;
}

const PARTICLE_POOL_SIZE = 96;
const MARK_POOL_SIZE = 24;

export class SparkSystem {
  private readonly settings: GameSettings;
  private readonly particlePool: SparkParticle[];
  private readonly markPool: ImpactMark[];
  private particleCursor = 0;
  private markCursor = 0;
  private activeParticleCount = 0;
  private activeMarkCount = 0;

  constructor(settings: GameSettings) {
    this.settings = settings;

    this.particlePool = new Array<SparkParticle>(PARTICLE_POOL_SIZE);
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      this.particlePool[i] = {
        active: false,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        age: 0,
        life: 0.18,
        size: 1.8,
        kind: 'FIRE',
        customColor: '#7ef29a',
      };
    }

    this.markPool = new Array<ImpactMark>(MARK_POOL_SIZE);
    for (let i = 0; i < MARK_POOL_SIZE; i++) {
      this.markPool[i] = {
        active: false,
        x: 0,
        y: 0,
        dirX: 1,
        dirY: 0,
        age: 0,
        life: 0.11,
        maxRadius: 14,
        color: '255, 224, 130',
        kind: 'IMPACT_RING',
      };
    }
  }

  public bindToEventBus(bus: GameEventBus): () => void {
    const unsubs = [
      bus.on('combat:event', (ev) => this.emitForEvent(ev)),
      bus.on('world:plantCut', ({ worldX, worldY, color }) =>
        this.emitPlantCut(worldX, worldY, color),
      ),
      bus.on('player:sonicBoom', ({ worldX, worldY, dirX, dirY, intensity }) =>
        this.emitSonicBoom(worldX, worldY, dirX, dirY, intensity),
      ),
    ];
    return () => {
      for (const unsub of unsubs) unsub();
    };
  }

  /**
   * Pack 2/13 — Anel de estouro sônico + filetes de ar no arranque em super velocidade!
   */
  public emitSonicBoom(
    worldX: number,
    worldY: number,
    dirX: number,
    dirY: number,
    intensity: number,
  ): void {
    const { visuals } = this.settings.getSnapshot();
    if (!visuals.clashSparks) return;

    // Anel sônico translúcido expandindo do ponto de arrancada
    this.spawnMark(
      worldX,
      worldY - 22,
      dirX,
      dirY,
      0.24,
      30 + intensity * 18,
      '210, 242, 255',
      'IMPACT_RING',
    );
    this.spawnMark(
      worldX - dirX * 8,
      worldY - 22 - dirY * 8,
      -dirX,
      -dirY,
      0.2,
      20 + intensity * 14,
      '255, 255, 255',
      'SHIELD_ARC',
    );

    // 5 filetes rápidos de ar rompido para trás
    for (let i = 0; i < 5; i++) {
      const spread = (i - 2) * 0.28 + (Math.random() - 0.5) * 0.14;
      const cos = Math.cos(spread);
      const sin = Math.sin(spread);
      const bvx = (-dirX * cos + dirY * sin) * (170 + Math.random() * 140);
      const bvy = (-dirY * cos - dirX * sin) * (170 + Math.random() * 140);
      this.spawnParticle(
        worldX + (Math.random() - 0.5) * 14,
        worldY - 14 - Math.random() * 22,
        bvx,
        bvy,
        0.16 + Math.random() * 0.08,
        1.7,
        'PUNCH',
      );
    }
  }

  /**
   * Pack 2/13 — Rastro superficial e leve de vento atrás do personagem em super velocidade!
   */
  public emitSpeedWindStreak(
    worldX: number,
    worldY: number,
    dirX: number,
    dirY: number,
    intensity: number,
  ): void {
    const { visuals } = this.settings.getSnapshot();
    if (!visuals.clashSparks) return;

    const perpX = -dirY;
    const perpY = dirX;
    const lateral = (Math.random() - 0.5) * 26;
    const heightOff = -10 - Math.random() * 34;
    const spd = 125 + intensity * 115;

    this.spawnParticle(
      worldX - dirX * 14 + perpX * lateral,
      worldY + heightOff - dirY * 10 + perpY * lateral * 0.5,
      -dirX * spd,
      -dirY * spd,
      0.13 + Math.random() * 0.07,
      1.35,
      'PUNCH',
    );
  }

  /**
   * Pack 2/13 — Poeira/terra arrastada durante frenagem longa de super velocidade!
   */
  public emitBrakingSkidDust(
    worldX: number,
    worldY: number,
    dirX: number,
    dirY: number,
  ): void {
    const { visuals } = this.settings.getSnapshot();
    if (!visuals.clashSparks) return;

    this.spawnParticle(
      worldX + (Math.random() - 0.5) * 12,
      worldY + (Math.random() - 0.5) * 6,
      dirX * (45 + Math.random() * 40) + (Math.random() - 0.5) * 35,
      dirY * (45 + Math.random() * 40) - 20 - Math.random() * 25,
      0.18 + Math.random() * 0.1,
      2.2,
      'PETAL',
      'rgba(128, 102, 72, 0.72)',
    );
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

  private spawnMark(
    x: number,
    y: number,
    dirX: number,
    dirY: number,
    life: number,
    maxRadius: number,
    color: string,
    kind: RingKind,
  ): void {
    let slot = this.markPool[this.markCursor];
    for (let probe = 0; probe < MARK_POOL_SIZE; probe++) {
      const idx = (this.markCursor + probe) % MARK_POOL_SIZE;
      if (!this.markPool[idx].active) {
        slot = this.markPool[idx];
        this.markCursor = (idx + 1) % MARK_POOL_SIZE;
        break;
      }
    }
    if (!slot.active) {
      this.activeMarkCount++;
    } else {
      this.markCursor = (this.markCursor + 1) % MARK_POOL_SIZE;
    }

    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.dirX = dirX;
    slot.dirY = dirY;
    slot.age = 0;
    slot.life = life;
    slot.maxRadius = maxRadius;
    slot.color = color;
    slot.kind = kind;
  }

  public emitForEvent(event: CombatEvent): void {
    const { visuals } = this.settings.getSnapshot();
    if (!visuals.clashSparks) {
      return;
    }

    if (event.kind === 'SWORD_CLASH') {
      // Máximo de 6 a 10 faíscas nítidas apenas no choque aço × aço + risco seco em X!
      const count = Math.min(10, Math.max(6, Math.round(6 + event.intensity * 4)));
      this.spawnMark(
        event.worldX,
        event.worldY,
        event.dirX,
        event.dirY,
        0.12,
        13 + event.intensity * 7,
        '255, 224, 130',
        'CLASH_X',
      );

      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = (95 + Math.random() * 180) * (0.65 + event.intensity * 0.45);
        this.spawnParticle(
          event.worldX,
          event.worldY,
          Math.cos(ang) * spd,
          Math.sin(ang) * spd - 40,
          0.18 + Math.random() * 0.2,
          1.7 + Math.random() * 1.4,
          'FIRE',
        );
      }
    } else if (event.kind === 'SHIELD_BLOCK') {
      // Escudo: sem chuva de faíscas metálicas! Apenas arco seco de choque (ultra leve!)
      this.spawnMark(
        event.worldX,
        event.worldY,
        event.dirX,
        event.dirY,
        0.11,
        12 + event.intensity * 6,
        '244, 248, 255',
        'SHIELD_ARC',
      );
    } else if (event.kind === 'BODY_HIT') {
      this.spawnMark(
        event.worldX,
        event.worldY,
        event.dirX,
        event.dirY,
        0.1,
        10,
        '235, 92, 78',
        'IMPACT_RING',
      );
      for (let i = 0; i < 4; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 60 + Math.random() * 90;
        this.spawnParticle(
          event.worldX,
          event.worldY,
          Math.cos(ang) * spd,
          Math.sin(ang) * spd - 25,
          0.15 + Math.random() * 0.12,
          1.6,
          'HIT',
        );
      }
    } else if (event.kind === 'PUNCH_HIT') {
      const isHeavy = event.intensity >= 0.92;
      this.spawnMark(
        event.worldX,
        event.worldY,
        event.dirX,
        event.dirY,
        isHeavy ? 0.14 : 0.1,
        isHeavy ? 18 : 11,
        isHeavy ? '255, 206, 76' : '240, 246, 255',
        'IMPACT_RING',
      );
      const count = isHeavy ? 6 : 3;
      const baseAng = Math.atan2(event.dirY, event.dirX);
      for (let i = 0; i < count; i++) {
        const ang = baseAng + (Math.random() - 0.5) * 1.2;
        const spd = (90 + Math.random() * 140) * (isHeavy ? 1.2 : 0.9);
        this.spawnParticle(
          event.worldX,
          event.worldY,
          Math.cos(ang) * spd,
          Math.sin(ang) * spd - 15,
          0.14 + Math.random() * 0.12,
          isHeavy ? 2.1 : 1.5,
          isHeavy ? 'FIRE' : 'PUNCH',
        );
      }
    }
  }

  public emitPlantCut(worldX: number, worldY: number, color: PotionColor): void {
    const pal = POTION_HEX[color];
    for (let i = 0; i < 5; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 45 + Math.random() * 75;
      this.spawnParticle(
        worldX,
        worldY,
        Math.cos(ang) * spd,
        Math.sin(ang) * spd - 60,
        0.3 + Math.random() * 0.2,
        2.4 + Math.random() * 1.2,
        'PETAL',
        i % 2 === 0 ? pal.fill : pal.highlight,
      );
    }
  }

  public update(dt: number): void {
    if (this.activeParticleCount === 0 && this.activeMarkCount === 0) {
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

    if (this.activeMarkCount > 0) {
      for (let i = 0; i < MARK_POOL_SIZE; i++) {
        const m = this.markPool[i];
        if (!m.active) continue;

        m.age += dt;
        if (m.age >= m.life) {
          m.active = false;
          this.activeMarkCount--;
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
      (this.activeParticleCount === 0 && this.activeMarkCount === 0)
    ) {
      return;
    }

    ctx.save();
    ctx.translate(width * 0.5, height * 0.5);
    ctx.scale(camera.zoom, camera.zoom);
    if (camera.yaw !== 0) {
      ctx.rotate(-camera.yaw);
    }
    ctx.translate(-camera.position.x, -camera.position.y);
    ctx.lineCap = 'round';

    // 1. Marcas secas de impacto (ZERO createRadialGradient -> muito mais leve!)
    if (this.activeMarkCount > 0) {
      for (let i = 0; i < MARK_POOL_SIZE; i++) {
        const m = this.markPool[i];
        if (!m.active) continue;

        const t = m.age / m.life;
        const alpha = (1 - t) * 0.85;
        const r = m.maxRadius * (0.45 + 0.55 * t);

        if (m.kind === 'CLASH_X') {
          ctx.strokeStyle = `rgba(${m.color}, ${alpha.toFixed(2)})`;
          ctx.lineWidth = Math.max(1.2, 2.8 * (1 - t));
          ctx.beginPath();
          ctx.moveTo(m.x - r, m.y - r * 0.7);
          ctx.lineTo(m.x + r, m.y + r * 0.7);
          ctx.moveTo(m.x + r * 0.7, m.y - r);
          ctx.lineTo(m.x - r * 0.7, m.y + r);
          ctx.stroke();
        } else if (m.kind === 'SHIELD_ARC') {
          const baseAng = Math.atan2(m.dirY, m.dirX);
          ctx.strokeStyle = `rgba(${m.color}, ${alpha.toFixed(2)})`;
          ctx.lineWidth = Math.max(1.4, 3.0 * (1 - t));
          ctx.beginPath();
          ctx.arc(m.x, m.y, r, baseAng - 0.85, baseAng + 0.85);
          ctx.stroke();
        } else {
          ctx.strokeStyle = `rgba(${m.color}, ${alpha.toFixed(2)})`;
          ctx.lineWidth = Math.max(1.2, 2.5 * (1 - t));
          ctx.beginPath();
          ctx.arc(m.x, m.y, r, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }

    // 2. Faíscas / traços curtos / pétalas
    if (this.activeParticleCount > 0) {
      for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
        const p = this.particlePool[i];
        if (!p.active) continue;

        const t = p.age / p.life;
        const alpha = 1 - t;
        const tailX = p.x - p.vx * 0.024;
        const tailY = p.y - p.vy * 0.024;

        let strokeColor: string;
        if (p.kind === 'FIRE') {
          strokeColor =
            t < 0.35
              ? `rgba(255, 250, 210, ${alpha.toFixed(2)})`
              : `rgba(255, 162, 42, ${alpha.toFixed(2)})`;
        } else if (p.kind === 'PUNCH') {
          strokeColor = `rgba(232, 244, 255, ${alpha.toFixed(2)})`;
        } else if (p.kind === 'PETAL') {
          strokeColor = p.customColor || '#7ef29a';
        } else {
          strokeColor = `rgba(220, 62, 54, ${alpha.toFixed(2)})`;
        }

        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = Math.max(1.1, p.size * (1 - t * 0.45));
        ctx.beginPath();
        ctx.moveTo(tailX, tailY);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      }
    }

    ctx.restore();
  }
}
