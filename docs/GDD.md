# ToysShield — Documento Vivo de Design (GDD)

> Este é o documento central do projeto **ToysShield**. Ele evolui junto com o desenvolvimento para que todas as regras, mecânicas e decisões fiquem claras e acessíveis para nós dois.

---

## 1. Visão Geral e Público-Alvo

* **Gênero:** RPG de Ação 2D focado em habilidade (*skill-based*).
* **Público-alvo:** Jogadores que buscam domínio técnico real, especialmente **precisão e destreza com o mouse** (controle independente dos botões esquerdo e direito).
* **Regra de Ouro — Tempo Real Absoluto:**
  O jogo é arquitetado desde a raiz para funcionar em **multiplayer online**. Por isso, **nada pausa o mundo diretamente**: abrir o inventário (`E`), abrir o menu (`ESC`) ou ajustar configurações durante a partida acontece em **tempo real**, sobreposto ao mundo vivo.

---

## 2. Identidade Visual e Câmera

* **Perspectiva:** Visão **3/4 (top-down inclinado)** e distante, acompanhando o personagem no plano 2D (`W` sobe, `S` desce, `A` esquerda, `D` direita). O boneco aparece de **corpo inteiro** para dar total leitura aos braços, postura de caminhada, escudo e espada.
* **Estilo Artístico:** Traço minimalista e artesanal (*hand-drawn*).
  * Personagem: **Boneco de palito articulado** (cabeça, tronco, ombros, cotovelos, mãos, quadril, joelhos e pés).
  * Cenário inicial: Campo pequeno em **verde suave**, povoado por hastes de **grama reativa** (que se curvam com a passagem dos corpos e com rajadas de vento em direções variadas pelo mapa) e **flores** espalhadas.
  * Pós-processamento leve e opcional (faíscas, vibração de tela, vento visual), priorizando leveza extrema em 2D.
* **Referência do Campo e Personagem:** `docs/referencias/Ambiente/Gemini_Generated_Image_kq9p8mkq9p8mkq9p.jpg` (câmera distante, campo verde suave, boneco de palito preto pequeno cercado por grama desenhada à mão).

---

## 3. Controles Fundamentais

| Entrada | Função | Observação Técnica |
| :--- | :--- | :--- |
| `W` `A` `S` `D` | Movimentação no mapa 2D | Vetor **normalizado** nas diagonais (velocidade idêntica em linha reta e diagonal). |
| **Mouse + Botão Esquerdo** | Controla a **Mão Esquerda** | Sensibilidade ajustável independentemente nas Configurações. |
| **Mouse + Botão Direito** | Controla a **Mão Direita** | Sensibilidade ajustável independentemente nas Configurações. |
| `E` | Abre / fecha o **Inventário** | Sobreposição em **tempo real** (não pausa o jogo). |
| `Q` | **Dropa** item no chão | Dropa o item da mão cujo botão do mouse estiver ativo/acionado. |
| `ESC` | Abre / fecha o **Menu em Jogo** | Sobreposição em **tempo real** com opções tradicionais e retorno à Tela Inicial. |

---

## 4. Sistema de Combate e Física

O duelo (contra entidades do mundo ou outros jogadores online) é baseado em **física, precisão e economia de stamina**:

### 4.1 Corpos Sólidos (Não Atravessáveis)
* Os personagens possuem presença física real e **não podem se atravessar**.
* Se um boneco se aproximar por trás/por baixo encostando em outro, o contato pode **perturbar levemente os passos/equilíbrio** de quem está à frente.

### 4.2 Movimento das Mãos, Velocidade e Stamina
* **Controle fino (baixo gasto):** Movimentos lentos, medidos e posicionamento estratégico mantêm a **stamina** preservada.
* **Estocada Linear ("Facada / Espadada Direta"):** Movimentos curtos e retos com a espada fazem o golpe seguir uma trajetória linear direta, sem girar a lâmina.
* **Giro / Corte Amplo:** Movimentos circulares ou velozes com o mouse giram a arma acompanhando o impulso, gastando mais stamina.
* **Choque de Espadas (Clash):** Se dois combatentes girarem o mouse freneticamente e as lâminas se chocarem, as espadas **rebatem fisicamente**, gerando **tremida de tela (*screen shake*)** e **faíscas de fogo**. A estratégia recompensa precisão em vez de girar sem controle.

### 4.3 Função Tática do Escudo
* O escudo é **pequeno e portátil**.
* Ao ativá-lo com o clique da mão correspondente, o boneco o firma com força à frente do corpo, bloqueando a maioria dos golpes com **muito menos gasto de stamina** do que tentar aparar usando a espada.

---

## 5. Inventário (Bolsa de Mantimentos)

* **Referências do Inventário:**
  * Conceito base: `docs/referencias/Inventário/01_inventario_bolsa_e_maos.png`
  * Arte refinada (pedra, pergaminho, bolsa de couro com fivelas, mão palito preta e 4 slots extras): `docs/referencias/Inventário/Gemini_Generated_Image_68q5fh68q5fh68q5.jpg`
* **Layout:**
  * **Coluna Esquerda:** Dois slots grandes — **Mão Esquerda** (superior) e **Mão Direita** (inferior).
  * **Área Principal:** **Bolsa de Mantimentos** orgânica, onde os itens (poções coloridas, armas, escudos, utilitários) ficam acomodados livremente lá dentro, sem grade rígida.
  * **Mão do Personagem na Tela:** O braço/mão preta aparece entrando na tela e acompanha o cursor para pegar e arrastar os itens rapidamente.
