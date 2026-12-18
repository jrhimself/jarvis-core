/* The screen's language.

   The page is written in English. When the brain says the screen is in
   another language (`ui_lang`), every piece of text on the page that is one of
   the phrases below is shown translated -- what is there now, and whatever is
   drawn later, through one MutationObserver -- so the code that draws panels
   never has to know. Only exact phrases are touched: a mail subject that
   happens to read "Mail" is rare, and a dictionary that guessed at sentences
   would be wrong far more often. Dates follow the same language. */
(function () {
  'use strict';

  const NL = {
    'Weather': 'Weer',
    'Voice': 'Stem',
    'Agenda': 'Agenda',
    'Facts': 'Feiten',
    'Fact': 'Feit',
    'Mail': 'Mail',
    'Work · PRs': 'Werk · PR’s',
    'System': 'Systeem',
    'Awaiting Core': 'Wacht op Core',
    'Type a command…': 'Typ een opdracht…',
    'Items today': 'Items vandaag',
    'Item today': 'Item vandaag',
    'Next up': 'Hierna',
    'Added': 'Toegevoegd',
    'New': 'Nieuw',
    'Unread': 'Ongelezen',
    'Recent': 'Recent',
    'inbox': 'inbox',
    'Open pull requests': 'Open pull requests',
    'Open pull request': 'Open pull request',
    'BRAIN ONLINE': 'BREIN ONLINE',
    'BRAIN CONNECTING': 'BREIN VERBINDT',
    'BRAIN OFFLINE': 'BREIN OFFLINE',
    'DESK LIVE': 'DESK LIVE',
    'DESK IDLE': 'DESK INACTIEF',
    'STANDBY': 'STAND-BY',
    'LISTENING': 'LUISTERT',
    'THINKING': 'DENKT NA',
    'SPEAKING': 'SPREEKT',
    'Neural core · idle breathe': 'Neurale kern · in rust',
    'Mic open · hearing': 'Microfoon open · luistert',
    'Composer · synthesizing': 'Antwoord · wordt opgesteld',
    'TTS · through-orb waveform': 'Stem · spreekt',
    'Close': 'Sluiten',
    'Back': 'Terug',
    'browse': 'bladeren',
    'Type a command': 'Typ een opdracht',
    'Chart': 'Grafiek',
    'Image': 'Afbeelding',
    'Live': 'Live',
    'Transcript': 'Transcript',
    'You': 'Jij',
    'Nothing said yet today.': 'Vandaag nog niets gezegd.',
    'The transcript could not be loaded.': 'Het transcript kon niet worden geladen.',
    // agents.js
    'Agents': 'Agents',
    'agent': 'agent',
    'agents': 'agents',
    'agent waiting': 'agent wacht',
    'agents waiting': 'agents wachten',
    'session': 'sessie',
    'sessions': 'sessies',
    'waiting': 'wacht',
    'question': 'vraag',
    'plan': 'plan',
    'thinking': 'denkt',
    'reading': 'leest',
    'writing': 'schrijft',
    'terminal': 'terminal',
    'web': 'web',
    'done': 'klaar',
    'idle': 'stil',
    'more': 'meer',
    'quiet': 'rustig',
    'waits for approval': 'wacht op goedkeuring',
    'asks a question': 'vraagt iets',
    'plan ready': 'plan klaar',
    'done · your turn': 'klaar · jouw beurt',
    'For you': 'Voor jou',
    'Overlap': 'Vaarwater',
    'To window': 'Naar venster',
    'in front': 'naar voren',
    'desktop app': 'desktop-app',
    'background': 'achtergrond',
    'runner': 'runner',
    'no repository': 'geen repository',
    'started by JARVIS': 'gestart door JARVIS',
    'on the runner machine · ask JARVIS': 'op de runner-machine · vraag het JARVIS',
    'No sessions': 'Geen sessies',
    'Brain offline': 'Brein offline',
    'That did not work.': 'Dat lukte niet.',
    'Type once in that session first': 'Typ eerst één keer iets in die sessie',
    'open it on that machine': 'open hem op die machine',
    'for you': 'voor jou',
    'your turn': 'jouw beurt',
    'needs approval': 'goedkeuring nodig',
    'select': 'kies',
    'open': 'open',
    'next waiting': 'volgende die wacht',
    'Minimise': 'Inklappen',
    'Expand': 'Uitklappen',
    'Answer in window': 'Antwoord in venster',
    'Open window': 'Open venster',
    'Rename': 'Hernoemen',
    'rename': 'hernoem',
    'New name for': 'Nieuwe naam voor',
    '↵ save · esc': '↵ opslaan · esc',
    'is now called': 'heet nu',
    'That name cannot be used.': 'Die naam kan niet.',
    'That session is gone.': 'Die sessie is er niet meer.',
    'Type once in that session first.': 'Typ eerst één keer iets in die sessie.',
    'The radar refused the token.': 'De radar weigerde het token.',
    'The workstation does not answer.': 'De werkplek antwoordt niet.',
    'Unknown session.': 'Onbekende sessie.',
    'Context': 'Context',
    'tokens': 'tokens',
    'of compact': 'van compact',
    'of window': 'van venster',
    'auto-compact': 'auto-compact',
    'to compact': 'tot compact',
    'free': 'vrij',
    'window': 'venster',
    'Model': 'Model',
    'what JARVIS answers on': 'waar JARVIS op antwoordt',
    'strongest · slowest': 'sterkst · traagst',
    'balanced': 'gebalanceerd',
    'fastest · cheapest': 'snelst · goedkoopst',
    'Orbit · Ring': 'Baan · Ring',
    'Orbit · Projector': 'Baan · Projector',
    'Figure': 'Figuur',
    'Look': 'Vorm',
    'how JARVIS appears': 'hoe JARVIS verschijnt',
    'Swarm on a ring': 'Zwerm met ring',
    'Swarm over a projector': 'Zwerm boven projector',
    'back to the swarm after a minute': 'na een minuut terug naar de zwerm',
  };
  const DICTS = { nl: NL };
  const LOCALES = { en: 'en-GB', nl: 'nl-NL' };
  const ATTRS = ['placeholder', 'aria-label', 'title'];

  let lang = 'en';
  /* text node -> the English it was drawn with */
  const original = new WeakMap();

  function translate(text) {
    const dict = DICTS[lang];
    if (!dict) return null;
    const key = text.trim();
    if (!key || !Object.prototype.hasOwnProperty.call(dict, key)) return null;
    return text.replace(key, dict[key]);
  }

  function reverse(text) {
    /* for attributes, which have no node to remember them by */
    for (const code of Object.keys(DICTS)) {
      const dict = DICTS[code];
      for (const en of Object.keys(dict)) if (dict[en] === text.trim()) return text.replace(text.trim(), en);
    }
    return text;
  }

  function fixText(node) {
    const english = original.has(node) ? original.get(node) : node.nodeValue;
    const shown = translate(english);
    if (shown === null) {
      if (original.has(node)) { node.nodeValue = english; original.delete(node); }
      return;
    }
    if (!original.has(node)) original.set(node, english);
    if (node.nodeValue !== shown) node.nodeValue = shown;
  }

  function fixAttrs(el) {
    ATTRS.forEach(function (name) {
      const v = el.getAttribute && el.getAttribute(name);
      if (!v) return;
      const english = reverse(v);
      const shown = translate(english);
      const want = shown === null ? english : shown;
      if (v !== want) el.setAttribute(name, want);
    });
  }

  function walk(root) {
    if (!root) return;
    if (root.nodeType === 3) { fixText(root); return; }
    if (root.nodeType !== 1) return;
    if (root.tagName === 'SCRIPT' || root.tagName === 'STYLE') return;
    fixAttrs(root);
    const it = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let n = it.nextNode();
    while (n) {
      if (n.nodeType === 3) fixText(n); else fixAttrs(n);
      n = it.nextNode();
    }
  }

  let busy = false;
  let observing = false;
  const observer = new MutationObserver(function (records) {
    if (busy || lang === 'en') return;
    busy = true;
    try {
      records.forEach(function (r) {
        if (r.type === 'characterData') fixText(r.target);
        else if (r.type === 'attributes') fixAttrs(r.target);
        else r.addedNodes.forEach(walk);
      });
    } finally { busy = false; }
  });

  /* English is the page as written, so the observer stays disconnected until a
     translation is actually in use. It watches the whole document. */
  function ensureObserver() {
    if (observing || lang === 'en' || !document.body) return;
    observer.observe(document.body, {
      subtree: true, childList: true, characterData: true,
      attributes: true, attributeFilter: ATTRS,
    });
    observing = true;
  }

  function stopObserver() {
    if (!observing) return;
    observer.disconnect();
    observing = false;
  }

  function set(next) {
    if (!LOCALES[next] || next === lang) return;
    lang = next;
    document.documentElement.lang = next;
    if (lang === 'en') stopObserver();
    else ensureObserver();
    busy = true;
    try { walk(document.body); } finally { busy = false; }
    window.dispatchEvent(new CustomEvent('jarvis:ui-lang', { detail: next }));
  }

  function start() {
    ensureObserver();
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);

  window.JarvisI18n = {
    set: set,
    get lang() { return lang; },
    locale: function () { return LOCALES[lang] || 'en-GB'; },
    t: function (text) { const s = translate(text); return s === null ? text : s; },
  };
})();
