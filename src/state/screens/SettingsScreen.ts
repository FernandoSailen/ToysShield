/**
 * ============================================================================
 * ARQUIVO: src/state/screens/SettingsScreen.ts
 * CAMADA: state/screens (Tela de Configurações em Tempo Real)
 * RESPONSABILIDADE: Permitir ajuste ao vivo de:
 *                   - Sensibilidade independente da Mão Esquerda e Direita;
 *                   - Volume do jogo (SFX) e volume da música futura;
 *                   - Desativar/ativar efeitos visuais individuais (folhas/grama,
 *                     vibração da tela, vento visual e faíscas).
 *                   Exporta também mountSettingsControls() para ser reutilizado
 *                   dentro do Menu ESC em tempo real durante a partida.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/settings/GameSettings.ts,
 *               src/state/ScreenState.ts,
 *               src/presentation/renderer/MenuBackgroundRenderer.ts
 * - Usado por: src/main.ts, src/state/screens/PlayingScreen.ts
 * ============================================================================
 */

import type {
  BowDrawDirection,
  CameraRotationMode,
  CrouchKeyBinding,
  GameSettings,
} from '../../core/settings/GameSettings.ts';
import type { MenuBackgroundRenderer } from '../../presentation/renderer/MenuBackgroundRenderer.ts';
import type { ScreenContext, ScreenId, ScreenState } from '../ScreenState.ts';

function formatSmoothnessLabel(val: number): string {
  if (val <= 0.3) return `${Math.round(val * 100)}% (Inércia longa)`;
  if (val <= 0.65) return `${Math.round(val * 100)}% (Suave)`;
  if (val <= 0.88) return `${Math.round(val * 100)}% (Rápida)`;
  return `${Math.round(val * 100)}% (Seca/Linear)`;
}

/**
 * Monta os controles interativos de Configurações dentro de qualquer container.
 * Todas as alterações aplicam em tempo real no objeto GameSettings (que dispara
 * o salvamento automático e atualiza o renderizador ao vivo).
 */
