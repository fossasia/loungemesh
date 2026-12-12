// Custom Jitsi Meet behavior for leave / end-meeting confirmation and ending overlay.
// Appended to /config/config.js by docker-jitsi-meet's 10-config init script.

(function () {
  if (typeof config === 'object' && config !== null) {
    var notifyButtons = Array.isArray(config.buttonsWithNotifyClick)
      ? config.buttonsWithNotifyClick.slice()
      : [];

    var hasNotifyKey = function (key) {
      return notifyButtons.some(function (entry) {
        return entry === key || (entry && entry.key === key);
      });
    };

    if (!hasNotifyKey('hangup')) {
      notifyButtons.push({ key: 'hangup', preventExecution: true });
    }
    if (!hasNotifyKey('end-meeting')) {
      notifyButtons.push({ key: 'end-meeting', preventExecution: true });
    }
    config.buttonsWithNotifyClick = notifyButtons;

    var disabled = Array.isArray(config.disabledNotifications)
      ? config.disabledNotifications.slice()
      : [];
    if (disabled.indexOf('dialog.thankYou') === -1) {
      disabled.push('dialog.thankYou');
    }
    config.disabledNotifications = disabled;
  }

  if (typeof window === 'undefined' || window.__lmJitsiEndMeetingInstalled) {
    return;
  }
  window.__lmJitsiEndMeetingInstalled = true;

  var MIN_ENDING_MS = 650;
  var FALLBACK_THANKYOU_MS = 4000;

  var state = {
    pendingAction: null,
    phase: 'idle', // 'idle' | 'confirm' | 'ending' | 'thankyou'
    endingStartedAt: 0,
    thankYouTimer: null,
    fallbackTimer: null,
  };

  function ensureStyles() {
    if (document.getElementById('lm-jitsi-end-styles')) return;
    var style = document.createElement('style');
    style.id = 'lm-jitsi-end-styles';
    style.textContent = [
      '@keyframes lmJitsiSpin { to { transform: rotate(360deg); } }',
      '@keyframes lmJitsiFadeIn { from { opacity: 0; } to { opacity: 1; } }',
      '@keyframes lmJitsiPopIn { from { opacity: 0; transform: translateY(10px) scale(0.97); } to { opacity: 1; transform: translateY(0) scale(1); } }',
      '.lm-jitsi-backdrop {',
      '  position: fixed; inset: 0; z-index: 999998;',
      '  display: flex; align-items: center; justify-content: center; padding: 16px;',
      '  background: rgba(10, 12, 16, 0.68); backdrop-filter: blur(5px);',
      '  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;',
      '  animation: lmJitsiFadeIn 0.16s ease-out;',
      '}',
      '.lm-jitsi-dialog {',
      '  width: min(400px, 100%); background: #1c1e24; color: #f8fafc;',
      '  border: 1px solid rgba(255, 255, 255, 0.12); border-radius: 14px;',
      '  padding: 24px; box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55);',
      '  box-sizing: border-box; animation: lmJitsiPopIn 0.2s cubic-bezier(0.22, 1, 0.36, 1);',
      '}',
      '.lm-jitsi-dialog-icon {',
      '  width: 48px; height: 48px; border-radius: 12px; margin-bottom: 16px;',
      '  display: flex; align-items: center; justify-content: center;',
      '  background: rgba(224, 71, 87, 0.16); color: #f87171;',
      '}',
      '.lm-jitsi-dialog h2 {',
      '  margin: 0 0 8px; font-size: 20px; font-weight: 600; line-height: 1.3; color: #ffffff;',
      '}',
      '.lm-jitsi-dialog p {',
      '  margin: 0 0 22px; font-size: 14px; line-height: 1.5; color: #cbd5e1;',
      '}',
      '.lm-jitsi-actions {',
      '  display: flex; justify-content: flex-end; gap: 10px;',
      '}',
      '.lm-jitsi-btn {',
      '  appearance: none; border: none; border-radius: 8px; padding: 10px 18px;',
      '  font-size: 14px; font-weight: 600; cursor: pointer; transition: background 0.15s ease, transform 0.1s ease;',
      '}',
      '.lm-jitsi-btn:active { transform: translateY(1px); }',
      '.lm-jitsi-btn-cancel { background: #333742; color: #f1f5f9; }',
      '.lm-jitsi-btn-cancel:hover { background: #434856; }',
      '.lm-jitsi-btn-confirm { background: #e04757; color: #ffffff; }',
      '.lm-jitsi-btn-confirm:hover { background: #c83242; }',
      '.lm-jitsi-btn-home { background: #246fe5; color: #ffffff; margin-top: 8px; }',
      '.lm-jitsi-btn-home:hover { background: #1d5ec4; }',
      '.lm-jitsi-overlay {',
      '  position: fixed; inset: 0; z-index: 999999;',
      '  display: flex; align-items: center; justify-content: center; padding: 24px;',
      '  background: rgba(11, 13, 18, 0.96); backdrop-filter: blur(10px);',
      '  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;',
      '  color: #ffffff; animation: lmJitsiFadeIn 0.18s ease-out;',
      '}',
      '.lm-jitsi-overlay-card {',
      '  width: min(440px, 100%); text-align: center;',
      '  background: #181a20; border: 1px solid rgba(255, 255, 255, 0.1);',
      '  border-radius: 16px; padding: 36px 28px; box-shadow: 0 24px 64px rgba(0, 0, 0, 0.6);',
      '  box-sizing: border-box;',
      '}',
      '.lm-jitsi-spinner {',
      '  width: 44px; height: 44px; margin: 0 auto 20px; border-radius: 50%;',
      '  border: 3px solid rgba(255, 255, 255, 0.16); border-top-color: #4687ed;',
      '  animation: lmJitsiSpin 0.8s linear infinite;',
      '}',
      '.lm-jitsi-check {',
      '  width: 56px; height: 56px; margin: 0 auto 20px; border-radius: 50%;',
      '  display: flex; align-items: center; justify-content: center;',
      '  background: rgba(34, 197, 94, 0.16); color: #4ade80;',
      '}',
      '.lm-jitsi-overlay-card h1 {',
      '  margin: 0 0 10px; font-size: 22px; font-weight: 600; line-height: 1.3; color: #ffffff;',
      '}',
      '.lm-jitsi-overlay-card p {',
      '  margin: 0 0 18px; font-size: 14px; line-height: 1.5; color: #94a3b8;',
      '}',
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  function clearTimers() {
    if (state.thankYouTimer) {
      clearTimeout(state.thankYouTimer);
      state.thankYouTimer = null;
    }
    if (state.fallbackTimer) {
      clearTimeout(state.fallbackTimer);
      state.fallbackTimer = null;
    }
  }

  function removeConfirmDialog() {
    var existing = document.getElementById('lm-jitsi-confirm-backdrop');
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }
  }

  function removeOverlay() {
    var existing = document.getElementById('lm-jitsi-ending-overlay');
    if (existing && existing.parentNode) {
      existing.parentNode.removeChild(existing);
    }
  }

  function getAppName() {
    if (
      typeof interfaceConfig === 'object' &&
      interfaceConfig &&
      interfaceConfig.APP_NAME
    ) {
      return interfaceConfig.APP_NAME;
    }
    return 'Jitsi Meet';
  }

  function renderOverlay(mode) {
    ensureStyles();
    removeConfirmDialog();

    var overlay = document.getElementById('lm-jitsi-ending-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'lm-jitsi-ending-overlay';
      overlay.className = 'lm-jitsi-overlay';
      overlay.setAttribute('role', 'status');
      overlay.setAttribute('aria-live', 'polite');
      document.body.appendChild(overlay);
    }

    if (mode === 'thankyou') {
      state.phase = 'thankyou';
      overlay.setAttribute('data-phase', 'thankyou');
      overlay.innerHTML = '';

      var card = document.createElement('div');
      card.className = 'lm-jitsi-overlay-card';

      var checkWrap = document.createElement('div');
      checkWrap.className = 'lm-jitsi-check';
      checkWrap.innerHTML =
        '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"></polyline></svg>';

      var title = document.createElement('h1');
      title.textContent = 'Thank you for using ' + getAppName() + '!';

      var subtitle = document.createElement('p');
      subtitle.textContent = 'Your meeting has ended. Returning to the home screen...';

      var homeBtn = document.createElement('button');
      homeBtn.type = 'button';
      homeBtn.className = 'lm-jitsi-btn lm-jitsi-btn-home';
      homeBtn.textContent = 'Return to home';
      homeBtn.addEventListener('click', function () {
        window.location.assign(window.location.origin + '/');
      });

      card.appendChild(checkWrap);
      card.appendChild(title);
      card.appendChild(subtitle);
      card.appendChild(homeBtn);
      overlay.appendChild(card);
      return;
    }

    state.phase = 'ending';
    overlay.setAttribute('data-phase', 'ending');
    overlay.innerHTML = '';

    var endingCard = document.createElement('div');
    endingCard.className = 'lm-jitsi-overlay-card';

    var spinner = document.createElement('div');
    spinner.className = 'lm-jitsi-spinner';

    var endingTitle = document.createElement('h1');
    endingTitle.textContent = 'Ending the meeting...';

    var endingSubtitle = document.createElement('p');
    endingSubtitle.textContent = 'Disconnecting audio, video, and closing your session.';

    endingCard.appendChild(spinner);
    endingCard.appendChild(endingTitle);
    endingCard.appendChild(endingSubtitle);
    overlay.appendChild(endingCard);
  }

  function transitionToThankYou() {
    if (state.phase === 'thankyou') return;
    if (state.thankYouTimer) return;

    var elapsed = Date.now() - state.endingStartedAt;
    var delay = Math.max(0, MIN_ENDING_MS - elapsed);

    state.thankYouTimer = setTimeout(function () {
      state.thankYouTimer = null;
      if (state.fallbackTimer) {
        clearTimeout(state.fallbackTimer);
        state.fallbackTimer = null;
      }
      renderOverlay('thankyou');
    }, delay);
  }

  function executeConfirmedAction(actionKey) {
    clearTimers();
    state.endingStartedAt = Date.now();
    renderOverlay('ending');

    state.fallbackTimer = setTimeout(function () {
      transitionToThankYou();
    }, FALLBACK_THANKYOU_MS);

    try {
      if (actionKey === 'end-meeting') {
        var confState =
          window.APP &&
          window.APP.store &&
          window.APP.store.getState &&
          window.APP.store.getState()['features/base/conference'];
        var conf = confState && confState.conference;
        if (conf && typeof conf.end === 'function') {
          conf.end();
          return;
        }
      }
      if (window.APP && window.APP.conference && typeof window.APP.conference.hangup === 'function') {
        window.APP.conference.hangup(true);
      } else {
        transitionToThankYou();
      }
    } catch (_err) {
      transitionToThankYou();
    }
  }

  function showConfirmDialog(actionKey) {
    if (state.phase === 'ending' || state.phase === 'thankyou') return;
    ensureStyles();
    removeConfirmDialog();

    state.pendingAction = actionKey;
    state.phase = 'confirm';

    var backdrop = document.createElement('div');
    backdrop.id = 'lm-jitsi-confirm-backdrop';
    backdrop.className = 'lm-jitsi-backdrop';

    var dialog = document.createElement('div');
    dialog.className = 'lm-jitsi-dialog';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', 'lm-jitsi-confirm-title');

    var icon = document.createElement('div');
    icon.className = 'lm-jitsi-dialog-icon';
    icon.innerHTML =
      '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91"></path><line x1="23" y1="1" x2="1" y2="23"></line></svg>';

    var title = document.createElement('h2');
    title.id = 'lm-jitsi-confirm-title';
    title.textContent =
      actionKey === 'end-meeting' ? 'End meeting for all?' : 'End meeting?';

    var body = document.createElement('p');
    body.textContent =
      actionKey === 'end-meeting'
        ? 'Are you sure you want to end this meeting for all participants?'
        : 'Are you sure you want to leave and end this meeting?';

    var actions = document.createElement('div');
    actions.className = 'lm-jitsi-actions';

    var cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'lm-jitsi-btn lm-jitsi-btn-cancel';
    cancelBtn.textContent = 'Cancel';

    var confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = 'lm-jitsi-btn lm-jitsi-btn-confirm';
    confirmBtn.textContent =
      actionKey === 'end-meeting' ? 'End for all' : 'End meeting';

    function closeDialog() {
      document.removeEventListener('keydown', onKeyDown, true);
      removeConfirmDialog();
      if (state.phase === 'confirm') {
        state.phase = 'idle';
        state.pendingAction = null;
      }
    }

    function onKeyDown(ev) {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        closeDialog();
      }
    }

    cancelBtn.addEventListener('click', closeDialog);
    backdrop.addEventListener('click', function (ev) {
      if (ev.target === backdrop) closeDialog();
    });
    confirmBtn.addEventListener('click', function () {
      document.removeEventListener('keydown', onKeyDown, true);
      var key = state.pendingAction || actionKey;
      state.pendingAction = null;
      executeConfirmedAction(key);
    });

    document.addEventListener('keydown', onKeyDown, true);

    actions.appendChild(cancelBtn);
    actions.appendChild(confirmBtn);
    dialog.appendChild(icon);
    dialog.appendChild(title);
    dialog.appendChild(body);
    dialog.appendChild(actions);
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);

    confirmBtn.focus();
  }

  function hookAppApi() {
    if (!window.APP || !window.APP.API) return false;
    var api = window.APP.API;
    if (api.__lmEndMeetingHooked) return true;
    api.__lmEndMeetingHooked = true;

    var origToolbar = api.notifyToolbarButtonClicked;
    if (typeof origToolbar === 'function') {
      api.notifyToolbarButtonClicked = function (key, preventExecution) {
        if ((key === 'hangup' || key === 'end-meeting') && preventExecution) {
          showConfirmDialog(key);
        }
        return origToolbar.apply(this, arguments);
      };
    }

    var origNotif = api.notifyNotificationTriggered;
    if (typeof origNotif === 'function') {
      api.notifyNotificationTriggered = function (titleKey, descriptionKey) {
        if (titleKey === 'dialog.thankYou') {
          if (state.phase === 'ending') {
            transitionToThankYou();
          } else if (state.phase === 'idle') {
            state.endingStartedAt = Date.now() - MIN_ENDING_MS;
            renderOverlay('thankyou');
          }
        }
        return origNotif.apply(this, arguments);
      };
    }

    var origReadyToClose = api.notifyReadyToClose;
    if (typeof origReadyToClose === 'function') {
      api.notifyReadyToClose = function () {
        if (state.phase === 'ending') {
          transitionToThankYou();
        }
        return origReadyToClose.apply(this, arguments);
      };
    }

    return true;
  }

  function startHookLoop() {
    if (hookAppApi()) return;
    var attempts = 0;
    var timer = setInterval(function () {
      attempts += 1;
      if (hookAppApi() || attempts > 200) {
        clearInterval(timer);
      }
    }, 50);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startHookLoop);
  } else {
    startHookLoop();
  }
})();
