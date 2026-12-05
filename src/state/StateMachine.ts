/**
 * ============================================================================
 * ARQUIVO: src/state/StateMachine.ts
 * CAMADA: state (Máquina de Estados das Telas)
 * RESPONSABILIDADE: Controlar qual tela está ativa, garantir entrada/saída
 *                   limpas (sem vazamento de eventos) e manter histórico de
 *                   navegação entre telas.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/state/ScreenState.ts
 * - Usado por: src/main.ts
 * ============================================================================
 */

import type { ScreenContext, ScreenId, ScreenState } from './ScreenState.ts';

export class StateMachine {
  private readonly screens = new Map<ScreenId, ScreenState>();
  private readonly history: ScreenId[] = [];
  private currentScreen: ScreenState | null = null;
  private readonly context: ScreenContext;

  constructor(
    uiLayer: HTMLElement,
    canvas: HTMLCanvasElement,
    ctx: CanvasRenderingContext2D,
  ) {
    this.context = {
      uiLayer,
      canvas,
      ctx,
      navigateTo: (target) => this.transitionTo(target),
      goBack: () => this.goBack(),
    };
  }

  /**
   * Registra uma tela na Máquina de Estados antes de o jogo começar.
   */
  public register(screen: ScreenState): void {
    this.screens.set(screen.id, screen);
  }

  /**
   * Realiza a transição segura da tela atual para a tela de destino.
   * Sempre chama exit() da antiga antes de chamar enter() da nova.
   */
  public transitionTo(targetId: ScreenId, pushHistory = true): void {
    const nextScreen = this.screens.get(targetId);
    if (!nextScreen) {
      throw new Error(`[StateMachine] Tela "${targetId}" não foi registrada.`);
    }

    if (this.currentScreen?.id === targetId) {
      return;
    }

    if (this.currentScreen) {
      if (pushHistory) {
        this.history.push(this.currentScreen.id);
      }
      this.currentScreen.exit(this.context);
    }

    // Limpa a camada HTML de UI para garantir zero sobras da tela anterior
    this.context.uiLayer.innerHTML = '';

    this.currentScreen = nextScreen;
    this.currentScreen.enter(this.context);
  }

  /**
   * Volta para a tela anterior registrada no histórico.
   * Caso o histórico esteja vazio, retorna com segurança para MAIN_MENU.
   */
  public goBack(): void {
    const previousId = this.history.pop() ?? 'MAIN_MENU';
    this.transitionTo(previousId, false);
  }

  /**
   * Retorna o identificador da tela atualmente ativa (ou null antes do start).
   */
  public getCurrentScreenId(): ScreenId | null {
    return this.currentScreen?.id ?? null;
  }

  /**
   * Avança a simulação/animação da tela ativa em dt segundos.
   */
  public update(dt: number): void {
    this.currentScreen?.update(dt, this.context);
  }

  /**
   * Renderiza a tela ativa no Canvas 2D.
   */
  public render(): void {
    this.currentScreen?.render(this.context);
  }
}