export function mountSettingsControls(
  container: HTMLElement,
  settings: GameSettings,
): void {
  const renderForm = (): void => {
    const snap = settings.getSnapshot();

    container.innerHTML = `
      <div class="settings-group">
        <h3>Sensibilidade do Mouse (Mãos)</h3>

        <label class="slider-row">
          <span class="slider-header">
            <span>Mão Esquerda (Botão Esquerdo)</span>
            <span id="val-sens-left">${snap.leftHandSensitivity.toFixed(2)}×</span>
          </span>
          <input
            type="range"
            id="input-sens-left"
            min="0.20"
            max="3.00"
            step="0.05"
            value="${snap.leftHandSensitivity.toFixed(2)}"
          />
        </label>

        <label class="slider-row">
          <span class="slider-header">
            <span>Mão Direita (Botão Direito)</span>
            <span id="val-sens-right">${snap.rightHandSensitivity.toFixed(2)}×</span>
          </span>
          <input
            type="range"
            id="input-sens-right"
            min="0.20"
            max="3.00"
            step="0.05"
            value="${snap.rightHandSensitivity.toFixed(2)}"
          />
        </label>
      </div>

      <div class="settings-group">
        <h3>Controles (Agachar e Postura)</h3>

        <label class="toggle-row">
          <span>Tecla para Agachar (ataques/defesa baixa e lago)</span>
          <select id="select-crouch-key" class="settings-select">
            <option value="BOTH" ${snap.crouchKey === 'BOTH' ? 'selected' : ''}>Espaço e C (Ambas)</option>
            <option value="Space" ${snap.crouchKey === 'Space' ? 'selected' : ''}>Somente Barra de Espaço</option>
            <option value="KeyC" ${snap.crouchKey === 'KeyC' ? 'selected' : ''}>Somente Tecla C</option>
          </select>
        </label>

        <label class="toggle-row">
          <span>Puxada da Corda do Arco (2 Círculos)</span>
          <select id="select-bow-draw" class="settings-select">
            <option value="OUTWARD" ${snap.bowDrawDirection === 'OUTWARD' ? 'selected' : ''}>Tracejado → Maior (Puxar p/ fora)</option>
            <option value="INWARD" ${snap.bowDrawDirection === 'INWARD' ? 'selected' : ''}>Maior → Tracejado (Puxar p/ centro)</option>
          </select>
        </label>

        <label class="toggle-row">
          <span>Rotação de Câmera 2.5D (IHC)</span>
          <select id="select-camera-rot" class="settings-select">
            <option value="SCROLL" ${snap.cameraRotationMode === 'SCROLL' ? 'selected' : ''}>Scroll do Mouse (8 sentidos)</option>
            <option value="SHIELD_AUTO" ${snap.cameraRotationMode === 'SHIELD_AUTO' ? 'selected' : ''}>Predominância do Escudo (+ Scroll)</option>
            <option value="OFF" ${snap.cameraRotationMode === 'OFF' ? 'selected' : ''}>Desativada (IHC · Câmera Fixa)</option>
          </select>
        </label>

        <label class="slider-row">
          <span class="slider-header">
            <span>Passo da Rotação (Sensibilidade do Scroll)</span>
            <span id="val-cam-step">${Math.round(snap.cameraRotationStepDeg)}°</span>
          </span>
          <input
            type="range"
            id="input-cam-step"
            min="15"
            max="90"
            step="5"
            value="${Math.round(snap.cameraRotationStepDeg)}"
          />
        </label>

        <label class="slider-row">
          <span class="slider-header">
            <span>Resposta da Rotação (Inércia Pesada ← → Seca/Linear)</span>
            <span id="val-cam-smooth">${formatSmoothnessLabel(snap.cameraRotationSmoothness)}</span>
          </span>
          <input
            type="range"
            id="input-cam-smooth"
            min="0.15"
            max="1.00"
            step="0.05"
            value="${snap.cameraRotationSmoothness.toFixed(2)}"
          />
        </label>
      </div>

      <div class="settings-group">
        <h3>Áudio</h3>

        <label class="slider-row">
          <span class="slider-header">
            <span>Volume do Jogo (SFX)</span>
            <span id="val-vol-sfx">${Math.round(snap.sfxVolume * 100)}%</span>
          </span>
          <input
            type="range"
            id="input-vol-sfx"
            min="0"
            max="100"
            step="1"
            value="${Math.round(snap.sfxVolume * 100)}"
          />
        </label>

        <label class="slider-row">
          <span class="slider-header">
            <span>Volume da Música</span>
            <span id="val-vol-music">${Math.round(snap.musicVolume * 100)}%</span>
          </span>
          <input
            type="range"
            id="input-vol-music"
            min="0"
            max="100"
            step="1"
            value="${Math.round(snap.musicVolume * 100)}"
          />
        </label>
      </div>

      <div class="settings-group">
        <h3>Mecânicas Visuais e Pós-Processamento (Tempo Real)</h3>

        <label class="toggle-row">
          <span>Movimento das folhas e grama</span>
          <input type="checkbox" id="toggle-grass" ${snap.visuals.grassMotion ? 'checked' : ''} />
        </label>

        <label class="toggle-row">
          <span>Vibração da tela (Screen Shake)</span>
          <input type="checkbox" id="toggle-shake" ${snap.visuals.screenShake ? 'checked' : ''} />
        </label>

        <label class="toggle-row">
          <span>Efeitos visuais do vento</span>
          <input type="checkbox" id="toggle-wind" ${snap.visuals.windVisuals ? 'checked' : ''} />
        </label>

        <label class="toggle-row">
          <span>Faíscas de fogo no choque de espadas</span>
          <input type="checkbox" id="toggle-sparks" ${snap.visuals.clashSparks ? 'checked' : ''} />
        </label>

        <label class="toggle-row">
          <span>Vinheta de conforto ao girar câmera (anti-tontura)</span>
          <input type="checkbox" id="toggle-comfort-vignette" ${snap.visuals.cameraComfortVignette ? 'checked' : ''} />
        </label>

        <label class="toggle-row">
          <span>Chuvas e relâmpagos (clima dinâmico)</span>
          <input type="checkbox" id="toggle-weather" ${snap.visuals.weatherEffects ? 'checked' : ''} />
        </label>

        <label class="toggle-row">
          <span>UI do sistema (informações nos cantos e status das mãos)</span>
          <input type="checkbox" id="toggle-system-ui" ${snap.visuals.systemUi ? 'checked' : ''} />
        </label>

        <label class="toggle-row">
          <span>Modo Desenvolvedor (controles de teste na tela com UI ativa)</span>
          <input type="checkbox" id="toggle-dev-mode" ${snap.visuals.developerMode ? 'checked' : ''} />
        </label>
      </div>
    `;

    // Liga cada controle ao GameSettings em tempo real
    const inputLeft = container.querySelector<HTMLInputElement>('#input-sens-left')!;
    const valLeft = container.querySelector<HTMLSpanElement>('#val-sens-left')!;
    inputLeft.addEventListener('input', () => {
      const value = Number.parseFloat(inputLeft.value);
      settings.setLeftHandSensitivity(value);
      valLeft.textContent = `${value.toFixed(2)}×`;
    });

    const inputRight = container.querySelector<HTMLInputElement>('#input-sens-right')!;
    const valRight = container.querySelector<HTMLSpanElement>('#val-sens-right')!;
    inputRight.addEventListener('input', () => {
      const value = Number.parseFloat(inputRight.value);
      settings.setRightHandSensitivity(value);
      valRight.textContent = `${value.toFixed(2)}×`;
    });

    container
      .querySelector<HTMLSelectElement>('#select-crouch-key')!
      .addEventListener('change', (e) => {
        const val = (e.target as HTMLSelectElement).value as CrouchKeyBinding;
        settings.setCrouchKey(val);
      });

    container
      .querySelector<HTMLSelectElement>('#select-bow-draw')!
      .addEventListener('change', (e) => {
        const val = (e.target as HTMLSelectElement).value as BowDrawDirection;
        settings.setBowDrawDirection(val);
      });

    container
      .querySelector<HTMLSelectElement>('#select-camera-rot')!
      .addEventListener('change', (e) => {
        const val = (e.target as HTMLSelectElement).value as CameraRotationMode;
        settings.setCameraRotationMode(val);
      });

    const inputCamStep = container.querySelector<HTMLInputElement>('#input-cam-step')!;
    const valCamStep = container.querySelector<HTMLSpanElement>('#val-cam-step')!;
    inputCamStep.addEventListener('input', () => {
      const deg = Number.parseInt(inputCamStep.value, 10);
      settings.setCameraRotationStepDeg(deg);
      valCamStep.textContent = `${deg}°`;
    });

    const inputCamSmooth = container.querySelector<HTMLInputElement>('#input-cam-smooth')!;
    const valCamSmooth = container.querySelector<HTMLSpanElement>('#val-cam-smooth')!;
    inputCamSmooth.addEventListener('input', () => {
      const val = Number.parseFloat(inputCamSmooth.value);
      settings.setCameraRotationSmoothness(val);
      valCamSmooth.textContent = formatSmoothnessLabel(val);
    });

    const inputSfx = container.querySelector<HTMLInputElement>('#input-vol-sfx')!;
    const valSfx = container.querySelector<HTMLSpanElement>('#val-vol-sfx')!;
    inputSfx.addEventListener('input', () => {
      const pct = Number.parseInt(inputSfx.value, 10);
      settings.setSfxVolume(pct / 100);
      valSfx.textContent = `${pct}%`;
    });

    const inputMusic = container.querySelector<HTMLInputElement>('#input-vol-music')!;
    const valMusic = container.querySelector<HTMLSpanElement>('#val-vol-music')!;
    inputMusic.addEventListener('input', () => {
      const pct = Number.parseInt(inputMusic.value, 10);
      settings.setMusicVolume(pct / 100);
      valMusic.textContent = `${pct}%`;
    });

    container
      .querySelector<HTMLInputElement>('#toggle-grass')!
      .addEventListener('change', (e) => {
        settings.setVisualEffect('grassMotion', (e.target as HTMLInputElement).checked);
      });

    container
      .querySelector<HTMLInputElement>('#toggle-shake')!
      .addEventListener('change', (e) => {
        settings.setVisualEffect('screenShake', (e.target as HTMLInputElement).checked);
      });

    container
      .querySelector<HTMLInputElement>('#toggle-wind')!
      .addEventListener('change', (e) => {
        settings.setVisualEffect('windVisuals', (e.target as HTMLInputElement).checked);
      });

    container
      .querySelector<HTMLInputElement>('#toggle-sparks')!
      .addEventListener('change', (e) => {
        settings.setVisualEffect('clashSparks', (e.target as HTMLInputElement).checked);
      });

    container
      .querySelector<HTMLInputElement>('#toggle-comfort-vignette')!
      .addEventListener('change', (e) => {
        settings.setVisualEffect(
          'cameraComfortVignette',
          (e.target as HTMLInputElement).checked,
        );
      });

    container
      .querySelector<HTMLInputElement>('#toggle-weather')!
      .addEventListener('change', (e) => {
        settings.setVisualEffect('weatherEffects', (e.target as HTMLInputElement).checked);
      });

    container
      .querySelector<HTMLInputElement>('#toggle-system-ui')!
      .addEventListener('change', (e) => {
        settings.setVisualEffect('systemUi', (e.target as HTMLInputElement).checked);
      });

    container
      .querySelector<HTMLInputElement>('#toggle-dev-mode')!
      .addEventListener('change', (e) => {
        settings.setVisualEffect('developerMode', (e.target as HTMLInputElement).checked);
      });
  };

  renderForm();
}

