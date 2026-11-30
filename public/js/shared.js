/* Things both screens use: avatars, answer shapes, sounds, confetti and small helpers. */
(function () {
  'use strict';

  // ---------- small helpers ----------

  // Builds a DOM element. Text always goes in as text, never as HTML, so a
  // nickname can never inject markup. Only our own SVG strings use `html`.
  function el(tag, attrs) {
    var node = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === 'class') node.className = v;
      else if (k === 'html') node.innerHTML = v;
      else if (k === 'text') node.textContent = v;
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : v);
    });
    for (var i = 2; i < arguments.length; i++) append(node, arguments[i]);
    return node;
  }
  function append(node, kid) {
    if (kid == null || kid === false) return;
    if (Array.isArray(kid)) kid.forEach(function (k) { append(node, k); });
    else node.appendChild(typeof kid === 'object' ? kid : document.createTextNode(String(kid)));
  }

  function ordinal(n) {
    var s = ['th', 'st', 'nd', 'rd'], v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  var store = {
    get: function (key) {
      try { return JSON.parse(localStorage.getItem('mctabaBlitz.' + key)); } catch (e) { return null; }
    },
    set: function (key, value) {
      try { localStorage.setItem('mctabaBlitz.' + key, JSON.stringify(value)); } catch (e) { /* private mode */ }
    },
    remove: function (key) {
      try { localStorage.removeItem('mctabaBlitz.' + key); } catch (e) { /* private mode */ }
    }
  };

  // ---------- answer tiles: four colours, each with its own shape ----------
  // The colours stay distinct for colour-blind players, and every tile also
  // has a shape and a letter, so colour is never the only clue.

  var TILES = [
    { name: 'Star', letter: 'A', color: '#1565C0', ink: '#FFFFFF',
      shape: '<path d="M50 6l13.2 28.3 31 3.9-22.8 21.3 5.9 30.7L50 75.1 22.7 90.2l5.9-30.7L5.8 38.2l31-3.9z"/>' },
    { name: 'Heart', letter: 'B', color: '#C2278F', ink: '#FFFFFF',
      shape: '<path d="M50 90C22 68 6 52 6 33 6 19 17 9 29 9c9 0 17 5 21 13 4-8 12-13 21-13 12 0 23 10 23 24 0 19-16 35-44 57z"/>' },
    { name: 'Moon', letter: 'C', color: '#F2B01E', ink: '#0F1B2D',
      shape: '<path d="M62 6a44 44 0 1 0 30 62A36 36 0 0 1 62 6z"/>' },
    { name: 'Hexagon', letter: 'D', color: '#0A8F6B', ink: '#FFFFFF',
      shape: '<path d="M50 4l40 23v46L50 96 10 73V27z"/>' }
  ];

  function shapeSVG(i) {
    var t = TILES[i];
    return '<svg class="shape" viewBox="0 0 100 100" aria-hidden="true" fill="' + t.ink +
      '" stroke="' + t.ink + '" stroke-width="6" stroke-linejoin="round">' + t.shape + '</svg>';
  }

  // ---------- avatars: 12 original characters ----------

  var BACKGROUNDS = ['#FFB877', '#FFE27A', '#8FE3C8', '#9AD2FF', '#CDB4FF', '#FFB3CF'];
  var INK = '#1B1B2F';

  function eye(x, y, r) {
    return '<circle cx="' + x + '" cy="' + y + '" r="' + r + '" fill="' + INK + '"/>' +
      '<circle cx="' + (x + r * 0.35) + '" cy="' + (y - r * 0.38) + '" r="' + (r * 0.4) + '" fill="#fff"/>' +
      '<circle cx="' + (x - r * 0.35) + '" cy="' + (y + r * 0.4) + '" r="' + (r * 0.18) + '" fill="#fff"/>';
  }
  function eyes(y, dx, r) { return eye(50 - dx, y, r) + eye(50 + dx, y, r); }
  function blush(y, dx) {
    return '<ellipse cx="' + (50 - dx) + '" cy="' + y + '" rx="5.5" ry="3.5" fill="#FF7E9D" opacity=".55"/>' +
      '<ellipse cx="' + (50 + dx) + '" cy="' + y + '" rx="5.5" ry="3.5" fill="#FF7E9D" opacity=".55"/>';
  }
  function smile(y, w, color) {
    return '<path d="M' + (50 - w) + ' ' + y + ' Q50 ' + (y + w * 1.1) + ' ' + (50 + w) + ' ' + y +
      '" fill="none" stroke="' + (color || INK) + '" stroke-width="2.6" stroke-linecap="round"/>';
  }
  // Draws the left half and mirrors it for the right.
  function both(svg) { return svg + '<g transform="translate(100 0) scale(-1 1)">' + svg + '</g>'; }
  function ring(cx, cy, radius, n, r, fill, offset) {
    var out = '';
    for (var i = 0; i < n; i++) {
      var a = (Math.PI * 2 * i) / n + (offset || 0);
      out += '<circle cx="' + (cx + Math.cos(a) * radius).toFixed(1) + '" cy="' + (cy + Math.sin(a) * radius).toFixed(1) +
        '" r="' + r + '" fill="' + fill + '"/>';
    }
    return out;
  }
  function spikes(cx, cy, outer, inner, n, fill) {
    var pts = [];
    for (var i = 0; i < n * 2; i++) {
      var a = (Math.PI * i) / n - Math.PI / 2, r = i % 2 ? inner : outer;
      pts.push((cx + Math.cos(a) * r).toFixed(1) + ',' + (cy + Math.sin(a) * r).toFixed(1));
    }
    return '<polygon points="' + pts.join(' ') + '" fill="' + fill + '" stroke="' + fill + '" stroke-width="3" stroke-linejoin="round"/>';
  }

  var AVATARS = {
    giraffe: { label: 'Giraffe', draw: function () {
      return both('<line x1="41" y1="30" x2="37" y2="13" stroke="#D99A2B" stroke-width="5" stroke-linecap="round"/>' +
          '<circle cx="37" cy="12" r="5" fill="#8A5524"/>' +
          '<ellipse cx="22" cy="40" rx="10" ry="5.5" transform="rotate(-25 22 40)" fill="#F2B93B"/>') +
        '<ellipse cx="50" cy="53" rx="26" ry="29" fill="#F9D255"/>' +
        '<circle cx="33" cy="36" r="4.5" fill="#D08A2A"/><circle cx="66" cy="35" r="5" fill="#D08A2A"/>' +
        '<circle cx="50" cy="30" r="3.5" fill="#D08A2A"/><circle cx="28" cy="54" r="3" fill="#D08A2A"/>' +
        '<circle cx="72" cy="52" r="3.2" fill="#D08A2A"/>' +
        '<ellipse cx="50" cy="71" rx="18" ry="12.5" fill="#FDEBB5"/>' +
        '<circle cx="44" cy="67" r="1.7" fill="#8A5524"/><circle cx="56" cy="67" r="1.7" fill="#8A5524"/>' +
        eyes(49, 13, 6.5) + smile(73, 6) + blush(60, 22);
    } },
    lion: { label: 'Lion cub', draw: function () {
      return '<circle cx="50" cy="53" r="33" fill="#C8651B"/>' + ring(50, 53, 33, 12, 9.5, '#C8651B') +
        both('<circle cx="29" cy="31" r="9" fill="#F9C45A"/><circle cx="29" cy="31" r="4.5" fill="#E98F6A"/>') +
        '<circle cx="50" cy="55" r="26" fill="#F9C45A"/>' +
        '<ellipse cx="50" cy="67" rx="12" ry="8.5" fill="#FEEBC4"/>' +
        '<path d="M44.5 61h11l-5.5 6z" fill="#6B3A1E" stroke="#6B3A1E" stroke-width="2" stroke-linejoin="round"/>' +
        '<path d="M50 67v3M50 70q-4 4-8 1M50 70q4 4 8 1" fill="none" stroke="#6B3A1E" stroke-width="2.2" stroke-linecap="round"/>' +
        eyes(51, 12, 6) + blush(61, 20);
    } },
    owl: { label: 'Owl', draw: function () {
      return both('<path d="M23 34L21 13l19 12z" fill="#7A4B30" stroke="#7A4B30" stroke-width="4" stroke-linejoin="round"/>') +
        '<circle cx="50" cy="55" r="33" fill="#8E5C3E"/>' +
        '<ellipse cx="50" cy="77" rx="17" ry="11" fill="#D2A679"/>' +
        '<path d="M42 75l3 3 3-3M52 75l3 3 3-3M47 82l3 3 3-3" fill="none" stroke="#8E5C3E" stroke-width="2" stroke-linecap="round"/>' +
        '<circle cx="36" cy="48" r="14.5" fill="#FFF6E5"/><circle cx="64" cy="48" r="14.5" fill="#FFF6E5"/>' +
        eye(37, 48, 7.5) + eye(63, 48, 7.5) +
        '<path d="M50 55l6 6-6 8-6-8z" fill="#F5A623" stroke="#F5A623" stroke-width="2" stroke-linejoin="round"/>';
    } },
    chameleon: { label: 'Chameleon', draw: function () {
      return '<path d="M28 46Q50 2 72 46z" fill="#3FAE4C" stroke="#3FAE4C" stroke-width="4" stroke-linejoin="round"/>' +
        '<ellipse cx="50" cy="57" rx="31" ry="25" fill="#62CE5E"/>' +
        '<path d="M43 30q7-6 14 0M40 38q10-7 20 0" fill="none" stroke="#2F9440" stroke-width="2.5" stroke-linecap="round"/>' +
        '<circle cx="24" cy="66" r="2.2" fill="#F9E05A"/><circle cx="77" cy="64" r="2.2" fill="#F9E05A"/><circle cx="71" cy="72" r="1.8" fill="#F9E05A"/>' +
        '<circle cx="33" cy="52" r="12.5" fill="#A6EC9C" stroke="#2F9440" stroke-width="2.5"/>' +
        '<circle cx="67" cy="52" r="12.5" fill="#A6EC9C" stroke="#2F9440" stroke-width="2.5"/>' +
        eye(35, 52, 5.5) + eye(65, 52, 5.5) +
        '<circle cx="47" cy="63" r="1.3" fill="#2F9440"/><circle cx="53" cy="63" r="1.3" fill="#2F9440"/>' +
        '<path d="M36 69Q50 80 64 69" fill="none" stroke="' + INK + '" stroke-width="2.6" stroke-linecap="round"/>';
    } },
    hippo: { label: 'Hippo', draw: function () {
      return both('<circle cx="29" cy="27" r="8.5" fill="#9C8FBE"/><circle cx="29" cy="27" r="4" fill="#F4A9C0"/>') +
        '<ellipse cx="50" cy="45" rx="27" ry="25" fill="#AEA1CE"/>' +
        '<ellipse cx="50" cy="66" rx="33" ry="21" fill="#C1B6DD"/>' +
        '<ellipse cx="39" cy="59" rx="3.6" ry="2.6" fill="#6F6193"/><ellipse cx="61" cy="59" rx="3.6" ry="2.6" fill="#6F6193"/>' +
        '<rect x="41" y="75.5" width="5.5" height="6.5" rx="2" fill="#fff"/><rect x="53.500" y="75.5" width="5.5" height="6.5" rx="2" fill="#fff"/>' +
        '<path d="M36 72Q50 80 64 72" fill="none" stroke="' + INK + '" stroke-width="2.6" stroke-linecap="round"/>' +
        eyes(41, 12, 6) + blush(54, 25);
    } },
    flamingo: { label: 'Flamingo', draw: function () {
      return '<path d="M50 102Q42 86 50 70" fill="none" stroke="#FF86AE" stroke-width="15" stroke-linecap="round"/>' +
        '<path d="M44 24q-4-10 2-16 4 6 2 14zM52 22q0-10 7-14 2 8-2 15zM60 26q4-8 11-8-1 8-7 12z" fill="#FF6F9F"/>' +
        '<circle cx="50" cy="49" r="28" fill="#FFA3C2"/>' +
        '<path d="M39 55Q50 48 61 55 60 73 50 79 40 73 39 55z" fill="#FFF4E0" stroke="#FFF4E0" stroke-width="2" stroke-linejoin="round"/>' +
        '<path d="M42.500 67Q50 71 57.500 67 56 76 50 79 44 76 42.500 67z" fill="#2B2B3A" stroke="#2B2B3A" stroke-width="2" stroke-linejoin="round"/>' +
        eyes(44, 14, 6.5) + blush(57, 23);
    } },
    tortoise: { label: 'Tortoise', draw: function () {
      return '<circle cx="50" cy="52" r="38" fill="#8A6A3B"/>' + ring(50, 52, 29, 9, 7.5, '#B8935A', -1.57) +
        '<ellipse cx="50" cy="60" rx="23" ry="22" fill="#A5DC82"/>' +
        '<path d="M40 43q10-6 20 0" fill="none" stroke="#7FBF5F" stroke-width="2.5" stroke-linecap="round"/>' +
        eyes(57, 10.5, 6) + smile(69, 6) + blush(67, 17);
    } },
    cheetah: { label: 'Cheetah', draw: function () {
      return both('<circle cx="27" cy="30" r="9.5" fill="#F2B43C"/><circle cx="27" cy="30" r="4.8" fill="#3B2A1A"/>') +
        '<circle cx="50" cy="55" r="29" fill="#F8C956"/>' +
        '<circle cx="42" cy="34" r="2.3" fill="#3B2A1A"/><circle cx="50" cy="31" r="2.3" fill="#3B2A1A"/><circle cx="58" cy="34" r="2.3" fill="#3B2A1A"/>' +
        '<circle cx="46" cy="39" r="1.8" fill="#3B2A1A"/><circle cx="54" cy="39" r="1.8" fill="#3B2A1A"/>' +
        both('<circle cx="25" cy="52" r="2" fill="#3B2A1A"/><circle cx="28" cy="62" r="2" fill="#3B2A1A"/>' +
          '<path d="M40 55Q36 63 39 72" fill="none" stroke="#3B2A1A" stroke-width="2.6" stroke-linecap="round"/>') +
        '<ellipse cx="50" cy="68" rx="12" ry="9" fill="#FFF4D8"/>' +
        '<path d="M45 62.500h10l-5 5.500z" fill="#3B2A1A" stroke="#3B2A1A" stroke-width="2" stroke-linejoin="round"/>' +
        '<path d="M50 68v2.500M50 70.500q-3.500 4-7 1M50 70.500q3.500 4 7 1" fill="none" stroke="#3B2A1A" stroke-width="2.2" stroke-linecap="round"/>' +
        eyes(50, 12, 6);
    } },
    elephant: { label: 'Elephant', draw: function () {
      return both('<ellipse cx="19" cy="48" rx="18" ry="23" fill="#8DAFD0"/><ellipse cx="20" cy="49" rx="11" ry="15" fill="#F6B8C8"/>') +
        '<circle cx="50" cy="47" r="27" fill="#A9C7E2"/>' +
        '<path d="M50 56V78Q50 90 61 86" fill="none" stroke="#97B8D6" stroke-width="14" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<path d="M45 66h10M45 73h10" stroke="#7D9FBF" stroke-width="2" stroke-linecap="round"/>' +
        both('<path d="M38 66q-2 7 3 10" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round"/>') +
        eyes(46, 14, 6) + blush(56, 21);
    } },
    zebra: { label: 'Zebra', draw: function () {
      return '<rect x="43" y="9" width="14" height="22" rx="6" fill="#2B2B3A"/>' +
        both('<ellipse cx="29" cy="25" rx="7.500" ry="12" transform="rotate(-22 29 25)" fill="#fff" stroke="#2B2B3A" stroke-width="2.5"/>' +
          '<ellipse cx="29" cy="26" rx="3.200" ry="6.500" transform="rotate(-22 29 26)" fill="#F4A9C0"/>') +
        '<ellipse cx="50" cy="53" rx="25" ry="30" fill="#fff"/>' +
        '<path d="M50 25l-4.500 13h9z" fill="#2B2B3A"/>' +
        both('<path d="M26 44l11 2.500-11.800 4zM25 56l10 1-9 5.500zM30 33l9 5-10.500 1z" fill="#2B2B3A"/>') +
        '<ellipse cx="50" cy="74" rx="17.500" ry="11.500" fill="#3A3A4D"/>' +
        '<circle cx="44" cy="71" r="1.8" fill="#9A9AB0"/><circle cx="56" cy="71" r="1.8" fill="#9A9AB0"/>' +
        smile(76, 5.500, '#fff') + eyes(50, 11.500, 6);
    } },
    parrot: { label: 'Parrot', draw: function () {
      return '<path d="M42 27q-6-12 0-20 6 8 4 20zM52 25q0-12 8-18 3 10-3 19z" fill="#FFCF3F"/>' +
        '<path d="M47 26q-2-12 3-19 5 7 3 19z" fill="#3B8FE0"/>' +
        '<circle cx="50" cy="53" r="29" fill="#F0504A"/>' +
        '<ellipse cx="25" cy="73" rx="8" ry="5" transform="rotate(35 25 73)" fill="#35B36E"/>' +
        '<ellipse cx="75" cy="73" rx="8" ry="5" transform="rotate(-35 75 73)" fill="#3B8FE0"/>' +
        '<circle cx="35" cy="48" r="11" fill="#fff"/><circle cx="65" cy="48" r="11" fill="#fff"/>' +
        eye(36, 48, 5.500) + eye(64, 48, 5.500) +
        '<path d="M40 57Q50 47 60 57 60 72 50 79 40 72 40 57z" fill="#FFCF3F" stroke="#FFCF3F" stroke-width="2" stroke-linejoin="round"/>' +
        '<path d="M44.500 69Q50 73 55.500 69 54 76 50 79 46 76 44.500 69z" fill="#D99500"/>' +
        '<circle cx="46" cy="59" r="1.2" fill="#B87A00"/><circle cx="54" cy="59" r="1.2" fill="#B87A00"/>';
    } },
    hedgehog: { label: 'Hedgehog', draw: function () {
      return spikes(50, 50, 44, 33, 15, '#7B5235') +
        both('<circle cx="30" cy="42" r="7" fill="#E9C08E"/><circle cx="30" cy="42" r="3.500" fill="#F4A9C0"/>') +
        '<ellipse cx="50" cy="61" rx="25" ry="23" fill="#F8DFB8"/>' +
        '<path d="M32 46Q50 30 68 46 58 41 50 44 42 41 32 46z" fill="#7B5235"/>' +
        '<circle cx="50" cy="65" r="4.200" fill="#2B2B3A"/><circle cx="51.300" cy="63.800" r="1.200" fill="#fff"/>' +
        eyes(56, 11.500, 5.800) + smile(72, 5) + blush(67, 18);
    } }
  };
  var AVATAR_NAMES = Object.keys(AVATARS);

  // `name` and `color` are looked up in our own tables, so the result is
  // always safe to use as HTML.
  function avatarSVG(name, color) {
    var a = AVATARS[name] || AVATARS.giraffe;
    var bg = BACKGROUNDS[color] || BACKGROUNDS[0];
    return '<svg class="avatar-svg" viewBox="0 0 100 100" role="img" aria-label="' + a.label + ' avatar">' +
      '<circle cx="50" cy="50" r="50" fill="' + bg + '"/>' + a.draw() + '</svg>';
  }
  function avatarEl(name, color, extraClass) {
    return el('span', { class: 'avatar' + (extraClass ? ' ' + extraClass : ''), html: avatarSVG(name, color) });
  }

  // ---------- sounds: all made on the spot with the Web Audio API ----------

  var Sound = {
    ctx: null,
    sfxOut: null,
    musicOut: null,
    noiseBuf: null,
    muted: store.get('muted') === true,
    musicOff: store.get('musicOff') === true,
    enabled: false, // each screen switches sound on for itself
    track: null,
    urgent: false,
    stepIndex: 0,
    nextTime: 0,
    clock: null,

    // Browsers only allow sound after a tap or click, so this runs on the first one.
    unlock: function () {
      if (!this.enabled) return;
      if (!this.ctx) {
        var AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.sfxOut = this.ctx.createGain();
        this.sfxOut.connect(this.ctx.destination);
        this.musicOut = this.ctx.createGain();
        this.musicOut.gain.value = this.musicLevel();
        this.musicOut.connect(this.ctx.destination);
        var len = this.ctx.sampleRate;
        this.noiseBuf = this.ctx.createBuffer(1, len, len);
        var data = this.noiseBuf.getChannelData(0);
        for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
      if (this.track && !this.clock) this.startClock();
      if (this.wanted && !this.fileBroken) this.playFile();
    },
    musicLevel: function () { return this.muted || this.musicOff ? 0 : 0.5; },
    setMuted: function (m) { this.muted = m; store.set('muted', m); this.applyLevels(); },
    setMusicOff: function (off) { this.musicOff = off; store.set('musicOff', off); this.applyLevels(); },
    applyLevels: function () {
      if (this.musicOut) this.musicOut.gain.setTargetAtTime(this.musicLevel(), this.ctx.currentTime, 0.05);
      if (this.wanted && !this.fileBroken) this.playFile();
    },

    // ----- building blocks -----
    ready: function (music) {
      if (!this.enabled || this.muted || (music && this.musicOff)) return false;
      if (!music) this.unlock();
      return !!this.ctx && this.ctx.state === 'running';
    },
    // One note. `at` is an exact audio-clock time (music) or a delay from now (effects).
    note: function (out, freq, at, dur, type, vol, slideTo) {
      var osc = this.ctx.createOscillator(), gain = this.ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, at);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, at + dur);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(vol, at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      osc.connect(gain).connect(out);
      osc.start(at);
      osc.stop(at + dur + 0.05);
    },
    hiss: function (out, at, dur, vol, cutoff, kind) {
      var src = this.ctx.createBufferSource(), filter = this.ctx.createBiquadFilter(), gain = this.ctx.createGain();
      src.buffer = this.noiseBuf;
      filter.type = kind || 'highpass';
      filter.frequency.value = cutoff;
      gain.gain.setValueAtTime(vol, at);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      src.connect(filter).connect(gain).connect(out);
      src.start(at, Math.random() * 0.5);
      src.stop(at + dur + 0.02);
    },
    tone: function (freq, start, dur, type, vol, slideTo) {
      if (!this.ready()) return;
      this.note(this.sfxOut, freq, this.ctx.currentTime + (start || 0), dur, type, vol || 0.12, slideTo);
    },
    notes: function (list, step, dur, type, vol) {
      for (var i = 0; i < list.length; i++) if (list[i]) this.tone(list[i], i * step, dur, type, vol);
    },
    burst: function (start, dur, vol, cutoff, kind) {
      if (!this.ready()) return;
      this.hiss(this.sfxOut, this.ctx.currentTime + (start || 0), dur, vol, cutoff, kind);
    },

    // ----- sound effects -----
    click: function () { this.tone(880, 0, 0.04, 'triangle', 0.05); },
    join: function () { this.notes([587, 880], 0.07, 0.16, 'triangle', 0.1); },
    leave: function () { this.tone(330, 0, 0.18, 'triangle', 0.09, 165); },
    go: function () { this.notes([392, 523, 659, 784, 1047], 0.08, 0.22, 'triangle', 0.12); this.burst(0.3, 0.35, 0.05, 5000); },
    question: function () { this.notes([330, 440, 554], 0.1, 0.22, 'sine', 0.1); },
    double: function () { this.notes([523, 784, 1047, 1568], 0.07, 0.3, 'triangle', 0.11); this.burst(0.2, 0.4, 0.04, 7000); },
    tick: function (last) { this.tone(last ? 990 : 660, 0, 0.09, 'square', 0.05); },
    answer: function () { this.tone(520, 0, 0.06, 'sine', 0.04); },
    lock: function () { this.tone(440, 0, 0.07, 'triangle', 0.1); this.tone(660, 0.06, 0.1, 'triangle', 0.1); },
    allIn: function () { this.notes([784, 1047, 1319], 0.06, 0.18, 'sine', 0.1); },
    timeUp: function () { this.notes([440, 330, 220], 0.12, 0.3, 'sawtooth', 0.06); this.burst(0, 0.25, 0.04, 800, 'lowpass'); },
    reveal: function () { this.notes([523, 659, 784, 1047], 0.08, 0.35, 'triangle', 0.11); },
    rise: function () { this.tone(220, 0, 0.6, 'sine', 0.07, 660); },
    correct: function () { this.notes([659, 784, 1047, 1319], 0.07, 0.25, 'triangle', 0.12); },
    wrong: function () { this.tone(220, 0, 0.3, 'sawtooth', 0.07, 110); this.tone(233, 0.02, 0.3, 'square', 0.03, 116); },
    board: function () { this.notes([392, 494, 587], 0.08, 0.25, 'sine', 0.1); },
    whoosh: function () { this.burst(0, 0.5, 0.07, 1200, 'bandpass'); this.tone(300, 0, 0.45, 'sine', 0.04, 900); },
    count: function () { for (var i = 0; i < 8; i++) this.tone(880 + i * 60, i * 0.09, 0.05, 'square', 0.025); },
    oops: function () { this.tone(196, 0, 0.16, 'square', 0.06); this.tone(147, 0.14, 0.22, 'square', 0.06); },
    done: function () { this.notes([784, 1175], 0.09, 0.2, 'sine', 0.09); },
    drum: function () {
      for (var i = 0; i < 12; i++) {
        this.tone(120, i * 0.075, 0.07, 'triangle', 0.05 + i * 0.006, 70);
        this.burst(i * 0.075, 0.05, 0.02 + i * 0.003, 2500);
      }
    },
    step: function (n) { this.notes([[392, 523], [440, 587], [523, 659]][n] || [], 0.12, 0.4, 'triangle', 0.12); this.tone(90, 0, 0.3, 'sine', 0.14, 45); },
    fanfare: function () {
      this.notes([523, 523, 523, 659, 784, 0, 659, 784, 1047], 0.13, 0.4, 'triangle', 0.13);
      this.notes([262, 0, 0, 330, 392, 0, 0, 392, 523], 0.13, 0.5, 'sine', 0.09);
      this.cheer();
    },
    cheer: function () {
      for (var i = 0; i < 24; i++) this.burst(0.9 + Math.random() * 2.2, 0.05 + Math.random() * 0.06, 0.03, 1500 + Math.random() * 3000, 'bandpass');
      this.burst(0.9, 2.6, 0.035, 2500, 'bandpass');
    },

    // ----- background music: two short original loops, played by a tiny step sequencer -----
    // Each bar is 16 steps. `chords` lists the bass note and the melody notes for each bar.
    TRACKS: {
      // Sunny and relaxed, for the lobby, scoreboard and results.
      lobby: {
        bpm: 104,
        chords: [
          { bass: 65.41, mel: [523.25, 659.25, 783.99, 659.25] },
          { bass: 55.0, mel: [440.0, 523.25, 659.25, 523.25] },
          { bass: 87.31, mel: [698.46, 880.0, 1046.5, 880.0] },
          { bass: 98.0, mel: [783.99, 987.77, 1174.66, 987.77] }
        ],
        bassSteps: [0, 6, 8, 11, 14],
        melSteps: [0, 2, 4, 6, 8, 10, 12, 14],
        kick: [0, 8], snare: [4, 12], hat: [2, 6, 10, 14],
        melType: 'triangle', melVol: 0.07, bassVol: 0.14
      },
      // Tick-tock thinking music while a question is open.
      think: {
        bpm: 118,
        chords: [
          { bass: 110.0, mel: [440.0, 523.25, 659.25, 523.25] },
          { bass: 110.0, mel: [440.0, 587.33, 659.25, 880.0] },
          { bass: 87.31, mel: [349.23, 440.0, 523.25, 440.0] },
          { bass: 98.0, mel: [392.0, 493.88, 587.33, 783.99] }
        ],
        bassSteps: [0, 2, 4, 6, 8, 10, 12, 14],
        melSteps: [0, 3, 6, 8, 11, 14],
        kick: [0, 8], snare: [], hat: [0, 4, 8, 12],
        melType: 'sine', melVol: 0.08, bassVol: 0.1
      }
    },
    // The background music is a recorded track (public/audio). It plays through a
    // normal audio element, which phones handle better than generated sound. If the
    // file cannot be loaded, the two built-in loops above are used instead.
    musicFile: '/audio/game-music.mp3',
    player: null,
    fileBroken: false,
    wanted: null,
    music: function (name) {
      if (!this.enabled) return;
      this.wanted = name || null;
      this.hurry(false);
      if (this.fileBroken) return this.loopMusic(this.wanted);
      if (!this.wanted) { if (this.player) this.player.pause(); return; }
      this.playFile();
    },
    playFile: function () {
      var self = this;
      if (this.muted || this.musicOff) { if (this.player) this.player.pause(); return; }
      if (!this.player) {
        this.player = new Audio(this.musicFile);
        this.player.loop = true;
        this.player.preload = 'auto';
        try { this.player.volume = 0.45; } catch (e) { /* iPhones fix the volume */ }
        this.player.addEventListener('error', function () {
          self.fileBroken = true;
          self.loopMusic(self.wanted);
        });
      }
      if (this.player.paused) {
        // Browsers refuse to start sound before the first tap. unlock() tries again then.
        var started = this.player.play();
        if (started && started.catch) started.catch(function () {});
      }
    },
    hurry: function (on) {
      this.urgent = !!on;
      if (this.player) { try { this.player.playbackRate = on ? 1.12 : 1; } catch (e) { /* not supported */ } }
    },
    loopMusic: function (name) {
      name = name || null;
      if (this.track !== name) { this.track = name; this.stepIndex = 0; this.nextTime = 0; }
      if (!name) return this.stopClock();
      if (this.ctx && !this.clock) this.startClock();
    },
    startClock: function () {
      var self = this;
      this.stopClock();
      this.clock = setInterval(function () { self.schedule(); }, 40);
    },
    stopClock: function () { clearInterval(this.clock); this.clock = null; },
    schedule: function () {
      var t = this.TRACKS[this.track];
      if (!t || !this.ctx || this.ctx.state !== 'running') return;
      var now = this.ctx.currentTime;
      if (this.nextTime < now) this.nextTime = now + 0.05;
      var stepLen = 60 / (t.bpm * (this.urgent ? 1.3 : 1)) / 4;
      while (this.nextTime < now + 0.15) {
        var step = this.stepIndex % 16;
        var chord = t.chords[Math.floor(this.stepIndex / 16) % t.chords.length];
        var at = this.nextTime, out = this.musicOut;
        if (t.bassSteps.indexOf(step) !== -1) this.note(out, chord.bass, at, stepLen * 1.8, 'triangle', t.bassVol);
        var m = t.melSteps.indexOf(step);
        if (m !== -1) this.note(out, chord.mel[m % chord.mel.length], at, stepLen * 2.2, t.melType, t.melVol);
        if (t.kick.indexOf(step) !== -1) this.note(out, 130, at, 0.16, 'sine', 0.22, 45);
        if (t.snare.indexOf(step) !== -1) this.hiss(out, at, 0.09, 0.05, 1800, 'bandpass');
        if (t.hat.indexOf(step) !== -1) this.hiss(out, at, 0.03, 0.03, 7000);
        this.nextTime += stepLen;
        this.stepIndex++;
      }
    }
  };

  // Sound may only start from a tap, click or key press. iPhones do not count
  // "pointer down", so several kinds of touch are listened for.
  ['pointerdown', 'touchend', 'mousedown', 'click', 'keydown'].forEach(function (type) {
    document.addEventListener(type, function () { Sound.unlock(); }, { capture: true, passive: true });
  });
  // Stop the music when the page is hidden (phone locked, tab switched).
  document.addEventListener('visibilitychange', function () {
    if (!Sound.player) return;
    if (document.hidden) Sound.player.pause();
    else if (Sound.wanted && !Sound.fileBroken) Sound.playFile();
  });

  // ---------- confetti ----------

  function confetti(ms) {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    var canvas = el('canvas', { class: 'confetti' });
    document.body.appendChild(canvas);
    var ctx = canvas.getContext('2d');
    var w = canvas.width = window.innerWidth, h = canvas.height = window.innerHeight;
    var colors = ['#F26522', '#FFD23F', '#1565C0', '#C2278F', '#0A8F6B', '#FFFFFF'];
    var bits = [];
    for (var i = 0; i < 180; i++) {
      bits.push({
        x: Math.random() * w, y: -20 - Math.random() * h * 0.6, s: 6 + Math.random() * 9,
        vx: -1.5 + Math.random() * 3, vy: 2 + Math.random() * 4, r: Math.random() * 6.3,
        vr: -0.2 + Math.random() * 0.4, c: colors[i % colors.length], round: i % 3 === 0
      });
    }
    var end = Date.now() + (ms || 7000);
    (function frame() {
      var left = end - Date.now();
      ctx.clearRect(0, 0, w, h);
      if (left <= 0) { canvas.remove(); return; }
      ctx.globalAlpha = Math.min(1, left / 1000);
      bits.forEach(function (b) {
        b.x += b.vx; b.y += b.vy; b.r += b.vr;
        if (b.y > h + 20) { b.y = -20; b.x = Math.random() * w; }
        ctx.save();
        ctx.translate(b.x, b.y);
        ctx.rotate(b.r);
        ctx.fillStyle = b.c;
        if (b.round) { ctx.beginPath(); ctx.arc(0, 0, b.s / 2, 0, 6.3); ctx.fill(); }
        else ctx.fillRect(-b.s / 2, -b.s / 4, b.s, b.s / 2);
        ctx.restore();
      });
      requestAnimationFrame(frame);
    })();
  }

  var BOLT = '<svg class="bolt" viewBox="0 0 24 24" aria-hidden="true"><path d="M13.500 1.500 4 13.500h6L8.500 22.500 19.500 9.500h-6.200z" fill="#F26522" stroke="#FFD23F" stroke-width="1.4" stroke-linejoin="round"/></svg>';


  // ---------- icons: small line drawings, used instead of emoji ----------

  var ICONS = {
    check: 'M5 12.5l4.5 4.5L19 7.5',
    x: 'M6 6l12 12M18 6L6 18',
    up: 'M12 19V5M6 11l6-6 6 6',
    down: 'M12 5v14M6 13l6 6 6-6',
    right: 'M5 12h14M13 6l6 6-6 6',
    left: 'M19 12H5M11 6l-6 6 6 6',
    plus: 'M12 5v14M5 12h14',
    trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3',
    edit: 'M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4',
    upload: 'M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3',
    download: 'M12 4v11M7 10.5l5 5 5-5M4 20h16',
    users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.5a6 6 0 0 1 3.5 5.5',
    sound: 'M4 9.5v5h3.5L12 19V5L7.5 9.5H4zM15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11',
    mute: 'M4 9.5v5h3.5L12 19V5L7.5 9.5H4zM16 9.5l5 5M21 9.5l-5 5',
    expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
    clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
    shield: 'M12 3l7 3v5.5c0 4.5-3 7.5-7 9.500-4-2-7-5-7-9.500V6l7-3zM9 12l2.200 2.200L15 10.500',
    image: 'M4 5h16v14H4zM4 16l4.500-4.500 3.500 3.500 3-3 5 5M8.500 9.500h.01',
    flame: 'M12 3c1 3.500 5 5.500 5 10a5 5 0 0 1-10 0c0-2 1-3.500 2-4.500.500 1.500 1 2 2 2.500C11 8.500 11 5.500 12 3z',
    info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 7.800v.2',
    alert: 'M12 4l9 16H3l9-16zM12 10v4.500M12 17.300v.2',
    play: 'M7 5l12 7-12 7V5z',
    skip: 'M5 5l9 7-9 7V5zM18 5v14',
    refresh: 'M20 12a8 8 0 1 1-2.300-5.600M20 4v5h-5',
    link: 'M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1',
    file: 'M6 3h8l4 4v14H6zM14 3v4h4',
    music: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
    musicOff: 'M9 18V8M9 5l11-2v9M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM4 4l16 16',
    trophy: 'M8 4h8v5a4 4 0 0 1-8 0V4zM8 6H4v1a3 3 0 0 0 4 3M16 6h4v1a3 3 0 0 1-4 3M12 13v4M8 20h8M9.500 17h5'
  };
  function icon(name) {
    return '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" ' +
      'stroke-linecap="round" stroke-linejoin="round"><path d="' + (ICONS[name] || '') + '"/></svg>';
  }
  function iconEl(name) { return el('span', { class: 'ico-wrap', html: icon(name) }); }

  // ---------- toasts: short messages that slide in and leave on their own ----------

  function toast(text, kind, ms) {
    var box = document.getElementById('toasts');
    if (!box) {
      box = el('div', { id: 'toasts', class: 'toasts', role: 'status', 'aria-live': 'polite' });
      document.body.appendChild(box);
    }
    kind = kind || 'info';
    var node = el('div', { class: 'toast ' + kind },
      el('span', { class: 'toast-ico', html: icon(kind === 'good' ? 'check' : kind === 'bad' ? 'alert' : 'info') }),
      el('span', { class: 'toast-text', text: text }));
    var gone = false;
    var close = function () {
      if (gone) return;
      gone = true;
      node.classList.add('leaving');
      setTimeout(function () { node.remove(); }, 220);
    };
    node.addEventListener('click', close);
    box.appendChild(node);
    while (box.children.length > 3) box.firstChild.remove();
    setTimeout(close, ms || (kind === 'bad' ? 6000 : 3500));
    return { close: close, update: function (t) { node.querySelector('.toast-text').textContent = t; } };
  }

  // ---------- dialogs: our own confirm box instead of the browser's ----------

  function dialog(opts) {
    return new Promise(function (resolve) {
      var previous = document.activeElement;
      var done = function (answer) {
        document.removeEventListener('keydown', onKey, true);
        back.classList.add('leaving');
        setTimeout(function () { back.remove(); }, 180);
        if (previous && previous.focus) previous.focus();
        resolve(answer);
      };
      var yes = el('button', { class: 'btn' + (opts.danger ? ' danger' : ''), type: 'button', onclick: function () { done(true); } }, opts.yes || 'OK');
      var no = opts.no === false ? null : el('button', { class: 'ghost', type: 'button', onclick: function () { done(false); } }, opts.no || 'Cancel');
      var panel = el('div', { class: 'dialog', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'dialogTitle' },
        el('h2', { id: 'dialogTitle', text: opts.title }),
        opts.text && el('p', { text: opts.text }),
        el('div', { class: 'dialog-actions' }, no, yes));
      var back = el('div', { class: 'modal-back', onclick: function (e) { if (e.target === back) done(false); } }, panel);
      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); done(false); }
        if (e.key === 'Tab') {
          var items = panel.querySelectorAll('button');
          var first = items[0], last = items[items.length - 1];
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
      }
      document.addEventListener('keydown', onKey, true);
      document.body.appendChild(back);
      (opts.danger && no ? no : yes).focus();
    });
  }

  // A question picture. Hides itself if the link is broken.
  function pictureEl(src, cls) {
    if (!src) return null;
    var img = el('img', { class: cls || 'q-pic', src: src, alt: '', referrerpolicy: 'no-referrer', decoding: 'async' });
    var box = el('div', { class: 'q-media' }, img);
    img.addEventListener('error', function () { box.remove(); });
    return box;
  }

  window.MB = {
    el: el, ordinal: ordinal, store: store, TILES: TILES, shapeSVG: shapeSVG,
    AVATARS: AVATARS, AVATAR_NAMES: AVATAR_NAMES, BACKGROUNDS: BACKGROUNDS,
    avatarSVG: avatarSVG, avatarEl: avatarEl, Sound: Sound, confetti: confetti, BOLT: BOLT,
    icon: icon, iconEl: iconEl, toast: toast, dialog: dialog, pictureEl: pictureEl
  };
})();
