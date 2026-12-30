import { openDatabase, DEFAULT_DB_PATH } from './db.mjs';
import { route, ApiError } from './api.mjs';

/**
 * Create a connect-style request handler for the KitchenMRP JSON API.
 * Mounted at /api by Vite (dev + preview), or at any prefix of your choice.
 */
export function createApiHandler({ dbPath = DEFAULT_DB_PATH, database } = {}) {
  const db = database ?? openDatabase(dbPath);

  return async function handleApi(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-KitchenMRP-Role');
    res.setHeader('Access-Control-Max-Age', '86400');
    if ((req.method ?? '').toUpperCase() === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }
    try {
      await route(db, req, res);
    } catch (error) {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (error instanceof ApiError) {
        sendJson(res, error.status, { error: error.message });
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('UNIQUE constraint failed')) {
        sendJson(res, 409, { error: 'A record with this code already exists.' });
        return;
      }
      if (message.includes('FOREIGN KEY constraint failed')) {
        sendJson(res, 409, { error: 'This record is used by a recipe and cannot be removed.' });
        return;
      }
      if (message.includes('CHECK constraint failed')) {
        sendJson(res, 400, { error: 'A value is outside the allowed range.' });
        return;
      }
      console.error('[KitchenMRP API]', error);
      sendJson(res, 500, { error: 'Something went wrong on the server. Try again.' });
    }
  };
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}
