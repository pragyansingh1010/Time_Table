/* =========================================================
   TIME TABLE — shared account layer (frontend prototype)
   ---------------------------------------------------------
   Accounts live in the browser for now, so signup/login work
   end-to-end before the Java/JDBC backend exists.

   Later, when the Java backend is ready, only the bodies of
   signup() and login() need to change (swap storage for a
   fetch() to the servlet). The page scripts never touch
   storage directly — they only use this API.
   ========================================================= */
(function (global) {
  'use strict';

  var ACCOUNTS_KEY = 'tt_accounts_v1';
  var SESSION_KEY = 'tt_session_v1';
  var JUST_REGISTERED_KEY = 'tt_just_registered';
  var API = !!(global.TT_API_MODE && typeof global.fetch === 'function');
  var API_BASE = global.TT_API_BASE || '/api';
  var memory = {};

  /* localStorage, falling back to sessionStorage, then memory */
  function pickStorage() {
    try {
      var probe = '__tt_probe__';
      global.localStorage.setItem(probe, '1');
      global.localStorage.removeItem(probe);
      return global.localStorage;
    } catch (e) { /* blocked */ }
    try {
      var probe2 = '__tt_probe2__';
      global.sessionStorage.setItem(probe2, '1');
      global.sessionStorage.removeItem(probe2);
      return global.sessionStorage;
    } catch (e2) { /* blocked */ }
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(memory, k) ? memory[k] : null; },
      setItem: function (k, v) { memory[k] = String(v); },
      removeItem: function (k) { delete memory[k]; }
    };
  }

  var store = pickStorage();

  /* ---------------------------------------------------------------
     API transport (only used when the Java server serves the site)
     --------------------------------------------------------------- */
  function api(path, options) {
    options = options || {};
    var init = {
      method: options.method || 'GET',
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json' }
    };
    if (options.body) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(options.body);
    }
    if (options.keepalive) init.keepalive = true;
    return global.fetch(API_BASE + path, init).then(function (response) {
      return response.text().then(function (text) {
        var data = {};
        try { data = text ? JSON.parse(text) : {}; } catch (e) { data = {}; }
        data.status = response.status;
        return data;
      });
    });
  }

  function networkError() {
    return { ok: false, code: 'network' };
  }

  function normalizeEmail(value) {
    return String(value == null ? '' : value).trim().toLowerCase();
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isValidEmail(value) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(normalizeEmail(value));
  }

  function makeSalt() {
    var out = '';
    if (global.crypto && global.crypto.getRandomValues) {
      var bytes = new Uint8Array(12);
      global.crypto.getRandomValues(bytes);
      for (var i = 0; i < bytes.length; i++) {
        out += ('0' + bytes[i].toString(16)).slice(-2);
      }
    } else {
      for (var j = 0; j < 24; j++) {
        out += Math.floor(Math.random() * 16).toString(16);
      }
    }
    return out;
  }

  /* Non-cryptographic fallback used only when WebCrypto is unavailable */
  function fallbackHash(str) {
    var h1 = 0x811c9dc5;
    var h2 = 0x1000193;
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
      h2 = Math.imul(h2 + c, 2654435761) >>> 0;
    }
    return ('00000000' + h1.toString(16)).slice(-8) + ('00000000' + h2.toString(16)).slice(-8);
  }

  function hashPassword(password, salt) {
    var material = salt + ':' + password;
    if (global.crypto && global.crypto.subtle && global.TextEncoder) {
      var data = new global.TextEncoder().encode(material);
      return global.crypto.subtle.digest('SHA-256', data).then(function (buffer) {
        var bytes = new Uint8Array(buffer);
        var hex = '';
        for (var i = 0; i < bytes.length; i++) {
          hex += ('0' + bytes[i].toString(16)).slice(-2);
        }
        return hex;
      }).catch(function () {
        return fallbackHash(material);
      });
    }
    return Promise.resolve(fallbackHash(material));
  }

  function readAccounts() {
    try {
      var raw = store.getItem(ACCOUNTS_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }

  function writeAccounts(list) {
    store.setItem(ACCOUNTS_KEY, JSON.stringify(list));
  }

  function publicUser(account) {
    return { id: account.id, name: account.name, email: account.email };
  }

  function setSession(account) {
    store.setItem(SESSION_KEY, JSON.stringify(publicUser(account)));
  }

  function currentUser() {
    try {
      var raw = store.getItem(SESSION_KEY);
      var user = raw ? JSON.parse(raw) : null;
      return user && user.email ? user : null;
    } catch (e) {
      return null;
    }
  }

  function signup(name, email, password) {
    var cleanName = String(name || '').trim().replace(/\s+/g, ' ');
    var mail = normalizeEmail(email);

    if (!cleanName) return Promise.resolve({ ok: false, code: 'name' });
    if (!isValidEmail(mail)) return Promise.resolve({ ok: false, code: 'email' });
    if (String(password || '').length < 6) return Promise.resolve({ ok: false, code: 'password' });

    if (API) {
      return api('/auth/signup', {
        method: 'POST',
        body: { name: cleanName, email: mail, password: password }
      }).then(function (res) {
        if (!res.ok || !res.user) return { ok: false, code: res.code || 'server' };
        setSession(res.user);
        try { store.setItem(JUST_REGISTERED_KEY, '1'); } catch (e) { /* ignore */ }
        return { ok: true, user: publicUser(res.user) };
      }).catch(networkError);
    }

    var accounts = readAccounts();
    for (var i = 0; i < accounts.length; i++) {
      if (accounts[i].email === mail) return Promise.resolve({ ok: false, code: 'exists' });
    }

    var salt = makeSalt();
    return hashPassword(password, salt).then(function (hash) {
      var account = {
        id: 'u_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
        name: cleanName,
        email: mail,
        salt: salt,
        hash: hash,
        created: new Date().toISOString()
      };
      accounts.push(account);
      writeAccounts(accounts);
      setSession(account);
      try { store.setItem(JUST_REGISTERED_KEY, '1'); } catch (e) { /* ignore */ }
      return { ok: true, user: publicUser(account) };
    });
  }

  function login(email, password) {
    var mail = normalizeEmail(email);
    if (!isValidEmail(mail)) return Promise.resolve({ ok: false, code: 'email' });
    if (!password) return Promise.resolve({ ok: false, code: 'password' });

    if (API) {
      return api('/auth/login', {
        method: 'POST',
        body: { email: mail, password: password }
      }).then(function (res) {
        if (!res.ok || !res.user) return { ok: false, code: res.code || 'server' };
        setSession(res.user);
        return { ok: true, user: publicUser(res.user) };
      }).catch(networkError);
    }

    var accounts = readAccounts();
    var found = null;
    for (var i = 0; i < accounts.length; i++) {
      if (accounts[i].email === mail) { found = accounts[i]; break; }
    }
    if (!found) return Promise.resolve({ ok: false, code: 'no-account' });

    return hashPassword(password, found.salt).then(function (hash) {
      if (hash !== found.hash) return { ok: false, code: 'bad-password' };
      setSession(found);
      return { ok: true, user: publicUser(found) };
    });
  }

  function logout() {
    store.removeItem(SESSION_KEY);
    if (!API) return Promise.resolve(true);
    return api('/auth/logout', { method: 'POST', keepalive: true })
      .then(function () { return true; })
      .catch(function () { return true; });
  }

  /* Verify the cookie session against the server and refresh the cached user. */
  function refresh() {
    if (!API) return Promise.resolve(currentUser());
    return api('/auth/me').then(function (res) {
      if (res.ok && res.user) {
        setSession(res.user);
        return publicUser(res.user);
      }
      if (res.status === 401) {
        store.removeItem(SESSION_KEY);
        return null;
      }
      return currentUser();
    }).catch(function () {
      return currentUser();
    });
  }

  function consumeJustRegistered() {
    var flag = store.getItem(JUST_REGISTERED_KEY) === '1';
    if (flag) store.removeItem(JUST_REGISTERED_KEY);
    return flag;
  }

  /* Bind any <button data-toggle-password="inputId"> elements */
  function bindPasswordToggles(root) {
    var scope = root || global.document;
    var buttons = scope.querySelectorAll('[data-toggle-password]');
    for (var i = 0; i < buttons.length; i++) {
      (function (btn) {
        var input = global.document.getElementById(btn.getAttribute('data-toggle-password'));
        if (!input) return;
        btn.addEventListener('click', function () {
          var show = input.type === 'password';
          input.type = show ? 'text' : 'password';
          btn.textContent = show ? 'Hide' : 'Show';
          btn.setAttribute('aria-label', (show ? 'Hide' : 'Show') + ' password');
        });
      })(buttons[i]);
    }
  }

  global.TTAuth = {
    signup: signup,
    login: login,
    logout: logout,
    refresh: refresh,
    currentUser: currentUser,
    apiMode: API,
    consumeJustRegistered: consumeJustRegistered,
    isValidEmail: isValidEmail,
    normalizeEmail: normalizeEmail,
    escapeHtml: escapeHtml,
    bindPasswordToggles: bindPasswordToggles
  };
})(window);
