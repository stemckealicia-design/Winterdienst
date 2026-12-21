// Design-Modus vor dem ersten Zeichnen setzen (verhindert Aufblitzen). Standard: dunkel.
(function () {
  try { var t = localStorage.getItem('wd-theme'); if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; } catch (e) { /* ohne Speicher: dunkel */ }
})();
