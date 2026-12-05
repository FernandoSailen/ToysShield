/**
 * ============================================================================
 * ARQUIVO: src/state/screens/MainMenuScreen.ts
 * CAMADA: state/screens (Tela Inicial do Jogo)
 * RESPONSABILIDADE: Apresentar os 4 pilares da Tela Inicial do ToysShield:
 *                   1. Botão PLAY (exige validação real de Botão Esquerdo +
 *                      Botão Direito atuando sobre o botão);
 *                   2. Botão ONLINE (status em tempo real + acesso ao lobby);
 *                   3. Botão CONFIGURAÇÕES;
 *                   4. Botão SAIR DO JOGO (salva último estado e encerra).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/state/ScreenState.ts,
 *               src/presentation/renderer/MenuBackgroundRenderer.ts,
 *               src/infrastructure/storage/StorageManager.ts,
 *               src/infrastructure/platform/AppLifecycle.ts,
 *               src/infrastructure/network/OnlineDirectoryService.ts
 * - Usado por: src/main.ts
 * ============================================================================
 */

import type {
  OnlineDirectoryService,
  OnlineDirectorySnapshot,
} from '../../infrastructure/network/OnlineDirectoryService.ts';
import type { AppLifecycle } from '../../infrastructure/platform/AppLifecycle.ts';
import {
  createDefaultSaveData,
  type StorageManager,
} from '../../infrastructure/storage/StorageManager.ts';
import type { MenuBackgroundRenderer } from '../../presentation/renderer/MenuBackgroundRenderer.ts';
import type { ScreenContext, ScreenId, ScreenState } from '../ScreenState.ts';

export class MainMenuScreen implements ScreenState {
  public readonly id: ScreenId = 'MAIN_MENU';

  private readonly background: MenuBackgroundRenderer;
  private readonly storage: StorageManager;
  private readonly appLifecycle: AppLifecycle;
  private readonly onlineDirectory: OnlineDirectoryService;

  /** Controle da regra arquitetural: ambos os botões do mouse devem atuar no Play */
  private leftMouseValidated = false;
  private rightMouseValidated = false;
  private enterGameTimeoutId: number | null = null;
  private unsubscribeOnline: (() => void) | null = null;

  constructor(
    background: MenuBackgroundRenderer,
    storage: StorageManager,
    appLifecycle: AppLifecycle,
    onlineDirectory: OnlineDirectoryService,
  ) {
    this.background = background;
    this.storage = storage;
    this.appLifecycle = appLifecycle;
    this.onlineDirectory = onlineDirectory;
  }