export class SettingsScreen implements ScreenState {
  public readonly id: ScreenId = 'SETTINGS';

  private readonly settings: GameSettings;
  private readonly background: MenuBackgroundRenderer;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;

  constructor(settings: GameSettings, background: MenuBackgroundRenderer) {
    this.settings = settings;
    this.background = background;
  }

  public enter(context: ScreenContext): void {
    const card = document.createElement('section');
    card.className = 'parchment-card wide ui-panel';
    card.innerHTML = `
      <header class="metal-banner">
        <h2 class="section-title">CONFIGURAÇÕES</h2>
      </header>
      <div id="settings-form-host"></div>
      <div class="btn-row">
        <button type="button" class="btn" id="btn-reset-settings">Restaurar Padrão</button>
        <button type="button" class="btn" id="btn-back-settings">Voltar</button>
      </div>
    `;

    context.uiLayer.appendChild(card);

    const formHost = card.querySelector<HTMLDivElement>('#settings-form-host')!;
    mountSettingsControls(formHost, this.settings);

    card.querySelector<HTMLButtonElement>('#btn-reset-settings')!.addEventListener('click', () => {
      this.settings.resetToDefaults();
      mountSettingsControls(formHost, this.settings);
    });

    card.querySelector<HTMLButtonElement>('#btn-back-settings')!.addEventListener('click', () => {
      context.goBack();
    });

    // Atalho ESC para retornar rapidamente ao Menu Inicial
    this.keydownHandler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        context.goBack();
      }
    };
    window.addEventListener('keydown', this.keydownHandler);
  }

  public exit(_context: ScreenContext): void {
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
