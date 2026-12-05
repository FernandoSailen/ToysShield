# ToysShield — Arquitetura e Mapa do Código

> Este documento define a estrutura técnica do projeto **ToysShield** para manter **0% de caixa-preta**, alta legibilidade no VS Code, versionamento limpo no GitHub e preparo sólido para o futuro modo Online.

---

## 1. Stack Escolhida (Opção A)

* **Linguagem:** TypeScript (tipagem forte para evitar bugs sutis em física, estados e rede).
* **Ambiente Dev / Build:** Vite (execução instantânea e recarregamento rápido no navegador durante o desenvolvimento).
* **Renderização 2D:** HTML5 Canvas 2D inicialmente (leve, direto, sem caixa-preta, com pós-processamento leve em 2D).
* **Empacotamento Desktop (`.exe`):** Previsto com **Tauri** ou **Electron** após o núcleo jogável estar pronto (com adaptador de ciclo de vida já preparado na camada de infraestrutura).

---

## 2. Princípios Arquiteturais

1. **Separação Horizontal (Simulação vs. Apresentação):**
   * `core/` guarda **somente os dados e regras matemáticas** (posição, velocidade, stamina, colisões, itens, vento). Ele **não conhece** HTML, Canvas, cores, faíscas ou áudio.
   * `presentation/` apenas **lê** o estado do `core/` e desenha na tela / dispara efeitos e sons, respeitando as opções das Configurações.
   * *Benefício:* Facilita rodar a mesma lógica em um servidor multiplayer Node.js no futuro — e até portar o jogo para uma engine (Godot/Unity/Unreal) sem perder as regras.
2. **Orientação a Objetos (OO) Clara:**
   * Cada conceito do jogo tem sua própria classe bem definida (`Player`, `Hand`, `Weapon`, `Shield`, `InventoryBag`, `GrassField`, `WindZone`, etc.).
3. **Máquina de Estados Rica (Sem Pausa no Mundo):**
   * Gerencia transições limpas entre telas e sobreposições em tempo real (`MainMenu`, `Settings`, `OnlineLobby`, `Playing`, com overlays de `Inventory` e `EscMenu` mantendo a simulação viva).
4. **Construção Incremental (Sem Arquivos Vazios):**
   * Criamos cada arquivo apenas na etapa em que ele entra em ação, respeitando a ordem de dependências, para que todo commit no GitHub seja funcional, compreensível e testável.

---

## 3. Regra de Dependência entre Camadas (Verticalidade)

```text
                    ┌──────────────────────────┐
                    │         main.ts          │  (Liga tudo e roda o Game Loop)
                    └────────────┬─────────────┘
                                 │
          ┌──────────────────────┼──────────────────────┐
          ▼                      ▼                      ▼
┌──────────────────┐   ┌──────────────────┐   ┌──────────────────┐
│      state/      │   │  presentation/   │   │ infrastructure/  │
│ Máquina Estados  │   │ Canvas, FX, Som  │   │ Input, Save, App │
└────────┬─────────┘   └────────┬─────────┘   └────────┬─────────┘
         │                      │                      │
         └──────────────────────┼──────────────────────┘
                                ▼
                    ┌──────────────────────────┐
                    │          core/           │  (Simulação Pura / Domínio)
                    │  NÃO importa ninguém     │
                    │  das camadas acima!      │
                    └──────────────────────────┘
```

* **Regra rígida:** Nenhum arquivo dentro de `src/core/` pode importar nada de `presentation/`, `state/` ou `infrastructure/`.

---

## 4. Mapa de Pastas Planejado

*(As pastas abaixo serão criadas gradualmente conforme avançamos nas etapas.)*

