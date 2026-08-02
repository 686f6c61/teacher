import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ErrorTipado } from '../errors/errores.js';
import { cargarConfig, parsearConfig } from './loader.js';
import { ProfesorConfigSchema } from './schema.js';

function escribirYAMLTemporal(contenido: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'teacher-cli-cfg-'));
  const ruta = join(dir, 'course.config.yml');
  writeFileSync(ruta, contenido, 'utf8');
  return ruta;
}

describe('ProfesorConfigSchema', () => {
  it('acepta un perfil A mínimo', () => {
    const r = ProfesorConfigSchema.safeParse({ perfil: 'A' });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.perfil).toBe('A');
      expect(r.data.idioma).toBe('es-ES');
      expect(r.data.schema_version).toBe('1.0.0');
      expect(r.data.limites.presupuesto_usd_max).toBe(5.0);
    }
  });

  it('rechaza un perfil custom sin modelos con código CFG_CUSTOM_SIN_MODELOS', () => {
    const r = ProfesorConfigSchema.safeParse({ perfil: 'custom' });
    expect(r.success).toBe(false);
    if (!r.success) {
      const issue = r.error.issues.find((i) => i.path.join('.') === 'modelos');
      expect(issue).toBeDefined();
      const params = (issue as { params?: { codigo?: string } } | undefined)?.params;
      expect(params?.codigo).toBe('CFG_CUSTOM_SIN_MODELOS');
    }
  });

  it('acepta un perfil custom con modelos completo', () => {
    const r = ProfesorConfigSchema.safeParse({
      perfil: 'custom',
      modelos: {
        embeddings: 'voyage-4-large',
        reasoning_heavy: 'claude-opus-4-7',
        reasoning_default: 'claude-sonnet-4-6',
        creative_cheap: 'claude-haiku-4-5',
        vision_ocr: 'claude-sonnet-4-6',
      },
    });
    expect(r.success).toBe(true);
  });

  it('acepta ProveedorModelo {provider,model} en lugar de string', () => {
    const r = ProfesorConfigSchema.safeParse({
      perfil: 'custom',
      modelos: {
        embeddings: { provider: 'openai', model: 'text-embedding-3-large' },
        reasoning_heavy: 'claude-opus-4-7',
        reasoning_default: 'claude-sonnet-4-6',
        creative_cheap: 'claude-haiku-4-5',
        vision_ocr: 'claude-sonnet-4-6',
      },
    });
    expect(r.success).toBe(true);
  });

  it('rechaza campos desconocidos en la raíz por .strict()', () => {
    const r = ProfesorConfigSchema.safeParse({ perfil: 'A', desconocido: 1 });
    expect(r.success).toBe(false);
  });

  it('rechaza perfil desconocido', () => {
    const r = ProfesorConfigSchema.safeParse({ perfil: 'Z' });
    expect(r.success).toBe(false);
  });

  it('rechaza embeddings_dim fuera de la lista (256/512/1024/2048)', () => {
    const r = ProfesorConfigSchema.safeParse({ perfil: 'A', embeddings_dim: 384 });
    expect(r.success).toBe(false);
  });

  it('aplica defecto de limites.presupuesto_usd_max = 5.0', () => {
    const r = ProfesorConfigSchema.safeParse({ perfil: 'B' });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.limites.presupuesto_usd_max).toBe(5.0);
    }
  });

  it('rechaza presupuesto cero o negativo', () => {
    expect(
      ProfesorConfigSchema.safeParse({
        perfil: 'A',
        limites: { presupuesto_usd_max: 0 },
      }).success,
    ).toBe(false);
    expect(
      ProfesorConfigSchema.safeParse({
        perfil: 'A',
        limites: { presupuesto_usd_max: -1 },
      }).success,
    ).toBe(false);
  });

  it('acepta presupuesto positivo finito', () => {
    const r = ProfesorConfigSchema.safeParse({
      perfil: 'A',
      limites: { presupuesto_usd_max: 12.5 },
    });
    expect(r.success).toBe(true);
    if (r.success) {
      expect(r.data.limites.presupuesto_usd_max).toBe(12.5);
    }
  });
});

describe('cargarConfig / parsearConfig', () => {
  it('carga un YAML válido desde disco', async () => {
    const ruta = escribirYAMLTemporal('perfil: A\nidioma: es-ES\n');
    const cfg = await cargarConfig(ruta);
    expect(cfg.perfil).toBe('A');
    expect(cfg.idioma).toBe('es-ES');
  });

  it('lanza ErrorTipado(CFG_INVALID) cuando el schema no se cumple', () => {
    expect(() => parsearConfig('perfil: Z\n')).toThrowError(ErrorTipado);
    try {
      parsearConfig('perfil: Z\n');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('CFG_INVALID');
        expect(Array.isArray(e.metadatos['issues'])).toBe(true);
      }
    }
  });

  it('lanza ErrorTipado(CFG_INVALID) cuando el YAML no es parseable', () => {
    expect(() => parsearConfig(': : : : :')).toThrowError(ErrorTipado);
  });

  it('lanza ErrorTipado para perfil custom sin modelos', () => {
    expect(() => parsearConfig('perfil: custom\n')).toThrowError(ErrorTipado);
  });

  it('incluye la ruta en los metadatos si se pasa al parsear', () => {
    try {
      parsearConfig('perfil: Z', '/tmp/x.yml');
    } catch (e: unknown) {
      if (e instanceof ErrorTipado) {
        expect(e.metadatos['ruta']).toBe('/tmp/x.yml');
      }
    }
  });
});

