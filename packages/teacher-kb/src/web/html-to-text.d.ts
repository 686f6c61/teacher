/**
 * Declaración local de tipos para `html-to-text@10.0.0` (ADR-036).
 * Cubrimos sólo la superficie que `htmlToTextSeguro` utiliza.
 */

declare module 'html-to-text' {
  export interface OpcionesHtmlToTextLocal {
    readonly wordwrap?: false | number;
    readonly preserveNewlines?: boolean;
    readonly selectors?: ReadonlyArray<{
      readonly selector: string;
      readonly format?: 'skip' | 'block' | 'inline' | string;
      readonly options?: Readonly<Record<string, unknown>>;
    }>;
    readonly limits?: {
      readonly maxInputLength?: number;
    };
  }

  export function convert(html: string, opciones?: OpcionesHtmlToTextLocal): string;
  export function htmlToText(html: string, opciones?: OpcionesHtmlToTextLocal): string;
  export function compile(opciones?: OpcionesHtmlToTextLocal): (html: string) => string;
}
