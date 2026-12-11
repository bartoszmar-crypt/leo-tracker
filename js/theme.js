// Appearance: Warm Dark (default), Nordic Calm (light) or System. A setting of this phone only (not synced, not in backups).
// Loaded as a plain script in <head>, before the page is drawn, so the right colours show from the first frame.
(function () {
  var KEY = 'leo-theme';
  var CHOICES = ['warm', 'nordic', 'system'];
  var BAR = { warm: '#141311', nordic: '#F5F6F1' };
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
  function pref() {
    var v = null;
    try { v = localStorage.getItem(KEY); } catch (e) { v = null; }
    return CHOICES.indexOf(v) >= 0 ? v : 'warm';
  }
  function resolve(p) { return p === 'system' ? (mq && mq.matches ? 'nordic' : 'warm') : p; }
  function apply() {
    var t = resolve(pref());
    document.documentElement.setAttribute('data-theme', t);
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute('content', BAR[t]);
  }
  // Only System mode follows the phone's light/dark setting.
  if (mq) {
    var onChange = function () { if (pref() === 'system') apply(); };
    if (mq.addEventListener) mq.addEventListener('change', onChange); else if (mq.addListener) mq.addListener(onChange);
  }
  window.leoTheme = {
    get: pref,
    current: function () { return resolve(pref()); },
    set: function (v) {
      if (CHOICES.indexOf(v) < 0) return false;
      try { localStorage.setItem(KEY, v); } catch (e) { return false; }
      apply();
      return true;
    },
  };
  apply();
})();
