/**
 * ============================================================================
 * ARQUIVO: src/core/input/ActionCommandBuffer.ts
 * CAMADA: core/input (Simulação Pura — Padrão Command + Input Buffering)
 * RESPONSABILIDADE: Encapsular ações discretas do jogador em comandos tipados
 *                   com janela configurável de Input Buffering (ex: 130 ms).
 *                   Desacopla a leitura bruta de teclado/mouse (InputManager)
 *                   da execução física no mundo, permitindo que cliques ou
 *                   teclas pressionadas milissegundos antes de uma janela abrir
 *                   (como [F] ao se aproximar de um drop ou [Shift] ao sair de
 *                   uma transição) sejam executados com responsividade máxima!
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: (nenhuma — módulo puro de domínio, zero alocação em runtime!)
 * - Usado por: PlayingScreen.ts, WorldInteractionController.ts
 * ============================================================================
 */

export type ActionCommandKind =
  | 'TOGGLE_SPRINT'
  | 'TOGGLE_INVENTORY'
  | 'DROP_ACTIVE_HAND'
  | 'PICKUP_NEAREST';

interface BufferedSlot {
  remainingSec: number;
}

const DEFAULT_BUFFER_SEC: Record<ActionCommandKind, number> = {
  TOGGLE_SPRINT: 0.12,
  TOGGLE_INVENTORY: 0.08,
  DROP_ACTIVE_HAND: 0.1,
  PICKUP_NEAREST: 0.16,
};

/**
 * Buffer pré-alocado de comandos (zero criação de objetos por frame!).
 */
export class ActionCommandBuffer {
  private readonly slots: Record<ActionCommandKind, BufferedSlot> = {
    TOGGLE_SPRINT: { remainingSec: 0 },
    TOGGLE_INVENTORY: { remainingSec: 0 },
    DROP_ACTIVE_HAND: { remainingSec: 0 },
    PICKUP_NEAREST: { remainingSec: 0 },
  };

  private static readonly ALL_KINDS: readonly ActionCommandKind[] = [
    'TOGGLE_SPRINT',
    'TOGGLE_INVENTORY',
    'DROP_ACTIVE_HAND',
    'PICKUP_NEAREST',
  ];

  /**
   * Enfileira um comando com janela de buffer (em segundos).
   */
  public enqueue(kind: ActionCommandKind, bufferSec = DEFAULT_BUFFER_SEC[kind]): void {
    const slot = this.slots[kind];
    if (bufferSec > slot.remainingSec) {
      slot.remainingSec = bufferSec;
    }
  }

  /**
   * Avança o tempo de expiração de todos os comandos pendentes no buffer.
   */
  public tick(dt: number): void {
    const kinds = ActionCommandBuffer.ALL_KINDS;
    for (let i = 0; i < kinds.length; i++) {
      const slot = this.slots[kinds[i]];
      if (slot.remainingSec > 0) {
        slot.remainingSec = Math.max(0, slot.remainingSec - dt);
      }
    }
  }

  /**
   * Verifica se há um comando pendente no buffer (sem consumir).
   */
  public hasPending(kind: ActionCommandKind): boolean {
    return this.slots[kind].remainingSec > 0;
  }

  /**
   * Consome o comando se estiver pendente no buffer; retorna true se executou.
   */
  public consume(kind: ActionCommandKind): boolean {
    const slot = this.slots[kind];
    if (slot.remainingSec > 0) {
      slot.remainingSec = 0;
      return true;
    }
    return false;
  }

  public clearAll(): void {
    const kinds = ActionCommandBuffer.ALL_KINDS;
    for (let i = 0; i < kinds.length; i++) {
      this.slots[kinds[i]].remainingSec = 0;
    }
  }
}
