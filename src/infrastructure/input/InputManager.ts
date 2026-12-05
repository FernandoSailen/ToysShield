/**
 * ============================================================================
 * ARQUIVO: src/infrastructure/input/InputManager.ts
 * CAMADA: infrastructure/input (Ponte com Teclado e Mouse)
 * RESPONSABILIDADE: Capturar o estado em tempo real do teclado (WASD e ações)
 *                   e do mouse (posição na tela, deslocamento frame a frame
 *                   deltaX/deltaY, estado contínuo e borda de subida dos
 *                   botões esquerdo e direito), entregando dados limpos para
 *                   a simulação.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/Vector2.ts
 * - Usado por: PlayingScreen.ts, main.ts
 * ============================================================================
 */

import { Vector2 } from '../../core/math/Vector2.ts';

export interface MouseFrameSnapshot {
  screenX: number;
  screenY: number;
  deltaX: number;
  deltaY: number;
  leftDown: boolean;
  rightDown: boolean;
  leftJustPressed: boolean;
  rightJustPressed: boolean;
}

export class InputManager {
  private readonly pressedCodes = new Set<string>();
  public readonly mouseScreenPos = new Vector2(0, 0);
  public leftMouseDown = false;
  public rightMouseDown = false;

  /** Acumuladores de deslocamento do mouse entre dois ticks do Game Loop */
  private accumulatedDeltaX = 0;
  private accumulatedDeltaY = 0;
  private hasPreviousMousePos = false;
  private leftJustPressedFlag = false;
  private rightJustPressedFlag = false;

  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onMouseMove: (e: MouseEvent) => void;
  private readonly onMouseDown: (e: MouseEvent) => void;
  private readonly onMouseUp: (e: MouseEvent) => void;
  private readonly onWindowBlur: () => void;

  constructor() {
    this.onKeyDown = (event: KeyboardEvent) => {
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
      }
      if (event.button === 2) {
        if (!this.rightMouseDown) this.rightJustPressedFlag = true;
        this.rightMouseDown = true;
      }
    };

    this.onMouseUp = (event: MouseEvent) => {
      if (event.button === 0) this.leftMouseDown = false;
      if (event.button === 2) this.rightMouseDown = false;
    };

    this.onWindowBlur = () => {
      this.clearAll();
    };

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('blur', this.onWindowBlur);
  }

  public isCodeDown(code: string): boolean {
    return this.pressedCodes.has(code);
  }

  /**
   * Lê W/A/S/D (e setas como apoio) e retorna o vetor de direção NORMALIZADO.
   */
  public getMovementIntent(): Vector2 {
    let x = 0;
    let y = 0;

    if (this.isCodeDown('KeyA') || this.isCodeDown('ArrowLeft')) x -= 1;
    if (this.isCodeDown('KeyD') || this.isCodeDown('ArrowRight')) x += 1;
    if (this.isCodeDown('KeyW') || this.isCodeDown('ArrowUp')) y -= 1;
    if (this.isCodeDown('KeyS') || this.isCodeDown('ArrowDown')) y += 1;

    return new Vector2(x, y).normalized();
  }

  /**
   * Consome o deslocamento acumulado do mouse e os gatilhos de clique deste frame,
   * zerando os acumuladores para o próximo frame.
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
    };

    this.accumulatedDeltaX = 0;
    this.accumulatedDeltaY = 0;
    this.leftJustPressedFlag = false;
    this.rightJustPressedFlag = false;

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
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('blur', this.onWindowBlur);
  }
}
