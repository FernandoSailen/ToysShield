/**
 * ============================================================================
 * ARQUIVO: src/infrastructure/input/InputManager.ts
 * CAMADA: infrastructure/input (Ponte com Teclado e Mouse)
 * RESPONSABILIDADE: Capturar o estado em tempo real do teclado (WASD e teclas
 *                   de ação) e do mouse (posição e botões esquerdo/direito),
 *                   entregando vetores de intenção já normalizados para a
 *                   camada de simulação (core/).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/Vector2.ts
 * - Usado por: PlayingScreen.ts, main.ts
 * ============================================================================
 */

import { Vector2 } from '../../core/math/Vector2.ts';

export class InputManager {
  private readonly pressedCodes = new Set<string>();
  public readonly mouseScreenPos = new Vector2(0, 0);
  public leftMouseDown = false;
  public rightMouseDown = false;

  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onMouseMove: (e: MouseEvent) => void;
  private readonly onMouseDown: (e: MouseEvent) => void;
  private readonly onMouseUp: (e: MouseEvent) => void;
  private readonly onWindowBlur: () => void;

  constructor() {
    this.onKeyDown = (event: KeyboardEvent) => {
      // Usa event.code (posição física da tecla: KeyW, KeyA, KeyS, KeyD),
      // evitando problemas com CapsLock ou layouts de teclado diferentes.
      this.pressedCodes.add(event.code);
    };

    this.onKeyUp = (event: KeyboardEvent) => {
      this.pressedCodes.delete(event.code);
    };

    this.onMouseMove = (event: MouseEvent) => {
      this.mouseScreenPos.set(event.clientX, event.clientY);
    };

    this.onMouseDown = (event: MouseEvent) => {
      if (event.button === 0) this.leftMouseDown = true;
      if (event.button === 2) this.rightMouseDown = true;
    };

    this.onMouseUp = (event: MouseEvent) => {
      if (event.button === 0) this.leftMouseDown = false;
      if (event.button === 2) this.rightMouseDown = false;
    };

    // Limpeza de segurança: se o jogador der Alt+Tab segurando W/D,
    // limpamos tudo para o boneco nunca ficar preso andando sozinho.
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
   * - W (cima): y = -1
   * - S (baixo): y = +1
   * - A (esquerda): x = -1
   * - D (direita): x = +1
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

  public clearAll(): void {
    this.pressedCodes.clear();
    this.leftMouseDown = false;
    this.rightMouseDown = false;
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
