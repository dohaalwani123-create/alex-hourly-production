/* Alex Apparels · device users
   A local lock on this device only. A username and a password are asked for
   when the app opens, but there is no server and nothing is checked, so this is
   NOT real security: it only keeps one person's data apart from another's on
   the same phone, and it is the ground a real login can be built on later.

   How the separation works: every key the app stores starts with "alex", and
   this file redirects those keys into a folder per user, for example
   "u1-a1b2::alexReport_v2". The old unprefixed keys are never deleted and never
   overwritten. The first user created on a device gets a copy of them, and a
   backup of the old keys is kept under alexBackup_v1.

   The password itself is never stored. Only a salted PBKDF2 hash is kept, and
   it is not checked on sign-in (any password is accepted, as agreed for this
   step). It is there so a real login can verify it later. */
(function () {
  'use strict';

  var REG = 'alexUsers_v1';   /* the accounts on this device */
  var BAK = 'alexBackup_v1';  /* a copy of the old keys, never touched again */
  var APP_KEYS = [
    'alexReport_v2',
    'alexMonthly_v1',
    'alexMonthlySel_v1',
    'alexCurrentReport_v1',
    'alexView_v1',
    'alexStages_v1',
    'alexTab_v1',
    'alexManpower_v1',
    'alexDemoReports_v1'
  ];

  var ls = window.localStorage;
  var orig = {
    get: ls.getItem.bind(ls),
    set: ls.setItem.bind(ls),
    rem: ls.removeItem.bind(ls)
  };

  /* ---------------- key routing ---------------- */
  function isApp(k) {
    return typeof k === 'string' && k.slice(0, 4) === 'alex' && k !== REG && k !== BAK;
  }
  var ns = 'guest::';
  function full(k) { return isApp(k) ? ns + k : k; }
  function viewOnlyProfile(u) { return !!(u && (u.adminStart || isRaga(u.name))); }
  function protectsData(k) {
    return viewOnlyProfile(me) && /^(alexReport_v2|alexMonthly_v1|alexStages_v1|alexManpower_v1|alexDemoReports_v1)$/.test(k);
  }

  try {
    ls.getItem = function (k) { return orig.get(full(k)); };
    ls.setItem = function (k, v) { if (!protectsData(k)) return orig.set(full(k), v); };
    ls.removeItem = function (k) { if (!protectsData(k)) return orig.rem(full(k)); };
  } catch (e) {
    /* a browser that refuses still runs the app, just without the separation */
  }

  /* ---------------- accounts ---------------- */
  function readReg() {
    try {
      var o = JSON.parse(orig.get(REG) || 'null');
      if (o && Array.isArray(o.users)) return o;
    } catch (e) {}
    return { v: 1, users: [], current: '', migrated: false };
  }
  function writeReg(r) {
    try { orig.set(REG, JSON.stringify(r)); } catch (e) {}
  }
  function userById(r, id) {
    for (var i = 0; i < r.users.length; i++) if (r.users[i] && r.users[i].id === id) return r.users[i];
    return null;
  }
  function isRaga(name) { return String(name || '').trim().toLowerCase() === 'raga'; }
  function userByName(r, name) {
    var n = String(name || '').trim().toLowerCase();
    for (var i = 0; i < r.users.length; i++) {
      if (r.users[i] && String(r.users[i].name || '').trim().toLowerCase() === n) return r.users[i];
    }
    return null;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------------- hashing (never the password itself) ---------------- */
  function bytesToHex(a) {
    var s = '', i;
    for (i = 0; i < a.length; i++) s += ('0' + a[i].toString(16)).slice(-2);
    return s;
  }
  function hexToBytes(h) {
    var a = new Uint8Array(Math.max(0, String(h || '').length / 2)), i;
    for (i = 0; i < a.length; i++) a[i] = parseInt(String(h).substr(i * 2, 2), 16) || 0;
    return a;
  }
  function randHex(n) {
    var a = new Uint8Array(n);
    try { window.crypto.getRandomValues(a); } catch (e) {
      for (var i = 0; i < n; i++) a[i] = Math.floor(Math.random() * 256);
    }
    return bytesToHex(a);
  }
  function weakHash(s) {
    var h = 0x811c9dc5, i;
    for (i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = (h * 0x01000193) >>> 0; }
    return ('00000000' + h.toString(16)).slice(-8);
  }
  function hashPass(pw, salt) {
    var c = window.crypto;
    if (!(c && c.subtle && c.subtle.importKey && window.TextEncoder)) {
      return Promise.resolve('fnv:' + weakHash(String(salt) + '|' + String(pw)));
    }
    return c.subtle.importKey('raw', new TextEncoder().encode(String(pw)), 'PBKDF2', false, ['deriveBits'])
      .then(function (key) {
        return c.subtle.deriveBits({ name: 'PBKDF2', salt: hexToBytes(salt), iterations: 120000, hash: 'SHA-256' }, key, 256);
      })
      .then(function (bits) { return 'pbkdf2:' + bytesToHex(new Uint8Array(bits)); })
      .catch(function () { return 'fnv:' + weakHash(String(salt) + '|' + String(pw)); });
  }

  /* ---------------- moving the old data in ---------------- */
  function migrate(u) {
    var pre = 'u' + u.id + '::';
    if (!orig.get(BAK)) {
      var snap = {}, n = 0;
      APP_KEYS.forEach(function (k) {
        var v = orig.get(k);
        if (v != null) { snap[k] = v; n++; }
      });
      if (n) {
        try { orig.set(BAK, JSON.stringify({ savedAt: Date.now(), keys: snap })); } catch (e) {}
      }
    }
    var moved = 0;
    APP_KEYS.forEach(function (k) {
      var v = orig.get(k);
      if (v == null) return;
      if (orig.get(pre + k) == null) {
        try { orig.set(pre + k, v); moved++; } catch (e) {}
      }
    });
    return moved;
  }

  /* ---------------- boot ---------------- */
  var reg = readReg();
  var me = userById(reg, reg.current);
  if (me) ns = 'u' + me.id + '::';
  if (viewOnlyProfile(me)) document.body.classList.add('alex-admin-viewer');

  function signOut() {
    var gone = false;
    var finish = function () {
      if (gone) return;
      gone = true;
      var r = readReg();
      r.current = '';
      writeReg(r);
      location.reload();
    };
    /* close the account session as well as the device profile, so the next
       person on this phone cannot keep using it */
    try {
      if (window.Cloud && window.Cloud.signOut) {
        window.Cloud.signOut().then(finish).catch(finish);
        setTimeout(finish, 1800);
        return;
      }
    } catch (e) {}
    finish();
  }

  /* ---------------- sign-in attempts ---------------- */
  /* Five wrong passwords for one username start a cooldown: one minute, then
     two, four, up to fifteen. It is kept on this device, so reloading the page
     or closing the browser does not clear it. A right password after the wait
     goes through normally. */
  var TRIES_KEY = 'xlgtries_v1';
  var MAX_TRIES = 5;

  function triesAll() {
    try {
      var o = JSON.parse(localStorage.getItem(TRIES_KEY) || 'null');
      return o && typeof o === 'object' ? o : {};
    } catch (e) { return {}; }
  }
  function triesSave(o) {
    try { localStorage.setItem(TRIES_KEY, JSON.stringify(o)); } catch (e) {}
  }
  function triesKey(name) { return String(name || '').trim().toLowerCase(); }
  function waitText(sec) {
    if (sec >= 60) {
      var m = Math.ceil(sec / 60);
      return m + (m === 1 ? ' minute' : ' minutes');
    }
    return sec + (sec === 1 ? ' second' : ' seconds');
  }
  function lockLeft(name) {
    var e = triesAll()[triesKey(name)];
    if (!e || !e.until) return 0;
    var left = Math.ceil((Number(e.until) - Date.now()) / 1000);
    return left > 0 ? left : 0;
  }
  function noteWrong(name) {
    var all = triesAll(), k = triesKey(name);
    var e = all[k] || { fails: 0, until: 0, blocks: 0 };
    e.fails = (Number(e.fails) || 0) + 1;
    if (e.fails >= MAX_TRIES) {
      e.blocks = (Number(e.blocks) || 0) + 1;
      e.until = Date.now() + Math.min(900, 60 * Math.pow(2, e.blocks - 1)) * 1000;
      e.fails = 0;
    }
    all[k] = e;
    triesSave(all);
    return e.until ? Math.ceil((e.until - Date.now()) / 1000) : 0;
  }
  function clearWrong(name) {
    var all = triesAll(), k = triesKey(name);
    if (all[k]) { delete all[k]; triesSave(all); }
  }

  /* ---------------- one open device ---------------- */
  /* The account is open somewhere else. Say so plainly, in Arabic, and close
     this device. Nothing on this device is deleted, and anything not yet sent
     is pushed before it closes, so no typed work is lost. */
  function sessionLostNotice(info) {
    if (document.getElementById('sessLost')) return;
    var box = document.createElement('div');
    box.id = 'sessLost';
    box.setAttribute('dir', 'ltr');
    box.style.cssText = 'position:fixed;inset:0;z-index:9500;display:flex;align-items:center;justify-content:center;' +
      'padding:18px;background:rgba(9,14,20,.55);font-family:inherit';
    box.innerHTML =
      '<div style="max-width:400px;width:100%;background:#fff;border-radius:16px;padding:20px 18px;' +
        'box-shadow:0 24px 60px rgba(0,0,0,.35);text-align:left">' +
        '<h2 style="margin:0 0 10px;font-size:18px;color:#0f1720">This account is open on another device</h2>' +
        '<p style="margin:0 0 16px;font-size:15px;line-height:1.7;color:#3a4750">' +
          'Someone signed in to this account on another device, so this device is no longer the active one ' +
          'and will sign out now. Everything on this device is kept, and anything that has not been uploaded ' +
          'yet will go up when you sign in here again.' +
        '</p>' +
        '<button type="button" id="sessLostGo" style="display:block;width:100%;height:52px;border:0;border-radius:14px;' +
          'background:#1f5eff;color:#fff;font:inherit;font-size:16px;font-weight:700;cursor:pointer">' +
          'OK, sign this device out</button>' +
      '</div>';
    document.body.appendChild(box);
    var done = false;
    function go() {
      if (done) return;
      done = true;
      var b = document.getElementById('sessLostGo');
      if (b) { b.disabled = true; b.textContent = 'بيتقفل…'; }
      var finish = function () { signOut(); };
      try {
        if (window.Cloud && window.Cloud.flush) {
          window.Cloud.flush().then(finish).catch(finish);
          setTimeout(finish, 2500);
          return;
        }
      } catch (e) {}
      finish();
    }
    document.getElementById('sessLostGo').addEventListener('click', go);
    setTimeout(go, 12000);
  }
  /* auth.js loads before cloud.js, so the notice handler has to be attached
     once cloud.js exists, not at this line. */
  function registerSessionLost() {
    try { if (window.Cloud && window.Cloud.onSessionLost) window.Cloud.onSessionLost(sessionLostNotice); } catch (e) {}
  }
  registerSessionLost();
  window.addEventListener('load', registerSessionLost);
  document.addEventListener('alex-cloud-session', registerSessionLost);
  setTimeout(registerSessionLost, 0);
  setTimeout(registerSessionLost, 800);

  function style() {
    if (document.getElementById('gateStyle')) return;
    var st = document.createElement('style');
    st.id = 'gateStyle';
    st.textContent = [
      '.gate{position:fixed;inset:0;z-index:9000;display:flex;align-items:center;justify-content:center;padding:18px;',
      'background:#eef2f6;font-family:inherit;overflow:auto}',
      '.gate-card{width:100%;max-width:380px;background:#fff;border-radius:16px;box-shadow:0 18px 50px rgba(15,23,32,.18);overflow:hidden}',
      '.gate-top{background:#0f1720;color:#fff;padding:18px 20px}',
      '.gate-top b{display:block;font-size:15px;letter-spacing:.02em}',
      '.gate-top span{display:block;font-size:12px;opacity:.7;margin-top:2px}',
      '.gate-body{padding:18px 20px 20px}',
      '.gate-body h2{margin:0 0 4px;font-size:16px;color:#0f1720}',
      '.gate-body p{margin:0 0 14px;font-size:12px;line-height:1.5;color:#5a6a78}',
      '.gate-fld{display:block;margin:0 0 10px}',
      '.gate-fld span{display:block;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#6b7a88;margin-bottom:5px}',
      '.gate-fld input{display:block;width:100%;box-sizing:border-box;height:44px;padding:0 12px;font:inherit;font-size:15px;border:1px solid #cbd5dd;border-radius:10px;background:#fff;color:#0f1720}',
      '.gate-fld input:focus{outline:none;border-color:#1f5eff;box-shadow:0 0 0 3px rgba(31,94,255,.15)}',
      '.gate-go{display:block;width:100%;height:46px;line-height:46px;padding:0;margin-top:6px;border:0;border-radius:11px;background:#1f5eff;color:#fff;font:inherit;font-size:15px;font-weight:700;text-align:center;cursor:pointer}',
      '.gate-go:disabled{opacity:.6}',
      '.gate-err{min-height:16px;margin:8px 0 0;font-size:12px;color:#c0392b}',
      '.gate-note{margin:14px 0 0;font-size:11px;line-height:1.5;color:#7b8894}',
      '.gate-who{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px}',
      '.gate-chip{border:1px solid #cbd5dd;background:#f6f8fa;border-radius:999px;padding:6px 11px;font:inherit;font-size:12px;line-height:normal;color:#0f1720;text-align:center;cursor:pointer}',
      '.gate-chip:hover{color:#1f5eff}',
      '.gate-chip-wrap{display:inline-flex;align-items:stretch;border:1px solid #cbd5dd;background:#f6f8fa;border-radius:999px;overflow:hidden}',
      '.gate-chip-wrap:hover{border-color:#1f5eff}',
      '.gate-chip-wrap .gate-chip{border:0;background:transparent;border-radius:0;padding:6px 3px 6px 11px}',
      '.gate-chip-x{display:inline-flex;align-items:center;justify-content:center;width:22px;padding:0;border:0;border-left:1px solid #dde3e9;background:transparent;color:#8593a1;cursor:pointer}',
      '.gate-chip-x svg{width:9px;height:9px}',
      '.gate-chip-x:hover{color:#c0392b;background:#fdeaea}',
      '.gate-confirm{flex-basis:100%;display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:8px 10px;border-radius:10px;border:1px solid #f0d59a;background:#fff8e6;font-size:11.5px;line-height:1.4;color:#5a4a20}',
      '.gate-confirm-txt{flex:1 1 100%}',
      '.gate-confirm button{border:1px solid #cbd5dd;background:#fff;border-radius:7px;padding:3px 9px;font:inherit;font-size:11px;cursor:pointer}',
      '.gate-chip-yes{border-color:#c0392b;color:#c0392b}',
      '.who-btn{margin-left:8px;display:inline-flex;flex-direction:column;align-items:flex-start;gap:1px;max-width:112px;padding:5px 9px;border:1px solid rgba(255,255,255,.22);border-radius:9px;background:transparent;color:#fff;font:inherit;cursor:pointer}',
      '.who-btn b{font-size:11px;font-weight:700;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.who-btn span{font-size:9.5px;opacity:.65;letter-spacing:.04em;text-transform:uppercase}',
      '.who-btn:hover{border-color:rgba(255,255,255,.5)}',
      '.gate-bar{position:fixed;left:12px;right:12px;bottom:12px;z-index:8000;display:flex;gap:10px;align-items:center;justify-content:space-between;',
      'background:#0f1720;color:#fff;border-radius:12px;padding:11px 14px;font-size:12px;line-height:1.45;box-shadow:0 10px 30px rgba(15,23,32,.25)}',
      '.gate-bar button{border:0;background:rgba(255,255,255,.16);color:#fff;border-radius:8px;padding:6px 10px;font:inherit;font-size:11px;cursor:pointer}',
      '@media (max-width:420px){.who-btn{max-width:84px}}'
    ].join('');
    document.head.appendChild(st);
  }

  function buildGate() {
    style();
    var users = reg.users || [];
    var cloudOn = !!(window.Cloud && window.Cloud.enabled());
    var d = document.createElement('div');
    d.className = 'gate';
    d.innerHTML =
      '<div class="gate-card">' +
        '<div class="gate-top"><b>ALEX APPARELS</b><span>Hourly production</span></div>' +
        '<div class="gate-body">' +
          '<h2>Who is using this device?</h2>' +
          (cloudOn
            ? '<p>Sign in with your team account. Your work is saved to the account and comes back on any phone you sign in on.</p>'
            : '<p>Each username keeps its own data on this device. Nothing is sent anywhere.</p>') +
          '<div class="gate-who" id="gateWho"></div>' +
          '<label class="gate-fld"><span>Username</span>' +
            '<input id="gateName" autocomplete="username" autocapitalize="none" spellcheck="false" dir="auto" placeholder="Your name"></label>' +
          '<label class="gate-fld"><span>Password</span>' +
            '<input id="gatePass" type="password" autocomplete="current-password" placeholder="' + (cloudOn ? 'Your password' : 'Anything you will remember') + '"></label>' +
          (cloudOn
            ? '<label class="gate-fld"><span>Team code</span>' +
              '<input id="gateCode" autocapitalize="none" spellcheck="false" placeholder="Once, the first time"></label>'
            : '') +
          '<button type="button" class="gate-go" id="gateGo">Enter</button>' +
          '<p class="gate-err" id="gateErr"></p>' +
          '<p class="gate-note">' + (cloudOn
            ? 'The password is checked with the account online. The first time you sign in, the team code is what creates your account.'
            : 'This is a local lock, not a secure login: there is no server to check a password against, and anyone who opens this browser can read the data on this device.') + '</p>' +
        '</div>' +
      '</div>';
    document.body.appendChild(d);

    var nameIn = d.querySelector('#gateName');
    var passIn = d.querySelector('#gatePass');
    var codeIn = d.querySelector('#gateCode');
    var go = d.querySelector('#gateGo');
    var err = d.querySelector('#gateErr');

    /* The suggestions are drawn from the device register. Removing one only
       marks that profile as hidden: the profile, its id and the data filed
       under that id stay exactly where they are, and typing the name still
       opens it. Nothing is deleted, on this phone or in the account. */
    var whoBox = d.querySelector('#gateWho');

    function paintWho() {
      if (!whoBox) return;
      var reg2 = readReg();
      var shown = (reg2.users || []).filter(function (u) { return u && !u.hidden; });
      if (!shown.length) { whoBox.innerHTML = ''; whoBox.style.display = 'none'; return; }
      whoBox.style.display = '';
      whoBox.innerHTML = shown.map(function (u) {
        return '<span class="gate-chip-wrap">' +
            '<button type="button" class="gate-chip" data-name="' + esc(u.name) + '">' + esc(u.name) + '</button>' +
            '<button type="button" class="gate-chip-x" data-remove="' + esc(u.name) + '" title="Remove from this list" ' +
              'aria-label="Remove ' + esc(u.name) + ' from the suggestions on this device">' +
              '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 2.5l5 5M7.5 2.5l-5 5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>' +
            '</button></span>';
      }).join('');
      whoBox.querySelectorAll('.gate-chip').forEach(function (c) {
        c.addEventListener('click', function () {
          nameIn.value = c.getAttribute('data-name');
          passIn.focus();
        });
      });
      whoBox.querySelectorAll('.gate-chip-x').forEach(function (x) {
        x.addEventListener('click', function (ev) {
          if (ev && ev.stopPropagation) ev.stopPropagation();
          askRemove(x.getAttribute('data-remove'));
        });
      });
    }

    function askRemove(name) {
      var wrap = null;
      whoBox.querySelectorAll('.gate-chip-wrap').forEach(function (w) {
        var chip = w.querySelector('.gate-chip');
        if (chip && chip.getAttribute('data-name') === name) wrap = w;
      });
      if (!wrap) return;
      wrap.className = 'gate-chip-wrap gate-confirm';
      wrap.innerHTML = '<span class="gate-confirm-txt">Remove ' + esc(name) + ' from this list? ' +
          'The account and its data stay; you can still sign in by typing the name.</span>' +
        '<button type="button" class="gate-chip-yes">Remove</button>' +
        '<button type="button" class="gate-chip-no">Keep</button>';
      wrap.querySelector('.gate-chip-yes').addEventListener('click', function () {
        var reg3 = readReg();
        var u = userByName(reg3, name);
        if (u) { u.hidden = true; writeReg(reg3); }
        paintWho();
      });
      wrap.querySelector('.gate-chip-no').addEventListener('click', function () { paintWho(); });
    }

    paintWho();

    function submit() {
      var name = String(nameIn.value || '').trim();
      var pass = String(passIn.value || '');
      err.textContent = '';
      if (!name) { err.textContent = 'Type a username.'; nameIn.focus(); return; }
      if (!pass) { err.textContent = 'Type a password.'; passIn.focus(); return; }
      var left0 = lockLeft(name);
      if (left0 > 0) {
        err.textContent = 'Too many wrong passwords for ' + name + '. Try again in ' + waitText(left0) + '.';
        passIn.value = '';
        passIn.focus();
        return;
      }
      go.disabled = true;
      go.textContent = 'Opening…';
      var code = codeIn ? String(codeIn.value || '').trim() : '';
      var wantsAdmin = isRaga(name);

      /* the device profile always comes first and always works on its own.
         When the shared store is switched on, the same username and password
         also open the account that follows the person to other phones. */
      function openDevice(result) {
        var r = readReg();
        var u = userByName(r, name);
        var first = !r.users.some(function (item) { return item && !viewOnlyProfile(item); });
        if (!u) {
          u = { id: (r.users.length + 1) + '-' + randHex(3), name: name, salt: randHex(8), hash: '', created: Date.now() };
          r.users.push(u);
        } else if (u.hidden) {
          /* they are using this device again, so the name earns its place back
             in the list. Only the suggestion changes, never the profile. */
          u.hidden = false;
        }
        return hashPass(pass, u.salt).then(function (h) {
          u.hash = h;
          if (result && result.admin) u.adminStart = true;
          u.lastIn = Date.now();
          var moved = 0;
          if (first && !r.migrated && !viewOnlyProfile(u)) {
            moved = migrate(u);
            r.migrated = true;
          }
          if (moved) r.moved = moved;
          r.current = u.id;
          writeReg(r);
          /* this device is the one open on the account now: the other device
             is told and closes. The read-only admin view never claims. */
          var claim = (window.Cloud && window.Cloud.claimSession)
            ? window.Cloud.claimSession(!!(result && result.admin) || isRaga(name) || viewOnlyProfile(u))
            : Promise.resolve(null);
          return claim.catch(function () {}).then(function () { location.reload(); });
        });
      }

      if (!cloudOn) {
        go.disabled = false;
        go.textContent = 'Enter';
        err.textContent = 'The password is checked online, and the app cannot reach the account right now. ' +
          'Check the connection and try again.';
        return;
      }

      /* a failed account check never opens a device profile. The password is the
         only way in; the data already on this phone stays locked behind it. */
      function stillLocal(why) {
        go.disabled = false;
        go.textContent = 'Enter';
        err.textContent = why;
      }

      window.Cloud.signIn(name, pass, code).then(function (res) {
        if (res && res.ok && (!wantsAdmin || res.admin)) { clearWrong(name); return openDevice(res); }
        if (wantsAdmin) {
          /* the admin sign-in is checked by the same account, so a wrong password
             here counts exactly like any other and earns the same wait */
          var waitA = noteWrong(name);
          if (waitA > 0) {
            stillLocal('Too many wrong passwords for ' + name + '. Try again in ' + waitText(waitA) + '.');
          } else {
            var eA = triesAll()[triesKey(name)] || {};
            var leftA = Math.max(0, MAX_TRIES - (Number(eA.fails) || 0));
            stillLocal('Wrong password for ' + name + '. ' + leftA + (leftA === 1 ? ' try' : ' tries') + ' left before a short wait.');
          }
          passIn.value = '';
          passIn.focus();
          return;
        }
        /* This SDK reports a wrong password as "invalid credential", the same
           error as an unknown account, so the app asks for the team code first.
           For a name this phone already knows, that means a wrong password, and
           it counts. A failed sign-up for a name that already exists counts too. */
        var knownHere = !!userByName(readReg(), name);
        var wrongPass = !!(res && (res.reason === 'signin-failed' || res.reason === 'create-failed' ||
          (res.reason === 'needs-code' && knownHere)));
        if (res && res.reason === 'needs-code' && !knownHere) {
          stillLocal('Almost there. Type the team code once to finish setting up this phone.');
          if (codeIn) codeIn.focus();
        } else if (wrongPass) {
          var wait1 = noteWrong(name);
          if (wait1 > 0) {
            stillLocal('Too many wrong passwords for ' + name + '. Try again in ' + waitText(wait1) + '.');
          } else {
            var e1 = triesAll()[triesKey(name)] || {};
            var leftN = Math.max(0, MAX_TRIES - (Number(e1.fails) || 0));
            stillLocal('Wrong password for ' + name + '. ' + leftN + (leftN === 1 ? ' try' : ' tries') + ' left before a short wait.');
          }
          passIn.value = '';
          passIn.focus();
        } else {
          stillLocal('The shared account did not answer. Nothing on this phone was changed.');
        }
      }).catch(function () {
        stillLocal('The shared account did not answer. Nothing on this phone was changed.');
      });
    }

    go.addEventListener('click', submit);
    passIn.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
    nameIn.addEventListener('keydown', function (e) { if (e.key === 'Enter') passIn.focus(); });
    nameIn.focus();
  }

  function addWho() {
    var bar = document.querySelector('.appbar');
    if (!bar || !me) return;
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'who-btn';
    b.setAttribute('aria-label', 'Sign out of ' + (me.name || 'this user'));
    b.innerHTML = '<b>' + esc(me.name || '') + '</b><span>sign out</span>';
    b.addEventListener('click', signOut);
    bar.appendChild(b);
  }

  function movedNotice() {
    var n = Number(reg.moved || 0);
    if (!n || !me) return;
    var r = readReg();
    delete r.moved;
    writeReg(r);
    var bar = document.createElement('div');
    bar.className = 'gate-bar';
    bar.innerHTML = '<span>' + esc(me.name || 'Your') + '\u2019s data is ready here. ' +
      'The data that was already on this device was copied in, and a backup of the old data is kept in this browser.</span>' +
      '<button type="button">OK</button>';
    bar.querySelector('button').addEventListener('click', function () { bar.remove(); });
    document.body.appendChild(bar);
    setTimeout(function () { bar.remove(); }, 12000);
  }

  /* Paint the admin destination before Firebase restores its session. This is
     only a loading screen; IEView still verifies the live role before names. */
  var adminLanding = null, landingTimer = null;
  function showAdminLanding() {
    if (!me || (!me.adminStart && !isRaga(me.name)) || adminLanding) return;
    var p = document.createElement('section');
    p.id = 'ieAdminLanding';
    p.setAttribute('aria-label', 'IE · all people');
    p.innerHTML = '<div class="ie-landing-head"><b>IE · all people</b><small>Read-only</small></div>' +
      '<p id="ieLandingStatus" role="status">Opening the people list…</p>' +
      '<button type="button" id="ieSignInAgain" hidden>Sign in again</button>';
    var css = document.createElement('style');
    css.textContent = '#ieAdminLanding{position:fixed;inset:0;z-index:8600;overflow:auto;background:#eef2f6;color:#0f1720;font-family:inherit}' +
      '#ieAdminLanding .ie-landing-head{box-sizing:border-box;min-height:62px;background:#0f1720;color:white;padding:12px 14px;display:flex;flex-direction:column;gap:3px;font-size:14px}' +
      '#ieAdminLanding small{opacity:.7;font-size:11px}#ieLandingStatus{margin:22px 14px 12px;font-size:13px;color:#44586a}' +
      '#ieSignInAgain{margin:0 14px;padding:10px 14px;font:inherit;font-size:13px;border:1px solid #c4d3df;border-radius:8px;background:white;color:#123a9e;cursor:pointer}';
    document.head.appendChild(css);
    p.querySelector('#ieSignInAgain').addEventListener('click', signOut);
    document.body.appendChild(p);
    adminLanding = p;
    landingTimer = setTimeout(function () {
      if (!adminLanding) return;
      adminLanding.querySelector('#ieLandingStatus').textContent = 'The online admin session is not ready. If the list does not open, check your connection or sign in again.';
      adminLanding.querySelector('#ieSignInAgain').hidden = false;
    }, 9000);
  }
  window.AlexAuthLanding = { viewer: function () { return viewOnlyProfile(me); }, signOut: signOut, ready: function () {
    if (!adminLanding) return;
    clearTimeout(landingTimer);
    adminLanding.remove(); adminLanding = null;
  } };
  showAdminLanding();

  function boot() {
    style();
    if (!me) { buildGate(); return; }
    addWho();
    movedNotice();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
