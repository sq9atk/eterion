'use strict';
// Obsługa komputera, na którym działa program: ponowne uruchamianie i podsłuch radia.
// Restart idzie do serwera (/api/serwer), a dźwięk gra program na komputerze, przy którym się siedzi (/tryb/podsluch).
window.Serwer = function (env) {
  var $ = function (id) { return document.getElementById(id); };
  var far = false, source = null, wanted = false, timer = 0;
  var bar = $('podsluch-poziom').firstChild, HINT = Jezyk.t('Podsłuch radia: na tym komputerze słychać to, co odbiera radio na serwerze');

  // --- podsłuch ---

  function drawLevel(value) { bar.style.transform = 'scaleX(' + value / 100 + ')'; }
  function drawButton() {
    $('podsluch').setAttribute('aria-pressed', wanted);
  }
  // opis na pasku jest krótki i w małym oknie znika, więc całość jest też w dymku
  function tell(text, bad) {
    $('podsluch-stan').textContent = text || Jezyk.t('wyłączony');
    $('podsluch').classList.toggle('blad', !!bad);
    $('podsluch').title = text || HINT;
  }
  function hang() {
    clearTimeout(timer);
    if (source) source.close();
    source = null;
    drawLevel(0);
  }
  function stop(problem) {
    wanted = false;
    hang();
    drawButton();
    tell(problem || '', !!problem);
  }
  function start(again) {  // again: grało i się urwało, więc próbujemy, aż użytkownik wyłączy
    var played = false;
    hang();
    wanted = true;
    drawButton();
    tell(again ? Jezyk.t('Łączę ponownie…') : Jezyk.t('Łączę…'));
    source = new EventSource('/tryb/podsluch');
    source.addEventListener('poziom', function (e) {
      if (!played) tell(Jezyk.t('włączony'));
      played = true;
      drawLevel(JSON.parse(e.data));
    });
    source.addEventListener('koniec', function (e) {
      var text = JSON.parse(e.data);
      if (!played && !again) { stop(text); return; }
      hang();
      tell(Jezyk.t('{0}. Próbuję ponownie…').replace('{0}', text), true);
      timer = setTimeout(function () { start(true); }, 5000);
    });
    source.onerror = function () {
      if (source && source.readyState === 2) stop(Jezyk.t('Ten komputer ma starszą wersję Eteriona APRS, bez podsłuchu'));
    };
  }
  $('podsluch').onclick = function () { if (wanted) stop(); else start(false); };

  // --- ponowne uruchamianie ---

  var KINDS = ['direwolf', 'program', 'komputer'], busy = false;
  // w trybie interfejs przyciski restartują tamten komputer, więc to mówią
  var NAMES = {
    direwolf: [Jezyk.t('Zrestartuj Direwolfa'), Jezyk.t('Zrestartuj zdalnego Direwolfa')],
    program: [Jezyk.t('Zrestartuj Eteriona'), Jezyk.t('Zrestartuj zdalnego Eteriona')],
    komputer: [Jezyk.t('Zrestartuj komputer'), Jezyk.t('Zrestartuj zdalny komputer')]
  };
  function say(text) { $('serwer-stan').textContent = text; }

  function ask() {
    if (!$('set-serwer').open || busy) return;
    env.api('/api/serwer').then(function (s) {
      KINDS.forEach(function (k) {
        $('serwer-' + k).disabled = !!s[k];
        // bez Direwolfa nie ma czego restartować, więc nie ma też przycisku
        if (k === 'direwolf') $('serwer-' + k).hidden = $('serwer-' + k + '-info').hidden = !!s[k];
        // pod przyciskiem tylko to, co trzeba wiedzieć: czemu nie działa albo że po restarcie program nie wstanie
        $('serwer-' + k + '-info').textContent = s[k] ? s[k] + '.' : (k === 'komputer' && !s.autostart
          ? Jezyk.t('Uruchamianie Eteriona przy starcie systemu jest tam wyłączone. Po restarcie włącz go ręcznie.') : '');
      });
    }, function (e) { say(e.message); });
  }

  // Czeka, aż odpowie program uruchomiony od nowa
  function wait(boot, left) {
    fetch('/api/state', { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    }).then(function (s) {
      if (s.boot === boot) throw new Error('jeszcze stary');
      location.reload();
    }).catch(function () {
      if (left) { setTimeout(function () { wait(boot, left - 1); }, 3000); return; }
      busy = false;
      say(Jezyk.t('Program nadal się nie odzywa. Sprawdź tamten komputer.'));
      ask();
    });
  }

  function restart(kind) {
    if (busy) return;
    say(Jezyk.t('Wysyłam polecenie…'));
    env.api('/api/serwer', { what: kind }).then(function (s) {
      if (kind === 'direwolf') { say(Jezyk.t('Direwolf uruchamia się ponownie.')); return; }
      busy = true;
      KINDS.forEach(function (k) { $('serwer-' + k).disabled = true; });
      say(kind === 'komputer' ? Jezyk.t('Komputer uruchamia się ponownie. Strona odświeży się sama.') : Jezyk.t('Program uruchamia się ponownie…'));
      wait(s.boot, kind === 'komputer' ? 200 : 30);
    }, function (e) { say(e.message); });
  }
  KINDS.forEach(function (k) { env.twice($('serwer-' + k), Jezyk.t('Na pewno?'), function () { restart(k); }); });
  $('set-serwer').addEventListener('toggle', ask);

  return {
    remote: function (on) {
      if (on === far) return;
      far = on;
      $('podsluch').hidden = !on;
      KINDS.forEach(function (k) { $('serwer-' + k).textContent = NAMES[k][on ? 1 : 0]; });
      $('serwer-nazwa').textContent = on ? Jezyk.t('Zdalny komputer z radiem') : Jezyk.t('Komputer z radiem');
      $('serwer-kto').textContent = on ? Jezyk.t('Przyciski dotyczą serwera, nie komputera, przy którym siedzisz.') : Jezyk.t('Przyciski dotyczą tego komputera.');
      stop();
      env.fit();
    }
  };
};
