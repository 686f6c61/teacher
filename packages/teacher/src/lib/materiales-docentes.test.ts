import type { ChunkParaGeneracion } from '@uni-686f6c61/teacher-kb';
import type { ChatArgs, DriverLLM, RespuestaLLM } from '@uni-686f6c61/teacher-llm-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  consumirTelemetriaMaterial,
  generarGuionDocenteDeterminista,
  generarVocabularioDeterminista,
  generarVocabularioTema,
} from './materiales-docentes.js';

describe('materiales docentes: vocabulario', () => {
  it('genera un glosario ordenado con definiciones reales, referencias y tabla final', () => {
    const chunks: ReadonlyArray<ChunkParaGeneracion> = [
      {
        id: 'c-ia-1',
        texto:
          '1.2. Breve historia de la Inteligencia Artificial La IA es un área de investigación que engloba cualquier expresión de inteligencia por parte de una máquina.',
        pagina: 9,
        fuenteTitulo:
          'Tema 1. Introduccion a la inteligencia artificial y a la ingenieria del conocimiento',
        parrafoInicio: 1,
        parrafoFin: 1,
      },
      {
        id: 'c-ia-2',
        texto:
          'Procesado de lenguaje natural: la tarea de procesar y comprender información expresada en una lengua humana. Los siguientes son ejemplos de aplicaciones exitosas de IA.',
        pagina: 18,
        fuenteTitulo:
          'Tema 1. Introduccion a la inteligencia artificial y a la ingenieria del conocimiento',
        parrafoInicio: 1,
        parrafoFin: 1,
      },
      {
        id: 'c-ia-3',
        texto:
          '1.4. Ingeniería del Conocimiento Aunque el desarrollo de algoritmos de IA es esencial, no menos importante es el modelar los problemas adecuadamente.',
        pagina: 23,
        fuenteTitulo:
          'Tema 1. Introduccion a la inteligencia artificial y a la ingenieria del conocimiento',
        parrafoInicio: 1,
        parrafoFin: 1,
      },
      {
        id: 'c-ia-4',
        texto:
          'Paso 3: estructuración y modelado del conocimiento: Tarea: estructurar la información obtenida en un modelo lógico que simule el proceso de asesoramiento. También se revisan acciones humanas de validación.',
        pagina: 35,
        fuenteTitulo:
          'Tema 1. Introduccion a la inteligencia artificial y a la ingenieria del conocimiento',
        parrafoInicio: 1,
        parrafoFin: 1,
      },
    ];

    const md = generarVocabularioDeterminista({
      tema: 'Tema 1',
      asignaturaId: 'IA-UNIVERSIDAD',
      chunks,
    });

    expect(md).toContain('# Vocabulario clave: Tema 1');
    expect(md).toContain('## Términos esenciales');
    expect(md).toContain('**Inteligencia Artificial**: Área de la informática');
    expect(md).toContain('**Ingeniería del Conocimiento**: Disciplina centrada');
    expect(md).toContain('**Procesado de lenguaje natural**: Área que trata texto');
    expect(md).toContain(
      'PDF/Tema: Tema 1. Introduccion a la inteligencia artificial y a la ingenieria del conocimiento, p. 9, párr. 1',
    );
    expect(md).toContain('## Términos de apoyo sin referencia directa');
    expect(md).toContain('**Acción**: Cambio que el sistema ejecuta');
    expect(md).toContain('Referencia: sin referencia directa en el temario seleccionado.');
    expect(md).toContain('## Tabla resumen');
    expect(md.trim().split('\n').at(-1)).toMatch(/^\| \d+ \|/u);
    expect(md).not.toContain('Definición de trabajo');
    expect(md).not.toContain('concepto del tema que debe explicarse');
    expect(md).not.toContain('Pregunta de comprobación');
    expect(md).not.toContain('Los siguientes son');
    expect(md).not.toContain('chunk');
    expect(md).not.toContain('c-ia-');
  });

  it('no mete apoyos genéricos de agentes en temas de Web Semántica ni arrastra pies de página', () => {
    const chunks: ReadonlyArray<ChunkParaGeneracion> = [
      {
        id: 'c-web-1',
        texto:
          '9.2. Web semántica: comprendiendo el cambio hacia la web 3. La Web Semántica permite publicar datos con significado explícito.',
        pagina: 8,
        fuenteTitulo: 'Tema 9. Representación de conocimiento. Web Semántica',
        parrafoInicio: 1,
        parrafoFin: 1,
      },
      {
        id: 'c-web-2',
        texto:
          'Especificaciones: RDF, RDFS y OWL. RDFS proporciona los elementos básicos para la descripción de ontologías.',
        pagina: 17,
        fuenteTitulo: 'Tema 9. Representación de conocimiento. Web Semántica',
        parrafoInicio: 1,
        parrafoFin: 1,
      },
      {
        id: 'c-web-3',
        texto:
          'OWL Lite: ideado inicialmente para usuarios que necesitaban una jerarquía de conceptos y restricciones simples. OWL DL: diseñado para proporcionar la máxima expresividad posible pero con completitud computacional y decidibilidad. OWL Full: diseñado como una conjunción de OWL DL y Lite, trataba de preservar ▸ ▸ ▸ Ideas clave Inteligencia artificial e ingeniería del conocimiento Tema 9.',
        pagina: 25,
        fuenteTitulo: 'Tema 9. Representación de conocimiento. Web Semántica',
        parrafoInicio: 1,
        parrafoFin: 1,
      },
    ];

    const md = generarVocabularioDeterminista({
      tema: 'Tema 9',
      asignaturaId: 'IA-UNIVERSIDAD',
      chunks,
    });

    expect(md).toContain('**Web Semántica**: Extensión de la web');
    expect(md).toContain('**RDFS**: Vocabulario que amplía RDF');
    expect(md).toContain('**OWL Full**: Variante de OWL');
    expect(md).not.toContain('## Términos de apoyo sin referencia directa');
    expect(md).not.toContain('**Agente inteligente**');
    expect(md).not.toContain('Ideas clave');
    expect(md).not.toContain('c-web-');
  });

  it('rechaza vocabularios LLM con referencias vagas o técnicas antes de aceptarlos', async () => {
    const chunks: ReadonlyArray<ChunkParaGeneracion> = [
      {
        id: 'c-ia-1',
        texto:
          '1.2. Breve historia de la Inteligencia Artificial La IA es un área de investigación que engloba cualquier expresión de inteligencia por parte de una máquina.',
        pagina: 9,
        fuenteTitulo:
          'Tema 1. Introduccion a la inteligencia artificial y a la ingenieria del conocimiento',
        parrafoInicio: 1,
        parrafoFin: 1,
      },
    ];
    const driver: DriverLLM = {
      proveedor: 'anthropic',
      async chat(args: ChatArgs): Promise<RespuestaLLM> {
        return {
          texto: [
            '# Vocabulario clave: Tema 1',
            '',
            '## Términos esenciales',
            '1. **Inteligencia Artificial**: Área de investigación sobre máquinas.',
            '   - Referencia: PDF p. 9.',
            '2. **Chunk técnico**: término que nunca debe llegar al docente.',
          ].join('\n'),
          tokensEntrada: 10,
          tokensSalida: 20,
          modeloUsado: args.modelo,
          proveedor: 'anthropic',
        };
      },
    };

    await expect(
      generarVocabularioTema({
        tema: 'Tema 1',
        asignaturaId: 'IA-UNIVERSIDAD',
        chunks,
        driver,
        modelo: 'modelo-test',
      }),
    ).rejects.toThrow(/referencias débiles|PDF\/Tema/u);
  });
});

