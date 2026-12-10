/**
 * ============================================================================
 * ARQUIVO: src/infrastructure/input/InputManager.ts
 * CAMADA: infrastructure/input (Ponte com Teclado e Mouse)
 * RESPONSABILIDADE: Capturar o estado em tempo real do teclado (WASD e clique
 *                   único de Shift para alternar Andar/Correr — evitando Ctrl
 *                   por conflito com Ctrl+W no navegador) e do mouse (posição,
 *                   deltas frame a frame e cliques esquerdo/direito).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/Vector2.ts
 * - Usado por: PlayingScreen.ts, main.ts
 * ============================================================================
 */

import { Vector2 } from '../../core/math/Vector2.ts';
import type { CrouchKeyBinding } from '../../core/settings/GameSettings.ts';

export interface MouseFrameSnapshot {
  screenX: number;
  screenY: number;
  deltaX: number;
  deltaY: number;
  leftDown: boolean;
  rightDown: boolean;
  leftJustPressed: boolean;
  rightJustPressed: boolean;
  /** Borda de descida: true no exato frame em que o botão foi solto (combo de socos!) */
  leftJustReleased: boolean;
  rightJustReleased: boolean;
}

export class InputManager {
  private readonly pressedCodes = new Set<string>();
  public readonly mouseScreenPos = new Vector2(0, 0);
  /** Vetor reutilizado para intenção de movimento WASD (zero alocação por frame!) */
  private readonly movementIntentScratch = new Vector2(0, 0);
  public leftMouseDown = false;
  public rightMouseDown = false;

  /** Acumuladores de deslocamento do mouse entre dois ticks do Game Loop */
  private accumulatedDeltaX = 0;
  private accumulatedDeltaY = 0;
  private hasPreviousMousePos = false;
  private leftJustPressedFlag = false;
  private rightJustPressedFlag = false;
  private leftJustReleasedFlag = false;
  private rightJustReleasedFlag = false;
  /** Gatilho de borda de subida para clique único em Shift (toggle Andar <-> Correr) */
  private shiftJustPressedFlag = false;
  /** Gatilho de borda de subida para abrir/fechar Inventário (tecla E) */
  private inventoryToggleFlag = false;
  /** Gatilho de borda de subida para dropar item da mão ativa (tecla Q) */
  private dropJustPressedFlag = false;
  /** Gatilho de borda de subida para pegar item dropado no chão (tecla F) */
  private pickupJustPressedFlag = false;
  /** Passos acumulados da rodinha do mouse (Scroll -> girar câmera 2.5D em 8 sentidos!) */
  private accumulatedWheelSteps = 0;
  /** Clique do botão do meio do mouse (resetar câmera para o Norte 0°) */
  private middleClickFlag = false;

  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onMouseMove: (e: MouseEvent) => void;
  private readonly onMouseDown: (e: MouseEvent) => void;
  private readonly onMouseUp: (e: MouseEvent) => void;
  private readonly onWheel: (e: WheelEvent) => void;
  private readonly onWindowBlur: () => void;

  constructor() {
    this.onKeyDown = (event: KeyboardEvent) => {
      // Trava atalhos de zoom do navegador (Ctrl + '+', '-', '=', '0') para manter o zoom fixo em 150%
      if (
        (event.ctrlKey || event.metaKey) &&
        (event.code === 'Equal' ||
          event.code === 'Minus' ||
          event.code === 'NumpadAdd' ||
          event.code === 'NumpadSubtract' ||
          event.code === 'Digit0' ||
          event.code === 'Numpad0')
      ) {
        event.preventDefault();
        return;
      }

      // Impede que a Barra de Espaço role a página ou acione botões perdidos ao agachar
      if (
        event.code === 'Space' &&
        !(event.target instanceof HTMLInputElement) &&
        !(event.target instanceof HTMLSelectElement) &&
        !(event.target instanceof HTMLButtonElement)
      ) {
        event.preventDefault();
      }

      // Ignora auto-repeat do teclado para gatilhos de clique único (Shift, E, Q, F)
      if (!event.repeat) {
        if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
          this.shiftJustPressedFlag = true;
        } else if (event.code === 'KeyE') {
          this.inventoryToggleFlag = true;
        } else if (event.code === 'KeyQ') {
          this.dropJustPressedFlag = true;
        } else if (event.code === 'KeyF') {
          this.pickupJustPressedFlag = true;
        }
      }
      this.pressedCodes.add(event.code);
    };

    this.onKeyUp = (event: KeyboardEvent) => {
      this.pressedCodes.delete(event.code);
    };

    this.onMouseMove = (event: MouseEvent) => {
      if (this.hasPreviousMousePos) {
        this.accumulatedDeltaX += event.clientX - this.mouseScreenPos.x;
        this.accumulatedDeltaY += event.clientY - this.mouseScreenPos.y;
      } else {
        this.hasPreviousMousePos = true;
      }
      this.mouseScreenPos.set(event.clientX, event.clientY);
    };

    this.onMouseDown = (event: MouseEvent) => {
      this.mouseScreenPos.set(event.clientX, event.clientY);
      this.hasPreviousMousePos = true;
      if (event.button === 0) {
        if (!this.leftMouseDown) this.leftJustPressedFlag = true;
        this.leftMouseDown = true;
      } else if (event.button === 1) {
        // Botão do meio do mouse reseta a câmera 2.5D para o Norte (0°)
        event.preventDefault();
        this.middleClickFlag = true;
      } else if (event.button === 2) {
        if (!this.rightMouseDown) this.rightJustPressedFlag = true;
        this.rightMouseDown = true;
      }
    };

