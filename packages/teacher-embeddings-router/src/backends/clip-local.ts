/**
 * @module @uni-686f6c61/teacher-embeddings-router/backends/clip-local
 *
 * Backend CLIP local con `@huggingface/transformers@4.2.0` (ADR-012
 * v1.2, fase 10 bloque A5). Produce embeddings 512-dim en un espacio
 * compartido texto/imagen, útil para búsqueda cruzada y matching
 * texto↔imagen sin red.
 *
 * Modelo: `Xenova/clip-vit-base-patch32` (whitelist ADR-012 v1.2).
 * Verificado online el 2026-05-12:
 *   - HuggingFace: 116527 descargas en el modelo del mantenedor
 *     oficial Xenova.
 *   - API confirmada en `types/models/clip/modeling_clip.d.ts`:
 *     `CLIPTextModelWithProjection` y `CLIPVisionModelWithProjection`
 *     emiten Tensor `dims: [N, 512]` proyectado al espacio compartido.
 *
 * **Limitación conocida (NO deuda)**: CLIP estándar entrenado en
 * inglés. Para corpus en español la calidad es aceptable (los
 * embeddings de imagen no dependen del idioma; los de texto pierden
 * un poco). El sistema ofrece Voyage multimodal como alternativa
 * SaaS con español de alta calidad. Decisión documentada en ADR-012
 * v1.2.
 *
 * **Sin tráfico de red en runtime más allá del primer arranque**:
 * Transformers.js cachea ONNX en `~/.cache/huggingface/...` (o el
 * directorio configurado por `env.cacheDir`). La descarga ocurre
 * sólo en el primer uso (lazy).
 *
 * @see packages/teacher-embeddings-router/src/backends/transformers-local.ts
 */

import { CODIGOS_ERROR, ErrorTipado } from '@uni-686f6c61/core';
import { MODELOS_TRANSFORMERS_LOCAL_PERMITIDOS } from './whitelist.js';

/** Modelo CLIP canónico soportado. Cualquier otro id se rechaza. */
const MODELO_DEFECTO = 'Xenova/clip-vit-base-patch32';
const MODELOS_CLIP_PERMITIDOS: ReadonlySet<string> = new Set([MODELO_DEFECTO]);

/** Forma mínima del Tensor que devuelve Transformers.js. */
export interface TensorClip {
  readonly data: Float32Array;
  readonly dims: ReadonlyArray<number>;
}

/** Ejecutor de texto: recibe lista de textos y emite tensor [N, 512]. */
export type TextoClipEjecutor = (textos: ReadonlyArray<string>) => Promise<TensorClip>;

/** Ejecutor de imagen: recibe bytes y emite tensor [1, 512]. */
export type VisionClipEjecutor = (blob: Uint8Array) => Promise<TensorClip>;

/** Factory inyectable para tests: carga el modelo de texto. */
export type FactoryTextoClip = (modelo: string) => Promise<TextoClipEjecutor>;

/** Factory inyectable para tests: carga el modelo de imagen. */
export type FactoryVisionClip = (modelo: string) => Promise<VisionClipEjecutor>;

export interface OpcionesClipLocal {
  /** Modelo a usar (defecto `Xenova/clip-vit-base-patch32`). */
  readonly modelo?: string;
  /** Factory de texto inyectable (tests). */
  readonly textoFactory?: FactoryTextoClip;
  /** Factory de imagen inyectable (tests). */
  readonly visionFactory?: FactoryVisionClip;
}

export interface BackendClipLocal {
  readonly id: 'clip-vit-base-patch32';
  readonly modelo: string;
  /**
   * Genera el embedding 512-dim de un texto. Cache implícita: el
   * modelo se carga al primer uso y queda en memoria del proceso.
   *
   * @throws `EMB_INPUT_INVALIDO` si `texto` está vacío.
   * @throws `EMB_PROVEEDOR_FALLO` si Transformers.js falla.
   */
  embedirTexto(texto: string): Promise<ReadonlyArray<number>>;
  /**
   * Genera el embedding 512-dim de una imagen.
   *
   * @throws `EMB_INPUT_INVALIDO` si `blob` está vacío.
   * @throws `EMB_PROVEEDOR_FALLO` si Transformers.js falla.
   */
  embedirImagen(blob: Uint8Array): Promise<ReadonlyArray<number>>;
}

// ---------- Whitelist (ADR-012 v1.2) ------------------------------------

