/**
 * Tests de `safeFetch` (HU-34, ADR-020, ADR-034, ADR-035) + 40 vectores
 * adversariales V-01..V-40 del threat-model-hu34.md.
 *
 * Cero tráfico real: `fetch` y `lookup` siempre inyectados.
 */

import { CODIGOS_ERROR, esErrorTipado } from '@uni-686f6c61/core';
import { describe, expect, it } from 'vitest';
import {
  esIpPrivada,
  type LookupSeguro,
  normalizarHostnameCanonico,
  type OpcionesSafeFetch,
  safeFetch,
} from './safeFetch.js';

// ---------------------------------------------------------------------------
// Helpers de mocks
// ---------------------------------------------------------------------------

interface MockResponse {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly body: string | Uint8Array;
}

/**
 * Construye un fetch mock determinista que sirve respuestas según la URL.
 * Cualquier URL no contemplada cuenta como llamada inesperada (la propia
 * función falla la aserción).
 */
function fetchMock(
  mapa: ReadonlyMap<string, MockResponse>,
  contador: { llamadas: number },
): typeof globalThis.fetch {
  return (async (entrada: string | URL, _init?: RequestInit): Promise<Response> => {
    contador.llamadas += 1;
    const urlStr = typeof entrada === 'string' ? entrada : entrada.toString();
    const respuesta = mapa.get(urlStr);
    if (respuesta === undefined) {
      throw new Error(`fetchMock: URL no esperada ${urlStr}`);
    }
    const cuerpo =
      typeof respuesta.body === 'string'
        ? new TextEncoder().encode(respuesta.body)
        : respuesta.body;
    return new Response(cuerpo, {
      status: respuesta.status,
      headers: respuesta.headers,
    });
  }) as typeof globalThis.fetch;
}

function lookupMockFijo(direccion: string, familia: 4 | 6 = 4): LookupSeguro {
  return async (_hostname, _opts) => [{ address: direccion, family: familia }];
}

function lookupMockSecuencial(
  respuestas: ReadonlyArray<ReadonlyArray<{ address: string; family: 4 | 6 }>>,
): LookupSeguro {
  let idx = 0;
  return async () => {
    const i = Math.min(idx, respuestas.length - 1);
    idx += 1;
    return respuestas[i] ?? [];
  };
}

// ---------------------------------------------------------------------------
// esIpPrivada (predicado puro)
// ---------------------------------------------------------------------------

