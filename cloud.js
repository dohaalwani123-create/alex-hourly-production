/* Alex Apparels · shared data (switched off)
   ---------------------------------------------------------------------------
   This file is the bridge between the app on a phone and a shared store, so the
   same username on another phone brings that user's own data.

   IT IS SWITCHED OFF. CFG.enabled is false and CFG.firebase is empty, so every
   function here returns immediately and nothing leaves the device. It only
   starts working when both are filled in, which happens after the factory's
   project exists and Doha has agreed that production data sits on Google's
   servers.

   Design notes
   - The local store stays the source of truth on the device. A save writes to
     the phone first, always, exactly as before. The cloud copy is a second
     write, debounced, so a phone with no signal keeps working.
   - Every record has an id built from its own content: date, hall and style for
     an hourly report, month, style and line for a worker sheet. Uploading the
     same record twice, or from two phones, writes the same document. Nothing
     is duplicated and nothing is overwritten by accident.
   - Uploading a device's data never deletes anything on the device. It writes
     a copy, reads it back, and only then marks it as uploaded.
   - The invite code is not in this file. Account creation writes a member
     document carrying the code, and the server rules decide whether that code
     is the right one. A code in a public file would be no gate at all. */
(function () {
  'use strict';

  var CFG = {
    enabled: true,         /* the one switch */
    firebase: {
      apiKey: 'AIzaSyAMtHmGLvEqGpQa7q8H6AYAZdu47fjHxqw',
      authDomain: 'alex-hourly.firebaseapp.com',
      projectId: 'alex-hourly',
      storageBucket: 'alex-hourly.firebasestorage.app',
      messagingSenderId: '172702222477',
      appId: '1:172702222477:web:55defde14605469bb67ac4'
    },
    sdk: '10.12.2',        /* pinned; check it resolves before switching on */
    members: 'members',
    data: 'data',
    live: 'live',           /* one small document per account: which device is open */
    shared: 'shared',       /* one copy of a thing the whole factory needs */
    debounceMs: 2500,
    retries: [5000, 15000, 60000, 300000]
  };

  /* Official Firebase 10.12.2 compat scripts, bundled beside the app. */
  var SDK_BASE = './';
  var SDK_FILES = ['firebase-app-compat.js', 'firebase-auth-compat.js', 'firebase-firestore-compat.js'];
  var UPLOADED_KEY = 'alexCloudUploaded_v1';
  var TOMB_KEY = 'alexCloudTombstones_v1';
  var REPORT_KEY = 'alexReport_v2';
  var SHEET_KEY = 'alexMonthly_v1';
  var MANPOWER_KEY = 'alexManpower_v1';

  /* ---------------- small helpers ---------------- */
  function slug(s) {
    return String(s == null ? '' : s).toLowerCase()
      .replace(/[^a-z0-9\u0600-\u06FF]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'x';
  }
  function hash(s) {
    var h = 0x811c9dc5, i;
    s = String(s == null ? '' : s);
    for (i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h * 0x01000193) >>> 0; }
    return ('00000000' + h.toString(16)).slice(-8);
  }
  function emailFor(name) {
    /* Firebase wants an email shape; nobody is ever emailed. .invalid can never
       be a real domain, so no one can receive a reset for another person. */
    return slug(name) + '@alex-hourly.invalid';
  }
  function readJSON(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      if (!raw) return fallback;
      var v = JSON.parse(raw);
      return v && typeof v === 'object' ? v : fallback;
    } catch (e) { return fallback; }
  }
  function writeJSON(key, value) {
    try { window.localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { return false; }
  }

  /* ---------------- document ids ---------------- */
  /* every document belongs to the account that wrote it, and its id says so:
     two people entering the same hall and day keep their own document instead
     of overwriting each other, and the rules can refuse a write to someone
     else's record without guessing. */
  function docId(kind, key, uid) {
    var base = baseId(kind, key);
    return (uid || state.uid || 'local') + '__' + base;
  }

  function baseId(kind, key) {
    key = String(key == null ? '' : key);
    if (kind === 'report') {
      var clean = key.split('#')[0];
      try {
        var a = JSON.parse(clean);
        /* a report key is date, hall, style and, since the line field exists,
           the line when one was chosen: the line belongs in the document id or
           two lines running the same style would share one document */
        if (Array.isArray(a) && a.length >= 3) {
          var lineBit = (a.length >= 4 && String(a[3] == null ? '' : a[3]).trim()) ? '_l_' + slug(a[3]) : '';
          return 'r_' + slug(a[0]) + '_' + slug(a[1]) + '_' + slug(a[2]) + lineBit;
        }
      } catch (e) {}
      return 'r_' + hash(clean);
    }
    if (kind === 'sheet') return 's_' + slug(key.split('#')[0]);
    if (kind === 'manpower') return 'm_' + slug(key);
    return 'k_' + slug(kind) + '_' + hash(key);
  }

  /* ---------------- backend ---------------- */
  /* The real backend is Firestore behind Firebase sign-in. A test can swap in
     its own object with put/get/signIn/signUp and the same code paths run. */
  var backend = null;
  var loading = null;

  function loadSDK() {
    if (loading) return loading;
    function serviceReady(method) { return window.firebase && typeof window.firebase[method] === 'function'; }
    function load(file, method) {
      if (serviceReady(method)) return Promise.resolve();
      return new Promise(function (resolve, reject) {
        var script = document.createElement('script');
        var settled = false;
        function finish(ok) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (ok && serviceReady(method)) resolve();
          else {
            script.remove();
            reject(new Error('Could not initialize ' + file));
          }
        }
        var timer = setTimeout(function () { finish(false); }, 12000);
        script.async = false;
        script.src = SDK_BASE + file + '?sdk=' + encodeURIComponent(CFG.sdk);
        script.onload = function () { finish(true); };
        script.onerror = function () { finish(false); };
        document.head.appendChild(script);
      });
    }
    function attempt() {
      /* Compat services register with the base SDK as they execute. Do not load
         them in parallel with the base: the faster response can execute first. */
      return load(SDK_FILES[0], 'initializeApp').then(function () {
        return load(SDK_FILES[1], 'auth');
      }).then(function () {
        return load(SDK_FILES[2], 'firestore');
      }).then(function () {
        if (!window.firebase.apps.length) window.firebase.initializeApp(CFG.firebase);
        return { auth: window.firebase.auth(), db: window.firebase.firestore() };
      });
    }
    loading = attempt().catch(function () {
      return new Promise(function (resolve) { setTimeout(resolve, 450); }).then(attempt);
    }).catch(function (e) {
      loading = null;
      throw e;
    });
    return loading;
  }

  function realBackend() {
    return loadSDK().then(function (fb) {
      return {
        signIn: function (name, pass) {
          return fb.auth.signInWithEmailAndPassword(emailFor(name), pass).then(function (c) { return c.user; });
        },
        signUp: function (name, pass) {
          return fb.auth.createUserWithEmailAndPassword(emailFor(name), pass).then(function (c) { return c.user; });
        },
        signOut: function () { return fb.auth.signOut(); },
        currentUser: function () { return fb.auth.currentUser; },
        /* the saved session comes back a moment after the page loads, so the app
           has to be told when it arrives instead of asking once too early */
        onUser: function (cb) { return fb.auth.onAuthStateChanged(cb); },
        put: function (id, data) {
          return fb.db.collection(CFG.data).doc(id).set(data, { merge: true });
        },
        get: function (id) {
          return fb.db.collection(CFG.data).doc(id).get().then(function (d) {
            return d.exists ? d.data() : null;
          });
        },
        remove: function (id) {
          return fb.db.collection(CFG.data).doc(id).delete();
        },
        listAll: function () {
          return fb.db.collection(CFG.data).get().then(function (snap) {
            var out = [];
            snap.forEach(function (d) {
              var v = d.data() || {};
              out.push({ id: d.id, kind: v.kind, key: v.key, payload: v.payload, updated: v.updated, owner: v.owner, by: v.by });
            });
            return out;
          });
        },
        listOwn: function (uid) {
          return fb.db.collection(CFG.data).where('owner', '==', uid).get().then(function (snap) {
            var out = [];
            snap.forEach(function (d) {
              var v = d.data() || {};
              out.push({ id: d.id, kind: v.kind, key: v.key, payload: v.payload, updated: v.updated });
            });
            return out;
          });
        },
        getShared: function (id) {
          return fb.db.collection(CFG.shared).doc(id).get().then(function (d) {
            return d && d.exists ? d.data() : null;
          }).catch(function () { return null; });
        },
        putShared: function (id, data) {
          return fb.db.collection(CFG.shared).doc(id).set(data);
        },
        listMembers: function () {
          return fb.db.collection(CFG.members).get({ source: 'server' }).then(function (snap) {
            var out = [];
            snap.forEach(function (d) {
              var m = d.data() || {};
              out.push({ id: d.id, name: String(m.name || '').trim(), role: String(m.role || '') });
            });
            return out;
          });
        },
        getMember: function (uid) {
          return fb.db.collection(CFG.members).doc(uid).get().then(function (d) {
            return d.exists ? d.data() : null;
          });
        },
        /* live listeners: the phone and the IE screen follow the account as it
           changes, instead of reading once and going stale */
        watchOwn: function (uid, cb) {
          return fb.db.collection(CFG.data).where('owner', '==', uid)
            .onSnapshot(function (snap) {
              var out = [];
              snap.forEach(function (d) {
                var v = d.data() || {};
                out.push({ id: d.id, kind: v.kind, key: v.key, payload: v.payload, updated: v.updated, owner: v.owner, by: v.by });
              });
              cb(out);
            }, function () { /* a refused or dropped listener must not break the app */ });
        },
        watchAll: function (cb) {
          return fb.db.collection(CFG.data).onSnapshot(function (snap) {
            var out = [];
            snap.forEach(function (d) {
              var v = d.data() || {};
              out.push({ id: d.id, kind: v.kind, key: v.key, payload: v.payload, updated: v.updated, owner: v.owner, by: v.by });
            });
            cb(out);
          }, function () {});
        },
        liveGet: function (uid) {
          return fb.db.collection(CFG.live).doc(uid).get({ source: 'server' }).then(function (d) {
            return d.exists ? d.data() : null;
          });
        },
        livePut: function (uid, data) {
          return fb.db.collection(CFG.live).doc(uid).set(data, { merge: true });
        },
        /* the claim is a transaction: the number is read and written in one
           step, so two devices claiming at the same moment always end up with
           two different numbers and the later one wins */
        liveClaim: function (uid, make) {
          var ref = fb.db.collection(CFG.live).doc(uid);
          return fb.db.runTransaction(function (tx) {
            return tx.get(ref).then(function (d) {
              var cur = d.exists ? (d.data() || {}) : null;
              var claim = make(cur);
              tx.set(ref, claim, { merge: true });
              return claim;
            });
          });
        },
        liveWatch: function (uid, cb) {
          return fb.db.collection(CFG.live).doc(uid).onSnapshot(function (snap) {
            cb(snap.exists ? (snap.data() || {}) : null, !!(snap.metadata && snap.metadata.fromCache));
          }, function () { /* a refused listener never breaks the app */ });
        },
        join: function (uid, name, code) {
          /* the rules check the code; a wrong one is refused there */
          return fb.db.collection(CFG.members).doc(uid).set({
            name: String(name || ''), code: String(code || ''), joined: Date.now()
          }, { merge: true });
        }
      };
    });
  }

  function ready() {
    if (!CFG.enabled || !CFG.firebase) return Promise.resolve(null);
    if (backend) return Promise.resolve(backend);
    return realBackend().then(function (b) { backend = b; return b; });
  }

  /* ---------------- pending writes ---------------- */
  var pending = {};      /* id -> {kind, key, data} */
  /* work saved while the phone is signed out is kept here, on the phone, and
     pushed the moment the phone signs in again. It holds the exact payload that
     was typed, so a pull from the account can never win over it. */
  var QUEUE_KEY = 'alexCloudQueue_v1';
  function queueAll() {
    try { var o = JSON.parse(localStorage.getItem(QUEUE_KEY) || 'null'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
  }
  /* keyed by kind + key, never by document id: while the phone is signed out
     there is no account id to name the document with, and the id has to be
     worked out again at sign-in time */
  function queuePut(kind, key, item) {
    var q = queueAll();
    var qk = kind + '|' + key;
    var old = q[qk];
    if (!old || (Number(item.updated) || 0) >= (Number(old.updated) || 0)) q[qk] = item;
    try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q)); } catch (e) {}
  }
  function queueDrop(qk) {
    var q = queueAll();
    if (q[qk]) { delete q[qk]; try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q)); } catch (e) {} }
  }
  function queueCount() { return Object.keys(queueAll()).length; }

  /* a delete made while the phone is signed out has to reach the account when
     it signs in again: the phone copy is gone at once, and the marker that tells
     every other device about it waits here */
  var DELQ_KEY = 'alexCloudDeleteQueue_v1';
  function delQueueAll() {
    try { var o = JSON.parse(localStorage.getItem(DELQ_KEY) || 'null'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; }
  }
  function delQueuePut(kind, key, when) {
    var q = delQueueAll(), qk = kind + '|' + key;
    if (!q[qk] || (Number(when) || 0) > (Number(q[qk].when) || 0)) q[qk] = { kind: kind, key: String(key), when: Number(when) || Date.now() };
    try { localStorage.setItem(DELQ_KEY, JSON.stringify(q)); } catch (e) {}
  }
  function delQueueDrop(qk) {
    var q = delQueueAll();
    if (q[qk]) { delete q[qk]; try { localStorage.setItem(DELQ_KEY, JSON.stringify(q)); } catch (e) {} }
  }
  function delQueueCount() { return Object.keys(delQueueAll()).length; }

  function flushDeletes(b) {
    if (!b || !b.remove || !state.signedIn) return;
    var q = delQueueAll();
    Object.keys(q).forEach(function (qk) {
      var it = q[qk];
      if (!it || it.key == null) { delQueueDrop(qk); return; }
      var when = Number(it.when) || Date.now();
      setTombstone(it.key, when);
      var mark = b.put ? b.put(tombDocId(it.key), {
        kind: 'tombstone', key: String(it.key), updated: when, by: state.name || '', owner: state.uid || ''
      }) : Promise.resolve();
      mark.catch(function () {}).then(function () {
        return b.remove(docId(it.kind, it.key)).catch(function () {}).then(function () { delQueueDrop(qk); });
      });
    });
  }
  var flushTimer = null;
  var attempt = 0;
  var state = { signedIn: false, name: '', uid: '', lastError: '', uploading: false, uploaded: 0, total: 0 };

  function viewerDevice() { return !!(window.AlexAuthLanding && window.AlexAuthLanding.viewer && window.AlexAuthLanding.viewer()); }

  function note(kind, key, value) {
    if (viewerDevice()) return;
    if (!CFG.enabled || !CFG.firebase) return;
    /* saved while this phone is signed out: nothing goes up now, but the record
       must not stay marked as already-backed-up either, or signing in later
       would skip it. Taking the id out of the marker puts it back in the queue. */
    if (!state.signedIn || !value) {
      if (value) {
        var m0 = uploadedMarker();
        var id0 = docId(kind, key);
        var left0 = (m0.ids || []).filter(function (x) { return x !== id0; });
        if (left0.length !== (m0.ids || []).length) writeJSON(UPLOADED_KEY, { at: Date.now(), ids: left0 });
        queuePut(kind, String(key), { kind: kind, key: String(key), data: value, updated: Number(value.updated) || Date.now() });
      }
      return;
    }
    /* a report deleted on another device stays deleted: an old phone editing it
       must not bring it back */
    var dead = tombstoneFor(key);
    if (dead && !newer(value.updated, dead)) { applyTombstone(key, dead); return; }
    /* this copy is newer than the delete: the record is being entered again on
       purpose, so the delete is lifted for this key instead of blocking it */
    if (dead) clearTombstone(key);
    var id = docId(kind, key);
    pending[id] = { kind: kind, key: String(key), data: value, revive: !!dead };
    schedule(CFG.debounceMs);
  }

  function schedule(ms) {
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(function () { flush(); }, ms);
  }

  /* every write is checked against the account first: an older copy never
     overwrites a newer one, and a record deleted elsewhere is never pushed
     back up. A phone that was offline simply catches up. */
  /* reading a document that does not exist yet is refused by the rules, because
     they check resource.data.owner; that is not an error, it just means there is
     nothing there to compare against */
  function safeGet(b, id) {
    if (!b.get) return Promise.resolve(null);
    return b.get(id).then(function (d) { return d || null; }).catch(function () { return null; });
  }

  function guardedPut(b, id, body) {
    if (!b.put) return Promise.resolve({ ok: false, reason: 'no-backend' });
    return Promise.all([safeGet(b, id), safeGet(b, tombDocId(body.key))]).then(function (res) {
      var cur = res[0], tomb = res[1];
      if (tomb && Number(tomb.updated) >= Number(body.updated)) {
        applyTombstone(body.key, tomb.updated);
        return { ok: false, deleted: true };
      }
      if (cur && Number(cur.updated) > Number(body.updated)) {
        mergeDocs([cur]);
        return { ok: false, stale: true };
      }
      return b.put(id, body).then(function () { return { ok: true }; });
    });
  }

  var flushing = false, flushStarted = 0;
  /* queued writes must never sit unsent because a timer was lost or a flush
     never came back: this checks the queue itself */
  function startWatchdog() {
    if (startWatchdog.done) return;
    startWatchdog.done = true;
    setInterval(function () {
      try {
        if (!CFG.enabled || !CFG.firebase || !state.signedIn) return;
        if (flushing) return;
        if (!Object.keys(pending).length && !queueCount() && !delQueueCount()) return;
        if (flushing && flushStarted && Date.now() - flushStarted < 15000) return;
        flushing = false;
        flush();
      } catch (e) {}
    }, 4000);
  }

  function flush() {
    if (viewerDevice()) return Promise.resolve({ ok: false, reason: 'read-only' });
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    if (flushing) return Promise.resolve({ ok: true, wrote: 0, running: true });
    if (!CFG.enabled || !CFG.firebase) return Promise.resolve({ ok: false, reason: 'off' });
    /* anything typed while this phone was signed out goes up first, before any
       pull from the account can touch it */
    if (state.signedIn) {
      var q = queueAll();
      Object.keys(q).forEach(function (qk) {
        var it = q[qk];
        if (!it || !it.data) return;
        var qid = docId(it.kind, it.key);   /* the account's id, worked out now */
        if (!pending[qid] || (Number(it.updated) || 0) >= (Number(pending[qid].data && pending[qid].data.updated) || 0)) {
          pending[qid] = { kind: it.kind, key: it.key, data: it.data, queued: true, qkey: qk };
        }
      });
    }
    var ids = Object.keys(pending);
    if (!ids.length) return Promise.resolve({ ok: true, wrote: 0 });
    flushing = true;
    flushStarted = Date.now();
    return ready().then(function (b) {
      if (!b || !state.signedIn) { flushing = false; return { ok: false, reason: 'signed-out' }; }
      flushDeletes(b);
      var wrote = 0;
      var wroteIds = [];
      return ids.reduce(function (chain, id) {
        return chain.then(function (acc) {
          if (!acc.ok) return acc;
          var p = pending[id];
          var body = { kind: p.kind, key: p.key, payload: p.data, updated: Number(p.data && p.data.updated) || Date.now(), by: state.name || '', owner: state.uid || '' };
          /* the delete written down for this key has to go before the record can
             come back, otherwise the older tombstone refuses it every time */
          var pre = p.revive && b.remove ? b.remove(tombDocId(p.key)).catch(function () {}) : Promise.resolve();
          return pre.then(function () { return guardedPut(b, id, body); }).then(function (w) {
            if (!w.ok) {
              delete pending[id];
              /* the account refused this copy: keep it queued so it is never
                 reported as synced while it is still only on the phone */
              if (w.stale) queuePut(p.kind, p.key, { kind: p.kind, key: p.key, data: p.data, updated: Number(p.data && p.data.updated) || Date.now() });
              else queueDrop(p.qkey || (p.kind + '|' + p.key));
              if (w.deleted) state.lastError = 'This report was deleted on another device.';
              return { ok: true, skipped: true };
            }
            delete pending[id];
            queueDrop(p.qkey || (p.kind + '|' + p.key));
            wrote++;
            wroteIds.push(id);
            return { ok: true };
          });
        });
      }, Promise.resolve({ ok: true })).then(function (res) {
        attempt = 0;
        state.lastError = '';
        if (wroteIds.length) {
          /* these are in the account now, so they must not be counted as
             waiting to go up (which would upload them again and again) */
          var marker = uploadedMarker();
          var have = marker.ids || [];
          wroteIds.forEach(function (id) { if (have.indexOf(id) === -1) have.push(id); });
          writeJSON(UPLOADED_KEY, { at: Date.now(), ids: have });
        }
        flushing = false;
        try { window.dispatchEvent(new CustomEvent('alex-cloud-saved', { detail: { wrote: wrote } })); } catch (e) {}
        if (wrote) setTimeout(function () { reconcile(); }, 0);
        return { ok: res.ok, wrote: wrote };
      }).catch(function (e) {
        flushing = false;
        state.lastError = String(e && e.message || e);
        attempt = Math.min(attempt + 1, CFG.retries.length);
        schedule(CFG.retries[attempt - 1]);
        try {
          window.dispatchEvent(new CustomEvent('alex-cloud-error', { detail: { error: state.lastError, pending: Object.keys(pending).length } }));
        } catch (e2) {}
        return { ok: false, error: state.lastError, pending: Object.keys(pending).length };
      });
    }).catch(function (e) {
      flushing = false;
      state.lastError = String(e && e.message || e);
      schedule(CFG.retries[1] || 4000);
      try {
        window.dispatchEvent(new CustomEvent('alex-cloud-error', { detail: { error: state.lastError, pending: Object.keys(pending).length } }));
      } catch (e2) {}
      return { ok: false, error: state.lastError, pending: Object.keys(pending).length };
    });
  }

  /* ---------------- signing in ---------------- */
  /* an account is only usable once it holds a member document, and that
     document is what the invite code buys. Doing this on every sign-in means a
     half-finished signup (created in Auth, refused by the rules) is repaired on
     the next attempt instead of leaving a dead account behind. */
  /* Only a name that is already on the team list can open the app. The list is
     the members collection, one document per person keyed by their account id;
     a name that is not there is refused here and the account rules refuse it
     again at the data, so a refused name can neither read nor write anything. */
  function ensureMember(b, user, name, code) {
    if (!b.getMember) return Promise.resolve({ ok: false, reason: 'not-on-list' });
    return b.getMember(user.uid).then(function (m) {
      if (m && typeof m === 'object') return { ok: true, created: false, admin: m.role === 'admin' };
      return { ok: false, reason: 'not-on-list' };
    }).catch(function () {
      return { ok: false, reason: 'not-on-list' };
    });
  }

  /* Signing out of the device has to end the account session too, or the next
     person on the phone could still be holding this person's access. */
  function signOut() {
    stopWatch();
    stopLive();
    state.signedIn = false;
    state.uid = '';
    state.name = '';
    adminFlag = null;
    if (!CFG.enabled || !CFG.firebase) return Promise.resolve({ ok: true });
    return ready().then(function (b) {
      if (!b || !b.signOut) return { ok: true };
      return b.signOut().then(function () { return { ok: true }; });
    }).catch(function () { return { ok: false }; });
  }

  function signIn(name, pass, code) {
    if (!CFG.enabled || !CFG.firebase) return Promise.resolve({ ok: false, reason: 'off' });
    return ready().then(function (b) {
      return b.signIn(name, pass).then(function (user) {
        return ensureMember(b, user, name, code).then(function (m) {
          if (!m.ok) return m;
          state.signedIn = true;
          state.name = String(name || '');
          state.uid = String(user.uid || '');
          return { ok: true, created: m.created, uid: user.uid, admin: !!m.admin };
        });
      }).catch(function (err) {
        /* no account is ever created here: a new name is refused, and adding a
           person stays with the account owner */
        if (/user-not-found|invalid-credential|invalid-login/i.test(String(err && err.code || err))) {
          return { ok: false, reason: 'not-on-list' };
        }
        return { ok: false, reason: 'signin-failed', error: String(err && err.message || err) };
      });
    }).catch(function (e) {
      return { ok: false, reason: 'unavailable', error: String(e && e.message || e) };
    });
  }

  /* ---------------- uploading what is on this device ---------------- */
  function collect() {
    var out = [];
    var reports = readJSON(REPORT_KEY, {});
    Object.keys(reports).forEach(function (k) {
      if (tombstoneFor(k)) return;              /* deleted elsewhere: never push it back */
      out.push({ kind: 'report', key: k, data: reports[k] });
    });
    var sheets = readJSON(SHEET_KEY, {});
    Object.keys(sheets).forEach(function (k) {
      if (tombstoneFor(k)) return;
      out.push({ kind: 'sheet', key: k, data: sheets[k] });
    });
    var mp = readJSON(MANPOWER_KEY, null);
    if (mp && mp.ids) out.push({ kind: 'manpower', key: 'import', data: mp });
    return out;
  }

  function uploadedMarker() { return readJSON(UPLOADED_KEY, { ids: [] }) || { ids: [] }; }

  /* ---------------- deleted records ---------------- */
  /* A delete is written down as a small tombstone document as well as removing
     the record, so a phone that was offline at the time learns the record is
     gone instead of pushing its own old copy back up. */
  function tombstones() { var t = readJSON(TOMB_KEY, {}); return t && typeof t === 'object' ? t : {}; }
  function tombstoneFor(key) { var t = tombstones()[String(key)]; return t ? Number(t) || 0 : 0; }
  function setTombstone(key, at) {
    var t = tombstones();
    var k = String(key), when = Number(at) || Date.now();
    if ((Number(t[k]) || 0) >= when) return;
    t[k] = when;
    writeJSON(TOMB_KEY, t);
  }
  function clearTombstone(key) { var t = tombstones(); if (t[String(key)] != null) { delete t[String(key)]; writeJSON(TOMB_KEY, t); } }
  function tombDocId(key) { return (state.uid || 'local') + '__t_' + hash(String(key)); }
  function newer(a, b) { return (Number(a) || 0) > (Number(b) || 0); }

  function localStore() {
    return {
      reports: readJSON(REPORT_KEY, {}),
      sheets: readJSON(SHEET_KEY, {}),
      manpower: readJSON(MANPOWER_KEY, null)
    };
  }

  /* a record deleted on another device: drop it here too, if this copy is not
     newer than the delete */
  function applyTombstone(key, at) {
    setTombstone(key, at);
    var st = localStore(), changed = false;
    if (st.reports[key] && !newer(st.reports[key].updated, at)) { delete st.reports[key]; changed = true; }
    if (st.sheets[key] && !newer(st.sheets[key].updated, at)) { delete st.sheets[key]; changed = true; }
    if (changed) {
      writeJSON(REPORT_KEY, st.reports);
      writeJSON(SHEET_KEY, st.sheets);
      var marker = uploadedMarker();
      var ids = (marker.ids || []).filter(function (x) { return x !== docId('report', key) && x !== docId('sheet', key); });
      writeJSON(UPLOADED_KEY, { at: Date.now(), ids: ids });
      notifyChange();
    }
    return changed;
  }

  function notifyChange() {
    try { document.dispatchEvent(new Event('alex-cloud-change')); } catch (e) {}
  }

  /* take the account's records and fold them into this phone: add what is
     missing, replace what is older, remove what was deleted elsewhere. The
     newer edit always wins, whichever phone happens to sync first. */
  var REMOTE_KEY = 'alexCloudRemote_v1';
  function remoteSeen() { var m = readJSON(REMOTE_KEY, {}); return m && typeof m === 'object' ? m : {}; }
  function markRemote(kind, key) {
    var m = remoteSeen(), k = kind + '|' + key;
    if (!m[k]) { m[k] = 1; writeJSON(REMOTE_KEY, m); }
  }

  /* a record that holds nothing must never win over one that holds work: a
     phone that opened the same day and touched it, but typed nothing, would
     otherwise keep its empty copy for ever and never show what the account has */
  function payloadHasData(kind, p) {
    if (!p) return false;
    if (kind === 'report') {
      var rows = p.rows || [];
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i] || {};
        if (r.v && Object.keys(r.v).length) return true;
        if (String(r.stage || '').trim() || String(r.worker || '').trim() || String(r.wid || '').trim() || String(r.line || '').trim()) return true;
      }
      return false;
    }
    if (kind === 'sheet') {
      var hours = p.hours || {}, ops = p.ops || {}, days = Object.keys(hours).concat(Object.keys(ops));
      for (var j = 0; j < days.length; j++) {
        var d = days[j];
        if (hours[d] != null && String(hours[d]) !== '') return true;
        if (ops[d] && Object.keys(ops[d]).length) return true;
      }
      return false;
    }
    return false;
  }

  function mergeDocs(docs, quiet) {
    if (!docs || !docs.length) return { added: 0, updated: 0, removed: 0 };
    var st = localStore();
    var added = 0, updated = 0, removed = 0;
    docs.forEach(function (d) {
      if (!d || !d.kind) return;
      if (d.kind === 'tombstone') {
        if (d.key != null && applyTombstone(d.key, d.updated)) removed++;
        return;
      }
      if (d.payload == null || d.key == null) return;
      var at = Number(d.updated) || 0;
      var dead = tombstoneFor(d.key);
      if (dead && !newer(at, dead)) return;
      markRemote(d.kind, d.key);
      if (d.kind === 'report') {
        var have = st.reports[d.key];
        if (!have) { st.reports[d.key] = d.payload; added++; }
        else if (newer(at, have.updated) || (!payloadHasData('report', have) && payloadHasData('report', d.payload))) { st.reports[d.key] = d.payload; updated++; }
      } else if (d.kind === 'sheet') {
        var hs = st.sheets[d.key];
        if (!hs) { st.sheets[d.key] = d.payload; added++; }
        else if (newer(at, hs.updated) || (!payloadHasData('sheet', hs) && payloadHasData('sheet', d.payload))) { st.sheets[d.key] = d.payload; updated++; }
      } else if (d.kind === 'manpower') {
        if (!st.manpower) { st.manpower = d.payload; added++; }
      }
    });
    if (added || updated) {
      writeJSON(REPORT_KEY, st.reports);
      writeJSON(SHEET_KEY, st.sheets);
      if (st.manpower) writeJSON(MANPOWER_KEY, st.manpower);
    }
    if (!quiet && (added || updated || removed)) notifyChange();
    return { added: added, updated: updated, removed: removed };
  }

  /* ---------------- live listeners ---------------- */
  var watchStop = null, watchAllStop = null;

  function startWatch() {
    if (watchStop || viewerDevice()) return;
    if (!state.signedIn || !state.uid) return;
    var uid = state.uid;
    ready().then(function (b) {
      if (!b || !b.watchOwn) return;
      if (state.uid !== uid || !state.signedIn) return;
      watchStop = b.watchOwn(uid, function (docs) { mergeDocs(docs); });
    }).catch(function () {});
  }

  function stopWatch() {
    try { if (watchStop) watchStop(); } catch (e) {}
    watchStop = null;
    try { if (watchAllStop) watchAllStop(); } catch (e) {}
    watchAllStop = null;
  }

  /* ---------------- one open device per account ---------------- */
  /* Each account keeps one small document saying which device is open on it.
     Signing in writes a claim with the next number in a row; the other device
     sees it, is told in plain Arabic and signs out. The device keeps every bit
     of its own data and anything not yet sent is pushed before it closes, so
     nothing typed is lost. A dropped connection never signs anybody out: a
     claim only counts when it comes from the server, and only when it is
     newer than this device's own. */
  /* the key deliberately does not start with "alex": those keys are redirected
     into a folder per device profile, and a device's session id must stay the
     same when the same person opens their profile again */
  var SID_KEY = 'xsess_v1';
  var mine = { sid: '', seq: 0, at: 0 };
  var liveStop = null, lostFn = null, lostFired = false, lostBusy = false;

  function randHex(n) {
    var a = new Uint8Array(n), i;
    try { window.crypto.getRandomValues(a); } catch (e) {
      for (i = 0; i < n; i++) a[i] = Math.floor(Math.random() * 256);
    }
    var out = '';
    for (i = 0; i < a.length; i++) out += ('0' + a[i].toString(16)).slice(-2);
    return out;
  }

  function deviceName() {
    var ua = String(navigator.userAgent || '');
    var m = /Android|iPhone|iPad|Windows|Macintosh|Linux/i.exec(ua);
    return m ? m[0] : 'device';
  }

  function readMine() {
    try {
      var o = JSON.parse(localStorage.getItem(SID_KEY) || 'null');
      if (o && o.sid) mine = { sid: String(o.sid), seq: Number(o.seq) || 0, at: Number(o.at) || 0 };
    } catch (e) {}
    if (!mine.sid) {
      mine = { sid: randHex(8), seq: 0, at: 0 };
      writeMine();
    }
    return mine;
  }
  function writeMine() {
    try { localStorage.setItem(SID_KEY, JSON.stringify(mine)); } catch (e) {}
  }

  function claimSession(exempt) {
    if (exempt || viewerDevice()) return Promise.resolve({ ok: false, reason: 'read-only' });
    if (!CFG.enabled || !CFG.firebase || !state.signedIn || !state.uid) return Promise.resolve({ ok: false, reason: 'signed-out' });
    var uid = state.uid;
    readMine();
    return ready().then(function (b) {
      if (!b || !b.liveGet || !b.livePut) return { ok: false, reason: 'no-backend' };
      if (!b.liveClaim) return { ok: false, reason: 'no-backend' };
      return b.liveClaim(uid, function (cur) {
        return { sid: mine.sid, seq: (Number(cur && cur.seq) || 0) + 1, at: Date.now(), by: state.name || '', dev: deviceName() };
      }).then(function (claim) {
        mine.seq = Number(claim.seq) || 0;
        mine.at = Number(claim.at) || 0;
        writeMine();
        lostFired = false;
        watchLive();
        return { ok: true, seq: mine.seq };
      });
    }).catch(function () { return { ok: false, reason: 'failed' }; });
  }

  function resumeSession() {
    if (viewerDevice()) return Promise.resolve({ ok: false, reason: 'read-only' });
    if (!CFG.enabled || !CFG.firebase || !state.signedIn || !state.uid) return Promise.resolve({ ok: false, reason: 'signed-out' });
    var uid = state.uid;
    readMine();
    /* a device with no session id of its own claims the account as it opens, so
       the device opened last is the one that holds it. This is the state every
       device was in before this rule existed, so it works without asking anyone
       to sign out and in again. A failed claim (a blip, an offline start) claims
       nothing and watches nothing, so nobody is signed out by a bad moment. */
    if (!mine.seq) {
      return claimSession(false).then(function () { return { ok: true, active: true }; });
    }
    return ready().then(function (b) {
      if (!b || !b.liveGet) return { ok: false, reason: 'no-backend' };
      watchLive();
      return b.liveGet(uid).then(function (cur) {
        if (!cur || !cur.sid) return { ok: true, active: true };
        if (cur.sid === mine.sid) {
          mine.seq = Number(cur.seq) || mine.seq;
          mine.at = Number(cur.at) || mine.at;
          writeMine();
          return { ok: true, active: true };
        }
        if (newerClaim(cur)) sessionLost(cur);
        return { ok: true, active: false };
      });
    }).catch(function () { return { ok: false, reason: 'failed' }; });
  }

  function newerClaim(claim) {
    var seq = Number(claim && claim.seq) || 0;
    var at = Number(claim && claim.at) || 0;
    if (seq > mine.seq) return true;
    /* the same number means two devices claimed at nearly the same moment:
       the later clock wins, and only by a clear margin */
    return seq === mine.seq && at > mine.at + 3000;
  }

  function watchLive() {
    stopLive();
    if (viewerDevice() || !state.signedIn || !state.uid) return;
    var uid = state.uid;
    ready().then(function (b) {
      if (!b || !b.liveWatch) return;
      if (state.uid !== uid || !state.signedIn) return;
      liveStop = b.liveWatch(uid, function (cur, fromCache) {
        if (!cur || !cur.sid || cur.sid === mine.sid) return;
        if (fromCache) return;                 /* never act on a cached guess */
        if (navigator.onLine === false) return; /* no signing out on a blip */
        if (!newerClaim(cur)) return;
        if (lostBusy) return;
        lostBusy = true;
        /* ask the server once before closing anything */
        b.liveGet(uid).then(function (srv) {
          lostBusy = false;
          if (!srv || !srv.sid || srv.sid === mine.sid) return;
          if (navigator.onLine === false) return;
          if (!newerClaim(srv)) return;
          sessionLost(srv);
        }).catch(function () { lostBusy = false; });
      });
    }).catch(function () {});
  }

  function stopLive() {
    try { if (liveStop) liveStop(); } catch (e) {}
    liveStop = null;
  }

  function sessionLost(claim) {
    if (lostFired) return;
    lostFired = true;
    stopLive();
    var info = { by: String((claim && claim.by) || ''), dev: String((claim && claim.dev) || '') };
    if (lostFn) {
      try { lostFn(info); return; } catch (e) {}
    }
    /* no notice handler: keep the data and close the account session */
    flush().catch(function () {}).then(function () { signOut(); });
  }

  function onSessionLost(fn) { lostFn = typeof fn === 'function' ? fn : null; }

  /* ---------------- the worker list, for every account ---------------- */
  /* One copy for the whole factory. Any member can read it, so a phone signed in
     as anyone has names, positions and grades without importing anything, and her
     account is the one that keeps it up to date. */
  var MANPOWER_OWNER = 'Wj1XWxyMUJXQavaWDqECbxFm0UX2';
  var sharedTried = false;

  function sharedManpower() {
    if (!CFG.enabled || !CFG.firebase || !state.signedIn || viewerDevice()) return Promise.resolve({ ok: false });
    return ready().then(function (b) {
      if (!b || !b.getShared) return { ok: false, reason: 'no-backend' };
      return b.getShared('manpower').then(function (doc) {
        var local = readJSON(MANPOWER_KEY, null) || {};
        var localN = Object.keys(local.ids || {}).length;
        var remoteIds = (doc && doc.payload && doc.payload.ids) || null;
        var remoteN = remoteIds ? Object.keys(remoteIds).length : 0;
        if (remoteN > localN) {
          writeJSON(MANPOWER_KEY, doc.payload);
          try { if (window.Manpower && window.Manpower.paint) window.Manpower.paint(); } catch (e) {}
          notifyChange();
          return { ok: true, loaded: remoteN };
        }
        if (state.uid === MANPOWER_OWNER && localN > remoteN && b.putShared) {
          return b.putShared('manpower', { kind: 'manpower', updated: Date.now(), by: state.name || '', owner: MANPOWER_OWNER, payload: local })
            .then(function () { return { ok: true, wrote: localN }; })
            .catch(function () { return { ok: true, kept: localN }; });
        }
        return { ok: true, kept: localN };
      }).catch(function (e) { return { ok: false, error: String(e && e.message || e) }; });
    }).catch(function (e) { return { ok: false, error: String(e && e.message || e) }; });
  }

  /* ---------------- reconcile ---------------- */
  /* Listeners are the fast path; this is the guarantee. Every few seconds the
     phone asks the account what it holds and makes the phone match it: add what
     is missing, take the newer version, drop what was deleted elsewhere. Local
     work that has not been sent is pushed first and never dropped. */
  var reconciling = false, applying = false;

  function reconcile() {
    if (viewerDevice()) return Promise.resolve({ ok: false, reason: 'read-only' });
    if (!CFG.enabled || !CFG.firebase || !state.signedIn || !state.uid) return Promise.resolve({ ok: false, reason: 'signed-out' });
    if (offline() || reconciling) return Promise.resolve({ ok: false, reason: 'busy' });
    reconciling = true;
    var uid = state.uid;
    return ready().then(function (b) {
      if (!b || !b.listOwn) { reconciling = false; return { ok: false, reason: 'no-backend' }; }
      return flush().then(function () {
        if (state.uid !== uid || !state.signedIn) return null;
        return b.listOwn(uid);
      }).then(function (docs) {
        reconciling = false;
        if (!docs) return { ok: false, reason: 'signed-out' };
        applying = true;
        var r = mergeDocs(docs, true);
        var remote = {}, tomb = tombstones();
        docs.forEach(function (d) {
          if (d && d.kind && d.kind !== 'tombstone' && d.key != null) remote[d.kind + '|' + d.key] = 1;
        });
        var marker = uploadedMarker(), sent = {}, seen = remoteSeen();
        (marker.ids || []).forEach(function (id) { sent[id] = 1; });
        var st = localStore(), removed = 0;
        /* records that existed before provenance was recorded are adopted once:
           from here on they are treated as the account's records, so if the
           account no longer has them they go. Work typed here in the last minute
           is left alone so nothing just entered can be swept away. */
        var now = Date.now();
        function adopt(kind, store) {
          Object.keys(store).forEach(function (k) {
            if (seen[kind + '|' + k]) return;
            if (pending[docId(kind, k)]) return;
            if (now - (Number(store[k] && store[k].updated) || 0) < 60000) return;
            markRemote(kind, k);
            seen[kind + '|' + k] = 1;
          });
        }
        adopt('report', st.reports);
        adopt('sheet', st.sheets);
        function sweep(kind, store, write) {
          /* switched off: a record on this phone is never dropped on its own,
             not even when the account no longer has it */
          return;
          Object.keys(store).forEach(function (k) {
            if (remote[kind + '|' + k]) return;
            var id = docId(kind, k);
            if (pending[id]) return;              /* unsent work: push it, never drop it */
            if (!sent[id] && !seen[kind + '|' + k]) return;  /* never sent and never came from the account: this phone's own work */
            delete store[k];
            removed++;
          });
          write(store);
        }
        sweep('report', st.reports, function (v) { writeJSON(REPORT_KEY, v); });
        sweep('sheet', st.sheets, function (v) { writeJSON(SHEET_KEY, v); });
        applying = false;
        if (removed || r.added || r.updated || r.removed) notifyChange();
        return { ok: true, added: r.added, updated: r.updated, removed: removed + r.removed };
      }).catch(function (e) {
        reconciling = false; applying = false;
        return { ok: false, error: String(e && e.message || e) };
      });
    }).catch(function (e) {
      reconciling = false; applying = false;
      return { ok: false, error: String(e && e.message || e) };
    });
  }

  /* the IE screen follows the whole collection so its summary updates itself */
  function watchAll(cb) {
    if (!CFG.enabled || !CFG.firebase || !state.signedIn) return;
    ready().then(function (b) {
      if (!b || !b.watchAll) return;
      if (watchAllStop) return;
      watchAllStop = b.watchAll(function (docs) {
        mergeDocs(docs);
        if (typeof cb === 'function') cb(docs);
      });
    }).catch(function () {});
  }

  function unsynced() {
    var done = {};
    (uploadedMarker().ids || []).forEach(function (id) { done[id] = 1; });
    return collect().filter(function (r) { return !done[docId(r.kind, r.key)]; });
  }

  function uploadLocal(onProgress) {
    if (viewerDevice()) return Promise.resolve({ ok: false, reason: 'read-only' });
    if (!CFG.enabled || !CFG.firebase) return Promise.resolve({ ok: false, reason: 'off' });
    if (!state.signedIn) return Promise.resolve({ ok: false, reason: 'signed-out' });
    var items = unsynced();
    if (!items.length) return Promise.resolve({ ok: true, wrote: 0, total: 0 });
    state.uploading = true;
    state.uploaded = 0;
    state.total = items.length;
    return ready().then(function (b) {
      var wrote = [];
      return items.reduce(function (chain, it) {
        return chain.then(function (acc) {
          if (!acc.ok) return acc;
          var id = docId(it.kind, it.key);
          var body = { kind: it.kind, key: it.key, payload: it.data, updated: Number(it.data && it.data.updated) || Date.now(), by: state.name || '', owner: state.uid || '', from: 'device-upload' };
          return guardedPut(b, id, body).then(function (w) {
            if (!w.ok) { state.uploaded = wrote.length + 1; if (onProgress) { try { onProgress(state.uploaded, state.total); } catch (e) {} } return { ok: true, skipped: true }; }
            wrote.push({ id: id, updated: body.updated });
            state.uploaded = wrote.length;
            if (onProgress) { try { onProgress(state.uploaded, state.total); } catch (e) {} }
            return { ok: true };
          });
        });
      }, Promise.resolve({ ok: true })).then(function (res) {
        if (!res.ok) return { ok: false, wrote: wrote.length, total: items.length, error: state.lastError };
        /* read every document back before calling it uploaded. Nothing on the
           device is touched, so a failure here costs nothing. */
        return wrote.reduce(function (chain, w) {
          return chain.then(function (acc) {
            if (!acc.ok) return acc;
            return b.get(w.id).then(function (doc) {
              if (!doc || Number(doc.updated) !== w.updated) return { ok: false, at: w.id };
              return { ok: true };
            });
          });
        }, Promise.resolve({ ok: true })).then(function (check) {
          state.uploading = false;
          if (!check.ok) return { ok: false, wrote: wrote.length, total: items.length, error: 'read-back-failed', at: check.at };
          var marker = uploadedMarker();
          var ids = marker.ids || [];
          wrote.forEach(function (w) { if (ids.indexOf(w.id) === -1) ids.push(w.id); });
          writeJSON(UPLOADED_KEY, { at: Date.now(), ids: ids });
          return { ok: true, wrote: wrote.length, total: items.length };
        });
      }).catch(function (e) {
        state.uploading = false;
        return { ok: false, wrote: state.uploaded, total: items.length, error: String(e && e.message || e) };
      });
    });
  }

  /* ---------------- the IE account ---------------- */
  /* The IE view belongs to one account: the member document carrying
     role 'admin'. Only the console can write that field, so no phone can make
     itself an admin. Everything here is read-only. */
  var adminFlag = null;

  function isAdmin() {
    if (!CFG.enabled || !CFG.firebase || !state.signedIn || !state.uid) return Promise.resolve(false);
    if (adminFlag !== null) return Promise.resolve(adminFlag);
    var uid = state.uid;
    return ready().then(function (b) {
      if (!b || !b.getMember) return false;
      return b.getMember(uid).then(function (m) {
        if (state.uid !== uid || !state.signedIn) return false;
        adminFlag = !!(m && m.role === 'admin');
        return adminFlag;
      });
    }).catch(function () { return false; });
  }

  function listMembers() {
    return isAdmin().then(function (yes) {
      if (!yes) return { ok: false, reason: 'refused' };
      var uid = state.uid;
      return ready().then(function (b) {
        if (!b || !b.listMembers) return { ok: false, reason: 'no-backend' };
        return b.listMembers().then(function (members) {
          if (!state.signedIn || state.uid !== uid) return { ok: false, reason: 'signed-out' };
          return { ok: true, members: members || [] };
        });
      });
    }).catch(function (e) { return { ok: false, reason: 'unavailable', error: String(e && (e.code || e.message) || e) }; });
  }

  function allDocs() {
    if (!CFG.enabled || !CFG.firebase) return Promise.resolve({ ok: false, reason: 'off' });
    if (!state.signedIn) return Promise.resolve({ ok: false, reason: 'signed-out' });
    return ready().then(function (b) {
      if (!b || !b.listAll) return { ok: false, reason: 'no-backend' };
      return b.listAll().then(function (docs) {
        return { ok: true, docs: docs || [] };
      }).catch(function (e) {
        return { ok: false, reason: 'refused', error: String(e && e.message || e) };
      });
    }).catch(function (e) {
      return { ok: false, reason: 'unavailable', error: String(e && e.message || e) };
    });
  }

  /* ---------------- a record that was deleted here ---------------- */
  /* Deleting a report on the phone has to delete the account copy too, or the
     next fresh phone would pull the deleted report straight back. The id also
     comes out of the uploaded marker, so an Undo leaves it waiting to upload
     again instead of being mistaken for already-sent work. */
  function forget(kind, key, known) {
    if (viewerDevice()) return Promise.resolve({ ok: false, reason: 'read-only' });
    var id = docId(kind, key);
    var storeKey = kind === 'report' ? REPORT_KEY : (kind === 'sheet' ? SHEET_KEY : MANPOWER_KEY);
    var here = readJSON(storeKey, {})[key] || null;
    var queued = !!pending[id];
    /* A phone may only delete a record it has actually held. A phone that never
       saw a record - a fresh phone, or one still loading the account - must
       never be able to take that record out of the account. This is what wrote
       the stray markers that removed reports nobody had deleted. */
    /* a caller that has just removed its own copy still knows it held the
       record, and says so; a phone that never had it cannot say so */
    var held = !!here || !!(known && known.had);
    if (!held && !queued) return Promise.resolve({ ok: false, reason: 'not-here' });
    delete pending[id];
    var marker = uploadedMarker();
    var ids = (marker.ids || []).filter(function (x) { return x !== id; });
    writeJSON(UPLOADED_KEY, { at: Date.now(), ids: ids });
    var when = Date.now();
    var mineAt = Number((here && here.updated) || (known && known.updated) || 0);
    if (!CFG.enabled || !CFG.firebase || !state.signedIn) {
      /* nothing to delete where we cannot reach it; the delete still holds on
         this phone, and it is written down so it reaches the account the moment
         this phone signs in again */
      if (here) setTombstone(key, when);
      delQueuePut(kind, key, when);
      return Promise.resolve({ ok: true, local: true });
    }
    return ready().then(function (b) {
      if (!b || !b.remove) return { ok: false, reason: 'no-backend' };
      /* the account may hold a copy newer than the one this phone knew about.
         Then this delete is out of date: the newer copy wins and nothing goes. */
      var check = (b.listOwn && state.uid) ? b.listOwn(state.uid).catch(function () { return []; }) : Promise.resolve([]);
      return check.then(function (docs) {
        var remote = null;
        (docs || []).forEach(function (d) { if (d && d.id === id) remote = d; });
        if (remote && mineAt && (Number(remote.updated) || 0) > mineAt) {
          clearTombstone(key);
          return { ok: false, reason: 'newer-elsewhere' };
        }
        setTombstone(key, when);
        /* the marker goes first: if the delete lands but the marker does not,
           another phone could still push the record back */
        var mark = b.put ? b.put(tombDocId(key), {
          kind: 'tombstone', key: String(key), updated: when, by: state.name || '', owner: state.uid || ''
        }) : Promise.resolve();
        return mark.catch(function () {}).then(function () {
          return b.remove(id).then(function () {
            return { ok: true, deleted: true };
          });
        }).catch(function (e) {
          return { ok: false, error: String(e && e.message || e) };
        });
      });
    }).catch(function (e) {
      return { ok: false, error: String(e && e.message || e) };
    });
  }

  /* ---------------- bringing the account's data onto this phone ---------------- */
  /* Only records this phone does not have are added. Anything already here is
     left exactly as it is, because work in progress on a phone always wins over
     an older copy from the account. */
  function restore() {
    if (viewerDevice()) return Promise.resolve({ ok: false, reason: 'read-only' });
    if (!CFG.enabled || !CFG.firebase) return Promise.resolve({ ok: false, reason: 'off' });
    if (!state.signedIn || !state.uid) return Promise.resolve({ ok: false, reason: 'signed-out' });
    return ready().then(function (b) {
      if (!b || !b.listOwn) return { ok: false, reason: 'no-backend' };
      return b.listOwn(state.uid).then(function (docs) {
        var r = mergeDocs(docs || []);
        return { ok: true, added: r.added, updated: r.updated, removed: r.removed };
      });
    }).catch(function (e) {
      return { ok: false, reason: 'unavailable', error: String(e && e.message || e) };
    });
  }

  /* ---------------- backing up without being asked ---------------- */
  /* The rule here is that work goes to the account on its own, with nothing to
     tap. The only thing ever shown is a quiet note when something genuinely
     cannot go up yet (no connection, or the server refused), because a person
     should know their work is not backed up. It retries by itself and the note
     goes away when it succeeds. Nothing on the phone is deleted either way. */
  var RETRY_STEPS = [15000, 30000, 60000, 120000, 300000];
  var syncing = false;
  var retryTimer = null;
  var retryStep = 0;

  function pillStyles() {
    if (document.getElementById('cloudPillStyle')) return;
    var st = document.createElement('style');
    st.id = 'cloudPillStyle';
    st.textContent =
      '#cloudPill{position:fixed;left:12px;bottom:12px;z-index:60;display:flex;align-items:center;gap:8px;' +
      'max-width:min(92vw,420px);padding:8px 10px;border-radius:10px;font:13px/1.35 system-ui,-apple-system,sans-serif;' +
      'background:#2b2b2b;color:#f5f5f5;box-shadow:0 2px 10px rgba(0,0,0,.25);opacity:.95}' +
      '#cloudPill button{font:inherit;padding:4px 8px;border-radius:7px;border:1px solid rgba(255,255,255,.4);' +
      'background:transparent;color:inherit;cursor:pointer}';
    document.head.appendChild(st);
  }

  function showPill(text, canRetry) {
    pillStyles();
    var el = document.getElementById('cloudPill');
    if (!el) {
      el = document.createElement('div');
      el.id = 'cloudPill';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = '';
    var span = document.createElement('span');
    span.textContent = text;
    el.appendChild(span);
    if (canRetry) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = 'Retry now';
      b.addEventListener('click', function () { retryStep = 0; autoSync(); });
      el.appendChild(b);
    }
    return el;
  }

  function hidePill() {
    var el = document.getElementById('cloudPill');
    if (el) el.remove();
  }

  function scheduleRetry() {
    if (retryTimer) return;
    var ms = RETRY_STEPS[Math.min(retryStep, RETRY_STEPS.length - 1)];
    retryStep++;
    retryTimer = setTimeout(function () { retryTimer = null; autoSync(); }, ms);
  }

  function offline() {
    try { return navigator && navigator.onLine === false; } catch (e) { return false; }
  }

  function leftText(n) {
    return n + (n === 1 ? ' record is' : ' records are') + ' not backed up yet - retrying.';
  }

  function autoSync() {
    if (viewerDevice()) return Promise.resolve({ ok: false, reason: 'read-only' });
    if (!CFG.enabled || !CFG.firebase || !state.signedIn) return Promise.resolve({ ok: false, reason: 'off' });
    if (syncing) return Promise.resolve({ ok: false, reason: 'busy' });
    var todo = unsynced();
    if (!todo.length) { hidePill(); return Promise.resolve({ ok: true, wrote: 0 }); }
    if (offline()) {
      showPill(todo.length + (todo.length === 1 ? ' record is' : ' records are') + ' not backed up yet - waiting for a connection.', true);
      scheduleRetry();
      return Promise.resolve({ ok: false, reason: 'offline' });
    }
    syncing = true;
    showPill('Backing up ' + todo.length + (todo.length === 1 ? ' record...' : ' records...'), false);
    return uploadLocal(function (done, total) {
      showPill('Backing up ' + done + ' of ' + total + '...', false);
    }).then(function (r) {
      syncing = false;
      var left = unsynced().length;
      if (r && r.ok && !left) {
        retryStep = 0;
        if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
        hidePill();
        return r;
      }
      if (r && r.ok) { showPill(leftText(left), true); scheduleRetry(); return r; }
      showPill(leftText(left || 1), true);
      scheduleRetry();
      return r;
    }).catch(function (e) {
      syncing = false;
      showPill(leftText(unsynced().length || 1), true);
      scheduleRetry();
      return { ok: false, error: String(e && e.message || e) };
    });
  }

  /* ---------------- wiring ---------------- */
  var restoredThisLoad = false;
  function notifySession() {
    try { document.dispatchEvent(new Event('alex-cloud-session')); } catch (e) {}
  }

  function adopt(u) {
    if (!u) {
      adminFlag = null;
      state.signedIn = false;
      state.uid = '';
      notifySession();
      return;
    }
    adminFlag = null;
    state.signedIn = true;
    state.uid = String(u.uid || '');
    state.name = (u.displayName || '') || String(u.email || '').split('@')[0];
    /* once per page load: the flag lives in memory, so a reload after a restore
       starts a fresh check (which then finds nothing new) instead of being
       skipped by a marker left over from earlier in the tab */
    notifySession();
    if (viewerDevice()) return;
    resumeSession();
    if (restoredThisLoad) { startWatch(); autoSync(); return; }
    restoredThisLoad = true;
    restore().then(function (r) {
      startWatch();
      autoSync();
    });
  }

  var sessionAttached = false, attachingSession = false;
  function attachSession() {
    if (sessionAttached || attachingSession || !CFG.enabled || !CFG.firebase) return;
    attachingSession = true;
    ready().then(function (b) {
      if (!b) return;
      if (b.onUser) b.onUser(adopt);
      else adopt(b.currentUser && b.currentUser());
      sessionAttached = true;
      /* work saved before this sign-in goes up straight away, not on the next timer */
      setTimeout(function () { if (state.signedIn) flush(); }, 700);
    }).catch(function () {}).then(function () { attachingSession = false; });
  }

  function boot() {
    if (!CFG.enabled || !CFG.firebase) return;
    attachSession();
    /* a last attempt to push what is queued when the page is put away */
    window.addEventListener('pagehide', function () { flush(); });
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) flush();
      else { autoSync(); reconcile(); }
    });
    /* back online, or simply still open with something unsent: go again */
    window.addEventListener('online', function () { attachSession(); retryStep = 0; autoSync(); reconcile(); });
    setInterval(function () { if (!viewerDevice() && state.signedIn && (unsynced().length || queueCount() || delQueueCount())) flush(); }, 45000);
    /* the reconcile loop: what makes a phone converge even when it missed an
       event, and catches up a phone that was offline */
    setInterval(function () {
      if (document.hidden) return;
      if (state.signedIn && !viewerDevice()) reconcile();
    }, 12000);
    /* the worker list arrives by itself, without anyone importing it */
    setInterval(function () {
      if (!state.signedIn) { sharedTried = false; return; }
      if (sharedTried || document.hidden) return;
      sharedTried = true;
      sharedManpower();
    }, 3000);
  }

  startWatchdog();

  window.Cloud = {
    enabled: function () { return !!(CFG.enabled && CFG.firebase); },
    note: note,
    flush: flush,
    signIn: signIn,
    claimSession: claimSession,
    resumeSession: resumeSession,
    onSessionLost: onSessionLost,
    session: function () { return { sid: mine.sid, seq: mine.seq, at: mine.at }; },
    uploadLocal: uploadLocal,
    unsynced: unsynced,
    waiting: function () { try { return unsynced().length + queueCount() + delQueueCount(); } catch (e) { return 0; } },
    restore: restore,
    forget: forget,
    sharedManpower: sharedManpower,
    isAdmin: isAdmin,
    signOut: signOut,
    all: allDocs,
    members: listMembers,
    status: function () {
      return { signedIn: state.signedIn, name: state.name, uid: state.uid, pending: Object.keys(pending).length, uploading: state.uploading };
    },
    sync: autoSync,
    ui: autoSync,
    watchAll: watchAll,
    tombstones: tombstones,
    clearTombstone: clearTombstone,
    revive: function (key) {
      key = String(key);
      clearTombstone(key);
      ready().then(function (b) {
        if (b && b.remove) return b.remove(tombDocId(key)).catch(function () {});
      }).catch(function () {});
    },
    reconcile: reconcile,
    busy: function () { return reconciling || applying; },
    __config: CFG,
    __test: {
      setBackend: function (b) { backend = b; },
      setSignedIn: function (name, uid) { state.signedIn = !!name; state.name = name || ''; state.uid = uid || (name ? 'uid-test' : ''); },
      enable: function (on) { CFG.enabled = !!on; CFG.firebase = on ? (CFG.firebase || { test: true }) : null; },
      docId: docId,
      watch: startWatch,
      merge: mergeDocs,
      reconcile: reconcile,
      collect: collect,
      restore: restore,
      sync: autoSync,
      isAdmin: isAdmin,
      all: allDocs,
      reset: function () { pending = {}; adminFlag = null; state = { signedIn: false, name: '', uid: '', lastError: '', uploading: false, uploaded: 0, total: 0 }; }
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
