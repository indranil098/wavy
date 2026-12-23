/* Pre-paint theme: honour the visitor's saved choice, else their OS setting. */
try {
  var t = localStorage.getItem('wavy-theme');
  if (t === 'dark' || (!t && matchMedia('(prefers-color-scheme: dark)').matches)) {
    document.documentElement.dataset.theme = 'dark';
  }
} catch (e) { /* storage unavailable: stay light */ }
