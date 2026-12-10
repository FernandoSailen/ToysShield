/**
 * ============================================================================
 * ARQUIVO: src/state/screens/PlayingScreen.ts
 * CAMADA: state/screens (Tela do Mundo e Duelo em Tempo Real)
 * RESPONSABILIDADE: Orquestrar toda a simulação jogável em tempo real:
 *                   - Player + DuelOpponent (oponente articulado no campo);
 *                   - BodyCollisionPhysics (corpos sólidos não atravessáveis +
 *                     perturbação de passos por trás/por baixo);
 *                   - CombatPhysics (choque Espada×Espada, bloqueio de Escudo
 *                     econômico em stamina e acertos diretos);
 *                   - SparkSystem (faíscas de fogo), ScreenShake e SoundEffects
 *                     obedecendo ao vivo às Configurações;
 *                   - Inventário orgânico (E), Drop (Q), Coleta (F), Stamina
 *                     vertical à esquerda e UI do sistema ocultável.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: core/combat (BodyCollisionPhysics, CombatPhysics,
 *               DualHandController, StaminaSystem), core/entities (Player,
 *               DuelOpponent), core/inventory (InventorySystem), core/world
 *               (WorldMap, WindField, GrassSimulation, DroppedItem),
 *               infrastructure (InputManager, StorageManager, AppLifecycle),
 *               presentation (Camera2D, WorldRenderer, StickmanRenderer,
 *               SparkSystem, ScreenShake, SoundEffects, InventoryOverlay)
 * - Usado por: src/main.ts
 * ============================================================================
 */

import { resolveSolidBodyCollision } from '../../core/combat/BodyCollisionPhysics.ts';
import { BowController } from '../../core/combat/BowController.ts';
import {
  CombatPhysics,
  type CombatantActor,
} from '../../core/combat/CombatPhysics.ts';
import { DualHandController } from '../../core/combat/DualHandController.ts';
import { DuelistSwordShieldBehavior } from '../../core/combat/npc-behaviors/DuelistSwordShieldBehavior.ts';
import {
  OVERDOSE_MIN_HP,
  PotionEffectSystem,
} from '../../core/combat/PotionEffectSystem.ts';
import { ProjectileSystem } from '../../core/combat/ProjectileSystem.ts';
import { StaminaSystem } from '../../core/combat/StaminaSystem.ts';
import { POTION_HEX, type PotionColor } from '../../core/entities/Item.ts';
import { NpcEntity } from '../../core/entities/NpcEntity.ts';
import {
  LOCOMOTION_CONSTANTS,
  Player,
  type PlayerGuardInput,
} from '../../core/entities/Player.ts';
import { GameEventBus } from '../../core/events/GameEventBus.ts';
import { ActionCommandBuffer } from '../../core/input/ActionCommandBuffer.ts';
import { InventorySystem } from '../../core/inventory/InventorySystem.ts';
import { clamp, DEG, positiveMod, TAU } from '../../core/math/MathUtils.ts';
import { Vector2 } from '../../core/math/Vector2.ts';
import type { GameSettings } from '../../core/settings/GameSettings.ts';
import { DroppedItemPool } from '../../core/world/DroppedItemPool.ts';
import {
  GrassSimulation,
  type GrassDisturber,
} from '../../core/world/GrassSimulation.ts';
import { WindField } from '../../core/world/WindField.ts';
import { WorldInteractionController } from '../../core/world/WorldInteractionController.ts';
import { WorldMap } from '../../core/world/WorldMap.ts';
import type { InputManager } from '../../infrastructure/input/InputManager.ts';
import type { AppLifecycle } from '../../infrastructure/platform/AppLifecycle.ts';
import type { StorageManager } from '../../infrastructure/storage/StorageManager.ts';
import { SoundEffects } from '../../presentation/audio/SoundEffects.ts';
import { ScreenShake } from '../../presentation/effects/ScreenShake.ts';
import { SparkSystem } from '../../presentation/effects/SparkSystem.ts';
import { Camera2D } from '../../presentation/renderer/Camera2D.ts';
import { StickmanRenderer } from '../../presentation/renderer/StickmanRenderer.ts';
import { WorldRenderer } from '../../presentation/renderer/WorldRenderer.ts';
import { InventoryOverlay } from '../../presentation/ui/InventoryOverlay.ts';
import type { ScreenContext, ScreenId, ScreenState } from '../ScreenState.ts';
import { mountSettingsControls } from './SettingsScreen.ts';

type OverlayMode = 'CLOSED' | 'INVENTORY' | 'ESC_MENU' | 'ESC_SETTINGS';

const CAM_PITCH_SIN = Math.sin(26 * DEG);
const SOLID_BODY_RADIUS = 16;

export class PlayingScreen implements ScreenState {
  public readonly id: ScreenId = 'PLAYING';

  private readonly settings: GameSettings;
  private readonly input: InputManager;
  private readonly storage: StorageManager;
  private readonly appLifecycle: AppLifecycle;

  // Camada core/ (Simulação Pura)
  private readonly world: WorldMap;
  private readonly windField: WindField;
  private readonly grassSimulation: GrassSimulation;
  private readonly player: Player;
  private readonly opponent: NpcEntity;
  private readonly stamina: StaminaSystem;
  private readonly potionEffects: PotionEffectSystem;
  private readonly inventory: InventorySystem;
  private readonly dualHands: DualHandController;
  private readonly bowController: BowController;
  private readonly projectiles: ProjectileSystem;
  private readonly combatPhysics: CombatPhysics;
  private readonly eventBus: GameEventBus;
  private readonly commandBuffer: ActionCommandBuffer;
  private readonly droppedItemPool: DroppedItemPool;
  private readonly worldInteractions: WorldInteractionController;

  /** Objetos reutilizados a cada frame (zero alocação / GC em update e render!) */
  private readonly zeroIntentScratch = new Vector2(0, 0);
  private readonly playerScreenScratch = new Vector2(0, 0);
  private readonly activeBuffColorsScratch: PotionColor[] = [];
  private readonly playerCombatantScratch: CombatantActor;

  // Estado de integridade / feedback físico do jogador no duelo (165 HP p/ duelos de ~1min30s)
  private readonly playerMaxHealth = 165;
  private playerHealth = 165;
  private playerDelayedHealth = 165;
  private playerHitCooldown = 0;
  private playerDamageFlash = 0;
  private playerStumbleTimer = 0;
  /** Impulso corporal breve para frente ao desferir socos agressivos / COMBO_PUNCH */
  private punchLungeVx = 0;
  private punchLungeVy = 0;
  private drinkGlugCooldown = 0;
  private speedWindCooldown = 0;
  private skidDustCooldown = 0;
  /** Temporizador e trava de disparo único para SHIELD_AUTO (gira 1× até o mouse mudar de ponto!) */
  private shieldAutoHoldTimer = 0;
  private shieldAutoLastSign = 0;
  private shieldAutoLocked = false;
  private shieldAutoLockMouseX = 0;
  private shieldAutoLockMouseY = 0;
  /** Canvas offscreen pré-renderizado 1× para Vinheta Periférica de Conforto (anti-tontura, 0 alocação/frame!) */
  private comfortVignetteCanvas: HTMLCanvasElement | null = null;
  /** Scratch de tela para ordenação 2.5D do oponente (zero alocação em render!) */
  private readonly oppScreenScratch = new Vector2(0, 0);

  // Camada presentation/ (Renderização, Pós-Processamento, Áudio e UI)
  private readonly camera: Camera2D;
  private readonly worldRenderer: WorldRenderer;
  private readonly stickmanRenderer: StickmanRenderer;
  private readonly sparkSystem: SparkSystem;
  private readonly screenShake: ScreenShake;
  private readonly soundEffects: SoundEffects;
  private readonly inventoryOverlay: InventoryOverlay;

  /** Dois corpos perturbam a grama ao vivo: Player [0] e Oponente [1] */
  private readonly grassDisturbers: GrassDisturber[] = [
    { x: 0, y: 0, vx: 0, vy: 0, radius: 34, intensity: 1 },
    { x: 240, y: -10, vx: 0, vy: 0, radius: 34, intensity: 1 },
  ];

