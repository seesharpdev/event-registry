/* Catalog behaviour: theme, search, tabs, copy buttons, old links. Pages work without it. */
(function () {
  'use strict';

  var root = document.documentElement;
  var THEME_KEY = 'catalog-theme';

  function currentTheme() {
    var set = root.getAttribute('data-theme');
    if (set) {
      return set;
    }
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function setupTheme() {
    var button = document.querySelector('.theme-toggle');
    if (!button) {
      return;
    }
    button.addEventListener('click', function () {
      var next = currentTheme() === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try {
        localStorage.setItem(THEME_KEY, next);
      } catch (error) {
        /* Storage can be blocked. The theme then lasts for this page. */
      }
    });
  }

  function setupSearch() {
    var input = document.getElementById('nav-search');
    var events = Array.prototype.slice.call(document.querySelectorAll('.nav-event'));
    var domains = Array.prototype.slice.call(document.querySelectorAll('.nav-domain'));
    var empty = document.querySelector('.nav-empty');
    if (!input) {
      return;
    }

    function filter() {
      var terms = input.value.toLowerCase().split(/\s+/).filter(Boolean);
      var shown = 0;

      events.forEach(function (item) {
        var text = item.getAttribute('data-search') || '';
        var match = terms.every(function (term) { return text.indexOf(term) !== -1; });
        item.hidden = !match;
        if (match) {
          shown += 1;
        }
      });

      domains.forEach(function (domain) {
        domain.hidden = !domain.querySelector('.nav-event:not([hidden])');
      });

      if (empty) {
        empty.hidden = shown > 0;
      }
    }

    input.addEventListener('input', filter);
    document.addEventListener('keydown', function (event) {
      var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName);
      if (event.key === '/' && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        input.focus();
      }
    });
  }

  function setupTabs() {
    Array.prototype.forEach.call(document.querySelectorAll('.tabs-group'), function (group) {
      var tabs = Array.prototype.slice.call(group.querySelectorAll('[role="tab"]'));
      var panels = tabs.map(function (tab) { return document.getElementById(tab.getAttribute('aria-controls')); });

      function select(index, focus) {
        tabs.forEach(function (tab, position) {
          var active = position === index;
          tab.setAttribute('aria-selected', active ? 'true' : 'false');
          tab.tabIndex = active ? 0 : -1;
          panels[position].hidden = !active;
        });
        if (focus) {
          tabs[index].focus();
        }
      }

      tabs.forEach(function (tab, index) {
        tab.addEventListener('click', function () { select(index, false); });
        tab.addEventListener('keydown', function (event) {
          var last = tabs.length - 1;
          if (event.key === 'ArrowRight') {
            select(index === last ? 0 : index + 1, true);
          } else if (event.key === 'ArrowLeft') {
            select(index === 0 ? last : index - 1, true);
          } else if (event.key === 'Home') {
            select(0, true);
          } else if (event.key === 'End') {
            select(last, true);
          } else {
            return;
          }
          event.preventDefault();
        });
      });

      select(0, false);
    });
  }

  function setupCopy() {
    Array.prototype.forEach.call(document.querySelectorAll('.code .copy'), function (button) {
      button.addEventListener('click', function () {
        var code = button.parentNode.querySelector('code');
        if (!code || !navigator.clipboard) {
          return;
        }
        navigator.clipboard.writeText(code.textContent).then(function () {
          var label = button.textContent;
          button.textContent = 'Copied';
          setTimeout(function () { button.textContent = label; }, 1500);
        });
      });
    });
  }

  /* The first catalog was one page with anchors like #orders-OrderCreated-v2. */
  function redirectOldLinks() {
    var data = document.body.getAttribute('data-redirects');
    var id = window.location.hash.replace(/^#/, '');
    if (!data || !id) {
      return;
    }
    try {
      var redirects = JSON.parse(data);
      /* Own keys only, so #constructor or #toString does not resolve to something inherited. */
      var target = Object.prototype.hasOwnProperty.call(redirects, id) ? redirects[id] : '';
      if (typeof target === 'string' && target) {
        window.location.replace(target);
      }
    } catch (error) {
      /* A bad map leaves the landing page as it is. */
    }
  }

  redirectOldLinks();
  setupTheme();
  setupSearch();
  setupTabs();
  setupCopy();
})();
