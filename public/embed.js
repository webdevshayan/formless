/**
 * Formless embed script (ADR-003). Static, CSP-safe: no eval/Function, no
 * inline handlers, one global namespace. Usage:
 *   <script src="APP_URL/embed.js" data-form-id="FORM_ID"></script>
 * Flow: GET /f/{id}/csrf → render fields → POST /f/{id}/submit with
 * x-csrf-token + credentials:'include' (double-submit cookie). Degrades to the
 * iframe fallback (GET /f/{id}) on any setup failure.
 */
(function () {
  'use strict';

  var APP_URL = (function () {
    if (document.currentScript && document.currentScript.src) {
      return new URL(document.currentScript.src).origin;
    }
    return '';
  })();

  var NAMESPACE = '__formlessEmbed';
  if (window[NAMESPACE]) return; // one instance per page
  window[NAMESPACE] = { version: '0.1.0' };

  var scriptTag = document.currentScript;

  function findFormId() {
    if (scriptTag && scriptTag.getAttribute('data-form-id')) {
      return scriptTag.getAttribute('data-form-id');
    }
    var match = document.querySelector('script[data-form-id]');
    return match ? match.getAttribute('data-form-id') : null;
  }

  function apiUrl(formId, path) {
    return APP_URL + '/f/' + encodeURIComponent(formId) + path;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function fieldToInput(field) {
    var wrap = el('div', 'fl-field');
    var label = el('label', 'fl-label', field.label);
    label.setAttribute('for', 'fl-' + field.id);
    wrap.appendChild(label);
    var input;
    if (field.type === 'select') {
      input = document.createElement('select');
      input.appendChild(el('option', '', '— choose —')).value = '';
      field.options.forEach(function (opt) {
        input.appendChild(el('option', '', opt)).value = opt;
      });
    } else if (field.type === 'message') {
      input = document.createElement('textarea');
    } else {
      input = document.createElement('input');
      input.type = field.type === 'email' ? 'email' : 'text';
    }
    input.id = 'fl-' + field.id;
    input.name = field.id;
    input.required = !!field.required;
    if (field.placeholder) input.placeholder = field.placeholder;
    wrap.appendChild(input);
    return wrap;
  }

  function buildForm(fields, submitLabel, honeypotEnabled) {
    var form = el('form', 'fl-form');
    fields.forEach(function (field) {
      form.appendChild(fieldToInput(field));
    });
    if (honeypotEnabled) {
      // Hidden honeypot (orchestrator ruling 2): never visible, never required.
      var trap = el('div', 'fl-hp');
      trap.setAttribute('aria-hidden', 'true');
      var hp = document.createElement('input');
      hp.type = 'text';
      hp.name = '_formless_check';
      hp.tabIndex = -1;
      hp.autocomplete = 'off';
      trap.appendChild(hp);
      form.appendChild(trap);
    }
    var button = el('button', 'fl-submit', submitLabel);
    button.type = 'submit';
    form.appendChild(button);
    var status = el('div', 'fl-status');
    form.appendChild(status);
    return form;
  }

  function fieldValues(form) {
    var data = {};
    var elements = form.elements;
    for (var i = 0; i < elements.length; i++) {
      var node = elements[i];
      if (!node.name || node.type === 'submit') continue;
      data[node.name] = typeof node.value === 'string' ? node.value : '';
    }
    return data;
  }

  function showStatus(form, message, isError) {
    var status = form.querySelector('.fl-status');
    status.textContent = message;
    status.className = 'fl-status' + (isError ? ' fl-status-error' : ' fl-status-ok');
  }

  // QA round: mount() wipes the root container before appending the form,
  // which also deleted the injected stylesheet and made every embedded form
  // render unstyled — with the honeypot plainly visible. The stylesheet is
  // re-appended after every wipe so `.fl-hp{position:absolute;left:-9999px}`
  // actually applies.
  function mount(root, formId, style) {
    function reAppendAfterWipe(node) {
      root.innerHTML = '';
      if (style) root.appendChild(style);
      root.appendChild(node);
    }
    return fetch(apiUrl(formId, '/csrf'), { credentials: 'include' })
      .then(function (res) {
        if (!res.ok) throw new Error('csrf ' + res.status);
        return res.json();
      })
      .then(function (meta) {
        var form = buildForm(meta.fields, meta.submitLabel || 'Submit', meta.honeypotEnabled !== false);
        form.addEventListener('submit', function (event) {
          event.preventDefault();
          showStatus(form, 'Sending…', false);
          fetch(apiUrl(formId, '/submit'), {
            method: 'POST',
            credentials: 'include',
            headers: {
              'content-type': 'application/json',
              'x-csrf-token': meta.token,
            },
            body: JSON.stringify({ data: fieldValues(form) }),
          })
            .then(function (res) {
              if (res.status === 429) throw new Error('rate-limited');
              if (!res.ok) throw new Error('submit ' + res.status);
              return res.json();
            })
            .then(function () {
              showStatus(form, 'Thank you — your message was sent.', false);
              form.reset();
            })
            .catch(function (err) {
              showStatus(
                form,
                err && err.message === 'rate-limited'
                  ? 'Too many submissions — please try again in a minute.'
                  : 'Something went wrong — please try again.',
                true,
              );
            });
        });
        reAppendAfterWipe(form);
      })
      .catch(function () {
        // Degrade to the same-origin iframe fallback (ADR-003).
        var frame = document.createElement('iframe');
        frame.src = apiUrl(formId, '');
        frame.style.width = '100%';
        frame.style.minHeight = '420px';
        frame.style.border = '0';
        reAppendAfterWipe(frame);
      });
  }

  function boot() {
    var formId = findFormId();
    var root = el('div', 'formless-embed');
    root.style.all = 'initial';
    var style = document.createElement('style');
    style.textContent =
      '.formless-embed *{box-sizing:border-box;font-family:system-ui,sans-serif;color:#171717}' +
      '.fl-field{margin-bottom:12px}' +
      '.fl-label{display:block;font-size:14px;margin-bottom:4px}' +
      '.fl-form input,.fl-form select,.fl-form textarea{width:100%;padding:8px;border:1px solid #d4d4d4;border-radius:6px;font-size:14px}' +
      '.fl-submit{background:#10b981;color:#111;border:0;padding:10px 18px;border-radius:6px;font-size:14px;cursor:pointer}' +
      '.fl-hp{position:absolute!important;left:-9999px!important;height:1px;width:1px;overflow:hidden}' +
      '.fl-status{margin-top:10px;font-size:14px}.fl-status-error{color:#dc2626}.fl-status-ok{color:#059669}';
    root.appendChild(style);
    if (scriptTag && scriptTag.parentNode) {
      scriptTag.parentNode.insertBefore(root, scriptTag);
    } else {
      document.body.appendChild(root);
    }
    if (!formId) return;
    mount(root, formId, style);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