  private overlayMode: OverlayMode = 'CLOSED';
  private overlayRoot: HTMLDivElement | null = null;
  private topHudEl: HTMLDivElement | null = null;
  private bottomSystemUiEl: HTMLDivElement | null = null;
  private hudStatusPill: HTMLSpanElement | null = null;
  private hudControlsHintPill: HTMLSpanElement | null = null;
  private staminaShellEl: HTMLDivElement | null = null;
  private staminaFillEl: HTMLDivElement | null = null;
  private potionBuffOrbs: Record<
    PotionColor,
    { root: HTMLDivElement; fill: HTMLDivElement }
  > | null = null;
  private leftHandChipEl: HTMLSpanElement | null = null;
  private rightHandChipEl: HTMLSpanElement | null = null;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;
  private unsubscribeInventory: (() => void) | null = null;
  private unsubscribeSettings: (() => void) | null = null;
  private unsubscribeEventBus: Array<() => void> = [];
  private hudSyncAccumulator = 0;
  private currentContext: ScreenContext | null = null;

  constructor(
    settings: GameSettings,
    input: InputManager,
    storage: StorageManager,
    appLifecycle: AppLifecycle,
  ) {
    this.settings = settings;
    this.input = input;
    this.storage = storage;
    this.appLifecycle = appLifecycle;

    this.world = new WorldMap();
    this.windField = new WindField();
    this.grassSimulation = new GrassSimulation();
    this.player = new Player(0, 0);
    this.opponent = new NpcEntity(
      'duel-opponent',
      new DuelistSwordShieldBehavior(),
      230,
      -10,
    );
    this.stamina = new StaminaSystem(160);
    this.potionEffects = new PotionEffectSystem();
    this.inventory = new InventorySystem();
    this.dualHands = new DualHandController(settings, this.stamina);
    this.dualHands.syncInventory(
      this.inventory.leftHandItem,
      this.inventory.rightHandItem,
    );
    this.bowController = new BowController();
    this.projectiles = new ProjectileSystem();
    this.combatPhysics = new CombatPhysics();
    this.eventBus = new GameEventBus();
    this.commandBuffer = new ActionCommandBuffer();
    this.droppedItemPool = new DroppedItemPool(64);
    this.worldInteractions = new WorldInteractionController(
      this.world,
      this.player,
      this.inventory,
      this.dualHands,
      this.droppedItemPool,
      this.eventBus,
    );
    this.opponent.setDropEquipmentHandler((kind, wx, wy, dx, dy) => {
      this.worldInteractions.spawnNpcDroppedEquipment(kind, wx, wy, dx, dy);
    });
    this.playerCombatantScratch = {
      id: 'local-player',
      handsInScreenSpace: true,
      position: this.player.position,
      velocity: this.player.velocity,
      crouchAmount: 0,
      leftHand: this.dualHands.leftHand,
      rightHand: this.dualHands.rightHand,
      stamina: this.stamina,
      health: this.playerHealth,
      maxHealth: this.playerMaxHealth,
      hitCooldown: 0,
      attackForceMultiplier: 1,
      damageMultiplier: 1,
      incomingDamageMultiplier: 1,
      unstoppableTrajectory: false,
      onDamaged: (_dmg, kx, ky) => {
        this.playerDamageFlash = 1.0;
        this.player.applyCombatRecoil(kx, ky, 'HIT', 1.0);
      },
      onBlocked: (kx, ky, intensity) => {
        this.player.applyCombatRecoil(kx, ky, 'BLOCK', intensity);
      },
      onExhaustedDisarm: (side) => {
        this.worldInteractions.dropHandByExhaustion(side);
      },
    };

    this.camera = new Camera2D();
    this.worldRenderer = new WorldRenderer(settings);
    this.stickmanRenderer = new StickmanRenderer();
    this.sparkSystem = new SparkSystem(settings);
    this.screenShake = new ScreenShake(settings);
    this.soundEffects = new SoundEffects(settings);
    this.inventoryOverlay = new InventoryOverlay(
      this.inventory,
      () => {
        if (this.currentContext) {
          this.setOverlayMode('CLOSED', this.currentContext);
        }
      },
      () => {
        this.eventBus.emit('player:chime', {});
      },
    );
  }

  public enter(context: ScreenContext): void {
    this.currentContext = context;
    this.overlayMode = 'CLOSED';
    this.hudSyncAccumulator = 0;

    // Restaura a última posição salva do jogador dentro dos limites do campo
    const lastSave = this.storage.loadPlayerSave();
    if (lastSave?.playerPosition) {
      this.player.position.set(lastSave.playerPosition.x, lastSave.playerPosition.y);
      this.world.clampPosition(this.player.position);
    } else {
      this.player.position.set(0, 0);
    }
    this.player.velocity.set(0, 0);
    this.player.locomotionState = 'IDLE';
    this.player.sprintMode = false;
    this.player.crouchAmount = 0;
    this.player.isCrouching = false;
    this.playerHealth = this.playerMaxHealth;
    this.playerDelayedHealth = this.playerMaxHealth;
    this.playerHitCooldown = 0;
    this.playerDamageFlash = 0;
    this.playerStumbleTimer = 0;
    this.punchLungeVx = 0;
    this.punchLungeVy = 0;
    this.stamina.current = this.stamina.max;
    this.stamina.exhausted = false;
    this.stamina.gripOverload = 0;
    this.stamina.dropSusceptibility = 1.0;
    this.stamina.regenMultiplier = 1.0;
    this.stamina.activeRegenPerSec = 0;
    this.potionEffects.clearAll();
    this.drinkGlugCooldown = 0;
    this.commandBuffer.clearAll();
    this.worldInteractions.reset();
    this.dualHands.releaseHands();
    this.bowController.reset();
    this.projectiles.clearAll();
    this.dualHands.syncInventory(
      this.inventory.leftHandItem,
      this.inventory.rightHandItem,
    );

    // Posiciona o oponente próximo ao jogador (a ~220px à direita) para duelo imediato!
    const oppStartX =
      this.player.position.x + 220 < this.world.maxWorldX - 90
        ? this.player.position.x + 220
        : this.player.position.x - 220;
    this.opponent.body.position.set(oppStartX, this.player.position.y - 10);
    this.opponent.health = this.opponent.maxHealth;
    this.opponent.delayedHealth = this.opponent.maxHealth;

    this.camera.snapTo(this.player.position);
    this.camera.snapYawToZero();
    this.shieldAutoHoldTimer = 0;
    this.shieldAutoLastSign = 0;
    this.shieldAutoLocked = false;

    this.unsubscribeInventory = this.inventory.subscribe(() => {
      this.dualHands.syncInventory(
        this.inventory.leftHandItem,
        this.inventory.rightHandItem,
      );
      this.syncHud();
    });

    // Conecta apresentação (faíscas, screen shake e SFX) ao Event Bus leve (Observer!)
    this.unsubscribeEventBus = [
      this.sparkSystem.bindToEventBus(this.eventBus),
      this.screenShake.bindToEventBus(this.eventBus),
      this.soundEffects.bindToEventBus(this.eventBus),
    ];

    this.input.consumeMouseFrame();
    this.input.consumeShiftToggle();
    this.input.consumeInventoryToggle();
    this.input.consumeDropTrigger();
    this.input.consumePickupTrigger();
    this.input.consumeWheelSteps();
    this.input.consumeMiddleClick();

    this.appLifecycle.setSaveDataProvider(() => ({
      playerPosition: {
        x: Math.round(this.player.position.x),
        y: Math.round(this.player.position.y),
      },
      dualMouseValidated: true,
    }));

    // HUD Superior (UI do sistema — ocultável ao vivo nas Configurações!)
    const hud = document.createElement('div');
    hud.className = 'hud-top-bar';
    hud.innerHTML = `
      <span class="hud-pill" id="hud-locomotion">ANDAR [Shift] · D → · 90° · Idle vivo</span>
      <span class="hud-pill" id="hud-controls-hint">WASD: Mover · Shift: Correr · Espaço/C: Agachar · E: Bolsa · Clique+Q: Dropar · ESC: Menu</span>
    `;
    context.uiLayer.appendChild(hud);
    this.topHudEl = hud;
    this.hudStatusPill = hud.querySelector<HTMLSpanElement>('#hud-locomotion');
    this.hudControlsHintPill = hud.querySelector<HTMLSpanElement>('#hud-controls-hint');

    // Barra Vertical Minimalista de Stamina no canto esquerdo (sempre visível e sem texto!)
    const staminaDock = document.createElement('div');
    staminaDock.className = 'stamina-vertical-dock';
    staminaDock.innerHTML = `
      <div class="stamina-vertical-shell" aria-label="Stamina">
        <div class="stamina-vertical-track">
          <div class="stamina-vertical-fill" id="stamina-fill"></div>
        </div>
      </div>
      <div class="potion-buffs-col" id="potion-buffs-col" aria-label="Efeitos de Poção"></div>
    `;
    context.uiLayer.appendChild(staminaDock);
    this.staminaShellEl = staminaDock.querySelector<HTMLDivElement>('.stamina-vertical-shell');
    this.staminaFillEl = staminaDock.querySelector<HTMLDivElement>('#stamina-fill');
    const buffsCol = staminaDock.querySelector<HTMLDivElement>('#potion-buffs-col');
    if (buffsCol) {
      // Pré-cria os 4 nós DOM de buff (ZERO innerHTML durante o combate ativo!)
      const makeOrb = (color: PotionColor): { root: HTMLDivElement; fill: HTMLDivElement } => {
        const root = document.createElement('div');
        root.className = 'potion-buff-orb';
        root.style.display = 'none';
        const fill = document.createElement('div');
        fill.className = 'potion-buff-orb-fill';
        fill.style.background = POTION_HEX[color].fill;
        root.appendChild(fill);
        buffsCol.appendChild(root);
        return { root, fill };
      };
      this.potionBuffOrbs = {
        blue: makeOrb('blue'),
        orange: makeOrb('orange'),
        red: makeOrb('red'),
        green: makeOrb('green'),
      };
    }

    // HUD Inferior das Duas Mãos (UI do sistema — ocultável ao vivo nas Configurações!)
    const bottomDock = document.createElement('div');
    bottomDock.className = 'hud-bottom-dock';
    bottomDock.innerHTML = `
      <div class="hands-hud-row">
        <span class="hand-chip" id="chip-left-hand"></span>
        <span class="hand-chip" id="chip-right-hand"></span>
      </div>
    `;
    context.uiLayer.appendChild(bottomDock);
    this.bottomSystemUiEl = bottomDock;

    this.leftHandChipEl = bottomDock.querySelector<HTMLSpanElement>('#chip-left-hand');
    this.rightHandChipEl = bottomDock.querySelector<HTMLSpanElement>('#chip-right-hand');

    const applySystemUiVisibility = (visible: boolean): void => {
      this.topHudEl?.classList.toggle('system-ui-hidden', !visible);
      this.bottomSystemUiEl?.classList.toggle('system-ui-hidden', !visible);
    };
    const syncControlsHint = (crouchKey: 'BOTH' | 'Space' | 'KeyC'): void => {
      if (!this.hudControlsHintPill) return;
      const crouchLabel =
        crouchKey === 'Space' ? 'Espaço' : crouchKey === 'KeyC' ? 'C' : 'Espaço/C';
      this.hudControlsHintPill.textContent =
        `WASD: Mover · Shift: Correr · ${crouchLabel}: Agachar · E: Bolsa · Clique+Q: Dropar · ESC: Menu`;
    };
    const initialSnap = this.settings.getSnapshot();
    applySystemUiVisibility(initialSnap.visuals.systemUi);
    syncControlsHint(initialSnap.crouchKey);
    this.unsubscribeSettings = this.settings.subscribe((snap) => {
      applySystemUiVisibility(snap.visuals.systemUi);
      syncControlsHint(snap.crouchKey);
    });

    this.syncHud();

    this.overlayRoot = document.createElement('div');
    context.uiLayer.appendChild(this.overlayRoot);

    this.keydownHandler = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }

