# API de teacher-graph

Paquete `@uni-686f6c61/teacher-graph`. Grafo conceptual tipado para material
docente: extraccion automatica intra-tema, reutilizacion de prerequisitos
inter-tema, render Mermaid, deteccion de ciclos O(V+E) y analisis estructural.

Sin red. Sin LLM. Determinista. Persiste en SQLite via `Store` de
`@uni-686f6c61/teacher-kb` (migracion 008).

Codigos de error: prefijo `KB_GRAPH_*` (ADR-034, ADR-021).

---

## Modelo de tipos publicos

```typescript
type AristaKind =
  | 'prerequisito'
  | 'ejemplo_de'
  | 'aplicacion_de'
  | 'relacionado'
  | 'contrasta_con';

interface Concepto {
  readonly id: string;
  readonly label: string;
  readonly definicion: string;
  readonly ejemploCanonico?: string;
  readonly chunkIds: ReadonlyArray<string>;
  readonly topicId: string;
}

interface AristaConcepto {
  readonly source: string;
  readonly target: string;
  readonly kind: AristaKind;
  readonly score: number;  // [0, 1]
}

interface Grafo {
  readonly nodos: ReadonlyArray<Concepto>;
  readonly aristas: ReadonlyArray<AristaConcepto>;
}

interface Ciclo {
  readonly nodos: ReadonlyArray<string>;   // ids en orden ciclico canonico
  readonly aristas: ReadonlyArray<AristaConcepto>;
}
```

Limites duros (TM-GRAPH-03/04):

| Constante | Valor | Descripcion |
|---|---|---|
| `LIMITES.MAX_NODOS` | 1000 | Maximo nodos por grafo |
| `LIMITES.MAX_ARISTAS` | 10000 | Maximo aristas por grafo |
| `LIMITES.MAX_LABEL_CHARS` | 80 | Maximo chars de label tras escape |
| `LIMITES.MAX_DEFINICION_BYTES` | 4096 | Maximo bytes UTF-8 de definicion |
| `LIMITES.MAX_CHUNKIDS` | 256 | Maximo entradas en chunkIds por nodo |
| `LIMITES.MAX_PROFUNDIDAD_DFS` | 256 | Cota de pila DFS en detectarCiclos |
| `LIMITES.REGEX_ID` | `/^[A-Za-z0-9._-]{1,128}$/` | Regex de validacion de ids |

---

## extraerGrafo

```typescript
async function extraerGrafo(temaId: string, store: Store): Promise<Grafo>
```

Construye un `Grafo` con un nodo por concepto detectado en los chunks del tema.
Aplica heuristicas deterministas intra-tema (sin LLM):

| Senial textual | Arista producida |
|---|---|
| "se define como", "es", "consiste en" | nodo con `definicion` poblada |
| "por ejemplo", "ejemplo:" | `kind='ejemplo_de'` |
| "se aplica a", "se usa en", "aplicacion:" | `kind='aplicacion_de'` |
| "a diferencia de", "frente a", "en contraste con" | `kind='contrasta_con'` |
| Overlap TF-IDF intra-chunk >= 0.5 | `kind='relacionado'` |

Reutiliza `prerequisites.ts` (HU-39) para aristas `kind='prerequisito'` entre
temas sin recalcular TF-IDF.

Prioridad cuando dos heuristicas coinciden en el mismo par:
`prerequisito > ejemplo_de > aplicacion_de > contrasta_con > relacionado`.

Si el tema tiene 0 chunks devuelve `{ nodos: [], aristas: [] }` sin error.

**Lanza:**
- `KB_GRAPH_INVALID_ID` si `temaId` no cumple `LIMITES.REGEX_ID`.
- `KB_GRAPH_LIMIT_EXCEEDED` si el grafo resultante supera los limites de nodos o aristas.

---

## renderizarMermaid

```typescript
function renderizarMermaid(grafo: Grafo, opciones?: { scope?: 'tema' | 'curso' }): string
```

Renderiza el grafo a un `string` Mermaid valido. Funcion pura, sin I/O.

- `scope='tema'` (defecto): emite `flowchart TB`. Incluye todos los nodos y todas las aristas tipadas.
- `scope='curso'`: emite `graph LR`. Incluye todos los nodos pero solo aristas con `kind='prerequisito'`.

El orden de nodos y aristas es lexicografico estable (determinista byte a byte).

Los labels de nodo se escapan con entidades HTML antes de emitir: `&` primero,
luego `< > " '`, luego `[ ] ( ) { } | \`` y salto de linea -> `<br/>`. Caracteres
de control (U+0000..U+001F excepto `\n`) se eliminan. El label se trunca a 80
caracteres tras el escape (TM-GRAPH-01).

