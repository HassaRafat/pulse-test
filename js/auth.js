import { supabase, configured } from './supabase.js';
const $ = s => document.querySelector(s);
const form = $('#authForm');
const signupTab = $('#signupTab');
const loginTab = $('#loginTab');
const title = $('#authTitle');
const subtitle = $('#authSubtitle');
const nameField = $('#nameField');
const passwordField = $('#passwordField');
const emailField = $('#emailField');
const emailInput = $('#email');
const passwordInput = $('#password');
const fullNameInput = $('#fullName');
const submit = $('#authSubmit');
const message = $('#authMessage');
const resendBtn = $('#resendBtn');
const forgotLink = $('#forgotLink');
const emailRedirectTo = new URL('app.html', location.href).href;
const recoveryRedirectTo = new URL('auth.html?mode=update-password', location.href).href;
let mode = new URLSearchParams(location.search).get('mode') || 'signup';
if (!['signup','login','forgot','update-password'].includes(mode)) mode = 'signup';
function setMode(next) {
  mode = next;
  const isSignup = mode === 'signup';
  const isLogin = mode === 'login';
  const isForgot = mode === 'forgot';
  const isUpdate = mode === 'update-password';
  signupTab.hidden = isForgot || isUpdate;
  loginTab.hidden = isUpdate;
  signupTab.classList.toggle('active', isSignup);
  loginTab.classList.toggle('active', isLogin);
  signupTab.setAttribute('aria-selected', String(isSignup));
  loginTab.setAttribute('aria-selected', String(isLogin));
  nameField.hidden = !isSignup;
  fullNameInput.required = isSignup;
  passwordField.hidden = isForgot;
  emailField.hidden = isUpdate;
  emailInput.required = !isUpdate;
  passwordInput.required = !isForgot;
  passwordInput.autocomplete = isUpdate ? 'new-password' : (isLogin ? 'current-password' : 'new-password');
  forgotLink.hidden = !isLogin;
  resendBtn.hidden = true;
  title.textContent = isSignup ? 'Create your account' : isLogin ? 'Welcome back' : isForgot ? 'Reset your password' : 'Choose a new password';
  subtitle.textContent = isSignup ? 'A little more focus starts here.' : isLogin ? 'Your workspace is right where you left it.' : isForgot ? 'We’ll email you a secure password reset link.' : 'Use a strong password you have not used elsewhere.';
  submit.innerHTML = isSignup ? 'Create account <span>↗</span>' : isLogin ? 'Log in <span>↗</span>' : isForgot ? 'Send reset link <span>↗</span>' : 'Update password <span>↗</span>';
}
function showMessage(text) { message.textContent = text; }
signupTab.addEventListener('click', () => { setMode('signup'); showMessage(''); });
loginTab.addEventListener('click', () => { setMode('login'); showMessage(''); });
forgotLink.addEventListener('click', () => { setMode('forgot'); showMessage(''); });
setMode(mode);
if (!configured) showMessage('Setup needed: add your Supabase URL and anon key in js/config.js. See README.md.');
form.addEventListener('submit', async e => {
  e.preventDefault(); showMessage(''); resendBtn.hidden = true;
  if (!configured) { showMessage('Connect Supabase first. Follow the setup guide in README.md.'); return; }
  const email = $('#email').value.trim().toLowerCase();
  const password = passwordInput.value;
  const fullName = fullNameInput.value.trim();
  if (mode === 'signup' && fullName.length < 2) { showMessage('Please enter your name (at least 2 characters).'); fullNameInput.focus(); return; }
  submit.disabled = true;
  const original = submit.innerHTML;
  submit.textContent = 'Please wait…';
  try {
    if (mode === 'signup') {
      const { data, error } = await supabase.auth.signUp({ email, password, options: { data: { full_name: fullName }, emailRedirectTo } });
      if (error) throw error;
      // Supabase deliberately returns an empty identities array for some duplicate-email signups.
      // Keep the response privacy-safe rather than confirming whether an address is registered.
      if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        showMessage('We could not complete sign-up with these details. If you already have an account, log in or use Forgot password.');
      } else if (data.session) location.href = 'app.html';
      else { showMessage('If this address can be registered, a confirmation email will arrive shortly. If you already have an account, log in or reset your password.'); resendBtn.hidden = false; }
    } else if (mode === 'login') {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      location.href = 'app.html';
    } else if (mode === 'forgot') {
      const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: recoveryRedirectTo });
      if (error) throw error;
      showMessage('If an account uses this email, a password reset link will be sent. Check your inbox and spam folder.');
    } else if (mode === 'update-password') {
      if (password.length < 8) throw new Error('Your new password must be at least 8 characters.');
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      showMessage('Password updated successfully. Redirecting to your workspace…');
      setTimeout(() => location.href = 'app.html', 900);
    }
  } catch (err) {
    showMessage(err.message || 'Something went wrong. Please try again.');
    if (/not confirmed/i.test(err.message || '')) resendBtn.hidden = false;
  } finally { submit.disabled = false; submit.innerHTML = original; }
});
resendBtn.addEventListener('click', async () => {
  const email = $('#email').value.trim().toLowerCase();
  if (!email) { showMessage('Enter your email address first.'); return; }
  resendBtn.disabled = true;
  try {
    const { error } = await supabase.auth.resend({ type: 'signup', email, options: { emailRedirectTo } });
    showMessage(error ? error.message : 'If confirmation is still needed, a new email will arrive shortly.');
  } catch (error) {
    showMessage(error.message || 'Could not resend the confirmation email. Please try again.');
  } finally { resendBtn.disabled = false; }
});
