import { USAGE_TOOLTIP_JS } from '../dashboard/usageSection'

/**
 * What the pages do in the browser. A file of its own, so a site can forbid inline scripts. It holds no text: what it says
 * comes from the page or from the answers, already in the reader's language.
 */
export const PANEL_JS = `(function () {
  var root = document.documentElement;
  function setTheme(theme) { root.setAttribute('data-theme', theme); }
  function saved() { try { return localStorage.getItem('dashboard-theme'); } catch (e) { return null; } }
  var dark = root.getAttribute('data-scheme') === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  setTheme(saved() || (dark ? 'dark' : 'light'));

  function send(url, fields) {
    return fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString()
    }).then(function (response) { return response.json(); });
  }

  function start() {
    document.querySelectorAll('[data-theme-toggle]').forEach(function (button) {
      button.addEventListener('click', function () {
        var theme = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        setTheme(theme);
        try { localStorage.setItem('dashboard-theme', theme); } catch (e) { /* not kept */ }
      });
    });

    var show = document.querySelector('[data-show-key]');
    if (show) show.addEventListener('change', function () {
      document.getElementById('key').type = show.checked ? 'text' : 'password';
    });

    var packs = document.querySelector('[data-top-up]');
    if (packs) {
      var said = packs.querySelector('[data-top-up-problem]');
      var buttons = packs.querySelectorAll('[data-pack]');
      var busy = function (is) { buttons.forEach(function (button) { button.disabled = is; }); };
      // The browser's Back button brings this page as it was left.
      window.addEventListener('pageshow', function () { busy(false); });
      buttons.forEach(function (button) {
        button.addEventListener('click', function () {
          said.textContent = '';
          busy(true);
          send(packs.getAttribute('data-top-up'), {
            pack: button.getAttribute('data-pack'),
            gateway: button.getAttribute('data-gateway'),
            lang: packs.getAttribute('data-lang')
          }).then(function (answer) {
            if (answer.url) { window.location.assign(answer.url); return; }
            said.textContent = answer.message;
            busy(false);
          }).catch(function () {
            said.textContent = packs.getAttribute('data-offline');
            busy(false);
          });
        });
      });
    }

    var mail = document.querySelector('[data-mail-link]');
    if (mail) mail.addEventListener('click', function () {
      var answer = document.querySelector('[data-mail-link-said]');
      mail.disabled = true;
      send(mail.getAttribute('data-mail-link'), { lang: mail.getAttribute('data-lang') }).then(function (body) {
        answer.textContent = body.message;
        mail.disabled = Boolean(body.sent);
      }).catch(function () {
        answer.textContent = mail.getAttribute('data-offline');
        mail.disabled = false;
      });
    });

    ${USAGE_TOOLTIP_JS}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
`
