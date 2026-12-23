/* Floating menu panel: open/close, Esc + outside-click, live scroll %, theme toggle,
   and the header's scrolled border. Independent of the kit nav (system.js nav() no-ops
   without .nav__toggle / .nav__item, which this header no longer carries). */
(() => {
  const root = document.documentElement;
  const nav = document.querySelector('.nav');
  const panel = document.getElementById('menuPanel');
  const menuBtn = document.getElementById('menuBtn');
  const closeBtn = document.getElementById('menuClose');
  const pct = document.getElementById('scrollPct');
  const themeBtns = document.querySelectorAll('[data-theme-toggle]');
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (!panel || !menuBtn) return;

  /* theme */
  const applyTheme = (dark) => {
    root.dataset.theme = dark ? 'dark' : 'light';
    if (metaTheme) metaTheme.setAttribute('content', dark ? '#161910' : '#ecebe7');
    themeBtns.forEach((b) => b.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme'));
    try { localStorage.setItem('wavy-theme', dark ? 'dark' : 'light'); } catch (e) { /* private mode */ }
  };
  themeBtns.forEach((b) => b.addEventListener('click', () => applyTheme(root.dataset.theme !== 'dark')));
  /* sync labels with whatever theme-init chose */
  themeBtns.forEach((b) => b.setAttribute('aria-label', root.dataset.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'));
  if (root.dataset.theme === 'dark' && metaTheme) metaTheme.setAttribute('content', '#161910');

  /* panel */
  let open = false;
  const setOpen = (v) => {
    open = v;
    panel.classList.toggle('is-open', v);
    panel.inert = !v;
    menuBtn.setAttribute('aria-expanded', String(v));
    if (window.lenis) { if (v) window.lenis.stop(); else window.lenis.start(); }
    document.body.classList.toggle('menu-open', v);
    document.body.style.overflow = v ? 'hidden' : '';
    if (v) { updatePct(); closeBtn?.focus({ preventScroll: true }); }
  };
  menuBtn.addEventListener('click', () => setOpen(!open));
  closeBtn?.addEventListener('click', () => { setOpen(false); menuBtn.focus({ preventScroll: true }); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open) { setOpen(false); menuBtn.focus({ preventScroll: true }); }
  });
  panel.addEventListener('click', (e) => { if (e.target.closest('a[href]')) setOpen(false); });
  document.addEventListener('pointerdown', (e) => {
    if (open && !panel.contains(e.target) && !menuBtn.contains(e.target)) setOpen(false);
  });

  /* scroll progress (native scroll events fire under Lenis too) + header border */
  const updatePct = () => {
    const max = root.scrollHeight - innerHeight;
    const n = max > 0 ? Math.round((scrollY / max) * 100) : 0;
    if (pct) pct.textContent = `${n}%`;
    nav?.classList.toggle('is-scrolled', scrollY > 8);
  };
  addEventListener('scroll', updatePct, { passive: true });
  addEventListener('resize', updatePct);
  updatePct();
})();
