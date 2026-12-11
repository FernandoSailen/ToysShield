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
import type { PotionColor } from '../../core/entities/Item.ts';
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
import { AmbientWildlifeSystem } from '../../core/world/AmbientWildlifeSystem.ts';
import { DayNightCycle } from '../../core/world/DayNightCycle.ts';
import { TreeInteractionSystem } from '../../core/world/TreeInteractionSystem.ts';
import { WeatherSystem } from '../../core/world/WeatherSystem.ts';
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
import { AmbientWildlifeRenderer } from '../../presentation/renderer/AmbientWildlifeRenderer.ts';
import { Camera2D } from '../../presentation/renderer/Camera2D.ts';
import { CameraControlSystem } from '../../presentation/renderer/CameraControlSystem.ts';
import { StickmanRenderer } from '../../presentation/renderer/StickmanRenderer.ts';
import { WeatherRenderer } from '../../presentation/renderer/WeatherRenderer.ts';
import { WorldRenderer } from '../../presentation/renderer/WorldRenderer.ts';
import { DevOverlay } from '../../presentation/ui/DevOverlay.ts';
import { InventoryOverlay } from '../../presentation/ui/InventoryOverlay.ts';
import { PauseMenuOverlay } from '../../presentation/ui/PauseMenuOverlay.ts';
import { PlayingHud } from '../../presentation/ui/PlayingHud.ts';
import type { ScreenContext, ScreenId, ScreenState } from '../ScreenState.ts';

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
  private readonly dayNight: DayNightCycle;
  private readonly wildlife: AmbientWildlifeSystem;
  private readonly weather: WeatherSystem;
  private readonly player: Player;
  /** NPCs distribuídos pelas regiões do mapa (Região 1 sem escudo; Região 2 veterano com escudo!) */
  private readonly opponents: NpcEntity[];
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
  private readonly treeInteraction: TreeInteractionSystem;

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
  private waterWakeCooldown = 0;
  /** Scratch de tela para ordenação 2.5D do oponente (zero alocação em render!) */
  private readonly oppScreenScratch = new Vector2(0, 0);

  // Camada presentation/ (Renderização, Pós-Processamento, Áudio e UI)
  private readonly camera: Camera2D;
  private readonly cameraControl: CameraControlSystem;
  private readonly worldRenderer: WorldRenderer;
  private readonly wildlifeRenderer: AmbientWildlifeRenderer;
  private readonly weatherRenderer: WeatherRenderer;
  private readonly stickmanRenderer: StickmanRenderer;
  private readonly sparkSystem: SparkSystem;
  private readonly screenShake: ScreenShake;
  private readonly soundEffects: SoundEffects;
  private readonly hud: PlayingHud;
  private readonly devOverlay: DevOverlay;
  private readonly pauseMenu: PauseMenuOverlay;
  private readonly inventoryOverlay: InventoryOverlay;

  private smoothedFps = 60;

  /** Corpos que perturbam a grama ao vivo: Player [0] + NPCs [1..N] */
  private readonly grassDisturbers: GrassDisturber[] = [
    { x: 0, y: 0, vx: 0, vy: 0, radius: 34, intensity: 1 },
    { x: 360, y: -90, vx: 0, vy: 0, radius: 34, intensity: 1 },
    { x: 5400, y: 1278, vx: 0, vy: 0, radius: 34, intensity: 1 },
    { x: 10320, y: 2755, vx: 0, vy: 0, radius: 34, intensity: 1 },
  ];

  private overlayMode: OverlayMode = 'CLOSED';
  private overlayRoot: HTMLDivElement | null = null;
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
    this.dayNight = new DayNightCycle();
    this.wildlife = new AmbientWildlifeSystem();
    this.weather = new WeatherSystem();
    this.player = new Player(0, 0);
    // Pack 10/15: 3 NPCs neutros morando na porta de suas Cabanas 2.5D (só revidam quando golpeados!)
    // Região 1: Cabana da Clareira (sem escudo) | Região 2: Cabana do Veterano (com escudo) | Região 3: Beira-Lago (com escudo)
    const c1 = this.world.cabins[0];
    const c2 = this.world.cabins[1];
    const c3 = this.world.cabins[2];
    this.opponents = [
      new NpcEntity('duel-novice-r1', new DuelistSwordShieldBehavior(false), c1.x, c1.y + c1.halfD + 38),
      new NpcEntity('duel-veteran-r2', new DuelistSwordShieldBehavior(true), c2.x, c2.y + c2.halfD + 42),
      new NpcEntity('duel-guardian-r3', new DuelistSwordShieldBehavior(true), c3.x, c3.y + c3.halfD + 42),
    ];
    this.stamina = new StaminaSystem(260);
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
    this.treeInteraction = new TreeInteractionSystem(this.world, this.eventBus);
    for (const npc of this.opponents) {
      npc.setDropEquipmentHandler((kind, wx, wy, dx, dy) => {
        this.worldInteractions.spawnNpcDroppedEquipment(kind, wx, wy, dx, dy);
      });
    }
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
    this.cameraControl = new CameraControlSystem();
    this.worldRenderer = new WorldRenderer(settings);
    this.wildlifeRenderer = new AmbientWildlifeRenderer();
    this.weatherRenderer = new WeatherRenderer();
    this.stickmanRenderer = new StickmanRenderer();
    this.sparkSystem = new SparkSystem(settings);
    this.screenShake = new ScreenShake(settings);
    this.soundEffects = new SoundEffects(settings);
    this.hud = new PlayingHud();
    this.devOverlay = new DevOverlay();
    this.pauseMenu = new PauseMenuOverlay();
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
    this.treeInteraction.reset();
    this.dualHands.releaseHands();
    this.bowController.reset();
    this.projectiles.clearAll();
    this.dualHands.syncInventory(
      this.inventory.leftHandItem,
      this.inventory.rightHandItem,
    );

    // Pack 10/15: Posiciona cada NPC neutro na porta de sua respectiva Cabana 2.5D!
    for (let i = 0; i < this.opponents.length; i++) {
      const npc = this.opponents[i];
      const cabin = this.world.cabins[i];
      if (cabin) {
        const homeX = cabin.x;
        const homeY = cabin.y + cabin.halfD + 40;
        npc.setHomePosition(homeX, homeY);
        npc.body.position.set(homeX, homeY);
      }
      npc.isHostile = false;
      npc.health = npc.maxHealth;
      npc.delayedHealth = npc.maxHealth;
    }

    this.camera.snapTo(this.player.position);
    this.camera.snapYawToZero();
    this.cameraControl.reset();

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

    // Monta HUD da partida e Painel do Modo Desenvolvedor em módulos horizontais dedicados!
    this.hud.mount(context.uiLayer);
    this.devOverlay.mount(
      context.uiLayer,
      this.dayNight,
      Math.round(this.camera.zoom * 100),
      {
        onCycleChanged: () => this.syncHud(),
        onSpawnFauna: () => {
          const vw = ((this.currentContext?.canvas.clientWidth ?? window.innerWidth) * 0.5) / this.camera.zoom;
          const vh = ((this.currentContext?.canvas.clientHeight ?? window.innerHeight) * 0.5) / this.camera.zoom;
          this.wildlife.debugSpawnNearby(
            this.world,
            this.camera.position.x,
            this.camera.position.y,
            vw,
            vh,
            this.player.position.x,
            this.player.position.y,
          );
        },
        onScareFauna: () => {
          this.wildlife.debugScareAll(this.player.position.x, this.player.position.y);
        },
        onSetWeather: (state) => {
          this.weather.setWeather(state);
          this.syncHud();
        },
        onTriggerLightning: () => {
          const vw = ((this.currentContext?.canvas.clientWidth ?? window.innerWidth) * 0.5) / this.camera.zoom;
          const vh = ((this.currentContext?.canvas.clientHeight ?? window.innerHeight) * 0.5) / this.camera.zoom;
          this.weather.triggerLightningNear(this.camera.position.x, this.camera.position.y, vw, vh, true);
        },
      },
    );

    const applySystemUiVisibility = (visible: boolean, devMode: boolean): void => {
      this.hud.setSystemUiVisible(visible);
      this.devOverlay.setVisible(visible && devMode);
    };
    const initialSnap = this.settings.getSnapshot();
    applySystemUiVisibility(initialSnap.visuals.systemUi, initialSnap.visuals.developerMode);
    this.hud.syncControlsHint(initialSnap.crouchKey);
    this.unsubscribeSettings = this.settings.subscribe((snap) => {
      applySystemUiVisibility(snap.visuals.systemUi, snap.visuals.developerMode);
      this.hud.syncControlsHint(snap.crouchKey);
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
    this.hud.unmount();
    this.devOverlay.unmount();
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
    this.currentContext = null;
    this.overlayMode = 'CLOSED';
  }

  /**
   * Regra de Ouro (Tempo Real Absoluto):
   * Tudo continua vivo atrás de qualquer overlay (inclusive o oponente!).
   */
  public update(dt: number, context: ScreenContext): void {
    // Atualiza telemetria suave de FPS para o Modo Desenvolvedor
    if (dt > 0.0001) {
      const instFps = clamp(1 / dt, 1, 240);
      this.smoothedFps += (instFps - this.smoothedFps) * Math.min(1, dt * 6);
    }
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

    // Pack 4/13 — Controle da Câmera Orbital 2.5D delegado ao CameraControlSystem
    this.cameraControl.update(
      dt,
      isPlayingActive,
      settingsSnap,
      this.input,
      this.camera,
      this.dualHands.leftHand,
      this.dualHands.rightHand,
    );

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
      const sprintDrain = (isExplosiveTurn ? 9.5 : 6.2) * dt;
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

    // Input Buffering em [F]: pega drop próximo ou recolhe flechas fincadas ao redor!
    if (isPlayingActive && this.commandBuffer.hasPending('PICKUP_NEAREST')) {
      let pickedSomething = this.worldInteractions.tryPickupNearest();
      if (!pickedSomething && this.inventory.hasEquippedQuiver()) {
        const freeSpace =
          this.inventory.getQuiverMaxArrows() - this.inventory.getQuiverArrowCount();
        const recovered = this.projectiles.collectNearbyArrows(
          this.player.position.x,
          this.player.position.y,
          76,
          freeSpace,
        );
        if (recovered > 0) {
          for (let a = 0; a < recovered; a++) {
            this.inventory.returnArrowToQuiver();
          }
          this.eventBus.emit('player:pickup', {});
          pickedSomething = true;
        }
      }
      if (pickedSomething) {
        this.commandBuffer.consume('PICKUP_NEAREST');
      }
    }

    // Reaproveitamento automático e fluido de flechas fincadas ao passar por cima delas!
    if (isPlayingActive && this.inventory.hasEquippedQuiver()) {
      const freeSpace =
        this.inventory.getQuiverMaxArrows() - this.inventory.getQuiverArrowCount();
      if (freeSpace > 0) {
        const autoRecovered = this.projectiles.collectNearbyArrows(
          this.player.position.x,
          this.player.position.y,
          38,
          freeSpace,
        );
        if (autoRecovered > 0) {
          for (let a = 0; a < autoRecovered; a++) {
            this.inventory.returnArrowToQuiver();
          }
          this.eventBus.emit('player:pickup', {});
        }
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

    const invZoom = 1 / this.camera.zoom;
    const cursorRelUnscaledX = (mouse.screenX - playerScreen.x) * invZoom;
    const cursorRelUnscaledY = (mouse.screenY - playerScreen.y) * invZoom;
    const mouseDeltaUnscaledX = mouse.deltaX * invZoom;
    const mouseDeltaUnscaledY = mouse.deltaY * invZoom;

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
          cursorRelPlayerScreenX: cursorRelUnscaledX,
          cursorRelPlayerScreenY: cursorRelUnscaledY,
          mouseDeltaScreenX: mouseDeltaUnscaledX,
          mouseDeltaScreenY: mouseDeltaUnscaledY,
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

      const carryingLogNow =
        this.treeInteraction.isDraggingHeavyLog() && mouse.leftDown && mouse.rightDown;
      const handStep = this.dualHands.update(
        dt,
        {
          cursorRelPlayerScreenX: cursorRelUnscaledX,
          cursorRelPlayerScreenY: cursorRelUnscaledY,
          mouseDeltaScreenX: carryingLogNow ? 0 : mouseDeltaUnscaledX,
          mouseDeltaScreenY: carryingLogNow ? 0 : mouseDeltaUnscaledY,
          leftDown: carryingLogNow ? false : mouse.leftDown,
          rightDown: carryingLogNow ? false : mouse.rightDown,
          leftJustPressed: carryingLogNow ? false : mouse.leftJustPressed,
          rightJustPressed: carryingLogNow ? false : mouse.rightJustPressed,
          leftJustReleased: carryingLogNow ? false : mouse.leftJustReleased,
          rightJustReleased: carryingLogNow ? false : mouse.rightJustReleased,
        },
        isRunningFast,
        this.player.crouchAmount,
        buffMods.handSpeedMultiplier,
      );
      if (carryingLogNow) {
        // Gasto bem generoso de stamina ao carregar/arrastar tronco (2.0/s inteiro, 0.8/s fatia)
        const carryDrain =
          this.treeInteraction.getDraggedLog()?.kind === 'WHOLE' ? 2.0 : 0.8;
        this.stamina.consume(carryDrain * dt);
      }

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
    const relXProto = cursorRelUnscaledX / scale;
    const relYProto = cursorRelUnscaledY / scale + 112;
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

    // Pack 8/13 (Refinado) — Agarrar, puxar e rotacionar troncos/fatias com as 2 mãos livres + LMB+RMB!
    const cCamGrab = this.camera.yaw === 0 ? 1 : this.camera.getCosYaw();
    const sCamGrab = this.camera.yaw === 0 ? 0 : this.camera.getSinYaw();
    const cursorWorldX =
      this.player.position.x +
      (this.camera.yaw === 0
        ? cursorRelUnscaledX
        : cursorRelUnscaledX * cCamGrab - cursorRelUnscaledY * sCamGrab);
    const cursorWorldY =
      this.player.position.y +
      (this.camera.yaw === 0
        ? cursorRelUnscaledY
        : cursorRelUnscaledX * sCamGrab + cursorRelUnscaledY * cCamGrab);

    this.treeInteraction.updateLogGrabAndDrag(
      dt,
      this.player,
      this.dualHands.leftHand,
      this.dualHands.rightHand,
      mouse.leftDown && mouse.rightDown,
      cursorWorldX,
      cursorWorldY,
      this.camera.yaw,
      isPlayingActive,
    );

    // 3. Atualiza locomoção (com Agachar, Poção Azul e peso de Tronco/Fatia Pesada!) do Player
    const draggingHeavyLog = this.treeInteraction.isDraggingHeavyLog();
    if (draggingHeavyLog && this.player.sprintMode) {
      this.player.sprintMode = false;
    }
    const effectiveMoveMult =
      buffMods.moveSpeedMultiplier * this.treeInteraction.getDraggedMoveMultiplier();
    this.player.update(dt, intent, this.world, guardInput, crouchDown, effectiveMoveMult);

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

    // 4 & 5. Atualiza todos os NPCs, Colisão Sólida e Física de Combate (somente NPCs próximos!)
    const playerCombatant = this.playerCombatantScratch;
    playerCombatant.crouchAmount = this.player.crouchAmount;
    playerCombatant.health = this.playerHealth;
    playerCombatant.maxHealth = effectiveMaxHealth;
    playerCombatant.hitCooldown = this.playerHitCooldown;
    playerCombatant.attackForceMultiplier = buffMods.attackForceMultiplier;
    playerCombatant.damageMultiplier = buffMods.damageMultiplier;
    playerCombatant.incomingDamageMultiplier = buffMods.incomingDamageMultiplier;
    playerCombatant.unstoppableTrajectory = buffMods.unstoppableTrajectory;

    const projectileTargets: CombatantActor[] = [playerCombatant];
    const oppCombatants: Array<{ npc: NpcEntity; actor: CombatantActor }> = [];

    for (let i = 0; i < this.opponents.length; i++) {
      const npc = this.opponents[i];
      const distToPlayer = Math.hypot(
        npc.body.position.x - this.player.position.x,
        npc.body.position.y - this.player.position.y,
      );
      // Economia de CPU: NPCs muito distantes (> 1100px) hibernam até o jogador se aproximar!
      if (distToPlayer < 1100) {
        npc.update(dt, this.player.position, this.world);
        if (distToPlayer < 120) {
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
              position: npc.body.position,
              velocity: npc.body.velocity,
              yaw: npc.body.yaw,
              bodyRadius: SOLID_BODY_RADIUS,
              onStepDisturbed: () => {
                npc.onStepDisturbed();
              },
            },
          );
        }
        this.world.clampPosition(npc.body.position);

        const oppActor = npc.asCombatant();
        projectileTargets.push(oppActor);
        oppCombatants.push({ npc, actor: oppActor });

        if (distToPlayer < 260) {
          const combatEvents = this.combatPhysics.stepDuel(
            dt,
            playerCombatant,
            oppActor,
            this.camera.yaw,
          );
          for (let e = 0; e < combatEvents.length; e++) {
            this.eventBus.emit('combat:event', combatEvents[e]);
          }
        }
      }
    }
    this.world.clampPosition(this.player.position);

    // Pack 3/13 — Atualiza projéteis do Arco Curvo (flechas com hitbox das pernas, poções e espadas!)
    const projEvents = this.projectiles.update(
      dt,
      this.world,
      projectileTargets,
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
    for (let i = 0; i < oppCombatants.length; i++) {
      oppCombatants[i].npc.applyCombatantSync(oppCombatants[i].actor);
    }

    for (let i = 0; i < projEvents.length; i++) {
      this.eventBus.emit('combat:event', projEvents[i]);
    }

    // 6. Delega flora cortável, lago, pool de drops e esticada vazia ao WorldInteractionController!
    this.worldInteractions.update(dt, isPlayingActive);

    // Pack 8/13 — Interação com árvores grandes, queda, corte de folhas, arraste de tronco e 2 fatias!
    this.treeInteraction.update(
      dt,
      this.player,
      this.dualHands.leftHand,
      this.dualHands.rightHand,
      this.camera.yaw,
      isPlayingActive,
    );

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

    // Garante carregamento preguiçoso (lazy) apenas da janela visível reduzida pelo zoom 150%
    const viewWorldW = viewportW * invZoom;
    const viewWorldH = viewportH * invZoom;
    this.world.ensureChunksInRect(
      this.camera.position.x - viewWorldW * 0.65,
      this.camera.position.y - viewWorldH * 0.65,
      this.camera.position.x + viewWorldW * 0.65,
      this.camera.position.y + viewWorldH * 0.65,
    );

    // Pack 6/13 — Clima Dinâmico (Chuvas, Tempestades e Raios)
    const { visuals } = this.settings.getSnapshot();
    this.weather.update(
      dt,
      this.camera.position.x,
      this.camera.position.y,
      viewWorldW * 0.5,
      viewWorldH * 0.5,
      visuals.weatherEffects,
    );
    this.dayNight.stormDarkness = Math.min(
      1,
      this.weather.rainIntensity * 0.35 + this.weather.stormIntensity * 0.65,
    );
    const lightningEv = this.weather.consumeLightningEvent();
    if (lightningEv) {
      this.eventBus.emit('weather:lightning', lightningEv);
    }

    // Pack 5/13 — Ciclo Dia/Noite (8m Dia / 5m Noite) + Fauna Ambiente (espanta fauna se chover!)
    this.dayNight.update(dt);
    const effectiveNightForFauna = Math.max(
      this.dayNight.nightFactor,
      this.weather.rainIntensity > 0.25 ? 0.8 : 0,
    );
    this.wildlife.update(
      dt,
      this.world,
      this.camera.position.x,
      this.camera.position.y,
      viewWorldW * 0.5,
      viewWorldH * 0.5,
      this.player.position.x,
      this.player.position.y,
      effectiveNightForFauna,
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

    for (let i = 0; i < this.opponents.length; i++) {
      const npc = this.opponents[i];
      const dOpp = this.grassDisturbers[i + 1];
      if (!dOpp) continue;
      dOpp.x = npc.body.position.x;
      dOpp.y = npc.body.position.y;
      dOpp.vx = npc.body.velocity.x;
      dOpp.vy = npc.body.velocity.y;
      dOpp.radius = 34;
      dOpp.intensity = 1.0;
    }

    this.grassSimulation.update(
      dt,
      this.world,
      this.windField,
      this.grassDisturbers,
      visuals.grassMotion,
      this.camera.position.x,
      this.camera.position.y,
      viewWorldW,
      viewWorldH,
    );

    this.worldRenderer.update(dt);
    this.hud.update(dt);

    // Pack 7/13 — Emite pequenas linhas brancas de ondas seguindo o sentido do caminho na água!
    this.waterWakeCooldown = Math.max(0, this.waterWakeCooldown - dt);
    if (this.player.waterDepth > 0.12 && this.waterWakeCooldown <= 0) {
      const spd = this.player.velocity.length();
      if (spd > 18) {
        this.worldRenderer.emitWaterWake(
          this.player.position.x,
          this.player.position.y - this.player.waterDepth * 30,
          this.player.velocity.x / spd,
          this.player.velocity.y / spd,
        );
        this.waterWakeCooldown = 0.14;
      }
    }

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

    // Coleta apenas os NPCs visíveis no viewport atual e calcula o splitScreenY 2.5D!
    let splitScreenY = playerScr.y + 3;
    const visibleNpcs: Array<{ npc: NpcEntity; screenY: number }> = [];
    for (let i = 0; i < this.opponents.length; i++) {
      const npc = this.opponents[i];
      const oppScr = this.camera.worldToScreenInto(
        npc.body.position.x,
        npc.body.position.y,
        width,
        height,
        this.oppScreenScratch,
      );
      if (
        oppScr.x >= -140 &&
        oppScr.x <= width + 140 &&
        oppScr.y >= -140 &&
        oppScr.y <= height + 180
      ) {
        visibleNpcs.push({ npc, screenY: oppScr.y });
        if (oppScr.y + 3 > splitScreenY) {
          splitScreenY = oppScr.y + 3;
        }
      }
    }

    ctx.save();
    // Aplica Screen Shake (vibração de tela desativável nas Configurações!)
    ctx.translate(this.screenShake.offsetX, this.screenShake.offsetY);

    // Camada 1: chão verde suave + grama, flores e Cabanas 2.5D ATRÁS dos personagens
    this.worldRenderer.renderBackLayer(ctx, width, height, this.camera, this.world, splitScreenY);
    this.worldRenderer.renderCabinsLayer(
      ctx,
      width,
      height,
      this.camera,
      this.world,
      splitScreenY,
      false,
      this.dayNight.nightFactor,
    );

    // Camada 1.1: respingos sutis da chuva + ondas brancas do caminho na água (Packs 6/13 e 7/13)
    this.weatherRenderer.renderGroundSplashes(ctx, width, height, this.camera, this.weather);
    this.worldRenderer.renderWaterWakes(ctx, width, height, this.camera);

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

    // Camada 1.6: troncos pesados e fatias de madeira (Pack 8/13 — 8 perspectivas 2.5D)
    const bothHandsFree =
      this.dualHands.leftHand.equippedItem === 'EMPTY' &&
      this.dualHands.rightHand.equippedItem === 'EMPTY';
    this.worldRenderer.renderWoodLogs(
      ctx,
      width,
      height,
      this.camera,
      this.treeInteraction.logs,
      this.player.position.x,
      this.player.position.y,
      bothHandsFree,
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

    const drawNpc = (npc: NpcEntity): void => {
      this.stickmanRenderer.render(
        ctx,
        width,
        height,
        this.camera,
        npc.body,
        { leftHand: npc.leftHand, rightHand: npc.rightHand },
        {
          baseRgb: npc.leftHand.equippedItem === 'SHIELD' ? [44, 16, 22] : [36, 26, 20],
          damageFlash: npc.damageFlash,
          healthRatio: npc.health / npc.maxHealth,
          delayedHealthRatio: npc.delayedHealth / npc.maxHealth,
          isOpponent: true,
          isHostile: npc.isHostile,
        },
      );
    };

    // Ordenação 2.5D por screenY (Player + todos os NPCs visíveis)
    visibleNpcs.sort((a, b) => a.screenY - b.screenY);
    let playerDrawn = false;
    for (let i = 0; i < visibleNpcs.length; i++) {
      if (!playerDrawn && playerScr.y <= visibleNpcs[i].screenY) {
        drawPlayer();
        playerDrawn = true;
      }
      drawNpc(visibleNpcs[i].npc);
    }
    if (!playerDrawn) {
      drawPlayer();
    }

    // Camada 3: Cabanas 2.5D À FRENTE + grama e flores À FRENTE dos pés + rajadas de vento reais
    this.worldRenderer.renderCabinsLayer(
      ctx,
      width,
      height,
      this.camera,
      this.world,
      splitScreenY,
      true,
      this.dayNight.nightFactor,
    );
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

    // Camada 3.8: Fauna diurna visível (Borboletas e Pássaros pousados ou fugindo!)
    this.wildlifeRenderer.renderDayWildlife(ctx, width, height, this.camera, this.wildlife);

    // Camada 4: faíscas de fogo e clarões de choque de espada (por cima de tudo!)
    this.sparkSystem.render(ctx, width, height, this.camera);

    ctx.restore();

    // Camada 4.5: Atmosfera do Ciclo Dia/Noite (1 fillRect super leve!) + Luzes dos Vagalumes
    this.wildlifeRenderer.renderAtmosphereAndFireflies(
      ctx,
      width,
      height,
      this.camera,
      this.dayNight,
      this.wildlife,
    );

    // Camada 4.8: Gotas de Chuva, Raios ramificados e Flash do céu (Pack 6/13)
    this.weatherRenderer.renderRainAndLightning(ctx, width, height, this.camera, this.weather);

    // Camada 5 (Protocolos Anti-Tontura + Bússola Amadeirada delegados ao PlayingHud!)
    this.hud.renderCanvasOverlays(
      ctx,
      width,
      height,
      this.camera,
      this.settings.getSnapshot().visuals.cameraComfortVignette,
    );
  }

  private syncHud(): void {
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
    const weatherTag =
      this.weather.rainIntensity > 0.15 ? ` · ${this.weather.getWeatherLabel()}` : '';
    const statusText =
      `Região ${regionIdx} (${chunkX},${chunkY}) · ${this.dayNight.getPhaseLabel()}${weatherTag} · ${modeTag} · ${this.player.getCompassLabel()} · ${speedPct}%${camTag}${lakeHint}`;

    this.hud.syncStatus(
      statusText,
      this.stamina,
      this.potionEffects.getModifiers().activeBuffs,
      this.dualHands.leftHand,
      this.dualHands.rightHand,
    );
    this.devOverlay.sync(this.smoothedFps, this.dayNight);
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

    if (mode === 'ESC_MENU') {
      this.pauseMenu.mountMenu(this.overlayRoot, this.appLifecycle, {
        onResume: () => this.setOverlayMode('CLOSED', context),
        onOpenSettings: () => this.setOverlayMode('ESC_SETTINGS', context),
        onBackToMenu: () => this.setOverlayMode('ESC_MENU', context),
        onGoToMainMenu: () => context.navigateTo('MAIN_MENU'),
      });
    } else if (mode === 'ESC_SETTINGS') {
      this.pauseMenu.mountSettings(this.overlayRoot, this.settings, () => {
        this.setOverlayMode('ESC_MENU', context);
      });
    }
  }
}
