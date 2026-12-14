/* =========================================
   Sign Up page logic
   Creates the account via TTAuth.signup(),
   validates the confirmation field, then
   sends the new user into the app.
   ========================================= */
(function () {
  'use strict';

  var form = document.getElementById('signupForm');
  var nameInput = document.getElementById('fullname');
  var emailInput = document.getElementById('email');
  var passwordInput = document.getElementById('password');
  var confirmInput = document.getElementById('confirm');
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
    submitBtn.textContent = busy ? 'Creating account\u2026' : 'Create Account';
  }

  TTAuth.bindPasswordToggles(document);

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    clearMessage();

    var name = nameInput.value.trim();
    var email = emailInput.value.trim();
    var password = passwordInput.value;
    var confirm = confirmInput.value;

    if (name.length < 2) {
      showMessage('error', 'Please enter your full name.');
      nameInput.focus();
      return;
    }
    if (!TTAuth.isValidEmail(email)) {
      showMessage('error', 'Please enter a valid email address.');
      emailInput.focus();
      return;
    }
    if (password.length < 6) {
      showMessage('error', 'Your password must be at least 6 characters long.');
      passwordInput.focus();
      return;
    }
    if (confirm !== password) {
      showMessage('error', 'The two passwords do not match.');
      confirmInput.focus();
      confirmInput.select();
      return;
    }

    setBusy(true);

    TTAuth.signup(name, email, password).then(function (result) {
      if (!result.ok) {
        setBusy(false);
        if (result.code === 'exists') {
          showMessage(
            'error',
            'An account with that email already exists. ' +
            '<a href="login.html">Log in instead</a>.'
          );
          emailInput.focus();
        } else if (result.code === 'name') {
          showMessage('error', 'Please enter your full name.');
          nameInput.focus();
        } else if (result.code === 'email') {
          showMessage('error', 'Please enter a valid email address.');
          emailInput.focus();
        } else if (result.code === 'network' || result.code === 'server') {
          showMessage('error', 'The server could not be reached. Please try again in a moment.');
        } else {
          showMessage('error', 'Your password must be at least 6 characters long.');
          passwordInput.focus();
        }
        return;
      }

      showMessage('success', 'Account created. Welcome, ' + esc(result.user.name) + '!');
      window.setTimeout(function () {
        window.location.href = 'dashboard.html';
      }, 700);
    }).catch(function () {
      setBusy(false);
      showMessage('error', 'Something went wrong while creating your account. Please try again.');
    });
  });
})();
