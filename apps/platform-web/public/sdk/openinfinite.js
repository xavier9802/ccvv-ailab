/* OpenInfinite Browser App SDK (V1.2.0) — zero external dependencies.
 * Load via `<script src="/sdk/openinfinite.js"></script>` inside any OpenInfinite plugin.
 *
 * Usage:
 *   const oi = OpenInfinite.createClient(); // auto-detects slug from /apps/<slug>/...
 *   const session = await oi.auth.me();
 *   const reply = await oi.ai.chat([{ role: 'user', content: 'Hello!' }]);
 *   await oi.ai.stream([{ role: 'user', content: 'Stream me' }], (delta) => console.log(delta));
 *   const notes = oi.db.collection('notes');
 *   const doc = await notes.create({ title: 'First note' });
 *   const uploaded = await oi.files.upload(fileInput.files[0]);
 */
(function (root) {
  'use strict';

  function detectAppSlug() {
    if (typeof window === 'undefined' || !window.location) return '';
    var m = window.location.pathname.match(/^\/apps\/([a-z][a-z0-9-]{1,39})(?:\/|$)/);
    return m ? m[1] : '';
  }

  function encodeQs(params) {
    var usp = new URLSearchParams();
    Object.keys(params || {}).forEach(function (k) {
      var v = params[k];
      if (v !== undefined && v !== null && v !== '') usp.set(k, String(v));
    });
    var s = usp.toString();
    return s ? '?' + s : '';
  }

  function createError(message, status, code, body) {
    var err = new Error(message || code || 'OPENINFINITE_SDK_ERROR');
    err.status = status || 0;
    err.code = code || 'OPENINFINITE_SDK_ERROR';
    err.body = body;
    return err;
  }

  function createClient(options) {
    var opts = options || {};
    var app = (opts.app || detectAppSlug() || '').trim();
    if (!app) {
      throw createError('Missing OpenInfinite app slug (pass { app: "<slug>" } or host under /apps/<slug>/)', 0, 'APP_SLUG_REQUIRED');
    }
    var baseOrigin = typeof opts.origin === 'string' ? opts.origin.replace(/\/+$/, '') : '';

    async function requestJson(path, init) {
      var reqInit = Object.assign({ credentials: 'same-origin', cache: 'no-store' }, init || {});
      var headers = new Headers(reqInit.headers || {});
      headers.set('X-OpenInfinite-App', app);
      if (reqInit.body && typeof reqInit.body === 'string' && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      reqInit.headers = headers;
      var res = await fetch(baseOrigin + path, reqInit);
      var text = await res.text();
      var data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!res.ok) {
        var code = (data && (typeof data.error === 'string' ? data.error : data.error && data.error.code)) || ('HTTP_' + res.status);
        var msg = (data && data.error && data.error.message) || code;
        throw createError(msg, res.status, code, data);
      }
      return data;
    }

    var auth = {
      me: function () {
        return requestJson('/api/app-sdk/me' + encodeQs({ app: app }), { method: 'GET' });
      },
      loginUrl: function (returnTo) {
        var target = returnTo || (typeof window !== 'undefined' ? window.location.pathname + window.location.search : '/apps/' + app + '/');
        return baseOrigin + '/api/identity/login' + encodeQs({ returnTo: target });
      },
    };

    var ai = {
      models: function () {
        return requestJson('/api/ai/browser/v1/models' + encodeQs({ app: app }), { method: 'GET' });
      },
      chat: function (messages, chatOpts) {
        var o = chatOpts || {};
        var body = Object.assign({}, o, {
          model: o.model || 'default',
          messages: messages,
          stream: false,
        });
        return requestJson('/api/ai/browser/v1/chat/completions', {
          method: 'POST',
          body: JSON.stringify(body),
        });
      },
      embeddings: function (input, embOpts) {
        var o = embOpts || {};
        var body = Object.assign({}, o, {
          model: o.model || 'embedding',
          input: input,
        });
        return requestJson('/api/ai/browser/v1/embeddings', {
          method: 'POST',
          body: JSON.stringify(body),
        });
      },
      stream: async function (messages, onDelta, streamOpts) {
        var o = streamOpts || {};
        var signal = o.signal;
        var payload = Object.assign({}, o, {
          model: o.model || 'default',
          messages: messages,
          stream: true,
        });
        delete payload.signal;

        var res = await fetch(baseOrigin + '/api/ai/browser/v1/chat/completions', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          signal: signal,
          headers: {
            'Content-Type': 'application/json',
            Accept: 'text/event-stream',
            'X-OpenInfinite-App': app,
          },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          var errData = await res.json().catch(function () { return null; });
          var code = (errData && (typeof errData.error === 'string' ? errData.error : errData.error && errData.error.code)) || ('HTTP_' + res.status);
          throw createError(code, res.status, code, errData);
        }
        if (!res.body) return { content: '', model: res.headers.get('X-Ailab-Ai-Model') || payload.model };

        var reader = res.body.getReader();
        var decoder = new TextDecoder('utf-8');
        var buf = '';
        var full = '';
        var model = res.headers.get('X-Ailab-Ai-Model') || payload.model;

        while (true) {
          var step = await reader.read();
          if (step.done) break;
          buf += decoder.decode(step.value, { stream: true });
          var lines = buf.split('\n');
          buf = lines.pop() || '';
          for (var i = 0; i < lines.length; i++) {
            var line = lines[i].trim();
            if (!line.startsWith('data:')) continue;
            var raw = line.slice(5).trim();
            if (!raw || raw === '[DONE]') continue;
            try {
              var parsed = JSON.parse(raw);
              if (parsed.model) model = parsed.model;
              var delta = parsed.choices && parsed.choices[0] && parsed.choices[0].delta && parsed.choices[0].delta.content;
              if (typeof delta === 'string' && delta.length > 0) {
                full += delta;
                if (typeof onDelta === 'function') onDelta(delta, parsed);
              }
            } catch {
              // Ignore non-JSON keepalive comments
            }
          }
        }
        return { content: full, model: model };
      },
    };

    var db = {
      collections: function () {
        return requestJson('/api/app-sdk/data' + encodeQs({ app: app }), { method: 'GET' });
      },
      collection: function (name) {
        var col = encodeURIComponent(name);
        return {
          list: function (queryOpts) {
            var q = Object.assign({ app: app }, queryOpts || {});
            return requestJson('/api/app-sdk/data/' + col + encodeQs(q), { method: 'GET' });
          },
          get: function (id) {
            return requestJson('/api/app-sdk/data/' + col + '/' + encodeURIComponent(id) + encodeQs({ app: app }), {
              method: 'GET',
            });
          },
          create: function (data, id) {
            var body = id !== undefined ? { id: id, data: data } : { data: data };
            return requestJson('/api/app-sdk/data/' + col, {
              method: 'POST',
              body: JSON.stringify(body),
            });
          },
          put: function (id, data) {
            return requestJson('/api/app-sdk/data/' + col + '/' + encodeURIComponent(id), {
              method: 'PUT',
              body: JSON.stringify({ data: data }),
            });
          },
          remove: function (id) {
            return requestJson('/api/app-sdk/data/' + col + '/' + encodeURIComponent(id), {
              method: 'DELETE',
            });
          },
        };
      },
    };

    var files = {
      list: function () {
        return requestJson('/api/app-sdk/files' + encodeQs({ app: app }), { method: 'GET' });
      },
      upload: function (fileOrBlob, fileName) {
        var form = new FormData();
        form.append('file', fileOrBlob, fileName || (fileOrBlob && fileOrBlob.name) || 'file.bin');
        if (fileName) form.append('name', fileName);
        return requestJson('/api/app-sdk/files', {
          method: 'POST',
          body: form,
        });
      },
      url: function (fileId) {
        return baseOrigin + '/api/app-sdk/files/' + encodeURIComponent(fileId) + encodeQs({ app: app });
      },
      remove: function (fileId) {
        return requestJson('/api/app-sdk/files/' + encodeURIComponent(fileId), {
          method: 'DELETE',
        });
      },
    };

    return { app: app, auth: auth, ai: ai, db: db, files: files };
  }

  root.OpenInfinite = {
    version: '1.2.0',
    detectAppSlug: detectAppSlug,
    createClient: createClient,
  };
})(typeof window !== 'undefined' ? window : globalThis);
