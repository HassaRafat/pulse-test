import { supabase, configured } from './supabase.js';
import { releaseDevice } from './device-cleanup.js';
const $ = selector => document.querySelector(selector);
let user = null, profile = null, toastTimeout = null;

function toast(message) {
  const el = $('#toast');
  if (!el) return;
  clearTimeout(toastTimeout);
  el.textContent = message;
  el.classList.add('show');
  toastTimeout = setTimeout(() => el.classList.remove('show'), 3000);
}

function setMessage(selector, message, isError = false) {
  const el = $(selector);
  el.textContent = message;
  el.classList.toggle('error-message', isError);
}

function setBusy(form, busy, buttonText) {
  const button = form.querySelector('button[type="submit"]');
  button.disabled = busy;
  if (busy) {
    button.dataset.originalText = button.textContent;
    button.textContent = buttonText || 'Please wait…';
  } else {
    button.textContent = button.dataset.originalText || button.textContent;
  }
}

function getPreferredTheme() {
  const saved = localStorage.getItem('pulse-theme');
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function applyTheme(theme) {
  const safeTheme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = safeTheme;
  document.body.dataset.theme = safeTheme;
  localStorage.setItem('pulse-theme', safeTheme);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.content = safeTheme === 'light' ? '#f4f0e9' : '#17191c';
}

function applyThemeAnimated(theme, sourceEl = null) {
  const safeTheme = theme === 'light' ? 'light' : 'dark';
  const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const current = document.documentElement.dataset.theme || document.body.dataset.theme;
  if (prefersReduced || typeof document.startViewTransition !== 'function' || current === safeTheme) {
    applyTheme(safeTheme);
    return;
  }

  let x = window.innerWidth;
  let y = 0;
  if (sourceEl && typeof sourceEl.getBoundingClientRect === 'function') {
    const r = sourceEl.getBoundingClientRect();
    x = r.left + r.width / 2;
    y = r.top + r.height / 2;
  }
  const endRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y)
  );

  const transition = document.startViewTransition(() => applyTheme(safeTheme));
  transition.ready.then(() => {
    document.documentElement.animate(
      {
        clipPath: [
          `circle(0px at ${x}px ${y}px)`,
          `circle(${endRadius}px at ${x}px ${y}px)`
        ]
      },
      {
        duration: 460,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        pseudoElement: '::view-transition-new(root)'
      }
    );
  }).catch(() => {});
}

async function saveTheme(theme, sourceEl = null) {
  applyThemeAnimated(theme, sourceEl);
  if (!user || !configured) return;
  const { error } = await supabase.from('profiles').update({ theme }).eq('id', user.id);
  if (error) toast('Theme changed on this device, but could not be saved to your profile.');
}

applyTheme(getPreferredTheme());
$('#themeToggle')?.addEventListener('click', () => {
  saveTheme(document.body.dataset.theme === 'dark' ? 'light' : 'dark');
});

function renderProfile() {
  const name = profile?.full_name || user.user_metadata?.full_name || user.email.split('@')[0];
  $('#profileHeading').textContent = name;
  $('#profileEmailLabel').textContent = user.email;
  $('#profileName').value = name;
  $('#currentEmail').value = user.email;
  $('#avatarFallback').textContent = (name[0] || 'P').toUpperCase();
}

async function loadAvatar() {
  if (!profile?.avatar_path) return;
  const { data, error } = await supabase.storage.from('profile-avatars').createSignedUrl(profile.avatar_path, 3600);
  if (error) {
    console.warn('Could not load profile photo:', error.message);
    return;
  }
  $('#avatarPreview').src = data.signedUrl;
  $('#avatarPreview').hidden = false;
  $('#avatarFallback').hidden = true;
}

async function refreshProfile() {
  const { data, error } = await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle();
  if (error) throw error;
  profile = data;
  if (profile?.theme) applyTheme(profile.theme);
  renderProfile();
  await loadAvatar();
}

if (!configured) {
  document.body.innerHTML = '<main class="setup-screen"><h1>Connect Supabase</h1><p>Check js/config.js, then reload this page.</p><a class="btn btn-primary" href="index.html">Back to home</a></main>';
} else {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) location.href = 'auth.html?mode=login';
  else {
    user = session.user;
    try {
      await refreshProfile();
    } catch (error) {
      toast(error.message || 'Could not load your profile.');
    }
  }
}