    this.onMouseUp = (event: MouseEvent) => {
      if (event.button === 0) {
        if (this.leftMouseDown) this.leftJustReleasedFlag = true;
        this.leftMouseDown = false;
      }
      if (event.button === 2) {
        if (this.rightMouseDown) this.rightJustReleasedFlag = true;
        this.rightMouseDown = false;
      }
    };

    this.onWheel = (event: WheelEvent) => {
      // Bloqueia Ctrl + Scroll (pinch/zoom do navegador) para impedir zoom-out que derruba FPS!
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        return;
      }
      // Não acumula rotação de câmera quando o jogador está rolando menus/configurações
      if (
        event.target instanceof HTMLElement &&
        event.target.closest('.ui-panel, .inventory-root, .dev-panel')
      ) {
        return;
      }
      if (Math.abs(event.deltaY) > 0) {
        this.accumulatedWheelSteps += Math.sign(event.deltaY);
      }
    };

    this.onWindowBlur = () => {
      this.clearAll();
    };

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('blur', this.onWindowBlur);
  }

  public isCodeDown(code: string): boolean {
    return this.pressedCodes.has(code);
  }

  /**
   * Retorna true enquanto a tecla configurada de Agachar estiver pressionada (Etapa 6.4).
   */
  public isCrouchDown(binding: CrouchKeyBinding): boolean {
    if (binding === 'Space') return this.isCodeDown('Space');
    if (binding === 'KeyC') return this.isCodeDown('KeyC');
    return this.isCodeDown('Space') || this.isCodeDown('KeyC');
  }

  /**
   * Consome o clique único da tecla Shift ocorrido neste frame.
   */
  public consumeShiftToggle(): boolean {
    const triggered = this.shiftJustPressedFlag;
    this.shiftJustPressedFlag = false;
    return triggered;
  }

  /** Consome o acionamento da tecla E (abrir/fechar Inventário em tempo real) */
  public consumeInventoryToggle(): boolean {
    const triggered = this.inventoryToggleFlag;
    this.inventoryToggleFlag = false;
    return triggered;
  }

  /** Consome o acionamento da tecla Q (drop da mão ativa) */
  public consumeDropTrigger(): boolean {
    const triggered = this.dropJustPressedFlag;
    this.dropJustPressedFlag = false;
    return triggered;
  }

  /** Consome o acionamento da tecla F (coletar item caído no chão) */
  public consumePickupTrigger(): boolean {
    const triggered = this.pickupJustPressedFlag;
    this.pickupJustPressedFlag = false;
    return triggered;
  }

  /** Consome passos acumulados da rodinha do mouse (positivo = scroll p/ baixo, negativo = p/ cima) */
  public consumeWheelSteps(): number {
    const steps = this.accumulatedWheelSteps;
    this.accumulatedWheelSteps = 0;
    return steps;
  }

  /** Consome o clique do botão do meio do mouse (resetar câmera para o Norte 0°) */
  public consumeMiddleClick(): boolean {
    const triggered = this.middleClickFlag;
    this.middleClickFlag = false;
    return triggered;
  }

  /**
   * Lê W/A/S/D (e setas como apoio) e retorna o vetor de direção NORMALIZADO
   * reutilizando o scratch interno (zero alocação por frame!).
   */
  public getMovementIntent(): Vector2 {
    let x = 0;
    let y = 0;

    if (this.isCodeDown('KeyA') || this.isCodeDown('ArrowLeft')) x -= 1;
    if (this.isCodeDown('KeyD') || this.isCodeDown('ArrowRight')) x += 1;
    if (this.isCodeDown('KeyW') || this.isCodeDown('ArrowUp')) y -= 1;
    if (this.isCodeDown('KeyS') || this.isCodeDown('ArrowDown')) y += 1;

    return this.movementIntentScratch.set(x, y).normalizeInPlace();
  }

  /**
   * Consome o deslocamento acumulado do mouse e os gatilhos de clique deste frame.
   */
  public consumeMouseFrame(): MouseFrameSnapshot {
    const snapshot: MouseFrameSnapshot = {
      screenX: this.mouseScreenPos.x,
      screenY: this.mouseScreenPos.y,
      deltaX: this.accumulatedDeltaX,
      deltaY: this.accumulatedDeltaY,
      leftDown: this.leftMouseDown,
      rightDown: this.rightMouseDown,
      leftJustPressed: this.leftJustPressedFlag,
      rightJustPressed: this.rightJustPressedFlag,
      leftJustReleased: this.leftJustReleasedFlag,
      rightJustReleased: this.rightJustReleasedFlag,
    };

    this.accumulatedDeltaX = 0;
    this.accumulatedDeltaY = 0;
    this.leftJustPressedFlag = false;
    this.rightJustPressedFlag = false;
    this.leftJustReleasedFlag = false;
    this.rightJustReleasedFlag = false;

    return snapshot;
  }

  public clearAll(): void {
    this.pressedCodes.clear();
    this.leftMouseDown = false;
    this.rightMouseDown = false;
    this.accumulatedDeltaX = 0;
    this.accumulatedDeltaY = 0;
    this.leftJustPressedFlag = false;
    this.rightJustPressedFlag = false;
    this.leftJustReleasedFlag = false;
    this.rightJustReleasedFlag = false;
    this.shiftJustPressedFlag = false;
    this.inventoryToggleFlag = false;
    this.dropJustPressedFlag = false;
    this.pickupJustPressedFlag = false;
    this.accumulatedWheelSteps = 0;
    this.middleClickFlag = false;
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('blur', this.onWindowBlur);
  }
}
