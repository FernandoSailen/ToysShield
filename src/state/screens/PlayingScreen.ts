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
import {
  CombatPhysics,
  type CombatantActor,
} from '../../core/combat/CombatPhysics.ts';
import { DualHandController } from '../../core/combat/DualHandController.ts';
import { PotionEffectSystem } from '../../core/combat/PotionEffectSystem.ts';
import { StaminaSystem } from '../../core/combat/StaminaSystem.ts';
import { DuelOpponent } from '../../core/entities/DuelOpponent.ts';
import type { HandSide } from '../../core/entities/Hand.ts';
import { createCutFlowerItem, POTION_HEX } from '../../core/entities/Item.ts';
import {
  LOCOMOTION_CONSTANTS,
  Player,
  type PlayerGuardInput,
} from '../../core/entities/Player.ts';
import { InventorySystem } from '../../core/inventory/InventorySystem.ts';
import { clamp, DEG, positiveMod, smoothstep, TAU } from '../../core/math/MathUtils.ts';
import { Vector2 } from '../../core/math/Vector2.ts';
import type { GameSettings } from '../../core/settings/GameSettings.ts';
import { DroppedItem } from '../../core/world/DroppedItem.ts';
import {
  GrassSimulation,
  type GrassDisturber,
} from '../../core/world/GrassSimulation.ts';
import { WindField } from '../../core/world/WindField.ts';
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
const PICKUP_RADIUS = 72;
const AUTO_REACH_RADIUS = 112;
const PICKUP_GRAB_DURATION = 0.11;
const PICKUP_RETRACT_DURATION = 0.14;
const SOLID_BODY_RADIUS = 16;

