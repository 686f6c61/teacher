/**
 * @module @uni-686f6c61/teacher-embeddings-router/backends/base
 *
 * Interfaz canónica `BackendEmbeddings` y tipos compartidos.
 * Cada backend (Voyage, Snowflake/Ollama Cloud, bge-m3 vía Ollama,
 * Transformers.js local) implementa la misma forma.
 *
 */

export type FamiliaContenido = 'text' | 'code';

export type BackendEmbeddingsId =
  | 'voyage-4-large'
  | 'voyage-code-3'
  | 'snowflake-arctic-embed2'
  | 'paraphrase-multilingual-MiniLM-L12-v2'
  | 'bge-m3';

export interface ArgsEmbeddear {
  readonly textos: ReadonlyArray<string>;
  readonly familia: FamiliaContenido;
  readonly dim?: 256 | 512 | 1024 | 2048;
}

export interface RespuestaEmbeddings {
  readonly vectores: ReadonlyArray<ReadonlyArray<number>>;
  readonly modelo: string;
  readonly dim: number;
  /** ISO8601 UTC. */
  readonly generadoEn: string;
  readonly familia: FamiliaContenido;
  readonly proveedor: BackendEmbeddingsId;
}

export interface BackendEmbeddings {
  readonly id: BackendEmbeddingsId;
  readonly familias: ReadonlyArray<FamiliaContenido>;
  embeddear(args: ArgsEmbeddear): Promise<RespuestaEmbeddings>;
}

export interface OpcionesBackend {
  readonly mock?: boolean;
  readonly fetch?: typeof fetch;
  /** Override del valor de `UNI_ALLOW_REMOTE_OLLAMA` (tests). */
  readonly optInRemoto?: string;
  /** Override del nombre de la env var de API key (tests). */
  readonly envVarApiKey?: string;
  /** Override del host base (tests / configuración). */
  readonly host?: string;
}