$('#detailsForm')?.addEventListener('submit', async event => {
  event.preventDefault();
  const name = $('#profileName').value.trim();
  if (name.length < 2 || name.length > 60) return setMessage('#detailsMessage', 'Name must be between 2 and 60 characters.', true);
  const form = event.currentTarget;
  setBusy(form, true, 'Saving…');
  setMessage('#detailsMessage', '');
  try {
    const { error: authError } = await supabase.auth.updateUser({ data: { full_name: name } });
    if (authError) throw authError;
    const { error: profileError } = await supabase.from('profiles').update({ full_name: name }).eq('id', user.id);
    if (profileError) throw profileError;
    user = (await supabase.auth.getUser()).data.user;
    await refreshProfile();
    setMessage('#detailsMessage', 'Your name has been updated.');
  } catch (error) {
    setMessage('#detailsMessage', error.message || 'Could not save your name.', true);
  } finally {
    setBusy(form, false);
  }
});

$('#avatarFile')?.addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    toast('Choose a JPG, PNG or WebP image.');
    event.target.value = '';
    return;
  }
  if (file.size > 2 * 1024 * 1024) {
    toast('Image must be 2 MB or smaller.');
    event.target.value = '';
    return;
  }
  const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
  const path = `${user.id}/${crypto.randomUUID()}.${ext}`;
  toast('Uploading profile photo…');
  try {
    const { error: uploadError } = await supabase.storage.from('profile-avatars').upload(path, file, { upsert: false, contentType: file.type });
    if (uploadError) throw uploadError;
    const oldPath = profile?.avatar_path;
    const { error: updateError } = await supabase.from('profiles').update({ avatar_path: path }).eq('id', user.id);
    if (updateError) {
      await supabase.storage.from('profile-avatars').remove([path]);
      throw updateError;
    }
    if (profile) profile.avatar_path = path;
    else profile = { avatar_path: path };
    await loadAvatar();
    if (oldPath) await supabase.storage.from('profile-avatars').remove([oldPath]);
    toast('Profile photo updated.');
  } catch (error) {
    toast(error.message || 'Photo upload failed. Check Storage setup.');
  } finally {
    event.target.value = '';
  }
});

$('#emailForm')?.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const newEmail = $('#newEmail').value.trim().toLowerCase();
  const currentPassword = $('#emailCurrentPassword').value;
  if (newEmail === user.email.toLowerCase()) return setMessage('#emailMessage', 'Enter an email address different from your current one.', true);
  setBusy(form, true, 'Sending…');
  setMessage('#emailMessage', '');
  try {
    const { error: verifyError } = await supabase.auth.signInWithPassword({ email: user.email, password: currentPassword });
    if (verifyError) throw new Error('Current password is incorrect.');
    const { error } = await supabase.auth.updateUser({ email: newEmail }, { emailRedirectTo: new URL('profile.html', location.href).href });
    if (error) throw error;
    setMessage('#emailMessage', 'Email change requested. Check your inbox and follow the confirmation link(s) from Supabase.');
    $('#emailForm').reset();
  } catch (error) {
    setMessage('#emailMessage', error.message || 'Could not request email change.', true);
  } finally {
    setBusy(form, false);
  }
});

$('#passwordForm')?.addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const current = $('#currentPassword').value;
  const next = $('#newPassword').value;
  const confirm = $('#confirmPassword').value;
  if (next.length < 8) return setMessage('#passwordMessage', 'New password must be at least 8 characters.', true);
  if (next !== confirm) return setMessage('#passwordMessage', 'The new passwords do not match.', true);
  if (next === current) return setMessage('#passwordMessage', 'Choose a password different from your current one.', true);
  setBusy(form, true, 'Updating…');
  setMessage('#passwordMessage', '');
  try {
    const { error: verifyError } = await supabase.auth.signInWithPassword({ email: user.email, password: current });
    if (verifyError) throw new Error('Current password is incorrect.');
    const { error } = await supabase.auth.updateUser({ password: next });
    if (error) throw error;
    $('#passwordForm').reset();
    setMessage('#passwordMessage', 'Password updated successfully.');
  } catch (error) {
    setMessage('#passwordMessage', error.message || 'Could not update password.', true);
  } finally {
    setBusy(form, false);
  }
});

