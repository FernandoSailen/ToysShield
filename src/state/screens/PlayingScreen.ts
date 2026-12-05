/**
 * ============================================================================
 * ARQUIVO: src/state/screens/PlayingScreen.ts
 * CAMADA: state/screens (Tela do Mundo em Tempo Real)
 * RESPONSABILIDADE: Orquestrar toda a simulação jogável em tempo real:
 *                   - Clique único em Shift alternando ANDAR <-> CORRER;
 *                   - Player (Caminhada 360°, Corrida 360°, Frenagem 3D,
 *                     Parada Suave e Base de Guarda 3D Parado com o mouse);
 *                   - DualHandController + StaminaSystem + InventorySystem;
 *                   - Tecla E: abre/fecha Bolsa de Mantimentos em tempo real
 *                     (com Mão Preta e 4 slots rápidos, SEM pausar o mundo);
 *                   - Tecla Q: dropa no chão o item da mão cujo clique estiver
 *                     ativo; Tecla F: recolhe item caído no chão;
 *                   - WindField + GrassSimulation + Menu ESC em tempo real.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/combat/DualHandController.ts,
 *               src/core/combat/StaminaSystem.ts,
 *               src/core/entities/Player.ts,
 *               src/core/inventory/InventorySystem.ts,
 *               src/core/math/MathUtils.ts,
 *               src/core/math/Vector2.ts,
 *               src/core/settings/GameSettings.ts,
 *               src/core/world/DroppedItem.ts,
 *               src/core/world/GrassSimulation.ts,
 *               src/core/world/WindField.ts,
 *               src/core/world/WorldMap.ts,
 *               src/infrastructure/input/InputManager.ts,
 *               src/infrastructure/platform/AppLifecycle.ts,
 *               src/infrastructure/storage/StorageManager.ts,
 *               src/presentation/renderer/Camera2D.ts,
 *               src/presentation/renderer/StickmanRenderer.ts,
 *               src/presentation/renderer/WorldRenderer.ts,
 *               src/presentation/ui/InventoryOverlay.ts,
 *               src/state/ScreenState.ts,
 *               src/state/screens/SettingsScreen.ts
 * - Usado por: src/main.ts
 * ============================================================================
 */

import { DualHandController } from '../../core/combat/DualHandController.ts';
import { StaminaSystem } from '../../core/combat/StaminaSystem.ts';
import {
  LOCOMOTION_CONSTANTS,
  Player,
  type PlayerGuardInput,
} from '../../core/entities/Player.ts';
import { InventorySystem } from '../../core/inventory/InventorySystem.ts';
import { clamp, DEG, positiveMod, TAU } from '../../core/math/MathUtils.ts';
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
import { Camera2D } from '../../presentation/renderer/Camera2D.ts';
import { StickmanRenderer } from '../../presentation/renderer/StickmanRenderer.ts';
import { WorldRenderer } from '../../presentation/renderer/WorldRenderer.ts';
import { InventoryOverlay } from '../../presentation/ui/InventoryOverlay.ts';
import type { ScreenContext, ScreenId, ScreenState } from '../ScreenState.ts';
import { mountSettingsControls } from './SettingsScreen.ts';

type OverlayMode = 'CLOSED' | 'INVENTORY' | 'ESC_MENU' | 'ESC_SETTINGS';