function verificarWhitelist(modelo: string): void {
  // Doble validación: debe estar en la whitelist global de
  // transformers-local Y también en la sublista CLIP. Esto evita que
  // alguien pase un modelo de embeddings de texto (bge-m3) al backend
  // CLIP por error de tipeo.
  if (!MODELOS_TRANSFORMERS_LOCAL_PERMITIDOS.has(modelo)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.EMB_MODELO_NO_PERMITIDO,
      mensaje:
        `El modelo "${modelo}" no está en la whitelist global de Transformers.js. ` +
        `Permitidos: ${[...MODELOS_TRANSFORMERS_LOCAL_PERMITIDOS].join(', ')}.`,
      metadatos: { modelo, capa: 'whitelist-global' },
    });
  }
  if (!MODELOS_CLIP_PERMITIDOS.has(modelo)) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.EMB_MODELO_NO_PERMITIDO,
      mensaje:
        `El modelo "${modelo}" no es un modelo CLIP soportado. ` +
        `Permitidos: ${[...MODELOS_CLIP_PERMITIDOS].join(', ')}.`,
      metadatos: { modelo, capa: 'whitelist-clip' },
    });
  }
}

// ---------- Carga real (sólo cuando NO se inyecta factory) -------------

interface TransformersModule {
  AutoTokenizer: {
    from_pretrained(modelo: string): Promise<AutoTokenizerInst>;
  };
  AutoProcessor: {
    from_pretrained(modelo: string): Promise<AutoProcessorInst>;
  };
  CLIPTextModelWithProjection: {
    from_pretrained(modelo: string): Promise<TextModelInst>;
  };
  CLIPVisionModelWithProjection: {
    from_pretrained(modelo: string): Promise<VisionModelInst>;
  };
  RawImage: {
    read(buf: Uint8Array | string): Promise<RawImageInst>;
  };
}

type AutoTokenizerInst = (
  textos: ReadonlyArray<string>,
  opciones?: { padding?: boolean; truncation?: boolean },
) => Record<string, unknown>;

type AutoProcessorInst = (image: RawImageInst) => Promise<Record<string, unknown>>;

type TextModelInst = (inputs: Record<string, unknown>) => Promise<{ text_embeds: TensorClip }>;

type VisionModelInst = (inputs: Record<string, unknown>) => Promise<{ image_embeds: TensorClip }>;

interface RawImageInst {
  readonly width: number;
  readonly height: number;
}

async function cargarTransformers(): Promise<TransformersModule> {
  // Import dinámico: evita coste al construir el backend si nunca se
  // llama a embedirTexto/embedirImagen.
  try {
    return (await import('@huggingface/transformers')) as unknown as TransformersModule;
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
      mensaje:
        'El backend local CLIP requiere el extra opcional `@huggingface/transformers`. ' +
        'Instálalo junto a teacher o usa un backend multimodal remoto.',
      metadatos: {
        proveedor: 'clip-local',
        paqueteOpcional: '@huggingface/transformers',
      },
      causa,
    });
  }
}

async function factoryTextoOficial(modelo: string): Promise<TextoClipEjecutor> {
  const mod = await cargarTransformers();
  const [tokenizer, textModel] = await Promise.all([
    mod.AutoTokenizer.from_pretrained(modelo),
    mod.CLIPTextModelWithProjection.from_pretrained(modelo),
  ]);
  return async (textos) => {
    const inputs = tokenizer(textos, { padding: true, truncation: true });
    const { text_embeds } = await textModel(inputs);
    return text_embeds;
  };
}

async function factoryVisionOficial(modelo: string): Promise<VisionClipEjecutor> {
  const mod = await cargarTransformers();
  const [processor, visionModel] = await Promise.all([
    mod.AutoProcessor.from_pretrained(modelo),
    mod.CLIPVisionModelWithProjection.from_pretrained(modelo),
  ]);
  return async (blob) => {
    const image = await mod.RawImage.read(blob);
    const inputs = await processor(image);
    const { image_embeds } = await visionModel(inputs);
    return image_embeds;
  };
}

// ---------- API pública ------------------------------------------------

