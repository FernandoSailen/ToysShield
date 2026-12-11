/**
 * ============================================================================
 * ARQUIVO: src/presentation/ui/DevOverlay.ts
 * CAMADA: presentation/ui (Painel Flutuante do Modo Desenvolvedor)
 * RESPONSABILIDADE: Montar e sincronizar o painel manipulável de testes na
 *                   tela (FPS, Ciclo Dia/Noite, Velocidade do Relógio e Fauna),
 *                   exibido EXCLUSIVAMENTE quando `systemUi && developerMode`
 *                   estão ativados nas Configurações.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/world/DayNightCycle.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import type { DayNightCycle, DayPhase } from '../../core/world/DayNightCycle.ts';
import type { WeatherState } from '../../core/world/WeatherSystem.ts';

export interface DevOverlayCallbacks {
  onCycleChanged: () => void;
  onSpawnFauna: () => void;
  onScareFauna: () => void;
  onSetWeather: (state: WeatherState) => void;
  onTriggerLightning: () => void;
}

export class DevOverlay {
  private rootEl: HTMLElement | null = null;
  private fpsBadgeEl: HTMLSpanElement | null = null;
  private timeLabelEl: HTMLSpanElement | null = null;
  private timeSliderEl: HTMLInputElement | null = null;
  private speedBtns: HTMLButtonElement[] = [];
  private weatherBtns: HTMLButtonElement[] = [];

  public mount(
    uiLayer: HTMLElement,
    dayNight: DayNightCycle,
    zoomPercent: number,
    callbacks: DevOverlayCallbacks,
  ): void {
    this.unmount();

    const panel = document.createElement('aside');
    panel.className = 'dev-panel';
    panel.innerHTML = `
      <div class="dev-panel-header">
        <span>MODO DEV · Zoom ${zoomPercent}%</span>
        <span class="dev-fps-badge" id="dev-fps">60 FPS</span>
      </div>
      <div class="dev-row">
        <div class="dev-row-label">
          <span>Ciclo Solar (8m Dia / 5m Noite)</span>
          <span id="dev-time-label">Dia · 6:25</span>
        </div>
        <input type="range" id="dev-time-slider" min="0" max="1000" step="1" value="120" />
      </div>
      <div class="dev-btn-grid">
        <button type="button" class="dev-btn" data-phase="DAWN">Manhã</button>
        <button type="button" class="dev-btn" data-phase="DAY">Dia</button>
        <button type="button" class="dev-btn" data-phase="DUSK">Tarde</button>
        <button type="button" class="dev-btn" data-phase="NIGHT">Noite</button>
      </div>
      <div class="dev-row">
        <div class="dev-row-label"><span>Velocidade do Relógio</span></div>
        <div class="dev-btn-grid">
          <button type="button" class="dev-btn" data-speed="0">Pausa</button>
          <button type="button" class="dev-btn active" data-speed="1">1×</button>
          <button type="button" class="dev-btn" data-speed="15">15×</button>
          <button type="button" class="dev-btn" data-speed="60">60×</button>
        </div>
      </div>
      <div class="dev-row">
        <div class="dev-row-label"><span>Clima e Raios (Pack 6/13)</span></div>
        <div class="dev-btn-grid">
          <button type="button" class="dev-btn active" data-weather="CLEAR">Limpo</button>
          <button type="button" class="dev-btn" data-weather="RAIN">Chuva</button>
          <button type="button" class="dev-btn" data-weather="STORM">Temp.</button>
          <button type="button" class="dev-btn" id="dev-lightning">Raio!</button>
        </div>
      </div>
      <div class="dev-btn-grid cols-2">
        <button type="button" class="dev-btn" id="dev-spawn-fauna">Spawn Fauna</button>
        <button type="button" class="dev-btn" id="dev-scare-fauna">Espantar</button>
      </div>
    `;

    // Impede que cliques nos controles Dev acionem ataques das mãos
    panel.addEventListener('mousedown', (e) => e.stopPropagation());
    panel.addEventListener('mouseup', (e) => e.stopPropagation());

    uiLayer.appendChild(panel);
    this.rootEl = panel;
    this.fpsBadgeEl = panel.querySelector<HTMLSpanElement>('#dev-fps');
    this.timeLabelEl = panel.querySelector<HTMLSpanElement>('#dev-time-label');
    this.timeSliderEl = panel.querySelector<HTMLInputElement>('#dev-time-slider');
    this.speedBtns = Array.from(panel.querySelectorAll<HTMLButtonElement>('[data-speed]'));
    this.weatherBtns = Array.from(panel.querySelectorAll<HTMLButtonElement>('[data-weather]'));

    this.timeSliderEl?.addEventListener('input', () => {
      if (!this.timeSliderEl) return;
      dayNight.setNormalizedTime(Number.parseInt(this.timeSliderEl.value, 10) / 1000);
      callbacks.onCycleChanged();
    });

    panel.querySelectorAll<HTMLButtonElement>('[data-phase]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const phase = btn.dataset.phase as DayPhase;
        dayNight.jumpToPhase(phase);
        callbacks.onCycleChanged();
      });
    });

    this.speedBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const spd = Number.parseFloat(btn.dataset.speed ?? '1');
        dayNight.timeScale = spd;
        this.speedBtns.forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    this.weatherBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const st = (btn.dataset.weather ?? 'CLEAR') as WeatherState;
        callbacks.onSetWeather(st);
        this.weatherBtns.forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    panel.querySelector<HTMLButtonElement>('#dev-lightning')?.addEventListener('click', () => {
      callbacks.onTriggerLightning();
    });

    panel.querySelector<HTMLButtonElement>('#dev-spawn-fauna')?.addEventListener('click', () => {
      callbacks.onSpawnFauna();
    });

    panel.querySelector<HTMLButtonElement>('#dev-scare-fauna')?.addEventListener('click', () => {
      callbacks.onScareFauna();
    });
  }

  public setVisible(visible: boolean): void {
    this.rootEl?.classList.toggle('system-ui-hidden', !visible);
  }

  public sync(fps: number, dayNight: DayNightCycle): void {
    if (!this.rootEl || this.rootEl.classList.contains('system-ui-hidden')) {
      return;
    }
    if (this.fpsBadgeEl) {
      this.fpsBadgeEl.textContent = `${Math.round(fps)} FPS`;
    }
    if (this.timeLabelEl) {
      this.timeLabelEl.textContent =
        `${dayNight.getPhaseLabel()} · ${dayNight.getRemainingPhaseClock()}`;
    }
    if (this.timeSliderEl && document.activeElement !== this.timeSliderEl) {
      this.timeSliderEl.value = String(Math.round(dayNight.getNormalizedTime() * 1000));
    }
  }

  public unmount(): void {
    this.rootEl?.remove();
    this.rootEl = null;
    this.fpsBadgeEl = null;
    this.timeLabelEl = null;
    this.timeSliderEl = null;
    this.speedBtns = [];
    this.weatherBtns = [];
  }
}