const CAM_PITCH_SIN = Math.sin(26 * DEG);
const PICKUP_RADIUS = 68;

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
  private readonly stamina: StaminaSystem;
  private readonly inventory: InventorySystem;
  private readonly dualHands: DualHandController;
  private readonly droppedItems: DroppedItem[] = [];

  // Camada presentation/ (Renderização e UI do Inventário)
  private readonly camera: Camera2D;
  private readonly worldRenderer: WorldRenderer;
  private readonly stickmanRenderer: StickmanRenderer;
  private readonly inventoryOverlay: InventoryOverlay;

  private readonly grassDisturbers: GrassDisturber[] = [
    { x: 0, y: 0, vx: 0, vy: 0, radius: 34, intensity: 1 },
  ];

  private overlayMode: OverlayMode = 'CLOSED';
  private overlayRoot: HTMLDivElement | null = null;
  private topHudEl: HTMLDivElement | null = null;
  private bottomSystemUiEl: HTMLDivElement | null = null;
  private hudStatusPill: HTMLSpanElement | null = null;
  private staminaFillEl: HTMLDivElement | null = null;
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
    this.stamina = new StaminaSystem(100);
    this.inventory = new InventorySystem();
    this.dualHands = new DualHandController(settings, this.stamina);
    this.dualHands.syncInventory(
      this.inventory.leftHandItem,
      this.inventory.rightHandItem,
    );

    this.camera = new Camera2D();
    this.worldRenderer = new WorldRenderer(settings);
    this.stickmanRenderer = new StickmanRenderer();
    this.inventoryOverlay = new InventoryOverlay(this.inventory, () => {
      if (this.currentContext) {
        this.setOverlayMode('CLOSED', this.currentContext);
      }
    });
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
    this.stamina.current = this.stamina.max;
    this.stamina.exhausted = false;
    this.dualHands.releaseHands();
    this.dualHands.syncInventory(
      this.inventory.leftHandItem,
      this.inventory.rightHandItem,
    );
    this.camera.snapTo(this.player.position);

    // Sempre que o inventário mudar (arrastar/trocar/dropar/pegar), atualiza as mãos ao vivo!
    this.unsubscribeInventory = this.inventory.subscribe(() => {
      this.dualHands.syncInventory(
        this.inventory.leftHandItem,
        this.inventory.rightHandItem,
      );
      this.syncHud();
    });

    // Descarta cliques/teclas residuais vindos da Tela Inicial
    this.input.consumeMouseFrame();
    this.input.consumeShiftToggle();
    this.input.consumeInventoryToggle();
    this.input.consumeDropTrigger();
    this.input.consumePickupTrigger();

    // Conecta o provedor real de save ao AppLifecycle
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
      <span class="hud-pill">WASD: Mover · Shift: Correr · E: Bolsa · Clique+Q: Dropar · ESC: Menu</span>
    `;
    context.uiLayer.appendChild(hud);
    this.topHudEl = hud;
    this.hudStatusPill = hud.querySelector<HTMLSpanElement>('#hud-locomotion');

    // Barra Vertical Minimalista de Stamina no canto esquerdo (sempre visível e sem texto!)
    const staminaDock = document.createElement('div');
    staminaDock.className = 'stamina-vertical-dock';
    staminaDock.innerHTML = `
      <div class="stamina-vertical-shell" aria-label="Stamina">
        <div class="stamina-vertical-track">
          <div class="stamina-vertical-fill" id="stamina-fill"></div>
        </div>
      </div>
    `;
    context.uiLayer.appendChild(staminaDock);
    this.staminaFillEl = staminaDock.querySelector<HTMLDivElement>('#stamina-fill');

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

    // Aplica visibilidade inicial da UI do sistema e reage ao vivo às Configurações
    const applySystemUiVisibility = (visible: boolean): void => {
      this.topHudEl?.classList.toggle('system-ui-hidden', !visible);
      this.bottomSystemUiEl?.classList.toggle('system-ui-hidden', !visible);
    };
    applySystemUiVisibility(this.settings.getSnapshot().visuals.systemUi);
    this.unsubscribeSettings = this.settings.subscribe((snap) => {
      applySystemUiVisibility(snap.visuals.systemUi);
    });

    this.syncHud();

    // Container de overlays (Inventário "E" e Menu "ESC" em tempo real)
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
    this.staminaFillEl = null;
    this.leftHandChipEl = null;
    this.rightHandChipEl = null;
    this.currentContext = null;
    this.overlayMode = 'CLOSED';
  }

  /**
   * Regra de Ouro (Tempo Real Absoluto):
   * Mesmo com a Bolsa (E) ou o Menu (ESC) abertos, TODO o mundo atrás
   * continua vivo — vento, grama reativa, itens quicando, stamina e inércia!
   */
  public update(dt: number, context: ScreenContext): void {
    // 1. Alterna Inventário na tecla "E" (em tempo real, sem pausar!)
    if (this.input.consumeInventoryToggle()) {
      if (this.overlayMode === 'CLOSED') {
        this.setOverlayMode('INVENTORY', context);
      } else if (this.overlayMode === 'INVENTORY') {
        this.setOverlayMode('CLOSED', context);
      }
    }

    const isPlayingActive = this.overlayMode === 'CLOSED';
    const intent = isPlayingActive
      ? this.input.getMovementIntent()
      : new Vector2(0, 0);

    // Clique único na tecla Shift alterna modo ANDAR <-> CORRER
    if (this.input.consumeShiftToggle() && isPlayingActive) {
      this.player.toggleSprintMode();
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

    // 2. Regra do Drop com a tecla "Q":
    //    Dropa o item da mão cujo clique do mouse estiver ativo (Esq, Dir ou ambos)!
    if (this.input.consumeDropTrigger() && isPlayingActive) {
      this.handleDropFromActiveHands(mouse.leftDown, mouse.rightDown);
    }

    // 3. Coleta de item caído no chão com a tecla "F"
    if (this.input.consumePickupTrigger() && isPlayingActive) {
      this.handlePickupNearest();
    }

    // 4. Atualiza as Duas Mãos e a Stamina
    if (isPlayingActive) {
      this.dualHands.update(dt, {
        cursorRelPlayerScreenX: mouse.screenX - playerScreen.x,
        cursorRelPlayerScreenY: mouse.screenY - playerScreen.y,
        mouseDeltaScreenX: mouse.deltaX,
        mouseDeltaScreenY: mouse.deltaY,
        leftDown: mouse.leftDown,
        rightDown: mouse.rightDown,
        leftJustPressed: mouse.leftJustPressed,
        rightJustPressed: mouse.rightJustPressed,
      });
    } else {
      this.dualHands.releaseHands();
      this.dualHands.update(dt, {
        cursorRelPlayerScreenX: 0,
        cursorRelPlayerScreenY: 0,
        mouseDeltaScreenX: 0,
        mouseDeltaScreenY: 0,
        leftDown: false,
        rightDown: false,
        leftJustPressed: false,
        rightJustPressed: false,
      });
    }

    // 5. Mira 3D da Base de Guarda Parado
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
      rh.motionMode === 'THRUST' || rh.motionMode === 'FRENETIC'
        ? 1.0
        : rh.motionMode === 'SWING'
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

    // 6. Atualiza Player, Itens dropados, Câmera, Vento e Grama
    this.player.update(dt, intent, this.world, guardInput);

    for (const drop of this.droppedItems) {
      drop.update(dt, this.world);
    }

    this.camera.follow(this.player.position, dt, viewportW, viewportH, this.world);

    this.windField.update(dt, this.world);

    const isSkidding =
      this.player.locomotionState === 'SKID_TURN' ||
      this.player.locomotionState === 'PIVOT_3D';

    const playerDisturber = this.grassDisturbers[0];
    playerDisturber.x = this.player.position.x;
    playerDisturber.y = this.player.position.y;
    playerDisturber.vx = this.player.velocity.x;
    playerDisturber.vy = this.player.velocity.y;
    playerDisturber.radius = isSkidding ? 44 : 34;
    playerDisturber.intensity = isSkidding ? 1.65 : 1.0;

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
    const splitY = this.player.position.y + 3;

    // Camada 1: chão verde suave + grama e flores ATRÁS dos pés
    this.worldRenderer.renderBackLayer(ctx, width, height, this.camera, this.world, splitY);

    // Camada 1.5: itens dropados fisicamente no chão (com etiqueta [F] se próximo)
    const nearest = this.overlayMode === 'CLOSED' ? this.findNearestDroppedItem() : null;
    this.worldRenderer.renderDroppedItems(
      ctx,
      width,
      height,
      this.camera,
      this.droppedItems,
      nearest,
    );

    // Camada 2: boneco articulado 3D + braços IK + Espada/Escudo/Poção unificados
    this.stickmanRenderer.render(
      ctx,
      width,
      height,
      this.camera,
      this.player,
      this.dualHands,
    );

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

  private findNearestDroppedItem(): DroppedItem | null {
    let best: DroppedItem | null = null;
    let bestDist = PICKUP_RADIUS;

    for (const drop of this.droppedItems) {
      const d = this.player.position.distanceTo(drop.position);
      if (d <= bestDist) {
        bestDist = d;
        best = drop;
      }
    }
    return best;
  }

  private handlePickupNearest(): void {
    const nearest = this.findNearestDroppedItem();
    if (!nearest) return;

    const idx = this.droppedItems.indexOf(nearest);
    if (idx !== -1) {
      this.droppedItems.splice(idx, 1);
      this.inventory.pickupItem(nearest.item);
    }
  }

  private syncHud(): void {
    if (this.hudStatusPill) {
      const modeTag = this.player.sprintMode ? 'CORRER [Shift]' : 'ANDAR [Shift]';
      const speedPct = Math.round(
        (this.player.velocity.length() / LOCOMOTION_CONSTANTS.MAX_SPEED) * 100,
      );
      this.hudStatusPill.textContent =
        `${modeTag} · ${this.player.getCompassLabel()} · ${this.player.getStateLabel()} · ${speedPct}%`;
    }

    if (this.staminaFillEl) {
      const pct = Math.round(this.stamina.getRatio() * 100);
      this.staminaFillEl.style.height = `${pct}%`;
      this.staminaFillEl.classList.toggle('exhausted', this.stamina.exhausted);
      this.staminaFillEl.classList.toggle('low', !this.stamina.exhausted && pct < 30);
    }

    if (this.leftHandChipEl) {
      const lh = this.dualHands.leftHand;
      this.leftHandChipEl.textContent = `Mão Esq [Esq]: ${lh.equippedItemName} · ${lh.getModeLabel()}`;
      this.leftHandChipEl.className = 'hand-chip' + (lh.isActive ? ' active' : '');
    }

    if (this.rightHandChipEl) {
      const rh = this.dualHands.rightHand;
      this.rightHandChipEl.textContent = `Mão Dir [Dir]: ${rh.equippedItemName} · ${rh.getModeLabel()}`;
      let extra = '';
      if (rh.motionMode === 'THRUST') extra = ' thrust';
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
