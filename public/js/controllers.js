/**
 * @fileoverview Geodashing Global Template Controllers.
 *
 * Listens for the Vanilla SPA's `routeLoaded` custom event and dynamically attaches
 * listeners and API fetches exclusively to the freshly injected DOM nodes.
 */

let activeIntervals = [];
let activeRouteCleanups = [];

const REACTION_TYPES = [
  { type: 'like', emoji: '👍', label: 'Like' },
  { type: 'photo', emoji: '📸', label: 'Great Photo' },
  { type: 'story', emoji: '📖', label: 'Great Story' },
  { type: 'trek', emoji: '🥾', label: 'Tough Trek' },
  { type: 'funny', emoji: '😂', label: 'Funny' },
];

const REACTION_META_MAP = Object.fromEntries(
  REACTION_TYPES.map((item) => [item.type, item]),
);

/**
 * Validates that a post-login redirect target is a safe internal SPA hash route.
 * @param {string|null} target Candidate redirect hash from URL parameters.
 * @returns {boolean} True if target matches an allowlisted internal hash route.
 */
function isSafeInternalRedirect(target) {
  return (
    typeof target === 'string' &&
    /^#(home|dashpoint|report|edit|profile|leaderboard|search|about|how-to|contact)(\?[A-Za-z0-9_=&.%+-]*)?$/.test(
      target,
    )
  );
}

/**
 * Normalizes a server reactions payload into canonical REACTION_TYPES order.
 * @param {Array<Object>} rawReactions Raw reaction groups from API.
 * @returns {Array<{type: string, count: number, users: Array<string>}>} Normalized groups.
 */
function normalizeReactionList(rawReactions) {
  if (!Array.isArray(rawReactions)) return [];
  const byType = new Map();
  rawReactions.forEach((entry) => {
    if (!entry || !REACTION_META_MAP[entry.type]) return;
    const users = Array.isArray(entry.users)
      ? entry.users.map((u) => String(u))
      : [];
    const count = Number(entry.count || users.length);
    if (count > 0) {
      byType.set(entry.type, { type: entry.type, count, users });
    }
  });

  const ordered = [];
  REACTION_TYPES.forEach((meta) => {
    if (byType.has(meta.type)) {
      ordered.push(byType.get(meta.type));
    }
  });
  return ordered;
}

/**
 * Checks whether a given user currently has a reaction of reactionType.
 * @param {Array<Object>} reactions Current normalized reactions.
 * @param {string} reactionType Target reaction key.
 * @param {string} username Viewer username.
 * @returns {boolean} True if username is in the reaction's users list.
 */
function hasUserReacted(reactions, reactionType, username) {
  if (!username) return false;
  const targetLower = username.toLowerCase();
  const group = reactions.find((r) => r.type === reactionType);
  return Boolean(
    group && group.users.some((u) => u.toLowerCase() === targetLower),
  );
}

/**
 * Applies or reverts an optimistic reaction change in canonical order.
 * @param {Array<Object>} reactions Current normalized reactions.
 * @param {string} reactionType Reaction type key.
 * @param {string} username Viewer username.
 * @param {boolean} shouldAdd True to add viewer, false to remove viewer.
 * @returns {Array<Object>} Next normalized reactions array.
 */
function applyOptimisticReaction(reactions, reactionType, username, shouldAdd) {
  const byType = new Map(
    reactions.map((r) => [
      r.type,
      { type: r.type, count: r.count, users: [...r.users] },
    ]),
  );
  const existing = byType.get(reactionType) || {
    type: reactionType,
    count: 0,
    users: [],
  };
  const targetLower = username.toLowerCase();

  if (shouldAdd) {
    if (!existing.users.some((u) => u.toLowerCase() === targetLower)) {
      existing.users.push(username);
      existing.count = existing.users.length;
    }
    byType.set(reactionType, existing);
  } else {
    existing.users = existing.users.filter(
      (u) => u.toLowerCase() !== targetLower,
    );
    existing.count = existing.users.length;
    if (existing.count > 0) {
      byType.set(reactionType, existing);
    } else {
      byType.delete(reactionType);
    }
  }

  return normalizeReactionList(Array.from(byType.values()));
}

/**
 * Mounts the positive reactions bar and popovers onto a visit card element.
 * @param {HTMLElement} visitDiv Parent .visit-card DOM node.
 * @param {Object} visit Visit payload from dashpoint API.
 * @param {string} dpId Current dashpoint ID.
 * @param {Object} viewerState Resolved session viewer state.
 * @param {Set<string>} inFlightKeys Active `${visitId}:${type}` mutation keys.
 * @param {Map<number, number>} inFlightCountByVisit Active mutation counts per visit.
 */
function mountVisitReactionsBar(
  visitDiv,
  visit,
  dpId,
  viewerState,
  inFlightKeys,
  inFlightCountByVisit,
) {
  const allowReactions = visit.allow_reactions !== false;
  const visitId = Number(visit.visit_id);
  if (!allowReactions || !visitId) return;

  const authorName = String(visit.username || '');
  const isOwnVisit =
    viewerState.isLoggedIn &&
    viewerState.viewerUsername.toLowerCase() === authorName.toLowerCase();
  const canReact = viewerState.isVerified && !isOwnVisit;
  let currentReactions = normalizeReactionList(visit.reactions);

  if (isOwnVisit && currentReactions.length === 0) return;

  const bar = document.createElement('div');
  bar.className = 'visit-reactions-bar';
  bar.dataset.visitId = String(visitId);

  const pillsList = document.createElement('div');
  pillsList.className = 'reaction-pills-list';
  bar.appendChild(pillsList);

  const pickerId = `reaction-picker-${visitId}`;
  const whoId = `reaction-who-${visitId}`;
  let pickerEl = null;

  if (canReact) {
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'reaction-add-btn';
    addBtn.setAttribute('popovertarget', pickerId);
    addBtn.setAttribute('aria-label', `Add reaction to ${authorName}'s log`);
    addBtn.textContent = '+ ☺';
    bar.appendChild(addBtn);

    pickerEl = document.createElement('div');
    pickerEl.id = pickerId;
    pickerEl.setAttribute('popover', 'auto');
    pickerEl.className = 'reaction-popover reaction-picker-popover';

    REACTION_TYPES.forEach((meta) => {
      const itemBtn = document.createElement('button');
      itemBtn.type = 'button';
      itemBtn.className = 'reaction-picker-item';
      itemBtn.dataset.reactionType = meta.type;
      itemBtn.title = meta.label;
      itemBtn.setAttribute('aria-label', meta.label);
      itemBtn.setAttribute('aria-pressed', 'false');

      const emojiSpan = document.createElement('span');
      emojiSpan.className = 'reaction-picker-emoji';
      emojiSpan.setAttribute('aria-hidden', 'true');
      emojiSpan.textContent = meta.emoji;

      const labelSpan = document.createElement('span');
      labelSpan.className = 'reaction-picker-label';
      labelSpan.textContent = meta.label;

      itemBtn.appendChild(emojiSpan);
      itemBtn.appendChild(labelSpan);
      itemBtn.addEventListener('click', () => {
        toggleReaction(meta.type);
        if (pickerEl && typeof pickerEl.hidePopover === 'function') {
          try {
            pickerEl.hidePopover();
          } catch (_e) {
            // Ignore if popover already dismissed.
          }
        }
      });
      pickerEl.appendChild(itemBtn);
    });
    bar.appendChild(pickerEl);
  }

  const whoBtn = document.createElement('button');
  whoBtn.type = 'button';
  whoBtn.className = 'reaction-who-btn d-none';
  whoBtn.setAttribute('popovertarget', whoId);
  whoBtn.setAttribute('aria-label', `See who reacted to ${authorName}'s log`);
  whoBtn.textContent = '👥';
  bar.appendChild(whoBtn);

  const whoPopover = document.createElement('div');
  whoPopover.id = whoId;
  whoPopover.setAttribute('popover', 'auto');
  whoPopover.className = 'reaction-popover reaction-who-popover';
  bar.appendChild(whoPopover);

  if (!viewerState.isLoggedIn) {
    const loginLink = document.createElement('a');
    loginLink.href = `#login?redirect=${encodeURIComponent('#dashpoint?id=' + dpId)}`;
    loginLink.className = 'reaction-login-link';
    loginLink.textContent = 'Log in to react';
    bar.appendChild(loginLink);
  } else if (!viewerState.isVerified && !isOwnVisit) {
    const verifyLink = document.createElement('a');
    verifyLink.href = '#login';
    verifyLink.className = 'reaction-login-link';
    verifyLink.textContent = 'Verify email to react';
    bar.appendChild(verifyLink);
  }

  const feedbackEl = document.createElement('div');
  feedbackEl.className = 'reaction-feedback';
  feedbackEl.setAttribute('aria-live', 'polite');
  bar.appendChild(feedbackEl);

  let feedbackTimer = null;
  const showFeedback = (message) => {
    feedbackEl.textContent = message;
    if (feedbackTimer) clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => {
      feedbackEl.textContent = '';
    }, 4000);
  };

  const renderPillsAndPopovers = () => {
    pillsList.innerHTML = '';

    currentReactions.forEach((reaction) => {
      const meta = REACTION_META_MAP[reaction.type];
      if (!meta || reaction.count <= 0) return;

      const wrap = document.createElement('span');
      wrap.className = 'reaction-pill-wrap';

      const tipId = `reaction-tip-${visitId}-${reaction.type}`;
      const isMine =
        canReact &&
        hasUserReacted(
          currentReactions,
          reaction.type,
          viewerState.viewerUsername,
        );

      const pill = document.createElement('button');
      pill.type = 'button';
      pill.setAttribute('aria-describedby', tipId);
      pill.textContent = `${meta.emoji} ${reaction.count}`;

      const countNoun = reaction.count === 1 ? 'reaction' : 'reactions';
      if (canReact) {
        pill.className = `reaction-pill${isMine ? ' is-reacted' : ''}`;
        pill.setAttribute('aria-pressed', isMine ? 'true' : 'false');
        pill.setAttribute(
          'aria-label',
          `${meta.label}, ${reaction.count} ${countNoun}. ${isMine ? 'Remove your reaction' : 'Add your reaction'}`,
        );
        pill.addEventListener('click', () => toggleReaction(reaction.type));
      } else {
        pill.className = 'reaction-pill is-readonly';
        pill.setAttribute('popovertarget', whoId);
        pill.setAttribute(
          'aria-label',
          `${meta.label}, ${reaction.count} ${countNoun} by ${reaction.users.join(', ')}`,
        );
      }

      const tooltip = document.createElement('span');
      tooltip.id = tipId;
      tooltip.className = 'reaction-tooltip';
      tooltip.setAttribute('role', 'tooltip');
      tooltip.textContent = `${meta.label}: ${reaction.users.join(', ')}`;

      wrap.appendChild(pill);
      wrap.appendChild(tooltip);
      pillsList.appendChild(wrap);
    });

    if (pickerEl) {
      const pickerButtons = pickerEl.querySelectorAll('.reaction-picker-item');
      pickerButtons.forEach((btn) => {
        const type = btn.dataset.reactionType || '';
        const active = hasUserReacted(
          currentReactions,
          type,
          viewerState.viewerUsername,
        );
        btn.classList.toggle('is-reacted', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }

    whoBtn.classList.toggle('d-none', currentReactions.length === 0);
    if (currentReactions.length === 0) {
      whoPopover.innerHTML = '';
      if (typeof whoPopover.hidePopover === 'function') {
        try {
          whoPopover.hidePopover();
        } catch (_e) {
          // Ignore if already closed.
        }
      }
    } else {
      let whoHtml = '<div class="reaction-who-title">REACTIONS</div>';
      currentReactions.forEach((reaction) => {
        const meta = REACTION_META_MAP[reaction.type];
        if (!meta) return;
        const safeUsers = reaction.users
          .map((u) => window.escapeHTML(u))
          .join(', ');
        whoHtml += `<div class="reaction-who-row"><span class="reaction-who-label">${meta.emoji} ${window.escapeHTML(meta.label)}:</span> <span class="reaction-who-users">${safeUsers}</span></div>`;
      });
      whoPopover.innerHTML = whoHtml;
    }
  };

  /**
   * Optimistically toggles a reaction and reconciles with the backend API.
   * @param {string} reactionType Reaction type key.
   */
  async function toggleReaction(reactionType) {
    if (!canReact) return;
    const key = `${visitId}:${reactionType}`;
    if (inFlightKeys.has(key)) return;

    inFlightKeys.add(key);
    inFlightCountByVisit.set(
      visitId,
      (inFlightCountByVisit.get(visitId) || 0) + 1,
    );

    const wasReacted = hasUserReacted(
      currentReactions,
      reactionType,
      viewerState.viewerUsername,
    );
    currentReactions = applyOptimisticReaction(
      currentReactions,
      reactionType,
      viewerState.viewerUsername,
      !wasReacted,
    );
    renderPillsAndPopovers();

    let res;
    try {
      res = wasReacted
        ? await API.removeReaction(visitId, reactionType)
        : await API.addReaction(visitId, reactionType);
    } catch (_err) {
      res = { status: 'error', message: 'Network communication error.' };
    }

    inFlightKeys.delete(key);
    const remaining = Math.max(0, (inFlightCountByVisit.get(visitId) || 1) - 1);
    inFlightCountByVisit.set(visitId, remaining);

    if (res && res.status === 'success') {
      if (remaining === 0 && Array.isArray(res.reactions)) {
        currentReactions = normalizeReactionList(res.reactions);
        renderPillsAndPopovers();
      }
    } else {
      currentReactions = applyOptimisticReaction(
        currentReactions,
        reactionType,
        viewerState.viewerUsername,
        wasReacted,
      );
      renderPillsAndPopovers();
      showFeedback(
        (res && res.message) || 'Could not update reaction. Please try again.',
      );
    }
  }

  renderPillsAndPopovers();
  visitDiv.appendChild(bar);
}

/**
 * Opens a modal to preview the image and edit its caption (up to 200 characters).
 * @param {string} imgSrc Source URL or Data/Object URL of the image.
 * @param {string} initialCaption Existing caption text to prefill.
 * @param {function(string): void} onSave Callback invoked with the saved caption string.
 */
function openCaptionModal(imgSrc, initialCaption, onSave) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.id = 'caption-modal-overlay';

  const content = document.createElement('div');
  content.className = 'modal-content caption-modal-content';

  const closeBtn = document.createElement('span');
  closeBtn.className = 'modal-close';
  closeBtn.innerHTML = '&times;';
  const closeModal = () => {
    overlay.remove();
  };
  closeBtn.addEventListener('click', closeModal);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeModal();
  });

  content.innerHTML = `
        <h3 class="caption-modal-title">
            Photo Caption
        </h3>
        <div class="caption-modal-img-wrap">
            <img src="${imgSrc}" class="caption-modal-img">
        </div>
        <div class="form-group caption-modal-group">
            <label for="modal-caption-text" class="caption-modal-label">
                Caption (Max 200 chars)
            </label>
            <textarea id="modal-caption-text" class="data-input caption-textarea" maxlength="200" placeholder="Describe what you saw here..."></textarea>
            <div id="modal-char-counter" class="caption-modal-counter">200 chars remaining</div>
        </div>
        <button type="button" class="btn btn-primary caption-modal-save-btn" id="btn-save-caption">Save Caption</button>
    `;

  content.insertBefore(closeBtn, content.firstChild);
  overlay.appendChild(content);
  document.body.appendChild(overlay);

  const textarea = document.getElementById('modal-caption-text');
  if (textarea) {
    textarea.value = initialCaption || '';
    textarea.focus();

    const updateCounter = () => {
      const len = textarea.value.length;
      const remaining = 200 - len;
      const counter = document.getElementById('modal-char-counter');
      if (counter) {
        counter.innerText = `${remaining} chars remaining`;
        counter.classList.toggle('warning', remaining <= 10);
      }
    };
    textarea.addEventListener('input', updateCounter);
    updateCounter();
  }

  const saveBtn = document.getElementById('btn-save-caption');
  if (saveBtn) {
    saveBtn.addEventListener('click', () => {
      const captionValue = textarea ? textarea.value.trim() : '';
      onSave(captionValue);
      closeModal();
    });
  }
}

