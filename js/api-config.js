/* =========================================================
   TIME TABLE — runtime mode switch
   ---------------------------------------------------------
   When the site is opened from disk (file://), this stays
   false and accounts/workspace live in the browser.

   When the Java server is running it replaces this file with
   a version that sets TT_API_MODE = true, so the same pages
   talk to the JDBC/MySQL backend without any other change.
   ========================================================= */
window.TT_API_MODE = false;
window.TT_API_BASE = '/api';