* **Troca Rápida Tática:** Arrastar qualquer item da bolsa para o slot da Mão Esquerda ou Mão Direita faz a substituição imediata (o item anterior volta automaticamente para a bolsa), permitindo trocas rápidas até no meio de um duelo.

---

## 6. Telas do Jogo

O jogo **não possui tela de "fim de jogo" definitivo** — o mundo é contínuo, e o jogador gerencia sua sessão entre a Tela Inicial e o Mundo.

### 6.1 Tela Inicial (Menu Principal)
1. **Botão Play (Validação de Acessibilidade):**
   * Regra arquitetural: só permite iniciar o jogo quando **ambos os botões do mouse (esquerdo e direito)** atuam sobre o botão, confirmando que o jogador tem acesso completo aos controles principais.
2. **Botão Online (Tempo Real):**
   * Realiza carregamento em tempo real dos jogadores online disponíveis para jogar em um mundo compartilhado (será integrado ao servidor comum em etapa futura).
3. **Botão Configurações:**
   * Sensibilidade do botão/mão **Esquerda** (independente).
   * Sensibilidade do botão/mão **Direita** (independente).
   * Volume dos efeitos sonoros (SFX).
   * Volume da música (trilha criada posteriormente).
   * Opções visuais individuais (ligar/desligar):
     * Movimento das folhas/grama;
     * Vibração da tela (*screen shake*);
     * Efeitos visuais do vento;
     * Faíscas de colisão.
4. **Botão Sair do Jogo:**
   * Salva automaticamente o estado mais recente do jogador e encerra a execução do jogo (retornando à área de trabalho no modo `.exe`).

### 6.2 Tela de Jogo (Mundo)
* Campo jogável em tempo real, com câmera seguindo o boneco, inventário acionável via `E` e menu de opções acionável via `ESC`.

---

## 7. Diretriz de Animações (Movimentação 5/5 Concluída)

* **Motor Biomecânico 3D Unificado (Câmera `CAM_D = 430`, `pitch = 26°`, `Y_FOCUS = 68`):**
  * Todos os 5 módulos de **MOVIMENTAÇÃO** validados em `docs/referencias/Animações-3-de-4-sentidos-corridas/` estão integrados num corpo único 3D contínuo:
    1. **Corrida Circular 360° (`Corrida-validada-circular`):** 8 direções (`W, WD, D, SD, S, SA, A, WA`) + curvas suaves contínuas com inclinação centrípeta (`11°`) mantendo a mesma fase `u` sem deslizamento (*no-slip*).
    2. **Frenagem, Derrapagem e Giro 3D em 360° (`Frenada-validada-mudanca-de-sentido-horizontal` + `vertical`):** inversões opostas (`|Δθ| ≥ 150°`) em qualquer eixo — **Horizontal (`D ↔ A`), Vertical (`W ↔ S`) e Diagonais (`WD ↔ SA`, `WA ↔ SD`)** — com giro 3D em `0,74 s` (< `0,8 s`) e partículas de terra ordenadas em Z real.
    3. **Parada Suave, Recomposição e Idle Vivo (`Parada-transicao-suave-validada`):** ao soltar as teclas, desacelera com peso e poeira leve (`0,48 s`), dá um passo curto de recomposição erguendo o corpo (`0,52 s`) e assenta num Idle respirando na última direção `yaw` (100% cancelável a qualquer instante).
  * **Pendentes para etapas futuras:** ciclo de caminhada/trote (`Animacoes-0-de-4-sentidos-andar/`) e desacoplamento dos braços em combate via Cinemática Inversa (IK) controlada pelo mouse.

---

## 8. Roadmap de Expansão de Gameplay (Etapas 6.1 a 6.7)

Antes da Etapa 7 (empacotamento `.exe` e servidor online), o núcleo jogável será concluído em 7 adições incrementais:

* **Etapa 6.1 — Stamina na Corrida, Maior Fôlego e Queda de Equipamento:** correr consome stamina (caminhar preserva/regenera); reserva maior para duelos mais longos; exigir demais sem fôlego faz o personagem soltar a espada ou escudo no chão, precisando recolher.
* **Etapa 6.2 — Animação Física de Coleta:** a mão vazia estica automaticamente em direção ao drop ao recolher (não ocorre quando ambas as mãos estão ocupadas).
* **Etapa 6.3 — Combate Desarmado (Mãos Vazias):** guarda alta de boxe/luta, socos agressivos de grande impulso e combo de *timing* (soltar Mão Esquerda no tempo certo seguido da Mão Direita estica com potência e velocidade extras).
* **Etapa 6.4 — Agachar (`Espaço` / `C`, trocável nas Configurações):** ataques baixos, defesa baixa obrigatória com escudo e alcance ao lago para encher garrafas.
* **Etapa 6.5 — Física de Domínio de Impacto:** espada invade/atravessa o corpo inimigo sem parede invisível; no choque entre armas/escudo, o golpe mais forte domina e projeta o mais fraco no sentido da força maior.
* **Etapa 6.6 — Poções Bebíveis + Atributos:** frascos maiores e visíveis; segurar e levantar o mouse aponta o bico para a boca para beber; **Azul** (velocidade), **Laranja** (velocidade e força das mãos), **Vermelha** (força irrefreável sem interrupção de trajetória + resistência a soltar arma), **Verde** (vitalidade/virtude).
* **Etapa 6.7 — Lago, Coleta de Flores/Arbustos e Craft 2×2:** encher garrafas vazias no lago (agachando e apontando mouse para baixo), cortar flores coloridas e arbustos verdes densos com a espada e combinar no Craft 2×2 do inventário.
