/**
 * ============================================================================
 * ARQUIVO: src/presentation/effects/SparkSystem.ts
 * CAMADA: presentation/effects (Pós-Processamento Leve — Faíscas de Fogo)
 * RESPONSABILIDADE: Gerar e renderizar faíscas incandescentes de fogo e brilho
 *                   de impacto quando espadas se chocam (SWORD_CLASH) ou batem
 *                   no aro do escudo (SHIELD_BLOCK), obedecendo ao vivo à chave
 *                   settings.visuals.clashSparks.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/combat/CombatPhysics.ts,
 *               src/core/settings/GameSettings.ts,
 *               src/presentation/renderer/Camera2D.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import type { CombatEvent } from '../../core/combat/CombatPhysics.ts';
import { POTION_HEX, type PotionColor } from '../../core/entities/Item.ts';
import type { GameSettings } from '../../core/settings/GameSettings.ts';
import type { Camera2D } from '../renderer/Camera2D.ts';

interface SparkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  life: number;
  size: number;
  kind: 'FIRE' | 'METAL' | 'HIT' | 'PETAL';
  customColor?: string;
}

interface FlashBurst {
  x: number;
  y: number;
  age: number;
  life: number;
  maxRadius: number;
  color: string;
}

export class SparkSystem {
  private readonly settings: GameSettings;
  private readonly particles: SparkParticle[] = [];
  private readonly flashes: FlashBurst[] = [];

  constructor(settings: GameSettings) {
    this.settings = settings;
  }

  /**
   * Emite faíscas e clarão de impacto para um CombatEvent ocorrido no mundo.
   * Respeita instantaneamente o toggle "Faíscas de fogo no choque de espadas".
   */
  public emitForEvent(event: CombatEvent): void {
    const { visuals } = this.settings.getSnapshot();
    if (!visuals.clashSparks) {
      return;
    }

    if (event.kind === 'SWORD_CLASH') {
      const count = Math.round(14 + event.intensity * 16);
      this.flashes.push({
        x: event.worldX,
        y: event.worldY,
        age: 0,
        life: 0.14,
        maxRadius: 16 + event.intensity * 14,
        color: '255, 224, 130',
      });

      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = (95 + Math.random() * 210) * (0.65 + event.intensity * 0.55);
        this.particles.push({
          x: event.worldX,
          y: event.worldY,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 45,
          age: 0,
          life: 0.22 + Math.random() * 0.28,
          size: 1.8 + Math.random() * 2.2,
          kind: 'FIRE',
        });
      }
    } else if (event.kind === 'SHIELD_BLOCK') {
      const count = Math.round(8 + event.intensity * 8);
      this.flashes.push({
        x: event.worldX,
        y: event.worldY,
        age: 0,
        life: 0.11,
        maxRadius: 12 + event.intensity * 8,
        color: '240, 245, 255',
      });

      for (let i = 0; i < count; i++) {
        const baseAng = Math.atan2(event.dirY, event.dirX);
        const ang = baseAng + (Math.random() - 0.5) * 1.9;
        const spd = 80 + Math.random() * 145;
        this.particles.push({
          x: event.worldX,
          y: event.worldY,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 35,
          age: 0,
          life: 0.16 + Math.random() * 0.18,
          size: 1.5 + Math.random() * 1.6,
          kind: 'METAL',
        });
      }
    } else if (event.kind === 'BODY_HIT') {
      this.flashes.push({
        x: event.worldX,
        y: event.worldY,
        age: 0,
        life: 0.12,
        maxRadius: 13,
        color: '255, 120, 96',
      });

      for (let i = 0; i < 8; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 65 + Math.random() * 110;
        this.particles.push({
          x: event.worldX,
          y: event.worldY,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 30,
          age: 0,
          life: 0.18 + Math.random() * 0.16,
          size: 1.8 + Math.random() * 1.4,
          kind: 'HIT',
        });
      }
    } else if (event.kind === 'PUNCH_HIT') {
      // Onda cinética de soco (dourada-intensa no COMBO_PUNCH, clara no soco direto!)
      const isHeavy = event.intensity >= 0.92;
      this.flashes.push({
        x: event.worldX,
        y: event.worldY,
        age: 0,
        life: isHeavy ? 0.17 : 0.12,
        maxRadius: isHeavy ? 22 : 14,
        color: isHeavy ? '255, 206, 76' : '240, 246, 255',
      });

      const count = isHeavy ? 14 : 7;
      const baseAng = Math.atan2(event.dirY, event.dirX);
      for (let i = 0; i < count; i++) {
        const ang = baseAng + (Math.random() - 0.5) * 1.4;
        const spd = (95 + Math.random() * 165) * (isHeavy ? 1.25 : 0.95);
        this.particles.push({
          x: event.worldX,
          y: event.worldY,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 20,
          age: 0,
          life: 0.16 + Math.random() * 0.16,
          size: isHeavy ? 2.4 : 1.7,
          kind: isHeavy ? 'FIRE' : 'METAL',
        });
      }
    }
  }

  /**
   * Etapa 6.7: solta pétalas ou folhinhas verdes quando a espada corta uma flor/arbusto!
   */
  public emitPlantCut(worldX: number, worldY: number, color: PotionColor): void {
    const pal = POTION_HEX[color];
    for (let i = 0; i < 7; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 45 + Math.random() * 85;
      this.particles.push({
        x: worldX,
        y: worldY,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 65,
        age: 0,
        life: 0.34 + Math.random() * 0.22,
        size: 2.6 + Math.random() * 1.6,
        kind: 'PETAL',
        customColor: i % 2 === 0 ? pal.fill : pal.highlight,
      });
    }
  }

  public update(dt: number): void {
    const gravity = 460;

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vy += gravity * dt;
      p.vx *= Math.exp(-3.2 * dt);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }

    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.age += dt;
      if (f.age >= f.life) {
        this.flashes.splice(i, 1);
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
    if (!visuals.clashSparks || (this.particles.length === 0 && this.flashes.length === 0)) {
      return;
    }

    ctx.save();
    ctx.translate(width * 0.5 - camera.position.x, height * 0.5 - camera.position.y);

    // 1. Clarão radial breve no ponto do choque
    for (const f of this.flashes) {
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

    // 2. Faíscas com cauda de velocidade (branco-quente -> dourado -> laranja-fogo)
    ctx.lineCap = 'round';
    for (const p of this.particles) {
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
        strokeColor = p.customColor ?? '#7ef29a';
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

    ctx.restore();
  }
}
