/* =========================================
   Log In page logic
   Validates the form, calls TTAuth.login(),
   shows clear errors and redirects on success.
   ========================================= */
(function () {
  'use strict';

  var form = document.getElementById('loginForm');
  var emailInput = document.getElementById('email');
  var passwordInput = document.getElementById('password');
  var submitBtn = document.getElementById('submitBtn');
  var message = document.getElementById('formMessage');
  var esc = window.TTAuth ? TTAuth.escapeHtml : function (v) { return v; };

  function showMessage(type, html) {
    message.className = 'form-message is-' + type;
    message.innerHTML = html;
    message.hidden = false;
  }

  function clearMessage() {
    message.hidden = true;
    message.textContent = '';
  }

  function setBusy(busy) {
    submitBtn.disabled = busy;
    submitBtn.textContent = busy ? 'Signing in\u2026' : 'Log In';
  }

  TTAuth.bindPasswordToggles(document);

  /* Already have a session? Offer a shortcut instead of a dead end. */
  var existing = TTAuth.currentUser();
  if (TTAuth.consumeJustRegistered() && existing) {
    showMessage('success', 'Your account was created and you are signed in.');
  }
  if (existing) {
    emailInput.value = existing.email;
    showMessage(
      'success',
      'You are already signed in as <strong>' + esc(existing.name) + '</strong>. ' +
      '<a href="dashboard.html">Open your dashboard</a>.'
    );
  } else if (TTAuth.apiMode && TTAuth.refresh) {
    TTAuth.refresh().then(function (user) {
      if (!user) return;
      emailInput.value = user.email;
      showMessage(
        'success',
        'You are already signed in as <strong>' + esc(user.name) + '</strong>. ' +
        '<a href="dashboard.html">Open your dashboard</a>.'
      );
    });
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    clearMessage();

    var email = emailInput.value.trim();
    var password = passwordInput.value;

    if (!TTAuth.isValidEmail(email)) {
      showMessage('error', 'Please enter a valid email address.');
      emailInput.focus();
      return;
    }
    if (!password) {
      showMessage('error', 'Please enter your password.');
      passwordInput.focus();
      return;
    }

    setBusy(true);

    TTAuth.login(email, password).then(function (result) {
      if (!result.ok) {
        setBusy(false);
        if (result.code === 'no-account') {
          showMessage(
            'error',
            'No account was found for that email. ' +
            '<a href="signup.html">Create an account</a>.'
          );
        } else if (result.code === 'bad-password') {
          showMessage('error', 'That password is incorrect. Please try again.');
          passwordInput.focus();
          passwordInput.select();
        } else if (result.code === 'email') {
          showMessage('error', 'Please enter a valid email address.');
          emailInput.focus();
        } else if (result.code === 'network' || result.code === 'server') {
          showMessage('error', 'The server could not be reached. Please try again in a moment.');
        } else {
          showMessage('error', 'Please enter your password.');
          passwordInput.focus();
        }
        return;
      }

      showMessage('success', 'Welcome back, ' + esc(result.user.name) + '. Opening your register\u2026');
      window.setTimeout(function () {
        window.location.href = 'dashboard.html';
      }, 700);
    }).catch(function () {
      setBusy(false);
      showMessage('error', 'Something went wrong while signing in. Please try again.');
    });
  });
})();