**Ejemplo de salida (scope='tema'):**

```
flowchart TB
  n1["Grafo"]
  n2["Arbol"]
  n1 -.-|contraste| n2
```

**Lanza:** no lanza. Si el grafo esta vacio devuelve `"flowchart TB\n"`.

---

## detectarCiclos

```typescript
function detectarCiclos(grafo: Grafo): ReadonlyArray<Ciclo>
```

Detecta todos los ciclos del grafo. Implementacion DFS iterativo con pila
explicita y 3-coloreado (white/gray/black). Complejidad O(V+E).

Cada `Ciclo` devuelve `nodos` en rotacion lexicografica minima (punto canonico)
y `aristas` en orden de recorrido.

Los ciclos se deduplicen por huella canonica. Si el grafo es un DAG devuelve `[]`.

**Lanza:**
- `KB_GRAPH_DEPTH_EXCEEDED` si la pila DFS supera `LIMITES.MAX_PROFUNDIDAD_DFS`.

### detectarCiclosFiltro

```typescript
function detectarCiclosFiltro(grafo: Grafo, kindsPermitidos: ReadonlyArray<AristaKind>): ReadonlyArray<Ciclo>
```

Variante de `detectarCiclos` que solo considera aristas con `kind` en `kindsPermitidos`.
Util para validar el subgrafo de prerrequisitos antes de persistir.

---

## guardarGrafo

```typescript
function guardarGrafo(grafo: Grafo, topicId: string, store: Store): void
```

Persiste el grafo completo del tema en las tablas `concept_graph_nodes` +
`concept_graph_edges` (migracion 008). Operacion atomica:

1. Valida invariantes del grafo (`validarGrafo`).
2. Verifica que el tema existe en `topics`.
3. Detecta ciclos en el subgrafo `kind='prerequisito'`. Si hay ciclo **lanza antes del commit**.
4. Borra el grafo anterior del tema.
5. Inserta los nuevos nodos y aristas.

Todo dentro de una transaccion `BEGIN ... COMMIT`. Cualquier excepcion revierte por completo.

Los nodos huerfanos no son bloqueantes: el grafo se persiste y `nodosHuerfanos`
reporta los ids.

**Lanza:**
- `KB_GRAPH_INVALID_ID` si `topicId` o algun id de nodo no cumple regex.
- `KB_GRAPH_LIMIT_EXCEEDED` si se superan los limites de nodos o aristas.
- `KB_GRAPH_CICLO_DETECTADO` si el subgrafo prereq contiene un ciclo. El mensaje incluye los ids de los nodos del ciclo. La transaccion se revierte.
- `KB_GRAPH_TEMA_NO_ENCONTRADO` si `topicId` no existe en la tabla `topics`.
- `KB_GRAPH_KIND_INVALIDO` si algun `kind` no supera el CHECK SQL.
- `KB_GRAPH_SCORE_INVALIDO` si algun `score` no supera el CHECK SQL.

---

## cargarGrafo

```typescript
function cargarGrafo(topicId: string, store: Store): Grafo
```

Carga el grafo completo del tema desde la BD y devuelve un `Grafo` validado.
Si el tema no tiene nodos persistidos devuelve `{ nodos: [], aristas: [] }` sin error.

**Lanza:**
- `KB_GRAPH_INVALID_ID` si `topicId` no cumple `LIMITES.REGEX_ID`.

---

## nodosHuerfanos

```typescript
function nodosHuerfanos(grafo: Grafo): ReadonlyArray<string>
```

Devuelve los ids de nodos sin ninguna arista (entrante ni saliente), en orden
lexicografico estable. Funcion pura.

---

## nodosSobreConectados

```typescript
function nodosSobreConectados(grafo: Grafo, umbral?: number): ReadonlyArray<string>
```

Devuelve los ids de nodos con grado (aristas entrantes + salientes) estrictamente
mayor que `umbral` (defecto 10). Funcion pura. Orden lexicografico estable.

Util para detectar conceptos demasiado amplios que deben partirse.

---

## cadenasPrereqProfundas

```typescript
function cadenasPrereqProfundas(grafo: Grafo, profundidad?: number): ReadonlyArray<ReadonlyArray<string>>
```

Devuelve las cadenas del subgrafo `kind='prerequisito'` cuya longitud (numero
de nodos) supera estrictamente `profundidad` (defecto 5). Cada cadena es un
array de ids en orden de recorrido. Funcion pura.

El umbral es estricto: una cadena de longitud exactamente igual a `profundidad`
NO se reporta.

