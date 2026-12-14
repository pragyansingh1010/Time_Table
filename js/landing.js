(function () {
  'use strict';

  var desk = document.getElementById('desk');
  var register = document.getElementById('register');
  var book = document.getElementById('book');
  var openBook = document.getElementById('openBook');
  var closeBtn = document.getElementById('closeBtn');

  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  var finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');

  /* ---- reflect a signed-in session on the open register ---- */
  function applySession() {
    if (!window.TTAuth) return;
    var user = TTAuth.currentUser();
    var actions = openBook.querySelector('.auth-actions');
    if (!user || !actions) return;

    var firstName = String(user.name || 'friend').trim().split(/\s+/)[0];
    actions.innerHTML =
      '<a href="dashboard.html" class="btn btn-primary">Continue as ' +
      TTAuth.escapeHtml(firstName) + '</a>' +
      '<button type="button" class="btn btn-outline" id="sessionLogout">Log Out</button>';

    var logout = document.getElementById('sessionLogout');
    if (logout) {
      logout.addEventListener('click', function () {
        TTAuth.logout();
        actions.innerHTML =
          '<a href="login.html" class="btn btn-primary">Log In</a>' +
          '<a href="signup.html" class="btn btn-outline">Sign Up</a>';
        logout.blur();
      });
    }
  }

  if (window.TTAuth && TTAuth.apiMode && TTAuth.refresh) {
    TTAuth.refresh().then(applySession, applySession);
  } else {
    applySession();
  }

  function isOpen() {
    return openBook.classList.contains('is-open');
  }

  function openRegister() {
    if (isOpen()) return;

    /* 1. Reset the closed-book transform (in case of rapid re-clicks) */
    book.style.transform = '';

    /* 2. Mark the register as "open" – CSS now keeps the cover visible
       (no opacity fade), so the .open-book spread underneath can be uncovered. */
    register.classList.add('is-open');
    register.setAttribute('aria-expanded', 'true');
    register.setAttribute('aria-hidden', 'true');
    register.tabIndex = -1;
    document.body.classList.add('no-scroll');

    /* 3. Trigger the spread reveal.
         The .open-book element was already in the DOM, hidden (opacity:0,
         visibility:hidden). Adding .is-open here coordinates with the
         cover-front's 0.8s hinge rotation so the spread fades in at the
         exact moment the cover finishes swinging open – continuous, no jump. */
    openBook.classList.add('is-open');

    /* 4. Move focus into the spread after the animation has settled.
         800ms matches the 0.8s CSS transition duration + a short buffer. */
    setTimeout(function () {
      var first = openBook.querySelector('.auth-actions a[href]') ||
                  openBook.querySelector('a[href], button');
      if (first) first.focus();
    }, 800);
  }

  function closeRegister() {
    if (!isOpen()) return;

    openBook.classList.remove('is-open');
    register.classList.remove('is-open');
    register.setAttribute('aria-expanded', 'false');
    register.removeAttribute('aria-hidden');
    register.tabIndex = 0;
    document.body.classList.remove('no-scroll');
    register.focus();
  }

  register.addEventListener('click', openRegister);

  register.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
      e.preventDefault();
      openRegister();
    }
  });

  closeBtn.addEventListener('click', closeRegister);

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeRegister();
  });

  /* clicking the dark leather area around the pages closes the register */
  openBook.addEventListener('click', function (e) {
    if (e.target === openBook) closeRegister();
  });

  /* ---- gentle pointer tilt on the closed book (desktop, fine pointer only) ---- */
  if (finePointer.matches) {
    desk.addEventListener('mousemove', function (e) {
      if (isOpen() || reduceMotion.matches) return;
      var r = book.getBoundingClientRect();
      if (!r.width || !r.height) return;

      var px = (e.clientX - (r.left + r.width / 2)) / r.width;
      var py = (e.clientY - (r.top + r.height / 2)) / r.height;

      var ry = Math.max(-7, Math.min(7, px * 14));
      var rx = Math.max(-6, Math.min(6, -py * 12));

      book.style.transform =
        'rotateX(' + rx.toFixed(2) + 'deg) rotateY(' + ry.toFixed(2) + 'deg) translateY(-8px)';
    });

    desk.addEventListener('mouseleave', function () {
      book.style.transform = '';
    });
  }
})();