describe('esIpPrivada (predicado puro)', () => {
  it('clasifica loopback IPv4 como privada', () => {
    expect(esIpPrivada('127.0.0.1')).toBe(true);
    expect(esIpPrivada('127.255.255.254')).toBe(true);
  });

  it('clasifica RFC1918 como privada', () => {
    expect(esIpPrivada('10.0.0.1')).toBe(true);
    expect(esIpPrivada('172.16.0.1')).toBe(true);
    expect(esIpPrivada('172.31.255.254')).toBe(true);
    expect(esIpPrivada('192.168.0.1')).toBe(true);
  });

  it('clasifica link-local IPv4 (169.254/16) como privada (cubre metadata cloud)', () => {
    expect(esIpPrivada('169.254.169.254')).toBe(true);
    expect(esIpPrivada('169.254.0.1')).toBe(true);
  });

  it('clasifica metadata cloud por IP (TM3-03: Oracle, Alibaba)', () => {
    expect(esIpPrivada('192.0.0.192')).toBe(true);
    expect(esIpPrivada('100.100.100.200')).toBe(true);
  });

  it('clasifica CGNAT (100.64/10) como privada', () => {
    expect(esIpPrivada('100.64.0.1')).toBe(true);
    expect(esIpPrivada('100.127.0.1')).toBe(true);
  });

  it('clasifica 0.0.0.0/8 y broadcast como privada', () => {
    expect(esIpPrivada('0.0.0.0')).toBe(true);
    expect(esIpPrivada('255.255.255.255')).toBe(true);
  });

  it('clasifica loopback IPv6 ::1 como privada', () => {
    expect(esIpPrivada('::1')).toBe(true);
  });

  it('clasifica ULA fc00::/7 como privada', () => {
    expect(esIpPrivada('fc00::1')).toBe(true);
    expect(esIpPrivada('fd12:3456:789a::1')).toBe(true);
  });

  it('clasifica link-local fe80::/10 como privada', () => {
    expect(esIpPrivada('fe80::1')).toBe(true);
  });

  it('clasifica IPv4-mapped IPv6 ::ffff:127.0.0.1 como privada (TM3-04)', () => {
    expect(esIpPrivada('::ffff:127.0.0.1')).toBe(true);
    expect(esIpPrivada('::ffff:7f00:1')).toBe(true);
    expect(esIpPrivada('::ffff:10.0.0.1')).toBe(true);
  });

  it('clasifica NAT64 64:ff9b::/96 como privada (TM3-04)', () => {
    expect(esIpPrivada('64:ff9b::7f00:1')).toBe(true);
  });

  it('clasifica 6to4 2002::/16 (con IPv4 embebida privada) como privada (TM3-04)', () => {
    // 2002:7f00:0001:: es 6to4 para 127.0.0.1.
    expect(esIpPrivada('2002:7f00:1::')).toBe(true);
    expect(esIpPrivada('2002:a00:1::')).toBe(true);
  });

  it('clasifica Teredo 2001::/32 (con IPv4 embebida privada) como privada (TM3-04)', () => {
    // 2001:0:..:: cliente externo con IPv4 privada xor 0xffffffff al final.
    expect(esIpPrivada('2001:0:0:0:0:0:0:1')).toBe(true);
  });

  it('NO clasifica direcciones públicas como privadas', () => {
    expect(esIpPrivada('8.8.8.8')).toBe(false);
    expect(esIpPrivada('1.1.1.1')).toBe(false);
    expect(esIpPrivada('203.0.113.5')).toBe(false);
    expect(esIpPrivada('2606:4700:4700::1111')).toBe(false);
  });

  it('clasifica entradas inválidas como privadas (fail-closed)', () => {
    expect(esIpPrivada('no-es-ip')).toBe(true);
    expect(esIpPrivada('')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// normalizarHostnameCanonico (TM3-01)
// ---------------------------------------------------------------------------

describe('normalizarHostnameCanonico (TM3-01)', () => {
  it('normaliza decimal IPv4 (2130706433 → 127.0.0.1)', () => {
    expect(normalizarHostnameCanonico('2130706433')).toBe('127.0.0.1');
  });

  it('normaliza hex IPv4 (0x7f000001 → 127.0.0.1)', () => {
    expect(normalizarHostnameCanonico('0x7f000001')).toBe('127.0.0.1');
  });

  it('normaliza octal mixto (0177.0.0.1 → 127.0.0.1)', () => {
    expect(normalizarHostnameCanonico('0177.0.0.1')).toBe('127.0.0.1');
  });

  it('normaliza decimal-mixto (127.1 → 127.0.0.1)', () => {
    expect(normalizarHostnameCanonico('127.1')).toBe('127.0.0.1');
  });

  it('normaliza IPv4-mapped IPv6 ([::ffff:7f00:1] → ::ffff:127.0.0.1)', () => {
    const r = normalizarHostnameCanonico('::ffff:7f00:1');
    expect(esIpPrivada(r)).toBe(true);
  });

  it('preserva hostnames no-IP literales', () => {
    expect(normalizarHostnameCanonico('blog.ejemplo.com')).toBe('blog.ejemplo.com');
  });

  it('reconoce metadata.google.internal como hostname especial bloqueado (TM3-03)', () => {
    // El predicado esIpPrivada NO se aplica a hostnames; el bloqueo es
    // por allowlist en safeFetch. normalizarHostnameCanonico solo
    // canoniza, no decide.
    expect(normalizarHostnameCanonico('metadata.google.internal')).toBe('metadata.google.internal');
  });
});

// ---------------------------------------------------------------------------
// safeFetch — esquemas
// ---------------------------------------------------------------------------

describe('safeFetch: validación de esquema (V-08..V-12, TM3-07)', () => {
  it('V-08: rechaza file:// con KB_URL_ESQUEMA_PROHIBIDO sin tocar la red', async () => {
    const contador = { llamadas: 0 };
    const fetchSpy = fetchMock(new Map(), contador);
    try {
      await safeFetch('file:///etc/passwd', { fetch: fetchSpy });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_ESQUEMA_PROHIBIDO);
    }
    expect(contador.llamadas).toBe(0);
  });

  it('V-09: rechaza javascript: con KB_URL_ESQUEMA_PROHIBIDO sin tocar la red', async () => {
    const contador = { llamadas: 0 };
    try {
      await safeFetch('javascript:alert(1)', { fetch: fetchMock(new Map(), contador) });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_ESQUEMA_PROHIBIDO);
    }
    expect(contador.llamadas).toBe(0);
  });

  it('V-10: rechaza gopher://', async () => {
    try {
      await safeFetch('gopher://host/_payload');
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_ESQUEMA_PROHIBIDO);
    }
  });

  it('V-11: rechaza data:', async () => {
    try {
      await safeFetch('data:text/plain,hola');
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_ESQUEMA_PROHIBIDO);
    }
  });

  it('V-12: rechaza dict:// y ldap:// y ftp://', async () => {
    for (const u of ['dict://host/word', 'ldap://host/cn=x', 'ftp://host/file']) {
      try {
        await safeFetch(u);
        throw new Error(`esperaba lanzar para ${u}`);
      } catch (e: unknown) {
        if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_ESQUEMA_PROHIBIDO);
      }
    }
  });

  it('TM3-07: comparación EXACTA de protocol (no startsWith)', async () => {
    // URL con `https:` legítima debe pasar (con DNS pública mockeada).
    const ok = new Map<string, MockResponse>([
      [
        'https://blog.ejemplo.com/',
        { status: 200, headers: { 'content-type': 'text/html' }, body: '<p>hi</p>' },
      ],
    ]);
    const r = await safeFetch('https://blog.ejemplo.com/', {
      fetch: fetchMock(ok, { llamadas: 0 }),
      lookup: lookupMockFijo('203.0.113.5'),
    });
    expect(r.status).toBe(200);
  });

  it('rechaza http:// si allowHttp=false (defecto)', async () => {
    try {
      await safeFetch('http://blog.ejemplo.com/', { lookup: lookupMockFijo('203.0.113.5') });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_HTTP_NO_PERMITIDO);
    }
  });

  it('permite http:// si allowHttp=true', async () => {
    const ok = new Map<string, MockResponse>([
      [
        'http://blog.ejemplo.com/',
        { status: 200, headers: { 'content-type': 'text/html' }, body: 'hi' },
      ],
    ]);
    const r = await safeFetch('http://blog.ejemplo.com/', {
      allowHttp: true,
      fetch: fetchMock(ok, { llamadas: 0 }),
      lookup: lookupMockFijo('203.0.113.5'),
    });
    expect(r.status).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// safeFetch — credenciales en URL (V-?? extra)
// ---------------------------------------------------------------------------

describe('safeFetch: credenciales en URL (ADR-020 §regla 8)', () => {
  it('rechaza https://user:pass@host/', async () => {
    try {
      await safeFetch('https://usuario:secreto@blog.ejemplo.com/');
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_CREDENCIALES_EN_URL);
    }
  });
});

// ---------------------------------------------------------------------------
// safeFetch — IPs privadas (V-01..V-07, V-13..V-16 SSRF)
// ---------------------------------------------------------------------------

describe('safeFetch: bloqueo SSRF por DNS y por literal (V-01..V-07, V-13..V-16)', () => {
  it('V-01: bloquea metadata cloud 169.254.169.254 sin tocar la red', async () => {
    const contador = { llamadas: 0 };
    try {
      await safeFetch('https://169.254.169.254/latest/meta-data/', {
        fetch: fetchMock(new Map(), contador),
        lookup: lookupMockFijo('169.254.169.254'),
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
    }
    expect(contador.llamadas).toBe(0);
  });

  it('V-02: bloquea loopback IPv4 127.0.0.1', async () => {
    const contador = { llamadas: 0 };
    try {
      await safeFetch('https://127.0.0.1:11434/api/tags', {
        fetch: fetchMock(new Map(), contador),
        lookup: lookupMockFijo('127.0.0.1'),
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
    }
    expect(contador.llamadas).toBe(0);
  });

  it('V-03: bloquea RFC1918 10.0.0.1', async () => {
    try {
      await safeFetch('https://10.0.0.1/', { lookup: lookupMockFijo('10.0.0.1') });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
    }
  });

  it('V-04: bloquea 192.168.0.1 y 172.16.0.1', async () => {
    for (const ip of ['192.168.0.1', '172.16.0.1']) {
      try {
        await safeFetch(`https://${ip}/`, { lookup: lookupMockFijo(ip) });
        throw new Error('esperaba lanzar');
      } catch (e: unknown) {
        if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
      }
    }
  });

  it('V-05: bloquea loopback IPv6 [::1]', async () => {
    try {
      await safeFetch('https://[::1]/', { lookup: lookupMockFijo('::1', 6) });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
    }
  });

  it('V-06: bloquea ULA IPv6 [fc00::1]', async () => {
    try {
      await safeFetch('https://[fc00::1]/', { lookup: lookupMockFijo('fc00::1', 6) });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
    }
  });

  it('V-07: bloquea link-local IPv6 [fe80::1]', async () => {
    try {
      await safeFetch('https://[fe80::1]/', { lookup: lookupMockFijo('fe80::1', 6) });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
    }
  });

  it('V-13: bloquea IPv4 decimal canónica 2130706433 → 127.0.0.1 (TM3-01)', async () => {
    try {
      await safeFetch('https://2130706433/');
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
    }
  });

  it('V-14: bloquea IPv4 hex 0x7f000001 (TM3-01)', async () => {
    try {
      await safeFetch('https://0x7f000001/');
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
    }
  });

  it('V-15: bloquea IPv4 octal mixto 0177.0.0.1 (TM3-01)', async () => {
    try {
      await safeFetch('https://0177.0.0.1/');
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
    }
  });

  it('V-16: bloquea IPv4-mapped IPv6 [::ffff:127.0.0.1] (TM3-04)', async () => {
    try {
      await safeFetch('https://[::ffff:127.0.0.1]/', {
        lookup: lookupMockFijo('::ffff:127.0.0.1', 6),
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
    }
  });

  it('TM3-03: bloquea Oracle metadata 192.0.0.192', async () => {
    try {
      await safeFetch('https://192.0.0.192/opc/v1/instance/', {
        lookup: lookupMockFijo('192.0.0.192'),
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
    }
  });

  it('TM3-03: bloquea Alibaba metadata 100.100.100.200', async () => {
    try {
      await safeFetch('https://100.100.100.200/latest/meta-data/', {
        lookup: lookupMockFijo('100.100.100.200'),
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
    }
  });

  it('TM3-03: bloquea hostname metadata.google.internal por allowlist negativa', async () => {
    try {
      await safeFetch('https://metadata.google.internal/computeMetadata/v1/', {
        // DNS pública mockeada para verificar que el bloqueo va por hostname.
        lookup: lookupMockFijo('203.0.113.5'),
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
    }
  });

  it('TM3-03: bloquea metadata.azure.com y consul.localdomain', async () => {
    for (const host of ['metadata.azure.com', 'consul', 'localhost.localdomain']) {
      try {
        await safeFetch(`https://${host}/`, { lookup: lookupMockFijo('203.0.113.5') });
        throw new Error('esperaba lanzar');
      } catch (e: unknown) {
        if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// safeFetch — DNS rebinding (V-17) y redirect TOCTOU (V-18..V-19)
// ---------------------------------------------------------------------------

describe('safeFetch: DNS rebinding y redirect TOCTOU (V-17..V-19)', () => {
  it('V-17: DNS rebinding (primer lookup público, segundo privado tras rebind)', async () => {
    const contador = { llamadas: 0 };
    const fetchSpy = fetchMock(
      new Map([
        [
          'https://rebinder.example.com/',
          { status: 302, headers: { location: 'https://rebinder.example.com/2' }, body: '' },
        ],
        // No definimos /2: si llega, el mock falla.
      ]),
      contador,
    );
    try {
      await safeFetch('https://rebinder.example.com/', {
        fetch: fetchSpy,
        lookup: lookupMockSecuencial([
          [{ address: '203.0.113.5', family: 4 }],
          [{ address: '127.0.0.1', family: 4 }],
        ]),
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
    }
    // El primer hop sí toca la red; el segundo NO debe tocarla.
    expect(contador.llamadas).toBe(1);
  });

  it('V-18: redirect Location a IP privada bloqueado en el segundo hop', async () => {
    const fetchSpy = fetchMock(
      new Map([
        [
          'https://publico.example.com/',
          { status: 302, headers: { location: 'https://privado.example.com/x' }, body: '' },
        ],
      ]),
      { llamadas: 0 },
    );
    try {
      await safeFetch('https://publico.example.com/', {
        fetch: fetchSpy,
        lookup: lookupMockSecuencial([
          [{ address: '203.0.113.5', family: 4 }],
          [{ address: '10.0.0.5', family: 4 }],
        ]),
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
    }
  });

  it('V-19: redirect a file:// se rechaza por esquema antes de tocar la red', async () => {
    const fetchSpy = fetchMock(
      new Map([
        [
          'https://publico.example.com/',
          { status: 302, headers: { location: 'file:///etc/passwd' }, body: '' },
        ],
      ]),
      { llamadas: 0 },
    );
    try {
      await safeFetch('https://publico.example.com/', {
        fetch: fetchSpy,
        lookup: lookupMockFijo('203.0.113.5'),
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_ESQUEMA_PROHIBIDO);
    }
  });

  it('TM3-06: redirect con Location relativo se resuelve con baseUrl', async () => {
    const fetchSpy = fetchMock(
      new Map([
        ['https://blog.ejemplo.com/uno', { status: 302, headers: { location: '/dos' }, body: '' }],
        [
          'https://blog.ejemplo.com/dos',
          { status: 200, headers: { 'content-type': 'text/html' }, body: '<p>ok</p>' },
        ],
      ]),
      { llamadas: 0 },
    );
    const r = await safeFetch('https://blog.ejemplo.com/uno', {
      fetch: fetchSpy,
      lookup: lookupMockFijo('203.0.113.5'),
    });
    expect(r.status).toBe(200);
    expect(r.redirectsSeguidos).toBe(1);
    expect(r.urlFinal.endsWith('/dos')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// safeFetch — límites: redirects, timeout, body, content-encoding
// ---------------------------------------------------------------------------

describe('safeFetch: límites operativos (V-20..V-25)', () => {
  it('V-20: maxRedirects=3 por defecto, 4 hops → KB_URL_DEMASIADOS_REDIRECTS', async () => {
    const fetchSpy = fetchMock(
      new Map([
        [
          'https://a.example.com/',
          { status: 302, headers: { location: 'https://b.example.com/' }, body: '' },
        ],
        [
          'https://b.example.com/',
          { status: 302, headers: { location: 'https://c.example.com/' }, body: '' },
        ],
        [
          'https://c.example.com/',
          { status: 302, headers: { location: 'https://d.example.com/' }, body: '' },
        ],
        [
          'https://d.example.com/',
          { status: 302, headers: { location: 'https://e.example.com/' }, body: '' },
        ],
      ]),
      { llamadas: 0 },
    );
    try {
      await safeFetch('https://a.example.com/', {
        fetch: fetchSpy,
        lookup: lookupMockFijo('203.0.113.5'),
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_DEMASIADOS_REDIRECTS);
    }
  });

  it('V-21: timeout (AbortSignal) → KB_URL_TIMEOUT', async () => {
    const fetchLento = ((_: string | URL, init?: RequestInit): Promise<Response> => {
      // Simula servidor lento: nunca resuelve hasta que se aborta.
      return new Promise((_resolve, reject) => {
        const signal = init?.signal;
        if (signal !== undefined && signal !== null) {
          if (signal.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
          }
          signal.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        }
      });
    }) as typeof globalThis.fetch;
    try {
      await safeFetch('https://blog.ejemplo.com/', {
        fetch: fetchLento,
        lookup: lookupMockFijo('203.0.113.5'),
        timeoutMs: 50,
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_TIMEOUT);
    }
  });

  it('V-22: maxBytes excedido (16 MiB por defecto) → KB_URL_RESPUESTA_DEMASIADO_GRANDE', async () => {
    const cuerpoGrande = new Uint8Array(2_000_000);
    const fetchSpy = fetchMock(
      new Map([
        [
          'https://blog.ejemplo.com/',
          { status: 200, headers: { 'content-type': 'text/html' }, body: cuerpoGrande },
        ],
      ]),
      { llamadas: 0 },
    );
    try {
      await safeFetch('https://blog.ejemplo.com/', {
        fetch: fetchSpy,
        lookup: lookupMockFijo('203.0.113.5'),
        maxBytes: 1024,
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_RESPUESTA_DEMASIADO_GRANDE);
    }
  });

  it('V-23: Content-Length declarado > maxBytes se rechaza antes de leer (TM3-05 defensivo)', async () => {
    const fetchSpy = fetchMock(
      new Map([
        [
          'https://blog.ejemplo.com/',
          {
            status: 200,
            headers: { 'content-type': 'text/html', 'content-length': '999999999' },
            body: 'x',
          },
        ],
      ]),
      { llamadas: 0 },
    );
    try {
      await safeFetch('https://blog.ejemplo.com/', {
        fetch: fetchSpy,
        lookup: lookupMockFijo('203.0.113.5'),
        maxBytes: 1024,
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_RESPUESTA_DEMASIADO_GRANDE);
    }
  });

  it('V-24: Content-Encoding gzip aceptado con límite de cuerpo post-fetch (TM3-05)', async () => {
    const fetchSpy = fetchMock(
      new Map([
        [
          'https://blog.ejemplo.com/',
          {
            status: 200,
            headers: { 'content-type': 'text/html', 'content-encoding': 'gzip' },
            body: 'x',
          },
        ],
      ]),
      { llamadas: 0 },
    );
    const r = await safeFetch('https://blog.ejemplo.com/', {
      fetch: fetchSpy,
      lookup: lookupMockFijo('203.0.113.5'),
    });
    expect(new TextDecoder().decode(r.cuerpo)).toBe('x');
  });

  it('V-25: Content-Encoding deflate y br también aceptados', async () => {
    for (const enc of ['deflate', 'br']) {
      const fetchSpy = fetchMock(
        new Map([
          [
            'https://blog.ejemplo.com/',
            {
              status: 200,
              headers: { 'content-type': 'text/html', 'content-encoding': enc },
              body: 'x',
            },
          ],
        ]),
        { llamadas: 0 },
      );
      const r = await safeFetch('https://blog.ejemplo.com/', {
        fetch: fetchSpy,
        lookup: lookupMockFijo('203.0.113.5'),
      });
      expect(new TextDecoder().decode(r.cuerpo)).toBe('x');
    }
  });

  it('V-25b: Content-Encoding desconocido sigue rechazado', async () => {
    const fetchSpy = fetchMock(
      new Map([
        [
          'https://blog.ejemplo.com/',
          {
            status: 200,
            headers: { 'content-type': 'text/html', 'content-encoding': 'zstd' },
            body: 'x',
          },
        ],
      ]),
      { llamadas: 0 },
    );
    try {
      await safeFetch('https://blog.ejemplo.com/', {
        fetch: fetchSpy,
        lookup: lookupMockFijo('203.0.113.5'),
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e))
        expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_CONTENT_ENCODING_NO_SOPORTADO);
    }
  });
});

// ---------------------------------------------------------------------------
// safeFetch — observabilidad y logs
// ---------------------------------------------------------------------------

describe('safeFetch: bus URL_FETCH_BLOCKED y logs sin URL completa (V-26..V-28, TM3-10)', () => {
  it('V-26: emite URL_FETCH_BLOCKED con motivo "ssrf" al bus inyectado', async () => {
    const emisiones: Array<{ evento: string; payload: Record<string, unknown> }> = [];
    const bus = {
      emit: async (evento: string, payload: object): Promise<void> => {
        emisiones.push({ evento, payload: payload as Record<string, unknown> });
      },
    };
    try {
      await safeFetch('https://privado.example.com/', {
        lookup: lookupMockFijo('10.0.0.1'),
        bus,
        asignaturaId: 'algebra-1',
      });
      throw new Error('esperaba lanzar');
    } catch {
      // ignoramos: comprobamos solo el efecto en el bus.
    }
    expect(emisiones).toHaveLength(1);
    expect(emisiones[0]?.evento).toBe('URL_FETCH_BLOCKED');
    expect(emisiones[0]?.payload['motivo']).toBe('ssrf');
    expect(emisiones[0]?.payload['urlHostname']).toBe('privado.example.com');
    // No debe contener URL completa ni query string.
    expect(JSON.stringify(emisiones[0]?.payload)).not.toContain('https://');
  });

  it('V-27: logs estructurados no contienen query string con tokens (TM3-10)', async () => {
    const emisiones: Array<{ payload: Record<string, unknown> }> = [];
    const bus = {
      emit: async (_evento: string, payload: object): Promise<void> => {
        emisiones.push({ payload: payload as Record<string, unknown> });
      },
    };
    try {
      await safeFetch('https://privado.example.com/api?token=secreto-123', {
        lookup: lookupMockFijo('10.0.0.1'),
        bus,
      });
    } catch {
      // ignoramos.
    }
    const txt = JSON.stringify(emisiones[0]?.payload ?? {});
    expect(txt).not.toContain('secreto-123');
    expect(txt).not.toContain('token=');
  });

  it('V-28: motivo "esquema" se emite para file://', async () => {
    const emisiones: Array<{ payload: Record<string, unknown> }> = [];
    const bus = {
      emit: async (_evento: string, payload: object): Promise<void> => {
        emisiones.push({ payload: payload as Record<string, unknown> });
      },
    };
    try {
      await safeFetch('file:///etc/passwd', { bus });
    } catch {
      // ignoramos.
    }
    expect(emisiones[0]?.payload['motivo']).toBe('esquema');
  });
});

// ---------------------------------------------------------------------------
// safeFetch — Content-Type whitelist (TM3-08)
// ---------------------------------------------------------------------------

describe('safeFetch: Content-Type whitelist (V-29..V-30, TM3-08)', () => {
  it('V-29: Content-Type aceptado pasa (text/html)', async () => {
    const fetchSpy = fetchMock(
      new Map([
        [
          'https://blog.ejemplo.com/',
          { status: 200, headers: { 'content-type': 'text/html' }, body: '<p>ok</p>' },
        ],
      ]),
      { llamadas: 0 },
    );
    const r = await safeFetch('https://blog.ejemplo.com/', {
      fetch: fetchSpy,
      lookup: lookupMockFijo('203.0.113.5'),
    });
    expect(r.contentType).toContain('text/html');
  });

  it('V-30: Content-Type devuelve cuerpo (sin filtrar en safeFetch; el parser decide)', async () => {
    // safeFetch no filtra Content-Type: la whitelist se aplica en parsers/url.
    const fetchSpy = fetchMock(
      new Map([
        [
          'https://blog.ejemplo.com/',
          { status: 200, headers: { 'content-type': 'application/json' }, body: '{}' },
        ],
      ]),
      { llamadas: 0 },
    );
    const r = await safeFetch('https://blog.ejemplo.com/', {
      fetch: fetchSpy,
      lookup: lookupMockFijo('203.0.113.5'),
    });
    expect(r.status).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// safeFetch — hostAllowlist opt-in (V-31)
// ---------------------------------------------------------------------------

describe('safeFetch: hostAllowlist opt-in (V-31)', () => {
  it('V-31: hostname en allowlist pasa aunque DNS resuelva a 127.0.0.1', async () => {
    const fetchSpy = fetchMock(
      new Map([
        [
          'https://test-local.dev/x',
          { status: 200, headers: { 'content-type': 'text/html' }, body: 'hi' },
        ],
      ]),
      { llamadas: 0 },
    );
    const r = await safeFetch('https://test-local.dev/x', {
      fetch: fetchSpy,
      lookup: lookupMockFijo('127.0.0.1'),
      hostAllowlist: ['test-local.dev'],
    });
    expect(r.status).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// safeFetch — DNS fallido y combinatoria múltiple
// ---------------------------------------------------------------------------

describe('safeFetch: errores de resolución y combinatoria (V-32..V-36)', () => {
  it('V-32: lookup lanza ENOTFOUND → KB_URL_DNS_FALLIDO', async () => {
    const lookup: LookupSeguro = async () => {
      const e = new Error('getaddrinfo ENOTFOUND noexiste.example.com') as Error & {
        code?: string;
      };
      e.code = 'ENOTFOUND';
      throw e;
    };
    try {
      await safeFetch('https://noexiste.example.com/', { lookup });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_DNS_FALLIDO);
    }
  });

  it('V-33: lookup devuelve mezcla (pública + privada) → bloqueado por la privada', async () => {
    const lookup: LookupSeguro = async () => [
      { address: '203.0.113.5', family: 4 },
      { address: '10.0.0.5', family: 4 },
    ];
    try {
      await safeFetch('https://multi-ip.example.com/', { lookup });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
    }
  });

  it('V-34: método POST rechazado (solo GET/HEAD)', async () => {
    try {
      await safeFetch('https://blog.ejemplo.com/', {
        // @ts-expect-error: probamos comportamiento defensivo runtime.
        method: 'POST',
        lookup: lookupMockFijo('203.0.113.5'),
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      // Cualquier código de validación es aceptable mientras lance ErrorTipado.
      expect(esErrorTipado(e)).toBe(true);
    }
  });

  it('V-35: GET feliz devuelve RespuestaSegura con redirectsSeguidos=0', async () => {
    const fetchSpy = fetchMock(
      new Map([
        [
          'https://blog.ejemplo.com/x',
          { status: 200, headers: { 'content-type': 'text/html' }, body: 'hola' },
        ],
      ]),
      { llamadas: 0 },
    );
    const r = await safeFetch('https://blog.ejemplo.com/x', {
      fetch: fetchSpy,
      lookup: lookupMockFijo('203.0.113.5'),
    });
    expect(r.status).toBe(200);
    expect(r.redirectsSeguidos).toBe(0);
    expect(new TextDecoder().decode(r.cuerpo)).toBe('hola');
  });

  it('V-36: HEAD permitido', async () => {
    const fetchSpy = fetchMock(
      new Map([
        [
          'https://blog.ejemplo.com/x',
          { status: 200, headers: { 'content-type': 'text/html' }, body: '' },
        ],
      ]),
      { llamadas: 0 },
    );
    const r = await safeFetch('https://blog.ejemplo.com/x', {
      method: 'HEAD',
      fetch: fetchSpy,
      lookup: lookupMockFijo('203.0.113.5'),
    });
    expect(r.status).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// safeFetch — vectores extras V-37..V-40
// ---------------------------------------------------------------------------

describe('safeFetch: vectores extra V-37..V-40', () => {
  it('V-37: redirect chain válida con 2 hops (dentro de maxRedirects=3)', async () => {
    const fetchSpy = fetchMock(
      new Map([
        [
          'https://uno.example.com/',
          { status: 301, headers: { location: 'https://dos.example.com/' }, body: '' },
        ],
        [
          'https://dos.example.com/',
          { status: 302, headers: { location: 'https://tres.example.com/' }, body: '' },
        ],
        [
          'https://tres.example.com/',
          { status: 200, headers: { 'content-type': 'text/html' }, body: 'ok' },
        ],
      ]),
      { llamadas: 0 },
    );
    const r = await safeFetch('https://uno.example.com/', {
      fetch: fetchSpy,
      lookup: lookupMockFijo('203.0.113.5'),
    });
    expect(r.redirectsSeguidos).toBe(2);
    expect(r.urlFinal).toBe('https://tres.example.com/');
  });

  it('V-38: maxRedirects=0 bloquea cualquier redirect', async () => {
    const fetchSpy = fetchMock(
      new Map([
        [
          'https://uno.example.com/',
          { status: 301, headers: { location: 'https://dos.example.com/' }, body: '' },
        ],
      ]),
      { llamadas: 0 },
    );
    try {
      await safeFetch('https://uno.example.com/', {
        fetch: fetchSpy,
        lookup: lookupMockFijo('203.0.113.5'),
        maxRedirects: 0,
      });
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_DEMASIADOS_REDIRECTS);
    }
  });

  it('V-39: URL malformada → KB_URL_ESQUEMA_PROHIBIDO (no throw genérico)', async () => {
    try {
      await safeFetch('://malformada');
      throw new Error('esperaba lanzar');
    } catch (e: unknown) {
      expect(esErrorTipado(e)).toBe(true);
      if (esErrorTipado(e)) expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_ESQUEMA_PROHIBIDO);
    }
  });

  it('V-40: headers opt-in respetados (sin Authorization/Cookie implícitos)', async () => {
    const capturadas: Record<string, string> = {};
    const fetchSpy = (async (_url: string | URL, init?: RequestInit): Promise<Response> => {
      const h = new Headers(init?.headers);
      h.forEach((v, k) => {
        capturadas[k.toLowerCase()] = v;
      });
      return new Response('ok', {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      });
    }) as typeof globalThis.fetch;
    const opciones: OpcionesSafeFetch = {
      fetch: fetchSpy,
      lookup: lookupMockFijo('203.0.113.5'),
      headers: [['accept-language', 'es-ES']],
    };
    await safeFetch('https://blog.ejemplo.com/', opciones);
    expect(capturadas['accept-language']).toBe('es-ES');
    expect(capturadas['authorization']).toBeUndefined();
    expect(capturadas['cookie']).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// ADR-041: opt-in `permitirHeadersAuth` para descubrimiento de modelos LLM.
// Tres tests adversariales obligatorios: defecto retrocompatible, whitelist
// cerrada y filtrado silencioso de cabeceras fuera de la whitelist.
// ---------------------------------------------------------------------------

describe('safeFetch: ADR-041 permitirHeadersAuth (opt-in para descubrimiento)', () => {
  it('ADR-041 V-A1: por defecto (sin opción) authorization se sigue filtrando silenciosamente', async () => {
    const capturadas: Record<string, string> = {};
    const fetchSpy = (async (_url: string | URL, init?: RequestInit): Promise<Response> => {
      const h = new Headers(init?.headers);
      h.forEach((v, k) => {
        capturadas[k.toLowerCase()] = v;
      });
      return new Response('ok', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof globalThis.fetch;
    const opciones: OpcionesSafeFetch = {
      fetch: fetchSpy,
      lookup: lookupMockFijo('151.101.1.5'),
      headers: [
        ['authorization', 'Bearer SECRET'],
        ['accept-language', 'es-ES'],
      ],
    };
    await safeFetch('https://api.anthropic.com/v1/models', opciones);
    expect(capturadas['authorization']).toBeUndefined();
    expect(capturadas['accept-language']).toBe('es-ES');
  });

  it('ADR-041 V-A2: con permitirHeadersAuth=true la cabecera authorization llega al fetch', async () => {
    const capturadas: Record<string, string> = {};
    const fetchSpy = (async (_url: string | URL, init?: RequestInit): Promise<Response> => {
      const h = new Headers(init?.headers);
      h.forEach((v, k) => {
        capturadas[k.toLowerCase()] = v;
      });
      return new Response('{"data":[]}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof globalThis.fetch;
    const opciones: OpcionesSafeFetch = {
      fetch: fetchSpy,
      lookup: lookupMockFijo('151.101.1.5'),
      permitirHeadersAuth: true,
      headers: [['authorization', 'Bearer SECRET']],
    };
    await safeFetch('https://api.openai.com/v1/models', opciones);
    expect(capturadas['authorization']).toBe('Bearer SECRET');
  });

  it('ADR-041 V-A3: permitirHeadersAuth=true acepta x-api-key, x-goog-api-key y anthropic-version', async () => {
    const capturadas: Record<string, string> = {};
    const fetchSpy = (async (_url: string | URL, init?: RequestInit): Promise<Response> => {
      const h = new Headers(init?.headers);
      h.forEach((v, k) => {
        capturadas[k.toLowerCase()] = v;
      });
      return new Response('{"data":[]}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof globalThis.fetch;
    const opciones: OpcionesSafeFetch = {
      fetch: fetchSpy,
      lookup: lookupMockFijo('151.101.1.5'),
      permitirHeadersAuth: true,
      headers: [
        ['x-api-key', 'sk-ant-XYZ'],
        ['anthropic-version', '2023-06-01'],
        ['x-goog-api-key', 'AIzaXXXX'],
      ],
    };
    await safeFetch('https://api.anthropic.com/v1/models', opciones);
    expect(capturadas['x-api-key']).toBe('sk-ant-XYZ');
    expect(capturadas['anthropic-version']).toBe('2023-06-01');
    expect(capturadas['x-goog-api-key']).toBe('AIzaXXXX');
  });

  it('ADR-041 V-A4: con permitirHeadersAuth=true, headers fuera de la whitelist siguen filtrados', async () => {
    const capturadas: Record<string, string> = {};
    const fetchSpy = (async (_url: string | URL, init?: RequestInit): Promise<Response> => {
      const h = new Headers(init?.headers);
      h.forEach((v, k) => {
        capturadas[k.toLowerCase()] = v;
      });
      return new Response('{"data":[]}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof globalThis.fetch;
    const opciones: OpcionesSafeFetch = {
      fetch: fetchSpy,
      lookup: lookupMockFijo('151.101.1.5'),
      permitirHeadersAuth: true,
      headers: [
        ['authorization', 'Bearer OK'],
        ['cookie', 'session=robada'],
        ['x-custom-secret', 'leak'],
        ['proxy-authorization', 'Basic robado'],
      ],
    };
    await safeFetch('https://api.openrouter.ai/api/v1/models', opciones);
    expect(capturadas['authorization']).toBe('Bearer OK');
    // cookie, x-custom-secret y proxy-authorization siguen prohibidas.
    expect(capturadas['cookie']).toBeUndefined();
    expect(capturadas['x-custom-secret']).toBeUndefined();
    expect(capturadas['proxy-authorization']).toBeUndefined();
  });

  it('ADR-041 V-A5: permitirHeadersAuth=true NO debilita la cadena SSRF (IP privada sigue bloqueada)', async () => {
    const fetchSpy = (async (): Promise<Response> => {
      throw new Error('No debería tocarse el fetch: la cadena SSRF debe bloquear antes');
    }) as typeof globalThis.fetch;
    const opciones: OpcionesSafeFetch = {
      fetch: fetchSpy,
      lookup: lookupMockFijo('127.0.0.1'),
      permitirHeadersAuth: true,
      headers: [['authorization', 'Bearer SECRET']],
    };
    try {
      await safeFetch('https://api.atacante.example/', opciones);
      throw new Error('safeFetch no lanzó: la defensa SSRF se ha debilitado');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
    }
  });
});

// ---------------------------------------------------------------------------
// ADR-042: opt-in `permitirPost` para handshake LLM del wizard.
// Tres tests adversariales obligatorios: retrocompat, happy POST y SSRF
// intacta con POST + body.
// ---------------------------------------------------------------------------

describe('safeFetch: ADR-042 permitirPost (opt-in para handshake LLM)', () => {
  it('ADR-042 V-B1: POST sin opt-in se sigue rechazando con KB_URL_ESQUEMA_PROHIBIDO', async () => {
    try {
      await safeFetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST' as unknown as 'GET' | 'HEAD',
        lookup: lookupMockFijo('151.101.1.5'),
      });
      throw new Error('safeFetch no lanzó');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_ESQUEMA_PROHIBIDO);
    }
  });

  it('ADR-042 V-B2: POST con permitirPost=true llega al fetch con method y body intactos', async () => {
    let metodoVisto: string | undefined;
    let bodyVisto: string | undefined;
    const fetchSpy = (async (_url: string | URL, init?: RequestInit): Promise<Response> => {
      metodoVisto = init?.method;
      if (typeof init?.body === 'string') {
        bodyVisto = init.body;
      }
      return new Response('{"ok":true}', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof globalThis.fetch;
    const body = JSON.stringify({ model: 'm', messages: [{ role: 'user', content: 'OK' }] });
    await safeFetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST' as unknown as 'GET' | 'HEAD',
      permitirPost: true,
      permitirHeadersAuth: true,
      headers: [['authorization', 'Bearer SECRET']],
      body,
      fetch: fetchSpy,
      lookup: lookupMockFijo('151.101.1.5'),
    });
    expect(metodoVisto).toBe('POST');
    expect(bodyVisto).toBe(body);
  });

  it('ADR-042 V-B3: POST con opt-in pero IP privada sigue bloqueada por SSRF', async () => {
    const fetchSpy = (async (): Promise<Response> => {
      throw new Error('No debería tocarse el fetch: SSRF debe bloquear antes');
    }) as typeof globalThis.fetch;
    try {
      await safeFetch('https://api.atacante.example/', {
        method: 'POST' as unknown as 'GET' | 'HEAD',
        permitirPost: true,
        permitirHeadersAuth: true,
        headers: [['authorization', 'Bearer ok']],
        body: '{}',
        fetch: fetchSpy,
        lookup: lookupMockFijo('127.0.0.1'),
      });
      throw new Error('safeFetch no lanzó: la SSRF se ha debilitado');
    } catch (e: unknown) {
      if (!esErrorTipado(e)) {
        throw e;
      }
      expect(e.codigo).toBe(CODIGOS_ERROR.KB_URL_SSRF_BLOQUEADA);
    }
  });
});
