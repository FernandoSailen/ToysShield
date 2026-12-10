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
import { AmbientWildlifeSystem } from '../../core/world/AmbientWildlifeSystem.ts';
import { DayNightCycle } from '../../core/world/DayNightCycle.ts';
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
  private readonly dayNight: DayNightCycle;
  private readonly wildlife: AmbientWildlifeSystem;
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
  /** Canvas offscreen pré-renderizado 1× da tigela de madeira + água da Bússola artesanal (Bussola.png) */
  private woodenCompassBowlCanvas: HTMLCanvasElement | null = null;
  private compassBobTime = 0;
  /** Scratch de tela para ordenação 2.5D do oponente (zero alocação em render!) */
  private readonly oppScreenScratch = new Vector2(0, 0);

  // Camada presentation/ (Renderização, Pós-Processamento, Áudio e UI)
  private readonly camera: Camera2D;
  private readonly worldRenderer: WorldRenderer;
  private readonly wildlifeRenderer: AmbientWildlifeRenderer;
  private readonly stickmanRenderer: StickmanRenderer;
  private readonly sparkSystem: SparkSystem;
  private readonly screenShake: ScreenShake;
  private readonly soundEffects: SoundEffects;
  private readonly inventoryOverlay: InventoryOverlay;

  private smoothedFps = 60;
  private devPanelEl: HTMLElement | null = null;
  private devFpsBadgeEl: HTMLSpanElement | null = null;
  private devTimeLabelEl: HTMLSpanElement | null = null;
  private devTimeSliderEl: HTMLInputElement | null = null;
  private devSpeedBtns: HTMLButtonElement[] = [];

  /** Corpos que perturbam a grama ao vivo: Player [0] + NPCs [1..N] */
  private readonly grassDisturbers: GrassDisturber[] = [
    { x: 0, y: 0, vx: 0, vy: 0, radius: 34, intensity: 1 },
    { x: 230, y: -10, vx: 0, vy: 0, radius: 34, intensity: 1 },
    { x: 5400, y: 1350, vx: 0, vy: 0, radius: 34, intensity: 1 },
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
    this.dayNight = new DayNightCycle();
    this.wildlife = new AmbientWildlifeSystem();
    this.player = new Player(0, 0);
    // Região 1 (próximo ao spawn): Duelista SEM ESCUDO (mais acessível para jogadores iniciantes!)
    // Região 2 (chunk 4,2 = centro da Região 2): Duelista Veterano COM ESCUDO + ESPADA!
    this.opponents = [
      new NpcEntity('duel-novice-r1', new DuelistSwordShieldBehavior(false), 230, -10),
      new NpcEntity('duel-veteran-r2', new DuelistSwordShieldBehavior(true), 5400, 1350),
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
    this.worldRenderer = new WorldRenderer(settings);
    this.wildlifeRenderer = new AmbientWildlifeRenderer();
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

    // Posiciona o NPC 1 (sem escudo) próximo ao jogador na Região 1 e o NPC 2 (com escudo) na Região 2!
    const oppStartX =
      this.player.position.x + 220 < this.world.maxWorldX - 90
        ? this.player.position.x + 220
        : this.player.position.x - 220;
    this.opponents[0].body.position.set(oppStartX, this.player.position.y - 10);
    this.opponents[1].body.position.set(5400, 1350);
    for (const npc of this.opponents) {
      npc.health = npc.maxHealth;
      npc.delayedHealth = npc.maxHealth;
    }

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

    // Painel manipulável do Modo Desenvolvedor (visível SOMENTE quando UI do sistema + Modo Dev ativos!)
    const devPanel = document.createElement('aside');
    devPanel.className = 'dev-panel';
    devPanel.innerHTML = `
      <div class="dev-panel-header">
        <span>MODO DEV · Zoom 125%</span>
        <span class="dev-fps-badge" id="dev-fps">60 FPS</span>
      </div>
      <div class="dev-row">
        <div class="dev-row-label">
          <span>Ciclo Solar (8m Dia / 5m Noite)</span>
          <span id="dev-time-label">Dia · 6:25</span>
        </div>
        <input type="range" id="dev-time-slider" min="0" max="1000" step="1" value="120" />
      </div>
      <div class="dev-btn-grid">
        <button type="button" class="dev-btn" data-phase="DAWN">Manhã</button>
        <button type="button" class="dev-btn" data-phase="DAY">Dia</button>
        <button type="button" class="dev-btn" data-phase="DUSK">Tarde</button>
        <button type="button" class="dev-btn" data-phase="NIGHT">Noite</button>
      </div>
      <div class="dev-row">
        <div class="dev-row-label"><span>Velocidade do Relógio</span></div>
        <div class="dev-btn-grid">
          <button type="button" class="dev-btn" data-speed="0">Pausa</button>
          <button type="button" class="dev-btn active" data-speed="1">1×</button>
          <button type="button" class="dev-btn" data-speed="15">15×</button>
          <button type="button" class="dev-btn" data-speed="60">60×</button>
        </div>
      </div>
      <div class="dev-btn-grid cols-2">
        <button type="button" class="dev-btn" id="dev-spawn-fauna">Spawn Fauna</button>
        <button type="button" class="dev-btn" id="dev-scare-fauna">Espantar</button>
      </div>
    `;
    // Impede que cliques nos controles Dev acionem ataques das mãos!
    devPanel.addEventListener('mousedown', (e) => e.stopPropagation());
    devPanel.addEventListener('mouseup', (e) => e.stopPropagation());
    context.uiLayer.appendChild(devPanel);
    this.devPanelEl = devPanel;
    this.devFpsBadgeEl = devPanel.querySelector<HTMLSpanElement>('#dev-fps');
    this.devTimeLabelEl = devPanel.querySelector<HTMLSpanElement>('#dev-time-label');
    this.devTimeSliderEl = devPanel.querySelector<HTMLInputElement>('#dev-time-slider');
    this.devSpeedBtns = Array.from(devPanel.querySelectorAll<HTMLButtonElement>('[data-speed]'));

    this.devTimeSliderEl?.addEventListener('input', () => {
      if (!this.devTimeSliderEl) return;
      this.dayNight.setNormalizedTime(Number.parseInt(this.devTimeSliderEl.value, 10) / 1000);
      this.syncHud();
    });

    devPanel.querySelectorAll<HTMLButtonElement>('[data-phase]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const phase = btn.dataset.phase as 'DAWN' | 'DAY' | 'DUSK' | 'NIGHT';
        this.dayNight.jumpToPhase(phase);
        this.syncHud();
      });
    });

    this.devSpeedBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const spd = Number.parseFloat(btn.dataset.speed ?? '1');
        this.dayNight.timeScale = spd;
        this.devSpeedBtns.forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    devPanel.querySelector<HTMLButtonElement>('#dev-spawn-fauna')?.addEventListener('click', () => {
      const vw = (this.currentContext?.canvas.clientWidth ?? window.innerWidth) * 0.5 / this.camera.zoom;
      const vh = (this.currentContext?.canvas.clientHeight ?? window.innerHeight) * 0.5 / this.camera.zoom;
      this.wildlife.debugSpawnNearby(
        this.world,
        this.camera.position.x,
        this.camera.position.y,
        vw,
        vh,
        this.player.position.x,
        this.player.position.y,
      );
    });

    devPanel.querySelector<HTMLButtonElement>('#dev-scare-fauna')?.addEventListener('click', () => {
      this.wildlife.debugScareAll(this.player.position.x, this.player.position.y);
    });

    const applySystemUiVisibility = (visible: boolean, devMode: boolean): void => {
      this.topHudEl?.classList.toggle('system-ui-hidden', !visible);
      this.bottomSystemUiEl?.classList.toggle('system-ui-hidden', !visible);
      // Regra explícita: painel Dev só aparece quando UI do sistema E Modo Dev estão ativos!
      this.devPanelEl?.classList.toggle('system-ui-hidden', !(visible && devMode));
    };
    const syncControlsHint = (crouchKey: 'BOTH' | 'Space' | 'KeyC'): void => {
      if (!this.hudControlsHintPill) return;
      const crouchLabel =
        crouchKey === 'Space' ? 'Espaço' : crouchKey === 'KeyC' ? 'C' : 'Espaço/C';
      this.hudControlsHintPill.textContent =
        `WASD: Mover · Shift: Correr · ${crouchLabel}: Agachar · E: Bolsa · Clique+Q: Dropar · ESC: Menu`;
    };
    const initialSnap = this.settings.getSnapshot();
    applySystemUiVisibility(initialSnap.visuals.systemUi, initialSnap.visuals.developerMode);
    syncControlsHint(initialSnap.crouchKey);
    this.unsubscribeSettings = this.settings.subscribe((snap) => {
      applySystemUiVisibility(snap.visuals.systemUi, snap.visuals.developerMode);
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
    this.devPanelEl = null;
    this.devFpsBadgeEl = null;
    this.devTimeLabelEl = null;
    this.devTimeSliderEl = null;
    this.devSpeedBtns = [];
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

      const handStep = this.dualHands.update(
        dt,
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

    // Pack 5/13 — Ciclo Dia/Noite (8m Dia / 5m Noite) + Fauna Ambiente (borboletas, pássaros, vagalumes)
    this.dayNight.update(dt);
    this.wildlife.update(
      dt,
      this.world,
      this.camera.position.x,
      this.camera.position.y,
      viewWorldW * 0.5,
      viewWorldH * 0.5,
      this.player.position.x,
      this.player.position.y,
      this.dayNight.nightFactor,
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

    const { visuals } = this.settings.getSnapshot();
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
    this.compassBobTime += dt;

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

    // 5B. Bússola Amadeirada com Folha Flutuante (fiel à Bussola.png!)
    //     Posicionada abaixo da coluna da barra de Stamina com distância confortável.
    const staminaHalfH = Math.min(240, height * 0.44) * 0.5;
    const compassCy = Math.min(height - 38, Math.max(height * 0.5 + staminaHalfH + 118, height - 54));
    this.drawWoodenLeafCompass(ctx, 48, compassCy);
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

  /**
   * Pré-renderiza 1× a tigela cilíndrica de madeira entalhada + água azul profunda
   * fiel à arte `docs/referencias/Ambiente/Bussola.png` (zero custo geométrico por frame!).
   */
  private getWoodenCompassBowlCanvas(): HTMLCanvasElement {
    if (this.woodenCompassBowlCanvas) {
      return this.woodenCompassBowlCanvas;
    }
    const off = document.createElement('canvas');
    off.width = 160;
    off.height = 114;
    const g = off.getContext('2d');
    if (g) {
      const cx = 80;
      const topCy = 39;
      const botCy = 74;
      const rx = 68;
      const ry = 28;

      // Sombra suave sob a tigela de madeira
      g.fillStyle = 'rgba(18, 28, 16, 0.32)';
      g.beginPath();
      g.ellipse(cx, botCy + 7, rx + 2, ry * 0.92, 0, 0, TAU);
      g.fill();

      // Parede lateral cilíndrica de madeira (#966546)
      g.fillStyle = '#946244';
      g.strokeStyle = '#4e311f';
      g.lineWidth = 2.6;
      g.beginPath();
      g.moveTo(cx - rx, topCy);
      g.lineTo(cx - rx, botCy);
      g.ellipse(cx, botCy, rx, ry, 0, Math.PI, 0, true);
      g.lineTo(cx + rx, topCy);
      g.closePath();
      g.fill();
      g.stroke();

      // Veios artesanais de madeira na parede frontal (espirais e ranhuras da Bussola.png!)
      g.strokeStyle = '#5a3925';
      g.lineWidth = 1.9;
      g.lineCap = 'round';
      // Nó esquerdo
      g.beginPath();
      g.moveTo(cx - 56, topCy + 16);
      g.quadraticCurveTo(cx - 48, topCy + 34, cx - 52, botCy + 5);
      g.stroke();
      g.beginPath();
      g.arc(cx - 59, topCy + 38, 4.5, 0.4, Math.PI * 1.75);
      g.stroke();
      // Ranhura central esquerda
      g.beginPath();
      g.moveTo(cx - 26, topCy + 28);
      g.quadraticCurveTo(cx - 29, topCy + 42, cx - 22, botCy + 14);
      g.stroke();
      // Espiral central de madeira
      g.beginPath();
      g.arc(cx + 2, botCy + 12, 6.5, -Math.PI * 0.85, Math.PI * 0.72);
      g.stroke();
      g.beginPath();
      g.arc(cx + 2, botCy + 12, 2.8, 0, Math.PI * 1.4);
      g.stroke();
      // Ranhuras direitas
      g.beginPath();
      g.moveTo(cx + 24, topCy + 26);
      g.quadraticCurveTo(cx + 28, topCy + 44, cx + 25, botCy + 14);
      g.stroke();
      g.beginPath();
      g.moveTo(cx + 48, topCy + 19);
      g.quadraticCurveTo(cx + 55, topCy + 36, cx + 49, botCy + 4);
      g.stroke();

      // Borda superior amadeirada em elipse 2.5D (#ab7453)
      g.fillStyle = '#aa7453';
      g.strokeStyle = '#4e311f';
      g.lineWidth = 2.6;
      g.beginPath();
      g.ellipse(cx, topCy, rx, ry, 0, 0, TAU);
      g.fill();
      g.stroke();

      // Pequenos riscos de textura na borda superior
      g.strokeStyle = '#5a3925';
      g.lineWidth = 1.6;
      g.beginPath();
      g.arc(cx, topCy, rx - 5, -Math.PI * 0.86, -Math.PI * 0.74);
      g.stroke();
      g.beginPath();
      g.arc(cx, topCy, rx - 5, -Math.PI * 0.24, -Math.PI * 0.14);
      g.stroke();

      // Água azul profunda interna (#2c3596 com leve brilho aquoso)
      const waterRx = rx - 10;
      const waterRy = ry - 6;
      g.fillStyle = '#2d3799';
      g.strokeStyle = '#4e311f';
      g.lineWidth = 2.1;
      g.beginPath();
      g.ellipse(cx, topCy, waterRx, waterRy, 0, 0, TAU);
      g.fill();
      g.stroke();

      // Reflexo sutil na água
      g.strokeStyle = 'rgba(130, 168, 255, 0.24)';
      g.lineWidth = 2.2;
      g.beginPath();
      g.ellipse(cx - 4, topCy - 2, waterRx * 0.78, waterRy * 0.72, 0, Math.PI * 1.05, Math.PI * 1.65);
      g.stroke();
    }
    this.woodenCompassBowlCanvas = off;
    return off;
  }

  private drawWoodenLeafCompass(ctx: CanvasRenderingContext2D, cx: number, cy: number): void {
    const bowl = this.getWoodenCompassBowlCanvas();
    const drawW = 76;
    const drawH = 54;

    ctx.save();
    // 1. Tigela de madeira + água pré-renderizada (1 único drawImage!)
    ctx.drawImage(bowl, cx - drawW * 0.5, cy - drawH * 0.5, drawW, drawH);

    // 2. Folha verde flutuando no plano elíptico da água (ponta sempre para o NORTE real!)
    const waterCenterY = cy - 8.5 + Math.sin(this.compassBobTime * 2.1) * 0.75;
    const microSway = Math.sin(this.compassBobTime * 1.7) * 0.04;

    ctx.translate(cx, waterCenterY);
    // Perspectiva elíptica 2.5D da água dentro da tigela
    ctx.scale(1, 0.56);
    ctx.rotate(-this.camera.yaw + microSway);

    // Sombra suave da folha na água
    ctx.fillStyle = 'rgba(10, 14, 52, 0.35)';
    ctx.beginPath();
    ctx.moveTo(0, -16);
    ctx.quadraticCurveTo(10, -2, 7.5, 6);
    ctx.quadraticCurveTo(3.5, 11.5, 0, 13);
    ctx.quadraticCurveTo(-3.5, 11.5, -7.5, 6);
    ctx.quadraticCurveTo(-10, -2, 0, -16);
    ctx.fill();

    // Cabinho verde apontando para o Sul
    ctx.strokeStyle = '#1fb84b';
    ctx.lineWidth = 2.0;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 11);
    ctx.lineTo(0, 17);
    ctx.stroke();

    // Corpo da folha verde viva com contorno verde-limão (fiel à Bussola.png!)
    ctx.beginPath();
    ctx.moveTo(0, -17);
    ctx.quadraticCurveTo(10.5, -2.5, 8, 5.5);
    ctx.quadraticCurveTo(4, 11, 0, 12.5);
    ctx.quadraticCurveTo(-4, 11, -8, 5.5);
    ctx.quadraticCurveTo(-10.5, -2.5, 0, -17);
    ctx.closePath();
    ctx.fillStyle = '#24c855';
    ctx.fill();
    ctx.strokeStyle = '#7bf527';
    ctx.lineWidth = 1.9;
    ctx.stroke();

    // Nervura central e nervuras laterais
    ctx.strokeStyle = '#178739';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, -13);
    ctx.lineTo(0, 11.5);
    ctx.moveTo(0, -3);
    ctx.lineTo(4.8, -6.5);
    ctx.moveTo(0, -3);
    ctx.lineTo(-4.8, -6.5);
    ctx.moveTo(0, 4);
    ctx.lineTo(5.8, 0.5);
    ctx.moveTo(0, 4);
    ctx.lineTo(-5.8, 0.5);
    ctx.stroke();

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
        `Região ${regionIdx} (${chunkX},${chunkY}) · ${this.dayNight.getPhaseLabel()} · ${modeTag} · ${this.player.getCompassLabel()} · ${speedPct}%${camTag}${lakeHint}`;
    }

    // Atualiza painel do Modo Desenvolvedor (apenas se estiver visível!)
    if (this.devPanelEl && !this.devPanelEl.classList.contains('system-ui-hidden')) {
      if (this.devFpsBadgeEl) {
        this.devFpsBadgeEl.textContent = `${Math.round(this.smoothedFps)} FPS`;
      }
      if (this.devTimeLabelEl) {
        this.devTimeLabelEl.textContent =
          `${this.dayNight.getPhaseLabel()} · ${this.dayNight.getRemainingPhaseClock()}`;
      }
      if (this.devTimeSliderEl && document.activeElement !== this.devTimeSliderEl) {
        this.devTimeSliderEl.value = String(Math.round(this.dayNight.getNormalizedTime() * 1000));
      }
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
