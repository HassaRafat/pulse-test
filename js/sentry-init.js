(function () {
  if (!window.Sentry || typeof window.Sentry.onLoad !== 'function') return;

  const path = window.location.pathname || '';
  const environment = path.includes('/pulse-test/')
    ? 'staging'
    : path.includes('/PULSE-Productivity-Platform/')
      ? 'production'
      : 'development';

  window.Sentry.onLoad(function () {
    window.Sentry.init({
      environment,
      sendDefaultPii: false,
      tracesSampleRate: 0,
      replaysSessionSampleRate: 0,
      replaysOnErrorSampleRate: 0,
      beforeSend(event) {
        if (event.user) {
          delete event.user.email;
          delete event.user.ip_address;
          delete event.user.username;
        }
        if (event.request) {
          if (typeof event.request.url === 'string') {
            event.request.url = event.request.url.split('?')[0].split('#')[0];
          }
          delete event.request.cookies;
          delete event.request.headers;
          delete event.request.data;
        }
        return event;
      }
    });
  });
})();
