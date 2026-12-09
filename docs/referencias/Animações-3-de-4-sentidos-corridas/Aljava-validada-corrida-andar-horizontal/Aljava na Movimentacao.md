# Aljava Cônica Vazia — Andando & Correndo

Animação dos dois ciclos validados do personagem (**Caminhada** e **Corrida**) equipados com a **aljava cônica vazia** nas costas seguindo o design do inventário: corpo em formato de cone de couro marrom com boca oval aberta (sem flechas) e **alça única passando pela frente do pescoço** até a ponta inferior do cone.

---

## 1. Design Fiel ao Inventário

- **Corpo cônico**: borda frontal acompanhando as costas e borda traseira afunilando até a ponta arredondada (`mouthW = 21 px`, `coneLen = 47 px`), em couro `#7f543c` com sombra `#613d29` e contorno `#2a1a11`.
- **Boca oval vazia**: abertura elíptica no topo preenchida em `#3b2315` escuro, deixando claro que a aljava está **sem flechas**.
- **Alça única pelo pescoço**: nasce logo abaixo da borda superior frontal, contorna a frente do pescoço/peito superior e retorna à parte inferior do cone.

---

## 2. Física Secundária (Balanço Sincronizado com o Ritmo)

A aljava usa **atraso de fase** atrás do impacto de cada passada (`lag`), simulando inércia real de um cone pendurado por uma única alça:

| Modo | Ciclo Base | Atraso (`lag`) | Balanço Pendular (`qSwingDeg`) | Afastamento das Costas (`qGap`) |
|---|---|---|---|---|
| **Andando** | `Caminhada-validada-horizontal` (`0,60 s`, `lean ≈ 22°`) | `0,11` ciclo | `±7,8°` (2×/ciclo) + `±3,0°` (1×/ciclo) | `7,0 – 8,8 px` |
| **Correndo** | `Corrida-Validada-horizontal` (`0,48 s`, `lean ≈ 47°`) | `0,13` ciclo | `-9,5° ± 17,5°` (quique no voo e impacto!) + `±4,5°` | `8,8 – 13,6 px` |

---

## 3. Arquivos

- **Hub Interativo**: `Aljava-Movimentacao/Aljava na Movimentacao.html` (modos **Andando**, **Correndo** e **Lado a Lado**).
- **Remotion**: `Remotion/my-video/src/QuiverMovement.tsx` (`AljavaAndando` e `AljavaCorrendo` em `Root.tsx`).
