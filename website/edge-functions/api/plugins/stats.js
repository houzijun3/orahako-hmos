const STATS_KEY = 'plugin-registry:stats:v1';
const MAX_STATS_BYTES = 128 * 1024;
const ISO_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function jsonHeaders(cacheControl = 'no-store') {
  return {
    'content-type': 'application/json;charset=utf-8',
    'Cache-Control': cacheControl,
    'Access-Control-Allow-Origin': '*',
  };
}

function jsonResponse(payload, status = 200, cacheControl = 'no-store') {
  return new Response(JSON.stringify(payload), {
    status,
    headers: jsonHeaders(cacheControl),
  });
}

function getKV(env) {
  return env?.STATS_KV ?? globalThis?.STATS_KV;
}

function getRegistryToken(env) {
  const token = env?.REGISTRY_TOKEN ?? globalThis?.REGISTRY_TOKEN;
  return typeof token === 'string' && token.length > 0 ? token : '';
}

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function extractBearerToken(request) {
  const header = request.headers.get('Authorization') || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

function isNonNegativeInt(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validateStats(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return 'Request body must be a JSON object';
  }
  if (body.schemaVersion !== 1) {
    return 'schemaVersion must be 1';
  }
  if (typeof body.updatedAt !== 'string' || body.updatedAt.trim().length === 0) {
    return 'updatedAt must be a non-empty string';
  }
  if (
    body.lastCompletedDay !== undefined &&
    (typeof body.lastCompletedDay !== 'string' || !ISO_DAY_PATTERN.test(body.lastCompletedDay))
  ) {
    return 'lastCompletedDay must be YYYY-MM-DD';
  }
  if (!body.plugins || typeof body.plugins !== 'object' || Array.isArray(body.plugins)) {
    return 'plugins must be a JSON object';
  }
  for (const [id, entry] of Object.entries(body.plugins)) {
    if (!id.trim()) {
      return 'plugin id must be non-empty';
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return `plugins["${id}"] must be a JSON object`;
    }
    if (!isNonNegativeInt(entry.downloadsTotal)) {
      return `plugins["${id}"].downloadsTotal must be a non-negative integer`;
    }
    if (!isNonNegativeInt(entry.downloads7d)) {
      return `plugins["${id}"].downloads7d must be a non-negative integer`;
    }
    if (!isNonNegativeInt(entry.downloads30d)) {
      return `plugins["${id}"].downloads30d must be a non-negative integer`;
    }
  }
  return '';
}

function internalErrorResponse(err) {
  console.error('[api/plugins/stats]', err instanceof Error ? err.message : err);
  return jsonResponse({ error: 'Internal server error' }, 500);
}

export async function onRequestGet({ env }) {
  try {
    const kv = getKV(env);
    if (!kv) {
      return jsonResponse({ error: 'KV not configured' }, 503);
    }

    const stats = await kv.get(STATS_KEY);
    if (stats === null || stats === undefined) {
      return jsonResponse({ error: 'No plugin stats published' }, 404);
    }

    return new Response(stats, {
      headers: jsonHeaders('public, max-age=300'),
    });
  } catch (err) {
    return internalErrorResponse(err);
  }
}

export async function onRequestPut({ request, env }) {
  try {
    const kv = getKV(env);
    if (!kv) {
      return jsonResponse({ error: 'KV not configured' }, 503);
    }

    const expectedToken = getRegistryToken(env);
    if (!expectedToken) {
      return jsonResponse({ error: 'Registry sync not configured' }, 403);
    }

    const providedToken = extractBearerToken(request);
    if (!constantTimeEqual(providedToken, expectedToken)) {
      return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: 'Invalid JSON body' }, 400);
    }

    const validationError = validateStats(body);
    if (validationError) {
      return jsonResponse({ error: validationError }, 400);
    }

    const serialized = JSON.stringify(body);
    const bytes = new TextEncoder().encode(serialized).byteLength;
    if (bytes > MAX_STATS_BYTES) {
      return jsonResponse({ error: 'Plugin stats payload exceeds 128 KiB' }, 413);
    }

    await kv.put(STATS_KEY, serialized);

    return jsonResponse({
      ok: true,
      updatedAt: body.updatedAt,
      plugins: Object.keys(body.plugins).length,
      bytes,
    });
  } catch (err) {
    return internalErrorResponse(err);
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '86400',
    },
  });
}