Si el subgrafo prereq tiene ciclos el recorrido se trunca al detectar back-edge.
En la practica `guardarGrafo` impide ciclos antes de persistir.

**Lanza:**
- `KB_GRAPH_DEPTH_EXCEEDED` si una cadena supera `LIMITES.MAX_PROFUNDIDAD_DFS`.

---

## renderizarSvg (stub)

```typescript
function renderizarSvg(mermaidString: string, opciones?: OpcionesSvg): Promise<Buffer>
```

Stub en 0.1.0. Siempre lanza `KB_GRAPH_RENDER_FAILED` con mensaje
"diferido a mini-iteracion posterior". Reserva la firma publica para la
integracion futura con `mermaid-cli` (ADR-017 v2, ADR-029).

**Lanza siempre:** `KB_GRAPH_RENDER_FAILED`.

---

## Codigos de error KB_GRAPH_*

| Codigo | Severidad | Causa |
|---|---|---|
| `KB_GRAPH_CICLO_DETECTADO` | Error | Ciclo detectado en el subgrafo prereq. El mensaje incluye los ids del ciclo. La transaccion se revierte. |
| `KB_GRAPH_LIMIT_EXCEEDED` | Error | Nodos > 1000 o aristas > 10000 (TM-GRAPH-03). |
| `KB_GRAPH_DEPTH_EXCEEDED` | Error | Pila DFS supera 256 de profundidad (TM-GRAPH-03). |
| `KB_GRAPH_INVALID_ID` | Error | `topic_id` o `node_id` no cumple `LIMITES.REGEX_ID` (TM-GRAPH-02). |
| `KB_GRAPH_KIND_INVALIDO` | Error | `kind` fuera del enumerado de cinco valores (TM-GRAPH-02). |
| `KB_GRAPH_SCORE_INVALIDO` | Error | `score` fuera de `[0, 1]` o no finito (TM-GRAPH-02). |
| `KB_GRAPH_FIELD_TRUNCATED` | Warning | `definicion` o `ejemploCanonico` > 4096 bytes truncados. No aborta. |
| `KB_GRAPH_NODO_HUERFANO` | Warning | Nodo sin aristas en el grafo. No aborta. Usar `nodosHuerfanos` para listar. |
| `KB_GRAPH_RENDER_FAILED` | Error | Render SVG fallido (stub en 0.1.0) o subprocess mermaid-cli fallido (futuro). |
| `KB_GRAPH_TEMA_NO_ENCONTRADO` | Error | `topicId` no existe en la tabla `topics`. |

---

## Ejemplo de uso completo

```typescript
import { abrirStore } from '@uni-686f6c61/teacher-kb';
import {
  extraerGrafo,
  guardarGrafo,
  cargarGrafo,
  renderizarMermaid,
  detectarCiclos,
  nodosHuerfanos,
  nodosSobreConectados,
  cadenasPrereqProfundas,
} from '@uni-686f6c61/teacher-graph';

const store = abrirStore({ ruta: ':memory:', dimEmbeddings: 384 });

// Extraer grafo del tema (heuristicas deterministas, sin LLM)
const grafo = await extraerGrafo('algebra-tema-01', store);

// Analisis estructural
const ciclos = detectarCiclos(grafo);
if (ciclos.length > 0) {
  console.error('Ciclos detectados en prerequisitos:', ciclos.map(c => c.nodos));
}

const huerfanos = nodosHuerfanos(grafo);
const hubs = nodosSobreConectados(grafo, 10);
const profundas = cadenasPrereqProfundas(grafo, 5);

// Render Mermaid para incluir en apuntes
const mermaidTema = renderizarMermaid(grafo, { scope: 'tema' });
console.log(mermaidTema); // "flowchart TB\n  n1["..."]\n  ..."

// Persistir (lanza KB_GRAPH_CICLO_DETECTADO si hay ciclo prereq)
guardarGrafo(grafo, 'algebra-tema-01', store);

// Recargar mas tarde
const grafoCargado = cargarGrafo('algebra-tema-01', store);

store.cerrar();
```

---

## Migracion 008

El paquete depende de la migracion 008 en `teacher-kb`. Se aplica automaticamente
al inicializar el store si se llama a `aplicarMigracion008(store)` o si el store
aplica todas las migraciones en secuencia.

Tablas creadas:

- `concept_graph_nodes`: id, topic_id, label, definicion, ejemplo_canonico, chunks_json.
- `concept_graph_edges`: id, source_node_id, target_node_id, kind (CHECK enumerado), score (CHECK [0,1]).

Cascada: borrar un nodo borra sus aristas asociadas por `ON DELETE CASCADE`.

La migracion es aditiva (no modifica tablas previas) y tiene rollback documentado.