// T-CORE-07: modo non-strict (HU-27)
describe('cargarConfig / parsearConfig — modo strict', () => {
  it('strict por defecto: rechaza un campo extra en la raíz', () => {
    expect(() => parsearConfig('perfil: A\nextra_desconocido: 1\n')).toThrowError(ErrorTipado);
  });

  it('strict: false acepta campos extra a nivel raíz (passthrough)', () => {
    const cfg = parsearConfig('perfil: A\nextra_desconocido: 1\n', undefined, { strict: false });
    expect(cfg.perfil).toBe('A');
  });

  it('strict: true (explícito) sigue rechazando campos extra', () => {
    expect(() =>
      parsearConfig('perfil: A\nextra_desconocido: 1\n', undefined, { strict: true }),
    ).toThrowError(ErrorTipado);
  });

  it('cargarConfig propaga strict desde la API pública', async () => {
    const ruta = escribirYAMLTemporal('perfil: A\nextra_no_declarado: hola\n');
    const cfg = await cargarConfig(ruta, { strict: false });
    expect(cfg.perfil).toBe('A');
  });

  it('cargarConfig por defecto es strict', async () => {
    const ruta = escribirYAMLTemporal('perfil: A\nextra_no_declarado: hola\n');
    await expect(cargarConfig(ruta)).rejects.toBeInstanceOf(ErrorTipado);
  });
});

// SF1-05: cota dura de tamaño de fichero. Un atacante con acceso al
// fichero de configuración no debe poder agotar memoria del proceso
// vía un YAML patológico. El parser YAML 2.x es resistente a billion
// laughs pero un documento de varios GB puede agotar heap antes de
// llegar al parser. Cota: 1 MiB inclusive.
describe('cargarConfig / parsearConfig — tamaño máximo (SF1-05)', () => {
  const TAMANO_MAXIMO_BYTES = 1 * 1024 * 1024; // 1 MiB

  it('acepta un YAML de 1024 bytes', () => {
    // Construimos un YAML válido cuyo tamaño total ronde los 1024 bytes
    // mediante un comentario de relleno. El parser solo evalúa la línea
    // `perfil: A`; el resto es ignorado por YAML.
    const cuerpo = 'perfil: A\n';
    const relleno = `# ${'x'.repeat(1024 - cuerpo.length - 3)}\n`;
    const yaml = cuerpo + relleno;
    expect(Buffer.byteLength(yaml, 'utf8')).toBe(1024);
    const cfg = parsearConfig(yaml);
    expect(cfg.perfil).toBe('A');
  });

  it('acepta un YAML de exactamente 1 MiB (límite inclusive)', () => {
    const cuerpo = 'perfil: A\n';
    const relleno = `# ${'x'.repeat(TAMANO_MAXIMO_BYTES - cuerpo.length - 3)}\n`;
    const yaml = cuerpo + relleno;
    expect(Buffer.byteLength(yaml, 'utf8')).toBe(TAMANO_MAXIMO_BYTES);
    const cfg = parsearConfig(yaml);
    expect(cfg.perfil).toBe('A');
  });

  it('lanza CONFIG_TOO_LARGE cuando el YAML supera 1 MiB en bytes', () => {
    const cuerpo = 'perfil: A\n';
    const relleno = `# ${'x'.repeat(TAMANO_MAXIMO_BYTES - cuerpo.length - 3 + 1)}\n`;
    const yaml = cuerpo + relleno;
    expect(Buffer.byteLength(yaml, 'utf8')).toBe(TAMANO_MAXIMO_BYTES + 1);
    try {
      parsearConfig(yaml);
      throw new Error('esperaba CONFIG_TOO_LARGE');
    } catch (e: unknown) {
      expect(e).toBeInstanceOf(ErrorTipado);
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('CONFIG_TOO_LARGE');
        expect(typeof e.metadatos['tamanoBytes']).toBe('number');
        expect(e.metadatos['limiteBytes']).toBe(TAMANO_MAXIMO_BYTES);
      }
    }
  });

  it('cargarConfig lanza CONFIG_TOO_LARGE antes de leer todo el fichero', async () => {
    // El loader debería usar fs.stat antes de readFile para acotar memoria.
    // Aquí escribimos un fichero algo más grande que el límite y
    // verificamos que la lectura no devuelve un ProfesorConfig.
    const cuerpo = 'perfil: A\n';
    const relleno = `# ${'x'.repeat(TAMANO_MAXIMO_BYTES)}\n`;
    const ruta = escribirYAMLTemporal(cuerpo + relleno);
    await expect(cargarConfig(ruta)).rejects.toBeInstanceOf(ErrorTipado);
    try {
      await cargarConfig(ruta);
    } catch (e: unknown) {
      if (e instanceof ErrorTipado) {
        expect(e.codigo).toBe('CONFIG_TOO_LARGE');
        expect(e.metadatos['ruta']).toBe(ruta);
      }
    }
  });
});