      if (this.overlayMode === 'INVENTORY') {
        this.setOverlayMode('CLOSED', context);
      } else if (this.overlayMode === 'CLOSED') {
        this.setOverlayMode('ESC_MENU', context);
      } else if (this.overlayMode === 'ESC_SETTINGS') {
        this.setOverlayMode('ESC_MENU', context);
      } else {
        this.setOverlayMode('CLOSED', context);
      }
    };

    window.addEventListener('keydown', this.keydownHandler);
  }

  public exit(_context: ScreenContext): void {
    this.inventoryOverlay.unmount();
    this.unsubscribeInventory?.();
    this.unsubscribeInventory = null;
    this.unsubscribeSettings?.();
    this.unsubscribeSettings = null;
    for (const unsub of this.unsubscribeEventBus) unsub();
    this.unsubscribeEventBus = [];

    this.storage.savePlayerData({
      playerPosition: {
        x: Math.round(this.player.position.x),
        y: Math.round(this.player.position.y),
      },
      dualMouseValidated: true,
    });

    if (this.keydownHandler) {
      window.removeEventListener('keydown', this.keydownHandler);
      this.keydownHandler = null;
    }
    this.overlayRoot = null;
    this.topHudEl = null;
    this.bottomSystemUiEl = null;
    this.hudStatusPill = null;
    this.hudControlsHintPill = null;
    this.staminaShellEl = null;
    this.staminaFillEl = null;
    this.potionBuffOrbs = null;
    this.leftHandChipEl = null;
    this.rightHandChipEl = null;
    this.currentContext = null;
    this.overlayMode = 'CLOSED';
  }

  /**
   * Regra de Ouro (Tempo Real Absoluto):
   * Tudo continua vivo atrás de qualquer overlay (inclusive o oponente!).
   */
  public update(dt: number, context: ScreenContext): void {
    // 0. Converte triggers brutos do InputManager em Comandos com Input Buffering!
    this.commandBuffer.tick(dt);
    if (this.input.consumeInventoryToggle()) {
      this.commandBuffer.enqueue('TOGGLE_INVENTORY');
    }
    if (this.input.consumeShiftToggle()) {
      this.commandBuffer.enqueue('TOGGLE_SPRINT');
    }
    if (this.input.consumeDropTrigger()) {
      this.commandBuffer.enqueue('DROP_ACTIVE_HAND');
    }
    if (this.input.consumePickupTrigger()) {
      this.commandBuffer.enqueue('PICKUP_NEAREST');
    }

    if (this.commandBuffer.consume('TOGGLE_INVENTORY')) {
      if (this.overlayMode === 'CLOSED') {
        this.setOverlayMode('INVENTORY', context);
      } else if (this.overlayMode === 'INVENTORY') {
        this.setOverlayMode('CLOSED', context);
      }
    }

    const isPlayingActive = this.overlayMode === 'CLOSED';
    const settingsSnap = this.settings.getSnapshot();

    // Pack 4/13 — Controle da Câmera Orbital 2.5D (SCROLL / SHIELD_AUTO / OFF IHC)
    const wheelSteps = this.input.consumeWheelSteps();
    const middleClick = this.input.consumeMiddleClick();
    if (settingsSnap.cameraRotationMode === 'OFF') {
      // Acessibilidade IHC: trava suavemente no Norte (0°), zero rotação de tela!
      this.camera.resetYaw();
      this.shieldAutoHoldTimer = 0;
      this.shieldAutoLastSign = 0;
      this.shieldAutoLocked = false;
    } else if (isPlayingActive) {
      if (wheelSteps !== 0) {
        // Passo angular configurável nas Configurações (15° a 90°, padrão 45°)
        this.camera.rotateTargetBy(wheelSteps * settingsSnap.cameraRotationStepDeg * DEG);
        this.shieldAutoHoldTimer = 0;
      }
      if (middleClick) {
        this.camera.resetYaw();
        this.shieldAutoHoldTimer = 0;
      }

      if (settingsSnap.cameraRotationMode === 'SHIELD_AUTO') {
        // Predominância do Escudo (CORRIGIDO): dispara APENAS UMA VEZ enquanto o mouse
        // estiver parado naquele ponto — só libera nova rotação quando o jogador solta o
        // escudo ou move o mouse claramente (> 38px) para outro ponto!
        const lh = this.dualHands.leftHand;
        const rh = this.dualHands.rightHand;
        const activeShield =
          lh.equippedItem === 'SHIELD' && lh.isActive
            ? lh
            : rh.equippedItem === 'SHIELD' && rh.isActive
              ? rh
              : null;

        if (!activeShield) {
          this.shieldAutoHoldTimer = 0;
          this.shieldAutoLastSign = 0;
          this.shieldAutoLocked = false;
        } else {
          const curMouseX = this.input.mouseScreenPos.x;
          const curMouseY = this.input.mouseScreenPos.y;

          if (this.shieldAutoLocked) {
            // Permanece travado enquanto o mouse continuar parado na mesma região!
            const movedDist = Math.hypot(
              curMouseX - this.shieldAutoLockMouseX,
              curMouseY - this.shieldAutoLockMouseY,
            );
            const sinA = Math.sin(activeShield.itemAngle);
            if (movedDist > 38 || Math.abs(sinA) < 0.55) {
              this.shieldAutoLocked = false;
              this.shieldAutoHoldTimer = 0;
              this.shieldAutoLastSign = 0;
            }
          } else {
            const sinA = Math.sin(activeShield.itemAngle);
            if (Math.abs(sinA) > 0.72) {
              const verticalSign = sinA < 0 ? -1 : 1;
              if (verticalSign === this.shieldAutoLastSign) {
                this.shieldAutoHoldTimer += dt;
                if (this.shieldAutoHoldTimer >= 0.45) {
                  this.camera.rotateTargetBy(verticalSign * 90 * DEG);
                  // Trava imediatamente até o mouse se mover para outro ponto ou soltar!
                  this.shieldAutoLocked = true;
                  this.shieldAutoLockMouseX = curMouseX;
                  this.shieldAutoLockMouseY = curMouseY;
                  this.shieldAutoHoldTimer = 0;
                }
              } else {
                this.shieldAutoLastSign = verticalSign;
                this.shieldAutoHoldTimer = 0;
              }
            } else {
              this.shieldAutoHoldTimer = 0;
              this.shieldAutoLastSign = 0;
            }
          }
        }
      } else {
        this.shieldAutoLocked = false;
      }
    }

    const intent = isPlayingActive
      ? this.input.getMovementIntent()
      : this.zeroIntentScratch.set(0, 0);

    // Converte intenção WASD da Tela -> Mundo conforme rotação atual da câmera orbital
    if (this.camera.yaw !== 0 && (intent.x !== 0 || intent.y !== 0)) {
      const c = this.camera.getCosYaw();
      const s = this.camera.getSinYaw();
      const ix = intent.x;
      const iy = intent.y;
      intent.set(ix * c - iy * s, ix * s + iy * c);
    }

    // Leve perturbação de passo se o oponente encostou por trás/por baixo!
    this.playerStumbleTimer = Math.max(0, this.playerStumbleTimer - dt);
    if (this.playerStumbleTimer > 0) {
      intent.scaleInPlace(0.45);
    }

    // Etapa 6.6 / 6.9.3: Atualiza timers dos buffs de poção e sincroniza multiplicadores!
    this.potionEffects.update(dt);
    const buffMods = this.potionEffects.getModifiers();
    this.stamina.dropSusceptibility = buffMods.dropSusceptibility;
    this.stamina.regenMultiplier = buffMods.staminaRegenMultiplier;
    this.stamina.activeRegenPerSec = buffMods.activeStaminaRegenPerSec;
    const effectiveMaxHealth = this.playerMaxHealth + buffMods.maxHealthBonus;
    if (this.playerHealth > effectiveMaxHealth) {
      this.playerHealth = effectiveMaxHealth;
    }

    this.playerDamageFlash = Math.max(0, this.playerDamageFlash - dt * 3.8);
    // Luta em tempo real: Regeneração de Vitalidade (Verde) vs Dreno de Sobrecarga (> 3 doses)!
    const basePassiveRegen =
      this.playerHitCooldown <= 0 && buffMods.overdoseHealthDrainPerSec <= 0 ? 3.2 : 0;
    const netHpDelta =
      (basePassiveRegen +
        buffMods.bonusHealthRegenPerSec -
        buffMods.overdoseHealthDrainPerSec) *
      dt;

    if (netHpDelta > 0 && this.playerHealth < effectiveMaxHealth) {
      this.playerHealth = Math.min(effectiveMaxHealth, this.playerHealth + netHpDelta);
    } else if (netHpDelta < 0 && this.playerHealth > OVERDOSE_MIN_HP) {
      // Dreno de sobrecarga NUNCA mata: derruba até 7 HP (1 soco especial finaliza!)
      this.playerHealth = Math.max(OVERDOSE_MIN_HP, this.playerHealth + netHpDelta);
    }

    // Trilha amarela de dano recente do jogador (acompanha curas instantaneamente, recua suave ao levar dano)
    if (this.playerDelayedHealth > this.playerHealth) {
      this.playerDelayedHealth = Math.max(
        this.playerHealth,
        this.playerDelayedHealth - 46 * dt,
      );
    } else {
      this.playerDelayedHealth = this.playerHealth;
    }

    // Clique único em Shift (com Input Buffering!) alterna ANDAR <-> CORRER
    if (isPlayingActive && this.commandBuffer.hasPending('TOGGLE_SPRINT')) {
      if (this.player.sprintMode || !this.stamina.exhausted) {
        this.commandBuffer.consume('TOGGLE_SPRINT');
        this.player.toggleSprintMode();
      }
    }

    // Etapa 6.1: CORRER consome stamina continuamente; se zerar, força voltar para Caminhada!
    const isRunningFast =
      this.player.locomotionState === 'SPRINT_LAUNCH' ||
      this.player.locomotionState === 'SPRINT' ||
      this.player.locomotionState === 'ACCEL' ||
      this.player.locomotionState === 'SKID_TURN' ||
      this.player.locomotionState === 'PIVOT_3D';

    if (isRunningFast) {
      const isExplosiveTurn =
        this.player.locomotionState === 'SKID_TURN' ||
        this.player.locomotionState === 'PIVOT_3D';
      const sprintDrain = (isExplosiveTurn ? 18.0 : 12.5) * dt;
      this.stamina.consume(sprintDrain);
    }

    if (this.stamina.exhausted && this.player.sprintMode) {
      this.player.sprintMode = false;
    }

    const viewportW = context.canvas.clientWidth;
    const viewportH = context.canvas.clientHeight;
    const mouse = this.input.consumeMouseFrame();

    const playerScreen = this.camera.worldToScreenInto(
      this.player.position.x,
      this.player.position.y,
      viewportW,
      viewportH,
      this.playerScreenScratch,
    );

    if (isPlayingActive && this.commandBuffer.consume('DROP_ACTIVE_HAND')) {
      this.worldInteractions.dropFromActiveHands(mouse.leftDown, mouse.rightDown);
    }

    // Input Buffering em [F]: se apertou 160ms antes de encostar no drop, pega automaticamente!
    if (isPlayingActive && this.commandBuffer.hasPending('PICKUP_NEAREST')) {
      if (this.worldInteractions.tryPickupNearest()) {
        this.commandBuffer.consume('PICKUP_NEAREST');
      }
    }

    // 1. Atualiza as Duas Mãos e Stamina do jogador (inclui corrida, agachar, poções e combo de socos!)
    const crouchDown =
      isPlayingActive && this.input.isCrouchDown(this.settings.getSnapshot().crouchKey);
    this.drinkGlugCooldown = Math.max(0, this.drinkGlugCooldown - dt);

    const hasBowEquipped =
      this.dualHands.leftHand.equippedItem === 'BOW' ||
      this.dualHands.rightHand.equippedItem === 'BOW';
    const bowActiveOrUnloading = hasBowEquipped || this.bowController.isUnloading();

    if (isPlayingActive && bowActiveOrUnloading) {
      // Pack 3/13 — Controle EXCLUSIVO do Arco Curvo (ZERO dupla ação com DualHandController!)
      const visualPlayerYaw =
        this.camera.yaw === 0
          ? this.player.yaw
          : positiveMod(this.player.yaw - this.camera.yaw, TAU);
      const facingSign: 1 | -1 = Math.sin(visualPlayerYaw) >= 0 ? 1 : -1;
      const bowStep = this.bowController.update(
        dt,
        this.dualHands.leftHand,
        this.dualHands.rightHand,
        this.inventory.leftHandItem,
        this.inventory.rightHandItem,
        this.inventory,
        {
          cursorRelPlayerScreenX: mouse.screenX - playerScreen.x,
          cursorRelPlayerScreenY: mouse.screenY - playerScreen.y,
          mouseDeltaScreenX: mouse.deltaX,
          mouseDeltaScreenY: mouse.deltaY,
          leftDown: mouse.leftDown,
          rightDown: mouse.rightDown,
          leftJustPressed: mouse.leftJustPressed,
          rightJustPressed: mouse.rightJustPressed,
          leftJustReleased: mouse.leftJustReleased,
          rightJustReleased: mouse.rightJustReleased,
        },
        this.stamina,
        facingSign,
        this.settings.getSnapshot().bowDrawDirection,
      );
      this.stamina.update(dt, isRunningFast || bowStep.isDrawing);

      if (bowStep.pulledFromQuiver || bowStep.returnedToQuiver) {
        this.eventBus.emit('player:pickup', {});
      }
      if (bowStep.nockLockedCount > 0) {
        this.eventBus.emit('player:bowNock', { ammoCount: bowStep.nockLockedCount });
      }
      if (bowStep.firedShot) {
        const shot = bowStep.firedShot;
        const cCam = this.camera.getCosYaw();
        const sCam = this.camera.getSinYaw();
        const worldOffX =
          this.camera.yaw === 0
            ? shot.originOffsetX
            : shot.originOffsetX * cCam - shot.originOffsetY * sCam;
        const worldOffY =
          this.camera.yaw === 0
            ? shot.originOffsetY
            : shot.originOffsetX * sCam + shot.originOffsetY * cCam;
        const worldAimAngle = shot.aimAngle + this.camera.yaw;
        const originX = this.player.position.x + worldOffX;
        const originY = this.player.position.y + worldOffY;

        if (shot.kind === 'ARROW') {
          this.projectiles.spawnArrowVolley(
            'local-player',
            originX,
            originY,
            worldAimAngle,
            shot.tension,
            shot.count,
            shot.spreadTotalRad,
            buffMods.damageMultiplier,
          );
        } else if (shot.kind === 'POTION') {
          if (shot.consumedSupportSide) {
            this.inventory.dropFromHand(shot.consumedSupportSide);
          }
          this.projectiles.spawnPotionShot(
            'local-player',
            originX,
            originY,
            worldAimAngle,
            shot.tension,
            shot.potionColor ?? 'green',
            shot.potionPalette,
          );
        } else if (shot.kind === 'SWORD' && shot.consumedSupportSide) {
          const launchedSword = this.inventory.dropFromHand(shot.consumedSupportSide);
          if (launchedSword) {
            this.projectiles.spawnSwordShot(
              'local-player',
              originX,
              originY,
              worldAimAngle,
              shot.tension,
              launchedSword,
              buffMods.damageMultiplier,
            );
          }
        }
        this.eventBus.emit('player:bowTwang', {
          tension: shot.tension,
          isHeavy: shot.kind === 'SWORD',
        });
      }
    } else if (isPlayingActive) {
      // Limpa qualquer estado residual do arco caso o jogador acabou de desequipá-lo
      if (this.bowController.phase !== 'EMPTY') {
        this.bowController.update(
          dt,
          this.dualHands.leftHand,
          this.dualHands.rightHand,
          this.inventory.leftHandItem,
          this.inventory.rightHandItem,
          this.inventory,
          {
            cursorRelPlayerScreenX: 0,
            cursorRelPlayerScreenY: 0,
            mouseDeltaScreenX: 0,
            mouseDeltaScreenY: 0,
            leftDown: false,
            rightDown: false,
            leftJustPressed: false,
            rightJustPressed: false,
            leftJustReleased: false,
            rightJustReleased: false,
          },
          this.stamina,
          1,
          this.settings.getSnapshot().bowDrawDirection,
        );
      }

      const handStep = this.dualHands.update(
        dt,
        {
          cursorRelPlayerScreenX: mouse.screenX - playerScreen.x,
          cursorRelPlayerScreenY: mouse.screenY - playerScreen.y,
          mouseDeltaScreenX: mouse.deltaX,
          mouseDeltaScreenY: mouse.deltaY,
          leftDown: mouse.leftDown,
          rightDown: mouse.rightDown,
          leftJustPressed: mouse.leftJustPressed,
          rightJustPressed: mouse.rightJustPressed,
          leftJustReleased: mouse.leftJustReleased,
          rightJustReleased: mouse.rightJustReleased,
        },
        isRunningFast,
        this.player.crouchAmount,
        buffMods.handSpeedMultiplier,
      );

      // Etapa 6.6: sincroniza nível do líquido e ativa o efeito ao beber completamente!
      for (const fillUpdate of handStep.potionFillUpdates) {
        this.inventory.setHandPotionFill(fillUpdate.side, fillUpdate.fill);
      }
      if (handStep.isDrinkingAny && this.drinkGlugCooldown <= 0) {
        this.eventBus.emit('player:drinkGlug', undefined);
        this.drinkGlugCooldown = 0.3;
      }
      for (const drunk of handStep.consumedPotions) {
        this.inventory.setHandPotionFill(drunk.side, 0);
        this.potionEffects.applyFormula(drunk.formula);
        this.eventBus.emit('player:chime', { color: drunk.color });

        // Se a fórmula contém Verde (Vitalidade), concede surto imediato proporcional à dose!
        const greenDose = drunk.formula.green ?? 0;
        if (greenDose > 0) {
          const newMax = this.playerMaxHealth + greenDose * 45;
          this.playerHealth = Math.min(newMax, this.playerHealth + 50 * greenDose);
          this.stamina.current = this.stamina.max;
          this.stamina.exhausted = false;
          this.stamina.gripOverload = 0;
        }
      }

      // Etapa 6.3: impulso atlético à frente ao socar (ainda mais explosivo no COMBO_PUNCH!)
      if (handStep.punchBodyLungeX !== 0 || handStep.punchBodyLungeY !== 0) {
        if (this.camera.yaw === 0) {
          this.punchLungeVx += handStep.punchBodyLungeX;
          this.punchLungeVy += handStep.punchBodyLungeY;
        } else {
          const cCam = this.camera.getCosYaw();
          const sCam = this.camera.getSinYaw();
          this.punchLungeVx +=
            handStep.punchBodyLungeX * cCam - handStep.punchBodyLungeY * sCam;
          this.punchLungeVy +=
            handStep.punchBodyLungeX * sCam + handStep.punchBodyLungeY * cCam;
        }
      }
      if (handStep.triggeredComboPunch) {
        this.eventBus.emit('player:punchSnap', { isCombo: true });
      } else if (handStep.triggeredPunch) {
        this.eventBus.emit('player:punchSnap', { isCombo: false });
      }

      // Etapa 6.1 refinada: feedback progressivo de screen shake ao longo dos 5s de fadiga!
      if (
        handStep.isPushingWhileExhausted &&
        this.stamina.exhausted &&
        this.stamina.gripOverload > 0.03
      ) {
        const fatigueTrauma = 0.16 + this.stamina.gripOverload * 0.48;
        this.screenShake.applySustainedFloor(fatigueTrauma);
      }

      // Etapa 6.1: após >= 5s exigindo sem stamina, a mão cede e solta a arma/escudo!
      for (const droppedSide of handStep.exhaustionDroppedSides) {
        this.worldInteractions.dropHandByExhaustion(droppedSide);
      }
    } else if (bowActiveOrUnloading || this.bowController.phase !== 'EMPTY') {
      // Mesmo com o Inventário aberto (tempo real!), relaxa o arco e executa UNLOAD_SEQUENCE
      // devolvendo as flechas uma por uma à aljava se o arco acabou de ser guardado na bolsa!
      const facingSign: 1 | -1 = Math.sin(this.player.yaw) >= 0 ? 1 : -1;
      const bowStep = this.bowController.update(
        dt,
        this.dualHands.leftHand,
        this.dualHands.rightHand,
        this.inventory.leftHandItem,
        this.inventory.rightHandItem,
        this.inventory,
        {
          cursorRelPlayerScreenX: 0,
          cursorRelPlayerScreenY: 0,
          mouseDeltaScreenX: 0,
          mouseDeltaScreenY: 0,
          leftDown: false,
          rightDown: false,
          leftJustPressed: false,
          rightJustPressed: false,
          leftJustReleased: false,
          rightJustReleased: false,
        },
        this.stamina,
        facingSign,
        this.settings.getSnapshot().bowDrawDirection,
      );
      if (bowStep.returnedToQuiver) {
        this.eventBus.emit('player:pickup', {});
      }
      this.stamina.update(dt, isRunningFast);
    } else {
      this.dualHands.releaseHands();
      this.dualHands.update(
        dt,
        {
          cursorRelPlayerScreenX: 0,
          cursorRelPlayerScreenY: 0,
          mouseDeltaScreenX: 0,
          mouseDeltaScreenY: 0,
          leftDown: false,
          rightDown: false,
          leftJustPressed: false,
          rightJustPressed: false,
          leftJustReleased: false,
          rightJustReleased: false,
        },
        isRunningFast,
      );
    }

    // 2. Mira 3D da Base de Guarda Parado
    const scale = LOCOMOTION_CONSTANTS.RENDER_SCALE;
    const relXProto = (mouse.screenX - playerScreen.x) / scale;
    const relYProto = (mouse.screenY - playerScreen.y) / scale + 112;
    const zEst = -relYProto / Math.max(0.35, CAM_PITCH_SIN);
    const aimYaw = positiveMod(Math.atan2(relXProto, zEst) + this.camera.yaw, TAU);
    const aimElev = clamp(-relYProto / 150, -0.45, 0.55);

    const rh = this.dualHands.rightHand;
    const lh = this.dualHands.leftHand;
    const engaged = isPlayingActive && (mouse.leftDown || mouse.rightDown);
    const thrustBoost =
      rh.motionMode === 'THRUST' ||
      rh.motionMode === 'FRENETIC' ||
      rh.motionMode === 'COMBO_PUNCH'
        ? 1.0
        : rh.motionMode === 'SWING' ||
            rh.motionMode === 'PUNCH' ||
            lh.motionMode === 'PUNCH'
          ? 0.85
          : engaged
            ? clamp(0.45 + Math.max(rh.intensity, lh.intensity) * 0.55, 0.45, 0.95)
            : 0;

    const guardInput: PlayerGuardInput = {
      shieldActive: isPlayingActive && mouse.leftDown,
      swordActive: isPlayingActive && mouse.rightDown,
      aimYaw,
      aimElev,
      thrustIntensity: thrustBoost,
    };

    // 3. Atualiza locomoção (com Agachar e Poção Azul de Velocidade!) do Player e do Oponente
    this.player.update(dt, intent, this.world, guardInput, crouchDown, buffMods.moveSpeedMultiplier);

    // Pack 2/13 — Estouro sônico no arranque + tremor + rastro leve de vento + poeira de frenagem longa!
    const sonicIntensity = this.player.consumeSonicLaunchTrigger();
    if (sonicIntensity > 0) {
      this.eventBus.emit('player:sonicBoom', {
        worldX: this.player.position.x,
        worldY: this.player.position.y,
        dirX: Math.sin(this.player.yaw),
        dirY: -Math.cos(this.player.yaw),
        intensity: sonicIntensity,
      });
    }

    this.speedWindCooldown = Math.max(0, this.speedWindCooldown - dt);
    this.skidDustCooldown = Math.max(0, this.skidDustCooldown - dt);

    if (this.player.superSpeedFactor > 0.08) {
      // Micro-tremor de alta velocidade na câmera (respeita toggle Screen Shake nas Configurações!)
      this.screenShake.applySustainedFloor(0.05 + this.player.superSpeedFactor * 0.14);

      if (this.speedWindCooldown <= 0) {
        const speedLen = this.player.velocity.length() || 1;
        this.sparkSystem.emitSpeedWindStreak(
          this.player.position.x,
          this.player.position.y,
          this.player.velocity.x / speedLen,
          this.player.velocity.y / speedLen,
          this.player.superSpeedFactor,
        );
        this.speedWindCooldown = 0.045 - this.player.superSpeedFactor * 0.015;
      }
    }

    if (
      (this.player.locomotionState === 'STOP_DECEL' ||
        this.player.locomotionState === 'SKID_TURN') &&
      this.player.stopInertiaMult > 1.12 &&
      this.skidDustCooldown <= 0
    ) {
      const speedLen = this.player.velocity.length() || 1;
      this.sparkSystem.emitBrakingSkidDust(
        this.player.position.x,
        this.player.position.y,
        this.player.velocity.x / speedLen,
        this.player.velocity.y / speedLen,
      );
      this.skidDustCooldown = 0.04;
    }

    // Aplica impulso corporal breve de soco (decaimento rápido e orgânico!)
    if (Math.hypot(this.punchLungeVx, this.punchLungeVy) > 1.5) {
      this.player.position.x += this.punchLungeVx * dt;
      this.player.position.y += this.punchLungeVy * dt;
      const decay = Math.exp(-12.5 * dt);
      this.punchLungeVx *= decay;
      this.punchLungeVy *= decay;
    } else {
      this.punchLungeVx = 0;
      this.punchLungeVy = 0;
    }

    this.opponent.update(dt, this.player.position, this.world);

    // 4. Física de Corpos Sólidos (não atravessáveis + perturbação por trás/baixo!)
    resolveSolidBodyCollision(
      {
        position: this.player.position,
        velocity: this.player.velocity,
        yaw: this.player.yaw,
        bodyRadius: SOLID_BODY_RADIUS,
        onStepDisturbed: () => {
          this.playerStumbleTimer = 0.24;
        },
      },
      {
        position: this.opponent.body.position,
        velocity: this.opponent.body.velocity,
        yaw: this.opponent.body.yaw,
        bodyRadius: SOLID_BODY_RADIUS,
        onStepDisturbed: () => {
          this.opponent.onStepDisturbed();
        },
      },
    );
    this.world.clampPosition(this.player.position);
    this.world.clampPosition(this.opponent.body.position);

    // 5. Física de Combate: Choque Espada×Espada, Bloqueio de Escudo e Acertos!
    const playerCombatant = this.playerCombatantScratch;
    playerCombatant.crouchAmount = this.player.crouchAmount;
    playerCombatant.health = this.playerHealth;
    playerCombatant.maxHealth = effectiveMaxHealth;
    playerCombatant.hitCooldown = this.playerHitCooldown;
    playerCombatant.attackForceMultiplier = buffMods.attackForceMultiplier;
    playerCombatant.damageMultiplier = buffMods.damageMultiplier;
    playerCombatant.incomingDamageMultiplier = buffMods.incomingDamageMultiplier;
    playerCombatant.unstoppableTrajectory = buffMods.unstoppableTrajectory;
    const opponentCombatant = this.opponent.asCombatant();

    const combatEvents = this.combatPhysics.stepDuel(
      dt,
      playerCombatant,
      opponentCombatant,
      this.camera.yaw,
    );

    // Pack 3/13 — Atualiza projéteis do Arco Curvo (flechas, poções e espadas lançadas!)
    const projEvents = this.projectiles.update(
      dt,
      this.world,
      [playerCombatant, opponentCombatant],
      {
        onPotionSplash: (x, y, color) => {
          this.eventBus.emit('world:plantCut', { worldX: x, worldY: y, color });
          this.eventBus.emit('player:chime', { color });
        },
        onSwordLanded: (item, x, y, dirX, dirY) => {
          this.droppedItemPool.acquire(item, x, y, dirX, dirY);
        },
      },
    );

    this.playerHealth = playerCombatant.health;
    this.playerHitCooldown = playerCombatant.hitCooldown;
    if (this.playerHealth <= 0) {
      // Sem tela de "game over" definitivo: recupera fôlego após breve recuo
      this.playerHealth = this.playerMaxHealth;
    }
    this.opponent.applyCombatantSync(opponentCombatant);

    // Emite os eventos puros de combate no Event Bus (SparkSystem, ScreenShake e SoundEffects escutam!)
    for (let i = 0; i < combatEvents.length; i++) {
      this.eventBus.emit('combat:event', combatEvents[i]);
    }
    for (let i = 0; i < projEvents.length; i++) {
      this.eventBus.emit('combat:event', projEvents[i]);
    }

    // 6. Delega flora cortável, lago, pool de drops e esticada vazia ao WorldInteractionController!
    this.worldInteractions.update(dt, isPlayingActive);

    this.sparkSystem.update(dt);
    this.screenShake.update(dt);
    this.camera.follow(
      this.player.position,
      dt,
      viewportW,
      viewportH,
      this.world,
      settingsSnap.cameraRotationSmoothness,
    );

    // Garante carregamento preguiçoso (lazy) dos chunks visíveis + vizinhos imediatos
    this.world.ensureChunksInRect(
      this.camera.position.x - viewportW * 0.75,
      this.camera.position.y - viewportH * 0.75,
      this.camera.position.x + viewportW * 0.75,
      this.camera.position.y + viewportH * 0.75,
    );

    this.windField.update(dt, this.world, this.camera.position.x, this.camera.position.y);

    const isPlayerSkidding =
      this.player.locomotionState === 'SKID_TURN' ||
      this.player.locomotionState === 'PIVOT_3D';

    const dPlayer = this.grassDisturbers[0];
    dPlayer.x = this.player.position.x;
    dPlayer.y = this.player.position.y;
    dPlayer.vx = this.player.velocity.x;
    dPlayer.vy = this.player.velocity.y;
    dPlayer.radius = isPlayerSkidding ? 44 : 34;
    dPlayer.intensity = isPlayerSkidding ? 1.65 : 1.0;

    const dOpp = this.grassDisturbers[1];
    dOpp.x = this.opponent.body.position.x;
    dOpp.y = this.opponent.body.position.y;
    dOpp.vx = this.opponent.body.velocity.x;
    dOpp.vy = this.opponent.body.velocity.y;
    dOpp.radius = 34;
    dOpp.intensity = 1.0;

    const { visuals } = this.settings.getSnapshot();
    this.grassSimulation.update(
      dt,
      this.world,
      this.windField,
      this.grassDisturbers,
      visuals.grassMotion,
      this.camera.position.x,
      this.camera.position.y,
      viewportW,
      viewportH,
    );

    this.worldRenderer.update(dt);

    // 7. Sincroniza HUD (~20Hz)
    this.hudSyncAccumulator += dt;
    if (this.hudSyncAccumulator >= 0.05) {
      this.hudSyncAccumulator = 0;
      this.syncHud();
    }
  }

  public render(context: ScreenContext): void {
    const { ctx, canvas } = context;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const playerScr = this.camera.worldToScreenInto(
      this.player.position.x,
      this.player.position.y,
      width,
      height,
      this.playerScreenScratch,
    );
    const oppScr = this.camera.worldToScreenInto(
      this.opponent.body.position.x,
      this.opponent.body.position.y,
      width,
      height,
      this.oppScreenScratch,
    );
    const splitScreenY = Math.max(playerScr.y, oppScr.y) + 3;

    ctx.save();
    // Aplica Screen Shake (vibração de tela desativável nas Configurações!)
    ctx.translate(this.screenShake.offsetX, this.screenShake.offsetY);

    // Camada 1: chão verde suave + grama e flores ATRÁS dos duelistas
    this.worldRenderer.renderBackLayer(ctx, width, height, this.camera, this.world, splitScreenY);

    // Camada 1.2: 2 círculos concêntricos no chão (APENAS quando o Arco Curvo está equipado!)
    const hasBowEquipped =
      this.dualHands.leftHand.equippedItem === 'BOW' ||
      this.dualHands.rightHand.equippedItem === 'BOW';
    if (hasBowEquipped) {
      this.worldRenderer.renderBowRangeCircles(
        ctx,
        width,
        height,
        this.camera,
        this.player.position.x,
        this.player.position.y,
        this.bowController.drawTension,
        this.settings.getSnapshot().bowDrawDirection,
      );
    }

    // Camada 1.5: itens dropados fisicamente no chão (Object Pool)
    const nearest =
      this.overlayMode === 'CLOSED'
        ? this.worldInteractions.findNearestDroppedItem()
        : null;
    this.worldRenderer.renderDroppedItems(
      ctx,
      width,
      height,
      this.camera,
      this.droppedItemPool.activeItems,
      nearest,
    );

    // Camada 2: Jogador e Oponente ordenados por profundidade Y (2.5D natural!)
    const activeMods = this.potionEffects.getModifiers();
    const effectivePlayerMaxHp = this.playerMaxHealth + activeMods.maxHealthBonus;
    this.activeBuffColorsScratch.length = 0;
    for (let i = 0; i < activeMods.activeBuffs.length; i++) {
      this.activeBuffColorsScratch.push(activeMods.activeBuffs[i].color);
    }

    const drawPlayer = (): void => {
      this.stickmanRenderer.render(
        ctx,
        width,
        height,
        this.camera,
        this.player,
        { leftHand: this.dualHands.leftHand, rightHand: this.dualHands.rightHand },
        {
          baseRgb: [17, 17, 19],
          damageFlash: this.playerDamageFlash,
          healthRatio: this.playerHealth / effectivePlayerMaxHp,
          delayedHealthRatio: this.playerDelayedHealth / effectivePlayerMaxHp,
          activeBuffColors: this.activeBuffColorsScratch,
          toxicSpasmActive: activeMods.isToxicSpasmActive,
          quiverArrowCount: this.inventory.hasEquippedQuiver()
            ? this.inventory.getQuiverArrowCount()
            : undefined,
          quiverMaxArrows: this.inventory.getQuiverMaxArrows(),
        },
      );
    };

    const drawOpponent = (): void => {
      this.stickmanRenderer.render(
        ctx,
        width,
        height,
        this.camera,
        this.opponent.body,
        { leftHand: this.opponent.leftHand, rightHand: this.opponent.rightHand },
        {
          baseRgb: [40, 18, 22],
          damageFlash: this.opponent.damageFlash,
          healthRatio: this.opponent.health / this.opponent.maxHealth,
          delayedHealthRatio: this.opponent.delayedHealth / this.opponent.maxHealth,
          isOpponent: true,
        },
      );
    };

    if (playerScr.y <= oppScr.y) {
      drawPlayer();
      drawOpponent();
    } else {
      drawOpponent();
      drawPlayer();
    }

    // Camada 3: grama e flores À FRENTE dos pés + rajadas de vento reais
    this.worldRenderer.renderForegroundLayer(
      ctx,
      width,
      height,
      this.camera,
      this.world,
      this.windField,
      splitScreenY,
    );

    // Camada 3.5: projéteis ativos do Arco Curvo (flechas voando/fincadas, poções e espadas!)
    this.worldRenderer.renderProjectiles(
      ctx,
      width,
      height,
      this.camera,
      this.projectiles.pool,
    );

    // Camada 4: faíscas de fogo e clarões de choque de espada (por cima de tudo!)
    this.sparkSystem.render(ctx, width, height, this.camera);

    ctx.restore();

    // Camada 5 (Protocolos Anti-Tontura em espaço fixo de tela — fora do Screen Shake!):
    // 5A. Vinheta Periférica de Conforto (reduz fluxo óptico periférico / vection durante o giro;
    //     ZERO draw calls quando a câmera está parada!)
    const rotIntensity = this.camera.getRotationIntensity();
    if (rotIntensity > 0.01 && this.settings.getSnapshot().visuals.cameraComfortVignette) {
      ctx.save();
      ctx.globalAlpha = rotIntensity * 0.78;
      ctx.drawImage(this.getComfortVignetteCanvas(), 0, 0, width, height);
      ctx.restore();
    }

    // 5B. Mini Bússola Norte fixa (âncora espacial de referência quando a câmera sai de 0°)
    if (this.camera.yaw !== 0 || rotIntensity > 0.02) {
      this.drawCameraCompass(ctx, width - 38, 72);
    }
  }

  private getComfortVignetteCanvas(): HTMLCanvasElement {
    if (this.comfortVignetteCanvas) {
      return this.comfortVignetteCanvas;
    }
    const off = document.createElement('canvas');
    off.width = 256;
    off.height = 256;
    const g = off.getContext('2d');
    if (g) {
      const grad = g.createRadialGradient(128, 128, 58, 128, 128, 148);
      grad.addColorStop(0, 'rgba(14, 22, 14, 0)');
      grad.addColorStop(0.55, 'rgba(14, 22, 14, 0.06)');
      grad.addColorStop(0.84, 'rgba(14, 22, 14, 0.30)');
      grad.addColorStop(1, 'rgba(14, 22, 14, 0.62)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 256, 256);
    }
    this.comfortVignetteCanvas = off;
    return off;
  }

  private drawCameraCompass(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
    ctx.save();
    ctx.translate(cx, cy);

    // Anel discreto de referência espacial
    ctx.fillStyle = 'rgba(24, 30, 22, 0.56)';
    ctx.strokeStyle = 'rgba(232, 224, 202, 0.52)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, 17, 0, TAU);
    ctx.fill();
    ctx.stroke();

    // Agulha apontando sempre para o Norte real (0° do mundo)
    ctx.rotate(-this.camera.yaw);
    ctx.fillStyle = '#d9483b';
    ctx.beginPath();
    ctx.moveTo(0, -13);
    ctx.lineTo(4.2, -1);
    ctx.lineTo(-4.2, -1);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = 'rgba(232, 224, 202, 0.72)';
    ctx.beginPath();
    ctx.moveTo(0, 11);
    ctx.lineTo(3.4, 1);
    ctx.lineTo(-3.4, 1);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }

  private syncHud(): void {
    if (this.hudStatusPill) {
      const nearLake = this.world.isNearLakeShore(
        this.player.position.x,
        this.player.position.y,
        62,
      );
      const holdingEmptyBottle =
        this.dualHands.leftHand.equippedItem === 'BOTTLE_EMPTY' ||
        this.dualHands.rightHand.equippedItem === 'BOTTLE_EMPTY';
      const lakeHint =
        nearLake && holdingEmptyBottle
          ? ' · Lago: Agache + clique p/ baixo p/ encher'
          : '';
      const modeTag = this.player.isCrouching
        ? 'AGACHADO'
        : this.player.sprintMode
          ? 'CORRER [Shift]'
          : 'ANDAR [Shift]';
      const speedPct = Math.round(
        (this.player.velocity.length() / LOCOMOTION_CONSTANTS.MAX_SPEED) * 100,
      );
      const regionIdx = this.world.getRegionAt(this.player.position.x, this.player.position.y);
      const chunkX = this.world.worldToChunkX(this.player.position.x);
      const chunkY = this.world.worldToChunkY(this.player.position.y);
      const camDeg = Math.round(positiveMod(this.camera.yaw / DEG, 360)) % 360;
      const camTag = camDeg !== 0 ? ` · Câm ${camDeg}°` : '';
      this.hudStatusPill.textContent =
        `Região ${regionIdx} (${chunkX},${chunkY}) · ${modeTag} · ${this.player.getCompassLabel()} · ${speedPct}%${camTag}${lakeHint}`;
    }

    if (this.staminaFillEl) {
      const pct = Math.round(this.stamina.getRatio() * 100);
      this.staminaFillEl.style.height = `${pct}%`;
      this.staminaFillEl.classList.toggle('exhausted', this.stamina.exhausted);
      this.staminaFillEl.classList.toggle('low', !this.stamina.exhausted && pct < 30);
    }

    if (this.staminaShellEl) {
      const isOverloading = this.stamina.exhausted && this.stamina.gripOverload > 0.04;
      this.staminaShellEl.classList.toggle('overload', isOverloading);
    }

    if (this.potionBuffOrbs) {
      const buffs = this.potionEffects.getModifiers().activeBuffs;
      const colors: PotionColor[] = ['blue', 'orange', 'red', 'green'];
      for (let i = 0; i < colors.length; i++) {
        const c = colors[i];
        const orb = this.potionBuffOrbs[c];
        let foundPct = 0;
        for (let j = 0; j < buffs.length; j++) {
          if (buffs[j].color === c) {
            foundPct = Math.round((buffs[j].remaining / buffs[j].duration) * 100);
            break;
          }
        }
        if (foundPct > 0) {
          orb.root.style.display = '';
          orb.fill.style.height = `${foundPct}%`;
        } else {
          orb.root.style.display = 'none';
        }
      }
    }

    if (this.leftHandChipEl) {
      const lh = this.dualHands.leftHand;
      this.leftHandChipEl.textContent = `Mão Esq [Esq]: ${lh.equippedItemName} · ${lh.getModeLabel()}`;
      let extra = '';
      if (lh.motionMode === 'PUNCH') extra = ' thrust';
      else if (lh.isActive) extra = ' active';
      this.leftHandChipEl.className = 'hand-chip' + extra;
    }

    if (this.rightHandChipEl) {
      const rh = this.dualHands.rightHand;
      const comboHint =
        rh.equippedItem === 'EMPTY' && rh.comboReadyGlow > 0.1
          ? '⚡ Combo Pronto!'
          : rh.getModeLabel();
      this.rightHandChipEl.textContent = `Mão Dir [Dir]: ${rh.equippedItemName} · ${comboHint}`;
      let extra = '';
      if (rh.motionMode === 'COMBO_PUNCH' || rh.comboReadyGlow > 0.1) extra = ' frenetic';
      else if (rh.motionMode === 'THRUST' || rh.motionMode === 'PUNCH') extra = ' thrust';
      else if (rh.motionMode === 'FRENETIC') extra = ' frenetic';
      else if (rh.isActive) extra = ' active';
      this.rightHandChipEl.className = 'hand-chip' + extra;
    }
  }

  private setOverlayMode(mode: OverlayMode, context: ScreenContext): void {
    this.inventoryOverlay.unmount();
    this.overlayMode = mode;

    if (!this.overlayRoot) {
      return;
    }
    this.overlayRoot.innerHTML = '';

    if (mode === 'CLOSED') {
      return;
    }

    if (mode === 'INVENTORY') {
      this.inventoryOverlay.mount(
        this.overlayRoot,
        this.input.mouseScreenPos.x || window.innerWidth * 0.65,
        this.input.mouseScreenPos.y || window.innerHeight * 0.4,
      );
      return;
    }

    const backdrop = document.createElement('div');
    backdrop.className = 'esc-overlay-backdrop';

    if (mode === 'ESC_MENU') {
      backdrop.innerHTML = `
        <section class="parchment-card ui-panel">
          <header class="metal-banner">
            <h2 class="section-title">MENU (TEMPO REAL)</h2>
            <p class="game-subtitle">O mundo continua ativo atrás deste menu</p>
          </header>
          <div class="menu-actions">
            <button type="button" class="btn" id="esc-resume">
              <span>Continuar</span>
              <span>ESC</span>
            </button>
            <button type="button" class="btn" id="esc-settings">
              <span>Configurações</span>
              <span>Ajuste ao vivo</span>
            </button>
            <button type="button" class="btn" id="esc-main-menu">
              <span>Voltar à Tela Inicial</span>
              <span>Salvar e sair para o menu</span>
            </button>
            <button type="button" class="btn btn-danger" id="esc-exit">
              <span>Sair do Jogo</span>
              <span>Salvar e encerrar</span>
            </button>
          </div>
          <p class="status-note" id="esc-feedback" hidden></p>
        </section>
      `;

      backdrop.querySelector<HTMLButtonElement>('#esc-resume')!.addEventListener('click', () => {
        this.setOverlayMode('CLOSED', context);
      });

      backdrop.querySelector<HTMLButtonElement>('#esc-settings')!.addEventListener('click', () => {
        this.setOverlayMode('ESC_SETTINGS', context);
      });

      backdrop.querySelector<HTMLButtonElement>('#esc-main-menu')!.addEventListener('click', () => {
        context.navigateTo('MAIN_MENU');
      });

      const feedback = backdrop.querySelector<HTMLParagraphElement>('#esc-feedback')!;
      backdrop.querySelector<HTMLButtonElement>('#esc-exit')!.addEventListener('click', () => {
        const result = this.appLifecycle.saveAndExit();
        if (!result.closedNatively) {
          const formattedTime = new Date(result.savedAt).toLocaleTimeString('pt-BR');
          feedback.hidden = false;
          feedback.textContent =
            `Save gravado às ${formattedTime}. No navegador você já pode fechar a aba com segurança.`;
        }
      });
    } else if (mode === 'ESC_SETTINGS') {
      backdrop.innerHTML = `
        <section class="parchment-card wide ui-panel">
          <header class="metal-banner">
            <h2 class="section-title">CONFIGURAÇÕES (AO VIVO)</h2>
          </header>
          <div id="esc-settings-host"></div>
          <div class="btn-row">
            <button type="button" class="btn" id="esc-settings-reset">Restaurar Padrão</button>
            <button type="button" class="btn" id="esc-settings-back">Voltar ao Menu</button>
          </div>
        </section>
      `;

      const host = backdrop.querySelector<HTMLDivElement>('#esc-settings-host')!;
      mountSettingsControls(host, this.settings);

      backdrop
        .querySelector<HTMLButtonElement>('#esc-settings-reset')!
        .addEventListener('click', () => {
          this.settings.resetToDefaults();
          mountSettingsControls(host, this.settings);
        });

      backdrop
        .querySelector<HTMLButtonElement>('#esc-settings-back')!
        .addEventListener('click', () => {
          this.setOverlayMode('ESC_MENU', context);
        });
    }

    this.overlayRoot.appendChild(backdrop);
  }
}