describe('materiales docentes: contexto y captions de figuras', () => {
  beforeEach(() => {
    vi.stubEnv('TEACHER_SIN_CALIDAD', '1');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  const chunkTexto = (id: string, texto: string, pagina: number): ChunkParaGeneracion => ({
    id,
    texto,
    contentType: 'text',
    pagina,
    fuenteTitulo: 'Tema 1. Marco de ingenieria software',
    parrafoInicio: 1,
    parrafoFin: 1,
  });

  const chunkFigura = (id: string, pagina: number): ChunkParaGeneracion => ({
    id,
    texto:
      `Figura detectada en PDF/Tema: tema1.pdf, p. ${pagina}.\n` +
      'Zona visual: x=124.83, y=370.46, w=344.49, h=358.29.\n' +
      'Descripción visual: Interpretación docente: diagrama de procesos. ' +
      'Clasificación: esquema. Limitaciones: baja resolución.',
    contentType: 'figure_caption',
    pagina,
    fuenteTitulo: 'Tema 1. Marco de ingenieria software',
    parrafoInicio: 2,
    parrafoFin: 2,
  });

  const chunksDocentes: ReadonlyArray<ChunkParaGeneracion> = [
    chunkTexto(
      'c-isw-1',
      '1.2. Introducción a la Ingeniería software. La Ingeniería de software pretende cubrir todos los aspectos de producción y de desarrollo de sistemas software.',
      10,
    ),
    chunkTexto(
      'c-isw-2',
      '1.3. Características del software. Una de las cuestiones fundamentales es conocer la propia naturaleza del software como producto.',
      14,
    ),
    chunkTexto(
      'c-isw-3',
      '1.4. Los procesos principales en Ingeniería del Software definen un marco de trabajo para una serie de áreas claves del desarrollo.',
      18,
    ),
    chunkTexto(
      'c-isw-4',
      '1.5. Marco de referencia estándar: la norma ISO/IEC 12207 busca un enfoque determinista y sistemático en la construcción de sistemas software.',
      28,
    ),
  ];

  it('el guion determinista no usa los captions de figuras como conceptos del tema', () => {
    const chunks = [...chunksDocentes, chunkFigura('c-fig-1', 4), chunkFigura('c-fig-2', 12)];

    const md = generarGuionDocenteDeterminista({
      tema: 'Tema 1',
      asignaturaId: 'isw-101',
      chunks,
    });

    expect(md).not.toContain('Zona visual');
    expect(md).not.toContain('Figura detectada en PDF/Tema');
    expect(md).not.toContain('- Explicar Descripción visual');
    expect(md).not.toContain('- Explicar Interpretación docente');
    expect(md).toContain('Ingeniería');
  });

  it('excluye captions del contexto enviado al modelo cuando hay texto suficiente', async () => {
    const chunks = [...chunksDocentes, chunkFigura('c-fig-1', 4)];
    const promptsRecibidos: string[] = [];
    const driver: DriverLLM = {
      proveedor: 'anthropic',
      async chat(args: ChatArgs): Promise<RespuestaLLM> {
        promptsRecibidos.push(args.mensajes.map((m) => m.contenido).join('\n'));
        return {
          texto: [
            '## Términos esenciales',
            '1. **Ingeniería de software**: Disciplina sistemática de desarrollo.',
            '   - Referencia: PDF/Tema: Tema 1. Marco de ingenieria software, p. 10, párr. 1',
          ].join('\n'),
          tokensEntrada: 10,
          tokensSalida: 20,
          modeloUsado: args.modelo,
          proveedor: 'anthropic',
        };
      },
    };

    await generarVocabularioTema({
      tema: 'Tema 1',
      asignaturaId: 'isw-101',
      chunks,
      driver,
      modelo: 'modelo-test',
    });

    expect(promptsRecibidos.length).toBeGreaterThan(0);
    for (const prompt of promptsRecibidos) {
      expect(prompt).not.toContain('Zona visual');
    }
  });

  it('reintenta con instrucción correctiva cuando la primera respuesta tiene citas débiles', async () => {
    let llamadas = 0;
    const driver: DriverLLM = {
      proveedor: 'anthropic',
      async chat(args: ChatArgs): Promise<RespuestaLLM> {
        llamadas++;
        const debil = llamadas === 1;
        return {
          texto: debil
            ? '## Términos esenciales\n1. **Ingeniería**: Disciplina.\n   - Referencia: chunk c-isw-1.'
            : [
                '## Términos esenciales',
                '1. **Ingeniería de software**: Disciplina sistemática.',
                '   - Referencia: PDF/Tema: Tema 1. Marco de ingenieria software, p. 10, párr. 1',
              ].join('\n'),
          tokensEntrada: 10,
          tokensSalida: 20,
          modeloUsado: args.modelo,
          proveedor: 'anthropic',
        };
      },
    };

    const md = await generarVocabularioTema({
      tema: 'Tema 1',
      asignaturaId: 'isw-101',
      chunks: chunksDocentes,
      driver,
      modelo: 'modelo-test',
    });

    expect(llamadas).toBe(2);
    expect(md).toContain('Ingeniería de software');
    expect(md).not.toContain('chunk c-isw-1');
  });

  it('si el reintento también falla, el error explica el motivo concreto', async () => {
    const driver: DriverLLM = {
      proveedor: 'anthropic',
      async chat(args: ChatArgs): Promise<RespuestaLLM> {
        return {
          texto:
            '## Términos esenciales\n1. **Ingeniería**: Disciplina.\n   - Referencia: chunk c-1.',
          tokensEntrada: 10,
          tokensSalida: 20,
          modeloUsado: args.modelo,
          proveedor: 'anthropic',
        };
      },
    };

    await expect(
      generarVocabularioTema({
        tema: 'Tema 1',
        asignaturaId: 'isw-101',
        chunks: chunksDocentes,
        driver,
        modelo: 'modelo-test',
      }),
    ).rejects.toThrow(/id técnico|chunk/iu);
  });
});

describe('telemetría de materiales (B5)', () => {
  it('registra tokens y modelo de la última generación y se consume una sola vez', async () => {
    const driver: DriverLLM = {
      proveedor: 'anthropic',
      async chat(args: ChatArgs): Promise<RespuestaLLM> {
        return {
          texto: [
            '## Términos esenciales',
            '1. **Ingeniería de software**: Disciplina sistemática.',
            '   - Referencia: PDF/Tema: Tema 1. Marco de ingenieria software, p. 10, párr. 1',
          ].join('\n'),
          tokensEntrada: 11,
          tokensSalida: 22,
          modeloUsado: args.modelo,
          proveedor: 'anthropic',
        };
      },
    };
    consumirTelemetriaMaterial();
    await generarVocabularioTema({
      tema: 'Tema 1',
      asignaturaId: 'isw-101',
      chunks: [
        {
          id: 'c-isw-1',
          texto:
            '1.2. Introducción a la Ingeniería software. La Ingeniería de software pretende cubrir todos los aspectos de producción.',
          contentType: 'text',
          pagina: 10,
          fuenteTitulo: 'Tema 1. Marco de ingenieria software',
          parrafoInicio: 1,
          parrafoFin: 1,
        },
      ],
      driver,
      modelo: 'modelo-test',
    });

    const t = consumirTelemetriaMaterial();
    expect(t?.tokensEntrada).toBe(11);
    expect(t?.tokensSalida).toBe(22);
    expect(t?.modelo).toBe('modelo-test');
    expect(consumirTelemetriaMaterial()).toBeUndefined();
  });
});

describe('evidencias de artefactos sin captions de figuras (auditoría T7/T8)', () => {
  it('seleccionarChunksParaEvidencias excluye captions cuando hay texto suficiente', async () => {
    const { seleccionarChunksParaEvidencias } = await import('../commands/dominio-materiales.js');
    const texto = (id: string): ChunkParaGeneracion => ({
      id,
      texto: `7.2. Fundamentos de las pruebas software. Contenido docente desarrollado del tema ${id}.`,
      contentType: 'text',
      pagina: 9,
      fuenteTitulo: 'Tema 7. Verificacion y validacion',
      parrafoInicio: 1,
      parrafoFin: 1,
    });
    const figura = (id: string): ChunkParaGeneracion => ({
      id,
      texto:
        'Figura detectada en PDF/Tema: tema7.pdf, p. 30.\nZona visual: x=124.83, y=324.0, w=300, h=200.\nDescripción visual: esquema del modelo en V.',
      contentType: 'figure_caption',
      pagina: 30,
      fuenteTitulo: 'Tema 7. Verificacion y validacion',
      parrafoInicio: 2,
      parrafoFin: 2,
    });
    const seleccion = seleccionarChunksParaEvidencias(
      [texto('a'), figura('f1'), texto('b'), figura('f2'), texto('c'), texto('d')],
      4,
    );
    expect(seleccion.every((c) => !c.texto.includes('Zona visual'))).toBe(true);
    expect(seleccion.length).toBeGreaterThanOrEqual(3);
  });
});

describe('linaje en la telemetría (plan calidad 2026-06)', () => {
  it('linajeDesdeChunks mapea tema, página, párrafo e id de cada chunk', async () => {
    const { linajeDesdeChunks } = await import('./materiales-docentes.js');
    const linaje = linajeDesdeChunks([
      {
        id: 'c-t7-014',
        texto: 'Fundamentos de las pruebas.',
        contentType: 'text',
        pagina: 9,
        fuenteTitulo: 'Tema 7. Verificacion y validacion',
        parrafoInicio: 1,
        parrafoFin: 1,
      },
    ]);
    expect(linaje).toEqual([
      { tema: 'Tema 7. Verificacion y validacion', pagina: 9, parrafo: 1, chunk: 'c-t7-014' },
    ]);
  });

  it('la telemetría del guion incluye el linaje de los chunks usados', async () => {
    const { generarGuionDocenteTema, consumirTelemetriaMaterial } = await import(
      './materiales-docentes.js'
    );
    const chunks = Array.from({ length: 4 }, (_, i) => ({
      id: `c-${String(i)}`,
      texto: `7.${String(i + 1)}. Sección con contenido docente desarrollado del tema, suficiente para contexto. ¿Qué es probar software? Las pruebas son un elemento crítico.`,
      contentType: 'text' as const,
      pagina: i + 1,
      fuenteTitulo: 'Tema 7',
      parrafoInicio: 1,
      parrafoFin: 1,
    }));
    const driver = {
      proveedor: 'openai' as const,
      async chat() {
        return {
          texto: 'Contenido de sección con referencia "PDF/Tema: Tema 7, p. 1, párr. 1".',
          tokensEntrada: 10,
          tokensSalida: 20,
          modeloUsado: 'm',
          proveedor: 'openai' as const,
        };
      },
    };
    await generarGuionDocenteTema({
      tema: 'Tema 7',
      asignaturaId: 'isw-101',
      chunks,
      driver,
      modelo: 'm',
      timeoutMs: 30_000,
    });
    const t = consumirTelemetriaMaterial();
    expect(t).toBeDefined();
    expect(t?.linaje).toBeDefined();
    expect(t?.linaje?.length).toBeGreaterThan(0);
    expect(t?.linaje?.[0]).toHaveProperty('pagina');
    expect(t?.linaje?.[0]).toHaveProperty('chunk');
  });
});
