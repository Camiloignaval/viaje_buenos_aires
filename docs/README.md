# Documentación oficial de Aurora

**Estado:** punto de entrada oficial  
**Versión:** 1.0.0  
**Fecha:** 2026-07-09  

Esta carpeta contiene la fuente oficial de verdad para Aurora Buenos Aires 2026 durante Etapa 2.

Antes de proponer o implementar cualquier cambio, humanos e IAs deben leer esta documentación y actuar conforme a ella.

## Lectura obligatoria

Leé en este orden:

1. [`00_AURORA_CONSTITUTION.md`](./00_AURORA_CONSTITUTION.md) — autoridad máxima: identidad, filosofía y límites de Aurora.
2. [`02_PRINCIPLES.md`](./02_PRINCIPLES.md) — criterios de decisión: emoción, atmósfera, ritmo, coherencia y memoria.
3. [`01_WORKFLOW.md`](./01_WORKFLOW.md) — proceso obligatorio antes de implementar.
4. [`03_AI_GUIDE.md`](./03_AI_GUIDE.md) — reglas específicas para cualquier IA que participe.
5. [`CHANGELOG.md`](./CHANGELOG.md) — historial versionado de estos documentos.

`README_FOR_AI.md` existe como acceso rápido para agentes de IA, pero no reemplaza esta lectura.

## Jerarquía de autoridad

| Nivel | Documento | Autoridad |
|---:|---|---|
| 1 | `00_AURORA_CONSTITUTION.md` | Define qué es Aurora y qué no puede traicionar. |
| 2 | `02_PRINCIPLES.md` | Traduce la Constitución en pilares de decisión. |
| 3 | `01_WORKFLOW.md` | Define cómo trabajar sin romper la experiencia. |
| 4 | `03_AI_GUIDE.md` | Indica cómo debe comportarse una IA dentro del proyecto. |
| 5 | `CHANGELOG.md` | Registra la evolución documental. |

Si hay conflicto, gana siempre el documento de mayor jerarquía.

## Regla máxima

> Aurora no se mide por las funciones que tiene.  
> Aurora se mide por lo que hace sentir.

## Proceso obligatorio

Antes de cualquier cambio:

1. Auditar el estado actual.
2. Explicar qué rompe o qué riesgo introduce.
3. Contrastar con la Constitución.
4. Diseñar la solución que mejor preserve la experiencia.
5. Implementar solo si hace Aurora más memorable.

## Estado real del código (nota de mantenimiento)

Estos documentos se escribieron el 2026-07-09. Después de esa fecha el código ya incorporó piezas que aquí figuran como "fuera de alcance de Etapa 2": login por código de correo, viajes conectados, invitaciones, sincronización con backend (Mongo + Cloudinary) y notificaciones.

La regla sigue vigente para lo **nuevo**: no se agregan funciones de Etapa 3 o posteriores sin pasar por el protocolo. Lo ya construido se mantiene y se corrige; no se considera una violación del workflow.

Si existe duda razonable, se conserva la experiencia actual.

## Etapa 2

Durante Etapa 2, Aurora no se optimiza para tener más funciones.

Se optimiza para que Buenos Aires 2026 quede como la primera historia completa, pulida y memorable de Aurora.

Todo lo que pertenezca a Etapa 3 o posteriores debe ir a Parking Lot.
