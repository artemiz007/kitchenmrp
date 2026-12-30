/**
 * KitchenMRP API on Cloudflare Workers.
 *
 * All data lives in one SQLite-backed Durable Object (class KitchenLedger).
 * The Durable Object SQL API is synchronous, so the existing API logic in
 * server/api.mjs runs with a small database adapter instead of node:sqlite.
 */
import { route, ApiError } from '../server/api.mjs';
import { SCHEMA } from '../server/schema.mjs';
import { seedDatabase } from '../server/seed.mjs';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-KitchenMRP-Role',
  'Access-Control-Max-Age': '86400',
};

/** Adapter that makes Durable Object SQL storage look like node:sqlite. */
function createDatabase(storage) {
  const sql = storage.sql;

  function lastInsertRowId() {
    const rows = sql.exec('SELECT last_insert_rowid() AS id').toArray();
    return rows.length ? rows[0].id : 0;
  }

  return {
    prepare(query) {
      return {
        all: (...params) => sql.exec(query, ...params).toArray(),
        get: (...params) => {
          const rows = sql.exec(query, ...params).toArray();
          return rows.length ? rows[0] : undefined;
        },
        run: (...params) => {
          const cursor = sql.exec(query, ...params);
          return { changes: cursor.rowsWritten, lastInsertRowid: lastInsertRowId() };
        },
      };
    },
    exec(statement) {
      const text = String(statement).trim().toLowerCase();
      // Transactions are handled by storage.transactionSync(); PRAGMA is not needed here.
      if (
        text.startsWith('begin') ||
        text.startsWith('commit') ||
        text.startsWith('rollback') ||
        text.startsWith('pragma foreign_keys')
      ) {
        return;
      }
      sql.exec(statement);
    },
    transactionSync(fn) {
      return storage.transactionSync(fn);
    },
  };
}

function initDatabase(storage) {
  const db = createDatabase(storage);
  storage.sql.exec(SCHEMA);
  const row = db.prepare('SELECT COUNT(*) AS count FROM Raw_Materials').get();
  if (Number(row.count) === 0) {
    storage.transactionSync(() => seedDatabase(db));
  }
  return db;
}

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function errorResponse(error) {
  if (error instanceof ApiError) return jsonResponse(error.status, { error: error.message });
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('UNIQUE constraint failed')) {
    return jsonResponse(409, { error: 'A record with this code already exists.' });
  }
  if (message.includes('FOREIGN KEY constraint failed')) {
    return jsonResponse(409, { error: 'This record is used by a recipe and cannot be removed.' });
  }
  if (message.includes('CHECK constraint failed')) {
    return jsonResponse(400, { error: 'A value is outside the allowed range.' });
  }
  console.error('[KitchenMRP API]', error);
  return jsonResponse(500, { error: 'Something went wrong on the server. Try again.' });
}

async function handleApiRequest(db, request) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const bodyBytes =
    request.method === 'GET' || request.method === 'HEAD'
      ? new Uint8Array(0)
      : new Uint8Array(await request.arrayBuffer());

  const headers = {};
  request.headers.forEach((value, key) => {
    headers[key.toLowerCase()] = value;
  });

  const req = {
    method: request.method,
    url: request.url,
    headers,
    on(event, callback) {
      if (event === 'data' && bodyBytes.byteLength > 0) {
        queueMicrotask(() => callback(bodyBytes));
      } else if (event === 'end') {
        queueMicrotask(() => callback());
      }
    },
  };

  const responseHeaders = {};
  const res = {
    statusCode: 200,
    headersSent: false,
    body: '',
    setHeader(key, value) {
      responseHeaders[String(key).toLowerCase()] = String(value);
    },
    end(chunk) {
      this.headersSent = true;
      this.body = chunk === undefined || chunk === null ? '' : String(chunk);
    },
  };

  try {
    await route(db, req, res);
  } catch (error) {
    if (res.headersSent) {
      return new Response(res.body, {
        status: res.statusCode,
        headers: { ...CORS_HEADERS, ...responseHeaders },
      });
    }
    return errorResponse(error);
  }

  return new Response(res.body, {
    status: res.statusCode,
    headers: { ...CORS_HEADERS, ...responseHeaders },
  });
}

export class KitchenLedger {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.db = initDatabase(ctx.storage);
  }

  async fetch(request) {
    return handleApiRequest(this.db, request);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const id = env.LEDGER.idFromName('main');
      const stub = env.LEDGER.get(id);
      return stub.fetch(request);
    }
    if (url.pathname === '/' || url.pathname === '') {
      return jsonResponse(200, { ok: true, service: 'kitchenmrp-api', health: '/api/health' });
    }
    return jsonResponse(404, { error: 'Not found.' });
  },
};