  public enter(context: ScreenContext): void {
    // Toda entrada na Tela Inicial exige a verificação fresca dos dois botões no Play
    this.leftMouseValidated = false;
    this.rightMouseValidated = false;

    const card = document.createElement('section');
    card.className = 'parchment-card ui-panel';
    card.innerHTML = `
      <header class="metal-banner">
        <h1 class="game-title">ToysShield</h1>
        <p class="game-subtitle">RPG 2D de Precisão · Duas Mãos em Tempo Real</p>
      </header>

      <nav class="menu-actions" aria-label="Menu Principal">
        <button type="button" class="btn btn-play" id="btn-play">
          <span class="btn-play-header">
            <span>PLAY</span>
            <span id="play-ready-tag">Validar Mouse</span>
          </span>
          <span class="dual-mouse-checks">
            <span class="mouse-pill" id="pill-left">Botão Esquerdo</span>
            <span class="mouse-pill" id="pill-right">Botão Direito</span>
          </span>
          <span class="btn-play-hint" id="play-hint">
            Clique com o Botão Esquerdo e o Botão Direito sobre PLAY para entrar
          </span>
        </button>

        <button type="button" class="btn" id="btn-online">
          <span>JOGADORES ONLINE</span>
          <span class="live-badge" id="online-live-badge">
            <span class="live-dot" id="online-live-dot"></span>
            <span id="online-live-text">Conectando...</span>
          </span>
        </button>

        <button type="button" class="btn" id="btn-settings">
          <span>CONFIGURAÇÕES</span>
          <span>Sensibilidade · Áudio · FX</span>
        </button>

        <button type="button" class="btn btn-danger" id="btn-exit">
          <span>SAIR DO JOGO</span>
          <span>Salvar e encerrar</span>
        </button>
      </nav>

      <p class="status-note" id="menu-feedback" hidden></p>
    `;

    context.uiLayer.appendChild(card);

    // Referências dos elementos interativos
    const btnPlay = card.querySelector<HTMLButtonElement>('#btn-play')!;
    const pillLeft = card.querySelector<HTMLSpanElement>('#pill-left')!;
    const pillRight = card.querySelector<HTMLSpanElement>('#pill-right')!;
    const playHint = card.querySelector<HTMLSpanElement>('#play-hint')!;
    const playReadyTag = card.querySelector<HTMLSpanElement>('#play-ready-tag')!;
    const btnOnline = card.querySelector<HTMLButtonElement>('#btn-online')!;
    const onlineLiveDot = card.querySelector<HTMLSpanElement>('#online-live-dot')!;
    const onlineLiveText = card.querySelector<HTMLSpanElement>('#online-live-text')!;
    const btnSettings = card.querySelector<HTMLButtonElement>('#btn-settings')!;
    const btnExit = card.querySelector<HTMLButtonElement>('#btn-exit')!;
    const feedback = card.querySelector<HTMLParagraphElement>('#menu-feedback')!;

    // ------------------------------------------------------------------------
    // REGRA DO BOTÃO PLAY:
    // Usa mousedown para capturar tanto button === 0 (Esquerdo) quanto
    // button === 2 (Direito), bloqueando o menu de contexto do navegador.
    // ------------------------------------------------------------------------
    btnPlay.addEventListener('contextmenu', (event) => {
      event.preventDefault();
    });

    btnPlay.addEventListener('mousedown', (event) => {
      event.preventDefault();

      if (event.button === 0) {
        this.leftMouseValidated = true;
      } else if (event.button === 2) {
        this.rightMouseValidated = true;
      }

      pillLeft.classList.toggle('validated', this.leftMouseValidated);
      pillLeft.textContent = this.leftMouseValidated
        ? 'Botão Esquerdo ✓'
        : 'Botão Esquerdo';

      pillRight.classList.toggle('validated', this.rightMouseValidated);
      pillRight.textContent = this.rightMouseValidated
        ? 'Botão Direito ✓'
        : 'Botão Direito';

      if (this.leftMouseValidated && this.rightMouseValidated) {
        playReadyTag.textContent = 'Pronto!';
        playHint.textContent = 'Acessibilidade das duas mãos validada. Entrando...';

        // Persiste a validação no último save antes de entrar no mundo
        const previousSave = this.storage.loadPlayerSave() ?? createDefaultSaveData();
        this.storage.savePlayerData({
          playerPosition: previousSave.playerPosition,
          dualMouseValidated: true,
        });

        if (this.enterGameTimeoutId === null) {
          this.enterGameTimeoutId = window.setTimeout(() => {
            this.enterGameTimeoutId = null;
            context.navigateTo('PLAYING');
          }, 180);
        }
      } else if (this.leftMouseValidated) {
        playHint.textContent = 'Mão Esquerda ok! Agora acione o Botão Direito sobre PLAY.';
      } else if (this.rightMouseValidated) {
        playHint.textContent = 'Mão Direita ok! Agora acione o Botão Esquerdo sobre PLAY.';
      }
    });

    // ------------------------------------------------------------------------
    // BOTÃO ONLINE EM TEMPO REAL
    // ------------------------------------------------------------------------
    const renderOnlineStatus = (snap: OnlineDirectorySnapshot): void => {
      if (snap.status === 'CONNECTING') {
        onlineLiveDot.classList.remove('ready');
        onlineLiveText.textContent = 'Buscando...';
      } else if (snap.status === 'ONLINE_LOCAL_PREVIEW') {
        onlineLiveDot.classList.add('ready');
        onlineLiveText.textContent = `${snap.players.length} disponíveis`;
      } else {
        onlineLiveDot.classList.remove('ready');
        onlineLiveText.textContent = 'Offline';
      }
    };

    this.unsubscribeOnline = this.onlineDirectory.subscribe(renderOnlineStatus);
    btnOnline.addEventListener('click', () => {
      context.navigateTo('ONLINE_LOBBY');
    });

    // ------------------------------------------------------------------------
    // BOTÃO CONFIGURAÇÕES
    // ------------------------------------------------------------------------
    btnSettings.addEventListener('click', () => {
      context.navigateTo('SETTINGS');
    });

    // ------------------------------------------------------------------------
    // BOTÃO SAIR DO JOGO (SALVA + ENCERRA)
    // ------------------------------------------------------------------------
    btnExit.addEventListener('click', () => {
      const result = this.appLifecycle.saveAndExit();
      if (!result.closedNatively) {
        const formattedTime = new Date(result.savedAt).toLocaleTimeString('pt-BR');
        feedback.hidden = false;
        feedback.textContent =
          `Último save gravado com sucesso às ${formattedTime}. ` +
          `No modo navegador você já pode fechar esta aba com segurança (no .exe o aplicativo fecha automaticamente).`;
      }
    });
  }

  public exit(_context: ScreenContext): void {
    if (this.enterGameTimeoutId !== null) {
      window.clearTimeout(this.enterGameTimeoutId);
      this.enterGameTimeoutId = null;
    }
    this.unsubscribeOnline?.();
    this.unsubscribeOnline = null;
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
