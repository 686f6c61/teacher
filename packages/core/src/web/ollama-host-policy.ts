/**
 * @module @uni-686f6c61/core/web/ollama-host-policy
 *
 * Cláusula `OLLAMA_HOST` remoto del ADR-008 v1.1 (cierre TM1-05).
 * Antes de abrir socket al host de Ollama, el driver llama a
 * `verificarHostOllama(host)` para detener llamadas SSRF dirigidas.
 *
 * Conjunto cerrado de hosts locales (case-insensitive, sin DNS lookup
 * para evitar TOCTOU):
 *
 *   localhost · 127.0.0.1 · ::1 · 0.0.0.0
 *
 * Cualquier otro hostname (IP pública o privada, IP de metadata,
 * hostname interno) se considera remoto y exige
 * `UNI_ALLOW_REMOTE_OLLAMA=1`.
 *
 */

import { CODIGOS_ERROR } from '../errors/codigos.js';
import { ErrorTipado } from '../errors/errores.js';

const HOSTS_LOCALES: ReadonlySet<string> = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]', // forma con corchetes devuelta por URL.hostname para IPv6
  '0.0.0.0',
]);

export interface ResultadoVerificacionHost {
  readonly hostname: string;
  readonly esLocal: boolean;
}

/**
 * Verifica que `OLLAMA_HOST` apunte a un host local salvo opt-in.
 *
 * - Si `host` es `undefined`: asume `http://localhost:11434` (local, sin opt-in).
 * - Si la URL no es parseable: `ErrorTipado(OLLAMA_HOST_INVALID)`.
 * - Si el hostname es local: aceptado.
 * - Si el hostname es remoto y `UNI_ALLOW_REMOTE_OLLAMA !== '1'`:
 *   `ErrorTipado(OLLAMA_HOST_NOT_ALLOWED)` con `hostname` en metadatos
 *   (sin path, sin query, sin credenciales).
 */
export function verificarHostOllama(
  host: string | undefined,
  optIn: string | undefined,
): ResultadoVerificacionHost {
  if (host === undefined || host === '') {
    return { hostname: 'localhost', esLocal: true };
  }
  let url: URL;
  try {
    url = new URL(host);
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OLLAMA_HOST_INVALID,
      mensaje:
        'El valor de OLLAMA_HOST no es una URL válida. Usa el formato http(s)://host:puerto.',
      causa,
    });
  }
  const hostname = url.hostname.toLowerCase();
  const esLocal = HOSTS_LOCALES.has(hostname);
  if (esLocal) {
    return { hostname, esLocal };
  }
  if (optIn !== '1') {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OLLAMA_HOST_NOT_ALLOWED,
      mensaje:
        `OLLAMA_HOST apunta a un host remoto (${hostname}). Por defecto solo se permite ` +
        'localhost. Establece UNI_ALLOW_REMOTE_OLLAMA=1 si confías en el destino. ' +
        'Riesgo: SSRF si el host está controlado por un atacante.',
      metadatos: { hostname },
    });
  }
  return { hostname, esLocal: false };
}

/**
 * Hostname obligatorio para Ollama Cloud. Regla del wizard
 * `/teacher:setup`: el descubridor de Ollama Cloud SIEMPRE apunta a
 * `ollama.com`. Cualquier intento de configurar un host distinto
 * (`127.0.0.1`, `localhost`, otro dominio) se rechaza ANTES de tocar la
 * red.
 */
const HOSTNAME_OLLAMA_CLOUD = 'ollama.com';

/**
 * Verifica que el host configurado para Ollama Cloud sea exactamente
 * `https://ollama.com` (con o sin puerto). Lanza `ErrorTipado` con
 * código `OLLAMA_HOST_NOT_ALLOWED` si el host es local, una IP literal
 * o cualquier otro dominio.
 *
 * Si `host` es `undefined` o cadena vacía, se asume `https://ollama.com`
 * y se acepta.
 */
export function verificarHostOllamaCloud(host: string | undefined): ResultadoVerificacionHost {
  if (host === undefined || host === '') {
    return { hostname: HOSTNAME_OLLAMA_CLOUD, esLocal: false };
  }
  let url: URL;
  try {
    url = new URL(host);
  } catch (causa: unknown) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OLLAMA_HOST_INVALID,
      mensaje: 'El host de Ollama Cloud no es una URL válida.',
      causa,
    });
  }
  if (url.protocol !== 'https:') {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OLLAMA_HOST_NOT_ALLOWED,
      mensaje: `Ollama Cloud exige https://. Recibido protocolo ${url.protocol}.`,
      metadatos: { protocolo: url.protocol },
    });
  }
  const hostname = url.hostname.toLowerCase();
  if (hostname !== HOSTNAME_OLLAMA_CLOUD) {
    throw new ErrorTipado({
      codigo: CODIGOS_ERROR.OLLAMA_HOST_NOT_ALLOWED,
      mensaje:
        `Ollama Cloud exige el host "${HOSTNAME_OLLAMA_CLOUD}". Recibido "${hostname}". ` +
        'El descubridor del wizard no acepta hosts alternativos para evitar SSRF.',
      metadatos: { hostname },
    });
  }
  return { hostname, esLocal: false };
}
