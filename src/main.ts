/**
 * ============================================================================
 * ARQUIVO: src/main.ts
 * CAMADA: Orquestrador (Ponto de Entrada do ToysShield)
 * RESPONSABILIDADE: Instanciar todas as camadas respeitando a arquitetura
 *                   horizontal (core -> infrastructure -> presentation -> state),
 *                   configurar o Canvas com nitidez HiDPI, desativar o menu de
 *                   contexto do botão direito e executar o Game Loop contínuo.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de:
 *   - core: src/core/settings/GameSettings.ts
 *   - infrastructure: StorageManager.ts, AppLifecycle.ts, OnlineDirectoryService.ts
 *   - presentation: MenuBackgroundRenderer.ts, src/styles/main.css
 *   - state: StateMachine.ts e as 4 telas em src/state/screens/
 * - Usado por: index.html (ponto de entrada raiz)
 * ============================================================================
 */

import './styles/main.css';

import { GameSettings } from './core/settings/GameSettings.ts';
import { InputManager } from './infrastructure/input/InputManager.ts';
import { OnlineDirectoryService } from './infrastructure/network/OnlineDirectoryService.ts';
import { AppLifecycle } from './infrastructure/platform/AppLifecycle.ts';
import { StorageManager } from './infrastructure/storage/StorageManager.ts';
import { MenuBackgroundRenderer } from './presentation/renderer/MenuBackgroundRenderer.ts';
import { StateMachine } from './state/StateMachine.ts';
import { MainMenuScreen } from './state/screens/MainMenuScreen.ts';
import { OnlineScreen } from './state/screens/OnlineScreen.ts';
import { PlayingScreen } from './state/screens/PlayingScreen.ts';
import { SettingsScreen } from './state/screens/SettingsScreen.ts';

function bootstrap(): void {
  // 1. Captura os elementos raiz do index.html
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const uiLayer = document.getElementById('ui-layer') as HTMLElement | null;

  if (!canvas || !uiLayer) {
    throw new Error('[main] Elementos #game-canvas ou #ui-layer não encontrados no HTML.');
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('[main] Não foi possível inicializar o contexto Canvas 2D.');
  }

  // 2. Bloqueia o menu de contexto nativo do botão direito em toda a janela do jogo,
  //    pois o botão direito é regra fundamental da Mão Direita e do botão Play.
  window.addEventListener('contextmenu', (event) => {
    event.preventDefault();
  });

  // 3. Ajusta o tamanho real do Canvas respeitando devicePixelRatio (nitidez máxima)
  const resizeCanvas = (): void => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = window.innerWidth;
    const height = window.innerHeight;

    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);

  // 4. Instancia as camadas de baixo para cima na verticalidade
  const storage = new StorageManager();
  const settings = new GameSettings(storage.loadSettings());

  // Sempre que o jogador alterar qualquer configuração, persiste automaticamente
  settings.subscribe((snapshot) => {
    storage.saveSettings(snapshot);
  });

  const input = new InputManager();
  const appLifecycle = new AppLifecycle(storage, settings);
  const onlineDirectory = new OnlineDirectoryService();
  const menuBackground = new MenuBackgroundRenderer(settings);

  // 5. Monta a Máquina de Estados e registra todas as telas oficiais
  const stateMachine = new StateMachine(uiLayer, canvas, ctx);
  stateMachine.register(
    new MainMenuScreen(menuBackground, storage, appLifecycle, onlineDirectory),
  );
  stateMachine.register(new SettingsScreen(settings, menuBackground));
  stateMachine.register(new OnlineScreen(menuBackground, onlineDirectory));
  stateMachine.register(
    new PlayingScreen(settings, input, storage, appLifecycle),
  );

  // Inicia sempre na Tela Inicial
  stateMachine.transitionTo('MAIN_MENU', false);

  // 6. Game Loop principal (deltaTime limitado a 50ms para proteger contra saltos ao trocar de aba)
  let lastTimestamp = performance.now();

  const gameLoop = (now: number): void => {
    const dt = Math.min((now - lastTimestamp) / 1000, 0.05);
    lastTimestamp = now;

    stateMachine.update(dt);
    stateMachine.render();

    window.requestAnimationFrame(gameLoop);
  };

  window.requestAnimationFrame(gameLoop);
}

bootstrap();