```text
ToysShield/
├── docs/
│   ├── referencias/          # Imagens conceituais originais do jogo
│   ├── GDD.md                # Regras do jogo, telas e mecânicas
│   └── ARQUITETURA.md        # Este arquivo (mapa técnico vivo)
├── src/
│   ├── core/                 # [CAMADA 1] Simulação pura e OO do domínio
│   │   ├── math/             # Vector2, normalização WASD, ângulos, interseções
│   │   ├── entities/         # Player, Hand, Item, Weapon, Shield, Potion
│   │   ├── world/            # WorldMap, WindField, GrassPatch, DroppedItem
│   │   ├── combat/           # HandKinematics, StaminaSystem, ClashPhysics
│   │   └── inventory/        # InventoryBag, HandSlots, DropController
│   ├── state/                # [CAMADA 2] Máquina de Estados das telas e overlays
│   │   ├── StateMachine.ts   # Gerenciador de telas/estados
│   │   └── screens/          # MainMenuScreen, SettingsScreen, OnlineScreen, GameScreen
│   ├── presentation/         # [CAMADA 3] Renderização 2D, pós-processamento e áudio
│   │   ├── renderer/         # WorldRenderer, StickmanRenderer, GrassRenderer, BagRenderer
│   │   ├── effects/          # SparkSystem, ScreenShake, WindVisuals
│   │   └── audio/            # AudioManager (SFX + música futura)
│   ├── infrastructure/       # [CAMADA 4] Sistema, dispositivos e rede
│   │   ├── input/            # InputManager (Mouse Esq/Dir, velocidade, WASD, E, Q, ESC)
│   │   ├── storage/          # SaveManager e SettingsStorage (persistência local)
│   │   ├── platform/         # AppLifecycle (fechar janela no .exe ou modo dev)
│   │   └── network/          # Cliente multiplayer (etapa futura)
│   └── main.ts               # [ORQUESTRADOR] Inicialização e Game Loop
└── index.html / package.json / tsconfig.json
```

---

## 5. Padrão Obrigatório de Comentários no Código

Todo arquivo `.ts` criado no projeto começará com um bloco de cabeçalho explicando sua posição vertical na arquitetura, além de comentários didáticos passo a passo nas fórmulas e decisões críticas:

```ts
/**
 * ============================================================================
 * ARQUIVO: src/core/math/Vector2.ts
 * CAMADA: core/math (Simulação Pura)
 * RESPONSABILIDADE: Operações matemáticas 2D (soma, magnitude, normalização).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: (nenhuma — base matemática pura)
 * - Usado por: Player.ts, Hand.ts, MovementSystem.ts, GrassRenderer.ts
 * ============================================================================
 */
```

---

## 6. Roadmap Incremental (Passo a Passo)

* **Etapa 0 — Fundação (Atual):**
  * Repositório Git conectado, `.gitignore`, imagens em `docs/referencias/`, `GDD.md` e `ARQUITETURA.md`.
* **Etapa 1 — Núcleo Base + Tela Inicial:**
  * Configurar TypeScript + Vite + Game Loop + Máquina de Estados.
  * Construir a **Tela Inicial** completa: Botão **Play** (validação obrigatória de botão esquerdo + direito), **Online** (UI reativa em tempo real), **Configurações** (sensibilidades, volumes e filtros visuais salvos localmente) e **Sair** (auto-save + encerramento).
* **Etapa 2 — Mundo 2D + Boneco de Palito + Movimento:**
  * Campo verde suave, boneco articulado em 3/4, movimento `WASD` normalizado, câmera seguindo o jogador e Menu `ESC` em tempo real.
* **Etapa 3 — Grama Reativa, Vento e Flores:**
  * Grama dobrando com a passagem do boneco e com rajadas de vento direcionais + chaves de Configurações ligando/desligando efeitos ao vivo.
* **Etapa 4 — Mãos Controladas pelo Mouse + Stamina:**
  * Braços com cinemática seguindo o mouse (botão esquerdo/direito), sensibilidade independente, distinção entre movimento controlado, estocada linear e giro, e sistema de stamina.
* **Etapa 5 — Inventário (Bolsa de Mantimentos):**
  * Tecla `E` em tempo real, bolsa com itens livres, mão preta acompanhando o mouse, slots Mão Esquerda/Direita com troca rápida e drop com `Q`.
* **Etapa 6 — Combate Físico e Duelo de Teste:**
  * Corpos sólidos não atravessáveis, defesa ativa com escudo, choque de espadas com rebote, faíscas e *screen shake*, e um boneco oponente de treino para testar duelos reais.
* **Etapa 7 — Empacotamento `.exe` e Preparação Online:**
  * Gerar o executável desktop e evoluir a camada `infrastructure/network/` para conectar a um servidor comum em tempo real.
