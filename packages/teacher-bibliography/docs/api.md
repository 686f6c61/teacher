# API de teacher-bibliography

Paquete `@uni-686f6c61/teacher-bibliography`. Verifica referencias bibliograficas
contra Crossref, OpenAlex, arXiv y Open Library. Genera bibliografias en formato
APA 7.a edicion. Persiste verificaciones en el store de `teacher-kb`.

Todas las peticiones salientes pasan por `safeFetch` (HU-34, ADR-020 v2).
Cero `fetch` directo en el paquete.

---

## verificarReferencia

```typescript
async function verificarReferencia(
  entrada: EntradaReferencia,
  opciones: OpcionesVerificarReferencia,
): Promise<ResultadoVerificacion>
```

Verifica una referencia contra el proveedor apropiado segun el identificador
disponible. Flujo: validacion del identificador, consulta cache, si miss consulta
red, formatea APA, guarda en cache, persiste verificacion en `verifications`.

### EntradaReferencia

| Campo | Tipo | Descripcion |
|---|---|---|
| `doi` | `string?` | DOI con prefijo `10.`. Despacha a Crossref. |
| `isbn` | `string?` | ISBN-10 o ISBN-13. Despacha a Open Library. |
| `arxivId` | `string?` | ID de arXiv (ej. `2103.00020` o `cs/0101001`). Despacha a arXiv. |
| `titulo` | `string?` | Titulo del articulo. Requiere `autores`. Despacha a OpenAlex. |
| `autores` | `ReadonlyArray<string>?` | Lista de autores. Requiere `titulo`. |

Al menos uno de los identificadores debe estar presente. La prioridad de
despacho es: `doi` > `arxivId` > `isbn` > `titulo+autores`. Si ninguno
esta presente, lanza `KB_BIB_PROVIDER_UNAVAILABLE`.

### OpcionesVerificarReferencia

| Campo | Tipo | Descripcion |
|---|---|---|
| `store` | `Store` | Store de `teacher-kb` abierto. Obligatorio. |
| `fetch` | `typeof fetch?` | Inyeccion de fetch para tests. Defecto: `safeFetch`. |
| `lookup` | `LookupSeguro?` | Inyeccion de DNS lookup para tests. |
| `ahora` | `() => Date?` | Reloj inyectable para tests. Defecto: `new Date()`. |
| `ttlMs` | `number?` | TTL de cache en ms. Defecto: 30 dias (2 592 000 000 ms). |
| `permitirCacheVencida` | `boolean?` | Activa stale-while-error. Defecto: `false`. |
| `contactEmail` | `string?` | Email para polite pool de Crossref. No se persiste en BD. |
| `temaId` | `string?` | ID del tema. Si presente, persiste verificacion en `verifications`. |

### ResultadoVerificacion

```typescript
interface ResultadoVerificacion {
  readonly encontrada: boolean;
  readonly fuente: FuenteProveedor;       // 'crossref' | 'openalex' | 'arxiv' | 'openlibrary' | 'cache'
  readonly metadata?: MetadataReferencia; // presente si encontrada=true
  readonly citaApa?: string;              // presente si encontrada=true
  readonly motivo?: string;               // presente si encontrada=false
  readonly stale?: true;                  // presente si se sirvio dato vencido
}
```

### Ejemplo

```typescript
import { verificarReferencia } from '@uni-686f6c61/teacher-bibliography';
import { abrirStore } from '@uni-686f6c61/teacher-kb';

const store = abrirStore({ ruta: '/datos/store.sqlite', dimEmbeddings: 384 });

const resultado = await verificarReferencia(
  { doi: '10.1007/s10734-023-00987-6' },
  {
    store,
    temaId: 'tema-algebra-lineal-01',
    contactEmail: 'profesor@universidad.es',
  },
);

if (resultado.encontrada) {
  console.log(resultado.citaApa);
  // "Perez, A., & Lopez, M. (2023). Titulo. Revista, 12, 45-67. https://doi.org/10.1007/..."
}
```

---

## generarBibliografia

```typescript
async function generarBibliografia(
  temaId: string,
  store: Store,
): Promise<ReadonlyArray<string>>
```

Lista las citas APA de todas las verificaciones `ok` de un tema, ordenadas
alfabeticamente por el primer apellido normalizado (sin diacriticos, sin
distincion de mayusculas). Deduplica por `lookupKey` para evitar repeticiones
si la misma referencia se verifico varias veces.

Solo incluye verificaciones con `bibliography_externa=true` en `evidence_json`
(es decir, las creadas por `verificarReferencia`, no por `verificarArtefacto`
ni `cita_interna` de `teacher-kb`).

### Ejemplo

```typescript
import { generarBibliografia } from '@uni-686f6c61/teacher-bibliography';

const citas = await generarBibliografia('tema-algebra-lineal-01', store);
for (const cita of citas) {
  console.log(cita);
}
// "Garcia, R., & Torres, S. (2021). ..."
// "Lopez, M. (2023). ..."
// "Perez, A. (2022). ..."
```

---

## generarReporteVerificacion

```typescript
async function generarReporteVerificacion(
  temaId: string,
  store: Store,
): Promise<ReporteVerificacion>
```

Devuelve un reporte agrupado por estado (`ok`, `fallo`, `needsReview`) de todas
las verificaciones de un tema. Incluye tanto citas externas (bibliograficas) como
internas (artefactos de `teacher-kb`).

