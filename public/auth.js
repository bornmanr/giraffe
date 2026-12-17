// Login + signup flow for Giraffe.

(function () {
  "use strict";

  const $ = (sel) => document.querySelector(sel);
  const tabLogin = $("#tabLogin");
  const tabSignup = $("#tabSignup");
  const loginForm = $("#loginForm");
  const signupForm = $("#signupForm");
  const errorBox = $("#authError");
  const heading = $("#authHeading");
  const subheading = $("#authSubheading");
  const foot = $("#authFoot");
  const switchBtn = $("#switchToSignup");

  let mode = new URLSearchParams(location.search).get("mode") === "signup" ? "signup" : "login";

  function showError(message) {
    errorBox.textContent = message;
    errorBox.hidden = !message;
  }

  function setMode(next) {
    mode = next;
    showError("");
    const isLogin = mode === "login";
    tabLogin.classList.toggle("is-active", isLogin);
    tabSignup.classList.toggle("is-active", !isLogin);
    tabLogin.setAttribute("aria-selected", String(isLogin));
    tabSignup.setAttribute("aria-selected", String(!isLogin));
    loginForm.hidden = !isLogin;
    signupForm.hidden = isLogin;
    heading.textContent = isLogin ? "Welcome back" : "Create your account";
    subheading.textContent = isLogin
      ? "Sign in to your meetings."
      : "Invite only — grab a code from whoever runs this Giraffe.";
    if (isLogin) {
      foot.innerHTML = 'New here? <button type="button" class="link-btn" id="switchToSignup">Create an account with an invite code.</button>';
      bindSwitch("signup");
    } else {
      foot.innerHTML = 'Already have an account? <button type="button" class="link-btn" id="switchToSignup">Sign in instead.</button>';
      bindSwitch("login");
    }
    const firstField = isLogin ? $("#loginEmail") : $("#signupName");
    if (firstField) firstField.focus({ preventScroll: true });
  }

  function bindSwitch(target) {
    const btn = $("#switchToSignup");
    if (btn) {
      btn.addEventListener("click", () => setMode(target));
    }
  }

  async function requestJson(url, options) {
    const res = await fetch(url, {
      credentials: "same-origin",
      headers: { "content-type": "application/json", ...(options?.headers || {}) },
      ...options,
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      const error = new Error(data?.error || `Request failed (${res.status})`);
      error.code = data?.code;
      throw error;
    }
    return data;
  }

  function setBusy(button, busy, busyText, normalText) {
    button.disabled = busy;
    button.textContent = busy ? busyText : normalText;
  }

  tabLogin.addEventListener("click", () => setMode("login"));
  tabSignup.addEventListener("click", () => setMode("signup"));
  bindSwitch("signup");

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    showError("");
    const email = $("#loginEmail").value.trim();
    const password = $("#loginPassword").value;
    if (!email || !password) {
      showError("Enter your email and password.");
      return;
    }
    const button = $("#loginSubmit");
    setBusy(button, true, "Signing in…", "Sign in");
    try {
      await requestJson("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      location.href = "/app.html";
    } catch (err) {
      showError(err.message);
      setBusy(button, false, "Signing in…", "Sign in");
    }
  });

  signupForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    showError("");
    const name = $("#signupName").value.trim();
    const email = $("#signupEmail").value.trim();
    const password = $("#signupPassword").value;
    const inviteCode = $("#signupInvite").value.trim();
    const consent = $("#signupConsent").checked;

    if (!name) return showError("Please enter your name.");
    if (!email) return showError("Please enter your email address.");
    if (password.length < 8) return showError("Password must be at least 8 characters.");
    if (!consent) return showError("Please confirm the quick recording consent reminder.");

    const button = $("#signupSubmit");
    setBusy(button, true, "Creating account…", "Create account");
    try {
      await requestJson("/api/auth/signup", {
        method: "POST",
        body: JSON.stringify({ name, email, password, inviteCode, consent }),
      });
      location.href = "/app.html";
    } catch (err) {
      showError(err.message);
      setBusy(button, false, "Creating account…", "Create account");
    }
  });

  // If already signed in, go straight to the app.
  fetch("/api/auth/me", { credentials: "same-origin" })
    .then((res) => res.json())
    .then((data) => {
      if (data?.user) location.href = "/app.html";
    })
    .catch(() => {});

  setMode(mode);
})();
