# Hub de Duelo — Guarda Padronizada, Defesa, Ferimento e Movimentos da Espada

Sistema unificado de combate corpo a corpo para **Player e NPC** (exatamente o mesmo modelo espelhado em 3D), resolvendo a atravessagem da espada e formalizando as regras de **distância de duelo, guarda alta padronizada, brecha obrigatória ao atacar, defesa com recuo e ferimento com perturbação da base**.

## 1. Guarda Padronizada (Player e NPC — conforme desenho de referência)

- **Escudo à frente (Mão Esq)**: cotovelo dobrado em ~`90°` baixo à frente do tronco, antebraço estendido para frente-cima sustentando o escudo na linha de defesa (`+50 px` à frente).
- **Espada armada atrás (Mão Dir)**: braço direito erguido atrás da cabeça/ombro (`-34 px`, `+28 px`), com a lâmina inclinada para trás-baixo pronta para descer em corte linear.
- **Distância de duelo mantida**: em guarda neutra, os lutadores mantêm `~248 px` centro a centro (escudos a `~122 px` entre si) — **apenas durante o ataque o atacante avança (`+46 px`)** para fechar o alcance!

## 2. Regra de Brecha Obrigatória ao Atacar

- No **ataque linear**, a espada sai de trás da cabeça, passa por cima do ombro e corta linearmente à frente do escudo.
- Para gerar torque e passagem da lâmina, **o escudo obrigatoriamente abaixa e recua para a lateral (`guarda baixa obrigatória`)**, abrindo uma **janela real de brecha** para contra-ataque do adversário.

## 3. As 4 Abas do Hub

1. **`1 · Duelo: Ataque × Defesa` (`120 frames · 2,00 s`)**:
   - Atacante avança e executa o corte linear; defensor mantém o escudo erguido.
   - A ponta da espada colide **exatamente na face externa do escudo** (zero atravessagem!), dispara **hitstop de impacto + faíscas douradas + rebote da lâmina** e gera **perturbação/recuo da base** no defensor (`-15 px`, joelhos absorvem, tronco recua `-14°`) antes de ambos voltarem à distância de duelo.
   - Inclui o botão **`Inverter (NPC Ataca)`** comprovando a simetria total Player ⇄ NPC.
2. **`2 · Duelo: Sem Defesa (Ferimento)` (`120 frames · 2,00 s`)**:
   - Defensor sem escudo erguido recebe o corte linear limpo no peito (sem varar pelas costas).
   - Dispara **hitstop + clarão vermelho de ferimento + queda da barra de vida (`100% → 62%` com trilha amarela)** e **quebra da base de guarda**: tronco chicoteia para trás (`-32°`), braços abrem em choque e o pé dianteiro tropeça no ar (`-32 px` para trás) antes de se recompor.
3. **`3 · Espada Linear (Da Guarda)` (`90 frames · 1,50 s`)**:
   - Estudo isolado do arraste linear do mouse de trás do escudo para frente com cursor virtual e bússola de 8 direções (`W, WD, D, SD, S, SA, A, WA`).
4. **`4 · Espada Girando 360°` (`180 frames · 3,00 s`)**:
   - Cursor virtual orbita `360°` ao redor do lutador fazendo a espada girar continuamente enquanto os pés/tronco mantêm a posição de guarda e o escudo cede passagem automaticamente quando a lâmina cruza a frente.
