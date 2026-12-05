/**
 * ============================================================================
 * ARQUIVO: src/state/ScreenState.ts
 * CAMADA: state (Máquina de Estados das Telas)
 * RESPONSABILIDADE: Definir os identificadores oficiais das telas do jogo e
 *                   o contrato (interface OO) que toda tela precisa implementar.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: (nenhuma — contrato puro de interface)
 * - Usado por: StateMachine.ts e todas as telas em src/state/screens/
 * ============================================================================
 */

/**
 * Identificadores únicos de cada tela principal do ToysShield.
 * Nota de arquitetura: Overlays durante a partida (Inventário "E" e Menu "ESC")
 * rodam dentro de PLAYING em tempo real, sem pausar a simulação do mundo.
 */
export type ScreenId =
  | 'MAIN_MENU'
  | 'SETTINGS'
  | 'ONLINE_LOBBY'
  | 'PLAYING';

/**
 * Contexto compartilhado entregue a cada tela ao entrar/atualizar/desenhar.
 */
export interface ScreenContext {
  /** Container HTML onde a UI da tela pode ser montada */
  uiLayer: HTMLElement;
  /** Elemento Canvas 2D do jogo */
  canvas: HTMLCanvasElement;
  /** Contexto 2D de desenho do Canvas */
  ctx: CanvasRenderingContext2D;
  /** Solicita troca para outra tela na Máquina de Estados */
  navigateTo: (target: ScreenId) => void;
  /** Retorna para a tela imediatamente anterior (ex: sair de Configurações) */
  goBack: () => void;
}

/**
 * Contrato OO obrigatório para toda tela gerenciada pela StateMachine.
 */
export interface ScreenState {
  /** Identificador único da tela */
  readonly id: ScreenId;

  /** Chamado uma vez quando a tela se torna ativa (monta UI, registra eventos) */
  enter(context: ScreenContext): void;

  /** Chamado uma vez quando a tela deixa de ser ativa (limpa UI e eventos) */
  exit(context: ScreenContext): void;

  /**
   * Atualização contínua da lógica da tela em segundos (deltaTime).
   * Permite animações de fundo, carregamento online em tempo real e simulação.
   */
  update(dt: number, context: ScreenContext): void;

  /**
   * Desenho no Canvas 2D a cada frame.
   */
  render(context: ScreenContext): void;
}
