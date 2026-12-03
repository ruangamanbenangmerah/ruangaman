(function () {
  'use strict';
  var IMG = window.__IMG || {}, PAGES = window.__PAGES || {}, ORDER = window.__ORDER || [];
  // ---------- tiny template renderer (sc-if / sc-for / {{ holes }}) ----------
  function get(scope, path) {
    path = path.trim();
    if (path === 'true') return true; if (path === 'false') return false;
    var parts = path.split('.'), v = scope;
    for (var i = 0; i < parts.length; i++) { if (v == null) return undefined; v = v[parts[i]]; }
    return v;
  }
  var HOLE = /\{\{\s*([^}]+?)\s*\}\}/g, ONLY = /^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/;
  function interp(str, scope) { return str.replace(HOLE, function (_, p) { var v = get(scope, p); return v == null ? '' : String(v); }); }
  var BOOL = { checked: 1, disabled: 1, selected: 1, required: 1 };
  function renderChildren(tpl, scope, out, refs) {
    for (var c = tpl.firstChild; c; c = c.nextSibling) renderNode(c, scope, out, refs);
  }
  function renderNode(t, scope, out, refs) {
    if (t.nodeType === 3) { out.appendChild(document.createTextNode(interp(t.nodeValue, scope))); return; }
    if (t.nodeType !== 1) return;
    var tag = t.tagName.toLowerCase();
    if (tag === 'sc-if') { var m = ONLY.exec(t.getAttribute('value') || ''); if (m && get(scope, m[1])) renderChildren(t.content || t, scope, out, refs); return; }
    if (tag === 'sc-for') {
      var lm = ONLY.exec(t.getAttribute('list') || ''), as = t.getAttribute('as') || 'item', list = lm ? get(scope, lm[1]) : null;
      (list || []).forEach(function (item) { var s = Object.create(scope); s[as] = item; renderChildren(t, s, out, refs); });
      return;
    }
    var el = tag === 'svg' || t.namespaceURI === 'http://www.w3.org/2000/svg' ? document.createElementNS('http://www.w3.org/2000/svg', t.tagName) : document.createElement(tag);
    el.__h = {}; el.__p = {};
    for (var i = 0; i < t.attributes.length; i++) {
      var a = t.attributes[i], name = a.name, val = a.value, mm = ONLY.exec(val);
      if (name.indexOf('hint-') === 0) continue;
      if (name.slice(0, 2) === 'on' && mm) { el.__h[name.slice(2)] = get(scope, mm[1]); el.setAttribute('data-h', '1'); continue; }
      if (name === 'ref' && mm) { var fn = get(scope, mm[1]); if (typeof fn === 'function') refs.push([fn, el]); continue; }
      if (BOOL[name] && mm) { var bv = !!get(scope, mm[1]); el.__p[name] = bv; if (bv) el.setAttribute(name, ''); continue; }
      if (name === 'value' && mm) { var vv = get(scope, mm[1]); el.__p.value = vv == null ? '' : String(vv); continue; }
      var out2 = mm ? (function () { var v = get(scope, mm[1]); return v == null ? '' : String(v); })() : interp(val, scope);
      if (name === 'src' && out2.indexOf('/_blob/') === 0) out2 = IMG[out2.slice(7)] || out2;
      if (name === 'href') out2 = rewriteHref(out2);
      el.setAttribute(name, out2);
    }
    renderChildren(t.content || t, scope, el, refs);
    if (tag === 'textarea' && el.__p.value === undefined) { /* uncontrolled */ }
    out.appendChild(el);
  }
  // ---------- DOM morph so focus and caret survive re-renders ----------
  function morph(oldN, newN) {
    if (oldN.nodeType !== newN.nodeType || (oldN.nodeType === 1 && oldN.tagName !== newN.tagName)) { oldN.parentNode.replaceChild(newN, oldN); return; }
    if (oldN.nodeType === 3) { if (oldN.nodeValue !== newN.nodeValue) oldN.nodeValue = newN.nodeValue; return; }
    var i, a;
    for (i = oldN.attributes.length - 1; i >= 0; i--) { a = oldN.attributes[i]; if (!newN.hasAttribute(a.name)) oldN.removeAttribute(a.name); }
    for (i = 0; i < newN.attributes.length; i++) { a = newN.attributes[i]; if (oldN.getAttribute(a.name) !== a.value) oldN.setAttribute(a.name, a.value); }
    oldN.__h = newN.__h; oldN.__p = newN.__p;
    applyProps(oldN);
    var oc = oldN.childNodes, nc = Array.prototype.slice.call(newN.childNodes);
    for (i = 0; i < nc.length; i++) { if (i < oc.length) morph(oc[i], nc[i]); else oldN.appendChild(nc[i]); }
    while (oc.length > nc.length) oldN.removeChild(oldN.lastChild);
  }
  function applyProps(el) {
    var p = el.__p || {};
    if ('checked' in p && el.checked !== p.checked) el.checked = p.checked;
    if ('value' in p && document.activeElement !== el && el.value !== p.value) el.value = p.value;
  }
  function applyAll(root) { if (root.__p) applyProps(root); var all = root.querySelectorAll('*'); for (var i = 0; i < all.length; i++) if (all[i].__p) applyProps(all[i]); }
  // ---------- events (delegated) ----------
  function handler(el, type) { while (el && el !== document) { if (el.__h && el.__h[type]) return [el, el.__h[type]]; el = el.parentNode; } return null; }
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a');
    if (a && a.getAttribute('href') === '#') e.preventDefault();
    if (a && a.hasAttribute('data-exit')) { e.preventDefault(); try { window.location.replace(a.href); } catch (err) { window.location.href = a.href; } return; }
    var h = handler(e.target, 'click'); if (h && typeof h[1] === 'function') h[1](e);
  });
  document.addEventListener('change', function (e) {
    var t = e.target; if (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && t.type === 'text')) return;
    var h = handler(t, 'change'); if (h && typeof h[1] === 'function') h[1](e);
  });
  document.addEventListener('input', function (e) {
    var t = e.target, h = handler(t, 'input') || ((t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && t.type === 'text')) ? handler(t, 'change') : null);
    if (h && typeof h[1] === 'function') h[1](e);
  });
  document.addEventListener('submit', function (e) { var h = handler(e.target, 'submit'); if (h) { e.preventDefault(); h[1](e); } });
  // ---------- page component ----------
  window.DCLogic = function () { this.state = null; };
  DCLogic.prototype.setState = function (p) { this.state = Object.assign({}, this.state || {}, p); schedule(); };
  var current = null, pending = false, mountEl;
  function schedule() { if (pending) return; pending = true; requestAnimationFrame(function () { pending = false; render(); }); }
  function render() {
    if (!current) return;
    var vals = current.inst.renderVals ? current.inst.renderVals() : {}, refs = [], frag = document.createElement('div');
    renderChildren(current.tpl, vals, frag, refs);
    refs.forEach(function (r) { var p = [], n = r[1]; while (n && n !== frag) { p.unshift(Array.prototype.indexOf.call(n.parentNode.childNodes, n)); n = n.parentNode; } r.push(p); });
    if (!current.dom) { mountEl.innerHTML = ''; while (frag.firstChild) mountEl.appendChild(frag.firstChild); current.dom = true; applyAll(mountEl); }
    else { var wrap = document.createElement('div'); while (frag.firstChild) wrap.appendChild(frag.firstChild); morph(mountEl, (function () { var n = mountEl.cloneNode(false); while (wrap.firstChild) n.appendChild(wrap.firstChild); n.__h = {}; n.__p = {}; return n; })()); }
    refs.forEach(function (r) { var n = mountEl; r[2].forEach(function (i) { if (n) n = n.childNodes[i]; }); if (n) r[0](n); });
  }
  // ---------- routing ----------
  var ROUTE = window.__ROUTE || {}, FILE2ROUTE = window.__FILE2ROUTE || {};
  function rewriteHref(h) {
    var m = /^([A-Za-z]+)\.dc\.html(#.*)?$/.exec(h);
    if (m) return '#' + (m[2] ? m[2].slice(1) : FILE2ROUTE[m[1]]);
    return h;
  }
  function mount(key) {
    if (current && current.key === key) return false;
    if (current && current.inst.componentWillUnmount) current.inst.componentWillUnmount();
    var P = PAGES[key], tplEl = document.createElement('template'); tplEl.innerHTML = P.tpl;
    var inst = new P.Logic(); current = { key: key, inst: inst, tpl: tplEl.content, dom: false };
    document.title = P.title;
    render();
    if (inst.componentDidMount) inst.componentDidMount();
    return true;
  }
  function route() {
    var h = decodeURIComponent((location.hash || '').slice(1));
    var key = PAGES[h] ? h : null, target = null;
    if (!key && h) {
      if (h === 'top' && current) { window.scrollTo(0, 0); return; }
      if (current && PAGES[current.key].ids.indexOf(h) >= 0) { key = current.key; target = h; }
      else { for (var i = 0; i < ORDER.length; i++) if (PAGES[ORDER[i]].ids.indexOf(h) >= 0) { key = ORDER[i]; target = h; break; } }
    }
    if (!key) key = ORDER[0];
    var changed = mount(key);
    requestAnimationFrame(function () {
      var el = target && document.getElementById(target);
      if (el) el.scrollIntoView({ block: 'start' }); else if (changed) window.scrollTo(0, 0);
    });
  }
  window.addEventListener('hashchange', route);
  document.addEventListener('DOMContentLoaded', function () { mountEl = document.getElementById('app'); route(); });
})();
