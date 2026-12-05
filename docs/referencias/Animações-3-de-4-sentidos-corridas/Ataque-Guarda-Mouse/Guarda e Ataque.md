# Sessão Ataque — Guarda Parado, Clique à Frente e Mouse Circular 360°

Módulo inicial da sessão **ATAQUE** (personagem parado em posição de guarda com resposta ao mouse), mantendo exatamente o mesmo corpo 3D (`L1=53`, `L2=51`, `TORSO=64`, `UA=40`, `FA=32`, `HIP_W=14`, `SH_W=21`) e câmera elevada (`CAM_D=430`, `pitch=26°`) validados em toda a sessão de **MOVIMENTAÇÃO**.

## Base de Guarda e Separação Tática dos Itens

1. **Base de Guarda ("um pé à frente e outro atrás")**
   - Ao ativar o mouse parado, o personagem sai do Idle (`H = 98 px`) para uma base atlética estável (`H = 86,5 px`): **pé esquerdo avançado (`+29 px`)**, **pé direito ancorado atrás (`-27 px`)**, joelhos semiflexionados e tronco levemente inclinado em prontidão (`~14°`).
2. **Os 3 modos de mão (fiel ao HUD do jogo)**
   - **Escudo (Clique Esq / Mão Esq)**: braço esquerdo ergue o escudo de madeira com borda metálica em frente ao tronco com orientação 3D voltada para o cursor; mão direita mantém a espada em prontidão baixa junto ao quadril direito.
   - **Espada (Clique Dir / Mão Dir)**: ombro e braço direito guiam a espada prateada via IK 3D de 2 ossos apontando a lâmina diretamente na direção do mouse; braço esquerdo recolhe o escudo como contrapeso lateral.
   - **Escudo + Espada (Os Dois Botões)**: resolve a sobreposição de itens — o escudo fica posicionado no arco defensivo interno/esquerdo (`~42–50 px`), enquanto a espada avança por fora/direita (`~68 px`), mantendo **os dois itens 100% legíveis e separados** enquanto ambos acompanham o mouse.

## As 4 Abas do Visualizador

1. **Aba 1 · `Guarda Parado` (`90 frames · 1,50 s`)**: transição suave do Idle relaxado para a Base de Guarda + respiração alerta, testável nas 8 direções da bússola (`W, WD, D, SD, S, SA, A, WA`) e nos 3 modos (`Escudo`, `Espada`, `Escudo + Espada`).
2. **Aba 2 · `Clique à Frente` (`90 frames · 1,50 s`)**: cursor virtual posicionado à frente clica — o quadril transfere o peso para o pé dianteiro (`+11 px`), o ombro rotaciona e a mão avança projetando a **ponta da espada** (e/ou bloqueio de escudo) diretamente sobre a mira, retornando à guarda ao soltar.
3. **Aba 3 · `Mouse Circular 360°` (`180 frames · 3,00 s`)**: cursor virtual orbita `360°` contínuos ao redor do personagem; os braços, espada e escudo rotacionam `360°` com escorço 3D real enquanto o corpo obedece sua posição de guarda (com micro-passos alternados nos pés durante o giro).
4. **Aba 4 · `Testar Mouse (Ao Vivo)`**: playground interativo direto no palco — mova o mouse e segure **Clique Esquerdo (Escudo)**, **Clique Direito (Espada)** ou **Os Dois Juntos** (ou use os botões de trava para testar em trackpad).
