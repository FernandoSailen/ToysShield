/**
 * ============================================================================
 * ARQUIVO: src/state/screens/OnlineScreen.ts
 * CAMADA: state/screens (Tela de Jogadores Online em Tempo Real)
 * RESPONSABILIDADE: Exibir o carregamento em tempo real dos jogadores online e
 *                   disponíveis no mundo compartilhado do ToysShield.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/state/ScreenState.ts,
 *               src/presentation/renderer/MenuBackgroundRenderer.ts,
 *               src/infrastructure/network/OnlineDirectoryService.ts
 * - Usado por: src/main.ts
 * ============================================================================
 */

import type {
  OnlineDirectoryService,
  OnlineDirectorySnapshot,
} from '../../infrastructure/network/OnlineDirectoryService.ts';
import type { MenuBackgroundRenderer } from '../../presentation/renderer/MenuBackgroundRenderer.ts';
import type { ScreenContext, ScreenId, ScreenState } from '../ScreenState.ts';

export class OnlineScreen implements ScreenState {
  public readonly id: ScreenId = 'ONLINE_LOBBY';

  private readonly background: MenuBackgroundRenderer;
  private readonly onlineDirectory: OnlineDirectoryService;
  private unsubscribe: (() => void) | null = null;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;

  constructor(
    background: MenuBackgroundRenderer,
    onlineDirectory: OnlineDirectoryService,
  ) {
    this.background = background;
    this.onlineDirectory = onlineDirectory;
  }

  public enter(context: ScreenContext): void {
    const card = document.createElement('section');
    card.className = 'parchment-card wide ui-panel';
    card.innerHTML = `
      <header class="metal-banner">
        <h2 class="section-title">JOGADORES ONLINE</h2>
      </header>

      <div class="online-box" id="online-status-box"></div>

      <div class="btn-row">
        <button type="button" class="btn" id="btn-refresh-online">Atualizar agora</button>
        <button type="button" class="btn" id="btn-back-online">Voltar</button>
      </div>
    `;

    context.uiLayer.appendChild(card);

    const statusBox = card.querySelector<HTMLDivElement>('#online-status-box')!;

    const renderSnapshot = (snap: OnlineDirectorySnapshot): void => {
      const updated = snap.lastUpdatedAt.toLocaleTimeString('pt-BR');

      if (snap.status === 'CONNECTING') {
        statusBox.innerHTML = `
          <div class="online-loading-row">
            <span class="spinner" aria-hidden="true"></span>
            <div>
              <strong>Buscando jogadores disponíveis em tempo real...</strong>
              <div class="game-subtitle">${snap.serverLabel}</div>
            </div>
          </div>
        `;
        return;
      }

      if (snap.players.length === 0) {
        statusBox.innerHTML = `
          <div class="online-loading-row">
            <span class="live-dot ready"></span>
            <strong>${snap.serverLabel}</strong>
          </div>
          <p class="status-note">
            Nenhum jogador remoto conectado no momento (última checagem às ${updated}).
            Esta tela já está preparada em tempo real para receber a lista viva do servidor
            comum quando entrarmos na etapa multiplayer.
          </p>
        `;
        return;
      }

      const rows = snap.players
        .map(
          (player) => `
          <div class="toggle-row">
            <span><strong>${player.name}</strong> · ${player.worldRegion}</span>
            <span class="live-badge">${player.pingMs} ms · ${player.status}</span>
          </div>
        `,
        )
        .join('');

      statusBox.innerHTML = `
        <div class="online-loading-row">
          <span class="live-dot ready"></span>
          <strong>${snap.players.length} jogadores no mundo (atualizado às ${updated})</strong>
        </div>
        ${rows}
      `;
    };

    this.unsubscribe = this.onlineDirectory.subscribe(renderSnapshot);

    card.querySelector<HTMLButtonElement>('#btn-refresh-online')!.addEventListener('click', () => {
      this.onlineDirectory.refreshNow();
    });

    card.querySelector<HTMLButtonElement>('#btn-back-online')!.addEventListener('click', () => {
      context.goBack();
    });

    this.keydownHandler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        context.goBack();
      }
    };
    window.addEventListener('keydown', this.keydownHandler);
  }

  public exit(_context: ScreenContext): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.keydownHandler) {
      window.removeEventListener('keydown', this.keydownHandler);
      this.keydownHandler = null;
    }
  }

  public update(dt: number, _context: ScreenContext): void {
    this.background.update(dt);
  }

  public render(context: ScreenContext): void {
    this.background.render(
      context.ctx,
      context.canvas.clientWidth,
      context.canvas.clientHeight,
    );
  }
}
