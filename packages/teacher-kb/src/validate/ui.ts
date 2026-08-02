/**
 * @module @uni-686f6c61/teacher-kb/validate/ui
 *
 * Puerto inyectable para la UI conversacional de validación humana
 * (HU-40). El adaptador real envuelve `@inquirer/prompts@8.4.3`. El
 * adaptador mock implementa la misma interfaz funcional con una cola
 * pre-encolada de respuestas, lo que permite tests deterministas sin TTY.
 *
 * Las 4 primitivas (`select`, `confirm`, `input`, `checkbox`) son las
 * exactamente las que `@inquirer/prompts@8.4.3` exporta y las que el
 * PRD §11 fija como autopilot.
 *
 */

export interface ChoiceUi<T> {
  readonly nombre: string;
  readonly valor: T;
  readonly descripcion?: string;
  readonly marcadoPorDefecto?: boolean;
}

export interface UiPort {
  select<T>(opciones: {
    readonly mensaje: string;
    readonly elecciones: ReadonlyArray<ChoiceUi<T>>;
  }): Promise<T>;

  confirm(opciones: { readonly mensaje: string; readonly defecto?: boolean }): Promise<boolean>;

  input(opciones: {
    readonly mensaje: string;
    readonly defecto?: string;
    readonly validar?: (v: string) => true | string;
  }): Promise<string>;

  checkbox<T>(opciones: {
    readonly mensaje: string;
    readonly elecciones: ReadonlyArray<ChoiceUi<T>>;
  }): Promise<ReadonlyArray<T>>;
}

/**
 * Adaptador en memoria para tests. Las respuestas se devuelven en orden
 * de llamada (cola FIFO). Si la cola se agota, se lanza un error.
 *
 * @param respuestas - Cola de respuestas pre-encoladas.
 * @returns `UiPort` mockeado.
 */
export function crearUiMock(respuestas: ReadonlyArray<unknown>): UiPort {
  const cola = [...respuestas];
  function siguiente<T>(contexto: string): T {
    if (cola.length === 0) {
      throw new Error(`crearUiMock: cola vacía al llamar ${contexto}`);
    }
    const r = cola.shift();
    return r as T;
  }
  return {
    async select<T>(): Promise<T> {
      return siguiente<T>('select');
    },
    async confirm(): Promise<boolean> {
      return siguiente<boolean>('confirm');
    },
    async input(): Promise<string> {
      return siguiente<string>('input');
    },
    async checkbox<T>(): Promise<ReadonlyArray<T>> {
      return siguiente<ReadonlyArray<T>>('checkbox');
    },
  };
}

interface InquirerLib {
  select: <T>(args: {
    message: string;
    choices: ReadonlyArray<{ name: string; value: T; description?: string }>;
  }) => Promise<T>;
  confirm: (args: { message: string; default?: boolean }) => Promise<boolean>;
  input: (args: {
    message: string;
    default?: string;
    validate?: (v: string) => true | string;
  }) => Promise<string>;
  checkbox: <T>(args: {
    message: string;
    choices: ReadonlyArray<{ name: string; value: T; checked?: boolean }>;
  }) => Promise<ReadonlyArray<T>>;
}

/**
 * Adaptador real contra `@inquirer/prompts@8.4.3`. Carga dinámica para
 * evitar arrastrar la dependencia en entornos headless (CI sin TTY).
 *
 * @returns `UiPort` que delega en `@inquirer/prompts`.
 */
export function crearUiInquirer(): UiPort {
  let cache: Promise<InquirerLib> | undefined;
  async function obtenerLib(): Promise<InquirerLib> {
    if (cache === undefined) {
      cache = (async () => {
        const mod = (await import('@inquirer/prompts')) as unknown as InquirerLib;
        return mod;
      })();
    }
    return cache;
  }
  return {
    async select<T>(opciones: {
      readonly mensaje: string;
      readonly elecciones: ReadonlyArray<ChoiceUi<T>>;
    }): Promise<T> {
      const lib = await obtenerLib();
      return lib.select<T>({
        message: opciones.mensaje,
        choices: opciones.elecciones.map((e) => ({
          name: e.nombre,
          value: e.valor,
          ...(e.descripcion !== undefined ? { description: e.descripcion } : {}),
        })),
      });
    },
    async confirm(opciones): Promise<boolean> {
      const lib = await obtenerLib();
      return lib.confirm({
        message: opciones.mensaje,
        ...(opciones.defecto !== undefined ? { default: opciones.defecto } : {}),
      });
    },
    async input(opciones): Promise<string> {
      const lib = await obtenerLib();
      return lib.input({
        message: opciones.mensaje,
        ...(opciones.defecto !== undefined ? { default: opciones.defecto } : {}),
        ...(opciones.validar !== undefined ? { validate: opciones.validar } : {}),
      });
    },
    async checkbox<T>(opciones: {
      readonly mensaje: string;
      readonly elecciones: ReadonlyArray<ChoiceUi<T>>;
    }): Promise<ReadonlyArray<T>> {
      const lib = await obtenerLib();
      return lib.checkbox<T>({
        message: opciones.mensaje,
        choices: opciones.elecciones.map((e) => ({
          name: e.nombre,
          value: e.valor,
          ...(e.marcadoPorDefecto !== undefined ? { checked: e.marcadoPorDefecto } : {}),
        })),
      });
    },
  };
}