$('#deleteAccount')?.addEventListener('click', async () => {
  if ($('#deleteConfirmation').value.trim() !== 'DELETE') return setMessage('#deleteMessage', 'Type DELETE exactly to confirm.', true);
  const currentPassword = $('#deleteCurrentPassword').value;
  if (!currentPassword) return setMessage('#deleteMessage', 'Enter your current password to continue.', true);
  const button = $('#deleteAccount');
  button.disabled = true;
  button.textContent = 'Deleting…';
  try {
    const { error: verifyError } = await supabase.auth.signInWithPassword({ email: user.email, password: currentPassword });
    if (verifyError) throw new Error('Current password is incorrect.');
    const { data, error } = await supabase.functions.invoke('delete-account');
    if (error) throw error;
    if (data?.error) throw new Error(data.error);
    await releaseDevice(supabase, null);
    await supabase.auth.signOut();
    location.href = 'index.html';
  } catch (error) {
    setMessage('#deleteMessage', `${error.message || 'Account deletion is not available yet.'} Make sure the delete-account Edge Function has been deployed.`, true);
    button.disabled = false;
    button.textContent = 'Permanently delete account';
  }
});

$('#profileSignOut')?.addEventListener('click', async () => {
  await releaseDevice(supabase, user?.id);
  await supabase.auth.signOut();
  location.href = 'index.html';
});


// Inline real-time profile feedback
(function () {
  const nameInput = document.getElementById('profileName');
  if (nameInput) {
    const meta = document.createElement('span');
    meta.className = 'field-feedback';
    meta.setAttribute('aria-live', 'polite');
    nameInput.insertAdjacentElement('afterend', meta);
    const updateName = () => {
      const len = nameInput.value.trim().length;
      const rawLen = nameInput.value.length;
      meta.classList.remove('is-valid', 'is-warn', 'is-error');
      nameInput.classList.remove('input-valid', 'input-error');
      if (!len) { meta.textContent = '2–60 characters'; return; }
      if (len < 2) {
        meta.classList.add('is-error');
        nameInput.classList.add('input-error');
        meta.textContent = 'At least 2 characters';
      } else if (rawLen >= 52) {
        meta.classList.add('is-warn');
        meta.textContent = (60 - rawLen) + ' chars left · ' + rawLen + '/60';
      } else {
        meta.classList.add('is-valid');
        nameInput.classList.add('input-valid');
        meta.textContent = rawLen + '/60';
      }
    };
    nameInput.addEventListener('input', updateName);
    updateName();
  }

  const pwInput = document.getElementById('newPassword');
  const confirmInput = document.getElementById('confirmPassword');
  if (pwInput && confirmInput) {
    const pwMeta = document.createElement('span');
    pwMeta.className = 'field-feedback';
    pwInput.insertAdjacentElement('afterend', pwMeta);

    const confirmMeta = document.createElement('span');
    confirmMeta.className = 'field-feedback';
    confirmInput.insertAdjacentElement('afterend', confirmMeta);

    const updatePw = () => {
      const v = pwInput.value;
      pwMeta.classList.remove('is-valid', 'is-warn', 'is-error');
      pwInput.classList.remove('input-valid', 'input-error');
      if (!v) { pwMeta.textContent = 'Minimum 8 characters'; }
      else if (v.length < 8) {
        pwMeta.classList.add('is-error');
        pwInput.classList.add('input-error');
        pwMeta.textContent = (8 - v.length) + ' more characters needed';
      } else {
        pwMeta.classList.add('is-valid');
        pwInput.classList.add('input-valid');
        pwMeta.textContent = 'Strong enough length';
      }

      const c = confirmInput.value;
      confirmMeta.classList.remove('is-valid', 'is-error');
      confirmInput.classList.remove('input-valid', 'input-error');
      if (!c) { confirmMeta.textContent = ''; }
      else if (c !== v) {
        confirmMeta.classList.add('is-error');
        confirmInput.classList.add('input-error');
        confirmMeta.textContent = 'Passwords do not match';
      } else {
        confirmMeta.classList.add('is-valid');
        confirmInput.classList.add('input-valid');
        confirmMeta.textContent = 'Passwords match';
      }
    };
    pwInput.addEventListener('input', updatePw);
    confirmInput.addEventListener('input', updatePw);
    updatePw();
  }
})();
