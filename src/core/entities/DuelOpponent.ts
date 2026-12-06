/**
 * ============================================================================
 * ARQUIVO: src/core/entities/DuelOpponent.ts
 * CAMADA: core/entities (Simulação Pura — Oponente Articulado de Duelo)
 * RESPONSABILIDADE: Simular um duelista controlado por IA justa e legível no
 *                   campo usando o MESMO corpo Player + StaminaSystem + duas
 *                   mãos (Escudo na Esquerda, Espada na Direita), permitindo
 *                   treinar choques de espada, bloqueio com escudo, estocadas
 *                   lineares e colisão física sólida no mundo local.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/combat/CombatPhysics.ts,
 *               src/core/combat/StaminaSystem.ts,
 *               src/core/entities/Hand.ts,
 *               src/core/entities/Player.ts,
 *               src/core/math/MathUtils.ts,
 *               src/core/math/Vector2.ts,
 *               src/core/world/WorldMap.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import type { CombatantActor } from '../combat/CombatPhysics.ts';
import { StaminaSystem } from '../combat/StaminaSystem.ts';
import { clamp, positiveMod, TAU } from '../math/MathUtils.ts';
import { Vector2 } from '../math/Vector2.ts';
import type { WorldMap } from '../world/WorldMap.ts';
import { Hand } from './Hand.ts';
import { Player, type PlayerGuardInput } from './Player.ts';

type AiPhase =
  | 'WAIT'
  | 'APPROACH'
  | 'GUARD'
  | 'WINDUP_THRUST'
  | 'STRIKE_THRUST'
  | 'WINDUP_LOW'
  | 'STRIKE_LOW'
  | 'STRIKE_SWING'
  | 'RECOVER_ROUND';

export class DuelOpponent {
  public readonly body: Player;
  public readonly stamina: StaminaSystem;
  public readonly leftHand: Hand;
  public readonly rightHand: Hand;

  public readonly maxHealth = 100;
  public health = 100;
  public hitCooldown = 0;

  /** Brilho breve ao receber um golpe (0..1) */
  public damageFlash = 0;
  /** Perturbação de passo quando alguém encosta por trás/por baixo */
  public stumbleTimer = 0;

  private phase: AiPhase = 'WAIT';
  private phaseTimer = 0;
  private attackCounter = 0;
  private swingDir: 1 | -1 = 1;
  private readonly homePos: Vector2;
  /** Vetor reutilizado para intenção de movimento da IA (zero alocação por frame!) */
  private readonly moveIntentScratch = new Vector2(0, 0);

  constructor(startX = 240, startY = -10) {
    this.homePos = new Vector2(startX, startY);
    this.body = new Player(startX, startY);
    this.body.yaw = Math.PI * 1.5; // Começa olhando para a esquerda (em direção ao jogador)
    this.stamina = new StaminaSystem(160);
    this.leftHand = new Hand('LEFT', 'SHIELD');
    this.rightHand = new Hand('RIGHT', 'SWORD');
  }

  /**
   * Expõe a interface CombatantActor para a CombatPhysics sem acoplar IA com física.
   */
  public asCombatant(): CombatantActor {
    return {
      id: 'duel-opponent',
      position: this.body.position,
      velocity: this.body.velocity,
      crouchAmount: this.body.crouchAmount,
      leftHand: this.leftHand,
      rightHand: this.rightHand,
      stamina: this.stamina,
      health: this.health,
      maxHealth: this.maxHealth,
      hitCooldown: this.hitCooldown,
      onDamaged: (_dmg, _kx, _ky) => {
        this.damageFlash = 1.0;
      },
    };
  }

  /**
   * Sincroniza vida/cooldown de volta após a etapa de física de combate.
   */
  public applyCombatantSync(actor: CombatantActor): void {
    this.health = actor.health;
    this.hitCooldown = actor.hitCooldown;
    if (this.health <= 0 && this.phase !== 'RECOVER_ROUND') {
      this.phase = 'RECOVER_ROUND';
      this.phaseTimer = 2.2;
    }
  }

  public onStepDisturbed(): void {
    this.stumbleTimer = 0.28;
  }

  public update(dt: number, targetPlayerPos: Vector2, world: WorldMap): void {
    this.damageFlash = Math.max(0, this.damageFlash - dt * 3.8);
    this.stumbleTimer = Math.max(0, this.stumbleTimer - dt);
    this.phaseTimer = Math.max(0, this.phaseTimer - dt);

    const dx = targetPlayerPos.x - this.body.position.x;
    const dy = targetPlayerPos.y - this.body.position.y;
    const dist = Math.hypot(dx, dy) || 1;
    const dirX = dx / dist;
    const dirY = dy / dist;

    // Ângulo 360° da bússola apontando para o jogador (0 = W ↑, π/2 = D →)
    const aimYaw = positiveMod(Math.atan2(dirX, -dirY), TAU);
    // Ângulo 2D na tela apontando para o jogador (para posicionar mão/espada/escudo)
    const screenAngle = Math.atan2(dy, dx);

    const moveIntent = this.moveIntentScratch.set(0, 0);
    let shieldActive = false;
    let swordActive = false;
    let thrustVisual = 0;

    // ------------------------------------------------------------------------
    // MÁQUINA DE ESTADOS TÁTICA DO DUELISTA
    // ------------------------------------------------------------------------
    if (this.phase === 'RECOVER_ROUND') {
      // Recupera vida e fôlego entre rounds (mundo contínuo sem fim!)
      this.health = Math.min(this.maxHealth, this.health + (this.maxHealth / 2.0) * dt);
      if (this.phaseTimer <= 0) {
        this.health = this.maxHealth;
        this.phase = 'GUARD';
        this.phaseTimer = 0.9;
      }
    } else if (dist > 360) {
      // Jogador longe: volta calmamente perto da sua área inicial
      const hx = this.homePos.x - this.body.position.x;
      const hy = this.homePos.y - this.body.position.y;
      if (Math.hypot(hx, hy) > 20) {
        moveIntent.set(hx, hy).normalizeInPlace();
      }
      this.phase = 'WAIT';
    } else if (this.phase === 'WAIT' || this.phase === 'APPROACH') {
      if (dist > 64) {
        this.phase = 'APPROACH';
        moveIntent.set(dirX, dirY);
        // Caminha em postura alerta com escudo erguido ao se aproximar
        shieldActive = dist < 140;
      } else {
        this.phase = 'GUARD';
        this.phaseTimer = 0.85 + Math.random() * 0.65;
      }
    } else if (this.phase === 'GUARD') {
      shieldActive = true;
      swordActive = true;
      thrustVisual = 0.35;

      // Mantém distância agradável de duelo (~56..72 px)
      if (dist > 78) {
        this.phase = 'APPROACH';
      } else if (dist < 42) {
        // Recua um passinho se o jogador colar demais
        moveIntent.set(-dirX, -dirY);
      } else if (this.phaseTimer <= 0 && !this.stamina.exhausted) {
        // Alterna entre Estocada Alta, Corte em Arco e Ataque Baixo Agachado (Etapa 6.4)!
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
          // Telegrafia clara de ataque baixo: agacha antes de estocar por baixo do escudo!
          this.phase = 'WINDUP_LOW';
          this.phaseTimer = 0.48;
        }
      }
    } else if (this.phase === 'WINDUP_THRUST') {
      // Telegrafia clara: recolhe levemente a espada para trás antes de estocar
      shieldActive = true;
      swordActive = true;
      thrustVisual = 0.15;
      if (this.phaseTimer <= 0) {
        this.phase = 'STRIKE_THRUST';
        this.phaseTimer = 0.32;
      }
    } else if (this.phase === 'STRIKE_THRUST') {
      shieldActive = false;
      swordActive = true;
      thrustVisual = 1.0;
      if (this.phaseTimer <= 0) {
        this.phase = 'GUARD';
        this.phaseTimer = 1.0 + Math.random() * 0.7;
      }
    } else if (this.phase === 'WINDUP_LOW') {
      // Agacha preparando golpe baixo (exige o jogador agachar com o escudo para bloquear!)
      shieldActive = true;
      swordActive = true;
      thrustVisual = 0.2;
      if (this.phaseTimer <= 0) {
        this.phase = 'STRIKE_LOW';
        this.phaseTimer = 0.36;
      }
    } else if (this.phase === 'STRIKE_LOW') {
      shieldActive = false;
      swordActive = true;
      thrustVisual = 0.95;
      if (this.phaseTimer <= 0) {
        this.phase = 'GUARD';
        this.phaseTimer = 1.05 + Math.random() * 0.65;
      }
    } else if (this.phase === 'STRIKE_SWING') {
      shieldActive = true;
      swordActive = true;
      thrustVisual = 0.85;
      if (this.phaseTimer <= 0) {
        this.phase = 'GUARD';
        this.phaseTimer = 1.1 + Math.random() * 0.7;
      }
    }

    // ------------------------------------------------------------------------
    // POSICIONAMENTO FÍSICO DAS DUAS MÃOS DO OPONENTE
    // ------------------------------------------------------------------------
    this.leftHand.isActive = shieldActive;
    if (shieldActive) {
      // Escudo levemente deslocado para o arco defensivo à frente do tronco
      const shieldAng = screenAngle - 0.25;
      this.leftHand.setTargetClamped(
        Math.cos(shieldAng) * 44,
        Math.sin(shieldAng) * 44,
      );
    }

    this.rightHand.isActive = swordActive;
    if (swordActive) {
      if (this.phase === 'WINDUP_THRUST') {
        // Puxa a espada perto do ombro preparando a estocada linear
        const backAng = screenAngle + 0.32;
        this.rightHand.setTargetClamped(
          Math.cos(backAng) * 24,
          Math.sin(backAng) * 24 - 10,
        );
      } else if (this.phase === 'STRIKE_THRUST') {
        // Estocada linear reta e explosiva na direção do jogador!
        this.rightHand.setTargetClamped(
          Math.cos(screenAngle) * 70,
          Math.sin(screenAngle) * 70,
        );
      } else if (this.phase === 'WINDUP_LOW') {
        const backAng = screenAngle + 0.3;
        this.rightHand.setTargetClamped(
          Math.cos(backAng) * 26,
          Math.sin(backAng) * 26 + 18,
        );
      } else if (this.phase === 'STRIKE_LOW') {
        // Estocada baixa rente às pernas!
        this.rightHand.setTargetClamped(
          Math.cos(screenAngle) * 68,
          Math.sin(screenAngle) * 68 + 16,
        );
      } else if (this.phase === 'STRIKE_SWING') {
        // Corte em arco varrendo de um lado ao outro à frente do corpo
        const progress = clamp(1 - this.phaseTimer / 0.46, 0, 1);
        const sweepAngle = screenAngle + this.swingDir * (-1.05 + 2.1 * progress);
        this.rightHand.setTargetClamped(
          Math.cos(sweepAngle) * 66,
          Math.sin(sweepAngle) * 66,
        );
      } else {
        // Prontidão calma com a espada (gasto zero de stamina)
        const readyAng = screenAngle + 0.38;
        this.rightHand.setTargetClamped(
          Math.cos(readyAng) * 42,
          Math.sin(readyAng) * 42 - 8,
        );
      }
    }

    const power = this.stamina.getPowerFactor();
    const cost =
      this.leftHand.stepPhysics(dt, power) + this.rightHand.stepPhysics(dt, power);
    if (cost > 0) this.stamina.consume(cost);
    this.stamina.update(dt, cost > 0);

    // Perturbação de passo se alguém encostou por trás/por baixo
    if (this.stumbleTimer > 0) {
      moveIntent.scaleInPlace(0.35);
    }

    const guardInput: PlayerGuardInput = {
      shieldActive,
      swordActive,
      aimYaw,
      aimElev: clamp(-dy / 160, -0.35, 0.35),
      thrustIntensity: thrustVisual,
    };

    const opponentCrouching =
      this.phase === 'WINDUP_LOW' || this.phase === 'STRIKE_LOW';
    this.body.sprintMode = false; // Oponente sempre caminha com postura tática de duelo
    this.body.update(dt, moveIntent, world, guardInput, opponentCrouching);
  }
}