interface ActivePickupReach {
  side: HandSide;
  drop: DroppedItem;
  phase: 'EXTENDING' | 'RETRACTING';
  elapsed: number;
  lastLocalX: number;
  lastLocalY: number;
}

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
  private readonly opponent: DuelOpponent;
  private readonly stamina: StaminaSystem;
  private readonly potionEffects: PotionEffectSystem;
  private readonly inventory: InventorySystem;
  private readonly dualHands: DualHandController;
  private readonly combatPhysics: CombatPhysics;
  private readonly droppedItems: DroppedItem[] = [];
  /** Sequência curta de esticar a mão vazia -> agarrar -> recolher o drop ao apertar [F] */
  private activePickup: ActivePickupReach | null = null;

  // Estado de integridade / feedback físico do jogador no duelo
  private readonly playerMaxHealth = 100;
  private playerHealth = 100;
  private playerHitCooldown = 0;
  private playerDamageFlash = 0;
  private playerStumbleTimer = 0;
  /** Impulso corporal breve para frente ao desferir socos agressivos / COMBO_PUNCH */
  private punchLungeVx = 0;
  private punchLungeVy = 0;
  private drinkGlugCooldown = 0;
  private waterFillSfxCooldown = 0;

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
  private potionBuffsColEl: HTMLDivElement | null = null;
  private leftHandChipEl: HTMLSpanElement | null = null;
  private rightHandChipEl: HTMLSpanElement | null = null;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;
  private unsubscribeInventory: (() => void) | null = null;
  private unsubscribeSettings: (() => void) | null = null;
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

    this.world = new WorldMap(1800, 1350);
    this.windField = new WindField();
    this.grassSimulation = new GrassSimulation();
    this.player = new Player(0, 0);
    this.opponent = new DuelOpponent(230, -10);
    this.stamina = new StaminaSystem(160);
    this.potionEffects = new PotionEffectSystem();
    this.inventory = new InventorySystem();
    this.dualHands = new DualHandController(settings, this.stamina);
    this.dualHands.syncInventory(
      this.inventory.leftHandItem,
      this.inventory.rightHandItem,
    );
    this.combatPhysics = new CombatPhysics();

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
        this.soundEffects.playBuffActivated();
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
    this.potionEffects.clearAll();
    this.drinkGlugCooldown = 0;
    this.activePickup = null;
    this.dualHands.leftHand.reachBlend = 0;
    this.dualHands.rightHand.reachBlend = 0;
    this.dualHands.releaseHands();
    this.dualHands.syncInventory(
      this.inventory.leftHandItem,
      this.inventory.rightHandItem,
    );

    // Posiciona o oponente próximo ao jogador (a ~220px à direita) para duelo imediato!
    const oppStartX =
      this.player.position.x + 220 < this.world.halfWidth - 90
        ? this.player.position.x + 220
        : this.player.position.x - 220;
    this.opponent.body.position.set(oppStartX, this.player.position.y - 10);
    this.opponent.health = this.opponent.maxHealth;

    this.camera.snapTo(this.player.position);

    this.unsubscribeInventory = this.inventory.subscribe(() => {
      this.dualHands.syncInventory(
        this.inventory.leftHandItem,
        this.inventory.rightHandItem,
      );
      this.syncHud();
    });

    this.input.consumeMouseFrame();
    this.input.consumeShiftToggle();
    this.input.consumeInventoryToggle();
    this.input.consumeDropTrigger();
    this.input.consumePickupTrigger();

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
    this.potionBuffsColEl = staminaDock.querySelector<HTMLDivElement>('#potion-buffs-col');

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
    this.potionBuffsColEl = null;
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
    if (this.input.consumeInventoryToggle()) {
      if (this.overlayMode === 'CLOSED') {
        this.setOverlayMode('INVENTORY', context);
      } else if (this.overlayMode === 'INVENTORY') {
        this.setOverlayMode('CLOSED', context);
      }
    }

    const isPlayingActive = this.overlayMode === 'CLOSED';
    let intent = isPlayingActive
      ? this.input.getMovementIntent()
      : new Vector2(0, 0);

    // Leve perturbação de passo se o oponente encostou por trás/por baixo!
    this.playerStumbleTimer = Math.max(0, this.playerStumbleTimer - dt);
    if (this.playerStumbleTimer > 0) {
      intent = intent.scale(0.45);
    }

    // Etapa 6.6: Atualiza timers dos buffs de poção e sincroniza multiplicadores!
    this.potionEffects.update(dt);
    const buffMods = this.potionEffects.getModifiers();
    this.stamina.dropSusceptibility = buffMods.dropSusceptibility;
    this.stamina.regenMultiplier = buffMods.staminaRegenMultiplier;
    const effectiveMaxHealth = this.playerMaxHealth + buffMods.maxHealthBonus;
    if (this.playerHealth > effectiveMaxHealth) {
      this.playerHealth = effectiveMaxHealth;
    }

    this.playerDamageFlash = Math.max(0, this.playerDamageFlash - dt * 3.8);
    // Regeneração de vida (acelerada com Poção Verde de Vitalidade & Virtude!)
    if (this.playerHealth < effectiveMaxHealth && (this.playerHitCooldown <= 0 || buffMods.bonusHealthRegenPerSec > 0)) {
      const regenPerSec =
        (this.playerHitCooldown <= 0 ? 3.2 : 0) + buffMods.bonusHealthRegenPerSec;
      this.playerHealth = Math.min(effectiveMaxHealth, this.playerHealth + regenPerSec * dt);
    }

    // Clique único em Shift alterna ANDAR <-> CORRER (bloqueado enquanto estiver sem fôlego!)
    if (this.input.consumeShiftToggle() && isPlayingActive) {
      if (!this.player.sprintMode && this.stamina.exhausted) {
        // Sem fôlego: não consegue disparar corrida até recuperar stamina
      } else {
        this.player.toggleSprintMode();
      }
    }

    // Etapa 6.1: CORRER consome stamina continuamente; se zerar, força voltar para Caminhada!
    const isRunningFast =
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

    const playerScreen = this.camera.worldToScreen(
      this.player.position.x,
      this.player.position.y,
      viewportW,
      viewportH,
    );

    if (this.input.consumeDropTrigger() && isPlayingActive) {
      this.handleDropFromActiveHands(mouse.leftDown, mouse.rightDown);
    }

    if (this.input.consumePickupTrigger() && isPlayingActive) {
      this.handlePickupNearest();
    }

    // 1. Atualiza as Duas Mãos e Stamina do jogador (inclui corrida, agachar, poções e combo de socos!)
    const crouchDown =
      isPlayingActive && this.input.isCrouchDown(this.settings.getSnapshot().crouchKey);
    this.drinkGlugCooldown = Math.max(0, this.drinkGlugCooldown - dt);

    if (isPlayingActive) {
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
        this.soundEffects.playDrinkGlug();
        this.drinkGlugCooldown = 0.3;
      }
      for (const drunk of handStep.consumedPotions) {
        this.inventory.setHandPotionFill(drunk.side, 0);
        this.potionEffects.applyPotion(drunk.color);
        this.soundEffects.playBuffActivated();

        // Poção Verde também concede surto imediato de vitalidade e fôlego pleno!
        if (drunk.color === 'green') {
          this.playerHealth = Math.min(this.playerMaxHealth + 45, this.playerHealth + 55);
          this.stamina.current = this.stamina.max;
          this.stamina.exhausted = false;
          this.stamina.gripOverload = 0;
        }
      }

      // Etapa 6.3: impulso atlético à frente ao socar (ainda mais explosivo no COMBO_PUNCH!)
      if (handStep.punchBodyLungeX !== 0 || handStep.punchBodyLungeY !== 0) {
        this.punchLungeVx += handStep.punchBodyLungeX;
        this.punchLungeVy += handStep.punchBodyLungeY;
      }
      if (handStep.triggeredComboPunch) {
        this.soundEffects.playPunchSnap(true);
        this.screenShake.addTrauma(0.18);
      } else if (handStep.triggeredPunch) {
        this.soundEffects.playPunchSnap(false);
      }

      // Etapa 6.1 refinada: feedback progressivo de screen shake ao longo dos 5s de fadiga!
      if (
        handStep.isPushingWhileExhausted &&
        this.stamina.exhausted &&
        this.stamina.gripOverload > 0.03
      ) {
        // Cresce de tremor sutil (0.16) até vibração intensa (0.64) no 5º segundo antes de cair!
        const fatigueTrauma = 0.16 + this.stamina.gripOverload * 0.48;
        this.screenShake.applySustainedFloor(fatigueTrauma);
      }

      // Etapa 6.1: após >= 5s exigindo sem stamina, a mão cede e solta a arma/escudo!
      for (const droppedSide of handStep.exhaustionDroppedSides) {
        this.dropHandByExhaustion(droppedSide);
      }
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
    const aimYaw = positiveMod(Math.atan2(relXProto, zEst), TAU);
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
    const playerCombatant: CombatantActor = {
      id: 'local-player',
      position: this.player.position,
      velocity: this.player.velocity,
      crouchAmount: this.player.crouchAmount,
      leftHand: this.dualHands.leftHand,
      rightHand: this.dualHands.rightHand,
      stamina: this.stamina,
      health: this.playerHealth,
      maxHealth: effectiveMaxHealth,
      hitCooldown: this.playerHitCooldown,
      attackForceMultiplier: buffMods.attackForceMultiplier,
      damageMultiplier: buffMods.damageMultiplier,
      incomingDamageMultiplier: buffMods.incomingDamageMultiplier,
      unstoppableTrajectory: buffMods.unstoppableTrajectory,
      onDamaged: () => {
        this.playerDamageFlash = 1.0;
      },
      onExhaustedDisarm: (side) => {
        this.dropHandByExhaustion(side);
      },
    };
    const opponentCombatant = this.opponent.asCombatant();

    const combatEvents = this.combatPhysics.stepDuel(
      dt,
      playerCombatant,
      opponentCombatant,
    );

    this.playerHealth = playerCombatant.health;
    this.playerHitCooldown = playerCombatant.hitCooldown;
    if (this.playerHealth <= 0) {
      // Sem tela de "game over" definitivo: recupera fôlego após breve recuo
      this.playerHealth = this.playerMaxHealth;
    }
    this.opponent.applyCombatantSync(opponentCombatant);

    // Dispara faíscas de fogo, screen shake e SFX conforme Configurações ao vivo!
    for (const ev of combatEvents) {
      this.sparkSystem.emitForEvent(ev);
      this.soundEffects.playForEvent(ev);

      if (ev.kind === 'SWORD_CLASH') {
        this.screenShake.addTrauma(0.42 + ev.intensity * 0.48);
      } else if (ev.kind === 'SHIELD_BLOCK') {
        this.screenShake.addTrauma(0.24 + ev.intensity * 0.25);
      } else if (ev.kind === 'BODY_HIT') {
        this.screenShake.addTrauma(0.32 + ev.intensity * 0.28);
      } else if (ev.kind === 'PUNCH_HIT') {
        this.screenShake.addTrauma(
          ev.intensity >= 0.92 ? 0.52 : 0.28 + ev.intensity * 0.22,
        );
      }
    }

    // 6. Atualiza flora cortável, lago (encher garrafas), drops, esticada vazia, câmera, vento e grama
    this.world.updateFlora(dt);
    if (isPlayingActive) {
      this.updateSwordFloraCutting();
    }
    this.updateLakeWaterFilling(dt, isPlayingActive);

    for (const drop of this.droppedItems) {
      drop.update(dt, this.world);
    }

    this.updateEmptyHandDropReach(dt, isPlayingActive);

    this.sparkSystem.update(dt);
    this.screenShake.update(dt);
    this.camera.follow(this.player.position, dt, viewportW, viewportH, this.world);
    this.windField.update(dt, this.world);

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
    const splitY = Math.max(this.player.position.y, this.opponent.body.position.y) + 3;

    ctx.save();
    // Aplica Screen Shake (vibração de tela desativável nas Configurações!)
    ctx.translate(this.screenShake.offsetX, this.screenShake.offsetY);

    // Camada 1: chão verde suave + grama e flores ATRÁS dos duelistas
    this.worldRenderer.renderBackLayer(ctx, width, height, this.camera, this.world, splitY);

    // Camada 1.5: itens dropados fisicamente no chão
    const nearest = this.overlayMode === 'CLOSED' ? this.findNearestDroppedItem() : null;
    this.worldRenderer.renderDroppedItems(
      ctx,
      width,
      height,
      this.camera,
      this.droppedItems,
      nearest,
    );

    // Camada 2: Jogador e Oponente ordenados por profundidade Y (2.5D natural!)
    const activeMods = this.potionEffects.getModifiers();
    const effectivePlayerMaxHp = this.playerMaxHealth + activeMods.maxHealthBonus;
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
          activeBuffColors: activeMods.activeBuffs.map((b) => b.color),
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
          isOpponent: true,
        },
      );
    };

    if (this.player.position.y <= this.opponent.body.position.y) {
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
      splitY,
    );

    // Camada 4: faíscas de fogo e clarões de choque de espada (por cima de tudo!)
    this.sparkSystem.render(ctx, width, height, this.camera);

    ctx.restore();
  }

  /**
   * Etapa 6.1: quando o personagem exige demais já sem stamina, a mão perde
   * a firmeza e deixa a arma ou o escudo cair no chão (precisando pegar de volta!).
   */
  private dropHandByExhaustion(side: HandSide): void {
    const dropped = this.inventory.dropFromHand(side);
    if (!dropped) return;

    const hand = side === 'LEFT' ? this.dualHands.leftHand : this.dualHands.rightHand;
    const angle = hand.itemAngle + (Math.random() - 0.5) * 0.7;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);

    this.droppedItems.push(
      new DroppedItem(
        dropped,
        this.player.position.x + dx * 18,
        this.player.position.y + dy * 14,
        dx * 1.15,
        dy * 1.15,
      ),
    );
    this.screenShake.addTrauma(0.28);
  }

  private handleDropFromActiveHands(leftDown: boolean, rightDown: boolean): void {
    const forwardX = Math.sin(this.player.yaw);
    const forwardY = -Math.cos(this.player.yaw);

    if (leftDown) {
      const dropped = this.inventory.dropFromHand('LEFT');
      if (dropped) {
        const angle = this.dualHands.leftHand.itemAngle;
        const dx = Math.cos(angle) * 0.7 + forwardX * 0.3;
        const dy = Math.sin(angle) * 0.7 + forwardY * 0.3;
        const len = Math.hypot(dx, dy) || 1;
        this.droppedItems.push(
          new DroppedItem(
            dropped,
            this.player.position.x + (dx / len) * 14,
            this.player.position.y + (dy / len) * 10,
            dx / len,
            dy / len,
          ),
        );
      }
    }

    if (rightDown) {
      const dropped = this.inventory.dropFromHand('RIGHT');
      if (dropped) {
        const angle = this.dualHands.rightHand.itemAngle;
        const dx = Math.cos(angle) * 0.7 + forwardX * 0.3;
        const dy = Math.sin(angle) * 0.7 + forwardY * 0.3;
        const len = Math.hypot(dx, dy) || 1;
        this.droppedItems.push(
          new DroppedItem(
            dropped,
            this.player.position.x + (dx / len) * 14,
            this.player.position.y + (dy / len) * 10,
            dx / len,
            dy / len,
          ),
        );
      }
    }
  }

  private findNearestDroppedItem(maxRadius = PICKUP_RADIUS): DroppedItem | null {
    let best: DroppedItem | null = null;
    let bestDist = maxRadius;

    for (const drop of this.droppedItems) {
      const d = this.player.position.distanceTo(drop.position);
      if (d <= bestDist) {
        bestDist = d;
        best = drop;
      }
    }
    return best;
  }

  /**
   * Converte a posição atual de um drop no chão para o espaço local do boneco
   * (unidades do protótipo relativo aos pés) para o IK da mão vazia mirar exato!
   */
  private dropToLocalProto(drop: DroppedItem): { x: number; y: number } {
    const scale = LOCOMOTION_CONSTANTS.RENDER_SCALE;
    return {
      x: (drop.position.x - this.player.position.x) / scale,
      y: (drop.position.y - drop.z - 6 - this.player.position.y) / scale,
    };
  }

  /**
   * Escolhe qual mão VAZIA deve esticar em direção ao drop.
   * Regra da Etapa 6.2: se ambas as mãos estiverem ocupadas, retorna null
   * (mão ocupada NUNCA estica em direção ao drop!).
   */
  private selectEmptyHandForDrop(
    drop: DroppedItem,
    requireNotClicked: boolean,
  ): HandSide | null {
    const lh = this.dualHands.leftHand;
    const rh = this.dualHands.rightHand;

    const leftAvail = lh.equippedItem === 'EMPTY' && (!requireNotClicked || !lh.isActive);
    const rightAvail = rh.equippedItem === 'EMPTY' && (!requireNotClicked || !rh.isActive);

    if (!leftAvail && !rightAvail) return null;
    if (leftAvail && !rightAvail) return 'LEFT';
    if (rightAvail && !leftAvail) return 'RIGHT';

    // Se uma das mãos vazias já está esticada em direção ao drop, mantém a continuidade dela!
    if (lh.reachBlend > rh.reachBlend + 0.18) return 'LEFT';
    if (rh.reachBlend > lh.reachBlend + 0.18) return 'RIGHT';

    // Ambas vazias: escolhe o braço mais natural para o lado do drop (ou tipo do item)
    const dx = drop.position.x - this.player.position.x;
    if (dx < -10) return 'LEFT';
    if (dx > 10) return 'RIGHT';
    return drop.item.kind === 'SHIELD' ? 'LEFT' : 'RIGHT';
  }

  /**
   * Etapa 6.2: estica automaticamente a mão vazia em direção ao drop próximo
   * e anima o avanço + recolhimento ao coletar com [F].
   */
  private updateEmptyHandDropReach(dt: number, isPlayingActive: boolean): void {
    const lh = this.dualHands.leftHand;
    const rh = this.dualHands.rightHand;

    if (!isPlayingActive) {
      if (this.activePickup?.phase === 'EXTENDING') {
        this.activePickup = null;
      }
      lh.stepAutoReach(dt, 0, 0, 0, 12);
      rh.stepAutoReach(dt, 0, 0, 0, 12);
      return;
    }

    // 1. Sequência ativa de coleta [F] com mão vazia (esticar -> pegar -> recolher)
    if (this.activePickup) {
      const ap = this.activePickup;
      const activeHand = ap.side === 'LEFT' ? lh : rh;
      const otherHand = ap.side === 'LEFT' ? rh : lh;
      otherHand.stepAutoReach(dt, 0, 0, 0, 14);
      ap.elapsed += dt;

      if (ap.phase === 'EXTENDING') {
        const dropIdx = this.droppedItems.indexOf(ap.drop);
        if (dropIdx === -1 || activeHand.equippedItem !== 'EMPTY') {
          this.activePickup = null;
          activeHand.stepAutoReach(dt, 0, 0, 0, 16);
          return;
        }

        const local = this.dropToLocalProto(ap.drop);
        ap.lastLocalX = local.x;
        ap.lastLocalY = local.y;
        activeHand.stepAutoReach(dt, 1.0, local.x, local.y, 34);

        if (ap.elapsed >= PICKUP_GRAB_DURATION) {
          this.droppedItems.splice(dropIdx, 1);
          this.inventory.pickupItemIntoHand(ap.drop.item, ap.side);
          this.soundEffects.playPickup();
          ap.phase = 'RETRACTING';
          ap.elapsed = 0;
        }
        return;
      }

      // Fase RETRACTING: puxa o item recém-agarrado do chão de volta à postura natural
      if (activeHand.isActive) {
        this.activePickup = null;
        activeHand.stepAutoReach(dt, 0, 0, 0, 28);
        return;
      }

      const retractT = clamp(ap.elapsed / PICKUP_RETRACT_DURATION, 0, 1);
      activeHand.stepAutoReach(dt, 1 - retractT, ap.lastLocalX, ap.lastLocalY, 24);
      if (retractT >= 1) {
        this.activePickup = null;
      }
      return;
    }

    // 2. Proximidade passiva: se houver um drop perto e uma mão VAZIA livre, estica automaticamente!
    const nearDrop = this.findNearestDroppedItem(AUTO_REACH_RADIUS);
    const chosenSide = nearDrop ? this.selectEmptyHandForDrop(nearDrop, true) : null;

    if (nearDrop && chosenSide) {
      const dist = this.player.position.distanceTo(nearDrop.position);
      const reachFactor = smoothstep(AUTO_REACH_RADIUS, 54, dist) * 0.94;
      const local = this.dropToLocalProto(nearDrop);

      if (chosenSide === 'LEFT') {
        lh.stepAutoReach(dt, reachFactor, local.x, local.y, 12);
        rh.stepAutoReach(dt, 0, 0, 0, 12);
      } else {
        rh.stepAutoReach(dt, reachFactor, local.x, local.y, 12);
        lh.stepAutoReach(dt, 0, 0, 0, 12);
      }
    } else {
      // Mãos ocupadas ou nenhum drop próximo -> nenhuma mão estica!
      lh.stepAutoReach(dt, 0, 0, 0, 12);
      rh.stepAutoReach(dt, 0, 0, 0, 12);
    }
  }

  private handlePickupNearest(): void {
    const nearest = this.findNearestDroppedItem(PICKUP_RADIUS);
    if (!nearest) return;

    // Evita duplicar coleta caso já esteja no meio da animação de 0.11s para este mesmo item
    if (this.activePickup?.phase === 'EXTENDING' && this.activePickup.drop === nearest) {
      return;
    }

    // Se há uma mão vazia, dispara a animação de esticar e agarrar diretamente com ela!
    const emptySide = this.selectEmptyHandForDrop(nearest, false);
    if (emptySide) {
      const local = this.dropToLocalProto(nearest);
      this.activePickup = {
        side: emptySide,
        drop: nearest,
        phase: 'EXTENDING',
        elapsed: 0,
        lastLocalX: local.x,
        lastLocalY: local.y,
      };
      return;
    }

    // Ambas as mãos ocupadas: guarda direto na bolsa sem esticar nenhum braço!
    const idx = this.droppedItems.indexOf(nearest);
    if (idx !== -1) {
      this.droppedItems.splice(idx, 1);
      this.inventory.pickupItem(nearest.item);
      this.soundEffects.playPickup();
    }
  }

  /**
   * Etapa 6.7: cortar flores coloridas (vermelha/azul/laranja) e arbustos verdes
   * densos com a espada! Ao passar a lâmina, a planta cai do talo como drop
   * coletável para o inventário e craft!
   */
  private updateSwordFloraCutting(): void {
    const scale = LOCOMOTION_CONSTANTS.RENDER_SCALE;
    const shoulderY = this.player.position.y - 44 + this.player.crouchAmount * 16;
    const swordLen = 58 * scale;

    for (const hand of [this.dualHands.leftHand, this.dualHands.rightHand]) {
      if (hand.equippedItem !== 'SWORD' || !hand.isActive) continue;
      const swinging =
        hand.motionMode === 'THRUST' ||
        hand.motionMode === 'SWING' ||
        hand.motionMode === 'FRENETIC' ||
        hand.smoothedSpeed > 135;
      if (!swinging) continue;

      const shoulderOffX = hand.side === 'RIGHT' ? 7 : -7;
      const ax = this.player.position.x + shoulderOffX + hand.currentX * scale;
      const ay = shoulderY + hand.currentY * scale;
      const bx = ax + Math.cos(hand.itemAngle) * swordLen;
      const by = ay + Math.sin(hand.itemAngle) * swordLen;

      const minX = Math.min(ax, bx) - 24;
      const maxX = Math.max(ax, bx) + 24;
      const minY = Math.min(ay, by) - 24;
      const maxY = Math.max(ay, by) + 32;

      const abx = bx - ax;
      const aby = by - ay;
      const abLen2 = abx * abx + aby * aby || 1;

      this.world.forEachFlowerInRect(minX, minY, maxX, maxY, (flower) => {
        if (flower.cut) return;
        const fx = flower.x;
        const fy = flower.y - flower.stemHeight * 0.5;
        const t = clamp(((fx - ax) * abx + (fy - ay) * aby) / abLen2, 0, 1);
        const cx = ax + abx * t;
        const cy = ay + aby * t;
        if (Math.hypot(fx - cx, fy - cy) <= 22) {
          flower.cut = true;
          flower.regrowTimer = 28;

          const spd = Math.hypot(hand.vx, hand.vy) || 1;
          const dirX = spd > 20 ? hand.vx / spd : Math.cos(hand.itemAngle);
          const dirY = spd > 20 ? hand.vy / spd : Math.sin(hand.itemAngle);

          this.droppedItems.push(
            new DroppedItem(
              createCutFlowerItem(flower.color),
              flower.x,
              flower.y - 4,
              dirX * 0.65,
              dirY * 0.65,
            ),
          );
          this.soundEffects.playPlantCut();
          this.sparkSystem.emitPlantCut(flower.x, flower.y - 10, flower.color);
        }
      });
    }
  }

  /**
   * Etapa 6.7: ao agachar na margem do lago segurando uma Garrafa Vazia e
   * apontando o mouse para baixo, enche a garrafa com água para o Craft 2×2!
   */
  private updateLakeWaterFilling(dt: number, isPlayingActive: boolean): void {
    this.waterFillSfxCooldown = Math.max(0, this.waterFillSfxCooldown - dt);
    const nearLake = this.world.isNearLakeShore(
      this.player.position.x,
      this.player.position.y,
      62,
    );

    for (const hand of [this.dualHands.leftHand, this.dualHands.rightHand]) {
      if (
        isPlayingActive &&
        nearLake &&
        this.player.isCrouching &&
        hand.equippedItem === 'BOTTLE_EMPTY' &&
        hand.isActive &&
        hand.currentY > 12
      ) {
        hand.isFillingWater = true;
        hand.motionMode = 'FILLING_WATER';
        hand.waterFillProgress = Math.min(1, hand.waterFillProgress + dt / 1.1);

        if (this.waterFillSfxCooldown <= 0) {
          this.soundEffects.playWaterFill();
          this.waterFillSfxCooldown = 0.28;
        }

        if (hand.waterFillProgress >= 1) {
          hand.waterFillProgress = 0;
          hand.isFillingWater = false;
          if (this.inventory.fillHandBottleWithWater(hand.side)) {
            this.soundEffects.playBuffActivated();
          }
        }
      } else {
        hand.isFillingWater = false;
        hand.waterFillProgress = Math.max(0, hand.waterFillProgress - dt * 1.4);
      }
    }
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
      this.hudStatusPill.textContent =
        `${modeTag} · ${this.player.getCompassLabel()} · ${this.player.getStateLabel()} · ${speedPct}%${lakeHint}`;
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

    if (this.potionBuffsColEl) {
      const buffs = this.potionEffects.getModifiers().activeBuffs;
      if (buffs.length === 0) {
        if (this.potionBuffsColEl.childElementCount > 0) {
          this.potionBuffsColEl.innerHTML = '';
        }
      } else {
        this.potionBuffsColEl.innerHTML = buffs
          .map((b) => {
            const pct = Math.round((b.remaining / b.duration) * 100);
            const hex = POTION_HEX[b.color].fill;
            return `<div class="potion-buff-orb" title="${b.color}"><div class="potion-buff-orb-fill" style="height:${pct}%;background:${hex}"></div></div>`;
          })
          .join('');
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
