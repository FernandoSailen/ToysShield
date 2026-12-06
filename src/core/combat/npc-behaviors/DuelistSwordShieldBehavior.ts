/**
 * ============================================================================
 * ARQUIVO: src/core/combat/npc-behaviors/DuelistSwordShieldBehavior.ts
 * CAMADA: core/combat/npc-behaviors (Simulação Pura — Strategy Duelista)
 * RESPONSABILIDADE: Estratégia tática justa e legível para NPCs duelistas com
 *                   Escudo + Espada (aproximação, guarda ativa, estocada alta,
 *                   corte em arco e ataque baixo agachado).
 * ============================================================================
 */

import { clamp } from '../../math/MathUtils.ts';
import type {
  NpcActionIntent,
  NpcCombatBehavior,
  NpcPerceptionContext,
} from './NpcCombatBehavior.ts';

type DuelistPhase =
  | 'WAIT'
  | 'APPROACH'
  | 'GUARD'
  | 'WINDUP_THRUST'
  | 'STRIKE_THRUST'
  | 'WINDUP_LOW'
  | 'STRIKE_LOW'
  | 'STRIKE_SWING';

export class DuelistSwordShieldBehavior implements NpcCombatBehavior {
  public readonly id = 'duelist-sword-shield';
  public readonly initialLeftItem = 'SHIELD' as const;
  public readonly initialRightItem = 'SWORD' as const;
  public readonly maxHealth = 100;
  public readonly maxStamina = 160;

  private phase: DuelistPhase = 'WAIT';
  private phaseTimer = 0;
  private attackCounter = 0;
  private swingDir: 1 | -1 = 1;

  public onRoundReset(): void {
    this.phase = 'GUARD';
    this.phaseTimer = 0.9;
  }

  public decide(ctx: NpcPerceptionContext, out: NpcActionIntent): void {
    this.phaseTimer = Math.max(0, this.phaseTimer - ctx.dt);

    out.moveIntent.set(0, 0);
    out.shieldActive = false;
    out.swordActive = false;
    out.crouching = false;
    out.sprintMode = false;
    out.thrustVisual = 0;

    if (ctx.dist > 360) {
      const hx = ctx.homePos.x - ctx.selfPos.x;
      const hy = ctx.homePos.y - ctx.selfPos.y;
      if (Math.hypot(hx, hy) > 20) {
        out.moveIntent.set(hx, hy).normalizeInPlace();
      }
      this.phase = 'WAIT';
      return;
    }

    if (this.phase === 'WAIT' || this.phase === 'APPROACH') {
      if (ctx.dist > 64) {
        this.phase = 'APPROACH';
        out.moveIntent.set(ctx.dirX, ctx.dirY);
        out.shieldActive = ctx.dist < 140;
      } else {
        this.phase = 'GUARD';
        this.phaseTimer = 0.85 + Math.random() * 0.65;
      }
    } else if (this.phase === 'GUARD') {
      out.shieldActive = true;
      out.swordActive = true;
      out.thrustVisual = 0.35;

      if (ctx.dist > 78) {
        this.phase = 'APPROACH';
      } else if (ctx.dist < 42) {
        out.moveIntent.set(-ctx.dirX, -ctx.dirY);
      } else if (this.phaseTimer <= 0 && !ctx.stamina.exhausted) {
        this.attackCounter++;
        const pattern = this.attackCounter % 3;
        if (pattern === 1) {
          this.phase = 'WINDUP_THRUST';
          this.phaseTimer = 0.38;
        } else if (pattern === 2) {
          this.phase = 'STRIKE_SWING';
          this.swingDir = this.swingDir === 1 ? -1 : 1;
          this.phaseTimer = 0.46;
        } else {
          this.phase = 'WINDUP_LOW';
          this.phaseTimer = 0.48;
        }
      }
    } else if (this.phase === 'WINDUP_THRUST') {
      out.shieldActive = true;
      out.swordActive = true;
      out.thrustVisual = 0.15;
      if (this.phaseTimer <= 0) {
        this.phase = 'STRIKE_THRUST';
        this.phaseTimer = 0.32;
      }
    } else if (this.phase === 'STRIKE_THRUST') {
      out.swordActive = true;
      out.thrustVisual = 1.0;
      if (this.phaseTimer <= 0) {
        this.phase = 'GUARD';
        this.phaseTimer = 1.0 + Math.random() * 0.7;
      }
    } else if (this.phase === 'WINDUP_LOW') {
      out.shieldActive = true;
      out.swordActive = true;
      out.crouching = true;
      out.thrustVisual = 0.2;
      if (this.phaseTimer <= 0) {
        this.phase = 'STRIKE_LOW';
        this.phaseTimer = 0.36;
      }
    } else if (this.phase === 'STRIKE_LOW') {
      out.swordActive = true;
      out.crouching = true;
      out.thrustVisual = 0.95;
      if (this.phaseTimer <= 0) {
        this.phase = 'GUARD';
        this.phaseTimer = 1.05 + Math.random() * 0.65;
      }
    } else if (this.phase === 'STRIKE_SWING') {
      out.shieldActive = true;
      out.swordActive = true;
      out.thrustVisual = 0.85;
      if (this.phaseTimer <= 0) {
        this.phase = 'GUARD';
        this.phaseTimer = 1.1 + Math.random() * 0.7;
      }
    }

    // Posicionamento físico das duas mãos conforme a fase atual
    if (out.shieldActive) {
      const shieldAng = ctx.screenAngle - 0.25;
      ctx.leftHand.setTargetClamped(
        Math.cos(shieldAng) * 44,
        Math.sin(shieldAng) * 44,
      );
    }

    if (out.swordActive) {
      if (this.phase === 'WINDUP_THRUST') {
        const backAng = ctx.screenAngle + 0.32;
        ctx.rightHand.setTargetClamped(
          Math.cos(backAng) * 24,
          Math.sin(backAng) * 24 - 10,
        );
      } else if (this.phase === 'STRIKE_THRUST') {
        ctx.rightHand.setTargetClamped(
          Math.cos(ctx.screenAngle) * 70,
          Math.sin(ctx.screenAngle) * 70,
        );
      } else if (this.phase === 'WINDUP_LOW') {
        const backAng = ctx.screenAngle + 0.3;
        ctx.rightHand.setTargetClamped(
          Math.cos(backAng) * 26,
          Math.sin(backAng) * 26 + 18,
        );
      } else if (this.phase === 'STRIKE_LOW') {
        ctx.rightHand.setTargetClamped(
          Math.cos(ctx.screenAngle) * 68,
          Math.sin(ctx.screenAngle) * 68 + 16,
        );
      } else if (this.phase === 'STRIKE_SWING') {
        const progress = clamp(1 - this.phaseTimer / 0.46, 0, 1);
        const sweepAngle = ctx.screenAngle + this.swingDir * (-1.05 + 2.1 * progress);
        ctx.rightHand.setTargetClamped(
          Math.cos(sweepAngle) * 66,
          Math.sin(sweepAngle) * 66,
        );
      } else {
        const readyAng = ctx.screenAngle + 0.38;
        ctx.rightHand.setTargetClamped(
          Math.cos(readyAng) * 42,
          Math.sin(readyAng) * 42 - 8,
        );
      }
    }
  }
}