export function crearBackendClipLocal(opciones: OpcionesClipLocal = {}): BackendClipLocal {
  const modelo = opciones.modelo ?? MODELO_DEFECTO;
  verificarWhitelist(modelo);

  const textoFactory = opciones.textoFactory ?? factoryTextoOficial;
  const visionFactory = opciones.visionFactory ?? factoryVisionOficial;

  // Lazy caches: el ejecutor se construye al primer uso y se reutiliza.
  let textoPromesa: Promise<TextoClipEjecutor> | undefined;
  let visionPromesa: Promise<VisionClipEjecutor> | undefined;

  function obtenerTexto(): Promise<TextoClipEjecutor> {
    if (textoPromesa === undefined) {
      textoPromesa = textoFactory(modelo);
    }
    return textoPromesa;
  }
  function obtenerVision(): Promise<VisionClipEjecutor> {
    if (visionPromesa === undefined) {
      visionPromesa = visionFactory(modelo);
    }
    return visionPromesa;
  }

  return {
    id: 'clip-vit-base-patch32',
    modelo,
    async embedirTexto(texto) {
      if (typeof texto !== 'string' || texto.length === 0) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.EMB_INPUT_INVALIDO,
          mensaje: 'embedirTexto exige una cadena no vacía.',
          metadatos: { proveedor: 'clip-vit-base-patch32', motivo: 'texto-vacio' },
        });
      }
      let tensor: TensorClip;
      try {
        const ejecutor = await obtenerTexto();
        tensor = await ejecutor([texto]);
      } catch (causa: unknown) {
        const tipo = causa instanceof Error ? causa.constructor.name : typeof causa;
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
          mensaje: 'CLIP local falló al codificar texto.',
          metadatos: { proveedor: 'clip-vit-base-patch32', causaTipo: tipo },
        });
      }
      return extraerVectorPrimero(tensor);
    },
    async embedirImagen(blob) {
      if (!(blob instanceof Uint8Array) || blob.length === 0) {
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.EMB_INPUT_INVALIDO,
          mensaje: 'embedirImagen exige un Uint8Array no vacío.',
          metadatos: { proveedor: 'clip-vit-base-patch32', motivo: 'blob-vacio' },
        });
      }
      let tensor: TensorClip;
      try {
        const ejecutor = await obtenerVision();
        tensor = await ejecutor(blob);
      } catch (causa: unknown) {
        const tipo = causa instanceof Error ? causa.constructor.name : typeof causa;
        throw new ErrorTipado({
          codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
          mensaje: 'CLIP local falló al codificar imagen.',
          metadatos: { proveedor: 'clip-vit-base-patch32', causaTipo: tipo },
        });
      }
      return extraerVectorPrimero(tensor);
    },
  };
}

// ---------- Helpers ----------------------------------------------------

function extraerVectorPrimero(tensor: TensorClip): ReadonlyArray<number> {
  const dims = tensor.dims;
  if (dims.length < 2) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
      mensaje: `CLIP devolvió Tensor con dims=${JSON.stringify(dims)}; esperaba [N, D].`,
      metadatos: { proveedor: 'clip-vit-base-patch32' },
    });
  }
  const dim = dims[dims.length - 1] ?? 0;
  if (dim <= 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.EMB_PROVEEDOR_FALLO,
      mensaje: 'CLIP devolvió Tensor con última dimensión cero.',
      metadatos: { proveedor: 'clip-vit-base-patch32' },
    });
  }
  const out = new Array<number>(dim);
  for (let i = 0; i < dim; i++) {
    out[i] = tensor.data[i] ?? 0;
  }
  return out;
}

/**
 * Similitud coseno entre dos vectores. Rechaza dimensiones distintas
 * y vectores con norma cero. Devuelve un número en [-1, 1].
 */
export function similitudCoseno(a: ReadonlyArray<number>, b: ReadonlyArray<number>): number {
  if (a.length !== b.length) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.EMB_INPUT_INVALIDO,
      mensaje: `Vectores de dimensión distinta: ${String(a.length)} vs ${String(b.length)}.`,
      metadatos: { motivo: 'dims-no-coinciden' },
    });
  }
  let dot = 0;
  let normaA = 0;
  let normaB = 0;
  for (let i = 0; i < a.length; i++) {
    const ai = a[i] ?? 0;
    const bi = b[i] ?? 0;
    dot += ai * bi;
    normaA += ai * ai;
    normaB += bi * bi;
  }
  if (normaA === 0 || normaB === 0) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.EMB_INPUT_INVALIDO,
      mensaje: 'similitudCoseno no admite vectores de norma cero.',
      metadatos: { motivo: 'norma-cero' },
    });
  }
  return dot / (Math.sqrt(normaA) * Math.sqrt(normaB));
}
