# Corrida Vertical para Cima — Vista das Costas (`W`) · Missão 3/3

Ciclo de sprint visto **pelas costas** com câmera de acompanhamento elevada (estilo RPG 2D com impressão 3D), mantendo exatamente a **mesma frequência (`0,48 s` · 60 frames)** e a mesma cinemática sagital validada da Missão 1.

## Como a impressão 3D pelas costas funciona

1. **Projeção em perspectiva 3D (`CAM_D = 430`, inclinação `pitch = 26°`)**
   - O personagem corre no eixo `+Z` (para dentro/cima da tela) com a câmera acompanhando atrás e levemente acima.
   - Membros chicoteados para trás (`-Z`, perto da câmera) ficam **maiores, mais espessos e mais brilhantes**; membros projetados à frente (`+Z`, mais longe) ficam **menores e suavizados**, com ordenação Z real segmento a segmento (coxa, canela, braço, antebraço, tronco e cabeça).
   - A inclinação agressiva para frente (`47°`) faz os ombros e o alto das costas aparecerem levemente à frente da borda inferior da cabeça nos picos de absorção — entregando leitura imediata de "vista das costas" mesmo num stickman minimalista.
2. **Sprint selvagem de corredor no limite**
   - **Passadas abertas salteando**: largura pélvica (`±14 px`), transferência lateral de peso sobre a perna de apoio (`±8,5 px`), leve inclinação pélvica (`±9,5°`) e abertura lateral dos joelhos/pés no balanço (`swingFlare`), com **20% de voo pleno** por passada (os 2 pés suspensos acima da sombra dinâmica nos desenhos **5 / f24** e **10 / f54**).
   - **Braços bem visíveis acompanhando o cansaço**: largura de ombros (`±21 px`), torção do tronco (`shYaw = ±22°`), balanço vertical dos ombros (`shRoll = ±13,5°`) e abertura lateral dos cotovelos (`14–21,5 px`) para fora em cada bombeada.
   - **Cabeça balançando de um lado a outro**: oscilação lateral ampla (`±12,5 px`) e inclinação (`±18°`) com leve atraso de inércia (`Δu = 0,06`) em relação aos ombros, somada ao mergulho vertical na absorção da pisada.
3. **Chão sincronizado sem escorregamento**
   - Faixas e travessas de referência rolam para baixo na velocidade exata do sprint (`V = (xF + xB) / s`), acompanhadas por pequenas nuvens de poeira que saem de cada pisada e correm para trás.

## Os 10 Desenhos-Chave (60 frames)

| # | Frame | `u` | Fase | Leitura pelas costas |
|---:|---:|---:|---|---|
| 1 | 0 | `0.00` | Pisada D | Pé direito apoia à frente; perna esquerda alta e brilhante perto da câmera |
| 2 | 6 | `0.10` | Absorção | Quadril desce; ombros sobem atrás da cabeça baixa; cabeça começa a virar |
| 3 | 12 | `0.20` | Impulso | Compressão máxima com cabeça baixa inclinada; braços cruzando no esforço |
| 4 | 18 | `0.30` | Decolagem | Perna direita totalmente esticada empurrando o chão para trás |
| **5** | **24** | **`0.40`** | **Voo pleno** | **Os 2 pés fora do chão acima da sombra; cotovelo esquerdo alto e cabeça jogada à direita** |
| 6 | 30 | `0.50` | Pisada E | Simétrico ao frame 0 (pé esquerdo apoia; perna direita alta perto da câmera) |
| 7 | 36 | `0.60` | Absorção | Absorção esquerda + troca de lado da cabeça |
| 8 | 42 | `0.70` | Impulso | Compressão máxima na passada esquerda |
| 9 | 48 | `0.80` | Decolagem | Perna esquerda totalmente esticada empurrando o chão para trás |
| **10** | **54** | **`0.90`** | **Voo pleno** | **Os 2 pés no ar; cotovelo direito alto e cabeça jogada à esquerda** |
