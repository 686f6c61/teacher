import { describe, expect, it } from 'vitest';
import {
  auditarLaboratorios,
  type DriverLaboratorioLLM,
  exportarAuditoriaLaboratoriosMd,
  exportarIndiceLaboratoriosMd,
  exportarLaboratorioMd,
  exportarLaboratoriosCompletosMd,
  generarLaboratorio,
  generarLaboratorioDeterminista,
  PACKAGE_NAME,
  PACKAGE_VERSION,
} from './index.js';

describe('@uni-686f6c61/teacher-lab', () => {
  it('expone el nombre del paquete', () => {
    expect(PACKAGE_NAME).toBe('@uni-686f6c61/teacher-lab');
  });

  it('expone la versión del paquete 0.6.0', () => {
    expect(PACKAGE_VERSION).toBe('0.6.0');
  });

  it('genera un laboratorio con cita verificable y telemetria', async () => {
    const driver: DriverLaboratorioLLM = {
      proveedor: 'anthropic',
      async chat(args) {
        return {
          texto: JSON.stringify({
            id: 'lab-busqueda',
            tema: 'Tema 2',
            titulo: 'Laboratorio de búsqueda en anchura',
            duracionMin: 90,
            objetivos: ['Modelar estados', 'Ejecutar BFS', 'Comparar soluciones'],
            requisitos: ['Python básico'],
            materiales: ['Este mismo JSON como guía'],
            preparacionDocente: ['Preparar plantilla de estados'],
            actividades: [
              {
                titulo: 'Modelado',
                duracionMin: 30,
                instrucciones: 'Representa estados y acciones.',
                entregable: 'Tabla de estados.',
              },
            ],
            evaluacion: {
              criterios: ['Modelo correcto', 'Ejecución reproducible', 'Conclusiones claras'],
            },
            solucionOrientativa:
              'Este JSON contiene todo el material necesario. El alumnado debe obtener una secuencia válida de estados.',
            cita: {
              chunkId: 'c-1',
              fragmentoLiteral: 'problema de búsqueda consiste en modelarlo',
              fuente: 'Tema 2',
            },
          }),
          tokensEntrada: 100,
          tokensSalida: 200,
          modeloUsado: args.modelo,
          proveedor: 'anthropic',
        };
      },
    };

    const lab = await generarLaboratorio({
      tema: 'Tema 2',
      chunks: [
        {
          id: 'c-1',
          texto:
            'Atacar un problema como un problema de búsqueda consiste en modelarlo de tal manera que la solución sea un camino.',
          temaSugerido: 'Tema 2. Busqueda',
        },
      ],
      driverLlm: driver,
      modelo: 'test-model',
    });

    expect(lab.titulo).toContain('búsqueda');
    expect(lab.cita.chunkId).toBe('c-1');
    expect(lab.contextoFuente?.texto).toContain('Atacar un problema');
    expect(lab.telemetria?.tokensSalida).toBe(800);
    expect(lab.solucionOrientativa).toContain('Este laboratorio contiene');
    expect(lab.materiales).toContain('Este laboratorio como guía');
    const md = exportarLaboratorioMd(lab);
    expect(md).toContain('## Enunciado para el alumnado');
    expect(md).toContain('Qué debes hacer');
    expect(md).toContain('Entrega final');
    expect(md).toContain('## Actividades');
    expect(md).toContain('## Fuente usada del temario');
    expect(md).not.toContain('Este JSON');
  });

  it('no usa captions de figuras como cita principal si hay texto docente suficiente', () => {
    const figura = {
      id: 'fig-10',
      contentType: 'figure_caption',
      texto:
        'Figura detectada en PDF/Tema: tema10.pdf, p. 4.\n' +
        'Zona visual: x=197.75, y=208.57, w=198.65, h=532.93.\n' +
        'Descripción visual: Interpretación docente: esquema del tema con sistemas expertos y DSS. '.repeat(
          20,
        ),
      fuenteTitulo: 'Tema 10. Sistemas expertos y DSS',
      pagina: 4,
      parrafoInicio: 2,
      parrafoFin: 2,
    };
    const chunks = [
      figura,
      {
        id: 'txt-10-a',
        contentType: 'text',
        texto:
          '10.2. Sistemas Expertos. Básicamente, el sistema experto posee una base de conocimiento sobre un dominio que puede provenir de uno o varios expertos. Generalmente basan su conocimiento en reglas tipo if-then que permiten emular razonamientos concretos.',
        fuenteTitulo: 'Tema 10. Sistemas expertos y DSS',
        pagina: 9,
        parrafoInicio: 1,
        parrafoFin: 1,
      },
      {
        id: 'txt-10-b',
        contentType: 'text',
        texto:
          '10.3. Motor de inferencia. El motor aplica reglas sobre hechos disponibles o hechos derivados para obtener nuevas conclusiones. El encadenamiento hacia adelante parte de datos y el encadenamiento hacia atrás parte de objetivos.',
        fuenteTitulo: 'Tema 10. Sistemas expertos y DSS',
        pagina: 13,
        parrafoInicio: 1,
        parrafoFin: 1,
      },
      {
        id: 'txt-10-c',
        contentType: 'text',
        texto:
          '10.4. Sistemas de soporte a la decisión. Un DSS ayuda a tomar una decisión, pero la decisión final debe recaer siempre en una persona, especialmente cuando los datos cambian y hay incertidumbre.',
        fuenteTitulo: 'Tema 10. Sistemas expertos y DSS',
        pagina: 20,
        parrafoInicio: 1,
        parrafoFin: 1,
      },
    ];

    const lab = generarLaboratorioDeterminista({
      tema: 'Tema 10',
      chunks,
      motivoDegradado: 'test',
    });
    const md = exportarLaboratorioMd(lab);

    expect(lab.cita.chunkId).toBe('txt-10-a');
    expect(lab.cita.fragmentoLiteral).not.toContain('Figura detectada');
    expect(md).not.toContain('Figura detectada en PDF/Tema');
    expect(md).not.toContain('Zona visual');
    expect(md).toContain('PDF/Tema: Tema 10. Sistemas expertos y DSS, p. 9, párr. 1');
  });

  it('audita laboratorios con puntuacion, tokens e issues accionables', () => {
    const lab = {
      id: 'lab-csp',
      tema: 'Tema 3',
      titulo: 'Modelado CSP de un coloreado de mapas con AC-3',
      duracionMin: 90,
      objetivos: [
        'Identificar variables, dominios y restricciones',
        'Ejecutar AC-3 sobre arcos concretos',
        'Comprobar consistencia de la solucion',
      ],
      requisitos: ['Logica proposicional basica', 'Tablas de dominios'],
      materiales: ['Plantilla de tabla CSP', 'Editor o cuaderno de trabajo'],
      preparacionDocente: ['Preparar mapa de ejemplo', 'Revisar solucion esperada'],
      actividades: [
        {
          titulo: 'Formalizacion',
          duracionMin: 25,
          instrucciones:
            'Construye la tabla de variables, dominios y restricciones binarias del mapa. Comprueba que cada frontera queda representada por un arco.',
          entregable: 'Tabla CSP con variables, dominios y restricciones justificadas.',
        },
        {
          titulo: 'Propagacion',
          duracionMin: 35,
          instrucciones:
            'Ejecuta AC-3 paso a paso, anotando cada revision de arco, los valores eliminados y la cola pendiente despues de cada cambio.',
          entregable: 'Traza completa de AC-3 con dominios antes y despues.',
        },
        {
          titulo: 'Verificacion',
          duracionMin: 30,
          instrucciones:
            'Propón una asignacion final de colores y verifica que satisface todas las restricciones. Señala un error habitual y como detectarlo.',
          entregable: 'Asignacion valida, comprobacion de restricciones y nota de errores.',
        },
      ],
      evaluacion: {
        criterios: [
          '30% modelo CSP completo y correcto',
          '40% traza AC-3 reproducible',
          '30% verificacion final y explicacion de errores',
        ],
      },
      solucionOrientativa:
        'El resultado esperado incluye una tabla con una variable por region, un dominio inicial de colores y una restriccion de desigualdad por cada frontera. La comprobacion debe verificar que la cola de AC-3 elimina solo valores sin soporte y que la asignacion final no repite color en regiones vecinas. Un error habitual es olvidar arcos inversos; se detecta porque la traza no revisa ambos sentidos. El docente puede comparar la tabla final, la secuencia de revisiones y la justificacion de cada eliminacion. Verificacion de autosuficiencia: este JSON contiene todo el material necesario para impartir la practica.',
      cita: {
        chunkId: 'c-3',
        fragmentoLiteral: 'problemas de satisfaccion de restricciones',
        fuente: 'Tema 3, chunk c-3',
      },
      telemetria: {
        tokensEntrada: 100,
        tokensSalida: 200,
        modeloUsado: 'test-model',
        proveedor: 'anthropic',
        intentos: 1,
        duracionMs: 50,
      },
    };

    const auditoria = auditarLaboratorios([lab], 1);

    expect(auditoria.resumen.ok).toBe(1);
    expect(auditoria.resumen.tokensSalida).toBe(200);
    expect(exportarAuditoriaLaboratoriosMd(auditoria)).toContain('Rubrica aplicada');
    expect(exportarIndiceLaboratoriosMd([lab])).not.toContain('Tokens LLM');
    expect(exportarLaboratoriosCompletosMd([lab])).toContain('## Actividades');
  });

  it('marca como KO una practica CSP con orientacion AC-3 invertida', () => {
    const lab = {
      id: 'lab-csp-ac3-direccion',
      tema: 'Tema 3',
      titulo: 'AC-3 manual con arcos dirigidos y coloreado de mapas',
      duracionMin: 90,
      objetivos: ['Modelar CSP', 'Ejecutar AC-3', 'Verificar dominios'],
      requisitos: ['Grafos y restricciones binarias'],
      materiales: ['Grafo inline', 'Tabla de arcos'],
      preparacionDocente: ['Preparar dominios', 'Revisar traza'],
      actividades: [
        {
          titulo: 'Modelo',
          duracionMin: 30,
          instrucciones:
            'Usa el grafo A-B, A-C, B-C, C-D, D-E con dominios A={R}, B={R,V}, C={R,V,A}, D={R,V,A}, E={R,V,A}.',
          entregable: 'Tupla CSP completa.',
        },
        {
          titulo: 'AC-3',
          duracionMin: 30,
          instrucciones: 'Procesa arcos dirigidos y registra valores eliminados con soporte.',
          entregable: 'Traza cronologica de arcos.',
        },
        {
          titulo: 'Solucion',
          duracionMin: 30,
          instrucciones: 'Comprueba dominios finales y una asignacion valida.',
          entregable: 'Dominios finales y asignacion.',
        },
      ],
      evaluacion: {
        criterios: ['30% modelo', '40% traza', '30% verificacion'],
      },
      solucionOrientativa:
        'Traza esperada: A->B elimina Rojo de B y A->C elimina Rojo de C. Despues B={Verde}, C={Verde,Azul}. Resultado final con eliminaciones reales y solucion verificable.',
      cita: {
        chunkId: 'c-3',
        fragmentoLiteral: 'arco y camino consistencia',
        fuente: 'Tema 3, chunk c-3',
      },
      telemetria: {
        tokensEntrada: 100,
        tokensSalida: 200,
        modeloUsado: 'test-model',
        proveedor: 'anthropic',
        intentos: 1,
        duracionMs: 50,
      },
    };

    const auditoria = auditarLaboratorios([lab], 1);

    expect(auditoria.resumen.ko).toBe(1);
    expect(auditoria.filas[0]?.issues.map((i) => i.codigo)).toContain('LAB_CSP_AC3_CONTRADICTORIO');
  });

  it('marca como KO un laboratorio de Nim con conteo de nodos o terminal incoherente', () => {
    const lab = {
      id: 'lab-nim',
      tema: 'Tema 5',
      titulo: 'Implementacion de Minimax para Nim con poda alfa-beta',
      duracionMin: 90,
      objetivos: [
        'Implementar minimax',
        'Comparar poda alfa-beta',
        'Verificar la estrategia optima',
      ],
      requisitos: ['Python basico'],
      materiales: ['Plantilla Python', 'Tabla de trazas'],
      preparacionDocente: ['Preparar plantilla', 'Preparar solucion'],
      actividades: [
        {
          titulo: 'Minimax',
          duracionMin: 30,
          instrucciones:
            'Implementa minimax para el jugador MAX en Nim con estado entero y acciones 1, 2 o 3.',
          entregable: 'Codigo de minimax y salida de pruebas unitarias.',
        },
        {
          titulo: 'Poda alfa-beta',
          duracionMin: 30,
          instrucciones:
            'Implementa poda alfa-beta y compara el numero de nodos visitados con minimax puro.',
          entregable: 'Tabla con valores, acciones y nodos visitados.',
        },
        {
          titulo: 'Estrategia',
          duracionMin: 30,
          instrucciones:
            'Construye la tabla de estados ganadores y perdedores y justifica el patron obtenido.',
          entregable: 'Tabla de estados 1 a 10 con accion optima y valor.',
        },
      ],
      evaluacion: {
        criterios: ['30% codigo', '30% poda', '40% verificacion'],
      },
      solucionOrientativa:
        'El algoritmo devuelve valor desde la perspectiva de MAX. Si state == 0, retorna -1. Para state=10, el arbol tiene 1+3+9+27+81+243+729+2187 = 3280 nodos. Resultado esperado: tabla de multiplos de 4 como estados perdedores y verificacion con codigo.',
      cita: {
        chunkId: 'c-5',
        fragmentoLiteral: 'juegos estudiados por la teoria de juegos',
        fuente: 'Tema 5, chunk c-5',
      },
      telemetria: {
        tokensEntrada: 100,
        tokensSalida: 200,
        modeloUsado: 'test-model',
        proveedor: 'anthropic',
        intentos: 1,
        duracionMs: 50,
      },
    };

    const auditoria = auditarLaboratorios([lab], 1);

    expect(auditoria.resumen.ko).toBe(1);
    expect(auditoria.filas[0]?.issues.map((i) => i.codigo)).toContain(
      'LAB_NIM_MINIMAX_CONTRADICTORIO',
    );
  });

  it('marca como KO un laboratorio de Nim misere con terminal vacio invertido', () => {
    const lab = {
      id: 'lab-nim-misere',
      tema: 'Tema 5',
      titulo: 'Analisis de Nim misere con minimax y convencion terminal',
      duracionMin: 90,
      objetivos: ['Modelar estados', 'Propagar utilidades', 'Verificar estrategia optima'],
      requisitos: ['Arboles de juego'],
      materiales: ['Reglas inline de Nim misere', 'Tabla de estados'],
      preparacionDocente: ['Preparar arbol (2,2)', 'Revisar convencion terminal'],
      actividades: [
        {
          titulo: 'Modelo',
          duracionMin: 30,
          instrucciones:
            'Dibuja el arbol completo de Nim misere con dos montones (2,2), acciones 1 o 2 fichas de un monton, y pierde quien toma la ultima ficha.',
          entregable: 'Arbol de estados con acciones legales.',
        },
        {
          titulo: 'Minimax',
          duracionMin: 30,
          instrucciones:
            'Propaga valores desde los estados terminales y marca la estrategia optima para el primer jugador.',
          entregable: 'Tabla minimax con valor de cada estado.',
        },
        {
          titulo: 'Verificacion',
          duracionMin: 30,
          instrucciones:
            'Comprueba la conclusion simulando todas las respuestas posibles del segundo jugador.',
          entregable: 'Conclusiones y errores habituales.',
        },
      ],
      evaluacion: {
        criterios: ['30% modelo', '40% minimax', '30% verificacion'],
      },
      solucionOrientativa:
        'En Nim misere pierde quien toma la ultima ficha. Desde (0,0): jugador actual no puede mover, ha perdido, V(0,0)=-1. Desde (0,1), unico movimiento a (0,0). Resultado esperado: el primer jugador pierde en (2,2). La comprobacion revisa todos los estados y errores habituales.',
      cita: {
        chunkId: 'c-5',
        fragmentoLiteral: 'juegos estudiados por la teoria de juegos',
        fuente: 'Tema 5, chunk c-5',
      },
      telemetria: {
        tokensEntrada: 100,
        tokensSalida: 200,
        modeloUsado: 'test-model',
        proveedor: 'anthropic',
        intentos: 1,
        duracionMs: 50,
      },
    };

    const auditoria = auditarLaboratorios([lab], 1);

    expect(auditoria.resumen.ko).toBe(1);
    expect(auditoria.filas[0]?.issues.map((i) => i.codigo)).toContain(
      'LAB_NIM_MINIMAX_CONTRADICTORIO',
    );
  });

  it('marca como KO un laboratorio de k-medias con asignaciones contradictorias', () => {
    const lab = {
      id: 'lab-kmedias',
      tema: 'Tema 7',
      titulo: 'Construccion manual de k-medias con centroides e inercia',
      duracionMin: 90,
      objetivos: ['Calcular centroides', 'Asignar puntos', 'Medir inercia'],
      requisitos: ['Distancia euclidea'],
      materiales: ['CSV de puntos', 'Hoja de calculo'],
      preparacionDocente: ['Preparar CSV', 'Preparar solucion verificada'],
      actividades: [
        {
          titulo: 'Asignacion inicial',
          duracionMin: 30,
          instrucciones:
            'Calcula distancias para el punto (4,3). El punto (4,3) se asigna al cluster central por menor distancia.',
          entregable: 'Tabla de distancias y cluster asignado.',
        },
        {
          titulo: 'Actualizacion',
          duracionMin: 30,
          instrucciones:
            'Recalcula centroides. El cluster 0 incluye el punto ambiguo (4,3) junto con los puntos izquierdos.',
          entregable: 'Centroides recalculados y tabla de reasignacion.',
        },
        {
          titulo: 'Inercia',
          duracionMin: 30,
          instrucciones:
            'Suma las distancias cuadradas punto a punto y compara el resultado con la solucion.',
          entregable: 'Calculo de inercia con formula y suma final.',
        },
      ],
      evaluacion: {
        criterios: ['30% asignaciones', '30% centroides', '40% inercia'],
      },
      solucionOrientativa:
        'Dataset: (1,1), (1,2), (2,1), (2,2), (5,4), (5,5), (6,4), (6,5), (8,1), (8,2), (9,1), (9,2), (4,3). Resultado esperado: inercia total k=3 aproximadamente 8.16 y verificacion de centroides.',
      cita: {
        chunkId: 'c-7',
        fragmentoLiteral: 'metodos heuristicos que permiten alcanzar optimos locales',
        fuente: 'Tema 7, chunk c-7',
      },
      telemetria: {
        tokensEntrada: 100,
        tokensSalida: 200,
        modeloUsado: 'test-model',
        proveedor: 'anthropic',
        intentos: 1,
        duracionMs: 50,
      },
    };

    const auditoria = auditarLaboratorios([lab], 1);

    expect(auditoria.resumen.ko).toBe(1);
    expect(auditoria.filas[0]?.issues.map((i) => i.codigo)).toContain('LAB_KMEDIAS_CONTRADICTORIO');
  });

  it('marca como KO un laboratorio de k-medias con centroides mal recalculados', () => {
    const lab = {
      id: 'lab-kmedias-voronoi',
      tema: 'Tema 7',
      titulo: 'K-medias manual con regiones de Voronoi e inercia',
      duracionMin: 90,
      objetivos: ['Asignar puntos', 'Actualizar centroides', 'Calcular SSE'],
      requisitos: ['Distancia euclidea'],
      materiales: ['Dataset inline', 'Tabla de distancias'],
      preparacionDocente: ['Preparar solucion', 'Revisar centroides'],
      actividades: [
        {
          titulo: 'Asignacion',
          duracionMin: 30,
          instrucciones:
            'Dataset: (2,3), (3,4), (5,5), (8,8), (9,9), (10,10), (3,8), (4,9). Centroides iniciales (2,3) y (10,10).',
          entregable: 'Tabla de distancias y clusters.',
        },
        {
          titulo: 'Centroides',
          duracionMin: 30,
          instrucciones: 'Calcula centroides y declara C1={(2,3),(3,4),(5,5),(3,8),(4,9)}.',
          entregable: 'Centroides recalculados.',
        },
        {
          titulo: 'SSE',
          duracionMin: 30,
          instrucciones:
            'Suma distancias cuadradas por punto y compara con la solucion orientativa.',
          entregable: 'SSE final desglosado.',
        },
      ],
      evaluacion: {
        criterios: ['30% asignacion', '30% centroides', '40% SSE'],
      },
      solucionOrientativa:
        'Resultado esperado: C1={(2,3),(3,4),(5,5),(3,8),(4,9)}, C2={(8,8),(9,9),(10,10)}. Los centroides finales son (3.25,5.5) y (9,9). SSE=36.5625. La comprobacion revisa distancias e inercia.',
      cita: {
        chunkId: 'c-7',
        fragmentoLiteral: 'metodos heuristicos que permiten alcanzar optimos locales',
        fuente: 'Tema 7, chunk c-7',
      },
      telemetria: {
        tokensEntrada: 100,
        tokensSalida: 200,
        modeloUsado: 'test-model',
        proveedor: 'anthropic',
        intentos: 1,
        duracionMs: 50,
      },
    };

    const auditoria = auditarLaboratorios([lab], 1);

    expect(auditoria.resumen.ko).toBe(1);
    expect(auditoria.filas[0]?.issues.map((i) => i.codigo)).toContain('LAB_KMEDIAS_CONTRADICTORIO');
  });

  it('no penaliza k-medias cuando una inicializacion alternativa mueve (4,9) a C1', () => {
    const lab = {
      id: 'lab-kmedias-ok',
      tema: 'Tema 7',
      titulo: 'K-medias manual con sensibilidad a la inicializacion',
      duracionMin: 90,
      objetivos: ['Asignar puntos', 'Actualizar centroides', 'Comparar inicializaciones'],
      requisitos: ['Distancia euclidea', 'Media aritmetica'],
      materiales: ['Dataset inline', 'Tabla de distancias'],
      preparacionDocente: ['Preparar solucion', 'Revisar distancias'],
      actividades: [
        {
          titulo: 'Asignacion original',
          duracionMin: 30,
          instrucciones:
            'Dataset: (2,3), (3,4), (5,5), (8,8), (9,9), (10,10), (3,8), (4,9). Con centroides iniciales C1=(2,3) y C2=(10,10), calcula distancias cuadradas y verifica que (4,9) asigna a C2.',
          entregable: 'Tabla completa de distancias y asignaciones.',
        },
        {
          titulo: 'Centroides e inercia',
          duracionMin: 30,
          instrucciones:
            'Recalcula centroides C1=(3.25,5) y C2=(7.75,9), verifica que (4,9) permanece en C2 y suma la inercia final.',
          entregable: 'Centroides, reasignaciones e inercia total.',
        },
        {
          titulo: 'Inicializacion alternativa',
          duracionMin: 30,
          instrucciones:
            'Con inicializacion alternativa C1=(2,10), C2=(10,2), comprueba que (4,9) asigna a C1 y explica que esto no contradice la asignacion original.',
          entregable: 'Comparativa razonada entre ambas inicializaciones.',
        },
      ],
      evaluacion: {
        criterios: ['30% asignacion', '40% inercia', '30% sensibilidad'],
      },
      solucionOrientativa:
        'Resultado esperado: con centroides iniciales C1=(2,3), C2=(10,10), el punto (4,9) queda en C2 porque d²(C1)=40 y d²(C2)=37. Tras recalcular, C1=(3.25,5) con puntos (2,3),(3,4),(5,5),(3,8) y C2=(7.75,9) con puntos (8,8),(9,9),(10,10),(4,9). La reasignacion mantiene (4,9) en C2: 16.5625 frente a 14.0625. La inercia final es 41.5, desglosada como 18.75 para C1 y 22.75 para C2. En la inicializacion alternativa C1=(2,10), C2=(10,2), (4,9) asigna a C1 por 5 frente a 85; esto es una comparacion distinta y no debe mezclarse con el resultado original. Criterio de aceptacion: tablas numericas coherentes, declaracion de convergencia por asignaciones estables y explicacion de que k-medias depende de la inicializacion.',
      cita: {
        chunkId: 'c-7',
        fragmentoLiteral: 'metodos heuristicos que permiten alcanzar optimos locales',
        fuente: 'Tema 7, chunk c-7',
      },
      telemetria: {
        tokensEntrada: 100,
        tokensSalida: 200,
        modeloUsado: 'test-model',
        proveedor: 'anthropic',
        intentos: 1,
        duracionMs: 50,
      },
    };

    const auditoria = auditarLaboratorios([lab], 1);

    expect(auditoria.filas[0]?.issues.map((i) => i.codigo)).not.toContain(
      'LAB_KMEDIAS_CONTRADICTORIO',
    );
  });

  it('marca como KO un laboratorio de Tres en Raya que llama posiciones unicas a partidas', () => {
    const lab = {
      id: 'lab-tictactoe',
      tema: 'Tema 5',
      titulo: 'Minimax y alfa-beta en Tres en Raya',
      duracionMin: 90,
      objetivos: ['Implementar minimax', 'Medir nodos', 'Verificar estrategia optima'],
      requisitos: ['Python basico'],
      materiales: ['Plantilla de tablero', 'Tabla de metricas'],
      preparacionDocente: ['Preparar plantilla', 'Preparar solucion'],
      actividades: [
        {
          titulo: 'Formalizacion',
          duracionMin: 20,
          instrucciones:
            'Calcula 9! secuencias maximas y explica que el arbol tiene 255.168 posiciones unicas.',
          entregable: 'Tabla de componentes del juego y conteo.',
        },
        {
          titulo: 'Minimax',
          duracionMin: 35,
          instrucciones:
            'Implementa minimax con contador de nodos desde tablero vacio y tablero parcial.',
          entregable: 'Codigo y tabla de nodos.',
        },
        {
          titulo: 'Alfa-beta',
          duracionMin: 35,
          instrucciones:
            'Anade poda alfa-beta y calcula el porcentaje de reduccion de nodos explorados.',
          entregable: 'Comparativa de nodos y trazas.',
        },
      ],
      evaluacion: {
        criterios: ['30% formalizacion', '40% codigo', '30% medicion'],
      },
      solucionOrientativa:
        'Resultado esperado: el Tres en Raya tiene 255.168 posiciones unicas desde tablero vacio y minimax permite verificar el empate.',
      cita: {
        chunkId: 'c-5',
        fragmentoLiteral: 'juegos estudiados por la teoria de juegos',
        fuente: 'Tema 5, chunk c-5',
      },
      telemetria: {
        tokensEntrada: 100,
        tokensSalida: 200,
        modeloUsado: 'test-model',
        proveedor: 'anthropic',
        intentos: 1,
        duracionMs: 50,
      },
    };

    const auditoria = auditarLaboratorios([lab], 1);

    expect(auditoria.resumen.ko).toBe(1);
    expect(auditoria.filas[0]?.issues.map((i) => i.codigo)).toContain(
      'LAB_JUEGOS_CONTEO_CONTRADICTORIO',
    );
  });

  it('marca como KO un laboratorio RDF con propiedades inventadas en vocabularios estandar', () => {
    const lab = {
      id: 'lab-rdf',
      tema: 'Tema 9',
      titulo: 'Construccion de tripletas RDF con URIs academicas',
      duracionMin: 90,
      objetivos: ['Crear URIs', 'Escribir Turtle', 'Validar RDF'],
      requisitos: ['Conceptos de URI'],
      materiales: ['Apache Jena', 'Plantilla TTL'],
      preparacionDocente: ['Preparar plantilla', 'Preparar solucion'],
      actividades: [
        {
          titulo: 'URIs',
          duracionMin: 25,
          instrucciones:
            'Disena cinco URIs academicas y valida su sintaxis con urllib.parse o herramienta equivalente.',
          entregable: 'Lista de URIs validadas.',
        },
        {
          titulo: 'Tripletas',
          duracionMin: 40,
          instrucciones:
            'Completa el Turtle usando foaf:knows, dc:teaches y foaf:made como propiedades.',
          entregable: 'Fichero ttl validado con riot.',
        },
        {
          titulo: 'Stack semantico',
          duracionMin: 25,
          instrucciones:
            'Explica en que capa quedan URI y RDF y que capas harian falta para consultas.',
          entregable: 'Comentario tecnico.',
        },
      ],
      evaluacion: {
        criterios: ['30% URIs', '40% RDF', '30% explicacion'],
      },
      solucionOrientativa:
        'Un ejemplo valido usa ex:profesor/1 foaf:teaches ex:asignatura/1 y se comprueba con riot.',
      cita: {
        chunkId: 'c-9',
        fragmentoLiteral: 'Una URI es una cadena que identifica a un recurso',
        fuente: 'Tema 9, chunk c-9',
      },
      telemetria: {
        tokensEntrada: 100,
        tokensSalida: 200,
        modeloUsado: 'test-model',
        proveedor: 'anthropic',
        intentos: 1,
        duracionMs: 50,
      },
    };

    const auditoria = auditarLaboratorios([lab], 1);

    expect(auditoria.resumen.ko).toBe(1);
    expect(auditoria.filas[0]?.issues.map((i) => i.codigo)).toContain('LAB_RDF_INCONSISTENTE');
  });

  it('marca como KO un laboratorio RDF que pide 8 triples pero soluciona con rdf:type extra', () => {
    const lab = {
      id: 'lab-rdf-conteo',
      tema: 'Tema 9',
      titulo: 'Construccion de un grafo RDF minimo con conteo exacto',
      duracionMin: 90,
      objetivos: ['Disenar URIs', 'Escribir triples', 'Validar Turtle'],
      requisitos: ['Conceptos de RDF'],
      materiales: ['rdflib', 'Dominio artistico inline'],
      preparacionDocente: ['Preparar prefijos', 'Revisar conteo exacto'],
      actividades: [
        {
          titulo: 'URIs',
          duracionMin: 25,
          instrucciones:
            'Disena 12 URIs con base https://lab09.org/artes/ y documenta clase, instancia y propiedad.',
          entregable: 'Lista de URIs validas.',
        },
        {
          titulo: 'Triples',
          duracionMin: 40,
          instrucciones:
            'Construye exactamente 8 triples Turtle e incluye un unico triple rdf:type para LasMeninas.',
          entregable: 'Archivo Turtle con exactamente 8 triples.',
        },
        {
          titulo: 'Validacion',
          duracionMin: 25,
          instrucciones:
            'Ejecuta rdflib y comprueba que el grafo parsea; triples adicionales no suman ni restan.',
          entregable: 'Salida de validacion y checklist.',
        },
      ],
      evaluacion: {
        criterios: ['30% URIs', '40% triples', '30% validacion'],
      },
      solucionOrientativa:
        'Resultado: lab:instancia/LasMeninas rdf:type lab:clase/Cuadro . lab:instancia/Velazquez rdf:type lab:clase/Persona . Tambien incluye tieneAutor, tieneTitulo, fueCreadoEnAnio, estaUbicadoEn, perteneceAlMovimiento y ubicacion del museo para completar el grafo.',
      cita: {
        chunkId: 'c-9',
        fragmentoLiteral: 'Una URI es una cadena que identifica a un recurso',
        fuente: 'Tema 9, chunk c-9',
      },
      telemetria: {
        tokensEntrada: 100,
        tokensSalida: 200,
        modeloUsado: 'test-model',
        proveedor: 'anthropic',
        intentos: 1,
        duracionMs: 50,
      },
    };

    const auditoria = auditarLaboratorios([lab], 1);

    expect(auditoria.resumen.ko).toBe(1);
    expect(auditoria.filas[0]?.issues.map((i) => i.codigo)).toContain('LAB_RDF_INCONSISTENTE');
  });

  it('marca como KO una practica de busqueda que exige regenerar sucesores en UCS normal', () => {
    const lab = {
      id: 'lab-busqueda-ucs',
      tema: 'Tema 2',
      titulo: 'Deteccion de duplicados en busqueda de coste uniforme',
      duracionMin: 90,
      objetivos: ['Implementar UCS', 'Actualizar costes', 'Reconstruir caminos'],
      requisitos: ['Grafos ponderados'],
      materiales: ['Plantilla Python', 'Tabla de frontera'],
      preparacionDocente: ['Preparar grafo', 'Preparar solucion'],
      actividades: [
        {
          titulo: 'Frontera',
          duracionMin: 25,
          instrucciones:
            'Implementa una cola de prioridad para coste uniforme y registra cada extraccion de nodo.',
          entregable: 'Traza de frontera y cerrados.',
        },
        {
          titulo: 'Actualizacion',
          duracionMin: 35,
          instrucciones:
            'Cuando C descubre D con coste menor, los sucesores ya generados de D deben regenerarse.',
          entregable: 'Codigo que regenera sucesores de D.',
        },
        {
          titulo: 'Comparacion',
          duracionMin: 30,
          instrucciones:
            'Compara el coste final antes y despues de regenerar sucesores en coste uniforme.',
          entregable: 'Tabla de costes finales.',
        },
      ],
      evaluacion: {
        criterios: ['30% frontera', '40% actualizacion', '30% trazas'],
      },
      solucionOrientativa:
        'En coste uniforme, al actualizar D con coste menor, sus descendientes ya generados quedan obsoletos y hay que regenerar sucesores para obtener el camino correcto.',
      cita: {
        chunkId: 'c-2',
        fragmentoLiteral: 'deteccion de duplicados se suele implementar',
        fuente: 'Tema 2, chunk c-2',
      },
      telemetria: {
        tokensEntrada: 100,
        tokensSalida: 200,
        modeloUsado: 'test-model',
        proveedor: 'anthropic',
        intentos: 1,
        duracionMs: 50,
      },
    };

    const auditoria = auditarLaboratorios([lab], 1);

    expect(auditoria.resumen.ko).toBe(1);
    expect(auditoria.filas[0]?.issues.map((i) => i.codigo)).toContain(
      'LAB_BUSQUEDA_REEXPANSION_ERRONEA',
    );
  });

  it('marca como KO una practica PDDL que sustituye el planificador por parser casero', () => {
    const lab = {
      id: 'lab-pddl-parser',
      tema: 'Tema 4',
      titulo: 'Planificacion PDDL con mundo de bloques y diagnostico',
      duracionMin: 90,
      objetivos: ['Escribir dominio', 'Crear problema', 'Diagnosticar errores'],
      requisitos: ['Predicados y efectos STRIPS'],
      materiales: ['Dominio PDDL inline', 'Problema PDDL inline'],
      preparacionDocente: ['Preparar plan esperado', 'Revisar efectos negativos'],
      actividades: [
        {
          titulo: 'Dominio',
          duracionMin: 30,
          instrucciones:
            'Completa acciones pickup, putdown, stack y unstack con precondiciones y efectos negativos.',
          entregable: 'Archivo domain.pddl completo.',
        },
        {
          titulo: 'Problema',
          duracionMin: 30,
          instrucciones:
            'Crea problem.pddl para obtener el plan pickup B, stack B C, pickup A, stack A B.',
          entregable: 'Archivo problem.pddl y plan esperado.',
        },
        {
          titulo: 'Verificador',
          duracionMin: 30,
          instrucciones:
            'Si no hay planificador, usa verificador-pddl.py con expresiones regulares para detectar variables y objetos no declarados.',
          entregable: 'Salida del diagnostico sintactico basico y correcciones.',
        },
      ],
      evaluacion: {
        criterios: ['30% dominio', '30% problema', '40% diagnostico'],
      },
      solucionOrientativa:
        'El resultado esperado usa mundo de bloques clasico y comprueba efectos positivos y negativos. El diagnostico sintactico basico con verificador-pddl.py debe detectar errores frecuentes y sustituye la ejecucion con planificador si falla la conexion.',
      cita: {
        chunkId: 'c-4',
        fragmentoLiteral: 'efectos negativos de la accion',
        fuente: 'Tema 4, chunk c-4',
      },
      telemetria: {
        tokensEntrada: 100,
        tokensSalida: 200,
        modeloUsado: 'test-model',
        proveedor: 'anthropic',
        intentos: 1,
        duracionMs: 50,
      },
    };

    const auditoria = auditarLaboratorios([lab], 1);

    expect(auditoria.resumen.ko).toBe(1);
    expect(auditoria.filas[0]?.issues.map((i) => i.codigo)).toContain('LAB_PDDL_PLAN_INVALIDO');
  });

  it('marca como KO una practica de redes que llama aprendizaje a pesos manuales', () => {
    const lab = {
      id: 'lab-redes-manual',
      tema: 'Tema 8',
      titulo: 'Red neuronal manual para reconocer patrones en una matriz',
      duracionMin: 90,
      objetivos: ['Definir una neurona', 'Ajustar pesos', 'Evaluar patrones'],
      requisitos: ['Vectores binarios'],
      materiales: ['Plantilla Python', 'Matriz 5x7'],
      preparacionDocente: ['Preparar patrones', 'Revisar pesos esperados'],
      actividades: [
        {
          titulo: 'Modelo',
          duracionMin: 30,
          instrucciones:
            'Define una neurona con umbral y pesos para detectar la columna central de una letra T.',
          entregable: 'Vector de pesos y funcion de activacion.',
        },
        {
          titulo: 'Entrenamiento',
          duracionMin: 30,
          instrucciones:
            'Realiza aprendizaje supervisado modificando pesos a mano tras observar aciertos y fallos.',
          entregable: 'Tabla de pesos manuales por intento.',
        },
        {
          titulo: 'Evaluacion',
          duracionMin: 30,
          instrucciones:
            'Prueba cinco patrones y calcula aciertos, falsos positivos y falsos negativos.',
          entregable: 'Tabla de predicciones y errores.',
        },
      ],
      evaluacion: {
        criterios: ['30% modelo', '40% ajuste', '30% evaluacion'],
      },
      solucionOrientativa:
        'Resultado esperado: pesos positivos en la columna central y umbral fijo. La comprobacion consiste en ejecutar los patrones de prueba y revisar errores habituales de indexacion. El ajuste manual de pesos se presenta como entrenamiento supervisado aunque no se aplica regla del perceptron ni gradiente.',
      cita: {
        chunkId: 'c-8',
        fragmentoLiteral: 'redes de neuronas artificiales',
        fuente: 'Tema 8, chunk c-8',
      },
      telemetria: {
        tokensEntrada: 100,
        tokensSalida: 200,
        modeloUsado: 'test-model',
        proveedor: 'anthropic',
        intentos: 1,
        duracionMs: 50,
      },
    };

    const auditoria = auditarLaboratorios([lab], 1);

    expect(auditoria.resumen.ko).toBe(1);
    expect(auditoria.filas[0]?.issues.map((i) => i.codigo)).toContain(
      'LAB_REDES_APRENDIZAJE_MANUAL_CONFUSO',
    );
  });

  it('marca como KO una practica de redes que acepta salidas multiclase ambiguas', () => {
    const lab = {
      id: 'lab-redes-ambigua',
      tema: 'Tema 8',
      titulo: 'Red neuronal de umbral para clasificar caracteres T L I',
      duracionMin: 90,
      objetivos: ['Extraer rasgos', 'Clasificar patrones', 'Verificar salidas'],
      requisitos: ['Funciones de umbral'],
      materiales: ['Matrices inline', 'Tabla de pesos'],
      preparacionDocente: ['Preparar patrones', 'Revisar salidas esperadas'],
      actividades: [
        {
          titulo: 'Rasgos',
          duracionMin: 30,
          instrucciones:
            'Calcula detectores verticales y horizontales para seis matrices de caracteres.',
          entregable: 'Tabla de rasgos 0/1.',
        },
        {
          titulo: 'Salida',
          duracionMin: 30,
          instrucciones: 'Propaga a S_T, S_L y S_I con pesos positivos y umbrales indicados.',
          entregable: 'Tabla de salidas multiclase.',
        },
        {
          titulo: 'Verificacion',
          duracionMin: 30,
          instrucciones:
            'Comprueba que cada patron queda clasificado y documenta errores habituales.',
          entregable: 'Clasificacion final y comprobacion.',
        },
      ],
      evaluacion: {
        criterios: ['30% rasgos', '40% salidas', '30% verificacion'],
      },
      solucionOrientativa:
        'Para T1 se activan S_T y S_I; clasificacion T (S_I tambien activo, ambigüedad aceptada en modelo simple). Para L1 se activan S_L y S_I. El docente acepta prioridad: S_T por contexto.',
      cita: {
        chunkId: 'c-8',
        fragmentoLiteral: 'redes de neuronas artificiales',
        fuente: 'Tema 8, chunk c-8',
      },
      telemetria: {
        tokensEntrada: 100,
        tokensSalida: 200,
        modeloUsado: 'test-model',
        proveedor: 'anthropic',
        intentos: 1,
        duracionMs: 50,
      },
    };

    const auditoria = auditarLaboratorios([lab], 1);

    expect(auditoria.resumen.ko).toBe(1);
    expect(auditoria.filas[0]?.issues.map((i) => i.codigo)).toContain(
      'LAB_REDES_APRENDIZAJE_MANUAL_CONFUSO',
    );
  });

  it('marca como KO una practica de sistemas expertos con certeza ambigua', () => {
    const lab = {
      id: 'lab-expertos-cf',
      tema: 'Tema 10',
      titulo: 'Sistema experto con reglas y factores de certeza',
      duracionMin: 90,
      objetivos: ['Modelar reglas', 'Encadenar hechos', 'Calcular certeza'],
      requisitos: ['Logica proposicional'],
      materiales: ['Plantilla de reglas', 'Tabla de hechos'],
      preparacionDocente: ['Preparar casos', 'Revisar soluciones'],
      actividades: [
        {
          titulo: 'Base de reglas',
          duracionMin: 30,
          instrucciones:
            'Define reglas IF-THEN para diagnosticar averias y asocia un factor de certeza a cada conclusion.',
          entregable: 'Base de reglas con CF.',
        },
        {
          titulo: 'Inferencia',
          duracionMin: 30,
          instrucciones:
            'Ejecuta encadenamiento hacia adelante y usa el minimo de las certezas para derivar nuevos hechos.',
          entregable: 'Traza de hechos derivados y certezas.',
        },
        {
          titulo: 'Diagnostico',
          duracionMin: 30,
          instrucciones:
            'Selecciona la conclusion de mayor certeza y explica que reglas se activaron.',
          entregable: 'Diagnostico final con justificacion.',
        },
      ],
      evaluacion: {
        criterios: ['30% reglas', '40% traza', '30% diagnostico'],
      },
      solucionOrientativa:
        'El resultado esperado muestra dos reglas activadas y calcula la certeza final tomando el minimo de las certezas de los antecedentes. La comprobacion revisa hechos derivados, conclusion final y errores habituales de no encadenar reglas intermedias.',
      cita: {
        chunkId: 'c-10',
        fragmentoLiteral: 'sistemas expertos basados en reglas',
        fuente: 'Tema 10, chunk c-10',
      },
      telemetria: {
        tokensEntrada: 100,
        tokensSalida: 200,
        modeloUsado: 'test-model',
        proveedor: 'anthropic',
        intentos: 1,
        duracionMs: 50,
      },
    };

    const auditoria = auditarLaboratorios([lab], 1);

    expect(auditoria.resumen.ko).toBe(1);
    expect(auditoria.filas[0]?.issues.map((i) => i.codigo)).toContain('LAB_EXPERTOS_CF_AMBIGUO');
  });
});
