/**
 * ============================================================================
 * ARQUIVO: src/core/combat/npc-behaviors/DuelistSwordShieldBehavior.ts
 * CAMADA: core/combat/npc-behaviors (Simulação Pura — Strategy Duelista)
 * RESPONSABILIDADE: Implementar a Ética de Duelo (esgrima de distância compacta):
 *                   - Mantém distância neutra de guarda (~86..104 px) orbitando
 *                     lateralmente (sem fugir para longe e sem colar no peito!);
 *                   - Avança com passo firme (lunge-in) ao atacar, abrindo a
 *                     brecha obrigatória do escudo para contra-ataque;
 *                   - Dá 1 passo curto de recomposição pós-golpe reerguendo o
 *                     escudo para retomar a distância de duelo.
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
  | 'STRIKE_SWING'
  | 'POST_STRIKE_RESET';

export class DuelistSwordShieldBehavior implements NpcCombatBehavior {
  public readonly id: string;
  public readonly initialLeftItem: 'SHIELD' | 'EMPTY';
  public readonly initialRightItem = 'SWORD' as const;
  public readonly maxHealth: number;
  public readonly maxStamina: number;

  private phase: DuelistPhase = 'WAIT';
  private phaseTimer = 0;
  private attackCounter = 0;
  private swingDir: 1 | -1 = 1;
  private strafeDir: 1 | -1 = 1;

  constructor(useShield = true) {
    this.id = useShield ? 'duelist-sword-shield' : 'duelist-sword-only';
    this.initialLeftItem = useShield ? 'SHIELD' : 'EMPTY';
    this.maxHealth = useShield ? 170 : 125;
    this.maxStamina = useShield ? 180 : 140;
  }

  public onRoundReset(): void {
    this.phase = 'GUARD';
    this.phaseTimer = 0.85;
  }

  public decide(ctx: NpcPerceptionContext, out: NpcActionIntent): void {
    this.phaseTimer = Math.max(0, this.phaseTimer - ctx.dt);

    out.moveIntent.set(0, 0);
    out.shieldActive = false;
    out.swordActive = false;
    out.crouching = false;
    out.sprintMode = false;
    out.thrustVisual = 0;

    // Pack 10/15: NPC neutro não ataca o jogador — só revida quando for golpeado (ctx.isHostile)!
    if (!ctx.isHostile) {
      const hx = ctx.homePos.x - ctx.selfPos.x;
      const hy = ctx.homePos.y - ctx.selfPos.y;
      if (Math.hypot(hx, hy) > 22) {
        out.moveIntent.set(hx, hy).normalizeInPlace();
        out.moveIntent.scaleInPlace(0.55);
      }
      this.phase = 'WAIT';
      return;
    }

    if (ctx.dist > 440) {
      const hx = ctx.homePos.x - ctx.selfPos.x;
      const hy = ctx.homePos.y - ctx.selfPos.y;
      if (Math.hypot(hx, hy) > 20) {
        out.moveIntent.set(hx, hy).normalizeInPlace();
      }
      this.phase = 'WAIT';
      return;
    }

    // Vetor lateral (strafe) perpendicular à linha do oponente
    const perpX = -ctx.dirY * this.strafeDir;
    const perpY = ctx.dirX * this.strafeDir;

    const hasShield = ctx.leftHand.equippedItem === 'SHIELD';
    const hasSword = ctx.rightHand.equippedItem === 'SWORD';

    if (this.phase === 'WAIT' || this.phase === 'APPROACH') {
      if (ctx.dist > 94) {
        this.phase = 'APPROACH';
        out.moveIntent.set(ctx.dirX, ctx.dirY);
        out.shieldActive = hasShield && ctx.dist < 165;
        out.swordActive = false;
      } else {
        this.phase = 'GUARD';
        this.phaseTimer = 0.72 + Math.random() * 0.55;
        this.strafeDir = Math.random() > 0.5 ? 1 : -1;
      }
    } else if (this.phase === 'GUARD') {
      // Disciplina de stamina: na guarda neutra, prioriza ESCUDO (sem ativar espada junto!)
      out.shieldActive = hasShield;
      out.swordActive = !hasShield && hasSword;
      out.thrustVisual = 0.25;

      // Ética de Duelo: mantém faixa neutra de esgrima (~82..106 px) sem fugir pelo mapa!
      if (ctx.dist > 108) {
        this.phase = 'APPROACH';
      } else if (ctx.dist < 66) {
        // Muito colado: combina passinho lateral + leve recuo (nunca foge em linha reta infinita!)
        out.moveIntent.set(-ctx.dirX * 0.55 + perpX * 0.83, -ctx.dirY * 0.55 + perpY * 0.83);
      } else {
        // Órbita tática sutil mantendo tensão de duelo
        out.moveIntent.set(perpX * 0.35, perpY * 0.35);
      }

      if (this.phaseTimer <= 0 && !ctx.stamina.exhausted) {
        this.attackCounter++;
        const pattern = this.attackCounter % 3;
        if (pattern === 1) {
          this.phase = 'WINDUP_THRUST';
          this.phaseTimer = 0.34;
        } else if (pattern === 2) {
          this.phase = 'STRIKE_SWING';
          this.swingDir = this.swingDir === 1 ? -1 : 1;
          this.phaseTimer = 0.44;
        } else {
          this.phase = 'WINDUP_LOW';
          this.phaseTimer = 0.42;
        }
      }
    } else if (this.phase === 'WINDUP_THRUST') {
      // Para preparar o ataque sem liquidar a stamina, DESATIVA o escudo antes de armar a espada!
      out.shieldActive = false;
      out.swordActive = true;
      out.thrustVisual = 0.25;
      if (ctx.dist > 64) {
        out.moveIntent.set(ctx.dirX * 0.85, ctx.dirY * 0.85);
      }
      if (this.phaseTimer <= 0) {
        this.phase = 'STRIKE_THRUST';
        this.phaseTimer = 0.3;
      }
    } else if (this.phase === 'STRIKE_THRUST') {
      // Avanço firme (lunge-in) com escudo abaixado (brecha real!)
      out.shieldActive = false;
      out.swordActive = true;
      out.thrustVisual = 1.0;
      if (ctx.dist > 46) {
        out.moveIntent.set(ctx.dirX, ctx.dirY);
      }
      if (this.phaseTimer <= 0 || ctx.rightHand.deflectYieldTimer > 0.14) {
        this.phase = 'POST_STRIKE_RESET';
        this.phaseTimer = 0.46;
      }
    } else if (this.phase === 'WINDUP_LOW') {
      // Desativa o escudo para agachar e preparar o golpe baixo!
      out.shieldActive = false;
      out.swordActive = true;
      out.crouching = true;
      out.thrustVisual = 0.25;
      if (ctx.dist > 60) {
        out.moveIntent.set(ctx.dirX * 0.8, ctx.dirY * 0.8);
      }
      if (this.phaseTimer <= 0) {
        this.phase = 'STRIKE_LOW';
        this.phaseTimer = 0.34;
      }
    } else if (this.phase === 'STRIKE_LOW') {
      // Estocada baixa avançando com escudo abaixado!
      out.shieldActive = false;
      out.swordActive = true;
      out.crouching = true;
      out.thrustVisual = 0.95;
      if (ctx.dist > 44) {
        out.moveIntent.set(ctx.dirX, ctx.dirY);
      }
      if (this.phaseTimer <= 0 || ctx.rightHand.deflectYieldTimer > 0.14) {
        this.phase = 'POST_STRIKE_RESET';
        this.phaseTimer = 0.46;
      }
    } else if (this.phase === 'STRIKE_SWING') {
      // Corte em arco abrindo o escudo durante a passagem da lâmina!
      out.shieldActive = false;
      out.swordActive = true;
      out.thrustVisual = 0.85;
      if (ctx.dist > 52) {
        out.moveIntent.set(ctx.dirX * 0.9, ctx.dirY * 0.9);
      }
      if (this.phaseTimer <= 0 || ctx.rightHand.deflectYieldTimer > 0.14) {
        this.phase = 'POST_STRIKE_RESET';
        this.phaseTimer = 0.48;
      }
    } else if (this.phase === 'POST_STRIKE_RESET') {
      // 1 passinho curto de recomposição pós-ataque: reergue apenas o ESCUDO e descansa a espada!
      out.shieldActive = hasShield;
      out.swordActive = false;
      out.thrustVisual = 0.1;
      if (ctx.dist < 86) {
        out.moveIntent.set(-ctx.dirX * 0.72 + perpX * 0.45, -ctx.dirY * 0.72 + perpY * 0.45);
      }
      if (this.phaseTimer <= 0) {
        this.phase = 'GUARD';
        this.phaseTimer = 0.75 + Math.random() * 0.55;
        this.strafeDir = this.strafeDir === 1 ? -1 : 1;
      }
    }

    // Posicionamento físico das duas mãos conforme a fase atual
    if (out.shieldActive) {
      const shieldAng = ctx.screenAngle - 0.22;
      ctx.leftHand.setTargetClamped(
        Math.cos(shieldAng) * 46,
        Math.sin(shieldAng) * 46,
      );
    }

    if (out.swordActive) {
      if (this.phase === 'WINDUP_THRUST') {
        const backAng = ctx.screenAngle + 0.38;
        ctx.rightHand.setTargetClamped(
          Math.cos(backAng) * 24,
          Math.sin(backAng) * 24 - 14,
        );
      } else if (this.phase === 'STRIKE_THRUST') {
        ctx.rightHand.setTargetClamped(
          Math.cos(ctx.screenAngle) * 71,
          Math.sin(ctx.screenAngle) * 71,
        );
      } else if (this.phase === 'WINDUP_LOW') {
        const backAng = ctx.screenAngle + 0.32;
        ctx.rightHand.setTargetClamped(
          Math.cos(backAng) * 26,
          Math.sin(backAng) * 26 + 18,
        );
      } else if (this.phase === 'STRIKE_LOW') {
        ctx.rightHand.setTargetClamped(
          Math.cos(ctx.screenAngle) * 70,
          Math.sin(ctx.screenAngle) * 70 + 16,
        );
      } else if (this.phase === 'STRIKE_SWING') {
        const progress = clamp(1 - this.phaseTimer / 0.44, 0, 1);
        const sweepAngle = ctx.screenAngle + this.swingDir * (-1.1 + 2.2 * progress);
        ctx.rightHand.setTargetClamped(
          Math.cos(sweepAngle) * 68,
          Math.sin(sweepAngle) * 68,
        );
      } else {
        const readyAng = ctx.screenAngle + 0.42;
        ctx.rightHand.setTargetClamped(
          Math.cos(readyAng) * 42,
          Math.sin(readyAng) * 42 - 12,
        );
      }
    }
  }
}
