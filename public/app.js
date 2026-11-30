/* Devran — Nöbet Çizelgesi Planlayıcısı (arayüz). Geliştirici: İsmail Taha Gürlek.
 * Tek veri kaynağı, üç görünüm: Çizelge, Nöbet İsimleri, Puantaj.
 * Davranışlar masaüstü uygulamasıyla (nobetprogramiV2/ui/app.js), kurallar sunucudaki model.py ile aynıdır.
 * Harici kütüphane kullanılmaz (CDN bağımlılığı yok). */
(function () {
  'use strict';

  var MODE = document.body.getAttribute('data-mode'); // 'admin' | 'view'
  var EDIT = MODE === 'admin';

  var MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
  var DAYS_SHORT = ['PTS', 'SAL', 'ÇAR', 'PER', 'CUM', 'CMT', 'PAZ'];   // Pazartesi = 0
  var DAYS_FULL = ['PAZARTESİ', 'SALI', 'ÇARŞAMBA', 'PERŞEMBE', 'CUMA', 'CUMARTESİ', 'PAZAR'];
  var TR_ALPHABET = 'ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVWXYZ';
  var TABS = EDIT ? [['cizelge', 'Çizelge'], ['isimler', 'Nöbet İsimleri'], ['puantaj', 'Puantaj']]
                  : [['cizelge', 'Çizelge'], ['isimler', 'Nöbet İsimleri']];   // puantajda TC no var: yalnızca yönetici

  var S = {
    doc: null, rev: 0, published: {}, available: [], user: null,
    ym: null, tab: 'cizelge', tool: 'cycle', excuse: 'YI',
    sel: null, painting: null, undo: [],
    dirty: false, saving: false, saveTimer: null, saveError: null, loadError: null,
    menu: false, modal: null
  };

  /* ================= Yardımcılar ================= */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function trUpper(s) { return String(s || '').replace(/i/g, 'İ').replace(/ı/g, 'I').toUpperCase(); }
  function trKey(s) {
    var u = trUpper(s), out = [];
    for (var i = 0; i < u.length; i++) {
      var idx = TR_ALPHABET.indexOf(u[i]);
      out.push(idx >= 0 ? idx : 100 + u.charCodeAt(i));
    }
    return out;
  }
  function cmpKeys(a, b) {
    for (var i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
    return a.length - b.length;
  }
  function num(x) { return Math.round(x * 100) / 100; }
  function storeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function storeSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* yoksay */ } }
  function newId() { return 'p' + Math.random().toString(16).slice(2, 10); }
  function textColor(hex) {
    var h = (hex || '#ffffff').replace('#', '');
    var r = parseInt(h.substr(0, 2), 16), g = parseInt(h.substr(2, 2), 16), b = parseInt(h.substr(4, 2), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) < 150 ? '#FFFFFF' : '#111827';
  }

  function ymParts(ym) { var p = ym.split('-'); return [parseInt(p[0], 10), parseInt(p[1], 10)]; }
  function ymOf(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2); }
  function ymShift(ym, n) { var p = ymParts(ym); return ymOf(new Date(p[0], p[1] - 1 + n, 1)); }
  function dim(ym) { var p = ymParts(ym); return new Date(p[0], p[1], 0).getDate(); }
  function weekday(ym, day) { var p = ymParts(ym); return (new Date(p[0], p[1] - 1, day).getDay() + 6) % 7; }
  function weekends(ym) {
    var out = [];
    for (var d = 1; d <= dim(ym); d++) if (weekday(ym, d) >= 5) out.push(d);
    return out;
  }
  function ymLabel(ym) { var p = ymParts(ym); return MONTHS[p[1] - 1] + ' ' + p[0]; }
  function ymTitle(ym) { var p = ymParts(ym); return p[0] + ' ' + trUpper(MONTHS[p[1] - 1]) + ' AYI'; }
  function fmtDate(ym, day) { var p = ymParts(ym); return ('0' + day).slice(-2) + '.' + ('0' + p[1]).slice(-2) + '.' + p[0]; }

  /* ================= Ayarlar ve kurallar (model.py ile aynı) ================= */
  function cfg() { return S.doc.settings; }
  function shiftTypes() { return cfg().nobetTipleri || []; }
  function hoursMap() {
    var out = {};
    shiftTypes().forEach(function (t) { out[String(t.kod)] = Number(t.saat); });
    return out;
  }
  function excuseList() { return cfg().mazeretKodlari || []; }
  function excuseOf(code) {
    var list = excuseList();
    for (var i = 0; i < list.length; i++) if (list[i].kod === code) return list[i];
    return null;
  }
  function puantajCode(ex) { return ex && ex.puantajaIslenir ? (ex.puantajKodu || '') : ''; }
  function isSpecialist(p) {
    var kw = (cfg().uzmanAnahtarKelime || 'uzm').toLowerCase();
    return (p.title || '').toLowerCase().indexOf(kw) >= 0;
  }
  function puantajOrder(list) {
    return list.slice().sort(function (a, b) {
      var sa = isSpecialist(a) ? 0 : 1, sb = isSpecialist(b) ? 0 : 1;
      return sa !== sb ? sa - sb : cmpKeys(trKey(a.name), trKey(b.name));
    });
  }
  function defaultHolidays(ym) { return cfg().haftaSonuTatil === false ? [] : weekends(ym); }
  function getMonth(ym) {
    var m = S.doc.months[ym];
    return m ? { schedule: m.schedule || {}, holidays: m.holidays || [] } : { schedule: {}, holidays: defaultHolidays(ym) };
  }
  function ensureMonth(ym) {
    if (!S.doc.months[ym]) S.doc.months[ym] = { schedule: {}, holidays: defaultHolidays(ym) };
    return S.doc.months[ym];
  }
  function monthPhysicians(ym) {
    var sched = getMonth(ym).schedule, used = {};
    Object.keys(sched).forEach(function (k) { if (sched[k]) used[k.slice(0, k.lastIndexOf('-'))] = true; });
    return S.doc.physicians.filter(function (p) { return p.active !== false || used[p.id]; });
  }
  function cellVal(ym, pid, day) { return getMonth(ym).schedule[pid + '-' + day] || ''; }

  function computeStats(ym) {
    var phys = monthPhysicians(ym), month = getMonth(ym), n = dim(ym), hours = hoursMap();
    var per = {}, daily = {}, total = 0;
    for (var d = 1; d <= n; d++) daily[d] = 0;
    phys.forEach(function (p) {
      var c = 0, h = 0;
      for (var d = 1; d <= n; d++) {
        var v = month.schedule[p.id + '-' + d];
        if (v && hours.hasOwnProperty(v)) { c++; h += hours[v]; daily[d]++; }   // mazeretler sayılmaz
      }
      per[p.id] = { count: c, hours: num(h) };
      total += c;
    });
    var hi = null, lo = null, sum = 0;
    phys.forEach(function (p) {
      var h = per[p.id].hours; sum += h;
      if (!hi || h > per[hi.id].hours) hi = p;
      if (!lo || h < per[lo.id].hours) lo = p;
    });
    return { per: per, daily: daily, total: total, avg: phys.length ? sum / phys.length : 0, hi: hi, lo: lo, perDay: total / n };
  }

  function isimlerRows(ym) {
    var phys = monthPhysicians(ym), month = getMonth(ym), hours = hoursMap(), rows = [];
    for (var d = 1; d <= dim(ym); d++) {
      var mesai = [], tam = [], kismi = [];
      phys.forEach(function (p) {
        var v = month.schedule[p.id + '-' + d] || '';
        if (!hours.hasOwnProperty(v)) return;
        var label = (isSpecialist(p) ? 'UZM.DR.' : 'DR.') + p.name, h = hours[v];
        if (h >= 24) tam.push(label); else if (h > 8) kismi.push(label + '(' + num(h) + ')'); else mesai.push(label);
      });
      var nobet = tam.concat(kismi), cols = [nobet[0] || '', nobet[1] || '', nobet[2] || ''];
      if (nobet.length > 3) cols[2] = nobet.slice(2).join('+');
      rows.push({ day: d, weekday: DAYS_FULL[weekday(ym, d)], holiday: month.holidays.indexOf(d) >= 0, mesai: mesai.join('+'), nobet: cols });
    }
    var doctors = phys.map(function (p, i) { return (i + 1) + '.' + (isSpecialist(p) ? 'ACİL UZM.DR.' : 'DR.') + p.name; });
    return { rows: rows, doctors: doctors };
  }

  function canonical(physicians, month) {
    var keys = Object.keys(month.schedule || {}).filter(function (k) { return month.schedule[k]; }).sort();
    return JSON.stringify({
      p: physicians.map(function (p) { return [p.id, p.name, p.displayName, p.color, p.title, p.tc || '']; }),
      s: keys.map(function (k) { return [k, month.schedule[k]]; }),
      h: (month.holidays || []).slice().sort(function (a, b) { return a - b; })
    });
  }
  function publishState() {
    var snap = S.published[S.ym];
    if (!snap) return 'none';
    return canonical(snap.physicians, snap.month) === canonical(monthPhysicians(S.ym), getMonth(S.ym)) ? 'same' : 'changed';
  }

  /* ================= Sunucu ================= */
  function api(method, url, body) {
    var opts = { method: method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    return fetch(url, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (r.status === 401) { location.href = 'nobet_login.html'; throw new Error(j.message || 'Oturum kapalı'); }
        j.__status = r.status;
        return j;
      });
    });
  }

  function markDirty() {
    S.dirty = true;
    clearTimeout(S.saveTimer);
    S.saveTimer = setTimeout(save, 700);
    renderStatus();
  }

  function save() {
    clearTimeout(S.saveTimer);
    if (S.saving) return S.saving;
    if (!S.dirty) return Promise.resolve();
    S.dirty = false;
    var payload = { baseRev: S.rev, data: S.doc };
    S.saving = api('POST', '/api/working-data', payload).then(function (j) {
      if (j.success) { S.rev = j.rev; S.saveError = null; return; }
      if (j.__status === 409 && j.conflict) {
        S.doc = j.data; S.rev = j.rev; S.undo = []; S.saveError = null;
        toast('Veri başka bir cihazda değiştirilmiş. Güncel hali yüklendi; son değişikliğinizi kontrol edin.', true);
        render();
        return;
      }
      S.dirty = true;
      S.saveError = j.message || 'Kaydedilemedi';
      if (j.__status !== 400) S.saveTimer = setTimeout(save, 5000);
      else toast(S.saveError, true);
    }, function () {
      S.dirty = true;
      S.saveError = 'Sunucuya ulaşılamıyor';
      S.saveTimer = setTimeout(save, 5000);
    }).then(function () {
      S.saving = false;
      renderStatus();
      if (S.dirty && !S.saveError) return save();
    });
    renderStatus();
    return S.saving;
  }

  function flush() {
    return Promise.resolve(save()).then(function () {
      if (S.saving) return flush();
      if (S.dirty) throw new Error(S.saveError || 'Kaydedilemedi');
    });
  }

  window.addEventListener('beforeunload', function (e) {
    if (EDIT && (S.dirty || S.saving)) { e.preventDefault(); e.returnValue = ''; }
  });

  /* ================= Düzenleme ================= */
  function pushUndo() {
    S.undo.push({ ym: S.ym, month: S.doc.months[S.ym] ? clone(S.doc.months[S.ym]) : null });
    if (S.undo.length > 100) S.undo.shift();
  }
  function undo() {
    var u = S.undo.pop();
    if (!u) { toast('Geri alınacak işlem yok'); return; }
    if (u.month) S.doc.months[u.ym] = u.month; else delete S.doc.months[u.ym];
    S.ym = u.ym;
    markDirty(); render();
  }
  function setCell(pid, day, value) {
    var m = ensureMonth(S.ym), key = pid + '-' + day;
    if ((m.schedule[key] || '') === value) return false;
    if (value) m.schedule[key] = value; else delete m.schedule[key];
    return true;
  }
  function toolValue(current) {
    if (S.tool === 'cycle') {
      var order = shiftTypes().map(function (t) { return String(t.kod); }).concat(['']);
      var i = order.indexOf(current);
      return i === -1 ? '' : order[(i + 1) % order.length];
    }
    if (S.tool === 'clear') return '';
    var target = S.tool === 'excuse' ? S.excuse : S.tool;
    return current === target ? '' : target;
  }
  function toggleHoliday(day) {
    pushUndo();
    var m = ensureMonth(S.ym), i = m.holidays.indexOf(day);
    if (i >= 0) m.holidays.splice(i, 1); else m.holidays.push(day);
    m.holidays.sort(function (a, b) { return a - b; });
    markDirty(); render();
  }

  /* ================= Çizim ================= */
  function renderTop() {
    var k = S.doc ? cfg().kurum : {};
    var canPrev = EDIT || S.available.indexOf(S.ym) > 0;
    var canNext = EDIT || (S.available.indexOf(S.ym) >= 0 && S.available.indexOf(S.ym) < S.available.length - 1);
    $('top').innerHTML =
      '<div class="brand" title="Devran · Geliştirici: İsmail Taha Gürlek"><img src="brand/devran-isaret.svg" alt="Devran">' +
      '<div><div class="bname">Devran' + (k.hastaneAdi ? '<small>' + esc(k.hastaneAdi) + '</small>' : '') + '</div>' +
      '<span>' + esc(k.birimAdi || '') + '</span></div></div>' +
      '<div class="monthnav">' +
      '<button class="btn ghost icon" data-act="prev" ' + (canPrev ? '' : 'disabled') + ' aria-label="Önceki ay">‹</button>' +
      '<strong>' + (S.ym ? esc(ymLabel(S.ym)) : '—') + '</strong>' +
      '<button class="btn ghost icon" data-act="next" ' + (canNext ? '' : 'disabled') + ' aria-label="Sonraki ay">›</button></div>' +
      '<div class="tabs" role="tablist">' + TABS.map(function (t) {
        return '<button role="tab" data-tab="' + t[0] + '" class="' + (S.tab === t[0] ? 'on' : '') + '">' + t[1] + '</button>';
      }).join('') + '</div>' +
      '<div class="spacer"></div>' +
      '<span class="who">' + esc(S.user ? S.user.username : '') + ' · ' + (EDIT ? 'Yönetici' : 'Pratisyen') + '</span>' +
      (EDIT ? '' : '<button class="btn" data-act="reload">Yenile</button>') +
      '<button class="btn icon" data-act="fullscreen" title="Tam ekran">⛶</button>' +
      '<button class="btn" data-act="logout">Çıkış</button>';
  }

  function renderToolbar() {
    var bar = $('toolbar');
    if (!EDIT) {
      bar.innerHTML = '<span id="status">' + statusChip() + '</span><div class="spacer"></div>' +
        (S.published[S.ym] ? '<button class="btn" data-act="copy">Kopyalanabilir tablo</button>' : '');
      return;
    }
    var excusePicker = '<select data-act="excuse" aria-label="Mazeret türü">' + excuseList().map(function (e) {
      return '<option value="' + esc(e.kod) + '"' + (S.excuse === e.kod ? ' selected' : '') + '>' + esc(e.kod + ' — ' + e.ad) + '</option>';
    }).join('') + '</select>';
    var tools = '<button class="btn' + (S.tool === 'cycle' ? ' on' : '') + '" data-tool="cycle" title="Tıkla: ' +
      esc(shiftTypes().map(function (t) { return t.kod; }).join(' → ')) + ' → boş. Dolu hücreyi sürükleyerek taşı (Ctrl ile kopyala).">Döngü</button>' +
      shiftTypes().map(function (t) {
        return '<button class="btn' + (S.tool === String(t.kod) ? ' on' : '') + '" data-tool="' + esc(t.kod) + '" title="' + esc(t.ad) + '">' + esc(t.kod) + '</button>';
      }).join('') +
      '<button class="btn' + (S.tool === 'clear' ? ' on' : '') + '" data-tool="clear" title="Sil fırçası">Sil</button>' +
      '<button class="btn' + (S.tool === 'excuse' ? ' on' : '') + '" data-tool="excuse" title="Mazeret fırçası: seçip hücrelerin üzerinden sürükleyin">Mazeret</button>';
    bar.innerHTML = '<span class="label">Araç:</span>' + tools + excusePicker +
      '<button class="btn ghost" data-act="undo" title="Ctrl+Z"' + (S.undo.length ? '' : ' disabled') + '>↶ Geri al</button>' +
      '<span class="sep"></span>' +
      '<button class="btn" data-act="physicians">Hekimler</button>' +
      '<button class="btn" data-act="settings">Ayarlar</button>' +
      '<span class="sep"></span>' +
      '<span class="menu"><button class="btn" data-act="menu">Excel çıktısı ▾</button>' +
      (S.menu ? '<div class="menu-pop">' +
        '<button data-export="puantaj">Puantaj<small>Resmi aylık bildirim çizelgesi</small></button>' +
        '<button data-export="renkli">Nöbet Listesi (renkli)<small>Hekim sütunlu, renkli liste</small></button>' +
        '<button data-export="isimler">Nöbet İsimleri<small>Yazdırılabilir günlük isim listesi</small></button>' +
        '</div>' : '') + '</span>' +
      '<button class="btn" data-act="copy">Kopyalanabilir tablo</button>' +
      '<button class="btn danger" data-act="clearmonth">Temizle</button>' +
      '<div class="spacer"></div><span id="status"></span>' +
      '<button class="btn primary" data-act="publish">Yayınla</button>';
    renderStatus();
  }

  function statusChip() {
    if (EDIT) {
      if (S.saveError) return '<span class="chip err" title="' + esc(S.saveError) + '">Kaydedilemedi · tekrar deneniyor</span>';
      if (S.dirty || S.saving) return '<span class="chip">Kaydediliyor…</span>';
    }
    var snap = S.published[S.ym];
    if (!snap) return '<span class="chip">' + (EDIT ? 'Yayınlanmadı' : 'Bu ay yayınlanmadı') + '</span>';
    var when = snap.publishedAt ? new Date(snap.publishedAt).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
    if (EDIT && publishState() === 'changed') return '<span class="chip warn">Yayınlanmamış değişiklik var</span>';
    return '<span class="chip ok">' + (EDIT ? 'Yayında' : 'Yayın tarihi') + (when ? ' · ' + esc(when) : '') + '</span>';
  }
  function renderStatus() { var el = $('status'); if (el) el.innerHTML = statusChip(); }

  function renderStats() {
    var el = $('stats');
    if (!S.doc || !S.ym || (!EDIT && !S.published[S.ym]) || !monthPhysicians(S.ym).length) { el.innerHTML = ''; return; }
    var st = computeStats(S.ym);
    el.innerHTML =
      '<span>Toplam nöbet: <b>' + st.total + '</b></span>' +
      '<span>Ortalama yük: <b>' + st.avg.toFixed(1) + ' s</b></span>' +
      (st.hi ? '<span>En yüksek: <b>' + esc(st.hi.displayName) + ' ' + st.per[st.hi.id].hours + ' s</b></span>' : '') +
      (st.lo ? '<span>En düşük: <b>' + esc(st.lo.displayName) + ' ' + st.per[st.lo.id].hours + ' s</b></span>' : '') +
      '<span>Günlük ort. hekim: <b>' + st.perDay.toFixed(1) + '</b></span>' +
      (EDIT && S.tab !== 'isimler' ? '<span class="hint">İpucu: gün numarasına tıklayınca tatil işaretlenir · seçili hücrede 2/1/8/Del tuşları</span>' : '');
  }

  function dayLevel(count) {
    // 2 = yeşil (yeterli), 1 = sarı (az), 0 = kırmızı; eşikler Ayarlar → Kurallar ve renkler
    var e = cfg().gunlukHekimEsik || {}, yesil = +e.yesil || 3, sari = +e.sari || 1;
    return count >= yesil ? 2 : count >= sari ? 1 : 0;
  }

  function cellView(p, v) {
    var hours = hoursMap();
    if (!v) return { cls: '', style: '', text: '', title: '' };
    if (hours.hasOwnProperty(v)) return { cls: '', style: 'background:' + p.color + ';color:' + textColor(p.color), text: v, title: '' };
    var ex = excuseOf(v);
    var mc = cfg().mazeretRengi || '#FEE2E2';   // Ayarlar → Kurallar ve renkler → Mazeret rengi
    if (ex) return { cls: ' ex', style: 'background:' + mc + ';color:' + textColor(mc), text: v === 'B' ? '' : v, title: ex.ad };
    return { cls: ' ex', style: '', text: v, title: 'Tanımsız kod' };
  }

  function renderCizelge() {
    var phys = monthPhysicians(S.ym), month = getMonth(S.ym), st = computeStats(S.ym), n = dim(S.ym);
    if (!phys.length) {
      return '<div class="empty"><b>Henüz hekim yok</b>' + (EDIT ? '<button class="btn primary" data-act="physicians">Hekim ekle</button>' : '') + '</div>';
    }
    var drag = EDIT && S.tool === 'cycle';
    var h = '<table class="grid"><thead><tr><th class="corner">Gün</th>';
    phys.forEach(function (p) {
      var s = st.per[p.id];
      h += '<th class="' + (p.active === false ? 'inactive' : '') + '" title="' + esc(p.name + ' (' + p.title + ')' + (p.active === false ? ' — pasif' : '')) + '">' +
        '<span class="ph-name">' + esc(p.displayName || p.name) + '</span>' +
        '<span class="ph-stat">' + s.count + '× · ' + s.hours + 's</span>' +
        '<span class="ph-bar" style="background:' + esc(p.color) + '"></span></th>';
    });
    h += '</tr></thead><tbody>';
    for (var d = 1; d <= n; d++) {
      var hol = month.holidays.indexOf(d) >= 0, c = st.daily[d];
      h += '<tr' + (hol ? ' class="hol"' : '') + '><th' + (EDIT ? ' class="can" data-hday="' + d + '" title="Tatil olarak işaretle / kaldır"' : '') + '>' +
        '<span class="dn">' + d + '</span><span class="dw">' + DAYS_SHORT[weekday(S.ym, d)] + '</span>' +
        '<span class="badge b' + dayLevel(c) + '" title="O gün nöbet/mesai tutan hekim sayısı">' + c + '</span></th>';
      phys.forEach(function (p) {
        var v = month.schedule[p.id + '-' + d] || '', cv = cellView(p, v);
        var sel = S.sel && S.sel.p === p.id && S.sel.d === d ? ' sel' : '';
        h += '<td class="c' + cv.cls + sel + '" data-p="' + p.id + '" data-d="' + d + '"' +
          (cv.style ? ' style="' + cv.style + '"' : '') + (cv.title ? ' title="' + esc(cv.title) + '"' : '') +
          (drag && v ? ' draggable="true"' : '') + '>' + esc(cv.text) + '</td>';
      });
      h += '</tr>';
    }
    return h + '</tbody></table>';
  }

  function renderIsimler() {
    var r = isimlerRows(S.ym), k = cfg().kurum;
    var h = '<div class="pad"><h1 class="doc-title">' + esc(trUpper(k.hastaneAdi)) + ' — ' + esc(ymTitle(S.ym)) + ' NÖBET LİSTESİ</h1>' +
      '<p class="doc-sub">Çizelgeden otomatik oluşur; "Nöbet İsimleri" Excel çıktısı bu tabloyla aynıdır.' + (EDIT ? ' Düzenleme için Çizelge sekmesini kullanın.' : '') + '</p>' +
      '<table class="sheet"><thead><tr><th>Tarih</th><th>Gün</th><th>MESAİ (08:00-16:00) 8</th>' +
      '<th>NÖBET (08:00-08:00) 24</th><th>NÖBET (08:00-08:00) 24</th><th>NÖBET (08:00-08:00) 24</th><th>DOKTOR</th></tr></thead><tbody>';
    r.rows.forEach(function (row, i) {
      h += '<tr><td>' + fmtDate(S.ym, row.day) + '</td><td class="' + (row.holiday ? 'hol' : '') + '">' + row.weekday + '</td>' +
        '<td>' + esc(row.mesai) + '</td><td>' + esc(row.nobet[0]) + '</td><td>' + esc(row.nobet[1]) + '</td><td>' + esc(row.nobet[2]) + '</td>' +
        '<td>' + esc(r.doctors[i] || '') + '</td></tr>';
    });
    return h + '</tbody></table></div>';
  }

  function renderPuantaj() {
    var phys = puantajOrder(monthPhysicians(S.ym)), month = getMonth(S.ym), n = dim(S.ym), st = computeStats(S.ym), hours = hoursMap();
    var upper = cfg().puantajBuyukHarf !== false;
    var h = '<div class="pad"><h1 class="doc-title">' + esc(ymTitle(S.ym)) + ' BİLDİRİMİ PUANTAJ ÇİZELGESİ</h1>' +
      '<p class="doc-sub">Sıralama: önce uzmanlar, sonra tabipler (alfabetik). Hücreler seçili araçla düzenlenebilir. Son sütun ekranda bilgi amaçlı toplam saattir.</p>' +
      '<table class="sheet puantaj"><thead><tr><th>Sıra</th><th>TC Kimlik No</th><th>Adı Soyadı</th><th>Branş</th>';
    for (var d = 1; d <= n; d++) h += '<th class="d' + (month.holidays.indexOf(d) >= 0 ? ' hol' : '') + '">' + d + '</th>';
    h += '<th>Saat</th></tr></thead><tbody>';
    phys.forEach(function (p, i) {
      h += '<tr><td class="num">' + (i + 1) + '</td><td>' + esc(p.tc || '') + '</td><td>' + esc(upper ? trUpper(p.name) : p.name) + '</td>' +
        '<td>' + (isSpecialist(p) ? 'UZM.DR.' : 'TABİP') + '</td>';
      for (var d = 1; d <= n; d++) {
        var v = month.schedule[p.id + '-' + d] || '', text = '', title = '', cls = 'd' + (month.holidays.indexOf(d) >= 0 ? ' hol' : '');
        if (hours.hasOwnProperty(v)) text = num(hours[v]);
        else if (v) { var ex = excuseOf(v); text = ex ? puantajCode(ex) : v; title = ex ? ex.ad : 'Tanımsız kod'; cls += ' ex'; }
        if (S.sel && S.sel.p === p.id && S.sel.d === d) cls += ' sel';
        h += '<td class="' + cls + '" data-p="' + p.id + '" data-d="' + d + '"' + (title ? ' title="' + esc(title) + '"' : '') + '>' + esc(text) + '</td>';
      }
      h += '<td class="tot">' + (st.per[p.id].hours || '') + '</td></tr>';
    });
    if (!phys.length) h += '<tr><td colspan="' + (n + 5) + '" class="num">Hekim yok</td></tr>';
    return h + '</tbody></table></div>';
  }

  function renderMain() {
    var main = $('main');
    var top = main.scrollTop, left = main.scrollLeft;
    var banner = S.loadError ? '<div class="banner">' + esc(S.loadError) + '</div>' : '';
    if (!S.doc) { main.innerHTML = banner || '<div class="empty">Yükleniyor…</div>'; return; }
    if (!EDIT && !S.published[S.ym]) {
      main.innerHTML = banner + '<div class="empty"><b>Henüz yayınlanmış çizelge yok</b>Yönetici çizelgeyi yayınladığında burada görünecek.</div>';
      return;
    }
    if (!TABS.some(function (t) { return t[0] === S.tab; })) S.tab = 'cizelge';
    var body = S.tab === 'isimler' ? renderIsimler() : S.tab === 'puantaj' ? renderPuantaj() : renderCizelge();
    main.className = EDIT ? 'edit' : '';
    main.innerHTML = banner + body;
    main.scrollTop = top; main.scrollLeft = left;
  }

  function mixWhite(hex, amount) {
    var h = (hex || '#D1D5DB').replace('#', ''), out = '#';
    for (var i = 0; i < 3; i++) {
      var c = parseInt(h.substr(i * 2, 2), 16);
      out += ('0' + Math.round(c + (255 - c) * amount).toString(16)).slice(-2);
    }
    return out;
  }

  function applyTheme() {
    // Ayarlar → Kurallar ve renkler → Tatil rengi: gün sütunu tam renk, boş hücreler açık tonu
    if (!S.doc || !/^#[0-9A-Fa-f]{6}$/.test(cfg().tatilRengi || '')) return;
    var root = document.documentElement.style, c = cfg().tatilRengi;
    root.setProperty('--holiday', c);
    root.setProperty('--holiday-cell', mixWhite(c, 0.55));
    root.setProperty('--holiday-text', textColor(c));
  }

  function render() {
    applyTheme();
    renderTop(); renderToolbar(); renderStats(); renderMain(); renderModal();
  }

  /* ================= Pencereler ================= */
  function openModal(m) { S.modal = m; S.menu = false; render(); }
  function closeModal() { S.modal = null; renderModal(); }

  function renderModal() {
    var root = $('modal');
    if (!S.modal) { root.innerHTML = ''; return; }
    var m = S.modal, html = '';
    if (m.type === 'confirm') {
      html = '<div class="modal sm"><header><h2>' + esc(m.title) + '</h2></header><div class="body"><p class="note">' + esc(m.text) + '</p></div>' +
        '<footer><button class="btn" data-m="cancel">Vazgeç</button><button class="btn primary" data-m="ok">' + esc(m.ok || 'Tamam') + '</button></footer></div>';
    } else if (m.type === 'physicians') {
      html = physiciansModal();
    } else if (m.type === 'settings') {
      html = settingsModal();
    }
    root.innerHTML = '<div class="overlay" data-m="backdrop">' + html + '</div>';
  }

  function confirmBox(title, text, ok, onOk) { openModal({ type: 'confirm', title: title, text: text, ok: ok, onOk: onOk }); }

  function titleOptions(cur) {
    var opts = (cfg().unvanlar || ['Uzm.Dr', 'Dr']).slice();
    if (cur && opts.indexOf(cur) < 0) opts.push(cur);
    return opts.map(function (o) { return '<option' + (o === cur ? ' selected' : '') + '>' + esc(o) + '</option>'; }).join('');
  }
  function palette() { return cfg().renkPaleti && cfg().renkPaleti.length ? cfg().renkPaleti : ['#BDD7EE']; }

  function physiciansModal() {
    var list = S.doc.physicians;
    var rows = list.map(function (p, i) {
      return '<tr class="' + (p.active === false ? 'off' : '') + '">' +
        '<td style="white-space:nowrap"><button class="btn ghost icon" data-pm="up" data-i="' + i + '" ' + (i ? '' : 'disabled') + ' aria-label="Yukarı">↑</button>' +
        '<button class="btn ghost icon" data-pm="down" data-i="' + i + '" ' + (i < list.length - 1 ? '' : 'disabled') + ' aria-label="Aşağı">↓</button></td>' +
        '<td><input type="color" value="' + esc(p.color) + '" data-pf="color" data-i="' + i + '"></td>' +
        '<td><input type="text" value="' + esc(p.name) + '" data-pf="name" data-i="' + i + '"></td>' +
        '<td><input type="text" value="' + esc(p.displayName) + '" data-pf="displayName" data-i="' + i + '"></td>' +
        '<td><select class="in" data-pf="title" data-i="' + i + '">' + titleOptions(p.title) + '</select></td>' +
        '<td><input type="text" inputmode="numeric" maxlength="11" value="' + esc(p.tc || '') + '" data-pf="tc" data-i="' + i + '" placeholder="TC Kimlik No"></td>' +
        '<td style="white-space:nowrap"><label><input type="checkbox" data-pf="active" data-i="' + i + '"' + (p.active !== false ? ' checked' : '') + '> Aktif</label></td>' +
        '<td><button class="btn ghost danger" data-pm="del" data-i="' + i + '">Sil</button></td></tr>';
    }).join('');
    var pal = palette(), titles = cfg().unvanlar || ['Dr'];
    var nc = S.modal.newColor || pal[list.length % pal.length];
    return '<div class="modal"><header><h2>Hekim Ayarları</h2><button class="btn ghost icon" data-m="cancel" aria-label="Kapat">✕</button></header><div class="body">' +
      '<p class="note">Değişiklikler alan değiştirildiği anda kaydedilir. Hekimler sabit bir kimlikle tutulur; ad değiştirmek nöbetleri etkilemez. ' +
      'Nöbet kaydı olan bir hekim silinirse geçmiş aylar bozulmasın diye <b>pasife</b> alınır. Çizelgedeki sütun sırası buradaki sıradır; puantajda ise uzmanlar önce, sonra tabipler alfabetik sıralanır.</p>' +
      '<table class="ptable"><thead><tr><th>Sıra</th><th>Renk</th><th>Ad Soyad</th><th>Kısa ad</th><th>Unvan</th><th>TC</th><th></th><th></th></tr></thead><tbody>' + rows + '</tbody></table>' +
      '<div class="newrow"><input type="color" id="np-color" value="' + esc(nc) + '"><input type="text" id="np-name" placeholder="Ad Soyad">' +
      '<input type="text" id="np-short" placeholder="Kısa ad"><select class="in" id="np-title">' + titleOptions(titles[titles.length - 1]) + '</select>' +
      '<input type="text" id="np-tc" placeholder="TC Kimlik No" inputmode="numeric" maxlength="11"><button class="btn primary" data-pm="add">Ekle</button></div>' +
      '<div class="swatches">' + pal.map(function (c) { return '<button style="background:' + esc(c) + '" data-swatch="' + esc(c) + '" aria-label="' + esc(c) + '"></button>'; }).join('') + '</div>' +
      '</div><footer><button class="btn" data-m="cancel">Kapat</button></footer></div>';
  }

  var SETTING_TABS = [['kurum', 'Kurum'], ['imza', 'İmza alanları'], ['mazeret', 'Mazeret kodları'], ['kurallar', 'Kurallar ve renkler'],
    ['kullanici', 'Kullanıcılar'], ['veri', 'Yedek ve dosyalar']];

  function getPath(obj, path) { return path.split('.').reduce(function (o, k) { return o == null ? o : o[k]; }, obj); }
  function setPath(obj, path, val) {
    var parts = path.split('.'), o = obj;
    for (var i = 0; i < parts.length - 1; i++) o = o[parts[i]];
    o[parts[parts.length - 1]] = val;
  }

  function settingsModal() {
    var m = S.modal, d = m.draft, body = '';
    function f(path, label, extra) {
      return '<div class="field"><label>' + esc(label) + '</label><input type="text" data-sf="' + path + '" value="' + esc(getPath(d, path)) + '"' + (extra || '') + '></div>';
    }
    function check(path, label) {
      return '<label class="checkrow"><input type="checkbox" data-sf="' + path + '"' + (getPath(d, path) ? ' checked' : '') + '> ' + label + '</label>';
    }
    if (m.sub === 'kurum') {
      body = '<p class="note">Bu bilgiler Excel başlıklarında kullanılır (büyük harfe otomatik çevrilir). Başka bir hastanede kullanmak için burayı değiştirmeniz yeterli.</p><div class="fields">' +
        f('kurum.ilAdi', 'İl adı') + f('kurum.mudurluk', 'Müdürlük') + f('kurum.hastaneAdi', 'Hastane adı') + f('kurum.birimAdi', 'Birim adı') + '</div>';
    } else if (m.sub === 'imza') {
      body = '<p class="note">Puantaj formunun alt kısmındaki imza alanları. Ad soyad alanları boş bırakılırsa formda imza için boşluk kalır.</p><div class="fields">' +
        f('imzaAlanlari.hazirlayan', 'Hazırlayan (unvan)') + f('imzaAlanlari.hazirlayanAd', 'Hazırlayan ad soyad (isteğe bağlı)') +
        f('imzaAlanlari.harcamaYetkilisi', 'Harcama yetkilisi') + f('imzaAlanlari.yonetici', 'Yönetici (unvan)') +
        f('imzaAlanlari.yoneticiAd', 'Yönetici ad soyad (isteğe bağlı)') + '</div>';
    } else if (m.sub === 'mazeret') {
      body = '<p class="note">"Kod" çizelgede görünen kısaltmadır (1-4 büyük harf). "Puantaj kodu" puantaj Excel\'ine yazılan karşılığıdır. ' +
        '"Puantaja işlenir" kapalıysa puantajda hücre boş kalır. Mazeret günleri nöbet ve saat hesabına girmez.</p>' +
        '<table class="ptable"><thead><tr><th>Kod</th><th>Açıklama</th><th>Puantaj kodu</th><th>Puantaja işlenir</th><th></th></tr></thead><tbody>' +
        d.mazeretKodlari.map(function (e, i) {
          return '<tr><td style="width:90px"><input type="text" maxlength="4" data-ex="kod" data-i="' + i + '" value="' + esc(e.kod) + '"></td>' +
            '<td><input type="text" data-ex="ad" data-i="' + i + '" value="' + esc(e.ad) + '"></td>' +
            '<td style="width:110px"><input type="text" maxlength="4" data-ex="puantajKodu" data-i="' + i + '" value="' + esc(e.puantajKodu || '') + '"></td>' +
            '<td style="white-space:nowrap"><label><input type="checkbox" data-ex="puantajaIslenir" data-i="' + i + '"' + (e.puantajaIslenir ? ' checked' : '') + '> İşlenir</label></td>' +
            '<td><button class="btn ghost danger" data-sm="exdel" data-i="' + i + '">Kaldır</button></td></tr>';
        }).join('') + '</tbody></table><p><button class="btn" data-sm="exadd">+ Mazeret kodu ekle</button></p>';
    } else if (m.sub === 'kurallar') {
      body = '<p class="note"><b>Nöbet tipleri</b> — çizelge araçları, "Döngü" sırası (tablodaki sıra) ve saat hesapları buradan gelir. ' +
        '24 saat ve üstü nöbet, 8 saat ve altı mesai sayılır; arası isim listesinde "(16)" gibi yazılır.</p>' +
        '<table class="ptable"><thead><tr><th>Kod</th><th>Saat</th><th>Açıklama</th><th></th></tr></thead><tbody>' +
        d.nobetTipleri.map(function (t, i) {
          return '<tr><td style="width:90px"><input type="text" maxlength="3" data-nt="kod" data-i="' + i + '" value="' + esc(t.kod) + '"></td>' +
            '<td style="width:90px"><input type="text" inputmode="decimal" data-nt="saat" data-i="' + i + '" value="' + esc(t.saat) + '"></td>' +
            '<td><input type="text" data-nt="ad" data-i="' + i + '" value="' + esc(t.ad || '') + '"></td>' +
            '<td><button class="btn ghost danger" data-sm="ntdel" data-i="' + i + '"' + (d.nobetTipleri.length > 1 ? '' : ' disabled') + '>Kaldır</button></td></tr>';
        }).join('') + '</tbody></table><p><button class="btn" data-sm="ntadd">+ Nöbet tipi ekle</button></p>' +
        '<div class="fields" style="margin-top:8px">' +
        '<div class="field"><label>Unvanlar (virgülle)</label><input type="text" data-sf="unvanlar" data-list="1" value="' + esc((d.unvanlar || []).join(', ')) + '"></div>' +
        f('uzmanAnahtarKelime', 'Uzman anahtar kelimesi') +
        '<div class="field"><label>Mazeret rengi (çizelge ve renkli liste)</label><input type="color" data-sf="mazeretRengi" value="' + esc(d.mazeretRengi) + '"></div>' +
        '<div class="field"><label>Tatil rengi (çizelge ve Excel)</label><input type="color" data-sf="tatilRengi" value="' + esc(d.tatilRengi) + '"></div></div>' +
        '<p class="note" style="margin-top:14px"><b>Günlük hekim sayısı renkleri</b> — çizelgede gün numarasının yanındaki sayı. ' +
        'Bu sayı ve üstü yeşil, sarı eşiği ile yeşil eşiğinin altı arası sarı, sarı eşiğinin altı kırmızı görünür.</p>' +
        '<div class="fields">' +
        '<div class="field"><label><span class="badge b2">✓</span> Yeşil: en az kaç hekim</label><input type="text" inputmode="numeric" data-sf="gunlukHekimEsik.yesil" data-num="1" value="' + esc((d.gunlukHekimEsik || {}).yesil) + '"></div>' +
        '<div class="field"><label><span class="badge b1">!</span> Sarı: en az kaç hekim</label><input type="text" inputmode="numeric" data-sf="gunlukHekimEsik.sari" data-num="1" value="' + esc((d.gunlukHekimEsik || {}).sari) + '"></div>' +
        '<p class="note" style="align-self:end">' + esikOrnek(d.gunlukHekimEsik) + '</p></div>' +
        '<p class="note" style="margin-top:12px">Unvanında anahtar kelime geçen hekimler puantajda <b>UZM.DR.</b> yazılır ve en üstte sıralanır; diğerleri <b>TABİP</b>.</p>' +
        '<div class="checks">' + check('haftaSonuTatil', 'Yeni açılan aylarda cumartesi/pazar otomatik tatil işaretlensin') +
        check('puantajBuyukHarf', 'Puantajda ad soyad BÜYÜK HARF yazılsın (Türkçe kurallarıyla)') +
        check('puantajToplamSaatYaz', 'Puantajda "Toplam Nöbet Saati" sütunu otomatik doldurulsun') + '</div>' +
        '<p class="note" style="margin-top:12px">Yeni hekim renk paleti: ' + (d.renkPaleti || []).map(function (c) {
          return '<span class="sw" style="background:' + esc(c) + '"></span>';
        }).join('') + '</p>';
    } else if (m.sub === 'kullanici') {
      var u = m.users;
      body = '<p class="note">Yönetici her şeyi düzenler; pratisyen yalnızca yayınlanmış çizelgeyi ve isim listesini görür (puantaj ve TC numaraları görünmez). ' +
        'Var olan kullanıcı adını yazıp yeni şifre girerseniz şifresi değişir ve o hesabın açık oturumları kapanır. ' +
        '"Sunucu ayarı" hesapların şifresi Render → Environment\'tan değişir; veritabanında sorun olsa bile çalışmaya devam ederler.</p>' +
        (!u ? '<p class="note">Yükleniyor…</p>' :
          '<table class="ptable"><thead><tr><th>Kullanıcı</th><th>Rol</th><th></th></tr></thead><tbody>' +
          u.users.map(function (x) {
            return '<tr><td>' + esc(x.username) + (x.username === S.user.username ? ' <span class="chip">siz</span>' : '') + '</td>' +
              '<td>' + (x.role === 'admin' ? 'Yönetici' : 'Pratisyen') + '</td><td>' +
              (x.source === 'env' ? '<span class="chip">Sunucu ayarı</span>'
                : '<button class="btn ghost danger" data-sm="udel" data-u="' + esc(x.username) + '">Sil</button>') + '</td></tr>';
          }).join('') + '</tbody></table>' +
          '<div class="userrow"><input type="text" id="u-name" placeholder="Kullanıcı adı" autocomplete="off">' +
          '<input type="password" id="u-pass" placeholder="Şifre (en az ' + u.minPassword + ' karakter)" autocomplete="new-password">' +
          '<select class="in" id="u-role"><option value="user">Pratisyen</option><option value="admin">Yönetici</option></select>' +
          '<button class="btn" data-sm="usave">Ekle / şifre değiştir</button></div>');
    } else if (m.sub === 'veri') {
      body = '<p class="note">Tüm hekimler, aylar ve ayarlar tek bir dosyaya yedeklenir. Geri yükleme mevcut veriyi tamamen değiştirir.</p>' +
        '<p><button class="btn" data-sm="export-json">Yedeği indir (.json)</button> ' +
        '<label class="btn">Yedekten geri yükle<input type="file" accept=".json,application/json" data-sm="import-json" hidden></label></p>' +
        '<p class="note" style="margin-top:14px"><b>Masaüstü uygulamasından ayar al:</b> programın klasöründeki <code>config.json</code> dosyasını seçin. ' +
        'Kurum, imza, mazeret kodları, nöbet tipleri, kurallar ve renkler bu pencereye yüklenir; kontrol edip <b>Kaydet</b>\'e basın. Hekimler ve nöbetler değişmez.</p>' +
        '<p><label class="btn">config.json yükle<input type="file" accept=".json,application/json" data-sm="import-config" hidden></label></p>' +
        '<p class="note" style="margin-top:14px">Excel şablonları (puantaj, nöbet listesi) sunucudaki <code>templates/</code> klasöründen okunur ve çıktılar bu şablonların üzerine yazılır.</p>';
    }
    var noSave = m.sub === 'kullanici' || m.sub === 'veri';
    return '<div class="modal"><header><h2>Ayarlar</h2><button class="btn ghost icon" data-m="cancel" aria-label="Kapat">✕</button></header><div class="body">' +
      '<div class="subtabs">' + SETTING_TABS.map(function (t) {
        return '<button class="btn' + (m.sub === t[0] ? ' on' : '') + '" data-sub="' + t[0] + '">' + t[1] + '</button>';
      }).join('') + '</div>' + body + '</div>' +
      '<footer><span class="credit">Devran · Geliştirici: İsmail Taha Gürlek</span>' +
      '<button class="btn" data-m="cancel">' + (noSave ? 'Kapat' : 'Vazgeç') + '</button>' +
      (noSave ? '' : '<button class="btn primary" data-sm="save">Kaydet</button>') + '</footer></div>';
  }

  /* ================= Bildirim ================= */
  var toastTimer;
  function toast(msg, isErr) {
    var el = $('toast');
    el.className = 'toast' + (isErr ? ' err' : '');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, isErr ? 6000 : 3500);
  }

  /* ================= Eylemler ================= */
  function gotoMonth(n) {
    S.sel = null;
    if (!EDIT) {
      // Pratisyen yalnızca yayınlanmış aylar arasında gezinir; veri sunucudan alınır
      var i = S.available.indexOf(S.ym) + n;
      if (i >= 0 && i < S.available.length) loadView(S.available[i]);
      return;
    }
    S.ym = ymShift(S.ym, n);
    S.undo = [];
    storeSet('nobet.ym', S.ym);
    render();
  }

  function download(url) {
    return fetch(url, { credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) return r.json().catch(function () { return {}; }).then(function (j) { throw new Error(j.message || 'Excel oluşturulamadı'); });
      var cd = r.headers.get('Content-Disposition') || '', name = 'nobet.xlsx';
      var m1 = /filename\*=UTF-8''([^;]+)/i.exec(cd), m2 = /filename="?([^";]+)"?/i.exec(cd);
      if (m1) name = decodeURIComponent(m1[1]); else if (m2) name = m2[1];
      return r.blob().then(function (b) {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(b); a.download = name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
        return name;
      });
    });
  }

  function doExport(kind) {
    S.menu = false; renderToolbar();
    flush().then(function () { return download('/api/export/' + kind + '?ym=' + S.ym); })
      .then(function (name) { toast('İndirildi: ' + name); })
      .catch(function (e) { toast(e.message, true); });
  }

  function tableTSV() {
    var lines = [], n = dim(S.ym), month = getMonth(S.ym), hours = hoursMap();
    if (S.tab === 'isimler') {
      var r = isimlerRows(S.ym);
      lines.push(['Tarih', 'Gün', 'MESAİ (08:00-16:00) 8', 'NÖBET (08:00-08:00) 24', 'NÖBET (08:00-08:00) 24', 'NÖBET (08:00-08:00) 24', 'DOKTOR']);
      r.rows.forEach(function (row, i) { lines.push([fmtDate(S.ym, row.day), row.weekday, row.mesai].concat(row.nobet, [r.doctors[i] || ''])); });
    } else if (S.tab === 'puantaj') {
      var head = ['Sıra', 'TC Kimlik No', 'Adı Soyadı', 'Branş'];
      for (var d = 1; d <= n; d++) head.push(String(d));
      lines.push(head);
      var upper = cfg().puantajBuyukHarf !== false;
      puantajOrder(monthPhysicians(S.ym)).forEach(function (p, i) {
        var row = [String(i + 1), p.tc || '', upper ? trUpper(p.name) : p.name, isSpecialist(p) ? 'UZM.DR.' : 'TABİP'];
        for (var d = 1; d <= n; d++) {
          var v = month.schedule[p.id + '-' + d] || '';
          row.push(hours.hasOwnProperty(v) ? String(num(hours[v])) : (v ? puantajCode(excuseOf(v)) : ''));
        }
        lines.push(row);
      });
    } else {
      var phys = monthPhysicians(S.ym);
      lines.push(['Tarih', 'Gün'].concat(phys.map(function (p) { return p.displayName; })));
      for (var dd = 1; dd <= n; dd++) {
        lines.push([fmtDate(S.ym, dd), DAYS_FULL[weekday(S.ym, dd)]].concat(phys.map(function (p) {
          var v = month.schedule[p.id + '-' + dd] || ''; return v === 'B' ? '' : v;
        })));
      }
    }
    return lines.map(function (l) { return l.map(function (c) { return String(c).replace(/[\t\n]/g, ' '); }).join('\t'); }).join('\n');
  }

  function copyTable() {
    var text = tableTSV();
    var done = function () { toast('Tablo panoya kopyalandı. Excel veya WhatsApp\'a yapıştırabilirsiniz.'); };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else fallback();
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { toast('Kopyalanamadı', true); }
      ta.remove();
    }
  }

  function doPublish() {
    confirmBox('Yayınla', ymLabel(S.ym) + ' çizelgesi yayınlansın mı? Pratisyenler bu hâlini görecek.', 'Yayınla', function () {
      flush().then(function () { return api('POST', '/api/publish', { ym: S.ym }); }).then(function (j) {
        if (!j.success) throw new Error(j.message || 'Yayınlanamadı');
        S.published[S.ym] = j.snapshot;
        toast(ymLabel(S.ym) + ' çizelgesi yayınlandı. Pratisyenler artık görebilir.');
        render();
      }).catch(function (e) { toast(e.message, true); });
    });
  }

  function physicianHasData(pid) {
    return Object.keys(S.doc.months).some(function (ym) {
      var s = S.doc.months[ym].schedule || {};
      return Object.keys(s).some(function (k) { return s[k] && k.slice(0, k.lastIndexOf('-')) === pid; });
    });
  }

  function onPhysicianAction(act, i) {
    var list = S.doc.physicians, p = list[i];
    if (act === 'up' || act === 'down') {
      var j = act === 'up' ? i - 1 : i + 1;
      list[i] = list[j]; list[j] = p;
    } else if (act === 'del') {
      confirmBox('Hekimi sil', p.name + ' silinsin mi?', 'Sil', function () {
        if (physicianHasData(p.id)) {
          p.active = false;
          toast(p.name + ': nöbet kaydı olduğu için pasife alındı (geçmiş aylar korunur).');
        } else {
          list.splice(list.indexOf(p), 1);
          toast(p.name + ' silindi.');
        }
        markDirty();
        openModal({ type: 'physicians' });
      });
      return;
    } else if (act === 'add') {
      var name = $('np-name').value.trim();
      if (!name) { toast('Ad Soyad girin', true); return; }
      list.push({
        id: newId(), name: name, displayName: $('np-short').value.trim() || name.split(/\s+/)[0],
        color: $('np-color').value.toUpperCase(), title: $('np-title').value, tc: $('np-tc').value.replace(/\D/g, ''), active: true
      });
      var pal = palette();
      S.modal.newColor = pal[list.length % pal.length];
      markDirty(); render();
      $('np-name').focus();
      return;
    }
    markDirty(); render();
  }

  function onPhysicianField(el) {
    var p = S.doc.physicians[+el.getAttribute('data-i')], field = el.getAttribute('data-pf');
    if (field === 'active') { p.active = el.checked; markDirty(); render(); return; }
    var v = el.value;
    if (field === 'name') { v = v.trim(); if (!v) { el.value = p.name; toast('Ad boş olamaz', true); return; } }
    if (field === 'tc') v = v.replace(/\D/g, '');
    if (field === 'color') v = v.toUpperCase();
    p[field] = v;
    markDirty();
    renderTop(); renderStats(); renderMain();   // pencereyi yeniden çizme: odak kaybolmasın
  }

  function esikOrnek(e) {
    e = e || {};
    var y = +e.yesil, s = +e.sari;
    if (!(s >= 1 && y >= s)) return 'Sarı eşiği 1 veya üstü, yeşil eşiği de sarıdan küçük olmamalı.';
    var sari = s === y - 1 ? s : s + '-' + (y - 1);
    return 'Örnek: 0' + (s > 1 ? '-' + (s - 1) : '') + ' kişi kırmızı' + (y > s ? ', ' + sari + ' kişi sarı' : '') + ', ' + y + ' ve üstü yeşil.';
  }

  function validateSettings(d) {
    var e = d.gunlukHekimEsik || {};
    if (!(Number.isInteger(e.yesil) && Number.isInteger(e.sari) && e.sari >= 1 && e.sari <= e.yesil && e.yesil <= 50))
      return 'Günlük hekim eşikleri: sarı en az 1, yeşil sarıdan küçük olmamalı (en fazla 50).';
    var codes = {};
    for (var i = 0; i < d.nobetTipleri.length; i++) {
      var t = d.nobetTipleri[i];
      t.kod = String(t.kod).trim();
      t.saat = Number(String(t.saat).replace(',', '.'));
      if (!/^[0-9A-Za-z]{1,3}$/.test(t.kod)) return 'Nöbet tipi kodu 1-3 harf/rakam olmalı: "' + t.kod + '"';
      if (!(t.saat > 0 && t.saat <= 48)) return 'Nöbet saati 0-48 arasında olmalı: ' + t.kod;
      if (codes[t.kod]) return 'Aynı kod iki kez var: ' + t.kod;
      codes[t.kod] = true;
    }
    d.mazeretKodlari = d.mazeretKodlari.filter(function (e) { return String(e.kod).trim() || String(e.ad).trim(); });
    for (var j = 0; j < d.mazeretKodlari.length; j++) {
      var e = d.mazeretKodlari[j];
      e.kod = trUpper(String(e.kod).trim());
      if (!/^[A-ZÇĞİÖŞÜ]{1,4}$/.test(e.kod)) return 'Mazeret kodu 1-4 büyük harf olmalı: "' + e.kod + '"';
      if (codes[e.kod]) return 'Aynı kod iki kez var: ' + e.kod;
      codes[e.kod] = true;
    }
    if (!d.unvanlar.length) return 'En az bir unvan girin';
    return null;
  }

  function unusedCodes(d) {
    // Kaldırılan kodlar çizelgede kullanılıyorsa uyar (veri silinmez, "tanımsız kod" olarak görünür)
    var known = {};
    d.nobetTipleri.forEach(function (t) { known[t.kod] = true; });
    d.mazeretKodlari.forEach(function (e) { known[e.kod] = true; });
    var missing = {};
    Object.keys(S.doc.months).forEach(function (ym) {
      var s = S.doc.months[ym].schedule || {};
      Object.keys(s).forEach(function (k) { if (s[k] && !known[s[k]]) missing[s[k]] = true; });
    });
    return Object.keys(missing);
  }

  function loadUsers() {
    api('GET', '/api/users').then(function (j) {
      if (!j.success) throw new Error(j.message || 'Kullanıcılar alınamadı');
      if (S.modal && S.modal.type === 'settings') { S.modal.users = j; renderModal(); }
    }).catch(function (e) { toast(e.message, true); });
  }

  function onSettingsAction(act, el) {
    var d = S.modal.draft;
    if (act === 'exadd') { d.mazeretKodlari.push({ kod: '', ad: '', puantajKodu: '', puantajaIslenir: true }); renderModal(); }
    else if (act === 'exdel') { d.mazeretKodlari.splice(+el.getAttribute('data-i'), 1); renderModal(); }
    else if (act === 'ntadd') { d.nobetTipleri.push({ kod: '', saat: 8, ad: '' }); renderModal(); }
    else if (act === 'ntdel') { d.nobetTipleri.splice(+el.getAttribute('data-i'), 1); renderModal(); }
    else if (act === 'save') {
      var err = validateSettings(d);
      if (err) { toast(err, true); renderModal(); return; }
      var missing = unusedCodes(d);
      S.doc.settings = d;
      if (!excuseOf(S.excuse) && d.mazeretKodlari.length) S.excuse = d.mazeretKodlari[0].kod;
      if (S.tool !== 'cycle' && S.tool !== 'clear' && S.tool !== 'excuse' && !hoursMap().hasOwnProperty(S.tool)) S.tool = 'cycle';
      closeModal(); markDirty(); render();
      toast(missing.length ? 'Ayarlar kaydedildi. Dikkat: çizelgede artık tanımlı olmayan kodlar var: ' + missing.join(', ') : 'Ayarlar kaydedildi');
    } else if (act === 'usave') {
      api('POST', '/api/users', { username: $('u-name').value.trim(), password: $('u-pass').value, role: $('u-role').value }).then(function (j) {
        if (!j.success) throw new Error(j.message || 'Kaydedilemedi');
        S.modal.users.users = j.users; renderModal(); toast('Kullanıcı kaydedildi');
      }).catch(function (e) { toast(e.message, true); });
    } else if (act === 'udel') {
      var name = el.getAttribute('data-u'), back = S.modal;
      confirmBox('Kullanıcıyı sil', name + ' silinsin mi? Açık oturumu da kapanır.', 'Sil', function () {
        api('DELETE', '/api/users/' + encodeURIComponent(name)).then(function (j) {
          if (!j.success) throw new Error(j.message || 'Silinemedi');
          back.users.users = j.users; toast(name + ' silindi');
        }).catch(function (e) { toast(e.message, true); }).then(function () { openModal(back); });
      });
    } else if (act === 'export-json') {
      var blob = new Blob([JSON.stringify(S.doc, null, 2)], { type: 'application/json' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'nobet-yedek-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a); a.click(); a.remove();
    }
  }

  function readJSON(file, cb) {
    var reader = new FileReader();
    reader.onload = function () {
      var data;
      try { data = JSON.parse(reader.result); } catch (e) { toast('Dosya okunamadı (geçerli bir JSON değil)', true); return; }
      cb(data);
    };
    reader.readAsText(file);
  }

  function importBackup(data) {
    if (!data || !Array.isArray(data.physicians) || typeof data.months !== 'object' || !data.settings) {
      toast('Bu dosya bir nöbet sistemi yedeği değil', true); return;
    }
    confirmBox('Yedekten geri yükle', 'Mevcut tüm hekimler, aylar ve ayarlar bu yedekle değiştirilecek. Devam edilsin mi?', 'Geri yükle', function () {
      S.doc = data; S.undo = []; markDirty(); render();
      toast('Yedek yüklendi');
    });
  }

  function importConfig(data) {
    api('POST', '/api/settings/from-config', data).then(function (j) {
      if (!j.success) throw new Error(j.message || 'config.json okunamadı');
      S.modal.draft = j.settings; S.modal.sub = 'kurum'; renderModal();
      toast('config.json yüklendi. Kontrol edip "Kaydet"e basın.');
    }).catch(function (e) { toast(e.message, true); });
  }

  function moveSel(dx, dy) {
    if (!S.sel) return;
    var n = dim(S.ym);
    if (S.tab === 'puantaj') {
      var list = puantajOrder(monthPhysicians(S.ym)).map(function (p) { return p.id; });
      var pi = Math.max(0, Math.min(list.length - 1, list.indexOf(S.sel.p) + dy));
      S.sel = { p: list[pi], d: Math.max(1, Math.min(n, S.sel.d + dx)) };
    } else {
      var ids = monthPhysicians(S.ym).map(function (p) { return p.id; });
      var i = Math.max(0, Math.min(ids.length - 1, ids.indexOf(S.sel.p) + dx));
      S.sel = { p: ids[i], d: Math.max(1, Math.min(n, S.sel.d + dy)) };
    }
    renderMain();
    var el = document.querySelector('#main .sel');
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  /* ================= Olaylar ================= */
  function cellOf(target) {
    if (!EDIT || S.tab === 'isimler' || !target.closest) return null;
    return target.closest('#main td[data-p]');
  }

  document.addEventListener('click', function (e) {
    // Döngü aracı: tıklama = sonraki değer (sürükleme ayrı ele alınır)
    var td = cellOf(e.target);
    if (td && S.tool === 'cycle') {
      var pid = td.getAttribute('data-p'), day = +td.getAttribute('data-d');
      pushUndo();
      S.sel = { p: pid, d: day };
      if (setCell(pid, day, toolValue(cellVal(S.ym, pid, day)))) markDirty(); else S.undo.pop();
      renderToolbar(); renderStats(); renderMain();
      return;
    }
    var t = e.target.closest('[data-act],[data-tab],[data-tool],[data-export],[data-m],[data-pm],[data-sm],[data-sub],[data-swatch],[data-hday]');
    if (S.menu && !e.target.closest('.menu')) { S.menu = false; renderToolbar(); }
    if (!t) return;
    if (t.hasAttribute('data-tab')) { S.tab = t.getAttribute('data-tab'); S.sel = null; storeSet('nobet.tab', S.tab); render(); return; }
    if (t.hasAttribute('data-tool')) { S.tool = t.getAttribute('data-tool'); renderToolbar(); renderMain(); return; }
    if (t.hasAttribute('data-export')) { doExport(t.getAttribute('data-export')); return; }
    if (t.hasAttribute('data-hday')) { if (EDIT) toggleHoliday(+t.getAttribute('data-hday')); return; }
    if (t.hasAttribute('data-swatch')) { $('np-color').value = t.getAttribute('data-swatch'); S.modal.newColor = t.getAttribute('data-swatch'); return; }
    if (t.hasAttribute('data-sub')) {
      S.modal.sub = t.getAttribute('data-sub');
      renderModal();
      if (S.modal.sub === 'kullanici' && !S.modal.users) loadUsers();
      return;
    }
    if (t.hasAttribute('data-pm')) { onPhysicianAction(t.getAttribute('data-pm'), +t.getAttribute('data-i')); return; }
    if (t.hasAttribute('data-sm') && t.tagName !== 'INPUT') { onSettingsAction(t.getAttribute('data-sm'), t); return; }
    if (t.hasAttribute('data-m')) {
      var mm = t.getAttribute('data-m');
      if (mm === 'backdrop' && e.target !== t) return;
      var ok = mm === 'ok' && S.modal && S.modal.onOk;
      closeModal();
      if (ok) ok();
      return;
    }
    switch (t.getAttribute('data-act')) {
      case 'prev': gotoMonth(-1); break;
      case 'next': gotoMonth(1); break;
      case 'menu': S.menu = !S.menu; renderToolbar(); break;
      case 'undo': undo(); break;
      case 'copy': copyTable(); break;
      case 'publish': doPublish(); break;
      case 'reload': loadView(S.ym).then(function () { toast('Güncellendi'); }); break;
      case 'physicians': openModal({ type: 'physicians' }); break;
      case 'settings': openModal({ type: 'settings', sub: 'kurum', draft: clone(S.doc.settings) }); break;
      case 'clearmonth':
        confirmBox('Ayı temizle', ymLabel(S.ym) + ' ayındaki tüm nöbet ve mazeret kayıtları silinecek. "Geri al" ile geri getirilebilir.', 'Temizle', function () {
          pushUndo(); ensureMonth(S.ym).schedule = {}; markDirty(); render();
        });
        break;
      case 'fullscreen':
        if (document.fullscreenElement) document.exitFullscreen(); else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
        break;
      case 'logout':
        Promise.resolve(EDIT ? flush().catch(function () { }) : null).then(function () {
          return api('POST', '/api/logout');
        }).then(function () { location.href = 'nobet_login.html'; });
        break;
    }
  });

  document.addEventListener('input', function (e) {
    // Yeni hekim: kısa ad, elle değiştirilmedikçe adın ilk kelimesiyle dolar
    if (e.target.id === 'np-name') {
      var short = $('np-short');
      if (short && !short.getAttribute('data-touched')) short.value = e.target.value.trim().split(/\s+/)[0] || '';
    } else if (e.target.id === 'np-short') e.target.setAttribute('data-touched', '1');
  });

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.getAttribute('data-act') === 'excuse') { S.excuse = t.value; S.tool = 'excuse'; renderToolbar(); renderMain(); return; }
    if (t.hasAttribute('data-pf')) { onPhysicianField(t); return; }
    if (t.getAttribute('data-sm') === 'import-json' && t.files[0]) { readJSON(t.files[0], importBackup); t.value = ''; return; }
    if (t.getAttribute('data-sm') === 'import-config' && t.files[0]) { readJSON(t.files[0], importConfig); t.value = ''; return; }
    if (!S.modal || !S.modal.draft) return;
    var d = S.modal.draft, i = +t.getAttribute('data-i');
    if (t.hasAttribute('data-sf')) {
      var val = t.type === 'checkbox' ? t.checked
        : t.hasAttribute('data-list') ? t.value.split(',').map(function (s) { return s.trim(); }).filter(Boolean)
        : t.type === 'color' ? t.value.toUpperCase()
        : t.hasAttribute('data-num') ? parseInt(t.value, 10) : t.value;
      setPath(d, t.getAttribute('data-sf'), val);
      if (t.hasAttribute('data-num')) renderModal();   // eşik örneğini güncelle
    }
    if (t.hasAttribute('data-ex')) d.mazeretKodlari[i][t.getAttribute('data-ex')] = t.type === 'checkbox' ? t.checked : t.value;
    if (t.hasAttribute('data-nt')) d.nobetTipleri[i][t.getAttribute('data-nt')] = t.value;
  });

  // Fırça araçları (24/16/8/Sil/Mazeret): tıkla veya basılı tutup sürükleyerek boya
  function paintOne(pid, day) {
    if (day < 1 || day > dim(S.ym)) return;
    if (setCell(pid, day, S.painting.value)) S.painting.changed = true;
  }
  document.addEventListener('mousedown', function (e) {
    if (e.button !== 0) return;
    var td = cellOf(e.target);
    if (!td) return;
    var pid = td.getAttribute('data-p'), day = +td.getAttribute('data-d');
    S.sel = { p: pid, d: day };
    if (S.tool === 'cycle') return;   // döngü: tıklama ve sürükle-bırak ayrı ele alınır
    e.preventDefault();
    pushUndo();
    S.painting = { value: toolValue(cellVal(S.ym, pid, day)), changed: false, last: { p: pid, d: day } };
    paintOne(pid, day);
    if (S.painting.changed) markDirty();
    renderMain(); renderStats(); renderStatus();
  });
  document.addEventListener('mouseover', function (e) {
    if (!S.painting) return;
    var td = cellOf(e.target);
    if (!td) return;
    var pid = td.getAttribute('data-p'), day = +td.getAttribute('data-d'), last = S.painting.last;
    var before = S.painting.changed;
    S.painting.changed = false;
    // Fare hızlı hareket edince atlanan günleri de doldur (aynı hekimde)
    if (last && last.p === pid && Math.abs(last.d - day) > 1) {
      var step = day > last.d ? 1 : -1;
      for (var d = last.d + step; d !== day; d += step) paintOne(pid, d);
    }
    paintOne(pid, day);
    S.painting.last = { p: pid, d: day };
    if (S.painting.changed) { S.sel = { p: pid, d: day }; markDirty(); renderMain(); renderStats(); }
    S.painting.changed = S.painting.changed || before;
  });
  document.addEventListener('mouseup', function () {
    if (!S.painting) return;
    if (!S.painting.changed) S.undo.pop();   // değişiklik olmadıysa geri al kaydını tutma
    S.painting = null;
    renderToolbar();
  });

  // Döngü aracında sürükle-bırak: dolu hücreyi başka hücreye taşı (iki hücre yer değiştirir); Ctrl ile kopyala
  var dragSrc = null;
  document.addEventListener('dragstart', function (e) {
    var td = cellOf(e.target);
    if (!td || S.tool !== 'cycle') return;
    dragSrc = { p: td.getAttribute('data-p'), d: +td.getAttribute('data-d') };
    e.dataTransfer.effectAllowed = 'copyMove';
    try { e.dataTransfer.setData('text/plain', dragSrc.p + '|' + dragSrc.d); } catch (err) { /* yoksay */ }
  });
  document.addEventListener('dragover', function (e) {
    if (!dragSrc) return;
    var td = cellOf(e.target);
    if (!td) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = e.ctrlKey ? 'copy' : 'move';
    var old = document.querySelector('#main .dragover');
    if (old && old !== td) old.classList.remove('dragover');
    td.classList.add('dragover');
  });
  document.addEventListener('drop', function (e) {
    var td = cellOf(e.target), src = dragSrc;
    dragSrc = null;
    if (!td || !src) return;
    e.preventDefault();
    var tp = td.getAttribute('data-p'), tday = +td.getAttribute('data-d');
    if (tp === src.p && tday === src.d) { renderMain(); return; }
    var sv = cellVal(S.ym, src.p, src.d), tv = cellVal(S.ym, tp, tday);
    pushUndo();
    var changed = setCell(tp, tday, sv);
    if (!e.ctrlKey) changed = setCell(src.p, src.d, tv) || changed;
    if (changed) markDirty(); else S.undo.pop();
    S.sel = { p: tp, d: tday };
    renderToolbar(); renderStats(); renderMain();
  });
  document.addEventListener('dragend', function () {
    dragSrc = null;
    var old = document.querySelector('#main .dragover');
    if (old) old.classList.remove('dragover');
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { if (S.modal) closeModal(); else if (S.menu) { S.menu = false; renderToolbar(); } return; }
    if (!EDIT || S.modal || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return; }
    if (!S.sel || S.tab === 'isimler') return;
    var map = { '2': '24', '1': '16', '8': '8', '0': '', 'Delete': '', 'Backspace': '' };
    if (map.hasOwnProperty(e.key)) {
      if (map[e.key] && !hoursMap().hasOwnProperty(map[e.key])) return;   // bu nöbet tipi tanımlı değil
      e.preventDefault();
      pushUndo();
      if (setCell(S.sel.p, S.sel.d, map[e.key])) markDirty(); else S.undo.pop();
      renderToolbar(); renderMain(); renderStats();
      return;
    }
    var moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (moves[e.key]) { e.preventDefault(); moveSel(moves[e.key][0], moves[e.key][1]); }
  });

  /* ================= Başlangıç ================= */
  function shell() {
    document.body.innerHTML = '<header class="top" id="top"></header><div class="toolbar" id="toolbar"></div>' +
      '<div class="stats" id="stats"></div><main id="main"></main><div id="modal"></div><div class="toast" id="toast" hidden></div>';
  }

  function loadAdmin() {
    return api('GET', '/api/working-data').then(function (j) {
      if (!j.success) throw new Error(j.message || 'Veri yüklenemedi');
      S.doc = j.data; S.rev = j.rev; S.published = j.published || {}; S.loadError = null;
      var saved = storeGet('nobet.ym');
      S.ym = saved && /^\d{4}-\d{2}$/.test(saved) ? saved : ymOf(new Date());
      if (excuseList().length && !excuseOf(S.excuse)) S.excuse = excuseList()[0].kod;
    });
  }

  function loadView(ym) {
    return api('GET', '/api/published' + (ym ? '?ym=' + ym : '')).then(function (j) {
      if (!j.success) throw new Error(j.message || 'Veri yüklenemedi');
      S.available = j.available || [];
      S.published = {};
      if (j.data) {
        S.ym = j.data.ym;
        S.published[S.ym] = j.data;
        S.doc = { settings: j.data.settings, physicians: j.data.physicians, months: {} };
        S.doc.months[S.ym] = j.data.month;
      } else {
        S.doc = S.doc || { settings: { kurum: {}, nobetTipleri: [], mazeretKodlari: [] }, physicians: [], months: {} };
        S.ym = S.ym || ymOf(new Date());
      }
      S.loadError = null;
      render();
    }).catch(function (e) { S.loadError = e.message; render(); });
  }

  function start() {
    shell();
    var tab = storeGet('nobet.tab');
    if (tab && TABS.some(function (t) { return t[0] === tab; })) S.tab = tab;
    renderMain();
    api('GET', '/api/check-auth').then(function (a) {
      if (!a.authenticated) { location.href = 'nobet_login.html'; return; }
      if (EDIT && a.role !== 'admin') { location.href = 'nobet_view.html'; return; }
      S.user = a;
      if (EDIT) return loadAdmin().then(render, function (e) { S.loadError = e.message + ' Sayfayı yenileyin.'; render(); });
      return loadView();
    }).catch(function () {
      S.loadError = 'Sunucuya ulaşılamıyor. İnternet bağlantınızı kontrol edip sayfayı yenileyin.';
      renderMain();
    });
  }

  start();
})();
