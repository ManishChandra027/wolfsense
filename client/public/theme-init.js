(() => {
  let preference;
  try {
    preference = window.localStorage.getItem('wolfsense-theme');
  } catch {
    // The system preference still works when browser storage is unavailable.
  }

  const systemDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const theme = preference === 'light' || preference === 'dark'
    ? preference
    : systemDark ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
})();