### ReporteVerificacion

```typescript
interface ReporteVerificacion {
  readonly temaId: string;
  readonly ok: ReadonlyArray<EntradaReporte>;
  readonly fallo: ReadonlyArray<EntradaReporte>;
  readonly needsReview: ReadonlyArray<EntradaReporte>;
}

interface EntradaReporte {
  readonly kind: 'cita_interna' | 'cita_externa';
  readonly targetId: string;
  readonly status: 'ok' | 'fallo' | 'needs_review';
  readonly fuente?: FuenteProveedor;
  readonly motivo?: string;
}
```

### Ejemplo

```typescript
import { generarReporteVerificacion } from '@uni-686f6c61/teacher-bibliography';

const reporte = await generarReporteVerificacion('tema-algebra-01', store);
console.log(`OK: ${reporte.ok.length}, fallos: ${reporte.fallo.length}`);
for (const e of reporte.fallo) {
  console.warn(`Fallo en ${e.targetId} via ${e.fuente}: ${e.motivo}`);
}
```

---

## formatearApa

```typescript
function formatearApa(metadata: MetadataReferencia): string
```

Funcion pura. Formatea un objeto `MetadataReferencia` en una cadena de texto
segun APA 7.a edicion. No hace I/O. No lanza excepciones en condiciones normales.

Tipos soportados:

| `tipo` | Formato APA generado |
|---|---|
| `article` | `Apellido, I. (año). Titulo. Revista, vol(num), paginas. URL` |
| `book` | `Apellido, I. (año). Titulo. Editorial. URL` |
| `chapter` | `Apellido, I. (año). Titulo. En Ed, I. (Ed.), Libro (pp. pags). Editorial. URL` |
| `conference` | `Apellido, I. (año). Titulo. Proceedings, vol(num), paginas. URL` |
| `web` | `Apellido, I. (año). Titulo. Recuperado el fecha de URL` |

Regla de autores APA 7:
- 1 autor: `Apellido, I.`
- 2-20 autores: separados por `, ` con `& ` antes del ultimo.
- 21 o mas: 19 primeros `, ... , Ultimo`.

Lanza `KB_BIB_APA_FORMAT_FAILED` si `tipo` no esta en el catalogo cerrado.

### Ejemplo

```typescript
import { formatearApa } from '@uni-686f6c61/teacher-bibliography';

const cita = formatearApa({
  tipo: 'article',
  titulo: 'Generative AI in Education',
  autores: [{ apellido: 'Perez', iniciales: 'A.' }],
  anio: 2024,
  revista: 'Educational Research',
  volumen: '12',
  paginas: '45-67',
  doi: '10.1234/example',
});
// "Perez, A. (2024). Generative AI in Education. Educational Research, 12, 45-67. https://doi.org/10.1234/example"
```

---

## Codigos de error KB_BIB_*

| Codigo | Causa | Accion recomendada |
|---|---|---|
| `KB_BIB_DOI_INVALIDO` | DOI no tiene prefijo `10.` o contiene caracteres no validos. | Revisar el identificador. |
| `KB_BIB_ISBN_INVALIDO` | ISBN con checksum incorrecto o longitud invalida. | Revisar el ISBN. |
| `KB_BIB_ARXIV_INVALIDO` | ID de arXiv no coincide con el formato moderno ni antiguo. | Revisar el ID. |
| `KB_BIB_PROVIDER_UNAVAILABLE` | El proveedor devolvio error o el cuerpo no es JSON valido. | Reintentar mas tarde. |
| `KB_BIB_RATE_LIMITED` | Crossref devolvio 429. Campo `metadatos.sugerenciaEsperaMs` con la demora sugerida (max 300 s). | Esperar y reintentar. |
| `KB_BIB_APA_FORMAT_FAILED` | El campo `tipo` no esta en el catalogo cerrado. | Usar uno de: `article`, `book`, `chapter`, `conference`, `web`. |
| `KB_BIB_XML_DOCTYPE_REJECTED` | El XML de arXiv contiene `<!DOCTYPE` (defensa XXE). | La respuesta de arXiv es sospechosa; no reintentar sin investigar. |

---

## Dominios permitidos

Las peticiones de red estan limitadas a la allowlist de `DOMINIOS_PROVEEDORES_PERMITIDOS`:

```
api.crossref.org
api.openalex.org
export.arxiv.org
openlibrary.org
```

Cualquier intento de redireccion o respuesta desde otro dominio es bloqueado por
`safeFetch` con `KB_URL_SSRF_BLOQUEADA` (ADR-020 v2, condicion 6 del threat model).

---

## Cache SQLite

La cache persiste en la tabla `bibliography_cache` del store de `teacher-kb`. TTL
por defecto: 30 dias. La cache usa prepared statements y llaves validadas mediante
`validarLookupKey` (defensa SQLi, TM-BIB-03). Los campos textuales (titulo, autores,
revista) se sanean con `stripHtml` al guardar (defensa XSS, TM-BIB-04).

Para limpiar entradas expiradas:

```typescript
import { purgarExpiradas } from '@uni-686f6c61/teacher-bibliography';

const borradas = purgarExpiradas(store);
console.log(`Entradas expiradas eliminadas: ${borradas}`);
```