document.addEventListener('routeLoaded', (e) => {
  const route = e.detail.route;

  // Clear any registered view intervals on route transitions
  activeIntervals.forEach(clearInterval);
  activeIntervals = [];

  // Execute and clear any route-specific cleanup callbacks from previous views
  activeRouteCleanups.forEach((cleanup) => {
    try {
      cleanup();
    } catch (cleanupErr) {
      console.warn('Error during route cleanup execution.', cleanupErr);
    }
  });
  activeRouteCleanups = [];

  // Clear any marker or profile referrer tracking if navigating away from dashpoint views
  if (!route.startsWith('#dashpoint')) {
    window._openedFromMapMarkerId = null;
    window._dashpointReferrerProfile = null;
    window._dashpointReferrerGameId = null;
  }

  // ==========================================================
  // Controller: HOME DASHBOARD (#home)
  // ==========================================================
  if (route === '#home' || route === '') {
    // The dashboard is transparent, allowing full-screen map layouts.
    // Global game switcher popover and context state are initialized in app.js.
  }

  // ==========================================================
  // Controller: DASHPOINT LEDGER (#dashpoint)
  // ==========================================================
  if (route.startsWith('#dashpoint')) {
    let dpId = null;
    if (route.includes('?')) {
      const hashParams = new URLSearchParams(route.split('?')[1]);
      dpId = hashParams.get('id');
    }

    if (!dpId) {
      document.getElementById('dp-visits-container').innerHTML =
        "<span class='text-error'>[ ERROR: No dashpoint ID provided ]</span>";
      return;
    }

    const dpIdLabel = document.getElementById('dp-id-label');
    const dpCoordLabel = document.getElementById('dp-coord-label');
    const visitsContainer = document.getElementById('dp-visits-container');
    const btnLog = document.getElementById('btn-goto-report');

    const isDashpointRouteActive = () => {
      const activeRoute = window.currentResolvedRoute || window.location.hash;
      if (!activeRoute.startsWith('#dashpoint') || !activeRoute.includes('?')) {
        return false;
      }
      const params = new URLSearchParams(activeRoute.split('?')[1]);
      return params.get('id') === dpId;
    };

    // The Button Controller logic is executed exclusively post-fetch to allow spatial ownership diffing

    // Poll the backend.
    fetch(`api/dashpoint.php?id=${encodeURIComponent(dpId)}`)
      .then((res) => res.json())
      .then((json) => {
        // Discard stale response if route changed while fetch was in-flight
        if (!isDashpointRouteActive()) {
          return;
        }

        if (json.status === 'success') {
          const dp = json.data;

          if (typeof window.updatePageMetadata === 'function') {
            const visits = Array.isArray(dp.visits) ? dp.visits : [];
            const visitLabel = visits.length === 1 ? 'Visit' : 'Visits';
            const coordSummary = `Dashpoint ${dp.id} at ${dp.lat.toFixed(5)}, ${dp.lon.toFixed(5)} (${visits.length} ${visitLabel.toLowerCase()}).`;
            let noteExcerpt = '';
            if (visits.length > 0 && visits[0].notes) {
              const cleaned = String(visits[0].notes)
                .replace(/\s+/g, ' ')
                .trim();
              if (cleaned) {
                noteExcerpt =
                  cleaned.length > 100
                    ? ` ${cleaned.slice(0, 97)}...`
                    : ` ${cleaned}`;
              }
            }
            window.updatePageMetadata(
              `${dp.id} Dashpoint (${visits.length} ${visitLabel}) | Geodashing V2`,
              `${coordSummary}${noteExcerpt}`.slice(0, 160),
            );
          }

          // Switch global context if necessary to ensure map rendering aligns with the dashpoint's game
          if (
            window.currentGameContext &&
            dp.game_id &&
            window.currentGameContext.id !== parseInt(dp.game_id, 10)
          ) {
            if (typeof window.setGameContext === 'function') {
              window.setGameContext(parseInt(dp.game_id, 10), {
                triggerRouteUpdate: false,
              });
            }
          }

          if (dpIdLabel) dpIdLabel.innerText = `${dp.id}`;
          if (dpCoordLabel) {
            dpCoordLabel.innerText = `[ LAT: ${dp.lat.toFixed(5)} | LON: ${dp.lon.toFixed(5)} ]`;
          }

          const fromMapMarker = window._openedFromMapMarkerId === dp.id;
          window._openedFromMapMarkerId = null;
          if (fromMapMarker) {
            window._dashpointReferrerProfile = null;
            window._dashpointReferrerGameId = null;
          }

          const btnBackProfile = document.getElementById('dp-back-profile-btn');
          if (btnBackProfile) {
            if (window._dashpointReferrerProfile) {
              const profUser = window._dashpointReferrerProfile;
              const refGameId = window._dashpointReferrerGameId;
              btnBackProfile.textContent = `← Back to ${profUser}'s Profile`;
              btnBackProfile.href = `#profile?username=${encodeURIComponent(profUser)}`;
              btnBackProfile.classList.remove('d-none');

              btnBackProfile.addEventListener(
                'click',
                (e) => {
                  e.preventDefault();
                  if (
                    refGameId &&
                    typeof window.setGameContext === 'function'
                  ) {
                    window.setGameContext(refGameId, {
                      triggerRouteUpdate: false,
                    });
                  }
                  window._dashpointReferrerProfile = null;
                  window._dashpointReferrerGameId = null;
                  window.location.hash = `#profile?username=${encodeURIComponent(profUser)}`;
                },
                { once: true },
              );
            } else {
              btnBackProfile.classList.add('d-none');
            }
          }

          // If opening from external deep link, email, or profile, center and reset zoom to 10.
          // If opening from an in-map marker click, preserve zoom level (map.panTo was triggered on click in map.js).
          if (
            typeof map !== 'undefined' &&
            map &&
            typeof google !== 'undefined' &&
            google.maps
          ) {
            if (!fromMapMarker) {
              map.setCenter({
                lat: parseFloat(dp.lat),
                lng: parseFloat(dp.lon),
              });
              map.setZoom(10);
            }
          } else if (!fromMapMarker) {
            // Map is still initializing on deep link: queue focus for initMap
            window.__pendingMapFocus = { lat: dp.lat, lng: dp.lon, zoom: 10 };
          }

          // Share one session check across all #dashpoint sections to avoid redundant API calls.
          const sessionPromise = API.checkSession(dp.game_id);

          // Evaluate Ownership & Authentication dynamically wrapping the Primary Button State
          if (btnLog) {
            if (
              !dp.is_game_active ||
              (window.currentGameContext &&
                !window.currentGameContext.is_active)
            ) {
              // Hide actions representing the read-only state.
              btnLog.classList.add('d-none');
            } else {
              sessionPromise.then((res) => {
                if (!isDashpointRouteActive()) return;
                if (res.status === 'success') {
                  // 1. Scan the Ledger for an exact Username match proving log ownership
                  const userOwnedVisit = dp.visits.find(
                    (v) => v.username === res.username,
                  );
                  if (userOwnedVisit) {
                    btnLog.innerText = 'EDIT LOG';
                    btnLog.classList.add('btn-edit-log');
                    btnLog.addEventListener('click', () => {
                      window.location.hash = `#edit?id=${dp.id}`;
                    });
                  } else {
                    btnLog.innerText = 'LOG VISIT';
                    btnLog.addEventListener('click', () => {
                      window.location.hash = `#report?id=${dp.id}`;
                    });
                  }
                } else {
                  // 2. Unauthenticated Identity - Enforce Login Array Flow
                  btnLog.innerText = 'LOGIN TO LOG VISIT';
                  btnLog.classList.add('btn-login-prompt');
                  btnLog.addEventListener('click', () => {
                    window.location.hash = `#login?redirect=${encodeURIComponent('#dashpoint?id=' + dp.id)}`;
                  });
                }
              });
            }
          }

          // Evaluate Preview Reroll Actions
          const rerollContainer = document.getElementById(
            'dp-reroll-container',
          );
          const btnReroll = document.getElementById('btn-reroll-dp');
          const rerollQuota = document.getElementById('dp-reroll-quota');
          const rerollNotice = document.getElementById('dp-reroll-notice');
          const rerollForm = document.getElementById('dp-reroll-form');
          const btnConfirm = document.getElementById('btn-confirm-reroll');
          const btnCancel = document.getElementById('btn-cancel-reroll');
          const reasonInput = document.getElementById('reroll-reason-input');

          if (rerollContainer) {
            sessionPromise.then((res) => {
              if (!isDashpointRouteActive()) return;
              if (
                res.status === 'success' &&
                res.reroll_enabled &&
                dp.is_game_preview
              ) {
                rerollContainer.classList.remove('d-none');

                if (dp.is_rerolled) {
                  if (btnReroll) btnReroll.classList.add('d-none');
                  if (rerollQuota) rerollQuota.classList.add('d-none');
                  if (rerollNotice) rerollNotice.classList.remove('d-none');
                  if (rerollForm) rerollForm.classList.add('d-none');
                } else {
                  if (rerollNotice) rerollNotice.classList.add('d-none');
                  if (rerollForm) rerollForm.classList.add('d-none');

                  const max = res.reroll_max_per_player || 3;
                  const used = res.rerolls_used || 0;
                  const remaining = Math.max(0, max - used);

                  if (remaining > 0) {
                    if (btnReroll) {
                      btnReroll.classList.remove('d-none');
                      btnReroll.disabled = false;
                    }
                    if (rerollQuota) {
                      rerollQuota.classList.remove('d-none');
                      rerollQuota.innerText = `Preview Reroll Available (${remaining} of ${max} left)`;
                    }

                    if (btnReroll && rerollForm) {
                      btnReroll.addEventListener('click', () => {
                        btnReroll.classList.add('d-none');
                        rerollForm.classList.remove('d-none');
                        if (reasonInput) {
                          reasonInput.value = '';
                          reasonInput.focus();
                        }
                      });
                    }

                    if (btnCancel && btnReroll && rerollForm) {
                      btnCancel.addEventListener('click', () => {
                        rerollForm.classList.add('d-none');
                        btnReroll.classList.remove('d-none');
                      });
                    }

                    if (btnConfirm && btnReroll && rerollForm && reasonInput) {
                      btnConfirm.addEventListener('click', () => {
                        const reason = reasonInput.value.trim();
                        if (reason === '') {
                          alert('A reason is required to reroll.');
                          return;
                        }
                        if (reason.length >= 100) {
                          alert(
                            'Reroll reason must be less than 100 characters.',
                          );
                          return;
                        }

                        const maxRad = res.reroll_max_radius_km || 10;
                        const confirmMsg = `Are you sure you want to reroll ${dp.id}?\n\nIt will be relocated within ${maxRad} km on dry land, and a notification email will be sent to the community with your reason: "${reason}"`;
                        if (window.confirm(confirmMsg)) {
                          btnConfirm.disabled = true;
                          btnConfirm.innerText = 'REROLLING...';
                          btnCancel.disabled = true;

                          const formData = new FormData();
                          formData.append('dashpoint_id', dp.id);
                          formData.append('reason', reason);

                          API.rerollDashpoint(formData)
                            .then((rerollRes) => {
                              btnConfirm.disabled = false;
                              btnConfirm.innerText = 'CONFIRM';
                              btnCancel.disabled = false;
                              if (rerollRes.status === 'success') {
                                alert(
                                  `Dashpoint ${dp.id} successfully rerolled!\nNew coordinates: LAT ${rerollRes.new_lat.toFixed(5)} | LON ${rerollRes.new_lon.toFixed(5)}`,
                                );
                                window.location.reload();
                              } else {
                                alert(
                                  rerollRes.message ||
                                    'Failed to reroll dashpoint.',
                                );
                              }
                            })
                            .catch((err) => {
                              btnConfirm.disabled = false;
                              btnConfirm.innerText = 'CONFIRM';
                              btnCancel.disabled = false;
                              alert(
                                'Error rerolling dashpoint: ' + err.message,
                              );
                            });
                        }
                      });
                    }
                  } else {
                    if (btnReroll) {
                      btnReroll.classList.remove('d-none');
                      btnReroll.disabled = true;
                    }
                    if (rerollQuota) {
                      rerollQuota.classList.remove('d-none');
                      rerollQuota.innerText = `No Rerolls Remaining (Max ${max} per player used)`;
                    }
                  }
                }
              } else {
                rerollContainer.classList.add('d-none');
              }
            });
          }

          // Evaluate Private Tag Actions
          const tagContainer = document.getElementById('dp-tag-container');
          const tagReadonlyBadge = document.getElementById(
            'dp-tag-readonly-badge',
          );
          const tagToast = document.getElementById('dp-tag-toast');
          const btnClearTag = document.getElementById('btn-clear-tag');
          const swatches = tagContainer
            ? tagContainer.querySelectorAll('.dash-tag-swatch')
            : [];

          if (tagContainer) {
            sessionPromise.then((res) => {
              if (!isDashpointRouteActive()) return;
              if (res.status === 'success') {
                tagContainer.classList.remove('d-none');

                const isPastGame = !dp.is_game_active && !dp.is_game_preview;

                if (isPastGame) {
                  if (tagReadonlyBadge) {
                    tagReadonlyBadge.classList.remove('d-none');
                  }
                  swatches.forEach((s) => {
                    s.disabled = true;
                  });
                  if (btnClearTag) btnClearTag.disabled = true;
                } else {
                  if (tagReadonlyBadge) {
                    tagReadonlyBadge.classList.add('d-none');
                  }
                  swatches.forEach((s) => {
                    s.disabled = false;
                  });
                  if (btnClearTag) btnClearTag.disabled = false;
                }

                const updateTagUI = (tag) => {
                  swatches.forEach((s) => {
                    const isMatch =
                      tag &&
                      tag.color &&
                      tag.color.toLowerCase() === s.dataset.color.toLowerCase();
                    if (isMatch) {
                      s.classList.add('selected');
                      s.setAttribute('aria-pressed', 'true');
                    } else {
                      s.classList.remove('selected');
                      s.setAttribute('aria-pressed', 'false');
                    }
                  });
                };

                let toastTimeout = null;
                const showToast = (text, isError = false) => {
                  if (!tagToast) return;
                  tagToast.textContent = text;
                  tagToast.classList.toggle('error', isError);
                  tagToast.classList.add('visible');
                  if (toastTimeout) clearTimeout(toastTimeout);
                  toastTimeout = setTimeout(() => {
                    tagToast.classList.remove('visible');
                  }, 1500);
                };

                window.currentUserTags = window.currentUserTags || {};

                const renderCurrentTagState = () => {
                  const currentTag = window.currentUserTags[dp.id] || null;
                  updateTagUI(currentTag);
                };

                renderCurrentTagState();

                const onTagsChanged = (evt) => {
                  if (!document.getElementById('dp-tag-container')) {
                    document.removeEventListener(
                      'userTagsChanged',
                      onTagsChanged,
                    );
                    return;
                  }
                  if (
                    !evt.detail ||
                    !evt.detail.dashpointId ||
                    evt.detail.dashpointId === dp.id
                  ) {
                    renderCurrentTagState();
                  }
                };
                document.addEventListener('userTagsChanged', onTagsChanged);

                if (typeof API.loadUserTags === 'function') {
                  API.loadUserTags(dp.game_id)
                    .then(() => {
                      renderCurrentTagState();
                    })
                    .catch((err) => {
                      console.error(
                        'Failed to load user tags for dashpoint:',
                        err,
                      );
                    });
                }

                if (!isPastGame) {
                  const clearCurrentTag = async () => {
                    const prevTag = window.currentUserTags[dp.id]
                      ? Object.assign({}, window.currentUserTags[dp.id])
                      : null;
                    if (!prevTag) return;

                    window.currentUserTags[dp.id] = null;
                    updateTagUI(null);
                    if (typeof window.updateMarkerTag === 'function') {
                      window.updateMarkerTag(dp.id, null);
                    }

                    const deleteRes = await API.deleteUserTag(dp.id);
                    if (deleteRes.status === 'success') {
                      showToast('Cleared');
                    } else {
                      // Rollback on failure
                      window.currentUserTags[dp.id] = prevTag;
                      updateTagUI(prevTag);
                      if (typeof window.updateMarkerTag === 'function') {
                        window.updateMarkerTag(dp.id, prevTag);
                      }
                      showToast(
                        deleteRes.message || 'Action failed. Check connection.',
                        true,
                      );
                    }
                  };

                  if (btnClearTag) {
                    btnClearTag.addEventListener('click', clearCurrentTag);
                  }

                  swatches.forEach((s) => {
                    s.addEventListener('click', async () => {
                      const color = s.dataset.color;
                      const shape = s.dataset.shape;
                      const name = s.dataset.name;

                      const prevTag = window.currentUserTags[dp.id]
                        ? Object.assign({}, window.currentUserTags[dp.id])
                        : null;

                      // Toggle off if already selected
                      if (
                        prevTag &&
                        prevTag.color &&
                        prevTag.color.toLowerCase() === color.toLowerCase()
                      ) {
                        clearCurrentTag();
                        return;
                      }

                      const newTag = {
                        color: color,
                        shape: shape,
                        name: name,
                        lat: Number(dp.lat),
                        lon: Number(dp.lon),
                      };
                      window.currentUserTags[dp.id] = newTag;
                      updateTagUI(newTag);
                      if (typeof window.updateMarkerTag === 'function') {
                        window.updateMarkerTag(dp.id, newTag);
                      }

                      const saveRes = await API.setUserTag(dp.id, color, shape);
                      if (saveRes.status === 'success') {
                        if (
                          saveRes.data &&
                          saveRes.data.lat !== undefined &&
                          saveRes.data.lon !== undefined
                        ) {
                          newTag.lat = Number(saveRes.data.lat);
                          newTag.lon = Number(saveRes.data.lon);
                        }
                        showToast('Saved');
                      } else {
                        // Rollback on failure
                        if (prevTag) {
                          window.currentUserTags[dp.id] = prevTag;
                        } else {
                          window.currentUserTags[dp.id] = null;
                        }
                        updateTagUI(prevTag);
                        if (typeof window.updateMarkerTag === 'function') {
                          window.updateMarkerTag(dp.id, prevTag);
                        }
                        showToast(
                          saveRes.message || 'Save failed. Check connection.',
                          true,
                        );
                      }
                    });
                  });
                }
              } else {
                tagContainer.classList.add('d-none');
              }
            });
          }

          // Render visit logs immediately from the dashpoint API response,
          // then mount reactions once the session state settles.
          if (dp.visits.length === 0) {
            visitsContainer.innerHTML = `<div class="visits-empty">ZERO VISITS. <br><br>Dashpoint is unvisited.</div>`;
          } else {
            visitsContainer.innerHTML = ''; // Purge "LOADING"
            const renderedVisits = [];

            dp.visits.forEach((visit, index) => {
              // Extract standard timestamps cleanly for the CLI UI
              const d = new Date(visit.reported_time);
              const tStr = `${d.getFullYear()}.${(d.getMonth() + 1).toString().padStart(2, '0')}.${d.getDate().toString().padStart(2, '0')} @ ${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;

              // Generate a DOM block to separate the rows.
              const visitDiv = document.createElement('div');
              visitDiv.className = 'visit-card';

              const isAttempt =
                Number(visit.is_attempt) === 1 || visit.is_attempt === true;
              const userColorClass = isAttempt ? 'other' : 'owner';
              const scoreLabel = isAttempt
                ? 'ATTEMPT'
                : `+${visit.score_awarded} PT`;
              const scoreClass = isAttempt ? 'attempt' : 'claim';
              const attemptHeaderClass = isAttempt ? ' is-attempt' : '';

              let html = `
                                <div class="visit-header${attemptHeaderClass}">
                                    <span class="visit-user ${userColorClass}">${index + 1}. ${window.escapeHTML(visit.username)}</span>
                                    <span class="visit-score-badge ${scoreClass}">${scoreLabel}</span>
                                </div>
                                <div class="visit-meta-time">> LOG_TIME: ${tStr}</div>
                            `;

              // Format timestamp when the visit log was edited
              if (visit.edited_at) {
                const ed = new Date(visit.edited_at);
                const edStr = `${ed.getFullYear()}.${(ed.getMonth() + 1).toString().padStart(2, '0')}.${ed.getDate().toString().padStart(2, '0')} @ ${ed.getHours().toString().padStart(2, '0')}:${ed.getMinutes().toString().padStart(2, '0')}`;
                html += `<div class="visit-meta-edited">> EDITED_AT: ${edStr}</div>`;
              }

              // Expose visit details openly by default in a native disclosure
              html += `<details class="visit-details-disclosure" open>`;
              html += `<summary class="btn btn-secondary visit-details-summary">VISIT DETAILS</summary>`;
              html += `<div class="visit-details-body">`;

              if (
                visit.reported_lat !== undefined &&
                visit.reported_lon !== undefined &&
                visit.distance_meters !== undefined
              ) {
                html += `<div class="visit-details-line">> REPORTED LOCATION: ${parseFloat(visit.reported_lat).toFixed(5)}, ${parseFloat(visit.reported_lon).toFixed(5)}</div>`;
                html += `<div class="visit-details-line">> DISTANCE FROM DASHPOINT: ${visit.distance_meters}m</div>`;
              }

              if (visit.notes && visit.notes.trim() !== '') {
                html += `<p class="visit-notes-quote">"${window.escapeHTML(visit.notes)}"</p>`;
              }

              if (visit.photos && visit.photos.length > 0) {
                html += `<div class="visit-photos-grid">`;
                visit.photos.forEach((photo) => {
                  const encodedUrl = encodeURI(photo.url);
                  const thumbUrl = encodeURI(photo.thumb_url);
                  const photoAlt =
                    photo.caption && photo.caption.trim() !== ''
                      ? window.escapeHTML(photo.caption.trim())
                      : window.escapeHTML(
                          `Photo from ${visit.username}'s visit to ${dp.id}`,
                        );
                  let imgHtml = `<img src="${thumbUrl}" alt="${photoAlt}" class="log-photo visit-photo-img" data-dpid="${window.escapeHTML(dp.id)}" data-url="${encodedUrl}" loading="lazy">`;

                  if (
                    photo.lat !== null &&
                    photo.lon !== null &&
                    dp.lat !== undefined
                  ) {
                    // Compute Haversine distance from photo EXIF GPS to dashpoint
                    const distance = window.calculateDistance(
                      photo.lat,
                      photo.lon,
                      dp.lat,
                      dp.lon,
                    );

                    imgHtml += `<div class="visit-photo-exif">[ EXIF GPS: ${photo.lat.toFixed(5)}, ${photo.lon.toFixed(5)} | DISTANCE FROM DASHPOINT: ${distance.toFixed(1)}m ]</div>`;
                  }

                  let captionHtml = '';
                  if (photo.caption && photo.caption.trim() !== '') {
                    captionHtml = `<div class="photo-caption-text">"${window.escapeHTML(photo.caption)}"</div>`;
                  }

                  html += `<div class="visit-photo-card">${imgHtml}${captionHtml}</div>`;
                });
                html += `</div>`;
              }
              html += `</div></details>`;

              visitDiv.innerHTML = html;

              // Bind click listeners to completely avoid attribute breakouts
              const photoImgs = visitDiv.querySelectorAll('img.log-photo');
              photoImgs.forEach((img) => {
                img.addEventListener('click', function () {
                  if (window.trackEvent) {
                    window.trackEvent('view_photo', {
                      dashpoint_id: this.getAttribute('data-dpid'),
                      image_url: this.getAttribute('data-url'),
                    });
                  }
                  window.open(
                    this.getAttribute('data-url'),
                    '_blank',
                    'noopener,noreferrer',
                  );
                });
              });

              visitsContainer.appendChild(visitDiv);
              renderedVisits.push({ visitDiv, visit });
            });

            sessionPromise.then((sessionRes) => {
              if (
                !document.body.contains(visitsContainer) ||
                !isDashpointRouteActive()
              ) {
                return;
              }

              const isLoggedIn = Boolean(
                sessionRes && sessionRes.status === 'success',
              );
              const viewerState = {
                isLoggedIn,
                isVerified: isLoggedIn && Number(sessionRes.is_verified) === 1,
                viewerUsername:
                  isLoggedIn && sessionRes.username
                    ? String(sessionRes.username)
                    : '',
              };
              const inFlightKeys = new Set();
              const inFlightCountByVisit = new Map();

              renderedVisits.forEach(({ visitDiv, visit }) => {
                mountVisitReactionsBar(
                  visitDiv,
                  visit,
                  dp.id,
                  viewerState,
                  inFlightKeys,
                  inFlightCountByVisit,
                );
              });
            });
          }
        } else {
          if (visitsContainer) {
            visitsContainer.innerHTML = `<span class='text-error'>[-] Error: ${json.message}</span>`;
          }
        }
      })
      .catch((err) => {
        console.error(err);
        if (visitsContainer) {
          visitsContainer.innerHTML = `<span class='text-error'>[-] Network error.</span>`;
        }
      });
  }

  // ==========================================================
  // Controller: LOG A VISIT (#report)
  // ==========================================================
  if (route.startsWith('#report')) {
    const btnGeo = document.getElementById('btn-geolocation');
    const latInput = document.getElementById('input-lat');
    const lonInput = document.getElementById('input-lon');

    // Dynamically enable numeric/decimal input modes on non-iOS devices
    // iOS does not allow the minus sign on the decimal keypad, so it falls back to text.
    const isIOS =
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (!isIOS) {
      if (latInput) latInput.setAttribute('inputmode', 'decimal');
      if (lonInput) lonInput.setAttribute('inputmode', 'decimal');
    }

    const btnAddPhotos = document.getElementById('btn-add-photos');
    const inputPhotos = document.getElementById('input-photos');
    const previewGrid = document.getElementById('photo-preview-grid');
    const logArea = document.getElementById('log-textarea');
    const charCounter = document.getElementById('char-counter');
    const inputIsAttempt = document.getElementById('input-is-attempt');
    const inputSuppressEmail = document.getElementById('input-suppress-email');
    const reportForm = document.getElementById('form-report');

    // Extract target dashpoint ID early from route hash or input field
    let targetId = '';
    if (route.includes('?')) {
      const hashParams = new URLSearchParams(route.split('?')[1]);
      targetId = hashParams.get('id') || '';
      if (targetId) {
        const idInput = document.getElementById('dashpoint_id');
        if (idInput) idInput.value = targetId;
      }
    }
    if (!targetId) {
      const idInput = document.getElementById('dashpoint_id');
      if (idInput && idInput.value) {
        targetId = idInput.value;
      }
    }

    let currentPhotoQueue = new DataTransfer();
    let photoCaptions = [];
    let activeReportPreviewUrls = [];
    let isRestoringDraft = false;
    let gpsSyncedAt = null;
    let gpsDisplayState = null;

    // Auto-save debouncing & concurrency serialization state
    let draftSaveTimeout = null;
    let isSavingDraft = false;
    let hasPendingSave = false;

    const revokeReportPreviewUrls = () => {
      activeReportPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
      activeReportPreviewUrls = [];
    };

    const saveCurrentDraft = async () => {
      if (!targetId || !window.DraftStorage || isRestoringDraft) {
        return;
      }

      const latVal = latInput ? latInput.value.trim() : '';
      const lonVal = lonInput ? lonInput.value.trim() : '';
      const notesVal = logArea ? logArea.value : '';
      const isAttemptVal = inputIsAttempt ? inputIsAttempt.checked : false;
      const suppressEmailVal = inputSuppressEmail
        ? inputSuppressEmail.checked
        : false;

      const photosList = [];
      if (currentPhotoQueue && currentPhotoQueue.files) {
        Array.from(currentPhotoQueue.files).forEach((file, idx) => {
          photosList.push({
            blob: file,
            name: file.name,
            type: file.type,
            caption: photoCaptions[idx] || '',
          });
        });
      }

      const hasContent =
        latVal !== '' ||
        lonVal !== '' ||
        notesVal.trim() !== '' ||
        photosList.length > 0 ||
        isAttemptVal ||
        suppressEmailVal;

      if (!hasContent) {
        await window.DraftStorage.deleteDraft(targetId);
        return;
      }

      const draftData = {
        lat: latVal,
        lon: lonVal,
        synced_at: gpsSyncedAt,
        gps_display: gpsDisplayState || (btnGeo ? btnGeo.innerText : null),
        notes: notesVal,
        is_attempt: isAttemptVal,
        suppress_email: suppressEmailVal,
        photos: photosList,
      };

      await window.DraftStorage.saveDraft(targetId, draftData);
      document.dispatchEvent(
        new CustomEvent('draftSaved', { detail: { dashpointId: targetId } }),
      );
    };

    const executeSave = async () => {
      if (isSavingDraft) {
        hasPendingSave = true;
        return;
      }
      isSavingDraft = true;
      try {
        await saveCurrentDraft();
      } finally {
        isSavingDraft = false;
        if (hasPendingSave) {
          hasPendingSave = false;
          executeSave();
        }
      }
    };

    const performSave = () => {
      if (draftSaveTimeout) {
        clearTimeout(draftSaveTimeout);
        draftSaveTimeout = null;
      }
      executeSave();
    };

    const scheduleSave = (delay = 500) => {
      if (draftSaveTimeout) {
        clearTimeout(draftSaveTimeout);
      }
      draftSaveTimeout = setTimeout(() => {
        draftSaveTimeout = null;
        executeSave();
      }, delay);
    };

    const renderDraftRestoreBanner = () => {
      const existingBanner = document.getElementById('draft-restore-banner');
      if (existingBanner) existingBanner.remove();

      if (!reportForm) return;

      const banner = document.createElement('div');
      banner.className = 'alert alert-info draft-restore-banner';
      banner.id = 'draft-restore-banner';

      const span = document.createElement('span');
      span.textContent = 'Draft restored from earlier visit.';

      const discardBtn = document.createElement('button');
      discardBtn.type = 'button';
      discardBtn.className = 'btn btn-secondary btn-sm';
      discardBtn.id = 'btn-discard-draft';
      discardBtn.textContent = 'DISCARD DRAFT';

      discardBtn.addEventListener('click', async () => {
        if (draftSaveTimeout) {
          clearTimeout(draftSaveTimeout);
          draftSaveTimeout = null;
        }
        hasPendingSave = false;

        if (window.DraftStorage && targetId) {
          await window.DraftStorage.deleteDraft(targetId);
        }
        banner.remove();

        reportForm.reset();
        if (targetId) {
          const idField = document.getElementById('dashpoint_id');
          if (idField) idField.value = targetId;
        }
        currentPhotoQueue = new DataTransfer();
        photoCaptions = [];
        if (inputPhotos) {
          inputPhotos.files = currentPhotoQueue.files;
        }
        renderPhotoGrid();

        if (btnGeo) {
          btnGeo.innerText = 'SYNC LIVE GPS';
          btnGeo.classList.remove('gps-synced', 'gps-error');
        }
        gpsSyncedAt = null;
        gpsDisplayState = null;

        if (charCounter) {
          charCounter.innerText = '10,000 chars remaining';
          charCounter.classList.remove('char-counter-warning');
        }
      });

      banner.appendChild(span);
      banner.appendChild(discardBtn);
      reportForm.insertBefore(banner, reportForm.firstChild);
    };

    const restoreDraftIfPresent = async () => {
      if (!targetId || !window.DraftStorage) return;

      try {
        const draft = await window.DraftStorage.getDraft(targetId);
        if (!draft) return;

        isRestoringDraft = true;

        if (draft.lat && latInput) {
          latInput.value = draft.lat;
        }
        if (draft.lon && lonInput) {
          lonInput.value = draft.lon;
        }
        if (draft.synced_at) {
          gpsSyncedAt = draft.synced_at;
        }
        if (draft.gps_display && btnGeo) {
          gpsDisplayState = draft.gps_display;
          btnGeo.innerText = draft.gps_display;
          btnGeo.classList.remove('gps-error');
          btnGeo.classList.add('gps-synced');
        } else if (draft.lat && draft.lon && btnGeo) {
          gpsDisplayState = 'LOCKED (SYNCED)';
          btnGeo.innerText = 'LOCKED (SYNCED)';
          btnGeo.classList.remove('gps-error');
          btnGeo.classList.add('gps-synced');
        }

        if (inputIsAttempt && typeof draft.is_attempt === 'boolean') {
          inputIsAttempt.checked = draft.is_attempt;
        }
        if (inputSuppressEmail && typeof draft.suppress_email === 'boolean') {
          inputSuppressEmail.checked = draft.suppress_email;
        }

        if (logArea && typeof draft.notes === 'string') {
          logArea.value = draft.notes;
          if (charCounter) {
            const len = logArea.value.length;
            const remaining = 10000 - len;
            charCounter.innerText = `${remaining.toLocaleString()} chars remaining`;
            charCounter.classList.toggle(
              'char-counter-warning',
              remaining <= 50,
            );
          }
        }

        if (Array.isArray(draft.photos) && draft.photos.length > 0) {
          const restoredDt = new DataTransfer();
          const restoredCaptions = [];

          draft.photos.forEach((photo) => {
            if (photo && photo.blob) {
              const fileName = photo.name || 'photo.jpg';
              const fileType = photo.type || photo.blob.type || 'image/jpeg';
              const file = new File([photo.blob], fileName, {
                type: fileType,
                lastModified: Date.now(),
              });
              restoredDt.items.add(file);
              restoredCaptions.push(photo.caption || '');
            }
          });

          currentPhotoQueue = restoredDt;
          photoCaptions = restoredCaptions;
          if (inputPhotos) {
            inputPhotos.files = currentPhotoQueue.files;
          }
          renderPhotoGrid();
        }

        renderDraftRestoreBanner();
      } catch (err) {
        console.warn('Failed to restore report draft.', err);
      } finally {
        isRestoringDraft = false;
      }
    };

    const renderPhotoGrid = () => {
      if (!previewGrid) return;
      revokeReportPreviewUrls();
      previewGrid.innerHTML = '';
      Array.from(currentPhotoQueue.files).forEach((file, index) => {
        const wrapper = document.createElement('div');
        wrapper.classList.add('photo-preview-wrapper');
        wrapper.draggable = true;
        wrapper.dataset.index = index;

        const objectUrl = URL.createObjectURL(file);
        activeReportPreviewUrls.push(objectUrl);

        const img = document.createElement('img');
        img.src = objectUrl;
        img.classList.add('photo-preview-item');

        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.classList.add('photo-delete-btn');
        deleteBtn.innerHTML = '&times;';
        deleteBtn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const newDt = new DataTransfer();
          const newCaptions = [];
          Array.from(currentPhotoQueue.files).forEach((f, i) => {
            if (i !== index) {
              newDt.items.add(f);
              newCaptions.push(photoCaptions[i]);
            }
          });
          currentPhotoQueue = newDt;
          photoCaptions = newCaptions;
          if (inputPhotos) inputPhotos.files = currentPhotoQueue.files;
          renderPhotoGrid();
          performSave();
        });

        // Tap to add caption
        wrapper.addEventListener('click', (e) => {
          if (e.target === deleteBtn) return;
          openCaptionModal(objectUrl, photoCaptions[index], (newCaption) => {
            photoCaptions[index] = newCaption;
            renderPhotoGrid();
            performSave();
          });
        });

        const badge = document.createElement('div');
        badge.className = 'photo-caption-badge';
        const hasCaption =
          photoCaptions[index] && photoCaptions[index].trim() !== '';
        if (hasCaption) {
          badge.classList.add('has-caption');
          badge.innerText = '💬 CAPTIONED';
        } else {
          badge.innerText = '➕ ADD CAPTION';
        }
        wrapper.appendChild(badge);

        // Drag and Drop implementation
        wrapper.addEventListener('dragstart', (ev) => {
          ev.dataTransfer.effectAllowed = 'move';
          ev.dataTransfer.setData('text/plain', index);
          setTimeout(() => wrapper.classList.add('photo-dragging'), 0);
        });

        wrapper.addEventListener('dragend', () => {
          wrapper.classList.remove('photo-dragging');
        });

        wrapper.addEventListener('dragover', (ev) => {
          ev.preventDefault();
          ev.dataTransfer.dropEffect = 'move';
          wrapper.classList.add('photo-drag-over');
        });

        wrapper.addEventListener('dragleave', () => {
          wrapper.classList.remove('photo-drag-over');
        });

        wrapper.addEventListener('drop', (ev) => {
          ev.preventDefault();
          wrapper.classList.remove('photo-drag-over');
          const sourceIndex = parseInt(
            ev.dataTransfer.getData('text/plain'),
            10,
          );
          const targetIndex = index;

          if (sourceIndex !== targetIndex && !isNaN(sourceIndex)) {
            const filesArray = Array.from(currentPhotoQueue.files);
            const [movedFile] = filesArray.splice(sourceIndex, 1);
            filesArray.splice(targetIndex, 0, movedFile);

            const [movedCaption] = photoCaptions.splice(sourceIndex, 1);
            photoCaptions.splice(targetIndex, 0, movedCaption);

            const newDt = new DataTransfer();
            filesArray.forEach((f) => newDt.items.add(f));
            currentPhotoQueue = newDt;
            if (inputPhotos) inputPhotos.files = currentPhotoQueue.files;
            renderPhotoGrid();
            performSave();
          }
        });

        wrapper.appendChild(img);
        wrapper.appendChild(deleteBtn);
        previewGrid.appendChild(wrapper);
      });
    };

    if (btnAddPhotos && inputPhotos) {
      btnAddPhotos.addEventListener('click', () => {
        inputPhotos.click();
      });

      inputPhotos.addEventListener('change', (e) => {
        const newFiles = Array.from(e.target.files);
        let exceeded = false;

        newFiles.forEach((file) => {
          if (currentPhotoQueue.files.length < 10) {
            currentPhotoQueue.items.add(file);
            photoCaptions.push('');
          } else {
            exceeded = true;
          }
        });

        if (exceeded) {
          alert('Maximum 10 photos allowed.');
        }

        let totalSize = 0;
        Array.from(currentPhotoQueue.files).forEach((file) => {
          totalSize += file.size;
        });
        const limitBytes = window.postSizeBytes || 25 * 1024 * 1024;
        if (totalSize > limitBytes) {
          alert(
            `Warning: The total size of selected photos (${(totalSize / 1024 / 1024).toFixed(1)}MB) exceeds the ${window.postMaxSize || '25M'} server upload limit. Please select fewer or smaller images.`,
          );
        }

        inputPhotos.files = currentPhotoQueue.files;
        renderPhotoGrid();
        performSave();
      });
    }

    // Add sanitization listeners to coordinates
    const sanitizeCoordinate = function () {
      // Convert typographical dashes/minus signs to standard hyphen
      let val = this.value.replace(/[\u2013\u2014\u2212]/g, '-');
      val = val.replace(/[^0-9.-]/g, '');
      if (this.value !== val) {
        this.value = val;
      }
    };

    const handleCoordinateBlur = function () {
      sanitizeCoordinate.call(this);
      performSave();
    };

    if (latInput) {
      latInput.addEventListener('blur', handleCoordinateBlur);
    }
    if (lonInput) {
      lonInput.addEventListener('blur', handleCoordinateBlur);
    }

    if (inputIsAttempt) {
      inputIsAttempt.addEventListener('change', performSave);
    }
    if (inputSuppressEmail) {
      inputSuppressEmail.addEventListener('change', performSave);
    }

    // HTML5 geolocation binder. Inputs are not globally readonly.
    if (btnGeo) {
      btnGeo.addEventListener('click', (ev) => {
        ev.preventDefault();

        // Re-sync protection: If coordinates are already populated, confirm before overwriting
        if (
          latInput &&
          lonInput &&
          latInput.value.trim() !== '' &&
          lonInput.value.trim() !== ''
        ) {
          const confirmOverwrite = window.confirm(
            'Coordinates are already locked from your earlier sync. Re-syncing will overwrite them with your current physical location. Overwrite?',
          );
          if (!confirmOverwrite) {
            return;
          }
        }

        btnGeo.innerText = 'PULLING GPS...';
        btnGeo.classList.add('btn-loading');

        const geoTarget = window.mockGeolocation || navigator.geolocation;
        if (geoTarget) {
          geoTarget.getCurrentPosition(
            (position) => {
              latInput.value = position.coords.latitude.toFixed(6);
              lonInput.value = position.coords.longitude.toFixed(6);

              btnGeo.classList.remove('btn-loading', 'gps-error');
              btnGeo.innerText = 'SYNCED';
              btnGeo.classList.add('gps-synced');
              gpsSyncedAt = Date.now();
              gpsDisplayState = 'SYNCED';
              performSave();
            },
            (error) => {
              console.error(error);
              btnGeo.classList.remove('btn-loading', 'gps-synced');
              btnGeo.innerText = 'GPS CAPTURE FAILED';
              btnGeo.classList.add('gps-error');
            },
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
          );
        } else {
          btnGeo.classList.remove('btn-loading');
          btnGeo.innerText = 'BROWSER REJECTED GPS';
        }
      });
    }

    // Dynamic log character counter.
    if (logArea && charCounter) {
      logArea.addEventListener('input', () => {
        const len = logArea.value.length;
        const remaining = 10000 - len;

        charCounter.innerText = `${remaining.toLocaleString()} chars remaining`;
        charCounter.classList.toggle('char-counter-warning', remaining <= 50);
        scheduleSave(500);
      });

      logArea.addEventListener('blur', () => {
        performSave();
      });
    }

    // Mobile lifecycle flush hooks & route cleanup
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        performSave();
      }
    };
    const handlePageHide = () => {
      performSave();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);

    activeRouteCleanups.push(() => {
      if (draftSaveTimeout) {
        clearTimeout(draftSaveTimeout);
        draftSaveTimeout = null;
        performSave();
      }
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      revokeReportPreviewUrls();
    });

    // Initialize draft restoration on view entry
    restoreDraftIfPresent();

    // Handle report form submission via API.logVisit
    const reportFormEl = document.getElementById('form-report');
    if (reportFormEl) {
      reportFormEl.addEventListener('submit', async (ev) => {
        ev.preventDefault();

        const submitBtn = document.getElementById('btn-submit-report');
        const feedbackStatus = document.getElementById('report-feedback');

        // 1. Validate local coordinate and log length bounds
        const userLat = parseFloat(latInput.value);
        const userLon = parseFloat(lonInput.value);
        const currentTargetId = document.getElementById('dashpoint_id').value;
        const logLength = logArea ? logArea.value.length : 0;

        if (logLength === 0 || logLength > 10000) {
          feedbackStatus.innerHTML = `<div class="alert alert-error">[-] Oops! Log text must be between 1 and 10,000 characters.</div>`;
          return;
        }

        if (isNaN(userLat) || userLat < -90 || userLat > 90) {
          feedbackStatus.innerHTML = `<div class="alert alert-error">[-] Oops! Latitude must be between -90 and 90 degrees.</div>`;
          return;
        }
        if (isNaN(userLon) || userLon < -180 || userLon > 180) {
          feedbackStatus.innerHTML = `<div class="alert alert-error">[-] Oops! Longitude must be between -180 and 180 degrees.</div>`;
          return;
        }

        submitBtn.disabled = true;
        submitBtn.innerText = 'Checking distance...';

        try {
          // 2. Fetch target coordinates and verify distance before uploading photos
          const targetRes = await fetch(
            `api/dashpoint.php?id=${currentTargetId}`,
          );
          const targetJson = await targetRes.json();

          if (targetJson.status !== 'success') {
            feedbackStatus.innerHTML = `<div class="alert alert-error">[-] Error: Could not find that dashpoint.</div>`;
            submitBtn.disabled = false;
            submitBtn.innerText = 'SUBMIT LOG';
            return;
          }

          const targetLat = targetJson.data.lat;
          const targetLon = targetJson.data.lon;

          const distance = window.calculateDistance(
            userLat,
            userLon,
            targetLat,
            targetLon,
          );

          const isAttempt = document.getElementById('input-is-attempt').checked;

          // Reject log client-side before photo transfers if not an attempt
          if (!isAttempt && distance > 100) {
            feedbackStatus.innerHTML = `<div class="alert alert-error">[-] Too far away. You are <strong>${distance.toFixed(1)}m</strong> from the dashpoint. You must be within 100m.</div>`;
            submitBtn.disabled = false;
            submitBtn.innerText = 'SUBMIT LOG';
            return;
          }

          // Check file size client-side before sending
          let totalSize = 0;
          if (inputPhotos && inputPhotos.files) {
            Array.from(inputPhotos.files).forEach((file) => {
              totalSize += file.size;
            });
          }
          const limitBytes = window.postSizeBytes || 25 * 1024 * 1024;
          if (totalSize > limitBytes) {
            feedbackStatus.innerHTML = `<div class="alert alert-error">[-] Upload rejected: Total photo size (${(totalSize / 1024 / 1024).toFixed(1)}MB) exceeds the ${window.postMaxSize || '25M'} server limit. Please reduce image resolution or attach fewer photos.</div>`;
            submitBtn.disabled = false;
            submitBtn.innerText = 'SUBMIT LOG';
            return;
          }

          submitBtn.innerText = 'Uploading photo...';

          // 3. Submit visit report payload and photo captions via POST
          const formData = new FormData(reportFormEl);
          photoCaptions.forEach((c) => {
            formData.append('captions[]', c);
          });
          const result = await API.logVisit(formData);

          if (result.status === 'success') {
            if (draftSaveTimeout) {
              clearTimeout(draftSaveTimeout);
              draftSaveTimeout = null;
            }
            hasPendingSave = false;

            if (window.DraftStorage && currentTargetId) {
              await window.DraftStorage.deleteDraft(currentTargetId);
            }
            const existingBanner = document.getElementById(
              'draft-restore-banner',
            );
            if (existingBanner) existingBanner.remove();

            if (isAttempt) {
              feedbackStatus.innerHTML = `<div class="alert alert-warning">[+] Attempt logged. We saved your attempt at ${userLat.toFixed(5)}, ${userLon.toFixed(5)} (${result.distance.toFixed(1)}m away). You earned 0 points.</div>`;
            } else {
              feedbackStatus.innerHTML = `<div class="alert alert-success">[+] Success! We logged your visit at ${userLat.toFixed(5)}, ${userLon.toFixed(5)} at a distance of ${result.distance.toFixed(1)}m from the point. You scored ${result.points} points!</div>`;
            }

            // Capture the target before the form reset.
            const targetPersistence =
              document.getElementById('dashpoint_id').value;
            reportFormEl.reset();
            document.getElementById('dashpoint_id').value = targetPersistence;
            currentPhotoQueue = new DataTransfer();
            photoCaptions = [];
            renderPhotoGrid();

            btnGeo.innerText = 'SYNC LIVE GPS';
            btnGeo.classList.remove('gps-synced', 'gps-error');
            gpsSyncedAt = null;
            gpsDisplayState = null;

            // Hide the form to make the success message clearly visible
            reportFormEl.classList.add('d-none');

            // Trigger a map refresh to implicitly update the dashpoint marker's state and colors
            if (
              typeof map !== 'undefined' &&
              map &&
              typeof google !== 'undefined' &&
              google.maps
            ) {
              google.maps.event.trigger(map, 'idle');
            }
          } else {
            feedbackStatus.innerHTML = `<div class="alert alert-error">[-] Upload rejected: ${result.message}</div>`;
          }
        } catch (_err) {
          feedbackStatus.innerHTML = `<div class="alert alert-error">[-] Error: Upload failed.</div>`;
        }

        submitBtn.disabled = false;
        submitBtn.innerText = 'SUBMIT LOG';
      });
    }
  }

  // ==========================================================
  // Controller: AUTHENTICATION MODULE (#login)
  // ==========================================================
  if (route.startsWith('#login')) {
    const loginForm = document.getElementById('form-login');
    const signupForm = document.getElementById('form-signup');
    const loginFeedback = document.getElementById('login-feedback');
    const signupFeedback = document.getElementById('signup-feedback');

    const urlArgs = route || '';
    const user = window.currentUser || null;

    // Bind authentication view tab switches
    const toggleSignup = document.getElementById('toggle-signup');
    const toggleLogin = document.getElementById('toggle-login');
    const toggleForgot = document.getElementById('toggle-forgot');
    const toggleLoginFromForgot = document.getElementById(
      'toggle-login-from-forgot',
    );

    const loginPane = document.getElementById('login-pane');
    const signupPane = document.getElementById('signup-pane');
    const verifyPane = document.getElementById('verify-pane');
    const forgotPane = document.getElementById('forgot-pane');
    const resetPane = document.getElementById('reset-pane');

    // Dynamically parse the exact query parameter mapping if a recovery token or redirect exists
    const resetTokenRaw = urlArgs.split('?')[1] || '';
    const rawUrlParams = new URLSearchParams(resetTokenRaw);
    const resetToken = rawUrlParams.get('reset_token');
    const redirectTarget = rawUrlParams.get('redirect');
    const safeRedirect = isSafeInternalRedirect(redirectTarget)
      ? redirectTarget
      : '#home';

    // Show the password reset pane directly when a reset token is present
    if (resetToken && resetPane) {
      if (loginPane) loginPane.classList.add('d-none');
      if (signupPane) signupPane.classList.add('d-none');
      if (verifyPane) verifyPane.classList.add('d-none');
      if (forgotPane) forgotPane.classList.add('d-none');
      resetPane.classList.remove('d-none');
      // Do not return here so standard form hooks (including the reset form) can bind.
    } else {
      (async () => {
        let resolvedUser = user;
        if (!resolvedUser && window.authReadyPromise) {
          await window.authReadyPromise;
          resolvedUser = window.currentUser || null;
        }
        if (!window.location.hash.startsWith('#login')) return;

        // --- DYNAMIC STATE: Fully Authenticated & Verified ---
        if (resolvedUser && Number(resolvedUser.is_verified) === 1) {
          if (loginPane) loginPane.classList.add('d-none');
          if (signupPane) signupPane.classList.add('d-none');
          if (verifyPane) verifyPane.classList.add('d-none');

          if (urlArgs.includes('verified=true')) {
            // Build account verification confirmation banner
            const verifiedInject = document.createElement('div');
            verifiedInject.className = 'verified-success-box';

            let subscribeSection = '';
            if (urlArgs.includes('subscribe=1')) {
              const profileUrl =
                resolvedUser && resolvedUser.username
                  ? `#profile?username=${encodeURIComponent(resolvedUser.username)}`
                  : '#home';
              subscribeSection = `
                        <div class="verify-subscribe-box">
                            <h4>Mailing List Active</h4>
                            <p>
                                You have been subscribed to the <strong>dashers@geodashing.org</strong> mailing list. Stay active in the community with game announcements, game results, player discussions, and real-time logs.
                            </p>
                            <p class="verify-subscribe-fallback">
                                You can manage or unsubscribe from the mailing list anytime from your <a href="${profileUrl}">Player Profile</a>.
                            </p>
                        </div>
                        `;
            }

            verifiedInject.innerHTML = `
                    <h3>Email confirmed.</h3>
                    <p>Welcome to Geodashing!</p>
                    ${subscribeSection}
                    <a href="#home" class="btn btn-primary ${subscribeSection ? 'btn-primary-reduced' : ''}">Return to the map.</a>
                `;
            document.getElementById('view-login').appendChild(verifiedInject);
          } else {
            window.location.hash = safeRedirect;
          }
          return;
        }

        if (urlArgs.includes('error=invalid_token') && loginFeedback) {
          loginFeedback.innerHTML = `<div class="alert alert-error">[-] Error: Invalid or expired verification link.</div>`;
        }

        // Normalize numeric or string verification flags from JSON.
        if (
          resolvedUser &&
          Number(resolvedUser.is_verified) === 0 &&
          verifyPane
        ) {
          if (loginPane) loginPane.classList.add('d-none');
          if (signupPane) signupPane.classList.add('d-none');
          verifyPane.classList.remove('d-none');

          const resendBtn = document.getElementById('resend-verify-btn');
          const logoutBtn = document.getElementById('verify-logout-btn');
          const verifyFeedback = document.getElementById('verify-feedback');

          if (resendBtn) {
            resendBtn.addEventListener('click', async () => {
              resendBtn.innerText = 'Sending Email...';
              resendBtn.disabled = true;
              const resendRes = await API.resendVerification();
              if (resendRes.status === 'success') {
                verifyFeedback.innerHTML = `<div class="alert alert-success">[+] Success! Email sent successfully. Check your inbox.</div>`;
                resendBtn.innerText = 'Email Sent';
              } else {
                verifyFeedback.innerHTML = `<div class="alert alert-error">[-] ERROR: ${resendRes.message}</div>`;
                resendBtn.innerText = 'Click here to resend validation email';
                resendBtn.disabled = false;
              }
            });
          }
          if (logoutBtn) {
            logoutBtn.addEventListener('click', async () => {
              await API.logout();
              window.location.reload();
            });
          }
        }
      })();
    } // Close the 'resetToken else' conditional.

    // --- STANDARD LOGIN HOOKS ---
    if (
      toggleSignup &&
      toggleLogin &&
      toggleForgot &&
      toggleLoginFromForgot &&
      loginPane &&
      signupPane &&
      forgotPane
    ) {
      toggleSignup.addEventListener('click', (ev) => {
        ev.preventDefault();
        loginPane.classList.add('d-none');
        forgotPane.classList.add('d-none');
        signupPane.classList.remove('d-none');
      });
      toggleLogin.addEventListener('click', (ev) => {
        ev.preventDefault();
        signupPane.classList.add('d-none');
        forgotPane.classList.add('d-none');
        loginPane.classList.remove('d-none');
      });
      toggleForgot.addEventListener('click', (ev) => {
        ev.preventDefault();
        loginPane.classList.add('d-none');
        signupPane.classList.add('d-none');
        forgotPane.classList.remove('d-none');
      });
      toggleLoginFromForgot.addEventListener('click', (ev) => {
        ev.preventDefault();
        forgotPane.classList.add('d-none');
        loginPane.classList.remove('d-none');
      });
    }

    if (loginForm) {
      loginForm.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const btn = document.getElementById('btn-submit-login');
        btn.disabled = true;
        btn.innerText = 'Logging in...';

        const user = document.getElementById('login-username').value;
        const pass = document.getElementById('login-password').value;

        const res = await API.login(user, pass);
        if (res.status === 'success') {
          loginFeedback.innerHTML = `<div class="alert alert-success">[+] Login Successful.</div>`;
          if (typeof window.updateAuthState === 'function') {
            await window.updateAuthState();
          }

          // Route unverified users to the verify pane.
          const isUnverified =
            window.currentUser && Number(window.currentUser.is_verified) === 0;
          if (isUnverified) {
            setTimeout(() => window.location.reload(), 400);
          } else {
            setTimeout(() => {
              window.location.hash = safeRedirect;
            }, 800);
          }
        } else {
          loginFeedback.innerHTML = `<div class="alert alert-error">[-] ERROR: ${res.message}</div>`;
          btn.disabled = false;
          btn.innerText = 'LOGIN';
        }
      });
    }

    if (signupForm) {
      const signupBtn = document.getElementById('btn-submit-signup');
      const pass1 = document.getElementById('signup-password');
      const pass2 = document.getElementById('signup-password-verify');

      // Dynamically validate matching passwords to lock the submission button
      const validatePasswords = () => {
        if (pass1.value.length >= 6 && pass1.value === pass2.value) {
          signupBtn.disabled = false;
          pass2.classList.remove('input-invalid');
          pass2.classList.add('input-valid');
        } else {
          signupBtn.disabled = true;
          if (pass2.value.length > 0) {
            pass2.classList.remove('input-valid');
            pass2.classList.add('input-invalid');
          } else {
            pass2.classList.remove('input-valid', 'input-invalid');
          }
        }
      };

      if (pass1 && pass2) {
        pass1.addEventListener('input', validatePasswords);
        pass2.addEventListener('input', validatePasswords);
      }

      signupForm.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        signupBtn.disabled = true;
        signupBtn.innerText = 'Creating account...';

        const user = document.getElementById('signup-username').value;
        const email = document.getElementById('signup-email').value;
        const pass = pass1.value;
        const subscribe = document.getElementById('signup-subscribe').checked;

        const res = await API.signup(user, email, pass, subscribe);
        if (res.status === 'success') {
          signupFeedback.innerHTML = `<div class="alert alert-success">[+] WELCOME: Account created.</div>`;
          if (typeof window.updateAuthState === 'function') {
            window.updateAuthState();
          }

          // Route to the new verification pane.
          setTimeout(() => window.location.reload(), 400);
        } else {
          signupFeedback.innerHTML = `<div class="alert alert-error">[-] ERROR: ${res.message}</div>`;
          signupBtn.disabled = false;
          signupBtn.innerText = 'CREATE ACCOUNT';
        }
      });
    }

    const formForgot = document.getElementById('form-forgot');
    if (formForgot) {
      formForgot.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const btn = document.getElementById('btn-submit-forgot');
        const feedback = document.getElementById('forgot-feedback');

        btn.disabled = true;
        btn.innerText = 'Sending email';

        const username = document.getElementById('forgot-username').value;
        const res = await API.requestPasswordReset(username);

        if (res.status === 'success') {
          feedback.innerHTML = `<div class="alert alert-success">[+] ${res.message}</div>`;
          btn.innerText = 'Email sent';
        } else {
          feedback.innerHTML = `<div class="alert alert-error">[-] ERROR: ${res.message}</div>`;
          btn.disabled = false;
          btn.innerText = 'Send email';
        }
      });
    }

    const formReset = document.getElementById('form-reset');
    if (formReset) {
      const resetBtn = document.getElementById('btn-submit-reset');
      const feedback = document.getElementById('reset-feedback');
      const pass1 = document.getElementById('reset-password');
      const pass2 = document.getElementById('reset-password-verify');

      const validateResetPasswords = () => {
        if (pass1.value.length >= 6 && pass1.value === pass2.value) {
          resetBtn.disabled = false;
          pass2.classList.remove('input-invalid');
          pass2.classList.add('input-valid');
        } else {
          resetBtn.disabled = true;
          if (pass2.value.length > 0) {
            pass2.classList.remove('input-valid');
            pass2.classList.add('input-invalid');
          } else {
            pass2.classList.remove('input-valid', 'input-invalid');
          }
        }
      };

      if (pass1 && pass2) {
        pass1.addEventListener('input', validateResetPasswords);
        pass2.addEventListener('input', validateResetPasswords);
      }

      formReset.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        resetBtn.disabled = true;
        resetBtn.innerText = 'Resetting password...';

        const newPass = pass1.value;
        const res = await API.executePasswordReset(resetToken, newPass);

        if (res.status === 'success') {
          feedback.innerHTML = `<div class="alert alert-success">[+] SUCCESS: ${res.message}</div>`;
          resetBtn.innerText = 'Password reset';
          setTimeout(() => window.location.assign('#login'), 1500);
        } else {
          feedback.innerHTML = `<div class="alert alert-error">[-] ERROR: ${res.message}</div>`;
          resetBtn.disabled = false;
          resetBtn.innerText = 'Reset password';
        }
      });
    }
  }

  // ==========================================================
  // Controller: USER PROFILE (#profile)
  // ==========================================================
  if (route.startsWith('#profile')) {
    let profileUsername = null;
    if (route.includes('?')) {
      const hashParams = new URLSearchParams(route.split('?')[1]);
      profileUsername = hashParams.get('username');
    }

    const container = document.getElementById('profile-container');
    if (!container) return;

    if (!profileUsername) {
      container.innerHTML = `<div class="alert alert-error">[-] Profile username missing.</div>`;
      return;
    }

    const isProfileRouteActive = () => {
      const activeRoute = window.currentResolvedRoute || window.location.hash;
      if (!activeRoute.startsWith('#profile') || !activeRoute.includes('?')) {
        return false;
      }
      const params = new URLSearchParams(activeRoute.split('?')[1]);
      return params.get('username') === profileUsername;
    };

    API.getProfile(profileUsername)
      .then((json) => {
        if (!document.body.contains(container) || !isProfileRouteActive()) {
          return;
        }
        if (json.status !== 'success') {
          container.innerHTML = `<div class="alert alert-error">[-] Error loading profile data.</div>`;
          return;
        }

        const data = json.data;
        const u = data.user;

        // Calculate total finds client-side from games history array
        let totalFinds = 0;
        if (data.games && data.games.length > 0) {
          totalFinds = data.games.reduce(
            (acc, g) => acc + (g.visits ? g.visits.length : 0),
            0,
          );
        }

        if (typeof window.updatePageMetadata === 'function') {
          window.updatePageMetadata(
            `${u.username} — Player Profile | Geodashing V2`,
            `Geodashing profile for ${u.username}: ${u.lifetime_score} points across ${totalFinds} logged dashpoints.`,
          );
        }

        let html = `
                <div class="dash-block profile-card">
                    <h3 class="profile-username">${window.escapeHTML(u.username)}</h3>
                    <div class="profile-meta">
                        [ JOINED: ${new Date(u.created_at).toLocaleDateString()} ]
                    </div>
                    <div class="profile-stats-grid">
                        <div><strong class="profile-stats-label">TOTAL SCORE:</strong> ${u.lifetime_score} PT</div>
                        <div><strong class="profile-stats-label">LIFETIME CLAIMS:</strong> ${totalFinds}</div>
                    </div>
                </div>
            `;

        if (u.subscribe_group !== undefined) {
          const isSub = Boolean(u.subscribe_group);
          html += `
                    <div class="dash-block profile-subscription-card">
                        <div class="profile-subscription-header">
                            <h4 class="profile-subscription-title">Mailing List</h4>
                            <span id="profile-subscription-badge" class="profile-subscription-badge ${isSub ? 'badge-subscribed' : 'badge-unsubscribed'}">
                                ${isSub ? 'SUBSCRIBED' : 'NOT SUBSCRIBED'}
                            </span>
                        </div>
                        <p class="profile-subscription-desc">
                            Subscribe to <strong>dashers@geodashing.org</strong> to receive game announcements, monthly results, player discussions, and dash logs via email.
                        </p>
                        <div class="profile-subscription-actions">
                            <button id="btn-toggle-subscription" class="btn ${isSub ? 'btn-secondary' : 'btn-primary'}" data-subscribed="${isSub ? '1' : '0'}">
                                ${isSub ? 'Unsubscribe from Mailing List' : 'Subscribe to Mailing List'}
                            </button>
                        </div>
                        <div id="profile-subscription-feedback" class="subscription-feedback"></div>
                    </div>
                `;
        }

        if (u.allow_reactions !== undefined) {
          const reactionsEnabled = Boolean(u.allow_reactions);
          html += `
                    <div class="dash-block profile-reactions-card">
                        <div class="profile-subscription-header">
                            <h4 class="profile-subscription-title">Log Reactions</h4>
                            <span id="profile-reactions-badge" class="profile-subscription-badge ${reactionsEnabled ? 'badge-subscribed' : 'badge-unsubscribed'}">
                                ${reactionsEnabled ? 'ENABLED' : 'DISABLED'}
                            </span>
                        </div>
                        <p class="profile-subscription-desc">
                            Allow verified players to leave positive emoji reactions on your dashpoint logs. Turning this off hides reactions on your logs without deleting previously saved ones.
                        </p>
                        <div class="profile-subscription-actions">
                            <button type="button" id="btn-toggle-reactions" class="btn ${reactionsEnabled ? 'btn-secondary' : 'btn-primary'}" data-enabled="${reactionsEnabled ? '1' : '0'}">
                                ${reactionsEnabled ? 'Disable Reactions on My Logs' : 'Enable Reactions on My Logs'}
                            </button>
                        </div>
                        <div id="profile-reactions-feedback" class="subscription-feedback"></div>
                    </div>
                `;
        }

        if (data.games && data.games.length > 0) {
          html += `<h4 class="profile-section-title">Historical Activity</h4>`;

          const activeGameInList = data.games.find(
            (g) => Number(g.is_active) === 1 || g.is_active === true,
          );
          const defaultExpandedGameId = activeGameInList
            ? activeGameInList.game_id
            : data.games[0].game_id;

          data.games.forEach((game) => {
            const isActive =
              Number(game.is_active) === 1 || game.is_active === true;
            const isExpanded = game.game_id === defaultExpandedGameId;
            const logCount = game.visits ? game.visits.length : 0;
            const activeCardClass = isActive ? ' profile-game-active' : '';

            html += `
                        <div class="dash-block profile-game-card${activeCardClass}">
                            <button type="button" class="profile-game-header profile-game-toggle" 
                                    aria-expanded="${isExpanded ? 'true' : 'false'}" 
                                    aria-controls="profile-game-body-${game.game_id}">
                                <div class="profile-game-header-left">
                                    <strong class="profile-game-title">Game ${game.game_id} 
                                        ${game.title ? `- ${window.escapeHTML(game.title)}` : ''} 
                                    </strong>
                                    ${isActive ? `<span class="profile-badge-active">[ACTIVE]</span>` : ''}
                                </div>
                                <div class="profile-game-header-right">
                                    <span class="profile-game-meta-badge">${logCount} Logs</span>
                                    <span class="profile-game-score">${game.game_total_score} PT</span>
                                    <span class="profile-accordion-chevron" aria-hidden="true">▾</span>
                                </div>
                            </button>
                            <div id="profile-game-body-${game.game_id}" class="profile-game-body${isExpanded ? '' : ' is-collapsed'}">
                                <div class="profile-logs-grid">
                    `;

            if (game.visits && game.visits.length > 0) {
              game.visits.forEach((v, index) => {
                const logTime = new Date(v.reported_time).toLocaleDateString();
                const isAttempt =
                  Number(v.is_attempt) === 1 || v.is_attempt === true;
                const scoreLabel = isAttempt
                  ? 'ATTEMPT'
                  : `+${v.score_awarded}`;
                const attemptClass = isAttempt ? ' is-attempt' : '';

                html += `
                              <a href="#dashpoint?id=${encodeURIComponent(v.dashpoint_id)}" class="nav-link profile-log-item${attemptClass}">
                                  <div class="profile-log-row">
                                      <span class="profile-log-name${attemptClass}">${index + 1}. ${window.escapeHTML(v.dashpoint_id)}</span>
                                      <span class="profile-log-score${attemptClass}">${scoreLabel}</span>
                                  </div>
                                  <div class="profile-log-date">[ LOGGED: ${logTime} ]</div>
                              </a>
                          `;
              });
            } else {
              html += `<div class="profile-logs-empty">[ No Dashpoints Claimed in Game ${game.game_id} ]</div>`;
            }

            html += `</div></div></div>`;
          });
        } else {
          html += `<div class="profile-empty-history">[ NO GAME HISTORY FOUND ]</div>`;
        }

        container.innerHTML = html;

        const gameToggles = container.querySelectorAll('.profile-game-toggle');
        gameToggles.forEach((toggle) => {
          toggle.addEventListener('click', () => {
            const isExpanded = toggle.getAttribute('aria-expanded') === 'true';
            const bodyId = toggle.getAttribute('aria-controls');
            const body = document.getElementById(bodyId);
            if (body) {
              if (isExpanded) {
                toggle.setAttribute('aria-expanded', 'false');
                body.classList.add('is-collapsed');
              } else {
                toggle.setAttribute('aria-expanded', 'true');
                body.classList.remove('is-collapsed');
              }
            }
          });
        });

        const profileLogLinks = container.querySelectorAll('.profile-log-item');
        profileLogLinks.forEach((link) => {
          link.addEventListener('click', () => {
            window._dashpointReferrerProfile = u.username;
            window._dashpointReferrerGameId = window.currentGameContext
              ? window.currentGameContext.id
              : null;
          });
        });

        const toggleBtn = document.getElementById('btn-toggle-subscription');
        if (toggleBtn) {
          toggleBtn.addEventListener('click', async () => {
            const isCurrentlySubscribed =
              toggleBtn.getAttribute('data-subscribed') === '1';
            const newSubscribed = !isCurrentlySubscribed;
            const feedback = document.getElementById(
              'profile-subscription-feedback',
            );
            const badge = document.getElementById('profile-subscription-badge');

            toggleBtn.disabled = true;
            toggleBtn.innerText = 'Updating...';
            if (feedback) feedback.innerHTML = '';

            try {
              const result = await API.setSubscription(newSubscribed);
              if (result.status === 'success') {
                const subState = Boolean(result.subscribe_group);
                toggleBtn.setAttribute('data-subscribed', subState ? '1' : '0');
                toggleBtn.className = `btn ${subState ? 'btn-secondary' : 'btn-primary'}`;
                toggleBtn.innerText = subState
                  ? 'Unsubscribe from Mailing List'
                  : 'Subscribe to Mailing List';
                if (badge) {
                  badge.className = `profile-subscription-badge ${subState ? 'badge-subscribed' : 'badge-unsubscribed'}`;
                  badge.innerText = subState ? 'SUBSCRIBED' : 'NOT SUBSCRIBED';
                }
                if (feedback) {
                  feedback.innerHTML = `<div class="alert alert-success">${window.escapeHTML(result.message || 'Preference updated successfully.')}</div>`;
                }
              } else {
                if (feedback) {
                  feedback.innerHTML = `<div class="alert alert-error">[-] ${window.escapeHTML(result.message || 'Failed to update subscription.')}</div>`;
                }
                toggleBtn.innerText = isCurrentlySubscribed
                  ? 'Unsubscribe from Mailing List'
                  : 'Subscribe to Mailing List';
              }
            } catch (_err) {
              if (feedback) {
                feedback.innerHTML =
                  '<div class="alert alert-error">[-] An error occurred while updating subscription.</div>';
              }
              toggleBtn.innerText = isCurrentlySubscribed
                ? 'Unsubscribe from Mailing List'
                : 'Subscribe to Mailing List';
            } finally {
              toggleBtn.disabled = false;
            }
          });
        }

        const toggleReactionsBtn = document.getElementById(
          'btn-toggle-reactions',
        );
        if (toggleReactionsBtn) {
          toggleReactionsBtn.addEventListener('click', async () => {
            const isCurrentlyEnabled =
              toggleReactionsBtn.getAttribute('data-enabled') === '1';
            const nextEnabled = !isCurrentlyEnabled;
            const feedback = document.getElementById(
              'profile-reactions-feedback',
            );
            const badge = document.getElementById('profile-reactions-badge');

            toggleReactionsBtn.disabled = true;
            toggleReactionsBtn.innerText = 'Updating...';
            if (feedback) feedback.innerHTML = '';

            try {
              const result = await API.setReactionPreference(nextEnabled);
              if (result.status === 'success') {
                const enabledState = Boolean(result.allow_reactions);
                toggleReactionsBtn.setAttribute(
                  'data-enabled',
                  enabledState ? '1' : '0',
                );
                toggleReactionsBtn.className = `btn ${enabledState ? 'btn-secondary' : 'btn-primary'}`;
                toggleReactionsBtn.innerText = enabledState
                  ? 'Disable Reactions on My Logs'
                  : 'Enable Reactions on My Logs';
                if (badge) {
                  badge.className = `profile-subscription-badge ${enabledState ? 'badge-subscribed' : 'badge-unsubscribed'}`;
                  badge.innerText = enabledState ? 'ENABLED' : 'DISABLED';
                }
                if (feedback) {
                  feedback.innerHTML = `<div class="alert alert-success">${window.escapeHTML(result.message || 'Reaction preference updated.')}</div>`;
                }
              } else {
                if (feedback) {
                  feedback.innerHTML = `<div class="alert alert-error">[-] ${window.escapeHTML(result.message || 'Failed to update reaction preference.')}</div>`;
                }
                toggleReactionsBtn.innerText = isCurrentlyEnabled
                  ? 'Disable Reactions on My Logs'
                  : 'Enable Reactions on My Logs';
              }
            } catch (_err) {
              if (feedback) {
                feedback.innerHTML =
                  '<div class="alert alert-error">[-] An error occurred while updating reaction preference.</div>';
              }
              toggleReactionsBtn.innerText = isCurrentlyEnabled
                ? 'Disable Reactions on My Logs'
                : 'Enable Reactions on My Logs';
            } finally {
              toggleReactionsBtn.disabled = false;
            }
          });
        }
      })
      .catch((_err) => {
        container.innerHTML = `<div class="alert alert-error">[-] System Offline. Profile unavailable.</div>`;
      });
  }

  // ==========================================================
  // Controller: EDIT A VISIT (#edit)
  // ==========================================================
  if (route.startsWith('#edit')) {
    let dpId = null;
    if (route.includes('?')) {
      const hashParams = new URLSearchParams(route.split('?')[1]);
      dpId = hashParams.get('id');
    }

    if (!dpId) {
      document.getElementById('edit-status').innerHTML =
        "<div class='alert alert-error'>[-] Could not find the dashpoint.</div>";
      return;
    }

    const editForm = document.getElementById('form-edit');
    const submitBtn = document.getElementById('btn-submit-edit');
    const statusDiv = document.getElementById('edit-status');
    const keptPhotosInput = document.getElementById('edit_kept_photos');
    const existingPhotosContainer = document.getElementById(
      'edit-existing-photos',
    );

    document.getElementById('edit_dashpoint_id').value = dpId;

    // 1. Authenticate and Map the specific Visit dynamically
    API.checkSession().then((auth) => {
      if (auth.status !== 'success') {
        if (statusDiv) {
          statusDiv.innerHTML = `<div class='alert alert-error'>[-] AUTHENTICATION FAILED.</div>`;
        }
        return;
      }

      fetch(`api/dashpoint.php?id=${dpId}`)
        .then((res) => res.json())
        .then((json) => {
          if (json.status !== 'success') return;

          const dp = json.data;
          const userVisit = dp.visits.find((v) => v.username === auth.username);

          if (!userVisit) {
            statusDiv.innerHTML = `<div class='alert alert-error'>[-] EDIT REJECTED: You do not own a physical log mapped to this exact Dashpoint.</div>`;
            editForm.classList.add('d-none');
            return;
          }

          // 2. Pre-fill the decoupled Interface
          document.getElementById('edit-notes').value = userVisit.notes || '';

          let keptPhotosArray = [];

          // 3. Render historical blobs and wrap them in deletion callbacks.
          if (userVisit.photos && userVisit.photos.length > 0) {
            existingPhotosContainer.innerHTML = ''; // Pop the generic "None" message

            userVisit.photos.forEach((photo) => {
              const urlStr = typeof photo === 'string' ? photo : photo.url;
              const captionStr =
                typeof photo === 'string' ? '' : photo.caption || '';
              keptPhotosArray.push({ url: urlStr, caption: captionStr });

              const wrap = document.createElement('div');
              wrap.className = 'photo-preview-wrapper edit-photo-wrapper';

              const img = document.createElement('img');
              img.src = urlStr;
              img.className = 'photo-preview-item';
              wrap.appendChild(img);

              const delBtn = document.createElement('button');
              delBtn.type = 'button';
              delBtn.className = 'edit-photo-delete-btn';
              delBtn.innerHTML = '&times;';

              delBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                keptPhotosArray = keptPhotosArray.filter(
                  (item) => item.url !== urlStr,
                );
                keptPhotosInput.value = JSON.stringify(keptPhotosArray);
                wrap.remove();

                if (keptPhotosArray.length === 0) {
                  existingPhotosContainer.innerHTML = `<p class="edit-photos-empty">[ NO EXISTING MEDIA RETAINED ]</p>`;
                }
              });

              const badge = document.createElement('div');
              badge.className = 'photo-caption-badge';

              const updateBadgeVisual = () => {
                const currentItem = keptPhotosArray.find(
                  (item) => item.url === urlStr,
                );
                const hasCap =
                  currentItem &&
                  currentItem.caption &&
                  currentItem.caption.trim() !== '';
                if (hasCap) {
                  badge.classList.add('has-caption');
                  badge.innerText = '💬 CAPTIONED';
                } else {
                  badge.classList.remove('has-caption');
                  badge.innerText = '✏️ EDIT CAPTION';
                }
              };

              wrap.addEventListener('click', (e) => {
                if (e.target === delBtn) return;

                const targetIndex = keptPhotosArray.findIndex(
                  (item) => item.url === urlStr,
                );
                if (targetIndex !== -1) {
                  openCaptionModal(
                    urlStr,
                    keptPhotosArray[targetIndex].caption,
                    (newCaption) => {
                      keptPhotosArray[targetIndex].caption = newCaption;
                      keptPhotosInput.value = JSON.stringify(keptPhotosArray);
                      updateBadgeVisual();
                    },
                  );
                }
              });

              updateBadgeVisual();
              wrap.appendChild(badge);
              wrap.appendChild(delBtn);
              existingPhotosContainer.appendChild(wrap);
            });

            keptPhotosInput.value = JSON.stringify(keptPhotosArray);
          }
        });
    });

    // 4. Capture new files and captions during edit
    const editPhotosInput = document.getElementById('edit-photos');
    const editNewPhotoPreviewGrid = document.getElementById(
      'edit-new-photo-preview-grid',
    );
    const btnAddEditPhotos = document.getElementById('btn-add-edit-photos');

    let newPhotoQueue = new DataTransfer();
    let newPhotoCaptions = [];
    let activeEditPreviewUrls = [];

    const revokeEditPreviewUrls = () => {
      activeEditPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
      activeEditPreviewUrls = [];
    };

    const renderEditNewPhotoGrid = () => {
      if (!editNewPhotoPreviewGrid) return;
      revokeEditPreviewUrls();
      editNewPhotoPreviewGrid.innerHTML = '';
      Array.from(newPhotoQueue.files).forEach((file, index) => {
        const wrapper = document.createElement('div');
        wrapper.classList.add('photo-preview-wrapper');
        wrapper.draggable = true;
        wrapper.dataset.index = index;

        const objectUrl = URL.createObjectURL(file);
        activeEditPreviewUrls.push(objectUrl);

        const img = document.createElement('img');
        img.src = objectUrl;
        img.classList.add('photo-preview-item');

        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.classList.add('photo-delete-btn');
        deleteBtn.innerHTML = '&times;';
        deleteBtn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const newDt = new DataTransfer();
          const newCaptions = [];
          Array.from(newPhotoQueue.files).forEach((f, i) => {
            if (i !== index) {
              newDt.items.add(f);
              newCaptions.push(newPhotoCaptions[i]);
            }
          });
          newPhotoQueue = newDt;
          newPhotoCaptions = newCaptions;
          if (editPhotosInput) editPhotosInput.files = newPhotoQueue.files;
          renderEditNewPhotoGrid();
        });

        // Tap to add caption
        wrapper.addEventListener('click', (e) => {
          if (e.target === deleteBtn) return;
          openCaptionModal(objectUrl, newPhotoCaptions[index], (newCaption) => {
            newPhotoCaptions[index] = newCaption;
            renderEditNewPhotoGrid();
          });
        });

        const badge = document.createElement('div');
        badge.className = 'photo-caption-badge';
        const hasCaption =
          newPhotoCaptions[index] && newPhotoCaptions[index].trim() !== '';
        if (hasCaption) {
          badge.classList.add('has-caption');
          badge.innerText = '💬 CAPTIONED';
        } else {
          badge.innerText = '➕ ADD CAPTION';
        }
        wrapper.appendChild(badge);

        // Drag and Drop implementation
        wrapper.addEventListener('dragstart', (ev) => {
          ev.dataTransfer.effectAllowed = 'move';
          ev.dataTransfer.setData('text/plain', index);
          setTimeout(() => wrapper.classList.add('photo-dragging'), 0);
        });

        wrapper.addEventListener('dragend', () => {
          wrapper.classList.remove('photo-dragging');
        });

        wrapper.addEventListener('dragover', (ev) => {
          ev.preventDefault();
          ev.dataTransfer.dropEffect = 'move';
          wrapper.classList.add('photo-drag-over');
        });

        wrapper.addEventListener('dragleave', () => {
          wrapper.classList.remove('photo-drag-over');
        });

        wrapper.addEventListener('drop', (ev) => {
          ev.preventDefault();
          wrapper.classList.remove('photo-drag-over');
          const sourceIndex = parseInt(
            ev.dataTransfer.getData('text/plain'),
            10,
          );
          const targetIndex = index;

          if (sourceIndex !== targetIndex && !isNaN(sourceIndex)) {
            const filesArray = Array.from(newPhotoQueue.files);
            const [movedFile] = filesArray.splice(sourceIndex, 1);
            filesArray.splice(targetIndex, 0, movedFile);

            const [movedCaption] = newPhotoCaptions.splice(sourceIndex, 1);
            newPhotoCaptions.splice(targetIndex, 0, movedCaption);

            const newDt = new DataTransfer();
            filesArray.forEach((f) => newDt.items.add(f));
            newPhotoQueue = newDt;
            if (editPhotosInput) editPhotosInput.files = newPhotoQueue.files;
            renderEditNewPhotoGrid();
          }
        });

        wrapper.appendChild(img);
        wrapper.appendChild(deleteBtn);
        editNewPhotoPreviewGrid.appendChild(wrapper);
      });
    };

    if (btnAddEditPhotos && editPhotosInput) {
      btnAddEditPhotos.addEventListener('click', () => {
        editPhotosInput.click();
      });

      editPhotosInput.addEventListener('change', (e) => {
        const newFiles = Array.from(e.target.files);
        let exceeded = false;

        newFiles.forEach((file) => {
          let keptCount = 0;
          try {
            const kept = JSON.parse(keptPhotosInput.value);
            if (Array.isArray(kept)) keptCount = kept.length;
          } catch (err) {
            console.warn('Parsing kept photos failed:', err);
          }

          if (keptCount + newPhotoQueue.files.length < 10) {
            newPhotoQueue.items.add(file);
            newPhotoCaptions.push('');
          } else {
            exceeded = true;
          }
        });

        if (exceeded) {
          alert('Maximum 10 photos allowed.');
        }

        editPhotosInput.files = newPhotoQueue.files;
        renderEditNewPhotoGrid();
      });
    }

    if (editForm) {
      editForm.addEventListener('submit', async (e) => {
        e.preventDefault();

        // Validate photos count and size
        let keptPhotosCount = 0;
        try {
          const keptPhotos = JSON.parse(keptPhotosInput.value);
          if (Array.isArray(keptPhotos)) {
            keptPhotosCount = keptPhotos.length;
          }
        } catch (_) {
          keptPhotosCount = 0;
        }

        const newPhotosCount = newPhotoQueue.files.length;
        let newPhotosSize = 0;
        Array.from(newPhotoQueue.files).forEach((file) => {
          newPhotosSize += file.size;
        });

        if (keptPhotosCount + newPhotosCount > 10) {
          statusDiv.innerHTML = `<div class="alert alert-error">[-] EDIT REJECTED: Maximum 10 photos allowed (retained + new). You have ${keptPhotosCount} retained and selected ${newPhotosCount} new photos.</div>`;
          return;
        }

        const limitBytes = window.postSizeBytes || 25 * 1024 * 1024;
        if (newPhotosSize > limitBytes) {
          statusDiv.innerHTML = `<div class="alert alert-error">[-] EDIT REJECTED: Total new photo size (${(newPhotosSize / 1024 / 1024).toFixed(1)}MB) exceeds the ${window.postMaxSize || '25M'} server limit. Please reduce image resolution or attach fewer photos.</div>`;
          return;
        }

        submitBtn.disabled = true;
        submitBtn.innerText = 'UPDATING LOG...';

        try {
          const formData = new FormData(editForm);

          // Append new photo captions
          newPhotoCaptions.forEach((c) => {
            formData.append('new_captions[]', c);
          });

          const result = await API.editVisit(formData);

          if (result.status === 'success') {
            statusDiv.innerHTML = `<div class="alert alert-success">[+] SYNCHRONIZED: ${result.message}</div>`;
            submitBtn.innerText = 'EDITS SAVED';

            // Clear new photos queue since they are now uploaded & saved
            newPhotoQueue = new DataTransfer();
            newPhotoCaptions = [];
            if (editPhotosInput) editPhotosInput.files = newPhotoQueue.files;
            renderEditNewPhotoGrid();

            // Wait briefly then reload the page to reflect saved edits
            setTimeout(() => {
              window.location.reload();
            }, 1000);
          } else {
            statusDiv.innerHTML = `<div class="alert alert-error">[-] EDIT REJECTED: ${result.message}</div>`;
            submitBtn.disabled = false;
            submitBtn.innerText = 'SAVE EDITS';
          }
        } catch (_err) {
          statusDiv.innerHTML = `<div class="alert alert-error">[-] System error.</div>`;
          submitBtn.disabled = false;
          submitBtn.innerText = 'SAVE EDITS';
        }
      });
    }
  }

  // ==========================================================
  // Controller: GLOBAL LEADERBOARDS (#leaderboard)
  // ==========================================================
  if (route.startsWith('#leaderboard')) {
    const initLeaderboard = () => {
      const activeLeaderboardRoute =
        window.currentResolvedRoute || window.location.hash;
      if (!activeLeaderboardRoute.startsWith('#leaderboard')) {
        return;
      }
      const tbody = document.getElementById('leaderboard-tbody');
      if (tbody) {
        let gameId = null;
        if (route.includes('?')) {
          const hashParams = new URLSearchParams(route.split('?')[1]);
          const gameIdStr = hashParams.get('game') || hashParams.get('game_id');
          if (gameIdStr) {
            gameId = parseInt(gameIdStr, 10);
          }
        }

        if (gameId) {
          if (
            window.currentGameContext &&
            window.currentGameContext.id !== gameId &&
            typeof window.setGameContext === 'function'
          ) {
            window.setGameContext(gameId, { triggerRouteUpdate: false });
          }
        }

        let ldParams = null;
        let leaderboardTitle = 'Leaderboard | Geodashing V2';
        let leaderboardDesc =
          'View monthly player rankings, scores, and end-of-game summaries for Geodashing V2.';
        if (window.currentGameContext && window.currentGameContext.id) {
          ldParams = window.currentGameContext.id;
          const cycleTitle = document.getElementById('leaderboard-cycle-title');
          if (cycleTitle && window.currentGameContext.title) {
            cycleTitle.innerText = `${window.currentGameContext.monthYear} - Game ${window.currentGameContext.id}: ${window.currentGameContext.title}`;
          }
          const titleSuffix = window.currentGameContext.title
            ? `: ${window.currentGameContext.title}`
            : '';
          leaderboardTitle = `Game ${window.currentGameContext.id} (${window.currentGameContext.monthYear}) Leaderboard | Geodashing V2`;
          leaderboardDesc = `Player rankings and dashpoint scores for Geodashing Game ${window.currentGameContext.id}${titleSuffix} (${window.currentGameContext.monthYear}).`;
        }
        if (typeof window.updatePageMetadata === 'function') {
          window.updatePageMetadata(leaderboardTitle, leaderboardDesc);
        }

        // Setup Stepper Buttons (◀ Previous Game, ▶ Next Game) and Active Game shortcut
        const btnPrev = document.getElementById('btn-leaderboard-prev');
        const btnNext = document.getElementById('btn-leaderboard-next');
        const activeShortcut = document.getElementById(
          'leaderboard-active-shortcut',
        );
        const btnActive = document.getElementById('btn-leaderboard-active');

        if (
          window.gamesList &&
          window.gamesList.length > 0 &&
          window.currentGameContext &&
          window.currentGameContext.id
        ) {
          const sortedGames = [...window.gamesList].sort((a, b) => {
            const timeA = a.start_time
              ? new Date(a.start_time).getTime()
              : a.id;
            const timeB = b.start_time
              ? new Date(b.start_time).getTime()
              : b.id;
            return timeA - timeB;
          });

          const currentIdx = sortedGames.findIndex(
            (g) => g.id === window.currentGameContext.id,
          );

          if (btnPrev) {
            if (currentIdx <= 0) {
              btnPrev.disabled = true;
              btnPrev.removeAttribute('title');
            } else {
              btnPrev.disabled = false;
              const prevGame = sortedGames[currentIdx - 1];
              btnPrev.title = `Previous: Game ${prevGame.id} (${prevGame.title || ''})`;
              btnPrev.onclick = () => {
                window.setGameContext(prevGame.id);
              };
            }
          }

          if (btnNext) {
            if (currentIdx >= sortedGames.length - 1 || currentIdx === -1) {
              btnNext.disabled = true;
              btnNext.removeAttribute('title');
            } else {
              btnNext.disabled = false;
              const nextGame = sortedGames[currentIdx + 1];
              btnNext.title = `Next: Game ${nextGame.id} (${nextGame.title || ''})`;
              btnNext.onclick = () => {
                window.setGameContext(nextGame.id);
              };
            }
          }

          if (activeShortcut && btnActive) {
            if (
              window.activeGameId &&
              window.currentGameContext.id !== window.activeGameId
            ) {
              activeShortcut.classList.remove('d-none');
              btnActive.onclick = () => {
                window.setGameContext(window.activeGameId);
              };
            } else {
              activeShortcut.classList.add('d-none');
            }
          }
        } else {
          if (btnPrev) {
            btnPrev.disabled = true;
            btnPrev.removeAttribute('title');
          }
          if (btnNext) {
            btnNext.disabled = true;
            btnNext.removeAttribute('title');
          }
          if (activeShortcut) {
            activeShortcut.classList.add('d-none');
          }
        }

        // Preview notice banner for upcoming games
        const previewNotice = document.getElementById(
          'leaderboard-preview-notice',
        );
        const previewDesc = document.getElementById('leaderboard-preview-desc');
        if (previewNotice) {
          if (
            window.currentGameContext &&
            window.currentGameContext.is_preview
          ) {
            previewNotice.classList.remove('d-none');
            if (previewDesc) {
              const formattedStart = window.currentGameContext.start_time
                ? new Date(
                    window.currentGameContext.start_time,
                  ).toLocaleDateString('en-US', {
                    month: 'long',
                    day: 'numeric',
                    year: 'numeric',
                  })
                : 'soon';
              previewDesc.textContent = `This game has not started yet (scheduled to start on ${formattedStart}). Rankings and claims will be tracked once the game begins.`;
            }
          } else {
            previewNotice.classList.add('d-none');
          }
        }

        // Display and bind Game Summary Button if available
        const summaryContainer = document.getElementById(
          'leaderboard-summary-container',
        );
        const btnViewSummary = document.getElementById('btn-view-summary');

        if (summaryContainer && btnViewSummary) {
          const setSummaryError = (message) => {
            let errEl = document.getElementById('summary-error-notice');
            if (!message) {
              if (errEl) errEl.remove();
              return;
            }
            if (!errEl) {
              errEl = document.createElement('div');
              errEl.id = 'summary-error-notice';
              errEl.className = 'alert alert-error';
              summaryContainer.appendChild(errEl);
            }
            errEl.textContent = message;
          };

          if (
            window.currentGameContext &&
            window.currentGameContext.has_summary
          ) {
            summaryContainer.classList.remove('d-none');

            btnViewSummary.addEventListener('click', async () => {
              const requestedGameId = window.currentGameContext
                ? window.currentGameContext.id
                : null;
              const originalText = btnViewSummary.innerHTML;
              btnViewSummary.disabled = true;
              btnViewSummary.innerText = 'LOADING SUMMARY...';
              setSummaryError(null);

              try {
                const res = await fetch(
                  `api/summary.php?game_id=${requestedGameId}`,
                );
                if (!res.ok) {
                  throw new Error(`HTTP ${res.status}`);
                }
                const data = await res.json();

                const activeRoute =
                  window.currentResolvedRoute || window.location.hash;
                if (
                  !document.body.contains(btnViewSummary) ||
                  !activeRoute.startsWith('#leaderboard') ||
                  !window.currentGameContext ||
                  window.currentGameContext.id !== requestedGameId
                ) {
                  return;
                }

                if (data.status === 'success' && data.summary) {
                  const existingOverlay = document.getElementById(
                    'summary-modal-overlay',
                  );
                  if (existingOverlay) {
                    existingOverlay.remove();
                  }

                  // Dynamic Creation of the Glassmorphic Modal Overlay
                  const overlay = document.createElement('div');
                  overlay.className = 'modal-overlay';
                  overlay.id = 'summary-modal-overlay';

                  const closeSummaryModal = () => {
                    overlay.remove();
                    const activeRoute =
                      window.currentResolvedRoute || window.location.hash;
                    if (
                      activeRoute.startsWith('#leaderboard') &&
                      typeof window.updatePageMetadata === 'function'
                    ) {
                      window.updatePageMetadata(
                        leaderboardTitle,
                        leaderboardDesc,
                      );
                    }
                  };

                  const content = document.createElement('div');
                  content.className = 'modal-content';

                  const close = document.createElement('div');
                  close.className = 'modal-close';
                  close.innerHTML = '&times;';
                  close.addEventListener('click', closeSummaryModal);

                  const title = document.createElement('h2');
                  title.innerText = `${window.currentGameContext.monthYear} Game Summary`;

                  const richDiv = document.createElement('div');
                  richDiv.className = 'summary-rich-content';
                  richDiv.innerHTML = data.summary;

                  content.appendChild(close);
                  content.appendChild(title);
                  content.appendChild(richDiv);
                  overlay.appendChild(content);

                  document.body.appendChild(overlay);

                  if (typeof window.updatePageMetadata === 'function') {
                    const plainSummary = (richDiv.textContent || '')
                      .replace(/\s+/g, ' ')
                      .trim();
                    const summaryDesc = plainSummary
                      ? plainSummary.length > 155
                        ? `${plainSummary.slice(0, 152)}...`
                        : plainSummary
                      : `End-of-game summary for Geodashing Game ${window.currentGameContext.id}.`;
                    window.updatePageMetadata(
                      `${window.currentGameContext.monthYear} Game ${window.currentGameContext.id} Summary | Geodashing V2`,
                      summaryDesc,
                    );
                  }

                  // Close on click outside modal content
                  overlay.addEventListener('click', (e) => {
                    if (e.target === overlay) {
                      closeSummaryModal();
                    }
                  });
                } else {
                  setSummaryError(
                    'Failed to load summary: ' +
                      (data.message || 'Unknown error'),
                  );
                }
              } catch (err) {
                console.error('Summary Fetch Error:', err);
                if (document.body.contains(btnViewSummary)) {
                  setSummaryError(
                    'Failed to load summary due to network or server failure.',
                  );
                }
              } finally {
                if (document.body.contains(btnViewSummary)) {
                  btnViewSummary.disabled = false;
                  btnViewSummary.innerHTML = originalText;
                }
              }
            });

            // Auto-open summary if deep linked
            if (
              window.autoOpenSummaryId &&
              window.autoOpenSummaryId === window.currentGameContext.id
            ) {
              window.autoOpenSummaryId = null;
              btnViewSummary.click();
            }
          } else {
            summaryContainer.classList.add('d-none');
          }
        }

        // Ping the JSON endpoint directly mapping the arrays
        API.getLeaderboard(ldParams)
          .then((json) => {
            if (json.status === 'success') {
              const data = json.data;

              if (data.length === 0) {
                if (
                  window.currentGameContext &&
                  window.currentGameContext.is_preview
                ) {
                  const formattedStart = window.currentGameContext.start_time
                    ? new Date(
                        window.currentGameContext.start_time,
                      ).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })
                    : '';
                  const startSuffix = formattedStart
                    ? ` • STARTS ${formattedStart.toUpperCase()}`
                    : '';
                  tbody.innerHTML = `<tr><td colspan="4" class="td-preview-notice">[ GAME IN PREVIEW MODE${startSuffix} ]</td></tr>`;
                } else {
                  tbody.innerHTML = `<tr><td colspan="4" class="td-loading">[ NO LOGS YET ]</td></tr>`;
                }
                return;
              }

              // Group consecutive tied players by score
              const groups = [];
              let currentGroup = [];

              for (let i = 0; i < data.length; i++) {
                const player = data[i];
                if (currentGroup.length === 0) {
                  currentGroup.push(player);
                } else {
                  const prevPlayer = currentGroup[0];
                  if (player.total_score === prevPlayer.total_score) {
                    currentGroup.push(player);
                  } else {
                    groups.push(currentGroup);
                    currentGroup = [player];
                  }
                }
              }
              if (currentGroup.length > 0) {
                groups.push(currentGroup);
              }

              // Render leaderboard table grouping tied ranks with rowspan
              let html = '';
              groups.forEach((group) => {
                const isTied = group.length > 1;
                const firstPlayer = group[0];
                const rankNum = firstPlayer.rank;

                // Rank label: T1 for ties, #3 for singletons
                const rankLabel = isTied ? `T${rankNum}` : `#${rankNum}`;

                // Determine rank styling class
                let rankStyleClass = 'leaderboard-rank-cell';
                if (isTied) {
                  rankStyleClass += ' tie-rank';
                }

                if (rankNum === 1) {
                  rankStyleClass += ' rank-gold';
                } else if (rankNum === 2) {
                  rankStyleClass += ' rank-silver';
                } else if (rankNum === 3) {
                  rankStyleClass += ' rank-bronze';
                } else {
                  rankStyleClass += ' rank-other';
                }

                group.forEach((player, index) => {
                  const isFirst = index === 0;
                  const isLast = index === group.length - 1;

                  let rowClass = 'leaderboard-row';
                  if (isTied) {
                    rowClass += ' tie-group-row';
                    if (isFirst) rowClass += ' tie-group-start';
                    if (isLast) rowClass += ' tie-group-end';
                  }

                  html += `<tr class="${rowClass}">`;

                  // Only render the rank cell for the first player of the group (using rowspan)
                  if (isFirst) {
                    const rowspanAttr = isTied
                      ? ` rowspan="${group.length}"`
                      : '';
                    html += `<td class="${rankStyleClass}"${rowspanAttr}>${rankLabel}</td>`;
                  }

                  html += `
                                    <td class="leaderboard-user-cell">
                                        <a href="#profile?username=${encodeURIComponent(player.username)}">
                                            ${window.escapeHTML(player.username)}
                                        </a>
                                    </td>
                                    <td class="leaderboard-score-cell">${player.total_score}</td>
                                    <td class="leaderboard-logs-cell">${player.total_finds}</td>
                                </tr>
                                `;
                });
              });

              tbody.innerHTML = html;
            } else {
              tbody.innerHTML = `<tr><td colspan="4" class="td-error">[-] Global rankings currently unavailable.</td></tr>`;
            }
          })
          .catch((_err) => {
            tbody.innerHTML = `<tr><td colspan="4" class="td-error">[-] SYNC RUPTURED: Network Timeout.</td></tr>`;
          });
      }
    };

    if (window.gameContextLoaded) {
      window.gameContextLoaded.then(initLeaderboard);
    } else {
      initLeaderboard();
    }
  }

  // ==========================================================
  // Controller: STATIC DOCUMENTATION (#about, #how-to, #contact)
  // ==========================================================
  if (['#about', '#how-to', '#contact'].includes(route)) {
    // Custom API querying is strictly unnecessary for entirely static views.
    // `app.js` performs DOM injection via `<main id="app-content">`.
  }

  // ==========================================================
  // Controller: EXPORT ROUTINES (#search)
  // ==========================================================
  if (route === '#search' || route.startsWith('#search?')) {
    let isSearchRouteActive = true;
    let refreshRoutePlannerForGame = null;
    activeRouteCleanups.push(() => {
      isSearchRouteActive = false;
      refreshRoutePlannerForGame = null;
    });

    const btnGPX = document.getElementById('btn-export-gpx');
    const btnLOC = document.getElementById('btn-export-loc');
    const btnKML = document.getElementById('btn-export-kml');
    const btnGrabBounds = document.getElementById('btn-grab-bounds');
    const searchFeedback = document.getElementById('search-feedback');
    const gameInfoDiv = document.getElementById('export-game-info');
    const updateExportGameInfo = () => {
      if (gameInfoDiv) {
        if (window.currentGameContext && window.currentGameContext.id) {
          const titleText = window.currentGameContext.title
            ? ` - ${window.escapeHTML(window.currentGameContext.title)}`
            : '';
          gameInfoDiv.innerHTML = `Exporting: Game ${window.currentGameContext.id}${titleText} (${window.currentGameContext.monthYear})`;
        } else {
          gameInfoDiv.innerHTML = `Exporting: Active Game`;
        }
      }
    };
    updateExportGameInfo();
    if (
      window.gameContextLoaded &&
      (!window.currentGameContext || !window.currentGameContext.id)
    ) {
      window.gameContextLoaded.then(() => {
        if (isSearchRouteActive) {
          updateExportGameInfo();
        }
      });
    }

    const onGameContextChanged = () => {
      if (!isSearchRouteActive) return;
      updateExportGameInfo();
      if (typeof refreshRoutePlannerForGame === 'function') {
        refreshRoutePlannerForGame(
          window.currentGameContext ? window.currentGameContext.id : null,
        );
      }
    };
    document.addEventListener('gameContextChanged', onGameContextChanged);
    activeRouteCleanups.push(() => {
      document.removeEventListener('gameContextChanged', onGameContextChanged);
    });

    const enforceExportAuth = async () => {
      const disableExportUI = () => {
        if (btnGPX) btnGPX.disabled = true;
        if (btnLOC) btnLOC.disabled = true;
        if (btnKML) btnKML.disabled = true;
        if (searchFeedback) {
          searchFeedback.innerHTML = `<div class="alert alert-error">[-] Please log in to download Dashpoint coordinates.</div>`;
        }
      };

      if (!window.currentUser || window.currentUser.status !== 'success') {
        try {
          const res = await API.checkSession();
          if (res.status !== 'success') {
            disableExportUI();
          } else {
            window.currentUser = res;
          }
        } catch (_e) {
          disableExportUI();
        }
      }
    };
    enforceExportAuth();

    const populateBoundsFromMap = (showUnavailableMessage = false) => {
      if (typeof map !== 'undefined' && map && map.getBounds()) {
        const bounds = map.getBounds();
        const ne = bounds.getNorthEast();
        const sw = bounds.getSouthWest();

        const nInput = document.getElementById('search-n');
        const sInput = document.getElementById('search-s');
        const eInput = document.getElementById('search-e');
        const wInput = document.getElementById('search-w');

        if (nInput) nInput.value = ne.lat().toFixed(5);
        if (sInput) sInput.value = sw.lat().toFixed(5);
        if (eInput) eInput.value = ne.lng().toFixed(5);
        if (wInput) wInput.value = sw.lng().toFixed(5);
        return true;
      }
      if (showUnavailableMessage && searchFeedback) {
        searchFeedback.innerHTML =
          '<div class="alert alert-info">Open the map view first to load the visible area, or enter coordinates manually.</div>';
      }
      return false;
    };

    // Automatically pre-fill the fields with the current visible map area
    const nInput = document.getElementById('search-n');
    if (nInput && !nInput.value) {
      populateBoundsFromMap();
    }

    if (btnGrabBounds) {
      btnGrabBounds.addEventListener('click', () => {
        populateBoundsFromMap(true);
      });
    }

    // Dynamically extract bounds from the DOM boxes
    const getBounds = () => ({
      n: parseFloat(document.getElementById('search-n').value),
      s: parseFloat(document.getElementById('search-s').value),
      e: parseFloat(document.getElementById('search-e').value),
      w: parseFloat(document.getElementById('search-w').value),
    });

    // Exporters ping the Backend using fetch to trigger downloads asynchronously
    const downloadPayload = async (format) => {
      if (searchFeedback) searchFeedback.innerHTML = '';

      const b = getBounds();
      if (isNaN(b.n) || isNaN(b.s) || isNaN(b.e) || isNaN(b.w)) {
        if (searchFeedback) {
          searchFeedback.innerHTML = `<div class="alert alert-error">[-] Error: Missing coordinates. Please specify the complete bounding region.</div>`;
        }
        return;
      }

      const btnTarget =
        format === 'gpx' ? btnGPX : format === 'loc' ? btnLOC : btnKML;
      const originalText = btnTarget.innerText;
      btnTarget.disabled = true;
      btnTarget.innerText = 'DOWNLOADING...';

      try {
        if (
          window.gameContextLoaded &&
          (!window.currentGameContext || !window.currentGameContext.id)
        ) {
          await window.gameContextLoaded;
        }
        let url = `api/export.php?n=${b.n}&s=${b.s}&e=${b.e}&w=${b.w}&format=${format}`;
        let gameSuffix = '';
        if (window.currentGameContext && window.currentGameContext.id) {
          url += `&game_id=${window.currentGameContext.id}`;
          gameSuffix = `_game_${window.currentGameContext.id}`;
        } else {
          if (searchFeedback) {
            searchFeedback.innerHTML = `<div class="alert alert-error">[-] Error: Missing game context. Please select a game.</div>`;
          }
          btnTarget.disabled = false;
          btnTarget.innerText = originalText;
          return;
        }
        const response = await fetch(url);

        if (!response.ok) {
          let errMsg = 'Download failed due to server error.';
          if (response.status === 401) {
            errMsg =
              'Unauthorized: You must be logged in to export Dashpoint data.';
          } else if (response.status === 400) {
            errMsg = 'Invalid bounding box boundaries provided.';
          }
          if (searchFeedback) {
            searchFeedback.innerHTML = `<div class="alert alert-error">[-] ${errMsg}</div>`;
          }
          btnTarget.disabled = false;
          btnTarget.innerText = originalText;
          return;
        }

        const blob = await response.blob();
        const downloadUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.className = 'file-input-hidden';
        a.href = downloadUrl;
        a.download = `geodashing_v2${gameSuffix}_export.${format}`;
        document.body.appendChild(a);
        a.click();

        // Cleanup (defer revocation to allow WebKit/Safari to initiate the download stream)
        setTimeout(() => {
          window.URL.revokeObjectURL(downloadUrl);
          a.remove();
        }, 1000);

        btnTarget.disabled = false;
        btnTarget.innerText = originalText;
      } catch (_error) {
        if (searchFeedback) {
          searchFeedback.innerHTML = `<div class="alert alert-error">[-] Network Error: Unable to fetch export.</div>`;
        }
        btnTarget.disabled = false;
      }
    };

    if (btnGPX) btnGPX.addEventListener('click', () => downloadPayload('gpx'));
    if (btnLOC) btnLOC.addEventListener('click', () => downloadPayload('loc'));
    if (btnKML) btnKML.addEventListener('click', () => downloadPayload('kml'));

    // ==========================================================
    // Multi-Stop Google Maps Route Planner (Issue #132)
    // ==========================================================
    const initRoutePlanner = async () => {
      const exportRouteBlock = document.getElementById('export-route-block');
      if (!exportRouteBlock) return;

      const enforceTagsAccess = async () => {
        if (!window.currentUser || window.currentUser.status !== 'success') {
          try {
            const res = await API.checkSession();
            if (res.status === 'success') {
              window.currentUser = res;
            }
          } catch (_e) {
            return false;
          }
        }
        return Boolean(
          window.currentUser && window.currentUser.status === 'success',
        );
      };

      const hasTags = await enforceTagsAccess();
      if (!hasTags || !isSearchRouteActive) {
        return;
      }

      exportRouteBlock.classList.remove('d-none');

      if (
        window.gameContextLoaded &&
        (!window.currentGameContext || !window.currentGameContext.id)
      ) {
        await window.gameContextLoaded;
      }
      if (!isSearchRouteActive) return;

      let selectedMarkColor = '#1a73e8';
      let scopeMode = 'game';
      let originMode = 'gps';

      const markBtns = exportRouteBlock.querySelectorAll(
        '.route-mark-btn, .route-mark-any',
      );
      const markCountLabel = document.getElementById('route-mark-count-label');
      const btnScopeGame = document.getElementById('btn-route-scope-game');
      const btnScopeBounds = document.getElementById('btn-route-scope-bounds');
      const originSelect = document.getElementById('route-origin-select');
      const gpsNotice = document.getElementById('route-gps-notice');
      const capWarning = document.getElementById('route-cap-warning');
      const stopsSummary = document.getElementById('route-stops-summary');
      const stopsList = document.getElementById('route-stops-list');
      const btnOpenRoute = document.getElementById('btn-open-gmaps-route');

      const getGpsPosition = () => {
        if (
          window.currentUserPosition &&
          Number.isFinite(window.currentUserPosition.lat) &&
          Number.isFinite(
            window.currentUserPosition.lng ?? window.currentUserPosition.lon,
          )
        ) {
          return {
            lat: Number(window.currentUserPosition.lat),
            lon: Number(
              window.currentUserPosition.lng ?? window.currentUserPosition.lon,
            ),
          };
        }
        return null;
      };

      if (originSelect) {
        originMode = getGpsPosition() ? 'gps' : 'first';
        originSelect.value = originMode;
      }

      const updateRoute = () => {
        if (!isSearchRouteActive || !exportRouteBlock.isConnected) return;
        const userTags = window.currentUserTags || {};
        const b = getBounds();
        const candidatePoints = [];

        for (const [dpId, tag] of Object.entries(userTags)) {
          if (!tag) continue;
          const tagColor = (tag.color || '').toLowerCase();
          if (
            selectedMarkColor !== 'any' &&
            tagColor !== selectedMarkColor.toLowerCase()
          ) {
            continue;
          }
          const lat = Number(tag.lat);
          const lon = Number(tag.lon);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;

          if (scopeMode === 'bounds') {
            if (
              Number.isFinite(b.n) &&
              Number.isFinite(b.s) &&
              Number.isFinite(b.e) &&
              Number.isFinite(b.w)
            ) {
              const minLat = Math.min(b.s, b.n);
              const maxLat = Math.max(b.s, b.n);
              if (lat < minLat || lat > maxLat) continue;
              if (b.w <= b.e) {
                if (lon < b.w || lon > b.e) continue;
              } else {
                if (lon < b.w && lon > b.e) continue;
              }
            }
          }

          candidatePoints.push({
            id: dpId,
            lat,
            lon,
            name: tag.name || dpId,
          });
        }

        candidatePoints.sort((p1, p2) => p1.id.localeCompare(p2.id));

        const activeMarkBtn = exportRouteBlock.querySelector(
          '.route-mark-btn.active, .route-mark-any.active',
        );
        const markDisplayName = activeMarkBtn
          ? activeMarkBtn.dataset.name
          : 'Mark';
        if (markCountLabel) {
          markCountLabel.textContent = `${markDisplayName} (${candidatePoints.length})`;
        }

        if (stopsList) {
          stopsList.replaceChildren();
        }

        if (candidatePoints.length === 0) {
          if (capWarning) capWarning.classList.add('d-none');
          if (gpsNotice) gpsNotice.classList.add('d-none');
          if (stopsSummary) stopsSummary.textContent = '0 Stops';
          if (stopsList) {
            const emptyEl = document.createElement('div');
            emptyEl.className = 'route-stops-empty';
            emptyEl.textContent =
              'No dashpoints tagged with this mark in the selected scope.';
            stopsList.appendChild(emptyEl);
          }
          if (btnOpenRoute) {
            btnOpenRoute.classList.add('disabled');
            btnOpenRoute.setAttribute('aria-disabled', 'true');
            btnOpenRoute.href = '#';
          }
          return;
        }

        let startCoord;
        let effectiveOriginMode = originMode;

        if (originMode === 'gps') {
          const gpsPos = getGpsPosition();
          if (gpsPos) {
            startCoord = gpsPos;
            if (gpsNotice) gpsNotice.classList.add('d-none');
          } else {
            effectiveOriginMode = 'first';
            startCoord = candidatePoints[0];
            if (gpsNotice) {
              gpsNotice.textContent =
                '⚠️ GPS location unavailable; starting from 1st marked point instead.';
              gpsNotice.classList.remove('d-none');
            }
          }
        } else {
          startCoord = candidatePoints[0];
          if (gpsNotice) gpsNotice.classList.add('d-none');
        }

        const remaining = [...candidatePoints];
        const sorted = [];
        let curr = startCoord;

        if (effectiveOriginMode === 'first') {
          const firstPt = remaining.shift();
          sorted.push({ ...firstPt, legKm: 0 });
          curr = firstPt;
        }

        while (remaining.length > 0) {
          let bestIdx = 0;
          let bestDist = Infinity;
          for (let i = 0; i < remaining.length; i++) {
            const distMeters =
              window.calculateDistance(
                curr.lat,
                curr.lon,
                remaining[i].lat,
                remaining[i].lon,
              ) || 0;
            const distKm = distMeters / 1000;
            if (distKm < bestDist) {
              bestDist = distKm;
              bestIdx = i;
            }
          }
          const nextPt = remaining.splice(bestIdx, 1)[0];
          sorted.push({ ...nextPt, legKm: bestDist });
          curr = nextPt;
        }

        const capped = sorted.slice(0, 10);
        const omitted = sorted.length - capped.length;

        if (capWarning) {
          if (omitted > 0) {
            capWarning.textContent = `⚠️ Capped at 10 nearest stops (${omitted} additional omitted).`;
            capWarning.classList.remove('d-none');
          } else {
            capWarning.classList.add('d-none');
          }
        }

        const letters = 'ABCDEFGHIJ';
        let totalKm = 0;

        capped.forEach((pt, idx) => {
          totalKm += pt.legKm;
          if (stopsList) {
            const row = document.createElement('div');
            row.className = 'route-stop-item';

            const left = document.createElement('span');
            left.className = 'route-stop-name';
            left.textContent = `${idx + 1} (${letters[idx]}). ${pt.id}`;

            const right = document.createElement('span');
            right.className = 'route-stop-dist';
            right.textContent =
              idx === 0 && effectiveOriginMode === 'first'
                ? 'Origin'
                : `+${pt.legKm.toFixed(1)} km`;

            row.appendChild(left);
            row.appendChild(right);
            stopsList.appendChild(row);
          }
        });

        if (stopsSummary) {
          stopsSummary.textContent = `${capped.length} Stop${capped.length > 1 ? 's' : ''} • ~${totalKm.toFixed(1)} km`;
        }

        const dest = capped[capped.length - 1];
        let gmapsUrl;

        if (effectiveOriginMode === 'first' && capped.length === 1) {
          gmapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${dest.lat.toFixed(5)},${dest.lon.toFixed(5)}&travelmode=driving`;
        } else {
          const originCoord =
            effectiveOriginMode === 'gps' ? startCoord : capped[0];
          const waypoints =
            effectiveOriginMode === 'gps'
              ? capped.slice(0, -1)
              : capped.slice(1, -1);
          const wpParam =
            waypoints.length > 0
              ? `&waypoints=${waypoints.map((p) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)}`).join('%7C')}`
              : '';
          gmapsUrl = `https://www.google.com/maps/dir/?api=1&origin=${originCoord.lat.toFixed(5)},${originCoord.lon.toFixed(5)}&destination=${dest.lat.toFixed(5)},${dest.lon.toFixed(5)}${wpParam}&travelmode=driving`;
        }

        if (btnOpenRoute) {
          btnOpenRoute.href = gmapsUrl;
          btnOpenRoute.classList.remove('disabled');
          btnOpenRoute.removeAttribute('aria-disabled');
        }
      };

      markBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          markBtns.forEach((b) => {
            b.classList.remove('active');
            b.setAttribute('aria-pressed', 'false');
          });
          btn.classList.add('active');
          btn.setAttribute('aria-pressed', 'true');
          selectedMarkColor = btn.dataset.color || '#1a73e8';
          updateRoute();
        });
      });

      if (btnScopeGame) {
        btnScopeGame.addEventListener('click', () => {
          scopeMode = 'game';
          btnScopeGame.classList.add('active');
          btnScopeGame.setAttribute('aria-pressed', 'true');
          if (btnScopeBounds) {
            btnScopeBounds.classList.remove('active');
            btnScopeBounds.setAttribute('aria-pressed', 'false');
          }
          updateRoute();
        });
      }

      if (btnScopeBounds) {
        btnScopeBounds.addEventListener('click', () => {
          scopeMode = 'bounds';
          btnScopeBounds.classList.add('active');
          btnScopeBounds.setAttribute('aria-pressed', 'true');
          if (btnScopeGame) {
            btnScopeGame.classList.remove('active');
            btnScopeGame.setAttribute('aria-pressed', 'false');
          }
          updateRoute();
        });
      }

      if (originSelect) {
        originSelect.addEventListener('change', (e) => {
          originMode = e.target.value;
          if (originMode === 'gps' && !getGpsPosition()) {
            const geo = window.mockGeolocation || navigator.geolocation;
            if (geo && typeof geo.getCurrentPosition === 'function') {
              geo.getCurrentPosition(
                (pos) => {
                  window.currentUserPosition = {
                    lat: pos.coords.latitude,
                    lng: pos.coords.longitude,
                  };
                  updateRoute();
                },
                (_err) => {
                  updateRoute();
                },
              );
            }
          }
          updateRoute();
        });
      }

      const boundInputs = [
        document.getElementById('search-n'),
        document.getElementById('search-s'),
        document.getElementById('search-e'),
        document.getElementById('search-w'),
      ];
      boundInputs.forEach((input) => {
        if (input) {
          input.addEventListener('input', () => {
            if (scopeMode === 'bounds') updateRoute();
          });
        }
      });

      if (btnGrabBounds) {
        btnGrabBounds.addEventListener('click', () => {
          if (scopeMode === 'bounds') {
            setTimeout(updateRoute, 50);
          }
        });
      }

      const onTagsChanged = (ev) => {
        const eventGameId = ev && ev.detail ? ev.detail.gameId : undefined;
        if (
          eventGameId !== undefined &&
          eventGameId !== null &&
          window.currentGameContext &&
          window.currentGameContext.id &&
          Number(eventGameId) !== Number(window.currentGameContext.id)
        ) {
          return;
        }
        updateRoute();
      };
      document.addEventListener('userTagsChanged', onTagsChanged);
      activeRouteCleanups.push(() => {
        document.removeEventListener('userTagsChanged', onTagsChanged);
      });

      refreshRoutePlannerForGame = async (gameId) => {
        if (!isSearchRouteActive || !exportRouteBlock.isConnected) return;
        if (gameId) {
          try {
            await API.loadUserTags(gameId);
          } catch (err) {
            console.error('Failed to refresh route planner user tags:', err);
          }
        }
        if (
          isSearchRouteActive &&
          exportRouteBlock.isConnected &&
          (!gameId ||
            (window.currentGameContext &&
              window.currentGameContext.id === gameId))
        ) {
          updateRoute();
        }
      };

      await refreshRoutePlannerForGame(
        window.currentGameContext ? window.currentGameContext.id : null,
      );
    };

    initRoutePlanner();
  }
});
