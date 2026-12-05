# Ciclo de Corrida — Sprint Máximo (Stickman RPG)

Base biomecânica do ciclo de sprint em **60 frames** (2 passadas completas, 10 desenhos-chave a cada 6 frames), calibrada a partir do desenho de referência para corrida de alta intensidade ("tiro de meta / sprint ao máximo").

## O que mudou em relação ao ciclo base (trote)

1. **Inclinação agressiva mantida (`~47°`)**
   - Antes: `22°` (trote leve).
   - Agora: `47° ± 2.5°`, segurando o tronco inclinado para frente durante todo o ciclo.
2. **Cabeça baixa com reação ao impacto da pisada**
   - A cabeça acompanha a linha inclinada do tronco (`lean + 11°`), mantendo o perfil bem baixo de ataque.
   - Um atraso de fase (`impactWave` com pico em `u = 0.16` / `0.66`, logo após a pisada) produz um afundamento vertical (`+3.2 px`) e inclinação de `+8.5°` na absorção de impacto, retornando durante o voo.
3. **Pernas bem mais abertas e esticadas + Voo pleno (os 2 pés fora do chão)**
   - Apoio encurtado para `s = 0.30` (30% cada perna), criando **duas janelas de voo real de 20% cada** (`u ∈ (0.30, 0.50)` e `u ∈ (0.80, 1.00)`) e alinhando a decolagem máxima exatamente nos desenhos 4 (`f18`) e 9 (`f48`).
   - Quadril oscila entre **`70 px`** (absorção) e **`92 px`** (ápice do voo) via curva harmônica estritamente monótona (`H0 = 78.5`, `D1 = 11`, `D2 = 2.5`), garantindo elevação clara sem travamento de joelho (`d_max = 103.8 < L1 + L2 = 104`).
   - No ápice do voo (**Desenho 5 / f24** e **Desenho 10 / f54**):
     - Perna da frente esticada à frente (`+65, +74` relativo ao quadril, **~18 px acima do chão**).
     - Perna de trás chicoteada para trás e para cima (`-88, +28` relativo ao quadril, **~64 px acima do chão**).
   - Sem deslizamento no chão (*no-slip*): a velocidade do piso (`V = (xF + xB) / s`) acompanha exatamente o deslocamento do pé durante todo o apoio.
4. **Braços bem mais abertos (fase contralateral)**
   - Eixo central acompanha a inclinação do tronco (`-51°`), com amplitude de **`±67°`**:
     - Braço de trás sobe bem atrás das costas até **`-118°`** (cotovelo alto acima da linha do ombro).
     - Braço da frente projeta para frente/baixo até **`+16°`** com antebraço quase horizontal à frente (`fl ≈ 77°–81°`).
5. **Base pronta para impressão 3D em mundo 2D (câmera distante)**
   - Separação de camadas (membros distantes atrás do tronco com contraste mais suave; membros próximos na frente).
   - Sombra elíptica no chão que comprime e suaviza durante o voo, reforçando visualmente a altura e a leitura espacial a distância.

## Os 10 Desenhos-Chave (60 frames)

| # | Frame | `u` | Fase | Destaque biomecânico |
|---:|---:|---:|---|---|
| 1 | 0 | `0.00` | Pisada D | Pé direito toca à frente (`x=+55`), perna esquerda ainda alta atrás |
| 2 | 6 | `0.10` | Absorção | Quadril desce (`70 px`), joelho amortece, cabeça começa a baixar com o impacto |
| 3 | 12 | `0.20` | Impulso | Pico do mergulho da cabeça; joelho esquerdo sobe alto à frente |
| 4 | 18 | `0.30` | Decolagem | Perna direita estende atrás para lançar o corpo; perna esquerda abre à frente |
| **5** | **24** | **`0.40`** | **Voo pleno** | **Os 2 pés fora do chão (`-19 px` e `-58 px`), braços e pernas em abertura máxima** |
| 6 | 30 | `0.50` | Pisada E | Simétrico ao frame 0 (pé esquerdo toca à frente) |
| 7 | 36 | `0.60` | Absorção | Compressão da passada esquerda + reação de impacto na cabeça |
| 8 | 42 | `0.70` | Impulso | Drive de joelho direito alto à frente |
| 9 | 48 | `0.80` | Decolagem | Empurrão explosivo da perna esquerda |
| **10** | **54** | **`0.90`** | **Voo pleno** | **Os 2 pés fora do chão — pose de referência do sprint em extensão máxima** |

## Próximos passos (quando esta base estiver aprovada)

- Projeção de 8 direções (`W, A, S, D` + diagonais) mantendo a mesma cinemática 3D interna projetada em câmera 2D elevada (escorço de perspectiva / *foreshortening* dos membros nas direções norte, sul e diagonais).
- Micro-detalhes de gameplay (poeira na pisada, inclinação lateral em curvas, transição idle → trote → sprint).
