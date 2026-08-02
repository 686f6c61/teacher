/**
 * @module @uni-686f6c61/core/types/config
 *
 * Tipo `ProfesorConfig` inferido del schema Zod del fichero
 * `course.config.yml`. Vive aparte para que cualquier paquete pueda
 * importar el tipo sin arrastrar la dependencia de Zod.
 *
 */

import type { z } from 'zod';
import type { ProfesorConfigSchema } from '../config/schema.js';

export type ProfesorConfig = z.infer<typeof ProfesorConfigSchema>;
