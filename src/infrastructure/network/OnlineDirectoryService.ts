/**
 * ============================================================================
 * ARQUIVO: src/infrastructure/network/OnlineDirectoryService.ts
 * CAMADA: infrastructure/network (Ponte com Servidor Multiplayer Futuro)
 * RESPONSABILIDADE: Consultar em tempo real os jogadores online e disponíveis
 *                   no mundo compartilhado do ToysShield.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: (nenhuma — contrato e serviço de diretório de rede)
 * - Usado por: MainMenuScreen.ts (status ao vivo), OnlineScreen.ts
 * ============================================================================
 */

export type DirectoryConnectionStatus =
  | 'CONNECTING'
  | 'ONLINE_LOCAL_PREVIEW'
  | 'OFFLINE';

export interface OnlinePlayerSummary {
  id: string;
  name: string;
  pingMs: number;
  status: 'DISPONIVEL' | 'EM_DUELO';
  worldRegion: string;
}

export interface OnlineDirectorySnapshot {
  status: DirectoryConnectionStatus;
  serverLabel: string;
  lastUpdatedAt: Date;
  players: OnlinePlayerSummary[];
}

/**
 * Serviço preparado para se conectar ao servidor comum via WebSocket/HTTP na
 * etapa multiplayer. Enquanto o servidor remoto ainda não está no ar, mantém
 * o ciclo real de polling/carregamento em tempo real para validarmos toda a UI
 * e o fluxo reativo sem caixa-preta.
 */
export class OnlineDirectoryService {
  private snapshot: OnlineDirectorySnapshot = {
    status: 'CONNECTING',
    serverLabel: 'Servidor Compartilhado ToysShield (Modo Local / Preparado)',
    lastUpdatedAt: new Date(),
    players: [],
  };

  private readonly listeners = new Set<(snap: OnlineDirectorySnapshot) => void>();
  private pollTimerId: number | null = null;
  private activeSubscribers = 0;

  /**
   * Retorna o último retrato conhecido do diretório online.
   */
  public getSnapshot(): OnlineDirectorySnapshot {
    return {
      ...this.snapshot,
      players: this.snapshot.players.map((p) => ({ ...p })),
    };
  }

  /**
   * Inscreve uma tela para receber atualizações em tempo real.
   * Liga automaticamente o polling quando há pelo menos 1 ouvinte ativo e
   * desliga quando ninguém está observando (zero desperdício de CPU).
   */
  public subscribe(listener: (snap: OnlineDirectorySnapshot) => void): () => void {
    this.listeners.add(listener);
    this.activeSubscribers++;

    if (this.activeSubscribers === 1) {
      this.startPolling();
    }

    // Entrega imediatamente o estado atual para a UI pintar sem atraso
    listener(this.getSnapshot());

    return () => {
      this.listeners.delete(listener);
      this.activeSubscribers = Math.max(0, this.activeSubscribers - 1);
      if (this.activeSubscribers === 0) {
        this.stopPolling();
      }
    };
  }

  /**
   * Dispara uma atualização imediata (ex: botão "Atualizar agora" na tela Online).
   */
  public refreshNow(): void {
    this.snapshot = {
      ...this.snapshot,
      status: 'CONNECTING',
      lastUpdatedAt: new Date(),
    };
    this.emit();

    window.setTimeout(() => {
      // Quando o servidor real existir, substituiremos apenas este bloco por fetch/WebSocket.
      this.snapshot = {
        status: 'ONLINE_LOCAL_PREVIEW',
        serverLabel: 'Mundo Compartilhado · Aguardando Servidor Remoto (Etapa 7)',
        lastUpdatedAt: new Date(),
        players: [],
      };
      this.emit();
    }, 550);
  }

  private startPolling(): void {
    this.refreshNow();
    this.pollTimerId = window.setInterval(() => {
      // Mantém o relógio e a checagem vivos a cada 6 segundos em tempo real
      this.snapshot = {
        ...this.snapshot,
        lastUpdatedAt: new Date(),
      };
      this.emit();
    }, 6000);
  }

  private stopPolling(): void {
    if (this.pollTimerId !== null) {
      window.clearInterval(this.pollTimerId);
      this.pollTimerId = null;
    }
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }
}
