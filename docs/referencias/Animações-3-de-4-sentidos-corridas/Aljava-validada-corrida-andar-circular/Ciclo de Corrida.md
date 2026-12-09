# Aljava Circular 360° — Andando & Correndo em Círculos

Reaproveitamento da mecânica circular 360° validada (`4 ciclos × 60 frames = 240 frames`, zero deslizamento de pé na pista circular) agora suportando **Andando 360°** e **Correndo 360°** com a **aljava cônica vazia em 3D real** nas costas e a **alça única correndo pelo pescoço**.

---

## 1. Projeção 3D Real da Aljava Cônica (0° a 360°)

Diferente de um desenho 2D fixo, a aljava cônica é construída no espaço 3D local do tronco e projetada pela mesma câmera (`CAM_D = 430`, `CAM_PITCH = 26°`):

1. **Aro circular 3D (16 vértices)** no topo (`mouthR = 10,5 px`) + **ponta inferior arredondada** (`coneLen = 47 px`) projetados via `proj(...)`.
2. **Silhueta tangente dinâmica**: a cada ângulo `yaw`, os dois pontos extremos do aro projetado conectam-se à ponta cônica arredondada com sombreamento lateral e boca oval escura vazia (`#3b2315`, sem flechas).
3. **Alça única segmentada em 3D**: 4 segmentos saindo da borda frontal superior da aljava → contornando o pescoço pela frente → descendo pelo peito → retornando à ponta inferior, ordenados por profundidade junto com tronco, cabeça, braços e pernas:
   - **`W · 0°` (Costas)**: cone inteiro visível nas costas balançando lateralmente.
   - **`D · 90°` / `A · 270°` (Perfis)**: silhueta fiel à arte do inventário + alça contornando o pescoço.
   - **`S · 180°` (Frente)**: cone oculto atrás do tronco enquanto a alça de couro aparece na frente do pescoço/peito.

---

## 2. Dois Ritmos Circulares & Física na Curva

| Modo | Ciclo Base | Tempo 360° | Balanço Pendular (`qSwingDeg`) | Abertura Centrífuga na Curva |
|---|---|---|---|---|
| **Andando 360°** (`walk`) | `s = 0,40`, `H0 = 84`, `lean = 22°`, `bank = 5,5°` | `2,40 s` (`240 f`) | `±7,8°` + atraso `0,11` ciclo | `-3,8° · turnDir` |
| **Correndo 360°** (`run`) | `s = 0,30`, `H0 = 78,5`, `lean = 47°`, `bank = 11°` | `1,92 s` (`240 f`) | `-9,5° ± 17,5°` + atraso `0,13` ciclo | `-8,0° · turnDir` |

---

## 3. Arquivos

- **Hub Interativo**: `Aljava-corrida-andar-circular/Ciclo de Corrida.html`
- **Remotion**: `Remotion/my-video/src/QuiverCircular.tsx` (`AljavaCircularAndando` e `AljavaCircularCorrendo` em `Root.tsx`)
