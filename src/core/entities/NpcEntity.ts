/**
 * ============================================================================
 * ARQUIVO: src/core/entities/NpcEntity.ts
 * CAMADA: core/entities (Simulação Pura — Entidade NPC Escalável)
 * RESPONSABILIDADE: Unificar qualquer NPC do mundo usando o mesmo corpo Player,
 *                   StaminaSystem e duas Hands, delegando toda a tomada de
 *                   decisão para uma NpcCombatBehavior (Strategy). Assim, novos
 *                   NPCs (arqueiros, pugilistas, chefes, guardas) nascem apenas
 *                   criando novas Strategies sem duplicar física ou colisão!
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/combat/CombatPhysics.ts,
 *               src/core/combat/StaminaSystem.ts,
 *               src/core/combat/npc-behaviors/NpcCombatBehavior.ts,
 *               src/core/entities/Hand.ts,
 *               src/core/entities/Player.ts,
 *               src/core/math/MathUtils.ts,
 *               src/core/math/Vector2.ts,
 *               src/core/world/WorldMap.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import type { CombatantActor } from '../combat/CombatPhysics.ts';
import type {
  NpcActionIntent,
  NpcCombatBehavior,
} from '../combat/npc-behaviors/NpcCombatBehavior.ts';
import { StaminaSystem } from '../combat/StaminaSystem.ts';
import { clamp, positiveMod, TAU } from '../math/MathUtils.ts';
import { Vector2 } from '../math/Vector2.ts';
import type { WorldMap } from '../world/WorldMap.ts';
import { Hand, type HandSide } from './Hand.ts';
import { Player, type PlayerGuardInput } from './Player.ts';

export type NpcDropEquipmentHandler = (
  kind: 'SWORD' | 'SHIELD',
  worldX: number,
  worldY: number,
  dirX: number,
  dirY: number,
) => void;

export class NpcEntity {
  public readonly id: string;
  public readonly body: Player;
  public readonly stamina: StaminaSystem;
  public readonly leftHand: Hand;
  public readonly rightHand: Hand;
  private readonly behavior: NpcCombatBehavior;
  private onDropEquipment: NpcDropEquipmentHandler | null = null;

  public readonly maxHealth: number;
  public health: number;
  /** Vida atrasada para desenhar a trilha amarela de dano recente na barra */
  public delayedHealth: number;
  public hitCooldown = 0;
  public damageFlash = 0;
  public stumbleTimer = 0;
  /** Pack 10/15: NPC começa neutro na cabana e só revida quando atacado pelo jogador! */
  public isHostile = false;

  private recoverTimer = 0;
  private readonly homePos: Vector2;
  private readonly intentScratch: NpcActionIntent = {
    moveIntent: new Vector2(0, 0),
    shieldActive: false,
    swordActive: false,
    crouching: false,
    sprintMode: false,
    thrustVisual: 0,
  };
  /** Contexto de percepção reutilizado a cada frame (zero alocação!) */
  private readonly perceptionScratch = {
    dt: 0,
    selfPos: null as unknown as Vector2,
    homePos: null as unknown as Vector2,
    targetPos: null as unknown as Vector2,
    dx: 0,
    dy: 0,
    dist: 1,
    dirX: 0,
    dirY: 0,
    screenAngle: 0,
    stamina: null as unknown as StaminaSystem,
    leftHand: null as unknown as Hand,
    rightHand: null as unknown as Hand,
    health: 100,
    maxHealth: 100,
    isHostile: false,
  };

  /** Objeto CombatantActor reutilizado a cada frame (zero alocação/GC!) */
  private readonly combatantScratch: CombatantActor;

  constructor(
    id: string,
    behavior: NpcCombatBehavior,
    startX = 240,
    startY = -10,
  ) {
    this.id = id;
    this.behavior = behavior;
    this.homePos = new Vector2(startX, startY);
    this.body = new Player(startX, startY);
    this.body.yaw = Math.PI * 1.5;
    this.maxHealth = behavior.maxHealth;
    this.health = behavior.maxHealth;
    this.delayedHealth = behavior.maxHealth;
    this.stamina = new StaminaSystem(behavior.maxStamina);
    this.leftHand = new Hand('LEFT', behavior.initialLeftItem);
    this.rightHand = new Hand('RIGHT', behavior.initialRightItem);
    this.combatantScratch = {
      id: this.id,
      position: this.body.position,
      velocity: this.body.velocity,
      crouchAmount: 0,
      leftHand: this.leftHand,
      rightHand: this.rightHand,
      stamina: this.stamina,
      health: this.health,
      maxHealth: this.maxHealth,
      hitCooldown: 0,
      onDamaged: (_dmg, kx, ky) => {
        this.isHostile = true;
        this.damageFlash = 1.0;
        this.body.applyCombatRecoil(kx, ky, 'HIT', 1.0);
      },
      onBlocked: (kx, ky, intensity) => {
        this.isHostile = true;
        this.body.applyCombatRecoil(kx, ky, 'BLOCK', intensity);
      },
      onExhaustedDisarm: (side) => {
        this.disarmHand(side);
      },
    };
  }

  public setHomePosition(x: number, y: number): void {
    this.homePos.set(x, y);
  }

  public setDropEquipmentHandler(handler: NpcDropEquipmentHandler): void {
    this.onDropEquipment = handler;
  }

  /**
   * Desarma fisicamente o NPC quando sua stamina acaba sob pressão (dropa no chão!)
   */
  public disarmHand(side: HandSide): void {
    const hand = side === 'LEFT' ? this.leftHand : this.rightHand;
    if (hand.equippedItem !== 'SWORD' && hand.equippedItem !== 'SHIELD') {
      return;
    }
    const droppedKind = hand.equippedItem;
    hand.equippedItem = 'EMPTY';
    hand.isActive = false;

    const angle = hand.itemAngle + (Math.random() - 0.5) * 0.7;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    this.onDropEquipment?.(
      droppedKind,
      this.body.position.x + dx * 18,
      this.body.position.y + dy * 14,
      dx * 1.15,
      dy * 1.15,
    );
  }

  public asCombatant(): CombatantActor {
    const c = this.combatantScratch;
    c.crouchAmount = this.body.crouchAmount;
    c.health = this.health;
    c.hitCooldown = this.hitCooldown;
    return c;
  }

  public applyCombatantSync(actor: CombatantActor): void {
    this.health = actor.health;
    this.hitCooldown = actor.hitCooldown;
    if (this.health <= 0 && this.recoverTimer <= 0) {
      this.recoverTimer = 2.0;
    }
  }

  public onStepDisturbed(): void {
    this.stumbleTimer = 0.28;
  }

  public update(dt: number, targetPos: Vector2, world: WorldMap): void {
    this.damageFlash = Math.max(0, this.damageFlash - dt * 3.8);
    this.stumbleTimer = Math.max(0, this.stumbleTimer - dt);

    // Trilha amarela de dano recente: acompanha instantaneamente curas, mas recua suave ao levar golpe
    if (this.delayedHealth > this.health) {
      this.delayedHealth = Math.max(this.health, this.delayedHealth - 46 * dt);
    } else {
      this.delayedHealth = this.health;
    }

    const dx = targetPos.x - this.body.position.x;
    const dy = targetPos.y - this.body.position.y;
    const dist = Math.hypot(dx, dy) || 1;
    const dirX = dx / dist;
    const dirY = dy / dist;

    const aimYaw = positiveMod(Math.atan2(dirX, -dirY), TAU);
    const screenAngle = Math.atan2(dy, dx);

    const intent = this.intentScratch;
    intent.moveIntent.set(0, 0);
    intent.shieldActive = false;
    intent.swordActive = false;
    intent.crouching = false;
    intent.sprintMode = false;
    intent.thrustVisual = 0;

    if (this.recoverTimer > 0) {
      this.recoverTimer = Math.max(0, this.recoverTimer - dt);
      this.health = Math.min(this.maxHealth, this.health + (this.maxHealth / 2.0) * dt);
      if (this.recoverTimer <= 0) {
        this.health = this.maxHealth;
        this.delayedHealth = this.maxHealth;
        this.stamina.current = this.stamina.max;
        this.stamina.exhausted = false;
        this.stamina.gripOverload = 0;
        this.isHostile = false;
        this.leftHand.equippedItem = this.behavior.initialLeftItem;
        this.rightHand.equippedItem = this.behavior.initialRightItem;
        this.behavior.onRoundReset?.();
      }
    } else {
      // Se o jogador se afastar muito da cabana, o NPC se acalma e volta para casa!
      if (this.isHostile && dist > 680) {
        this.isHostile = false;
      }
      const p = this.perceptionScratch;
      p.dt = dt;
      p.selfPos = this.body.position;
      p.homePos = this.homePos;
      p.targetPos = targetPos;
      p.dx = dx;
      p.dy = dy;
      p.dist = dist;
      p.dirX = dirX;
      p.dirY = dirY;
      p.screenAngle = screenAngle;
      p.stamina = this.stamina;
      p.leftHand = this.leftHand;
      p.rightHand = this.rightHand;
      p.health = this.health;
      p.maxHealth = this.maxHealth;
      p.isHostile = this.isHostile;
      this.behavior.decide(p, intent);
    }

    this.leftHand.isActive = intent.shieldActive;
    this.rightHand.isActive = intent.swordActive;

    const power = this.stamina.getPowerFactor();
    const leftCost = this.leftHand.stepPhysics(dt, power);
    const rightCost = this.rightHand.stepPhysics(dt, power);
    let totalCost = leftCost + rightCost;

    // Mesma regra justa de stamina liquefeita para o NPC: escudo + espada ativos juntos drenam fôlego!
    const dualShieldSwordActive =
      this.leftHand.isActive &&
      this.leftHand.equippedItem === 'SHIELD' &&
      this.rightHand.isActive &&
      this.rightHand.equippedItem === 'SWORD';
    if (dualShieldSwordActive) {
      totalCost += 28.0 * dt;
    }

    if (totalCost > 0) this.stamina.consume(totalCost);

    // Se o NPC insistir em atacar/bloquear exausto, perde a pegada e DERRUBA a arma/escudo!
    let npcPushingExhausted = false;
    if (this.stamina.exhausted) {
      const rightPushing =
        this.rightHand.isActive &&
        this.rightHand.equippedItem !== 'EMPTY' &&
        (rightCost > 0 || dualShieldSwordActive || this.rightHand.smoothedSpeed > 130);
      const leftPushing =
        this.leftHand.isActive &&
        this.leftHand.equippedItem !== 'EMPTY' &&
        (leftCost > 0 || dualShieldSwordActive);

      if (rightPushing || leftPushing) {
        npcPushingExhausted = true;
        if (this.stamina.registerOverexertion(dt / 4.2)) {
          this.disarmHand(rightPushing ? 'RIGHT' : 'LEFT');
        }
      }
    }

    this.stamina.update(dt, totalCost > 0 || npcPushingExhausted);

    if (this.stumbleTimer > 0) {
      intent.moveIntent.scaleInPlace(0.35);
    }

    const guardInput: PlayerGuardInput = {
      shieldActive: intent.shieldActive,
      swordActive: intent.swordActive,
      aimYaw,
      aimElev: clamp(-dy / 160, -0.35, 0.35),
      thrustIntensity: intent.thrustVisual,
    };

    this.body.sprintMode = intent.sprintMode;
    this.body.update(dt, intent.moveIntent, world, guardInput, intent.crouching);
  }
}
